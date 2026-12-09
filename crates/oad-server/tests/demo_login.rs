//! 演示登录（`OAA_DEMO_USER`）：没配时 404；配了以后不用密码登录（会话 1 天），这个账号只能看——改东西的接口 403
//! `demo_read_only`（白名单里几个不改东西的 POST 除外），用密码登录它也一样；节点上授了编辑，协同编辑也写不进去；
//! 不只是 viewer 的账号不让当演示账号；每个 IP 有次数限制；别的账号不受影响。
mod common;
use common::*;
use oad_core::{AuthConfig, Role};
use reqwest::Method as M;
use serde_json::{Value, json};
use std::time::Duration;

const DEMO: &str = "demo@example.com";

fn cfg(demo: Option<&str>) -> oad_server::ServerConfig {
    oad_server::ServerConfig {
        demo_user: demo.map(str::to_string),
        ..Default::default()
    }
}

fn set_cookie(r: &reqwest::Response) -> String {
    r.headers()["set-cookie"].to_str().unwrap().to_string()
}

/// Set-Cookie 里的会话令牌。
fn token_of(set_cookie: &str) -> String {
    set_cookie
        .split(';')
        .next()
        .unwrap()
        .split_once('=')
        .unwrap()
        .1
        .to_string()
}

async fn login(s: &Server, email: &str, pw: &str) -> String {
    let r = http()
        .post(s.api("/auth/login"))
        .json(&json!({ "email": email, "password": pw }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);
    token_of(&set_cookie(&r))
}

/// 进演示：返回 (状态, Set-Cookie, 正文)。
async fn demo(s: &Server) -> (u16, Option<String>, Value) {
    let r = http().post(s.api("/auth/demo")).send().await.unwrap();
    let st = r.status().as_u16();
    let cookie = r
        .headers()
        .get("set-cookie")
        .map(|v| v.to_str().unwrap().to_string());
    let body = serde_json::from_str(&r.text().await.unwrap()).unwrap_or(Value::Null);
    (st, cookie, body)
}

/// 像浏览器一样带 cookie 发请求。
async fn call(s: &Server, tok: &str, m: M, path: &str, body: Option<Value>) -> (u16, Value) {
    let mut r = http()
        .request(m, s.api(path))
        .header("cookie", format!("oad_session={tok}"));
    if let Some(b) = body {
        r = r.json(&b);
    }
    json(r).await
}

fn read_only(what: &str, (st, v): (u16, Value)) {
    assert_eq!(st, 403, "{what}：{v}");
    assert_eq!(v["error"]["code"], "demo_read_only", "{what}：{v}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn not_configured() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::Local, fast_hub()).await;
    s.core
        .add_user(DEMO, "演示", "demo-password", Some(Role::Viewer))
        .await
        .unwrap();
    let (st, c) = json(http().get(s.api("/auth/config"))).await;
    assert_eq!(st, 200);
    assert_eq!(c["demo"], false);
    let (st, _, v) = demo(&s).await;
    assert_eq!(st, 404, "{v}");
    // 没配的时候这个账号就是普通的 viewer：能改自己的资料
    let tok = login(&s, DEMO, "demo-password").await;
    let (st, me) = call(&s, &tok, M::GET, "/me", None).await;
    assert_eq!((st, me["user"]["demo"].as_bool()), (200, Some(false)));
    let (st, v) = call(&s, &tok, M::PATCH, "/me", Some(json!({ "name": "改了" }))).await;
    assert_eq!(st, 200, "{v}");
    s.stop().await;

    // 配了但不是本地登录模式：不管它
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start_with(dir.path(), AuthConfig::None, fast_hub(), cfg(Some(DEMO))).await;
    let (_, c) = json(http().get(s.api("/auth/config"))).await;
    assert_eq!(c["demo"], false);
    let (st, _, _) = demo(&s).await;
    assert_eq!(st, 404);
    s.stop().await;

    // 配了但没有这个账号
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start_with(dir.path(), AuthConfig::Local, fast_hub(), cfg(Some(DEMO))).await;
    let (_, c) = json(http().get(s.api("/auth/config"))).await;
    assert_eq!(c["demo"], false);
    let (st, _, _) = demo(&s).await;
    assert_eq!(st, 404);
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn demo_is_read_only() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start_with(dir.path(), AuthConfig::Local, fast_hub(), cfg(Some(DEMO))).await;
    let ws = s.ws_id();
    s.core
        .ensure_admin("owner@example.com", "owner-password")
        .await
        .unwrap();
    let demo_user = s
        .core
        .add_user(DEMO, "演示", "demo-password", Some(Role::Viewer))
        .await
        .unwrap();
    let viewer = s
        .core
        .add_user(
            "viewer@example.com",
            "看客",
            "viewer-password",
            Some(Role::Viewer),
        )
        .await
        .unwrap();
    let owner = login(&s, "owner@example.com", "owner-password").await;

    // 主人准备好：一页、一个库、一个能写共享状态的作品；这一页给演示账号和看客都授了编辑
    let (st, p) = call(
        &s,
        &owner,
        M::POST,
        &format!("/workspaces/{ws}/pages"),
        Some(json!({ "title": "演示页" })),
    )
    .await;
    assert_eq!(st, 201, "{p}");
    let page = p["id"].as_str().unwrap().to_string();
    let (st, v) = call(
        &s,
        &owner,
        M::PUT,
        &format!("/pages/{page}/content"),
        Some(json!({ "markdown": "第一段\n" })),
    )
    .await;
    assert_eq!(st, 204, "{v}");
    let grants = json!({ "inherit": false, "general": "workspace", "grants": [
        { "type": "user", "id": demo_user.id, "role": "editor" },
        { "type": "user", "id": viewer.id, "role": "editor" },
    ] });
    let (st, v) = call(
        &s,
        &owner,
        M::PUT,
        &format!("/pages/{page}/access"),
        Some(grants),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let (st, db) = call(
        &s,
        &owner,
        M::POST,
        &format!("/workspaces/{ws}/databases"),
        Some(json!({ "title": "库" })),
    )
    .await;
    assert_eq!(st, 201, "{db}");
    let db = db["page"]["id"].as_str().unwrap().to_string();
    let (st, a) = call(&s, &owner, M::POST, &format!("/workspaces/{ws}/artifacts"), Some(json!({
        "title": "留言板",
        "files": [{ "path": "index.html", "content": "<!DOCTYPE html><html><body>x</body></html>" }],
        "capabilities": { "state": { "rules": { "notes/": "all" } } }
    })))
    .await;
    assert_eq!(st, 201, "{a}");
    let art = a["id"].as_str().unwrap().to_string();

    // 登录页知道有演示
    let (_, c) = json(http().get(s.api("/auth/config"))).await;
    assert_eq!(c["demo"], true);

    // 进演示：不用密码，cookie 1 天
    let (st, cookie, me) = demo(&s).await;
    assert_eq!(st, 200, "{me}");
    let cookie = cookie.unwrap();
    assert!(cookie.contains("Max-Age=86400"), "{cookie}");
    assert!(cookie.contains("HttpOnly"), "{cookie}");
    assert_eq!(me["user"]["demo"], true);
    assert_eq!(me["user"]["email"], DEMO);
    assert_eq!(me["workspaces"][0]["role"], "viewer");
    let tok = token_of(&cookie);
    // 存着的会话也是 1 天就过期：1 天后的时刻认不出来
    let hash = oad_core::ids::hash_token(&tok);
    let now = oad_core::ids::now_ms();
    assert!(
        s.core
            .storage
            .session_user(&hash, now + 3600 * 1000)
            .await
            .unwrap()
            .is_some()
    );
    assert!(
        s.core
            .storage
            .session_user(&hash, now + 86400 * 1000 + 60_000)
            .await
            .unwrap()
            .is_none()
    );

    // 看：都行
    let (st, me) = call(&s, &tok, M::GET, "/me", None).await;
    assert_eq!((st, me["user"]["demo"].as_bool()), (200, Some(true)));
    for path in [
        format!("/workspaces/{ws}/pages"),
        format!("/pages/{page}"),
        format!("/pages/{page}/content"),
        format!("/pages/{page}/comments"),
        format!("/databases/{db}"),
        format!("/artifacts/{art}"),
        format!("/artifacts/{art}/state"),
        "/me/notifications".to_string(),
    ] {
        let (st, v) = call(&s, &tok, M::GET, &path, None).await;
        assert_eq!(st, 200, "GET {path}：{v}");
    }

    // 改：一律 403 demo_read_only（节点上授了编辑也一样）
    read_only(
        "改资料",
        call(&s, &tok, M::PATCH, "/me", Some(json!({ "name": "坏人" }))).await,
    );
    read_only(
        "改语言",
        call(&s, &tok, M::PATCH, "/me", Some(json!({ "locale": "en" }))).await,
    );
    read_only(
        "改密码",
        call(
            &s,
            &tok,
            M::POST,
            "/me/password",
            Some(json!({ "current": "demo-password", "new": "new-password" })),
        )
        .await,
    );
    read_only(
        "评论",
        call(
            &s,
            &tok,
            M::POST,
            &format!("/pages/{page}/comments"),
            Some(json!({ "body": "到此一游" })),
        )
        .await,
    );
    read_only(
        "作品的共享状态",
        call(
            &s,
            &tok,
            M::PUT,
            &format!("/artifacts/{art}/state/notes/x"),
            Some(json!({ "value": "到此一游" })),
        )
        .await,
    );
    read_only(
        "改正文",
        call(
            &s,
            &tok,
            M::PUT,
            &format!("/pages/{page}/content"),
            Some(json!({ "markdown": "改了\n" })),
        )
        .await,
    );
    read_only(
        "改标题",
        call(
            &s,
            &tok,
            M::PATCH,
            &format!("/pages/{page}"),
            Some(json!({ "title": "改了" })),
        )
        .await,
    );
    read_only(
        "删页面",
        call(&s, &tok, M::DELETE, &format!("/pages/{page}"), None).await,
    );
    read_only(
        "建页面",
        call(
            &s,
            &tok,
            M::POST,
            &format!("/workspaces/{ws}/pages"),
            Some(json!({ "title": "新" })),
        )
        .await,
    );
    read_only(
        "建 Agent",
        call(
            &s,
            &tok,
            M::POST,
            &format!("/workspaces/{ws}/agents"),
            Some(json!({ "name": "a", "scope": "read" })),
        )
        .await,
    );
    read_only(
        "存版本",
        call(
            &s,
            &tok,
            M::POST,
            &format!("/pages/{page}/versions"),
            Some(json!({})),
        )
        .await,
    );
    // 错误信息按语言翻
    let (_, v) = json(
        http()
            .patch(s.api("/me"))
            .header("cookie", format!("oad_session={tok}"))
            .header("accept-language", "en")
            .json(&json!({ "name": "x" })),
    )
    .await;
    assert_eq!(v["error"]["message"], "The demo account is read-only");

    // 白名单里的几个照常
    let (st, v) = call(
        &s,
        &tok,
        M::POST,
        &format!("/databases/{db}/query"),
        Some(json!({})),
    )
    .await;
    assert_eq!(st, 200, "查询库：{v}");
    let (st, v) = call(
        &s,
        &tok,
        M::POST,
        "/files/sign",
        Some(json!({ "urls": [] })),
    )
    .await;
    assert_eq!(st, 200, "签名：{v}");
    let (st, v) = call(
        &s,
        &tok,
        M::POST,
        "/me/notifications/read",
        Some(json!({ "all": true })),
    )
    .await;
    assert_eq!(st, 200, "通知已读：{v}");

    // 什么都没改
    let (_, me) = call(&s, &owner, M::GET, "/me", None).await;
    assert_eq!(me["user"]["demo"], false);
    let (_, them) = call(&s, &tok, M::GET, "/me", None).await;
    assert_eq!(them["user"]["name"], "演示");
    let (_, content) = call(&s, &owner, M::GET, &format!("/pages/{page}/content"), None).await;
    assert_eq!(content["markdown"], "第一段\n");
    let (_, th) = call(&s, &owner, M::GET, &format!("/pages/{page}/comments"), None).await;
    assert!(!th.to_string().contains("到此一游"), "{th}");

    // 协同编辑：节点上授了编辑，看客写得进去，演示账号写不进去
    let before = s.server_doc(&page).await.content.len();
    let mut yd = YClient::new(9101);
    yd.connect(&s.ws(&page), &[("cookie", &format!("oad_session={tok}"))])
        .await;
    eventually("演示账号同步上", async || yd.synced()).await;
    yd.push_block("horizontalRule", &[("id", "demohr01")]);
    tokio::time::sleep(Duration::from_millis(300)).await;
    let vtok = login(&s, "viewer@example.com", "viewer-password").await;
    let mut yv = YClient::new(9102);
    yv.connect(&s.ws(&page), &[("cookie", &format!("oad_session={vtok}"))])
        .await;
    eventually("看客同步上", async || yv.synced()).await;
    yv.push_block("horizontalRule", &[("id", "viewhr01")]);
    eventually("看客写进去了", async || {
        s.server_doc(&page).await.content.len() > before
    })
    .await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let doc = serde_json::to_string(&s.server_doc(&page).await).unwrap();
    assert!(
        doc.contains("viewhr01") && !doc.contains("demohr01"),
        "{doc}"
    );
    // 看客（普通账号）不受影响：能评论
    let (st, v) = call(
        &s,
        &vtok,
        M::POST,
        &format!("/pages/{page}/comments"),
        Some(json!({ "body": "看客的评论" })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let (st, me) = call(&s, &vtok, M::GET, "/me", None).await;
    assert_eq!((st, me["user"]["demo"].as_bool()), (200, Some(false)));

    // 用密码登录演示账号：一样只读
    let ptok = login(&s, DEMO, "demo-password").await;
    read_only(
        "密码登录的演示账号改资料",
        call(&s, &ptok, M::PATCH, "/me", Some(json!({ "name": "坏人" }))).await,
    );
    let (_, me) = call(&s, &ptok, M::GET, "/me", None).await;
    assert_eq!(me["user"]["demo"], true);

    // 退出登录（白名单）
    let (st, _) = call(&s, &tok, M::POST, "/auth/logout", None).await;
    assert_eq!(st, 204);
    let (st, _) = call(&s, &tok, M::GET, "/me", None).await;
    assert_eq!(st, 401);

    // 审计里记了 demo 登录
    eventually("审计里有 demo 登录", async || {
        let (_, log) = call(&s, &owner, M::GET, &format!("/workspaces/{ws}/audit"), None).await;
        log.to_string().contains("\"method\":\"demo\"")
    })
    .await;
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn not_a_viewer_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start_with(dir.path(), AuthConfig::Local, fast_hub(), cfg(Some(DEMO))).await;
    s.core
        .ensure_admin("owner@example.com", "owner-password")
        .await
        .unwrap();
    let u = s
        .core
        .add_user(DEMO, "演示", "demo-password", Some(Role::Editor))
        .await
        .unwrap();
    let (_, c) = json(http().get(s.api("/auth/config"))).await;
    assert_eq!(c["demo"], false);
    let (st, cookie, v) = demo(&s).await;
    assert_eq!(st, 403, "{v}");
    assert!(cookie.is_none());
    // 改成 viewer 就能用了
    let owner = login(&s, "owner@example.com", "owner-password").await;
    let ws = s.ws_id();
    let (st, v) = call(
        &s,
        &owner,
        M::PATCH,
        &format!("/workspaces/{ws}/members/{}", u.id),
        Some(json!({ "role": "viewer" })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let (st, _, v) = demo(&s).await;
    assert_eq!(st, 200, "{v}");
    // 再升回编辑者：演示登录不让进，用密码登录也照样只读（按账号认）
    let (st, v) = call(
        &s,
        &owner,
        M::PATCH,
        &format!("/workspaces/{ws}/members/{}", u.id),
        Some(json!({ "role": "editor" })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let (st, _, _) = demo(&s).await;
    assert_eq!(st, 403);
    let tok = login(&s, DEMO, "demo-password").await;
    read_only(
        "升成编辑者的演示账号建页面",
        call(
            &s,
            &tok,
            M::POST,
            &format!("/workspaces/{ws}/pages"),
            Some(json!({ "title": "新" })),
        )
        .await,
    );
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn per_ip_limit() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start_with(dir.path(), AuthConfig::Local, fast_hub(), cfg(Some(DEMO))).await;
    s.core
        .add_user(DEMO, "演示", "demo-password", Some(Role::Viewer))
        .await
        .unwrap();
    for i in 0..20 {
        let (st, _, v) = demo(&s).await;
        assert_eq!(st, 200, "第 {} 次：{v}", i + 1);
    }
    let r = http().post(s.api("/auth/demo")).send().await.unwrap();
    assert_eq!(r.status().as_u16(), 429);
    let wait: u64 = r.headers()["retry-after"]
        .to_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!(wait > 0 && wait <= 3600, "{wait}");
    let v: Value = r.json().await.unwrap();
    assert_eq!(v["error"]["code"], "too_many_requests");
    // 密码登录不受这个限制
    login(&s, DEMO, "demo-password").await;
    s.stop().await;
}
