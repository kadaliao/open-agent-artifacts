//! 作品（M1）：发布、改、冲突、文件和内容服务、票据、CSP、守卫、权限、共享状态、事件、资源、评论叫 agent、
//! 公开链接、版本和恢复、回收站和 blob 引用、导入、MCP 工具。
mod common;
use common::*;
use futures_util::StreamExt;
use oad_core::AuthConfig;
use oad_core::artifacts::Limits;
use reqwest::header::HeaderMap;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const SECRET: &str = "header-secret";

fn as_user(r: reqwest::RequestBuilder, id: &str) -> reqwest::RequestBuilder {
    r.header("X-OAD-Secret", SECRET)
        .header("X-OAD-User-Id", id)
        .header("X-OAD-User-Name", id)
}

async fn header_server(dir: &std::path::Path) -> Server {
    Server::start(
        dir,
        AuthConfig::Header {
            secret: SECRET.into(),
        },
        fast_hub(),
    )
    .await
}

async fn get(c: &reqwest::Client, url: &str) -> (u16, HeaderMap, Vec<u8>) {
    get_with(c.get(url)).await
}

async fn get_with(r: reqwest::RequestBuilder) -> (u16, HeaderMap, Vec<u8>) {
    let res = r.send().await.unwrap();
    let st = res.status().as_u16();
    let h = res.headers().clone();
    (st, h, res.bytes().await.unwrap().to_vec())
}

fn hv<'a>(h: &'a HeaderMap, k: &str) -> &'a str {
    h.get(k).map(|v| v.to_str().unwrap()).unwrap_or("")
}

fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).to_string()
}

fn sha(b: &[u8]) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(b)
        .iter()
        .map(|x| format!("{x:02x}"))
        .collect()
}

fn html(title: &str, body: &str) -> String {
    format!(
        "<!DOCTYPE html>\n<html lang=\"zh\">\n<head>\n<meta charset=\"utf-8\">\n<title>{title}</title>\n</head>\n<body>\n{body}\n</body>\n</html>\n"
    )
}

/// 用 REST 建作品（请求由调用方带好身份）。
async fn create(r: reqwest::RequestBuilder, body: Value) -> Value {
    let (st, v) = json(r.json(&body)).await;
    assert_eq!(st, 201, "{v}");
    v
}

/// 票据：`{ url, channel, version, expires_at }`。
async fn ticket(r: reqwest::RequestBuilder) -> Value {
    let (st, v) = json(r).await;
    assert_eq!(st, 200, "{v}");
    v
}

/// 同一张票据下另一个文件的地址。
fn sibling(url: &str, path: &str) -> String {
    format!("{}{path}", url.trim_end_matches("index.html"))
}

/// 公开页面里给宿主桥的配置（`window.OAA_SHARE`）。
fn share_cfg(page: &str) -> Value {
    let cfg = page.split("window.OAA_SHARE=").nth(1).unwrap();
    let end = cfg.find(";(function").unwrap();
    serde_json::from_str(&cfg[..end]).unwrap()
}

fn short_limits(f: impl FnOnce(&mut Limits)) -> Limits {
    let mut l = Limits {
        check_cache: Duration::ZERO,
        ..Limits::default()
    };
    f(&mut l);
    l
}

/// 后台读 SSE，收到的 (事件名, 数据) 放进共享的列表。
fn collect_sse(res: reqwest::Response) -> Arc<Mutex<Vec<(String, Value)>>> {
    let out: Arc<Mutex<Vec<(String, Value)>>> = Default::default();
    let o = out.clone();
    tokio::spawn(async move {
        let mut stream = res.bytes_stream();
        let mut buf = String::new();
        while let Some(Ok(chunk)) = stream.next().await {
            buf.push_str(&String::from_utf8_lossy(&chunk));
            while let Some(i) = buf.find("\n\n") {
                let block: String = buf.drain(..i + 2).collect();
                let (mut ev, mut data) = (None, String::new());
                for line in block.lines() {
                    if let Some(e) = line.strip_prefix("event:") {
                        ev = Some(e.trim().to_string());
                    } else if let Some(d) = line.strip_prefix("data:") {
                        data.push_str(d.trim());
                    }
                }
                if let Some(ev) = ev {
                    o.lock()
                        .unwrap()
                        .push((ev, serde_json::from_str(&data).unwrap_or(Value::Null)));
                }
            }
        }
    });
    out
}

