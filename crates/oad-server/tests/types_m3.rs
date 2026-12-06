//! 作品类型（M3，docs/m3-contract.md §1、§2、§4、§5、§6）：第三方投票类型（content + state，votes/ 是 own）从安装到卸载；
//! 坏的类型包；HTTP 和 MCP 的列表、详情、建作品；内容服务（作品的文件从作品取、页面从类型取、注入运行时）；
//! 路径越界、schema、能力越权；大版本；卸载（在用 409、没用的回收文件）；类型不可用的提示页；OAD_TYPES_DIR 的内置类型；原生类型。
//! 设了 OAD_TEST_POSTGRES_URL 时跑在 Postgres 上。
mod common;
use common::*;
use oad_core::AuthConfig;
use oad_server::ServerConfig;
use reqwest::header::HeaderMap;
use serde_json::{Value, json};

const SECRET: &str = "header-secret";

fn as_user(r: reqwest::RequestBuilder, id: &str) -> reqwest::RequestBuilder {
    r.header("X-OAD-Secret", SECRET)
        .header("X-OAD-User-Id", id)
        .header("X-OAD-User-Name", id)
}

async fn header_server(dir: &std::path::Path, cfg: ServerConfig) -> Server {
    Server::start_with(
        dir,
        AuthConfig::Header {
            secret: SECRET.into(),
        },
        fast_hub(),
        cfg,
    )
    .await
}

async fn get(r: reqwest::RequestBuilder) -> (u16, HeaderMap, Vec<u8>) {
    let res = r.send().await.unwrap();
    let st = res.status().as_u16();
    let h = res.headers().clone();
    (st, h, res.bytes().await.unwrap().to_vec())
}

fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).to_string()
}

fn hv<'a>(h: &'a HeaderMap, k: &str) -> &'a str {
    h.get(k).map(|v| v.to_str().unwrap()).unwrap_or("")
}

fn sha(b: &[u8]) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(b)
        .iter()
        .map(|x| format!("{x:02x}"))
        .collect()
}

/// 同一张票据下另一个文件的地址。
fn sibling(url: &str, path: &str) -> String {
    let i = url.find("/c/").unwrap();
    let rest = &url[i + 3..];
    let t = rest.split('/').next().unwrap();
    format!("{}/c/{t}/{path}", &url[..i])
}

type Files = Vec<(String, Vec<u8>)>;

fn zip_of(files: &Files) -> Vec<u8> {
    use std::io::Write;
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opt = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    for (name, data) in files {
        w.start_file(name.as_str(), opt).unwrap();
        w.write_all(data).unwrap();
    }
    w.finish().unwrap().into_inner()
}

const POLL_SCHEMA: &str = r#"{
  "type": "object",
  "required": ["question", "options"],
  "properties": {
    "question": { "type": "string", "minLength": 1 },
    "options": { "type": "array", "minItems": 2, "items": { "type": "string" } }
  }
}"#;

/// 投票类型：用 content + state，votes/ 下的键每人只能改自己的。页面里写着版本号，方便看用的是哪一版。
fn poll_type(version: &str) -> Files {
    let tj = json!({
        "id": "poll",
        "version": version,
        "name": { "zh": "投票", "en": "Poll" },
        "description": { "zh": "大家投一票", "en": "Everyone votes" },
        "icon": "poll",
        "content": { "index": "content/poll.json", "schema": "schema.json" },
        "capabilities": { "content": {}, "state": { "rules": { "votes/": "own" } } },
        "runtime": "1"
    });
    vec![
        ("type.json".into(), tj.to_string().into_bytes()),
        (
            "SKILL.md".into(),
            "# 投票\n\n主内容文件 content/poll.json：`{ question, options }`。POLL-SKILL\n".into(),
        ),
        (
            "index.html".into(),
            format!(
                "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>投票</title>\
<script src=\"app.js\"></script></head><body>POLL-PAGE {version}</body></html>"
            )
            .into_bytes(),
        ),
        (
            "app.js".into(),
            format!("console.log('poll {version}')").into_bytes(),
        ),
        ("schema.json".into(), POLL_SCHEMA.into()),
        (
            "template/content/poll.json".into(),
            r#"{"question":"午饭吃什么？","options":["面","饭"]}"#.into(),
        ),
    ]
}

fn with(mut files: Files, path: &str, data: &[u8]) -> Files {
    files.retain(|(p, _)| p != path);
    files.push((path.into(), data.to_vec()));
    files
}

fn without(mut files: Files, path: &str) -> Files {
    files.retain(|(p, _)| p != path);
    files
}

fn type_json(files: &Files) -> Value {
    let d = &files.iter().find(|(p, _)| p == "type.json").unwrap().1;
    serde_json::from_slice(d).unwrap()
}

fn with_tj(files: Files, f: impl FnOnce(&mut Value)) -> Files {
    let mut tj = type_json(&files);
    f(&mut tj);
    with(files, "type.json", tj.to_string().as_bytes())
}

async fn install(s: &Server, c: &reqwest::Client, who: &str, files: &Files) -> (u16, Value) {
    let ws = s.ws_id();
    json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/types"))), who)
            .header("content-type", "application/zip")
            .body(zip_of(files)),
    )
    .await
}

async fn users(s: &Server, c: &reqwest::Client, names: &[&str]) -> Vec<String> {
    let mut ids = Vec::new();
    for u in names {
        let (st, me) = json(as_user(c.get(s.api("/me")), u)).await;
        assert_eq!(st, 200, "{me}");
        ids.push(me["user"]["id"].as_str().unwrap().to_string());
    }
    ids
}

