//! 按工作区的管理员设置（docs/m5-contract.md §5）：作品内容的 CSP 白名单、`sample` 用的模型、谁能装类型。
//!
//! - 存在 settings 表里，键是 `ws:{工作区}:{名字}`，值是 JSON。没设的项用服务器的配置。
//! - 读的时候有缓存（每个工作区一份，15 秒；本进程里改了马上失效。几个进程连同一个库时，别的进程最多晚 15 秒看到）。
//! - `sample` 的 key 只能写不能读：读的时候只给 `api_key_set`。key 明文存在库里，数据库的备份里也有它。
//! - 工作区换了模型地址（`base_url` 和服务器的不一样）时，不会把服务器的 `OAA_LLM_API_KEY` 发过去，只用工作区自己填的 key；
//!   工作区填的地址只连公网（`OAA_WEBHOOK_ALLOW_PRIVATE` 时也能连内网），和 webhook 一样。
use crate::audit::Entry;
use crate::model::*;
use crate::sample::{Inner, SampleConfig};
use crate::{Core, Error, Result};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const CSP_SOURCES: &str = "content_csp_sources";
pub const SAMPLE: &str = "sample";
pub const TYPES_INSTALL: &str = "types_install";
/// 缓存多久。
const CACHE_TTL: Duration = Duration::from_secs(15);
/// 白名单最多几项。
const MAX_SOURCES: usize = 50;

fn key(ws: &str, name: &str) -> String {
    format!("ws:{ws}:{name}")
}

/// 谁能装、卸类型。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum TypesInstall {
    /// 工作区的所有者、管理员（默认）
    #[default]
    Admins,
    /// 编辑者以上
    Editors,
}

/// 工作区对 sample 的覆盖（存的样子）。每一项不给就用服务器的。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct SampleOverride {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,
    /// 每人每分钟几次
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate: Option<u32>,
}

impl SampleOverride {
    fn is_empty(&self) -> bool {
        *self == SampleOverride::default()
    }
}

/// 一个工作区的设置（缓存里放的）。
#[derive(Clone, Debug, Default)]
pub struct WsConfig {
    /// None = 用服务器的（`OAA_CONTENT_CSP_SOURCES`）
    pub csp_sources: Option<Vec<String>>,
    pub sample: SampleOverride,
    pub types_install: TypesInstall,
}

/// 各工作区设置的缓存。
#[derive(Default)]
pub struct WsSettings {
    cache: Mutex<HashMap<String, (Instant, Arc<WsConfig>)>>,
    /// 作品 → 所在的工作区（作品不会换工作区；内容服务每个请求都要查，不想每次读库）
    ws_of: Mutex<HashMap<String, String>>,
}

/// 接口里的 sample：实际生效的配置，key 只说有没有。
#[derive(Serialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct SampleView {
    /// 页面现在能不能用 sample
    pub enabled: bool,
    pub base_url: Option<String>,
    pub model: Option<String>,
    /// 有没有 key（key 本身读不出来）
    pub api_key_set: bool,
    /// 每人每分钟几次，如 `30/min`
    pub rate: String,
    /// 工作区自己设了哪几项（`enabled`、`base_url`、`model`、`api_key`、`rate`）；空 = 全用服务器的
    pub overridden: Vec<String>,
}

/// 接口里的设置（服务器再加上 `content_csp_default`）。
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct WsSettingsView {
    pub content_csp_sources: Option<Vec<String>>,
    pub sample: SampleView,
    pub types_install: TypesInstall,
}

/// 区分“没给”（None）和“给了 null”（Some(None)）。
fn double<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> std::result::Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

