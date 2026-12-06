//! 修订建议和占位块的写入规则（只处理节点树，不碰 Y 文档）。
//!
//! - [`resolve`]：普通模式的输入。带页面里已有编号、字也对得上的建议还原成页面里的样子（作者、时间从页面取，
//!   不能借此伪造作者）；编号对得上但字不一样的去掉标记（当普通文字）；没写编号或页面里没有这个编号的写回字面
//!   （CriticMarkup 原文）。占位块：页面里有同样说明的沿用作者和时间，别的作者是写的人。
//! - [`replace`] / [`insert`] / [`delete`] / [`rewrite`]：建议模式。先把输入整理成“想要的正文”（已有的建议照旧、
//!   没编号的 `{++…++}` 当新插入、没编号的 `{--…--}` 当新删除），再和旧的比：能对上的块按词比较、生成行内的
//!   插入删除；对不上的旧块整块标删除、新块整块标插入。新建议共用一个编号。
use oad_markdown::node::{is_inline_atom, merge_texts, sort_marks};
use oad_markdown::suggest::{self as ms, DELETE, INSERT, PENDING, SUGGESTION};
use oad_markdown::{Mark, Node};
use serde_json::{Map, Value, json};
use similar::{Algorithm, DiffOp, capture_diff_slices};
use std::collections::{HashMap, HashSet};

/// 新建议的编号：`s` + 8 位字母数字。
pub fn new_suggestion_id() -> String {
    format!("s{}", crate::ids::new_id())
}

/// 谁、什么时候（新建议、新占位块用）。`author` 是 `{ id, name, kind }`，`at` 是毫秒时间戳。
#[derive(Clone, Debug, PartialEq)]
pub struct Stamp {
    pub author: Value,
    pub at: i64,
}

/// 一次建议模式的改动：编号和写的人。
#[derive(Clone, Debug, PartialEq)]
pub struct New {
    pub id: String,
    pub stamp: Stamp,
}

impl New {
    fn meta(&self) -> Map<String, Value> {
        let mut m = Map::new();
        m.insert("id".into(), self.id.clone().into());
        m.insert("author".into(), self.stamp.author.clone());
        m.insert("created_at".into(), self.stamp.at.into());
        m
    }
    fn mark(&self, ty: &str) -> Mark {
        Mark {
            ty: ty.into(),
            attrs: self.meta(),
        }
    }
    fn block(&self, kind: &str) -> Value {
        let mut m = self.meta();
        m.insert("kind".into(), kind.into());
        Value::Object(m)
    }
}

/// 页面里已有的建议和占位块（对照输入用）。
#[derive(Clone, Debug, Default)]
pub struct Known {
    /// 编号 → (作者, 时间)
    meta: HashMap<String, (Value, i64)>,
    /// (编号, 标记) → 这个标记下连着的几段字
    runs: HashMap<(String, String), Vec<String>>,
    /// (编号, 种类, 块类型, 块的字)
    blocks: HashSet<(String, String, String, String)>,
    /// 占位块的说明 → (作者, 时间)
    pending: HashMap<String, (Value, i64)>,
}

fn meta_of(m: &Map<String, Value>) -> (Value, i64) {
    (
        m.get("author").cloned().unwrap_or(Value::Null),
        m.get("created_at").and_then(Value::as_i64).unwrap_or(0),
    )
}

impl Known {
    pub fn of(page: &Node) -> Known {
        let mut k = Known::default();
        k.walk(page);
        k
    }

    /// 页面里有没有这个编号的建议。
    pub fn has(&self, id: &str) -> bool {
        self.meta.contains_key(id)
    }

    fn walk(&mut self, n: &Node) {
        if let Some(Value::Object(s)) = n.attrs.get(SUGGESTION)
            && let Some((id, kind)) = ms::block_suggestion(n)
        {
            self.meta.entry(id.into()).or_insert_with(|| meta_of(s));
            self.blocks
                .insert((id.into(), kind.into(), n.ty.clone(), n.plain_text()));
        }
        if n.ty == PENDING {
            let intent = n.attr_str("intent").unwrap_or("").to_string();
            self.pending
                .entry(intent)
                .or_insert_with(|| meta_of(&n.attrs));
        }
        // 行内：同一个标记连着的字拼成一段
        let mut open: HashMap<(String, String), String> = HashMap::new();
        for c in &n.content {
            let here: Vec<(String, String)> = c
                .marks
                .iter()
                .filter_map(|m| {
                    let id = ms::mark_id(m)?;
                    self.meta
                        .entry(id.into())
                        .or_insert_with(|| meta_of(&m.attrs));
                    Some((id.to_string(), m.ty.clone()))
                })
                .collect();
            let ended: Vec<_> = open.keys().filter(|k| !here.contains(k)).cloned().collect();
            for k in ended {
                let s = open.remove(&k).unwrap();
                self.runs.entry(k).or_default().push(s);
            }
            for k in here {
                open.entry(k)
                    .or_default()
                    .push_str(c.text.as_deref().unwrap_or(""));
            }
        }
        for (k, s) in open {
            self.runs.entry(k).or_default().push(s);
        }
        for c in &n.content {
            if !c.is_text() {
                self.walk(c);
            }
        }
    }

