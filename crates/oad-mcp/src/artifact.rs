//! 作品相关的说明和给模型读的文字。
use crate::i18n::{agent_name, list_sep, tr};
use crate::render::{excerpt, fmt_time};
use oad_core::AuthorRef;
use oad_core::PrincipalKind;
use oad_core::artifact_db::{RowList, RowView};
use oad_core::artifacts::{ArtifactView, CAPABILITIES, StateEntry, VersionView, declared_names};
use oad_core::i18n::Lang;
use serde_json::Value;

const PAGES_ZH: &str = include_str!("guide/pages.zh.md");
const PAGES_EN: &str = include_str!("guide/pages.en.md");
const CAPS_ZH: &str = include_str!("guide/capabilities.zh.md");
const CAPS_EN: &str = include_str!("guide/capabilities.en.md");
const DOCS_ZH: &str = include_str!("guide/docs.zh.md");
const DOCS_EN: &str = include_str!("guide/docs.en.md");

/// read_artifact 一次最多给多少字符。
const READ_MAX_CHARS: usize = 60_000;

pub fn guide(lang: Lang, topic: &str) -> Option<&'static str> {
    Some(match (topic, lang) {
        ("pages", Lang::Zh) => PAGES_ZH,
        ("pages", Lang::En) => PAGES_EN,
        ("capabilities", Lang::Zh) => CAPS_ZH,
        ("capabilities", Lang::En) => CAPS_EN,
        ("docs", Lang::Zh) => DOCS_ZH,
        ("docs", Lang::En) => DOCS_EN,
        _ => return None,
    })
}

fn caps_doc(lang: Lang) -> &'static str {
    match lang {
        Lang::Zh => CAPS_ZH,
        Lang::En => CAPS_EN,
    }
}

/// 能力列表：能力说明文档开头的那几行 `- \`名字\`：…`。
pub fn capability_list(lang: Lang) -> String {
    let doc = caps_doc(lang);
    let head = doc.split("\n## ").next().unwrap_or(doc);
    let mut s = String::new();
    let mut in_item = false;
    for line in head.lines() {
        if line.starts_with("- `") {
            in_item = true;
        } else if !line.starts_with("  ") {
            in_item = false;
        }
        if in_item {
            s.push_str(line);
            s.push('\n');
        }
    }
    s.push('\n');
    s.push_str(&tr!(
        lang,
        "页面里用 `await oaa.use('名字')` 拿，先用 publish_artifact 的 capabilities 或 declare_capabilities 声明。某个能力的用法：describe_capabilities(capability: \"state\")。"
    ));
    s
}

/// 某个能力的用法（文档里 `## 名字` 那一节）。
pub fn capability_section(lang: Lang, name: &str) -> Option<String> {
    let doc = caps_doc(lang);
    let head = format!("## {name}\n");
    let at = doc.find(&head)?;
    let rest = &doc[at..];
    let end = rest[head.len()..]
        .find("\n## ")
        .map_or(rest.len(), |i| i + head.len());
    Some(rest[..end].trim_end().to_string())
}

pub fn known_capabilities() -> String {
    CAPABILITIES.join(", ")
}

fn size_text(lang: Lang, n: i64) -> String {
    if n < 1024 {
        tr!(lang, "{n} 字节", n = n)
    } else if n < 1024 * 1024 {
        format!("{:.1} KB", n as f64 / 1024.0)
    } else {
        format!("{:.1} MB", n as f64 / 1024.0 / 1024.0)
    }
}

fn caps_text(lang: Lang, caps: &Value) -> String {
    let names = declared_names(caps);
    if names.is_empty() {
        tr!(lang, "（没有声明）")
    } else {
        names.join(list_sep(lang))
    }
}

fn title_of(lang: Lang, t: &str) -> String {
    if t.trim().is_empty() {
        tr!(lang, "（无标题）")
    } else {
        t.to_string()
    }
}

fn author_text(lang: Lang, v: &VersionView) -> String {
    match &v.author {
        Some(a) if a.kind == PrincipalKind::Agent => agent_name(lang, &a.name),
        Some(a) => a.name.clone(),
        None => tr!(lang, "（不知道是谁）"),
    }
}

/// 类型作品：类型、版本、内容放在哪；自由作品是空的。
fn type_text(lang: Lang, a: &ArtifactView) -> String {
    match (&a.type_, &a.type_id) {
        (Some(t), _) => tr!(
            lang,
            "类型：{name}（{id} {version}）· 只能改 {root} 下的文件，主内容文件 {index}（describe_type 看格式）\n",
            name = t.name.get(lang),
            id = t.id,
            version = t.version,
            root = t.content.root,
            index = t.content.index
        ),
        // type_id 有值、type 是 null：类型不可用
        (None, Some(id)) => tr!(
            lang,
            "类型：{id}（{major}.x，不可用：没装或被卸载了；文件还在，能读，发新版本时用 type_major 换到装着的大版本）\n",
            id = id,
            major = a.type_major.unwrap_or(0)
        ),
        (None, None) => String::new(),
    }
}

