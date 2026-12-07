//! 矩阵测试（docs/m5-contract.md §8 第 1 条）：一个没有权限的成员，对每个涉及节点的接口都拿到 404，和节点不存在一样。
//!
//! - HTTP：读 `docs/openapi.json`，列出所有接口；路径参数用属于受限节点的真实编号（页面、块、版本、建议、评论串、评论、
//!   回收站里的子页、库、行、视图、作品、作品的集合和行、状态键、文件）填上，每个方法发一个最小的合法请求。
//! - 同步、room 两个 WebSocket 单独连，看拒绝的原因是 not_found。
//! - MCP：`tools/list` 列出所有工具，没有权限的 agent 逐个调，结果要报“不存在”。
//! - 不涉及节点的接口、工具列在白名单里；既不在白名单、又填不上参数的接口或工具让测试失败（新加的接口要在这里登记）。
mod common;
use common::*;
use futures_util::StreamExt;
use oad_core::AuthConfig;
use serde_json::{Value, json};
use std::time::Duration;
use tokio_tungstenite::tungstenite::Message as WsMsg;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;

const SECRET: &str = "header-secret";
const OPENAPI: &str = include_str!("../../../docs/openapi.json");

/// 不涉及节点的接口（路径前缀）。工作区级的列表、搜索、事件流的过滤在 tests/access.rs 里测。
const HTTP_NOT_NODE: &[&str] = &[
    "/agent/notifications", // agent 自己的通知（按节点过滤，见 access.rs）
    "/agents/",             // agent 管理
    "/auth/",               // 登录
    "/files/sign",          // 批量签名：看不到的不签（见 access.rs）
    "/groups/",             // 用户组
    "/invites/",            // 邀请
    "/me",                  // 自己
    "/media/",              // 转存的外链图片（按 hash，不属于节点）
    "/unfurl",              // 链接卡片（看不到的库、文件当不存在，见 access.rs）
    "/workspaces/",         // 工作区级
    "/openapi.json",
];

/// WebSocket：单独测。
const WEBSOCKETS: &[&str] = &["/sync/{page_id}", "/artifacts/{id}/room"];

/// 不涉及节点的 MCP 工具。列表类的（list_pages、search_pages）另外检查结果里没有受限节点。
const MCP_NOT_NODE: &[&str] = &[
    "search_pages",
    "list_pages",
    "upload_file",
    "artifact_guide",
    "describe_capabilities",
    "my_notifications",
    "list_types",
    "describe_type",
    "list_groups",
];

fn as_user(r: reqwest::RequestBuilder, id: &str) -> reqwest::RequestBuilder {
    r.header("X-OAD-Secret", SECRET)
        .header("X-OAD-User-Id", id)
        .header("X-OAD-User-Name", id)
}

/// 受限节点和属于它的各种真实编号。
struct Fixture {
    page: String,
    block: String,
    version: String,
    sid: String,
    thread: String,
    comment: String,
    trashed: String,
    db: String,
    row: String,
    view: String,
    artifact: String,
    collection: String,
    arow: String,
    state_key: String,
    file: String,
}

impl Fixture {
    /// 把路径参数换成真实编号；有填不上的返回 None。
    fn fill(&self, path: &str) -> Option<String> {
        let reps: Vec<(&str, &str)> = if path.starts_with("/pages/{id}") {
            vec![
                ("{id}", &self.page),
                ("{block_id}", &self.block),
                ("{v}", &self.version),
                ("{sid}", &self.sid),
            ]
        } else if path.starts_with("/artifacts/{id}") {
            vec![
                ("{id}", &self.artifact),
                ("{collection}", &self.collection),
                ("{row}", &self.arow),
                ("{seq}", "1"),
                ("{key}", &self.state_key),
                ("{path}", "index.html"),
            ]
        } else if path.starts_with("/databases/{id}") {
            vec![
                ("{id}", &self.db),
                ("{row}", &self.row),
                ("{key}", "k"),
                ("{view}", &self.view),
            ]
        } else if path.starts_with("/threads/{id}") {
            vec![("{id}", &self.thread)]
        } else if path.starts_with("/comments/{id}") {
            vec![("{id}", &self.comment)]
        } else if path.starts_with("/trash/{id}") {
            vec![("{id}", &self.trashed)]
        } else if path.starts_with("/files/{id}") {
            vec![("{id}", &self.file), ("{name}", "plan.txt")]
        } else if path.starts_with("/sync/{page_id}") {
            vec![("{page_id}", &self.page)]
        } else {
            vec![]
        };
        let mut out = path.to_string();
        for (k, v) in reps {
            out = out.replace(k, v);
        }
        (!out.contains('{')).then_some(out)
    }
}

