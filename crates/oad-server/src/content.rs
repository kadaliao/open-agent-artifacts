//! 作品的内容服务：`/c/{票据}/{路径}`（docs/m1-contract.md §4，安全的核心）。
//!
//! 用户写的 HTML 只在这里出，而且每个响应都带 `Content-Security-Policy: sandbox …`：就算有人直接打开内容地址，
//! 页面也是不透明源，读不到应用的 cookie、调不了应用的接口。票据（[`oad_core::artifacts`]）本身就是凭证，
//! 只对那个作品的那个版本有效；所以这里不看登录、`Access-Control-Allow-Origin: *`。
//! HTML 在返回前注入运行时（`__oaa/runtime.js`），宿主桥靠 `data-oaa-channel` 认它。
//!
//! 类型作品（M3）：路径在类型的 `content.root` 下从作品的版本里取，别的从类型里取（作品记的大版本里装着的最新版），
//! 路径为空是类型的 entry；类型不可用时入口给一张提示页（见 [`oad_core::Core::resolve_content`]）。
//!
//! 另外两个顶层路由：`/healthz`（两个域名都有）和 `/_oaa/host.js`（宿主桥，公开分享页用）。
use crate::AppState;
use axum::Router;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use bytes::Bytes;
use oad_core::artifacts::{INDEX, RESERVED, TicketError};
use oad_core::types::Content;

/// 默认允许页面加载的 CDN（`OAD_CONTENT_CSP_SOURCES` 追加，`none` 清空）。
pub const DEFAULT_CDN: &[&str] = &[
    "https://cdnjs.cloudflare.com",
    "https://cdn.jsdelivr.net",
    "https://unpkg.com",
    "https://cdn.tailwindcss.com",
];

const RUNTIME_STUB: &str = "console.warn(\"[oaa] runtime.js is not bundled with this server \
(apps/web/dist/_oaa/runtime.js is missing); window.oaa is unavailable.\");\n";

const HOST_STUB: &str = "console.warn(\"[oaa] host.js is not bundled with this server \
(apps/web/dist/_oaa/host.js is missing); artifacts can't talk to the page.\");\n";

/// `/c` 下面的路由。
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/{ticket}", get(redirect))
        .route("/{ticket}/", get(root))
        .route("/{ticket}/{*path}", get(file))
        .layer(
            tower_http::compression::CompressionLayer::new()
                .no_deflate()
                .no_zstd()
                .compress_when(Compressible),
        )
}

/// 顶层的：健康检查、宿主桥脚本。
pub fn top_routes() -> Router<AppState> {
    Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/_oaa/host.js", get(host_js))
}

/// 内容响应压不压：200、文本类型、1 KB 以上（图片、视频、压缩包、已经压过的不压）。
#[derive(Clone, Copy)]
struct Compressible;

impl tower_http::compression::Predicate for Compressible {
    fn should_compress<B: axum::body::HttpBody>(&self, r: &axum::http::Response<B>) -> bool {
        use tower_http::compression::predicate::SizeAbove;
        r.status() == StatusCode::OK
            && r.headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|t| {
                    oad_core::artifacts::is_text_mime(t) || t.starts_with("application/wasm")
                })
            && SizeAbove::new(1024).should_compress(r)
    }
}

/// frame-ancestors：同域名模式 `'self'`（加上 `OAD_ALLOWED_ORIGINS`）；配了内容域名时是应用的源和 `OAD_ALLOWED_ORIGINS`。
fn frame_ancestors(s: &AppState) -> String {
    let list = crate::guard::allowed_origins(&s.config);
    if s.config.content_url.is_none() {
        let mut v = vec!["'self'".to_string()];
        v.extend(list);
        return v.join(" ");
    }
    if list.is_empty() {
        return "'none'".into();
    }
    list.join(" ")
}

