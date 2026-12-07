//! 审计日志的接口（docs/m5-contract.md §4）：`GET /workspaces/{ws}/audit`（按编号倒序翻页）、`GET /workspaces/{ws}/audit.csv`
//! （参数一样，流式输出）。只有工作区的所有者、管理员能看。
//! 另外是给每个请求记下来源（IP、User-Agent）的中间件，审计时用（见 [`oad_core::audit::with_request`]）。
use crate::AppState;
use crate::api::{ApiResult, Auth};
use crate::openapi::ErrorBody;
use axum::body::Body;
use axum::extract::{Path, Query, Request, State};
use axum::http::{HeaderValue, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use oad_core::audit::{AuditQuery, AuditRow, RequestMeta};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, OpenApi, ToSchema};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{ws}/audit", get(list_audit))
        .route("/workspaces/{ws}/audit.csv", get(audit_csv))
}

/// 记下请求的来源：IP 是请求方的地址（[`crate::client_ip`]：默认是连接的对端；配了 `OAA_TRUSTED_PROXIES`、
/// 对端是信得过的代理时按 `X-Forwarded-For`），User-Agent 原样（最多 300 字）。
pub(crate) async fn request_meta(req: Request, next: Next) -> Response {
    let ip = req
        .extensions()
        .get::<crate::client_ip::ClientIp>()
        .map(|c| c.0.to_string());
    let user_agent = req
        .headers()
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    oad_core::audit::with_request(RequestMeta { ip, user_agent }, next.run(req)).await
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(crate) struct AuditQ {
    /// 只要编号比它小的：上一页给的 `next_cursor`
    before: Option<String>,
    /// 同 `before`（和别的列表接口的翻页参数一样）
    cursor: Option<String>,
    /// 一页几条，默认 50，最多 500（导出 CSV 时是最多导出几条，不给就全部）
    limit: Option<i64>,
    /// 动作，如 `member.role_changed`；以 `*` 结尾按前缀，如 `auth.*`
    action: Option<String>,
    /// 操作人的编号
    actor: Option<String>,
    /// 对象的编号
    target: Option<String>,
}

impl AuditQ {
    fn query(&self) -> ApiResult<AuditQuery> {
        Ok(AuditQuery::parse(
            self.before.as_deref().or(self.cursor.as_deref()),
            self.limit,
            self.action.as_deref(),
            self.actor.as_deref(),
            self.target.as_deref(),
        )?)
    }
}

/// 一页审计，新的在前。
#[derive(Serialize, ToSchema)]
pub(crate) struct AuditList {
    items: Vec<AuditRow>,
    /// 还有下一页时给，带上它（`before=` 或 `cursor=`）再取
    next_cursor: Option<String>,
}

#[utoipa::path(get, operation_id = "list_audit", path = "/workspaces/{ws}/audit", tag = "audit",
    description = "审计日志（工作区的所有者、管理员）：谁在什么时候做了什么，新的在前。动作见 docs/m5-contract.md §4。",
    params(("ws" = String, Path, description = "工作区"), AuditQ),
    responses((status = 200, body = AuditList), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub(crate) async fn list_audit(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(ws): Path<String>,
    Query(q): Query<AuditQ>,
) -> ApiResult<Json<AuditList>> {
    let (items, next_cursor) = s.core.list_audit(&ws, &p, q.query()?).await?;
    Ok(Json(AuditList { items, next_cursor }))
}

/// 导出时一次读几条。
const CSV_BATCH: i64 = 1000;

#[utoipa::path(get, operation_id = "audit_csv", path = "/workspaces/{ws}/audit.csv", tag = "audit",
    description = "审计日志导出成 CSV（UTF-8 带 BOM），参数和列表一样，按编号倒序一批批流式输出。列：id、at（UTC 时间）、actor_id、actor_name、\
actor_kind、action、target_type、target_id、target_name、detail（JSON）、ip、user_agent。`=`、`+`、`-`、`@` 开头的格子前面加 `'`。",
    params(("ws" = String, Path, description = "工作区"), AuditQ),
    responses((status = 200, description = "CSV", content_type = "text/csv"), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub(crate) async fn audit_csv(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(ws): Path<String>,
    Query(q): Query<AuditQ>,
) -> ApiResult<Response> {
    // limit 在导出时是总条数的上限（不给就全部）
    let mut left = q.limit.filter(|n| *n > 0).unwrap_or(i64::MAX);
    let mut q = q.query()?;
    s.core.begin_audit_export(&ws, &p).await?;
    let core = s.core.clone();
    let mut first = true;
    let stream = async_stream(move |tx| async move {
        loop {
            q.limit = CSV_BATCH.min(left);
            let rows = match core.audit_page(&ws, q.clone()).await {
                Ok(r) => r,
                Err(e) => {
                    tracing::error!("导出审计日志失败：{e}");
                    let _ = tx
                        .send(Err(std::io::Error::other("audit export failed")))
                        .await;
                    return;
                }
            };
            let chunk = match oad_core::audit::csv_chunk(&rows, first) {
                Ok(c) => c,
                Err(e) => {
                    tracing::error!("导出审计日志失败：{e}");
                    let _ = tx
                        .send(Err(std::io::Error::other("audit export failed")))
                        .await;
                    return;
                }
            };
            first = false;
            if tx.send(Ok(bytes::Bytes::from(chunk))).await.is_err() {
                return;
            }
            left -= rows.len() as i64;
            match rows.last() {
                Some(r) if rows.len() as i64 == q.limit && left > 0 => q.before = Some(r.id),
                _ => return,
            }
        }
    });
    let mut res = Body::from_stream(stream).into_response();
    let h = res.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/csv; charset=utf-8"),
    );
    h.insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_static("attachment; filename=\"audit.csv\""),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}

type Chunk = Result<bytes::Bytes, std::io::Error>;

/// 用一个后台任务往通道里写，通道的另一头当响应体的流。客户端断开时通道关了，任务也就停了。
fn async_stream<F, Fut>(f: F) -> impl futures_util::Stream<Item = Chunk>
where
    F: FnOnce(tokio::sync::mpsc::Sender<Chunk>) -> Fut,
    Fut: std::future::Future<Output = ()> + Send + 'static,
{
    let (tx, rx) = tokio::sync::mpsc::channel::<Chunk>(4);
    tokio::spawn(f(tx));
    futures_util::stream::unfold(rx, |mut rx| async move { rx.recv().await.map(|c| (c, rx)) })
}

/// 这个模块的接口（合进 [`crate::openapi`]）。
#[derive(OpenApi)]
#[openapi(paths(list_audit, audit_csv), components(schemas(AuditList, AuditRow)))]
pub(crate) struct Doc;