/// 作品摘要：标题、编号、类型、最新版、能力、文件清单。
pub fn render_summary(lang: Lang, a: &ArtifactView) -> String {
    let mut s = tr!(
        lang,
        "# {title}\nartifact_id: {id} · 最新版 v{v} · 更新于 {time}\n网页：{url}\n能力：{caps}\n",
        title = title_of(lang, &a.title),
        id = a.id,
        v = a.live_version,
        time = fmt_time(a.updated_at),
        url = a.url,
        caps = caps_text(lang, &a.capabilities)
    );
    s.push_str(&type_text(lang, a));
    s.push_str(&render_files(lang, &a.version));
    s
}

fn render_files(lang: Lang, v: &VersionView) -> String {
    let files = v.files.as_deref().unwrap_or(&[]);
    let mut s = tr!(
        lang,
        "文件（{n} 个，共 {size}）：\n",
        n = files.len(),
        size = size_text(lang, v.size)
    );
    for f in files {
        s.push_str(&tr!(
            lang,
            "- {path}（{mime}，{size}）\n",
            path = f.path,
            mime = f.mime,
            size = size_text(lang, f.size)
        ));
    }
    s
}

/// 发布 / 改完之后。
pub fn render_published(lang: Lang, a: &ArtifactView, created: bool) -> String {
    let mut s = if created {
        tr!(
            lang,
            "已新建作品《{title}》，发布了 v{v}\n",
            title = title_of(lang, &a.title),
            v = a.live_version
        )
    } else {
        tr!(
            lang,
            "已发布 v{v}《{title}》\n",
            title = title_of(lang, &a.title),
            v = a.live_version
        )
    };
    s.push_str(&tr!(
        lang,
        "artifact_id: {id}\nversion: {v}\n网页：{url}\n能力：{caps}\n",
        id = a.id,
        v = a.live_version,
        url = a.url,
        caps = caps_text(lang, &a.capabilities)
    ));
    s.push_str(&type_text(lang, a));
    s.push_str(&render_files(lang, &a.version));
    s.push_str(&tr!(
        lang,
        "接着改用 base_version: {v}。",
        v = a.live_version
    ));
    s
}

/// 一个文件的一段（按行，从 1 数）。返回文字。
pub fn render_text_part(
    lang: Lang,
    path: &str,
    seq: i64,
    text: &str,
    offset: usize,
    limit: usize,
) -> String {
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    let total = lines.len();
    let from = offset.max(1);
    if total == 0 {
        return tr!(
            lang,
            "## {path}（v{v}）\n（空文件）\n",
            path = path,
            v = seq
        );
    }
    if from > total {
        return tr!(
            lang,
            "## {path}（v{v}，共 {total} 行）\noffset 超出了文件末尾。\n",
            path = path,
            v = seq,
            total = total
        );
    }
    let mut body = String::new();
    let mut to = from - 1;
    for l in lines.iter().skip(from - 1).take(limit.max(1)) {
        if !body.is_empty() && body.len() + l.len() > READ_MAX_CHARS {
            break;
        }
        body.push_str(l);
        to += 1;
    }
    let mut s = if from == 1 && to == total {
        tr!(
            lang,
            "## {path}（v{v}，共 {total} 行）\n",
            path = path,
            v = seq,
            total = total
        )
    } else {
        tr!(
            lang,
            "## {path}（v{v}，第 {from}–{to} 行，共 {total} 行）\n",
            path = path,
            v = seq,
            from = from,
            to = to,
            total = total
        )
    };
    s.push_str(&body);
    if !body.ends_with('\n') {
        s.push('\n');
    }
    if to < total {
        s.push_str(&tr!(
            lang,
            "（后面还有；接着读：offset: {next}）\n",
            next = to + 1
        ));
    }
    s
}

pub fn render_binary(lang: Lang, path: &str, seq: i64, mime: &str, size: i64) -> String {
    tr!(
        lang,
        "## {path}（v{v}）\n二进制文件（{mime}，{size}），不显示内容。\n",
        path = path,
        v = seq,
        mime = mime,
        size = size_text(lang, size)
    )
}

pub fn render_versions(lang: Lang, a: &ArtifactView, vs: &[VersionView]) -> String {
    let mut s = tr!(
        lang,
        "《{title}》的版本（共 {n} 个，最新 v{v}）：\n",
        title = title_of(lang, &a.title),
        n = vs.len(),
        v = a.live_version
    );
    for v in vs.iter().take(100) {
        s.push_str(&tr!(
            lang,
            "- v{v} · {time} · {who} · {n} 个文件，{size}",
            v = v.seq,
            time = fmt_time(v.created_at),
            who = author_text(lang, v),
            n = v.file_count,
            size = size_text(lang, v.size)
        ));
        if let Some(l) = v.label.as_deref().filter(|l| !l.is_empty()) {
            s.push_str(&format!(" · {l}"));
        }
        s.push('\n');
    }
    if vs.len() > 100 {
        s.push_str(&tr!(lang, "……还有更早的 {n} 个版本\n", n = vs.len() - 100));
    }
    s.push_str(&tr!(
        lang,
        "要回到某一版用 restore_version(page_id: \"{id}\", version: 版本号)；恢复也是发一个新版本。",
        id = a.id
    ));
    s
}

