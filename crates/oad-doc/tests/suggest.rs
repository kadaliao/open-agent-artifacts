//! 修订建议、占位块在 Y 文档里：标记和属性存得进、读得出，增量编码以后一样；reconcile 保留它们；
//! 建议模式的结果写进去以后只动了改的地方；接受 / 拒绝也是一次正常的写入。
use oad_doc::suggest::{self, Known, New, Stamp};
use oad_doc::{PageDoc, assign_ids};
use oad_markdown::suggest::{self as ms, PENDING, SUGGESTION};
use oad_markdown::{Node, parse, serialize};
use serde_json::json;
use std::collections::HashSet;

fn with_ids(mut d: Node) -> Node {
    assign_ids(&mut d, &mut HashSet::new());
    d
}

fn bot(id: &str) -> New {
    New {
        id: id.into(),
        stamp: Stamp {
            author: json!({ "id": "a1", "name": "写作助手", "kind": "agent" }),
            // 超过 32 位的毫秒时间戳（Y 里存成 float64，要原样读回整数）
            at: 1_764_900_000_123,
        },
    }
}

/// 一页：人写的三段 + 一个占位块。
fn page() -> PageDoc {
    let mut d = with_ids(parse(
        "# 报告\n\n第一段原来的文字。\n\n第二段。\n\n第三段。\n",
    ));
    d.content.push(
        Node::new(PENDING)
            .with("id", "pend0001")
            .with("intent", "结论")
            .with(
                "author",
                json!({ "id": "a1", "name": "写作助手", "kind": "agent" }),
            )
            .with("created_at", 1_764_900_000_000i64),
    );
    PageDoc::from_node(1, &d)
}

#[test]
fn marks_and_attrs_in_y() {
    let p = page();
    let d = p.to_node();
    let (b1, b2) = (d.content[1].clone(), d.content[2].clone());
    // 建议模式：改第一段两个词，删第二段
    let k = Known::of(&d);
    let r = suggest::replace(&b1, parse("第一段新的文字。").content, &k, &bot("s1")).unwrap();
    p.replace_block(b1.attr_str("id").unwrap(), &r).unwrap();
    let del = suggest::delete(&b2, &bot("s1")).unwrap();
    p.replace_block(b2.attr_str("id").unwrap(), &[del]).unwrap();
    let after = p.to_node();
    // 编号不变
    let ids = |n: &Node| -> Vec<String> {
        n.content
            .iter()
            .filter_map(|b| b.attr_str("id").map(str::to_string))
            .collect()
    };
    assert_eq!(ids(&after), ids(&d));
    // 标记带着作者和时间读回来，时间是整数
    let m = after.content[1]
        .content
        .iter()
        .flat_map(|t| t.marks.iter())
        .find(|m| m.ty == ms::INSERT)
        .unwrap();
    assert_eq!(m.attrs["id"], "s1");
    assert_eq!(m.attrs["author"]["name"], "写作助手");
    assert_eq!(m.attrs["created_at"], json!(1_764_900_000_123i64));
    assert_eq!(
        after.content[2].attrs[SUGGESTION],
        json!({ "id": "s1", "kind": "delete", "author": { "id": "a1", "name": "写作助手", "kind": "agent" }, "created_at": 1_764_900_000_123i64 })
    );
    // 占位块
    assert_eq!(after.content[4].ty, PENDING);
    assert_eq!(
        after.content[4].attrs["created_at"],
        json!(1_764_900_000_000i64)
    );
    // 增量编码再读一遍
    let q = PageDoc::from_update(2, &p.encode_state()).unwrap();
    assert_eq!(q.to_node(), after);
    assert_eq!(
        serialize(&after),
        "# 报告\n\n第一段{--原来--}[^s:s1]{++新++}[^s:s1]的文字。\n\n<?suggest delete s:s1?>\n第二段。\n\n第三段。\n\n<?pending 结论?>\n"
    );
}

