//! Word（.docx）和文档（ProseMirror 形状的节点树）互转。用 docx-rs（纯 Rust、MIT）。
//!
//! - 写：标题、段落、粗体斜体删除线下划线高亮代码链接、换行、列表（项目符号、编号、任务列表用 ☐ / ☑ 开头）、引用、
//!   提示块、折叠块、代码块、公式（原文）、表格、图片（调用方给 PNG 字节；没有的写成链接）、分割线；
//!   页面里内嵌的数据库视图由调用方给成表格。
//! - 读：反过来。认标题样式（Heading 1–6 / 大纲级别）、列表编号（项目符号还是编号）、☐ / ☑ 开头的任务、引用样式、
//!   等宽字体或代码样式的段落（连着的并成一个代码块）、表格（第一行当表头）、图片（返回字节，节点里先放占位地址，
//!   调用方存成附件后换掉）、超链接。修订记录里插入的字算进去，删除的字不算。
use docx_rs::{
    AbstractNumbering, BorderType, BreakType, DocumentChild, Docx, Hyperlink, HyperlinkData,
    HyperlinkType, IndentLevel, Level, LevelJc, LevelOverride, LevelText, NumberFormat, Numbering,
    NumberingId, Paragraph, ParagraphBorder, ParagraphBorderPosition, ParagraphChild, Pic, Run,
    RunChild, RunFonts, Shading, ShdType, SpecialIndentType, Start, Style, StyleType, Table,
    TableCell, TableCellContent, TableChild, TableRow, TableRowChild,
};
use oad_markdown::node::{merge_texts, sort_marks};
use oad_markdown::{Mark, Node};
use serde_json::Value;
use std::collections::HashMap;

/// 导入的图片在节点里的占位地址前缀（后面是 docx 里的关系编号）。
pub const IMAGE_PLACEHOLDER: &str = "oad-import-image:";

/// 写进 docx 的图片：PNG 字节和像素尺寸。
pub struct PngImage {
    pub png: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

/// 数据库视图导出成的表格。
pub struct DbTable {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

/// 写 docx 时要用到的外部东西：图片（按节点里的地址）、内嵌数据库视图（按 embed 的地址）、相对地址前面拼的源。
#[derive(Default)]
pub struct Assets {
    pub images: HashMap<String, PngImage>,
    pub tables: HashMap<String, DbTable>,
    /// 形如 `https://docs.example.com`（不带结尾的 `/`）；空的时候相对地址照原样写
    pub base_url: String,
}

impl Assets {
    fn abs(&self, url: &str) -> String {
        if url.starts_with('/') && !url.starts_with("//") && !self.base_url.is_empty() {
            format!("{}{url}", self.base_url)
        } else {
            url.to_string()
        }
    }
}

/// 任何图片转成 PNG（docx-rs 只认 PNG）；不是认得的图片返回 None。
pub fn to_png(data: &[u8]) -> Option<PngImage> {
    let img = image::load_from_memory(data).ok()?;
    let (width, height) = (img.width(), img.height());
    if width == 0 || height == 0 {
        return None;
    }
    let png = if data.starts_with(b"\x89PNG") {
        data.to_vec()
    } else {
        let mut out = std::io::Cursor::new(Vec::new());
        img.write_to(&mut out, image::ImageFormat::Png).ok()?;
        out.into_inner()
    };
    Some(PngImage { png, width, height })
}

// ---------- 写 ----------

// docx-rs 自己占了抽象编号 1 和编号 1（默认的编号列表）
const BULLET_ABS: usize = 2;
const DECIMAL_ABS: usize = 3;
const BULLET_NUM: usize = 2;
/// 版心宽（像素，96 dpi 下 6 英寸）：比它宽的图片按比例缩小。
const MAX_IMAGE_PX: u32 = 576;
const EMU_PER_PX: u32 = 9525;
const MONO: &str = "Consolas";

struct W<'a> {
    docx: Docx,
    assets: &'a Assets,
    next_num: usize,
}

#[derive(Clone, Copy, Default)]
struct Cx {
    /// 引用 / 提示块套了几层
    quote: i32,
    /// 列表套了几层（列表项里第一段以外的段落缩进用）
    list: i32,
}

impl Cx {
    fn indent(&self) -> i32 {
        720 * (self.quote + self.list)
    }
}

fn styles(d: Docx) -> Docx {
    let mut d = d
        .add_style(
            Style::new("Title", StyleType::Paragraph)
                .name("Title")
                .bold()
                .size(48),
        )
        .add_style(
            Style::new("Quote", StyleType::Paragraph)
                .name("Quote")
                .italic()
                .color("555555"),
        )
        .add_style(
            Style::new("Code", StyleType::Paragraph)
                .name("Code")
                .fonts(RunFonts::new().ascii(MONO).hi_ansi(MONO))
                .size(20),
        );
    for (l, size) in [(1, 36), (2, 30), (3, 26), (4, 24), (5, 22), (6, 22)] {
        d = d.add_style(
            Style::new(format!("Heading{l}"), StyleType::Paragraph)
                .name(format!("heading {l}"))
                .bold()
                .size(size)
                .outline_lvl(l - 1),
        );
    }
    // 项目符号、编号：九层
    let mut bullet = AbstractNumbering::new(BULLET_ABS);
    let mut decimal = AbstractNumbering::new(DECIMAL_ABS);
    for l in 0..9usize {
        let left = 720 * (l as i32 + 1);
        let sym = ["•", "◦", "▪"][l % 3];
        bullet = bullet.add_level(
            Level::new(
                l,
                Start::new(1),
                NumberFormat::new("bullet"),
                LevelText::new(sym),
                LevelJc::new("left"),
            )
            .indent(
                Some(left),
                Some(SpecialIndentType::Hanging(360)),
                None,
                None,
            ),
        );
        decimal = decimal.add_level(
            Level::new(
                l,
                Start::new(1),
                NumberFormat::new("decimal"),
                LevelText::new(format!("%{}.", l + 1)),
                LevelJc::new("left"),
            )
            .indent(
                Some(left),
                Some(SpecialIndentType::Hanging(360)),
                None,
                None,
            ),
        );
    }
    d.add_abstract_numbering(bullet)
        .add_abstract_numbering(decimal)
        .add_numbering(Numbering::new(BULLET_NUM, BULLET_ABS))
}

/// 文档 → docx 字节。`title` 不空时写在最前面（Title 样式）。
pub fn write(title: &str, doc: &Node, assets: &Assets) -> Result<Vec<u8>, String> {
    let mut w = W {
        docx: styles(Docx::new()),
        assets,
        next_num: BULLET_NUM + 1,
    };
    if !title.is_empty() {
        w.docx = std::mem::take(&mut w.docx).add_paragraph(
            Paragraph::new()
                .style("Title")
                .add_run(Run::new().add_text(title)),
        );
    }
    w.blocks(&doc.content, Cx::default());
    let mut out = std::io::Cursor::new(Vec::new());
    w.docx
        .build()
        .pack(&mut out)
        .map_err(|e| format!("生成 docx 失败：{e}"))?;
    Ok(out.into_inner())
}

#[allow(clippy::large_enum_variant)]
enum Out {
    P(Paragraph),
    T(Table),
}

impl W<'_> {
    fn push(&mut self, o: Out) {
        let d = std::mem::take(&mut self.docx);
        self.docx = match o {
            Out::P(p) => d.add_paragraph(p),
            Out::T(t) => d.add_table(t),
        };
    }

