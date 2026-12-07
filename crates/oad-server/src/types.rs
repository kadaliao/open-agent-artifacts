//! 作品类型的接口（docs/m3-contract.md §5）：列表、详情、类型的文件、安装（zip 或网址）、卸载。
//!
//! 内置类型：仓库的 `types/<id>/` 由 build.rs 打进二进制（能压缩的只放 brotli），进程里第一次用到时解开、校验一次；
//! `OAA_TYPES_DIR`（[`crate::ServerConfig::types_dir`]）下的类型在后面，同一个 id 盖掉打包的。坏的记警告、跳过。
//! 那个目录里的文件变了会自动重新读（[`watch_types_dir`]），不用重启。
use crate::api::{ApiResult, Auth};
use crate::openapi::ErrorBody;
use crate::{ApiError, AppState};
use axum::Json;
use axum::Router;
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use oad_core::ArtifactFile;
use oad_core::artifacts::Limits;
use oad_core::types::{
    ArtifactTypeRef, I18nText, TypeContent, TypeDetail, TypeMeta, TypePackage, TypeSummary,
};
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::sync::{Arc, LazyLock};
use utoipa::{IntoParams, OpenApi, ToSchema};

struct TypeAsset {
    /// `types/` 下的目录名
    dir: &'static str,
    /// 目录里的路径
    path: &'static str,
    raw: Option<&'static [u8]>,
    br: Option<&'static [u8]>,
}

/// 打进二进制的类型文件（build.rs 生成，按目录、路径排好）。
static TYPE_ASSETS: &[TypeAsset] = include!(concat!(env!("OUT_DIR"), "/types_assets.rs"));

/// 一个类型目录里的文件：(路径, 内容)。
type DirFiles = Vec<(String, Vec<u8>)>;

/// 解开、校验过的打包类型（进程里只做一次）。
static BUNDLED: LazyLock<Vec<Arc<TypePackage>>> = LazyLock::new(|| {
    let mut dirs: Vec<(&str, DirFiles)> = Vec::new();
    for a in TYPE_ASSETS {
        let data = match (a.raw, a.br) {
            (Some(r), _) => r.to_vec(),
            (None, Some(b)) => {
                let mut out = Vec::new();
                if let Err(e) = brotli::Decompressor::new(b, 64 * 1024).read_to_end(&mut out) {
                    tracing::warn!(dir = a.dir, path = a.path, "内置类型的文件解不开：{e}");
                    continue;
                }
                out
            }
            (None, None) => Vec::new(),
        };
        match dirs.last_mut() {
            Some((d, files)) if *d == a.dir => files.push((a.path.to_string(), data)),
            _ => dirs.push((a.dir, vec![(a.path.to_string(), data)])),
        }
    }
    let lim = Limits::default();
    let mut out = Vec::new();
    for (dir, files) in dirs {
        match TypePackage::builtin_from(files, &lim) {
            Ok(p) => out.push(Arc::new(p)),
            Err(e) => tracing::warn!(dir, "内置类型 types/{dir} 不对，跳过：{e}"),
        }
    }
    out
});

/// 设好内置类型：打包的，再加上 `types_dir` 里的（同一个 id 用后面的）。
pub(crate) fn load_builtin(s: &AppState) {
    let mut list: Vec<Arc<TypePackage>> = BUNDLED.clone();
    if let Some(d) = &s.config.types_dir {
        let lim = s.core.artifacts.limits();
        let disk = oad_core::types::load_types_dir(d, &lim);
        tracing::info!(dir = %d.display(), count = disk.len(), "从 OAA_TYPES_DIR 读了类型");
        list.extend(disk.into_iter().map(Arc::new));
    }
    s.core.types.set_builtin(list);
}

/// 有 `types_dir` 时每秒看一眼那个目录（每个文件的路径、大小、修改时间），变了就重新读：改了类型的文件，
/// 刷新页面就是新的，不用重启服务器（开发类型时用）。不在 tokio 里（同步建 AppState 的测试）就不看。
pub(crate) fn watch_types_dir(s: &AppState) {
    let Some(dir) = s.config.types_dir.clone() else {
        return;
    };
    let Ok(rt) = tokio::runtime::Handle::try_current() else {
        return;
    };
    let s = s.clone();
    rt.spawn(async move {
        let stop = s.core.on_shutdown();
        tokio::pin!(stop);
        let mut last: Option<u64> = None;
        loop {
            let d = dir.clone();
            let now = tokio::task::spawn_blocking(move || dir_fingerprint(&d))
                .await
                .ok();
            if last.is_some() && now != last {
                load_builtin(&s);
            }
            last = now;
            tokio::select! {
                _ = &mut stop => return,
                _ = tokio::time::sleep(std::time::Duration::from_secs(1)) => {}
            }
        }
    });
}