/// 1. 发布 index.html + data.json；内容服务；edit 生成 v2；过期的 base_version 冲突；old_text 出现两次整次不生效；
/// 路径检查；接口读出的文件是附件、text/plain；作品不是文档；搜索、目录。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn publish_edit_and_serve() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let ws = s.ws_id();
    let agents = s.api(&format!("/workspaces/{ws}/agents"));
    let (_, token, _) = make_agent(c.post(&agents), "作品助手", "write", None).await;
    let m = mcp_client(&s, &token).await.unwrap();

    let page = html(
        "销售看板",
        "<h1>看板</h1>\n<p class=\"a\">一</p>\n<p class=\"a\">一</p>\n<script>fetch('data.json').then(r => r.json())</script>",
    );
    let (t, err) = call(
        &m,
        "publish_artifact",
        json!({
            "files": [
                { "path": "index.html", "content": page },
                { "path": "data.json", "content": "{\"n\": 42}" }
            ],
            "capabilities": ["state"]
        }),
    )
    .await;
    assert!(!err, "{t}");
    let id = field(&t, "artifact_id");
    assert_eq!(field(&t, "version"), "1");
    assert!(t.contains("销售看板"), "{t}");

    let (st, a) = json(c.get(s.api(&format!("/artifacts/{id}")))).await;
    assert_eq!(st, 200, "{a}");
    assert_eq!(a["kind"], "artifact");
    assert_eq!(a["title"], "销售看板");
    assert_eq!(a["live_version"], 1);
    assert_eq!(a["capabilities"], json!({ "state": {} }));
    assert_eq!(a["version"]["author"]["kind"], "agent");
    let files = a["version"]["files"].as_array().unwrap();
    assert_eq!(files.len(), 2);
    let data = files.iter().find(|f| f["path"] == "data.json").unwrap();
    assert!(
        data["mime"]
            .as_str()
            .unwrap()
            .starts_with("application/json")
    );

    // 票据和内容
    let tk = ticket(c.get(s.api(&format!("/artifacts/{id}/ticket")))).await;
    let url = tk["url"].as_str().unwrap().to_string();
    let channel = tk["channel"].as_str().unwrap().to_string();
    assert!(url.ends_with("/index.html") && url.contains("/c/"), "{url}");
    assert_eq!(channel.len(), 32);
    assert_eq!(tk["version"], 1);
    let (st, h, body) = get(&c, &url).await;
    assert_eq!(st, 200);
    assert!(hv(&h, "content-type").starts_with("text/html"));
    let body = text(&body);
    let head = body.find("<head>").unwrap() + "<head>".len();
    assert!(
        body[head..].starts_with("<script src=\"/c/"),
        "运行时插在 <head> 后面：{body}"
    );
    assert!(body.contains(&format!("data-oaa-channel=\"{channel}\"")));
    assert!(body.contains("<h1>看板</h1>"));
    let csp = hv(&h, "content-security-policy");
    assert!(
        csp.starts_with(
            "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox;"
        ),
        "{csp}"
    );
    for d in [
        "connect-src 'self'",
        "form-action 'none'",
        "object-src 'none'",
        "frame-ancestors",
        "https://cdn.jsdelivr.net",
        "worker-src 'self' blob:",
    ] {
        assert!(csp.contains(d), "{d}：{csp}");
    }
    assert_eq!(hv(&h, "x-content-type-options"), "nosniff");
    assert_eq!(hv(&h, "referrer-policy"), "no-referrer");
    assert_eq!(hv(&h, "access-control-allow-origin"), "*");
    // HTML 每次都问（CSP 在响应头里，工作区的白名单改了要马上生效，M5）；别的文件还是 5 分钟
    assert_eq!(hv(&h, "cache-control"), "private, no-cache");
    // ETag → 304
    let etag = hv(&h, "etag").to_string();
    let (st, _, _) = get_with(c.get(&url).header("if-none-match", &etag)).await;
    assert_eq!(st, 304);
    // 页面里 fetch('data.json')
    let (st, h, b) = get(&c, &sibling(&url, "data.json")).await;
    assert_eq!((st, text(&b).as_str()), (200, "{\"n\": 42}"));
    assert!(hv(&h, "content-security-policy").starts_with("sandbox"));
    let (st, _, b) = get_with(
        c.get(sibling(&url, "data.json"))
            .header("range", "bytes=0-2"),
    )
    .await;
    assert_eq!((st, text(&b).as_str()), (206, "{\"n"));
    // 目录 → index.html；没有斜杠 → 跳转
    let root = sibling(&url, "");
    let (st, _, b) = get(&c, &root).await;
    assert!(st == 200 && text(&b).contains("<h1>看板</h1>"));
    let no_redirect = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap();
    let (st, h, _) = get(&no_redirect, root.trim_end_matches('/')).await;
    assert_eq!(st, 301);
    assert!(hv(&h, "location").ends_with('/'));
    let (st, h, _) = get(&c, &sibling(&url, "nope.js")).await;
    assert_eq!(st, 404);
    assert!(hv(&h, "content-security-policy").starts_with("sandbox"));
    // 运行时脚本
    let (st, h, _) = get(&c, &sibling(&url, "__oaa/runtime.js")).await;
    assert_eq!(st, 200);
    assert!(hv(&h, "content-type").contains("javascript"));

    // edit_artifact → v2
    let (t, err) = call(
        &m,
        "edit_artifact",
        json!({ "artifact_id": id, "base_version": 1, "edits": [{ "old_text": "<h1>看板</h1>", "new_text": "<h1>新看板</h1>" }], "label": "改标题" }),
    )
    .await;
    assert!(!err, "{t}");
    assert_eq!(field(&t, "version"), "2");
    // 旧票据还是 v1
    let (_, _, b) = get(&c, &url).await;
    assert!(text(&b).contains("<h1>看板</h1>"));

    // base_version 过期：冲突，给出最新版本号
    let (t, err) = call(
        &m,
        "publish_artifact",
        json!({ "artifact_id": id, "base_version": 1, "files": [{ "path": "x.txt", "content": "x" }] }),
    )
    .await;
    assert!(
        err && t.contains("v2") && t.contains("read_artifact"),
        "{t}"
    );
    let (st, e) = json(
        c.post(s.api(&format!("/artifacts/{id}/versions")))
            .json(&json!({ "base_version": 1, "files": [] })),
    )
    .await;
    assert_eq!(st, 409, "{e}");
    assert_eq!(e["error"]["code"], "version_conflict");
    assert_eq!(e["error"]["live_version"], 2);

    // old_text 出现两次：整次不生效，版本号不变
    let (t, err) = call(
        &m,
        "edit_artifact",
        json!({ "artifact_id": id, "base_version": 2, "edits": [{ "old_text": "<p class=\"a\">一</p>", "new_text": "二" }] }),
    )
    .await;
    assert!(err && t.contains("read_artifact"), "{t}");
    let (st, e) = json(
        c.post(s.api(&format!("/artifacts/{id}/edit")))
            .json(&json!({
                "base_version": 2,
                "edits": [
                    { "old_text": "<h1>新看板</h1>", "new_text": "<h1>又改</h1>" },
                    { "old_text": "<p class=\"a\">一</p>", "new_text": "二" }
                ]
            })),
    )
    .await;
    assert_eq!(st, 422, "{e}");
    assert_eq!(e["error"]["code"], "edit_not_applied");
    assert_eq!(e["error"]["index"], 1);
    assert_eq!(e["error"]["reason"], "ambiguous");
    let (st, e) = json(c.post(s.api(&format!("/artifacts/{id}/edit"))).json(
        &json!({ "base_version": 2, "edits": [{ "old_text": "没有这句", "new_text": "x" }] }),
    ))
    .await;
    assert_eq!(st, 422);
    assert_eq!(
        (&e["error"]["index"], &e["error"]["reason"]),
        (&json!(0), &json!("not_found"))
    );
    let (_, a) = json(c.get(s.api(&format!("/artifacts/{id}")))).await;
    assert_eq!(a["live_version"], 2);

    // read_artifact
    let (t, err) = call(&m, "read_artifact", json!({ "artifact_id": id })).await;
    assert!(
        !err && t.contains("<h1>新看板</h1>") && t.contains("v2"),
        "{t}"
    );
    let (t, _) = call(
        &m,
        "read_artifact",
        json!({ "artifact_id": id, "path": "index.html", "offset": 3, "limit": 2 }),
    )
    .await;
    assert!(t.contains("offset: 5"), "{t}");

    // 路径检查
    for bad in ["../x", "/x", "a//b", "__oaa/x", "a/./b", "x/", "a\\b"] {
        let (st, e) = json(
            c.post(s.api(&format!("/artifacts/{id}/versions")))
                .json(&json!({ "base_version": 2, "files": [{ "path": bad, "content": "x" }] })),
        )
        .await;
        assert_eq!(st, 400, "{bad}：{e}");
    }
    // replace 没有 index.html
    let (st, _) = json(
        c.post(s.api(&format!("/artifacts/{id}/versions"))).json(
            &json!({ "base_version": 2, "mode": "replace", "files": [{ "path": "a.js", "content": "1" }] }),
        ),
    )
    .await;
    assert_eq!(st, 400);
    // patch：加一个、删一个
    let (st, v) = json(
        c.post(s.api(&format!("/artifacts/{id}/versions"))).json(&json!({
            "base_version": 2,
            "files": [{ "path": "js/app.js", "content": "console.log(1)" }, { "path": "img/a.png", "content_base64": "iVBORw0KGgo=" }],
            "remove": ["data.json"]
        })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    assert_eq!(v["seq"], 3);
    let paths: Vec<&str> = v["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["path"].as_str().unwrap())
        .collect();
    assert_eq!(paths, vec!["img/a.png", "index.html", "js/app.js"]);

    // 接口读文件：一律附件、HTML 和 JS 按 text/plain，带 sandbox
    for (p, want) in [
        ("index.html", "<h1>新看板</h1>"),
        ("js/app.js", "console.log(1)"),
    ] {
        let (st, h, b) = get(&c, &s.api(&format!("/artifacts/{id}/files/{p}"))).await;
        assert_eq!(st, 200);
        assert!(text(&b).contains(want));
        assert!(
            hv(&h, "content-disposition").starts_with("attachment"),
            "{p}"
        );
        assert_eq!(hv(&h, "content-type"), "text/plain; charset=utf-8", "{p}");
        assert!(hv(&h, "content-security-policy").contains("sandbox"));
        assert_eq!(hv(&h, "x-content-type-options"), "nosniff");
    }
    let (st, _, b) = get(&c, &s.api(&format!("/artifacts/{id}/files/img/a.png"))).await;
    assert_eq!(
        (st, b),
        (200, vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a])
    );
    let (_, fl) = json(c.get(s.api(&format!("/artifacts/{id}/files?version=1")))).await;
    assert_eq!(fl["version"], 1);
    assert_eq!(fl["files"].as_array().unwrap().len(), 2);
    let (st, h, b) = get(&c, &s.api(&format!("/artifacts/{id}/archive.zip"))).await;
    assert_eq!(st, 200);
    assert_eq!(hv(&h, "content-type"), "application/zip");
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(b)).unwrap();
    assert_eq!(z.len(), 3);
    let mut s1 = String::new();
    std::io::Read::read_to_string(&mut z.by_name("js/app.js").unwrap(), &mut s1).unwrap();
    assert_eq!(s1, "console.log(1)");

    // 作品不是文档
    let (st, e) = json(c.get(s.api(&format!("/pages/{id}/content")))).await;
    assert_eq!(st, 409);
    assert_eq!(e["error"]["code"], "not_a_document");
    let (st, _) = json(c.get(s.api(&format!("/pages/{id}/versions")))).await;
    assert_eq!(st, 409);
    // 也进不了文档同步
    let mut y = YClient::new(9101);
    y.connect(&s.ws(&id), &[]).await;
    eventually("同步被拒", async || {
        y.state.lock().unwrap().denied.as_deref() == Some("not_a_document")
    })
    .await;
    let (_, pages) = json(c.get(s.api(&format!("/workspaces/{ws}/pages")))).await;
    assert!(
        pages["pages"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["id"] == id.as_str() && p["kind"] == "artifact"),
        "{pages}"
    );
    let (t, _) = call(&m, "list_pages", json!({})).await;
    assert!(t.contains("［作品］销售看板"), "{t}");
    let (t, err) = call(&m, "read_page", json!({ "page_id": id })).await;
    assert!(!err && t.contains("read_artifact"), "{t}");
    let (t, err) = call(
        &m,
        "edit_page",
        json!({ "page_id": id, "ops": [{ "op": "append", "markdown": "x" }] }),
    )
    .await;
    assert!(err && t.contains("read_artifact"), "{t}");

    // 搜索：标题和 index.html 的文字
    eventually("搜到作品", async || {
        let (_, v) = json(c.get(s.api(&format!(
            "/workspaces/{ws}/search?q=%E6%96%B0%E7%9C%8B%E6%9D%BF"
        ))))
        .await;
        v["results"].as_array().is_some_and(|r| {
            r.iter()
                .any(|x| x["page_id"] == id.as_str() && x["kind"] == "artifact")
        })
    })
    .await;
    let (t, _) = call(&m, "search_pages", json!({ "query": "新看板" })).await;
    assert!(t.contains("（作品）"), "{t}");
    s.stop().await;
}

