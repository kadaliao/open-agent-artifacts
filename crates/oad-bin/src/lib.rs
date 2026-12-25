//! 启动 Open Agent Artifacts 服务器：命令行程序、Node 绑定（oad-node）、Python 绑定（oad-py）都用这里，配置项一样
//! （`OAA_*`，见 docs/zh/configuration.md）：先看调用方给的，再看进程的环境变量。
pub mod channel;
mod cluster;

use axum::Router;
use oad_core::s3::{S3Blobs, S3Config};
use oad_core::storage::InstanceLock;
use oad_core::storage::cluster::Fence;
use oad_core::storage::pg::Postgres;
use oad_core::storage::sqlite::Sqlite;
use oad_core::{
    AuthConfig, BlobStore, Core, FsBlobs, HubConfig, MediaConfig, NotifyConfig, Storage,
};
use oad_server::tenant::{ByHeader, ByHost, TenantResolver};
use oad_server::{AppState, ServerConfig};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tracing::{error, info, warn};

/// 配置：`OAA_*` 名字 → 值。调用方给的优先，没有再看进程的环境变量（`process_env` 为 false 时不看）。
/// 进程的环境变量先找新名字 `OAA_X`，再找旧名字 `OAD_X`（[`oad_core::env::var`]）。
#[derive(Clone, Debug, Default)]
pub struct Env {
    pub vars: HashMap<String, String>,
    pub process_env: bool,
}

impl Env {
    /// 只看进程的环境变量。
    pub fn from_process() -> Env {
        Env {
            vars: HashMap::new(),
            process_env: true,
        }
    }

    /// 给的这些，再加进程的环境变量。名字写 `OAA_DATA_DIR`、`OAD_DATA_DIR`、`DATA_DIR`、`data_dir`、`dataDir`
    /// 都算同一项（[`key_name`]）。同一项给了几次：旧名字 `OAD_X` 让着别的写法，别的写法之间后给的算；
    /// 旧名字和别的写法值不一样时打一行警告（只写名字，不写值）。
    pub fn with(vars: impl IntoIterator<Item = (String, String)>) -> Env {
        let mut out: HashMap<String, String> = HashMap::new();
        let mut from_old: std::collections::HashSet<String> = Default::default();
        for (k, v) in vars {
            let name = key_name(&k);
            let old = k.starts_with(oad_core::env::OLD_PREFIX);
            if let Some(prev) = out.get(&name) {
                let prev_old = from_old.contains(&name);
                if prev_old != old && *prev != v {
                    let old_name = format!(
                        "{}{}",
                        oad_core::env::OLD_PREFIX,
                        oad_core::env::suffix(&name)
                    );
                    warn!("{name} 和 {old_name} 都给了，用 {name}");
                }
                if old && !prev_old {
                    continue;
                }
            }
            if old {
                from_old.insert(name.clone());
            } else {
                from_old.remove(&name);
            }
            out.insert(name, v);
        }
        Env {
            vars: out,
            process_env: true,
        }
    }

    /// 名字怎么写都行（见 [`key_name`]）。调用方没给的，看进程的环境变量：先 `OAA_X`，再 `OAD_X`。空值算没设。
    pub fn get(&self, k: &str) -> Option<String> {
        let k = key_name(k);
        self.vars
            .get(&k)
            .cloned()
            .or_else(|| self.process_env.then(|| oad_core::env::var(&k)).flatten())
            .filter(|v| !v.is_empty())
    }

    pub fn set(&mut self, k: &str, v: impl Into<String>) {
        self.vars.insert(key_name(k), v.into());
    }

    fn flag(&self, k: &str) -> bool {
        self.get(k)
            .is_some_and(|v| matches!(v.to_ascii_lowercase().as_str(), "1" | "true" | "yes" | "on"))
    }

    fn list(&self, k: &str) -> Vec<String> {
        self.get(k)
            .map(|v| {
                v.split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect()
            })
            .unwrap_or_default()
    }

    fn num<T: std::str::FromStr>(&self, k: &str, default: T, what: &str) -> Result<T, String> {
        match self.get(k) {
            Some(v) => v.trim().parse().map_err(|_| format!("{k} 要是{what}")),
            None => Ok(default),
        }
    }
}

/// 配置项的名字 → `OAA_` 开头的大写名字：`dataDir`、`data_dir`、`DATA_DIR`、`OAD_DATA_DIR`、`OAA_DATA_DIR`
/// 都是 `OAA_DATA_DIR`。
pub fn key_name(k: &str) -> String {
    let k = oad_core::env::suffix(k);
    let mut out = String::from(oad_core::env::PREFIX);
    if k.chars()
        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
    {
        out.push_str(k);
        return out;
    }
    for (i, c) in k.chars().enumerate() {
        if c.is_ascii_uppercase() && i > 0 && !out.ends_with('_') {
            out.push('_');
        }
        if c == '-' {
            out.push('_');
        } else {
            out.push(c.to_ascii_uppercase());
        }
    }
    out
}

