//! 作品类型（docs/m3-contract.md §1、§2、§4、§5）：类型提供页面（入口 HTML 和它用到的 js、css、字体），
//! 作品只存内容（`content.root` 下的文件）。
//!
//! - 一个类型是一个目录（安装时是 zip）：`type.json`、`SKILL.md`、页面文件，可选的 `template/`、`schema.json`。
//!   [`parse_package`] 校验并补全 `type.json`（[`TypeMeta`]），不合规 400 `invalid_type`，运行时版本不认识 400 `unsupported_runtime`。
//! - 内置类型：服务器启动时从打进二进制的 `types/` 和 `OAA_TYPES_DIR` 读进内存（[`Types`]），不进库。
//! - 工作区安装的：`artifact_types` 一个版本一行，文件进 blob 存储，`type_blobs` 记引用，卸载时据此回收。
//! - 作品记类型的 id 和建它时的大版本号；用的时候取这个大版本里装着的最新版（[`Core::find_type`]）：
//!   先找工作区装的，再找内置的。找不到就是“类型不可用”。
//! - 原生类型 `doc`、`database` 只出现在列表里（`native: true`），新建走文档、数据库现有的接口。
use crate::artifacts::{self, Limits, check_path, declared, mime_for};
use crate::comments::AuthorRef;
use crate::i18n::Lang;
use crate::model::*;
use crate::{Core, Error, Result};
use bytes::Bytes;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::{Arc, RwLock};

/// 类型的元数据文件。
pub const TYPE_JSON: &str = "type.json";
/// 给 agent 看的写作说明。
pub const SKILL: &str = "SKILL.md";
/// 认识的运行时大版本。
pub const RUNTIMES: &[&str] = &["1"];
/// 主内容文件 schema 校验失败时最多列几条。
const MAX_SCHEMA_ERRORS: usize = 20;

/// 原生类型：(id, 中文名, 英文名, 中文说明, 英文说明)。图标就是 id。
const NATIVE: &[(&str, &str, &str, &str, &str)] = &[
    (
        "doc",
        "文档",
        "Document",
        "富文本文档：多人实时编辑、评论，agent 按块改",
        "Rich-text document: real-time co-editing and comments; agents edit it block by block",
    ),
    (
        "database",
        "数据库",
        "Database",
        "表格：属性、视图、筛选、公式，每一行也是一个页面",
        "Table with properties, views, filters and formulas; every row is also a page",
    ),
];

/// 是不是原生类型（文档、数据库）。
pub fn is_native(id: &str) -> bool {
    NATIVE.iter().any(|n| n.0 == id)
}

// ---- 错误 ----

/// 400 `invalid_type`：`message` 说明是哪一项。
pub fn invalid_type(msg: impl Into<String>) -> Error {
    Error::coded(400, "invalid_type", msg, Value::Null)
}

fn unsupported_runtime(r: &str) -> Error {
    Error::coded(
        400,
        "unsupported_runtime",
        format!(
            "type.json 的 runtime 是 {r}，这个服务器只认识 {}",
            RUNTIMES.join("、")
        ),
        json!({ "runtime": r }),
    )
}

/// 400 `path_reserved_by_type`：类型作品自己的文件只能放在 `content.root` 下面。
pub fn path_reserved(path: &str, root: &str) -> Error {
    Error::coded(
        400,
        "path_reserved_by_type",
        format!("{path} 不在 {root} 下面：类型作品自己的文件只能放在 {root} 里，别的路径是类型的"),
        json!({ "path": path, "root": root }),
    )
}

/// 409 `type_unavailable`：作品的类型被卸载了，或者没有它的大版本。
pub(crate) fn type_unavailable(id: &str, major: i64) -> Error {
    Error::coded(
        409,
        "type_unavailable",
        format!("作品的类型 {id}（{major}.x）不可用：先装回这个类型，或者换一个装着的大版本"),
        json!({ "id": id, "major": major }),
    )
}

fn invalid_content(msg: String, errors: Vec<Value>) -> Error {
    Error::coded(400, "invalid_content", msg, json!({ "errors": errors }))
}

/// 400 `invalid_content`：类型作品缺主内容文件（模板里没有，也没给）。
pub(crate) fn missing_index(pkg: &TypePackage) -> Error {
    let index = &pkg.meta.content.index;
    invalid_content(
        format!("类型作品要有主内容文件 {index}（类型的模板里没有，要自己给）"),
        vec![json!({ "path": "", "message": format!("缺 {index}") })],
    )
}

// ---- semver ----

#[derive(Clone, Debug, PartialEq, Eq)]
enum PreId {
    Num(u64),
    Alpha(String),
}

impl Ord for PreId {
    fn cmp(&self, o: &Self) -> Ordering {
        match (self, o) {
            (PreId::Num(a), PreId::Num(b)) => a.cmp(b),
            (PreId::Num(_), PreId::Alpha(_)) => Ordering::Less,
            (PreId::Alpha(_), PreId::Num(_)) => Ordering::Greater,
            (PreId::Alpha(a), PreId::Alpha(b)) => a.cmp(b),
        }
    }
}

impl PartialOrd for PreId {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}

/// semver 版本号（`1.2.0`、`2.0.0-beta.1`、`1.0.0+build.5`）。比较按 semver 的优先级（构建信息不算）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Version {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pre: Vec<PreId>,
}

impl Ord for Version {
    fn cmp(&self, o: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(o.major, o.minor, o.patch))
            .then_with(|| match (self.pre.is_empty(), o.pre.is_empty()) {
                (true, true) => Ordering::Equal,
                // 预发布版排在正式版前面
                (true, false) => Ordering::Greater,
                (false, true) => Ordering::Less,
                (false, false) => self.pre.cmp(&o.pre),
            })
    }
}

impl PartialOrd for Version {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}

impl Version {
    pub fn parse(s: &str) -> Option<Version> {
        if s.is_empty() || s.len() > 64 {
            return None;
        }
        let ident_ok =
            |x: &str| !x.is_empty() && x.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
        let (rest, build) = match s.split_once('+') {
            Some((r, b)) => (r, Some(b)),
            None => (s, None),
        };
        if let Some(b) = build
            && !b.split('.').all(ident_ok)
        {
            return None;
        }
        let (core, pre) = match rest.split_once('-') {
            Some((c, p)) => (c, Some(p)),
            None => (rest, None),
        };
        let num = |x: &str| -> Option<u64> {
            if x.is_empty() || !x.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            if x.len() > 1 && x.starts_with('0') {
                return None;
            }
            x.parse().ok()
        };
        let mut parts = core.split('.');
        let (major, minor, patch) = (
            num(parts.next()?)?,
            num(parts.next()?)?,
            num(parts.next()?)?,
        );
        if parts.next().is_some() {
            return None;
        }
        let mut ids = Vec::new();
        if let Some(p) = pre {
            for x in p.split('.') {
                if !ident_ok(x) {
                    return None;
                }
                if x.bytes().all(|b| b.is_ascii_digit()) {
                    ids.push(PreId::Num(num(x)?));
                } else {
                    ids.push(PreId::Alpha(x.to_string()));
                }
            }
        }
        // 大版本号要放得进数据库的整数
        if major > i64::MAX as u64 {
            return None;
        }
        Some(Version {
            major,
            minor,
            patch,
            pre: ids,
        })
    }
}

/// 两个版本号比较（不合规的排在最前）。
pub fn cmp_versions(a: &str, b: &str) -> Ordering {
    match (Version::parse(a), Version::parse(b)) {
        (Some(x), Some(y)) => x.cmp(&y),
        (Some(_), None) => Ordering::Greater,
        (None, Some(_)) => Ordering::Less,
        (None, None) => a.cmp(b),
    }
}