    fn blocks(&mut self, nodes: &[Node], cx: Cx) {
        for n in nodes {
            for o in self.block(n, cx) {
                self.push(o);
            }
        }
    }

    /// 一块 → 段落、表格（表格里的格子也用它）。
    fn block(&mut self, n: &Node, cx: Cx) -> Vec<Out> {
        let ind = |p: Paragraph| {
            if cx.indent() > 0 {
                p.indent(Some(cx.indent()), None, None, None)
            } else {
                p
            }
        };
        match n.ty.as_str() {
            "paragraph" => {
                let p = self.inline(Paragraph::new(), &n.content);
                let p = if cx.quote > 0 { p.style("Quote") } else { p };
                vec![Out::P(ind(p))]
            }
            "heading" => {
                let l = n.attr_i64("level").unwrap_or(1).clamp(1, 6);
                let p = self.inline(Paragraph::new().style(&format!("Heading{l}")), &n.content);
                vec![Out::P(ind(p))]
            }
            "bulletList" | "orderedList" | "taskList" => self.list(n, cx, 0),
            "blockquote" => self.children(
                &n.content,
                Cx {
                    quote: cx.quote + 1,
                    ..cx
                },
            ),
            "callout" => {
                let inner = Cx {
                    quote: cx.quote + 1,
                    ..cx
                };
                let mut out = Vec::new();
                if let Some(t) = n.attr_str("title").filter(|t| !t.is_empty()) {
                    out.push(Out::P(
                        Paragraph::new()
                            .indent(Some(inner.indent()), None, None, None)
                            .add_run(Run::new().add_text(t).bold()),
                    ));
                }
                out.extend(self.children(&n.content, inner));
                out
            }
            "details" => {
                let mut out = Vec::new();
                for c in &n.content {
                    if c.ty == "detailsSummary" {
                        let p = self.inline(Paragraph::new(), &c.content);
                        out.push(Out::P(ind(p)));
                    } else {
                        out.extend(self.children(
                            &c.content,
                            Cx {
                                quote: cx.quote + 1,
                                ..cx
                            },
                        ));
                    }
                }
                out
            }
            "codeBlock" => n
                .plain_text()
                .split('\n')
                .map(|line| {
                    Out::P(ind(Paragraph::new()
                        .style("Code")
                        .add_run(Run::new().add_text(line).fonts(mono()))))
                })
                .collect(),
            "mathBlock" => vec![Out::P(ind(Paragraph::new().add_run(
                Run::new()
                    .add_text(n.attr_str("latex").unwrap_or(""))
                    .fonts(mono()),
            )))],
            "horizontalRule" => {
                let mut p = Paragraph::new();
                p.property = p.property.set_border(
                    ParagraphBorder::new(ParagraphBorderPosition::Bottom)
                        .val(BorderType::Single)
                        .size(6)
                        .color("999999"),
                );
                vec![Out::P(p)]
            }
            "image" => {
                let src = n.attr_str("src").unwrap_or("");
                let mut out = vec![Out::P(ind(self.image(src, n)))];
                if let Some(c) = n.attr_str("caption").filter(|c| !c.is_empty()) {
                    out.push(Out::P(ind(
                        Paragraph::new().add_run(Run::new().add_text(c).italic())
                    )));
                }
                out
            }
            "embed" => {
                let url = n.attr_str("url").unwrap_or("");
                if let Some(t) = self.assets.tables.get(url) {
                    let mut rows = vec![TableRow::new(
                        t.columns
                            .iter()
                            .map(|c| {
                                TableCell::new().add_paragraph(
                                    Paragraph::new().add_run(Run::new().add_text(c).bold()),
                                )
                            })
                            .collect(),
                    )];
                    for r in &t.rows {
                        rows.push(TableRow::new(
                            r.iter()
                                .map(|c| {
                                    TableCell::new().add_paragraph(
                                        Paragraph::new().add_run(Run::new().add_text(c)),
                                    )
                                })
                                .collect(),
                        ));
                    }
                    return vec![Out::T(Table::new(rows))];
                }
                let href = self.assets.abs(url);
                vec![Out::P(ind(Paragraph::new().add_hyperlink(
                    Hyperlink::new(&href, HyperlinkType::External).add_run(link_run(&href)),
                )))]
            }
            "table" => {
                let rows = n
                    .content
                    .iter()
                    .map(|row| {
                        TableRow::new(row.content.iter().map(|cell| self.cell(cell)).collect())
                    })
                    .collect();
                vec![Out::T(Table::new(rows))]
            }
            "pending" => vec![],
            _ => {
                if n.content.iter().any(|c| c.is_text()) {
                    let p = self.inline(Paragraph::new(), &n.content);
                    vec![Out::P(ind(p))]
                } else {
                    self.children(&n.content, cx)
                }
            }
        }
    }