/// 存储：`OAA_DATABASE_URL` 是 postgres:// 就用 Postgres，否则用数据目录里的 oad.db（SQLite）。
/// 数据目录照样放上传的文件和搜索索引。
/// 多租户时每个租户一个 schema（`t_<租户>`）。
///
/// 一个数据库只给一个服务器进程用（docs/m5-contract.md §9“单进程”）：打开时拿单进程锁，`lock` 说怎么拿
/// （服务器用 [`InstanceLock::default`]：被占着最多等 30 秒；命令行的一次性命令用 [`InstanceLock::Shared`]）。
pub async fn open_storage(
    env: &Env,
    data_dir: &Path,
    tenant: Option<&str>,
    lock: InstanceLock,
) -> Result<Arc<dyn Storage>, String> {
    open_fenced(env, data_dir, tenant, lock, None).await
}

/// 同上；集群的主节点带上任期校验。
async fn open_fenced(
    env: &Env,
    data_dir: &Path,
    tenant: Option<&str>,
    lock: InstanceLock,
    fence: Option<Fence>,
) -> Result<Arc<dyn Storage>, String> {
    std::fs::create_dir_all(data_dir).map_err(|e| format!("建数据目录失败：{e}"))?;
    if uses_postgres(env)
        && let Some(url) = env.get("OAA_DATABASE_URL")
    {
        let schema = tenant.map(|t| format!("t_{}", t.replace('-', "_")));
        let s = Postgres::connect_fenced(&url, schema.as_deref(), 16, lock, fence)
            .await
            .map_err(|e| match e {
                // 单进程锁的报错本身说清楚了，不再套“连 Postgres 失败”
                oad_core::Error::Coded { .. } => e.to_string(),
                e => format!("连 Postgres 失败：{e}"),
            })?;
        info!(tenant = tenant.unwrap_or("-"), "存储：Postgres");
        return Ok(Arc::new(s));
    }
    // 等锁会阻塞线程：放到 blocking 线程上，不占运行时（同一个进程里刚关掉的旧存储要靠运行时收尾才放锁）
    let db = data_dir.join("oad.db");
    tokio::task::spawn_blocking(move || Sqlite::open_with(db, lock))
        .await
        .map_err(|e| e.to_string())?
        .map(|s| Arc::new(s) as Arc<dyn Storage>)
        .map_err(|e| e.to_string())
}

/// 日志、提示里给人看的数据目录：写成绝对路径（`./data` 看不出是哪个目录）。
pub fn shown_dir(p: &Path) -> String {
    std::fs::canonicalize(p)
        .or_else(|_| std::path::absolute(p))
        .unwrap_or_else(|_| p.to_path_buf())
        .display()
        .to_string()
}

/// 放进给人照抄的命令里：有空格之类的就加单引号。
fn shell_quote(s: &str) -> String {
    let plain = s
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "/._-+:@,=".contains(c));
    if plain && !s.is_empty() {
        s.to_string()
    } else {
        format!("'{}'", s.replace('\'', r"'\''"))
    }
}

/// `OAA_DATABASE_URL` 是 postgres:// 的：数据库用 Postgres，不在数据目录里。
pub fn uses_postgres(env: &Env) -> bool {
    env.get("OAA_DATABASE_URL")
        .is_some_and(|u| u.starts_with("postgres://") || u.starts_with("postgresql://"))
}

/// 抓外部网页的配置：`OAA_FETCH_PROXY`、`OAA_FETCH_ALLOW_CIDRS`。
fn oad_unfurl_config() -> oad_unfurl::FetchConfig {
    oad_unfurl::FetchConfig::from_env()
}

/// 文件存储：`OAA_BLOB_URL=s3://…` 用 S3（多租户时前缀后面加租户名），否则数据目录里的 blobs/。
fn open_blobs(
    env: &Env,
    data_dir: &Path,
    tenant: Option<&str>,
) -> Result<Arc<dyn BlobStore>, String> {
    if let Some(u) = env.get("OAA_BLOB_URL") {
        let mut cfg = S3Config::from_url(&u).map_err(|e| e.to_string())?;
        if let Some(t) = tenant {
            cfg.prefix = if cfg.prefix.is_empty() {
                t.to_string()
            } else {
                format!("{}/{t}", cfg.prefix)
            };
        }
        info!(bucket = %cfg.bucket, prefix = %cfg.prefix, "文件存储：S3");
        return Ok(Arc::new(S3Blobs::new(cfg).map_err(|e| e.to_string())?));
    }
    Ok(Arc::new(
        FsBlobs::new(data_dir.join("blobs")).map_err(|e| e.to_string())?,
    ))
}

/// 一个租户（单租户时就是唯一的那个）用到的配置。
#[derive(Clone)]
struct Setup {
    env: Env,
    auth: AuthConfig,
    notify: NotifyConfig,
    max_upload: usize,
    server: ServerConfig,
    artifacts: oad_core::artifacts::Limits,
    /// 作品 `sample` 能力用的模型（`OAA_LLM_*`，没配是 None）
    sample: Option<oad_core::sample::SampleConfig>,
    /// OIDC 登录（`OAA_OIDC_*`，没配是 None）
    oidc: Option<oad_core::oidc::OidcConfig>,
    /// 审计日志留几天（`OAA_AUDIT_DAYS`，0 = 一直留着）
    audit_days: u32,
    /// 集群的主节点：写库时核对任期，正文先存再广播
    fence: Option<Fence>,
}