// ---- type.json ----

/// 中英两种语言的一句话（type.json 里可以只写一种，另一种用同一句）。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default, utoipa::ToSchema)]
pub struct I18nText {
    pub zh: String,
    pub en: String,
}

impl I18nText {
    pub fn get(&self, lang: Lang) -> &str {
        match lang {
            Lang::Zh => &self.zh,
            Lang::En => &self.en,
        }
    }

    fn both(zh: &str, en: &str) -> I18nText {
        I18nText {
            zh: zh.into(),
            en: en.into(),
        }
    }

    /// 字符串，或 `{ "zh": …, "en": … }`（给一种就行）。
    fn parse(v: Option<&Value>, field: &str, required: bool, max: usize) -> Result<I18nText> {
        let clean = |s: &str| s.trim().to_string();
        let (zh, en) = match v {
            None | Some(Value::Null) => (String::new(), String::new()),
            Some(Value::String(s)) => (clean(s), clean(s)),
            Some(Value::Object(m)) => {
                let get = |k: &str| -> Result<String> {
                    match m.get(k) {
                        None | Some(Value::Null) => Ok(String::new()),
                        Some(Value::String(s)) => Ok(clean(s)),
                        Some(_) => {
                            Err(invalid_type(format!("type.json 的 {field}.{k} 要是字符串")))
                        }
                    }
                };
                (get("zh")?, get("en")?)
            }
            Some(_) => {
                return Err(invalid_type(format!(
                    "type.json 的 {field} 要是字符串或 {{ \"zh\": …, \"en\": … }}"
                )));
            }
        };
        let (zh, en) = match (zh.is_empty(), en.is_empty()) {
            (true, false) => (en.clone(), en),
            (false, true) => (zh.clone(), zh),
            _ => (zh, en),
        };
        if required && zh.is_empty() {
            return Err(invalid_type(format!("type.json 缺 {field}")));
        }
        if zh.chars().count() > max || en.chars().count() > max {
            return Err(invalid_type(format!(
                "type.json 的 {field} 太长（最多 {max} 个字符）"
            )));
        }
        Ok(I18nText { zh, en })
    }
}

/// type.json 的 `content`：作品自己的内容放在哪里。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct TypeContent {
    /// 作品自己的文件只能放在这个目录下（以 `/` 结尾，默认 `content/`）
    pub root: String,
    /// 主内容文件（作品里的完整路径，在 root 下），建作品时必须有
    pub index: String,
    /// 类型包里的模板目录（以 `/` 结尾，默认 `template/`）：新建作品时复制进作品
    pub template: String,
    /// 类型包里主内容文件的 JSON Schema（有的话发布时服务器校验）
    pub schema: Option<String>,
}

/// 校验、补全过的 type.json。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct TypeMeta {
    /// `[a-z0-9-]{2,40}`
    pub id: String,
    /// semver
    pub version: String,
    pub name: I18nText,
    pub description: I18nText,
    /// 图标（一个词，如 kanban，或一个 emoji）
    pub icon: Option<String>,
    /// 页面入口（类型包里的 HTML，默认 index.html）
    pub entry: String,
    pub content: TypeContent,
    /// 类型的页面要用的能力（从类型建的作品自动带上）
    #[schema(value_type = Object)]
    pub capabilities: Value,
    /// 运行时大版本，现在只有 "1"
    pub runtime: String,
}

impl TypeMeta {
    pub fn major(&self) -> i64 {
        Version::parse(&self.version).map_or(0, |v| v.major as i64)
    }
}

fn dir_field(v: Option<&Value>, field: &str, default: &str) -> Result<String> {
    let s = match v {
        None | Some(Value::Null) => return Ok(default.to_string()),
        Some(Value::String(s)) => s.trim().trim_end_matches('/').to_string(),
        Some(_) => return Err(invalid_type(format!("type.json 的 {field} 要是目录名"))),
    };
    check_path(&s).map_err(|e| invalid_type(format!("type.json 的 {field} 不对：{}", msg(&e))))?;
    Ok(format!("{s}/"))
}

fn path_field(v: Option<&Value>, field: &str) -> Result<Option<String>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => {
            let s = s.trim().to_string();
            check_path(&s)
                .map_err(|e| invalid_type(format!("type.json 的 {field} 不对：{}", msg(&e))))?;
            Ok(Some(s))
        }
        Some(_) => Err(invalid_type(format!("type.json 的 {field} 要是文件路径"))),
    }
}

fn msg(e: &Error) -> String {
    match e {
        Error::BadRequest(m) => m.clone(),
        Error::Coded { message, .. } => message.clone(),
        e => e.to_string(),
    }
}

/// 解析、校验、补全 type.json（不看文件在不在，那是 [`parse_package`] 的事）。
pub fn parse_meta(raw: &[u8]) -> Result<TypeMeta> {
    let v: Value = serde_json::from_slice(raw)
        .map_err(|e| invalid_type(format!("type.json 不是合法的 JSON：{e}")))?;
    let Some(o) = v.as_object() else {
        return Err(invalid_type("type.json 要是一个 JSON 对象"));
    };
    // 先看运行时：不认识的版本，别的字段的规矩可能不一样
    let runtime = match o.get("runtime") {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        None | Some(Value::Null) => {
            return Err(invalid_type("type.json 缺 runtime（现在写 \"1\"）"));
        }
        Some(_) => return Err(invalid_type("type.json 的 runtime 要是字符串，如 \"1\"")),
    };
    if !RUNTIMES.contains(&runtime.as_str()) {
        return Err(unsupported_runtime(&runtime));
    }
    let id = match o.get("id").and_then(Value::as_str) {
        Some(s) => s.to_string(),
        None => return Err(invalid_type("type.json 缺 id")),
    };
    if !(2..=40).contains(&id.len())
        || !id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        return Err(invalid_type(format!(
            "type.json 的 id「{id}」不对：要是 2–40 个小写字母、数字或 -"
        )));
    }
    if is_native(&id) {
        return Err(invalid_type(format!(
            "type.json 的 id 不能是 {id}（原生类型的名字）"
        )));
    }
    let version = match o.get("version").and_then(Value::as_str) {
        Some(s) => s.trim().to_string(),
        None => return Err(invalid_type("type.json 缺 version")),
    };
    if Version::parse(&version).is_none() {
        return Err(invalid_type(format!(
            "type.json 的 version「{version}」不是 semver（如 1.2.0）"
        )));
    }
    let name = I18nText::parse(o.get("name"), "name", true, 100)?;
    let description = I18nText::parse(o.get("description"), "description", false, 500)?;
    let icon = match o.get("icon") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if s.trim().is_empty() => None,
        Some(Value::String(s)) if s.trim().chars().count() <= 64 => Some(s.trim().to_string()),
        Some(_) => {
            return Err(invalid_type(
                "type.json 的 icon 要是一个词或 emoji（最多 64 个字符）",
            ));
        }
    };
    let entry = path_field(o.get("entry"), "entry")?.unwrap_or_else(|| artifacts::INDEX.into());
    let lower = entry.to_ascii_lowercase();
    if !lower.ends_with(".html") && !lower.ends_with(".htm") {
        return Err(invalid_type(format!(
            "type.json 的 entry「{entry}」要是 HTML 文件"
        )));
    }
    let content = match o.get("content") {
        Some(Value::Object(c)) => c,
        None | Some(Value::Null) => {
            return Err(invalid_type(
                "type.json 缺 content（至少要有 content.index：主内容文件）",
            ));
        }
        Some(_) => return Err(invalid_type("type.json 的 content 要是对象")),
    };
    let root = dir_field(content.get("root"), "content.root", "content/")?;
    let Some(index) = path_field(content.get("index"), "content.index")? else {
        return Err(invalid_type("type.json 缺 content.index（主内容文件）"));
    };
    if !index.starts_with(&root) {
        return Err(invalid_type(format!(
            "type.json 的 content.index「{index}」要在 content.root（{root}）下面"
        )));
    }
    let template = dir_field(content.get("template"), "content.template", "template/")?;
    let schema = path_field(content.get("schema"), "content.schema")?;
    if entry.starts_with(&root) {
        return Err(invalid_type(format!(
            "type.json 的 entry「{entry}」不能在 content.root（{root}）下面"
        )));
    }
    if root.starts_with(&template) || template.starts_with(&root) {
        return Err(invalid_type(
            "type.json 的 content.root 和 content.template 不能互相包含",
        ));
    }
    let capabilities = match o.get("capabilities") {
        None | Some(Value::Null) => json!({}),
        Some(c) => artifacts::normalize_capabilities(c)
            .map_err(|e| invalid_type(format!("type.json 的 capabilities 不对：{}", msg(&e))))?,
    };
    Ok(TypeMeta {
        id,
        version,
        name,
        description,
        icon,
        entry,
        content: TypeContent {
            root,
            index,
            template,
            schema,
        },
        capabilities,
        runtime,
    })
}

