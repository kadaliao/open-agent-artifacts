//! 作品（Open Agent Artifacts，约定见 docs/m1-contract.md）：树上 kind = artifact 的节点，内容是一组文件的一个个版本。
//! 文件内容放 blob 存储（按 SHA-256 去重），版本里只记清单；发布、改一处、恢复都生成新版本（seq 递增），
//! 带 `base_version` 的写入在最新版不是它时整次不生效（409 `version_conflict`）。
//!
//! 页面在沙箱里跑：内容地址 `/c/{票据}/{路径}`，票据 `{作品}.{版本}.{看的人}.{过期}.{签名}` 只对那个作品的那个版本有效，
//! 见 [`Core::artifact_ticket`]、[`Core::verify_ticket`]。共享状态是键 → JSON（带修订号 rev），见 [`Core::state_set`]。
use crate::artifact_db::Rule;
use crate::comments::AuthorRef;
use crate::events::{Event, EventKind};
use crate::model::*;
use crate::types::TypePackage;
use crate::{Core, Error, PageDoc, Result};
use base64::Engine;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

/// pages.kind 里作品的取值。
pub const KIND: &str = "artifact";
/// 入口文件。
pub const INDEX: &str = "index.html";
/// 保留给运行时、资源的路径前缀。
pub const RESERVED: &str = "__oaa/";

/// 存好的文件：清单、要记的内容、文本文件里引用的上传文件。
type Stored = (BTreeMap<String, ArtifactFile>, Vec<BlobInfo>, Vec<String>);
/// 发布时处理引用的上传文件：(工作区, 作品（新建时还没有）, 谁发布的)。
type Placing<'a> = Option<(&'a str, Option<&'a str>, &'a Principal)>;
/// 能力（M1 的五个，M2 加了 db、room、databases、agent、sample，M3 加了 content）。
pub const CAPABILITIES: &[&str] = &[
    "user",
    "state",
    "comments",
    "assets",
    "downloads",
    "db",
    "room",
    "databases",
    "agent",
    "sample",
    "content",
];

/// 限制（见约定 §1；`OAA_ARTIFACT_MAX_MB`、`OAA_STATE_MAX_MB`、`OAA_DB_MAX_MB`、`OAA_CONTENT_TICKET_TTL` 能改）。单个文件的上限用上传的（`OAA_MAX_UPLOAD_MB`）。
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    /// 一个版本所有文件合计（字节）
    pub max_total: u64,
    /// 一个版本的文件数
    pub max_files: usize,
    /// 共享状态：每个作品合计（字节）、键数
    pub state_max_bytes: i64,
    pub state_max_keys: i64,
    /// 共享状态：单个值（JSON 序列化后的字节数）
    pub state_value_max: usize,
    /// 作品的 db（M2）：每个作品的行数、合计字节数、集合数
    pub db_max_rows: i64,
    pub db_max_bytes: i64,
    pub db_max_collections: i64,
    /// 作品的 db：一行的数据（JSON 序列化后的字节数）
    pub db_row_max: usize,
    /// 内容票据有效期（秒）
    pub ticket_ttl: u64,
    /// 验票据时“作品还在、分享没撤销”的结果缓存多久
    pub check_cache: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            max_total: 64 << 20,
            max_files: 2000,
            state_max_bytes: 32 << 20,
            state_max_keys: 10_000,
            state_value_max: 256 << 10,
            db_max_rows: 100_000,
            db_max_bytes: 64 << 20,
            db_max_collections: 50,
            db_row_max: 64 << 10,
            ticket_ttl: 12 * 3600,
            check_cache: Duration::from_secs(30),
        }
    }
}

/// 作品这部分的运行时状态：限制、票据校验的缓存、模型（sample）。
#[derive(Default)]
pub struct Artifacts {
    limits: RwLock<Limits>,
    /// `sample` 能力用的模型（没配置是 None），见 [`crate::sample`]。
    pub sample: crate::sample::Sampler,
    /// (作品, 看的人) → (查的时刻, 能不能看)
    checks: Mutex<HashMap<(String, String), (Instant, bool)>>,
}

impl Artifacts {
    pub fn limits(&self) -> Limits {
        *self.limits.read().unwrap()
    }

    pub fn set_limits(&self, l: Limits) {
        *self.limits.write().unwrap() = l;
        self.checks.lock().unwrap().clear();
    }
}

// ---- 输入 ----

/// 发布时的一个文件：`content`（文本）和 `content_base64`（二进制）恰好给一个。
#[derive(Deserialize, Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct FileInput {
    /// 作品里的路径，如 `index.html`、`js/app.js`
    pub path: String,
    /// 文本内容（UTF-8）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    /// 二进制内容，base64
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_base64: Option<String>,
}

/// 发新版本的方式。
#[derive(Deserialize, Serialize, Clone, Copy, Debug, Default, PartialEq, Eq, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum PublishMode {
    /// 没提到的文件保留
    #[default]
    Patch,
    /// 只留这次给的
    Replace,
}

/// 一处替换：`old_text` 在当时的文件里要恰好出现一次。
#[derive(Deserialize, Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct TextEdit {
    pub old_text: String,
    pub new_text: String,
}

/// 新建作品。
#[derive(Default)]
pub struct NewArtifact {
    pub title: Option<String>,
    pub icon: Option<String>,
    pub parent_id: Option<String>,
    /// 类型作品：给的文件盖在模板上（同名的换掉）；自由作品：全部文件
    pub files: Vec<FileInput>,
    pub capabilities: Option<Value>,
    pub label: Option<String>,
    /// 从这个类型建（用它最新的版本，作品记下大版本号）；None = 自由 HTML 作品
    pub type_id: Option<String>,
}

/// 新建时页面上的东西（标题等）和第 1 版的标签、能力声明。
#[derive(Default)]
struct NewMeta {
    title: Option<String>,
    icon: Option<String>,
    parent_id: Option<String>,
    caps: Option<Value>,
    label: Option<String>,
}

/// 发新版本。
#[derive(Default)]
pub struct Publish {
    /// 基于哪一版改；不是最新版就整次不生效。None = 不检查（恢复版本时可以不给）
    pub base_version: Option<i64>,
    pub files: Vec<FileInput>,
    pub remove: Vec<String>,
    pub mode: PublishMode,
    pub label: Option<String>,
    pub capabilities: Option<Value>,
    /// 类型作品：换到类型的这个大版本（要装着）
    pub type_major: Option<i64>,
}

// ---- 视图 ----

/// 作品的一个版本。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct VersionView {
    pub seq: i64,
    pub label: Option<String>,
    pub created_at: i64,
    /// 发布的人或 agent
    pub author: Option<AuthorRef>,
    pub file_count: usize,
    /// 所有文件合计（字节）
    pub size: i64,
    /// 文件清单（按路径排；版本列表里不带）。类型作品只有作品自己的文件（都在类型的 content.root 下）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<ArtifactFile>>,
    /// 类型作品：发布这一版时用的类型版本（只用来显示）；自由作品是 null
    pub type_version: Option<String>,
}

/// 作品。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct ArtifactView {
    pub id: String,
    pub workspace_id: String,
    pub parent_id: Option<String>,
    pub title: String,
    pub icon: Option<String>,
    /// 总是 `artifact`
    pub kind: String,
    /// 作品类型的 id（M3）；null = 自由 HTML 作品
    pub type_id: Option<String>,
    /// 建作品时类型的大版本号（M3）；自由作品是 null
    pub type_major: Option<i64>,
    /// 作品类型（M3）：`{ id, version, major, name, icon, native: false, content, entry }`。
    /// 自由作品是 null；`type_id` 有值而这里是 null 表示类型不可用（卸载了、没有这个大版本），页面显示“类型不可用”
    #[serde(rename = "type")]
    pub type_: Option<crate::types::ArtifactTypeRef>,
    pub live_version: i64,
    /// 能力，如 `{ "state": {}, "user": {} }`。类型作品是类型的能力加上作品自己声明的（同名的用作品的设置）
    #[schema(value_type = Object)]
    pub capabilities: Value,
    pub created_by: Option<String>,
    /// 创建者（带名字）；创建者的账号不在了时名字是空字符串
    pub creator: Option<AuthorRef>,
    pub created_at: i64,
    pub updated_at: i64,
    /// 网页里的地址
    pub url: String,
    /// 最新版（带文件清单）
    pub version: VersionView,
    /// 页面请求（`agent` 能力）交给的 agent：声明里指定的名字，否则最新版的作者、作品的创建者里是 agent 的那个；都不是时 null
    pub agent: Option<AuthorRef>,
    /// 服务器提供的功能（宿主据此决定 `use()` 给不给）
    pub features: Features,
}

/// 列作品的参数（`GET /workspaces/{ws}/artifacts`）。
#[derive(Clone, Debug, Default)]
pub struct ListArtifacts {
    /// 排序：只有 `updated`（默认，最近更新的在前）
    pub sort: Option<String>,
    /// 类型 id；`html` 表示自由 HTML 作品；不给是全部
    pub type_id: Option<String>,
    /// 标题里含这段（不分大小写）
    pub q: Option<String>,
    /// 上一页返回的 cursor
    pub cursor: Option<String>,
    /// 1–200，默认 50
    pub limit: Option<i64>,
}

/// 工作区里的作品，最近更新的在前。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct ArtifactList {
    pub artifacts: Vec<ArtifactView>,
    /// 还有下一页时，把它原样作为 `cursor` 传回来；没有了是 null
    pub cursor: Option<String>,
}

/// 服务器这边配没配的功能。
#[derive(Serialize, Clone, Copy, Debug, utoipa::ToSchema)]
pub struct Features {
    /// 配了模型（`OAA_LLM_*`），`sample` 能用
    pub sample: bool,
}

/// 共享状态里的一条。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct StateEntry {
    pub key: String,
    /// 任意 JSON
    #[schema(value_type = Object)]
    pub value: Value,
    /// 这个键的修订号，从 1 起，每次写 +1
    pub rev: i64,
    /// 建这个键的人（删掉再建算新建；写入规则 `own` 按它判断；公开链接里是 null）
    pub created_by: Option<AuthorRef>,
    pub updated_at: i64,
    /// 最后写的人（公开链接里是 null）
    pub updated_by: Option<AuthorRef>,
}

/// 内容票据。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct Ticket {
    /// `index.html` 的完整地址（`{内容域名}/c/{票据}/index.html`）
    pub url: String,
    /// 宿主桥认运行时用的通道号
    pub channel: String,
    pub version: i64,
    /// 过期时间（unix 秒）
    pub expires_at: i64,
}

/// 上传的资源。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct AssetView {
    pub id: String,
    pub name: String,
    pub size: i64,
    pub mime: String,
    /// 页面里可用的相对地址 `__oaa/files/{id}/{name}`（运行时补全成绝对地址）
    pub url: String,
}

// ---- 票据 ----

/// 票据里看的人：登录的用户，或公开分享。
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Viewer {
    User(String),
    Share(String),
}

impl Viewer {
    pub fn code(&self) -> String {
        match self {
            Viewer::User(id) => format!("u{id}"),
            Viewer::Share(id) => format!("s{id}"),
        }
    }

    fn parse(s: &str) -> Option<Viewer> {
        let (k, id) = s.split_at_checked(1)?;
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return None;
        }
        match k {
            "u" => Some(Viewer::User(id.into())),
            "s" => Some(Viewer::Share(id.into())),
            _ => None,
        }
    }
}