/// 内容的 CSP（每个响应都带）。`sources` 是能加载脚本、样式、字体的来源：作品所在工作区设了白名单就用它（M5），
/// 否则是服务器的 `OAD_CONTENT_CSP_SOURCES`。
pub(crate) fn csp(s: &AppState, sources: &[String]) -> String {
    let cdn = sources.join(" ");
    let sp = |x: &str| {
        if cdn.is_empty() {
            x.to_string()
        } else {
            format!("{x} {cdn}")
        }
    };
    format!(
        "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; \
default-src 'self' data: blob:; \
script-src {}; \
style-src {} https://fonts.googleapis.com; \
font-src {} https://fonts.gstatic.com; \
img-src 'self' data: blob:; media-src 'self' data: blob:; \
connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob: data:; \
form-action 'none'; base-uri 'self'; object-src 'none'; \
frame-ancestors {}",
        sp("'self' 'unsafe-inline' 'unsafe-eval' blob:"),
        sp("'self' 'unsafe-inline'"),
        sp("'self' data:"),
        frame_ancestors(s)
    )
}

/// 安全头（盖掉原来的），CSP 用服务器默认的来源。
fn secure(s: &AppState, h: &mut HeaderMap) {
    secure_with(s, &s.config.content_csp_sources, h)
}

/// 安全头，CSP 用给定的来源（作品所在工作区的白名单）。
fn secure_with(s: &AppState, sources: &[String], h: &mut HeaderMap) {
    if let Ok(v) = HeaderValue::from_str(&csp(s, sources)) {
        h.insert(header::CONTENT_SECURITY_POLICY, v);
    }
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    h.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    h.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=300"),
    );
}

/// 纯文本的错误（同样带安全头，不缓存）。
fn plain(s: &AppState, code: StatusCode, msg: &'static str) -> Response {
    let mut r = (code, msg).into_response();
    let h = r.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/plain; charset=utf-8"),
    );
    secure(s, h);
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    r
}

fn deny(s: &AppState, e: TicketError) -> Response {
    let msg = match e {
        TicketError::Expired => "ticket expired",
        TicketError::Revoked => "no longer available",
        TicketError::Bad => "invalid ticket",
    };
    plain(s, StatusCode::FORBIDDEN, msg)
}

async fn redirect(Path(ticket): Path<String>) -> Response {
    let loc = format!("/c/{ticket}/");
    match HeaderValue::from_str(&loc) {
        Ok(v) => (StatusCode::MOVED_PERMANENTLY, [(header::LOCATION, v)]).into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn root(State(s): State<AppState>, Path(ticket): Path<String>, h: HeaderMap) -> Response {
    serve(&s, &ticket, "", &h).await
}

async fn file(
    State(s): State<AppState>,
    Path((ticket, path)): Path<(String, String)>,
    h: HeaderMap,
) -> Response {
    serve(&s, &ticket, &path, &h).await
}

fn if_none_match(headers: &HeaderMap, etag: &str) -> bool {
    headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            v.split(',')
                .any(|t| t.trim().trim_start_matches("W/") == etag)
        })
}

