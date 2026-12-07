//! 作品 db 能力的接口（docs/m2-contract.md §1）：`/artifacts/{id}/db/{collection}[/{row}]`。
//! 规则、限额、事件都在 [`oad_core::artifact_db`]；公开链接的只读接口在 [`crate::share`]。
use crate::api::{ApiResult, Auth, Body};
use crate::openapi::ErrorBody;
use crate::{ApiError, AppState};
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use oad_core::artifact_db::{RowList, RowQuery, RowView};
use serde::Deserialize;
use serde_json::Value;
use utoipa::{IntoParams, OpenApi, ToSchema};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/artifacts/{id}/db/{collection}",
            get(list_rows).post(insert_row),
        )
        .route(
            "/artifacts/{id}/db/{collection}/{row}",
            get(get_row)
                .patch(update_row)
                .put(replace_row)
                .delete(delete_row),
        )
}

/// 列表的查询参数。
#[derive(Deserialize, IntoParams, Default)]
#[into_params(parameter_in = Query)]
pub(crate) struct RowsQuery {
    /// 网址编码的 JSON：字段 → 值，等值匹配，可以多个；`{"$by":"me"}` 是自己建的
    #[serde(rename = "where")]
    #[param(rename = "where")]
    filter: Option<String>,
    /// 字段名，`-` 开头倒序；`created_at`、`updated_at` 是行的时间。默认按建的先后
    order: Option<String>,
    /// 一页几行（默认 100，最多 500）
    limit: Option<i64>,
    /// 上一页返回的 cursor
    cursor: Option<String>,
}

impl RowsQuery {
    pub(crate) fn into_query(self) -> ApiResult<RowQuery> {
        let filter = match self.filter.as_deref().map(str::trim) {
            None | Some("") => None,
            Some(w) => Some(serde_json::from_str::<Value>(w).map_err(|_| {
                ApiError::bad_request("where 要是 JSON 对象，如 {\"status\": \"open\"}")
            })?),
        };
        Ok(RowQuery {
            filter,
            order: self.order,
            limit: self.limit,
            cursor: self.cursor,
        })
    }
}

/// 一页行。
#[utoipa::path(get, operation_id = "list_artifact_rows", path = "/artifacts/{id}/db/{collection}", tag = "artifacts",
    description = "读一页行。网页会话：集合要在 `db` 声明里（否则 403 `capability_not_declared`，`error.capability` 是 `db:<集合>`），\
按 read 规则：all 都能读；own 只看到自己建的（对作品有编辑权限的人看到全部）；editors、none 读不了是 403 forbidden。agent 不受规则限制。",
    params(("id" = String, Path, description = "作品"), ("collection" = String, Path, description = "集合"), RowsQuery),
    responses((status = 200, body = RowList), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn list_rows(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, collection)): Path<(String, String)>,
    Query(q): Query<RowsQuery>,
) -> ApiResult<Json<RowList>> {
    let q = q.into_query()?;
    Ok(Json(s.core.db_list(&id, &p, &collection, &q).await?))
}

/// 一行。
#[utoipa::path(get, operation_id = "get_artifact_row", path = "/artifacts/{id}/db/{collection}/{row}", tag = "artifacts",
    params(("id" = String, Path, description = "作品"), ("collection" = String, Path, description = "集合"),
        ("row" = String, Path, description = "行 id")),
    responses((status = 200, body = RowView), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody)))]
pub(crate) async fn get_row(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, collection, row)): Path<(String, String, String)>,
) -> ApiResult<Json<RowView>> {
    Ok(Json(s.core.db_get(&id, &p, &collection, &row).await?))
}

#[derive(Deserialize, ToSchema)]
pub(crate) struct InsertRowBody {
    /// 这一行的数据（JSON 对象，序列化后 ≤ 64 KB）
    #[schema(value_type = Object)]
    data: Value,
    /// 行 id（1–64 个字符，字母、数字、_、-）；不给由服务器生成（12 位）
    id: Option<String>,
}

