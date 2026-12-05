//! 修订建议和占位块：名字、接受 / 拒绝、只看原文（导出、搜索、摘要用）、列出建议。
//!
//! - 行内：插入的字带 [`INSERT`] 标记，删除的字还在、带 [`DELETE`] 标记；同一个字可以两个都有
//!   （别人建议插入的字，又被建议删掉）。
//! - 整块：块的属性 [`SUGGESTION`] = `{ id, kind: "insert" | "delete", author, created_at }`。
//! - 一次改动产生的建议共用一个 `id`，接受、拒绝按 `id` 整组处理。
//! - 接受：去掉插入的标记、删掉标了删除的字和块；拒绝反过来。
use crate::node::{Mark, Node, merge_texts};
use serde_json::Value;

/// 插入的字。
pub const INSERT: &str = "suggestInsert";
/// 删除的字（还在，划掉显示）。
pub const DELETE: &str = "suggestDelete";
/// 整块建议的属性名。
pub const SUGGESTION: &str = "suggestion";
/// 占位块。
pub const PENDING: &str = "pending";

/// 是不是建议的标记。
pub fn is_mark(ty: &str) -> bool {
    ty == INSERT || ty == DELETE
}

/// 标记的建议编号。
pub fn mark_id(m: &Mark) -> Option<&str> {
    if is_mark(&m.ty) {
        m.attr_str("id")
    } else {
        None
    }
}

/// 块的整块建议：(编号, 种类)。
pub fn block_suggestion(n: &Node) -> Option<(&str, &str)> {
    let s = n.attrs.get(SUGGESTION)?;
    Some((s.get("id")?.as_str()?, s.get("kind")?.as_str()?))
}

/// 只留编号（Markdown 里只有编号；比较 Markdown 来回的结果时用）。
pub fn id_only(m: &Mark) -> Mark {
    let mut x = Mark::new(&m.ty);
    if let Some(id) = m.attrs.get("id") {
        x.attrs.insert("id".into(), id.clone());
    }
    x
}

/// 有没有建议（行内或整块）。
pub fn has_suggestions(n: &Node) -> bool {
    n.attrs.contains_key(SUGGESTION)
        || n.marks.iter().any(|m| is_mark(&m.ty))
        || n.content.iter().any(has_suggestions)
}

/// 有没有占位块。
pub fn has_pending(n: &Node) -> bool {
    n.ty == PENDING || n.content.iter().any(has_pending)
}

/// 只看原文：全部建议按拒绝处理（去掉插入的字和块，删除标记下的字照常保留），跳过占位块。
/// 导出、搜索索引、页面摘要用这个。
pub fn original(doc: &Node) -> Node {
    if !has_suggestions(doc) && !has_pending(doc) {
        return doc.clone();
    }
    let mut d = doc.clone();
    d.content = apply_nodes(&doc.content, &|_| true, false, true);
    d
}

/// 接受（`accept`）或拒绝 `pick` 选中的那些编号的建议。
pub fn apply(doc: &Node, pick: &dyn Fn(&str) -> bool, accept: bool) -> Node {
    let mut d = doc.clone();
    d.content = apply_nodes(&doc.content, pick, accept, false);
    d
}

fn is_list(ty: &str) -> bool {
    matches!(ty, "bulletList" | "orderedList" | "taskList")
}

/// 去掉子块后空了要补一段的容器。
fn needs_block(ty: &str) -> bool {
    matches!(
        ty,
        "listItem"
            | "taskItem"
            | "blockquote"
            | "callout"
            | "detailsContent"
            | "tableCell"
            | "tableHeader"
    )
}