async fn serve(s: &AppState, ticket: &str, path: &str, headers: &HeaderMap) -> Response {
    let t = match s.core.verify_ticket(ticket).await {
        Ok(t) => t,
        Err(e) => return deny(s, e),
    };
    // 作品所在工作区的白名单（有缓存，改了马上生效）；没设用服务器的
    let sources = s
        .core
        .content_csp_sources(&t.artifact_id)
        .await
        .unwrap_or_else(|| s.config.content_csp_sources.clone());
    // 空路径是入口（自由作品 index.html，类型作品类型的 entry），交给 resolve_content 定
    let path = if !path.is_empty() && path.ends_with('/') {
        format!("{path}{INDEX}")
    } else {
        path.to_string()
    };
    if let Some(rest) = path.strip_prefix(RESERVED) {
        if rest == "runtime.js" {
            return runtime(s, headers).await;
        }
        if let Some((fid, _name)) = rest.strip_prefix("files/").and_then(|r| r.split_once('/')) {
            return match s.core.artifact_asset(&t.artifact_id, fid).await {
                Ok(f) => {
                    let mut h = HeaderMap::new();
                    h.insert(
                        header::CONTENT_TYPE,
                        HeaderValue::from_str(&f.blob.mime)
                            .unwrap_or(HeaderValue::from_static("application/octet-stream")),
                    );
                    let mut r = bytes(s, &f.blob.hash, f.blob.size as u64, headers, h).await;
                    secure_with(s, &sources, r.headers_mut());
                    r
                }
                Err(_) => plain(s, StatusCode::NOT_FOUND, "not found"),
            };
        }
        return plain(s, StatusCode::NOT_FOUND, "not found");
    }
    let found = match s.core.resolve_content(&t.artifact_id, t.seq, &path).await {
        Ok(c) => c,
        Err(e) => {
            tracing::error!("读作品版本失败：{e}");
            return plain(s, StatusCode::INTERNAL_SERVER_ERROR, "internal error");
        }
    };
    let (f, pkg) = match found {
        Content::Own(f) => (f, None),
        Content::Type { file, pkg } => (file, Some(pkg)),
        Content::Unavailable { id, major } => return unavailable(s, &id, major),
        Content::NotFound => return plain(s, StatusCode::NOT_FOUND, "not found"),
    };
    let mut h = HeaderMap::new();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(&f.mime)
            .unwrap_or(HeaderValue::from_static("application/octet-stream")),
    );
    if f.mime.starts_with("text/html") {
        let channel = s.core.ticket_channel(ticket);
        // CSP 在 HTML 的响应头里：白名单改了 ETag 要跟着变，而且 HTML 每次都要问（不然浏览器缓存里的旧 CSP 还能用 5 分钟）
        let csp_tag = &oad_core::ids::hash_token(&sources.join(" "))[..8];
        let etag = format!("\"{}.{}.{csp_tag}\"", f.hash, &channel[..12]);
        h.insert(header::ETAG, HeaderValue::from_str(&etag).unwrap());
        secure_with(s, &sources, &mut h);
        h.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("private, no-cache"),
        );
        if if_none_match(headers, &etag) {
            return (StatusCode::NOT_MODIFIED, h).into_response();
        }
        let data = match &pkg {
            Some(p) => s.core.type_data(p, &f.path).await.and_then(|d| {
                d.ok_or_else(|| oad_core::Error::NotFound("类型的文件不见了".into()))
            }),
            None => s.core.media.read(&f.hash, None).await.map(Bytes::from),
        };
        let data = match data {
            Ok(d) => d,
            Err(e) => {
                tracing::error!("读作品文件失败：{e}");
                return plain(s, StatusCode::INTERNAL_SERVER_ERROR, "internal error");
            }
        };
        let tag = format!(
            "<script src=\"/c/{ticket}/{RESERVED}runtime.js\" data-oaa-channel=\"{channel}\"></script>"
        );
        return (StatusCode::OK, h, Body::from(inject(&data, &tag))).into_response();
    }
    let mut r = match &pkg {
        // 内置类型的文件在内存里
        Some(p) if p.builtin() => match s.core.type_data(p, &f.path).await {
            Ok(Some(d)) => mem_bytes(&f.hash, d, headers, h),
            _ => return plain(s, StatusCode::NOT_FOUND, "not found"),
        },
        _ => bytes(s, &f.hash, f.size as u64, headers, h).await,
    };
    secure_with(s, &sources, r.headers_mut());
    r
}