/// 建一套服务：存储、文件、Core；本地登录时按 OAA_ADMIN_* 建管理员。
async fn build_core(
    setup: &Setup,
    data_dir: &Path,
    tenant: Option<&str>,
) -> Result<Arc<Core>, String> {
    let env = &setup.env;
    let lock = InstanceLock::default();
    let storage = open_fenced(env, data_dir, tenant, lock, setup.fence.clone()).await?;
    let media = MediaConfig {
        blobs: open_blobs(env, data_dir, tenant)?,
        fetch: oad_unfurl_config(),
        max_upload: setup.max_upload,
        unfurl: true,
        search_dir: Some(data_dir.join("search")),
    };
    let core = Core::open_full(
        storage,
        setup.auth.clone(),
        HubConfig {
            durable: setup.fence.is_some(),
            ..HubConfig::default()
        },
        setup.notify.clone(),
        media,
    )
    .await
    .map_err(|e| e.to_string())?;
    core.artifacts.set_limits(setup.artifacts);
    core.artifacts.sample.configure(setup.sample.clone());
    core.set_audit_days(setup.audit_days);
    if setup.oidc.is_some() {
        core.set_oidc(setup.oidc.clone())
            .map_err(|e| e.to_string())?;
    }
    if matches!(setup.auth, AuthConfig::Local) {
        match (env.get("OAA_ADMIN_EMAIL"), env.get("OAA_ADMIN_PASSWORD")) {
            (Some(email), Some(pw)) => {
                if core
                    .ensure_admin(&email, &pw)
                    .await
                    .map_err(|e| e.to_string())?
                {
                    info!(%email, tenant = tenant.unwrap_or("-"), "已建管理员");
                }
            }
            _ => {
                if core
                    .storage
                    .count_users()
                    .await
                    .map_err(|e| e.to_string())?
                    == 0
                {
                    // 最常见的坑：user add 建在了另一个数据目录里。把这次用的目录写全，命令照抄就能用
                    if uses_postgres(env) {
                        warn!(
                            "数据库里还没有账号，谁都登录不了。设 OAA_ADMIN_EMAIL / OAA_ADMIN_PASSWORD 后重启，或者带着同样的 OAA_DATABASE_URL 建管理员：open-agent-artifacts user add --email 你的邮箱 --role owner"
                        );
                    } else {
                        let dir = shown_dir(data_dir);
                        warn!(
                            "数据目录 {dir} 里还没有账号，谁都登录不了。设 OAA_ADMIN_EMAIL / OAA_ADMIN_PASSWORD 后重启，或者建管理员：open-agent-artifacts user add --email 你的邮箱 --role owner --data-dir {}",
                            shell_quote(&dir)
                        );
                    }
                }
            }
        }
    }
    Ok(core)
}

/// 作品的内容域名 `OAA_CONTENT_URL`：只要协议和主机（可以带端口），去掉末尾的 `/`。
fn content_url(env: &Env, public_url: Option<&str>) -> Result<Option<String>, String> {
    let Some(u) = env.get("OAA_CONTENT_URL").filter(|u| !u.trim().is_empty()) else {
        return Ok(None);
    };
    let u = u.trim().trim_end_matches('/').to_string();
    let rest = u
        .strip_prefix("https://")
        .or_else(|| u.strip_prefix("http://"))
        .ok_or("OAA_CONTENT_URL 要是 http(s)://主机名，比如 https://usercontent.example.com")?;
    if rest.is_empty() || rest.contains(['/', '?', '#', '@']) {
        return Err("OAA_CONTENT_URL 只写协议和主机名（可以带端口），不要带路径".into());
    }
    let Some(app) = public_url else {
        return Err("设了 OAA_CONTENT_URL 时也要设 OAA_PUBLIC_URL（应用自己的地址）".into());
    };
    let host = |x: &str| {
        x.split_once("://")
            .map(|(_, h)| h.split('/').next().unwrap_or("").to_ascii_lowercase())
            .unwrap_or_default()
    };
    if host(app) == host(&u) {
        return Err("OAA_CONTENT_URL 要用和 OAA_PUBLIC_URL 不同的域名".into());
    }
    if env.get("OAA_TENANTS").is_some() {
        return Err("多租户模式（OAA_TENANTS）暂不支持 OAA_CONTENT_URL".into());
    }
    Ok(Some(u))
}

