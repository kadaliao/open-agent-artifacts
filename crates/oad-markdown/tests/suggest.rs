//! 修订建议（CriticMarkup、整块建议）和占位块的 Markdown 来回、接受 / 拒绝、只看原文。
use oad_markdown::suggest::{self, DELETE, INSERT, PENDING, SUGGESTION};
use oad_markdown::{Mark, Node, parse, serialize, serialize_block};
use serde_json::json;

fn ins(id: &str) -> Mark {
    Mark::new(INSERT).with("id", id)
}

fn del(id: &str) -> Mark {
    Mark::new(DELETE).with("id", id)
}

/// 带作者和时间的完整标记（服务器上存的样子）。
fn full(ty: &str, id: &str) -> Mark {
    Mark::new(ty)
        .with("id", id)
        .with(
            "author",
            json!({ "id": "a1", "name": "写作助手", "kind": "agent" }),
        )
        .with("created_at", 1_764_900_000_000i64)
}

fn para(nodes: Vec<Node>) -> Node {
    Node::new("paragraph").children(nodes)
}

fn doc(blocks: Vec<Node>) -> Node {
    Node::new("doc").children(blocks)
}

fn t(s: &str, marks: Vec<Mark>) -> Node {
    Node::text(s, marks)
}

/// md → doc → md 稳定，返回 doc。
fn stable(md: &str) -> Node {
    let d1 = parse(md);
    let s1 = serialize(&d1);
    let d2 = parse(&s1);
    assert_eq!(
        d1,
        d2,
        "\n--- 原文 ---\n{md}\n--- 输出 ---\n{s1}\n--- 第一次 ---\n{}",
        serde_json::to_string_pretty(&d1).unwrap()
    );
    assert_eq!(serialize(&d2), s1, "输出不稳定");
    d1
}

/// doc → md → doc 一样（建议只比编号），返回 md。
fn roundtrip(d: &Node) -> String {
    let md = serialize(d);
    let back = parse(&md);
    assert_eq!(
        strip_meta(d),
        back,
        "\n--- md ---\n{md}\n--- 原 ---\n{}\n--- 回 ---\n{}",
        serde_json::to_string_pretty(d).unwrap(),
        serde_json::to_string_pretty(&back).unwrap()
    );
    assert_eq!(serialize(&back), md);
    md
}

/// 建议只留编号、占位块只留 intent（Markdown 里只有这些）。
fn strip_meta(n: &Node) -> Node {
    let mut n = n.clone();
    for m in &mut n.marks {
        if suggest::is_mark(&m.ty) {
            *m = suggest::id_only(m);
        }
    }
    if let Some(s) = n.attrs.get_mut(SUGGESTION)
        && let Some(o) = s.as_object_mut()
    {
        o.retain(|k, _| k == "id" || k == "kind");
    }
    if n.ty == PENDING {
        n.attrs.retain(|k, _| k == "intent");
    }
    n.content = n.content.iter().map(strip_meta).collect();
    n
}

#[test]
fn critic_inline_parse() {
    let d = stable("改成 {--蓝--}[^s:s1]{++红++}[^s:s1] 的，{++补一句。++}[^s:s2]\n");
    assert_eq!(
        d.content[0].content,
        vec![
            t("改成 ", vec![]),
            t("蓝", vec![del("s1")]),
            t("红", vec![ins("s1")]),
            t(" 的，", vec![]),
            t("补一句。", vec![ins("s2")]),
        ]
    );
    // 跨格式
    let d = stable("a {++**粗** 和 *斜*++}[^s:x-1_2] b\n");
    assert_eq!(
        d.content[0].content,
        vec![
            t("a ", vec![]),
            t("粗", vec![ins("x-1_2"), Mark::new("bold")]),
            t(" 和 ", vec![ins("x-1_2")]),
            t("斜", vec![ins("x-1_2"), Mark::new("italic")]),
            t(" b", vec![]),
        ]
    );
    // 没写编号：标记不带 id
    let d = parse("x {++y++} z\n");
    assert_eq!(d.content[0].content[1], t("y", vec![Mark::new(INSERT)]));
    // 转义的、没配上的、空的、嵌套的都是文字
    for md in [
        "\\{++y++}[^s:a]",
        "{++y",
        "y++}",
        "{++++}",
        "{++a--}",
        "`{++code++}[^s:a]`",
    ] {
        let d = parse(md);
        assert!(
            !suggest::has_suggestions(&d),
            "{md} → {}",
            serde_json::to_string(&d).unwrap()
        );
    }
    // 在链接里、标题里、表格里
    let d = stable("[a {++b++}[^s:k]](https://x.com)\n");
    assert_eq!(
        d.content[0].content[1].marks,
        vec![ins("k"), Mark::new("link").with("href", "https://x.com")]
    );
    let d = stable("# 标题{--旧--}[^s:h]\n\n| a | {++b++}[^s:c] |\n| --- | --- |\n| 1 | 2 |\n");
    assert_eq!(d.content[0].content[1], t("旧", vec![del("h")]));
    let cell = &d.content[1].content[0].content[1].content[0].content[0];
    assert_eq!(cell, &t("b", vec![ins("c")]));
}