    /// 输入里的这个行内标记和页面里的对得上：返回带作者、时间的标记。
    fn mark(&self, m: &Mark, text: &str) -> Option<Mark> {
        let id = ms::mark_id(m)?;
        let (author, at) = self.meta.get(id)?;
        let runs = self.runs.get(&(id.to_string(), m.ty.clone()))?;
        if !runs.iter().any(|r| r.contains(text)) {
            return None;
        }
        Some(
            Mark::new(&m.ty)
                .with("id", id)
                .with("author", author.clone())
                .with("created_at", *at),
        )
    }

    /// 输入里这一块的整块建议和页面里的对得上：返回带作者、时间的属性。
    fn block(&self, n: &Node) -> Option<Value> {
        let (id, kind) = ms::block_suggestion(n)?;
        let (author, at) = self.meta.get(id)?;
        let key = (id.into(), kind.into(), n.ty.clone(), n.plain_text());
        if !self.blocks.contains(&key) {
            return None;
        }
        Some(json!({ "id": id, "kind": kind, "author": author, "created_at": at }))
    }

    fn pending(&self, intent: &str, me: &Stamp) -> (Value, i64) {
        self.pending
            .get(intent)
            .cloned()
            .unwrap_or_else(|| (me.author.clone(), me.at))
    }
}

/// 输入里有没有要对照页面的东西（建议、占位块）；没有就不用读整页。
pub fn needs_resolving(nodes: &[Node]) -> bool {
    nodes
        .iter()
        .any(|n| ms::has_suggestions(n) || ms::has_pending(n))
}

/// 占位块补上作者、时间（页面里有同样说明的沿用）。
fn stamp_pending(n: &mut Node, known: &Known, me: &Stamp) {
    if n.ty == PENDING {
        let intent = n.attr_str("intent").unwrap_or("").to_string();
        let (author, at) = known.pending(&intent, me);
        n.attrs.insert("intent".into(), intent.into());
        n.attrs.insert("author".into(), author);
        n.attrs.insert("created_at".into(), at.into());
    }
}

// ---------- 普通模式 ----------

/// 普通模式的输入：见模块说明。
pub fn resolve(nodes: Vec<Node>, known: &Known, me: &Stamp) -> Vec<Node> {
    if !needs_resolving(&nodes) {
        return nodes;
    }
    resolve_list(nodes, known, me, "doc")
}

fn literal_marker(s: &Value) -> Node {
    let kind = s.get("kind").and_then(Value::as_str).unwrap_or("insert");
    let text = match s.get("id").and_then(Value::as_str) {
        Some(id) => format!("<?suggest {kind} s:{id}?>"),
        None => format!("<?suggest {kind}?>"),
    };
    Node::new("paragraph").children(vec![Node::text(text, vec![])])
}

fn resolve_list(nodes: Vec<Node>, known: &Known, me: &Stamp, parent: &str) -> Vec<Node> {
    if nodes.iter().any(|n| n.is_text() || is_inline_atom(&n.ty)) {
        return resolve_inline(nodes, known);
    }
    let mut out = Vec::with_capacity(nodes.len());
    for mut n in nodes {
        stamp_pending(&mut n, known, me);
        let mut literal = None;
        if let Some(s) = n.attrs.get(SUGGESTION).cloned() {
            match known.block(&n) {
                Some(v) => {
                    n.attrs.insert(SUGGESTION.into(), v);
                }
                None => {
                    n.attrs.remove(SUGGESTION);
                    // 编号对得上（字不一样）：去掉；没有编号、页面里没有：写回字面
                    let id = s.get("id").and_then(Value::as_str);
                    if !id.is_some_and(|id| known.has(id)) {
                        literal = Some(literal_marker(&s));
                    }
                }
            }
        }
        let ty = n.ty.clone();
        n.content = resolve_list(std::mem::take(&mut n.content), known, me, &ty);
        match literal {
            // 列表项：写在这一项最后（和 Markdown 里一样）；表格里写不了，只去掉
            Some(l) if matches!(ty.as_str(), "listItem" | "taskItem") => {
                n.content.push(l);
                out.push(n);
            }
            Some(_) if matches!(parent, "table" | "tableRow") => out.push(n),
            Some(l) if !matches!(ty.as_str(), "tableRow" | "tableCell" | "tableHeader") => {
                out.push(l);
                out.push(n);
            }
            _ => out.push(n),
        }
    }
    out
}

