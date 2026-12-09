//! HTTP 层：`router(state)` 返回 axum Router，别的 Rust 服务可以直接挂进去。接口见 docs/phase1-contract.md。
mod access;
mod api;
mod artifact_db;
mod artifacts;
mod audit;
pub mod client_ip;
mod collab;
mod content;
mod dbs;
mod demo;
mod embed;
mod error;
mod files;
mod guard;
mod history;
pub mod i18n;
mod limit;
mod members;
mod oidc;
pub mod openapi;
mod room;
mod sample;
mod share;
mod share_events;
mod suggestions;
mod sync;
pub mod tenant;
mod transfer;
mod trash;
mod types;
mod web;
mod wsettings;

pub use error::ApiError;

use axum::Router;
use oad_core::Core;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

#[derive(Clone, Debug)]
pub struct ServerConfig {
    /// 从这个目录读网页（开发用）；不给就用打进二进制的 apps/web/dist。
    pub web_dir: Option<PathBuf>,
    /// 会话 cookie 加 Secure（走 HTTPS 时打开）。
    pub cookie_secure: bool,
    /// 对外的地址（如 `https://docs.example.com`），它的 Host 和 Origin 都允许。
    pub public_url: Option<String>,
    /// 额外允许的 Host（不含端口）；有 `*` 就不检查 Host。见 guard 模块。
    pub allowed_hosts: Vec<String>,
    /// 额外允许的 Origin（跨源嵌入时），如 `https://app.example.com`。
    pub allowed_origins: Vec<String>,
    /// 同一个 IP + 邮箱在 `login_window` 里最多失败几次。
    pub login_max_failures: u32,
    /// 同一个 IP（不管邮箱）在 `login_window` 里最多失败几次：防止从一个 IP 换着邮箱试密码。
    pub login_ip_max_failures: u32,
    pub login_window: Duration,
    /// 每个调用者每分钟最多多少次接口请求，0 不限（默认；命令行程序按 `OAA_RATE_LIMIT`，默认 1200）。
    /// 公开链接（`/s/…`）的页面和接口也按它算（访客按 IP）；公开链接里的图片、文件另算一个桶，额度是它的
    /// [`FILES_RATE_FACTOR`] 倍。
    pub rate_limit: u32,
    /// 公开链接的实时事件流（`/s/{token}/_/events`）每个 IP（IPv6 按 /64）同时最多几条，默认 20。
    pub public_streams_per_ip: usize,
    /// 公开链接的实时事件流整个服务器同时最多几条，默认 1000。
    pub public_streams_max: usize,
    /// 文件签名地址（`?exp=&sig=`）的有效期，秒（`OAA_SIGNED_URL_TTL`，默认 86400）。
    pub signed_url_ttl: u64,
    /// 作品内容的单独域名（`OAA_CONTENT_URL`，如 `https://usercontent.example.com`）。配了以后这个域名只出 `/c/…` 和
    /// `/healthz`，应用域名上的 `/c/…` 404；不配就和应用同一个域名（内容响应照样带 CSP sandbox）。
    pub content_url: Option<String>,
    /// 作品页面能加载脚本、样式、字体的 CDN（CSP 里的 {CDN}）。默认 [`content::DEFAULT_CDN`]，
    /// `OAA_CONTENT_CSP_SOURCES` 追加（`none` 清空）。
    pub content_csp_sources: Vec<String>,
    /// 内置作品类型的目录（`OAA_TYPES_DIR`）：下面每个子目录是一个类型，和打进二进制的 `types/` 一起用，同一个 id 用这里的。
    pub types_dir: Option<PathBuf>,
    /// 信得过的反向代理（`OAA_TRUSTED_PROXIES`）：对端是它们时才看 `X-Forwarded-For`（审计、登录限流、请求限流的 IP）。
    /// 默认空：谁都不信，只用 TCP 对端地址。
    pub trusted_proxies: client_ip::TrustedProxies,
    /// 演示账号的邮箱（`OAA_DEMO_USER`）：登录页多一个“进入演示（只读）”，不用密码以这个账号登录；这个账号只能读。
    /// 只在本地登录（`local`）模式下有用，见 [`demo`]。
    pub demo_user: Option<String>,
}