/// 改 sample：只改给了的项；给 null 或空字符串是清掉这一项（回到服务器的）。
#[derive(Deserialize, Default, Debug, utoipa::ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SamplePatch {
    /// false = 这个工作区不用 sample
    #[serde(default, deserialize_with = "double")]
    #[schema(value_type = Option<bool>)]
    pub enabled: Option<Option<bool>>,
    /// OpenAI 兼容接口的地址，如 `https://api.openai.com/v1`
    #[serde(default, deserialize_with = "double")]
    #[schema(value_type = Option<String>)]
    pub base_url: Option<Option<String>>,
    #[serde(default, deserialize_with = "double")]
    #[schema(value_type = Option<String>)]
    pub model: Option<Option<String>>,
    /// 只能写；读的时候只给 `api_key_set`
    #[serde(default, deserialize_with = "double")]
    #[schema(value_type = Option<String>)]
    pub api_key: Option<Option<String>>,
    /// 每人每分钟几次：数字或 `"30/min"`
    #[serde(default, deserialize_with = "double")]
    #[schema(value_type = Option<Object>)]
    pub rate: Option<Option<Value>>,
}

/// 改设置：只改给了的项。
#[derive(Deserialize, Default, Debug, utoipa::ToSchema)]
#[serde(deny_unknown_fields)]
pub struct SettingsPatch {
    /// 作品页面能加载脚本、样式、字体的来源；null = 用服务器的默认，`[]` = 都不许
    #[serde(default, deserialize_with = "double")]
    #[schema(value_type = Option<Vec<String>>)]
    pub content_csp_sources: Option<Option<Vec<String>>>,
    /// null = 全部回到服务器的配置
    #[serde(default, deserialize_with = "double")]
    #[schema(value_type = Option<SamplePatch>)]
    pub sample: Option<Option<SamplePatch>>,
    pub types_install: Option<TypesInstall>,
}

/// 一项 CSP 来源：`https://host[:port]`、`https://*.host[:port]`，或者 `http://localhost[:port]`、
/// `http://127.0.0.1[:port]`。主机名小写；末尾的 `/` 去掉。别的（`*`、`data:`、`'unsafe-…'`、路径、带用户名的）都拒绝。
pub fn check_csp_source(raw: &str) -> Result<String> {
    let bad = || {
        Error::BadRequest(format!(
            "content_csp_sources 里的 {raw:?} 不行：只能是 https://主机[:端口]、https://*.主机，或者 http://localhost[:端口]、http://127.0.0.1[:端口]"
        ))
    };
    let s = raw.trim();
    let s = s.strip_suffix('/').unwrap_or(s);
    let (scheme, rest) = s.split_once("://").ok_or_else(bad)?;
    let scheme = scheme.to_ascii_lowercase();
    let (host, port) = match rest.rsplit_once(':') {
        Some((h, p)) => {
            let ok = !p.is_empty()
                && p.len() <= 5
                && p.bytes().all(|b| b.is_ascii_digit())
                && p.parse::<u32>().is_ok_and(|n| (1..=65535).contains(&n));
            if !ok {
                return Err(bad());
            }
            (h, Some(p))
        }
        None => (rest, None),
    };
    let host = host.to_ascii_lowercase();
    let label_ok = |l: &str| {
        !l.is_empty()
            && l.len() <= 63
            && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            && !l.starts_with('-')
            && !l.ends_with('-')
    };
    let ok = match scheme.as_str() {
        "https" => {
            let (wild, name) = match host.strip_prefix("*.") {
                Some(n) => (true, n),
                None => (false, host.as_str()),
            };
            let labels: Vec<&str> = name.split('.').collect();
            name.len() <= 253
                && labels.iter().all(|l| label_ok(l))
                // *.com 这种太宽了：通配后面至少两段
                && (!wild || labels.len() >= 2)
        }
        "http" => host == "localhost" || host == "127.0.0.1",
        _ => false,
    };
    if !ok {
        return Err(bad());
    }
    Ok(match port {
        Some(p) => format!("{scheme}://{host}:{p}"),
        None => format!("{scheme}://{host}"),
    })
}