#[test]
fn critic_inline_serialize() {
    // 空白留在建议里；后面紧跟 ( [ 的要转义
    let d = doc(vec![para(vec![
        t("Hello", vec![]),
        t(" world ", vec![full(INSERT, "s1")]),
        t("(x) and ", vec![]),
        t("old", vec![full(DELETE, "s1")]),
        t("[y]", vec![]),
        t(" ", vec![full(INSERT, "s2")]),
        t("end", vec![full(INSERT, "s2"), Mark::new("bold")]),
    ])]);
    let md = roundtrip(&d);
    assert_eq!(
        md,
        "Hello{++ world ++}[^s:s1]\\(x) and {--old--}[^s:s1]\\[y\\]{++ **end**++}[^s:s2]\n"
    );
    // 后面紧跟一个链接
    let d = doc(vec![para(vec![
        t("a", vec![full(INSERT, "s1")]),
        t(
            "link",
            vec![Mark::new("link").with("href", "https://x.com")],
        ),
    ])]);
    roundtrip(&d);
    // 链接里只有一部分是插入的
    let link = Mark::new("link").with("href", "https://x.com");
    let d = doc(vec![para(vec![
        t("a ", vec![link.clone()]),
        t("b", vec![full(INSERT, "s1"), link.clone()]),
    ])]);
    roundtrip(&d);
    // 字面上像建议的文字转义后原样回来
    for s in ["{++x++}[^s:y]", "a{--b--}", "x++}", "{++", "+}", "{-- --}"] {
        let d = doc(vec![para(vec![t(s, vec![])])]);
        let md = roundtrip(&d);
        assert!(!suggest::has_suggestions(&parse(&md)), "{s} → {md}");
    }
    // 插入的段里有换行：每行各自写
    let d = doc(vec![para(vec![
        t("a", vec![full(INSERT, "s1")]),
        Node::new("hardBreak"),
        t("b", vec![full(INSERT, "s1")]),
    ])]);
    assert_eq!(roundtrip(&d), "{++a++}[^s:s1]\n{++b++}[^s:s1]\n");
    // 同一个字既是插入又被建议删除
    let d = doc(vec![para(vec![
        t("x ", vec![]),
        t("both", vec![full(DELETE, "s2"), full(INSERT, "s1")]),
    ])]);
    roundtrip(&d);
}

#[test]
fn critic_next_to_bold_stays_markdown() {
    // 建议把粗体切成几段：建议记号后面紧跟的粗体（前面是 `]`）照样写成 **…**，不退成 <strong>
    let b = || Mark::new("bold");
    let d = doc(vec![para(vec![
        t("Goes live on ", vec![]),
        t("Monday", vec![full(DELETE, "s1"), b()]),
        t("Tuesday", vec![full(INSERT, "s1"), b()]),
        t(", December ", vec![b()]),
        t("14", vec![full(DELETE, "s1"), b()]),
        t("15", vec![full(INSERT, "s1"), b()]),
        t(", after the freeze", vec![full(INSERT, "s1")]),
        t(".", vec![]),
    ])]);
    let md = roundtrip(&d);
    assert_eq!(
        md,
        "Goes live on {--**Monday**--}[^s:s1]{++**Tuesday**++}[^s:s1]**, December {--14--}[^s:s1]{++15++}[^s:s1]**{++, after the freeze++}[^s:s1].\n"
    );
    // 粗体在外层、建议在里面，结尾的 ** 前面是 `]`：后面紧跟字母时 ** 关不上，只有这一段用 HTML
    let d = doc(vec![para(vec![
        t("a ", vec![]),
        t("bold ", vec![b()]),
        t("new", vec![full(INSERT, "s2"), b()]),
        t("x", vec![]),
    ])]);
    let md = roundtrip(&d);
    assert!(!md.contains("**"), "{md}");
    assert!(md.contains("<strong>"), "{md}");
    // 同样的结构后面是空格：用 **
    let d = doc(vec![para(vec![
        t("a ", vec![]),
        t("bold ", vec![b()]),
        t("new", vec![full(INSERT, "s2"), b()]),
        t(" x", vec![]),
    ])]);
    assert_eq!(roundtrip(&d), "a **bold {++new++}[^s:s2]** x\n");
}