impl Default for ServerConfig {
    fn default() -> Self {
        ServerConfig {
            web_dir: None,
            cookie_secure: false,
            public_url: None,
            allowed_hosts: Vec::new(),
            allowed_origins: Vec::new(),
            login_max_failures: 10,
            login_ip_max_failures: 50,
            login_window: Duration::from_secs(15 * 60),
            rate_limit: 0,
            public_streams_per_ip: share_events::PER_IP,
            public_streams_max: share_events::MAX,
            signed_url_ttl: 86400,
            content_url: None,
            content_csp_sources: content::DEFAULT_CDN.iter().map(|s| s.to_string()).collect(),
            types_dir: None,
            trusted_proxies: client_ip::TrustedProxies::default(),
            demo_user: None,
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    pub core: Arc<Core>,
    pub config: Arc<ServerConfig>,
    login_limit: Arc<limit::LoginLimiter>,
    /// 只按 IP 的登录失败计数（不管邮箱）
    login_ip_limit: Arc<limit::LoginLimiter>,
    rate: Arc<limit::RateLimiter>,
    /// 公开链接里的图片、文件的限流（额度是 `rate` 的 [`FILES_RATE_FACTOR`] 倍）
    rate_files: Arc<limit::RateLimiter>,
    /// 作品的 room（内存里，见 [`room`]）
    rooms: Arc<room::Rooms>,
    /// 公开链接的实时事件流，见 [`share_events`]
    live: Arc<share_events::Streams>,
    /// 演示登录（`OAA_DEMO_USER`），见 [`demo`]
    demo: Arc<demo::Demo>,
}

/// 公开链接里的图片、文件（`/s/{token}/_/files/…`、`/_/media/…`）的限流额度是 `rate_limit` 的几倍：
/// 一个公开页面常常有上百张图（浏览器缓存一年，不重复取），和页面、接口挤一个桶，看几页图多的页面就会把接口挤掉。
pub const FILES_RATE_FACTOR: u32 = 4;

impl AppState {
    /// 顺带设好内置的作品类型（见 [`types::load_builtin`]）。
    pub fn new(core: Arc<Core>, config: ServerConfig) -> Self {
        let s = AppState {
            core,
            rate: Arc::new(limit::RateLimiter::new(config.rate_limit)),
            rate_files: Arc::new(limit::RateLimiter::new(
                config.rate_limit.saturating_mul(FILES_RATE_FACTOR),
            )),
            live: Arc::new(share_events::Streams::new(
                config.public_streams_per_ip,
                config.public_streams_max,
            )),
            login_limit: Arc::new(limit::LoginLimiter::new(
                config.login_max_failures,
                config.login_window,
            )),
            login_ip_limit: Arc::new(limit::LoginLimiter::new(
                config.login_ip_max_failures,
                config.login_window,
            )),
            demo: Arc::new(demo::Demo::new(config.demo_user.as_deref())),
            config: Arc::new(config),
            rooms: Arc::default(),
        };
        types::load_builtin(&s);
        types::watch_types_dir(&s);
        demo::check_at_startup(&s);
        s
    }
}

/// 限流的桶（M5 安全修复：以前带什么 token / cookie 都拿来当桶键，每次换一个编出来的就是新的额度）：
/// - 认得出的登录（会话、token、宿主转发的用户头验过）按这个人算；认出来的人放进 extensions，后面的处理不用再认一次；
/// - 带有效签名的文件地址（`?exp=&sig=`，图片、文件，不带登录）按文件算：一个公司的人共用一个出口 IP，打开图多的页面不会互相挤掉额度；
/// - 别的（没登录、token 不对、签名不对或过期）一律按 IP。
async fn rate_bucket(s: &AppState, parts: &mut axum::http::request::Parts) -> String {
    // 这里只认人，不管演示账号只读（[`api::authenticate`] 在处理请求时管）：它改东西的请求照样按它自己算
    if let Ok(Some(p)) = api::identify(s, parts).await {
        let key = format!("p:{}", p.user_id);
        parts.extensions.insert(api::Authed(p));
        return key;
    }
    if let Some(subject) = signed_subject(s, parts) {
        return format!("sig:{subject}");
    }
    format!("ip:{}", client_ip::of(&parts.extensions))
}

/// 签名有效的文件、图片地址签的是什么（文件 id 或媒体 hash）；不是、签名不对或过期了是 None。
fn signed_subject(s: &AppState, parts: &axum::http::request::Parts) -> Option<String> {
    let q = parts.uri.query()?;
    let param = |name: &str| {
        q.split('&')
            .find_map(|kv| kv.strip_prefix(name)?.strip_prefix('='))
    };
    let (exp, sig) = (param("exp")?, param("sig")?);
    // 在 /api/v1 里面，路径不带前缀
    let subject = oad_core::signed::subject_of(&format!("/api/v1{}", parts.uri.path()))?;
    s.core
        .signer
        .verify(subject.key(), exp, sig, oad_core::signed::now_secs())
        .ok()?;
    Some(subject.key().to_string())
}

/// 全部路由：`/api/v1/...`、`/mcp`（MCP，Agent token）和网页。登录限流按 IP 算，要用
/// `into_make_service_with_connect_info::<SocketAddr>()` 起服务（没有就只按邮箱算）。
pub fn router(state: AppState) -> Router {
    Router::new()
        .nest("/api/v1", api_v1(&state))
        .nest("/s", share::public_routes(&state))
        .nest("/c", content::routes())
        .merge(content::top_routes())
        .nest("/embed", embed::routes())
        .nest_service("/mcp", oad_mcp::router(state.core.clone()))
        .fallback(web::serve)
        .layer(axum::middleware::from_fn(audit::request_meta))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            guard::check,
        ))
        // 最外层：先算出请求方的 IP（信得过的代理后面按 X-Forwarded-For），限流、审计、登录都用它
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            client_ip::resolve,
        ))
        .with_state(state)
}