fn json_line(v: &Value, n: usize) -> String {
    excerpt(&v.to_string(), n)
}

/// 一条状态：建的人和最后写的人是同一个时只写一个（写入规则 own 按建的人判断）。
fn entry_line(lang: Lang, e: &StateEntry, n: usize) -> String {
    let same = match (&e.created_by, &e.updated_by) {
        (Some(c), Some(u)) => c.id == u.id,
        (None, _) => true,
        _ => false,
    };
    if same {
        return tr!(
            lang,
            "- {key} = {value}（rev {rev}，{who}，{time}）\n",
            key = e.key,
            value = json_line(&e.value, n),
            rev = e.rev,
            who = person(lang, e.updated_by.as_ref()),
            time = fmt_time(e.updated_at)
        );
    }
    tr!(
        lang,
        "- {key} = {value}（rev {rev}，{creator} 建的，{who} 最后改于 {time}）\n",
        key = e.key,
        value = json_line(&e.value, n),
        rev = e.rev,
        creator = person(lang, e.created_by.as_ref()),
        who = person(lang, e.updated_by.as_ref()),
        time = fmt_time(e.updated_at)
    )
}

pub fn render_state_list(lang: Lang, prefix: &str, es: &[StateEntry]) -> String {
    if es.is_empty() {
        return if prefix.is_empty() {
            tr!(lang, "共享状态是空的。")
        } else {
            tr!(lang, "前缀 {p} 下面没有状态。", p = prefix)
        };
    }
    let mut s = if prefix.is_empty() {
        tr!(lang, "共享状态（共 {n} 条）：\n", n = es.len())
    } else {
        tr!(
            lang,
            "共享状态（前缀 {p}，共 {n} 条）：\n",
            p = prefix,
            n = es.len()
        )
    };
    for e in es {
        s.push_str(&entry_line(lang, e, 300));
    }
    s
}

pub fn render_state_entry(lang: Lang, e: &StateEntry) -> String {
    entry_line(lang, e, 20_000)
}

fn person(lang: Lang, a: Option<&AuthorRef>) -> String {
    match a {
        Some(a) if a.kind == PrincipalKind::Agent => agent_name(lang, &a.name),
        Some(a) => a.name.clone(),
        None => tr!(lang, "（不知道是谁）"),
    }
}

fn row_line(lang: Lang, r: &RowView, n: usize) -> String {
    tr!(
        lang,
        "- {id} = {data}（rev {rev}，{who} 建于 {time}）\n",
        id = r.id,
        data = json_line(&r.data, n),
        rev = r.rev,
        who = person(lang, r.created_by.as_ref()),
        time = fmt_time(r.created_at)
    )
}

/// db 的一页行。
pub fn render_rows(lang: Lang, collection: &str, l: &RowList) -> String {
    if l.rows.is_empty() {
        return tr!(lang, "集合 {c} 里没有行。", c = collection);
    }
    let mut s = tr!(
        lang,
        "集合 {c}（这一页 {n} 行）：\n",
        c = collection,
        n = l.rows.len()
    );
    for r in &l.rows {
        s.push_str(&row_line(lang, r, 500));
    }
    if let Some(c) = &l.cursor {
        s.push_str(&tr!(lang, "还有下一页：cursor: {cursor}", cursor = c));
    }
    s
}

/// db 的一行（数据给全）。
pub fn render_row(lang: Lang, r: &RowView) -> String {
    let mut s = row_line(lang, r, 20_000);
    if r.updated_at != r.created_at {
        s.push_str(&tr!(
            lang,
            "最后由 {who} 改于 {time}\n",
            who = person(lang, r.updated_by.as_ref()),
            time = fmt_time(r.updated_at)
        ));
    }
    s
}

pub fn render_caps(lang: Lang, a: &ArtifactView) -> String {
    tr!(
        lang,
        "《{title}》现在声明的能力：{caps}",
        title = title_of(lang, &a.title),
        caps = caps_text(lang, &a.capabilities)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sections() {
        for lang in [Lang::Zh, Lang::En] {
            for c in CAPABILITIES {
                let s = capability_section(lang, c).unwrap();
                assert!(s.contains("```js"), "{c}");
                assert!(s.contains("```ts"), "{c}");
                assert!(!s.contains("\n## "), "{c}");
            }
            let l = capability_list(lang);
            for c in CAPABILITIES {
                assert!(l.contains(&format!("`{c}`")), "{c}");
            }
            assert!(capability_section(lang, "nope").is_none());
        }
    }

    #[test]
    fn text_parts() {
        let t = "a\nb\nc\n";
        let s = render_text_part(Lang::Zh, "x", 1, t, 1, 2);
        assert!(s.contains("a\nb\n") && s.contains("offset: 3"));
        let s = render_text_part(Lang::Zh, "x", 1, t, 3, 2);
        assert!(s.contains("c\n") && !s.contains("offset:"));
    }
}