/// 行内：认得的标记补上作者、时间；不认得的写回字面。
fn resolve_inline(nodes: Vec<Node>, known: &Known) -> Vec<Node> {
    // 每个节点上要写回字面的标记：(种类, 编号)
    let mut lit: Vec<Vec<(String, Option<String>)>> = Vec::with_capacity(nodes.len());
    let mut nodes = nodes;
    for n in &mut nodes {
        let text = n.text.clone().unwrap_or_default();
        let mut l = Vec::new();
        let mut marks = Vec::with_capacity(n.marks.len());
        for m in std::mem::take(&mut n.marks) {
            if !ms::is_mark(&m.ty) {
                marks.push(m);
                continue;
            }
            if !n.is_text() {
                continue;
            }
            match known.mark(&m, &text) {
                Some(k) => marks.push(k),
                None => {
                    let id = m.attr_str("id").map(str::to_string);
                    if !id.as_deref().is_some_and(|i| known.has(i)) {
                        l.push((m.ty.clone(), id));
                    }
                }
            }
        }
        sort_marks(&mut marks);
        n.marks = marks;
        lit.push(l);
    }
    if lit.iter().all(Vec::is_empty) {
        return merge_texts(nodes);
    }
    // 连着的同一个标记写一对记号
    let mut out = Vec::with_capacity(nodes.len() + 4);
    for (i, n) in nodes.into_iter().enumerate() {
        for k in &lit[i] {
            if i == 0 || !lit[i - 1].contains(k) {
                let open = if k.0 == INSERT { "{++" } else { "{--" };
                out.push(Node::text(open, vec![]));
            }
        }
        out.push(n);
        for k in lit[i].iter().rev() {
            if !lit.get(i + 1).is_some_and(|x| x.contains(k)) {
                let mut close = if k.0 == INSERT { "++}" } else { "--}" }.to_string();
                if let Some(id) = &k.1 {
                    close.push_str(&format!("[^s:{id}]"));
                }
                out.push(Node::text(close, vec![]));
            }
        }
    }
    merge_texts(out)
}

// ---------- 建议模式 ----------

/// 建议模式出错（比如块上已经有别人的整块建议）。
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
#[error("{0}")]
pub struct Conflict(pub String);

type R<T> = std::result::Result<T, Conflict>;

/// 输入整理成“想要的正文”：已有的建议照旧（和旧的比时按字对上，切词的边界也一样）；新的插入去掉标记留字；
/// 新的删除（没编号或编号不认识的 `{--…--}`、整块删除）直接去掉。
fn desired(nodes: Vec<Node>, known: &Known, me: &Stamp) -> Vec<Node> {
    let mut out = Vec::with_capacity(nodes.len());
    for mut n in nodes {
        if n.is_text() {
            let text = n.text.clone().unwrap_or_default();
            let mut drop = false;
            let mut marks = Vec::with_capacity(n.marks.len());
            for m in std::mem::take(&mut n.marks) {
                if !ms::is_mark(&m.ty) {
                    marks.push(m);
                    continue;
                }
                match known.mark(&m, &text) {
                    Some(k) => marks.push(k),
                    None => drop |= m.ty == DELETE,
                }
            }
            if drop {
                continue;
            }
            sort_marks(&mut marks);
            n.marks = marks;
            out.push(n);
            continue;
        }
        n.marks.retain(|m| !ms::is_mark(&m.ty));
        stamp_pending(&mut n, known, me);
        if n.attrs.contains_key(SUGGESTION) {
            let delete = ms::block_suggestion(&n).is_some_and(|(_, k)| k == "delete")
                || n.attrs[SUGGESTION].get("kind").and_then(Value::as_str) == Some("delete");
            if delete && known.block(&n).is_none() {
                continue;
            }
            n.attrs.remove(SUGGESTION);
        }
        n.content = desired(std::mem::take(&mut n.content), known, me);
        out.push(n);
    }
    merge_texts(out)
}

/// 新块：去掉里面的建议，整块标插入。
fn mark_insert(mut n: Node, s: &New) -> Node {
    fn strip(n: &mut Node) {
        n.marks.retain(|m| !ms::is_mark(&m.ty));
        n.attrs.remove(SUGGESTION);
        for c in &mut n.content {
            strip(c);
        }
    }
    strip(&mut n);
    n.attrs.insert(SUGGESTION.into(), s.block("insert"));
    n
}

/// 旧块整块标删除；已经标了删除的不动，已经是别的整块建议的报错。
fn mark_delete(o: &Node, s: &New) -> R<Node> {
    if let Some(v) = o.attrs.get(SUGGESTION) {
        if v.get("kind").and_then(Value::as_str) == Some("delete") {
            return Ok(o.clone());
        }
        let id = v.get("id").and_then(Value::as_str).unwrap_or("");
        return Err(Conflict(format!(
            "块 {} 上有没处理的整块建议 {id}，先接受或拒绝它",
            o.attr_str("id").unwrap_or("?")
        )));
    }
    let mut n = o.clone();
    n.attrs.insert(SUGGESTION.into(), s.block("delete"));
    Ok(n)
}

/// 建议模式的 `replace`：旧块 `old` 换成 `new`。
pub fn replace(old: &Node, new: Vec<Node>, known: &Known, s: &New) -> R<Vec<Node>> {
    let new = desired(new, known, &s.stamp);
    blocks_diff(std::slice::from_ref(old), &new, s)
}

/// 建议模式的插入：每块整块标插入。
pub fn insert(new: Vec<Node>, known: &Known, s: &New) -> Vec<Node> {
    desired(new, known, &s.stamp)
        .into_iter()
        .map(|n| mark_insert(n, s))
        .collect()
}

/// 建议模式的删除：整块标删除（块还在）。
pub fn delete(old: &Node, s: &New) -> R<Node> {
    mark_delete(old, s)
}

/// 建议模式的整页重写：顶层块对齐以后逐块比较。返回新的整页。
pub fn rewrite(old: &Node, new: &Node, known: &Known, s: &New) -> R<Node> {
    let want = desired(new.content.clone(), known, &s.stamp);
    let mut d = old.clone();
    d.content = blocks_diff(&old.content, &want, s)?;
    Ok(d)
}