/// 校验过的类型包：元数据、文件（按路径排）、主内容的 schema。
#[derive(Debug)]
pub struct Parsed {
    pub meta: TypeMeta,
    pub files: Vec<(String, Vec<u8>)>,
    pub schema: Option<Value>,
}

/// 类型包里的文件 → 校验（M1 的限制、type.json、SKILL.md、entry、template、schema）。
pub fn parse_package(
    mut files: Vec<(String, Vec<u8>)>,
    lim: &Limits,
    max_file: usize,
) -> Result<Parsed> {
    if files.len() > lim.max_files {
        return Err(too_large(format!("一个类型最多 {} 个文件", lim.max_files)));
    }
    let mut total = 0u64;
    for (p, d) in &files {
        check_path(p).map_err(|e| invalid_type(format!("类型里的文件路径不对：{}", msg(&e))))?;
        if d.len() > max_file {
            return Err(too_large(format!(
                "文件 {p} 太大（单个文件最多 {} MB）",
                max_file >> 20
            )));
        }
        total += d.len() as u64;
    }
    if total > lim.max_total {
        return Err(too_large(format!(
            "一个类型的文件合计不能超过 {} MB",
            lim.max_total >> 20
        )));
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));
    if files.windows(2).any(|w| w[0].0 == w[1].0) {
        return Err(invalid_type("类型里有重复的文件"));
    }
    let get = |p: &str| {
        files
            .iter()
            .find(|(x, _)| x == p)
            .map(|(_, d)| d.as_slice())
    };
    let Some(raw) = get(TYPE_JSON) else {
        return Err(invalid_type("类型里没有 type.json"));
    };
    let meta = parse_meta(raw)?;
    match get(SKILL) {
        None => return Err(invalid_type("类型里没有 SKILL.md（给 agent 看的写作说明）")),
        Some(d) if std::str::from_utf8(d).is_err() => {
            return Err(invalid_type("SKILL.md 要是 UTF-8 文本"));
        }
        Some(_) => {}
    }
    if get(&meta.entry).is_none() {
        return Err(invalid_type(format!(
            "type.json 的 entry 指向的文件 {} 不存在",
            meta.entry
        )));
    }
    let root = &meta.content.root;
    let tpl = &meta.content.template;
    let mut template_index = None;
    let mut has_template = false;
    for (p, d) in &files {
        if p.starts_with(root.as_str()) {
            return Err(invalid_type(format!(
                "类型的文件 {p} 不能放在 content.root（{root}）下面：那是作品自己的文件（初始内容放进 {tpl}）"
            )));
        }
        if let Some(rel) = p.strip_prefix(tpl.as_str()) {
            has_template = true;
            if !rel.starts_with(root.as_str()) {
                return Err(invalid_type(format!(
                    "模板里的文件 {p} 要在 {tpl}{root} 下面（复制进作品后要在 content.root 里）"
                )));
            }
            if rel == meta.content.index {
                template_index = Some(d.as_slice());
            }
        }
    }
    if has_template && template_index.is_none() {
        return Err(invalid_type(format!(
            "模板里没有主内容文件 {tpl}{}",
            meta.content.index
        )));
    }
    let schema = match &meta.content.schema {
        None => None,
        Some(sp) => {
            let Some(d) = get(sp) else {
                return Err(invalid_type(format!(
                    "type.json 的 content.schema 指向的文件 {sp} 不存在"
                )));
            };
            let v: Value = serde_json::from_slice(d)
                .map_err(|e| invalid_type(format!("{sp} 不是合法的 JSON：{e}")))?;
            compile_schema(&v)
                .map_err(|e| invalid_type(format!("{sp} 不是能用的 JSON Schema：{e}")))?;
            if let Some(t) = template_index {
                check_content(&v, t, &meta.content.index).map_err(|e| {
                    invalid_type(format!(
                        "模板里的主内容文件不符合 {sp}：{}",
                        schema_errors_text(&e)
                    ))
                })?;
            }
            Some(v)
        }
    };
    Ok(Parsed {
        meta,
        files,
        schema,
    })
}

fn too_large(msg: String) -> Error {
    Error::coded(413, "too_large", msg, Value::Null)
}

fn schema_errors_text(e: &Error) -> String {
    match e {
        Error::Coded { message, extra, .. } => {
            let errs: Vec<String> = extra["errors"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .take(3)
                        .map(|x| {
                            format!(
                                "{} {}",
                                x["path"].as_str().unwrap_or(""),
                                x["message"].as_str().unwrap_or("")
                            )
                        })
                        .collect()
                })
                .unwrap_or_default();
            if errs.is_empty() {
                message.clone()
            } else {
                errs.join("; ")
            }
        }
        e => e.to_string(),
    }
}

// ---- JSON Schema（boon：纯 Rust，MIT / Apache-2.0）----

/// 不让 schema 去读外部的东西（`$ref` 到文件、网址）：标准的元 schema 是内置的，不经过这里。
struct NoLoader;

impl boon::UrlLoader for NoLoader {
    fn load(&self, url: &str) -> std::result::Result<Value, Box<dyn std::error::Error>> {
        Err(format!("不能引用外部的 schema：{url}").into())
    }
}

const SCHEMA_URL: &str = "https://types.open-agent-artifacts.invalid/schema.json";

fn compile_schema(
    schema: &Value,
) -> std::result::Result<(boon::Schemas, boon::SchemaIndex), String> {
    let mut c = boon::Compiler::new();
    c.use_loader(Box::new(NoLoader));
    c.add_resource(SCHEMA_URL, schema.clone())
        .map_err(|e| e.to_string())?;
    let mut schemas = boon::Schemas::new();
    let idx = c
        .compile(SCHEMA_URL, &mut schemas)
        .map_err(|e| e.to_string())?;
    Ok((schemas, idx))
}

fn leaves(e: &boon::ValidationError, out: &mut Vec<Value>) {
    if out.len() >= MAX_SCHEMA_ERRORS {
        return;
    }
    if e.causes.is_empty() {
        out.push(json!({
            "path": e.instance_location.to_string(),
            "message": e.kind.to_string(),
        }));
        return;
    }
    for c in &e.causes {
        leaves(c, out);
    }
}

