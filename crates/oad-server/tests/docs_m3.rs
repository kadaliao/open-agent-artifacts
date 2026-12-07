//! M3 文档：修订建议（agent 用 edit_page / rewrite_page 的建议模式提，人接受、拒绝，SSE 和通知，不能伪造作者）、
//! 占位块（先建骨架再逐个换掉，搜索不收占位的说明）、导入导出（md / html / docx，图片存成附件，413、400）。
//! 见 docs/m3-contract.md §8–§10。设了 OAD_TEST_POSTGRES_URL 就跑在 Postgres 上。
mod common;
use common::*;
use futures_util::StreamExt;
use oad_core::{AuthConfig, Node};
use serde_json::{Value, json};
use std::time::Duration;

async fn read_events(
    res: reqwest::Response,
    prefix: &'static str,
    n: usize,
) -> Vec<(String, Value)> {
    let mut stream = res.bytes_stream();
    let mut buf = String::new();
    let mut out = Vec::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    while out.len() < n {
        let chunk = tokio::time::timeout_at(deadline, stream.next())
            .await
            .expect("等事件超时")
            .unwrap()
            .unwrap();
        buf.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(i) = buf.find("\n\n") {
            let block: String = buf.drain(..i + 2).collect();
            let mut ev = None;
            let mut data = String::new();
            for line in block.lines() {
                if let Some(e) = line.strip_prefix("event:") {
                    ev = Some(e.trim().to_string());
                } else if let Some(d) = line.strip_prefix("data:") {
                    data.push_str(d.trim());
                }
            }
            if let Some(ev) = ev.filter(|e| e.starts_with(prefix)) {
                out.push((ev, serde_json::from_str(&data).unwrap()));
            }
        }
    }
    out
}

/// 结果文字里的建议编号（`[^s:编号]`）。
fn sid_of(text: &str) -> String {
    let i = text
        .find("[^s:")
        .unwrap_or_else(|| panic!("没有建议编号：{text}"));
    text[i + 4..].split(']').next().unwrap().to_string()
}

/// 顶层块的纯文字。
fn texts(doc: &Node) -> Vec<String> {
    doc.content.iter().map(|b| b.plain_text()).collect()
}

fn has_mark(n: &Node, mark: &str) -> bool {
    n.marks.iter().any(|m| m.ty == mark) || n.content.iter().any(|c| has_mark(c, mark))
}