async fn set_role(s: &Server, c: &reqwest::Client, owner: &str, user_id: &str, role: &str) {
    let ws = s.ws_id();
    let (st, v) = json(
        as_user(
            c.patch(s.api(&format!("/workspaces/{ws}/members/{user_id}"))),
            owner,
        )
        .json(&json!({ "role": role })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
}

/// 作品的票据地址。
async fn ticket_url(s: &Server, c: &reqwest::Client, who: &str, id: &str) -> String {
    let (st, v) = json(as_user(
        c.get(s.api(&format!("/artifacts/{id}/ticket"))),
        who,
    ))
    .await;
    assert_eq!(st, 200, "{v}");
    v["url"].as_str().unwrap().to_string()
}

/// 发新版本：(状态, 结果)。
async fn publish(
    s: &Server,
    c: &reqwest::Client,
    who: &str,
    id: &str,
    body: Value,
) -> (u16, Value) {
    json(as_user(c.post(s.api(&format!("/artifacts/{id}/versions"))), who).json(&body)).await
}

/// 1. 第三方投票类型：安装（非管理员 403、重复 409）；HTTP 和 MCP 的列表、详情、建作品；内容服务；共享状态的规则来自类型；
/// mode: patch 发新版本；read_artifact；路径越界、schema、能力越权；大版本；卸载；类型不可用的提示页。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn third_party_poll() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path(), ServerConfig::default()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    set_role(&s, &c, "alice", &ids[2], "viewer").await;
    let types = s.api(&format!("/workspaces/{ws}/types"));

    // 安装：编辑者不行，管理员可以；同一版本再装 409
    let (st, e) = install(&s, &c, "bob", &poll_type("1.0.0")).await;
    assert_eq!(st, 403, "{e}");
    let (st, t) = install(&s, &c, "alice", &poll_type("1.0.0")).await;
    assert_eq!(st, 201, "{t}");
    assert_eq!(t["id"], "poll");
    assert_eq!(t["version"], "1.0.0");
    assert_eq!(t["versions"], json!(["1.0.0"]));
    assert_eq!(t["name"], json!({ "zh": "投票", "en": "Poll" }));
    assert_eq!(t["native"], false);
    assert_eq!(t["builtin"], false);
    assert_eq!(t["installed_by"]["id"], ids[0]);
    assert!(t["installed_at"].as_i64().unwrap() > 0);
    let (st, e) = install(&s, &c, "alice", &poll_type("1.0.0")).await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (409, Some("type_exists"))
    );

    // agent 不能装
    let agents = s.api(&format!("/workspaces/{ws}/agents"));
    let (_, token, _) = make_agent(as_user(c.post(&agents), "alice"), "助手", "write", None).await;
    let (st, _) = json(
        c.post(&types)
            .bearer_auth(&token)
            .header("content-type", "application/zip")
            .body(zip_of(&poll_type("9.0.0"))),
    )
    .await;
    assert_eq!(st, 403);

    // 坏的类型包
    let bad: Vec<(&str, Files)> = vec![
        ("没有 type.json", without(poll_type("1.5.0"), "type.json")),
        ("没有 SKILL.md", without(poll_type("1.5.0"), "SKILL.md")),
        (
            "id 不合规",
            with_tj(poll_type("1.5.0"), |t| t["id"] = json!("Poll!")),
        ),
        (
            "id 是原生类型",
            with_tj(poll_type("1.5.0"), |t| t["id"] = json!("doc")),
        ),
        (
            "version 不是 semver",
            with_tj(poll_type("1.5.0"), |t| t["version"] = json!("1.5")),
        ),
        (
            "缺 name",
            with_tj(poll_type("1.5.0"), |t| {
                t.as_object_mut().unwrap().remove("name");
            }),
        ),
        ("entry 不存在", without(poll_type("1.5.0"), "index.html")),
        (
            "模板里没有主内容文件",
            with(
                without(poll_type("1.5.0"), "template/content/poll.json"),
                "template/content/other.json",
                b"{}",
            ),
        ),
        (
            "模板不符合 schema",
            with(
                poll_type("1.5.0"),
                "template/content/poll.json",
                br#"{"question":""}"#,
            ),
        ),
        (
            "schema 编译不过",
            with(poll_type("1.5.0"), "schema.json", br#"{"type": 5}"#),
        ),
        (
            "schema 引用外部",
            with(
                poll_type("1.5.0"),
                "schema.json",
                br#"{"$ref": "https://example.com/s.json"}"#,
            ),
        ),
        (
            "schema 不是 JSON",
            with(poll_type("1.5.0"), "schema.json", b"{nope"),
        ),
        (
            "类型文件放在 content/ 下",
            with(poll_type("1.5.0"), "content/x.js", b"1"),
        ),
        (
            "能力不认识",
            with_tj(poll_type("1.5.0"), |t| {
                t["capabilities"] = json!({ "telepathy": {} })
            }),
        ),
    ];
    for (why, files) in bad {
        let (st, e) = install(&s, &c, "alice", &files).await;
        assert_eq!(
            (st, e["error"]["code"].as_str()),
            (400, Some("invalid_type")),
            "{why}：{e}"
        );
        assert!(
            !e["error"]["message"].as_str().unwrap_or("").is_empty(),
            "{why}"
        );
    }
    let (st, e) = install(
        &s,
        &c,
        "alice",
        &with_tj(poll_type("1.5.0"), |t| t["runtime"] = json!("2")),
    )
    .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (400, Some("unsupported_runtime")),
        "{e}"
    );
    let (st, e) = json(
        as_user(c.post(&types), "alice")
            .header("content-type", "application/zip")
            .body("not a zip"),
    )
    .await;
    assert_eq!(st, 400, "{e}");

    // 列表：内置（打进二进制的 checklist）+ 装的 + 原生，按英文名排
    let (st, l) = json(as_user(c.get(&types), "carol")).await;
    assert_eq!(st, 200, "{l}");
    let list = l["types"].as_array().unwrap();
    let ids_in: Vec<&str> = list.iter().map(|t| t["id"].as_str().unwrap()).collect();
    // 内置类型会越来越多（M4 起）：只要求这几个都在、按名字排好
    for id in ["checklist", "database", "doc", "poll"] {
        assert!(ids_in.contains(&id), "{id}: {l}");
    }
    let names: Vec<String> = list
        .iter()
        .map(|t| t["name"]["en"].as_str().unwrap_or_default().to_lowercase())
        .collect();
    let mut sorted = names.clone();
    sorted.sort();
    assert_eq!(names, sorted, "{l}");
    let cl = list.iter().find(|t| t["id"] == "checklist").unwrap();
    assert_eq!(cl["builtin"], true);
    let doc = list.iter().find(|t| t["id"] == "doc").unwrap();
    assert_eq!(doc["native"], true);
    assert_eq!(doc["version"], Value::Null);

    // 详情、类型的文件
    let (st, d) = json(as_user(c.get(format!("{types}/poll")), "carol")).await;
    assert_eq!(st, 200, "{d}");
    assert!(d["skill"].as_str().unwrap().contains("POLL-SKILL"));
    assert_eq!(d["type"]["content"]["root"], "content/");
    assert_eq!(d["type"]["content"]["index"], "content/poll.json");
    assert_eq!(d["type"]["entry"], "index.html");
    assert_eq!(d["schema"]["required"], json!(["question", "options"]));
    assert!(d["files"].as_array().unwrap().len() >= 6);
    let (st, h, body) = get(as_user(
        c.get(format!("{types}/poll/files/index.html")),
        "carol",
    ))
    .await;
    assert_eq!(st, 200);
    assert!(hv(&h, "content-type").starts_with("text/plain"));
    assert!(hv(&h, "content-disposition").starts_with("attachment"));
    assert_eq!(hv(&h, "x-content-type-options"), "nosniff");
    assert!(text(&body).contains("POLL-PAGE 1.0.0"));
    let (st, _) = json(as_user(c.get(format!("{types}/nope")), "carol")).await;
    assert_eq!(st, 404);

    // MCP：list_types、describe_type、create_from_type
    let m = mcp_client(&s, &token).await.unwrap();
    let (t, err) = call(&m, "list_types", json!({})).await;
    assert!(!err, "{t}");
    assert!(
        t.contains("`poll`") && t.contains("`doc`") && t.contains("`database`"),
        "{t}"
    );
    let (t, err) = call(&m, "describe_type", json!({ "type": "poll" })).await;
    assert!(!err, "{t}");
    assert!(t.contains("POLL-SKILL"), "{t}");
    assert!(
        t.contains("content/poll.json") && t.contains("\"required\""),
        "{t}"
    );
    let (t, err) = call(
        &m,
        "create_from_type",
        json!({
            "type": "poll",
            "title": "午饭投票",
            "files": [{ "path": "content/poll.json", "content": "{\"question\":\"晚饭吃什么？\",\"options\":[\"火锅\",\"烧烤\"]}" }]
        }),
    )
    .await;
    assert!(!err, "{t}");
    let id = field(&t, "artifact_id");
    assert_eq!(field(&t, "version"), "1");
    assert!(t.contains("poll 1.0.0"), "{t}");

    // M4 §2.1：建的时候一起声明作品自己的能力（改类型声明了的能力的设置可以，多出类型没有的不行）
    let (t, err) = call(
        &m,
        "create_from_type",
        json!({ "type": "poll", "title": "带能力", "capabilities": { "state": { "rules": { "votes/": "all" } } } }),
    )
    .await;
    assert!(!err, "{t}");
    let with_caps = field(&t, "artifact_id");
    let (st, a) = json(as_user(
        c.get(s.api(&format!("/artifacts/{with_caps}"))),
        "carol",
    ))
    .await;
    assert_eq!(st, 200, "{a}");
    assert_eq!(
        a["capabilities"],
        json!({ "content": {}, "state": { "rules": { "votes/": "all" } } })
    );
    // 只为看能力建的，放进回收站（后面数“在用的作品”时不算它）
    let r = as_user(c.delete(s.api(&format!("/pages/{with_caps}"))), "alice")
        .send()
        .await
        .unwrap();
    assert!(r.status().is_success());
    let (t, err) = call(
        &m,
        "create_from_type",
        json!({ "type": "poll", "title": "多出能力", "capabilities": { "room": {} } }),
    )
    .await;
    // MCP 给的是说明（不带错误码）：说清楚是哪个能力
    assert!(err && t.contains("room"), "{t}");
    let (t, err) = call(
        &m,
        "create_from_type",
        json!({ "type": "doc", "title": "文档", "capabilities": { "state": {} } }),
    )
    .await;
    assert!(err && t.contains("capabilities"), "{t}");

    // ArtifactView.type、能力 = 类型的 + 自己的、清单里只有作品自己的文件
    let (st, a) = json(as_user(c.get(s.api(&format!("/artifacts/{id}"))), "carol")).await;
    assert_eq!(st, 200, "{a}");
    assert_eq!(a["type_id"], "poll");
    assert_eq!(a["type"]["id"], "poll");
    assert_eq!(a["type"]["version"], "1.0.0");
    assert_eq!(a["type"]["major"], 1);
    assert_eq!(a["type"]["name"]["en"], "Poll");
    assert_eq!(a["type"]["icon"], "poll");
    assert_eq!(a["type"]["native"], false);
    assert_eq!(a["type"]["content"]["index"], "content/poll.json");
    assert_eq!(a["type_major"], 1);
    assert_eq!(
        (a["creator"]["kind"].as_str(), a["creator"]["name"].as_str()),
        (Some("agent"), Some("助手")),
        "{a}"
    );
    assert_eq!(
        a["capabilities"],
        json!({ "content": {}, "state": { "rules": { "votes/": "own" } } })
    );
    let files: Vec<&str> = a["version"]["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["path"].as_str().unwrap())
        .collect();
    assert_eq!(files, ["content/poll.json"]);
    assert_eq!(a["version"]["type_version"], "1.0.0");

    // 内容服务：入口是类型的 entry；页面、脚本从类型取，作品的文件从作品取；入口注入运行时
    let url = ticket_url(&s, &c, "carol", &id).await;
    assert!(url.ends_with("/index.html"), "{url}");
    let (st, h, body) = get(c.get(&url)).await;
    assert_eq!(st, 200);
    assert!(hv(&h, "content-type").starts_with("text/html"));
    assert!(hv(&h, "content-security-policy").starts_with("sandbox"));
    let body = text(&body);
    assert!(body.contains("POLL-PAGE 1.0.0"), "{body}");
    assert!(body.contains("data-oaa-channel="), "{body}");
    let root = url.trim_end_matches("index.html").to_string();
    let (st, _, b) = get(c.get(&root)).await;
    assert_eq!(st, 200);
    assert!(text(&b).contains("POLL-PAGE 1.0.0"));
    let (st, h, b) = get(c.get(sibling(&url, "app.js"))).await;
    assert_eq!(st, 200);
    assert!(hv(&h, "content-type").contains("javascript"));
    assert_eq!(text(&b), "console.log('poll 1.0.0')");
    let (st, _, b) = get(c.get(sibling(&url, "content/poll.json"))).await;
    assert_eq!(st, 200);
    assert!(text(&b).contains("晚饭吃什么"));
    for p in ["content/nope.json", "nope.js", "schema.json/x"] {
        let (st, _, _) = get(c.get(sibling(&url, p))).await;
        assert_eq!(st, 404, "{p}");
    }

    // 共享状态的写入规则来自类型：只读成员能写自己的票，不能改别人的、不能写规则外的键
    let state = |k: &str| s.api(&format!("/artifacts/{id}/state/{k}"));
    let (st, v) =
        json(as_user(c.put(state("votes/bob")), "bob").json(&json!({ "value": "火锅" }))).await;
    assert_eq!(st, 200, "{v}");
    let (st, v) =
        json(as_user(c.put(state("votes/carol")), "carol").json(&json!({ "value": "烧烤" }))).await;
    assert_eq!(st, 200, "{v}");
    let (st, _) =
        json(as_user(c.put(state("votes/bob")), "carol").json(&json!({ "value": "烧烤" }))).await;
    assert_eq!(st, 403);
    let (st, _) = json(as_user(c.put(state("title")), "carol").json(&json!({ "value": 1 }))).await;
    assert_eq!(st, 403);

    // mode: patch 发新版本（网页的 content.save 走的就是这个）；文件下载照常
    let (st, v) = publish(
        &s,
        &c,
        "bob",
        &id,
        json!({
            "base_version": 1, "mode": "patch", "label": "改问题",
            "files": [{ "path": "content/poll.json", "content": "{\"question\":\"周五团建去哪？\",\"options\":[\"爬山\",\"密室\"]}" }]
        }),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    assert_eq!(v["seq"], 2);
    assert_eq!(v["type_version"], "1.0.0");
    let (st, _, b) = get(as_user(
        c.get(s.api(&format!("/artifacts/{id}/files/content/poll.json"))),
        "carol",
    ))
    .await;
    assert_eq!(st, 200);
    assert!(text(&b).contains("周五团建"));
    let (st, _, _) = get(as_user(
        c.get(s.api(&format!("/artifacts/{id}/files/index.html"))),
        "carol",
    ))
    .await;
    assert_eq!(st, 404, "页面是类型的，不是作品的文件");

    // agent 读到新内容（默认读主内容文件），摘要里有类型和版本
    let (t, err) = call(&m, "read_artifact", json!({ "artifact_id": id })).await;
    assert!(!err, "{t}");
    assert!(t.contains("周五团建去哪"), "{t}");
    assert!(t.contains("poll 1.0.0") && t.contains("content/"), "{t}");

    // 路径越界：发布、删除、edit_artifact、MCP 发布
    for body in [
        json!({ "base_version": 2, "files": [{ "path": "index.html", "content": "<p>x" }] }),
        json!({ "base_version": 2, "files": [{ "path": "contents/x.json", "content": "{}" }] }),
        json!({ "base_version": 2, "remove": ["app.js"] }),
    ] {
        let (st, e) = publish(&s, &c, "bob", &id, body.clone()).await;
        assert_eq!(
            (st, e["error"]["code"].as_str()),
            (400, Some("path_reserved_by_type")),
            "{body} {e}"
        );
        assert_eq!(e["error"]["root"], "content/");
    }
    let (st, e) = json(
        as_user(c.post(s.api(&format!("/artifacts/{id}/edit"))), "bob").json(&json!({
            "base_version": 2, "path": "index.html",
            "edits": [{ "old_text": "POLL", "new_text": "X" }]
        })),
    )
    .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (400, Some("path_reserved_by_type")),
        "{e}"
    );
    let (t, err) = call(
        &m,
        "publish_artifact",
        json!({ "artifact_id": id, "base_version": 2, "files": [{ "path": "app.js", "content": "1" }] }),
    )
    .await;
    assert!(err && t.contains("content/"), "{t}");

    // schema：不符合时 400 invalid_content，列出哪里不对（JSON Pointer）
    let (st, e) = publish(
        &s,
        &c,
        "bob",
        &id,
        json!({ "base_version": 2, "files": [{ "path": "content/poll.json", "content": "{\"question\":\"\",\"options\":[1]}" }] }),
    )
    .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (400, Some("invalid_content")),
        "{e}"
    );
    let errs = e["error"]["errors"].as_array().unwrap();
    assert!(!errs.is_empty() && errs.len() <= 20, "{e}");
    assert!(
        errs.iter()
            .all(|x| x["path"].is_string() && x["message"].is_string())
    );
    assert!(errs.iter().any(|x| x["path"] == "/options/0"), "{e}");
    let (st, e) = publish(
        &s,
        &c,
        "bob",
        &id,
        json!({ "base_version": 2, "files": [{ "path": "content/poll.json", "content": "not json" }] }),
    )
    .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (400, Some("invalid_content"))
    );
    // edit_artifact（默认改主内容文件）也校验；MCP 的错误里列出哪里不对
    let (t, err) = call(
        &m,
        "edit_artifact",
        json!({ "artifact_id": id, "base_version": 2, "edits": [{ "old_text": "\"爬山\",\"密室\"", "new_text": "\"爬山\"" }] }),
    )
    .await;
    assert!(err && t.contains("/options"), "{t}");
    let (t, err) = call(
        &m,
        "edit_artifact",
        json!({ "artifact_id": id, "base_version": 2, "edits": [{ "old_text": "密室", "new_text": "剧本杀" }] }),
    )
    .await;
    assert!(!err, "{t}");
    assert_eq!(field(&t, "version"), "3");

    // 能力：作品的声明不能多出类型的；同名的换掉类型的设置
    let caps = s.api(&format!("/artifacts/{id}/capabilities"));
    let (st, e) = json(
        as_user(c.put(&caps), "bob").json(&json!({ "capabilities": { "state": {}, "db": {} } })),
    )
    .await;
    assert_eq!(
        (
            st,
            e["error"]["code"].as_str(),
            e["error"]["capability"].as_str()
        ),
        (400, Some("invalid_capabilities"), Some("db")),
        "{e}"
    );
    let (st, a) =
        json(as_user(c.put(&caps), "bob").json(&json!({ "capabilities": { "state": {} } }))).await;
    assert_eq!(st, 200, "{a}");
    assert_eq!(a["capabilities"], json!({ "content": {}, "state": {} }));
    let (st, _) =
        json(as_user(c.put(state("votes/carol")), "carol").json(&json!({ "value": "x" }))).await;
    assert_eq!(st, 403, "自己的声明去掉了 own 规则，只读成员不能写了");
    let (st, a) = json(as_user(c.put(&caps), "bob").json(&json!({ "capabilities": {} }))).await;
    assert_eq!(st, 200, "{a}");
    assert_eq!(a["capabilities"]["state"]["rules"]["votes/"], "own");

    // HTTP 建：不给 files 用模板；越界、越权、不符合 schema 都不建
    let arts = s.api(&format!("/workspaces/{ws}/artifacts"));
    let (st, a) = json(as_user(c.post(&arts), "bob").json(&json!({ "type": "poll" }))).await;
    assert_eq!(st, 201, "{a}");
    assert_eq!(a["title"], "投票");
    let id2 = a["id"].as_str().unwrap().to_string();
    let (_, _, b) = get(as_user(
        c.get(s.api(&format!("/artifacts/{id2}/files/content/poll.json"))),
        "bob",
    ))
    .await;
    assert!(text(&b).contains("午饭吃什么"));
    for (body, code) in [
        (
            json!({ "type": "poll", "files": [{ "path": "index.html", "content": "x" }] }),
            "path_reserved_by_type",
        ),
        (
            json!({ "type": "poll", "capabilities": { "comments": {} } }),
            "invalid_capabilities",
        ),
        (
            json!({ "type": "poll", "files": [{ "path": "content/poll.json", "content": "{}" }] }),
            "invalid_content",
        ),
    ] {
        let (st, e) = json(as_user(c.post(&arts), "bob").json(&body)).await;
        assert_eq!((st, e["error"]["code"].as_str()), (400, Some(code)), "{e}");
    }
    let (st, _) = json(as_user(c.post(&arts), "bob").json(&json!({ "type": "nope" }))).await;
    assert_eq!(st, 404);
    let (st, _) = json(as_user(c.post(&arts), "bob").json(&json!({ "type": "doc" }))).await;
    assert_eq!(st, 400);

    // 2.0.0：老作品还用 1.x；新建的用 2.x。1.1.0：老作品显示、出页面都用 1.x 里最新的
    let (st, t) = install(&s, &c, "alice", &poll_type("2.0.0")).await;
    assert_eq!(st, 201, "{t}");
    assert_eq!(t["version"], "2.0.0");
    assert_eq!(t["versions"], json!(["2.0.0", "1.0.0"]));
    let (st, a) = json(as_user(c.get(s.api(&format!("/artifacts/{id}"))), "carol")).await;
    assert_eq!(st, 200);
    assert_eq!(
        (a["type"]["version"].as_str(), a["type"]["major"].as_i64()),
        (Some("1.0.0"), Some(1))
    );
    let url = ticket_url(&s, &c, "carol", &id).await;
    assert!(text(&get(c.get(&url)).await.2).contains("POLL-PAGE 1.0.0"));
    let (st, a) = json(as_user(c.post(&arts), "bob").json(&json!({ "type": "poll" }))).await;
    assert_eq!(st, 201);
    assert_eq!(
        (a["type"]["version"].as_str(), a["type"]["major"].as_i64()),
        (Some("2.0.0"), Some(2))
    );
    let id3 = a["id"].as_str().unwrap().to_string();
    let (st, _) = install(&s, &c, "alice", &poll_type("1.1.0")).await;
    assert_eq!(st, 201);
    let (_, a) = json(as_user(c.get(s.api(&format!("/artifacts/{id}"))), "carol")).await;
    assert_eq!(a["type"]["version"], "1.1.0");
    let url = ticket_url(&s, &c, "carol", &id).await;
    assert!(text(&get(c.get(&url)).await.2).contains("POLL-PAGE 1.1.0"));
    let (_, d) = json(as_user(
        c.get(format!("{types}/poll?version=1.0.0")),
        "carol",
    ))
    .await;
    assert_eq!(d["version"], "1.0.0");

    // 卸载：非管理员 403；1.x 还剩一个版本时能卸 1.1.0；卸 1.0.0（1.x 最后一个）时作品在用 409
    let (st, _) = json(as_user(
        c.delete(format!("{types}/poll?version=1.1.0")),
        "bob",
    ))
    .await;
    assert_eq!(st, 403);
    let (st, r) = json(as_user(
        c.delete(format!("{types}/poll?version=1.1.0")),
        "alice",
    ))
    .await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["removed"], json!(["1.1.0"]));
    let (st, e) = json(as_user(
        c.delete(format!("{types}/poll?version=1.0.0")),
        "alice",
    ))
    .await;
    assert_eq!(
        (
            st,
            e["error"]["code"].as_str(),
            e["error"]["count"].as_i64()
        ),
        (409, Some("type_in_use"), Some(2)),
        "{e}"
    );
    let (st, e) = json(as_user(c.delete(&types).query(&[("x", "1")]), "alice")).await;
    assert_eq!(st, 405, "{e}");

    // 没人用的版本：卸掉回收它独有的文件
    let unique = b"console.log('only in 3.0.0')".to_vec();
    let (st, _) = install(
        &s,
        &c,
        "alice",
        &with(poll_type("3.0.0"), "extra.js", &unique),
    )
    .await;
    assert_eq!(st, 201);
    let h = sha(&unique);
    assert!(s.core.storage.blob(&h).await.unwrap().is_some());
    assert!(s.core.media.blobs.get(&h).await.unwrap().is_some());
    let (st, r) = json(as_user(
        c.delete(format!("{types}/poll?version=3.0.0")),
        "alice",
    ))
    .await;
    assert_eq!(st, 200, "{r}");
    assert!(s.core.storage.blob(&h).await.unwrap().is_none());
    assert!(s.core.media.blobs.get(&h).await.unwrap().is_none());
    // 别的版本共用的文件（SKILL.md 等）还在
    let (st, _, _) = get(as_user(
        c.get(format!("{types}/poll/files/SKILL.md?version=1.0.0")),
        "carol",
    ))
    .await;
    assert_eq!(st, 200);

    // 类型不可用：用 1.x 的作品先放进回收站（回收站里的不算在用），卸掉 1.0.0，再恢复
    for a in [&id, &id2] {
        let r = as_user(c.delete(s.api(&format!("/pages/{a}"))), "alice")
            .send()
            .await
            .unwrap();
        assert!(r.status().is_success());
    }
    let (st, r) = json(as_user(
        c.delete(format!("{types}/poll?version=1.0.0")),
        "alice",
    ))
    .await;
    assert_eq!(st, 200, "{r}");
    for a in [&id, &id2] {
        let r = as_user(c.post(s.api(&format!("/trash/{a}/restore"))), "alice")
            .send()
            .await
            .unwrap();
        assert!(r.status().is_success());
    }
    let (st, a) = json(as_user(c.get(s.api(&format!("/artifacts/{id}"))), "carol")).await;
    assert_eq!(st, 200, "{a}");
    // 类型不可用：type_id 有值、type 是 null
    assert_eq!(a["type"], Value::Null, "{a}");
    assert_eq!(a["type_id"], "poll");
    assert_eq!(a["type_major"], 1);
    let url = ticket_url(&s, &c, "carol", &id).await;
    let (st, h, b) = get(c.get(&url)).await;
    assert_eq!(st, 200);
    assert!(hv(&h, "content-type").starts_with("text/html"));
    let b = text(&b);
    assert!(
        b.contains("类型不可用") && b.contains("Type unavailable") && b.contains("poll"),
        "{b}"
    );
    // 作品的文件还在：内容服务、下载都能拿到
    let (st, _, b) = get(c.get(sibling(&url, "content/poll.json"))).await;
    assert_eq!(st, 200);
    assert!(text(&b).contains("剧本杀"));
    let (st, _, _) = get(as_user(
        c.get(s.api(&format!("/artifacts/{id}/archive.zip"))),
        "carol",
    ))
    .await;
    assert_eq!(st, 200);
    let (t, err) = call(&m, "read_artifact", json!({ "artifact_id": id })).await;
    assert!(!err && t.contains("剧本杀"), "{t}");
    // 发布时类型不可用 409；用 type_major 换到装着的大版本
    let (st, e) = publish(
        &s,
        &c,
        "bob",
        &id,
        json!({ "base_version": 3, "files": [{ "path": "content/poll.json", "content": "{\"question\":\"q\",\"options\":[\"a\",\"b\"]}" }] }),
    )
    .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (409, Some("type_unavailable")),
        "{e}"
    );
    let (st, v) = publish(
        &s,
        &c,
        "bob",
        &id,
        json!({ "base_version": 3, "type_major": 2 }),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    assert_eq!(v["type_version"], "2.0.0");
    let (_, a) = json(as_user(c.get(s.api(&format!("/artifacts/{id}"))), "carol")).await;
    assert_eq!(
        (a["type"]["major"].as_i64(), a["type"]["version"].as_str()),
        (Some(2), Some("2.0.0"))
    );
    let url = ticket_url(&s, &c, "carol", &id).await;
    assert!(text(&get(c.get(&url)).await.2).contains("POLL-PAGE 2.0.0"));
    // 全部卸载：还有作品在用 2.x
    let (st, e) = json(as_user(c.delete(format!("{types}/poll")), "alice")).await;
    assert_eq!(
        (st, e["error"]["count"].as_i64()),
        (409, Some(2)),
        "{e} {id3}"
    );

    m.cancel().await.unwrap();
    s.stop().await;
}