/// 验过的票据。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TicketInfo {
    pub artifact_id: String,
    pub seq: i64,
    pub viewer: Viewer,
    pub exp: i64,
}

/// 验票据失败（都回 403）。
#[derive(Debug, PartialEq, Eq)]
pub enum TicketError {
    /// 格式、签名不对
    Bad,
    Expired,
    /// 作品删了、分享撤销了
    Revoked,
}

// ---- 校验 ----

fn bad_path(path: &str, why: &str) -> Error {
    Error::BadRequest(format!("路径「{path}」不对：{why}"))
}

/// 作品里的文件路径：UTF-8，≤ 512 字节；不以 `/` 开头或结尾；没有空段、`.`、`..`、`\`、控制字符；不以 `__oaa/` 开头。
pub fn check_path(path: &str) -> Result<()> {
    if path.is_empty() {
        return Err(Error::BadRequest("路径不能是空的".into()));
    }
    if path.len() > 512 {
        return Err(bad_path(path, "超过 512 字节"));
    }
    if path.starts_with('/') || path.ends_with('/') {
        return Err(bad_path(path, "不能以 / 开头或结尾"));
    }
    if path.contains('\\') {
        return Err(bad_path(path, "不能有反斜杠"));
    }
    if path.chars().any(char::is_control) {
        return Err(bad_path(path, "不能有控制字符"));
    }
    if path
        .split('/')
        .any(|s| s.is_empty() || s == "." || s == "..")
    {
        return Err(bad_path(path, "不能有空段、. 或 .."));
    }
    if path.starts_with(RESERVED) {
        return Err(bad_path(path, "__oaa/ 开头的路径是保留的"));
    }
    Ok(())
}

/// 状态的键：1–256 个字符，不含控制字符。
pub fn check_key(key: &str) -> Result<()> {
    let n = key.chars().count();
    if n == 0 || n > 256 {
        return Err(Error::BadRequest("状态的键要 1–256 个字符".into()));
    }
    if key.chars().any(char::is_control) {
        return Err(Error::BadRequest("状态的键不能有控制字符".into()));
    }
    Ok(())
}

/// 按扩展名的类型；文本类型带 `; charset=utf-8`。
pub fn mime_for(path: &str) -> String {
    let m = mime_guess::from_path(path)
        .first_raw()
        .unwrap_or("application/octet-stream");
    if is_text_mime(m) {
        format!("{m}; charset=utf-8")
    } else {
        m.to_string()
    }
}

/// 文本类型（读的时候按 UTF-8 给 agent 看，服务时带 charset）。
pub fn is_text_mime(m: &str) -> bool {
    let m = m.split(';').next().unwrap_or("").trim();
    m.starts_with("text/")
        || matches!(
            m,
            "application/javascript"
                | "application/json"
                | "application/xml"
                | "application/xhtml+xml"
                | "application/manifest+json"
                | "application/ld+json"
                | "application/x-javascript"
                | "image/svg+xml"
        )
}

/// 能力声明：对象（`{"state": {}}`），也接受名字的数组（`["state", "user"]`）；值是 true / null 当 `{}`，false 当没声明。
pub fn normalize_capabilities(v: &Value) -> Result<Value> {
    let known = |k: &str| -> Result<()> {
        if CAPABILITIES.contains(&k) {
            Ok(())
        } else {
            Err(Error::BadRequest(format!(
                "不认识的能力 {k}（能用的：{}）",
                CAPABILITIES.join("、")
            )))
        }
    };
    let mut out = serde_json::Map::new();
    match v {
        Value::Null => {}
        Value::Array(a) => {
            for x in a {
                let k = x.as_str().ok_or_else(|| {
                    Error::BadRequest("capabilities 要是对象，如 {\"state\": {}}".into())
                })?;
                known(k)?;
                out.insert(k.into(), json!({}));
            }
        }
        Value::Object(m) => {
            for (k, x) in m {
                known(k)?;
                match x {
                    Value::Object(_) => {
                        out.insert(k.clone(), x.clone());
                    }
                    Value::Bool(true) | Value::Null => {
                        out.insert(k.clone(), json!({}));
                    }
                    Value::Bool(false) => {}
                    _ => {
                        return Err(Error::BadRequest(format!("能力 {k} 的设置要是对象")));
                    }
                }
            }
        }
        _ => {
            return Err(Error::BadRequest(
                "capabilities 要是对象，如 {\"state\": {}}".into(),
            ));
        }
    }
    // 有自己的设置的：检查并补全
    for (k, x) in out.iter_mut() {
        match k.as_str() {
            "state" => *x = normalize_state(x)?,
            "db" => *x = crate::artifact_db::normalize_db(x)?,
            "databases" => *x = normalize_databases(x)?,
            "agent" => *x = normalize_agent(x)?,
            // content（M3）：页面读写作品自己的文件，没有设置
            "content" => *x = json!({}),
            _ => {}
        }
    }
    let v = Value::Object(out);
    if v.to_string().len() > 16 << 10 {
        return Err(Error::BadRequest("能力声明太大了".into()));
    }
    Ok(v)
}

/// `state` 的写入规则最多几条、前缀最长几个字符。
const MAX_STATE_RULES: usize = 50;
const MAX_STATE_PREFIX: usize = 200;

/// `state`：`{ write?, rules? }`（都不写是 `{}`，等于全用默认）。`rules` 是键的前缀 → 规则，`write` 是没有前缀对得上时的规则
/// （默认 editors）。规则只认 editors、own、all（agent 本来就不受限，没有 none）。只留这两项，`rules` 空的不留。
fn normalize_state(v: &Value) -> Result<Value> {
    fn rule(x: &Value) -> Option<&'static str> {
        match x.as_str()? {
            "editors" => Some("editors"),
            "own" => Some("own"),
            "all" => Some("all"),
            _ => None,
        }
    }
    let mut out = serde_json::Map::new();
    match v.get("write") {
        None | Some(Value::Null) => {}
        Some(x) => {
            let r = rule(x).ok_or_else(|| {
                Error::BadRequest(format!("state.write 不认识：{x}（能用 editors、own、all）"))
            })?;
            out.insert("write".into(), json!(r));
        }
    }
    match v.get("rules") {
        None | Some(Value::Null) => {}
        Some(Value::Object(m)) => {
            if m.len() > MAX_STATE_RULES {
                return Err(Error::BadRequest(format!(
                    "state.rules 最多 {MAX_STATE_RULES} 条"
                )));
            }
            let mut rules = serde_json::Map::new();
            for (p, x) in m {
                if p.chars().count() > MAX_STATE_PREFIX {
                    return Err(Error::BadRequest(format!(
                        "state.rules 的前缀最长 {MAX_STATE_PREFIX} 个字符"
                    )));
                }
                let quoted = json!(p);
                let r = rule(x).ok_or_else(|| {
                    Error::BadRequest(format!(
                        "state.rules 里前缀 {quoted} 的规则不认识：{x}（能用 editors、own、all）"
                    ))
                })?;
                rules.insert(p.clone(), json!(r));
            }
            if !rules.is_empty() {
                out.insert("rules".into(), Value::Object(rules));
            }
        }
        Some(_) => {
            return Err(Error::BadRequest(
                "state.rules 要是对象：键的前缀 → 规则，如 {\"votes/\": \"own\"}".into(),
            ));
        }
    }
    Ok(Value::Object(out))
}

/// 一个状态键的写入规则是从声明的哪里来的（错误信息里说明是哪条）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StateRuleFrom {
    /// `rules` 里的这个前缀
    Prefix(String),
    /// `write`
    Write,
    /// 都没写：默认的 editors
    Default,
}

/// 写这个键用哪条规则：`rules` 里对得上的最长前缀；没有对得上的用 `write`；都没写是 editors。只会是 all、own、editors。
pub fn state_rule(caps: &Value, key: &str) -> (Rule, StateRuleFrom) {
    let parse = |v: &Value| match v.as_str() {
        Some("all") => Rule::All,
        Some("own") => Rule::Own,
        _ => Rule::Editors,
    };
    let st = caps.get("state");
    let best = st
        .and_then(|s| s.get("rules"))
        .and_then(Value::as_object)
        .and_then(|m| {
            m.iter()
                .filter(|(p, _)| key.starts_with(p.as_str()))
                .max_by_key(|(p, _)| p.len())
        });
    if let Some((p, r)) = best {
        return (parse(r), StateRuleFrom::Prefix(p.clone()));
    }
    match st.and_then(|s| s.get("write")) {
        Some(w) if !w.is_null() => (parse(w), StateRuleFrom::Write),
        _ => (Rule::Editors, StateRuleFrom::Default),
    }
}

/// 违反 editors 规则：说明是哪条规则。
fn state_editors_only(key: &str, from: &StateRuleFrom) -> Error {
    Error::Forbidden(match from {
        StateRuleFrom::Prefix(p) => {
            let p = json!(p);
            format!(
                "只有对作品有编辑权限的人能写状态 {key}（声明里 state.rules 的前缀 {p} 是 editors）"
            )
        }
        StateRuleFrom::Write => {
            format!("只有对作品有编辑权限的人能写状态 {key}（声明里 state.write 是 editors）")
        }
        StateRuleFrom::Default => format!(
            "只有对作品有编辑权限的人能写状态 {key}（共享状态默认是 editors，声明里的 state.write、state.rules 可以放开）"
        ),
    })
}

/// 违反 own 规则（键是别人建的）：说明是哪条规则。
fn state_not_owner(key: &str, from: &StateRuleFrom) -> Error {
    Error::Forbidden(match from {
        StateRuleFrom::Prefix(p) => {
            let p = json!(p);
            format!(
                "状态 {key} 是别人建的，只有建它的人能改、删（声明里 state.rules 的前缀 {p} 是 own）"
            )
        }
        _ => format!("状态 {key} 是别人建的，只有建它的人能改、删（声明里 state.write 是 own）"),
    })
}

/// `databases`：`{ ids: [库的 page_id], write: bool }`。
fn normalize_databases(v: &Value) -> Result<Value> {
    let mut ids: Vec<String> = Vec::new();
    match v.get("ids") {
        None | Some(Value::Null) => {}
        Some(Value::Array(a)) => {
            for x in a {
                match x.as_str().map(str::trim) {
                    Some(id) if !id.is_empty() && id.len() <= 64 => {
                        if !ids.iter().any(|i| i == id) {
                            ids.push(id.to_string());
                        }
                    }
                    _ => {
                        return Err(Error::BadRequest(
                            "databases.ids 要是库的 page_id 的数组".into(),
                        ));
                    }
                }
            }
        }
        Some(_) => {
            return Err(Error::BadRequest(
                "databases.ids 要是库的 page_id 的数组".into(),
            ));
        }
    }
    if ids.len() > 50 {
        return Err(Error::BadRequest("databases 最多列 50 个库".into()));
    }
    let write = match v.get("write") {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => {
            return Err(Error::BadRequest(
                "databases.write 要是 true 或 false".into(),
            ));
        }
    };
    Ok(json!({ "ids": ids, "write": write }))
}

/// `agent`：`{}` 或 `{ name }`（交给工作区里叫这个名字的 agent）。
fn normalize_agent(v: &Value) -> Result<Value> {
    match v.get("name") {
        None | Some(Value::Null) => Ok(json!({})),
        Some(Value::String(n)) if !n.trim().is_empty() && n.chars().count() <= 100 => {
            Ok(json!({ "name": n.trim() }))
        }
        Some(_) => Err(Error::BadRequest(
            "agent.name 要是 agent 的名字（1–100 个字符）".into(),
        )),
    }
}