async fn notes(s: &Server, c: &reqwest::Client, token: &str) -> Vec<Value> {
    let (st, v) = json(
        c.get(s.api("/agent/notifications?limit=100"))
            .bearer_auth(token),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    v["notifications"].as_array().unwrap().clone()
}

async fn suggestions(s: &Server, c: &reqwest::Client, page: &str) -> Vec<Value> {
    let (st, v) = json(c.get(s.api(&format!("/pages/{page}/suggestions")))).await;
    assert_eq!(st, 200, "{v}");
    v.as_array().unwrap().clone()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn suggest_mode_accept_reject_and_notify() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let ws = s.ws_id();
    let page = page_with(
        &s,
        &c,
        "发布计划",
        "发布时间定在周五。\n\n负责人是小王。\n\n第三段不动。\n",
    )
    .await;
    let doc = s.server_doc(&page).await;
    let (b1, b2, b3) = (block_id(&doc, 0), block_id(&doc, 1), block_id(&doc, 2));
    let agents = s.api(&format!("/workspaces/{ws}/agents"));
    let (agent, token, _) = make_agent(c.post(&agents), "写作助手", "write", None).await;
    let (_, reader, _) = make_agent(c.post(&agents), "只读助手", "read", None).await;
    let m = mcp_client(&s, &token).await.unwrap();
    let sse = c
        .get(s.api(&format!("/workspaces/{ws}/events")))
        .send()
        .await
        .unwrap();
    let events = tokio::spawn(read_events(sse, "page.suggestions", 3));

    // 两次建议模式的改动：两组
    let (t, _) = call(&m, "read_page", json!({ "page_id": page })).await;
    let base = field(&t, "base");
    let (t, err) = call(
        &m,
        "edit_page",
        json!({ "page_id": page, "base": base, "mode": "suggest",
            "ops": [{ "op": "replace", "block": b1, "markdown": "发布时间定在下周一。" }] }),
    )
    .await;
    assert!(!err, "{t}");
    let s1 = sid_of(&t);
    let base = field(&t, "base");
    let (t, err) = call(
        &m,
        "edit_page",
        json!({ "page_id": page, "base": base, "mode": "suggest",
            "ops": [{ "op": "replace", "block": b2, "markdown": "负责人是小李。" }] }),
    )
    .await;
    assert!(!err, "{t}");
    let s2 = sid_of(&t);
    assert_ne!(s1, s2);
    // 第三组：整块删除和整块插入（一次调用里的几步共用一个编号）
    let base = field(&t, "base");
    let (t, err) = call(
        &m,
        "edit_page",
        json!({ "page_id": page, "base": base, "mode": "suggest",
            "ops": [{ "op": "delete", "block": b3 }, { "op": "append", "markdown": "新加的一段。" }] }),
    )
    .await;
    assert!(!err, "{t}");
    let s3 = sid_of(&t);
    // 同一块一次改两步：报错，什么都不改
    let (t, err) = call(
        &m,
        "edit_page",
        json!({ "page_id": page, "mode": "suggest",
            "ops": [{ "op": "replace", "block": b1, "markdown": "甲" }, { "op": "insert_after", "block": b1, "markdown": "乙" }] }),
    )
    .await;
    assert!(err, "{t}");

    // read_page 用 CriticMarkup 显示，正文还是原文
    let (t, _) = call(&m, "read_page", json!({ "page_id": page })).await;
    assert!(t.contains(&format!("{{--周五--}}[^s:{s1}]")), "{t}");
    assert!(t.contains(&format!("{{++下周一++}}[^s:{s1}]")), "{t}");
    assert!(
        t.contains(&format!("小{{--王--}}[^s:{s2}]{{++李++}}[^s:{s2}]")),
        "{t}"
    );
    assert!(t.contains(&format!("<?suggest delete s:{s3}?>")), "{t}");
    assert!(t.contains(&format!("<?suggest insert s:{s3}?>")), "{t}");
    assert_eq!(texts(&s.server_doc(&page).await).len(), 4);

    // 列表：三组，作者是 agent
    let list = suggestions(&s, &c, &page).await;
    assert_eq!(list.len(), 3, "{list:?}");
    assert_eq!(list[0]["id"], s1.as_str());
    assert_eq!(list[0]["author"]["id"], agent.as_str());
    assert_eq!(list[0]["author"]["kind"], "agent");
    assert_eq!(list[0]["inserted"], "下周一");
    assert_eq!(list[0]["deleted"], "周五");
    assert_eq!(list[0]["blocks"], json!([b1]));
    assert!(list[0]["created_at"].as_i64().unwrap() > 0);
    assert_eq!(list[1]["id"], s2.as_str());
    assert_eq!(list[2]["id"], s3.as_str());
    assert_eq!(list[2]["blocks"].as_array().unwrap().len(), 2);

    // 只读的 agent 不能处理；编号不存在 404
    let (st, _) = json(
        c.post(s.api(&format!("/pages/{page}/suggestions/{s1}/accept")))
            .bearer_auth(&reader),
    )
    .await;
    assert_eq!(st, 403);
    let (st, v) = json(c.post(s.api(&format!("/pages/{page}/suggestions/snope1234/accept")))).await;
    assert_eq!(st, 404, "{v}");

    // 接受一组、拒绝一组、其余全部拒绝
    let (st, v) = json(c.post(s.api(&format!("/pages/{page}/suggestions/{s1}/accept")))).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v, json!({ "ids": [s1], "action": "accept" }));
    let (st, v) = json(c.post(s.api(&format!("/pages/{page}/suggestions/{s2}/reject")))).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["ids"], json!([s2]));
    let (st, v) = json(
        c.post(s.api(&format!("/pages/{page}/suggestions/resolve")))
            .json(&json!({ "action": "reject" })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v, json!({ "ids": [s3], "action": "reject" }));
    // 没有了：再处理一次是空的
    let (_, v) = json(
        c.post(s.api(&format!("/pages/{page}/suggestions/resolve")))
            .json(&json!({ "action": "accept" })),
    )
    .await;
    assert_eq!(v["ids"], json!([]));

    let doc = s.server_doc(&page).await;
    assert_eq!(
        texts(&doc),
        ["发布时间定在下周一。", "负责人是小王。", "第三段不动。"]
    );
    assert!(!has_mark(&doc, "suggestInsert") && !has_mark(&doc, "suggestDelete"));
    assert!(
        doc.content
            .iter()
            .all(|b| b.attrs.get("suggestion").is_none())
    );
    assert!(suggestions(&s, &c, &page).await.is_empty());

    // read_page 里不再有 CriticMarkup
    let (t, _) = call(&m, "read_page", json!({ "page_id": page })).await;
    assert!(
        !t.contains("{++") && !t.contains("{--") && !t.contains("<?suggest"),
        "{t}"
    );
    assert!(t.contains("发布时间定在下周一。"), "{t}");

    // SSE：一次操作一条
    let evs = events.await.unwrap();
    assert_eq!(evs[0].1["page_id"], page.as_str());
    assert_eq!(evs[0].1["ids"], json!([s1]));
    assert_eq!(evs[0].1["action"], "accept");
    assert_eq!(evs[0].1["by"]["kind"], "user");
    assert_eq!(evs[1].1["action"], "reject");
    assert_eq!(evs[2].1["ids"], json!([s3]));

    // agent 每次操作收到一条通知（第四次没处理任何建议，不发）
    let ns: Vec<Value> = notes(&s, &c, &token)
        .await
        .into_iter()
        .filter(|n| n["type"] == "suggestion")
        .collect();
    assert_eq!(ns.len(), 3, "{ns:?}");
    assert_eq!(ns[0]["ids"], json!([s1]));
    assert_eq!(ns[0]["action"], "accept");
    assert_eq!(ns[0]["page_id"], page.as_str());
    assert_eq!(ns[0]["page"]["title"], "发布计划");
    assert_eq!(ns[0]["agent"]["id"], agent.as_str());
    assert!(
        ns[0]["prompt"].as_str().unwrap().contains("发布计划")
            && ns[0]["prompt"].as_str().unwrap().contains(&s1),
        "{}",
        ns[0]["prompt"]
    );
    assert_eq!(ns[1]["action"], "reject");
    let (t, _) = call(&m, "my_notifications", json!({})).await;
    assert!(t.contains(&s1), "{t}");

    // rewrite_page 的建议模式：按块对齐，只改变了的
    let (t, _) = call(&m, "read_page", json!({ "page_id": page })).await;
    let base = field(&t, "base");
    let (t, err) = call(
        &m,
        "rewrite_page",
        json!({ "page_id": page, "base": base, "mode": "suggest",
            "markdown": "发布时间定在下周一。\n\n负责人是小王和小李。\n\n第三段不动。\n" }),
    )
    .await;
    assert!(!err, "{t}");
    let s4 = sid_of(&t);
    let list = suggestions(&s, &c, &page).await;
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["id"], s4.as_str());
    assert_eq!(list[0]["inserted"], "和小李");
    let (t, _) = call(&m, "read_page", json!({ "page_id": page })).await;
    assert!(t.contains(&format!("{{++和小李++}}[^s:{s4}]")), "{t}");
    // 一样的内容：没有建议
    let base = field(&t, "base");
    let (t, err) = call(
        &m,
        "rewrite_page",
        json!({ "page_id": page, "base": base, "mode": "suggest",
            "markdown": "发布时间定在下周一。\n\n负责人是小王和小李。\n\n第三段不动。\n" }),
    )
    .await;
    assert!(!err && !t.contains("[^s:"), "{t}");
    // agent 自己也能用 HTTP 处理（自己的不给自己发通知）
    let (st, _) = json(
        c.post(s.api(&format!("/pages/{page}/suggestions/{s4}/accept")))
            .bearer_auth(&token),
    )
    .await;
    assert_eq!(st, 200);
    assert_eq!(texts(&s.server_doc(&page).await)[1], "负责人是小王和小李。");
    assert_eq!(
        notes(&s, &c, &token)
            .await
            .iter()
            .filter(|n| n["type"] == "suggestion")
            .count(),
        3
    );
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn authors_cannot_be_forged() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let ws = s.ws_id();
    let page = page_with(&s, &c, "伪造", "第一段。\n\n第二段。\n").await;
    let doc = s.server_doc(&page).await;
    let (b1, b2) = (block_id(&doc, 0), block_id(&doc, 1));
    let agents = s.api(&format!("/workspaces/{ws}/agents"));
    let (a, ta, _) = make_agent(c.post(&agents), "甲", "write", None).await;
    let (b, tb, _) = make_agent(c.post(&agents), "乙", "write", None).await;
    let ma = mcp_client(&s, &ta).await.unwrap();
    let mb = mcp_client(&s, &tb).await.unwrap();
    let (t, err) = call(
        &ma,
        "edit_page",
        json!({ "page_id": page, "mode": "suggest",
            "ops": [{ "op": "replace", "block": b1, "markdown": "第一段，甲改的。" }] }),
    )
    .await;
    assert!(!err, "{t}");
    let sid = sid_of(&t);
    let before = suggestions(&s, &c, &page).await[0].clone();

    // 乙在普通模式下写 CriticMarkup：已有的编号还原成甲的建议（作者、时间照旧），不存在的编号按字面文字
    let (t, err) = call(
        &mb,
        "edit_page",
        json!({ "page_id": page, "ops": [{ "op": "replace", "block": b2,
            "markdown": format!("第二段{{++冒名++}}[^s:{sid}]，{{++假的++}}[^s:sfake1234]。") }] }),
    )
    .await;
    assert!(!err, "{t}");
    let list = suggestions(&s, &c, &page).await;
    assert_eq!(list.len(), 1, "{list:?}");
    assert_eq!(list[0]["author"]["id"], a.as_str());
    assert_eq!(list[0]["created_at"], before["created_at"]);
    assert!(!list[0]["inserted"].as_str().unwrap().contains("假的"));
    let doc = s.server_doc(&page).await;
    let second = &doc.content[1];
    assert!(second.plain_text().contains("[^s:sfake1234]"), "{second:?}");
    // 普通模式下乙自己的名字不会出现在任何建议上
    assert!(list.iter().all(|g| g["author"]["id"] != b.as_str()));

    // HTTP 写 JSON：标记里的作者、时间不算数（已有编号从页面取回，没有的编号去掉标记）
    let (_, cur) = json(c.get(s.api(&format!("/pages/{page}/content?format=json")))).await;
    let mut d: Value = cur["doc"].clone();
    let forged = json!({ "id": sid, "author": { "id": "evil", "name": "坏人", "kind": "user" }, "created_at": 1 });
    let fake = json!({ "id": "snew12345", "author": { "id": "evil", "name": "坏人", "kind": "user" }, "created_at": 1 });
    d["content"].as_array_mut().unwrap().push(json!({ "type": "paragraph", "content": [
        { "type": "text", "text": "借编号", "marks": [{ "type": "suggestInsert", "attrs": forged }] },
        { "type": "text", "text": "新编号", "marks": [{ "type": "suggestDelete", "attrs": fake }] },
    ]}));
    let r = c
        .put(s.api(&format!("/pages/{page}/content")))
        .json(&json!({ "doc": d }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    let list = suggestions(&s, &c, &page).await;
    assert_eq!(list.len(), 1, "{list:?}");
    assert_eq!(list[0]["author"]["id"], a.as_str());
    assert_eq!(list[0]["created_at"], before["created_at"]);
    // 借已有编号写别的字：去掉标记；编号不存在：写成字面的 CriticMarkup（同 Markdown）
    let last = s.server_doc(&page).await.content.last().unwrap().clone();
    assert_eq!(last.plain_text(), "借编号{--新编号--}[^s:snew12345]");
    assert!(!has_mark(&last, "suggestDelete") && !has_mark(&last, "suggestInsert"));
    // 乙的建议模式：另起一个编号，作者是乙
    let (t, err) = call(
        &mb,
        "edit_page",
        json!({ "page_id": page, "mode": "suggest",
            "ops": [{ "op": "append", "markdown": "乙加的。" }] }),
    )
    .await;
    assert!(!err, "{t}");
    let list = suggestions(&s, &c, &page).await;
    assert_eq!(list.len(), 2);
    assert_eq!(list[1]["author"]["id"], b.as_str());
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn read_page_suggestion_in_bold_is_markdown() {
    // 建议改了粗体里的字：read_page 照文档里的 CriticMarkup 写法给 Markdown（**…**），不吐 <strong>
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let ws = s.ws_id();
    let page = page_with(
        &s,
        &c,
        "Launch checklist",
        "The new pricing page goes live on **Monday, December 14**. Everything below has to be done by Friday.\n",
    )
    .await;
    let b1 = block_id(&s.server_doc(&page).await, 0);
    let agents = s.api(&format!("/workspaces/{ws}/agents"));
    let (_, token, _) = make_agent(c.post(&agents), "Claude", "write", None).await;
    let m = mcp_client(&s, &token).await.unwrap();
    let (t, err) = call(
        &m,
        "edit_page",
        json!({ "page_id": page, "mode": "suggest", "ops": [{ "op": "replace", "block": b1,
            "markdown": "The new pricing page goes live on **Tuesday, December 15**, after the billing freeze. Everything below has to be done by Friday." }] }),
    )
    .await;
    assert!(!err, "{t}");
    let sid = sid_of(&t);
    let (t, err) = call(&m, "read_page", json!({ "page_id": page })).await;
    assert!(!err, "{t}");
    assert!(!t.contains("<strong>"), "{t}");
    let want = format!(
        "The new pricing page goes live on {{--**Monday**--}}[^s:{sid}]{{++**Tuesday**++}}[^s:{sid}]**, December {{--14--}}[^s:{sid}]{{++15++}}[^s:{sid}]**{{++, after the billing freeze++}}[^s:{sid}]. Everything below"
    );
    assert!(t.contains(&want), "{t}");
    // 不连着的几处插入在列表的摘要里用 … 隔开
    let list = suggestions(&s, &c, &page).await;
    assert_eq!(
        list[0]["inserted"],
        "Tuesday … 15, after the billing freeze"
    );
    assert_eq!(list[0]["deleted"], "Monday … 14");
    s.stop().await;
}

async fn search(s: &Server, c: &reqwest::Client, q: &str) -> Vec<Value> {
    let (st, v) = json(
        c.get(s.api(&format!("/workspaces/{}/search", s.ws_id())))
            .query(&[("q", q)]),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    v["results"].as_array().unwrap().clone()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn placeholders_skeleton_then_fill() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let ws = s.ws_id();
    let agents = s.api(&format!("/workspaces/{ws}/agents"));
    let (agent, token, _) = make_agent(c.post(&agents), "写作助手", "write", None).await;
    let m = mcp_client(&s, &token).await.unwrap();
    let (t, err) = call(
        &m,
        "create_page",
        json!({ "title": "季度复盘", "markdown":
            "<?pending overview zebrafish?>\n\n<?pending wins narwhal?>\n\n<?pending next quarter okapi?>\n" }),
    )
    .await;
    assert!(!err, "{t}");
    let page = field(&t, "page_id");
    let doc = s.server_doc(&page).await;
    assert_eq!(doc.content.len(), 3);
    for (b, intent) in
        doc.content
            .iter()
            .zip(["overview zebrafish", "wins narwhal", "next quarter okapi"])
    {
        assert_eq!(b.ty, "pending");
        assert_eq!(b.attr_str("intent"), Some(intent));
        assert_eq!(b.attrs["author"]["id"], agent.as_str());
        assert_eq!(b.attrs["author"]["kind"], "agent");
        assert!(b.attrs["created_at"].as_i64().unwrap() > 0);
        assert!(b.attr_str("id").is_some());
    }
    let p1 = block_id(&doc, 0);
    let created = doc.content[0].attrs["created_at"].clone();

    // 给 agent 的说明
    let (g, err) = call(&m, "artifact_guide", json!({ "topic": "docs" })).await;
    assert!(
        !err && g.contains("<?pending") && g.contains("mode: \"suggest\""),
        "{g}"
    );
    // read_page 显示占位，带块编号
    let (t, _) = call(&m, "read_page", json!({ "page_id": page })).await;
    assert!(
        t.contains(&format!("⟦{p1}⟧\n<?pending overview zebrafish?>")),
        "{t}"
    );
    let base = field(&t, "base");
    // 回写读到的占位：作者、时间不变
    let (t, err) = call(
        &m,
        "edit_page",
        json!({ "page_id": page, "base": base, "ops": [
            { "op": "replace", "block": p1, "markdown": "## Overview\n\nThe walrus report is done." }
        ] }),
    )
    .await;
    assert!(!err, "{t}");
    let doc = s.server_doc(&page).await;
    assert_eq!(doc.content[0].ty, "heading");
    assert_eq!(doc.content[2].ty, "pending");
    assert_eq!(doc.content.len(), 4);
    let (t, _) = call(&m, "read_page", json!({ "page_id": page })).await;
    assert!(
        t.contains("The walrus report is done.") && t.contains("<?pending wins narwhal?>"),
        "{t}"
    );

    // 搜索：正文找得到，占位的说明找不到
    eventually("正文进了索引", async || {
        !search(&s, &c, "walrus").await.is_empty()
    })
    .await;
    assert!(search(&s, &c, "narwhal").await.is_empty());
    assert!(search(&s, &c, "okapi").await.is_empty());

    // 人写占位：作者是人
    let human = page_with(&s, &c, "人写的", "<?pending 这里补一张图?>\n").await;
    let hd = s.server_doc(&human).await;
    assert_eq!(hd.content[0].ty, "pending");
    assert_eq!(hd.content[0].attrs["author"]["kind"], "user");
    // 别人原样回写占位块（编号对得上）：作者、时间还是原来的
    let (_, cur) = json(c.get(s.api(&format!("/pages/{page}/content")))).await;
    let md = cur["markdown"].as_str().unwrap().to_string();
    let r = c
        .put(s.api(&format!("/pages/{page}/content")))
        .json(&json!({ "markdown": md }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    let doc = s.server_doc(&page).await;
    let p = doc.content.iter().find(|b| b.ty == "pending").unwrap();
    assert_eq!(p.attrs["author"]["id"], agent.as_str());
    let _ = created;

    // 导出跳过占位
    let r = c
        .get(s.api(&format!("/pages/{page}/export?format=md")))
        .send()
        .await
        .unwrap();
    let md = r.text().await.unwrap();
    assert!(md.contains("The walrus report is done."), "{md}");
    assert!(!md.contains("pending") && !md.contains("narwhal"), "{md}");
    s.stop().await;
}

fn png(w: u32, h: u32) -> Vec<u8> {
    let img = image::RgbImage::from_fn(w, h, |x, y| {
        image::Rgb([(x % 256) as u8, (y % 256) as u8, 128])
    });
    let mut v = Vec::new();
    img.write_to(&mut std::io::Cursor::new(&mut v), image::ImageFormat::Png)
        .unwrap();
    v
}

async fn upload(s: &Server, c: &reqwest::Client, name: &str, data: Vec<u8>) -> String {
    let form = reqwest::multipart::Form::new().part(
        "file",
        reqwest::multipart::Part::bytes(data).file_name(name.to_string()),
    );
    let (st, v) = json(
        c.post(s.api(&format!("/workspaces/{}/files", s.ws_id())))
            .multipart(form),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    v["url"].as_str().unwrap().to_string()
}

fn count(n: &Node, ty: &str) -> usize {
    (n.ty == ty) as usize + n.content.iter().map(|c| count(c, ty)).sum::<usize>()
}

fn find<'a>(n: &'a Node, ty: &str) -> Option<&'a Node> {
    if n.ty == ty {
        return Some(n);
    }
    n.content.iter().find_map(|c| find(c, ty))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn export_md_html_docx() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let ws = s.ws_id();
    let img = upload(&s, &c, "图.png", png(40, 30)).await;
    // 内嵌一个数据库视图
    let (st, v) = json(
        c.post(s.api(&format!("/workspaces/{ws}/databases")))
            .json(&json!({ "title": "任务表", "schema": { "props": [
                { "name": "任务", "type": "title" }, { "name": "数量", "type": "number" } ] } })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let db = v["page"]["id"].as_str().unwrap().to_string();
    let (st, v) = json(
        c.post(s.api(&format!("/databases/{db}/rows")))
            .json(&json!({ "rows": [{ "props": { "任务": "写周报", "数量": 3 } }] })),
    )
    .await;
    assert!(st == 200 || st == 201, "{v}");
    let md = format!(
        "# 一级标题\n\n普通的 **粗** *斜* ~~删~~ `代码` [链接](https://example.com/a) 段落。\n\n\
- 甲\n- 乙\n  - 乙的子项\n\n1. 一\n2. 二\n\n- [ ] 待办\n- [x] 已办\n\n> 引用的话\n\n```rust\nfn main() {{}}\n```\n\n\
| 名字 | 值 |\n| --- | --- |\n| 甲 | 1 |\n\n![小图]({img})\n\n---\n\n交付在周五。\n\nhttp://localhost/p/{db}\n"
    );
    let page = page_with(&s, &c, "导出：测试/一", &md).await;
    // 加一组建议、一个占位：导出时都不出现
    let agents = s.api(&format!("/workspaces/{ws}/agents"));
    let (_, token, _) = make_agent(c.post(&agents), "助手", "write", None).await;
    let m = mcp_client(&s, &token).await.unwrap();
    let doc = s.server_doc(&page).await;
    let last_p = doc
        .content
        .iter()
        .find(|b| b.plain_text() == "交付在周五。")
        .unwrap()
        .attr_str("id")
        .unwrap()
        .to_string();
    let (t, err) = call(
        &m,
        "edit_page",
        json!({ "page_id": page, "mode": "suggest", "ops": [
            { "op": "replace", "block": last_p, "markdown": "交付在下周一。" } ] }),
    )
    .await;
    assert!(!err, "{t}");
    let (t, err) = call(
        &m,
        "edit_page",
        json!({ "page_id": page, "ops": [{ "op": "append", "markdown": "<?pending 结尾写总结?>" }] }),
    )
    .await;
    assert!(!err, "{t}");
    let origin = format!("http://{}", s.addr);

    // md：原文、绝对地址、标题在最前面，文件名用标题
    let r = c
        .get(s.api(&format!("/pages/{page}/export?format=md")))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);
    assert!(
        r.headers()["content-type"]
            .to_str()
            .unwrap()
            .starts_with("text/markdown")
    );
    let cd = r.headers()["content-disposition"]
        .to_str()
        .unwrap()
        .to_string();
    assert!(cd.starts_with("attachment;"), "{cd}");
    // 斜杠不能进文件名；中文走 filename*
    assert!(
        cd.contains(
            "filename*=UTF-8''%E5%AF%BC%E5%87%BA%EF%BC%9A%E6%B5%8B%E8%AF%95%20%E4%B8%80.md"
        ),
        "{cd}"
    );
    let out = r.text().await.unwrap();
    assert!(out.starts_with("# 导出：测试/一\n\n# 一级标题\n"), "{out}");
    assert!(out.contains(&format!("![小图]({origin}{img})")), "{out}");
    assert!(out.contains("交付在周五。"), "{out}");
    assert!(
        !out.contains("下周一") && !out.contains("{--") && !out.contains("<?"),
        "{out}"
    );
    assert!(out.contains(&format!("http://localhost/p/{db}")), "{out}");
    // md 往返：导回来的正文和原文一样
    let (st, p2) = json(
        c.post(s.api(&format!("/workspaces/{ws}/import")))
            .header("content-type", "text/markdown")
            .body(out.clone()),
    )
    .await;
    assert_eq!(st, 201, "{p2}");
    assert_eq!(p2["title"], "导出：测试/一");
    let back = s.server_doc(p2["id"].as_str().unwrap()).await;
    let orig = oad_markdown::suggest::original(&s.server_doc(&page).await);
    let strip = |n: &Node| {
        let mut n = n.clone();
        fn go(n: &mut Node) {
            n.attrs.remove("id");
            if let Some(v) = n.attrs.get("src").and_then(Value::as_str)
                && let Some(i) = v.find("/api/")
            {
                let mut v = v[i..].to_string();
                // 导入时把引用的文件复制一份归到新页面（M5 安全修复），编号换了
                for id in oad_core::media::file_ids_in_text(&v.clone()) {
                    v = v.replace(&id, "<文件>");
                }
                n.attrs.insert("src".into(), v.into());
            }
            if let Some(v) = n.attrs.get("url").and_then(Value::as_str)
                && let Some(i) = v.find("/p/")
            {
                let v = v[i..].to_string();
                n.attrs.insert("url".into(), v.into());
            }
            n.content.iter_mut().for_each(go);
        }
        go(&mut n);
        oad_markdown::serialize(&n)
    };
    assert_eq!(strip(&back), strip(&orig));

    // html：独立文件，内联样式，绝对地址，没有建议标记
    let r = c
        .get(s.api(&format!("/pages/{page}/export?format=html")))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);
    assert!(
        r.headers()["content-disposition"]
            .to_str()
            .unwrap()
            .contains(".html")
    );
    let html = r.text().await.unwrap();
    assert!(html.starts_with("<!DOCTYPE html>"), "{html}");
    assert!(html.contains("<style>") && html.contains("<title>导出：测试/一</title>"));
    assert!(html.contains(&format!("src=\"{origin}{img}")), "{html}");
    assert!(!html.contains("<ins") && !html.contains("下周一"), "{html}");

    // docx：用 docx 库读回来，标题、列表、表格、图片、数据库视图都在
    let r = c
        .get(s.api(&format!("/pages/{page}/export?format=docx")))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);
    assert!(
        r.headers()["content-type"]
            .to_str()
            .unwrap()
            .contains("wordprocessingml")
    );
    let data = r.bytes().await.unwrap().to_vec();
    let got = oad_core::docx::read(&data).unwrap();
    assert_eq!(got.title.as_deref(), Some("导出：测试/一"));
    let d = &got.doc;
    let h = find(d, "heading").unwrap();
    assert_eq!(h.plain_text(), "一级标题");
    assert_eq!(h.attr_i64("level"), Some(1));
    assert!(count(d, "bulletList") >= 2, "{d:?}");
    assert_eq!(count(d, "orderedList"), 1);
    assert_eq!(count(d, "taskList"), 1);
    assert_eq!(count(d, "blockquote"), 1);
    assert_eq!(count(d, "codeBlock"), 1);
    assert_eq!(count(d, "horizontalRule"), 1);
    assert_eq!(count(d, "image"), 1);
    assert_eq!(got.images.len(), 1);
    assert_eq!(count(d, "table"), 2, "正文的表格和数据库视图");
    let text = d.plain_text();
    assert!(text.contains("写周报"), "数据库的行：{text}");
    assert!(text.contains("交付在周五。") && !text.contains("下周一") && !text.contains("总结"));
    let para = d
        .content
        .iter()
        .find(|b| b.plain_text().starts_with("普通的"))
        .unwrap();
    for mk in ["bold", "italic", "strike", "code", "link"] {
        assert!(has_mark(para, mk), "{mk}: {para:?}");
    }

    // 不支持的格式 400；没权限的看不到
    let (st, _) = json(c.get(s.api(&format!("/pages/{page}/export?format=pdf")))).await;
    assert_eq!(st, 400);
    let (st, _) = json(c.get(s.api("/pages/nonexistent1/export?format=md"))).await;
    assert_eq!(st, 404);
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn import_md_docx_limits() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let ws = s.ws_id();
    let import = s.api(&format!("/workspaces/{ws}/import"));
    let (st, parent) = json(
        c.post(s.api(&format!("/workspaces/{ws}/pages")))
            .json(&json!({ "title": "放这里" })),
    )
    .await;
    assert_eq!(st, 201);
    let parent = parent["id"].as_str().unwrap().to_string();

    // md：标题取第一个一级标题，parent_id 生效
    let (st, p) = json(
        c.post(&import)
            .query(&[("parent_id", parent.as_str())])
            .header("content-type", "text/markdown; charset=utf-8")
            .body("# 导入的标题\n\n正文第一段。\n\n- 一\n- 二\n"),
    )
    .await;
    assert_eq!(st, 201, "{p}");
    assert_eq!(p["title"], "导入的标题");
    assert_eq!(p["parent_id"], parent.as_str());
    let id = p["id"].as_str().unwrap();
    let (_, v) = json(c.get(s.api(&format!("/pages/{id}/content")))).await;
    assert_eq!(v["markdown"], "正文第一段。\n\n- 一\n- 二\n");
    // 给了 title 用它；没有一级标题时用文件名（按扩展名认格式）
    let (st, p) = json(
        c.post(&import)
            .query(&[("title", "自己起的")])
            .header("content-type", "text/markdown")
            .body("# 文里的\n"),
    )
    .await;
    assert_eq!(st, 201);
    assert_eq!(p["title"], "自己起的");
    let (st, p) = json(
        c.post(&import)
            .query(&[("filename", "会议记录.md")])
            .header("content-type", "application/octet-stream")
            .body("只有正文。\n"),
    )
    .await;
    assert_eq!(st, 201, "{p}");
    assert_eq!(p["title"], "会议记录");
    // 认不出格式
    let (st, _) = json(
        c.post(&import)
            .header("content-type", "application/pdf")
            .body("x"),
    )
    .await;
    assert_eq!(st, 400);

    // docx：用服务器自己的写法生成一个带图片的 Word
    let pic = oad_core::docx::to_png(&png(64, 48)).unwrap();
    let src = "/api/v1/files/abcdefabcdef/pic.png";
    let assets = oad_core::docx::Assets {
        images: [(src.to_string(), pic)].into_iter().collect(),
        ..Default::default()
    };
    let doc = oad_markdown::parse(&format!(
        "## 第一节\n\n带 **粗体** 的段落。\n\n- 甲\n- 乙\n\n| 列 | 值 |\n| --- | --- |\n| 甲 | 1 |\n\n![插图]({src})\n"
    ));
    let word = oad_core::docx::write("Word 标题", &doc, &assets).unwrap();
    let form = reqwest::multipart::Form::new().part(
        "file",
        reqwest::multipart::Part::bytes(word.clone())
            .file_name("报告.docx")
            .mime_str("application/octet-stream")
            .unwrap(),
    );
    let (st, p) = json(c.post(&import).multipart(form)).await;
    assert_eq!(st, 201, "{p}");
    assert_eq!(p["title"], "Word 标题");
    let id = p["id"].as_str().unwrap().to_string();
    let d = s.server_doc(&id).await;
    assert_eq!(d.content[0].ty, "heading");
    assert_eq!(d.content[0].plain_text(), "第一节");
    assert_eq!(count(&d, "bulletList"), 1);
    assert_eq!(count(&d, "table"), 1);
    assert!(has_mark(&d, "bold"));
    // 图片存成这一页的附件
    let img = find(&d, "image").unwrap();
    let url = img.attr_str("src").unwrap().to_string();
    assert!(url.starts_with("/api/v1/files/"), "{url}");
    let fid = url
        .trim_start_matches("/api/v1/files/")
        .split('/')
        .next()
        .unwrap()
        .to_string();
    let f = s.core.storage.file(&fid).await.unwrap().unwrap();
    assert_eq!(f.workspace_id, ws);
    eventually("图片记成页面的附件", async || {
        s.core.storage.page_uses_file(&id, &fid).await.unwrap()
    })
    .await;
    let r = c
        .get(format!("http://{}{url}", s.addr))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);
    assert!(
        r.headers()["content-type"]
            .to_str()
            .unwrap()
            .starts_with("image/")
    );
    // 原始正文 + Content-Type 也行；没有 Title 样式时用 filename
    let plain =
        oad_core::docx::write("", &oad_markdown::parse("一段话。\n"), &Default::default()).unwrap();
    let (st, p) = json(
        c.post(&import)
            .query(&[("filename", "纪要.docx")])
            .header(
                "content-type",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
            .body(plain),
    )
    .await;
    assert_eq!(st, 201, "{p}");
    assert_eq!(p["title"], "纪要");

    // 坏的 docx：400 invalid_document；不是 UTF-8 的 md 也是
    let (st, e) = json(
        c.post(&import)
            .query(&[("filename", "坏的.docx")])
            .body(b"PK\x03\x04 not really a zip".to_vec()),
    )
    .await;
    assert_eq!(st, 400, "{e}");
    assert_eq!(e["error"]["code"], "invalid_document");
    let (st, e) = json(
        c.post(&import)
            .header("content-type", "text/markdown")
            .body(vec![0xff, 0xfe, 0x00, 0x41]),
    )
    .await;
    assert_eq!(st, 400, "{e}");
    assert_eq!(e["error"]["code"], "invalid_document");

    // 太大：413 too_large（客户端还在写的话可能看到的是连接断了）
    let big = vec![b'a'; (20 << 20) + 1];
    match c
        .post(&import)
        .header("content-type", "text/markdown")
        .body(big.clone())
        .send()
        .await
    {
        Ok(r) => {
            assert_eq!(r.status().as_u16(), 413);
            let v: Value = r.json().await.unwrap();
            assert_eq!(v["error"]["code"], "too_large");
        }
        Err(e) => assert!(e.is_request(), "{e}"),
    }
    let headers = axum::http::HeaderMap::new();
    let who = s
        .core
        .authenticate(&oad_core::AuthRequest {
            headers: &headers,
            query_token: None,
        })
        .await
        .unwrap()
        .unwrap();
    let err = s
        .core
        .import_page(
            &ws,
            &who,
            None,
            None,
            oad_core::transfer::ImportFormat::Md,
            big,
            None,
        )
        .await
        .unwrap_err();
    assert_eq!(err.code(), "too_large");
    s.stop().await;
}