/// 一个简单的类型（没有 schema）：页面、样式、模板。
fn note_type(id: &str, version: &str, marker: &str) -> Files {
    vec![
        (
            "type.json".into(),
            json!({
                "id": id, "version": version, "name": "Note", "icon": "📝",
                "entry": "app/main.html",
                "content": { "root": "data/", "index": "data/note.md" },
                "capabilities": ["content"], "runtime": "1"
            })
            .to_string()
            .into_bytes(),
        ),
        ("SKILL.md".into(), b"# Note\n".to_vec()),
        (
            "app/main.html".into(),
            format!("<html><head><link rel=stylesheet href=style.css></head><body>{marker}</body></html>")
                .into_bytes(),
        ),
        ("app/style.css".into(), "body { color: red }\n".repeat(80).into_bytes()),
        ("template/data/note.md".into(), b"# hello\n".to_vec()),
    ]
}

fn write_dir(root: &std::path::Path, name: &str, files: &Files) {
    for (p, d) in files {
        let f = root.join(name).join(p);
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(f, d).unwrap();
    }
}

/// 2. OAD_TYPES_DIR 的内置类型：坏的跳过；列表里是 builtin；从它建（模板、自定义 entry 和 content.root）；
/// 页面和样式从内存出（ETag、Range）；导入成类型作品；不能装同名的、不能卸。
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn builtin_types_dir() {
    let dir = tempfile::tempdir().unwrap();
    let tdir = tempfile::tempdir().unwrap();
    write_dir(
        tdir.path(),
        "note",
        &note_type("note", "1.2.0", "NOTE-PAGE"),
    );
    write_dir(
        tdir.path(),
        "broken",
        &without(note_type("broken", "1.0.0", "x"), "SKILL.md"),
    );
    let s = header_server(
        dir.path(),
        ServerConfig {
            types_dir: Some(tdir.path().to_path_buf()),
            ..ServerConfig::default()
        },
    )
    .await;
    let c = http();
    let ws = s.ws_id();
    users(&s, &c, &["alice", "bob"]).await;
    let types = s.api(&format!("/workspaces/{ws}/types"));

    let (st, l) = json(as_user(c.get(&types), "bob")).await;
    assert_eq!(st, 200, "{l}");
    let ids: Vec<&str> = l["types"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["id"].as_str().unwrap())
        .collect();
    assert!(ids.contains(&"note") && !ids.contains(&"broken"), "{l}");
    let note = l["types"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == "note")
        .unwrap();
    assert_eq!(note["builtin"], true);
    assert_eq!(note["installed_by"], Value::Null);
    assert_eq!(note["version"], "1.2.0");
    assert_eq!(note["name"], json!({ "zh": "Note", "en": "Note" }));

    // 建：模板进作品，入口是类型的 entry
    let arts = s.api(&format!("/workspaces/{ws}/artifacts"));
    let (st, a) =
        json(as_user(c.post(&arts), "bob").json(&json!({ "type": "note", "title": "笔记" }))).await;
    assert_eq!(st, 201, "{a}");
    let id = a["id"].as_str().unwrap().to_string();
    assert_eq!(a["type"]["entry"], "app/main.html");
    assert_eq!(a["type"]["content"]["root"], "data/");
    assert_eq!(a["capabilities"], json!({ "content": {} }));
    let url = ticket_url(&s, &c, "bob", &id).await;
    assert!(url.ends_with("/app/main.html"), "{url}");
    let (st, _, b) = get(c.get(&url)).await;
    assert_eq!(st, 200);
    let b = text(&b);
    assert!(
        b.contains("NOTE-PAGE") && b.contains("data-oaa-channel="),
        "{b}"
    );
    let css = sibling(&url, "app/style.css");
    let (st, h, b) = get(c.get(&css)).await;
    assert_eq!(st, 200);
    assert!(hv(&h, "content-type").starts_with("text/css"));
    assert!(text(&b).starts_with("body { color: red }"));
    let etag = hv(&h, "etag").to_string();
    assert!(!etag.is_empty());
    let (st, _, _) = get(c.get(&css).header("if-none-match", &etag)).await;
    assert_eq!(st, 304);
    let (st, h, b) = get(c.get(&css).header("range", "bytes=0-3")).await;
    assert_eq!(st, 206);
    assert_eq!(text(&b), "body");
    assert!(hv(&h, "content-range").starts_with("bytes 0-3/"));
    let (st, _, b) = get(c.get(sibling(&url, "data/note.md"))).await;
    assert_eq!((st, text(&b).as_str()), (200, "# hello\n"));

    // 导入：zip 里没有一个文件在 content.root 下时整体放进去；单个文件存成主内容文件
    let import = |q: &str| s.api(&format!("/workspaces/{ws}/artifacts/import?{q}"));
    let z = zip_of(&vec![
        ("export/note.md".to_string(), b"# imported\n".to_vec()),
        ("export/img/a.txt".to_string(), b"a".to_vec()),
    ]);
    let (st, a) = json(
        as_user(c.post(import("type=note")), "bob")
            .header("content-type", "application/zip")
            .body(z),
    )
    .await;
    assert_eq!(st, 201, "{a}");
    let mut files: Vec<&str> = a["version"]["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["path"].as_str().unwrap())
        .collect();
    files.sort();
    assert_eq!(files, ["data/img/a.txt", "data/note.md"]);
    let (st, a) = json(
        as_user(c.post(import("type=note&title=one")), "bob")
            .header("content-type", "text/markdown")
            .body("# single\n"),
    )
    .await;
    assert_eq!(st, 201, "{a}");
    assert_eq!(a["title"], "one");
    assert_eq!(a["version"]["files"][0]["path"], "data/note.md");
    let z = zip_of(&vec![
        ("data/note.md".to_string(), b"# x\n".to_vec()),
        ("index.html".to_string(), b"<p>".to_vec()),
    ]);
    let (st, e) = json(
        as_user(c.post(import("type=note")), "bob")
            .header("content-type", "application/zip")
            .body(z),
    )
    .await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (400, Some("path_reserved_by_type")),
        "{e}"
    );

    // 内置类型：工作区不能装同名的，也不能卸
    let (st, e) = install(&s, &c, "alice", &note_type("note", "9.0.0", "x")).await;
    assert_eq!(
        (st, e["error"]["code"].as_str()),
        (409, Some("type_exists")),
        "{e}"
    );
    let (st, _) = json(as_user(c.delete(format!("{types}/note")), "alice")).await;
    assert_eq!(st, 400);
    let (st, d) = json(as_user(c.get(format!("{types}/note")), "bob")).await;
    assert_eq!(st, 200, "{d}");
    assert_eq!(d["builtin"], true);
    let (st, _, b) = get(as_user(
        c.get(format!("{types}/note/files/app/style.css")),
        "bob",
    ))
    .await;
    assert_eq!(st, 200);
    assert!(text(&b).starts_with("body"));

    // 目录里的文件改了：不用重启，几秒内出新的（作品页面和类型文件接口都是）
    std::fs::write(
        tdir.path().join("note/app/style.css"),
        "main { color: blue }\n",
    )
    .unwrap();
    let url = ticket_url(&s, &c, "bob", &id).await;
    let css = sibling(&url, "app/style.css");
    eventually("改过的类型文件生效", async || {
        let (st, _, b) = get(c.get(&css)).await;
        st == 200 && text(&b) == "main { color: blue }\n"
    })
    .await;
    let (st, _, b) = get(as_user(
        c.get(format!("{types}/note/files/app/style.css")),
        "bob",
    ))
    .await;
    assert_eq!((st, text(&b).as_str()), (200, "main { color: blue }\n"));

    s.stop().await;
}

