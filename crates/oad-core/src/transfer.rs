//! 导入导出：一页导出成 Markdown、HTML、Word；Markdown、Word 导入成新文档。
//!
//! 导出看的是“原文”：修订建议按全部拒绝处理，占位块跳过（`oad_markdown::suggest::original`）；本站的相对地址
//! 拼上对外的地址。Word 里的图片从 blob 存储取（取不到的写成链接），内嵌的数据库视图导出成表格。
//! Word 导入时里面的图片存成页面的附件（走媒体上传），标题不给时用 Title 样式的段落、最前面的一级标题或文件名。
use crate::docx::{self, Assets, DbTable};
use crate::model::*;
use crate::{Core, Error, Result};
use oad_doc::Node;
use oad_markdown::suggest as ms;
use serde::Deserialize;

/// 导入最多多大。
pub const MAX_IMPORT: usize = 20 << 20;
/// 导出 Word 时一个数据库视图最多导出多少行。
const MAX_DB_ROWS: usize = 1000;

/// 导出格式。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    Md,
    Html,
    Docx,
}

impl ExportFormat {
    pub fn ext(self) -> &'static str {
        match self {
            ExportFormat::Md => "md",
            ExportFormat::Html => "html",
            ExportFormat::Docx => "docx",
        }
    }
    pub fn content_type(self) -> &'static str {
        match self {
            ExportFormat::Md => "text/markdown; charset=utf-8",
            ExportFormat::Html => "text/html; charset=utf-8",
            ExportFormat::Docx => {
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            }
        }
    }
}

/// 导入的格式。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImportFormat {
    Md,
    Docx,
}

/// 导出的文件。
pub struct Exported {
    /// 文件名（标题去掉不能做文件名的字符，加扩展名）
    pub filename: String,
    pub content_type: &'static str,
    pub data: Vec<u8>,
}

/// 标题 → 文件名（不含扩展名）：去掉路径分隔符、控制字符这些，太长的截断；空的用 `untitled`。
pub fn file_stem(title: &str) -> String {
    let s: String = title
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                ' '
            } else {
                c
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let s: String = s.trim_matches('.').chars().take(100).collect();
    if s.trim().is_empty() {
        "untitled".into()
    } else {
        s.trim().to_string()
    }
}

/// `/` 开头的地址（本站的文件、页面）前面拼上 base。
fn absolutize(n: &mut Node, base: &str) {
    if base.is_empty() {
        return;
    }
    let fix = |v: &mut serde_json::Value| {
        if let Some(s) = v.as_str()
            && s.starts_with('/')
            && !s.starts_with("//")
        {
            *v = format!("{base}{s}").into();
        }
    };
    for k in ["url", "src", "href"] {
        if let Some(v) = n.attrs.get_mut(k) {
            fix(v);
        }
    }
    for m in &mut n.marks {
        if let Some(v) = m.attrs.get_mut("href") {
            fix(v);
        }
    }
    for c in &mut n.content {
        absolutize(c, base);
    }
}