/// 主内容文件按 schema 校验：不是 JSON 或不符合时 400 `invalid_content`（`error.errors` 是前 20 条 `{ path, message }`，
/// path 是 JSON Pointer）。
pub fn check_content(schema: &Value, data: &[u8], index: &str) -> Result<()> {
    let v: Value = serde_json::from_slice(data).map_err(|e| {
        invalid_content(
            format!("主内容文件 {index} 不是合法的 JSON：{e}"),
            vec![json!({ "path": "", "message": e.to_string() })],
        )
    })?;
    let (schemas, idx) = compile_schema(schema)
        .map_err(|e| Error::Internal(format!("类型的 schema 编译不过：{e}")))?;
    if let Err(e) = schemas.validate(&v, idx) {
        let mut errs = Vec::new();
        leaves(&e, &mut errs);
        let n = errs.len();
        return Err(invalid_content(
            format!("主内容文件 {index} 不符合类型的 schema（{n} 处，见 errors）"),
            errs,
        ));
    }
    Ok(())
}

// ---- 包 ----

/// 一个类型的一个版本。
pub struct TypePackage {
    pub meta: TypeMeta,
    /// 类型的文件（按路径排）
    pub files: Vec<ArtifactFile>,
    pub source: TypeSource,
}

/// 类型从哪来。
pub enum TypeSource {
    /// 内置（打进二进制的 types/、OAA_TYPES_DIR）：文件在内存里
    Builtin { data: HashMap<String, Bytes> },
    /// 工作区装的：文件在 blob 存储里
    Installed {
        workspace_id: String,
        created_by: Option<String>,
        created_at: i64,
    },
}

impl TypePackage {
    pub fn major(&self) -> i64 {
        self.meta.major()
    }

    pub fn builtin(&self) -> bool {
        matches!(self.source, TypeSource::Builtin { .. })
    }

    pub fn file(&self, path: &str) -> Option<&ArtifactFile> {
        self.files
            .binary_search_by(|f| f.path.as_str().cmp(path))
            .ok()
            .map(|i| &self.files[i])
    }

    /// 模板里的文件：(作品里的路径, 类型里的文件)。
    pub fn template(&self) -> Vec<(String, &ArtifactFile)> {
        let tpl = &self.meta.content.template;
        self.files
            .iter()
            .filter_map(|f| {
                f.path
                    .strip_prefix(tpl.as_str())
                    .map(|rel| (rel.to_string(), f))
            })
            .collect()
    }

    /// 内置类型：从文件建（校验同安装）。
    pub fn builtin_from(files: Vec<(String, Vec<u8>)>, lim: &Limits) -> Result<TypePackage> {
        let p = parse_package(files, lim, usize::MAX)?;
        let mut list = Vec::with_capacity(p.files.len());
        let mut data = HashMap::with_capacity(p.files.len());
        for (path, d) in p.files {
            list.push(ArtifactFile {
                size: d.len() as i64,
                mime: mime_for(&path),
                hash: crate::artifacts::sha256_hex(&d),
                path: path.clone(),
            });
            data.insert(path, Bytes::from(d));
        }
        Ok(TypePackage {
            meta: p.meta,
            files: list,
            source: TypeSource::Builtin { data },
        })
    }

    fn from_row(r: TypeRow) -> Option<TypePackage> {
        let meta: TypeMeta = match serde_json::from_value(r.meta) {
            Ok(m) => m,
            Err(e) => {
                tracing::warn!(id = %r.id, version = %r.version, "类型的元数据读不出来：{e}");
                return None;
            }
        };
        Some(TypePackage {
            meta,
            files: r.files,
            source: TypeSource::Installed {
                workspace_id: r.workspace_id,
                created_by: r.created_by,
                created_at: r.created_at,
            },
        })
    }
}

/// 一个目录里的文件（递归；跳过以 `.` 开头的文件和目录）→ (相对路径, 内容)。
pub fn read_dir_files(dir: &Path) -> std::io::Result<Vec<(String, Vec<u8>)>> {
    fn walk(base: &Path, dir: &Path, out: &mut Vec<(String, Vec<u8>)>) -> std::io::Result<()> {
        for e in std::fs::read_dir(dir)? {
            let e = e?;
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let p = e.path();
            if e.file_type()?.is_dir() {
                walk(base, &p, out)?;
            } else {
                let rel = p
                    .strip_prefix(base)
                    .unwrap_or(&p)
                    .to_string_lossy()
                    .replace('\\', "/");
                out.push((rel, std::fs::read(&p)?));
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out)?;
    Ok(out)
}

/// `OAA_TYPES_DIR`：下面每个子目录是一个类型。坏的记警告、跳过。
pub fn load_types_dir(root: &Path, lim: &Limits) -> Vec<TypePackage> {
    let mut out = Vec::new();
    let mut dirs: Vec<_> = match std::fs::read_dir(root) {
        Ok(rd) => rd
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
            .map(|e| e.path())
            .collect(),
        Err(e) => {
            tracing::warn!(dir = %root.display(), "读不了 OAA_TYPES_DIR：{e}");
            return out;
        }
    };
    dirs.sort();
    for d in dirs {
        let pkg = read_dir_files(&d)
            .map_err(|e| e.to_string())
            .and_then(|files| TypePackage::builtin_from(files, lim).map_err(|e| msg(&e)));
        match pkg {
            Ok(p) => out.push(p),
            Err(e) => tracing::warn!(dir = %d.display(), "跳过这个类型：{e}"),
        }
    }
    out
}

/// 内置类型（服务器启动时设好）。
#[derive(Default)]
pub struct Types {
    builtin: RwLock<Arc<BTreeMap<String, Arc<TypePackage>>>>,
}

impl Types {
    /// 换掉内置类型；同一个 id 后面的覆盖前面的（`OAA_TYPES_DIR` 放在打包的后面）。
    pub fn set_builtin(&self, list: Vec<Arc<TypePackage>>) {
        let mut m = BTreeMap::new();
        for p in list {
            m.insert(p.meta.id.clone(), p);
        }
        *self.builtin.write().unwrap() = Arc::new(m);
    }

    pub fn builtin(&self, id: &str) -> Option<Arc<TypePackage>> {
        self.builtin.read().unwrap().get(id).cloned()
    }

    pub fn builtins(&self) -> Vec<Arc<TypePackage>> {
        self.builtin.read().unwrap().values().cloned().collect()
    }
}

// ---- 视图 ----

/// 类型列表里的一项。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct TypeSummary {
    pub id: String,
    /// 最新版本（原生类型是 null）
    pub version: Option<String>,
    /// 装着的所有版本（新的在前；内置类型只有一个，原生类型是空的）
    pub versions: Vec<String>,
    pub name: I18nText,
    pub description: I18nText,
    pub icon: Option<String>,
    /// 原生类型（文档、数据库）：新建走它们自己的接口
    pub native: bool,
    /// 内置类型（随服务器带的，不能卸载）
    pub builtin: bool,
    /// 装最新版的人（内置、原生类型是 null）
    pub installed_by: Option<AuthorRef>,
    pub installed_at: Option<i64>,
}

/// 类型的详情。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct TypeDetail {
    #[serde(flatten)]
    pub summary: TypeSummary,
    /// 这个版本的 type.json（校验、补全过的；原生类型是 null）
    #[serde(rename = "type")]
    pub meta: Option<TypeMeta>,
    /// SKILL.md 原文（给 agent 看的写作说明）
    pub skill: String,
    /// 主内容文件的 JSON Schema（有的话）
    #[schema(value_type = Option<Object>)]
    pub schema: Option<Value>,
    /// 类型的文件
    pub files: Vec<ArtifactFile>,
}

