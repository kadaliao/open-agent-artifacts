//! 访问控制和用户组的接口（docs/m5-contract.md §1.6、§2）：
//! `GET/PUT /pages/{id}/access`、`GET/POST /workspaces/{ws}/groups`、`GET/PATCH/DELETE /groups/{id}`、
//! `PUT/DELETE /groups/{id}/members/{user_id}`。
use crate::AppState;
use crate::api::{ApiResult, Auth, Body};
use crate::openapi::ErrorBody;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
use axum::{Json, Router};
use oad_core::access::{AccessInput, AccessView, Group, GroupPatch};
use oad_core::groups::GroupDetail;
use serde::{Deserialize, Deserializer, Serialize};
use utoipa::ToSchema;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/pages/{id}/access", get(get_access).put(put_access))
        .route(
            "/workspaces/{ws}/groups",
            get(list_groups).post(create_group),
        )
        .route(
            "/groups/{id}",
            get(get_group).patch(patch_group).delete(delete_group),
        )
        .route(
            "/groups/{id}/members/{user_id}",
            put(add_member).delete(remove_member),
        )
}

#[utoipa::path(get, operation_id = "get_page_access", path = "/pages/{id}/access", tag = "access", params(("id" = String, Path, description = "页面、库、作品或行（行给出所在库的设置）")),
    responses((status = 200, body = AccessView), (status = 401, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn get_access(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
) -> ApiResult<Json<AccessView>> {
    Ok(Json(s.core.get_access(&id, &p).await?))
}

/// 改访问设置：要有这个节点的完全权限（full）。改完后自己不再是 full 时拒绝（`400 would_lock_out`，管理员不受限制）；
/// 从继承改成自己设置时，单子自动加上自己（full）。行不能单独设。
#[utoipa::path(put, operation_id = "set_page_access", path = "/pages/{id}/access", tag = "access", params(("id" = String, Path, description = "页面、库或作品")), request_body = AccessInput,
    responses((status = 200, body = AccessView), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn put_access(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    Body(b): Body<AccessInput>,
) -> ApiResult<Json<AccessView>> {
    Ok(Json(s.core.set_access(&id, &p, b).await?))
}

#[utoipa::path(get, operation_id = "list_groups", path = "/workspaces/{ws}/groups", tag = "groups", params(("ws" = String, Path, description = "工作区")),
    responses((status = 200, body = GroupList), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn list_groups(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(ws): Path<String>,
) -> ApiResult<Json<GroupList>> {
    Ok(Json(GroupList {
        groups: s.core.list_groups(&ws, &p).await?,
    }))
}

/// 工作区的组，按名字排；members 是人数。
#[derive(Serialize, ToSchema)]
pub(crate) struct GroupList {
    groups: Vec<Group>,
}

#[derive(Deserialize, ToSchema)]
pub(crate) struct CreateGroup {
    /// 组名，工作区里不能重复
    name: String,
    /// 说明
    about: Option<String>,
    /// OIDC 的组名：登录时按它同步成员
    external: Option<String>,
}

/// 建组（管理员）。名字重复 409 `name_taken`。
#[utoipa::path(post, operation_id = "create_group", path = "/workspaces/{ws}/groups", tag = "groups", params(("ws" = String, Path, description = "工作区")), request_body = CreateGroup,
    responses((status = 201, body = Group), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub(crate) async fn create_group(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(ws): Path<String>,
    Body(b): Body<CreateGroup>,
) -> ApiResult<Response> {
    let g = s
        .core
        .create_group(&ws, &p, &b.name, b.about.as_deref(), b.external)
        .await?;
    Ok((StatusCode::CREATED, Json(g)).into_response())
}

/// 组和组员（工作区成员都能看）：members 是组员列表。
#[utoipa::path(get, operation_id = "get_group", path = "/groups/{id}", tag = "groups", params(("id" = String, Path, description = "组")),
    responses((status = 200, body = GroupDetail), (status = 401, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn get_group(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
) -> ApiResult<Json<GroupDetail>> {
    Ok(Json(s.core.group_detail(&id, &p).await?))
}

#[derive(Deserialize, ToSchema)]
pub(crate) struct PatchGroup {
    name: Option<String>,
    about: Option<String>,
    /// OIDC 的组名；null 清掉，不给不改
    #[serde(default, deserialize_with = "double")]
    #[schema(value_type = Option<String>)]
    external: Option<Option<String>>,
}

/// 区分“没给”（None）和“给了 null”（Some(None)）。
fn double<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(d).map(Some)
}

/// 改组名、说明、OIDC 组名（管理员）。名字重复 409 `name_taken`。
#[utoipa::path(patch, operation_id = "update_group", path = "/groups/{id}", tag = "groups", params(("id" = String, Path, description = "组")), request_body = PatchGroup,
    responses((status = 200, body = Group), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub(crate) async fn patch_group(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    Body(b): Body<PatchGroup>,
) -> ApiResult<Json<Group>> {
    let patch = GroupPatch {
        name: b.name,
        about: b.about,
        external: b.external,
    };
    Ok(Json(s.core.update_group(&id, &p, patch).await?))
}

/// 删组（管理员），授权单子里给这个组的一起删。
#[utoipa::path(delete, operation_id = "delete_group", path = "/groups/{id}", tag = "groups", params(("id" = String, Path, description = "组")),
    responses((status = 204, description = "删了"), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn delete_group(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    s.core.delete_group(&id, &p).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// 加进组（管理员）。要是这个工作区的成员（人或 agent）；已经在组里也是 200。
#[utoipa::path(put, operation_id = "add_group_member", path = "/groups/{id}/members/{user_id}", tag = "groups", params(("id" = String, Path, description = "组"), ("user_id" = String, Path, description = "成员（人或 agent）")),
    responses((status = 200, body = Group), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn add_member(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, user_id)): Path<(String, String)>,
) -> ApiResult<Json<Group>> {
    Ok(Json(
        s.core.set_group_member(&id, &user_id, &p, true).await?,
    ))
}

/// 移出组（管理员）。不在组里 404。
#[utoipa::path(delete, operation_id = "remove_group_member", path = "/groups/{id}/members/{user_id}", tag = "groups", params(("id" = String, Path, description = "组"), ("user_id" = String, Path, description = "成员（人或 agent）")),
    responses((status = 200, body = Group), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn remove_member(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, user_id)): Path<(String, String)>,
) -> ApiResult<Json<Group>> {
    Ok(Json(
        s.core.set_group_member(&id, &user_id, &p, false).await?,
    ))
}

/// 这个模块的接口（合进 [`crate::openapi`]）。
#[derive(utoipa::OpenApi)]
#[openapi(paths(
    get_access,
    put_access,
    list_groups,
    create_group,
    get_group,
    patch_group,
    delete_group,
    add_member,
    remove_member
))]
pub(crate) struct Doc;

/// 权限收回时关同步、room 的 WebSocket：关闭码 4404、reason `not_found`，客户端不要重连（约定 §1.2）。
pub(crate) fn close_not_found() -> axum::extract::ws::Message {
    axum::extract::ws::Message::Close(Some(axum::extract::ws::CloseFrame {
        code: 4404,
        reason: "not_found".into(),
    }))
}

/// 等工作区里“谁能看到什么”的下一次变化（发的一方没了就一直等）。
pub(crate) async fn next_change(rx: &mut tokio::sync::watch::Receiver<u64>) {
    if rx.changed().await.is_err() {
        std::future::pending::<()>().await;
    }
}