/// 声明了这个能力没有。
pub fn declared(caps: &Value, name: &str) -> bool {
    caps.get(name)
        .is_some_and(|v| !v.is_null() && v != &json!(false))
}

/// 声明里 `databases.ids` 列出的库（没声明、没列是空的）。
pub fn declared_databases(caps: &Value) -> Vec<String> {
    caps.get("databases")
        .and_then(|d| d.get("ids"))
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

/// 声明了的能力名（按 [`CAPABILITIES`] 的顺序）。
pub fn declared_names(caps: &Value) -> Vec<&'static str> {
    CAPABILITIES
        .iter()
        .copied()
        .filter(|c| declared(caps, c))
        .collect()
}

pub(crate) fn not_declared(cap: &str) -> Error {
    Error::coded(
        403,
        "capability_not_declared",
        format!("作品没有声明 {cap} 能力"),
        json!({ "capability": cap }),
    )
}

fn too_large(msg: String) -> Error {
    Error::coded(413, "too_large", msg, Value::Null)
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// 内容的 SHA-256（十六进制）。
pub(crate) fn sha256_hex(data: &[u8]) -> String {
    hex(&Sha256::digest(data))
}

/// base64：标准或网址字母表都认，补不补 `=` 都行，忽略空白。
fn decode_b64(s: &str) -> Option<Vec<u8>> {
    let cfg = GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent);
    let clean: String = s.chars().filter(|c| !c.is_whitespace()).collect();
    GeneralPurpose::new(&base64::alphabet::STANDARD, cfg)
        .decode(&clean)
        .or_else(|_| GeneralPurpose::new(&base64::alphabet::URL_SAFE, cfg).decode(&clean))
        .ok()
}

// ---- HTML ----

/// `<title>` 里的字（建作品没给标题时用）。
pub fn html_title(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let i = lower.find("<title")?;
    let start = i + lower[i..].find('>')? + 1;
    let end = start + lower[start..].find("</title")?;
    let t = decode_entities(&html[start..end]);
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    (!t.is_empty()).then(|| t.chars().take(200).collect())
}

fn decode_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    s.replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

/// HTML 里给人看的字：去掉标签、注释、`<script>`、`<style>`，空白合并。最多 `max` 个字符（搜索索引用）。
pub fn html_text(html: &str, max: usize) -> String {
    let lower = html.to_ascii_lowercase();
    let b = html.as_bytes();
    let mut out = String::new();
    let mut i = 0;
    let mut last = 0;
    let push = |out: &mut String, s: &str| {
        for w in decode_entities(s).split_whitespace() {
            if !out.is_empty() {
                out.push(' ');
            }
            out.push_str(w);
        }
    };
    while i < b.len() {
        if b[i] != b'<' {
            i += 1;
            continue;
        }
        push(&mut out, &html[last..i]);
        if out.len() >= max * 4 {
            break;
        }
        let rest = &lower[i..];
        let skip_to = if rest.starts_with("<!--") {
            rest.find("-->").map(|j| i + j + 3)
        } else if rest.starts_with("<script") || rest.starts_with("<style") {
            let close = if rest.starts_with("<script") {
                "</script"
            } else {
                "</style"
            };
            rest.find(close)
                .map(|j| i + j)
                .and_then(|j| lower[j..].find('>').map(|k| j + k + 1))
        } else {
            rest.find('>').map(|j| i + j + 1)
        };
        i = skip_to.unwrap_or(b.len());
        last = i;
    }
    if last < b.len() && i >= b.len() {
        push(&mut out, &html[last.min(b.len())..]);
    }
    if out.chars().count() > max {
        out = out.chars().take(max).collect();
    }
    out
}

/// 一段替换要找的地方：恰好一处给位置；找不到、不止一处给原因。
fn find_once(text: &str, old: &str) -> std::result::Result<usize, &'static str> {
    let Some(i) = text.find(old) else {
        return Err("not_found");
    };
    let step = old.chars().next().map_or(1, char::len_utf8);
    if text[i + step..].contains(old) {
        return Err("ambiguous");
    }
    Ok(i)
}

/// 按顺序在文本上做替换；有一段不满足就整次不生效（422 `edit_not_applied`，index 从 0 数）。
pub fn apply_edits(text: &str, edits: &[TextEdit]) -> Result<String> {
    if edits.is_empty() {
        return Err(Error::BadRequest("edits 是空的".into()));
    }
    let mut cur = text.to_string();
    for (i, e) in edits.iter().enumerate() {
        let n = (i + 1).to_string();
        if e.old_text.is_empty() {
            return Err(Error::coded(
                422,
                "edit_not_applied",
                format!("第 {n} 段的 old_text 是空的"),
                json!({ "index": i, "reason": "not_found" }),
            ));
        }
        match find_once(&cur, &e.old_text) {
            Ok(at) => cur.replace_range(at..at + e.old_text.len(), &e.new_text),
            Err(reason) => {
                let msg = if reason == "not_found" {
                    format!("第 {n} 段的 old_text 在文件里找不到（要和文件原文一字不差，包括空白）")
                } else {
                    format!("第 {n} 段的 old_text 在文件里出现了不止一次，多带一些上下文让它唯一")
                };
                return Err(Error::coded(
                    422,
                    "edit_not_applied",
                    msg,
                    json!({ "index": i, "reason": reason }),
                ));
            }
        }
    }
    Ok(cur)
}

// ---- zip ----

/// zip → 文件（去掉 `__MACOSX/`、`.DS_Store` 和目录；所有文件都在同一个顶层目录下时去掉这一层）。
pub(crate) fn unzip(data: &[u8], lim: &Limits, max_file: usize) -> Result<Vec<(String, Vec<u8>)>> {
    use std::io::Read;
    let bad = |e: zip::result::ZipError| Error::BadRequest(format!("zip 读不出来：{e}"));
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(data)).map_err(bad)?;
    let mut out: Vec<(String, Vec<u8>)> = Vec::new();
    let mut total: u64 = 0;
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(bad)?;
        if f.is_dir() {
            continue;
        }
        let name = f.name().map_err(bad)?.trim_start_matches("./").to_string();
        if name.starts_with("__MACOSX/") || name.rsplit('/').next() == Some(".DS_Store") {
            continue;
        }
        if out.len() >= lim.max_files {
            return Err(too_large(format!("一个版本最多 {} 个文件", lim.max_files)));
        }
        // 按实际解出来的算（声明的大小可能是假的）
        let cap = (max_file as u64).min(lim.max_total - total.min(lim.max_total)) + 1;
        let mut buf = Vec::new();
        f.by_ref()
            .take(cap)
            .read_to_end(&mut buf)
            .map_err(|e| Error::BadRequest(format!("zip 读不出来：{e}")))?;
        if buf.len() > max_file {
            return Err(too_large(format!(
                "文件 {name} 太大（单个文件最多 {} MB）",
                max_file >> 20
            )));
        }
        total += buf.len() as u64;
        if total > lim.max_total {
            return Err(too_large(format!(
                "一个版本的文件合计不能超过 {} MB",
                lim.max_total >> 20
            )));
        }
        out.push((name, buf));
    }
    // 同一个顶层目录：去掉
    let top = out
        .first()
        .and_then(|(n, _)| n.split_once('/'))
        .map(|(d, _)| format!("{d}/"));
    if let Some(top) = top
        && out.iter().all(|(n, _)| n.starts_with(&top))
    {
        for (n, _) in out.iter_mut() {
            *n = n[top.len()..].to_string();
        }
    }
    Ok(out)
}

/// 打 zip（文本类型压缩，别的原样存）。
fn zip_files(files: Vec<(ArtifactFile, Vec<u8>)>) -> Result<Vec<u8>> {
    use std::io::Write;
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let err = |e: zip::result::ZipError| Error::Internal(e.to_string());
    for (f, data) in files {
        let method = if is_text_mime(&f.mime) {
            zip::CompressionMethod::Deflated
        } else {
            zip::CompressionMethod::Stored
        };
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(method)
            .large_file(data.len() as u64 >= u32::MAX as u64);
        w.start_file(f.path.as_str(), opts).map_err(err)?;
        w.write_all(&data)
            .map_err(|e| Error::Internal(e.to_string()))?;
    }
    Ok(w.finish().map_err(err)?.into_inner())
}

// ---- Core ----

/// 共享状态的一条（库里的行 + 写的人）。
async fn state_view(
    core: &Core,
    s: StateRow,
    cache: &mut HashMap<String, AuthorRef>,
) -> StateEntry {
    let mut person = async |u: &Option<String>| match u {
        Some(u) => Some(core.author_ref(cache, u).await),
        None => None,
    };
    let created_by = person(&s.created_by).await;
    let updated_by = person(&s.updated_by).await;
    StateEntry {
        value: serde_json::from_str(&s.value).unwrap_or(Value::Null),
        key: s.key,
        rev: s.rev,
        created_by,
        updated_at: s.updated_at,
        updated_by,
    }
}

impl Core {
    /// 作品和调用者的角色（不含回收站里的）。不是作品报不存在。
    pub async fn artifact_for(
        &self,
        id: &str,
        who: &Principal,
        write: bool,
    ) -> Result<(Page, ArtifactRow, Role)> {
        let (page, role) = self.page_for(id, who, write).await?;
        if page.kind != KIND {
            return Err(Error::NotFound(format!("作品 {id} 不存在")));
        }
        // 类型作品带上类型的能力（见 types::merge_caps）
        let row = self
            .artifact_row(&page)
            .await?
            .ok_or_else(|| Error::NotFound(format!("作品 {id} 不存在")))?;
        Ok((page, row, role))
    }

    /// 能看就能参与（写状态、传资源、评论）；read 范围的 agent 不行。
    pub(crate) fn take_part(who: &Principal, role: Role) -> Result<()> {
        if who.kind == PrincipalKind::Agent && !role.can_write() {
            return Err(Error::Forbidden("只读权限".into()));
        }
        Ok(())
    }

    /// 共享状态的写入规则（声明里 state 的 write / rules，见 [`state_rule`]）。agent 不受限。
    /// 规则是 own 时给出 Some(自己)：键已经有了的话要是自己建的（存储在写的同一个事务里查）。
    fn state_write_check(
        who: &Principal,
        role: Role,
        row: &ArtifactRow,
        key: &str,
    ) -> Result<(Option<String>, StateRuleFrom)> {
        let (rule, from) = state_rule(&row.capabilities, key);
        if who.kind == PrincipalKind::Agent {
            return Ok((None, from));
        }
        match rule {
            Rule::All => Ok((None, from)),
            Rule::Own => Ok((Some(who.user_id.clone()), from)),
            Rule::Editors if role.can_write() => Ok((None, from)),
            _ => Err(state_editors_only(key, &from)),
        }
    }

    /// 网页会话要求作品声明过这个能力；agent 不受限（可以先写数据再声明）。
    pub(crate) fn require_declared(who: &Principal, row: &ArtifactRow, cap: &str) -> Result<()> {
        if who.kind != PrincipalKind::Agent && !declared(&row.capabilities, cap) {
            return Err(not_declared(cap));
        }
        Ok(())
    }

    /// 某一版（不给是最新版）。
    async fn version_of(&self, row: &ArtifactRow, version: Option<i64>) -> Result<ArtifactVersion> {
        let seq = version.unwrap_or(row.live_version);
        self.storage
            .artifact_version(&row.page_id, seq)
            .await?
            .ok_or_else(|| Error::NotFound(format!("作品 {} 没有 v{seq}", row.page_id)))
    }