/// `/api/v1`：限流、错误信息的语言、压缩、跨域（CORS）。CORS 在最外面：预检直接回，429、401 也带 CORS 头（别的域名的页面才读得到）。
fn api_v1(state: &AppState) -> Router<AppState> {
    api::routes()
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            rate_limit,
        ))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            i18n::errors,
        ))
        .layer(compress_json())
        .layer(guard::cors(&state.config))
}

/// 只有接口，不带网页（宿主自己出网页时用）。
pub fn api_router(state: AppState) -> Router {
    Router::new()
        .nest("/api/v1", api_v1(&state))
        .nest("/s", share::public_routes(&state))
        .nest("/c", content::routes())
        .merge(content::top_routes())
        .nest("/embed", embed::routes())
        .nest_service("/mcp", oad_mcp::router(state.core.clone()))
        .layer(axum::middleware::from_fn(audit::request_meta))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            guard::check,
        ))
        // 最外层：先算出请求方的 IP（信得过的代理后面按 X-Forwarded-For），限流、审计、登录都用它
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            client_ip::resolve,
        ))
        .with_state(state)
}

/// 接口的 JSON 响应超过 1KB 按 Accept-Encoding 压（br 优先，质量 4；其次 gzip）。只看 application/json：
/// SSE、WebSocket、别的类型的文件都不动；Range 响应、自己压过的（库的行，带着 Content-Encoding）也不再压。
pub(crate) fn compress_json() -> tower_http::compression::CompressionLayer<JsonOver1K> {
    tower_http::compression::CompressionLayer::new()
        .no_deflate()
        .no_zstd()
        .compress_when(JsonOver1K)
}

#[derive(Clone, Copy)]
pub(crate) struct JsonOver1K;

impl tower_http::compression::Predicate for JsonOver1K {
    fn should_compress<B: axum::body::HttpBody>(&self, r: &axum::http::Response<B>) -> bool {
        use tower_http::compression::predicate::SizeAbove;
        r.headers()
            .get(axum::http::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|t| t.starts_with("application/json"))
            && SizeAbove::new(1024).should_compress(r)
    }
}

/// 限流：每个响应带 RateLimit-* 头，超了 429 + Retry-After。
pub(crate) async fn rate_limit(
    axum::extract::State(s): axum::extract::State<AppState>,
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let rate = s.rate.clone();
    limited(&s, &rate, req, next).await
}

/// 公开链接里的图片、文件：和 [`rate_limit`] 一样按人 / IP 算，单独一个桶（额度大些，见 [`FILES_RATE_FACTOR`]）。
pub(crate) async fn rate_limit_files(
    axum::extract::State(s): axum::extract::State<AppState>,
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let rate = s.rate_files.clone();
    limited(&s, &rate, req, next).await
}

async fn limited(
    s: &AppState,
    rate: &limit::RateLimiter,
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    use axum::http::{HeaderValue, header};
    use axum::response::IntoResponse;
    if !rate.enabled() {
        return next.run(req).await;
    }
    let (mut parts, body) = req.into_parts();
    let key = rate_bucket(s, &mut parts).await;
    let req = axum::extract::Request::from_parts(parts, body);
    let q = rate.hit(&key);
    let mut res = if q.ok {
        next.run(req).await
    } else {
        let mut r = ApiError::new(
            axum::http::StatusCode::TOO_MANY_REQUESTS,
            "too_many_requests",
            "请求太多，稍后再试",
        )
        .into_response();
        r.headers_mut()
            .insert(header::RETRY_AFTER, HeaderValue::from(q.reset));
        r
    };
    let hs = res.headers_mut();
    hs.insert("ratelimit-limit", HeaderValue::from(q.limit));
    hs.insert("ratelimit-remaining", HeaderValue::from(q.remaining));
    hs.insert("ratelimit-reset", HeaderValue::from(q.reset));
    res
}
