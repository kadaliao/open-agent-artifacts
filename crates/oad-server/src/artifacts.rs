//! 作品的接口（docs/m1-contract.md §3）：建、导入、发版本、改一处、版本、文件、打包下载、能力、票据、共享状态、资源。
//! 页面内容不在这里出（这里读出的文件一律是附件、HTML 当纯文本），在内容域名的 `/c/{票据}/…`（见 [`crate::content`]）。
use crate::api::{ApiResult, Auth};
use crate::openapi::ErrorBody;
use crate::{ApiError, AppState};
use axum::Json;
use axum::Router;
use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use oad_core::ArtifactFile;
use oad_core::artifacts::{
    ArtifactList, ArtifactView, AssetView, FileInput, ListArtifacts, NewArtifact, Publish,
    PublishMode, StateEntry, TextEdit, Ticket, VersionView,
};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::{IntoParams, OpenApi, ToSchema};

pub fn routes() -> Router<AppState> {
    let big = || DefaultBodyLimit::disable();
    Router::new()
        .route(
            "/workspaces/{ws}/artifacts",
            get(list_artifacts).merge(post(create_artifact).layer(big())),
        )
        .route(
            "/workspaces/{ws}/artifacts/import",
            post(import_artifact).layer(big()),
        )
        .route("/artifacts/{id}", get(get_artifact))
        .route(
            "/artifacts/{id}/versions",
            get(list_versions).post(publish_version).layer(big()),
        )
        .route("/artifacts/{id}/edit", post(edit_artifact).layer(big()))
        .route("/artifacts/{id}/versions/{seq}", get(get_version))
        .route(
            "/artifacts/{id}/versions/{seq}/restore",
            post(restore_version),
        )
        .route("/artifacts/{id}/files", get(list_files))
        .route("/artifacts/{id}/files/{*path}", get(get_file))
        .route("/artifacts/{id}/archive.zip", get(archive))
        .route("/artifacts/{id}/capabilities", put(put_capabilities))
        .route("/artifacts/{id}/ticket", get(ticket))
        .route("/artifacts/{id}/state", get(list_state))
        .route(
            "/artifacts/{id}/state/{*key}",
            get(get_state).put(put_state).delete(delete_state),
        )
        .route("/artifacts/{id}/assets", post(upload_asset).layer(big()))
}

/// 读整个请求体（最多 max 字节，超了 413）。
pub(crate) async fn read_body(req: Request, max: usize) -> ApiResult<Vec<u8>> {
    if let Some(n) = req
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<usize>().ok())
        && n > max
    {
        return Err(too_large(max));
    }
    Ok(axum::body::to_bytes(req.into_body(), max)
        .await
        .map_err(|_| too_large(max))?
        .to_vec())
}

fn too_large(max: usize) -> ApiError {
    ApiError::new(
        StatusCode::PAYLOAD_TOO_LARGE,
        "too_large",
        format!("请求太大（最多 {} MB）", max >> 20),
    )
}

/// 发布用的 JSON 请求体：文件可能是 base64，按一个版本的上限放宽（再加 1 MB 余量）。
async fn json_body<T: DeserializeOwned>(s: &AppState, req: Request) -> ApiResult<T> {
    let lim = s.core.artifacts.limits();
    let max = (lim.max_total as usize).saturating_mul(4) / 3 + (1 << 20);
    let data = read_body(req, max).await?;
    serde_json::from_slice(&data).map_err(|e| ApiError::bad_request(format!("请求体不对：{e}")))
}

/// 新建作品。
#[derive(Deserialize, ToSchema)]
pub(crate) struct CreateArtifactBody {
    /// 标题；不给用 index.html 的 `<title>`（类型作品用类型的名字）
    title: Option<String>,
    icon: Option<String>,
    /// 放在哪个页面下面（不给在根上）
    parent_id: Option<String>,
    /// 从这个类型建（类型的 id，用它最新的版本）；不给是自由 HTML 作品
    #[serde(rename = "type")]
    type_: Option<String>,
    /// 文件。自由作品要有 index.html；类型作品盖在类型的模板上（同名的换掉），都要在类型的 content.root 下
    #[serde(default)]
    files: Vec<FileInput>,
    /// 声明的能力，如 `{ "state": {}, "user": {} }`
    #[schema(value_type = Option<Object>)]
    capabilities: Option<Value>,
    /// 版本标签
    label: Option<String>,
}

