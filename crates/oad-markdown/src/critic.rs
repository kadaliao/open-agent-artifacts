//! 行内的修订建议在 Markdown 里的写法（CriticMarkup）：`{++插入的字++}[^s:<id>]`、`{--删除的字--}[^s:<id>]`。
//!
//! comrak 不认这种写法：解析完行内节点以后在这里找。只认没转义的记号（`\{++` 是普通文字），
//! 开头和结尾可以落在不同格式的文字里（`{++**粗体**++}`）；不嵌套，没配上的记号原样当文字。
//! 编号可以不写（`{++字++}`）：解析出来的标记就不带 `id`，由服务器决定当成新建议还是文字。
use crate::node::{Mark, Node, merge_texts, sort_marks};
use crate::parse::valid_sid;
use crate::suggest::{DELETE, INSERT};

/// 转义出来的字带的内部标记（解析过程中用，最后去掉）。
pub(crate) const ESC: &str = "\u{1}esc";

enum Item {
    /// (字, 格式, 是不是转义出来的)
    Ch(char, Vec<Mark>, bool),
    Atom(Node),
}

fn strip_esc(nodes: Vec<Node>) -> Vec<Node> {
    merge_texts(
        nodes
            .into_iter()
            .map(|mut n| {
                n.marks.retain(|m| m.ty != ESC);
                n
            })
            .collect(),
    )
}

/// 一串行内节点里的 CriticMarkup 换成建议标记，去掉转义的内部标记。
pub(crate) fn critic(nodes: Vec<Node>) -> Vec<Node> {
    let candidate = nodes.iter().any(|n| {
        n.is_text()
            && !n.marks.iter().any(|m| m.ty == ESC || m.ty == "code")
            && n.text.as_deref().is_some_and(|t| t.contains('{'))
    });
    if !candidate {
        return strip_esc(nodes);
    }
    let mut items = Vec::new();
    for n in nodes {
        if n.is_text() {
            // 转义的字、行内代码里的字不算记号
            let esc = n.marks.iter().any(|m| m.ty == ESC || m.ty == "code");
            let marks: Vec<Mark> = n.marks.into_iter().filter(|m| m.ty != ESC).collect();
            for c in n.text.as_deref().unwrap_or("").chars() {
                items.push(Item::Ch(c, marks.clone(), esc));
            }
        } else {
            items.push(Item::Atom(n));
        }
    }
    let ch = |i: usize| match items.get(i) {
        Some(Item::Ch(c, _, false)) => Some(*c),
        _ => None,
    };
    let mut drop = vec![false; items.len()];
    let mut add: Vec<Vec<Mark>> = vec![Vec::new(); items.len()];
    // 插入、删除各自配对：同一段字可以既是插入又被建议删除（`{--{++字++}[^s:a]--}[^s:b]`）
    let mut open: [Option<usize>; 2] = [None, None];
    let slot = |s: char| usize::from(s == '-');
    let mut i = 0;
    while i < items.len() {
        if ch(i) == Some('{')
            && let Some(s @ ('+' | '-')) = ch(i + 1)
            && ch(i + 2) == Some(s)
        {
            // 前面没配上的同类开头当文字
            open[slot(s)] = Some(i);
            i += 3;
            continue;
        }
        if let Some(s @ ('+' | '-')) = ch(i)
            && let Some(o) = open[slot(s)]
            && ch(i + 1) == Some(s)
            && ch(i + 2) == Some('}')
        {
            let mut end = i + 3;
            let mut id = None;
            if ch(end) == Some('[')
                && ch(end + 1) == Some('^')
                && ch(end + 2) == Some('s')
                && ch(end + 3) == Some(':')
            {
                let mut j = end + 4;
                let mut sid = String::new();
                while let Some(c) = ch(j) {
                    if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                        sid.push(c);
                        j += 1;
                    } else {
                        break;
                    }
                }
                if ch(j) == Some(']') && valid_sid(&sid) {
                    id = Some(sid);
                    end = j + 1;
                }
            }
            // 中间是空的（`{++++}`）不算
            if i > o + 3 {
                let mark = Mark::new(if s == '+' { INSERT } else { DELETE }).with("id", id);
                for d in drop.iter_mut().take(o + 3).skip(o) {
                    *d = true;
                }
                for d in drop.iter_mut().take(end).skip(i) {
                    *d = true;
                }
                for k in o + 3..i {
                    if matches!(items[k], Item::Ch(..)) {
                        add[k].push(mark.clone());
                    }
                }
            }
            open[slot(s)] = None;
            i = end;
            continue;
        }
        i += 1;
    }
    let mut out: Vec<Node> = Vec::new();
    for (k, it) in items.into_iter().enumerate() {
        if drop[k] {
            continue;
        }
        match it {
            Item::Ch(c, mut marks, _) => {
                if !add[k].is_empty() {
                    marks.append(&mut add[k]);
                    sort_marks(&mut marks);
                }
                if let Some(last) = out.last_mut()
                    && last.is_text()
                    && last.marks == marks
                {
                    last.text.as_mut().unwrap().push(c);
                } else {
                    out.push(Node::text(c.to_string(), marks));
                }
            }
            Item::Atom(n) => out.push(n),
        }
    }
    merge_texts(out)
}
