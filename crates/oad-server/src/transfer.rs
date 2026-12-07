//! M3：文档的导入导出。见 docs/m3-contract.md §10。
//! 导出 `GET /pages/{id}/export?format=md|html|docx`（附件下载）；导入 `POST /workspaces/{ws}/import`（Markdown 或 Word）。
use crate::api::{ApiResult, Auth};
use crate::openapi::ErrorBody;
use crate::{ApiError, AppState};
use axum::extract::{DefaultBodyLimit, FromRequest, Multipart, Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use oad_core::Page;
use oad_core::transfer::{ExportFormat, ImportFormat, MAX_IMPORT};
use serde::Deserialize;
use utoipa::{IntoParams, ToSchema};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/pages/{id}/export", get(export))
        .route(
            "/workspaces/{ws}/import",
            // 自己读请求体、超了回 413
            post(import).layer(DefaultBodyLimit::disable()),
        )
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub(crate) struct ExportQ {
    /// md（默认）/ html / docx
    format: Option<ExportFormat>,
}

/// 对外的地址：`OAA_PUBLIC_URL`，没配就用请求的源。
pub(crate) fn public_base(s: &AppState, headers: &HeaderMap) -> String {
    if let Some(u) = s.config.public_url.as_deref() {
        return crate::guard::normalize_origin(u);
    }
    let first = |name: &str| {
        headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.split(',').next())
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
    };
    let host = first("x-forwarded-host")
        .or_else(|| first(header::HOST.as_str()))
        .unwrap_or_else(|| "localhost".into());
    let proto = first("x-forwarded-proto")
        .filter(|p| p == "https" || p == "http")
        .unwrap_or_else(|| {
            if s.config.cookie_secure {
                "https".into()
            } else {
                "http".into()
            }
        });
    format!("{proto}://{host}")
}

fn pct(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// 导出一页（附件下载，文件名用标题）。看到的是原文：修订建议按全部拒绝，占位块跳过；本站的相对地址（图片、文件、页面）
/// 拼成绝对地址。`docx` 是服务器生成的 Word：图片从存储里取（取不到的写成链接），内嵌的数据库视图导出成表格（最多 1000 行）。
#[utoipa::path(get, operation_id = "export_page", path = "/pages/{id}/export", tag = "content", params(("id" = String, Path), ExportQ),
    responses((status = 200, description = "文件", content(
            (String = "text/markdown"), (String = "text/html"),
            (Vec<u8> = "application/vnd.openxmlformats-officedocument.wordprocessingml.document")),
        headers(("Content-Disposition" = String, description = "attachment; filename=\"<ASCII 名>\"; filename*=UTF-8''<标题>.<扩展名>"))),
        (status = 400, body = ErrorBody), (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody, description = "是作品，不是文档")))]
pub(crate) async fn export(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(id): Path<String>,
    Query(q): Query<ExportQ>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let format = q.format.unwrap_or(ExportFormat::Md);
    let base = public_base(&s, &headers);
    let out = s.core.export_page(&id, &p, format, &base).await?;
    let mut res = out.data.into_response();
    let h = res.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(out.content_type),
    );
    // 老客户端只认 filename=：给一个 ASCII 的
    let ascii: String = out
        .filename
        .chars()
        .map(|c| {
            if c.is_ascii_graphic() && c != '"' && c != '\\' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cd = format!(
        "attachment; filename=\"{ascii}\"; filename*=UTF-8''{}",
        pct(&out.filename)
    );
    if let Ok(v) = HeaderValue::from_str(&cd) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
#[allow(dead_code)]
pub(crate) struct ImportQ {
    /// 放在哪个页面下（不给放在根上）
    parent_id: Option<String>,
    /// 标题（不给用文档里的标题：Word 的 Title 样式、最前面的一级标题，再没有用文件名）
    title: Option<String>,
    /// 文件名（Content-Type 认不出格式时按扩展名 .md / .docx 认，也用来当标题）
    filename: Option<String>,
}

/// multipart 导入的字段。
#[derive(ToSchema)]
#[allow(dead_code)]
pub(crate) struct ImportForm {
    /// .md 或 .docx 文件
    #[schema(value_type = String, content_media_type = "application/octet-stream")]
    file: Vec<u8>,
}

fn format_of(content_type: &str, filename: Option<&str>) -> Option<ImportFormat> {
    let ct = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match ct.as_str() {
        "text/markdown" | "text/x-markdown" | "text/plain" => return Some(ImportFormat::Md),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" => {
            return Some(ImportFormat::Docx);
        }
        _ => {}
    }
    let ext = filename?.rsplit_once('.')?.1.to_ascii_lowercase();
    match ext.as_str() {
        "md" | "markdown" | "txt" => Some(ImportFormat::Md),
        "docx" => Some(ImportFormat::Docx),
        _ => None,
    }
}

fn too_large() -> ApiError {
    ApiError::new(
        StatusCode::PAYLOAD_TOO_LARGE,
        "too_large",
        format!("文件太大（最多 {} MB）", MAX_IMPORT >> 20),
    )
}

/// 导入 Markdown 或 Word，建出一个新文档，返回页面（同新建页面）。请求体是文件本身（按 Content-Type 认格式，
/// 认不出按 `filename` 的扩展名），也可以是 multipart 的 `file` 字段。Word 里的图片存成这一页的附件。
/// 最大 20 MB（超了 413 `too_large`）；读不了 400 `invalid_document`。
#[utoipa::path(post, operation_id = "import_page", path = "/workspaces/{ws}/import", tag = "pages", params(("ws" = String, Path, description = "工作区"), ImportQ),
    request_body(description = "Markdown 或 Word 文件（原始正文），或 multipart 的 file 字段；最大 20 MB",
        content((String = "text/markdown"), (Vec<u8> = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
            (ImportForm = "multipart/form-data"))),
    responses((status = 201, body = Page), (status = 400, body = ErrorBody, description = "格式认不出（bad_request）或读不了（invalid_document）"),
        (status = 401, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 413, body = ErrorBody)))]
