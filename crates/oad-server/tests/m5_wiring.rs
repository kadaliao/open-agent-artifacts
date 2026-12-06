//! M5 三路之间接的线（docs/m5-contract.md §9 整合）：改访问设置记 `access.changed`（HTTP 和 MCP 都走 Core），
//! 组的增删改和组员进出记 `group.*`，管理员只靠兜底打开私有节点记 `admin.private_access`（一天一条），
//! JWT 登录按 claims 改了角色时访问索引的 epoch 加一（长连接马上重新判断）。
mod common;
use common::*;
use oad_core::AuthConfig;
use oad_core::jwt::JwtConfig;
use serde_json::{Value, json};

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

/// 让这些人进工作区（第一个是 owner，后面的是 editor），返回他们的用户编号。
async fn users(s: &Server, c: &reqwest::Client, names: &[&str]) -> Vec<String> {
    let mut ids = Vec::new();
    for u in names {
        let (st, me) = json(as_user(c.get(s.api("/me")), u)).await;
        assert_eq!(st, 200, "{me}");
        ids.push(me["user"]["id"].as_str().unwrap().to_string());
    }
    ids
}

async fn new_page(s: &Server, c: &reqwest::Client, user: &str, title: &str) -> String {
    let ws = s.ws_id();
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/pages"))), user)
            .json(&json!({ "title": title })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    v["id"].as_str().unwrap().to_string()
}

/// 某个动作的审计（新的在前），alice（owner）来查。
async fn audit(s: &Server, c: &reqwest::Client, action: &str) -> Vec<Value> {
    s.core.audit_flush().await;
    let (st, v) = json(as_user(
        c.get(s.api(&format!(
            "/workspaces/{}/audit?action={action}&limit=500",
            s.ws_id()
        ))),
        "alice",
    ))
    .await;
    assert_eq!(st, 200, "{v}");
    v["items"].as_array().unwrap().clone()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn access_changed_http_and_mcp() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob"]).await;
    let (alice, bob) = (ids[0].clone(), ids[1].clone());
    let p = new_page(&s, &c, "alice", "预算").await;
    let put = |body: Value| {
        let c = c.clone();
        let url = s.api(&format!("/pages/{p}/access"));
        async move { json(as_user(c.put(url), "alice").json(&body)).await }
    };

    // 从继承改成只有 bob（alice 自己自动加 full）
    let (st, v) = put(json!({ "inherit": false, "general": "none",
        "grants": [{ "type": "user", "id": bob, "role": "editor" }] }))
    .await;
    assert_eq!(st, 200, "{v}");
    let rows = audit(&s, &c, "access.changed").await;
    assert_eq!(rows.len(), 1, "{rows:?}");
    let r = &rows[0];
    assert_eq!(
        (
            &r["actor_id"],
            &r["actor_kind"],
            &r["target_id"],
            &r["target_name"]
        ),
        (&json!(alice), &json!("user"), &json!(p), &json!("预算"))
    );
    assert_eq!(r["detail"]["before"], json!({ "inherit": true }));
    let after = &r["detail"]["after"];
    assert_eq!(after["general"], "none");
    let grants: Vec<(String, String, String)> = after["grants"]
        .as_array()
        .unwrap()
        .iter()
        .map(|g| {
            (
                g["id"].as_str().unwrap().to_string(),
                g["name"].as_str().unwrap().to_string(),
                g["role"].as_str().unwrap().to_string(),
            )
        })
        .collect();
    assert!(
        grants.contains(&(bob.clone(), "bob".into(), "editor".into()))
            && grants.contains(&(alice.clone(), "alice".into(), "full".into())),
        "{after}"
    );

    // 一样的设置再存一次：不记
    let (st, _) = put(json!({ "inherit": false, "general": "none",
        "grants": [{ "type": "user", "id": bob, "role": "editor" }, { "type": "user", "id": alice, "role": "full" }] }))
    .await;
    assert_eq!(st, 200);
    assert_eq!(audit(&s, &c, "access.changed").await.len(), 1);
    // 改不成（锁死保护）：不记
    let (st, _) = json(
        as_user(c.put(s.api(&format!("/pages/{p}/access"))), "bob")
            .json(&json!({ "inherit": false, "general": "none", "grants": [] })),
    )
    .await;
    assert_ne!(st, 200);
    assert_eq!(audit(&s, &c, "access.changed").await.len(), 1);

    // MCP：admin scope 的 agent 改回继承，记一条，操作人是 agent
    let (agent, token, _) = make_agent(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/agents"))), "alice"),
        "管家",
        "admin",
        None,
    )
    .await;
    // 先把它加进单子（full），不然它看不到这一页
    let (st, _) = put(json!({ "inherit": false, "general": "none",
        "grants": [{ "type": "user", "id": bob, "role": "editor" }, { "type": "user", "id": alice, "role": "full" },
            { "type": "agent", "id": agent, "role": "full" }] }))
    .await;
    assert_eq!(st, 200);
    let rows = audit(&s, &c, "access.changed").await;
    assert_eq!(rows.len(), 2);
    assert!(
        rows[0]["detail"]["after"]["grants"]
            .as_array()
            .unwrap()
            .iter()
            .any(|g| g["type"] == "agent"
                && g["id"] == json!(agent)
                && g["name"] == "管家"
                && g["role"] == "full"),
        "{}",
        rows[0]["detail"]
    );
    let m = mcp_client(&s, &token).await.unwrap();
    let (text, err) = call(&m, "set_access", json!({ "page_id": p, "inherit": true })).await;
    assert!(!err, "{text}");
    let rows = audit(&s, &c, "access.changed").await;
    assert_eq!(rows.len(), 3);
    assert_eq!(
        (&rows[0]["actor_id"], &rows[0]["actor_kind"]),
        (&json!(agent), &json!("agent"))
    );
    assert_eq!(rows[0]["detail"]["before"]["general"], "none");
    assert_eq!(rows[0]["detail"]["after"], json!({ "inherit": true }));
    m.cancel().await.unwrap();
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn group_audits() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob"]).await;
    let bob = ids[1].clone();
    let (st, g) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/groups"))), "alice")
            .json(&json!({ "name": "设计组", "external": "design" })),
    )
    .await;
    assert_eq!(st, 201, "{g}");
    let gid = g["id"].as_str().unwrap().to_string();
    let r = &audit(&s, &c, "group.created").await[0];
    assert_eq!(
        (
            &r["target_type"],
            &r["target_id"],
            &r["target_name"],
            &r["detail"]["external"]
        ),
        (
            &json!("group"),
            &json!(gid),
            &json!("设计组"),
            &json!("design")
        )
    );
    // 改名：记改了哪些字段、原来的名字；什么都没变的不记
    let patch = |body: Value| {
        let c = c.clone();
        let url = s.api(&format!("/groups/{gid}"));
        async move { json(as_user(c.patch(url), "alice").json(&body)).await }
    };
    assert_eq!(patch(json!({ "name": "体验组" })).await.0, 200);
    assert_eq!(patch(json!({ "name": "体验组" })).await.0, 200);
    let rows = audit(&s, &c, "group.updated").await;
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!(rows[0]["detail"]["fields"], json!(["name"]));
    assert_eq!(rows[0]["detail"]["from_name"], "设计组");
    assert_eq!(rows[0]["target_name"], "体验组");
    // 组员进出：detail 里是 user_id、user_name；重复加不记
    let member = s.api(&format!("/groups/{gid}/members/{bob}"));
    assert_eq!(json(as_user(c.put(&member), "alice")).await.0, 200);
    assert_eq!(json(as_user(c.put(&member), "alice")).await.0, 200);
    let rows = audit(&s, &c, "group.member_added").await;
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!(
        rows[0]["detail"],
        json!({ "user_id": bob, "user_name": "bob" })
    );
    assert_eq!(json(as_user(c.delete(&member), "alice")).await.0, 200);
    let rows = audit(&s, &c, "group.member_removed").await;
    assert_eq!(
        rows[0]["detail"],
        json!({ "user_id": bob, "user_name": "bob" })
    );
    // 不是管理员：改不了，也不记
    assert_eq!(json(as_user(c.put(&member), "bob")).await.0, 403);
    assert_eq!(audit(&s, &c, "group.member_added").await.len(), 1);
    // 删组
    assert_eq!(
        json(as_user(c.delete(s.api(&format!("/groups/{gid}"))), "alice"))
            .await
            .0,
        204
    );
    let r = &audit(&s, &c, "group.deleted").await[0];
    assert_eq!(
        (&r["target_id"], &r["target_name"]),
        (&json!(gid), &json!("体验组"))
    );
    // 前缀筛选能一次拿到全部
    assert_eq!(audit(&s, &c, "group.*").await.len(), 5);
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn admin_private_access() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    let (bob, carol) = (ids[1].clone(), ids[2].clone());
    // bob 的私有页：只有 bob（alice 是 owner，只能靠管理员兜底进）
    let private = new_page(&s, &c, "bob", "bob 的日记").await;
    let (st, v) = json(
        as_user(c.put(s.api(&format!("/pages/{private}/access"))), "bob")
            .json(&json!({ "inherit": false, "general": "none", "grants": [] })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    // 授权里有 alice 的私有页：不算兜底
    let shared = new_page(&s, &c, "bob", "给 alice 的").await;
    let (st, _) = json(
        as_user(c.put(s.api(&format!("/pages/{shared}/access"))), "bob")
            .json(&json!({ "inherit": false, "general": "none",
                "grants": [{ "type": "user", "id": ids[0], "role": "viewer" }] })),
    )
    .await;
    assert_eq!(st, 200);
    // 一般访问是 workspace 的普通页：不算
    let open = new_page(&s, &c, "bob", "公开的").await;

    for id in [&shared, &open] {
        let (st, _) = json(as_user(c.get(s.api(&format!("/pages/{id}"))), "alice")).await;
        assert_eq!(st, 200);
    }
    // bob 自己打开：不记
    let (st, _) = json(as_user(c.get(s.api(&format!("/pages/{private}"))), "bob")).await;
    assert_eq!(st, 200);
    assert!(audit(&s, &c, "admin.private_access").await.is_empty());
    // carol（editor）看不到
    let (st, _) = json(as_user(c.get(s.api(&format!("/pages/{private}"))), "carol")).await;
    assert_eq!(st, 404);
    // alice 打开：记一条；同一天再开不再记
    for _ in 0..2 {
        let (st, _) = json(as_user(c.get(s.api(&format!("/pages/{private}"))), "alice")).await;
        assert_eq!(st, 200);
    }
    let rows = audit(&s, &c, "admin.private_access").await;
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!(
        (
            &rows[0]["actor_id"],
            &rows[0]["target_id"],
            &rows[0]["target_name"]
        ),
        (&json!(ids[0]), &json!(private), &json!("bob 的日记"))
    );
    // carol 升成 admin 后打开：她也只靠兜底，记她的
    let (st, _) = json(
        as_user(
            c.patch(s.api(&format!("/workspaces/{}/members/{carol}", s.ws_id()))),
            "alice",
        )
        .json(&json!({ "role": "admin" })),
    )
    .await;
    assert_eq!(st, 200);
    let (st, _) = json(as_user(c.get(s.api(&format!("/pages/{private}"))), "carol")).await;
    assert_eq!(st, 200);
    let rows = audit(&s, &c, "admin.private_access").await;
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["actor_id"], json!(carol));
    let _ = bob;
    s.stop().await;
}

fn hs(secret: &str, claims: Value) -> String {
    use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
    encode(
        &Header::new(Algorithm::HS256),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()).unwrap(),
    )
    .unwrap()
}