/// 作品的类型（`ArtifactView.type`）。类型不可用（卸载了、没有作品的大版本）时 `ArtifactView.type` 是 null，
/// `type_id`、`type_major` 照旧有值。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct ArtifactTypeRef {
    pub id: String,
    /// 作品记的大版本里装着的最新版（内容服务用的就是它）
    pub version: String,
    /// 作品记的大版本号
    pub major: i64,
    pub name: I18nText,
    pub icon: Option<String>,
    /// 总是 false（原生类型的文档、数据库不是作品）
    pub native: bool,
    /// 作品自己的内容放在哪：`{ root, index, template, schema }`
    pub content: TypeContent,
    /// 页面入口（类型里的路径）
    pub entry: String,
}

fn native_summary(n: &(&str, &str, &str, &str, &str)) -> TypeSummary {
    TypeSummary {
        id: n.0.into(),
        version: None,
        versions: Vec::new(),
        name: I18nText::both(n.1, n.2),
        description: I18nText::both(n.3, n.4),
        icon: Some(n.0.into()),
        native: true,
        builtin: false,
        installed_by: None,
        installed_at: None,
    }
}

/// 内容服务按路径找到的东西。
pub enum Content {
    /// 作品自己的文件（内容在 blob 存储里）
    Own(ArtifactFile),
    /// 类型的文件
    Type {
        file: ArtifactFile,
        pkg: Arc<TypePackage>,
    },
    /// 类型不可用：入口给提示页
    Unavailable {
        id: String,
        major: i64,
    },
    NotFound,
}

/// 能力 = 类型的 + 作品自己声明的（同名的整个用作品的设置）。
pub fn merge_caps(type_caps: &Value, own: &Value) -> Value {
    let mut out = type_caps.as_object().cloned().unwrap_or_default();
    if let Some(o) = own.as_object() {
        for (k, v) in o {
            out.insert(k.clone(), v.clone());
        }
    }
    Value::Object(out)
}

/// 作品自己声明的能力不能多出类型的：400 `invalid_capabilities`（`error.capability`）。
pub fn check_own_caps(pkg: &TypePackage, own: &Value) -> Result<()> {
    for k in own.as_object().map(|o| o.keys()).into_iter().flatten() {
        if !declared(&pkg.meta.capabilities, k) {
            return Err(Error::coded(
                400,
                "invalid_capabilities",
                format!(
                    "类型 {} 没有声明 {k} 能力，从它建的作品也不能声明（作品只能改类型声明了的能力的设置）",
                    pkg.meta.id
                ),
                json!({ "capability": k }),
            ));
        }
    }
    Ok(())
}

/// 类型作品自己的文件要在 `content.root` 下：400 `path_reserved_by_type`。
pub fn check_own_path(pkg: &TypePackage, path: &str) -> Result<()> {
    if path.starts_with(&pkg.meta.content.root) {
        Ok(())
    } else {
        Err(path_reserved(path, &pkg.meta.content.root))
    }
}

impl Core {
    /// 工作区里的一个类型：给了 major 是这个大版本里最新的，否则是最新的。先找工作区装的，再找内置的。
    pub async fn find_type(
        &self,
        workspace_id: &str,
        id: &str,
        major: Option<i64>,
    ) -> Result<Option<Arc<TypePackage>>> {
        let rows = self.storage.type_versions(workspace_id, id).await?;
        if !rows.is_empty() {
            let best = rows
                .into_iter()
                .filter(|r| major.is_none_or(|m| r.major == m))
                .max_by(|a, b| cmp_versions(&a.version, &b.version));
            return Ok(best.and_then(TypePackage::from_row).map(Arc::new));
        }
        Ok(self
            .types
            .builtin(id)
            .filter(|p| major.is_none_or(|m| p.major() == m)))
    }

    /// 某个确定的版本（没给就是最新的）。
    async fn type_at(
        &self,
        workspace_id: &str,
        id: &str,
        version: Option<&str>,
    ) -> Result<Arc<TypePackage>> {
        let not_found = || match version {
            Some(v) => Error::NotFound(format!("类型 {id} 没有 {v} 版")),
            None => Error::NotFound(format!("类型 {id} 不存在")),
        };
        let Some(v) = version.map(str::trim).filter(|v| !v.is_empty()) else {
            return self
                .find_type(workspace_id, id, None)
                .await?
                .ok_or_else(not_found);
        };
        let rows = self.storage.type_versions(workspace_id, id).await?;
        if !rows.is_empty() {
            return rows
                .into_iter()
                .find(|r| r.version == v)
                .and_then(TypePackage::from_row)
                .map(Arc::new)
                .ok_or_else(not_found);
        }
        self.types
            .builtin(id)
            .filter(|p| p.meta.version == v)
            .ok_or_else(not_found)
    }

    /// 类型的一个文件的内容。
    pub async fn type_data(&self, pkg: &TypePackage, path: &str) -> Result<Option<Bytes>> {
        let Some(f) = pkg.file(path) else {
            return Ok(None);
        };
        match &pkg.source {
            TypeSource::Builtin { data } => Ok(data.get(path).cloned()),
            TypeSource::Installed { .. } => {
                Ok(Some(Bytes::from(self.media.read(&f.hash, None).await?)))
            }
        }
    }

    /// 主内容文件的 schema（类型有的话）。
    pub async fn type_schema(&self, pkg: &TypePackage) -> Result<Option<Value>> {
        let Some(sp) = &pkg.meta.content.schema else {
            return Ok(None);
        };
        let Some(d) = self.type_data(pkg, sp).await? else {
            return Ok(None);
        };
        Ok(serde_json::from_slice(&d).ok())
    }

    /// SKILL.md 原文。
    pub async fn type_skill(&self, pkg: &TypePackage) -> Result<String> {
        Ok(self
            .type_data(pkg, SKILL)
            .await?
            .map(|d| String::from_utf8_lossy(&d).into_owned())
            .unwrap_or_default())
    }

    async fn installed_by(&self, pkg: &TypePackage) -> (Option<AuthorRef>, Option<i64>) {
        match &pkg.source {
            TypeSource::Installed {
                created_by,
                created_at,
                ..
            } => {
                let by = match created_by {
                    Some(u) => Some(self.author_ref(&mut HashMap::new(), u).await),
                    None => None,
                };
                (by, Some(*created_at))
            }
            TypeSource::Builtin { .. } => (None, None),
        }
    }

    async fn summary_of(&self, pkg: &TypePackage, versions: Vec<String>) -> TypeSummary {
        let (installed_by, installed_at) = self.installed_by(pkg).await;
        TypeSummary {
            id: pkg.meta.id.clone(),
            version: Some(pkg.meta.version.clone()),
            versions,
            name: pkg.meta.name.clone(),
            description: pkg.meta.description.clone(),
            icon: pkg.meta.icon.clone(),
            native: false,
            builtin: pkg.builtin(),
            installed_by,
            installed_at,
        }
    }

    /// 某个类型装着的版本（新的在前）。
    async fn versions_of(&self, workspace_id: &str, id: &str) -> Result<Vec<String>> {
        let mut vs: Vec<String> = self
            .storage
            .type_versions(workspace_id, id)
            .await?
            .into_iter()
            .map(|r| r.version)
            .collect();
        if vs.is_empty()
            && let Some(b) = self.types.builtin(id)
        {
            vs.push(b.meta.version.clone());
        }
        vs.sort_by(|a, b| cmp_versions(b, a));
        Ok(vs)
    }