/// 建作品（第 1 版）。
#[utoipa::path(post, operation_id = "create_artifact", path = "/workspaces/{ws}/artifacts", tag = "artifacts",
    description = "建作品（第 1 版）。files 里每个文件 content（文本）和 content_base64（二进制）恰好给一个；要有 index.html。\
路径不能以 / 开头或结尾，不能有空段、. 或 ..，不能以 __oaa/ 开头。\
给了 type 是从类型建：文件是类型的模板（template/）盖上给的 files，路径都要在类型的 content.root 下（不然 400 `path_reserved_by_type`），\
要有主内容文件 content.index、符合类型的 schema（不然 400 `invalid_content`，`error.errors`）；\
capabilities 是作品自己的声明，不能多出类型的（400 `invalid_capabilities`，`error.capability`）。",
    params(("ws" = String, Path, description = "工作区")),
    request_body = CreateArtifactBody,
    responses((status = 201, body = ArtifactView), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 413, body = ErrorBody)))]
pub(crate) async fn create_artifact(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(ws): Path<String>,
    req: Request,
) -> ApiResult<Response> {
    let b: CreateArtifactBody = json_body(&s, req).await?;
    let v = s
        .core
        .create_artifact(
            &ws,
            &p,
            NewArtifact {
                title: b.title,
                icon: b.icon,
                parent_id: b.parent_id,
                files: b.files,
                capabilities: b.capabilities,
                label: b.label,
                type_id: b.type_,
            },
        )
        .await?;
    Ok((StatusCode::CREATED, Json(v)).into_response())
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(crate) struct ListArtifactsQuery {
    /// 排序：只有 `updated`（默认，最近更新的在前）
    sort: Option<String>,
    /// 只要这个类型的作品；`html` 表示自由 HTML 作品
    #[serde(rename = "type")]
    type_: Option<String>,
    /// 标题里含这段（不分大小写）
    q: Option<String>,
    /// 上一页返回的 cursor
    cursor: Option<String>,
    /// 一页几个，1–200，默认 50
    limit: Option<i64>,
}

/// 工作区里的作品。
#[utoipa::path(get, operation_id = "list_artifacts", path = "/workspaces/{ws}/artifacts", tag = "artifacts",
    description = "工作区里的作品（不含回收站里的），最近更新的在前；能看工作区就能列。\
每项和 get_artifact 一样（最新版带文件清单），`creator` 是创建者（带名字）。\
`cursor` 不是 null 时还有下一页，原样传回来接着取。",
    params(("ws" = String, Path, description = "工作区"), ListArtifactsQuery),
    responses((status = 200, body = ArtifactList), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn list_artifacts(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(ws): Path<String>,
    Query(q): Query<ListArtifactsQuery>,
) -> ApiResult<Json<ArtifactList>> {
    let list = s
        .core
        .list_artifacts(
            &ws,
            &p,
            ListArtifacts {
                sort: q.sort,
                type_id: q.type_,
                q: q.q,
                cursor: q.cursor,
                limit: q.limit,
            },
        )
        .await?;
    Ok(Json(list))
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(crate) struct ImportQuery {
    /// 标题；不给用 index.html 的 `<title>`（类型作品用类型的名字）
    title: Option<String>,
    /// 放在哪个页面下面
    parent_id: Option<String>,
    /// 导入成这个类型的作品（zip 里是作品自己的文件；单个文件存成主内容文件）
    #[serde(rename = "type")]
    type_: Option<String>,
}

/// 导入：请求体是 zip 或单个 HTML。
#[utoipa::path(post, operation_id = "import_artifact", path = "/workspaces/{ws}/artifacts/import", tag = "artifacts",
    description = "导入作品：请求体是 zip（`application/zip`）或单个 HTML（`text/html`，存成 index.html）。\
zip 里如果所有文件都在同一个顶层目录下，去掉这一层；要有 index.html。\
给了 type 是导入成类型作品：zip 里的文件都要在类型的 content.root 下（没有一个在的话整体放进 content.root），单个文件存成主内容文件，\
再盖在类型的模板上。",
    params(("ws" = String, Path, description = "工作区"), ImportQuery),
    request_body(content(("application/zip"), ("text/html"))),
    responses((status = 201, body = ArtifactView), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 413, body = ErrorBody)))]
