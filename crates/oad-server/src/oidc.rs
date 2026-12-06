//! OIDC 登录的两个地址（docs/m5-contract.md §3），都是浏览器直接打开的：
//! - `GET /auth/oidc/start?next=`：跳到提供方，流程的 cookie（state、nonce、PKCE verifier，签名，10 分钟有效）只发给
//!   `/api/v1/auth/oidc`；
//! - `GET /auth/oidc/callback`：成功就设会话 cookie、跳到 next；失败跳到 `/login?error=<错误码>`（带上 next）。
//!   错误码见 [`oad_core::oidc::Failure`]，不带提供方的原始报错。
//!
//! 回调地址是 `{OAD_PUBLIC_URL}/api/v1/auth/oidc/callback`（没配就用请求的源），要在提供方那边登记。
use crate::AppState;
use axum::Router;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use oad_core::oidc::{Callback, FLOW_COOKIE, Failure};
use serde::Deserialize;
use utoipa::{IntoParams, OpenApi};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/auth/oidc/start", get(oidc_start))
        .route("/auth/oidc/callback", get(oidc_callback))
}

const COOKIE_PATH: &str = "/api/v1/auth/oidc";

/// 流程 cookie：HttpOnly、SameSite=Lax（提供方跳回来是顶层的 GET，带得上），Secure 跟着 `OAD_COOKIE_SECURE`。
/// Max-Age 比流程长：过了 10 分钟回来时还认得出是“过期了”而不是“没有”。
fn flow_cookie(s: &AppState, value: &str, max_age: i64) -> HeaderValue {
    let secure = if s.config.cookie_secure {
        "; Secure"
    } else {
        ""
    };
    HeaderValue::from_str(&format!(
        "{FLOW_COOKIE}={value}; Path={COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age={max_age}{secure}"
    ))
    .unwrap_or_else(|_| HeaderValue::from_static(""))
}

fn redirect(to: &str) -> Response {
    let mut r = StatusCode::SEE_OTHER.into_response();
    let h = r.headers_mut();
    if let Ok(v) = HeaderValue::from_str(to) {
        h.insert(header::LOCATION, v);
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    r
}

fn url_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~/".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// 失败：跳回登录页，带错误码（和 next）。
fn to_login(f: Failure, next: Option<&str>) -> Response {
    let mut to = format!("/login?error={}", f.code());
    if let Some(n) = next
        .and_then(oad_core::oidc::safe_next)
        .filter(|n| n != "/")
    {
        to.push_str("&next=");
        to.push_str(&url_encode(&n));
    }
    redirect(&to)
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(crate) struct StartQ {
    /// 登录完跳到哪：本站的相对路径（`/` 开头，不能是 `//`），不合格的当 `/`
    next: Option<String>,
}

#[utoipa::path(get, operation_id = "oidc_start", path = "/auth/oidc/start", tag = "auth", security(()), params(StartQ),
    description = "OIDC 登录（浏览器直接打开）：跳到提供方（授权码 + PKCE S256），Set-Cookie 带签名的流程 cookie（10 分钟内回来）。\
没配 OIDC 时跳到 `/login?error=oidc_not_configured`；提供方的发现文档取不到时跳到 `/login?error=provider_error`。",
    responses((status = 303, description = "跳到提供方，或者（失败时）登录页")))]
pub(crate) async fn oidc_start(
    State(s): State<AppState>,
    Query(q): Query<StartQ>,
    headers: HeaderMap,
) -> Response {
    if s.core.oidc().is_none() {
        return to_login(Failure::NotConfigured, q.next.as_deref());
    }
    let callback = format!(
        "{}/api/v1/auth/oidc/callback",
        crate::transfer::public_base(&s, &headers)
    );
    let next = q.next.unwrap_or_default();
    match s.core.oidc_start(&callback, &next).await {
        Ok((url, cookie)) => {
            let mut r = redirect(&url);
            r.headers_mut().insert(
                header::SET_COOKIE,
                flow_cookie(&s, &cookie, oad_core::oidc::FLOW_TTL * 6),
            );
            r
        }
        Err(f) => to_login(f, Some(&next)),
    }
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(crate) struct CallbackQ {
    code: Option<String>,
    state: Option<String>,
    /// 提供方报错时有
    error: Option<String>,
}

#[utoipa::path(get, operation_id = "oidc_callback", path = "/auth/oidc/callback", tag = "auth", security(()), params(CallbackQ),
    description = "OIDC 的回调（提供方跳回来）。成功：Set-Cookie 带会话，跳到 next。失败：跳到 `/login?error=<错误码>`，错误码是 \
invalid_state（流程 cookie 没有、不对）、state_mismatch（state 对不上）、expired（超过 10 分钟）、access_denied（在提供方那边取消了）、\
provider_error（提供方报别的错、换 token 失败）、invalid_token（id_token 的签名、iss、aud、exp、alg 不对）、nonce_mismatch、\
domain_not_allowed、email_not_verified、signup_closed（不开放注册）、account_conflict（邮箱对上的账号已经连着别的外部身份）、\
oidc_not_configured、server_error。",
    responses((status = 303, description = "跳到 next 或登录页")))]
pub(crate) async fn oidc_callback(
    State(s): State<AppState>,
    Query(q): Query<CallbackQ>,
    headers: HeaderMap,
) -> Response {
    let cookie = oad_core::auth::cookie(&headers, FLOW_COOKIE);
    let cb = Callback {
        code: q.code,
        state: q.state,
        error: q.error,
    };
    let mut r = match s.core.oidc_finish(cookie, &cb).await {
        Ok(ok) => {
            let mut r = redirect(&ok.next);
            let max_age = oad_core::auth::SESSION_DAYS * 24 * 3600;
            r.headers_mut().append(
                header::SET_COOKIE,
                crate::api::session_cookie(&s, &ok.token, max_age),
            );
            r
        }
        Err((f, next)) => to_login(f, next.as_deref()),
    };
    // 流程用过了就删掉（成功、失败都是）
    r.headers_mut()
        .append(header::SET_COOKIE, flow_cookie(&s, "", 0));
    r
}

/// 这个模块的接口（合进 [`crate::openapi`]）。
#[derive(OpenApi)]
#[openapi(paths(oidc_start, oidc_callback))]
pub(crate) struct Doc;