    /// 工作区能用的类型：内置 + 装的 + 原生，按英文名排。
    pub async fn list_types(
        &self,
        workspace_id: &str,
        who: &Principal,
    ) -> Result<Vec<TypeSummary>> {
        self.require(workspace_id, who, false).await?;
        let mut by_id: BTreeMap<String, Vec<TypeRow>> = BTreeMap::new();
        for r in self.storage.types(workspace_id).await? {
            by_id.entry(r.id.clone()).or_default().push(r);
        }
        let mut out = Vec::new();
        for (_, mut rows) in by_id {
            rows.sort_by(|a, b| cmp_versions(&b.version, &a.version));
            let versions = rows.iter().map(|r| r.version.clone()).collect();
            if let Some(pkg) = rows.into_iter().next().and_then(TypePackage::from_row) {
                out.push(self.summary_of(&pkg, versions).await);
            }
        }
        for b in self.types.builtins() {
            if out.iter().any(|s| s.id == b.meta.id) {
                continue;
            }
            out.push(self.summary_of(&b, vec![b.meta.version.clone()]).await);
        }
        out.extend(NATIVE.iter().map(native_summary));
        out.sort_by(|a, b| {
            a.name
                .en
                .to_lowercase()
                .cmp(&b.name.en.to_lowercase())
                .then_with(|| a.id.cmp(&b.id))
        });
        Ok(out)
    }

    /// 类型的详情：type.json、SKILL.md、schema、文件清单。原生类型给一段说明。
    pub async fn type_detail(
        &self,
        workspace_id: &str,
        who: &Principal,
        id: &str,
        version: Option<&str>,
    ) -> Result<TypeDetail> {
        self.require(workspace_id, who, false).await?;
        if let Some(n) = NATIVE.iter().find(|n| n.0 == id) {
            let lang = self.lang_of(&who.user_id).await;
            return Ok(TypeDetail {
                summary: native_summary(n),
                meta: None,
                skill: native_skill(id, lang),
                schema: None,
                files: Vec::new(),
            });
        }
        let pkg = self.type_at(workspace_id, id, version).await?;
        let versions = self.versions_of(workspace_id, id).await?;
        Ok(TypeDetail {
            summary: self.summary_of(&pkg, versions).await,
            skill: self.type_skill(&pkg).await?,
            schema: self.type_schema(&pkg).await?,
            meta: Some(pkg.meta.clone()),
            files: pkg.files.clone(),
        })
    }

    /// 类型的一个文件：(清单项, 内容)。
    pub async fn type_file(
        &self,
        workspace_id: &str,
        who: &Principal,
        id: &str,
        path: &str,
        version: Option<&str>,
    ) -> Result<(ArtifactFile, Bytes)> {
        self.require(workspace_id, who, false).await?;
        if is_native(id) {
            return Err(Error::NotFound(format!("类型 {id} 没有文件 {path}")));
        }
        let pkg = self.type_at(workspace_id, id, version).await?;
        let f = pkg
            .file(path)
            .cloned()
            .ok_or_else(|| Error::NotFound(format!("类型 {id} 没有文件 {path}")))?;
        let d = self
            .type_data(&pkg, path)
            .await?
            .ok_or_else(|| Error::NotFound(format!("类型 {id} 没有文件 {path}")))?;
        Ok((f, d))
    }

    /// 装一个类型（zip）。工作区管理员才行；同一 id、同一版本已装 409 `type_exists`；和内置类型重名也是 409 `type_exists`。
    pub async fn install_type(
        &self,
        workspace_id: &str,
        who: &Principal,
        zip: Vec<u8>,
    ) -> Result<TypeSummary> {
        let role = self.require(workspace_id, who, false).await?;
        self.require_types_admin(workspace_id, who, role).await?;
        let lim = self.artifacts.limits();
        let max = self.media.max_upload;
        let parsed = tokio::task::spawn_blocking(move || {
            let files = artifacts::unzip(&zip, &lim, max)?;
            parse_package(files, &lim, max)
        })
        .await
        .map_err(|e| Error::Internal(e.to_string()))??;
        let id = parsed.meta.id.clone();
        let version = parsed.meta.version.clone();
        if self.types.builtin(&id).is_some() {
            return Err(Error::coded(
                409,
                "type_exists",
                format!("{id} 是内置类型的名字，工作区装的类型不能和它重名"),
                json!({ "id": id, "builtin": true }),
            ));
        }
        let existing = self.storage.type_versions(workspace_id, &id).await?;
        if existing.iter().any(|r| r.version == version) {
            return Err(Error::coded(
                409,
                "type_exists",
                format!("类型 {id} 的 {version} 版已经装过了"),
                json!({ "id": id, "version": version }),
            ));
        }
        let mut files = Vec::with_capacity(parsed.files.len());
        let mut blobs = Vec::with_capacity(parsed.files.len());
        for (p, d) in parsed.files {
            let (f, b) = self.store_file(p, d).await?;
            files.push(f);
            blobs.push(b);
        }
        let major = parsed.meta.major();
        let meta =
            serde_json::to_value(&parsed.meta).map_err(|e| Error::Internal(e.to_string()))?;
        self.storage
            .put_type(
                TypeRow {
                    workspace_id: workspace_id.into(),
                    id: id.clone(),
                    version: version.clone(),
                    major,
                    meta,
                    files,
                    created_by: Some(who.user_id.clone()),
                    created_at: crate::ids::now_ms(),
                },
                blobs,
            )
            .await?;
        let pkg = self
            .find_type(workspace_id, &id, None)
            .await?
            .ok_or_else(|| Error::Internal("刚装的类型不见了".into()))?;
        self.audit(
            crate::audit::Entry::new(workspace_id, "type.installed")
                .by(who)
                .target("type", &id, None)
                .detail(json!({ "version": version })),
        );
        let versions = self.versions_of(workspace_id, &id).await?;
        Ok(self.summary_of(&pkg, versions).await)
    }

    /// 从网址装：复用出站请求的安全检查（不连内网地址，除非 `OAA_WEBHOOK_ALLOW_PRIVATE`），大小上限同作品。
    pub async fn install_type_url(
        &self,
        workspace_id: &str,
        who: &Principal,
        url: &str,
    ) -> Result<TypeSummary> {
        let role = self.require(workspace_id, who, false).await?;
        self.require_types_admin(workspace_id, who, role).await?;
        let max = self.artifacts.limits().max_total as usize + (1 << 20);
        let data = self.fetch_zip(url, max).await?;
        self.install_type(workspace_id, who, data).await
    }