/// 3. 安全：票据只认它那个作品、那一版；改动任何一段、过期、作品删了都 403；Origin: null 除了 /c/ 一律拒绝。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn tickets_and_guard() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    s.core.artifacts.set_limits(short_limits(|_| {}));
    let c = http();
    let ws = s.ws_id();
    let a = create(
        c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
        json!({ "files": [{ "path": "index.html", "content": html("A", "a") }] }),
    )
    .await;
    let b = create(
        c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
        json!({ "title": "B", "files": [{ "path": "index.html", "content": html("B", "b") }, { "path": "secret.txt", "content": "秘密" }] }),
    )
    .await;
    assert_eq!(a["title"], "A", "没给标题用 <title>");
    let (ida, idb) = (a["id"].as_str().unwrap(), b["id"].as_str().unwrap());
    let ta = ticket(c.get(s.api(&format!("/artifacts/{ida}/ticket")))).await;
    let url = ta["url"].as_str().unwrap();
    let (st, _, _) = get(&c, url).await;
    assert_eq!(st, 200);
    // A 的票据读不到 B 的文件
    let (st, _, _) = get(&c, &sibling(url, "secret.txt")).await;
    assert_eq!(st, 404);
    // 改动票据的任何一段 → 403
    let t = url.split("/c/").nth(1).unwrap().split('/').next().unwrap();
    let parts: Vec<&str> = t.split('.').collect();
    assert_eq!(parts.len(), 5);
    assert!(parts[2].starts_with('u'));
    for i in 0..5 {
        let mut p = parts.clone();
        let changed = match i {
            0 => idb.to_string(),
            1 => "2".to_string(),
            2 => "uother".to_string(),
            3 => (parts[3].parse::<i64>().unwrap() + 3600).to_string(),
            _ => format!("{}x", &parts[4][..parts[4].len() - 1]),
        };
        p[i] = &changed;
        let bad = url.replace(t, &p.join("."));
        let (st, h, body) = get(&c, &sibling(&bad, "secret.txt")).await;
        assert_eq!(st, 403, "第 {i} 段：{}", text(&body));
        assert!(hv(&h, "content-security-policy").starts_with("sandbox"));
    }
    let (st, _, _) = get(&c, &url.replace(t, &parts[..4].join("."))).await;
    assert_eq!(st, 403);

    // Origin: null（沙箱里的页面）：接口、MCP 一律拒绝，/c/ 照常
    for (m, path) in [
        (reqwest::Method::GET, s.api("/me")),
        (reqwest::Method::GET, s.api(&format!("/artifacts/{ida}"))),
        (
            reqwest::Method::POST,
            s.api(&format!("/workspaces/{ws}/pages")),
        ),
        (
            reqwest::Method::PUT,
            s.api(&format!("/artifacts/{ida}/state/k")),
        ),
        (reqwest::Method::POST, s.mcp()),
    ] {
        let (st, e) = json(
            c.request(m.clone(), &path)
                .header("origin", "null")
                .json(&json!({ "title": "x", "value": 1 })),
        )
        .await;
        assert_eq!(st, 403, "{m} {path}：{e}");
        assert_eq!(e["error"]["code"], "forbidden_origin", "{path}");
    }
    let (st, _, _) = get_with(c.get(url).header("origin", "null")).await;
    assert_eq!(st, 200);

    // 作品删了：票据立刻失效（检查结果没缓存）
    let r = c
        .delete(s.api(&format!("/pages/{ida}")))
        .send()
        .await
        .unwrap();
    assert!(r.status().is_success());
    let (st, _, _) = get(&c, url).await;
    assert_eq!(st, 403);

    // 过期
    s.core
        .artifacts
        .set_limits(short_limits(|l| l.ticket_ttl = 1));
    let tb = ticket(c.get(s.api(&format!("/artifacts/{idb}/ticket")))).await;
    let exp = tb["expires_at"].as_i64().unwrap();
    let now = oad_core::ids::now_ms() / 1000;
    assert!(exp - now <= 2, "{exp} {now}");
    tokio::time::sleep(Duration::from_millis(
        ((exp - now + 1).max(1) * 1000 + 200) as u64,
    ))
    .await;
    let (st, _, body) = get(&c, tb["url"].as_str().unwrap()).await;
    assert_eq!((st, text(&body).as_str()), (403, "ticket expired"));
    s.stop().await;
}

/// 会话 cookie 是 SameSite=Lax、HttpOnly：不透明源里的请求不会带它。
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn session_cookie_is_lax() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::Local, fast_hub()).await;
    s.core
        .ensure_admin("owner@example.com", "owner-password")
        .await
        .unwrap();
    let r = http()
        .post(s.api("/auth/login"))
        .json(&json!({ "email": "owner@example.com", "password": "owner-password" }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);
    let cookie = r.headers()["set-cookie"].to_str().unwrap().to_string();
    assert!(cookie.contains("SameSite=Lax"), "{cookie}");
    assert!(cookie.contains("HttpOnly"), "{cookie}");
    s.stop().await;
}

/// 内容域名模式：内容域名上只有 /c/ 和 /healthz；应用域名上的 /c/ 404；票据地址用内容域名；frame-ancestors 是应用的源。
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn content_host_mode() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = oad_server::ServerConfig {
        public_url: Some("http://app.test".into()),
        content_url: Some("http://content.test".into()),
        content_csp_sources: vec!["https://cdn.example.com".into()],
        ..Default::default()
    };
    let s = Server::start_with(dir.path(), AuthConfig::None, fast_hub(), cfg).await;
    let c = http();
    let ws = s.ws_id();
    let at = |host: &'static str, r: reqwest::RequestBuilder| r.header("host", host);
    let a = create(
        at(
            "app.test",
            c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
        ),
        json!({ "files": [{ "path": "index.html", "content": html("A", "a") }] }),
    )
    .await;
    let id = a["id"].as_str().unwrap();
    let tk = ticket(at(
        "app.test",
        c.get(s.api(&format!("/artifacts/{id}/ticket"))),
    ))
    .await;
    let url = tk["url"].as_str().unwrap();
    assert!(url.starts_with("http://content.test/c/"), "{url}");
    let path = url.trim_start_matches("http://content.test");
    let local = format!("http://{}{path}", s.addr);
    let (st, h, _) = get_with(at("content.test", c.get(&local))).await;
    assert_eq!(st, 200);
    let csp = hv(&h, "content-security-policy");
    assert!(csp.contains("frame-ancestors http://app.test"), "{csp}");
    assert!(csp.contains("https://cdn.example.com"), "{csp}");
    assert!(!csp.contains("cdn.jsdelivr.net"), "{csp}");
    let (st, _, b) = get_with(at(
        "content.test",
        c.get(format!("http://{}/healthz", s.addr)),
    ))
    .await;
    assert_eq!((st, text(&b).as_str()), (200, "ok"));
    for p in ["/api/v1/me", "/", "/mcp", "/_oaa/host.js"] {
        let (st, _, _) = get_with(at("content.test", c.get(format!("http://{}{p}", s.addr)))).await;
        assert_eq!(st, 404, "{p}");
    }
    let (st, _, _) = get_with(at("app.test", c.get(&local))).await;
    assert_eq!(st, 404);
    let (st, _, _) = get_with(at("app.test", c.get(s.api("/me")))).await;
    assert_eq!(st, 200);
    s.stop().await;
}