fn with_suggestion(mut n: Node, kind: &str, id: &str) -> Node {
    n.attrs.insert(
        SUGGESTION.into(),
        json!({ "id": id, "kind": kind, "author": { "id": "a1", "name": "x", "kind": "agent" }, "created_at": 1 }),
    );
    n
}

#[test]
fn block_suggestions() {
    let p = |s: &str| para(vec![t(s, vec![])]);
    let item = |ty: &str, s: &str| Node::new(ty).children(vec![p(s)]);
    let d = doc(vec![
        with_suggestion(p("新的一段"), "insert", "s1"),
        with_suggestion(
            Node::new("heading")
                .with("level", 2)
                .children(vec![t("旧标题", vec![])]),
            "delete",
            "s1",
        ),
        Node::new("bulletList").children(vec![
            item("listItem", "a"),
            with_suggestion(item("listItem", "b"), "insert", "s2"),
            with_suggestion(
                Node::new("listItem").children(vec![
                    p("c"),
                    Node::new("bulletList").children(vec![item("listItem", "d")]),
                ]),
                "delete",
                "s2",
            ),
        ]),
        Node::new("taskList").children(vec![
            with_suggestion(
                Node::new("taskItem")
                    .with("checked", true)
                    .children(vec![p("done")]),
                "insert",
                "s3",
            ),
            Node::new("taskItem")
                .with("checked", false)
                .children(vec![p("todo")]),
        ]),
        Node::new("blockquote").children(vec![p("q1"), with_suggestion(p("q2"), "delete", "s3")]),
        with_suggestion(
            Node::new("codeBlock")
                .with("language", "rust")
                .children(vec![t("fn main() {}", vec![])]),
            "insert",
            "s4",
        ),
        with_suggestion(
            Node::new("bulletList").children(vec![item("listItem", "整个列表")]),
            "insert",
            "s4",
        ),
        with_suggestion(Node::new("horizontalRule"), "delete", "s5"),
        with_suggestion(
            Node::new("table").children(vec![
                Node::new("tableRow")
                    .children(vec![Node::new("tableHeader").children(vec![p("h")])]),
            ]),
            "insert",
            "s5",
        ),
        Node::new("details").children(vec![
            Node::new("detailsSummary").children(vec![t("更多", vec![])]),
            Node::new("detailsContent")
                .children(vec![p("x"), with_suggestion(p("y"), "insert", "s6")]),
        ]),
        // 空的列表项
        Node::new("bulletList").children(vec![with_suggestion(
            Node::new("listItem").children(vec![Node::new("paragraph")]),
            "insert",
            "s7",
        )]),
    ]);
    let md = roundtrip(&d);
    assert!(
        md.starts_with("<?suggest insert s:s1?>\n新的一段\n\n<?suggest delete s:s1?>\n## 旧标题"),
        "{md}"
    );
    assert!(md.contains("- b\n  <?suggest insert s:s2?>"), "{md}");
    // 读一块时也带上标记
    assert_eq!(
        serialize_block(&d.content[0]),
        "<?suggest insert s:s1?>\n新的一段"
    );
    // 没写编号的标记
    let d = parse("<?suggest delete?>\n段落\n");
    assert_eq!(d.content[0].attrs[SUGGESTION], json!({ "kind": "delete" }));
    // 写错的、后面没有块的、连着两行的：当文字
    for md in [
        "<?suggest maybe s:x?>\n段落\n",
        "<?suggest insert s:a b?>\n段落\n",
        "段落\n\n<?suggest insert s:x?>\n",
        "<?suggestion insert?>\n段落\n",
    ] {
        let d = stable(md);
        assert!(!suggest::has_suggestions(&d), "{md}");
    }
    let d = stable("<?suggest insert s:a?>\n<?suggest delete s:b?>\n段落\n");
    assert_eq!(d.content.len(), 2);
    assert_eq!(d.content[1].attrs[SUGGESTION]["id"], "b");
}

#[test]
fn first_paragraph_of_item() {
    // 列表项的第一段带整块建议：标记写在 `- ` 后面那一行
    let p = |s: &str| para(vec![t(s, vec![])]);
    let item =
        |c: Vec<Node>| Node::new("bulletList").children(vec![Node::new("listItem").children(c)]);
    let d = doc(vec![item(vec![
        with_suggestion(p("a"), "insert", "s1"),
        p("b"),
    ])]);
    assert_eq!(roundtrip(&d), "- <?suggest insert s:s1?>\n  a\n\n  b\n");
    let d = doc(vec![
        item(vec![with_suggestion(p("a"), "delete", "s1")]),
        p("after"),
    ]);
    roundtrip(&d);
}

