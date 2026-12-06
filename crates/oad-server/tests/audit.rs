//! 审计日志（docs/m5-contract.md §4）：§4 里的每个动作（组和 access.changed 在 oidc.rs、合并时测）都记、记得对（操作人、对象、
//! detail、IP、User-Agent）、不记敏感的东西（邮箱原文、密码、令牌）；翻页、筛选、谁能看、工作区之间隔开；CSV（BOM、
//! 表头、公式注入、流式多批）；按天数清理；写不进去不影响原来的操作。
mod common;
use common::*;
use oad_core::AuthConfig;
use oad_core::audit::{AuditRow, Entry};
use reqwest::header::{AUTHORIZATION, HeaderMap, HeaderValue};
use serde_json::{Value, json};
use std::path::Path;

const UA: &str = "audit-test/1.0";

/// 带着令牌和 User-Agent 的客户端。
fn client(tok: &str) -> reqwest::Client {
    let mut h = HeaderMap::new();
    h.insert(
        AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {tok}")).unwrap(),
    );
    oad_core::notify::install_tls();
    reqwest::Client::builder()
        .no_proxy()
        .user_agent(UA)
        .default_headers(h)
        .build()
        .unwrap()
}

async fn login(s: &Server, email: &str, pw: &str) -> String {
    let r = http()
        .post(s.api("/auth/login"))
        .header("user-agent", UA)
        .json(&json!({ "email": email, "password": pw }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);
    let v = r.headers()["set-cookie"].to_str().unwrap();
    v.split(';')
        .next()
        .unwrap()
        .split_once('=')
        .unwrap()
        .1
        .to_string()
}

/// 建一个人（加进默认工作区），返回 (编号, 令牌)。
async fn user(s: &Server, email: &str, role: oad_core::Role) -> (String, String) {
    let u = s
        .core
        .add_user(email, email, "password-123", Some(role))
        .await
        .unwrap();
    (u.id, login(s, email, "password-123").await)
}

async fn audit(c: &reqwest::Client, s: &Server, q: &str) -> (Vec<Value>, Option<String>) {
    let (st, v) = json(c.get(s.api(&format!("/workspaces/{}/audit?{q}", s.ws_id())))).await;
    assert_eq!(st, 200, "{v}");
    (
        v["items"].as_array().unwrap().clone(),
        v["next_cursor"].as_str().map(str::to_string),
    )
}

/// 某个动作最新的一条。
async fn last(c: &reqwest::Client, s: &Server, action: &str) -> Value {
    let (rows, _) = audit(c, s, &format!("action={action}&limit=1")).await;
    rows.into_iter()
        .next()
        .unwrap_or_else(|| panic!("没有 {action}"))
}

async fn count(c: &reqwest::Client, s: &Server, action: &str) -> usize {
    audit(c, s, &format!("action={action}&limit=500"))
        .await
        .0
        .len()
}

/// 直接跑一条 SQL（SQLite 或 Postgres，跟着测试用的存储走），返回第一列。
fn sql(dir: &Path, stmt: &str) -> Vec<String> {
    match std::fs::read_to_string(dir.join("pg_schema")) {
        Err(_) => {
            let c = rusqlite::Connection::open(dir.join("oad.db")).unwrap();
            c.busy_timeout(std::time::Duration::from_secs(5)).unwrap();
            let mut st = c.prepare(stmt).unwrap();
            if st.column_count() == 0 {
                st.execute([]).unwrap();
                return Vec::new();
            }
            st.query_map([], |r| r.get::<_, String>(0))
                .unwrap()
                .map(Result::unwrap)
                .collect()
        }
        Ok(schema) => {
            let url = std::env::var("OAD_TEST_POSTGRES_URL").unwrap();
            let stmt = format!("SET search_path TO {}; {stmt}", schema.trim());
            std::thread::spawn(move || {
                let mut c = postgres::Client::connect(&url, postgres::NoTls).unwrap();
                c.simple_query(&stmt)
                    .unwrap()
                    .into_iter()
                    .filter_map(|m| match m {
                        postgres::SimpleQueryMessage::Row(r) => r.get(0).map(str::to_string),
                        _ => None,
                    })
                    .collect()
            })
            .join()
            .unwrap()
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn every_action() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::Local, fast_hub()).await;
    let ws = s.ws_id();
    s.core
        .ensure_admin("owner@example.com", "owner-password")
        .await
        .unwrap();
    let owner_tok = login(&s, "owner@example.com", "owner-password").await;
    let c = client(&owner_tok);
    let owner_id = me_id(&c, &s).await;

    // 登录：成功、失败（只记邮箱指纹，不记邮箱、密码）
    let r = last(&c, &s, "auth.login").await;
    assert_eq!(
        (&r["actor_id"], &r["actor_kind"], &r["detail"]["method"]),
        (&json!(owner_id), &json!("user"), &json!("password"))
    );
    assert_eq!(r["ip"], "127.0.0.1");
    assert_eq!(r["user_agent"], UA);
    let (st, _) = json(
        http()
            .post(s.api("/auth/login"))
            .json(&json!({ "email": "Owner@Example.com", "password": "wrong-password-xyz" })),
    )
    .await;
    assert_eq!(st, 401);
    let r = last(&c, &s, "auth.login_failed").await;
    assert_eq!(r["detail"]["reason"], "bad_credentials");
    assert_eq!(
        r["detail"]["email_hash"],
        oad_core::audit::email_hash("owner@example.com")
    );
    assert_eq!(r["detail"]["email_hash"].as_str().unwrap().len(), 8);
    let text = r.to_string().to_lowercase();
    assert!(!text.contains("owner@example.com") && !text.contains("wrong-password"));
    assert!(r["actor_id"].is_null());

    // 工作区改名
    let (st, _) = json(
        c.patch(s.api(&format!("/workspaces/{ws}")))
            .json(&json!({ "name": "新名字" })),
    )
    .await;
    assert_eq!(st, 200);
    let r = last(&c, &s, "workspace.updated").await;
    assert_eq!(
        (&r["detail"]["fields"], &r["target_name"]),
        (&json!(["name"]), &json!("新名字"))
    );

    // 邀请：建、撤；对象是令牌哈希的前 12 位，不是令牌本身
    let (st, inv) = json(
        c.post(s.api(&format!("/workspaces/{ws}/invites")))
            .json(&json!({ "role": "editor" })),
    )
    .await;
    assert_eq!(st, 201);
    let token = inv["token"].as_str().unwrap().to_string();
    let r = last(&c, &s, "invite.created").await;
    assert_eq!(r["target_type"], "invite");
    assert_eq!(r["target_id"], oad_core::audit::token_ref(&token));
    assert_eq!(r["detail"]["role"], "editor");
    assert!(!r.to_string().contains(&token));
    // 凭邀请注册 → member.joined（via signup）
    let r0 = http()
        .post(s.api("/auth/signup"))
        .json(&json!({ "email": "a@example.com", "password": "password-a", "name": "阿甲", "invite": token }))
        .send()
        .await
        .unwrap();
    assert_eq!(r0.status().as_u16(), 201);
    let r = last(&c, &s, "member.joined").await;
    assert_eq!(
        (
            &r["detail"]["via"],
            &r["detail"]["role"],
            &r["target_name"],
            &r["actor_name"]
        ),
        (
            &json!("signup"),
            &json!("editor"),
            &json!("阿甲"),
            &json!("阿甲")
        )
    );
    let a_id = r["target_id"].as_str().unwrap().to_string();
    let (st, _) = json(c.delete(s.api(&format!("/workspaces/{ws}/invites/{token}")))).await;
    assert_eq!(st, 204);
    assert_eq!(
        last(&c, &s, "invite.revoked").await["target_id"],
        oad_core::audit::token_ref(&token)
    );
    // 管理员直接加人 → member.joined（via admin）
    let (v_id, v_tok) = user(&s, "v@example.com", oad_core::Role::Viewer).await;
    let r = last(&c, &s, "member.joined").await;
    assert_eq!(
        (&r["detail"]["via"], &r["target_id"]),
        (&json!("admin"), &json!(v_id))
    );
    // 已经是成员的人接受更高角色的邀请 → member.role_changed（via invite）
    let (_, inv2) = json(
        c.post(s.api(&format!("/workspaces/{ws}/invites")))
            .json(&json!({ "role": "editor" })),
    )
    .await;
    let (st, _) = json(client(&v_tok).post(s.api(&format!(
        "/invites/{}/accept",
        inv2["token"].as_str().unwrap()
    ))))
    .await;
    assert_eq!(st, 200);
    let r = last(&c, &s, "member.role_changed").await;
    assert_eq!(
        (
            &r["detail"]["via"],
            &r["detail"]["from"],
            &r["detail"]["to"],
            &r["actor_id"]
        ),
        (
            &json!("invite"),
            &json!("viewer"),
            &json!("editor"),
            &json!(v_id)
        )
    );
    // 改角色、移出
    let (st, _) = json(
        c.patch(s.api(&format!("/workspaces/{ws}/members/{a_id}")))
            .json(&json!({ "role": "admin" })),
    )
    .await;
    assert_eq!(st, 200);
    let r = last(&c, &s, "member.role_changed").await;
    assert_eq!(
        (
            &r["detail"]["from"],
            &r["detail"]["to"],
            &r["target_id"],
            &r["actor_id"]
        ),
        (
            &json!("editor"),
            &json!("admin"),
            &json!(a_id),
            &json!(owner_id)
        )
    );
    let n = count(&c, &s, "member.role_changed").await;
    json(
        c.patch(s.api(&format!("/workspaces/{ws}/members/{a_id}")))
            .json(&json!({ "role": "admin" })),
    )
    .await;
    assert_eq!(count(&c, &s, "member.role_changed").await, n, "没变不记");
    let (st, _) = json(c.delete(s.api(&format!("/workspaces/{ws}/members/{v_id}")))).await;
    assert_eq!(st, 204);
    let r = last(&c, &s, "member.removed").await;
    assert_eq!(
        (&r["target_id"], &r["detail"]["role"], &r["detail"]["self"]),
        (&json!(v_id), &json!("editor"), &json!(false))
    );

    // 改密码：不记密码
    let (st, _) = json(
        c.post(s.api("/me/password"))
            .json(&json!({ "current": "owner-password", "new": "owner-password-2" })),
    )
    .await;
    assert_eq!(st, 204);
    let r = last(&c, &s, "auth.password_changed").await;
    assert_eq!(r["actor_id"], owner_id);
    assert!(!r.to_string().contains("owner-password"));

    // agent：建、改、换令牌、换 webhook 密钥、撤销
    let (agent_id, agent_tok, _) = make_agent(
        c.post(s.api(&format!("/workspaces/{ws}/agents"))),
        "助手",
        "write",
        None,
    )
    .await;
    let r = last(&c, &s, "agent.created").await;
    assert_eq!(
        (
            &r["target_type"],
            &r["target_id"],
            &r["target_name"],
            &r["detail"]["scope"]
        ),
        (
            &json!("agent"),
            &json!(agent_id),
            &json!("助手"),
            &json!("write")
        )
    );
    assert!(!r.to_string().contains(&agent_tok));
    json(
        c.patch(s.api(&format!("/agents/{agent_id}")))
            .json(&json!({ "name": "新助手", "scope": "read" })),
    )
    .await;
    let r = last(&c, &s, "agent.updated").await;
    assert_eq!(
        (
            &r["detail"]["fields"],
            &r["target_name"],
            &r["detail"]["scope"]
        ),
        (&json!(["name", "scope"]), &json!("新助手"), &json!("read"))
    );
    json(
        c.patch(s.api(&format!("/agents/{agent_id}")))
            .json(&json!({ "scope": "write" })),
    )
    .await;
    let (st, t) = json(c.post(s.api(&format!("/agents/{agent_id}/token")))).await;
    assert_eq!(st, 200, "{t}");
    let agent_tok = t["token"].as_str().unwrap().to_string();
    let r = last(&c, &s, "agent.token_rotated").await;
    assert_eq!(r["detail"]["kind"], "token");
    assert!(!r.to_string().contains(&agent_tok));
    let (st, _) = json(c.post(s.api(&format!("/agents/{agent_id}/webhook-secret")))).await;
    assert_eq!(st, 200);
    assert_eq!(
        last(&c, &s, "agent.token_rotated").await["detail"]["kind"],
        "webhook_secret"
    );

    // agent 做的事：操作人是 agent
    let ac = client(&agent_tok);
    let (st, p) = json(
        ac.post(s.api(&format!("/workspaces/{ws}/pages")))
            .json(&json!({ "title": "agent 的页" })),
    )
    .await;
    assert_eq!(st, 201, "{p}");
    let ap = p["id"].as_str().unwrap().to_string();
    let (st, _) = json(ac.delete(s.api(&format!("/pages/{ap}")))).await;
    assert!(st == 200 || st == 204, "{st}");
    let r = last(&c, &s, "page.trashed").await;
    assert_eq!(
        (
            &r["actor_kind"],
            &r["actor_id"],
            &r["target_id"],
            &r["target_type"],
            &r["target_name"]
        ),
        (
            &json!("agent"),
            &json!(agent_id),
            &json!(ap),
            &json!("page"),
            &json!("agent 的页")
        )
    );
    let (st, _) = json(c.delete(s.api(&format!("/agents/{agent_id}")))).await;
    assert!(st == 200 || st == 204);
    assert_eq!(last(&c, &s, "agent.revoked").await["target_id"], agent_id);

    // 分享：建、改、没变不记、撤
    let page = page_with(&s, &c, "要分享的页", "正文").await;
    let (st, sh) = json(
        c.post(s.api(&format!("/pages/{page}/share")))
            .json(&json!({})),
    )
    .await;
    assert_eq!(st, 200, "{sh}");
    let r = last(&c, &s, "share.created").await;
    assert_eq!(r["target_id"], page);
    assert!(r["detail"]["share_id"].is_string());
    assert!(
        !r.to_string().contains(sh["token"].as_str().unwrap()),
        "不记分享的令牌"
    );
    json(
        c.post(s.api(&format!("/pages/{page}/share")))
            .json(&json!({})),
    )
    .await;
    assert_eq!(count(&c, &s, "share.updated").await, 0);
    json(
        c.post(s.api(&format!("/pages/{page}/share")))
            .json(&json!({ "include_children": true })),
    )
    .await;
    assert_eq!(
        last(&c, &s, "share.updated").await["detail"]["include_children"],
        true
    );
    let (st, _) = json(c.delete(s.api(&format!("/pages/{page}/share")))).await;
    assert!(st == 200 || st == 204);
    assert_eq!(last(&c, &s, "share.revoked").await["target_id"], page);

    // 导出：页面、数据库 CSV、作品打包 → workspace.exported
    let r0 = c
        .get(s.api(&format!("/pages/{page}/export?format=md")))
        .send()
        .await
        .unwrap();
    assert_eq!(r0.status().as_u16(), 200);
    let r = last(&c, &s, "workspace.exported").await;
    assert_eq!(
        (&r["detail"]["format"], &r["target_id"]),
        (&json!("md"), &json!(page))
    );
    let (st, db) = json(
        c.post(s.api(&format!("/workspaces/{ws}/databases")))
            .json(&json!({ "title": "任务" })),
    )
    .await;
    assert_eq!(st, 201, "{db}");
    let db_id = db["page"]["id"].as_str().unwrap().to_string();
    let r0 = c
        .get(s.api(&format!("/databases/{db_id}/export.csv")))
        .send()
        .await
        .unwrap();
    assert_eq!(r0.status().as_u16(), 200);
    let r = last(&c, &s, "workspace.exported").await;
    assert_eq!(
        (&r["detail"]["format"], &r["target_id"], &r["target_type"]),
        (&json!("csv"), &json!(db_id), &json!("database"))
    );
    let (st, art) = json(c.post(s.api(&format!("/workspaces/{ws}/artifacts"))).json(
        &json!({ "title": "看板", "files": [{ "path": "index.html", "content": "<h1>x</h1>" }] }),
    ))
    .await;
    assert_eq!(st, 201, "{art}");
    let art_id = art["id"].as_str().unwrap().to_string();
    let r0 = c
        .get(s.api(&format!("/artifacts/{art_id}/archive.zip")))
        .send()
        .await
        .unwrap();
    assert_eq!(r0.status().as_u16(), 200);
    let r = last(&c, &s, "workspace.exported").await;
    assert_eq!(
        (&r["detail"]["format"], &r["target_id"], &r["target_type"]),
        (&json!("zip"), &json!(art_id), &json!("artifact"))
    );

    // 页面：删、恢复、彻底删（人删的）、到期自动删（系统删的）
    let (st, _) = json(c.delete(s.api(&format!("/pages/{page}")))).await;
    assert!(st == 200 || st == 204);
    assert_eq!(last(&c, &s, "page.trashed").await["target_id"], page);
    let (st, _) = json(c.post(s.api(&format!("/trash/{page}/restore")))).await;
    assert_eq!(st, 200);
    let r = last(&c, &s, "page.restored").await;
    assert_eq!(
        (&r["target_id"], &r["detail"]["count"]),
        (&json!(page), &json!(1))
    );
    json(c.delete(s.api(&format!("/pages/{page}")))).await;
    let (st, _) = json(c.delete(s.api(&format!("/trash/{page}")))).await;
    assert_eq!(st, 204);
    let r = last(&c, &s, "page.purged").await;
    assert_eq!(
        (&r["target_id"], &r["actor_id"]),
        (&json!(page), &json!(owner_id))
    );
    let p2 = page_with(&s, &c, "放久了的", "x").await;
    json(c.delete(s.api(&format!("/pages/{p2}")))).await;
    // 回收站里还有 agent 删的那页
    assert_eq!(s.core.purge_expired(-1).await.unwrap(), 2);
    let (rows, _) = audit(&c, &s, &format!("action=page.purged&target={p2}")).await;
    let r = rows[0].clone();
    assert_eq!(
        (
            &r["target_id"],
            &r["actor_kind"],
            &r["actor_id"],
            &r["detail"]["auto"]
        ),
        (&json!(p2), &json!("system"), &Value::Null, &json!(true))
    );
    // 数据库的行不单独记
    let n = count(&c, &s, "page.trashed").await;
    let (st, row) = json(
        c.post(s.api(&format!("/databases/{db_id}/rows")))
            .json(&json!({ "rows": [{}] })),
    )
    .await;
    assert_eq!(st, 201, "{row}");
    let rid = row["ids"][0].as_str().unwrap().to_string();
    let (st, _) = json(c.delete(s.api(&format!("/pages/{rid}")))).await;
    assert!(st == 200 || st == 204, "{st}");
    assert_eq!(count(&c, &s, "page.trashed").await, n, "行不记");

    // 类型：装、卸
    let zip = poll_zip();
    let (st, t) = json(
        c.post(s.api(&format!("/workspaces/{ws}/types")))
            .header("content-type", "application/zip")
            .body(zip),
    )
    .await;
    assert_eq!(st, 201, "{t}");
    let r = last(&c, &s, "type.installed").await;
    assert_eq!(
        (&r["target_type"], &r["target_id"], &r["detail"]["version"]),
        (&json!("type"), &json!("audit-poll"), &json!("1.0.0"))
    );
    let (st, _) = json(c.delete(s.api(&format!("/workspaces/{ws}/types/audit-poll")))).await;
    assert!(st == 200 || st == 204, "{st}");
    let r = last(&c, &s, "type.uninstalled").await;
    assert_eq!(
        (&r["target_id"], &r["detail"]["versions"]),
        (&json!("audit-poll"), &json!(["1.0.0"]))
    );

    // 设置：只记改了哪些项，不记值
    let (st, _) = json(
        c.patch(s.api(&format!("/workspaces/{ws}/settings")))
            .json(&json!({ "content_csp_sources": ["https://cdn.example.com"], "types_install": "editors",
                "sample": { "base_url": "https://llm.example.com/v1", "model": "m", "api_key": "sk-secret-xyz" } })),
    )
    .await;
    assert_eq!(st, 200);
    let r = last(&c, &s, "settings.changed").await;
    assert_eq!(
        r["detail"]["fields"],
        json!([
            "content_csp_sources",
            "sample.base_url",
            "sample.model",
            "sample.api_key",
            "types_install"
        ])
    );
    let t = r.to_string();
    assert!(
        !t.contains("sk-secret-xyz")
            && !t.contains("cdn.example.com")
            && !t.contains("llm.example.com")
    );
    let n = count(&c, &s, "settings.changed").await;
    json(
        c.patch(s.api(&format!("/workspaces/{ws}/settings")))
            .json(&json!({ "types_install": "editors" })),
    )
    .await;
    assert_eq!(count(&c, &s, "settings.changed").await, n, "没变不记");

    // 管理员兜底看了私有节点（A 路的权限检查调）：同一个人同一个节点一天一条
    let pg = s.core.storage.page(&db_id).await.unwrap().unwrap();
    let who = oad_core::Principal::from(&s.core.storage.user(&owner_id).await.unwrap().unwrap());
    s.core.audit_private_access(&who, &pg);
    s.core.audit_private_access(&who, &pg);
    assert_eq!(count(&c, &s, "admin.private_access").await, 1);
    assert_eq!(
        last(&c, &s, "admin.private_access").await["target_id"],
        db_id
    );

    // HTTP 来的都有 IP、UA
    let (rows, _) = audit(&c, &s, "limit=500").await;
    for r in &rows {
        if r["actor_kind"] != "system" && r["action"] != "admin.private_access" {
            assert_eq!(r["ip"], "127.0.0.1", "{r}");
        }
    }
    s.stop().await;
}

async fn me_id(c: &reqwest::Client, s: &Server) -> String {
    let (_, v) = json(c.get(s.api("/me"))).await;
    v["user"]["id"].as_str().unwrap().to_string()
}

/// 一个最小的类型包（zip）。
fn poll_zip() -> Vec<u8> {
    use std::io::Write;
    let tj = json!({
        "id": "audit-poll", "version": "1.0.0", "name": { "zh": "投票", "en": "Poll" },
        "content": { "index": "content/poll.json" }, "capabilities": { "content": {} }, "runtime": "1"
    });
    let files: Vec<(&str, Vec<u8>)> = vec![
        ("type.json", tj.to_string().into_bytes()),
        ("SKILL.md", b"# Poll\n".to_vec()),
        (
            "index.html",
            b"<!DOCTYPE html><html><body>poll</body></html>".to_vec(),
        ),
        ("template/content/poll.json", b"{}".to_vec()),
    ];
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opt = zip::write::SimpleFileOptions::default();
    for (name, data) in files {
        w.start_file(name, opt).unwrap();
        w.write_all(&data).unwrap();
    }
    w.finish().unwrap().into_inner()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn paging_filters_access_csv() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::Local, fast_hub()).await;
    let ws = s.ws_id();
    s.core
        .ensure_admin("owner@example.com", "owner-password")
        .await
        .unwrap();
    let owner = client(&login(&s, "owner@example.com", "owner-password").await);
    let (admin_id, admin_tok) = user(&s, "admin@example.com", oad_core::Role::Admin).await;
    let (_, editor_tok) = user(&s, "editor@example.com", oad_core::Role::Editor).await;
    let (_, viewer_tok) = user(&s, "viewer@example.com", oad_core::Role::Viewer).await;
    // 120 条测试用的：三种动作、两个对象；另一个工作区的不该出现
    for i in 0..120 {
        let action = ["test.alpha", "test.beta", "other.gamma"][i % 3];
        s.core.audit(
            Entry::new(&ws, action)
                .target("thing", &format!("t-{}", i % 2), Some("=HYPERLINK(\"x\")"))
                .detail(json!({ "i": i })),
        );
    }
    s.core
        .audit(Entry::new("some-other-ws", "test.alpha").detail(json!({ "secret": "隔壁的" })));
    s.core.audit_flush().await;

    // 翻页：新的在前，不重不漏；before 和 cursor 都行
    let mut seen = Vec::new();
    let mut cursor: Option<String> = None;
    let mut pages = 0;
    loop {
        let q = match &cursor {
            Some(c) if pages % 2 == 0 => format!("action=test.*&limit=25&before={c}"),
            Some(c) => format!("action=test.*&limit=25&cursor={c}"),
            None => "action=test.*&limit=25".into(),
        };
        let (rows, next) = audit(&owner, &s, &q).await;
        pages += 1;
        seen.extend(rows.iter().map(|r| r["id"].as_i64().unwrap()));
        match next {
            Some(n) => cursor = Some(n),
            None => break,
        }
    }
    assert_eq!(seen.len(), 80);
    assert_eq!(pages, 4);
    assert!(seen.windows(2).all(|w| w[0] > w[1]), "按编号倒序");
    // 默认 50 条；limit 超过 500 按 500
    let (rows, next) = audit(&owner, &s, "").await;
    assert_eq!(rows.len(), 50);
    assert!(next.is_some());
    let (rows, _) = audit(&owner, &s, "limit=100000").await;
    assert!(rows.len() <= 500 && rows.len() >= 120);
    // 筛选：精确动作、前缀、对象、操作人
    assert_eq!(
        audit(&owner, &s, "action=test.beta&limit=500")
            .await
            .0
            .len(),
        40
    );
    assert_eq!(
        audit(&owner, &s, "action=other.*&limit=500").await.0.len(),
        40
    );
    assert_eq!(
        audit(&owner, &s, "action=test.&limit=500").await.0.len(),
        0,
        "不带 * 是精确匹配"
    );
    assert_eq!(
        audit(&owner, &s, "action=test.*&target=t-1&limit=500")
            .await
            .0
            .len(),
        40
    );
    let (rows, _) = audit(&owner, &s, &format!("actor={admin_id}&limit=500")).await;
    assert!(!rows.is_empty() && rows.iter().all(|r| r["actor_id"] == admin_id));
    // 别的工作区的看不到
    let (rows, _) = audit(&owner, &s, "limit=500").await;
    assert!(!rows.iter().any(|r| r.to_string().contains("隔壁的")));
    // 游标不对：400
    let (st, _) = json(owner.get(s.api(&format!("/workspaces/{ws}/audit?before=abc")))).await;
    assert_eq!(st, 400);

    // 谁能看：所有者、管理员；编辑、只读、agent、没登录都不行（CSV 一样）
    let path = format!("/workspaces/{ws}/audit");
    let (st, _) = json(client(&admin_tok).get(s.api(&path))).await;
    assert_eq!(st, 200);
    for tok in [&editor_tok, &viewer_tok] {
        let (st, _) = json(client(tok).get(s.api(&path))).await;
        assert_eq!(st, 403);
        let (st, _) = json(client(tok).get(s.api(&format!("{path}.csv")))).await;
        assert_eq!(st, 403);
    }
    let (_, agent_tok, _) = make_agent(
        owner.post(s.api(&format!("/workspaces/{ws}/agents"))),
        "a",
        "write",
        None,
    )
    .await;
    let (st, _) = json(client(&agent_tok).get(s.api(&path))).await;
    assert_eq!(st, 403);
    let (st, _) = json(http().get(s.api(&path))).await;
    assert_eq!(st, 401);
    let (st, _) = json(http().get(s.api(&format!("{path}.csv")))).await;
    assert_eq!(st, 401);
    // 不是这个工作区的成员：和没有这个工作区一样
    let (st, _) = json(owner.get(s.api("/workspaces/nope/audit"))).await;
    assert!(st == 403 || st == 404, "{st}");

    // CSV：BOM、表头、按筛选、公式注入加 '、no-store
    let r = owner
        .get(s.api(&format!("{path}.csv?action=test.beta")))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);
    assert!(
        r.headers()["content-type"]
            .to_str()
            .unwrap()
            .starts_with("text/csv")
    );
    assert_eq!(r.headers()["cache-control"], "no-store");
    assert!(
        r.headers()["content-disposition"]
            .to_str()
            .unwrap()
            .contains("audit.csv")
    );
    let body = r.bytes().await.unwrap();
    assert!(body.starts_with(b"\xEF\xBB\xBF"));
    let text = String::from_utf8(body[3..].to_vec()).unwrap();
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(
        lines[0],
        "id,at,actor_id,actor_name,actor_kind,action,target_type,target_id,target_name,detail,ip,user_agent"
    );
    assert_eq!(lines.len(), 41);
    assert!(lines[1].contains("'=HYPERLINK"), "{}", lines[1]);
    assert!(lines[1].contains("test.beta"));
    // limit 是导出的条数上限
    let text = owner
        .get(s.api(&format!("{path}.csv?limit=7")))
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
    assert_eq!(text.lines().count(), 8);

    // 多批（一批 1000 条）：2500 条全导出，不重不漏
    for i in 0..2500 {
        s.core
            .audit(Entry::new(&ws, "bulk.row").detail(json!({ "i": i })));
    }
    let text = owner
        .get(s.api(&format!("{path}.csv?action=bulk.row")))
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
    let ids: Vec<i64> = text
        .lines()
        .skip(1)
        .map(|l| l.split(',').next().unwrap().parse().unwrap())
        .collect();
    assert_eq!(ids.len(), 2500);
    assert!(ids.windows(2).all(|w| w[0] > w[1]));
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn retention_and_failures() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::Local, fast_hub()).await;
    let ws = s.ws_id();
    s.core
        .ensure_admin("owner@example.com", "owner-password")
        .await
        .unwrap();
    let owner = client(&login(&s, "owner@example.com", "owner-password").await);
    let day = 86_400_000i64;
    let now = oad_core::ids::now_ms();
    let row = |at: i64, action: &str| AuditRow {
        id: 0,
        workspace_id: Some(ws.clone()),
        at,
        actor_id: None,
        actor_name: String::new(),
        actor_kind: "system".into(),
        action: action.into(),
        target_type: None,
        target_id: None,
        target_name: None,
        detail: "{}".into(),
        ip: None,
        user_agent: None,
    };
    s.core
        .storage
        .add_audit(vec![
            row(now - 400 * day, "old.a"),
            row(now - 366 * day, "old.b"),
            row(now - 364 * day, "keep.a"),
            row(now - day, "keep.b"),
        ])
        .await
        .unwrap();
    // 默认 365 天
    assert_eq!(s.core.audit_days(), 365);
    assert_eq!(s.core.purge_audit().await.unwrap(), 2);
    let (rows, _) = audit(&owner, &s, "limit=500").await;
    let actions: Vec<&str> = rows.iter().map(|r| r["action"].as_str().unwrap()).collect();
    assert!(actions.contains(&"keep.a") && actions.contains(&"keep.b"));
    assert!(!actions.iter().any(|a| a.starts_with("old.")));
    // 0 = 一直留着
    s.core.set_audit_days(0);
    assert_eq!(s.core.purge_audit().await.unwrap(), 0);
    s.core.set_audit_days(30);
    assert_eq!(s.core.purge_audit().await.unwrap(), 1);
    assert_eq!(count(&owner, &s, "keep.b").await, 1);

    // 审计写不进去（表没了）：原来的操作照样成功
    sql(dir.path(), "DROP TABLE audit_log");
    let (st, _) = json(
        owner
            .patch(s.api(&format!("/workspaces/{ws}")))
            .json(&json!({ "name": "照样能改" })),
    )
    .await;
    assert_eq!(st, 200);
    s.core.audit_flush().await;
    let (st, _) = json(
        owner
            .patch(s.api(&format!("/workspaces/{ws}")))
            .json(&json!({ "name": "再改一次" })),
    )
    .await;
    assert_eq!(st, 200);
    s.stop().await;
}