/// 整个白名单：每项检查、去重，最多 50 项。
pub fn check_csp_sources(list: &[String]) -> Result<Vec<String>> {
    if list.len() > MAX_SOURCES {
        return Err(Error::BadRequest(format!(
            "content_csp_sources 最多 {MAX_SOURCES} 项"
        )));
    }
    let mut out: Vec<String> = Vec::new();
    for s in list {
        let s = check_csp_source(s)?;
        if !out.contains(&s) {
            out.push(s);
        }
    }
    Ok(out)
}

/// 次数：正整数，或者 `"30/min"`（1 到 10000）。
fn parse_rate(v: &Value) -> Result<u32> {
    let n = match v {
        Value::Number(n) => n.as_u64(),
        Value::String(s) => {
            let s = s.trim();
            let s = s.strip_suffix("/min").unwrap_or(s).trim();
            s.parse::<u64>().ok()
        }
        _ => None,
    };
    match n {
        Some(n) if (1..=10_000).contains(&n) => Ok(n as u32),
        _ => Err(Error::BadRequest(
            "sample.rate 要是 1 到 10000 的整数（每人每分钟几次），或者写成 \"30/min\"".into(),
        )),
    }
}

/// 文本项：去掉首尾空白；空的算清掉（None）。不能有控制字符，最长 max。
fn clean_text(field: &str, v: Option<String>, max: usize) -> Result<Option<String>> {
    let Some(s) = v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if s.chars().count() > max || s.chars().any(char::is_control) {
        return Err(Error::BadRequest(format!(
            "sample.{field} 不对（最长 {max} 个字，不能有换行之类的控制字符）"
        )));
    }
    Ok(Some(s))
}

impl Core {
    /// 工作区的设置（有缓存）。
    pub async fn ws_config(&self, workspace_id: &str) -> Result<Arc<WsConfig>> {
        if let Some((at, c)) = self.wsettings.cache.lock().unwrap().get(workspace_id)
            && at.elapsed() < CACHE_TTL
        {
            return Ok(c.clone());
        }
        let get = async |name: &str| self.storage.setting(&key(workspace_id, name)).await;
        let csp_sources = match get(CSP_SOURCES).await? {
            Some(v) => serde_json::from_str::<Option<Vec<String>>>(&v).unwrap_or(None),
            None => None,
        };
        let sample = match get(SAMPLE).await? {
            Some(v) => serde_json::from_str(&v).unwrap_or_default(),
            None => SampleOverride::default(),
        };
        let types_install = match get(TYPES_INSTALL).await? {
            Some(v) => serde_json::from_str(&v).unwrap_or_default(),
            None => TypesInstall::default(),
        };
        let c = Arc::new(WsConfig {
            csp_sources,
            sample,
            types_install,
        });
        let mut m = self.wsettings.cache.lock().unwrap();
        if m.len() > 10_000 {
            m.retain(|_, (at, _)| at.elapsed() < CACHE_TTL);
        }
        m.insert(workspace_id.to_string(), (Instant::now(), c.clone()));
        Ok(c)
    }

    /// 作品所在工作区的内容 CSP 白名单；None = 用服务器的默认（作品不存在、读不出来也是 None）。
    pub async fn content_csp_sources(&self, artifact_id: &str) -> Option<Vec<String>> {
        let known = self
            .wsettings
            .ws_of
            .lock()
            .unwrap()
            .get(artifact_id)
            .cloned();
        let ws = match known {
            Some(ws) => ws,
            None => {
                let page = self.storage.page(artifact_id).await.ok().flatten()?;
                let mut m = self.wsettings.ws_of.lock().unwrap();
                if m.len() > 50_000 {
                    m.clear();
                }
                m.insert(artifact_id.to_string(), page.workspace_id.clone());
                page.workspace_id
            }
        };
        self.ws_config(&ws)
            .await
            .ok()
            .and_then(|c| c.csp_sources.clone())
    }