/// 类型不可用的提示页（作品的文件还在：能下载，能装回类型、换类型版本）。
fn unavailable(s: &AppState, id: &str, major: i64) -> Response {
    let id: String = id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    let html = format!(
        "<!doctype html><html><head><meta charset=utf-8><meta name=viewport content=\"width=device-width\">\
<title>类型不可用 · Type unavailable</title><style>body{{font:15px/1.6 system-ui,sans-serif;color:#444;\
max-width:34em;margin:4em auto;padding:0 1.5em}}h1{{font-size:1.2em;color:#222}}code{{background:#f2f2f2;padding:0 .3em;\
border-radius:3px}}hr{{border:0;border-top:1px solid #e5e5e5;margin:2em 0}}</style></head><body data-oaa-type-unavailable>\
<h1>类型不可用</h1><p>这个作品的类型 <code>{id}</code>（{major}.x）没有装在这个工作区，或者已经被卸载了。\
作品的文件还在：可以下载，也可以请管理员装回这个类型，或者换到装着的类型版本。</p><hr>\
<h1>Type unavailable</h1><p>This artifact's type <code>{id}</code> ({major}.x) isn't installed in this workspace, \
or it has been uninstalled. The artifact's files are still here: you can download them, ask an admin to reinstall \
the type, or switch to an installed version of it.</p></body></html>"
    );
    let mut r = (StatusCode::OK, html).into_response();
    let h = r.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/html; charset=utf-8"),
    );
    secure(s, h);
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    r
}

/// 运行时脚本：网页构建产物里的 `_oaa/runtime.js`；没有就给一段只打警告的。
async fn runtime(s: &AppState, headers: &HeaderMap) -> Response {
    let mut r = match crate::web::asset(s, "_oaa/runtime.js", headers).await {
        Some(r) if r.status().is_success() || r.status() == StatusCode::NOT_MODIFIED => r,
        _ => (
            [(
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/javascript; charset=utf-8"),
            )],
            RUNTIME_STUB,
        )
            .into_response(),
    };
    secure(s, r.headers_mut());
    r
}

/// 宿主桥（IIFE 版，`window.OaaHost`）：网页构建产物里的 `_oaa/host.js`；没有就给一段只打警告的。
async fn host_js(State(s): State<AppState>, headers: HeaderMap) -> Response {
    match crate::web::asset(&s, "_oaa/host.js", &headers).await {
        Some(r) if r.status().is_success() || r.status() == StatusCode::NOT_MODIFIED => r,
        _ => (
            [
                (
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("text/javascript; charset=utf-8"),
                ),
                (header::CACHE_CONTROL, HeaderValue::from_static("no-cache")),
            ],
            HOST_STUB,
        )
            .into_response(),
    }
}

/// 第一个 `<name …>` 标签（大小写不敏感，`<header>` 不算 `<head>`）的结束位置（`>` 之后）。
fn after_tag(b: &[u8], name: &[u8]) -> Option<usize> {
    let n = name.len();
    let mut i = 0;
    while i + n < b.len() {
        if b[i] == b'<'
            && b[i + 1..i + 1 + n].eq_ignore_ascii_case(name)
            && matches!(
                b.get(i + 1 + n),
                Some(b'>' | b' ' | b'\t' | b'\n' | b'\r' | b'/')
            )
        {
            let end = b[i..].iter().position(|&c| c == b'>')?;
            return Some(i + end + 1);
        }
        i += 1;
    }
    None
}

/// 注入运行时：第一个 `<head …>` 之后；没有就 `<html …>` 之后；都没有就放最前面（`<!DOCTYPE …>` 之后）。
pub(crate) fn inject(html: &[u8], tag: &str) -> Vec<u8> {
    let at = after_tag(html, b"head")
        .or_else(|| after_tag(html, b"html"))
        .or_else(|| {
            // 开头的 BOM、空白之后的 <!doctype …>
            let start = html
                .iter()
                .position(|c| !c.is_ascii_whitespace() && *c != 0xEF && *c != 0xBB && *c != 0xBF)
                .unwrap_or(0);
            let rest = &html[start..];
            (rest.len() >= 9 && rest[..9].eq_ignore_ascii_case(b"<!doctype"))
                .then(|| rest.iter().position(|&c| c == b'>').map(|j| start + j + 1))
                .flatten()
        })
        .unwrap_or(0);
    let mut out = Vec::with_capacity(html.len() + tag.len());
    out.extend_from_slice(&html[..at]);
    out.extend_from_slice(tag.as_bytes());
    out.extend_from_slice(&html[at..]);
    out
}