pub(crate) async fn import(
    State(s): State<AppState>,
    Auth(p): Auth,
    Path(ws): Path<String>,
    Query(q): Query<ImportQ>,
    req: Request,
) -> ApiResult<Response> {
    let ct = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    if req
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<usize>().ok())
        .is_some_and(|n| n > MAX_IMPORT + (64 << 10))
    {
        return Err(too_large());
    }
    let mut filename = q.filename.clone();
    let (data, ct) = if ct.starts_with("multipart/form-data") {
        let mut mp = Multipart::from_request(req, &s)
            .await
            .map_err(|e| ApiError::bad_request(e.body_text()))?;
        let mut data = None;
        let mut file_ct = String::new();
        while let Some(mut f) = mp
            .next_field()
            .await
            .map_err(|e| ApiError::bad_request(e.body_text()))?
        {
            if f.name() != Some("file") {
                continue;
            }
            if filename.is_none() {
                filename = f.file_name().map(str::to_string);
            }
            file_ct = f.content_type().unwrap_or("").to_string();
            let mut buf = Vec::new();
            while let Some(chunk) = f
                .chunk()
                .await
                .map_err(|e| ApiError::bad_request(e.body_text()))?
            {
                if buf.len() + chunk.len() > MAX_IMPORT {
                    return Err(too_large());
                }
                buf.extend_from_slice(&chunk);
            }
            data = Some(buf);
        }
        (
            data.ok_or_else(|| ApiError::bad_request("没有 file 字段"))?,
            file_ct,
        )
    } else {
        let b = axum::body::to_bytes(req.into_body(), MAX_IMPORT)
            .await
            .map_err(|_| too_large())?;
        (b.to_vec(), ct)
    };
    let format = format_of(&ct, filename.as_deref()).ok_or_else(|| {
        ApiError::bad_request("认不出格式：Content-Type 用 text/markdown 或 docx 的类型，或者给 filename（.md / .docx）")
    })?;
    let page = s
        .core
        .import_page(
            &ws,
            &p,
            q.parent_id.clone().filter(|x| !x.is_empty()),
            q.title.clone(),
            format,
            data,
            filename.as_deref(),
        )
        .await?;
    Ok((StatusCode::CREATED, Json(page)).into_response())
}

/// 这个模块的接口（合进 [`crate::openapi`]）。
#[derive(utoipa::OpenApi)]
#[openapi(paths(export, import), components(schemas(ExportFormat)))]
pub(crate) struct Doc;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats() {
        assert_eq!(
            format_of("text/markdown; charset=utf-8", None),
            Some(ImportFormat::Md)
        );
        assert_eq!(
            format_of("application/octet-stream", Some("报告.DOCX")),
            Some(ImportFormat::Docx)
        );
        assert_eq!(format_of("", Some("a.md")), Some(ImportFormat::Md));
        assert_eq!(format_of("application/pdf", Some("a.pdf")), None);
    }
}