    pub async fn version_view(
        &self,
        v: &ArtifactVersion,
        with_files: bool,
        cache: &mut HashMap<String, AuthorRef>,
    ) -> VersionView {
        let author = match &v.created_by {
            Some(u) => Some(self.author_ref(cache, u).await),
            None => None,
        };
        VersionView {
            seq: v.seq,
            label: v.label.clone(),
            created_at: v.created_at,
            author,
            file_count: v.files.len(),
            size: v.files.iter().map(|f| f.size).sum(),
            files: with_files.then(|| v.files.clone()),
            type_version: v.type_version.clone(),
        }
    }

    /// 作品的视图。`row` 的能力是作品自己的还是合并过的都行（合并两次结果一样）。
    pub async fn artifact_view(
        &self,
        page: &Page,
        row: &ArtifactRow,
        live: &ArtifactVersion,
    ) -> ArtifactView {
        let pkg = self
            .artifact_pkg(&page.workspace_id, row)
            .await
            .ok()
            .flatten();
        let capabilities = match &pkg {
            Some(p) => crate::types::merge_caps(&p.meta.capabilities, &row.capabilities),
            None => row.capabilities.clone(),
        };
        let eff = ArtifactRow {
            capabilities: capabilities.clone(),
            ..row.clone()
        };
        let mut cache = HashMap::new();
        let creator = match &page.created_by {
            Some(u) => Some(self.author_ref(&mut cache, u).await),
            None => None,
        };
        ArtifactView {
            id: page.id.clone(),
            workspace_id: page.workspace_id.clone(),
            parent_id: page.parent_id.clone(),
            title: page.title.clone(),
            icon: page.icon.clone(),
            kind: KIND.into(),
            type_id: row.type_id.clone(),
            type_major: row.type_major,
            type_: Self::type_ref(row, pkg.as_deref()),
            live_version: row.live_version,
            capabilities,
            created_by: page.created_by.clone(),
            creator,
            created_at: page.created_at,
            updated_at: page.updated_at,
            url: self.notes.page_url(&page.id),
            version: self.version_view(live, true, &mut cache).await,
            agent: self
                .artifact_agent(page, &eff, live)
                .await
                .ok()
                .flatten()
                .map(|a| AuthorRef {
                    kind: PrincipalKind::Agent,
                    id: a.id,
                    name: a.name,
                }),
            features: Features {
                sample: self.sample_enabled(&page.workspace_id).await,
            },
        }
    }

    /// 页面请求交给谁（约定 §4）：声明了 `agent.name` 就找工作区里叫这个名字的 agent；
    /// 否则最新版的作者（是 agent 时），再否则作品的创建者（是 agent 时）。只算没撤销、能写的。
    pub(crate) async fn artifact_agent(
        &self,
        page: &Page,
        row: &ArtifactRow,
        live: &ArtifactVersion,
    ) -> Result<Option<Agent>> {
        let ok =
            |a: &Agent| a.workspace_id == page.workspace_id && a.active() && a.scope.can_write();
        if let Some(name) = row
            .capabilities
            .get("agent")
            .and_then(|a| a.get("name"))
            .and_then(Value::as_str)
        {
            let agents: Vec<Agent> = self
                .storage
                .agents(&page.workspace_id)
                .await?
                .into_iter()
                .filter(|a| ok(a))
                .collect();
            // 名字先精确匹配，再不分大小写
            let hit = agents
                .iter()
                .find(|a| a.name == name)
                .or_else(|| agents.iter().find(|a| a.name.eq_ignore_ascii_case(name)));
            return Ok(hit.cloned());
        }
        for id in [live.created_by.as_ref(), page.created_by.as_ref()]
            .into_iter()
            .flatten()
        {
            if let Some(a) = self.storage.agent(id).await?
                && ok(&a)
            {
                return Ok(Some(a));
            }
        }
        Ok(None)
    }

    /// 防越权（约定 §3）：声明 `databases` 的人要能读列出的库（`write: true` 时要能写），
    /// 库要和作品在同一个工作区。否则 400 `invalid_capabilities`。
    async fn check_databases(
        &self,
        workspace_id: &str,
        who: &Principal,
        caps: &Value,
    ) -> Result<()> {
        let Some(d) = caps.get("databases") else {
            return Ok(());
        };
        let write = d.get("write").and_then(Value::as_bool).unwrap_or(false);
        let ids = d
            .get("ids")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for id in ids.iter().filter_map(Value::as_str) {
            let bad = |why: String| {
                Error::coded(
                    400,
                    "invalid_capabilities",
                    format!("databases 里的 {id} 不能用：{why}"),
                    json!({ "capability": "databases", "id": id }),
                )
            };
            // 别的工作区的库和不存在的一样报，不透露别处有没有
            match self.storage.page(id).await? {
                Some(p)
                    if p.deleted_at.is_none()
                        && p.kind == "database"
                        && p.workspace_id == workspace_id => {}
                _ => {
                    return Err(bad("找不到这个库，或者它不在作品所在的工作区".into()));
                }
            }
            match self.page_for(id, who, write).await {
                Ok(_) => {}
                // 看不到的库和不存在的一样（不透露有没有）
                Err(Error::NotFound(_)) => {
                    return Err(bad("找不到这个库，或者它不在作品所在的工作区".into()));
                }
                Err(Error::Forbidden(_) | Error::Unauthorized(_)) => {
                    return Err(bad(if write {
                        "你没有这个库的写权限".into()
                    } else {
                        "你没有这个库的读权限".into()
                    }));
                }
                Err(e) => return Err(e),
            }
        }
        Ok(())
    }

    /// 进作品的 room（约定 §2）：能看作品、能参与（read 范围的 agent 不行）；网页会话要求声明了 `room`。
    pub async fn room_access(&self, id: &str, who: &Principal) -> Result<Page> {
        let (page, row, role) = self.artifact_for(id, who, false).await?;
        Self::take_part(who, role)?;
        Self::require_declared(who, &row, "room")?;
        Ok(page)
    }

    /// 作品（最新版带文件清单）。
    pub async fn get_artifact(&self, id: &str, who: &Principal) -> Result<ArtifactView> {
        let (page, row, _) = self.artifact_for(id, who, false).await?;
        let live = self.version_of(&row, None).await?;
        Ok(self.artifact_view(&page, &row, &live).await)
    }