/// 各接口最小的合法请求体（没列的：POST / PUT / PATCH 发 `{}`，GET / DELETE 不带）。
fn body(method: &str, path: &str, f: &Fixture) -> Option<Value> {
    let b = match (method, path) {
        ("put", "/pages/{id}/access") => json!({ "inherit": true }),
        ("put", "/artifacts/{id}/capabilities") => json!({ "capabilities": {} }),
        ("post", "/artifacts/{id}/db/{collection}") => json!({ "data": { "x": 1 } }),
        ("patch" | "put", "/artifacts/{id}/db/{collection}/{row}") => json!({ "data": { "x": 2 } }),
        ("post", "/artifacts/{id}/edit") => {
            json!({ "base_version": 1, "edits": [{ "old_text": "x", "new_text": "y" }] })
        }
        ("post", "/artifacts/{id}/sample") => json!({ "prompt": "hi" }),
        ("put", "/artifacts/{id}/state/{key}") => json!({ "value": 2 }),
        ("post", "/artifacts/{id}/versions") => json!({ "base_version": 1, "files": [] }),
        ("patch", "/comments/{id}") => json!({ "body": "改" }),
        ("post", "/files/{id}/copy") => json!({ "page_id": f.page }),
        ("post", "/databases/{id}/history/undo" | "/databases/{id}/schema/undo") => {
            json!({ "seq": 1 })
        }
        ("patch", "/databases/{id}/rows") => {
            json!({ "ops": [{ "row_id": f.row, "set": {} }] })
        }
        ("post", "/databases/{id}/rows") => json!({ "rows": [{ "props": {} }] }),
        ("delete", "/databases/{id}/rows") => json!({ "ids": [f.row] }),
        ("patch", "/databases/{id}/schema") => json!({ "ops": [] }),
        ("put", "/databases/{id}/views") => json!({ "views": [] }),
        ("patch", "/pages/{id}") => json!({ "title": "改" }),
        ("post", "/pages/{id}/blocks") | ("put", "/pages/{id}/blocks/{block_id}") => {
            json!({ "markdown": "x" })
        }
        ("post", "/pages/{id}/comments" | "/threads/{id}/comments") => json!({ "body": "x" }),
        ("put", "/pages/{id}/content") => json!({ "markdown": "x" }),
        ("post", "/pages/{id}/suggestions/resolve") => json!({ "action": "accept" }),
        ("patch", "/threads/{id}") => json!({ "resolved": true }),
        ("post" | "put" | "patch", _) => json!({}),
        _ => return None,
    };
    Some(b)
}