/// 作品页面能从哪些地方加载脚本、样式、字体：默认几个常用 CDN，`OAA_CONTENT_CSP_SOURCES`（逗号分隔）追加，
/// `none` 清空默认的。只认 CSP 的来源写法（`https://主机`、`*.主机` 之类），防止注入别的指令。
fn csp_sources(env: &Env, defaults: Vec<String>) -> Result<Vec<String>, String> {
    let mut out = defaults;
    for s in env.list("OAA_CONTENT_CSP_SOURCES") {
        if s.eq_ignore_ascii_case("none") {
            out.clear();
            continue;
        }
        let ok = s
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-._:/*".contains(c))
            && s.chars().any(|c| c.is_ascii_alphanumeric());
        if !ok {
            return Err(format!(
                "OAA_CONTENT_CSP_SOURCES 里的 {s:?} 不是合法的来源（比如 https://cdn.example.com）"
            ));
        }
        if !out.contains(&s) {
            out.push(s);
        }
    }
    Ok(out)
}

/// 作品的限制：`OAA_ARTIFACT_MAX_MB`、`OAA_STATE_MAX_MB`、`OAA_DB_MAX_MB`、`OAA_CONTENT_TICKET_TTL`。
fn artifact_limits(env: &Env) -> Result<oad_core::artifacts::Limits, String> {
    let d = oad_core::artifacts::Limits::default();
    let max_mb: u64 = env.num("OAA_ARTIFACT_MAX_MB", d.max_total >> 20, "正整数（MB）")?;
    let state_mb: i64 = env.num("OAA_STATE_MAX_MB", d.state_max_bytes >> 20, "正整数（MB）")?;
    let db_mb: i64 = env.num("OAA_DB_MAX_MB", d.db_max_bytes >> 20, "正整数（MB）")?;
    let ttl: u64 = env.num("OAA_CONTENT_TICKET_TTL", d.ticket_ttl, "正整数（秒）")?;
    Ok(oad_core::artifacts::Limits {
        max_total: max_mb.max(1) << 20,
        state_max_bytes: state_mb.max(1) << 20,
        db_max_bytes: db_mb.max(1) << 20,
        ticket_ttl: ttl.max(60),
        ..d
    })
}

/// 作品 `sample` 能力用的模型：`OAA_LLM_BASE_URL`（OpenAI 兼容，如 `https://api.openai.com/v1`）和 `OAA_LLM_MODEL`
/// 一起设才开；`OAA_LLM_API_KEY` 可选（本地模型不用）；`OAA_LLM_MAX_TOKENS`（默认 1024）、`OAA_LLM_RATE`（每人每分钟，默认 20）。
/// 报错信息里不带 key。
fn llm_config(env: &Env) -> Result<Option<oad_core::sample::SampleConfig>, String> {
    let (base, model) = match (env.get("OAA_LLM_BASE_URL"), env.get("OAA_LLM_MODEL")) {
        (None, None) => return Ok(None),
        (Some(b), Some(m)) => (b, m),
        _ => return Err("OAA_LLM_BASE_URL 和 OAA_LLM_MODEL 要一起设".into()),
    };
    if !(base.starts_with("http://") || base.starts_with("https://")) {
        return Err("OAA_LLM_BASE_URL 要是 http:// 或 https:// 开头的地址".into());
    }
    let mut cfg = oad_core::sample::SampleConfig::new(&base, env.get("OAA_LLM_API_KEY"), &model);
    cfg.max_tokens = env.num::<u32>("OAA_LLM_MAX_TOKENS", 1024, "正整数")?.max(1);
    cfg.rate = env
        .num::<u32>("OAA_LLM_RATE", 20, "正整数（每人每分钟多少次）")?
        .max(1);
    Ok(Some(cfg))
}

/// OIDC 登录：`OAA_OIDC_ISSUER` 和 `OAA_OIDC_CLIENT_ID` 一起设才开（docs/m5-contract.md §3）。报错信息里不带密钥。
fn oidc_config(env: &Env) -> Result<Option<oad_core::oidc::OidcConfig>, String> {
    let (issuer, client_id) = match (env.get("OAA_OIDC_ISSUER"), env.get("OAA_OIDC_CLIENT_ID")) {
        (None, None) => return Ok(None),
        (Some(i), Some(c)) => (i, c),
        _ => return Err("OAA_OIDC_ISSUER 和 OAA_OIDC_CLIENT_ID 要一起设".into()),
    };
    let mut cfg = oad_core::oidc::OidcConfig::new(&issuer, &client_id);
    cfg.client_secret = env.get("OAA_OIDC_CLIENT_SECRET");
    if let Some(s) = env.get("OAA_OIDC_SCOPES") {
        cfg.scopes = s;
    }
    if let Some(l) = env.get("OAA_OIDC_LABEL") {
        cfg.label = l.trim().to_string();
    }
    cfg.allowed_domains = env
        .list("OAA_OIDC_ALLOWED_DOMAINS")
        .into_iter()
        .map(|d| d.trim_start_matches('@').to_ascii_lowercase())
        .collect();
    cfg.default_role = match env.get("OAA_OIDC_DEFAULT_ROLE").as_deref().map(str::trim) {
        None => Some(oad_core::Role::Editor),
        Some("none") => None,
        Some(r) => match oad_core::Role::parse(r) {
            Some(oad_core::Role::Owner) | None => {
                return Err("OAA_OIDC_DEFAULT_ROLE 要是 admin、editor、viewer 或 none".into());
            }
            some => some,
        },
    };
    cfg.groups_claim = env
        .get("OAA_OIDC_GROUPS_CLAIM")
        .map(|c| c.trim().to_string());
    cfg.only = env.flag("OAA_OIDC_ONLY");
    cfg.trust_email = env.flag("OAA_OIDC_TRUST_EMAIL");
    Ok(Some(cfg))
}

/// `OAA_TENANTS`：`host:<base 域名>`（`<租户>.<base>`，base 本身是 `main` 租户）或 `header:<请求头名>`
/// （配 `OAA_TENANT_SECRET` 时还要 `X-OAD-Tenant-Secret`）。不设就是单租户。
fn tenant_resolver(env: &Env) -> Result<Option<Box<dyn TenantResolver>>, String> {
    let Some(v) = env.get("OAA_TENANTS") else {
        return Ok(None);
    };
    match v.split_once(':') {
        Some(("host", base)) if !base.is_empty() => Ok(Some(Box::new(ByHost {
            base: base.to_string(),
            default: Some("main".into()),
        }))),
        Some(("header", h)) if !h.is_empty() => Ok(Some(Box::new(ByHeader {
            header: h.to_ascii_lowercase(),
            secret: env.get("OAA_TENANT_SECRET"),
            default: None,
        }))),
        _ => Err("OAA_TENANTS 要是 host:<域名> 或 header:<请求头名>".into()),
    }
}

/// 跑起来的服务器。
pub struct Running {
    pub addr: SocketAddr,
    /// `http://127.0.0.1:<端口>`（监听 0.0.0.0 时也写成 127.0.0.1）
    pub url: String,
    stop: Option<tokio::sync::oneshot::Sender<()>>,
    server: tokio::task::JoinHandle<std::io::Result<()>>,
    cores: Arc<std::sync::Mutex<Vec<Arc<Core>>>>,
}

impl Running {
    /// 服务器自己停了（出错）时返回。
    pub async fn stopped(&mut self) -> Result<(), String> {
        match (&mut self.server).await {
            Ok(r) => r.map_err(|e| e.to_string()),
            Err(e) => Err(e.to_string()),
        }
    }

    /// 等到哪个存储的单进程锁丢了（Postgres 拿着锁的连接断了，见 `oad_core::storage::instance`）时返回。
    /// 丢了以后这个进程不再写；命令行的 `serve` 看到就退出，让守护进程重启它（重启时照常等锁）。
    pub fn lock_lost(&self) -> impl Future<Output = ()> + Send + use<> {
        let cores = self.cores.clone();
        async move {
            loop {
                tokio::time::sleep(Duration::from_secs(2)).await;
                let lost = cores
                    .lock()
                    .unwrap()
                    .iter()
                    .any(|c| c.storage.instance_lock_lost());
                if lost {
                    return;
                }
            }
        }
    }

    /// 关：先让 SSE / WebSocket 结束、页面存好，再停 HTTP；都有时限。
    pub async fn shutdown(mut self) -> Result<(), String> {
        let all: Vec<Arc<Core>> = self.cores.lock().unwrap().clone();
        let down = async move {
            for c in all {
                c.shutdown().await;
            }
        };
        if tokio::time::timeout(Duration::from_secs(30), down)
            .await
            .is_err()
        {
            error!("30 秒内没存完打开的页面（存储一直出错？），强制退出");
        }
        if let Some(s) = self.stop.take() {
            let _ = s.send(());
        }
        match tokio::time::timeout(Duration::from_secs(10), &mut self.server).await {
            Ok(Ok(r)) => r.map_err(|e| e.to_string()),
            Ok(Err(e)) => Err(e.to_string()),
            Err(_) => {
                warn!("还有连接 10 秒内没结束，强制退出");
                Ok(())
            }
        }
    }
}

/// 按配置建好、监听（`OAA_PORT=0` 时随便挑一个空端口），返回跑起来的服务器。
pub async fn start(env: &Env) -> Result<Running, String> {
    if env.process_env {
        for (new, old) in oad_core::env::conflicts() {
            warn!("{new} 和 {old} 都设了，用 {new}");
        }
    }
    let auth = match env.get("OAA_AUTH").as_deref().unwrap_or("local") {
        "local" => AuthConfig::Local,
        "header" => AuthConfig::Header {
            secret: env
                .get("OAA_HEADER_SECRET")
                .ok_or("header 模式要设 OAA_HEADER_SECRET")?,
        },
        "none" => AuthConfig::None,
        "jwt" => AuthConfig::Jwt(oad_core::jwt::JwtConfig {
            secret: env.get("OAA_JWT_SECRET"),
            jwks_url: env.get("OAA_JWT_JWKS_URL"),
            issuer: env.get("OAA_JWT_ISSUER"),
            audience: env.get("OAA_JWT_AUDIENCE"),
            leeway: env.num("OAA_JWT_LEEWAY", 60, "秒数")?,
        }),
        other => {
            return Err(format!(
                "OAA_AUTH 只能是 local、header、jwt、none，不是 {other}"
            ));
        }
    };
    let host = env.get("OAA_HOST").unwrap_or_else(|| "127.0.0.1".into());
    let port: u16 = env.num("OAA_PORT", 8848, "端口号")?;
    let data_dir = PathBuf::from(env.get("OAA_DATA_DIR").unwrap_or_else(|| "./data".into()));
    let public_url = env.get("OAA_PUBLIC_URL");
    let notify = NotifyConfig {
        public_url: public_url.clone(),
        allow_private: env.flag("OAA_WEBHOOK_ALLOW_PRIVATE"),
        ..NotifyConfig::default()
    };
    if notify.allow_private {
        warn!("OAA_WEBHOOK_ALLOW_PRIVATE：webhook 可以投到内网地址（只在本机开发时用）");
    }
    let max_upload_mb: usize = env.num("OAA_MAX_UPLOAD_MB", 100, "整数")?;
    if matches!(auth, AuthConfig::None) && host != "127.0.0.1" && host != "localhost" {
        warn!(host = %host, "不登录模式监听在非本机地址上，任何能连上的人都能读写");
    }
    let mode = env.get("OAA_AUTH").unwrap_or_else(|| "local".into());
    let content_url = content_url(env, public_url.as_deref())?;
    let content_csp_sources = csp_sources(env, ServerConfig::default().content_csp_sources)?;
    let setup = Setup {
        env: env.clone(),
        auth: auth.clone(),
        notify,
        max_upload: max_upload_mb << 20,
        server: ServerConfig {
            web_dir: env.get("OAA_WEB_DIR").map(PathBuf::from),
            cookie_secure: env.flag("OAA_COOKIE_SECURE"),
            public_url,
            allowed_hosts: env.list("OAA_ALLOWED_HOSTS"),
            allowed_origins: env.list("OAA_ALLOWED_ORIGINS"),
            rate_limit: env.num("OAA_RATE_LIMIT", 1200, "整数（每分钟多少次，0 不限）")?,
            signed_url_ttl: env
                .num::<u64>("OAA_SIGNED_URL_TTL", 86400, "正整数（秒）")?
                .max(1),
            content_url,
            content_csp_sources,
            types_dir: env.get("OAA_TYPES_DIR").map(PathBuf::from),
            trusted_proxies: oad_server::client_ip::TrustedProxies::parse(
                &env.get("OAA_TRUSTED_PROXIES").unwrap_or_default(),
            )?,
            // 演示账号的邮箱；不是本地登录模式时服务器启动时打警告、不管它
            demo_user: env.get("OAA_DEMO_USER"),
            ..ServerConfig::default()
        },
        artifacts: artifact_limits(env)?,
        sample: llm_config(env)?,
        oidc: oidc_config(env)?,
        audit_days: env.num::<u32>("OAA_AUDIT_DAYS", 365, "整数（天，0 = 一直留着）")?,
        fence: None,
    };
    let cores: Arc<std::sync::Mutex<Vec<Arc<Core>>>> = Arc::default();
    let signup = env.get("OAA_SIGNUP");
    if let Some(o) = &setup.oidc
        && o.allowed_domains.is_empty()
        && signup.as_deref().map(str::trim) != Some("off")
    {
        warn!(
            "配了 OIDC 登录，没配 OAA_OIDC_ALLOWED_DOMAINS，注册也没关（OAA_SIGNUP 不是 off）：任何能在提供方登录的人第一次登录都会建一个新账号。公共的提供方（如 Google）一定要配允许的域名"
        );
    }
    let resolver = tenant_resolver(env)?;
    let build = {
        let (cores, data_dir) = (cores.clone(), data_dir.clone());
        move |fence: Option<Fence>| async move {
            let setup = Setup { fence, ..setup };
            build_app(setup, &data_dir, resolver, signup, cores).await
        }
    };
    // 单个节点：建好了再监听。集群：先监听，轮到当主节点时再建
    enum Mode<B> {
        Single(Router),
        Cluster(cluster::Node, B),
    }
    let how = match cluster::Config::from_env(env)? {
        None => Mode::Single(build(None).await?),
        Some(c) => {
            // S3 的配置不对现在就报错，别等到接替主节点的时候
            open_blobs(env, &data_dir, None)?;
            Mode::Cluster(c.join(env).await?, build)
        }
    };
    let listener = tokio::net::TcpListener::bind((host.as_str(), port))
        .await
        .map_err(|e| format!("监听 {host}:{port} 失败：{e}"))?;
    let addr = listener.local_addr().map_err(|e| e.to_string())?;
    let shown = if host == "0.0.0.0" || host == "::" {
        "127.0.0.1".to_string()
    } else {
        host.clone()
    };
    let url = format!("http://{shown}:{}", addr.port());
    info!(
        "在 {url} 上服务（{mode} 模式，数据目录 {}）",
        shown_dir(&data_dir)
    );
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let server = match how {
        Mode::Single(app) => tokio::spawn(
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(async move {
                let _ = stopped.await;
            })
            .into_future(),
        ),
        Mode::Cluster(node, build) => {
            tokio::spawn(node.run(listener, stopped, |fence| build(Some(fence))))
        }
    };
    Ok(Running {
        addr,
        url,
        stop: Some(stop),
        server,
        cores,
    })
}

/// 建 HTTP 服务。单租户：一套；多租户：用到哪个租户建哪个，数据在 <数据目录>/tenants/<租户>/。建好的 `Core` 放进 cores。
async fn build_app(
    mut setup: Setup,
    data_dir: &Path,
    resolver: Option<Box<dyn TenantResolver>>,
    signup: Option<String>,
    cores: Arc<std::sync::Mutex<Vec<Arc<Core>>>>,
) -> Result<Router, String> {
    Ok(match resolver {
        None => {
            let core = build_core(&setup, data_dir, None).await?;
            apply_signup(&core, signup.as_deref());
            cores.lock().unwrap().push(core.clone());
            oad_server::router(AppState::new(core, setup.server.clone()))
        }
        Some(resolver) => {
            // 租户的 Host 各不一样：Host 检查交给租户解析（认不出的 404）
            setup.server.allowed_hosts = vec!["*".into()];
            let root = data_dir.join("tenants");
            let factory: oad_server::tenant::TenantFactory = Arc::new(move |t: String| {
                let (setup, root, cores, signup) =
                    (setup.clone(), root.clone(), cores.clone(), signup.clone());
                Box::pin(async move {
                    let core = build_core(&setup, &root.join(&t), Some(&t)).await?;
                    apply_signup(&core, signup.as_deref());
                    cores.lock().unwrap().push(core.clone());
                    info!(tenant = %t, "租户已启动");
                    Ok(oad_server::router(AppState::new(
                        core,
                        setup.server.clone(),
                    )))
                })
            });
            info!("多租户模式");
            oad_server::tenant::multi_tenant_boxed(resolver, factory)
        }
    })
}

/// `OAA_SIGNUP` 也可以是调用方给的（core 自己只看进程的环境变量）。
fn apply_signup(core: &Core, v: Option<&str>) {
    use oad_core::members::SignupMode;
    match v {
        Some("open") => core.set_signup_mode(SignupMode::Open),
        Some("off") => core.set_signup_mode(SignupMode::Off),
        Some(_) => core.set_signup_mode(SignupMode::Invite),
        None => {}
    }
}

/// 在自己的线程、自己的 tokio 运行时上跑的服务器（给 Node / Python 绑定用：它们的线程不归我们管）。
pub struct Background {
    pub url: String,
    pub port: u16,
    stop: Option<std::sync::mpsc::Sender<()>>,
    thread: Option<std::thread::JoinHandle<Result<(), String>>>,
}

impl Background {
    /// 起一个线程，在上面建运行时、启动服务器；监听好了才返回。
    pub fn start(env: Env) -> Result<Background, String> {
        // 不再是主节点时要重启进程，宿主的进程不归我们管
        if env.get("OAA_CLUSTER_ADVERTISE").is_some() {
            return Err(
                "进程内的服务器不支持集群（OAA_CLUSTER_ADVERTISE）：用命令行的 serve".into(),
            );
        }
        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<(String, u16), String>>();
        let (stop_tx, stop_rx) = std::sync::mpsc::channel::<()>();
        let thread = std::thread::Builder::new()
            .name("open-agent-artifacts".into())
            .spawn(move || -> Result<(), String> {
                let rt = tokio::runtime::Builder::new_multi_thread()
                    .enable_all()
                    .thread_name("open-agent-artifacts-worker")
                    .build()
                    .map_err(|e| e.to_string())?;
                rt.block_on(async move {
                    let running = match start(&env).await {
                        Ok(r) => r,
                        Err(e) => {
                            let _ = ready_tx.send(Err(e.clone()));
                            return Err(e);
                        }
                    };
                    let _ = ready_tx.send(Ok((running.url.clone(), running.addr.port())));
                    // 等关的信号（在阻塞线程上等，别占着运行时）
                    let _ = tokio::task::spawn_blocking(move || stop_rx.recv()).await;
                    running.shutdown().await
                })
            })
            .map_err(|e| e.to_string())?;
        match ready_rx.recv() {
            Ok(Ok((url, port))) => Ok(Background {
                url,
                port,
                stop: Some(stop_tx),
                thread: Some(thread),
            }),
            Ok(Err(e)) => {
                let _ = thread.join();
                Err(e)
            }
            Err(_) => Err(thread
                .join()
                .map_err(|_| "服务器线程崩了".to_string())?
                .err()
                .unwrap_or_default()),
        }
    }

    /// 关掉、等线程结束（页面都存好）。关过了再调什么也不做。
    pub fn close(&mut self) -> Result<(), String> {
        if let Some(s) = self.stop.take() {
            let _ = s.send(());
        }
        match self.thread.take() {
            Some(t) => t.join().map_err(|_| "服务器线程崩了".to_string())?,
            None => Ok(()),
        }
    }
}

impl Drop for Background {
    fn drop(&mut self) {
        let _ = self.close();
    }
}

/// 打日志（只装一次；宿主自己装过就算了）。`RUST_LOG` 控制级别，默认 info。
pub fn init_logging() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .try_init();
}

/// 日志写 stderr（stdout 留给 stdio 协议）。
pub fn init_logging_stderr() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .with_writer(std::io::stderr)
        .with_ansi(false)
        .try_init();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(key_name("dataDir"), "OAA_DATA_DIR");
        assert_eq!(key_name("data_dir"), "OAA_DATA_DIR");
        assert_eq!(key_name("OAA_PORT"), "OAA_PORT");
        assert_eq!(key_name("jwtJwksUrl"), "OAA_JWT_JWKS_URL");
        assert_eq!(key_name("auth"), "OAA_AUTH");
        // 旧名字、不带前缀的大写名字也是同一项
        assert_eq!(key_name("OAD_DATA_DIR"), "OAA_DATA_DIR");
        assert_eq!(key_name("DATA_DIR"), "OAA_DATA_DIR");
        assert_eq!(key_name("PORT"), "OAA_PORT");
    }

    #[test]
    fn quoted_dir() {
        assert_eq!(
            shell_quote("/opt/homebrew/var/open-agent-artifacts"),
            "/opt/homebrew/var/open-agent-artifacts"
        );
        assert_eq!(shell_quote("/Users/me/My Docs"), "'/Users/me/My Docs'");
        assert_eq!(shell_quote("/tmp/it's"), r"'/tmp/it'\''s'");
        // 相对路径写成绝对的
        assert!(shown_dir(Path::new("./no-such-dir-here")).starts_with('/'));
    }

    #[test]
    fn background_start_close() {
        let dir = std::env::temp_dir().join(format!("oad-bg-{}", std::process::id()));
        let mut b = Background::start(Env::with([
            ("port".to_string(), "0".to_string()),
            ("auth".into(), "none".into()),
            ("dataDir".into(), dir.to_string_lossy().to_string()),
        ]))
        .unwrap();
        assert!(b.port > 0 && b.url.starts_with("http://127.0.0.1:"));
        let s = std::net::TcpStream::connect(("127.0.0.1", b.port));
        assert!(s.is_ok());
        b.close().unwrap();
        b.close().unwrap();
        assert!(std::net::TcpStream::connect(("127.0.0.1", b.port)).is_err());
        let _ = std::fs::remove_dir_all(dir);
        assert!(Background::start(Env::with([("auth".to_string(), "nope".to_string())])).is_err());
    }

    /// 单进程锁跟着服务器走：关掉以后同一个数据目录马上能再起（Node、Python 绑定也是这样起、这样关的）；
    /// 跑着的时候命令行的一次性命令（`Shared`）不等也能打开，服务器那样等锁的打不开。
    #[test]
    fn background_restart_same_dir() {
        let dir = std::env::temp_dir().join(format!("oad-bg-restart-{}", std::process::id()));
        let env = || {
            Env::with([
                ("port".to_string(), "0".to_string()),
                ("auth".into(), "none".into()),
                ("dataDir".into(), dir.to_string_lossy().to_string()),
            ])
        };
        let mut b = Background::start(env()).unwrap();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let t = std::time::Instant::now();
            let cli = open_storage(&env(), &dir, None, InstanceLock::Shared)
                .await
                .unwrap();
            assert!(t.elapsed() < Duration::from_secs(3), "{:?}", t.elapsed());
            assert!(!cli.workspaces().await.unwrap().is_empty());
            drop(cli);
            let short = InstanceLock::Wait(Duration::from_millis(300));
            let e = open_storage(&env(), &dir, None, short).await.err().unwrap();
            assert!(e.contains("另一个服务器进程正在用这个数据目录"), "{e}");
        });
        b.close().unwrap();
        let t = std::time::Instant::now();
        let mut b = Background::start(env()).unwrap();
        assert!(
            t.elapsed() < Duration::from_secs(5),
            "关掉以后要马上放锁：{:?}",
            t.elapsed()
        );
        b.close().unwrap();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn llm() {
        let env = |kv: &[(&str, &str)]| Env {
            vars: kv
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
            process_env: false,
        };
        assert!(llm_config(&env(&[])).unwrap().is_none());
        assert!(llm_config(&env(&[("OAA_LLM_MODEL", "m")])).is_err());
        assert!(
            llm_config(&env(&[
                ("OAA_LLM_BASE_URL", "ftp://x"),
                ("OAA_LLM_MODEL", "m")
            ]))
            .is_err()
        );
        let c = llm_config(&env(&[
            ("OAA_LLM_BASE_URL", "http://127.0.0.1:9/v1/"),
            ("OAA_LLM_MODEL", "m"),
            ("OAA_LLM_RATE", "5"),
        ]))
        .unwrap()
        .unwrap();
        assert_eq!(
            (
                c.base_url.as_str(),
                c.max_tokens,
                c.rate,
                c.api_key.is_none()
            ),
            ("http://127.0.0.1:9/v1", 1024, 5, true)
        );
        let l = artifact_limits(&env(&[("OAA_DB_MAX_MB", "2")])).unwrap();
        assert_eq!(l.db_max_bytes, 2 << 20);
    }
}