    /// 工作区里的作品（不含回收站里的），按更新时间倒序；只列调用者看得到的。
    pub async fn list_artifacts(
        &self,
        workspace_id: &str,
        who: &Principal,
        a: ListArtifacts,
    ) -> Result<ArtifactList> {
        self.require(workspace_id, who, false).await?;
        if !matches!(
            a.sort.as_deref().map(str::trim),
            None | Some("") | Some("updated")
        ) {
            return Err(Error::BadRequest("sort 只支持 updated".into()));
        }
        let limit = a.limit.unwrap_or(50);
        if !(1..=200).contains(&limit) {
            return Err(Error::BadRequest("limit 要在 1 到 200 之间".into()));
        }
        let after = match a.cursor.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
            None => None,
            Some(c) => {
                let parsed = c
                    .split_once('.')
                    .and_then(|(t, id)| Some((t.parse::<i64>().ok()?, id.to_string())))
                    .filter(|(_, id)| !id.is_empty());
                Some(parsed.ok_or_else(|| {
                    Error::BadRequest("cursor 不对：用上一页返回的 cursor".into())
                })?)
            }
        };
        let type_id = match a.type_id.as_deref().map(str::trim) {
            None | Some("") => None,
            Some("html") => Some(String::new()),
            Some(t) => Some(t.to_string()),
        };
        let q =
            a.q.as_deref()
                .map(str::trim)
                .filter(|q| !q.is_empty())
                .map(str::to_string);
        // 看不到的跳过：不够一页就接着往后取
        let filter = self.node_filter(workspace_id, who).await?;
        let mut rows = Vec::new();
        let mut after = after;
        loop {
            let batch = self
                .storage
                .artifact_list(
                    workspace_id,
                    ArtifactScan {
                        type_id: type_id.clone(),
                        q: q.clone(),
                        after: after.clone(),
                        limit: limit + 1,
                    },
                )
                .await?;
            let full = batch.len() as i64 > limit;
            for (p, r) in batch {
                after = Some((p.updated_at, p.id.clone()));
                if filter.can_see(self, &p.id).await? {
                    rows.push((p, r));
                }
            }
            if !full || rows.len() as i64 > limit {
                break;
            }
        }
        let more = rows.len() as i64 > limit;
        rows.truncate(limit as usize);
        let cursor = if more {
            rows.last()
                .map(|(p, _)| format!("{}.{}", p.updated_at, p.id))
        } else {
            None
        };
        let mut artifacts = Vec::with_capacity(rows.len());
        for (page, row) in rows {
            if let Some(live) = self
                .storage
                .artifact_version(&page.id, row.live_version)
                .await?
            {
                artifacts.push(self.artifact_view(&page, &row, &live).await);
            }
        }
        Ok(ArtifactList { artifacts, cursor })
    }

    /// 存一个文件的内容：算哈希，没存过的放进 blob 存储。返回清单项和要记进 blobs 表的信息。
    pub(crate) async fn store_file(
        &self,
        path: String,
        data: Vec<u8>,
    ) -> Result<(ArtifactFile, BlobInfo)> {
        let max = self.media.max_upload;
        if data.len() > max {
            return Err(too_large(format!(
                "文件 {path} 太大（单个文件最多 {} MB）",
                max >> 20
            )));
        }
        let hash = hex(&Sha256::digest(&data));
        let mime = mime_for(&path);
        let size = data.len() as i64;
        let blob = BlobInfo {
            hash: hash.clone(),
            size,
            mime: mime.split(';').next().unwrap_or("").trim().to_string(),
            width: None,
            height: None,
            blurhash: None,
            duration_ms: None,
        };
        if self.storage.blob(&hash).await?.is_none() {
            // 在内容的锁里写、马上记进 blobs 表（之后的事务里照旧 INSERT OR IGNORE）：彻底删除后在后台删同样的内容时
            // 看得到它又有人用了，不会把刚写进来的删掉（M5 安全修复第三轮）
            let _gate = self.media.gate(&hash).await;
            if self.storage.blob(&hash).await?.is_none() {
                self.media.blobs.put(&hash, data).await?;
                self.storage.put_blob(blob.clone()).await?;
            }
        }
        Ok((
            ArtifactFile {
                path,
                size,
                mime,
                hash,
            },
            blob,
        ))
    }

    /// 输入的文件 → 解码、校验路径、存内容。同一路径给两次报错。第三项：文本文件里引用的上传文件（发布以后认领用）。
    async fn store_inputs(&self, files: Vec<FileInput>, place: Placing<'_>) -> Result<Stored> {
        let mut decoded = Vec::with_capacity(files.len());
        for f in files {
            check_path(&f.path)?;
            let data = match (f.content, f.content_base64) {
                (Some(c), None) => c.into_bytes(),
                (None, Some(b)) => decode_b64(&b).ok_or_else(|| {
                    Error::BadRequest(format!("文件 {} 的 content_base64 不是 base64", f.path))
                })?,
                _ => {
                    return Err(Error::BadRequest(format!(
                        "文件 {} 要给 content 或 content_base64（恰好一个）",
                        f.path
                    )));
                }
            };
            decoded.push((f.path, data));
        }
        self.store_raw(decoded, place).await
    }

    async fn store_raw(&self, files: Vec<(String, Vec<u8>)>, place: Placing<'_>) -> Result<Stored> {
        let lim = self.artifacts.limits();
        if files.len() > lim.max_files {
            return Err(too_large(format!("一个版本最多 {} 个文件", lim.max_files)));
        }
        let (files, refs) = match place {
            Some((ws, node, who)) => self.place_text_files(ws, node, who, files).await?,
            None => (files, Vec::new()),
        };
        let mut out = BTreeMap::new();
        let mut blobs = Vec::with_capacity(files.len());
        for (path, data) in files {
            check_path(&path)?;
            if out.contains_key(&path) {
                return Err(Error::BadRequest(format!("文件 {path} 给了两次")));
            }
            let (f, b) = self.store_file(path.clone(), data).await?;
            out.insert(path, f);
            blobs.push(b);
        }
        Ok((out, blobs, refs))
    }

    /// 发布前：文本文件里引用的上传文件（`__oaa/files/<id>`、`/api/v1/files/<id>`），归属别处、发布的人能读的复制一份
    /// 归到作品（新建时作品还没有：先不归属，建好以后认领），引用改成复制出来的。返回改写后的文件和所有引用的文件。
    async fn place_text_files(
        &self,
        ws: &str,
        node: Option<&str>,
        who: &Principal,
        files: Vec<(String, Vec<u8>)>,
    ) -> Result<(Vec<(String, Vec<u8>)>, Vec<String>)> {
        let mut refs: Vec<String> = Vec::new();
        for (path, data) in &files {
            if !is_text_mime(&mime_for(path)) {
                continue;
            }
            let Ok(text) = std::str::from_utf8(data) else {
                continue;
            };
            for id in crate::media::file_ids_in_text(text) {
                if !refs.contains(&id) {
                    refs.push(id);
                }
            }
        }
        let map = self.place_files(ws, node, who, &refs).await?;
        if map.is_empty() {
            return Ok((files, refs));
        }
        // 认领看改写以后的（新建作品时复制出来的还没有归属，建好以后归过去）
        let refs = refs
            .into_iter()
            .map(|r| map.get(&r).cloned().unwrap_or(r))
            .collect();
        let files = files
            .into_iter()
            .map(|(path, data)| {
                if !is_text_mime(&mime_for(&path)) {
                    return (path, data);
                }
                match String::from_utf8(data) {
                    Ok(t) => {
                        let t = crate::media::rewrite_file_ids(&t, &map);
                        (path, t.into_bytes())
                    }
                    Err(e) => (path, e.into_bytes()),
                }
            })
            .collect();
        Ok((files, refs))
    }

    /// 整个版本的检查：自由作品要有 index.html，类型作品要有主内容文件；文件数、合计大小不超。
    fn check_manifest(
        &self,
        files: &BTreeMap<String, ArtifactFile>,
        pkg: Option<&TypePackage>,
    ) -> Result<()> {
        let lim = self.artifacts.limits();
        match pkg {
            None if !files.contains_key(INDEX) => {
                return Err(Error::BadRequest("作品要有 index.html".into()));
            }
            Some(p) if !files.contains_key(&p.meta.content.index) => {
                return Err(crate::types::missing_index(p));
            }
            _ => {}
        }
        if files.len() > lim.max_files {
            return Err(too_large(format!("一个版本最多 {} 个文件", lim.max_files)));
        }
        let total: i64 = files.values().map(|f| f.size).sum();
        if total as u64 > lim.max_total {
            return Err(too_large(format!(
                "一个版本的文件合计不能超过 {} MB",
                lim.max_total >> 20
            )));
        }
        Ok(())
    }

    /// 新建时给的类型：不给是自由作品；原生类型（文档、数据库）走它们自己的接口。
    async fn type_for_new(
        &self,
        workspace_id: &str,
        type_id: Option<&str>,
    ) -> Result<Option<Arc<TypePackage>>> {
        let Some(t) = type_id.map(str::trim).filter(|t| !t.is_empty()) else {
            return Ok(None);
        };
        if crate::types::is_native(t) {
            return Err(Error::BadRequest(format!(
                "{t} 是原生类型，不是作品：文档、数据库用各自的接口建（MCP 的 create_from_type 可以建文档）"
            )));
        }
        match self.find_type(workspace_id, t, None).await? {
            Some(p) => Ok(Some(p)),
            None => Err(Error::NotFound(format!("类型 {t} 不存在"))),
        }
    }

    /// 能力声明的检查：类型作品的声明不能多出类型的；`databases` 的权限按合并后的算。
    async fn check_caps_for(
        &self,
        workspace_id: &str,
        who: &Principal,
        pkg: Option<&TypePackage>,
        own: &Value,
    ) -> Result<()> {
        match pkg {
            None => self.check_databases(workspace_id, who, own).await,
            Some(p) => {
                crate::types::check_own_caps(p, own)?;
                let merged = crate::types::merge_caps(&p.meta.capabilities, own);
                self.check_databases(workspace_id, who, &merged).await
            }
        }
    }

    /// 类型作品新建：模板里的文件，再盖上给的（同名的换掉）。
    async fn with_template(
        &self,
        pkg: &TypePackage,
        (given, mut blobs, refs): Stored,
    ) -> Result<Stored> {
        let mut files = BTreeMap::new();
        for (path, f) in pkg.template() {
            if given.contains_key(&path) {
                continue;
            }
            let data = self
                .type_data(pkg, &f.path)
                .await?
                .ok_or_else(|| Error::Internal(format!("类型的模板文件 {} 不见了", f.path)))?;
            let (nf, b) = self.store_file(path.clone(), data.to_vec()).await?;
            files.insert(path, nf);
            blobs.push(b);
        }
        files.extend(given);
        Ok((files, blobs, refs))
    }

    /// 发了新版本：通知、搜索；这一版文本文件里引用的、发布的人自己传的还没有归属的文件归到作品。
    async fn after_publish(
        &self,
        page: &Page,
        ver: &ArtifactVersion,
        who: &Principal,
        refs: Vec<String>,
    ) {
        self.events.emit(Event {
            workspace_id: page.workspace_id.clone(),
            name: "artifact.version",
            data: json!({
                "page_id": page.id,
                "seq": ver.seq,
                "author": { "id": who.user_id, "name": who.name, "kind": who.kind },
            }),
            to: crate::events::Audience::Node(page.id.clone()),
        });
        if let Ok(Some(p)) = self.storage.page(&page.id).await {
            self.events.page(EventKind::Updated, p);
        }
        if let Err(e) = self
            .claim_files(&page.workspace_id, &page.id, who, refs)
            .await
        {
            tracing::warn!(page = %page.id, "认领作品里引用的文件失败：{e}");
        }
    }

    /// 建作品（第 1 版）。自由作品没给标题用 index.html 的 `<title>`；类型作品用类型的名字，文件是模板盖上给的。
    pub async fn create_artifact(
        &self,
        workspace_id: &str,
        who: &Principal,
        a: NewArtifact,
    ) -> Result<ArtifactView> {
        // 先查一遍（存完文件、真建的时候在树锁里再查，见 create_from）
        drop(
            self.check_place(workspace_id, who, a.parent_id.as_deref())
                .await?,
        );
        let caps = match &a.capabilities {
            Some(c) => Some(normalize_capabilities(c)?),
            None => None,
        };
        let pkg = self
            .type_for_new(workspace_id, a.type_id.as_deref())
            .await?;
        if caps.is_some() || pkg.is_some() {
            let own = caps.clone().unwrap_or_else(|| json!({}));
            self.check_caps_for(workspace_id, who, pkg.as_deref(), &own)
                .await?;
        }
        let place = Some((workspace_id, None, who));
        let stored = match &pkg {
            None => self.store_inputs(a.files, place).await?,
            Some(p) => {
                for f in &a.files {
                    check_path(&f.path)?;
                    crate::types::check_own_path(p, &f.path)?;
                }
                let given = self.store_inputs(a.files, place).await?;
                self.with_template(p, given).await?
            }
        };
        self.create_from(
            workspace_id,
            who,
            NewMeta {
                title: a.title,
                icon: a.icon,
                parent_id: a.parent_id,
                caps,
                label: a.label,
            },
            stored,
            pkg.as_deref(),
        )
        .await
    }

    async fn create_from(
        &self,
        workspace_id: &str,
        who: &Principal,
        m: NewMeta,
        (files, blobs, refs): Stored,
        pkg: Option<&TypePackage>,
    ) -> Result<ArtifactView> {
        self.check_manifest(&files, pkg)?;
        if let Some(p) = pkg {
            self.check_index(p, &files).await?;
        }
        let title = match m
            .title
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
        {
            Some(t) => t,
            None => match pkg {
                Some(p) => p
                    .meta
                    .name
                    .get(self.lang_of(&who.user_id).await)
                    .to_string(),
                None => {
                    let index = &files[INDEX];
                    let html = self.media.read(&index.hash, Some((0, 64 << 10))).await?;
                    html_title(&String::from_utf8_lossy(&html)).unwrap_or_default()
                }
            },
        };
        // 标题也写进正文文档（改名走同步中心，和别的页面一样）
        let doc = PageDoc::new(oad_doc::server_client_id());
        doc.set_title(&title);
        // 真建之前在树锁里再查一遍上级（M5 安全修复第二轮）：前面存文件可能花了一阵
        let tree = self
            .check_place(workspace_id, who, m.parent_id.as_deref())
            .await?;
        let (page, row, ver) = self
            .storage
            .create_artifact(
                NewPage {
                    workspace_id: workspace_id.into(),
                    parent_id: m.parent_id,
                    place: Placement::Last,
                    title,
                    icon: m.icon,
                    created_by: Some(who.user_id.clone()),
                    initial_state: doc.encode_state(),
                    kind: KIND.into(),
                },
                NewArtifactVersion {
                    files: files.into_values().collect(),
                    blobs,
                    label: clean_label(m.label),
                    created_by: Some(who.user_id.clone()),
                    capabilities: m.caps.map(|c| c.to_string()),
                    type_version: pkg.map(|p| p.meta.version.clone()),
                    set_type: pkg.map(|p| (p.meta.id.clone(), p.major())),
                },
            )
            .await?;
        self.access.note_page(&page);
        drop(tree);
        self.events.page(EventKind::Created, page.clone());
        self.after_publish(&page, &ver, who, refs).await;
        Ok(self.artifact_view(&page, &row, &ver).await)
    }

    /// 导入：zip（所有文件都在同一个顶层目录下时去掉这一层）或单个文件（自由作品存成 index.html，
    /// 类型作品存成主内容文件）。类型作品的 zip 里没有一个文件在 `content.root` 下时，整体放进 `content.root`
    /// （导出的类型作品 zip 去掉顶层目录后就是这样）。
    #[allow(clippy::too_many_arguments)]
    pub async fn import_artifact(
        &self,
        workspace_id: &str,
        who: &Principal,
        title: Option<String>,
        parent_id: Option<String>,
        data: Vec<u8>,
        is_zip: bool,
        type_id: Option<&str>,
    ) -> Result<ArtifactView> {
        drop(
            self.check_place(workspace_id, who, parent_id.as_deref())
                .await?,
        );
        let pkg = self.type_for_new(workspace_id, type_id).await?;
        if let Some(p) = &pkg {
            self.check_caps_for(workspace_id, who, Some(p), &json!({}))
                .await?;
        }
        let files = if is_zip {
            let lim = self.artifacts.limits();
            let max = self.media.max_upload;
            tokio::task::spawn_blocking(move || unzip(&data, &lim, max))
                .await
                .map_err(|e| Error::Internal(e.to_string()))??
        } else {
            let path = match &pkg {
                Some(p) => p.meta.content.index.clone(),
                None => INDEX.to_string(),
            };
            vec![(path, data)]
        };
        let place = Some((workspace_id, None, who));
        let stored = match &pkg {
            None => self.store_raw(files, place).await?,
            Some(p) => {
                let root = &p.meta.content.root;
                let files: Vec<(String, Vec<u8>)> = if files
                    .iter()
                    .any(|(path, _)| path.starts_with(root.as_str()))
                {
                    files
                } else {
                    files
                        .into_iter()
                        .map(|(path, d)| (format!("{root}{path}"), d))
                        .collect()
                };
                for (path, _) in &files {
                    check_path(path)?;
                    crate::types::check_own_path(p, path)?;
                }
                let given = self.store_raw(files, place).await?;
                self.with_template(p, given).await?
            }
        };
        self.create_from(
            workspace_id,
            who,
            NewMeta {
                title,
                parent_id,
                ..Default::default()
            },
            stored,
            pkg.as_deref(),
        )
        .await
    }

    /// 发布时用的类型：自由作品是 None；类型作品是记下的大版本（或 `type_major` 要换到的）里最新的，
    /// 找不到 409 `type_unavailable`。第二项：大版本换了没有。
    async fn publish_pkg(
        &self,
        workspace_id: &str,
        row: &ArtifactRow,
        major: Option<i64>,
    ) -> Result<(Option<Arc<TypePackage>>, bool)> {
        let Some(t) = &row.type_id else {
            if major.is_some() {
                return Err(Error::BadRequest(
                    "自由作品没有类型，不能给 type_major".into(),
                ));
            }
            return Ok((None, false));
        };
        let cur = row.type_major.unwrap_or(0);
        let want = major.unwrap_or(cur);
        match self.find_type(workspace_id, t, Some(want)).await? {
            Some(p) => Ok((Some(p), want != cur)),
            None => Err(crate::types::type_unavailable(t, want)),
        }
    }

    /// 发新版本：`patch` 在最新版上增删改，`replace` 只留这次给的。类型作品只能动 `content.root` 下的文件。
    pub async fn publish_artifact(
        &self,
        id: &str,
        who: &Principal,
        p: Publish,
    ) -> Result<ArtifactView> {
        let (page, row, _) = self.artifact_for(id, who, true).await?;
        if let Some(b) = p.base_version
            && b != row.live_version
        {
            return Err(version_conflict(b, row.live_version));
        }
        let (pkg, major_changed) = self
            .publish_pkg(&page.workspace_id, &row, p.type_major)
            .await?;
        let caps = match &p.capabilities {
            Some(c) => {
                let c = normalize_capabilities(c)?;
                self.check_caps_for(&page.workspace_id, who, pkg.as_deref(), &c)
                    .await?;
                Some(c.to_string())
            }
            None => None,
        };
        if let Some(pk) = &pkg {
            // 换大版本时，作品原来的声明也要是新版类型的子集
            if major_changed
                && caps.is_none()
                && let Some(own) = self.storage.artifact(id).await?
            {
                crate::types::check_own_caps(pk, &own.capabilities)?;
            }
            for f in &p.files {
                check_path(&f.path)?;
                crate::types::check_own_path(pk, &f.path)?;
            }
            for r in &p.remove {
                crate::types::check_own_path(pk, r)?;
            }
        }
        let live = self.version_of(&row, None).await?;
        let mut files: BTreeMap<String, ArtifactFile> = match p.mode {
            PublishMode::Patch => live
                .files
                .into_iter()
                .map(|f| (f.path.clone(), f))
                .collect(),
            PublishMode::Replace => BTreeMap::new(),
        };
        for r in &p.remove {
            if files.remove(r).is_none() && p.mode == PublishMode::Patch {
                return Err(Error::NotFound(format!("作品里没有文件 {r}")));
            }
        }
        let (new, blobs, refs) = self
            .store_inputs(p.files, Some((&page.workspace_id, Some(id), who)))
            .await?;
        let index_written = pkg
            .as_ref()
            .is_some_and(|pk| new.contains_key(&pk.meta.content.index));
        files.extend(new);
        self.check_manifest(&files, pkg.as_deref())?;
        if let Some(pk) = &pkg
            && (index_written || major_changed)
        {
            self.check_index(pk, &files).await?;
        }
        let (row, ver) = self
            .storage
            .add_artifact_version(
                id,
                p.base_version,
                NewArtifactVersion {
                    files: files.into_values().collect(),
                    blobs,
                    label: clean_label(p.label),
                    created_by: Some(who.user_id.clone()),
                    capabilities: caps,
                    type_version: pkg.as_ref().map(|pk| pk.meta.version.clone()),
                    set_type: pkg
                        .as_ref()
                        .filter(|_| major_changed)
                        .map(|pk| (pk.meta.id.clone(), pk.major())),
                },
            )
            .await?;
        self.after_publish(&page, &ver, who, refs).await;
        let page = self.storage.page(id).await?.unwrap_or(page);
        Ok(self.artifact_view(&page, &row, &ver).await)
    }

    /// 改一个文本文件里的几处（每段 old_text 在当时的文件里恰好出现一次），生成新版本。
    /// 不给路径：自由作品改 index.html，类型作品改主内容文件。
    pub async fn edit_artifact(
        &self,
        id: &str,
        who: &Principal,
        base_version: i64,
        path: Option<&str>,
        edits: &[TextEdit],
        label: Option<String>,
    ) -> Result<ArtifactView> {
        let (page, row, _) = self.artifact_for(id, who, true).await?;
        if base_version != row.live_version {
            return Err(version_conflict(base_version, row.live_version));
        }
        let pkg = self.require_pkg(&page.workspace_id, &row).await?;
        let default = match &pkg {
            Some(p) => p.meta.content.index.as_str(),
            None => INDEX,
        };
        let path = path.filter(|p| !p.is_empty()).unwrap_or(default);
        if let Some(p) = &pkg {
            crate::types::check_own_path(p, path)?;
        }
        let live = self.version_of(&row, None).await?;
        let f = live
            .files
            .iter()
            .find(|f| f.path == path)
            .ok_or_else(|| Error::NotFound(format!("作品里没有文件 {path}")))?;
        let data = self.media.read(&f.hash, None).await?;
        let text = String::from_utf8(data)
            .map_err(|_| Error::BadRequest(format!("文件 {path} 不是文本，只能整个替换")))?;
        let out = apply_edits(&text, edits)?;
        let (mut placed, refs) = self
            .place_text_files(
                &page.workspace_id,
                Some(id),
                who,
                vec![(path.to_string(), out.into_bytes())],
            )
            .await?;
        let out = placed.pop().map(|(_, d)| d).unwrap_or_default();
        let (nf, blob) = self.store_file(path.to_string(), out).await?;
        let mut files: BTreeMap<String, ArtifactFile> = live
            .files
            .into_iter()
            .map(|f| (f.path.clone(), f))
            .collect();
        files.insert(path.to_string(), nf);
        self.check_manifest(&files, pkg.as_deref())?;
        if let Some(p) = &pkg
            && path == p.meta.content.index
        {
            self.check_index(p, &files).await?;
        }
        let (row, ver) = self
            .storage
            .add_artifact_version(
                id,
                Some(base_version),
                NewArtifactVersion {
                    files: files.into_values().collect(),
                    blobs: vec![blob],
                    label: clean_label(label),
                    created_by: Some(who.user_id.clone()),
                    type_version: pkg.as_ref().map(|p| p.meta.version.clone()),
                    ..Default::default()
                },
            )
            .await?;
        self.after_publish(&page, &ver, who, refs).await;
        let page = self.storage.page(id).await?.unwrap_or(page);
        Ok(self.artifact_view(&page, &row, &ver).await)
    }

    /// 恢复某一版：生成一个新版本，文件和那一版一样（能力声明、类型的大版本不动）。
    pub async fn restore_artifact(
        &self,
        id: &str,
        who: &Principal,
        seq: i64,
        base_version: Option<i64>,
    ) -> Result<ArtifactView> {
        let (page, row, _) = self.artifact_for(id, who, true).await?;
        if let Some(b) = base_version
            && b != row.live_version
        {
            return Err(version_conflict(b, row.live_version));
        }
        let old = self.version_of(&row, Some(seq)).await?;
        let type_version = match self.artifact_pkg(&page.workspace_id, &row).await? {
            Some(p) => Some(p.meta.version.clone()),
            None => old.type_version.clone(),
        };
        let (row, ver) = self
            .storage
            .add_artifact_version(
                id,
                base_version,
                NewArtifactVersion {
                    files: old.files,
                    blobs: Vec::new(),
                    label: Some(format!("↺ v{seq}")),
                    created_by: Some(who.user_id.clone()),
                    type_version,
                    ..Default::default()
                },
            )
            .await?;
        self.after_publish(&page, &ver, who, Vec::new()).await;
        let page = self.storage.page(id).await?.unwrap_or(page);
        Ok(self.artifact_view(&page, &row, &ver).await)
    }

    /// 版本列表（新的在前，不带文件清单）。
    pub async fn artifact_versions(&self, id: &str, who: &Principal) -> Result<Vec<VersionView>> {
        self.artifact_for(id, who, false).await?;
        let mut cache = HashMap::new();
        let mut out = Vec::new();
        for v in self.storage.artifact_versions(id).await? {
            out.push(self.version_view(&v, false, &mut cache).await);
        }
        Ok(out)
    }

    /// 某一版（带文件清单）。
    pub async fn artifact_version(
        &self,
        id: &str,
        who: &Principal,
        seq: i64,
    ) -> Result<VersionView> {
        let (_, row, _) = self.artifact_for(id, who, false).await?;
        let v = self.version_of(&row, Some(seq)).await?;
        Ok(self.version_view(&v, true, &mut HashMap::new()).await)
    }

    /// 某一版（不给是最新版）的文件清单。
    pub async fn artifact_files(
        &self,
        id: &str,
        who: &Principal,
        version: Option<i64>,
    ) -> Result<(i64, Vec<ArtifactFile>)> {
        let (_, row, _) = self.artifact_for(id, who, false).await?;
        let v = self.version_of(&row, version).await?;
        Ok((v.seq, v.files))
    }

    /// 某一版里的一个文件（清单项；内容去 `media.blobs` 按哈希取）。
    pub async fn artifact_file(
        &self,
        id: &str,
        who: &Principal,
        path: &str,
        version: Option<i64>,
    ) -> Result<(i64, ArtifactFile)> {
        let (seq, files) = self.artifact_files(id, who, version).await?;
        let f = files
            .into_iter()
            .find(|f| f.path == path)
            .ok_or_else(|| Error::NotFound(format!("作品里没有文件 {path}")))?;
        Ok((seq, f))
    }

    /// 某一版打成 zip：(版本号, 标题, zip)。
    pub async fn artifact_archive(
        &self,
        id: &str,
        who: &Principal,
        version: Option<i64>,
    ) -> Result<(i64, String, Vec<u8>)> {
        let (page, row, _) = self.artifact_for(id, who, false).await?;
        let v = self.version_of(&row, version).await?;
        let mut files = Vec::with_capacity(v.files.len());
        for f in v.files {
            let data = self.media.read(&f.hash, None).await?;
            files.push((f, data));
        }
        let zip = tokio::task::spawn_blocking(move || zip_files(files))
            .await
            .map_err(|e| Error::Internal(e.to_string()))??;
        self.audit(
            crate::audit::Entry::new(&page.workspace_id, "workspace.exported")
                .by(who)
                .page(&page)
                .detail(json!({ "format": "zip", "version": v.seq })),
        );
        Ok((v.seq, page.title, zip))
    }

    /// 换掉能力声明。类型作品声明的是自己的部分（不能多出类型的），类型的能力照样带着。
    pub async fn declare_capabilities(
        &self,
        id: &str,
        who: &Principal,
        caps: &Value,
    ) -> Result<ArtifactView> {
        let (page, row, _) = self.artifact_for(id, who, true).await?;
        let caps = normalize_capabilities(caps)?;
        let pkg = self.require_pkg(&page.workspace_id, &row).await?;
        self.check_caps_for(&page.workspace_id, who, pkg.as_deref(), &caps)
            .await?;
        let row = self
            .storage
            .set_artifact_capabilities(id, &caps.to_string())
            .await?;
        let page = self.storage.page(id).await?.unwrap_or(page);
        self.events.page(EventKind::Updated, page.clone());
        let live = self.version_of(&row, None).await?;
        Ok(self.artifact_view(&page, &row, &live).await)
    }

    // ---- 票据 ----

    fn sign_ticket(&self, id: &str, seq: i64, viewer: &Viewer, exp: i64) -> String {
        let v = viewer.code();
        let sig = self.signer.mac_b64(&format!("art:{id}:{seq}:{v}:{exp}"));
        format!("{id}.{seq}.{v}.{exp}.{sig}")
    }

    /// 宿主桥认运行时用的通道号：`HMAC(密钥, "chan:" + 票据)` 的前 32 个十六进制字符。
    pub fn ticket_channel(&self, ticket: &str) -> String {
        let mut h = self.signer.mac_hex(&format!("chan:{ticket}"));
        h.truncate(32);
        h
    }

    /// `entry`：入口（自由作品是 index.html，类型作品是类型的 entry）。
    fn make_ticket(
        &self,
        id: &str,
        seq: i64,
        viewer: &Viewer,
        content_base: &str,
        entry: &str,
    ) -> Ticket {
        let lim = self.artifacts.limits();
        let exp = crate::signed::expiry(lim.ticket_ttl, crate::signed::now_secs());
        let t = self.sign_ticket(id, seq, viewer, exp);
        let entry: Vec<String> = entry.split('/').map(pct_segment).collect();
        Ticket {
            url: format!(
                "{}/c/{t}/{}",
                content_base.trim_end_matches('/'),
                entry.join("/")
            ),
            channel: self.ticket_channel(&t),
            version: seq,
            expires_at: exp,
        }
    }

    /// 给登录的人：作品某一版（不给是最新版）的内容票据。
    pub async fn artifact_ticket(
        &self,
        id: &str,
        who: &Principal,
        version: Option<i64>,
        content_base: &str,
    ) -> Result<Ticket> {
        let (page, row, _) = self.artifact_for(id, who, false).await?;
        let v = self.version_of(&row, version).await?;
        let entry = self.entry_of(&page.workspace_id, &row).await;
        Ok(self.make_ticket(
            id,
            v.seq,
            &Viewer::User(who.user_id.clone()),
            content_base,
            &entry,
        ))
    }

    /// 公开分享里的作品（最新版）的票据。调用方已经验过分享和范围。
    pub async fn share_ticket(
        &self,
        share: &Share,
        page: &Page,
        content_base: &str,
    ) -> Result<(Ticket, ArtifactRow)> {
        let row = self
            .artifact_row(page)
            .await?
            .ok_or_else(|| Error::NotFound(format!("作品 {} 不存在", page.id)))?;
        let entry = self.entry_of(&page.workspace_id, &row).await;
        let t = self.make_ticket(
            &page.id,
            row.live_version,
            &Viewer::Share(share.id.clone()),
            content_base,
            &entry,
        );
        Ok((t, row))
    }

    /// 验票据：签名对、没过期、作品没被删；看的人是分享时分享没被撤销、作品在分享范围里（后两项结果缓存）。
    pub async fn verify_ticket(
        &self,
        ticket: &str,
    ) -> std::result::Result<TicketInfo, TicketError> {
        let parts: Vec<&str> = ticket.split('.').collect();
        let [id, seq, viewer, exp, sig] = parts[..] else {
            return Err(TicketError::Bad);
        };
        let digits =
            |s: &str| !s.is_empty() && s.len() <= 19 && s.bytes().all(|b| b.is_ascii_digit());
        if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err(TicketError::Bad);
        }
        if !digits(seq) || !digits(exp) || seq.starts_with('0') || exp.starts_with('0') {
            return Err(TicketError::Bad);
        }
        let v = Viewer::parse(viewer).ok_or(TicketError::Bad)?;
        if !self
            .signer
            .check_b64(&format!("art:{id}:{seq}:{viewer}:{exp}"), sig)
        {
            return Err(TicketError::Bad);
        }
        let exp: i64 = exp.parse().map_err(|_| TicketError::Bad)?;
        if exp <= crate::signed::now_secs() {
            return Err(TicketError::Expired);
        }
        let info = TicketInfo {
            artifact_id: id.to_string(),
            seq: seq.parse().map_err(|_| TicketError::Bad)?,
            viewer: v,
            exp,
        };
        if !self.ticket_still_valid(&info).await {
            return Err(TicketError::Revoked);
        }
        Ok(info)
    }

    async fn ticket_still_valid(&self, t: &TicketInfo) -> bool {
        // 登录的人：每次都按访问索引查一次（M5 安全修复：以前只看作品还在不在，还缓存一会儿；收回权限以后票据 12 小时内照样能用）
        if let Viewer::User(uid) = &t.viewer {
            return match self.user_can_view_artifact(&t.artifact_id, uid).await {
                Ok(ok) => ok,
                Err(e) => {
                    tracing::warn!(artifact = %t.artifact_id, "查票据的权限失败：{e}");
                    false
                }
            };
        }
        let key = (t.artifact_id.clone(), t.viewer.code());
        let ttl = self.artifacts.limits().check_cache;
        if let Some((at, ok)) = self.artifacts.checks.lock().unwrap().get(&key)
            && at.elapsed() < ttl
        {
            return *ok;
        }
        let ok = self.check_viewer(t).await.unwrap_or(false);
        let mut m = self.artifacts.checks.lock().unwrap();
        if m.len() > 10_000 {
            m.retain(|_, (at, _)| at.elapsed() < ttl);
        }
        m.insert(key, (Instant::now(), ok));
        ok
    }

    /// 这个人现在还能不能看这个作品（在回收站里、不是作品、看不到、不再是成员都是不能）。
    async fn user_can_view_artifact(&self, id: &str, uid: &str) -> Result<bool> {
        let Some(page) = self.storage.page(id).await? else {
            return Ok(false);
        };
        if page.deleted_at.is_some() || page.kind != KIND {
            return Ok(false);
        }
        let Some(user) = self.storage.user(uid).await? else {
            return Ok(false);
        };
        let who = Principal::from(&user);
        Ok(self.resolve_on(&page, &who).await?.role.can_view())
    }

    async fn check_viewer(&self, t: &TicketInfo) -> Result<bool> {
        let Some(page) = self.storage.page(&t.artifact_id).await? else {
            return Ok(false);
        };
        if page.deleted_at.is_some() || page.kind != KIND {
            return Ok(false);
        }
        match &t.viewer {
            Viewer::User(uid) => self.user_can_view_artifact(&page.id, uid).await,
            Viewer::Share(sid) => {
                let Some(share) = self.storage.share(sid).await? else {
                    return Ok(false);
                };
                if share.revoked_at.is_some() {
                    return Ok(false);
                }
                if share.page_id == page.id {
                    return Ok(true);
                }
                Ok(share.include_children
                    && self
                        .storage
                        .ancestors(&page.id)
                        .await?
                        .contains(&share.page_id))
            }
        }
    }

    // ---- 共享状态 ----

    /// 读状态（以 prefix 开头的，按 key 排）。
    pub async fn state_list(
        &self,
        id: &str,
        who: &Principal,
        prefix: &str,
    ) -> Result<Vec<StateEntry>> {
        let (_, row, _) = self.artifact_for(id, who, false).await?;
        Self::require_declared(who, &row, "state")?;
        self.state_entries(id, prefix).await
    }

    async fn state_entries(&self, id: &str, prefix: &str) -> Result<Vec<StateEntry>> {
        let mut cache = HashMap::new();
        let mut out = Vec::new();
        for s in self.storage.state_list(id, prefix).await? {
            out.push(state_view(self, s, &mut cache).await);
        }
        Ok(out)
    }

    /// 公开分享里读状态（作品声明了 state 才有）。调用方已经验过分享和范围。
    pub async fn public_state_list(&self, page: &Page, prefix: &str) -> Result<Vec<StateEntry>> {
        let row = self
            .artifact_row(page)
            .await?
            .ok_or_else(|| Error::NotFound(format!("作品 {} 不存在", page.id)))?;
        if !declared(&row.capabilities, "state") {
            return Err(Error::NotFound(format!("作品 {} 没有共享状态", page.id)));
        }
        self.state_entries(&page.id, prefix).await
    }

    pub async fn state_get(&self, id: &str, who: &Principal, key: &str) -> Result<StateEntry> {
        let (_, row, _) = self.artifact_for(id, who, false).await?;
        Self::require_declared(who, &row, "state")?;
        let s = self
            .storage
            .state_get(id, key)
            .await?
            .ok_or_else(|| Error::NotFound(format!("状态里没有 {key}")))?;
        Ok(state_view(self, s, &mut HashMap::new()).await)
    }

    /// 写一个键。if_rev 给了要对上（0 = 必须还不存在），对不上 409 `rev_conflict`（带 current）。
    /// 网页会话按声明里的写入规则（[`state_rule`]），违反了 403 `forbidden`。
    pub async fn state_set(
        &self,
        id: &str,
        who: &Principal,
        key: &str,
        value: &Value,
        if_rev: Option<i64>,
    ) -> Result<StateEntry> {
        let (page, row, role) = self.artifact_for(id, who, false).await?;
        Self::take_part(who, role)?;
        Self::require_declared(who, &row, "state")?;
        check_key(key)?;
        let (owner, from) = Self::state_write_check(who, role, &row, key)?;
        let lim = self.artifacts.limits();
        let raw = value.to_string();
        if raw.len() > lim.state_value_max {
            return Err(too_large(format!(
                "状态的值太大了（序列化后最多 {} KB）",
                lim.state_value_max >> 10
            )));
        }
        let out = self
            .storage
            .state_put(
                id,
                StateWrite {
                    key: key.to_string(),
                    value: raw,
                    if_rev,
                    by: Some(who.user_id.clone()),
                    owner,
                    max_keys: lim.state_max_keys,
                    max_bytes: lim.state_max_bytes,
                },
            )
            .await?;
        match out {
            StateOutcome::Done(Some(s)) => {
                let e = state_view(self, s, &mut HashMap::new()).await;
                self.emit_state(&page, &e.key, e.rev, Some(&e), who);
                Ok(e)
            }
            StateOutcome::Done(None) => Err(Error::Internal("写状态没有结果".into())),
            StateOutcome::Conflict(cur) => Err(self.rev_conflict(key, cur).await),
            StateOutcome::NotOwner(_) => Err(state_not_owner(key, &from)),
        }
    }

    /// 删一个键（本来就没有也算成功）。写入规则和 [`Core::state_set`] 一样。
    pub async fn state_delete(
        &self,
        id: &str,
        who: &Principal,
        key: &str,
        if_rev: Option<i64>,
    ) -> Result<()> {
        let (page, row, role) = self.artifact_for(id, who, false).await?;
        Self::take_part(who, role)?;
        Self::require_declared(who, &row, "state")?;
        check_key(key)?;
        let (owner, from) = Self::state_write_check(who, role, &row, key)?;
        match self
            .storage
            .state_delete(id, key, if_rev, owner.as_deref())
            .await?
        {
            StateOutcome::Done(Some(s)) => {
                self.emit_state(&page, key, s.rev, None, who);
                Ok(())
            }
            StateOutcome::Done(None) => Ok(()),
            StateOutcome::Conflict(cur) => Err(self.rev_conflict(key, cur).await),
            StateOutcome::NotOwner(_) => Err(state_not_owner(key, &from)),
        }
    }

    async fn rev_conflict(&self, key: &str, cur: Option<StateRow>) -> Error {
        let current = match cur {
            Some(s) => Some(state_view(self, s, &mut HashMap::new()).await),
            None => None,
        };
        let msg = match &current {
            Some(c) => format!("状态 {key} 已经被改过（现在是 rev {}）", c.rev),
            None => format!("状态 {key} 现在不存在"),
        };
        Error::coded(409, "rev_conflict", msg, json!({ "current": current }))
    }

    /// `artifact.state` 事件：写入时带建的人（`created_by`），值序列化后 ≤ 8 KB 才带值；删除时带 `deleted: true`。
    fn emit_state(
        &self,
        page: &Page,
        key: &str,
        rev: i64,
        entry: Option<&StateEntry>,
        who: &Principal,
    ) {
        let mut data = json!({
            "page_id": page.id,
            "key": key,
            "rev": rev,
            "by": { "id": who.user_id, "name": who.name, "kind": who.kind },
        });
        match entry {
            Some(e) => {
                data["created_by"] = json!(e.created_by);
                if e.value.to_string().len() <= 8 << 10 {
                    data["value"] = e.value.clone();
                }
            }
            None => data["deleted"] = json!(true),
        }
        self.events.emit(Event {
            workspace_id: page.workspace_id.clone(),
            name: "artifact.state",
            data,
            to: crate::events::Audience::Node(page.id.clone()),
        });
    }

    // ---- 资源 ----

    /// 页面上传的资源：存进文件表，记 file_refs(作品, 文件)。
    pub async fn upload_asset(
        &self,
        id: &str,
        who: &Principal,
        name: &str,
        data: Vec<u8>,
    ) -> Result<AssetView> {
        let (page, row, role) = self.artifact_for(id, who, false).await?;
        Self::take_part(who, role)?;
        Self::require_declared(who, &row, "assets")?;
        if data.len() > self.media.max_upload {
            return Err(too_large(format!(
                "文件太大（最多 {} MB）",
                self.media.max_upload >> 20
            )));
        }
        let up = self
            .media
            .upload(&page.workspace_id, who, name, data, Some(id))
            .await?;
        self.storage.add_file_refs(id, vec![up.id.clone()]).await?;
        Ok(AssetView {
            url: format!("{RESERVED}files/{}/{}", up.id, pct_segment(&up.name)),
            id: up.id,
            name: up.name,
            size: up.size,
            mime: up.mime,
        })
    }

    /// 作品上传过的资源（归属是这个作品的文件）：文件信息。
    pub async fn artifact_asset(&self, artifact_id: &str, file_id: &str) -> Result<FileRow> {
        match self.storage.file(file_id).await? {
            Some(f) if f.home_id.as_deref() == Some(artifact_id) => Ok(f),
            _ => Err(Error::NotFound(format!("文件 {file_id} 不存在"))),
        }
    }
}