    fn children(&mut self, nodes: &[Node], cx: Cx) -> Vec<Out> {
        nodes.iter().flat_map(|c| self.block(c, cx)).collect()
    }

    fn cell(&mut self, cell: &Node) -> TableCell {
        let header = cell.ty == "tableHeader";
        let mut tc = TableCell::new();
        let mut any = false;
        for o in self.children(&cell.content, Cx::default()) {
            any = true;
            tc = match o {
                Out::P(p) if header => tc.add_paragraph(bold_all(p)),
                Out::P(p) => tc.add_paragraph(p),
                Out::T(t) => tc.add_table(t),
            };
        }
        if !any {
            tc = tc.add_paragraph(Paragraph::new());
        }
        if header {
            tc = tc.shading(Shading::new().shd_type(ShdType::Clear).fill("F2F2F2"));
        }
        tc
    }

    fn list(&mut self, n: &Node, cx: Cx, level: usize) -> Vec<Out> {
        let num = match n.ty.as_str() {
            "orderedList" => {
                let id = self.next_num;
                self.next_num += 1;
                let start = n.attr_i64("start").unwrap_or(1).max(0) as usize;
                let d = std::mem::take(&mut self.docx);
                self.docx = d.add_numbering(
                    Numbering::new(id, DECIMAL_ABS)
                        .add_override(LevelOverride::new(level).start(start)),
                );
                Some(id)
            }
            "bulletList" => Some(BULLET_NUM),
            _ => None,
        };
        let inner = Cx {
            list: cx.list + 1,
            ..cx
        };
        let mut out = Vec::new();
        for item in &n.content {
            for (k, c) in item.content.iter().enumerate() {
                if k == 0 && c.ty == "paragraph" {
                    let mut p = Paragraph::new();
                    match num {
                        Some(id) => {
                            p = p.numbering(NumberingId::new(id), IndentLevel::new(level));
                            if cx.quote > 0 {
                                p = p.indent(
                                    Some(cx.indent() + 720 * (level as i32 + 1)),
                                    Some(SpecialIndentType::Hanging(360)),
                                    None,
                                    None,
                                );
                            }
                        }
                        None => {
                            let mark = if item.attr_bool("checked") {
                                "☑ "
                            } else {
                                "☐ "
                            };
                            p = p
                                .indent(Some(inner.indent()), None, None, None)
                                .add_run(Run::new().add_text(mark));
                        }
                    }
                    out.push(Out::P(self.inline(p, &c.content)));
                } else if matches!(c.ty.as_str(), "bulletList" | "orderedList" | "taskList") {
                    out.extend(self.list(c, inner, level + 1));
                } else {
                    out.extend(self.block(c, inner));
                }
            }
        }
        out
    }

    fn image(&self, src: &str, n: &Node) -> Paragraph {
        match self.assets.images.get(src) {
            Some(img) => {
                let mut w = img.width;
                let mut h = img.height;
                // 页面里设过显示宽度（像素）的按它
                if let Some(want) = n.attr_i64("width").filter(|w| *w > 0) {
                    let want = want as u32;
                    h = (h as u64 * want as u64 / w.max(1) as u64) as u32;
                    w = want;
                }
                if w > MAX_IMAGE_PX {
                    h = (h as u64 * MAX_IMAGE_PX as u64 / w as u64) as u32;
                    w = MAX_IMAGE_PX;
                }
                let pic = Pic::new_with_dimensions(img.png.clone(), img.width, img.height)
                    .size(w.max(1) * EMU_PER_PX, h.max(1) * EMU_PER_PX);
                Paragraph::new().add_run(Run::new().add_image(pic))
            }
            None => {
                let href = self.assets.abs(src);
                let alt = n.attr_str("alt").filter(|a| !a.is_empty()).unwrap_or(&href);
                Paragraph::new().add_hyperlink(
                    Hyperlink::new(&href, HyperlinkType::External).add_run(link_run(alt)),
                )
            }
        }
    }