pub(crate) async fn import_artifact(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(ws): Path<String>,
    Query(q): Query<ImportQuery>,
    req: Request,
) -> ApiResult<Response> {
    let lim = s.core.artifacts.limits();
    let ct = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let data = read_body(req, lim.max_total as usize + (1 << 20)).await?;
    // 认 zip 看开头的 PK\3\4（类型可能是 application/octet-stream）；声明了 HTML 就按 HTML
    let is_zip = !ct.starts_with("text/html") && data.starts_with(b"PK\x03\x04");
    if !is_zip && ct.contains("zip") {
        return Err(ApiError::bad_request("不是 zip 文件"));
    }
    let v = s
        .core
        .import_artifact(
            &ws,
            &p,
            q.title,
            q.parent_id,
            data,
            is_zip,
            q.type_.as_deref(),
        )
        .await?;
    Ok((StatusCode::CREATED, Json(v)).into_response())
}

/// 作品（最新版带文件清单）。
#[utoipa::path(get, operation_id = "get_artifact", path = "/artifacts/{id}", tag = "artifacts",
    params(("id" = String, Path, description = "作品")),
    responses((status = 200, body = ArtifactView), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody)))]
pub(crate) async fn get_artifact(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
) -> ApiResult<Json<ArtifactView>> {
    Ok(Json(s.core.get_artifact(&id, &p).await?))
}

/// 发新版本。
#[derive(Deserialize, ToSchema)]
pub(crate) struct PublishArtifactBody {
    /// 基于哪一版改（要是最新版，不然 409 `version_conflict`，带 `live_version`）
    base_version: i64,
    #[serde(default)]
    files: Vec<FileInput>,
    /// 要删的文件
    #[serde(default)]
    remove: Vec<String>,
    /// patch（默认）：没提到的文件保留；replace：只留这次给的
    #[serde(default)]
    mode: PublishMode,
    label: Option<String>,
    /// 同时换掉能力声明
    #[schema(value_type = Option<Object>)]
    capabilities: Option<Value>,
    /// 类型作品：换到类型的这个大版本（要装着；类型不可用时用它换到装着的大版本）
    type_major: Option<i64>,
}

/// 发新版本（成为最新版）。
#[utoipa::path(post, operation_id = "publish_artifact_version", path = "/artifacts/{id}/versions", tag = "artifacts",
    description = "发新版本。base_version 不是最新版时整次不生效：409，`error.code = version_conflict`，`error.live_version` 是最新版本号。\
类型作品只能动类型的 content.root 下的文件（不然 400 `path_reserved_by_type`）；写了主内容文件要符合类型的 schema（400 `invalid_content`）；\
类型不可用（被卸载、没有这个大版本）时 409 `type_unavailable`，可以用 type_major 换到装着的大版本。",
    params(("id" = String, Path, description = "作品")),
    request_body = PublishArtifactBody,
    responses((status = 201, body = VersionView), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody),
        (status = 413, body = ErrorBody)))]
pub(crate) async fn publish_version(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    req: Request,
) -> ApiResult<Response> {
    let b: PublishArtifactBody = json_body(&s, req).await?;
    let v = s
        .core
        .publish_artifact(
            &id,
            &p,
            Publish {
                base_version: Some(b.base_version),
                files: b.files,
                remove: b.remove,
                mode: b.mode,
                label: b.label,
                capabilities: b.capabilities,
                type_major: b.type_major,
            },
        )
        .await?;
    Ok((StatusCode::CREATED, Json(v.version)).into_response())
}