/// 目录里所有文件（跳过 . 开头的）的路径、大小、修改时间合成一个数。
fn dir_fingerprint(root: &std::path::Path) -> u64 {
    use std::hash::{Hash, Hasher};
    fn walk(d: &std::path::Path, out: &mut Vec<(std::path::PathBuf, u64, u128)>) {
        let Ok(rd) = std::fs::read_dir(d) else {
            return;
        };
        for e in rd.flatten() {
            if e.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            let Ok(m) = e.metadata() else { continue };
            if m.is_dir() {
                walk(&e.path(), out);
            } else {
                let t = m
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |t| t.as_nanos());
                out.push((e.path(), m.len(), t));
            }
        }
    }
    let mut files = Vec::new();
    walk(root, &mut files);
    files.sort();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    files.hash(&mut h);
    h.finish()
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/workspaces/{ws}/types",
            get(list_types)
                .post(install_type)
                .layer(DefaultBodyLimit::disable()),
        )
        .route(
            "/workspaces/{ws}/types/{id}",
            get(get_type).delete(uninstall_type),
        )
        .route("/workspaces/{ws}/types/{id}/files/{*path}", get(type_file))
}

/// 工作区能用的类型。
#[derive(Serialize, ToSchema)]
pub(crate) struct TypeList {
    /// 内置 + 工作区装的 + 原生（文档、数据库），按英文名排
    types: Vec<TypeSummary>,
    /// 调用者能不能装、卸类型（管理员；工作区设置 `types_install` 是 `editors` 时编辑者也能；agent 不能）
    can_install: bool,
}

/// 类型列表：内置、工作区装的、原生的。
#[utoipa::path(get, operation_id = "list_types", path = "/workspaces/{ws}/types", tag = "types",
    params(("ws" = String, Path, description = "工作区")),
    responses((status = 200, body = TypeList), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody)))]
pub(crate) async fn list_types(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(ws): Path<String>,
) -> ApiResult<Json<TypeList>> {
    Ok(Json(TypeList {
        types: s.core.list_types(&ws, &p).await?,
        can_install: s.core.can_install_types(&ws, &p).await?,
    }))
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(crate) struct TypeVersionQuery {
    /// 哪个版本（不给是最新的）
    version: Option<String>,
}

/// 类型的详情：type.json（补全过的）、SKILL.md 原文、主内容的 JSON Schema、文件清单。
#[utoipa::path(get, operation_id = "get_type", path = "/workspaces/{ws}/types/{id}", tag = "types",
    description = "类型的详情。原生类型（doc、database）没有 meta、文件，skill 是一段说明。",
    params(("ws" = String, Path, description = "工作区"), ("id" = String, Path, description = "类型"), TypeVersionQuery),
    responses((status = 200, body = TypeDetail), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody)))]
pub(crate) async fn get_type(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((ws, id)): Path<(String, String)>,
    Query(q): Query<TypeVersionQuery>,
) -> ApiResult<Json<TypeDetail>> {
    Ok(Json(
        s.core
            .type_detail(&ws, &p, &id, q.version.as_deref())
            .await?,
    ))
}

/// 类型的一个文件：和读作品的文件一样是附件、`nosniff`、`CSP: sandbox`，HTML、脚本按纯文本给。
#[utoipa::path(get, operation_id = "get_type_file", path = "/workspaces/{ws}/types/{id}/files/{path}", tag = "types",
    description = "类型的文件的原始字节。一律带 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、\
`Content-Security-Policy: sandbox`；HTML、脚本、XML 按 `text/plain; charset=utf-8` 给。支持 ETag。",
    params(("ws" = String, Path, description = "工作区"), ("id" = String, Path, description = "类型"),
        ("path" = String, Path, description = "类型里的路径"), TypeVersionQuery),
    responses((status = 200, description = "文件内容", content_type = "application/octet-stream"),
        (status = 304, description = "没变"), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 404, body = ErrorBody)))]
