//! 演示登录（`OAA_DEMO_USER`）：公开演示用，不用密码、只能看。
//!
//! - 运维设 `OAA_DEMO_USER=<一个已有账号的邮箱>`，只在本地登录（`local`）模式下有用，别的模式启动时打一行警告、不管它。
//!   登录页多一个“进入演示（只读）”的按钮，点了 `POST /api/v1/auth/demo`：不用密码以这个账号登录，会话 1 天
//!   （[`SESSION_SECS`]），每个 IP（IPv6 按 /64）每小时最多 [`PER_IP_PER_HOUR`] 次。
//! - 这个账号在它所在的每个工作区都要是 viewer，不然不让进（日志里说为什么）。
//! - 只读在服务器上管：认人的地方（[`crate::api::authenticate`]）认出是这个账号、请求又不是 GET / HEAD / OPTIONS 时，
//!   除了 [`ALLOWED_POSTS`] 里几个不改东西的 POST，一律 403 `demo_read_only`。按账号编号比：用密码登录这个账号也一样只读。
//!   协同编辑的 WebSocket 对它也只读（节点上单独授了编辑也不行，见 [`crate::sync`]）；room 只在内存里转消息，不存东西。
//!   所以它发不了评论、写不了作品的状态和库，公开演示不用每晚重置数据。
use crate::api::{ApiResult, Me, me_json, session_cookie};
use crate::limit::LoginLimiter;
use crate::openapi::ErrorBody;
use crate::{ApiError, AppState};
use axum::Json;
use axum::extract::{MatchedPath, State};
use axum::http::request::Parts;
use axum::http::{Extensions, HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use oad_core::{AuthMode, Principal, PrincipalKind, Role, User};
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::Duration;

/// 演示会话多久过期（秒）：1 天。cookie 的 Max-Age 和存着的会话一样长。
pub const SESSION_SECS: i64 = 24 * 3600;
/// 每个 IP（IPv6 按 /64）每小时最多进几次演示。
pub const PER_IP_PER_HOUR: u32 = 20;

/// 演示账号能发的 POST（都不改别人看得到的东西）：路由按 `/api/v1` 里面的写法。
/// 只放行这几个，别的不是 GET / HEAD / OPTIONS 的请求一律拒绝（新加的接口默认也拒绝）。
pub const ALLOWED_POSTS: &[&str] = &[
    // 退出登录
    "/auth/logout",
    // 库的查询（只读）
    "/databases/{id}/query",
    // 给看得到的文件、图片签名（只算签名，不存东西）
    "/files/sign",
    // 把自己的通知标成已读
    "/me/notifications/read",
];

/// 演示登录的状态：配的邮箱、认出来的账号编号、每个 IP 的次数。
pub(crate) struct Demo {
    email: Option<String>,
    /// 演示账号的编号：第一次要用时按邮箱查，查到了记下（账号删不掉、邮箱改不了，查到的一直有效）；没查到不记，下次再查
    id: Mutex<Option<String>>,
    /// 每个 IP 进了几次（成功的才算）
    limit: LoginLimiter,
}

impl Demo {
    pub(crate) fn new(email: Option<&str>) -> Self {
        Demo {
            email: email
                .map(str::trim)
                .filter(|e| !e.is_empty())
                .map(str::to_string),
            id: Mutex::new(None),
            limit: LoginLimiter::new(PER_IP_PER_HOUR, Duration::from_secs(3600)),
        }
    }

    fn remember(&self, id: &str) {
        *self.id.lock().unwrap() = Some(id.to_string());
    }
}

/// 配了演示账号、又是本地登录模式时，它的邮箱。
fn email(s: &AppState) -> Option<&str> {
    if s.core.auth.mode() != AuthMode::Local {
        return None;
    }
    s.demo.email.as_deref()
}

/// 这个调用者是不是演示账号。没配演示账号时不查库。
pub(crate) async fn is_demo(s: &AppState, p: &Principal) -> ApiResult<bool> {
    let Some(email) = email(s) else {
        return Ok(false);
    };
    if p.kind != PrincipalKind::User {
        return Ok(false);
    }
    if let Some(id) = s.demo.id.lock().unwrap().as_deref() {
        return Ok(id == p.user_id);
    }
    Ok(match s.core.storage.user_by_email(email).await? {
        Some((u, _)) => {
            s.demo.remember(&u.id);
            u.id == p.user_id
        }
        None => false,
    })
}

/// 不用演示账号的身份也能发的请求：GET / HEAD / OPTIONS，和 [`ALLOWED_POSTS`]。
/// 按匹配上的路由（`MatchedPath`，带不带 `/api/v1` 前缀都认）比，不看原始路径：编码、多余的斜杠都绕不过去；
/// 没有匹配上的路由时不放行。
fn allowed(parts: &Parts) -> bool {
    match parts.method {
        Method::GET | Method::HEAD | Method::OPTIONS => true,
        Method::POST => parts
            .extensions
            .get::<MatchedPath>()
            .map(|m| route_in_api(m.as_str()))
            .is_some_and(|r| ALLOWED_POSTS.contains(&r)),
        _ => false,
    }
}

/// 路由去掉 `/api/v1` 前缀（宿主把接口挂在别的前缀下面时也去掉）。
fn route_in_api(route: &str) -> &str {
    route.rsplit_once("/api/v1").map_or(route, |(_, r)| r)
}

/// 演示账号只能看：认出调用者以后调（[`crate::api::authenticate`]）。不是要改东西的请求不查是不是演示账号。
pub(crate) async fn guard(s: &AppState, parts: &Parts, p: &Principal) -> ApiResult<()> {
    if allowed(parts) || !is_demo(s, p).await? {
        return Ok(());
    }
    Err(read_only())
}

pub(crate) fn read_only() -> ApiError {
    ApiError::new(
        StatusCode::FORBIDDEN,
        "demo_read_only",
        "演示账号只能看，不能改",
    )
}

/// 配的演示账号现在怎么样。
enum Account {
    /// 没配（或者不是本地登录模式）
    Off,
    /// 配了，但没有这个账号
    Missing,
    /// 在这些工作区里不只是 viewer（“工作区名（角色）”，顿号隔开）
    NotViewer(String),
    Ready(User),
}

async fn account(s: &AppState) -> ApiResult<Account> {
    let Some(email) = email(s) else {
        return Ok(Account::Off);
    };
    let user = match s.core.storage.user_by_email(email).await? {
        Some((u, _)) if u.kind == PrincipalKind::User => u,
        _ => return Ok(Account::Missing),
    };
    s.demo.remember(&user.id);
    let higher: Vec<String> = s
        .core
        .storage
        .user_workspaces(&user.id)
        .await?
        .into_iter()
        .filter(|(_, r)| *r != Role::Viewer)
        .map(|(w, r)| format!("{}（{}）", w.name, r.as_str()))
        .collect();
    if !higher.is_empty() {
        return Ok(Account::NotViewer(higher.join("、")));
    }
    Ok(Account::Ready(user))
}

/// 登录页要不要显示演示按钮：配了、账号在、而且是只读的。
pub(crate) async fn available(s: &AppState) -> ApiResult<bool> {
    Ok(matches!(account(s).await?, Account::Ready(_)))
}

/// 启动时看一眼配置：不是本地登录模式、账号不在、不只是 viewer 时打警告（不拦启动）。
pub(crate) fn check_at_startup(s: &AppState) {
    let Some(email) = s.demo.email.clone() else {
        return;
    };
    let mode = s.core.auth.mode();
    if mode != AuthMode::Local {
        tracing::warn!(
            "OAA_DEMO_USER 只在本地登录（OAA_AUTH=local）时有用，现在是 {}：不开演示登录",
            format!("{mode:?}").to_lowercase()
        );
        return;
    }
    let Ok(rt) = tokio::runtime::Handle::try_current() else {
        return;
    };
    let s = s.clone();
    rt.spawn(async move {
        match account(&s).await {
            Ok(Account::Ready(_)) => tracing::info!(%email, "演示登录已开（只读）"),
            Ok(Account::Off) => {}
            Ok(a) => warn_unusable(&email, &a),
            Err(e) => tracing::warn!(%email, "查演示账号失败：{}", e.message),
        }
    });
}

fn warn_unusable(email: &str, a: &Account) {
    match a {
        Account::Missing => tracing::warn!(
            %email,
            "OAA_DEMO_USER 指的账号不存在，演示登录不能用。先建好：open-agent-artifacts user add --email {email} --role viewer"
        ),
        Account::NotViewer(w) => tracing::warn!(
            %email,
            "演示账号要在它所在的每个工作区都是 viewer，它在 {w} 不是：演示登录不能用（只读的保证靠这个）。把它改成 viewer"
        ),
        Account::Off | Account::Ready(_) => {}
    }
}

/// 按 IP 计数的键：IPv4 一个地址一个，IPv6 按 /64（一台机器常常有一整段）。
fn ip_key(ext: &Extensions) -> String {
    match ext
        .get::<crate::client_ip::ClientIp>()
        .map(|c| c.0.to_canonical())
    {
        Some(IpAddr::V6(a)) => {
            let g = a.segments();
            format!("{:x}:{:x}:{:x}:{:x}::/64", g[0], g[1], g[2], g[3])
        }
        Some(IpAddr::V4(a)) => a.to_string(),
        None => crate::client_ip::of(ext),
    }
}

#[utoipa::path(post, path = "/auth/demo", tag = "auth", security(()),
    description = "演示登录（`OAA_DEMO_USER`，本地登录模式）：不用密码，以配的演示账号登录，Set-Cookie 带会话（1 天）。\
这个账号只能看：改东西的接口都回 403 `demo_read_only`（退出登录、库的查询、文件签名、把通知标成已读除外），自己的资料、密码也不能改。\
没配演示账号时 404；账号在哪个工作区不只是 viewer 时 403（不让进）；每个 IP 每小时最多 20 次，超了 429 + Retry-After。",
    responses((status = 200, body = Me, description = "登录了，Set-Cookie 带会话（Max-Age 86400）"), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody), (status = 429, body = ErrorBody)))]