/// 改一个文本文件里的几处。
#[derive(Deserialize, ToSchema)]
pub(crate) struct EditArtifactBody {
    base_version: i64,
    /// 改哪个文件，默认 index.html
    path: Option<String>,
    /// 按顺序替换；每段 old_text 在当时的文件里要恰好出现一次
    edits: Vec<TextEdit>,
    label: Option<String>,
}

/// 改一处（几处），生成新版本。
#[utoipa::path(post, operation_id = "edit_artifact", path = "/artifacts/{id}/edit", tag = "artifacts",
    description = "按顺序替换，每段 old_text 必须在当时的文件里恰好出现一次，有一处不满足就整次不生效：\
422，`error.code = edit_not_applied`，`error.index`（第几段，从 0 数）、`error.reason`（not_found / ambiguous）。\
base_version 不是最新版：409 `version_conflict`。",
    params(("id" = String, Path, description = "作品")),
    request_body = EditArtifactBody,
    responses((status = 201, body = VersionView), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody),
        (status = 422, body = ErrorBody)))]
pub(crate) async fn edit_artifact(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    req: Request,
) -> ApiResult<Response> {
    let b: EditArtifactBody = json_body(&s, req).await?;
    let v = s
        .core
        .edit_artifact(
            &id,
            &p,
            b.base_version,
            b.path.as_deref(),
            &b.edits,
            b.label,
        )
        .await?;
    Ok((StatusCode::CREATED, Json(v.version)).into_response())
}

#[derive(Serialize, ToSchema)]
pub(crate) struct ArtifactVersionList {
    /// 新的在前，不带文件清单
    versions: Vec<VersionView>,
}

/// 版本列表。
#[utoipa::path(get, operation_id = "list_artifact_versions", path = "/artifacts/{id}/versions", tag = "artifacts",
    params(("id" = String, Path, description = "作品")),
    responses((status = 200, body = ArtifactVersionList), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody)))]
pub(crate) async fn list_versions(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
) -> ApiResult<Json<ArtifactVersionList>> {
    Ok(Json(ArtifactVersionList {
        versions: s.core.artifact_versions(&id, &p).await?,
    }))
}

/// 某一版（带文件清单）。
#[utoipa::path(get, operation_id = "get_artifact_version", path = "/artifacts/{id}/versions/{seq}", tag = "artifacts",
    params(("id" = String, Path, description = "作品"), ("seq" = i64, Path, description = "版本号")),
    responses((status = 200, body = VersionView), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody)))]
pub(crate) async fn get_version(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, seq)): Path<(String, i64)>,
) -> ApiResult<Json<VersionView>> {
    Ok(Json(s.core.artifact_version(&id, &p, seq).await?))
}

#[derive(Deserialize, Default, ToSchema)]
pub(crate) struct RestoreArtifactBody {
    /// 给了就要是最新版（不然 409）
    base_version: Option<i64>,
}

/// 恢复某一版：生成新版本，文件和那一版一样。
#[utoipa::path(post, operation_id = "restore_artifact_version", path = "/artifacts/{id}/versions/{seq}/restore", tag = "artifacts",
    params(("id" = String, Path, description = "作品"), ("seq" = i64, Path, description = "要恢复的版本")),
    request_body(content = Option<RestoreArtifactBody>),
    responses((status = 201, body = VersionView), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub(crate) async fn restore_version(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, seq)): Path<(String, i64)>,
    body: axum::body::Bytes,
) -> ApiResult<Response> {
    let b: RestoreArtifactBody = if body.iter().all(u8::is_ascii_whitespace) {
        RestoreArtifactBody::default()
    } else {
        serde_json::from_slice(&body)
            .map_err(|e| ApiError::bad_request(format!("请求体不对：{e}")))?
    };
    let v = s
        .core
        .restore_artifact(&id, &p, seq, b.base_version)
        .await?;
    Ok((StatusCode::CREATED, Json(v.version)).into_response())
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(crate) struct VersionQuery {
    /// 版本号，不给是最新版
    version: Option<i64>,
}

#[derive(Serialize, ToSchema)]
pub(crate) struct ArtifactFileList {
    version: i64,
    files: Vec<ArtifactFile>,
}

/// 文件清单。
#[utoipa::path(get, operation_id = "list_artifact_files", path = "/artifacts/{id}/files", tag = "artifacts",
    params(("id" = String, Path, description = "作品"), VersionQuery),
    responses((status = 200, body = ArtifactFileList), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody)))]