/// 作品最新版 index.html 里给人看的字（最多 10 万字）。类型作品是它自己的文本文件（主内容文件在前）连起来。
pub(crate) async fn artifact_text(
    storage: &dyn crate::Storage,
    blobs: &dyn crate::BlobStore,
    id: &str,
) -> Result<String> {
    const MAX: usize = 100_000;
    let Some(row) = storage.artifact(id).await? else {
        return Ok(String::new());
    };
    let Some(v) = storage.artifact_version(id, row.live_version).await? else {
        return Ok(String::new());
    };
    if row.type_id.is_some() {
        let mut out = String::new();
        for f in v.files.iter().filter(|f| is_text_mime(&f.mime)) {
            if out.len() >= MAX {
                break;
            }
            let Some(data) = blobs.get(&f.hash).await? else {
                continue;
            };
            let text = String::from_utf8_lossy(&data);
            let lower = f.path.to_ascii_lowercase();
            let text = if lower.ends_with(".html") || lower.ends_with(".htm") {
                let html = text.into_owned();
                tokio::task::spawn_blocking(move || html_text(&html, MAX))
                    .await
                    .map_err(|e| Error::Internal(e.to_string()))?
            } else {
                text.into_owned()
            };
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(&text);
        }
        if out.len() > MAX {
            let mut cut = MAX;
            while !out.is_char_boundary(cut) {
                cut -= 1;
            }
            out.truncate(cut);
        }
        return Ok(out);
    }
    let Some(f) = v.files.iter().find(|f| f.path == INDEX) else {
        return Ok(String::new());
    };
    let Some(data) = blobs.get(&f.hash).await? else {
        return Ok(String::new());
    };
    let html = String::from_utf8_lossy(&data).into_owned();
    tokio::task::spawn_blocking(move || html_text(&html, 100_000))
        .await
        .map_err(|e| Error::Internal(e.to_string()))
}