pub(crate) async fn demo_login(State(s): State<AppState>, parts: Parts) -> ApiResult<Response> {
    let Some(email) = email(&s).map(str::to_string) else {
        return Err(ApiError::not_found("没有演示账号"));
    };
    let ip = ip_key(&parts.extensions);
    if let Some(wait) = s.demo.limit.check(&ip) {
        let mut res = ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_requests",
            "进演示的次数太多，稍后再试",
        )
        .into_response();
        res.headers_mut().insert(
            header::RETRY_AFTER,
            HeaderValue::from(wait.as_secs().max(1)),
        );
        return Ok(res);
    }
    let user = match account(&s).await? {
        Account::Ready(u) => u,
        Account::Off => return Err(ApiError::not_found("没有演示账号")),
        a @ Account::Missing => {
            warn_unusable(&email, &a);
            return Err(ApiError::not_found("没有演示账号"));
        }
        a @ Account::NotViewer(_) => {
            warn_unusable(&email, &a);
            return Err(ApiError::new(
                StatusCode::FORBIDDEN,
                "forbidden",
                "演示暂时用不了",
            ));
        }
    };
    s.demo.limit.fail(&ip);
    // 和 OIDC 登录一样直接建会话（不验密码），只是 1 天就过期
    let token = oad_core::ids::new_token();
    let expires = oad_core::ids::now_ms() + SESSION_SECS * 1000;
    s.core
        .storage
        .create_session(&oad_core::ids::hash_token(&token), &user.id, expires)
        .await?;
    s.core.audit_login(&user, "demo").await;
    let me = me_json(&s, &Principal::from(&user)).await?;
    let mut res = Json(me).into_response();
    res.headers_mut()
        .insert(header::SET_COOKIE, session_cookie(&s, &token, SESSION_SECS));
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn routes() {
        assert_eq!(
            route_in_api("/api/v1/databases/{id}/query"),
            "/databases/{id}/query"
        );
        assert_eq!(route_in_api("/files/sign"), "/files/sign");
        assert_eq!(route_in_api("/docs/api/v1/files/sign"), "/files/sign");
    }

    fn parts(method: Method, route: Option<&str>) -> Parts {
        let mut r = axum::http::Request::builder()
            .method(method)
            .uri("/x")
            .body(())
            .unwrap();
        if let Some(route) = route {
            r.extensions_mut().insert(matched(route));
        }
        r.into_parts().0
    }

    /// `MatchedPath` 不能直接建：经一个路由拿一个。
    fn matched(route: &str) -> MatchedPath {
        use tower::ServiceExt;
        let got = std::sync::Arc::new(Mutex::new(None));
        let g = got.clone();
        let app = axum::Router::new().route(
            route,
            axum::routing::any(move |m: MatchedPath| {
                let g = g.clone();
                async move {
                    *g.lock().unwrap() = Some(m);
                }
            }),
        );
        let path = route.replace("{id}", "abc");
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        rt.block_on(async {
            app.oneshot(
                axum::http::Request::builder()
                    .uri(path)
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        });
        got.lock().unwrap().take().unwrap()
    }

    #[test]
    fn allowlist() {
        assert!(allowed(&parts(Method::GET, None)));
        assert!(allowed(&parts(Method::HEAD, None)));
        assert!(allowed(&parts(Method::OPTIONS, None)));
        for r in ALLOWED_POSTS {
            assert!(allowed(&parts(Method::POST, Some(r))), "{r}");
            assert!(
                allowed(&parts(Method::POST, Some(&format!("/api/v1{r}")))),
                "{r}"
            );
        }
        // 没匹配上路由、别的方法、别的 POST：不放行
        assert!(!allowed(&parts(Method::POST, None)));
        assert!(!allowed(&parts(Method::PUT, Some("/files/sign"))));
        assert!(!allowed(&parts(Method::PATCH, Some("/me"))));
        assert!(!allowed(&parts(Method::DELETE, Some("/auth/logout"))));
        assert!(!allowed(&parts(Method::POST, Some("/me/password"))));
        assert!(!allowed(&parts(Method::POST, Some("/pages/{id}/comments"))));
    }

    #[test]
    fn ip_keys() {
        let key = |ip: &str| {
            let mut e = Extensions::new();
            e.insert(crate::client_ip::ClientIp(ip.parse().unwrap()));
            ip_key(&e)
        };
        assert_eq!(key("203.0.113.9"), "203.0.113.9");
        assert_eq!(key("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
        assert_eq!(key("2001:db8:1:2:ffff::1"), key("2001:db8:1:2::9"));
        assert_eq!(key("::ffff:10.1.2.3"), "10.1.2.3");
    }
}