#[test]
fn pending_blocks() {
    let d = stable(
        "# 报告\n\n<?pending 背景：为什么要做这件事?>\n\n<?pending 方案 & <对比>?>\n\n<?pending?>\n",
    );
    assert_eq!(d.content[1].ty, PENDING);
    assert_eq!(
        d.content[1].attr_str("intent"),
        Some("背景：为什么要做这件事")
    );
    assert_eq!(d.content[2].attr_str("intent"), Some("方案 & <对比>"));
    assert_eq!(d.content[3].attr_str("intent"), Some(""));
    let md = serialize(&d);
    assert!(md.contains("<?pending 方案 &amp; &lt;对比&gt;?>"), "{md}");
    // 连着写，不空行也行；嵌在列表里
    let d = parse("段落\n<?pending 下一节?>\n后面\n");
    let tys: Vec<&str> = d.content.iter().map(|n| n.ty.as_str()).collect();
    assert_eq!(tys, ["paragraph", PENDING, "paragraph"]);
    let d = stable("- a\n\n  <?pending 子项?>\n");
    assert_eq!(d.content[0].content[0].content[1].ty, PENDING);
    // 带作者、时间的：Markdown 里只有 intent
    let p = Node::new(PENDING)
        .with("intent", "多行\n说明")
        .with("author", json!({ "id": "a", "name": "n", "kind": "agent" }))
        .with("created_at", 5);
    let md = serialize(&doc(vec![p]));
    assert_eq!(md, "<?pending 多行 说明?>\n");
    // 整块建议也能加在占位块上
    let d = stable("<?suggest insert s:q?>\n<?pending 写结论?>\n");
    assert_eq!(d.content[0].ty, PENDING);
    assert_eq!(d.content[0].attrs[SUGGESTION]["id"], "q");
    // 行内的、带别的字的：文字
    assert_eq!(parse("看 <?pending x?> 这里\n").content[0].ty, "paragraph");
    assert_eq!(parse("<?pendingx?>\n").content[0].ty, "paragraph");
}

#[test]
fn accept_reject_original() {
    let p = |v: Vec<Node>| para(v);
    let d = doc(vec![
        p(vec![
            t("The ", vec![]),
            t("quick ", vec![full(DELETE, "s1")]),
            t("slow ", vec![full(INSERT, "s1")]),
            t("fox", vec![]),
            t(" jumps", vec![full(INSERT, "s2")]),
        ]),
        with_suggestion(p(vec![t("added", vec![])]), "insert", "s1"),
        with_suggestion(p(vec![t("removed", vec![])]), "delete", "s2"),
        Node::new("bulletList").children(vec![with_suggestion(
            Node::new("listItem").children(vec![p(vec![t("only", vec![])])]),
            "insert",
            "s2",
        )]),
        Node::new(PENDING).with("intent", "写结论"),
        p(vec![t(
            "both",
            vec![full(DELETE, "s2"), full(INSERT, "s1")],
        )]),
    ]);
    let text = |d: &Node| -> Vec<String> { d.content.iter().map(|b| b.plain_text()).collect() };

    // 全部拒绝 = 原文，跳过占位块
    let o = suggest::original(&d);
    assert!(!suggest::has_suggestions(&o) && !suggest::has_pending(&o));
    assert_eq!(text(&o), ["The quick fox", "removed", ""]);

    // 接受全部
    let a = suggest::apply(&d, &|_| true, true);
    assert!(!suggest::has_suggestions(&a));
    assert_eq!(text(&a), ["The slow fox jumps", "added", "only", "", ""]);
    assert_eq!(a.content[3].ty, PENDING);
    assert_eq!(a.content[4].content, vec![]);

    // 接受 s1、拒绝 s2
    let x = suggest::apply(&d, &|id| id == "s1", true);
    let x = suggest::apply(&x, &|id| id == "s2", false);
    assert_eq!(text(&x), ["The slow fox", "added", "removed", "", "both"]);
    assert!(!suggest::has_suggestions(&x));
    // 只接受 s2：s1 的标记还在
    let y = suggest::apply(&d, &|id| id == "s2", true);
    assert!(suggest::has_suggestions(&y));
    assert_eq!(y.content.last().unwrap().content, vec![]);

    // 列出
    let g = suggest::groups(&d);
    assert_eq!(g.len(), 2);
    assert_eq!(g[0].id, "s1");
    assert_eq!(g[0].inserted, "slow  … added … both");
    assert_eq!(g[0].deleted, "quick ");
    assert_eq!(g[0].author["name"], "写作助手");
    assert_eq!(g[0].created_at, 1_764_900_000_000);
    assert_eq!(g[1].id, "s2");
    assert_eq!(g[1].inserted, " jumps … only");
    assert_eq!(g[1].deleted, "removed … both");
}