    /// 能看、改设置的人：工作区的所有者、管理员（人；agent 不行）。
    async fn require_settings_admin(&self, workspace_id: &str, who: &Principal) -> Result<()> {
        if who.kind == PrincipalKind::Agent {
            return Err(Error::Forbidden("Agent 不能看、改工作区设置".into()));
        }
        let role = self.require(workspace_id, who, false).await?;
        if !role.can_manage() {
            return Err(Error::Forbidden("只有管理员能看、改工作区设置".into()));
        }
        Ok(())
    }

    /// 能不能装、卸类型：agent 不行；管理员行；工作区设了 `editors` 时编辑者也行。
    /// 调用者能不能装、卸类型（列类型时告诉网页要不要显示按钮）。
    pub async fn can_install_types(&self, workspace_id: &str, who: &Principal) -> Result<bool> {
        let Some(role) = self.storage.member_role(workspace_id, &who.user_id).await? else {
            return Ok(false);
        };
        match self.require_types_admin(workspace_id, who, role).await {
            Ok(()) => Ok(true),
            Err(Error::Forbidden(_)) => Ok(false),
            Err(e) => Err(e),
        }
    }

    pub(crate) async fn require_types_admin(
        &self,
        workspace_id: &str,
        who: &Principal,
        role: Role,
    ) -> Result<()> {
        if who.kind == PrincipalKind::Agent {
            return Err(Error::Forbidden("只有工作区管理员能装、卸类型".into()));
        }
        if role.can_manage() {
            return Ok(());
        }
        if role.can_write()
            && self.ws_config(workspace_id).await?.types_install == TypesInstall::Editors
        {
            return Ok(());
        }
        Err(Error::Forbidden(
            match self.ws_config(workspace_id).await?.types_install {
                TypesInstall::Admins => "只有工作区管理员能装、卸类型",
                TypesInstall::Editors => "只有编辑者以上能装、卸类型",
            }
            .into(),
        ))
    }

    /// 合上服务器的配置以后实际用的 sample 配置；None = 这个工作区用不了。
    fn effective_sample(&self, ov: &SampleOverride) -> Option<(SampleConfig, bool)> {
        let base = self.artifacts.sample.server_config();
        if ov.enabled == Some(false) {
            return None;
        }
        if ov.is_empty() {
            return base.map(|c| (c, false));
        }
        let base_url = ov
            .base_url
            .clone()
            .or_else(|| base.as_ref().map(|b| b.base_url.clone()))?;
        let model = ov
            .model
            .clone()
            .or_else(|| base.as_ref().map(|b| b.model.clone()))?;
        let own_url = base.as_ref().is_none_or(|b| b.base_url != base_url);
        // 换了地址：服务器的 key 不跟着发过去
        let api_key = match &ov.api_key {
            Some(k) => Some(k.clone()),
            None if own_url => None,
            None => base.as_ref().and_then(|b| b.api_key.clone()),
        };
        let mut cfg = SampleConfig::new(&base_url, api_key, &model);
        if let Some(b) = &base {
            cfg.max_tokens = b.max_tokens;
            cfg.timeout = b.timeout;
            cfg.rate = b.rate;
        }
        if let Some(r) = ov.rate {
            cfg.rate = r;
        }
        let guarded = own_url && !self.notes.cfg.allow_private;
        Some((cfg, guarded))
    }