    /// 行内节点加到段落里：连着的同一个链接合成一个超链接。
    fn inline(&self, mut p: Paragraph, nodes: &[Node]) -> Paragraph {
        let mut i = 0;
        while i < nodes.len() {
            let href = link_of(&nodes[i]);
            if let Some(h) = href {
                let mut link = Hyperlink::new(self.assets.abs(h), HyperlinkType::External);
                while i < nodes.len() && link_of(&nodes[i]) == Some(h) {
                    link = link.add_run(run(&nodes[i]).color("0563C1").underline("single"));
                    i += 1;
                }
                p = p.add_hyperlink(link);
                continue;
            }
            if nodes[i].ty == "linkMention" {
                let url = self.assets.abs(nodes[i].attr_str("url").unwrap_or(""));
                let text = nodes[i]
                    .attr_str("title")
                    .filter(|t| !t.is_empty())
                    .map(str::to_string)
                    .unwrap_or_else(|| url.clone());
                p = p.add_hyperlink(
                    Hyperlink::new(&url, HyperlinkType::External).add_run(link_run(&text)),
                );
            } else {
                p = p.add_run(run(&nodes[i]));
            }
            i += 1;
        }
        p
    }
}

fn mono() -> RunFonts {
    RunFonts::new().ascii(MONO).hi_ansi(MONO)
}

fn link_run(text: &str) -> Run {
    Run::new()
        .add_text(text)
        .color("0563C1")
        .underline("single")
}

fn link_of(n: &Node) -> Option<&str> {
    n.marks
        .iter()
        .find(|m| m.ty == "link")
        .and_then(|m| m.attr_str("href"))
}

fn bold_all(mut p: Paragraph) -> Paragraph {
    for c in &mut p.children {
        if let ParagraphChild::Run(r) = c {
            r.run_property = std::mem::take(&mut r.run_property).bold();
        }
    }
    p
}

/// 一个行内节点 → 一段 run。
fn run(n: &Node) -> Run {
    let mut r = Run::new();
    match n.ty.as_str() {
        "text" => r = r.add_text(n.text.as_deref().unwrap_or("")),
        "hardBreak" => r = r.add_break(BreakType::TextWrapping),
        "mathInline" => r = r.add_text(n.attr_str("latex").unwrap_or("")).fonts(mono()),
        _ => r = r.add_text(n.plain_text()),
    }
    for m in &n.marks {
        r = match m.ty.as_str() {
            "bold" => r.bold(),
            "italic" => r.italic(),
            "strike" => r.strike(),
            "underline" => r.underline("single"),
            "highlight" => r.highlight("yellow"),
            "code" => r
                .fonts(mono())
                .shading(Shading::new().shd_type(ShdType::Clear).fill("F2F2F2")),
            _ => r,
        };
    }
    r
}

// ---------- 读 ----------

/// 导入的一张图：关系编号（节点里的占位地址是 [`IMAGE_PLACEHOLDER`] + 它）、文件名、字节。
pub struct ImportedImage {
    pub rid: String,
    pub name: String,
    pub data: Vec<u8>,
}

/// 导入结果。
pub struct Imported {
    pub doc: Node,
    pub images: Vec<ImportedImage>,
    /// Title 样式的段落，或者最前面的一级标题（都已经从正文里去掉）
    pub title: Option<String>,
}

/// 解压后最多多大（防压缩炸弹）。
const MAX_UNZIPPED: u64 = 200 << 20;

/// docx 字节 → 文档。不是 docx、读不了时返回错误信息。
pub fn read(data: &[u8]) -> Result<Imported, String> {
    // 先看压缩包里的东西解开有多大
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(data))
        .map_err(|_| "不是 Word 文档（docx）".to_string())?;
    let mut total = 0u64;
    for i in 0..z.len() {
        let f = z.by_index_raw(i).map_err(|e| format!("docx 坏了：{e}"))?;
        total = total.saturating_add(f.size());
    }
    if total > MAX_UNZIPPED {
        return Err("docx 解开后太大".into());
    }
    if z.by_name("word/document.xml").is_err() {
        return Err("不是 Word 文档（docx）".into());
    }
    let docx = std::panic::catch_unwind(|| {
        docx_rs::read_docx_with_options(
            data,
            docx_rs::ReadDocxOptions::default().with_image_previews(false),
        )
    })
    .map_err(|_| "docx 读不了".to_string())?
    .map_err(|e| format!("docx 读不了：{e}"))?;
    Ok(Reader::new(&docx).convert(&docx))
}