pub(crate) async fn type_file(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((ws, id, path)): Path<(String, String, String)>,
    Query(q): Query<TypeVersionQuery>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let (f, data) = s
        .core
        .type_file(&ws, &p, &id, &path, q.version.as_deref())
        .await?;
    let mut h = HeaderMap::new();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(&crate::artifacts::plain_if_active(&f.mime))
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
    Ok(crate::content::mem_bytes(&f.hash, data, &headers, h))
}

/// 从网址装。
#[derive(Deserialize, ToSchema)]
pub(crate) struct InstallTypeBody {
    /// zip 的地址（http / https，不能是内网地址）
    url: String,
}

/// 装类型：请求体是 zip，或 JSON `{ "url": … }`。
#[utoipa::path(post, operation_id = "install_type", path = "/workspaces/{ws}/types", tag = "types",
    description = "装一个类型（工作区管理员才行）。请求体是 zip（`application/zip`），或 JSON `{ \"url\": \"https://…/x.zip\" }`\
（不连内网地址，大小上限同作品）。zip 里所有文件都在同一个顶层目录下时去掉这一层。\
类型不合规 400 `invalid_type`（message 说明是哪一项），运行时版本不认识 400 `unsupported_runtime`；\
同一 id、同一版本已装，或者和内置类型重名，409 `type_exists`。",
    params(("ws" = String, Path, description = "工作区")),
    request_body(content((InstallTypeBody = "application/json"), ("application/zip"))),
    responses((status = 201, body = TypeSummary), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 409, body = ErrorBody), (status = 413, body = ErrorBody),
        (status = 502, body = ErrorBody)))]
pub(crate) async fn install_type(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(ws): Path<String>,
    req: Request,
) -> ApiResult<Response> {
    let lim = s.core.artifacts.limits();
    let ct = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let data = crate::artifacts::read_body(req, lim.max_total as usize + (1 << 20)).await?;
    let v = if ct.starts_with("application/json") {
        let b: InstallTypeBody = serde_json::from_slice(&data)
            .map_err(|e| ApiError::bad_request(format!("请求体不对：{e}")))?;
        s.core.install_type_url(&ws, &p, &b.url).await?
    } else {
        if !data.starts_with(b"PK\x03\x04") {
            return Err(ApiError::bad_request(
                "请求体要是 zip，或 JSON { \"url\": … }",
            ));
        }
        s.core.install_type(&ws, &p, data).await?
    };
    Ok((StatusCode::CREATED, Json(v)).into_response())
}

/// 卸掉的版本。
#[derive(Serialize, ToSchema)]
pub(crate) struct TypeRemoved {
    removed: Vec<String>,
}

/// 卸载类型（工作区管理员才行）。
#[utoipa::path(delete, operation_id = "uninstall_type", path = "/workspaces/{ws}/types/{id}", tag = "types",
    description = "卸载：给了 version 只卸这一版，否则所有版本。还有作品（不算回收站里的）在用要卸掉的大版本（同一大版本没有别的版本留下）时 \
409 `type_in_use`，`error.count` 是作品数。内置、原生类型不能卸（400）。卸掉以后不再被引用的文件会被回收。",
    params(("ws" = String, Path, description = "工作区"), ("id" = String, Path, description = "类型"), TypeVersionQuery),
    responses((status = 200, body = TypeRemoved), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub(crate) async fn uninstall_type(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path((ws, id)): Path<(String, String)>,
    Query(q): Query<TypeVersionQuery>,
) -> ApiResult<Json<TypeRemoved>> {
    let removed = s
        .core
        .uninstall_type(&ws, &p, &id, q.version.as_deref())
        .await?;
    Ok(Json(TypeRemoved { removed }))
}

/// 这个模块的接口（合进 [`crate::openapi`]）。
#[derive(OpenApi)]
#[openapi(
    paths(list_types, get_type, type_file, install_type, uninstall_type),
    components(schemas(
        TypeList,
        TypeSummary,
        TypeDetail,
        TypeMeta,
        TypeContent,
        I18nText,
        ArtifactTypeRef,
        InstallTypeBody,
        TypeRemoved,
        ArtifactFile
    ))
)]
pub(crate) struct Doc;