#[test]
fn reconcile_keeps_suggestions() {
    let p = page();
    let d = p.to_node();
    let b1 = d.content[1].clone();
    let r = suggest::replace(
        &b1,
        parse("第一段新的文字。").content,
        &Known::of(&d),
        &bot("s1"),
    )
    .unwrap();
    p.replace_block(b1.attr_str("id").unwrap(), &r).unwrap();
    let with = p.to_node();
    // 读出来的 Markdown 原样写回（普通模式）：作者、时间从页面取回，什么都没变
    let v = p.version();
    let known = Known::of(&with);
    let me = Stamp {
        author: json!({ "id": "u9", "name": "别人", "kind": "user" }),
        at: 5,
    };
    let back = suggest::resolve(parse(&serialize(&with)).content, &known, &me);
    p.set_content(&Node::new("doc").children(back));
    assert_eq!(p.to_node(), with);
    assert_eq!(p.version(), v, "原样写回不该产生改动");
    // 只改第三段：第一段的建议还在
    let md = serialize(&with).replace("第三段。", "第三段，改了。");
    let back = suggest::resolve(parse(&md).content, &known, &me);
    p.set_content(&Node::new("doc").children(back));
    let now = p.to_node();
    assert_eq!(now.content[1], with.content[1]);
    assert_eq!(now.content[3].plain_text(), "第三段，改了。");
    // 整块建议的属性：不带它写回就去掉（它是普通属性，不是展示属性）
    let b2 = now.content[2].clone();
    let del = suggest::delete(&b2, &bot("s2")).unwrap();
    p.replace_block(b2.attr_str("id").unwrap(), &[del]).unwrap();
    assert!(p.to_node().content[2].attrs.contains_key(SUGGESTION));
    p.replace_block(b2.attr_str("id").unwrap(), &parse("第二段。").content)
        .unwrap();
    assert!(!p.to_node().content[2].attrs.contains_key(SUGGESTION));
}

#[test]
fn accept_reject_in_y() {
    let p = page();
    let d = p.to_node();
    let k = Known::of(&d);
    let (b1, b2) = (d.content[1].clone(), d.content[2].clone());
    let r = suggest::replace(&b1, parse("第一段新的文字。").content, &k, &bot("s1")).unwrap();
    p.replace_block(b1.attr_str("id").unwrap(), &r).unwrap();
    let r = suggest::replace(&b2, parse("第二段，补一句。").content, &k, &bot("s2")).unwrap();
    p.replace_block(b2.attr_str("id").unwrap(), &r).unwrap();
    let ins = suggest::insert(parse("新加的一段").content, &k, &bot("s2"));
    p.insert_after(b2.attr_str("id"), &ins).unwrap();
    let with = p.to_node();
    let groups = ms::groups(&with);
    assert_eq!(
        groups.iter().map(|g| g.id.as_str()).collect::<Vec<_>>(),
        ["s1", "s2"]
    );
    // 接受 s1、拒绝 s2
    let x = ms::apply(&with, &|id| id == "s1", true);
    let x = ms::apply(&x, &|id| id == "s2", false);
    p.set_content(&x);
    let out = p.to_node();
    assert!(!ms::has_suggestions(&out));
    assert_eq!(
        serialize(&out),
        "# 报告\n\n第一段新的文字。\n\n第二段。\n\n第三段。\n\n<?pending 结论?>\n"
    );
    // 块编号沿用
    assert_eq!(out.content[1].attr_str("id"), b1.attr_str("id"));
    assert_eq!(out.content[2].attr_str("id"), b2.attr_str("id"));
}

/// Y 的 insert 会沿用前一段字的格式：建议后面接着写的普通字不能带上建议标记，去掉标记时也一样。
#[test]
fn plain_text_after_suggestion_stays_plain() {
    let p = page();
    let d = p.to_node();
    let b1 = d.content[1].clone();
    let id = b1.attr_str("id").unwrap().to_string();
    let r = suggest::replace(
        &b1,
        parse("第一段原来的文字。补").content,
        &Known::of(&d),
        &bot("s1"),
    )
    .unwrap();
    p.replace_block(&id, &r).unwrap();
    // 紧挨着插入的字后面再写普通字（普通模式，原样带回建议）
    let now = p.to_node();
    let md = serialize(&Node::new("doc").children(vec![now.content[1].clone()]));
    assert_eq!(md, "第一段原来的文字。{++补++}[^s:s1]\n");
    let me = Stamp {
        author: json!({ "id": "u1", "name": "人", "kind": "user" }),
        at: 1,
    };
    let more = suggest::resolve(
        parse("第一段原来的文字。{++补++}[^s:s1]上").content,
        &Known::of(&now),
        &me,
    );
    p.replace_block(&id, &more).unwrap();
    let b = p.block(&id).unwrap();
    let last = b.content.last().unwrap();
    assert_eq!(last.text.as_deref(), Some("上"));
    assert!(last.marks.is_empty(), "{:?}", last.marks);
    // 接受以后整段没有标记
    let all = ms::apply(&p.to_node(), &|_| true, true);
    p.set_content(&all);
    let b = p.block(&id).unwrap();
    assert_eq!(b.content.len(), 1);
    assert!(b.content[0].marks.is_empty());
    assert_eq!(b.plain_text(), "第一段原来的文字。补上");
    // 增量编码给另一个副本，一样
    let q = PageDoc::from_update(9, &p.encode_state()).unwrap();
    assert_eq!(q.block(&id).unwrap(), b);
}