/// 新建一行。
#[utoipa::path(post, operation_id = "insert_artifact_row", path = "/artifacts/{id}/db/{collection}", tag = "artifacts",
    description = "新建一行（rev = 1，created_by 是调用者）。给的 id 已经有了：409 `row_exists`，`error.current` 是现有那一行（读不到时 null）。\
一行超过 64 KB、作品合计超过 `OAA_DB_MAX_MB`：413 too_large；集合数（50）、行数（10 万）到上限：409 `limit_reached`。",
    params(("id" = String, Path, description = "作品"), ("collection" = String, Path, description = "集合")),
    request_body = InsertRowBody,
    responses((status = 201, body = RowView), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody),
        (status = 413, body = ErrorBody)))]
pub(crate) async fn insert_row(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, collection)): Path<(String, String)>,
    Body(b): Body<InsertRowBody>,
) -> ApiResult<Response> {
    let v = s.core.db_insert(&id, &p, &collection, b.data, b.id).await?;
    Ok((StatusCode::CREATED, Json(v)).into_response())
}

#[derive(Deserialize, ToSchema)]
pub(crate) struct WriteRowBody {
    /// PATCH：要改的字段（浅合并，值为 null 删掉这个字段）；PUT：整行的数据
    #[schema(value_type = Object)]
    data: Value,
    /// 要对上的修订号（PUT 时 0 = 必须是新建）
    if_rev: Option<i64>,
}

/// 改一行（浅合并）。
#[utoipa::path(patch, operation_id = "update_artifact_row", path = "/artifacts/{id}/db/{collection}/{row}", tag = "artifacts",
    description = "浅合并：data 里的字段盖上去，值为 null 的删掉。if_rev 对不上：409 `rev_conflict`，`error.current` 是现在那一行（读不到时 null）。\
write 规则是 own 时只能改自己建的（否则 403 forbidden）。",
    params(("id" = String, Path, description = "作品"), ("collection" = String, Path, description = "集合"),
        ("row" = String, Path, description = "行 id")),
    request_body = WriteRowBody,
    responses((status = 200, body = RowView), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody),
        (status = 413, body = ErrorBody)))]
pub(crate) async fn update_row(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, collection, row)): Path<(String, String, String)>,
    Body(b): Body<WriteRowBody>,
) -> ApiResult<Json<RowView>> {
    Ok(Json(
        s.core
            .db_update(&id, &p, &collection, &row, b.data, b.if_rev)
            .await?,
    ))
}

/// 整行替换（不存在就建）。
#[utoipa::path(put, operation_id = "replace_artifact_row", path = "/artifacts/{id}/db/{collection}/{row}", tag = "artifacts",
    description = "整行替换；行不存在就建（if_rev 给 0 表示必须是新建）。冲突、规则、限额同 PATCH 和 POST。",
    params(("id" = String, Path, description = "作品"), ("collection" = String, Path, description = "集合"),
        ("row" = String, Path, description = "行 id")),
    request_body = WriteRowBody,
    responses((status = 200, body = RowView), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody),
        (status = 413, body = ErrorBody)))]
pub(crate) async fn replace_row(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, collection, row)): Path<(String, String, String)>,
    Body(b): Body<WriteRowBody>,
) -> ApiResult<Json<RowView>> {
    Ok(Json(
        s.core
            .db_replace(&id, &p, &collection, &row, b.data, b.if_rev)
            .await?,
    ))
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(crate) struct IfRevQuery {
    /// 要对上的修订号
    if_rev: Option<i64>,
}

/// 删一行。
#[utoipa::path(delete, operation_id = "delete_artifact_row", path = "/artifacts/{id}/db/{collection}/{row}", tag = "artifacts",
    description = "删一行（本来就没有也算成功）。if_rev 对不上：409 `rev_conflict`。",
    params(("id" = String, Path, description = "作品"), ("collection" = String, Path, description = "集合"),
        ("row" = String, Path, description = "行 id"), IfRevQuery),
    responses((status = 204), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub(crate) async fn delete_row(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, collection, row)): Path<(String, String, String)>,
    Query(q): Query<IfRevQuery>,
) -> ApiResult<StatusCode> {
    s.core
        .db_delete(&id, &p, &collection, &row, q.if_rev)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// 这个模块的接口（合进 [`crate::openapi`]）。
#[derive(OpenApi)]
#[openapi(
    paths(
        list_rows,
        get_row,
        insert_row,
        update_row,
        replace_row,
        delete_row,
        crate::room::handler
    ),
    components(schemas(RowView, RowList, InsertRowBody, WriteRowBody))
)]
pub(crate) struct Doc;
