//! `POST /api/v1/artifacts/{id}/sample`（docs/m2-contract.md §5）：页面让模型写一段。
//! 检查、限流、转给上游都在 [`oad_core::sample`]；这里把结果变成 JSON 或 SSE（`delta` / `done` / `error`）。
//! 连上游之前的错误（没配置、超次数、上游回错误状态）按普通的 JSON 错误回；开始流式之后出错发 `event: error` 再结束。
use crate::api::{ApiResult, Auth, req_lang};
use crate::i18n::SERVER;
use crate::openapi::ErrorBody;
use crate::{ApiError, AppState};
use axum::extract::{DefaultBodyLimit, Path, Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::sse::{Event as SseEvent, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use futures_util::StreamExt;
use oad_core::i18n::{CORE, translate};
use oad_core::sample::{MAX_IMAGES, SampleMessage, SampleReply, SampleRequest};
use serde::Serialize;
use serde_json::json;
use std::convert::Infallible;
use utoipa::{OpenApi, ToSchema};

pub fn routes() -> Router<AppState> {
    Router::new().route(
        "/artifacts/{id}/sample",
        // 图片是 data URL（base64 比原图大三分之一），放宽请求体
        post(sample).layer(DefaultBodyLimit::max(MAX_IMAGES * 4 / 3 + (1 << 20))),
    )
}

/// 模型写的全文。
#[derive(Serialize, ToSchema)]
pub(crate) struct Sampled {
    text: String,
}

#[utoipa::path(post, operation_id = "sample_artifact", path = "/artifacts/{id}/sample", tag = "artifacts",
    description = "让服务器配置的模型（OpenAI 兼容，`OAD_LLM_*`）写一段。`stream: true` 时用 SSE 逐段返回：\
`event: delta` / `data: {\"text\":\"…\"}`，结束 `event: done` / `data: {\"text\":\"全文\"}`，出错 `event: error` / `data: {\"code\",\"message\"}`。\
网页会话要求作品声明了 sample。每人每分钟最多 `OAD_LLM_RATE` 次（默认 20），超了 429 `rate_limited`；\
没配置 503 `not_configured`；上游出错 502 `upstream_error`。",
    params(("id" = String, Path, description = "作品")),
    request_body = SampleRequest,
    responses((status = 200, body = Sampled, description = "全文；stream 为 true 时是 text/event-stream"),
        (status = 400, body = ErrorBody), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody), (status = 413, body = ErrorBody), (status = 429, body = ErrorBody),
        (status = 502, body = ErrorBody), (status = 503, body = ErrorBody)))]
pub(crate) async fn sample(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    headers: HeaderMap,
    req: Request,
) -> ApiResult<Response> {
    let body = axum::body::to_bytes(req.into_body(), MAX_IMAGES * 4 / 3 + (1 << 20))
        .await
        .map_err(|_| {
            ApiError::new(
                StatusCode::PAYLOAD_TOO_LARGE,
                "too_large",
                format!("请求太大（最多 {} MB）", (MAX_IMAGES >> 20) + 2),
            )
        })?;
    let r: SampleRequest = serde_json::from_slice(&body)
        .map_err(|e| ApiError::bad_request(format!("请求体不对：{e}")))?;
    match s.core.sample(&id, &p, &r).await? {
        SampleReply::Text(text) => Ok(Json(Sampled { text }).into_response()),
        SampleReply::Stream(mut st) => {
            let lang = req_lang(&s, Some(&p), &headers).await;
            let stream = async_stream(move |tx| async move {
                let mut full = String::new();
                loop {
                    match st.next().await {
                        Ok(Some(t)) => {
                            full.push_str(&t);
                            let e = SseEvent::default()
                                .event("delta")
                                .json_data(json!({ "text": t }))
                                .unwrap_or_default();
                            if tx.send(e).await.is_err() {
                                return;
                            }
                        }
                        Ok(None) => {
                            let e = SseEvent::default()
                                .event("done")
                                .json_data(json!({ "text": full }))
                                .unwrap_or_default();
                            let _ = tx.send(e).await;
                            return;
                        }
                        Err(err) => {
                            let message = translate(&[SERVER, CORE], lang, &err.to_string());
                            let e = SseEvent::default()
                                .event("error")
                                .json_data(json!({ "code": err.code(), "message": message }))
                                .unwrap_or_default();
                            let _ = tx.send(e).await;
                            return;
                        }
                    }
                }
            });
            let stream = stream.take_until(s.core.on_shutdown());
            Ok(Sse::new(stream)
                .keep_alive(KeepAlive::default())
                .into_response())
        }
    }
}

/// 后台任务往通道里发事件，响应从通道里读（客户端断开时发送失败，任务就停下，上游连接跟着关掉）。
fn async_stream<F, Fut>(f: F) -> impl futures_util::Stream<Item = Result<SseEvent, Infallible>>
where
    F: FnOnce(tokio::sync::mpsc::Sender<SseEvent>) -> Fut,
    Fut: std::future::Future<Output = ()> + Send + 'static,
{
    let (tx, rx) = tokio::sync::mpsc::channel(32);
    tokio::spawn(f(tx));
    futures_util::stream::unfold(
        rx,
        |mut rx| async move { rx.recv().await.map(|e| (Ok(e), rx)) },
    )
}

/// 这个模块的接口（合进 [`crate::openapi`]）。
#[derive(OpenApi)]
#[openapi(
    paths(sample),
    components(schemas(SampleRequest, SampleMessage, Sampled))
)]
pub(crate) struct Doc;