    async fn fetch_zip(&self, url: &str, max: usize) -> Result<Vec<u8>> {
        let bad = |m: String| Error::BadRequest(m);
        let mut u = url::Url::parse(url.trim()).map_err(|e| bad(format!("网址不对：{e}")))?;
        let http = self.notes.http();
        for _ in 0..5 {
            if !matches!(u.scheme(), "http" | "https") {
                return Err(bad("只能从 http(s) 网址装".into()));
            }
            if !self.notes.cfg.allow_private {
                crate::ssrf::check_url(&u).map_err(|e| bad(format!("网址不允许：{e}")))?;
            }
            let mut res = http
                .get(u.clone())
                .timeout(std::time::Duration::from_secs(60))
                .send()
                .await
                .map_err(|e| Error::BadGateway(format!("下载类型失败：{e}")))?;
            if res.status().is_redirection() {
                let loc = res
                    .headers()
                    .get(reqwest::header::LOCATION)
                    .and_then(|v| v.to_str().ok())
                    .ok_or_else(|| Error::BadGateway("下载类型失败：跳转没有地址".into()))?;
                u = u
                    .join(loc)
                    .map_err(|e| Error::BadGateway(format!("下载类型失败：跳转的地址不对：{e}")))?;
                continue;
            }
            if !res.status().is_success() {
                return Err(Error::BadGateway(format!(
                    "下载类型失败：HTTP {}",
                    res.status().as_u16()
                )));
            }
            if res.content_length().is_some_and(|n| n as usize > max) {
                return Err(too_large(format!("类型太大（最多 {} MB）", max >> 20)));
            }
            let mut out = Vec::new();
            while let Some(chunk) = res
                .chunk()
                .await
                .map_err(|e| Error::BadGateway(format!("下载类型失败：{e}")))?
            {
                if out.len() + chunk.len() > max {
                    return Err(too_large(format!("类型太大（最多 {} MB）", max >> 20)));
                }
                out.extend_from_slice(&chunk);
            }
            return Ok(out);
        }
        Err(Error::BadGateway("下载类型失败：跳转太多次".into()))
    }

    /// 卸载：给了版本只卸这一版，否则全部。还有作品（不算回收站里的）在用要卸掉的大版本时 409 `type_in_use`（`error.count`）。
    /// 返回卸掉的版本。
    pub async fn uninstall_type(
        &self,
        workspace_id: &str,
        who: &Principal,
        id: &str,
        version: Option<&str>,
    ) -> Result<Vec<String>> {
        let role = self.require(workspace_id, who, false).await?;
        self.require_types_admin(workspace_id, who, role).await?;
        let version = version.map(str::trim).filter(|v| !v.is_empty());
        match self.storage.delete_types(workspace_id, id, version).await? {
            TypeDelete::Done { versions, blobs } => {
                for h in blobs {
                    let _ = self.media.blobs.delete(&h).await;
                }
                self.audit(
                    crate::audit::Entry::new(workspace_id, "type.uninstalled")
                        .by(who)
                        .target("type", id, None)
                        .detail(json!({ "versions": versions })),
                );
                Ok(versions)
            }
            TypeDelete::InUse(n) => Err(Error::coded(
                409,
                "type_in_use",
                format!(
                    "还有 {n} 个作品在用类型 {id} 的这个大版本，不能卸载（先删掉这些作品，或者先装一个同一大版本的新版）"
                ),
                json!({ "count": n }),
            )),
            TypeDelete::NotFound => {
                if is_native(id) || self.types.builtin(id).is_some() {
                    Err(Error::BadRequest(format!(
                        "{id} 是原生或内置类型，不能卸载"
                    )))
                } else {
                    Err(match version {
                        Some(v) => Error::NotFound(format!("类型 {id} 没有 {v} 版")),
                        None => Error::NotFound(format!("类型 {id} 不存在")),
                    })
                }
            }
        }
    }

    // ---- 作品 ----

    /// 作品的类型（自由作品、类型不可用都是 None）。
    pub async fn artifact_pkg(
        &self,
        workspace_id: &str,
        row: &ArtifactRow,
    ) -> Result<Option<Arc<TypePackage>>> {
        match (&row.type_id, row.type_major) {
            (Some(t), Some(m)) => self.find_type(workspace_id, t, Some(m)).await,
            _ => Ok(None),
        }
    }

    /// 类型作品必须找得到类型（写的时候要知道 content.root）：找不到 409 `type_unavailable`。
    pub(crate) async fn require_pkg(
        &self,
        workspace_id: &str,
        row: &ArtifactRow,
    ) -> Result<Option<Arc<TypePackage>>> {
        match (&row.type_id, row.type_major) {
            (Some(t), Some(m)) => match self.find_type(workspace_id, t, Some(m)).await? {
                Some(p) => Ok(Some(p)),
                None => Err(type_unavailable(t, m)),
            },
            _ => Ok(None),
        }
    }

    /// 作品（带上类型的能力，见 [`merge_caps`]）。作品在不在回收站不管。
    pub async fn artifact_row(&self, page: &Page) -> Result<Option<ArtifactRow>> {
        let Some(mut row) = self.storage.artifact(&page.id).await? else {
            return Ok(None);
        };
        if let Some(pkg) = self.artifact_pkg(&page.workspace_id, &row).await? {
            row.capabilities = merge_caps(&pkg.meta.capabilities, &row.capabilities);
        }
        Ok(Some(row))
    }

    /// `ArtifactView.type`。
    /// 类型不可用时是 None（`type_id` 有值、`type` 是 null）。
    pub(crate) fn type_ref(
        row: &ArtifactRow,
        pkg: Option<&TypePackage>,
    ) -> Option<ArtifactTypeRef> {
        let p = pkg?;
        Some(ArtifactTypeRef {
            id: row.type_id.clone()?,
            version: p.meta.version.clone(),
            major: row.type_major.unwrap_or_else(|| p.major()),
            name: p.meta.name.clone(),
            icon: p.meta.icon.clone(),
            native: false,
            content: p.meta.content.clone(),
            entry: p.meta.entry.clone(),
        })
    }

    /// 主内容文件按类型的 schema 校验（类型没有 schema 时什么都不做）。
    pub(crate) async fn check_index(
        &self,
        pkg: &TypePackage,
        files: &BTreeMap<String, ArtifactFile>,
    ) -> Result<()> {
        let Some(schema) = self.type_schema(pkg).await? else {
            return Ok(());
        };
        let index = pkg.meta.content.index.clone();
        let Some(f) = files.get(&index) else {
            return Ok(());
        };
        let data = self.media.read(&f.hash, None).await?;
        tokio::task::spawn_blocking(move || check_content(&schema, &data, &index))
            .await
            .map_err(|e| Error::Internal(e.to_string()))?
    }

    /// 内容服务：票据里的作品、版本和路径 → 从作品取还是从类型取。路径为空是入口。
    pub async fn resolve_content(
        &self,
        artifact_id: &str,
        seq: i64,
        path: &str,
    ) -> Result<Content> {
        let Some(row) = self.storage.artifact(artifact_id).await? else {
            return Ok(Content::NotFound);
        };
        let Some(ver) = self.storage.artifact_version(artifact_id, seq).await? else {
            return Ok(Content::NotFound);
        };
        let own = |p: &str| {
            ver.files
                .iter()
                .find(|f| f.path == p)
                .cloned()
                .map_or(Content::NotFound, Content::Own)
        };
        let (Some(t), Some(m)) = (row.type_id.clone(), row.type_major) else {
            let p = if path.is_empty() {
                artifacts::INDEX
            } else {
                path
            };
            return Ok(own(p));
        };
        let Some(page) = self.storage.page(artifact_id).await? else {
            return Ok(Content::NotFound);
        };
        let pkg = self.find_type(&page.workspace_id, &t, Some(m)).await?;
        let Some(pkg) = pkg else {
            // 作品自己的文件照样给；入口（和别的 HTML）给提示页
            if !path.is_empty() && ver.files.iter().any(|f| f.path == path) {
                return Ok(own(path));
            }
            let lower = path.to_ascii_lowercase();
            if path.is_empty() || lower.ends_with(".html") || lower.ends_with(".htm") {
                return Ok(Content::Unavailable { id: t, major: m });
            }
            return Ok(Content::NotFound);
        };
        let path = if path.is_empty() {
            pkg.meta.entry.as_str()
        } else {
            path
        };
        if path.starts_with(&pkg.meta.content.root) {
            return Ok(own(path));
        }
        Ok(match pkg.file(path).cloned() {
            Some(file) => Content::Type { file, pkg },
            None => Content::NotFound,
        })
    }