/// 比较用的属性（去掉编号、整块建议、占位块的作者和时间）。
fn attrs_key(n: &Node) -> Map<String, Value> {
    let mut a = n.attrs.clone();
    a.remove("id");
    a.remove(SUGGESTION);
    if n.ty == PENDING {
        a.remove("author");
        a.remove("created_at");
    }
    a
}

fn block_key(n: &Node) -> (String, String) {
    (n.ty.clone(), n.plain_text())
}

/// 一串块对一串块：先按 (类型, 字) 对齐，没对上的按位置把同类型的配对，剩下的整块标删除 / 插入。
fn blocks_diff(old: &[Node], new: &[Node], s: &New) -> R<Vec<Node>> {
    let ok: Vec<_> = old.iter().map(block_key).collect();
    let nk: Vec<_> = new.iter().map(block_key).collect();
    let mut out = Vec::with_capacity(old.len().max(new.len()));
    for op in capture_diff_slices(Algorithm::Myers, &ok, &nk) {
        let (o, n) = (op.old_range(), op.new_range());
        match op {
            DiffOp::Equal { .. } => {
                for (a, b) in old[o].iter().zip(&new[n]) {
                    out.extend(pair(a, b, s)?);
                }
            }
            _ => {
                let (os, ns) = (&old[o], &new[n]);
                let both = os.len().min(ns.len());
                let mut dels = Vec::new();
                let mut inss = Vec::new();
                for k in 0..both {
                    if os[k].ty == ns[k].ty {
                        // 前面没配上的先放
                        out.append(&mut dels);
                        out.append(&mut inss);
                        out.extend(pair(&os[k], &ns[k], s)?);
                    } else {
                        dels.push(mark_delete(&os[k], s)?);
                        inss.push(mark_insert(ns[k].clone(), s));
                    }
                }
                for o in &os[both..] {
                    dels.push(mark_delete(o, s)?);
                }
                for n in &ns[both..] {
                    inss.push(mark_insert(n.clone(), s));
                }
                out.append(&mut dels);
                out.append(&mut inss);
            }
        }
    }
    Ok(out)
}

/// 整块换：旧的标删除、新的标插入。
fn fallback(o: &Node, n: &Node, s: &New) -> R<Vec<Node>> {
    Ok(vec![mark_delete(o, s)?, mark_insert(n.clone(), s)])
}

fn same_content(o: &Node, n: &Node) -> bool {
    fn clean(n: &Node) -> Node {
        let mut n = n.without_ids();
        n.attrs = attrs_key(&n);
        n.content = n.content.iter().map(clean).collect();
        n
    }
    clean(o) == clean(n)
}

/// 一块对一块（同类型）。
fn pair(o: &Node, n: &Node, s: &New) -> R<Vec<Node>> {
    if o.ty != n.ty || attrs_key(o) != attrs_key(n) {
        return fallback(o, n, s);
    }
    if same_content(o, n) {
        return Ok(vec![o.clone()]);
    }
    let mut out = o.clone();
    match o.ty.as_str() {
        // 能带格式的文字块：按词比较
        "paragraph" | "heading" | "detailsSummary" => {
            match inline_diff(&o.content, &n.content, s) {
                Some(c) => out.content = c,
                None => return fallback(o, n, s),
            }
        }
        // 列表项：第一段一一对应，后面的子块对齐
        "listItem" | "taskItem" => {
            let (Some(of), Some(nf)) = (o.content.first(), n.content.first()) else {
                return fallback(o, n, s);
            };
            if of.ty != "paragraph" || nf.ty != "paragraph" {
                return fallback(o, n, s);
            }
            let mut c = pair(of, nf, s)?;
            if c.len() != 1 {
                return fallback(o, n, s);
            }
            c.extend(blocks_diff(&o.content[1..], &n.content[1..], s)?);
            out.content = c;
        }
        "bulletList" | "orderedList" | "taskList" | "blockquote" | "callout" | "detailsContent" => {
            out.content = blocks_diff(&o.content, &n.content, s)?;
        }
        "details" => {
            // 标题和内容各一个，按类型对
            if o.content.len() != n.content.len()
                || o.content.iter().zip(&n.content).any(|(a, b)| a.ty != b.ty)
            {
                return fallback(o, n, s);
            }
            let mut c = Vec::new();
            for (a, b) in o.content.iter().zip(&n.content) {
                let r = pair(a, b, s)?;
                if r.len() != 1 {
                    return fallback(o, n, s);
                }
                c.extend(r);
            }
            out.content = c;
        }
        "table" => match table_diff(o, n, s)? {
            Some(c) => out.content = c,
            None => return fallback(o, n, s),
        },
        // 代码块（不能带格式）、原子块、不认识的块：整块换
        _ => return fallback(o, n, s),
    }
    Ok(vec![out])
}