fn apply_nodes(
    nodes: &[Node],
    pick: &dyn Fn(&str) -> bool,
    accept: bool,
    drop_pending: bool,
) -> Vec<Node> {
    let mut out = Vec::with_capacity(nodes.len());
    let mut texts = false;
    for n in nodes {
        if drop_pending && n.ty == PENDING {
            continue;
        }
        if n.is_text() {
            let ins = n
                .marks
                .iter()
                .any(|m| m.ty == INSERT && mark_id(m).is_some_and(pick));
            let del = n
                .marks
                .iter()
                .any(|m| m.ty == DELETE && mark_id(m).is_some_and(pick));
            if (ins && !accept) || (del && accept) {
                continue;
            }
            let mut t = n.clone();
            t.marks
                .retain(|m| !(is_mark(&m.ty) && mark_id(m).is_some_and(pick)));
            texts = true;
            out.push(t);
            continue;
        }
        let mut m = Node {
            ty: n.ty.clone(),
            attrs: n.attrs.clone(),
            content: Vec::new(),
            text: n.text.clone(),
            marks: n.marks.clone(),
        };
        if let Some((id, kind)) = block_suggestion(n)
            && pick(id)
        {
            // 接受插入、拒绝删除：块留下；反过来块去掉
            if (kind == "insert") != accept {
                continue;
            }
            m.attrs.remove(SUGGESTION);
        }
        if !n.content.is_empty() {
            m.content = apply_nodes(&n.content, pick, accept, drop_pending);
            if m.content.is_empty() {
                if is_list(&n.ty) {
                    continue;
                }
                if needs_block(&n.ty) {
                    m.content.push(Node::new("paragraph"));
                }
            }
        }
        out.push(m);
    }
    if texts { merge_texts(out) } else { out }
}

/// 一组建议（同一个编号）。
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct Group {
    pub id: String,
    /// `{ id, name, kind }`
    pub author: Value,
    /// 毫秒时间戳
    pub created_at: i64,
    /// 插入的字（最多 200 字；不连着的几处之间用 “ … ” 隔开）
    pub inserted: String,
    /// 删除的字（同上）
    pub deleted: String,
    /// 涉及的顶层块编号（按文档顺序）
    pub blocks: Vec<String>,
}

const SUMMARY_MAX: usize = 200;

/// 文档里的建议，按第一次出现的位置排。
pub fn groups(doc: &Node) -> Vec<Group> {
    let mut out: Vec<Group> = Vec::new();
    // 上一段文字属于哪组的插入 / 删除（连着的拼在一起，不连着的用 … 隔开）
    let mut last: Option<(String, bool)> = None;
    for top in &doc.content {
        let top_id = top.attr_str("id").unwrap_or("").to_string();
        walk(top, &top_id, &mut out, &mut last);
        last = None;
    }
    for g in &mut out {
        g.inserted = cut(&g.inserted);
        g.deleted = cut(&g.deleted);
    }
    out
}

fn cut(s: &str) -> String {
    s.chars().take(SUMMARY_MAX).collect()
}

fn group<'a>(out: &'a mut Vec<Group>, id: &str, meta: &Value) -> &'a mut Group {
    let i = match out.iter().position(|g| g.id == id) {
        Some(i) => i,
        None => {
            out.push(Group {
                id: id.to_string(),
                author: meta.get("author").cloned().unwrap_or(Value::Null),
                created_at: meta.get("created_at").and_then(Value::as_i64).unwrap_or(0),
                inserted: String::new(),
                deleted: String::new(),
                blocks: Vec::new(),
            });
            out.len() - 1
        }
    };
    &mut out[i]
}

fn add_text(g: &mut Group, insert: bool, text: &str, joined: bool) {
    let s = if insert {
        &mut g.inserted
    } else {
        &mut g.deleted
    };
    if s.chars().count() > SUMMARY_MAX {
        return;
    }
    if !joined && !s.is_empty() {
        s.push_str(" … ");
    }
    s.push_str(text);
}

fn add_block(g: &mut Group, top: &str) {
    if !top.is_empty() && !g.blocks.iter().any(|b| b == top) {
        g.blocks.push(top.to_string());
    }
}

fn walk(n: &Node, top: &str, out: &mut Vec<Group>, last: &mut Option<(String, bool)>) {
    if let Some(s) = n.attrs.get(SUGGESTION)
        && let Some((id, kind)) = block_suggestion(n)
    {
        let g = group(out, id, s);
        add_block(g, top);
        add_text(g, kind == "insert", &n.plain_text(), false);
        *last = None;
    }
    if n.is_text() {
        let mut here = None;
        for m in n.marks.iter().filter(|m| is_mark(&m.ty)) {
            let Some(id) = mark_id(m) else { continue };
            let insert = m.ty == INSERT;
            let joined = last.as_ref() == Some(&(id.to_string(), insert));
            let meta = Value::Object(m.attrs.clone());
            let g = group(out, id, &meta);
            add_block(g, top);
            add_text(g, insert, n.text.as_deref().unwrap_or(""), joined);
            here = Some((id.to_string(), insert));
        }
        *last = here;
        return;
    }
    if !n.content.is_empty() {
        *last = None;
    }
    for c in &n.content {
        walk(c, top, out, last);
    }
    if !n.content.is_empty() {
        *last = None;
    }
}