/// 3. 原生类型：列表里有 doc、database；describe_type；create_from_type 建文档、数据库给提示。
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn native_types() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let ws = s.ws_id();
    let agents = s.api(&format!("/workspaces/{ws}/agents"));
    let (_, token, _) = make_agent(c.post(&agents), "助手", "write", None).await;
    let m = mcp_client(&s, &token).await.unwrap();

    let (st, l) = json(c.get(s.api(&format!("/workspaces/{ws}/types")))).await;
    assert_eq!(st, 200, "{l}");
    for id in ["doc", "database"] {
        let t = l["types"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["id"] == id)
            .unwrap();
        assert_eq!(t["native"], true, "{id}");
        assert_eq!(t["builtin"], false, "{id}");
        assert_eq!(t["versions"], json!([]), "{id}");
    }
    let (st, d) = json(c.get(s.api(&format!("/workspaces/{ws}/types/doc")))).await;
    assert_eq!(st, 200, "{d}");
    assert_eq!(d["type"], Value::Null);
    assert!(d["skill"].as_str().unwrap().contains("create_from_type"));
    let (st, _) = json(c.delete(s.api(&format!("/workspaces/{ws}/types/doc")))).await;
    assert_eq!(st, 400);

    let (t, err) = call(&m, "describe_type", json!({ "type": "database" })).await;
    assert!(!err && t.contains("db_create"), "{t}");
    let (t, err) = call(
        &m,
        "create_from_type",
        json!({ "type": "doc", "title": "周报", "files": [{ "path": "content.md", "content": "# 本周\n\n- 做完了类型\n" }] }),
    )
    .await;
    assert!(!err, "{t}");
    let page = field(&t, "page_id");
    let (t, err) = call(&m, "read_page", json!({ "page_id": page })).await;
    assert!(!err && t.contains("做完了类型"), "{t}");
    let (t, err) = call(
        &m,
        "create_from_type",
        json!({ "type": "doc", "files": [{ "path": "x.md", "content": "x" }] }),
    )
    .await;
    assert!(err, "{t}");
    let (t, err) = call(
        &m,
        "create_from_type",
        json!({ "type": "database", "title": "客户" }),
    )
    .await;
    assert!(!err && t.contains("db_create"), "{t}");
    let (t, err) = call(&m, "create_from_type", json!({ "type": "nope" })).await;
    assert!(err, "{t}");

    m.cancel().await.unwrap();
    s.stop().await;
}