pub(crate) async fn list_files(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    Query(q): Query<VersionQuery>,
) -> ApiResult<Json<ArtifactFileList>> {
    let (version, files) = s.core.artifact_files(&id, &p, q.version).await?;
    Ok(Json(ArtifactFileList { version, files }))
}

/// 会在浏览器里渲染、执行的类型：一律当纯文本给。
pub(crate) fn plain_if_active(mime: &str) -> String {
    let m = mime.split(';').next().unwrap_or("").trim();
    if m == "text/html" || m.contains("xml") || m.contains("javascript") {
        "text/plain; charset=utf-8".into()
    } else {
        mime.to_string()
    }
}

/// 读一个文件的原始字节：一律是附件、`nosniff`、`CSP: sandbox`，HTML 按纯文本给（用户的 HTML 永远不在应用的源上渲染）。
#[utoipa::path(get, operation_id = "get_artifact_file", path = "/artifacts/{id}/files/{path}", tag = "artifacts",
    description = "文件的原始字节。一律带 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、\
`Content-Security-Policy: sandbox`；HTML、脚本、XML 按 `text/plain; charset=utf-8` 给。支持 Range、ETag。",
    params(("id" = String, Path, description = "作品"), ("path" = String, Path, description = "作品里的路径"), VersionQuery),
    responses((status = 200, description = "文件内容", content_type = "application/octet-stream"), (status = 206, description = "一段"),
        (status = 304, description = "没变"), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody), (status = 416, description = "Range 不对")))]
pub(crate) async fn get_file(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, path)): Path<(String, String)>,
    Query(q): Query<VersionQuery>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let (_, f) = s.core.artifact_file(&id, &p, &path, q.version).await?;
    let mut h = HeaderMap::new();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(&plain_if_active(&f.mime))
            .unwrap_or(HeaderValue::from_static("application/octet-stream")),
    );
    let name = path.rsplit('/').next().unwrap_or(&path);
    h.insert(
        header::CONTENT_DISPOSITION,
        crate::files::disposition(name, true),
    );
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("sandbox"),
    );
    h.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-cache"),
    );
    Ok(crate::content::bytes(&s, &f.hash, f.size as u64, &headers, h).await)
}

/// 某一版打成 zip（附件）。
#[utoipa::path(get, operation_id = "artifact_archive", path = "/artifacts/{id}/archive.zip", tag = "artifacts",
    params(("id" = String, Path, description = "作品"), VersionQuery),
    responses((status = 200, description = "zip", content_type = "application/zip"), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn archive(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    Query(q): Query<VersionQuery>,
) -> ApiResult<Response> {
    let (seq, title, zip) = s.core.artifact_archive(&id, &p, q.version).await?;
    let base: String = title
        .chars()
        .filter(|c| !c.is_control() && !"/\\:*?\"<>|".contains(*c))
        .collect::<String>()
        .trim()
        .to_string();
    let base = if base.is_empty() { id.clone() } else { base };
    let name = format!("{base}-v{seq}.zip");
    Ok((
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/zip"),
            ),
            (
                header::CONTENT_DISPOSITION,
                crate::files::disposition(&name, true),
            ),
            (
                header::X_CONTENT_TYPE_OPTIONS,
                HeaderValue::from_static("nosniff"),
            ),
        ],
        Body::from(zip),
    )
        .into_response())
}

#[derive(Deserialize, ToSchema)]
pub(crate) struct CapabilitiesBody {
    /// 如 `{ "state": {}, "user": {} }`；能力：user、state、comments、assets、downloads、db、room、databases、agent、sample（见 docs/m1-contract.md、docs/m2-contract.md）
    #[schema(value_type = Object)]
    capabilities: Value,
}