/// 2. 权限、共享状态、能力声明、事件、资源；agent 读写状态。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn state_permissions_and_events() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let mut ids = Vec::new();
    for u in ["alice", "bob", "carol"] {
        let (_, me) = json(as_user(c.get(s.api("/me")), u)).await;
        ids.push(me["user"]["id"].as_str().unwrap().to_string());
    }
    let (st, v) = json(
        as_user(
            c.patch(s.api(&format!("/workspaces/{ws}/members/{}", ids[2]))),
            "alice",
        )
        .json(&json!({ "role": "viewer" })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let sse = as_user(c.get(s.api(&format!("/workspaces/{ws}/events"))), "bob")
        .send()
        .await
        .unwrap();
    let events = collect_sse(sse);

    let a = create(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/artifacts"))), "alice"),
        json!({ "title": "投票", "files": [{ "path": "index.html", "content": html("投票", "") }] }),
    )
    .await;
    let id = a["id"].as_str().unwrap().to_string();
    let api = |p: &str| s.api(&format!("/artifacts/{id}{p}"));

    // viewer：能看、能拿票据；不能发布、不能改声明
    let (st, _) = json(as_user(c.get(api("")), "carol")).await;
    assert_eq!(st, 200);
    ticket(as_user(c.get(api("/ticket")), "carol")).await;
    let (st, _) = json(
        as_user(c.post(api("/versions")), "carol").json(&json!({ "base_version": 1, "files": [] })),
    )
    .await;
    assert_eq!(st, 403);
    let (st, _) = json(
        as_user(c.put(api("/capabilities")), "carol").json(&json!({ "capabilities": ["state"] })),
    )
    .await;
    assert_eq!(st, 403);
    // 没声明 state：网页会话的状态接口 403
    let (st, e) =
        json(as_user(c.put(api("/state/votes/carol")), "carol").json(&json!({ "value": "面" })))
            .await;
    assert_eq!(st, 403, "{e}");
    assert_eq!(e["error"]["code"], "capability_not_declared");
    assert_eq!(e["error"]["capability"], "state");
    let (st, _) = json(as_user(c.get(api("/state")), "carol")).await;
    assert_eq!(st, 403);
    // 声明
    let (st, _) = json(
        as_user(c.put(api("/capabilities")), "alice")
            .json(&json!({ "capabilities": { "nope": {} } })),
    )
    .await;
    assert_eq!(st, 400);
    let caps = json!({ "state": { "rules": { "votes/": "own", "notes/": "all" } }, "user": {}, "assets": {} });
    let (st, v) =
        json(as_user(c.put(api("/capabilities")), "alice").json(&json!({ "capabilities": caps })))
            .await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["capabilities"], caps);

    // viewer 能投自己的票（votes/ 是 own）
    let (st, v) =
        json(as_user(c.put(api("/state/votes/carol")), "carol").json(&json!({ "value": "面" })))
            .await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(
        (
            v["rev"].as_i64(),
            v["updated_by"]["name"].as_str(),
            v["created_by"]["name"].as_str()
        ),
        (Some(1), Some("carol"), Some("carol"))
    );
    // if_rev: 0 = 必须还不存在
    let (st, e) = json(
        as_user(c.put(api("/state/votes/carol")), "carol")
            .json(&json!({ "value": "饭", "if_rev": 0 })),
    )
    .await;
    assert_eq!(st, 409, "{e}");
    assert_eq!(e["error"]["code"], "rev_conflict");
    assert_eq!(e["error"]["current"]["value"], "面");
    let (st, v) = json(
        as_user(c.put(api("/state/votes/carol")), "carol")
            .json(&json!({ "value": "饭", "if_rev": 1 })),
    )
    .await;
    assert_eq!((st, v["rev"].as_i64()), (200, Some(2)));
    let (st, _) = json(
        as_user(c.put(api("/state/votes/bob")), "bob")
            .json(&json!({ "value": { "pick": "面", "n": 2 }, "if_rev": 0 })),
    )
    .await;
    assert_eq!(st, 200);
    // 键可以带空格、斜杠（URL 编码）
    let (st, v) =
        json(as_user(c.put(api("/state/notes/a%20b")), "bob").json(&json!({ "value": [1, 2] })))
            .await;
    assert_eq!((st, v["key"].as_str()), (200, Some("notes/a b")));
    let (_, l) = json(as_user(c.get(api("/state?prefix=votes/")), "carol")).await;
    let keys: Vec<&str> = l["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["key"].as_str().unwrap())
        .collect();
    assert_eq!(keys, vec!["votes/bob", "votes/carol"]);
    let (_, l) = json(as_user(c.get(api("/state")), "carol")).await;
    assert_eq!(l["entries"].as_array().unwrap().len(), 3);
    let (st, v) = json(as_user(c.get(api("/state/votes/bob")), "carol")).await;
    assert_eq!((st, &v["value"]["n"]), (200, &json!(2)));
    // 删除：if_rev 对不上 409；对上 204；之后 404
    let r = as_user(c.delete(api("/state/votes/bob?if_rev=5")), "bob")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 409);
    let r = as_user(c.delete(api("/state/votes/bob?if_rev=1")), "bob")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    let (st, _) = json(as_user(c.get(api("/state/votes/bob")), "carol")).await;
    assert_eq!(st, 404);
    // 上限：单个值、键数
    s.core.artifacts.set_limits(short_limits(|l| {
        l.state_value_max = 100;
        l.state_max_keys = 3;
    }));
    let (st, e) =
        json(as_user(c.put(api("/state/big")), "bob").json(&json!({ "value": "x".repeat(200) })))
            .await;
    assert_eq!(st, 413, "{e}");
    let (st, _) = json(as_user(c.put(api("/state/k3")), "bob").json(&json!({ "value": 3 }))).await;
    assert_eq!(st, 200);
    let (st, e) = json(as_user(c.put(api("/state/k4")), "bob").json(&json!({ "value": 4 }))).await;
    assert_eq!(st, 413, "{e}");
    assert_eq!(e["error"]["code"], "too_large");
    s.core.artifacts.set_limits(Limits::default());

    // 资源：viewer 也能传；只有用它的作品的票据能取
    let png = vec![0x89u8, b'P', b'N', b'G', 1, 2, 3];
    let (st, up) = json(
        as_user(c.post(api("/assets?name=图%201.png")), "carol")
            .header("content-type", "image/png")
            .body(png.clone()),
    )
    .await;
    assert_eq!(st, 201, "{up}");
    let rel = up["url"].as_str().unwrap();
    assert!(rel.starts_with("__oaa/files/"), "{rel}");
    let tk = ticket(as_user(c.get(api("/ticket")), "carol")).await;
    let (st, h, b) = get(&c, &sibling(tk["url"].as_str().unwrap(), rel)).await;
    assert_eq!((st, b), (200, png));
    assert!(hv(&h, "content-security-policy").starts_with("sandbox"));
    let other = create(
        as_user(
            c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
            "alice",
        ),
        json!({ "files": [{ "path": "index.html", "content": html("别的", "") }] }),
    )
    .await;
    let oid = other["id"].as_str().unwrap().to_string();
    let tk2 = ticket(as_user(
        c.get(s.api(&format!("/artifacts/{oid}/ticket"))),
        "alice",
    ))
    .await;
    let (st, _, _) = get(&c, &sibling(tk2["url"].as_str().unwrap(), rel)).await;
    assert_eq!(st, 404);
    // 没声明 assets 的作品不能传
    let (st, _) = json(
        as_user(
            c.post(s.api(&format!("/artifacts/{oid}/assets?name=a.png"))),
            "carol",
        )
        .body(vec![1u8]),
    )
    .await;
    assert_eq!(st, 403);

    // 发新版本 → artifact.version 事件
    let (st, _) = json(as_user(c.post(api("/versions")), "alice").json(&json!({
        "base_version": 1, "files": [{ "path": "index.html", "content": html("投票", "v2") }]
    })))
    .await;
    assert_eq!(st, 201);
    eventually("收到作品事件", async || {
        let evs = events.lock().unwrap();
        let ver = evs.iter().any(|(n, d)| {
            n == "artifact.version"
                && d["page_id"] == id.as_str()
                && d["seq"] == 2
                && d["author"]["name"] == "alice"
        });
        let set = evs.iter().any(|(n, d)| {
            n == "artifact.state"
                && d["key"] == "votes/carol"
                && d["rev"] == 2
                && d["value"] == "饭"
                && d["by"]["name"] == "carol"
                && d["created_by"]["name"] == "carol"
        });
        let del = evs
            .iter()
            .any(|(n, d)| n == "artifact.state" && d["key"] == "votes/bob" && d["deleted"] == true);
        ver && set && del
    })
    .await;

    // agent：write 范围能读写（不要求声明），read 范围只能读
    let agents = s.api(&format!("/workspaces/{ws}/agents"));
    let (_, wtok, _) = make_agent(as_user(c.post(&agents), "alice"), "写", "write", None).await;
    let (_, rtok, _) = make_agent(as_user(c.post(&agents), "alice"), "读", "read", None).await;
    let w = mcp_client(&s, &wtok).await.unwrap();
    let r = mcp_client(&s, &rtok).await.unwrap();
    let (t, err) = call(
        &w,
        "artifact_state",
        json!({ "artifact_id": oid, "action": "set", "key": "seed", "value": { "rows": [1, 2] } }),
    )
    .await;
    assert!(!err && t.contains("rev 1"), "{t}");
    let (t, err) = call(
        &w,
        "artifact_state",
        json!({ "artifact_id": oid, "action": "set", "key": "seed", "value": 1, "if_rev": 0 }),
    )
    .await;
    assert!(err && t.contains("rows"), "冲突时给出现在的值：{t}");
    let (t, err) = call(
        &r,
        "artifact_state",
        json!({ "artifact_id": id, "action": "list", "prefix": "votes/" }),
    )
    .await;
    assert!(!err && t.contains("votes/carol = \"饭\""), "{t}");
    let (t, err) = call(
        &r,
        "artifact_state",
        json!({ "artifact_id": id, "action": "get", "key": "votes/carol" }),
    )
    .await;
    assert!(!err && t.contains("rev 2"), "{t}");
    let (t, err) = call(
        &r,
        "artifact_state",
        json!({ "artifact_id": id, "action": "set", "key": "x", "value": 1 }),
    )
    .await;
    assert!(err, "{t}");
    let (t, err) = call(
        &w,
        "artifact_state",
        json!({ "artifact_id": oid, "action": "delete", "key": "seed" }),
    )
    .await;
    assert!(!err, "{t}");
    s.stop().await;
}