/// 表格：行数、每行格数、格子类型都一样，每格只有一段时逐格按词比较；否则 None（整表换）。
fn table_diff(o: &Node, n: &Node, s: &New) -> R<Option<Vec<Node>>> {
    if o.content.len() != n.content.len() {
        return Ok(None);
    }
    let mut rows = Vec::with_capacity(o.content.len());
    for (or, nr) in o.content.iter().zip(&n.content) {
        if or.content.len() != nr.content.len() || attrs_key(or) != attrs_key(nr) {
            return Ok(None);
        }
        let mut row = or.clone();
        for (k, (oc, nc)) in or.content.iter().zip(&nr.content).enumerate() {
            if oc.ty != nc.ty || attrs_key(oc) != attrs_key(nc) {
                return Ok(None);
            }
            if same_content(oc, nc) {
                continue;
            }
            let (Some(op), Some(np)) = (oc.content.first(), nc.content.first()) else {
                return Ok(None);
            };
            if oc.content.len() != 1
                || nc.content.len() != 1
                || op.ty != "paragraph"
                || np.ty != "paragraph"
                || attrs_key(op) != attrs_key(np)
            {
                return Ok(None);
            }
            let Some(c) = inline_diff(&op.content, &np.content, s) else {
                return Ok(None);
            };
            let mut p = op.clone();
            p.content = c;
            row.content[k].content = vec![p];
        }
        rows.push(row);
    }
    Ok(Some(rows))
}

// ---------- 行内按词比较 ----------

#[derive(Clone)]
struct Tok {
    /// 字（原子节点是 None）
    text: Option<String>,
    /// 原子节点
    atom: Option<Node>,
    marks: Vec<Mark>,
}

fn is_cjk(c: char) -> bool {
    matches!(c as u32,
        0x2E80..=0x2FFF | 0x3000..=0x303F | 0x3040..=0x30FF | 0x3100..=0x31FF
        | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xAC00..=0xD7AF | 0xF900..=0xFAFF
        | 0xFF00..=0xFFEF | 0x20000..=0x2FA1F)
}

/// 切词：连着的字母数字一个词，中日韩一个字一个词，连着的空白一个词，别的标点一个一个。
fn words(s: &str) -> Vec<&str> {
    #[derive(PartialEq, Clone, Copy)]
    enum K {
        Word,
        Space,
        One,
    }
    let kind = |c: char| {
        if c.is_whitespace() {
            K::Space
        } else if c.is_alphanumeric() && !is_cjk(c) {
            K::Word
        } else {
            K::One
        }
    };
    let mut out = Vec::new();
    let mut start = 0;
    let mut prev: Option<K> = None;
    for (i, c) in s.char_indices() {
        let k = kind(c);
        if let Some(p) = prev
            && (p != k || k == K::One)
        {
            out.push(&s[start..i]);
            start = i;
        }
        prev = Some(k);
    }
    if start < s.len() {
        out.push(&s[start..]);
    }
    out
}

fn tokens(nodes: &[Node]) -> Vec<Tok> {
    let mut out = Vec::new();
    for n in nodes {
        if n.is_text() {
            for w in words(n.text.as_deref().unwrap_or("")) {
                out.push(Tok {
                    text: Some(w.to_string()),
                    atom: None,
                    marks: n.marks.clone(),
                });
            }
        } else {
            out.push(Tok {
                text: None,
                atom: Some(n.clone()),
                marks: n.marks.clone(),
            });
        }
    }
    out
}

/// 比较用：字（或原子节点）和建议以外的格式。
fn tok_key(t: &Tok) -> String {
    let marks: Vec<&Mark> = t.marks.iter().filter(|m| !ms::is_mark(&m.ty)).collect();
    let body = match (&t.text, &t.atom) {
        (Some(s), _) => s.clone(),
        (None, Some(a)) => {
            let mut a = a.clone();
            a.marks.clear();
            format!("\u{0}{}", serde_json::to_string(&a).unwrap_or_default())
        }
        _ => String::new(),
    };
    format!(
        "{body}\u{1}{}",
        serde_json::to_string(&marks).unwrap_or_default()
    )
}

fn is_space(t: &Tok) -> bool {
    t.text.as_deref().is_some_and(|s| s.trim().is_empty())
}