/// 换掉能力声明。
#[utoipa::path(put, operation_id = "put_artifact_capabilities", path = "/artifacts/{id}/capabilities", tag = "artifacts",
    params(("id" = String, Path, description = "作品")),
    request_body = CapabilitiesBody,
    responses((status = 200, body = ArtifactView), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub(crate) async fn put_capabilities(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    crate::api::Body(b): crate::api::Body<CapabilitiesBody>,
) -> ApiResult<Json<ArtifactView>> {
    Ok(Json(
        s.core
            .declare_capabilities(&id, &p, &b.capabilities)
            .await?,
    ))
}

/// 内容地址的前缀：`OAD_CONTENT_URL` > `OAD_PUBLIC_URL` > 请求的源。
pub(crate) fn content_base(s: &AppState, headers: &HeaderMap) -> String {
    if let Some(u) = s.config.content_url.as_deref() {
        return crate::guard::normalize_origin(u);
    }
    if let Some(u) = s.config.public_url.as_deref() {
        return crate::guard::normalize_origin(u);
    }
    let host = headers
        .get("x-forwarded-host")
        .or_else(|| headers.get(header::HOST))
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(str::trim)
        .unwrap_or("localhost");
    let proto = headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(str::trim)
        .filter(|p| *p == "https" || *p == "http")
        .unwrap_or(if s.config.cookie_secure {
            "https"
        } else {
            "http"
        });
    format!("{proto}://{host}")
}

/// 内容票据：`url` 是 index.html 的完整地址，iframe 直接用；`channel` 给宿主桥。
#[utoipa::path(get, operation_id = "artifact_ticket", path = "/artifacts/{id}/ticket", tag = "artifacts",
    description = "内容票据。`url` 是 `{内容域名}/c/{票据}/index.html`（iframe 的 src，sandbox 见 docs/m1-contract.md §4），\
`channel` 给宿主桥认运行时。票据只对这个作品的这一版有效。",
    params(("id" = String, Path, description = "作品"), VersionQuery),
    responses((status = 200, body = Ticket), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody)))]
pub(crate) async fn ticket(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    Query(q): Query<VersionQuery>,
    headers: HeaderMap,
) -> ApiResult<Json<Ticket>> {
    let base = content_base(&s, &headers);
    Ok(Json(
        s.core.artifact_ticket(&id, &p, q.version, &base).await?,
    ))
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(crate) struct PrefixQuery {
    /// 键的前缀，不给是全部
    prefix: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub(crate) struct ArtifactStateList {
    /// 按 key 排
    entries: Vec<StateEntry>,
}

/// 共享状态（以 prefix 开头的键）。
#[utoipa::path(get, operation_id = "list_artifact_state", path = "/artifacts/{id}/state", tag = "artifacts",
    description = "共享状态。作品没声明 state 时，网页会话得到 403 `capability_not_declared`（agent 不受限）。",
    params(("id" = String, Path, description = "作品"), PrefixQuery),
    responses((status = 200, body = ArtifactStateList), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody)))]
pub(crate) async fn list_state(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    Query(q): Query<PrefixQuery>,
) -> ApiResult<Json<ArtifactStateList>> {
    let entries = s
        .core
        .state_list(&id, &p, q.prefix.as_deref().unwrap_or(""))
        .await?;
    Ok(Json(ArtifactStateList { entries }))
}

/// 一个键。
#[utoipa::path(get, operation_id = "get_artifact_state", path = "/artifacts/{id}/state/{key}", tag = "artifacts",
    params(("id" = String, Path, description = "作品"), ("key" = String, Path, description = "键（网址编码）")),
    responses((status = 200, body = StateEntry), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody)))]
pub(crate) async fn get_state(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, key)): Path<(String, String)>,
) -> ApiResult<Json<StateEntry>> {
    Ok(Json(s.core.state_get(&id, &p, &key).await?))
}

#[derive(Deserialize, ToSchema)]
pub(crate) struct PutStateBody {
    /// 任意 JSON（序列化后 ≤ 256 KB）
    #[schema(value_type = Object)]
    value: Value,
    /// 要对上的修订号；0 = 必须还不存在
    if_rev: Option<i64>,
}