/// JWT 登录按 claims 改了工作区角色：epoch 加一，已经连着的同步、room、SSE 马上按新角色重新判断。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn jwt_role_change_bumps_access() {
    let dir = tempfile::tempdir().unwrap();
    let key = "共享密钥-0123456789";
    let cfg = JwtConfig {
        secret: Some(key.into()),
        leeway: 60,
        ..Default::default()
    };
    let s = Server::start(dir.path(), AuthConfig::Jwt(cfg), fast_hub()).await;
    let ws = s.ws_id();
    let c = http();
    let tok = |role: &str| {
        hs(
            key,
            json!({ "sub": "u-1", "name": "宿主用户", "exp": oad_core::ids::now_ms() / 1000 + 600,
                "workspaces": [{ "id": ws, "role": role }] }),
        )
    };
    let (st, me) = json(c.get(s.api("/me")).bearer_auth(tok("editor"))).await;
    assert_eq!(st, 200, "{me}");
    let mut rx = s.core.access_watch(&ws);
    rx.borrow_and_update();
    // 角色没变：不加
    let (st, _) = json(c.get(s.api("/me")).bearer_auth(tok("editor"))).await;
    assert_eq!(st, 200);
    assert!(!rx.has_changed().unwrap(), "角色没变也加了 epoch");
    // editor → viewer：加
    let (st, me) = json(c.get(s.api("/me")).bearer_auth(tok("viewer"))).await;
    assert_eq!(st, 200);
    assert_eq!(me["workspaces"][0]["role"], "viewer");
    assert!(rx.has_changed().unwrap(), "改了角色没加 epoch");
    s.stop().await;
}