struct Reader {
    /// 样式编号 → 名字（小写）
    styles: HashMap<String, String>,
    /// 样式编号 → 大纲级别
    outline: HashMap<String, usize>,
    /// (编号, 层) → 是不是项目符号
    bullet: HashMap<(usize, usize), bool>,
    /// (编号, 层) → 起始号
    start: HashMap<(usize, usize), usize>,
    /// 超链接关系 → 地址
    links: HashMap<String, String>,
    /// 图片关系 → (文件名, 字节)
    images: HashMap<String, (String, Vec<u8>)>,
    used_images: Vec<String>,
}

/// 列表里的一段：(层, 列表类型, 起始号, 勾没勾, 段落)
struct ListPara {
    level: usize,
    ty: &'static str,
    start: usize,
    checked: Option<bool>,
    para: Node,
}

fn str_of<T: serde::Serialize>(v: &T) -> String {
    match serde_json::to_value(v) {
        Ok(Value::String(s)) => s,
        _ => String::new(),
    }
}

impl Reader {
    fn new(d: &Docx) -> Reader {
        let mut styles = HashMap::new();
        let mut outline = HashMap::new();
        for s in &d.styles.styles {
            styles.insert(s.style_id.clone(), str_of(&s.name).to_lowercase());
            if let Some(o) = &s.paragraph_property.outline_lvl {
                outline.insert(s.style_id.clone(), o.v);
            }
        }
        let mut bullet = HashMap::new();
        let mut start = HashMap::new();
        for n in &d.numberings.numberings {
            let Some(a) = d
                .numberings
                .abstract_nums
                .iter()
                .find(|a| a.id == n.abstract_num_id)
            else {
                continue;
            };
            for l in &a.levels {
                bullet.insert((n.id, l.level), l.format.val == "bullet");
                let s = serde_json::to_value(&l.start)
                    .ok()
                    .and_then(|v| v.as_u64())
                    .unwrap_or(1) as usize;
                start.insert((n.id, l.level), s);
            }
            for o in &n.level_overrides {
                if let Some(s) = o.override_start {
                    start.insert((n.id, o.level), s);
                }
            }
        }
        let links = d
            .hyperlinks
            .iter()
            .map(|(id, path, _)| (id.clone(), path.clone()))
            .collect();
        let images = d
            .images
            .iter()
            .map(|(id, path, img, _)| {
                let name = path.rsplit('/').next().unwrap_or("image").to_string();
                (id.clone(), (name, img.0.clone()))
            })
            .collect();
        Reader {
            styles,
            outline,
            bullet,
            start,
            links,
            images,
            used_images: Vec::new(),
        }
    }

    fn convert(mut self, d: &Docx) -> Imported {
        let mut blocks: Vec<Node> = Vec::new();
        let mut title = None;
        let mut list: Vec<ListPara> = Vec::new();
        let mut code: Vec<String> = Vec::new();
        let flush = |blocks: &mut Vec<Node>, list: &mut Vec<ListPara>, code: &mut Vec<String>| {
            if !list.is_empty() {
                let mut i = 0;
                blocks.extend(nest(list, &mut i, 0));
                list.clear();
            }
            if !code.is_empty() {
                let text = code.join("\n");
                let mut n = Node::new("codeBlock");
                if !text.is_empty() {
                    n.content.push(Node::text(text, vec![]));
                }
                blocks.push(n);
                code.clear();
            }
        };
        for c in &d.document.children {
            match c {
                DocumentChild::Paragraph(p) => {
                    let style = p
                        .property
                        .style
                        .as_ref()
                        .map(|s| s.val.clone())
                        .unwrap_or_default();
                    let name = self.styles.get(&style).cloned().unwrap_or_default();
                    if name == "title" || style == "Title" {
                        let t = p.raw_text().trim().to_string();
                        if title.is_none() && blocks.is_empty() && !t.is_empty() {
                            title = Some(t);
                            continue;
                        }
                    }
                    if is_code_style(&style, &name) || self.all_mono(p) && !p.raw_text().is_empty()
                    {
                        if !list.is_empty() {
                            flush(&mut blocks, &mut list, &mut Vec::new());
                        }
                        code.push(p.raw_text());
                        continue;
                    }
                    if !code.is_empty() {
                        flush(&mut blocks, &mut Vec::new(), &mut code);
                    }
                    let inline = self.inline(&p.children, &[]);
                    // 列表
                    if let Some(np) = &p.property.numbering_property
                        && let (Some(id), Some(l)) = (&np.id, &np.level)
                        && id.id != 0
                    {
                        let level = l.val.min(8);
                        let bullet = self.bullet.get(&(id.id, l.val)).copied().unwrap_or(true);
                        let (checked, inline) = task_prefix(inline);
                        list.push(ListPara {
                            level,
                            ty: if checked.is_some() {
                                "taskList"
                            } else if bullet {
                                "bulletList"
                            } else {
                                "orderedList"
                            },
                            start: self.start.get(&(id.id, l.val)).copied().unwrap_or(1),
                            checked,
                            para: Node::new("paragraph").children(inline),
                        });
                        continue;
                    }
                    // ☐ / ☑ 开头的段落：任务（我们自己导出的就是这样）
                    let (checked, inline) = task_prefix(inline);
                    if let Some(c) = checked {
                        let level = (indent_of(p) / 720 - 1).clamp(0, 8) as usize;
                        list.push(ListPara {
                            level,
                            ty: "taskList",
                            start: 1,
                            checked: Some(c),
                            para: Node::new("paragraph").children(inline),
                        });
                        continue;
                    }
                    flush(&mut blocks, &mut list, &mut code);
                    // 带边框的空段落：分割线
                    if p.property.borders.is_some()
                        && p.raw_text().trim().is_empty()
                        && inline.is_empty()
                    {
                        blocks.push(Node::new("horizontalRule"));
                        continue;
                    }
                    let heading = self.heading_level(&style, &name, p);
                    let quote = name.contains("quote");
                    for b in split_images(inline) {
                        let b = match (b.ty.as_str(), heading) {
                            ("paragraph", Some(l)) => Node::new("heading")
                                .with("level", l as i64)
                                .children(b.content),
                            _ => b,
                        };
                        if b.ty == "paragraph" && b.content.is_empty() {
                            continue;
                        }
                        if quote && b.ty == "paragraph" {
                            match blocks.last_mut() {
                                Some(q) if q.ty == "blockquote" => q.content.push(b),
                                _ => blocks.push(Node::new("blockquote").children(vec![b])),
                            }
                        } else {
                            blocks.push(b);
                        }
                    }
                }
                DocumentChild::Table(t) => {
                    flush(&mut blocks, &mut list, &mut code);
                    if let Some(n) = self.table(t) {
                        blocks.push(n);
                    }
                }
                _ => {}
            }
        }
        flush(&mut blocks, &mut list, &mut code);
        // 没有 Title 样式：最前面的一级标题当标题
        if title.is_none()
            && let Some(first) = blocks.first()
            && first.ty == "heading"
            && first.attr_i64("level") == Some(1)
        {
            let t = first.plain_text().trim().to_string();
            if !t.is_empty() {
                title = Some(t);
                blocks.remove(0);
            }
        }
        let images = self
            .used_images
            .iter()
            .filter_map(|rid| {
                self.images.get(rid).map(|(name, data)| ImportedImage {
                    rid: rid.clone(),
                    name: name.clone(),
                    data: data.clone(),
                })
            })
            .collect();
        Imported {
            doc: Node::new("doc").children(blocks),
            images,
            title,
        }
    }