/// 旧的一串行内节点改成新的：没变的照旧，删掉的加删除标记，新加的加插入标记。
/// 改动里有原子节点（换行、公式、提及）时返回 None（标记加不到它们上面，整块换）。
fn inline_diff(old: &[Node], new: &[Node], s: &New) -> Option<Vec<Node>> {
    let (ot, nt) = (tokens(old), tokens(new));
    let ok: Vec<String> = ot.iter().map(tok_key).collect();
    let nk: Vec<String> = nt.iter().map(tok_key).collect();
    // (旧的范围, 新的范围, 是不是没变)
    let mut ops: Vec<(std::ops::Range<usize>, std::ops::Range<usize>, bool)> =
        capture_diff_slices(Algorithm::Myers, &ok, &nk)
            .into_iter()
            .map(|op| {
                (
                    op.old_range(),
                    op.new_range(),
                    matches!(op, DiffOp::Equal { .. }),
                )
            })
            .collect();
    // 两处改动之间只隔着空白，或者只隔着一小段没变的字（不比两边的改动长）：并成一处
    // （“{--a b--}{++c d++}” 比 “{--a--}{++c++} {--b--}{++d++}” 好读，“{--周五--}{++下周一++}” 比 “{++下++}周{--五--}{++一++}” 好读）。
    // 带着建议标记、原子节点的不并（别人的建议不能变成这次的删除再插入）。
    let chars = |ts: &[Tok]| -> usize {
        ts.iter()
            .map(|t| t.text.as_deref().map_or(1, |s| s.chars().count()))
            .sum()
    };
    // 第 k 个操作往 step 方向连着的改动有多长（删掉的、新加的取长的）
    let run = |ops: &[(std::ops::Range<usize>, std::ops::Range<usize>, bool)],
               k: usize,
               back: bool|
     -> usize {
        let (mut d, mut n) = (0, 0);
        let mut k = k as isize;
        while k >= 0 && (k as usize) < ops.len() && !ops[k as usize].2 {
            d += chars(&ot[ops[k as usize].0.clone()]);
            n += chars(&nt[ops[k as usize].1.clone()]);
            k += if back { -1 } else { 1 };
        }
        d.max(n)
    };
    loop {
        let mut changed = false;
        for i in 1..ops.len().saturating_sub(1) {
            if !ops[i].2 || ops[i - 1].2 || ops[i + 1].2 {
                continue;
            }
            let eq = &ot[ops[i].0.clone()];
            let plain = !eq
                .iter()
                .any(|t| t.atom.is_some() || t.marks.iter().any(|m| ms::is_mark(&m.ty)));
            let small = chars(eq) <= run(&ops, i - 1, true) && chars(eq) <= run(&ops, i + 1, false);
            if plain && (eq.iter().all(is_space) || small) {
                ops[i].2 = false;
                changed = true;
            }
        }
        if !changed {
            break;
        }
    }
    let mut out: Vec<Node> = Vec::new();
    let push = |t: &Tok, extra: Option<Mark>, out: &mut Vec<Node>| {
        let mut marks = t.marks.clone();
        if let Some(m) = extra {
            marks.push(m);
            sort_marks(&mut marks);
        }
        match (&t.text, &t.atom) {
            (Some(x), _) => out.push(Node::text(x.clone(), marks)),
            (None, Some(a)) => out.push(a.clone()),
            _ => {}
        }
    };
    let mut i = 0;
    while i < ops.len() {
        if ops[i].2 {
            for t in &ot[ops[i].0.clone()] {
                push(t, None, &mut out);
            }
            i += 1;
            continue;
        }
        // 连着的改动：先放删掉的，再放新加的
        let mut j = i;
        let (mut dels, mut inss) = (Vec::new(), Vec::new());
        while j < ops.len() && !ops[j].2 {
            dels.extend(ot[ops[j].0.clone()].iter().cloned());
            inss.extend(nt[ops[j].1.clone()].iter().cloned());
            j += 1;
        }
        if dels.iter().chain(&inss).any(|t| t.atom.is_some()) {
            return None;
        }
        for t in &dels {
            let already = t.marks.iter().any(|m| m.ty == DELETE);
            push(t, (!already).then(|| s.mark(DELETE)), &mut out);
        }
        for t in &inss {
            // 新加的字只算这次的插入（从别处搬来的已有建议不算）
            let mut t = t.clone();
            t.marks.retain(|m| !ms::is_mark(&m.ty));
            push(&t, Some(s.mark(INSERT)), &mut out);
        }
        i = j;
    }
    Some(merge_texts(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use oad_markdown::{parse, serialize};

    fn stamp(name: &str, at: i64) -> Stamp {
        Stamp {
            author: json!({ "id": name, "name": name, "kind": "agent" }),
            at,
        }
    }

    fn sn(id: &str) -> New {
        New {
            id: id.into(),
            stamp: stamp("bot", 7),
        }
    }

    fn md_doc(md: &str) -> Node {
        parse(md)
    }

    /// 文档的 Markdown（建议只看编号）。
    fn md(blocks: &[Node]) -> String {
        serialize(&Node::new("doc").children(blocks.to_vec()))
    }

    #[test]
    fn word_split() {
        assert_eq!(
            words("Hello, world  foo_bar 中文ab"),
            [
                "Hello", ",", " ", "world", "  ", "foo", "_", "bar", " ", "中", "文", "ab"
            ]
        );
    }

    #[test]
    fn replace_inline() {
        let old = md_doc("The quick brown fox jumps.").content.remove(0);
        let new = md_doc("The slow red fox jumps over.").content;
        let r = replace(&old, new, &Known::default(), &sn("s1")).unwrap();
        assert_eq!(
            md(&r),
            "The {--quick brown--}[^s:s1]{++slow red++}[^s:s1] fox jumps{++ over++}[^s:s1].\n"
        );
        // 作者、时间都在标记上
        let m = &r[0].content[1].marks[0];
        assert_eq!(m.attrs["author"]["name"], "bot");
        assert_eq!(m.attrs["created_at"], 7);
        // 接受 = 新的，拒绝 = 旧的
        let d = Node::new("doc").children(r.clone());
        assert_eq!(
            ms::apply(&d, &|_| true, true).content[0].plain_text(),
            "The slow red fox jumps over."
        );
        assert_eq!(
            ms::original(&d).content[0].plain_text(),
            "The quick brown fox jumps."
        );
        // 中文按字
        let old = md_doc("今天天气很好。").content.remove(0);
        let r = replace(
            &old,
            md_doc("今天天气不错。").content,
            &Known::default(),
            &sn("s2"),
        )
        .unwrap();
        assert_eq!(md(&r), "今天天气{--很好--}[^s:s2]{++不错++}[^s:s2]。\n");
        // 两处改动之间只隔一个没变的字：并成一处
        let old = md_doc("发布时间定在周五。").content.remove(0);
        let r = replace(
            &old,
            md_doc("发布时间定在下周一。").content,
            &Known::default(),
            &sn("s3"),
        )
        .unwrap();
        assert_eq!(
            md(&r),
            "发布时间定在{--周五--}[^s:s3]{++下周一++}[^s:s3]。\n"
        );
        // 隔着的比两边的改动长：不并
        let old = md_doc("甲说今天很好").content.remove(0);
        let r = replace(
            &old,
            md_doc("乙说今天不错").content,
            &Known::default(),
            &sn("s4"),
        )
        .unwrap();
        assert_eq!(
            md(&r),
            "{--甲--}[^s:s4]{++乙++}[^s:s4]说今天{--很好--}[^s:s4]{++不错++}[^s:s4]\n"
        );
    }

    #[test]
    fn replace_fallbacks() {
        let k = Known::default();
        // 类型不一样：整块换
        let old = md_doc("段落").content.remove(0);
        let r = replace(&old, md_doc("# 标题").content, &k, &sn("s1")).unwrap();
        assert_eq!(
            md(&r),
            "<?suggest delete s:s1?>\n段落\n\n<?suggest insert s:s1?>\n# 标题\n"
        );
        // 标题级别变了
        let old = md_doc("# 标题").content.remove(0);
        let r = replace(&old, md_doc("## 标题").content, &k, &sn("s1")).unwrap();
        assert_eq!(r.len(), 2);
        // 代码块不能带标记
        let old = md_doc("```\na\n```").content.remove(0);
        let r = replace(&old, md_doc("```\nb\n```").content, &k, &sn("s1")).unwrap();
        assert_eq!(r.len(), 2);
        // 换行变了（原子节点）
        let old = md_doc("a\\\nb").content.remove(0);
        let r = replace(&old, md_doc("a b").content, &k, &sn("s1")).unwrap();
        assert_eq!(r.len(), 2);
        // 换成两块：第一块按词比，第二块整块插入
        let old = md_doc("one two").content.remove(0);
        let r = replace(&old, md_doc("one three\n\nfour").content, &k, &sn("s1")).unwrap();
        assert_eq!(
            md(&r),
            "one {--two--}[^s:s1]{++three++}[^s:s1]\n\n<?suggest insert s:s1?>\nfour\n"
        );
        // 换成空的：整块删除
        let r = replace(&old, vec![], &k, &sn("s1")).unwrap();
        assert_eq!(md(&r), "<?suggest delete s:s1?>\none two\n");
    }

    #[test]
    fn replace_lists_and_tables() {
        let k = Known::default();
        let old = md_doc("- a\n- b\n- c\n").content.remove(0);
        let r = replace(&old, md_doc("- a\n- B\n- d\n- c\n").content, &k, &sn("s1")).unwrap();
        let out = md(&r);
        assert_eq!(
            out,
            "- a\n- {--b--}[^s:s1]{++B++}[^s:s1]\n- d\n  <?suggest insert s:s1?>\n- c\n"
        );
        let old = md_doc("- [ ] x\n").content.remove(0);
        let r = replace(&old, md_doc("- [x] x\n").content, &k, &sn("s1")).unwrap();
        // 勾选状态变了：这一项整项换
        assert_eq!(r[0].content.len(), 2);
        let old = md_doc("| a | b |\n| --- | --- |\n| 1 | 2 |\n")
            .content
            .remove(0);
        let r = replace(
            &old,
            md_doc("| a | b |\n| --- | --- |\n| 1 | 3 |\n").content,
            &k,
            &sn("s1"),
        )
        .unwrap();
        assert_eq!(
            md(&r),
            "| a | b |\n| --- | --- |\n| 1 | {--2--}[^s:s1]{++3++}[^s:s1] |\n"
        );
    }

    #[test]
    fn existing_suggestions_kept() {
        // 页面里已经有 bob 的建议
        let bob = New {
            id: "sbob".into(),
            stamp: stamp("bob", 3),
        };
        let old = md_doc("alpha beta gamma").content.remove(0);
        let first = replace(
            &old,
            md_doc("alpha BETA gamma").content,
            &Known::default(),
            &bob,
        )
        .unwrap()
        .remove(0);
        let page = Node::new("doc").children(vec![first.clone()]);
        let known = Known::of(&page);
        // agent 读到的 Markdown 原样带着 bob 的建议，再改一个词
        let echoed = serialize(&page).replace("gamma", "delta");
        let r = replace(&first, parse(&echoed).content, &known, &sn("s2")).unwrap();
        assert_eq!(
            md(&r),
            "alpha {--beta--}[^s:sbob]{++BETA++}[^s:sbob] {--gamma--}[^s:s2]{++delta++}[^s:s2]\n"
        );
        // bob 的作者、时间原样
        assert_eq!(r[0].content[1].marks[0].attrs["author"]["name"], "bob");
        assert_eq!(r[0].content[1].marks[0].attrs["created_at"], 3);
        // 没带 bob 的插入（agent 想去掉它）：在 bob 插入的字上加删除
        let r = replace(
            &first,
            md_doc("alpha beta gamma").content,
            &known,
            &sn("s3"),
        )
        .unwrap();
        let both = r[0]
            .content
            .iter()
            .find(|n| n.text.as_deref() == Some("BETA"))
            .unwrap();
        assert_eq!(both.marks.len(), 2);
        // 写明的新建议：没编号的 {--…--} 当新删除
        let r = replace(
            &first,
            parse("alpha {--beta--}[^s:sbob]{++BETA++}[^s:sbob] {--gamma--}").content,
            &known,
            &sn("s4"),
        )
        .unwrap();
        assert!(md(&r).ends_with(" {--gamma--}[^s:s4]\n"), "{}", md(&r));
    }

    #[test]
    fn block_conflict() {
        let old = md_doc("x").content.remove(0);
        let ins = insert(vec![old.clone()], &Known::default(), &sn("s1")).remove(0);
        // 别人整块插入的块，再整块删：报错
        assert!(delete(&ins, &sn("s2")).is_err());
        // 已经标了删除的再删：不变
        let del = delete(&old, &sn("s1")).unwrap();
        assert_eq!(delete(&del, &sn("s2")).unwrap(), del);
        // 在它上面改字：可以
        let r = replace(
            &ins,
            md_doc("y").content,
            &Known::of(&Node::new("doc").children(vec![ins.clone()])),
            &sn("s3"),
        )
        .unwrap();
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].attrs[SUGGESTION]["id"], "s1");
    }

    #[test]
    fn rewrite_aligns_blocks() {
        let mut old = md_doc("# T\n\none\n\ntwo\n\nthree\n");
        for (i, b) in old.content.iter_mut().enumerate() {
            b.attrs.insert("id".into(), format!("b{i}").into());
        }
        let new = md_doc("# T\n\none\n\n2\n\nthree\n\nfour\n");
        let r = rewrite(&old, &new, &Known::default(), &new_s()).unwrap();
        assert_eq!(
            serialize(&r),
            "# T\n\none\n\n{--two--}[^s:s9]{++2++}[^s:s9]\n\nthree\n\n<?suggest insert s:s9?>\nfour\n"
        );
        // 旧块的编号都在
        let ids: Vec<_> = r.content.iter().filter_map(|b| b.attr_str("id")).collect();
        assert_eq!(ids, ["b0", "b1", "b2", "b3"]);
        fn new_s() -> New {
            New {
                id: "s9".into(),
                stamp: stamp("bot", 1),
            }
        }
    }

    #[test]
    fn resolve_rules() {
        let bob = New {
            id: "sbob".into(),
            stamp: stamp("bob", 3),
        };
        let old = md_doc("alpha beta").content.remove(0);
        let mut b = replace(&old, md_doc("alpha gamma").content, &Known::default(), &bob)
            .unwrap()
            .remove(0);
        b.attrs.insert("id".into(), "p1".into());
        let mut del = delete(&md_doc("gone").content.remove(0), &bob).unwrap();
        del.attrs.insert("id".into(), "p2".into());
        let page = Node::new("doc").children(vec![
            b,
            del,
            Node::new(PENDING)
                .with("intent", "写结论")
                .with(
                    "author",
                    json!({ "id": "bob", "name": "bob", "kind": "agent" }),
                )
                .with("created_at", 3),
        ]);
        let known = Known::of(&page);
        let me = stamp("eve", 99);
        // 原样写回：和页面一样
        let echo = parse(&serialize(&page));
        let want = page.without_ids();
        let got = Node::new("doc").children(resolve(echo.content, &known, &me));
        assert_eq!(got, want);
        // 伪造：借 bob 的编号插入别的字 → 去掉标记；没写编号、编号不存在 → 字面
        let forged = parse(
            "x {++evil++}[^s:sbob] {++new++} {--old--}[^s:nope]\n\n<?suggest insert s:sbob?>\nmine\n\n<?suggest delete?>\nkeep\n\n<?pending 写结论?>\n\n<?pending 新的?>\n",
        );
        let got = resolve(forged.content, &known, &me);
        assert_eq!(
            md(&got),
            "x evil \\{++new++\\} \\{--old--\\}\\[^s:nope\\]\n\nmine\n\n\\<?suggest delete?>\n\nkeep\n\n<?pending 写结论?>\n\n<?pending 新的?>\n"
        );
        assert!(!got.iter().any(ms::has_suggestions));
        // 占位块：同样说明的沿用 bob，新的是 eve
        let p: Vec<&Node> = got.iter().filter(|n| n.ty == PENDING).collect();
        assert_eq!(p[0].attrs["author"]["name"], "bob");
        assert_eq!(p[0].attrs["created_at"], 3);
        assert_eq!(p[1].attrs["author"]["name"], "eve");
        assert_eq!(p[1].attrs["created_at"], 99);
        // 伪造作者的 JSON：作者以页面为准
        let mut j = page.content[0].clone();
        for c in &mut j.content {
            for m in &mut c.marks {
                m.attrs.insert(
                    "author".into(),
                    json!({ "id": "x", "name": "冒充", "kind": "user" }),
                );
            }
        }
        let got = resolve(vec![j], &known, &me);
        assert_eq!(got[0].content[1].marks[0].attrs["author"]["name"], "bob");
    }
}