/// 4. 列工作区里的作品：最近更新的在前，creator 带名字；按类型（html = 自由作品）、标题筛；分页；不含文档、回收站里的；参数不对 400。
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn list_artifacts() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path(), ServerConfig::default()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    set_role(&s, &c, "alice", &ids[2], "viewer").await;
    let (st, t) = install(&s, &c, "alice", &poll_type("1.0.0")).await;
    assert_eq!(st, 201, "{t}");
    let arts = s.api(&format!("/workspaces/{ws}/artifacts"));
    let html = |t: &str| {
        format!("<!DOCTYPE html><html><head><title>{t}</title></head><body>{t}</body></html>")
    };

    // 依次建：自由作品（alice）、投票（bob，用模板）、自由作品（alice，标题里有 % 和 _）；再建一个文档
    let mut made = Vec::new();
    for (who, body) in [
        (
            "alice",
            json!({ "title": "Alpha 报告", "files": [{ "path": "index.html", "content": html("a") }] }),
        ),
        ("bob", json!({ "type": "poll", "title": "午饭投票" })),
        (
            "alice",
            json!({ "title": "beta_100% 进度", "files": [{ "path": "index.html", "content": html("b") }] }),
        ),
    ] {
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        let (st, v) = json(as_user(c.post(&arts), who).json(&body)).await;
        assert_eq!(st, 201, "{v}");
        made.push(v["id"].as_str().unwrap().to_string());
    }
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/pages"))), "alice")
            .json(&json!({ "title": "Alpha 文档" })),
    )
    .await;
    assert!(st == 200 || st == 201, "{v}");

    let list = |q: &str| {
        let req = as_user(c.get(format!("{arts}{q}")), "carol");
        async move { json(req).await }
    };
    let ids_of = |v: &Value| -> Vec<String> {
        v["artifacts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| a["id"].as_str().unwrap().to_string())
            .collect()
    };
    let (a, p, b) = (made[0].clone(), made[1].clone(), made[2].clone());

    // 只读成员也能列；最近更新的在前；creator 带名字；类型作品带 type
    let (st, v) = list("").await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(ids_of(&v), vec![b.clone(), p.clone(), a.clone()]);
    assert_eq!(v["cursor"], Value::Null);
    let items = v["artifacts"].as_array().unwrap();
    assert_eq!(items[0]["creator"]["name"], "alice");
    assert_eq!(items[0]["creator"]["kind"], "user");
    assert_eq!(items[0]["type"], Value::Null);
    assert_eq!(items[1]["creator"]["name"], "bob");
    assert_eq!(items[1]["type"]["id"], "poll");
    assert_eq!(items[1]["type"]["content"]["index"], "content/poll.json");
    assert!(items[1]["version"]["files"].is_array());

    // 发新版本的排到最前
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    let (st, v) = publish(
        &s,
        &c,
        "alice",
        &a,
        json!({ "base_version": 1, "files": [{ "path": "index.html", "content": html("a2") }] }),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let (_, v) = list("?sort=updated").await;
    assert_eq!(ids_of(&v), vec![a.clone(), b.clone(), p.clone()]);

    // 按类型、标题筛（标题里的 % _ 按字面算）
    for (q, want) in [
        ("?type=poll", vec![p.clone()]),
        ("?type=html", vec![a.clone(), b.clone()]),
        ("?type=nope", vec![]),
        ("?q=ALPHA", vec![a.clone()]),
        ("?q=%25", vec![b.clone()]),
        ("?q=_", vec![b.clone()]),
        ("?q=%E5%8D%88%E9%A5%AD", vec![p.clone()]),
        ("?type=html&q=beta", vec![b.clone()]),
    ] {
        let (st, v) = list(q).await;
        assert_eq!(st, 200, "{q} {v}");
        assert_eq!(ids_of(&v), want, "{q}");
    }

    // 分页
    let (_, v) = list("?limit=2").await;
    assert_eq!(ids_of(&v), vec![a.clone(), b.clone()]);
    let cursor = v["cursor"].as_str().unwrap().to_string();
    let (_, v) = list(&format!("?limit=2&cursor={cursor}")).await;
    assert_eq!(ids_of(&v), vec![p.clone()]);
    assert_eq!(v["cursor"], Value::Null);

    // 参数不对
    for q in ["?limit=0", "?limit=201", "?cursor=nope", "?sort=title"] {
        let (st, e) = list(q).await;
        assert_eq!(st, 400, "{q} {e}");
    }

    // 回收站里的不列
    let r = as_user(c.delete(s.api(&format!("/pages/{a}"))), "alice")
        .send()
        .await
        .unwrap();
    assert!(r.status().is_success());
    let (_, v) = list("").await;
    assert_eq!(ids_of(&v), vec![b.clone(), p.clone()]);

    // 不登录 401
    let r = c.get(&arts).send().await.unwrap();
    assert_eq!(r.status().as_u16(), 401);

    s.stop().await;
}