    fn heading_level(&self, style: &str, name: &str, p: &Paragraph) -> Option<usize> {
        if let Some(l) = name
            .strip_prefix("heading ")
            .and_then(|x| x.trim().parse::<usize>().ok())
        {
            return Some(l.clamp(1, 6));
        }
        if let Some(l) = style
            .strip_prefix("Heading")
            .and_then(|x| x.parse::<usize>().ok())
        {
            return Some(l.clamp(1, 6));
        }
        if name == "title" {
            return Some(1);
        }
        let o = p
            .property
            .outline_lvl
            .as_ref()
            .map(|o| o.v)
            .or_else(|| self.outline.get(style).copied())?;
        (o < 6).then_some(o + 1)
    }

    fn all_mono(&self, p: &Paragraph) -> bool {
        let mut any = false;
        for c in &p.children {
            if let ParagraphChild::Run(r) = c {
                if r.children.iter().all(|x| !matches!(x, RunChild::Text(_))) {
                    continue;
                }
                any = true;
                if !is_mono(&serde_json::to_value(&r.run_property).unwrap_or(Value::Null)) {
                    return false;
                }
            } else {
                return false;
            }
        }
        any
    }

    fn inline(&mut self, children: &[ParagraphChild], outer: &[Mark]) -> Vec<Node> {
        let mut out = Vec::new();
        for c in children {
            match c {
                ParagraphChild::Run(r) => self.run(r, outer, &mut out),
                ParagraphChild::Hyperlink(h) => {
                    let href = match &h.link {
                        HyperlinkData::External { rid, path } => {
                            self.links.get(rid).cloned().unwrap_or_else(|| path.clone())
                        }
                        HyperlinkData::Anchor { anchor } => format!("#{anchor}"),
                    };
                    let mut marks = outer.to_vec();
                    if !href.is_empty() {
                        marks.push(Mark::new("link").with("href", href));
                    }
                    out.extend(self.inline(&h.children, &marks));
                }
                ParagraphChild::Insert(ins) => {
                    for ch in &ins.children {
                        if let docx_rs::InsertChild::Run(r) = ch {
                            self.run(r, outer, &mut out);
                        }
                    }
                }
                _ => {}
            }
        }
        merge_texts(out)
    }