fn version_conflict(base: i64, live: i64) -> Error {
    Error::coded(
        409,
        "version_conflict",
        format!("base_version {base} 不是最新版（最新是 v{live}），先读最新版再改"),
        json!({ "live_version": live }),
    )
}

fn clean_label(l: Option<String>) -> Option<String> {
    l.map(|s| s.trim().chars().take(200).collect::<String>())
        .filter(|s| !s.is_empty())
}

/// 地址里的一段：只留网址安全的字符，别的按百分号编码。
pub fn pct_segment(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths() {
        for ok in [
            "index.html",
            "js/app.js",
            "a b/c.txt",
            "数据/表.json",
            "..a/b",
        ] {
            assert!(check_path(ok).is_ok(), "{ok}");
        }
        for bad in [
            "", "/x", "x/", "../x", "a/../b", "a//b", "./a", "a\\b", "__oaa/x", "a\u{1}b",
        ] {
            assert!(check_path(bad).is_err(), "{bad}");
        }
        assert!(check_path(&"a".repeat(513)).is_err());
    }

    #[test]
    fn edits() {
        let e = |o: &str, n: &str| TextEdit {
            old_text: o.into(),
            new_text: n.into(),
        };
        assert_eq!(
            apply_edits("a b c", &[e("b", "B"), e("B c", "x")]).unwrap(),
            "a x"
        );
        let err = apply_edits("aa b", &[e("b", "c"), e("a", "x")]).unwrap_err();
        assert_eq!(err.code(), "edit_not_applied");
        match err {
            Error::Coded { extra, .. } => {
                assert_eq!(extra, json!({ "index": 1, "reason": "ambiguous" }))
            }
            _ => unreachable!(),
        }
        // 重叠的也算两处
        assert!(apply_edits("aaa", &[e("aa", "b")]).is_err());
        match apply_edits("x", &[e("y", "z")]).unwrap_err() {
            Error::Coded { extra, .. } => assert_eq!(extra["reason"], "not_found"),
            _ => unreachable!(),
        }
    }

    #[test]
    fn html() {
        let h = "<!DOCTYPE html><html><head><title> 投票 &amp; 报名 </title><style>.a{}</style></head>\
<body><h1>你好</h1><!-- 注释 --><script>var x = '<b>';</script><p>世界 &lt;3</p></body></html>";
        assert_eq!(html_title(h).as_deref(), Some("投票 & 报名"));
        assert_eq!(html_text(h, 1000), "投票 & 报名 你好 世界 <3");
        assert_eq!(html_text("纯文字", 1000), "纯文字");
        assert_eq!(html_text("ab <b>cd", 3), "ab ");
    }

    #[test]
    fn caps_and_mime() {
        assert_eq!(
            normalize_capabilities(&json!(["state", "user"])).unwrap(),
            json!({ "state": {}, "user": {} })
        );
        assert_eq!(
            normalize_capabilities(&json!({ "state": true, "user": false })).unwrap(),
            json!({ "state": {} })
        );
        assert!(normalize_capabilities(&json!({ "nope": {} })).is_err());
        assert_eq!(mime_for("index.html"), "text/html; charset=utf-8");
        assert_eq!(mime_for("a.png"), "image/png");
        assert!(mime_for("data.json").starts_with("application/json"));
        assert_eq!(mime_for("x.unknownext"), "application/octet-stream");
    }

    #[test]
    fn state_rules() {
        let caps = |s: Value| normalize_capabilities(&json!({ "state": s })).unwrap();
        // 只留 write、rules；空的 rules 不留；不认识的值 400
        assert_eq!(caps(json!({})), json!({ "state": {} }));
        assert_eq!(
            caps(json!({ "write": "all", "rules": {}, "x": 1 })),
            json!({ "state": { "write": "all" } })
        );
        for bad in [
            json!({ "write": "none" }),
            json!({ "write": null, "rules": { "a": "nobody" } }),
            json!({ "rules": "votes/" }),
        ] {
            assert!(
                normalize_capabilities(&json!({ "state": bad })).is_err(),
                "{bad}"
            );
        }
        // 最长前缀；没有对得上的用 write；都没写是 editors
        let c =
            caps(json!({ "write": "own", "rules": { "a/": "all", "a/b/": "editors", "": "own" } }));
        let rule = |k: &str| state_rule(&c, k);
        assert_eq!(
            rule("a/b/c"),
            (Rule::Editors, StateRuleFrom::Prefix("a/b/".into()))
        );
        assert_eq!(rule("a/c"), (Rule::All, StateRuleFrom::Prefix("a/".into())));
        assert_eq!(rule("z"), (Rule::Own, StateRuleFrom::Prefix("".into())));
        let c = caps(json!({ "write": "all", "rules": { "votes/": "own" } }));
        assert_eq!(state_rule(&c, "votes"), (Rule::All, StateRuleFrom::Write));
        assert_eq!(
            state_rule(&json!({ "state": {} }), "k"),
            (Rule::Editors, StateRuleFrom::Default)
        );
        // 没声明 state（agent 先写数据）：也是默认
        assert_eq!(
            state_rule(&json!({}), "k"),
            (Rule::Editors, StateRuleFrom::Default)
        );
    }

    #[test]
    fn zip_roundtrip() {
        let lim = Limits::default();
        let f = |p: &str| ArtifactFile {
            path: p.into(),
            size: 1,
            mime: mime_for(p),
            hash: String::new(),
        };
        let z = zip_files(vec![
            (f("site/index.html"), b"<h1>x</h1>".to_vec()),
            (f("site/a/b.png"), vec![1, 2, 3]),
        ])
        .unwrap();
        let got = unzip(&z, &lim, 1 << 20).unwrap();
        let names: Vec<&str> = got.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, ["index.html", "a/b.png"]);
        assert_eq!(got[1].1, vec![1, 2, 3]);
        let lim = Limits {
            max_total: 5,
            ..lim
        };
        assert!(unzip(&z, &lim, 1 << 20).is_err());
    }
}