    /// 这个工作区用的模型（没覆盖就是服务器的）；None = 用不了。
    pub(crate) async fn sampler_for(&self, workspace_id: &str) -> Result<Option<Arc<Inner>>> {
        let c = self.ws_config(workspace_id).await?;
        if c.sample.is_empty() {
            return Ok(self.artifacts.sample.get());
        }
        let Some((cfg, guarded)) = self.effective_sample(&c.sample) else {
            return Ok(None);
        };
        // 配置的指纹（key 只放哈希）：没变就接着用原来的（次数限制也接着算）
        let fp = format!(
            "{}|{}|{}|{}|{}|{}",
            cfg.base_url,
            cfg.model,
            cfg.api_key
                .as_deref()
                .map(crate::ids::hash_token)
                .unwrap_or_default(),
            cfg.rate,
            cfg.max_tokens,
            guarded
        );
        let mut m = self.artifacts.sample.by_ws.lock().unwrap();
        if let Some((f, i)) = m.get(workspace_id)
            && *f == fp
        {
            return Ok(Some(i.clone()));
        }
        let inner = Arc::new(Inner::new(cfg, guarded));
        m.insert(workspace_id.to_string(), (fp, inner.clone()));
        Ok(Some(inner))
    }

    /// 页面在这个工作区能不能用 sample（作品的 `features.sample`）。
    pub(crate) async fn sample_enabled(&self, workspace_id: &str) -> bool {
        match self.ws_config(workspace_id).await {
            Ok(c) if !c.sample.is_empty() => self.effective_sample(&c.sample).is_some(),
            _ => self.artifacts.sample.configured(),
        }
    }

    fn sample_view(&self, ov: &SampleOverride) -> SampleView {
        let eff = self.effective_sample(ov);
        let base = self.artifacts.sample.server_config();
        let mut overridden = Vec::new();
        for (name, set) in [
            ("enabled", ov.enabled.is_some()),
            ("base_url", ov.base_url.is_some()),
            ("model", ov.model.is_some()),
            ("api_key", ov.api_key.is_some()),
            ("rate", ov.rate.is_some()),
        ] {
            if set {
                overridden.push(name.to_string());
            }
        }
        // 关掉了、没配齐时也把填了的显示出来（方便接着改）
        let shown = eff.as_ref().map(|(c, _)| c.clone()).or_else(|| {
            let url = ov
                .base_url
                .clone()
                .or_else(|| base.as_ref().map(|b| b.base_url.clone()))?;
            let model = ov
                .model
                .clone()
                .or_else(|| base.as_ref().map(|b| b.model.clone()))
                .unwrap_or_default();
            Some(SampleConfig::new(&url, ov.api_key.clone(), &model))
        });
        let rate = ov
            .rate
            .or_else(|| eff.as_ref().map(|(c, _)| c.rate))
            .or_else(|| base.as_ref().map(|b| b.rate))
            .unwrap_or(20);
        SampleView {
            enabled: eff.is_some(),
            base_url: shown.as_ref().map(|c| c.base_url.clone()),
            model: shown
                .as_ref()
                .map(|c| c.model.clone())
                .filter(|m| !m.is_empty()),
            api_key_set: match &eff {
                Some((c, _)) => c.api_key.is_some(),
                None => ov.api_key.is_some(),
            },
            rate: format!("{rate}/min"),
            overridden,
        }
    }

    fn settings_view(&self, c: &WsConfig) -> WsSettingsView {
        WsSettingsView {
            content_csp_sources: c.csp_sources.clone(),
            sample: self.sample_view(&c.sample),
            types_install: c.types_install,
        }
    }

    /// 读工作区的设置（管理员）。
    pub async fn workspace_settings(
        &self,
        workspace_id: &str,
        who: &Principal,
    ) -> Result<WsSettingsView> {
        self.require_settings_admin(workspace_id, who).await?;
        let c = self.ws_config(workspace_id).await?;
        Ok(self.settings_view(&c))
    }