    fn run(&mut self, r: &Run, outer: &[Mark], out: &mut Vec<Node>) {
        let props = serde_json::to_value(&r.run_property).unwrap_or(Value::Null);
        let mut marks = outer.to_vec();
        let on = |k: &str| props.get(k).and_then(Value::as_bool).unwrap_or(false);
        if on("bold") {
            marks.push(Mark::new("bold"));
        }
        if on("italic") {
            marks.push(Mark::new("italic"));
        }
        if on("strike") || on("dstrike") {
            marks.push(Mark::new("strike"));
        }
        if props
            .get("underline")
            .and_then(Value::as_str)
            .is_some_and(|u| u != "none" && !u.is_empty())
            && !marks.iter().any(|m| m.ty == "link")
        {
            marks.push(Mark::new("underline"));
        }
        if props
            .get("highlight")
            .and_then(Value::as_str)
            .is_some_and(|h| h != "none" && !h.is_empty())
        {
            marks.push(Mark::new("highlight"));
        }
        if is_mono(&props) {
            marks.push(Mark::new("code"));
        }
        sort_marks(&mut marks);
        for ch in &r.children {
            match ch {
                RunChild::Text(t) => out.push(Node::text(t.text.clone(), marks.clone())),
                RunChild::Tab(_) => out.push(Node::text("\t", marks.clone())),
                RunChild::Break(b) => {
                    // 分页、分栏不算换行
                    let ty = serde_json::to_value(b)
                        .ok()
                        .and_then(|v| {
                            v.get("breakType")
                                .and_then(Value::as_str)
                                .map(str::to_string)
                        })
                        .unwrap_or_default();
                    if !matches!(ty.as_str(), "page" | "column") {
                        out.push(Node::new("hardBreak"));
                    }
                }
                RunChild::Drawing(dr) => {
                    if let Some(docx_rs::DrawingData::Pic(pic)) = &dr.data
                        && self.images.contains_key(&pic.id)
                    {
                        self.used_images.push(pic.id.clone());
                        out.push(
                            Node::new("image")
                                .with("src", format!("{IMAGE_PLACEHOLDER}{}", pic.id)),
                        );
                    }
                }
                _ => {}
            }
        }
    }

    fn table(&mut self, t: &Table) -> Option<Node> {
        let mut rows = Vec::new();
        for (i, TableChild::TableRow(r)) in t.rows.iter().enumerate() {
            let mut cells = Vec::new();
            for TableRowChild::TableCell(c) in &r.cells {
                let mut inline = Vec::new();
                for cc in &c.children {
                    if let TableCellContent::Paragraph(p) = cc {
                        let mut x = self.inline(&p.children, &[]);
                        // 格子里只放字：图片写成文字，多段用换行连起来
                        x.retain(|n| n.ty != "image");
                        if x.is_empty() {
                            continue;
                        }
                        if !inline.is_empty() {
                            inline.push(Node::new("hardBreak"));
                        }
                        inline.extend(x);
                    }
                }
                let para = Node::new("paragraph").children(merge_texts(inline));
                cells.push(
                    Node::new(if i == 0 { "tableHeader" } else { "tableCell" })
                        .children(vec![para]),
                );
            }
            if !cells.is_empty() {
                rows.push(Node::new("tableRow").children(cells));
            }
        }
        if rows.is_empty() {
            return None;
        }
        // 每行格数补齐（Markdown 表格要求）
        let width = rows.iter().map(|r| r.content.len()).max().unwrap_or(0);
        for (i, r) in rows.iter_mut().enumerate() {
            while r.content.len() < width {
                r.content.push(
                    Node::new(if i == 0 { "tableHeader" } else { "tableCell" })
                        .children(vec![Node::new("paragraph")]),
                );
            }
        }
        // 表头里的粗体是表头样式，不算格式
        if let Some(h) = rows.first_mut() {
            for c in &mut h.content {
                for p in &mut c.content {
                    for t in &mut p.content {
                        t.marks.retain(|m| m.ty != "bold");
                    }
                    p.content = merge_texts(std::mem::take(&mut p.content));
                }
            }
        }
        Some(Node::new("table").children(rows))
    }
}

fn is_code_style(style: &str, name: &str) -> bool {
    let s = style.to_lowercase();
    s == "code" || name == "code" || name.contains("preformatted") || s.contains("sourcecode")
}

fn is_mono(props: &Value) -> bool {
    let f = props
        .get("fonts")
        .and_then(|f| f.get("ascii").or_else(|| f.get("hiAnsi")))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_lowercase();
    let style = props
        .get("style")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_lowercase();
    [
        "consolas",
        "courier",
        "menlo",
        "monaco",
        "mono",
        "sfmono",
        "source code",
    ]
    .iter()
    .any(|m| f.contains(m))
        || style.contains("code")
}

fn indent_of(p: &Paragraph) -> i32 {
    p.property
        .indent
        .as_ref()
        .and_then(|i| i.start)
        .unwrap_or(720)
}

/// 段落开头的 ☐ / ☑ / ☒：任务项。
fn task_prefix(mut inline: Vec<Node>) -> (Option<bool>, Vec<Node>) {
    let Some(first) = inline.first_mut().filter(|n| n.is_text()) else {
        return (None, inline);
    };
    let t = first.text.clone().unwrap_or_default();
    let checked = if let Some(rest) = t.strip_prefix('☐') {
        (false, rest)
    } else if let Some(rest) = t.strip_prefix('☑').or_else(|| t.strip_prefix('☒')) {
        (true, rest)
    } else {
        return (None, inline);
    };
    first.text = Some(checked.1.trim_start().to_string());
    (Some(checked.0), merge_texts(inline))
}

/// 段落里的图片拆出来当块，前后的文字各自成段。
fn split_images(inline: Vec<Node>) -> Vec<Node> {
    let mut out = Vec::new();
    let mut cur = Vec::new();
    for n in inline {
        if n.ty == "image" {
            if !cur.is_empty() {
                out.push(Node::new("paragraph").children(trim_breaks(std::mem::take(&mut cur))));
            }
            out.push(n);
        } else {
            cur.push(n);
        }
    }
    if !cur.is_empty() || out.is_empty() {
        out.push(Node::new("paragraph").children(trim_breaks(cur)));
    }
    out
}