/// 写一个键。
#[utoipa::path(put, operation_id = "put_artifact_state", path = "/artifacts/{id}/state/{key}", tag = "artifacts",
    description = "写一个键（rev 加一；新建时记下建的人 created_by）。if_rev 对不上：409，`error.code = rev_conflict`，`error.current` 是现在的条目（不存在是 null）。\
网页会话按声明里 state 的写入规则（`write`、`rules`：editors / own / all，默认 editors），违反了 403 `forbidden`（`error.message` 说明是哪条规则）；agent 不受规则限制。\
值太大、键太多、合计太大：413 too_large。",
    params(("id" = String, Path, description = "作品"), ("key" = String, Path, description = "键（网址编码）")),
    request_body = PutStateBody,
    responses((status = 200, body = StateEntry), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody),
        (status = 413, body = ErrorBody)))]
pub(crate) async fn put_state(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, key)): Path<(String, String)>,
    body: axum::body::Bytes,
) -> ApiResult<Json<StateEntry>> {
    let lim = s.core.artifacts.limits();
    if body.len() > lim.state_value_max + (4 << 10) {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "too_large",
            format!(
                "状态的值太大了（序列化后最多 {} KB）",
                lim.state_value_max >> 10
            ),
        ));
    }
    let b: PutStateBody = serde_json::from_slice(&body)
        .map_err(|e| ApiError::bad_request(format!("请求体不对：{e}")))?;
    Ok(Json(
        s.core.state_set(&id, &p, &key, &b.value, b.if_rev).await?,
    ))
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(crate) struct IfRevQuery {
    /// 要对上的修订号（0 = 必须不存在）
    if_rev: Option<i64>,
}

/// 删一个键。
#[utoipa::path(delete, operation_id = "delete_artifact_state", path = "/artifacts/{id}/state/{key}", tag = "artifacts",
    description = "删一个键（本来就没有也算成功）。写入规则和写一样：违反了 403 `forbidden`；if_rev 对不上 409 `rev_conflict`。",
    params(("id" = String, Path, description = "作品"), ("key" = String, Path, description = "键（网址编码）"), IfRevQuery),
    responses((status = 204), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub(crate) async fn delete_state(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((id, key)): Path<(String, String)>,
    Query(q): Query<IfRevQuery>,
) -> ApiResult<StatusCode> {
    s.core.state_delete(&id, &p, &key, q.if_rev).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(crate) struct AssetQuery {
    /// 文件名（默认 file）
    name: Option<String>,
}

/// 页面上传资源（`assets` 能力）。
#[utoipa::path(post, operation_id = "upload_artifact_asset", path = "/artifacts/{id}/assets", tag = "artifacts",
    description = "上传资源：请求体是文件。返回的 url 是页面里可用的相对地址 `__oaa/files/{id}/{name}`。\
作品没声明 assets 时网页会话得到 403 `capability_not_declared`。",
    params(("id" = String, Path, description = "作品"), AssetQuery),
    request_body(content(("application/octet-stream"))),
    responses((status = 201, body = AssetView), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 413, body = ErrorBody)))]
pub(crate) async fn upload_asset(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    Query(q): Query<AssetQuery>,
    req: Request,
) -> ApiResult<Response> {
    let data = read_body(req, s.core.media.max_upload).await?;
    let name = q.name.filter(|n| !n.trim().is_empty());
    let v = s
        .core
        .upload_asset(&id, &p, name.as_deref().unwrap_or("file"), data)
        .await?;
    Ok((StatusCode::CREATED, Json(v)).into_response())
}

/// 这个模块的接口（合进 [`crate::openapi`]）。
#[derive(OpenApi)]
#[openapi(
    paths(
        list_artifacts,
        create_artifact,
        import_artifact,
        get_artifact,
        publish_version,
        edit_artifact,
        list_versions,
        get_version,
        restore_version,
        list_files,
        get_file,
        archive,
        put_capabilities,
        ticket,
        list_state,
        get_state,
        put_state,
        delete_state,
        upload_asset
    ),
    components(schemas(
        ArtifactView,
        ArtifactList,
        VersionView,
        StateEntry,
        Ticket,
        AssetView,
        FileInput,
        TextEdit,
        PublishMode,
        ArtifactFile
    ))
)]
pub(crate) struct Doc;