    /// 改工作区的设置（管理员）。先全部检查，都对了才写；记一条 `settings.changed`（只记改了哪些项，不记值）。
    pub async fn update_workspace_settings(
        &self,
        workspace_id: &str,
        who: &Principal,
        patch: SettingsPatch,
    ) -> Result<WsSettingsView> {
        self.require_settings_admin(workspace_id, who).await?;
        // 直接读库，不用缓存（别的进程可能刚改过）
        self.wsettings.cache.lock().unwrap().remove(workspace_id);
        let cur = self.ws_config(workspace_id).await?;
        let mut writes: Vec<(&str, Option<String>)> = Vec::new();
        let mut changed: Vec<String> = Vec::new();
        if let Some(v) = patch.content_csp_sources {
            let v = v.map(|l| check_csp_sources(&l)).transpose()?;
            if v != cur.csp_sources {
                changed.push(CSP_SOURCES.into());
                writes.push((CSP_SOURCES, v.map(|l| json!(l).to_string())));
            }
        }
        if let Some(sp) = patch.sample {
            let next = match sp {
                None => SampleOverride::default(),
                Some(p) => self.apply_sample_patch(&cur.sample, p)?,
            };
            if next != cur.sample {
                for (name, a, b) in [
                    ("enabled", json!(cur.sample.enabled), json!(next.enabled)),
                    ("base_url", json!(cur.sample.base_url), json!(next.base_url)),
                    ("model", json!(cur.sample.model), json!(next.model)),
                    ("api_key", json!(cur.sample.api_key), json!(next.api_key)),
                    ("rate", json!(cur.sample.rate), json!(next.rate)),
                ] {
                    if a != b {
                        changed.push(format!("sample.{name}"));
                    }
                }
                writes.push((
                    SAMPLE,
                    (!next.is_empty()).then(|| serde_json::to_string(&next).unwrap_or_default()),
                ));
            }
        }
        if let Some(t) = patch.types_install
            && t != cur.types_install
        {
            changed.push(TYPES_INSTALL.into());
            writes.push((
                TYPES_INSTALL,
                (t != TypesInstall::default()).then(|| json!(t).to_string()),
            ));
        }
        for (name, v) in writes {
            self.storage
                .put_setting(&key(workspace_id, name), v)
                .await?;
        }
        self.wsettings.cache.lock().unwrap().remove(workspace_id);
        self.artifacts
            .sample
            .by_ws
            .lock()
            .unwrap()
            .remove(workspace_id);
        if !changed.is_empty() {
            self.audit(
                Entry::new(workspace_id, "settings.changed")
                    .by(who)
                    .target("workspace", workspace_id, None)
                    .detail(json!({ "fields": changed })),
            );
        }
        let c = self.ws_config(workspace_id).await?;
        Ok(self.settings_view(&c))
    }