/// 内存里的字节（内置类型的文件）：ETag、Range、nosniff（别的头由调用方给）。
pub(crate) fn mem_bytes(
    hash: &str,
    data: Bytes,
    headers: &HeaderMap,
    mut h: HeaderMap,
) -> Response {
    let etag = format!("\"{hash}\"");
    h.insert(header::ETAG, HeaderValue::from_str(&etag).unwrap());
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    if if_none_match(headers, &etag) {
        return (StatusCode::NOT_MODIFIED, h).into_response();
    }
    let len = data.len() as u64;
    match headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|r| crate::files::parse_range(r, len))
    {
        Some(Err(())) => {
            h.insert(
                header::CONTENT_RANGE,
                HeaderValue::from_str(&format!("bytes */{len}")).unwrap(),
            );
            (StatusCode::RANGE_NOT_SATISFIABLE, h).into_response()
        }
        Some(Ok((a, e))) => {
            h.insert(
                header::CONTENT_RANGE,
                HeaderValue::from_str(&format!("bytes {a}-{}/{len}", e - 1)).unwrap(),
            );
            let part = data.slice(a as usize..e as usize);
            (StatusCode::PARTIAL_CONTENT, h, Body::from(part)).into_response()
        }
        None => (StatusCode::OK, h, Body::from(data)).into_response(),
    }
}

/// 按哈希出 blob 的字节：ETag、Range、nosniff（别的头由调用方给）。
pub(crate) async fn bytes(
    s: &AppState,
    hash: &str,
    len: u64,
    headers: &HeaderMap,
    mut h: HeaderMap,
) -> Response {
    let etag = format!("\"{hash}\"");
    h.insert(header::ETAG, HeaderValue::from_str(&etag).unwrap());
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    if if_none_match(headers, &etag) {
        return (StatusCode::NOT_MODIFIED, h).into_response();
    }
    let range = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|r| crate::files::parse_range(r, len));
    let read = |r| async move { s.core.media.read(hash, r).await };
    match range {
        Some(Err(())) => {
            h.insert(
                header::CONTENT_RANGE,
                HeaderValue::from_str(&format!("bytes */{len}")).unwrap(),
            );
            (StatusCode::RANGE_NOT_SATISFIABLE, h).into_response()
        }
        Some(Ok((a, e))) => match read(Some((a, e))).await {
            Ok(data) => {
                h.insert(
                    header::CONTENT_RANGE,
                    HeaderValue::from_str(&format!("bytes {a}-{}/{len}", e - 1)).unwrap(),
                );
                (StatusCode::PARTIAL_CONTENT, h, Body::from(data)).into_response()
            }
            Err(e) => crate::ApiError::from(e).into_response(),
        },
        None => match read(None).await {
            Ok(data) => (StatusCode::OK, h, Body::from(data)).into_response(),
            Err(e) => crate::ApiError::from(e).into_response(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn injects_after_head() {
        let t = "<script x></script>";
        let s = |h: &str| String::from_utf8(inject(h.as_bytes(), t)).unwrap();
        assert_eq!(
            s("<!DOCTYPE html><html><HEAD lang=x><title>a</title>"),
            "<!DOCTYPE html><html><HEAD lang=x><script x></script><title>a</title>"
        );
        assert_eq!(
            s("<html lang=zh><header>x</header>"),
            "<html lang=zh><script x></script><header>x</header>"
        );
        assert_eq!(
            s("<!doctype html>\n<p>hi"),
            "<!doctype html><script x></script>\n<p>hi"
        );
        assert_eq!(s("<p>hi"), "<script x></script><p>hi");
    }
}