fn collect<'a>(n: &'a Node, images: &mut Vec<&'a str>, embeds: &mut Vec<&'a str>) {
    match n.ty.as_str() {
        "image" => images.extend(n.attr_str("src")),
        "embed" => embeds.extend(n.attr_str("url")),
        _ => {}
    }
    for c in &n.content {
        collect(c, images, embeds);
    }
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn invalid(msg: impl Into<String>) -> Error {
    Error::coded(400, "invalid_document", msg, serde_json::Value::Null)
}

/// Markdown 正文：最前面的一级标题拿出来当标题。
fn split_title(mut doc: Node) -> (Option<String>, Node) {
    if let Some(first) = doc.content.first()
        && first.ty == "heading"
        && first.attr_i64("level") == Some(1)
    {
        let t = first.plain_text().trim().to_string();
        if !t.is_empty() {
            doc.content.remove(0);
            return (Some(t), doc);
        }
    }
    (None, doc)
}

fn replace_images(n: &mut Node, urls: &std::collections::HashMap<String, String>) {
    n.content.retain_mut(|c| {
        if c.ty == "image"
            && let Some(src) = c.attr_str("src")
            && let Some(rid) = src.strip_prefix(docx::IMAGE_PLACEHOLDER)
        {
            match urls.get(rid) {
                Some(u) => {
                    c.attrs.insert("src".into(), u.clone().into());
                }
                // 存不了的图片（太大、不是图片）：去掉
                None => return false,
            }
        }
        replace_images(c, urls);
        true
    });
}

impl Core {
    /// 导出一页。`base_url` 是对外的地址（`https://…`，不带结尾的 `/`），相对地址拼上它。
    pub async fn export_page(
        &self,
        id: &str,
        who: &Principal,
        format: ExportFormat,
        base_url: &str,
    ) -> Result<Exported> {
        let (page, _) = self.doc_for(id, who, false).await?;
        let (doc, _) = self.hub.content(id).await?;
        let doc = ms::original(&doc);
        let title = page.title.clone();
        let filename = format!("{}.{}", file_stem(&title), format.ext());
        let base = base_url.trim_end_matches('/').to_string();
        let data = match format {
            ExportFormat::Md => {
                let mut d = doc;
                absolutize(&mut d, &base);
                let body = oad_markdown::serialize(&d);
                let mut s = String::new();
                if !title.is_empty() {
                    let h = Node::new("doc").children(vec![
                        Node::new("heading")
                            .with("level", 1)
                            .children(vec![Node::text(title.clone(), vec![])]),
                    ]);
                    s.push_str(&oad_markdown::serialize(&h));
                    if !body.trim().is_empty() {
                        s.push('\n');
                    }
                }
                s.push_str(&body);
                s.into_bytes()
            }
            ExportFormat::Html => {
                let opts = oad_markdown::HtmlOptions {
                    base_url: (!base.is_empty()).then(|| base.clone()),
                    ..Default::default()
                };
                let t = html_escape(&title);
                let body = tokio::task::spawn_blocking(move || oad_markdown::to_html(&doc, &opts))
                    .await
                    .map_err(|e| Error::Internal(e.to_string()))?;
                let h1 = if title.is_empty() {
                    String::new()
                } else {
                    format!("<h1 class=\"oad-title\">{t}</h1>")
                };
                format!(
                    "<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>{t}</title>\
<style>body{{max-width:46rem;margin:2rem auto;padding:0 1rem}}.oad-title{{font-size:2em;margin:.2em 0 .8em}}\n{css}</style></head><body>{h1}{body}</body></html>\n",
                    css = oad_markdown::CONTENT_CSS,
                )
                .into_bytes()
            }
            ExportFormat::Docx => {
                let assets = self.docx_assets(&page, who, &doc, &base).await?;
                tokio::task::spawn_blocking(move || docx::write(&title, &doc, &assets))
                    .await
                    .map_err(|e| Error::Internal(e.to_string()))?
                    .map_err(Error::Internal)?
            }
        };
        self.audit(
            crate::audit::Entry::new(&page.workspace_id, "workspace.exported")
                .by(who)
                .page(&page)
                .detail(serde_json::json!({ "format": format.ext() })),
        );
        Ok(Exported {
            filename,
            content_type: format.content_type(),
            data,
        })
    }

    /// Word 要的图片（本工作区里上传的、转成 PNG）和内嵌的数据库视图（调用者看得到的）。
    async fn docx_assets(
        &self,
        page: &Page,
        who: &Principal,
        doc: &Node,
        base: &str,
    ) -> Result<Assets> {
        let mut images = Vec::new();
        let mut embeds = Vec::new();
        collect(doc, &mut images, &mut embeds);
        let mut a = Assets {
            base_url: base.to_string(),
            ..Default::default()
        };
        for src in images {
            if a.images.contains_key(src) {
                continue;
            }
            let Some(fid) = crate::media::own_file_id(src) else {
                continue;
            };
            let Some(f) = self.storage.file(&fid).await? else {
                continue;
            };
            // 和直接取文件一样要能读（M5 安全修复：以前只看是不是这个工作区的，别人没给你看的图片也会打进 Word）
            if f.workspace_id != page.workspace_id || !self.can_read_file(&f, who).await? {
                continue;
            }
            let Ok(data) = self.media.read(&f.blob.hash, None).await else {
                continue;
            };
            let png = tokio::task::spawn_blocking(move || docx::to_png(&data))
                .await
                .map_err(|e| Error::Internal(e.to_string()))?;
            if let Some(p) = png {
                a.images.insert(src.to_string(), p);
            }
        }
        let lang = self.lang_of(&who.user_id).await;
        for url in embeds {
            if a.tables.contains_key(url) {
                continue;
            }
            let Some((db, view)) = crate::media::own_page_ref(url) else {
                continue;
            };
            let Ok((p, _)) = self.page_for(&db, who, false).await else {
                continue;
            };
            if p.kind != "database" || p.workspace_id != page.workspace_id {
                continue;
            }
            // 导出的人看不到的关联库：写“无权查看”
            let Ok(Some(meta)) = self.storage.database(&db).await else {
                continue;
            };
            let Ok(mask) = self
                .relation_mask(&p, &crate::dbengine::parse_schema(&meta.schema)?, who)
                .await
            else {
                continue;
            };
            if let Ok((columns, rows, _)) = self
                .db_public_table(&db, view.as_deref(), 0, MAX_DB_ROWS, lang, &mask.dbs)
                .await
            {
                a.tables.insert(
                    url.to_string(),
                    DbTable {
                        columns,
                        rows: rows.into_iter().map(|(_, r)| r).collect(),
                    },
                );
            }
        }
        Ok(a)
    }

    /// 导入一个 Markdown 或 Word 文件，建出一个新文档。`title` 不给时用文档里的标题或文件名。
    #[allow(clippy::too_many_arguments)]
    pub async fn import_page(
        &self,
        workspace_id: &str,
        who: &Principal,
        parent_id: Option<String>,
        title: Option<String>,
        format: ImportFormat,
        data: Vec<u8>,
        filename: Option<&str>,
    ) -> Result<Page> {
        // 先查一遍（建页面时在树锁里再查）
        drop(
            self.check_place(workspace_id, who, parent_id.as_deref())
                .await?,
        );
        if data.len() > MAX_IMPORT {
            return Err(Error::coded(
                413,
                "too_large",
                format!("文件太大（最多 {} MB）", MAX_IMPORT >> 20),
                serde_json::Value::Null,
            ));
        }
        let (found, doc, images) = match format {
            ImportFormat::Md => {
                let text = String::from_utf8(data)
                    .map_err(|_| invalid("不是 UTF-8 编码的 Markdown 文件"))?;
                let text = text.strip_prefix('\u{feff}').unwrap_or(&text).to_string();
                let doc = tokio::task::spawn_blocking(move || oad_markdown::parse(&text))
                    .await
                    .map_err(|e| Error::Internal(e.to_string()))?;
                let (t, doc) = split_title(doc);
                (t, doc, Vec::new())
            }
            ImportFormat::Docx => {
                let r = tokio::task::spawn_blocking(move || docx::read(&data))
                    .await
                    .map_err(|e| Error::Internal(e.to_string()))?
                    .map_err(invalid)?;
                (r.title, r.doc, r.images)
            }
        };
        let stem = filename
            .map(|f| f.rsplit(['/', '\\']).next().unwrap_or(f))
            .map(|f| match f.rsplit_once('.') {
                Some((s, _)) if !s.is_empty() => s.to_string(),
                _ => f.to_string(),
            })
            .filter(|s| !s.trim().is_empty());
        let title = title
            .filter(|t| !t.trim().is_empty())
            .or(found)
            .or(stem)
            .unwrap_or_default();
        let page = self
            .create_page(workspace_id, who, parent_id, None, Some(title), None)
            .await?;
        // 图片存成附件（先有页面，再上传、换地址）
        let mut doc = doc;
        if !images.is_empty() {
            let mut urls = std::collections::HashMap::new();
            for img in images {
                if let Ok(u) = self
                    .media
                    .upload(workspace_id, who, &img.name, img.data, Some(&page.id))
                    .await
                    && u.mime.starts_with("image/")
                {
                    urls.insert(img.rid, u.url);
                }
            }
            replace_images(&mut doc, &urls);
        }
        if !doc.content.is_empty() {
            self.set_content(&page.id, who, doc, None).await?;
        }
        Ok(self.storage.page(&page.id).await?.unwrap_or(page))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stems() {
        assert_eq!(file_stem("周报 / 第 3 周: 计划?"), "周报 第 3 周 计划");
        assert_eq!(file_stem(""), "untitled");
        assert_eq!(file_stem("..."), "untitled");
        assert_eq!(file_stem("a\nb"), "a b");
    }

    #[test]
    fn title_from_first_h1() {
        let (t, d) = split_title(oad_markdown::parse("# 标题\n\n正文\n"));
        assert_eq!(t.as_deref(), Some("标题"));
        assert_eq!(oad_markdown::serialize(&d), "正文\n");
        let (t, _) = split_title(oad_markdown::parse("正文\n\n# 后面的\n"));
        assert_eq!(t, None);
    }
}