    fn apply_sample_patch(&self, cur: &SampleOverride, p: SamplePatch) -> Result<SampleOverride> {
        let mut n = cur.clone();
        if let Some(v) = p.enabled {
            n.enabled = v;
        }
        if let Some(v) = p.base_url {
            n.base_url =
                clean_text("base_url", v, 500)?.map(|u| u.trim_end_matches('/').to_string());
            if let Some(u) = &n.base_url {
                let parsed = url::Url::parse(u).map_err(|_| {
                    Error::BadRequest("sample.base_url 要是 http:// 或 https:// 开头的地址".into())
                })?;
                if !matches!(parsed.scheme(), "http" | "https")
                    || !parsed.username().is_empty()
                    || parsed.password().is_some()
                    || parsed.query().is_some()
                    || parsed.fragment().is_some()
                {
                    return Err(Error::BadRequest(
                        "sample.base_url 要是 http:// 或 https:// 开头的地址（不带用户名、? 和 #）"
                            .into(),
                    ));
                }
                let same_as_server = self
                    .artifacts
                    .sample
                    .server_config()
                    .is_some_and(|b| b.base_url == *u);
                if !same_as_server && !self.notes.cfg.allow_private {
                    crate::ssrf::check_url(&parsed)
                        .map_err(|e| Error::BadRequest(format!("sample.base_url 不允许：{e}")))?;
                }
            }
        }
        if let Some(v) = p.model {
            n.model = clean_text("model", v, 200)?;
        }
        if let Some(v) = p.api_key {
            n.api_key = clean_text("api_key", v, 1000)?;
            if n.api_key
                .as_deref()
                .is_some_and(|k| k.contains(char::is_whitespace))
            {
                return Err(Error::BadRequest("sample.api_key 里不能有空白".into()));
            }
        }
        if let Some(v) = p.rate {
            n.rate = match v {
                None => None,
                Some(Value::String(s)) if s.trim().is_empty() => None,
                Some(v) => Some(parse_rate(&v)?),
            };
        }
        // 打开了就要配齐：地址和模型（自己的或者服务器的）
        if n.enabled == Some(true) && self.effective_sample(&n).is_none() {
            return Err(Error::BadRequest(
                "要用 sample 得有 base_url 和 model（这个工作区填，或者服务器配 OAA_LLM_*）".into(),
            ));
        }
        Ok(n)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn csp_sources() {
        let ok = [
            ("https://cdn.example.com", "https://cdn.example.com"),
            ("https://CDN.Example.com/", "https://cdn.example.com"),
            (
                "https://cdn.example.com:8443",
                "https://cdn.example.com:8443",
            ),
            ("https://*.example.com", "https://*.example.com"),
            ("http://localhost", "http://localhost"),
            ("http://localhost:5173", "http://localhost:5173"),
            ("http://127.0.0.1:8080", "http://127.0.0.1:8080"),
            (" https://a-b.example.co.uk ", "https://a-b.example.co.uk"),
        ];
        for (i, o) in ok {
            assert_eq!(check_csp_source(i).unwrap(), o, "{i}");
        }
        let bad = [
            "*",
            "https://*",
            "https://*.com",
            "data:",
            "blob:",
            "'unsafe-inline'",
            "'unsafe-eval'",
            "'self'",
            "https:",
            "http://cdn.example.com",
            "http://*.localhost",
            "http://10.0.0.1",
            "ftp://cdn.example.com",
            "wss://cdn.example.com",
            "https://cdn.example.com/path",
            "https://cdn.example.com/a.js",
            "https://user@cdn.example.com",
            "https://cdn.example.com:0",
            "https://cdn.example.com:70000",
            "https://cdn.example.com:",
            "https://cdn.example.com:80a",
            "https://cdn.example.com; script-src *",
            "https://cdn.example.com https://x.com",
            "https://-bad.example.com",
            "https://bad-.example.com",
            "https://a..b.com",
            "https://例子.com",
            "https://[::1]",
            "https://*.*.example.com",
            "cdn.example.com",
            "",
        ];
        for b in bad {
            assert!(check_csp_source(b).is_err(), "{b:?} 应该不行");
        }
        let list: Vec<String> = vec!["https://a.com".into(), "https://A.com/".into()];
        assert_eq!(check_csp_sources(&list).unwrap(), vec!["https://a.com"]);
        let many: Vec<String> = (0..51).map(|i| format!("https://a{i}.com")).collect();
        assert!(check_csp_sources(&many).is_err());
    }

    #[test]
    fn rates() {
        assert_eq!(parse_rate(&json!(30)).unwrap(), 30);
        assert_eq!(parse_rate(&json!("30/min")).unwrap(), 30);
        assert_eq!(parse_rate(&json!(" 5 ")).unwrap(), 5);
        for b in [
            json!(0),
            json!(-1),
            json!(10001),
            json!(1.5),
            json!("x/min"),
            json!(true),
            json!("30/hour"),
        ] {
            assert!(parse_rate(&b).is_err(), "{b}");
        }
    }

    #[test]
    fn texts() {
        assert_eq!(
            clean_text("model", Some("  m ".into()), 10)
                .unwrap()
                .as_deref(),
            Some("m")
        );
        assert_eq!(clean_text("model", Some("".into()), 10).unwrap(), None);
        assert_eq!(clean_text("model", None, 10).unwrap(), None);
        assert!(clean_text("model", Some("a\nb".into()), 10).is_err());
        assert!(clean_text("model", Some("x".repeat(11)), 10).is_err());
    }
}