/// 共享状态的写入规则：默认 editors（只读成员写不了）、own（谁都能建自己的键，改、删只有建它的人，编辑者也不行，删了能重建）、
/// all、最长前缀、`""` 前缀、错误信息说明是哪条规则；agent（REST 的 token、MCP）不受限，只读的 agent 照旧不能写；声明校验。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn state_write_rules() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    // alice 是所有者，bob 是 editor，carol、dave 改成 viewer
    let mut ids = Vec::new();
    for u in ["alice", "bob", "carol", "dave"] {
        let (_, me) = json(as_user(c.get(s.api("/me")), u)).await;
        ids.push(me["user"]["id"].as_str().unwrap().to_string());
    }
    for i in [2, 3] {
        let (st, v) = json(
            as_user(
                c.patch(s.api(&format!("/workspaces/{ws}/members/{}", ids[i]))),
                "alice",
            )
            .json(&json!({ "role": "viewer" })),
        )
        .await;
        assert_eq!(st, 200, "{v}");
    }
    let a = create(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/artifacts"))), "alice"),
        json!({ "title": "规则", "files": [{ "path": "index.html", "content": html("规则", "") }], "capabilities": ["state"] }),
    )
    .await;
    assert_eq!(a["capabilities"], json!({ "state": {} }));
    let id = a["id"].as_str().unwrap().to_string();
    let api = |p: &str| s.api(&format!("/artifacts/{id}{p}"));
    let declare = async |caps: Value| {
        let (st, v) = json(
            as_user(c.put(api("/capabilities")), "alice").json(&json!({ "capabilities": caps })),
        )
        .await;
        assert_eq!(st, 200, "{v}");
        v["capabilities"].clone()
    };
    let put = async |who: &str, key: &str, value: Value| {
        json(as_user(c.put(api(&format!("/state/{key}"))), who).json(&json!({ "value": value })))
            .await
    };
    let del = async |who: &str, key: &str| {
        let r = as_user(c.delete(api(&format!("/state/{key}"))), who)
            .send()
            .await
            .unwrap();
        let st = r.status().as_u16();
        (st, r.json::<Value>().await.unwrap_or(Value::Null))
    };
    let denied = |(st, e): (u16, Value), what: &str| {
        assert_eq!(st, 403, "{what}：{e}");
        assert_eq!(e["error"]["code"], "forbidden", "{what}：{e}");
        e["error"]["message"].as_str().unwrap().to_string()
    };

    // 1. 默认（旧写法 ["state"]）：editors。只读成员新建、改、删都不行；editor、所有者可以
    let m = denied(
        put("carol", "tally", json!(1)).await,
        "viewer 写默认规则的键",
    );
    assert!(m.contains("tally") && m.contains("默认是 editors"), "{m}");
    let (st, v) = put("bob", "tally", json!(1)).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["created_by"]["name"], "bob");
    denied(put("carol", "tally", json!(2)).await, "viewer 改");
    denied(del("carol", "tally").await, "viewer 删");
    // 英文的错误信息也说明是哪条规则
    let (st, e) = json(
        as_user(c.put(api("/state/tally")), "carol")
            .header("accept-language", "en")
            .json(&json!({ "value": 3 })),
    )
    .await;
    assert_eq!(st, 403);
    let m = e["error"]["message"].as_str().unwrap();
    assert!(
        m.contains("tally") && m.contains("defaults to editors"),
        "{m}"
    );
    let (st, v) = put("alice", "tally", json!(2)).await;
    assert_eq!((st, v["rev"].as_i64()), (200, Some(2)));
    // 改了的键：建的人不变，写的人换了
    assert_eq!(
        (
            v["created_by"]["name"].as_str(),
            v["updated_by"]["name"].as_str()
        ),
        (Some("bob"), Some("alice"))
    );
    // 明写 write: editors：信息里说是 state.write
    assert_eq!(
        declare(json!({ "state": { "write": "editors" } })).await,
        json!({ "state": { "write": "editors" } })
    );
    let m = denied(put("carol", "tally", json!(3)).await, "write: editors");
    assert!(m.contains("state.write 是 editors"), "{m}");
    assert_eq!(del("bob", "tally").await.0, 204);

    // 2. own：只读成员能建自己的键；别人（只读成员、editor、所有者）改不了、删不了；建的人能改、删；删了谁都能重建
    declare(json!({ "state": { "rules": { "votes/": "own" } } })).await;
    let (st, v) = put("carol", "votes/carol", json!("A")).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["created_by"]["name"], "carol");
    for who in ["dave", "bob", "alice"] {
        let m = denied(put(who, "votes/carol", json!("B")).await, who);
        assert!(
            m.contains("votes/carol") && m.contains("\"votes/\" 是 own"),
            "{m}"
        );
        denied(del(who, "votes/carol").await, who);
    }
    // 规则先于 if_rev：别人的键带 if_rev 也是 403
    let (st, e) = json(
        as_user(c.put(api("/state/votes/carol")), "dave")
            .json(&json!({ "value": "B", "if_rev": 0 })),
    )
    .await;
    assert_eq!(st, 403, "{e}");
    let (st, v) = put("dave", "votes/dave", json!("B")).await;
    assert_eq!(st, 200, "{v}");
    let (st, v) = put("carol", "votes/carol", json!("C")).await;
    assert_eq!((st, v["rev"].as_i64()), (200, Some(2)));
    assert_eq!(v["created_by"]["name"], "carol");
    // 规则外的键：默认 editors
    denied(put("carol", "tally", json!(1)).await, "规则外");
    // 删不存在的键算成功；建的人删掉以后别人能重建，成了新的主人
    assert_eq!(del("dave", "votes/nobody").await.0, 204);
    assert_eq!(del("carol", "votes/carol").await.0, 204);
    let (st, v) = put("dave", "votes/carol", json!("D")).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(
        (v["rev"].as_i64(), v["created_by"]["name"].as_str()),
        (Some(1), Some("dave"))
    );
    denied(put("carol", "votes/carol", json!("E")).await, "原来的主人");
    let (st, v) = json(as_user(c.get(api("/state?prefix=votes/")), "carol")).await;
    assert_eq!(st, 200);
    let who: Vec<(&str, &str)> = v["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| {
            (
                e["key"].as_str().unwrap(),
                e["created_by"]["name"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(who, vec![("votes/carol", "dave"), ("votes/dave", "dave")]);

    // 3. all：谁都能写、改、删别人的
    declare(json!({ "state": { "rules": { "chat/": "all" } } })).await;
    assert_eq!(put("carol", "chat/1", json!("hi")).await.0, 200);
    let (st, v) = put("dave", "chat/1", json!("yo")).await;
    assert_eq!(st, 200);
    assert_eq!(
        (
            v["created_by"]["name"].as_str(),
            v["updated_by"]["name"].as_str()
        ),
        (Some("carol"), Some("dave"))
    );
    assert_eq!(del("dave", "chat/1").await.0, 204);
    // 声明里没有 votes/ 了：votes/carol 回到默认 editors
    denied(put("dave", "votes/carol", json!("x")).await, "规则去掉以后");

    // 4. 最长前缀；没有对得上的用 write
    let caps = json!({ "state": { "write": "all", "rules": { "a/": "own", "a/b/": "editors", "a/b/c/": "all" } } });
    assert_eq!(declare(caps.clone()).await, caps);
    assert_eq!(put("carol", "z", json!(1)).await.0, 200);
    assert_eq!(put("dave", "z", json!(2)).await.0, 200);
    assert_eq!(put("carol", "a/1", json!(1)).await.0, 200);
    denied(put("dave", "a/1", json!(2)).await, "a/ 是 own");
    let m = denied(put("carol", "a/b/1", json!(1)).await, "a/b/ 是 editors");
    assert!(m.contains("\"a/b/\" 是 editors"), "{m}");
    assert_eq!(put("bob", "a/b/1", json!(1)).await.0, 200);
    assert_eq!(put("carol", "a/b/c/1", json!(1)).await.0, 200);
    assert_eq!(put("dave", "a/b/c/1", json!(2)).await.0, 200);
    // "" 也是前缀：盖过 write
    declare(json!({ "state": { "write": "all", "rules": { "": "editors" } } })).await;
    denied(put("carol", "z", json!(3)).await, "\"\" 是 editors");
    declare(json!({ "state": { "rules": { "": "own" } } })).await;
    assert_eq!(put("carol", "mine", json!(1)).await.0, 200);
    denied(put("dave", "mine", json!(1)).await, "\"\" 是 own");

    // 5. agent 不受规则限制：REST（token）和 MCP 都能改、删别人建的键；只读的 agent 照旧不能写
    declare(json!({ "state": { "rules": { "votes/": "own" } } })).await;
    let agents = s.api(&format!("/workspaces/{ws}/agents"));
    let (_, wtok, _) = make_agent(as_user(c.post(&agents), "alice"), "写", "write", None).await;
    let (_, rtok, _) = make_agent(as_user(c.post(&agents), "alice"), "读", "read", None).await;
    let (st, v) = json(
        c.put(api("/state/votes/carol"))
            .bearer_auth(&wtok)
            .json(&json!({ "value": "agent" })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["created_by"]["name"], "dave");
    let (st, v) = json(
        c.put(api("/state/tally"))
            .bearer_auth(&wtok)
            .json(&json!({ "value": 9 })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let (st, e) = json(
        c.put(api("/state/votes/x"))
            .bearer_auth(&rtok)
            .json(&json!({ "value": 1 })),
    )
    .await;
    assert_eq!(st, 403, "{e}");
    let w = mcp_client(&s, &wtok).await.unwrap();
    let (t, err) = call(
        &w,
        "artifact_state",
        json!({ "artifact_id": id, "action": "set", "key": "votes/dave", "value": "改了" }),
    )
    .await;
    assert!(!err, "{t}");
    let (t, err) = call(
        &w,
        "artifact_state",
        json!({ "artifact_id": id, "action": "list", "prefix": "votes/" }),
    )
    .await;
    assert!(
        !err && t.contains("votes/dave = \"改了\"") && t.contains("dave 建的"),
        "{t}"
    );
    let (t, err) = call(
        &w,
        "artifact_state",
        json!({ "artifact_id": id, "action": "delete", "key": "votes/dave" }),
    )
    .await;
    assert!(!err, "{t}");
    let r = mcp_client(&s, &rtok).await.unwrap();
    let (t, err) = call(
        &r,
        "artifact_state",
        json!({ "artifact_id": id, "action": "set", "key": "votes/r", "value": 1 }),
    )
    .await;
    assert!(err, "{t}");

    // 6. 声明校验：值只认 editors / own / all；rules 要是对象；前缀 ≤ 200 个字符；≤ 50 条
    let long = "长".repeat(201);
    let many: serde_json::Map<String, Value> =
        (0..51).map(|i| (format!("p{i}/"), json!("own"))).collect();
    for bad in [
        json!({ "state": { "write": "nobody" } }),
        json!({ "state": { "write": "none" } }),
        json!({ "state": { "write": 1 } }),
        json!({ "state": { "rules": { "votes/": "none" } } }),
        json!({ "state": { "rules": ["votes/"] } }),
        json!({ "state": { "rules": { long.clone(): "own" } } }),
        json!({ "state": { "rules": many } }),
    ] {
        let (st, e) = json(
            as_user(c.put(api("/capabilities")), "alice").json(&json!({ "capabilities": bad })),
        )
        .await;
        assert_eq!(st, 400, "{bad}：{e}");
        assert_eq!(e["error"]["code"], "bad_request", "{e}");
    }
    let (_, e) = json(
        as_user(c.put(api("/capabilities")), "alice")
            .json(&json!({ "capabilities": { "state": { "rules": { "votes/": "none" } } } })),
    )
    .await;
    let m = e["error"]["message"].as_str().unwrap();
    assert!(m.contains("\"votes/\"") && m.contains("none"), "{m}");
    // 边界上的能过；不认识的设置去掉，空的 rules 不留
    let ok: serde_json::Map<String, Value> =
        (0..50).map(|i| (format!("p{i}/"), json!("all"))).collect();
    assert_eq!(
        declare(json!({ "state": { "rules": ok.clone() } })).await["state"]["rules"],
        Value::Object(ok)
    );
    let edge = "长".repeat(200);
    assert_eq!(
        declare(json!({ "state": { "rules": { edge.clone(): "own" } } })).await,
        json!({ "state": { "rules": { edge: "own" } } })
    );
    assert_eq!(
        declare(json!({ "state": { "write": "own", "rules": {}, "extra": 1 } })).await,
        json!({ "state": { "write": "own" } })
    );
    // MCP 的 declare_capabilities 也检查
    let (t, err) = call(
        &w,
        "declare_capabilities",
        json!({ "artifact_id": id, "capabilities": { "state": { "write": "anyone" } } }),
    )
    .await;
    assert!(err && t.contains("state.write"), "{t}");
    s.stop().await;
}

/// 迁移 009：已有的状态条目用 updated_by 回填 created_by（先退回到 008 的样子：去掉 009、010 加的列和表、退回版本号，再打开）。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn migration_backfills_state_creator() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let a = create(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/artifacts"))), "alice"),
        json!({ "files": [{ "path": "index.html", "content": html("旧", "") }], "capabilities": ["state"] }),
    )
    .await;
    let id = a["id"].as_str().unwrap().to_string();
    for (who, key) in [("alice", "a"), ("bob", "b")] {
        let (st, v) = json(
            as_user(c.put(s.api(&format!("/artifacts/{id}/state/{key}"))), who)
                .json(&json!({ "value": key })),
        )
        .await;
        assert_eq!(st, 200, "{v}");
    }
    s.stop().await;

    // 退回到迁移 008 之后的样子
    match std::env::var("OAD_TEST_POSTGRES_URL")
        .ok()
        .filter(|v| !v.is_empty())
    {
        None => {
            let db = rusqlite::Connection::open(dir.path().join("oad.db")).unwrap();
            db.execute_batch(
                "ALTER TABLE artifact_state DROP COLUMN created_by;
                 DROP TABLE type_blobs; DROP TABLE artifact_types; DROP INDEX artifacts_type;
                 ALTER TABLE artifacts DROP COLUMN type_major;
                 ALTER TABLE artifact_versions DROP COLUMN type_version;
                 DROP TABLE group_members; DROP TABLE groups; DROP TABLE node_grants; DROP TABLE node_access;
                 DROP TABLE audit_log;
                 PRAGMA user_version = 8;",
            )
            .unwrap();
        }
        Some(url) => {
            let schema = std::fs::read_to_string(dir.path().join("pg_schema")).unwrap();
            let schema = schema.trim();
            let sql = format!(
                "ALTER TABLE {schema}.artifact_state DROP COLUMN created_by;
                 DROP TABLE {schema}.type_blobs; DROP TABLE {schema}.artifact_types;
                 DROP INDEX {schema}.artifacts_type;
                 ALTER TABLE {schema}.artifacts DROP COLUMN type_major;
                 ALTER TABLE {schema}.artifact_versions DROP COLUMN type_version;
                 DROP TABLE {schema}.group_members; DROP TABLE {schema}.groups;
                 DROP TABLE {schema}.node_grants; DROP TABLE {schema}.node_access;
                 DROP TABLE {schema}.audit_log;
                 DELETE FROM {schema}.oad_migrations WHERE version >= 9;"
            );
            std::thread::spawn(move || {
                let mut c = postgres::Client::connect(&url, postgres::NoTls).unwrap();
                c.batch_execute(&sql).unwrap();
            })
            .join()
            .unwrap();
        }
    }

    let s = header_server(dir.path()).await;
    let (st, v) = json(as_user(
        c.get(s.api(&format!("/artifacts/{id}/state"))),
        "alice",
    ))
    .await;
    assert_eq!(st, 200, "{v}");
    let got: Vec<(&str, &str, &str)> = v["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| {
            (
                e["key"].as_str().unwrap(),
                e["created_by"]["name"].as_str().unwrap(),
                e["updated_by"]["name"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(got, vec![("a", "alice", "alice"), ("b", "bob", "bob")]);
    s.stop().await;
}

/// 4. 人在作品上发评论（带锚点），作者 agent 收到通知，通过 MCP 回复；评论列表里锚点显示成一行 JSON。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn comment_notifies_author_agent() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let agents = s.api(&format!("/workspaces/{}/agents", s.ws_id()));
    let (_, token, _) = make_agent(c.post(&agents), "表格助手", "write", None).await;
    let m = mcp_client(&s, &token).await.unwrap();
    let (t, err) = call(
        &m,
        "publish_artifact",
        json!({ "title": "报名表", "files": [{ "path": "index.html", "content": html("报名表", "<table></table>") }], "capabilities": { "comments": {} } }),
    )
    .await;
    assert!(!err, "{t}");
    let id = field(&t, "artifact_id");

    let big = "x".repeat(5000);
    let (st, _) = json(
        c.post(s.api(&format!("/pages/{id}/comments")))
            .json(&json!({ "body": "太大", "anchor": { "data": { "x": big } } })),
    )
    .await;
    assert_eq!(st, 400);
    let (st, th) = json(
        c.post(s.api(&format!("/pages/{id}/comments")))
            .json(&json!({ "body": "第 12 行的人数不对", "anchor": { "data": { "row": "r12" } } })),
    )
    .await;
    assert_eq!(st, 201, "{th}");
    assert_eq!(th["anchor"]["data"]["row"], "r12");
    let thread = th["id"].as_str().unwrap().to_string();
    let (_, list) = json(c.get(s.api(&format!("/pages/{id}/comments")))).await;
    assert_eq!(
        list["threads"][0]["anchor"]["data"],
        json!({ "row": "r12" })
    );

    let (t, _) = call(&m, "my_notifications", json!({})).await;
    assert!(
        t.contains(&format!("artifact_id: {id}"))
            && t.contains("v1")
            && t.contains("r12")
            && t.contains("第 12 行的人数不对")
            && t.contains("read_artifact"),
        "{t}"
    );
    let (t, err) = call(
        &m,
        "comment",
        json!({ "thread_id": thread, "body": "已改正", "resolve": true }),
    )
    .await;
    assert!(!err, "{t}");
    let (t, _) = call(
        &m,
        "list_comments",
        json!({ "page_id": id, "include_resolved": true }),
    )
    .await;
    assert!(
        t.contains("锚点 {\"row\":\"r12\"}") && t.contains("已改正"),
        "{t}"
    );
    s.stop().await;
}

/// 5. 公开链接：不登录能打开；iframe 用分享票据；声明了 state 时能读状态（不带是谁写的）；看不到评论；撤销后票据失效。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn public_share() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    s.core.artifacts.set_limits(short_limits(|_| {}));
    let c = http();
    let ws = s.ws_id();
    let a = create(
        c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
        json!({ "title": "公开<投票>", "icon": "🗳", "files": [{ "path": "index.html", "content": html("投票", "<p>选一个</p>") }], "capabilities": ["state", "user", "comments"] }),
    )
    .await;
    let id = a["id"].as_str().unwrap().to_string();
    let (st, _) = json(
        c.put(s.api(&format!("/artifacts/{id}/state/votes/u1")))
            .json(&json!({ "value": "面" })),
    )
    .await;
    assert_eq!(st, 200);
    let (st, _) = json(
        c.post(s.api(&format!("/pages/{id}/comments")))
            .json(&json!({ "body": "内部评论别外传" })),
    )
    .await;
    assert_eq!(st, 201);
    let (st, sh) = json(
        c.post(s.api(&format!("/pages/{id}/share")))
            .json(&json!({})),
    )
    .await;
    assert_eq!(st, 200, "{sh}");
    let token = sh["token"].as_str().unwrap().to_string();

    let anon = http();
    let (st, h, b) = get(&anon, &format!("http://{}/s/{token}", s.addr)).await;
    assert_eq!(st, 200);
    let page = text(&b);
    for want in [
        "<iframe",
        "sandbox=\"allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox\"",
        "/_oaa/host.js",
        "createArtifactHost",
        "createShareAdapter",
        "readonly:true",
        "noindex",
        "公开&lt;投票&gt;",
        "Open Agent Artifacts",
    ] {
        assert!(page.contains(want), "{want}：{page}");
    }
    assert!(!page.contains("内部评论"), "{page}");
    assert!(!page.contains("公开<投票>"), "标题要转义");
    let csp = hv(&h, "content-security-policy");
    assert!(csp.contains("frame-src"), "{csp}");
    // iframe 先不给地址，宿主桥建好后再设；viewer 是分享；只给 user 和 state
    let tag = page
        .split("<iframe")
        .nth(1)
        .unwrap()
        .split('>')
        .next()
        .unwrap();
    assert!(!tag.contains("src="), "{tag}");
    let cfg = share_cfg(&page);
    assert_eq!(cfg["shareToken"], token.as_str());
    assert_eq!(cfg["capabilities"], json!(["user", "state"]));
    assert_eq!(cfg["artifact"]["id"], id.as_str());
    assert!(cfg["page"].is_null());
    let src = cfg["src"].as_str().unwrap().to_string();
    assert!(src.contains("/c/"), "{src}");
    let t = src.split("/c/").nth(1).unwrap().split('/').next().unwrap();
    assert!(t.split('.').nth(2).unwrap().starts_with('s'), "{t}");
    let (st, _, b) = get(&anon, &src).await;
    assert_eq!(st, 200);
    assert!(text(&b).contains("<p>选一个</p>") && text(&b).contains("data-oaa-channel"));
    // 只读状态
    let (st, v) =
        json(anon.get(format!("http://{}/s/{token}/_/state?prefix=votes/", s.addr))).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["entries"][0]["key"], "votes/u1");
    assert_eq!(v["entries"][0]["value"], "面");
    assert!(v["entries"][0]["updated_by"].is_null());
    assert!(v["entries"][0]["created_by"].is_null());
    assert_eq!(v["entries"][0]["rev"], 1);
    let r = anon
        .put(format!("http://{}/s/{token}/_/state?prefix=votes/", s.addr))
        .send()
        .await
        .unwrap();
    assert!(r.status().is_client_error());
    // 没声明 state 的作品：没有状态接口
    let b2 = create(
        c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
        json!({ "files": [{ "path": "index.html", "content": html("B", "") }] }),
    )
    .await;
    let (_, sh2) = json(
        c.post(s.api(&format!("/pages/{}/share", b2["id"].as_str().unwrap())))
            .json(&json!({})),
    )
    .await;
    let (st, _) = json(anon.get(format!(
        "http://{}/s/{}/_/state",
        s.addr,
        sh2["token"].as_str().unwrap()
    )))
    .await;
    assert_eq!(st, 404);

    // 撤销：分享票据立刻失效（缓存为 0）
    let r = c
        .delete(s.api(&format!("/pages/{id}/share")))
        .send()
        .await
        .unwrap();
    assert!(r.status().is_success());
    let (st, _, _) = get(&anon, &src).await;
    assert_eq!(st, 403);
    let (st, _, _) = get(&anon, &format!("http://{}/s/{token}", s.addr)).await;
    assert_eq!(st, 404);
    s.stop().await;
}

/// 分享撤销后，票据在检查缓存的时间内失效（默认 30 秒；这里设成 300ms）。
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn revoked_share_within_cache() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    s.core
        .artifacts
        .set_limits(short_limits(|l| l.check_cache = Duration::from_millis(300)));
    let c = http();
    let a = create(
        c.post(s.api(&format!("/workspaces/{}/artifacts", s.ws_id()))),
        json!({ "files": [{ "path": "index.html", "content": html("A", "a") }] }),
    )
    .await;
    let id = a["id"].as_str().unwrap();
    let (_, sh) = json(
        c.post(s.api(&format!("/pages/{id}/share")))
            .json(&json!({})),
    )
    .await;
    let (_, _, b) = get(
        &c,
        &format!("http://{}/s/{}", s.addr, sh["token"].as_str().unwrap()),
    )
    .await;
    let src = share_cfg(&text(&b))["src"].as_str().unwrap().to_string();
    let (st, _, _) = get(&c, &src).await;
    assert_eq!(st, 200);
    c.delete(s.api(&format!("/pages/{id}/share")))
        .send()
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(400)).await;
    let (st, _, b) = get(&c, &src).await;
    assert_eq!((st, text(&b).as_str()), (403, "no longer available"));
    s.stop().await;
}

/// 6、7. 旧版本（旧版票据）、恢复生成新版本；回收站：删除、恢复；彻底删除后 blob 只在没人引用时删。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn versions_restore_and_trash() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    s.core.artifacts.set_limits(short_limits(|_| {}));
    let c = http();
    let ws = s.ws_id();
    let a = create(
        c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
        json!({ "files": [{ "path": "index.html", "content": html("A", "第一版") }], "label": "初版" }),
    )
    .await;
    let id = a["id"].as_str().unwrap().to_string();
    let v1_hash = a["version"]["files"][0]["hash"]
        .as_str()
        .unwrap()
        .to_string();
    let (st, _) = json(c.post(s.api(&format!("/artifacts/{id}/versions"))).json(&json!({
        "base_version": 1, "files": [{ "path": "index.html", "content": html("A", "第二版") }]
    })))
    .await;
    assert_eq!(st, 201);
    let (_, vs) = json(c.get(s.api(&format!("/artifacts/{id}/versions")))).await;
    let vs = vs["versions"].as_array().unwrap();
    assert_eq!(
        vs.iter()
            .map(|v| v["seq"].as_i64().unwrap())
            .collect::<Vec<_>>(),
        vec![2, 1]
    );
    assert!(vs[0].get("files").is_none());
    assert_eq!(vs[1]["label"], "初版");
    let (_, v1) = json(c.get(s.api(&format!("/artifacts/{id}/versions/1")))).await;
    assert_eq!(v1["files"][0]["hash"], v1_hash.as_str());
    let (st, _) = json(c.get(s.api(&format!("/artifacts/{id}/versions/9")))).await;
    assert_eq!(st, 404);
    // 旧版票据
    let tk = ticket(c.get(s.api(&format!("/artifacts/{id}/ticket?version=1")))).await;
    assert_eq!(tk["version"], 1);
    let (_, _, b) = get(&c, tk["url"].as_str().unwrap()).await;
    assert!(text(&b).contains("第一版"));
    // 恢复：过期的 base_version 冲突；不带请求体也行
    let (st, e) = json(
        c.post(s.api(&format!("/artifacts/{id}/versions/1/restore")))
            .json(&json!({ "base_version": 1 })),
    )
    .await;
    assert_eq!((st, &e["error"]["code"]), (409, &json!("version_conflict")));
    let r = c
        .post(s.api(&format!("/artifacts/{id}/versions/1/restore")))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 201);
    let v3: Value = r.json().await.unwrap();
    assert_eq!(v3["seq"], 3);
    assert_eq!(v3["label"], "↺ v1");
    assert_eq!(v3["files"][0]["hash"], v1_hash.as_str());
    let (_, a3) = json(c.get(s.api(&format!("/artifacts/{id}")))).await;
    assert_eq!(a3["live_version"], 3);

    // blob 引用：B、C 都有 shared.txt；B 还有 only-b.txt；普通上传的文件和 B 的 file.bin 内容一样
    let mk = |title: &str, files: Value| {
        create(
            c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
            json!({ "title": title, "files": files }),
        )
    };
    let b = mk(
        "B",
        json!([
            { "path": "index.html", "content": html("B", "b") },
            { "path": "shared.txt", "content": "两个作品都有" },
            { "path": "only-b.txt", "content": "只有 B 有" },
            { "path": "file.bin", "content_base64": "AQIDBAUGBwg=" }
        ]),
    )
    .await;
    let cc = mk(
        "C",
        json!([
            { "path": "index.html", "content": html("C", "c") },
            { "path": "shared.txt", "content": "两个作品都有" }
        ]),
    )
    .await;
    let form = reqwest::multipart::Form::new().part(
        "file",
        reqwest::multipart::Part::bytes(vec![1u8, 2, 3, 4, 5, 6, 7, 8]).file_name("same.bin"),
    );
    let (st, _) = json(
        c.post(s.api(&format!("/workspaces/{ws}/files")))
            .multipart(form),
    )
    .await;
    assert_eq!(st, 201);
    let (bid, cid) = (
        b["id"].as_str().unwrap().to_string(),
        cc["id"].as_str().unwrap().to_string(),
    );
    let has = async |h: &str| s.core.media.blobs.get(h).await.unwrap().is_some();
    let (shared, only_b, bin) = (
        sha("两个作品都有".as_bytes()),
        sha("只有 B 有".as_bytes()),
        sha(&[1, 2, 3, 4, 5, 6, 7, 8]),
    );
    assert!(has(&shared).await && has(&only_b).await && has(&bin).await);

    // 删除、恢复
    let r = c
        .delete(s.api(&format!("/pages/{bid}")))
        .send()
        .await
        .unwrap();
    assert!(r.status().is_success());
    let (st, _) = json(c.get(s.api(&format!("/artifacts/{bid}")))).await;
    assert_eq!(st, 404);
    let (_, trash) = json(c.get(s.api(&format!("/workspaces/{ws}/trash")))).await;
    assert!(trash.to_string().contains(&bid));
    let r = c
        .post(s.api(&format!("/trash/{bid}/restore")))
        .send()
        .await
        .unwrap();
    assert!(r.status().is_success());
    let (st, _) = json(c.get(s.api(&format!("/artifacts/{bid}")))).await;
    assert_eq!(st, 200);
    // 彻底删除 B：only-b 没人用了，删；shared（C 在用）、file.bin（普通文件在用）留着
    c.delete(s.api(&format!("/pages/{bid}")))
        .send()
        .await
        .unwrap();
    let r = c
        .delete(s.api(&format!("/trash/{bid}")))
        .send()
        .await
        .unwrap();
    assert!(r.status().is_success(), "{}", r.status());
    eventually("only-b 的内容删掉", async || !has(&only_b).await).await;
    assert!(has(&shared).await && has(&bin).await);
    // 再彻底删除 C：shared 没人用了
    c.delete(s.api(&format!("/pages/{cid}")))
        .send()
        .await
        .unwrap();
    c.delete(s.api(&format!("/trash/{cid}")))
        .send()
        .await
        .unwrap();
    eventually("shared 的内容删掉", async || !has(&shared).await).await;
    assert!(has(&bin).await);
    s.stop().await;
}

fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
    use std::io::Write;
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opt = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    for (name, data) in files {
        if name.ends_with('/') {
            w.add_directory(*name, opt).unwrap();
        } else {
            w.start_file(*name, opt).unwrap();
            w.write_all(data).unwrap();
        }
    }
    w.finish().unwrap().into_inner()
}

/// 导入：zip（去掉共同的顶层目录、__MACOSX、.DS_Store）和单个 HTML。
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn import_zip_and_html() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let ws = s.ws_id();
    let z = zip_of(&[
        ("site/", b""),
        (
            "site/index.html",
            html("导入的站", "<script src=\"js/app.js\"></script>").as_bytes(),
        ),
        ("site/js/app.js", b"console.log('hi')"),
        ("site/.DS_Store", b"junk"),
        ("__MACOSX/site/._index.html", b"junk"),
    ]);
    let (st, v) = json(
        c.post(s.api(&format!("/workspaces/{ws}/artifacts/import")))
            .header("content-type", "application/zip")
            .body(z),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    assert_eq!(v["title"], "导入的站");
    let paths: Vec<&str> = v["version"]["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["path"].as_str().unwrap())
        .collect();
    assert_eq!(paths, vec!["index.html", "js/app.js"]);
    // 单个 HTML，标题用参数
    let (st, v) = json(
        c.post(s.api(&format!(
            "/workspaces/{ws}/artifacts/import?title=%E6%88%91%E7%9A%84%E9%A1%B5"
        )))
        .header("content-type", "text/html")
        .body(html("里面的标题", "hi")),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    assert_eq!(v["title"], "我的页");
    assert_eq!(v["version"]["files"][0]["path"], "index.html");
    // zip 里没有 index.html；坏 zip
    let (st, _) = json(
        c.post(s.api(&format!("/workspaces/{ws}/artifacts/import")))
            .header("content-type", "application/zip")
            .body(zip_of(&[("a.js", b"1")])),
    )
    .await;
    assert_eq!(st, 400);
    let (st, _) = json(
        c.post(s.api(&format!("/workspaces/{ws}/artifacts/import")))
            .header("content-type", "application/zip")
            .body(b"not a zip".to_vec()),
    )
    .await;
    assert_eq!(st, 400);
    // 合计太大
    s.core.artifacts.set_limits(Limits {
        max_total: 1000,
        ..Limits::default()
    });
    let (st, e) = json(
        c.post(s.api(&format!("/workspaces/{ws}/artifacts")))
            .json(&json!({
                "files": [{ "path": "index.html", "content": "x".repeat(2000) }]
            })),
    )
    .await;
    assert_eq!(st, 413, "{e}");
    s.core.artifacts.set_limits(Limits::default());
    s.stop().await;
}

/// MCP：说明、能力、英文、声明、改标题、版本列表、恢复、旧版本、二进制文件。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn mcp_artifact_tools() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let agents = s.api(&format!("/workspaces/{}/agents", s.ws_id()));
    let (_, token, _) = make_agent(c.post(&agents), "作品助手", "write", None).await;
    let (en_agent, en_token, _) = make_agent(c.post(&agents), "writer", "write", None).await;
    let (st, _) = json(
        c.patch(s.api(&format!("/agents/{en_agent}")))
            .json(&json!({ "locale": "en" })),
    )
    .await;
    assert_eq!(st, 200);
    let m = mcp_client(&s, &token).await.unwrap();
    let en = mcp_client(&s, &en_token).await.unwrap();

    let (t, err) = call(&m, "artifact_guide", json!({})).await;
    assert!(!err);
    for want in [
        "<!DOCTYPE html>",
        "cdn.jsdelivr.net",
        "alert",
        "localStorage",
        "blob:",
        "downloads",
        "oaa.use",
        "base_version",
        "edit_artifact",
    ] {
        assert!(t.contains(want), "{want}");
    }
    let (t, _) = call(&m, "artifact_guide", json!({ "topic": "capabilities" })).await;
    assert!(t.contains("declare const oaa: Oaa"));
    let (t, err) = call(&m, "artifact_guide", json!({ "topic": "nope" })).await;
    assert!(err, "{t}");
    let (t, _) = call(&m, "describe_capabilities", json!({})).await;
    for cap in ["`user`", "`state`", "`comments`", "`assets`", "`downloads`"] {
        assert!(t.contains(cap), "{cap}：{t}");
    }
    let (t, _) = call(
        &m,
        "describe_capabilities",
        json!({ "capability": "state" }),
    )
    .await;
    assert!(
        t.starts_with("## state") && t.contains("subscribe") && !t.contains("## comments"),
        "{t}"
    );
    let (t, err) = call(
        &m,
        "describe_capabilities",
        json!({ "capability": "camera" }),
    )
    .await;
    assert!(err && t.contains("downloads"), "{t}");
    let (t, _) = call(&en, "artifact_guide", json!({})).await;
    assert!(t.starts_with("# How to write artifact pages"), "{t}");
    let (t, _) = call(
        &en,
        "describe_capabilities",
        json!({ "capability": "downloads" }),
    )
    .await;
    assert!(t.contains("signups.csv"), "{t}");

    // 发布（带二进制）、声明、改标题和图标
    let (t, err) = call(
        &m,
        "publish_artifact",
        json!({ "files": [
            { "path": "index.html", "content": html("一", "第一版") },
            { "path": "logo.png", "content_base64": "iVBORw0KGgo=" }
        ] }),
    )
    .await;
    assert!(!err, "{t}");
    let id = field(&t, "artifact_id");
    let (t, err) = call(
        &m,
        "read_artifact",
        json!({ "artifact_id": id, "path": "logo.png" }),
    )
    .await;
    assert!(!err && t.contains("image/png"), "{t}");
    let (t, err) = call(
        &m,
        "declare_capabilities",
        json!({ "artifact_id": id, "capabilities": { "state": {}, "downloads": {} } }),
    )
    .await;
    assert!(
        !err && t.contains("state") && t.contains("downloads"),
        "{t}"
    );
    let (t, err) = call(
        &m,
        "declare_capabilities",
        json!({ "artifact_id": id, "capabilities": ["camera"] }),
    )
    .await;
    assert!(err, "{t}");
    let (t, err) = call(
        &m,
        "publish_artifact",
        json!({ "artifact_id": id, "files": [] }),
    )
    .await;
    assert!(err && t.contains("base_version"), "{t}");
    let (t, err) = call(
        &m,
        "publish_artifact",
        json!({ "artifact_id": id, "base_version": 1, "title": "改过的标题", "icon": "📊", "label": "第二版",
                "files": [{ "path": "index.html", "content": html("一", "第二版") }] }),
    )
    .await;
    assert!(
        !err && t.contains("改过的标题") && field(&t, "version") == "2",
        "{t}"
    );
    let (_, a) = json(c.get(s.api(&format!("/artifacts/{id}")))).await;
    assert_eq!(a["icon"], "📊");
    eventually("标题同步", async || {
        let (_, a) = json(c.get(s.api(&format!("/artifacts/{id}")))).await;
        a["title"] == "改过的标题"
    })
    .await;

    // 版本列表、旧版本、恢复（restore_version 对作品可用）
    let (t, _) = call(&m, "artifact_versions", json!({ "artifact_id": id })).await;
    assert!(
        t.contains("- v2") && t.contains("- v1") && t.contains("第二版"),
        "{t}"
    );
    let (t2, _) = call(&m, "page_history", json!({ "page_id": id })).await;
    assert!(t2.contains("- v2"), "{t2}");
    let (t, _) = call(
        &m,
        "read_artifact",
        json!({ "artifact_id": id, "version": 1 }),
    )
    .await;
    assert!(t.contains("第一版") && t.contains("v1"), "{t}");
    let (t, err) = call(
        &m,
        "restore_version",
        json!({ "page_id": id, "version": 1 }),
    )
    .await;
    assert!(!err && field(&t, "version") == "3", "{t}");
    let (t, _) = call(&m, "read_artifact", json!({ "artifact_id": id })).await;
    assert!(t.contains("第一版"), "{t}");

    // 英文 agent：结果和出错都是英文
    let (t, err) = call(&en, "read_artifact", json!({ "artifact_id": id })).await;
    assert!(
        !err && t.contains("latest v3") && t.contains("Files ("),
        "{t}"
    );
    let (t, err) = call(
        &en,
        "edit_artifact",
        json!({ "artifact_id": id, "base_version": 1, "edits": [{ "old_text": "a", "new_text": "b" }] }),
    )
    .await;
    assert!(err && t.starts_with("Version conflict"), "{t}");
    let (t, err) = call(
        &en,
        "edit_artifact",
        json!({ "artifact_id": id, "base_version": 3, "edits": [{ "old_text": "没有", "new_text": "b" }] }),
    )
    .await;
    assert!(
        err && t.starts_with("Nothing was changed") && !t.contains("找不到"),
        "{t}"
    );
    s.stop().await;
}

/// 9. 性能（默认不跑，要 --release）：发布 1 MB 的作品、取票据 + 内容首字节。
/// `cargo test --release -p oad-server --test artifacts -- --ignored --nocapture perf`
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn perf() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let ws = s.ws_id();
    let headers = reqwest::header::HeaderMap::new();
    let who = s
        .core
        .authenticate(&oad_core::AuthRequest {
            headers: &headers,
            query_token: None,
        })
        .await
        .unwrap()
        .unwrap();
    let body: String = (0..20_000)
        .map(|i| format!("<p>第 {i} 行 line {i}</p>\n"))
        .collect();
    let page = html("大页面", &body);
    assert!(page.len() > 1 << 20);
    let mut times = Vec::new();
    let mut id = String::new();
    for i in 0..10 {
        let page = format!("{page}<!-- {i} -->");
        let t = std::time::Instant::now();
        if i == 0 {
            let a = s
                .core
                .create_artifact(
                    &ws,
                    &who,
                    oad_core::artifacts::NewArtifact {
                        files: vec![oad_core::artifacts::FileInput {
                            path: "index.html".into(),
                            content: Some(page),
                            content_base64: None,
                        }],
                        ..Default::default()
                    },
                )
                .await
                .unwrap();
            id = a.id;
        } else {
            s.core
                .publish_artifact(
                    &id,
                    &who,
                    oad_core::artifacts::Publish {
                        base_version: Some(i),
                        files: vec![oad_core::artifacts::FileInput {
                            path: "index.html".into(),
                            content: Some(page),
                            content_base64: None,
                        }],
                        ..Default::default()
                    },
                )
                .await
                .unwrap();
        }
        times.push(t.elapsed());
    }
    times.sort();
    println!(
        "发布 {} 字节：中位 {:?}，最慢 {:?}",
        page.len(),
        times[5],
        times[9]
    );
    // HTTP 发布（含 JSON 解析）
    let t = std::time::Instant::now();
    let (st, _) = json(
        c.post(s.api(&format!("/artifacts/{id}/versions")))
            .json(&json!({
                "base_version": 10, "files": [{ "path": "index.html", "content": page }]
            })),
    )
    .await;
    assert_eq!(st, 201);
    println!("HTTP 发布 1 MB：{:?}", t.elapsed());
    // 票据 + 首字节
    let mut times = Vec::new();
    for _ in 0..20 {
        let t = std::time::Instant::now();
        let tk = ticket(c.get(s.api(&format!("/artifacts/{id}/ticket")))).await;
        let mut r = c.get(tk["url"].as_str().unwrap()).send().await.unwrap();
        let _ = r.chunk().await.unwrap();
        times.push(t.elapsed());
    }
    times.sort();
    println!("票据 + 首字节：中位 {:?}，最慢 {:?}", times[10], times[19]);
    s.stop().await;
}
