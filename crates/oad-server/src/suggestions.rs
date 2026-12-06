//! M3：页面的修订建议——列出、接受、拒绝、一起处理。见 docs/m3-contract.md §8.4。
use crate::AppState;
use crate::api::{ApiResult, Auth, Body};
use crate::openapi::ErrorBody;
use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use oad_core::{Pick, SuggestAction, SuggestionView};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/pages/{id}/suggestions", get(list))
        .route("/pages/{id}/suggestions/resolve", post(resolve))
        .route("/pages/{id}/suggestions/{sid}/accept", post(accept))
        .route("/pages/{id}/suggestions/{sid}/reject", post(reject))
}

/// 处理了哪些建议。
#[derive(Serialize, ToSchema)]
pub(crate) struct Resolved {
    /// 处理了的建议编号（没有要处理的是空的）
    ids: Vec<String>,
    action: SuggestAction,
}

/// 一起处理。
#[derive(Deserialize, ToSchema)]
pub(crate) struct ResolveAll {
    action: SuggestAction,
    /// 只处理这个人或 agent（编号）提的；不给是全部
    #[schema(required = false)]
    author: Option<String>,
}

/// 页面里的建议（一次改动一组），按在文档里第一次出现的位置排。
#[utoipa::path(get, operation_id = "list_suggestions", path = "/pages/{id}/suggestions", tag = "content", params(("id" = String, Path)),
    responses((status = 200, body = Vec<SuggestionView>), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody, description = "是作品，不是文档")))]
pub(crate) async fn list(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
) -> ApiResult<Json<Vec<SuggestionView>>> {
    Ok(Json(s.core.suggestions(&id, &p).await?))
}

async fn one(
    s: &AppState,
    p: &oad_core::Principal,
    id: &str,
    sid: String,
    a: SuggestAction,
) -> ApiResult<Json<Resolved>> {
    let ids = s.core.resolve_suggestions(id, p, Pick::One(sid), a).await?;
    Ok(Json(Resolved { ids, action: a }))
}

/// 接受一组建议：插入的字留下、删除的字和块去掉。是一次正常的编辑（网页上实时看到，进历史）；
/// 发 SSE `page.suggestions`，建议是 agent 提的就给它发一条 `suggestion` 通知。要能编辑这一页。
#[utoipa::path(post, operation_id = "accept_suggestion", path = "/pages/{id}/suggestions/{sid}/accept", tag = "content",
    params(("id" = String, Path), ("sid" = String, Path, description = "建议编号")),
    responses((status = 200, body = Resolved), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody, description = "页面或建议不存在")))]
pub(crate) async fn accept(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, sid)): Path<(String, String)>,
) -> ApiResult<Json<Resolved>> {
    one(&s, &p, &id, sid, SuggestAction::Accept).await
}

/// 拒绝一组建议：插入的字和块去掉、删除的字留下。其他同接受。
#[utoipa::path(post, operation_id = "reject_suggestion", path = "/pages/{id}/suggestions/{sid}/reject", tag = "content",
    params(("id" = String, Path), ("sid" = String, Path, description = "建议编号")),
    responses((status = 200, body = Resolved), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody, description = "页面或建议不存在")))]
pub(crate) async fn reject(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, sid)): Path<(String, String)>,
) -> ApiResult<Json<Resolved>> {
    one(&s, &p, &id, sid, SuggestAction::Reject).await
}

/// 全部（或某个人、某个 agent 提的全部）建议一起接受或拒绝，一次编辑。返回处理了哪些编号。
#[utoipa::path(post, operation_id = "resolve_suggestions", path = "/pages/{id}/suggestions/resolve", tag = "content", params(("id" = String, Path)), request_body = ResolveAll,
    responses((status = 200, body = Resolved), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn resolve(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    Body(b): Body<ResolveAll>,
) -> ApiResult<Json<Resolved>> {
    let pick = match b.author.filter(|a| !a.is_empty()) {
        Some(a) => Pick::Author(a),
        None => Pick::All,
    };
    let ids = s.core.resolve_suggestions(&id, &p, pick, b.action).await?;
    Ok(Json(Resolved {
        ids,
        action: b.action,
    }))
}

/// 这个模块的接口（合进 [`crate::openapi`]）。
#[derive(utoipa::OpenApi)]
#[openapi(paths(list, accept, reject, resolve))]
pub(crate) struct Doc;
