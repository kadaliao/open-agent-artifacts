//! M5 整合时补的安全漏洞（docs/m5-contract.md §9 整合），每条都是反向测试：
//! 1. 关联到看不到的库的列：筛选、排序、分组、汇总不能拿来试探那个库里的东西；按名字写关联、改表结构也不能；
//! 2. 公开分享页里的库表格、行属性：关联到分享范围外的库写“无权查看”；
//! 3. 搜索：看不到的命中再多（超过 2000 条），看得到的也照样搜得到；
//! 4. `OAD_TRUSTED_PROXIES`：默认不信 `X-Forwarded-For`；配了以后审计和登录限流用代理转来的客户端 IP。
mod common;
use common::*;
use oad_core::{AuthConfig, Principal, PrincipalKind};
use serde_json::{Value, json};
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

async fn users(s: &Server, c: &reqwest::Client, names: &[&str]) -> Vec<String> {
    let mut ids = Vec::new();
    for u in names {
        let (st, me) = json(as_user(c.get(s.api("/me")), u)).await;
        assert_eq!(st, 200, "{me}");
        ids.push(me["user"]["id"].as_str().unwrap().to_string());
    }
    ids
}

/// 绝密库（Alpha 预算 100、Zeta 预算 5）和任务库（所属 → 绝密库，预算合计 = 沿所属汇总预算）：
/// 写报告 → Alpha，开会 → Zeta，休息 → 没有。返回 (绝密库, 任务库, [写报告, 开会, 休息])。
async fn fixture(
    s: &Server,
    c: &reqwest::Client,
    user: Option<&str>,
    parent: Option<&str>,
) -> (String, String, Vec<String>) {
    let req = |r: reqwest::RequestBuilder| match user {
        Some(u) => as_user(r, u),
        None => r,
    };
    let ws = s.ws_id();
    let mut mk = Vec::new();
    for (title, props) in [
        (
            "绝密库",
            json!([{ "name": "名称", "type": "title" }, { "name": "预算", "type": "number" }]),
        ),
        ("任务", json!([{ "name": "名称", "type": "title" }])),
    ] {
        let (st, v) = json(
            req(c.post(s.api(&format!("/workspaces/{ws}/databases")))).json(
                &json!({ "title": title, "parent_id": parent, "schema": { "props": props } }),
            ),
        )
        .await;
        assert_eq!(st, 201, "{v}");
        mk.push(v["page"]["id"].as_str().unwrap().to_string());
    }
    let (projects, tasks) = (mk[0].clone(), mk[1].clone());
    let (st, v) = json(
        req(c.patch(s.api(&format!("/databases/{tasks}/schema")))).json(&json!({ "ops": [
            { "op": "add", "name": "所属", "type": "relation", "db_id": projects },
            { "op": "add", "name": "预算合计", "type": "rollup", "relation": "所属", "prop": "预算", "fn": "sum" }
        ] })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let (st, v) = json(
        req(c.post(s.api(&format!("/databases/{projects}/rows")))).json(&json!({ "rows": [
            { "props": { "名称": "Alpha", "预算": 100 } },
            { "props": { "名称": "Zeta", "预算": 5 } }
        ] })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let (st, v) = json(
        req(c.post(s.api(&format!("/databases/{tasks}/rows")))).json(&json!({ "rows": [
            { "props": { "名称": "写报告", "所属": "Alpha" } },
            { "props": { "名称": "开会", "所属": "Zeta" } },
            { "props": { "名称": "休息" } }
        ] })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let rows = v["ids"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x.as_str().unwrap().to_string())
        .collect();
    (projects, tasks, rows)
}

async fn query(s: &Server, c: &reqwest::Client, user: &str, db: &str, body: Value) -> Value {
    let (st, v) =
        json(as_user(c.post(s.api(&format!("/databases/{db}/query"))), user).json(&body)).await;
    assert_eq!(st, 200, "{v}");
    v
}

fn ids(q: &Value) -> Vec<String> {
    q["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["id"].as_str().unwrap().to_string())
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn hidden_relation_cannot_be_probed() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    users(&s, &c, &["alice", "carol"]).await;
    let (projects, tasks, rows) = fixture(&s, &c, Some("alice"), None).await;
    let (st, _) = json(
        as_user(c.put(s.api(&format!("/pages/{projects}/access"))), "alice")
            .json(&json!({ "inherit": false, "general": "none", "grants": [] })),
    )
    .await;
    assert_eq!(st, 200);
    let has = |prop: &str, v: &str| json!({ "filter": { "op": "and", "items": [{ "prop": prop, "cond": "contains", "value": v }] } });

    // 对照：alice 看得到，按关联的行名筛得出来、按名字排有先后
    let q = query(&s, &c, "alice", &tasks, has("所属", "Alpha")).await;
    assert_eq!(ids(&q), [rows[0].clone()]);
    let asc = query(
        &s,
        &c,
        "alice",
        &tasks,
        json!({ "sorts": [{ "prop": "所属", "dir": "asc" }] }),
    )
    .await;
    let desc = query(
        &s,
        &c,
        "alice",
        &tasks,
        json!({ "sorts": [{ "prop": "所属", "dir": "desc" }] }),
    )
    .await;
    assert_ne!(ids(&asc), ids(&desc));

    // carol：筛选当作关联不存在（有的名字、没有的名字结果一样），排序、分组不按名字，汇总拿不到
    for v in ["Alpha", "alp", "Zeta", "没有这一行"] {
        let q = query(&s, &c, "carol", &tasks, has("所属", v)).await;
        assert_eq!(q["total"], 0, "按 {v} 筛出了东西：{q}");
    }
    let q = query(
        &s,
        &c,
        "carol",
        &tasks,
        json!({ "filter": { "op": "and", "items": [{ "prop": "所属", "cond": "empty" }] } }),
    )
    .await;
    assert_eq!(q["total"], 3, "{q}");
    for prop in ["所属", "预算合计"] {
        let asc = query(
            &s,
            &c,
            "carol",
            &tasks,
            json!({ "sorts": [{ "prop": prop, "dir": "asc" }] }),
        )
        .await;
        let desc = query(
            &s,
            &c,
            "carol",
            &tasks,
            json!({ "sorts": [{ "prop": prop, "dir": "desc" }] }),
        )
        .await;
        assert_eq!(ids(&asc), ids(&desc), "按 {prop} 排序能看出先后");
    }
    for v in [1, 50, 100] {
        let q = query(&s, &c, "carol", &tasks, json!({ "filter": { "op": "and", "items": [{ "prop": "预算合计", "cond": "gte", "value": v }] } })).await;
        assert_eq!(q["total"], 0, "汇总筛出了东西：{q}");
    }
    let tasks_meta = json(as_user(
        c.get(s.api(&format!("/databases/{tasks}"))),
        "carol",
    ))
    .await
    .1;
    let key = |name: &str| {
        tasks_meta["schema"]["props"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["name"] == name)
            .unwrap()["key"]
            .as_str()
            .unwrap()
            .to_string()
    };
    let q = query(
        &s,
        &c,
        "carol",
        &tasks,
        json!({ "group_by": key("所属"), "totals": { key("预算合计"): "sum" } }),
    )
    .await;
    let text = q.to_string();
    assert!(
        !text.contains("Alpha") && !text.contains("Zeta") && !text.contains("105"),
        "{q}"
    );
    // MCP 的 db_query、读库（表结构里不写看不到的库名）
    let (_, token, _) = make_agent(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/agents"))), "alice"),
        "分析",
        "write",
        None,
    )
    .await;
    let m = mcp_client(&s, &token).await.unwrap();
    let (t, err) = call(&m, "db_query", json!({ "db_id": tasks, "filter": { "op": "and", "items": [{ "prop": "所属", "cond": "contains", "value": "Alpha" }] } })).await;
    assert!(!err, "{t}");
    assert!(!t.contains("写报告") && !t.contains("Alpha"), "{t}");
    let (t, err) = call(
        &m,
        "db_query",
        json!({ "db_id": tasks, "sorts": [{ "prop": "预算合计", "dir": "desc" }] }),
    )
    .await;
    assert!(!err && !t.contains("100") && !t.contains("Alpha"), "{t}");
    let (t, err) = call(&m, "read_page", json!({ "page_id": tasks })).await;
    assert!(!err, "{t}");
    assert!(!t.contains("绝密库"), "表结构里写了看不到的库名：{t}");
    m.cancel().await.unwrap();

    // 按名字写关联：有没有这一行，回的都一样（403，不去找）
    let patch = |set: Value| {
        let c = c.clone();
        let url = s.api(&format!("/databases/{tasks}/rows"));
        let row = rows[2].clone();
        async move {
            json(
                as_user(c.patch(url), "carol")
                    .json(&json!({ "ops": [{ "row_id": row, "set": set }] })),
            )
            .await
        }
    };
    let (st1, e1) = patch(json!({ "所属": "Alpha" })).await;
    let (st2, e2) = patch(json!({ "所属": "没有这一行" })).await;
    assert_eq!((st1, st2), (403, 403), "{e1} / {e2}");
    assert_eq!(e1, e2);
    let (st, _) = patch(json!({ key("所属"): null })).await;
    assert_eq!(st, 403, "清空也不行");
    let (st, e) = json(
        as_user(c.post(s.api(&format!("/databases/{tasks}/rows"))), "carol")
            .json(&json!({ "rows": [{ "props": { "名称": "新的", "所属": "Alpha" } }] })),
    )
    .await;
    assert_eq!(st, 403, "{e}");
    // 别的列照常能改
    let (st, e) = patch(json!({ "名称": "休息一下" })).await;
    assert_eq!(st, 200, "{e}");

    // 表结构：关联到看不到的库和关联到不存在的库一样；看不到的关系列不能改类型（会把行名抄成文字），能改名
    let schema = |ops: Value| {
        let c = c.clone();
        let url = s.api(&format!("/databases/{tasks}/schema"));
        async move { json(as_user(c.patch(url), "carol").json(&json!({ "ops": ops }))).await }
    };
    let (st1, e1) =
        schema(json!([{ "op": "add", "name": "又一个", "type": "relation", "db_id": projects }]))
            .await;
    let (st2, e2) = schema(
        json!([{ "op": "add", "name": "又一个", "type": "relation", "db_id": "nOsUcHdB0000" }]),
    )
    .await;
    assert_eq!((st1, st2), (400, 400), "{e1} / {e2}");
    assert_eq!(
        e1["error"]["message"]
            .as_str()
            .unwrap()
            .replace(&projects, "X"),
        e2["error"]["message"]
            .as_str()
            .unwrap()
            .replace("nOsUcHdB0000", "X")
    );
    let (st, e) = schema(json!([{ "op": "change_type", "prop": "所属", "type": "text" }])).await;
    assert_eq!(st, 403, "{e}");
    let (st, e) = schema(json!([{ "op": "rename", "prop": "所属", "name": "项目" }])).await;
    assert_eq!(st, 200, "{e}");
    // alice 那边数据没被动过
    let q = query(&s, &c, "alice", &tasks, has("项目", "Alpha")).await;
    assert_eq!(ids(&q), [rows[0].clone()]);
    s.stop().await;
}

async fn get_html(s: &Server, path: &str) -> (u16, String) {
    let r = http()
        .get(format!("http://{}{path}", s.addr))
        .send()
        .await
        .unwrap();
    (r.status().as_u16(), r.text().await.unwrap())
}

async fn share(s: &Server, c: &reqwest::Client, page: &str, body: Value) -> String {
    let (st, v) = json(c.post(s.api(&format!("/pages/{page}/share"))).json(&body)).await;
    assert_eq!(st, 200, "{v}");
    v["token"].as_str().unwrap().to_string()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn share_masks_relations_outside_scope() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let (_, tasks, rows) = fixture(&s, &c, None, None).await;
    // 只分享任务库：绝密库不在分享范围里
    let token = share(&s, &c, &tasks, json!({})).await;
    let (st, html) = get_html(&s, &format!("/s/{token}")).await;
    assert_eq!(st, 200);
    assert!(
        html.contains("写报告") && html.contains("无权查看"),
        "{html}"
    );
    assert!(
        !html.contains("Alpha") && !html.contains("Zeta") && !html.contains(">105<"),
        "{html}"
    );
    let (st, row) = get_html(&s, &format!("/s/{token}/{}", rows[0])).await;
    assert_eq!(st, 200);
    assert!(row.contains("<dt>所属</dt><dd>无权查看</dd>"), "{row}");
    assert!(!row.contains("Alpha") && !row.contains(">100<"), "{row}");
    let (st, more) = get_html(&s, &format!("/s/{token}/_/rows/{tasks}?offset=0")).await;
    assert_eq!(st, 200);
    assert!(
        !more.contains("Alpha") && more.contains("无权查看"),
        "{more}"
    );

    // 两个库都在分享范围里（分享上级、带子页面）：照常显示
    let (_, parent) = json(
        c.post(s.api(&format!("/workspaces/{}/pages", s.ws_id())))
            .json(&json!({ "title": "项目区" })),
    )
    .await;
    let parent = parent["id"].as_str().unwrap().to_string();
    let (_, tasks2, _) = fixture(&s, &c, None, Some(&parent)).await;
    let token = share(&s, &c, &parent, json!({ "include_children": true })).await;
    let (st, html) = get_html(&s, &format!("/s/{token}/{tasks2}")).await;
    assert_eq!(st, 200);
    assert!(
        html.contains("Alpha") && !html.contains("无权查看"),
        "{html}"
    );
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn search_finds_visible_behind_many_hidden() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "carol"]).await;
    let alice = Principal {
        user_id: ids[0].clone(),
        name: "alice".into(),
        kind: PrincipalKind::User,
    };
    let root = s
        .core
        .create_page(&ws, &alice, None, None, Some("机密".into()), None)
        .await
        .unwrap();
    let (st, _) = json(
        as_user(c.put(s.api(&format!("/pages/{}/access", root.id))), "alice")
            .json(&json!({ "inherit": false, "general": "none", "grants": [] })),
    )
    .await;
    assert_eq!(st, 200);
    // 2100 个看不到的页面，标题里有两次“季度”（分高）；看得到的那页只在正文里有一次（分低，排在它们后面）
    for i in 0..2100 {
        s.core
            .create_page(
                &ws,
                &alice,
                Some(root.id.clone()),
                None,
                Some(format!("季度 季度 计划 {i}")),
                None,
            )
            .await
            .unwrap();
    }
    let open = s
        .core
        .create_page(&ws, &alice, None, None, Some("公开页".into()), None)
        .await
        .unwrap()
        .id;
    let r = as_user(c.put(s.api(&format!("/pages/{open}/content"))), "alice")
        .json(&json!({ "markdown": "这一季度的安排" }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    let search = |user: &'static str| {
        let c = c.clone();
        let url = s.api(&format!("/workspaces/{ws}/search?q=季度&limit=10"));
        async move {
            let (st, v) = json(as_user(c.get(url), user)).await;
            assert_eq!(st, 200, "{v}");
            v["results"]
                .as_array()
                .unwrap()
                .iter()
                .map(|r| r["page_id"].as_str().unwrap().to_string())
                .collect::<Vec<_>>()
        }
    };
    // 等索引跟上（alice 是管理员，看得到全部：一页 10 条全是机密的）。索引 2100 页在 Postgres 上、机器忙的时候
    // 5 秒不够（0c777d7 上失败过一次），这两处等到 60 秒
    eventually_for("索引跟上", Duration::from_secs(60), async || {
        let n = s
            .core
            .search_index(&ws, &alice, "季度", None, 100, true)
            .await
            .map(|v| v.len())
            .unwrap_or(0);
        n == 100
    })
    .await;
    eventually_for(
        "看得到的页面进了索引",
        Duration::from_secs(60),
        async || {
            s.core
                .search_index(&ws, &alice, "这一季度的安排", None, 10, true)
                .await
                .is_ok_and(|v| v.iter().any(|r| r.page_id == open))
        },
    )
    .await;
    assert!(
        !search("alice").await.contains(&open),
        "管理员那边公开页排在后面"
    );
    let got = search("carol").await;
    assert_eq!(got, std::slice::from_ref(&open), "看不到的挤掉了看得到的");
    s.stop().await;
}

async fn login_from(s: &Server, xff: Option<&str>, email: &str, pw: &str) -> (u16, Option<String>) {
    let mut r = http()
        .post(s.api("/auth/login"))
        .json(&json!({ "email": email, "password": pw }));
    if let Some(x) = xff {
        r = r.header("x-forwarded-for", x);
    }
    let r = r.send().await.unwrap();
    let st = r.status().as_u16();
    let tok = r
        .headers()
        .get("set-cookie")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        .and_then(|v| v.split_once('='))
        .map(|(_, t)| t.to_string());
    (st, tok)
}

async fn last_login_ip(s: &Server, tok: &str) -> Value {
    s.core.audit_flush().await;
    let (st, v) = json(
        http()
            .get(s.api(&format!(
                "/workspaces/{}/audit?action=auth.login&limit=1",
                s.ws_id()
            )))
            .bearer_auth(tok),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    v["items"][0]["ip"].clone()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn forwarded_for_only_from_trusted_proxies() {
    // 默认：谁都不信，客户端自己带的 X-Forwarded-For 不理
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::Local, fast_hub()).await;
    s.core
        .ensure_admin("owner@example.com", "owner-password")
        .await
        .unwrap();
    let (st, tok) = login_from(
        &s,
        Some("203.0.113.9"),
        "owner@example.com",
        "owner-password",
    )
    .await;
    assert_eq!(st, 200);
    assert_eq!(last_login_ip(&s, &tok.unwrap()).await, "127.0.0.1");
    // 登录失败限流也按对端算：换着写 X-Forwarded-For 绕不过去
    let mut limited = false;
    for i in 0..12 {
        let (st, _) = login_from(
            &s,
            Some(&format!("198.51.100.{i}")),
            "owner@example.com",
            "wrong-password",
        )
        .await;
        if st == 429 {
            limited = true;
            break;
        }
    }
    assert!(limited, "伪造 X-Forwarded-For 绕过了登录限流");
    s.stop().await;

    // 信 127.0.0.1（测试连过来的就是它）：取代理转来的客户端地址
    let dir = tempfile::tempdir().unwrap();
    let cfg = oad_server::ServerConfig {
        trusted_proxies: oad_server::client_ip::TrustedProxies::parse("127.0.0.1, ::1").unwrap(),
        ..Default::default()
    };
    let s = Server::start_with(dir.path(), AuthConfig::Local, fast_hub(), cfg).await;
    s.core
        .ensure_admin("owner@example.com", "owner-password")
        .await
        .unwrap();
    let (st, tok) = login_from(
        &s,
        Some("6.6.6.6, 203.0.113.9"),
        "owner@example.com",
        "owner-password",
    )
    .await;
    assert_eq!(st, 200);
    let tok = tok.unwrap();
    assert_eq!(
        last_login_ip(&s, &tok).await,
        "203.0.113.9",
        "取最右边不是代理的那个"
    );
    let (st, _) = login_from(
        &s,
        Some("2001:db8::7"),
        "owner@example.com",
        "owner-password",
    )
    .await;
    assert_eq!(st, 200);
    assert_eq!(last_login_ip(&s, &tok).await, "2001:db8::7");
    // 限流按客户端算：一个客户端被限了，另一个照常
    let mut limited = false;
    for _ in 0..12 {
        let (st, _) = login_from(
            &s,
            Some("203.0.113.50"),
            "owner@example.com",
            "wrong-password",
        )
        .await;
        if st == 429 {
            limited = true;
            break;
        }
    }
    assert!(limited);
    let (st, _) = login_from(
        &s,
        Some("203.0.113.51"),
        "owner@example.com",
        "owner-password",
    )
    .await;
    assert_eq!(st, 200, "别的客户端被一起限了");
    s.stop().await;
}