async fn setup(s: &Server, c: &reqwest::Client) -> (Fixture, String) {
    let ws = s.ws_id();
    for u in ["alice", "carol"] {
        let (st, _) = json(as_user(c.get(s.api("/me")), u)).await;
        assert_eq!(st, 200);
    }
    let post = |path: String, body: Value| {
        let c = c.clone();
        let url = s.api(&path);
        async move {
            let (st, v) = json(as_user(c.post(url), "alice").json(&body)).await;
            assert!(st == 200 || st == 201, "{path}: {v}");
            v
        }
    };
    let page = post(
        format!("/workspaces/{ws}/pages"),
        json!({ "title": "受限" }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    // 文件：上传后写进正文
    let form = reqwest::multipart::Form::new().part(
        "file",
        reqwest::multipart::Part::bytes(b"secret plan".to_vec()).file_name("plan.txt"),
    );
    let (st, f) =
        json(as_user(c.post(s.api(&format!("/workspaces/{ws}/files"))), "alice").multipart(form))
            .await;
    assert_eq!(st, 201, "{f}");
    let file = f["id"].as_str().unwrap().to_string();
    let url = f["url"].as_str().unwrap().to_string();
    let (st, v) = json(
        as_user(c.put(s.api(&format!("/pages/{page}/content"))), "alice")
            .json(&json!({ "markdown": format!("第一段\n\n第二段\n\n[附件]({url})\n") })),
    )
    .await;
    assert!(st == 200 || st == 204, "{v}");
    let doc = s.server_doc(&page).await;
    let block = block_id(&doc, 0);
    let version = post(
        format!("/pages/{page}/versions"),
        json!({ "label": "一版" }),
    )
    .await["id"]
        .to_string()
        .trim_matches('"')
        .to_string();
    // 建议：helper agent 在还能看的时候提一条
    let (_, token, _) = make_agent(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/agents"))), "alice"),
        "helper",
        "write",
        None,
    )
    .await;
    let m = mcp_client(s, &token).await.unwrap();
    let (t, _) = call(&m, "read_page", json!({ "page_id": page })).await;
    let base = field(&t, "base");
    let (t, err) = call(
        &m,
        "edit_page",
        json!({ "page_id": page, "base": base, "mode": "suggest",
            "ops": [{ "op": "replace", "block": block, "markdown": "改过的第一段" }] }),
    )
    .await;
    assert!(!err, "{t}");
    let i = t.find("[^s:").unwrap_or_else(|| panic!("{t}"));
    let sid = t[i + 4..].split(']').next().unwrap().to_string();
    let th = post(format!("/pages/{page}/comments"), json!({ "body": "评论" })).await;
    let thread = th["id"].as_str().unwrap().to_string();
    let comment = th["comments"][0]["id"].as_str().unwrap().to_string();
    let trashed = post(
        format!("/workspaces/{ws}/pages"),
        json!({ "title": "删掉的子页", "parent_id": page }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let (st, _) = json(as_user(
        c.delete(s.api(&format!("/pages/{trashed}"))),
        "alice",
    ))
    .await;
    assert_eq!(st, 200);
    let d = post(
        format!("/workspaces/{ws}/databases"),
        json!({ "title": "库", "parent_id": page }),
    )
    .await;
    let db = d["page"]["id"].as_str().unwrap().to_string();
    let view = d["views"][0]["id"].as_str().unwrap().to_string();
    let row = post(
        format!("/databases/{db}/rows"),
        json!({ "rows": [{ "props": {} }] }),
    )
    .await["ids"][0]
        .as_str()
        .unwrap()
        .to_string();
    let a = post(
        format!("/workspaces/{ws}/artifacts"),
        json!({
            "title": "作品", "parent_id": page,
            "files": [{ "path": "index.html", "content": "<!DOCTYPE html><html><body>x</body></html>" }],
            "capabilities": { "state": {}, "room": {}, "db": { "collections": { "c": { "read": "all" } } } }
        }),
    )
    .await;
    let artifact = a["id"].as_str().unwrap().to_string();
    let (st, v) = json(
        as_user(
            c.put(s.api(&format!("/artifacts/{artifact}/state/k1"))),
            "alice",
        )
        .json(&json!({ "value": 1 })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let arow = post(
        format!("/artifacts/{artifact}/db/c"),
        json!({ "data": { "x": 1 } }),
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    // 最后把页面设成只有管理员能看：下面的库、作品、行、子页都跟着
    let (st, v) = json(
        as_user(c.put(s.api(&format!("/pages/{page}/access"))), "alice")
            .json(&json!({ "inherit": false, "general": "none", "grants": [] })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    (
        Fixture {
            page,
            block,
            version,
            sid,
            thread,
            comment,
            trashed,
            db,
            row,
            view,
            artifact,
            collection: "c".into(),
            arow,
            state_key: "k1".into(),
            file,
        },
        token,
    )
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn no_access_is_not_found_everywhere() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(
        dir.path(),
        AuthConfig::Header {
            secret: SECRET.into(),
        },
        fast_hub(),
    )
    .await;
    let c = http();
    let (f, token) = setup(&s, &c).await;
    let spec: Value = serde_json::from_str(OPENAPI).unwrap();

    // 管理员能看到：用 alice 的 GET 确认填的编号是真的（不是因为编号不对才 404）
    for p in [
        format!("/pages/{}", f.page),
        format!("/pages/{}/blocks/{}", f.page, f.block),
        format!("/pages/{}/versions/{}", f.page, f.version),
        format!("/databases/{}", f.db),
        format!("/artifacts/{}/db/c/{}", f.artifact, f.arow),
        format!("/artifacts/{}/state/k1", f.artifact),
        format!("/files/{}", f.file),
    ] {
        let st = as_user(c.get(s.api(&p)), "alice")
            .send()
            .await
            .unwrap()
            .status();
        assert_eq!(st, 200, "alice {p}");
    }

    let mut failures = Vec::new();
    let mut covered = 0;
    for (path, item) in spec["paths"].as_object().unwrap() {
        if HTTP_NOT_NODE.iter().any(|p| path.starts_with(p)) || WEBSOCKETS.contains(&path.as_str())
        {
            continue;
        }
        let Some(real) = f.fill(path) else {
            failures.push(format!(
                "{path}：参数填不上（新接口？登记到白名单或 Fixture）"
            ));
            continue;
        };
        for (method, _) in item.as_object().unwrap() {
            let m = method.as_str();
            let mut req = match m {
                "get" => c.get(s.api(&real)),
                "post" => c.post(s.api(&real)),
                "put" => c.put(s.api(&real)),
                "patch" => c.patch(s.api(&real)),
                "delete" => c.delete(s.api(&real)),
                _ => continue,
            };
            if path == "/artifacts/{id}/assets" {
                req = req
                    .header("content-type", "image/png")
                    .header("x-filename", "a.png")
                    .body(vec![0u8; 8]);
            } else if let Some(b) = body(m, path, &f) {
                req = req.json(&b);
            }
            let res = as_user(req, "carol").send().await.unwrap();
            let st = res.status().as_u16();
            let text = res.text().await.unwrap_or_default();
            covered += 1;
            let code = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|v| v["error"]["code"].as_str().map(str::to_string));
            if st != 404 || code.as_deref() != Some("not_found") {
                failures.push(format!("{} {path} → {st} {text}", m.to_uppercase()));
            }
            // 错误里不带节点的名字
            if text.contains("受限") || text.contains("secret plan") {
                failures.push(format!("{} {path} 泄露了内容：{text}", m.to_uppercase()));
            }
        }
    }
    assert!(covered > 60, "只测了 {covered} 个");
    println!("HTTP：{covered} 个（方法, 路径）都是 404");

    // 同步：升级后发 permission-denied（not_found）
    let mut y = YClient::new(9);
    y.connect(
        &s.ws(&f.page),
        &[
            ("X-OAD-Secret", SECRET),
            ("X-OAD-User-Id", "carol"),
            ("X-OAD-User-Name", "carol"),
        ],
    )
    .await;
    eventually("同步被拒", async || {
        y.state.lock().unwrap().denied.is_some()
    })
    .await;
    if y.state.lock().unwrap().denied.as_deref() != Some("not_found") {
        failures.push(format!("同步：{:?}", y.state.lock().unwrap().denied));
    }
    // room：升级后发 error not_found
    let mut req = format!("ws://{}/api/v1/artifacts/{}/room", s.addr, f.artifact)
        .into_client_request()
        .unwrap();
    req.headers_mut()
        .insert("X-OAD-Secret", SECRET.parse().unwrap());
    req.headers_mut()
        .insert("X-OAD-User-Id", "carol".parse().unwrap());
    let (mut r, _) = tokio_tungstenite::connect_async(req).await.unwrap();
    let first = tokio::time::timeout(Duration::from_secs(5), r.next())
        .await
        .unwrap();
    match first {
        Some(Ok(WsMsg::Text(t))) => {
            let v: Value = serde_json::from_str(t.as_str()).unwrap();
            if v["code"] != "not_found" {
                failures.push(format!("room：{v}"));
            }
        }
        other => failures.push(format!("room：{other:?}")),
    }

    // MCP：没有权限的 agent（write）逐个工具调
    let page = f.page.clone();
    let args: Vec<(&str, Value)> = vec![
        ("read_page", json!({ "page_id": page })),
        ("create_page", json!({ "title": "x", "parent_id": page })),
        (
            "edit_page",
            json!({ "page_id": page, "ops": [{ "op": "append", "markdown": "x" }] }),
        ),
        ("rewrite_page", json!({ "page_id": page, "markdown": "x" })),
        ("update_page", json!({ "page_id": page, "title": "x" })),
        ("delete_page", json!({ "page_id": page })),
        ("list_comments", json!({ "page_id": page })),
        ("comment", json!({ "page_id": page, "body": "x" })),
        ("comment", json!({ "thread_id": f.thread, "body": "x" })),
        ("comment", json!({ "thread_id": f.thread, "resolve": true })),
        ("page_history", json!({ "page_id": page })),
        (
            "restore_version",
            json!({ "page_id": page, "version": f.version.parse::<i64>().unwrap_or(1) }),
        ),
        (
            "publish_artifact",
            json!({ "artifact_id": f.artifact, "base_version": 1, "files": [{ "path": "index.html", "content": "x" }] }),
        ),
        (
            "publish_artifact",
            json!({ "title": "x", "parent_id": page, "files": [{ "path": "index.html", "content": "<!DOCTYPE html><html></html>" }] }),
        ),
        (
            "edit_artifact",
            json!({ "artifact_id": f.artifact, "base_version": 1, "edits": [{ "old_text": "x", "new_text": "y" }] }),
        ),
        ("read_artifact", json!({ "artifact_id": f.artifact })),
        (
            "declare_capabilities",
            json!({ "artifact_id": f.artifact, "capabilities": {} }),
        ),
        (
            "artifact_state",
            json!({ "artifact_id": f.artifact, "action": "list" }),
        ),
        (
            "artifact_state",
            json!({ "artifact_id": f.artifact, "action": "get", "key": "k1" }),
        ),
        (
            "artifact_db",
            json!({ "artifact_id": f.artifact, "action": "list", "collection": "c" }),
        ),
        (
            "artifact_db",
            json!({ "artifact_id": f.artifact, "action": "get", "collection": "c", "id": f.arow }),
        ),
        ("artifact_versions", json!({ "artifact_id": f.artifact })),
        ("db_create", json!({ "title": "x", "parent_id": page })),
        ("db_schema", json!({ "db_id": f.db, "ops": [] })),
        ("db_query", json!({ "db_id": f.db })),
        ("db_add", json!({ "db_id": f.db, "rows": [{}] })),
        (
            "db_update",
            json!({ "rows": [{ "row_id": f.row, "set": {} }] }),
        ),
        (
            "create_from_type",
            json!({ "type": "doc", "parent_id": page }),
        ),
        ("get_access", json!({ "page_id": page })),
        ("set_access", json!({ "page_id": page, "inherit": true })),
        ("read_page", json!({ "page_id": f.row })),
    ];
    let m = mcp_client(&s, &token).await.unwrap();
    let tools = m.list_all_tools().await.unwrap();
    assert!(tools.len() > 25, "{}", tools.len());
    for t in &tools {
        let name = t.name.as_ref();
        if MCP_NOT_NODE.contains(&name) {
            continue;
        }
        let mine: Vec<&Value> = args
            .iter()
            .filter(|(n, _)| *n == name)
            .map(|(_, a)| a)
            .collect();
        if mine.is_empty() {
            failures.push(format!("MCP {name}：没有登记（新工具？加到白名单或 args）"));
        }
        for a in mine {
            let (text, err) = call(&m, name, a.clone()).await;
            if !err || !text.contains("不存在") {
                failures.push(format!("MCP {name} {a} → {text}"));
            }
            if text.contains("受限") {
                failures.push(format!("MCP {name} 泄露了标题：{text}"));
            }
        }
    }
    // 列表类：看不到受限节点
    for (name, a) in [
        ("list_pages", json!({})),
        ("search_pages", json!({ "query": "第一段" })),
        ("my_notifications", json!({})),
    ] {
        let (text, _) = call(&m, name, a).await;
        if text.contains(&f.page) || text.contains("受限") {
            failures.push(format!("MCP {name} 列出了受限节点：{text}"));
        }
    }
    println!("MCP：{} 个工具，{} 次调用", tools.len(), args.len());
    assert!(failures.is_empty(), "{}", failures.join("\n"));
    s.stop().await;
}