    /// 作品的入口路径（票据的 url 用）：类型作品是类型的 entry，别的是 index.html。
    pub(crate) async fn entry_of(&self, workspace_id: &str, row: &ArtifactRow) -> String {
        match self.artifact_pkg(workspace_id, row).await {
            Ok(Some(p)) => p.meta.entry.clone(),
            _ => artifacts::INDEX.into(),
        }
    }
}

/// 原生类型的说明（describe_type）。
fn native_skill(id: &str, lang: Lang) -> String {
    match (id, lang) {
        ("doc", Lang::Zh) => "# 文档（原生类型）\n\n\
富文本文档：多人实时编辑、评论。用 create_from_type(type: \"doc\", title, files: [{ path: \"content.md\", content: \"…Markdown…\" }]) 建，\
或者直接 create_page。之后用 read_page / edit_page 按块改。\n"
            .into(),
        ("doc", Lang::En) => "# Document (native type)\n\n\
Rich-text document with real-time co-editing and comments. Create one with create_from_type(type: \"doc\", title, files: [{ path: \"content.md\", content: \"…Markdown…\" }]) \
or create_page, then edit it block by block with read_page / edit_page.\n"
            .into(),
        (_, Lang::Zh) => "# 数据库（原生类型）\n\n\
表格：属性、视图、筛选、公式，每一行也是一个页面。用数据库的工具：db_create 建库，db_schema 改列，db_add 加行，db_update 改格子，db_query 查。\n"
            .into(),
        (_, Lang::En) => "# Database (native type)\n\n\
A table with properties, views, filters and formulas; every row is also a page. Use the database tools: db_create creates one, \
db_schema changes columns, db_add adds rows, db_update changes cells, db_query queries.\n"
            .into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        let v = |s: &str| Version::parse(s).unwrap();
        assert!(v("1.2.0") < v("1.10.0"));
        assert!(v("2.0.0-beta.1") < v("2.0.0"));
        assert!(v("2.0.0-alpha") < v("2.0.0-alpha.1"));
        assert!(v("2.0.0-alpha.2") < v("2.0.0-alpha.10"));
        assert!(v("2.0.0-1") < v("2.0.0-alpha"));
        assert_eq!(v("1.0.0+abc"), v("1.0.0"));
        for bad in [
            "",
            "1",
            "1.2",
            "1.2.3.4",
            "01.2.3",
            "1.2.3-",
            "1.2.3-a..b",
            "a.b.c",
            "1.2.3+",
        ] {
            assert!(Version::parse(bad).is_none(), "{bad}");
        }
        assert_eq!(cmp_versions("1.0.0", "x"), Ordering::Greater);
    }

    fn meta(v: Value) -> Result<TypeMeta> {
        parse_meta(v.to_string().as_bytes())
    }

    #[test]
    fn type_json() {
        let ok = json!({
            "id": "kanban", "version": "1.2.0", "name": { "zh": "看板" },
            "content": { "index": "content/board.json" }, "runtime": "1",
            "capabilities": ["content", "state"]
        });
        let m = meta(ok.clone()).unwrap();
        assert_eq!(m.name, I18nText::both("看板", "看板"));
        assert_eq!(m.entry, "index.html");
        assert_eq!(m.content.root, "content/");
        assert_eq!(m.content.template, "template/");
        assert_eq!(m.capabilities, json!({ "content": {}, "state": {} }));
        assert_eq!(m.major(), 1);
        let code = |v: Value| meta(v).unwrap_err().code();
        let with = |k: &str, x: Value| {
            let mut v = ok.clone();
            v[k] = x;
            v
        };
        assert_eq!(code(with("runtime", json!("2"))), "unsupported_runtime");
        assert_eq!(code(with("id", json!("Kanban"))), "invalid_type");
        assert_eq!(code(with("id", json!("doc"))), "invalid_type");
        assert_eq!(code(with("version", json!("1.2"))), "invalid_type");
        assert_eq!(code(with("name", json!(""))), "invalid_type");
        assert_eq!(code(with("entry", json!("app.js"))), "invalid_type");
        assert_eq!(
            code(with("content", json!({ "index": "board.json" }))),
            "invalid_type"
        );
        assert_eq!(
            code(with("capabilities", json!({ "nope": {} }))),
            "invalid_type"
        );
        let mut no_rt = ok.clone();
        no_rt.as_object_mut().unwrap().remove("runtime");
        assert_eq!(code(no_rt), "invalid_type");
    }

    #[test]
    fn package_and_schema() {
        let tj = json!({
            "id": "poll", "version": "1.0.0", "name": "Poll",
            "content": { "index": "content/poll.json", "schema": "schema.json" }, "runtime": "1"
        });
        let schema = json!({
            "type": "object", "required": ["question"],
            "properties": { "question": { "type": "string" }, "options": { "type": "array", "items": { "type": "string" } } }
        });
        let files = |extra: Vec<(&str, Vec<u8>)>| {
            let mut v: Vec<(String, Vec<u8>)> = vec![
                ("type.json".into(), tj.to_string().into_bytes()),
                ("SKILL.md".into(), b"# Poll".to_vec()),
                ("index.html".into(), b"<html></html>".to_vec()),
                ("schema.json".into(), schema.to_string().into_bytes()),
            ];
            v.extend(extra.into_iter().map(|(p, d)| (p.to_string(), d)));
            v
        };
        let lim = Limits::default();
        let p = parse_package(
            files(vec![(
                "template/content/poll.json",
                br#"{"question":"Lunch?"}"#.to_vec(),
            )]),
            &lim,
            1 << 20,
        )
        .unwrap();
        assert!(p.schema.is_some());
        // 模板不符合 schema
        let e = parse_package(
            files(vec![("template/content/poll.json", br#"{"q":1}"#.to_vec())]),
            &lim,
            1 << 20,
        )
        .unwrap_err();
        assert_eq!(e.code(), "invalid_type");
        // 模板没有主内容文件、类型文件放在 content/ 下
        for extra in [
            vec![("template/content/other.json", b"{}".to_vec())],
            vec![("content/x.js", b"1".to_vec())],
            vec![("template/x.json", b"{}".to_vec())],
        ] {
            assert_eq!(
                parse_package(files(extra), &lim, 1 << 20)
                    .unwrap_err()
                    .code(),
                "invalid_type"
            );
        }
        // 校验主内容：最多 20 条，带 JSON Pointer
        let e = check_content(&schema, br#"{"options":[1,2]}"#, "content/poll.json").unwrap_err();
        assert_eq!(e.code(), "invalid_content");
        let Error::Coded { extra, .. } = e else {
            unreachable!()
        };
        let errs = extra["errors"].as_array().unwrap();
        assert!(errs.len() >= 2 && errs.len() <= 20, "{errs:?}");
        assert!(errs.iter().any(|x| x["path"] == "/options/0"), "{errs:?}");
        assert!(check_content(&schema, b"not json", "x").is_err());
        // 不能引用外部的 schema
        assert!(compile_schema(&json!({ "$ref": "file:///etc/passwd" })).is_err());
        assert!(compile_schema(&json!({ "$ref": "https://example.com/s.json" })).is_err());
    }

    #[test]
    fn caps_merge() {
        let t = json!({ "content": {}, "state": { "rules": { "votes/": "own" } } });
        assert_eq!(merge_caps(&t, &json!({})), t);
        assert_eq!(
            merge_caps(&t, &json!({ "state": {} })),
            json!({ "content": {}, "state": {} })
        );
    }
}