/// 去掉首尾的换行，文字为空白的段落当空段。
fn trim_breaks(mut v: Vec<Node>) -> Vec<Node> {
    while v.first().is_some_and(|n| n.ty == "hardBreak") {
        v.remove(0);
    }
    while v.last().is_some_and(|n| n.ty == "hardBreak") {
        v.pop();
    }
    if v.iter()
        .all(|n| n.is_text() && n.text.as_deref().unwrap_or("").trim().is_empty())
    {
        return vec![];
    }
    v
}

/// 连着的列表段落按层套成列表。
fn nest(items: &[ListPara], i: &mut usize, level: usize) -> Vec<Node> {
    let mut lists: Vec<Node> = Vec::new();
    while *i < items.len() && items[*i].level >= level {
        let it = &items[*i];
        if it.level > level {
            let sub = nest(items, i, it.level);
            match lists.last_mut().and_then(|l| l.content.last_mut()) {
                Some(item) => item.content.extend(sub),
                None => lists.extend(sub),
            }
            continue;
        }
        if lists.last().is_none_or(|l| l.ty != it.ty) {
            let mut l = Node::new(it.ty);
            if it.ty == "orderedList" && it.start != 1 {
                l = l.with("start", it.start as i64);
            }
            lists.push(l);
        }
        let item = match it.checked {
            Some(c) => Node::new("taskItem")
                .with("checked", c)
                .children(vec![it.para.clone()]),
            None => Node::new("listItem").children(vec![it.para.clone()]),
        };
        lists.last_mut().unwrap().content.push(item);
        *i += 1;
    }
    lists
}

#[cfg(test)]
mod tests {
    use super::*;
    use oad_markdown::{parse, serialize};

    fn png(w: u32, h: u32) -> Vec<u8> {
        let img = image::RgbImage::from_pixel(w, h, image::Rgb([200, 30, 30]));
        let mut out = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(img)
            .write_to(&mut out, image::ImageFormat::Png)
            .unwrap();
        out.into_inner()
    }

    const MD: &str = "# 一级\n\n第一段，有 **粗体**、*斜体*、~~删除~~、`代码` 和 [链接](https://a.com/x)。\n\n## 二级\n\n- 一\n- 二\n  - 嵌套\n\n1. 甲\n2. 乙\n\n- [ ] 待办\n- [x] 完成\n\n> 引用的话\n\n```\nfn main() {\n    1\n}\n```\n\n| 名字 | 数量 |\n| --- | --- |\n| 苹果 | 3 |\n\n---\n\n![图](/api/v1/files/abcdefabcdef/a.png)\n\n最后一段\n换行\n";

    #[test]
    fn roundtrip_through_docx() {
        let doc = parse(MD);
        let mut assets = Assets {
            base_url: "https://docs.example.com".into(),
            ..Default::default()
        };
        assets.images.insert(
            "/api/v1/files/abcdefabcdef/a.png".into(),
            to_png(&png(40, 20)).unwrap(),
        );
        let bytes = write("标题", &doc, &assets).unwrap();
        let r = read(&bytes).unwrap();
        assert_eq!(r.title.as_deref(), Some("标题"));
        assert_eq!(r.images.len(), 1);
        assert!(r.images[0].data.starts_with(b"\x89PNG"));
        // 图片换回原来的地址再比
        let mut back = r.doc.clone();
        fn fix(n: &mut Node, url: &str) {
            if n.ty == "image" {
                n.attrs.insert("src".into(), url.into());
                n.attrs.insert("alt".into(), "图".into());
            }
            for c in &mut n.content {
                fix(c, url);
            }
        }
        fix(&mut back, "/api/v1/files/abcdefabcdef/a.png");
        assert_eq!(serialize(&back), MD);
    }

    #[test]
    fn missing_image_becomes_link_and_db_table() {
        let mut doc =
            parse("![x](https://ext.com/a.png)\n\nhttps://docs.example.com/p/abcdefabcdef\n");
        doc.content[1] = Node::new("embed").with("url", "/p/abcdefabcdef?view=v1");
        let mut assets = Assets::default();
        assets.tables.insert(
            "/p/abcdefabcdef?view=v1".into(),
            DbTable {
                columns: vec!["名字".into(), "状态".into()],
                rows: vec![vec!["a".into(), "完成".into()]],
            },
        );
        let r = read(&write("", &doc, &assets).unwrap()).unwrap();
        assert_eq!(
            serialize(&r.doc),
            "[x](https://ext.com/a.png)\n\n| 名字 | 状态 |\n| --- | --- |\n| a | 完成 |\n"
        );
    }

    #[test]
    fn rejects_garbage() {
        assert!(read(b"not a zip").is_err());
        // zip 但不是 docx
        let mut out = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut out);
            z.start_file("a.txt", zip::write::SimpleFileOptions::default())
                .unwrap();
            std::io::Write::write_all(&mut z, b"hi").unwrap();
            z.finish().unwrap();
        }
        assert!(read(&out.into_inner()).is_err());
    }
}
