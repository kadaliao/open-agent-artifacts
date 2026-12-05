//! 作品（M2，docs/m2-contract.md）：db（报名表：规则、查询、翻页、冲突、限额、按读规则过滤的事件、agent 读写、公开链接只读）、
//! room（presence、broadcast、限流、满员）、databases 声明防越权、页面请求交给 agent、sample（假的模型服务）。
//! 设了 OAD_TEST_POSTGRES_URL 时跑在 Postgres 上。
mod common;
use common::*;
use futures_util::{SinkExt, StreamExt};
use oad_core::artifacts::Limits;
use oad_core::sample::SampleConfig;
use oad_core::{AuthConfig, NewPage, Placement};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio_tungstenite::tungstenite::Message as WsMsg;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;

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

fn html(title: &str) -> String {
    format!(
        "<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"><title>{title}</title></head><body><p>{title}</p></body></html>\n"
    )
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

async fn create(r: reqwest::RequestBuilder, title: &str, caps: Value) -> String {
    let (st, v) = json(r.json(&json!({
        "title": title,
        "files": [{ "path": "index.html", "content": html(title) }],
        "capabilities": caps
    })))
    .await;
    assert_eq!(st, 201, "{v}");
    v["id"].as_str().unwrap().to_string()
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
                o.lock().unwrap().extend(sse_block(&block));
            }
        }
    });
    out
}

fn sse_block(block: &str) -> Option<(String, Value)> {
    let (mut ev, mut data) = (None, String::new());
    for line in block.lines() {
        if let Some(e) = line.strip_prefix("event:") {
            ev = Some(e.trim().to_string());
        } else if let Some(d) = line.strip_prefix("data:") {
            data.push_str(d.trim());
        }
    }
    ev.map(|e| (e, serde_json::from_str(&data).unwrap_or(Value::Null)))
}

/// 整个 SSE 响应（读到结束）。
fn sse_all(text: &str) -> Vec<(String, Value)> {
    text.split("\n\n").filter_map(sse_block).collect()
}

/// 收到的 artifact.db 事件：(集合, 行 id)。
fn db_events(evs: &Arc<Mutex<Vec<(String, Value)>>>) -> Vec<(String, String)> {
    evs.lock()
        .unwrap()
        .iter()
        .filter(|(n, _)| n == "artifact.db")
        .map(|(_, d)| {
            (
                d["collection"].as_str().unwrap().to_string(),
                d["id"].as_str().unwrap().to_string(),
            )
        })
        .collect()
}

fn ids_of(list: &Value) -> Vec<String> {
    list["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["id"].as_str().unwrap().to_string())
        .collect()
}

/// 1. 报名表：三个人各报一行，只能改、删自己的；own 读规则只看到自己的（编辑者看到全部）；editors、none 规则；
/// 没声明的集合；row_exists、rev_conflict；where / order / 翻页；事件按读规则过滤；agent 用 artifact_db 读到三行、不受规则限制。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn signup_sheet() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    // alice owner，bob editor，carol、dave viewer
    let ids = users(&s, &c, &["alice", "bob", "carol", "dave"]).await;
    set_role(&s, &c, "alice", &ids[2], "viewer").await;
    set_role(&s, &c, "alice", &ids[3], "viewer").await;
    let (_, token, _) = make_agent(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/agents"))), "alice"),
        "统计助手",
        "write",
        None,
    )
    .await;

    // 声明：规则不认识 400
    let (st, e) = json(
        as_user(
            c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
            "alice",
        )
        .json(&json!({
            "files": [{ "path": "index.html", "content": html("x") }],
            "capabilities": { "db": { "collections": { "a": { "read": "everyone" } } } }
        })),
    )
    .await;
    assert_eq!(st, 400, "{e}");
    let id = create(
        as_user(
            c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
            "alice",
        ),
        "报名表",
        json!({ "db": { "collections": {
            "signups": { "read": "all", "write": "own" },
            "feedback": { "read": "own", "write": "own" },
            "config": { "write": "editors" },
            "secret": { "read": "none", "write": "none" }
        } } }),
    )
    .await;
    let (_, a) = json(as_user(c.get(s.api(&format!("/artifacts/{id}"))), "carol")).await;
    assert_eq!(
        a["capabilities"]["db"]["collections"]["config"],
        json!({ "read": "all", "write": "editors" }),
        "没写的规则补成默认"
    );
    let db = |p: &str| s.api(&format!("/artifacts/{id}/db/{p}"));

    // 事件：carol（viewer）、bob（editor）、agent 各开一条
    let events = |r: reqwest::RequestBuilder| async move { collect_sse(r.send().await.unwrap()) };
    let ev_url = s.api(&format!("/workspaces/{ws}/events"));
    let ev_carol = events(as_user(c.get(&ev_url), "carol")).await;
    let ev_bob = events(as_user(c.get(&ev_url), "bob")).await;
    let ev_agent = events(c.get(&ev_url).bearer_auth(&token)).await;
    tokio::time::sleep(Duration::from_millis(100)).await;

    // 三个人各报一行
    let mut rows = Vec::new();
    for (u, n) in [("carol", 1), ("dave", 2), ("bob", 3)] {
        let (st, r) =
            json(as_user(c.post(db("signups")), u).json(&json!({ "data": { "name": u, "n": n } })))
                .await;
        assert_eq!(st, 201, "{r}");
        assert_eq!(r["rev"], 1);
        assert_eq!(r["collection"], "signups");
        assert_eq!(r["created_by"]["name"], u);
        assert_eq!(r["id"].as_str().unwrap().len(), 12);
        rows.push(r["id"].as_str().unwrap().to_string());
    }
    let (carol_row, dave_row) = (rows[0].clone(), rows[1].clone());
    // 只能改、删自己的（编辑者也不能改别人的）
    for (u, r) in [("carol", &dave_row), ("bob", &carol_row)] {
        let (st, e) = json(
            as_user(c.patch(db(&format!("signups/{r}"))), u).json(&json!({ "data": { "n": 9 } })),
        )
        .await;
        assert_eq!(st, 403, "{e}");
        assert_eq!(e["error"]["code"], "forbidden");
    }
    let (st, _) = json(as_user(
        c.delete(db(&format!("signups/{dave_row}"))),
        "carol",
    ))
    .await;
    assert_eq!(st, 403);
    let (st, _) = json(
        as_user(c.put(db(&format!("signups/{dave_row}"))), "carol")
            .json(&json!({ "data": { "x": 1 } })),
    )
    .await;
    assert_eq!(st, 403);
    // 浅合并：null 删字段
    let (st, r) = json(
        as_user(c.patch(db(&format!("signups/{carol_row}"))), "carol")
            .json(&json!({ "data": { "name": null, "team": "A" }, "if_rev": 1 })),
    )
    .await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["data"], json!({ "n": 1, "team": "A" }));
    assert_eq!(r["rev"], 2);
    // rev 对不上：rev_conflict，带现在那一行
    let (st, e) = json(
        as_user(c.patch(db(&format!("signups/{carol_row}"))), "carol")
            .json(&json!({ "data": { "n": 5 }, "if_rev": 1 })),
    )
    .await;
    assert_eq!(st, 409, "{e}");
    assert_eq!(e["error"]["code"], "rev_conflict");
    assert_eq!(e["error"]["current"]["rev"], 2);
    // 给了已有的 id：row_exists
    let (st, e) = json(
        as_user(c.post(db("signups")), "carol")
            .json(&json!({ "id": carol_row, "data": { "n": 7 } })),
    )
    .await;
    assert_eq!(st, 409, "{e}");
    assert_eq!(e["error"]["code"], "row_exists");
    assert_eq!(e["error"]["current"]["data"]["team"], "A");
    // 自己定的 id、PUT 不存在就建
    let (st, r) = json(
        as_user(c.put(db("signups/carol-extra")), "carol").json(&json!({ "data": { "n": 4 } })),
    )
    .await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["rev"], 1);
    let (st, _) = json(as_user(c.delete(db("signups/carol-extra")), "carol")).await;
    assert_eq!(st, 204);
    let (st, _) = json(as_user(c.get(db("signups/carol-extra")), "carol")).await;
    assert_eq!(st, 404);
    let (st, _) =
        json(as_user(c.post(db("signups")), "carol").json(&json!({ "id": "不行", "data": {} })))
            .await;
    assert_eq!(st, 400);
    let (st, _) =
        json(as_user(c.post(db("signups")), "carol").json(&json!({ "data": [1, 2] }))).await;
    assert_eq!(st, 400);

    // 读：all 都能看到三行；$by: me；按字段倒序；翻页
    let (st, l) = json(as_user(c.get(db("signups")), "dave")).await;
    assert_eq!(st, 200, "{l}");
    assert_eq!(ids_of(&l), rows);
    assert!(l["cursor"].is_null());
    let (_, l) =
        json(as_user(c.get(db("signups")), "dave").query(&[("where", r#"{"$by":"me"}"#)])).await;
    assert_eq!(ids_of(&l), std::slice::from_ref(&dave_row));
    let (_, l) =
        json(as_user(c.get(db("signups")), "dave").query(&[("where", r#"{"team":"A"}"#)])).await;
    assert_eq!(ids_of(&l), std::slice::from_ref(&carol_row));
    let (_, l) = json(as_user(c.get(db("signups")), "dave").query(&[("order", "-n")])).await;
    assert_eq!(
        ids_of(&l),
        [rows[2].clone(), rows[1].clone(), rows[0].clone()]
    );
    let (_, p1) =
        json(as_user(c.get(db("signups")), "dave").query(&[("order", "-n"), ("limit", "2")])).await;
    assert_eq!(ids_of(&p1), [rows[2].clone(), rows[1].clone()]);
    let cur = p1["cursor"].as_str().unwrap().to_string();
    let (_, p2) = json(as_user(c.get(db("signups")), "dave").query(&[
        ("order", "-n"),
        ("limit", "2"),
        ("cursor", &cur),
    ]))
    .await;
    assert_eq!(ids_of(&p2), [rows[0].clone()]);
    assert!(p2["cursor"].is_null());
    let (_, p1) = json(as_user(c.get(db("signups")), "dave").query(&[("limit", "1")])).await;
    let cur = p1["cursor"].as_str().unwrap().to_string();
    let (_, p2) =
        json(as_user(c.get(db("signups")), "dave").query(&[("limit", "5"), ("cursor", &cur)]))
            .await;
    assert_eq!(ids_of(&p2), [rows[1].clone(), rows[2].clone()]);
    let (st, _) = json(as_user(c.get(db("signups")), "dave").query(&[("cursor", "乱写")])).await;
    assert_eq!(st, 400);
    let (st, _) = json(as_user(c.get(db("signups")), "dave").query(&[("where", "[1")])).await;
    assert_eq!(st, 400);

    // own 读规则：只看到自己的，编辑者看到全部
    let mut fb = Vec::new();
    for u in ["carol", "dave"] {
        let (st, r) = json(
            as_user(c.post(db("feedback")), u)
                .json(&json!({ "data": { "text": format!("{u} 的意见") } })),
        )
        .await;
        assert_eq!(st, 201, "{r}");
        fb.push(r["id"].as_str().unwrap().to_string());
    }
    let (_, l) = json(as_user(c.get(db("feedback")), "carol")).await;
    assert_eq!(ids_of(&l), [fb[0].clone()]);
    let (_, l) = json(as_user(c.get(db("feedback")), "bob")).await;
    assert_eq!(ids_of(&l), fb);
    let (st, _) = json(as_user(c.get(db(&format!("feedback/{}", fb[1]))), "carol")).await;
    assert_eq!(st, 403);
    let (st, _) = json(as_user(c.get(db(&format!("feedback/{}", fb[1]))), "bob")).await;
    assert_eq!(st, 200);

    // editors 写规则；none 规则；没声明的集合
    let (st, _) =
        json(as_user(c.post(db("config")), "carol").json(&json!({ "data": { "open": true } })))
            .await;
    assert_eq!(st, 403);
    let (st, _) =
        json(as_user(c.post(db("config")), "bob").json(&json!({ "data": { "open": true } }))).await;
    assert_eq!(st, 201);
    let (st, _) = json(as_user(c.get(db("secret")), "alice")).await;
    assert_eq!(st, 403);
    let (st, e) = json(as_user(c.get(db("other")), "alice")).await;
    assert_eq!(st, 403, "{e}");
    assert_eq!(e["error"]["code"], "capability_not_declared");
    assert_eq!(e["error"]["capability"], "db:other");
    let (st, _) = json(as_user(c.get(db("bad name")), "alice")).await;
    assert_eq!(st, 400);

    // agent：不受规则限制，读到三行；能写 none 的集合、没声明的集合
    let m = mcp_client(&s, &token).await.unwrap();
    let (t, err) = call(
        &m,
        "artifact_db",
        json!({ "artifact_id": id, "action": "list", "collection": "signups" }),
    )
    .await;
    assert!(!err, "{t}");
    for r in &rows {
        assert!(t.contains(r.as_str()), "{t}");
    }
    assert!(t.contains("3"), "{t}");
    let (t, err) = call(
        &m,
        "artifact_db",
        json!({ "artifact_id": id, "action": "insert", "collection": "secret", "id": "k1", "data": { "v": 1 } }),
    )
    .await;
    assert!(!err, "{t}");
    let (t, err) = call(
        &m,
        "artifact_db",
        json!({ "artifact_id": id, "action": "update", "collection": "signups", "id": dave_row, "data": { "checked": true } }),
    )
    .await;
    assert!(!err, "{t}");
    let (t, err) = call(
        &m,
        "artifact_db",
        json!({ "artifact_id": id, "action": "get", "collection": "signups", "id": dave_row }),
    )
    .await;
    assert!(!err && t.contains("\"checked\":true"), "{t}");
    let (t, err) = call(
        &m,
        "artifact_db",
        json!({ "artifact_id": id, "action": "insert", "collection": "signups", "id": carol_row, "data": {} }),
    )
    .await;
    assert!(err && t.contains("\"team\":\"A\""), "冲突带现在的数据：{t}");
    let (t, err) = call(
        &m,
        "artifact_db",
        json!({ "artifact_id": id, "action": "list", "collection": "feedback", "where": { "text": "dave 的意见" } }),
    )
    .await;
    assert!(!err && t.contains(&fb[1]) && !t.contains(&fb[0]), "{t}");

    // 事件：signups 大家都收；feedback（own）carol 只收自己的，bob（编辑者）都收；secret（none）只有 agent
    let (st, _) =
        json(as_user(c.post(db("signups")), "alice").json(&json!({ "id": "marker", "data": {} })))
            .await;
    assert_eq!(st, 201);
    for (who, evs) in [("carol", &ev_carol), ("bob", &ev_bob), ("agent", &ev_agent)] {
        eventually(&format!("{who} 收到 marker"), async || {
            db_events(evs).contains(&("signups".into(), "marker".into()))
        })
        .await;
    }
    let has = |evs: &Arc<Mutex<Vec<(String, Value)>>>, col: &str, row: &str| {
        db_events(evs).contains(&(col.to_string(), row.to_string()))
    };
    assert!(has(&ev_carol, "signups", &dave_row));
    assert!(has(&ev_carol, "feedback", &fb[0]));
    assert!(
        !has(&ev_carol, "feedback", &fb[1]),
        "carol 不该收到 dave 的意见"
    );
    assert!(has(&ev_bob, "feedback", &fb[0]) && has(&ev_bob, "feedback", &fb[1]));
    assert!(!has(&ev_carol, "secret", "k1") && !has(&ev_bob, "secret", "k1"));
    assert!(has(&ev_agent, "secret", "k1") && has(&ev_agent, "feedback", &fb[1]));
    {
        let evs = ev_carol.lock().unwrap();
        let (_, d) = evs
            .iter()
            .find(|(n, d)| n == "artifact.db" && d["id"] == "marker")
            .unwrap();
        assert_eq!(d["page_id"], id.as_str());
        assert_eq!(d["rev"], 1);
        assert_eq!(d["by"]["name"], "alice");
        assert_eq!(d["row"]["id"], "marker", "小的行带整行");
    }
    let (st, _) = json(as_user(c.delete(db("signups/marker")), "alice")).await;
    assert_eq!(st, 204);
    eventually("删除事件", async || {
        ev_bob
            .lock()
            .unwrap()
            .iter()
            .any(|(n, d)| n == "artifact.db" && d["id"] == "marker" && d["deleted"] == true)
    })
    .await;
    s.stop().await;
}

/// 2. 限额（单行、合计、行数、集合数）和公开链接只读（只有 read: all 的集合，不给是谁写的）。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn db_limits_and_public_link() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::None, fast_hub()).await;
    let c = http();
    let ws = s.ws_id();
    let id = create(
        c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
        "公开报名",
        json!({ "db": { "collections": {
            "signups": { "read": "all", "write": "all" },
            "feedback": { "read": "own", "write": "own" },
            "c3": { "read": "all", "write": "all" }
        } }, "user": {} }),
    )
    .await;
    let db = |p: &str| s.api(&format!("/artifacts/{id}/db/{p}"));
    s.core.artifacts.set_limits(Limits {
        db_row_max: 100,
        db_max_rows: 3,
        db_max_collections: 2,
        db_max_bytes: 250,
        check_cache: Duration::ZERO,
        ..Limits::default()
    });
    let (st, e) = json(
        c.post(db("signups"))
            .json(&json!({ "data": { "s": "x".repeat(200) } })),
    )
    .await;
    assert_eq!(st, 413, "{e}");
    assert_eq!(e["error"]["code"], "too_large");
    let mut rows = Vec::new();
    for i in 0..2 {
        let (st, r) = json(
            c.post(db("signups"))
                .json(&json!({ "data": { "name": format!("第{i}个"), "pad": "x".repeat(40) } })),
        )
        .await;
        assert_eq!(st, 201, "{r}");
        rows.push(r["id"].as_str().unwrap().to_string());
    }
    let (st, _) = json(c.post(db("feedback")).json(&json!({ "data": { "t": 1 } }))).await;
    assert_eq!(st, 201);
    // 第三个集合
    let (st, e) = json(c.post(db("c3")).json(&json!({ "data": {} }))).await;
    assert_eq!(st, 409, "{e}");
    assert_eq!(e["error"]["code"], "limit_reached");
    // 第四行
    let (st, e) = json(c.post(db("signups")).json(&json!({ "data": {} }))).await;
    assert_eq!(st, 409, "{e}");
    assert_eq!(e["error"]["code"], "limit_reached");
    // 合计字节数：改大不行，改小可以
    let (st, e) = json(
        c.put(db(&format!("signups/{}", rows[0])))
            .json(&json!({ "data": { "pad": "x".repeat(95) } })),
    )
    .await;
    assert_eq!(st, 413, "{e}");
    let (st, _) = json(
        c.put(db(&format!("signups/{}", rows[0])))
            .json(&json!({ "data": { "name": "改短了" } })),
    )
    .await;
    assert_eq!(st, 200);
    // 删了让出位置
    let (st, _) = json(c.delete(db(&format!("signups/{}", rows[1])))).await;
    assert_eq!(st, 204);
    let (st, _) = json(
        c.post(db("signups"))
            .json(&json!({ "data": { "name": "补上" } })),
    )
    .await;
    assert_eq!(st, 201);
    s.core.artifacts.set_limits(Limits {
        check_cache: Duration::ZERO,
        ..Limits::default()
    });

    // 公开链接
    let (st, sh) = json(
        c.post(s.api(&format!("/pages/{id}/share")))
            .json(&json!({})),
    )
    .await;
    assert_eq!(st, 200, "{sh}");
    let token = sh["token"].as_str().unwrap().to_string();
    let anon = http();
    let page = anon
        .get(format!("http://{}/s/{token}", s.addr))
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
    let cfg = page.split("window.OAA_SHARE=").nth(1).unwrap();
    let cfg: Value = serde_json::from_str(&cfg[..cfg.find(";(function").unwrap()]).unwrap();
    assert_eq!(cfg["capabilities"], json!(["user", "db"]));
    let public = |p: &str| format!("http://{}/s/{token}/_/db/{p}", s.addr);
    let (st, l) = json(anon.get(public("signups")).query(&[("page", id.as_str())])).await;
    assert_eq!(st, 200, "{l}");
    assert_eq!(l["rows"].as_array().unwrap().len(), 2);
    assert!(l["rows"][0]["created_by"].is_null() && l["rows"][0]["updated_by"].is_null());
    let (st, l) = json(anon.get(public("signups")).query(&[("limit", "1")])).await;
    assert_eq!(st, 200, "{l}");
    assert!(l["cursor"].is_string());
    let (st, r) = json(anon.get(public(&format!("signups/{}", rows[0])))).await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["data"]["name"], "改短了");
    let (st, e) = json(anon.get(public("feedback"))).await;
    assert_eq!(st, 403, "{e}");
    let (st, e) = json(anon.get(public("nope"))).await;
    assert_eq!(st, 403, "{e}");
    assert_eq!(e["error"]["code"], "capability_not_declared");
    // 没有写的接口
    let r = anon
        .post(public("signups"))
        .json(&json!({ "data": {} }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 405);
    let r = anon
        .delete(public(&format!("signups/{}", rows[0])))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 405);
    // 撤销后读不到
    let r = c
        .delete(s.api(&format!("/pages/{id}/share")))
        .send()
        .await
        .unwrap();
    assert!(r.status().is_success());
    let (st, _) = json(anon.get(public("signups"))).await;
    assert_eq!(st, 404);
    s.stop().await;
}

type Ws =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn room(s: &Server, id: &str, user: &str) -> Ws {
    let mut req = format!("ws://{}/api/v1/artifacts/{id}/room", s.addr)
        .into_client_request()
        .unwrap();
    let h = req.headers_mut();
    h.insert("X-OAD-Secret", SECRET.parse().unwrap());
    h.insert("X-OAD-User-Id", user.parse().unwrap());
    h.insert("X-OAD-User-Name", user.parse().unwrap());
    tokio_tungstenite::connect_async(req).await.unwrap().0
}

/// 下一条满足条件的消息（别的跳过），5 秒等不到算失败。
async fn recv_until(ws: &mut Ws, what: &str, f: impl Fn(&Value) -> bool) -> Value {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            match ws.next().await {
                Some(Ok(WsMsg::Text(t))) => {
                    let v: Value = serde_json::from_str(t.as_str()).unwrap();
                    if f(&v) {
                        return v;
                    }
                }
                Some(Ok(_)) => {}
                other => panic!("连接断了（等 {what}）：{other:?}"),
            }
        }
    })
    .await
    .unwrap_or_else(|_| panic!("等不到 {what}"))
}

async fn send(ws: &mut Ws, v: Value) {
    ws.send(WsMsg::Text(v.to_string().into())).await.unwrap();
}

/// 3. room：没声明不让进；welcome、peers（含自己）、presence、broadcast（不发回自己）、太大、限流、断开后 peers 更新、满员。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn room_presence_and_broadcast() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    users(&s, &c, &["alice", "bob"]).await;
    let plain = create(
        as_user(
            c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
            "alice",
        ),
        "没声明",
        json!({}),
    )
    .await;
    let mut w = room(&s, &plain, "alice").await;
    let e = recv_until(&mut w, "error", |v| v["t"] == "error").await;
    assert_eq!(e["code"], "capability_not_declared");
    let mut w = room(&s, "nope", "alice").await;
    let e = recv_until(&mut w, "error", |v| v["t"] == "error").await;
    assert_eq!(e["code"], "not_found");

    let id = create(
        as_user(
            c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
            "alice",
        ),
        "白板",
        json!({ "room": {} }),
    )
    .await;
    let mut a = room(&s, &id, "alice").await;
    let wa = recv_until(&mut a, "welcome", |v| v["t"] == "welcome").await;
    let conn_a = wa["conn"].as_str().unwrap().to_string();
    assert_eq!(wa["person"]["name"], "alice");
    assert_eq!(wa["person"]["kind"], "user");
    let mut b = room(&s, &id, "bob").await;
    let wb = recv_until(&mut b, "welcome", |v| v["t"] == "welcome").await;
    let conn_b = wb["conn"].as_str().unwrap().to_string();
    assert_ne!(conn_a, conn_b);
    // 两边都看到两个人
    for (w, who) in [(&mut a, "alice"), (&mut b, "bob")] {
        recv_until(w, &format!("{who} 看到两个人"), |v| {
            v["t"] == "peers" && v["peers"].as_array().unwrap().len() == 2
        })
        .await;
    }
    // presence
    send(
        &mut b,
        json!({ "t": "presence", "data": { "x": 10, "y": 20 } }),
    )
    .await;
    let p = recv_until(&mut a, "bob 的光标", |v| {
        v["t"] == "peers"
            && v["peers"]
                .as_array()
                .unwrap()
                .iter()
                .any(|p| p["conn"] == conn_b.as_str() && p["data"]["x"] == 10)
    })
    .await;
    let bob = p["peers"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["conn"] == conn_b.as_str())
        .unwrap();
    assert_eq!(bob["person"]["name"], "bob");
    // broadcast：对方收到，自己不收
    send(
        &mut a,
        json!({ "t": "broadcast", "data": { "emoji": "👍" } }),
    )
    .await;
    let m = recv_until(&mut b, "广播", |v| v["t"] == "broadcast").await;
    assert_eq!(m["data"]["emoji"], "👍");
    assert_eq!(m["from"]["conn"], conn_a.as_str());
    assert_eq!(m["from"]["person"]["name"], "alice");
    // 太大
    send(&mut a, json!({ "t": "presence", "data": "x".repeat(5000) })).await;
    let e = recv_until(&mut a, "too_large", |v| v["t"] == "error").await;
    assert_eq!(e["code"], "too_large");
    send(
        &mut a,
        json!({ "t": "broadcast", "data": "x".repeat(17_000) }),
    )
    .await;
    let e = recv_until(&mut a, "too_large", |v| v["t"] == "error").await;
    assert_eq!(e["code"], "too_large");
    send(&mut a, json!({ "t": "nope" })).await;
    let e = recv_until(&mut a, "bad_request", |v| v["t"] == "error").await;
    assert_eq!(e["code"], "bad_request");
    // 每人每秒最多 30 条：超了回 rate_limited，多的丢掉
    for i in 0..40 {
        send(&mut a, json!({ "t": "broadcast", "data": { "i": i } })).await;
    }
    let e = recv_until(&mut a, "rate_limited", |v| v["t"] == "error").await;
    assert_eq!(e["code"], "rate_limited");
    // bob 断开：alice 只看到自己
    b.close(None).await.unwrap();
    recv_until(&mut a, "bob 走了", |v| {
        v["t"] == "peers" && v["peers"].as_array().unwrap().len() == 1
    })
    .await;

    // 满员：100 个连接后第 101 个收到 room_full
    let mut conns = Vec::new();
    for _ in 0..99 {
        conns.push(room(&s, &id, "bob").await);
    }
    let mut extra = room(&s, &id, "bob").await;
    let e = recv_until(&mut extra, "room_full", |v| v["t"] == "error").await;
    assert_eq!(e["code"], "room_full");
    drop(conns);
    s.stop().await;
}

/// 4. databases 声明防越权：库要存在、是库、在作品的工作区里，声明的人要能读（write: true 要能写）。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn databases_declaration() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "carol"]).await;
    let (st, d) = json(
        as_user(
            c.post(s.api(&format!("/workspaces/{ws}/databases"))),
            "alice",
        )
        .json(&json!({ "title": "任务库" })),
    )
    .await;
    assert_eq!(st, 201, "{d}");
    let db = d["page"]["id"].as_str().unwrap().to_string();
    let page = page_with_as(&s, &c, "alice", "普通页面").await;
    // 别的工作区的库
    let other = s.core.storage.create_workspace("别的").await.unwrap();
    let foreign = s
        .core
        .storage
        .create_page(NewPage {
            workspace_id: other.id.clone(),
            parent_id: None,
            place: Placement::Last,
            title: "别处的库".into(),
            icon: None,
            created_by: None,
            initial_state: oad_core::PageDoc::new(1).encode_state(),
            kind: "database".into(),
        })
        .await
        .unwrap();

    let id = create(
        as_user(
            c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
            "alice",
        ),
        "看板",
        json!({ "databases": { "ids": [db], "write": true } }),
    )
    .await;
    let (_, a) = json(as_user(c.get(s.api(&format!("/artifacts/{id}"))), "alice")).await;
    assert_eq!(
        a["capabilities"]["databases"],
        json!({ "ids": [db], "write": true })
    );
    let caps = s.api(&format!("/artifacts/{id}/capabilities"));
    for bad in [
        "nope-not-a-db".to_string(),
        page.clone(),
        foreign.id.clone(),
    ] {
        let (st, e) = json(
            as_user(c.put(&caps), "alice")
                .json(&json!({ "capabilities": { "databases": { "ids": [db, bad] } } })),
        )
        .await;
        assert_eq!(st, 400, "{bad}：{e}");
        assert_eq!(e["error"]["code"], "invalid_capabilities");
        assert_eq!(e["error"]["id"], bad.as_str());
    }
    // 发布新版本时一样检查
    let (st, e) = json(
        as_user(c.post(s.api(&format!("/artifacts/{id}/versions"))), "alice").json(&json!({
            "base_version": 1, "files": [], "capabilities": { "databases": { "ids": [foreign.id] } }
        })),
    )
    .await;
    assert_eq!(st, 400, "{e}");
    assert_eq!(e["error"]["code"], "invalid_capabilities");
    // 建作品时也是
    let (st, e) = json(
        as_user(
            c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
            "alice",
        )
        .json(&json!({
            "files": [{ "path": "index.html", "content": html("x") }],
            "capabilities": { "databases": { "ids": [foreign.id] } }
        })),
    )
    .await;
    assert_eq!(st, 400, "{e}");
    // 格式不对
    let (st, _) = json(
        as_user(c.put(&caps), "alice")
            .json(&json!({ "capabilities": { "databases": { "ids": "x" } } })),
    )
    .await;
    assert_eq!(st, 400);
    // 库进了回收站
    let r = as_user(c.delete(s.api(&format!("/pages/{db}"))), "alice")
        .send()
        .await
        .unwrap();
    assert!(r.status().is_success());
    let (st, e) = json(
        as_user(c.put(&caps), "alice")
            .json(&json!({ "capabilities": { "databases": { "ids": [db] } } })),
    )
    .await;
    assert_eq!(st, 400, "{e}");
    // 只读的人本来就不能改声明
    set_role(&s, &c, "alice", &ids[1], "viewer").await;
    let (st, _) =
        json(as_user(c.put(&caps), "carol").json(&json!({ "capabilities": { "databases": {} } })))
            .await;
    assert_eq!(st, 403);
    s.stop().await;
}

async fn page_with_as(s: &Server, c: &reqwest::Client, user: &str, title: &str) -> String {
    let (st, p) = json(
        as_user(
            c.post(s.api(&format!("/workspaces/{}/pages", s.ws_id()))),
            user,
        )
        .json(&json!({ "title": title })),
    )
    .await;
    assert_eq!(st, 201, "{p}");
    p["id"].as_str().unwrap().to_string()
}

async fn agent_notes(s: &Server, c: &reqwest::Client, token: &str) -> Vec<Value> {
    let (st, v) = json(c.get(s.api("/agent/notifications")).bearer_auth(token)).await;
    assert_eq!(st, 200, "{v}");
    v["notifications"].as_array().unwrap().clone()
}

/// 5. 页面请求：评论锚点 kind = request；网页会话要求声明了 agent；只通知目标 agent（不按评论的规则、不发提及）；
/// agent 回复并标成已解决；找不到目标 409 no_agent；声明里指定名字；ArtifactView.agent。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn page_request_to_agent() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob"]).await;
    let agents = s.api(&format!("/workspaces/{ws}/agents"));
    let (claude, claude_tok, _) =
        make_agent(as_user(c.post(&agents), "alice"), "Claude", "write", None).await;
    let (helper, helper_tok, _) =
        make_agent(as_user(c.post(&agents), "alice"), "Helper", "write", None).await;
    let m = mcp_client(&s, &claude_tok).await.unwrap();
    let (t, err) = call(
        &m,
        "publish_artifact",
        json!({ "title": "标题页", "files": [{ "path": "index.html", "content": html("标题页") }], "capabilities": { "agent": {} } }),
    )
    .await;
    assert!(!err, "{t}");
    let id = field(&t, "artifact_id");
    let (_, a) = json(as_user(c.get(s.api(&format!("/artifacts/{id}"))), "bob")).await;
    assert_eq!(a["agent"]["id"], claude.as_str());
    assert_eq!(a["agent"]["kind"], "agent");
    assert_eq!(a["agent"]["name"], "Claude");
    assert_eq!(a["features"]["sample"], false);

    // 请求里还 @ 了 Helper 和 alice：都不通知
    let body = format!(
        "把标题改成蓝色 @[Helper](agent:{helper}) @[alice](user:{})",
        ids[0]
    );
    let (st, th) = json(
        as_user(c.post(s.api(&format!("/pages/{id}/comments"))), "bob").json(&json!({
            "body": body,
            "anchor": { "data": { "kind": "request", "data": { "color": "blue" } } }
        })),
    )
    .await;
    assert_eq!(st, 201, "{th}");
    let thread = th["id"].as_str().unwrap().to_string();
    let notes = agent_notes(&s, &c, &claude_tok).await;
    assert_eq!(notes.len(), 1, "{notes:?}");
    let n = &notes[0];
    assert_eq!(
        n["anchor"],
        json!({ "kind": "request", "data": { "color": "blue" } })
    );
    assert_eq!(n["artifact"]["id"], id.as_str());
    assert_eq!(n["thread_id"], thread.as_str());
    let prompt = n["prompt"].as_str().unwrap();
    for want in [
        "页面请求",
        "把标题改成蓝色",
        "\"color\":\"blue\"",
        &format!("artifact_id: {id}"),
        "v1",
        "resolve: true",
        &thread,
    ] {
        assert!(prompt.contains(want), "{want}：{prompt}");
    }
    assert!(agent_notes(&s, &c, &helper_tok).await.is_empty());
    let (_, mine) = json(as_user(c.get(s.api("/me/notifications")), "alice")).await;
    assert_eq!(
        mine["notifications"].as_array().map_or(0, Vec::len),
        0,
        "{mine}"
    );

    // agent 发新版本、回复、标成已解决
    let (t, err) = call(
        &m,
        "edit_artifact",
        json!({ "artifact_id": id, "base_version": 1, "edits": [{ "old_text": "<p>标题页</p>", "new_text": "<p style=\"color:blue\">标题页</p>" }] }),
    )
    .await;
    assert!(!err, "{t}");
    let (t, err) = call(
        &m,
        "comment",
        json!({ "thread_id": thread, "body": "改好了，见 v2", "resolve": true }),
    )
    .await;
    assert!(!err, "{t}");
    let (_, list) = json(as_user(
        c.get(s.api(&format!("/pages/{id}/comments?resolved=all"))),
        "bob",
    ))
    .await;
    let t0 = list["threads"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == thread.as_str())
        .unwrap_or_else(|| panic!("{list}"));
    assert_eq!(t0["anchor"]["data"]["kind"], "request");
    assert!(!t0["resolved_at"].is_null(), "{t0}");
    assert!(
        t0["comments"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["body"] == "改好了，见 v2" && c["author"]["kind"] == "agent"),
        "{t0}"
    );

    // 人建的作品：没有能接请求的 agent → 409 no_agent；声明里指定名字 → 交给 Helper
    let mine = create(
        as_user(
            c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
            "alice",
        ),
        "人做的",
        json!({ "agent": {} }),
    )
    .await;
    let (_, a) = json(as_user(
        c.get(s.api(&format!("/artifacts/{mine}"))),
        "alice",
    ))
    .await;
    assert!(a["agent"].is_null(), "{a}");
    let request = json!({ "body": "帮我看看", "anchor": { "data": { "kind": "request" } } });
    let (st, e) =
        json(as_user(c.post(s.api(&format!("/pages/{mine}/comments"))), "bob").json(&request))
            .await;
    assert_eq!(st, 409, "{e}");
    assert_eq!(e["error"]["code"], "no_agent");
    let (st, v) = json(
        as_user(
            c.put(s.api(&format!("/artifacts/{mine}/capabilities"))),
            "alice",
        )
        .json(&json!({ "capabilities": { "agent": { "name": "helper" } } })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["agent"]["id"], helper.as_str());
    let (st, _) =
        json(as_user(c.post(s.api(&format!("/pages/{mine}/comments"))), "bob").json(&request))
            .await;
    assert_eq!(st, 201);
    let notes = agent_notes(&s, &c, &helper_tok).await;
    assert_eq!(notes.len(), 1, "{notes:?}");
    assert_eq!(notes[0]["artifact"]["id"], mine.as_str());
    // 没声明 agent：网页会话 403；普通评论照旧
    let (st, _) = json(
        as_user(
            c.put(s.api(&format!("/artifacts/{mine}/capabilities"))),
            "alice",
        )
        .json(&json!({ "capabilities": {} })),
    )
    .await;
    assert_eq!(st, 200);
    let (st, e) =
        json(as_user(c.post(s.api(&format!("/pages/{mine}/comments"))), "bob").json(&request))
            .await;
    assert_eq!(st, 403, "{e}");
    assert_eq!(e["error"]["code"], "capability_not_declared");
    assert_eq!(e["error"]["capability"], "agent");
    let (st, _) = json(
        as_user(c.post(s.api(&format!("/pages/{mine}/comments"))), "bob")
            .json(&json!({ "body": "普通评论" })),
    )
    .await;
    assert_eq!(st, 201);
    s.stop().await;
}

/// 假服务收到的请求：(Authorization 头, 请求体)。
type Seen = Arc<Mutex<Vec<(Option<String>, Value)>>>;

/// 假的 OpenAI 兼容服务：记下收到的请求；`fail` 为 true 时回 500（正文里故意带上 key，看服务器会不会传出去）。
#[derive(Clone, Default)]
struct FakeLlm {
    seen: Seen,
    fail: Arc<std::sync::atomic::AtomicBool>,
}

const FAKE_KEY: &str = "sk-test-fake-key-0123456789";

async fn fake_llm() -> (String, FakeLlm) {
    use axum::extract::State;
    use axum::http::HeaderMap;
    use axum::response::IntoResponse;
    let st = FakeLlm::default();
    async fn chat(
        State(st): State<FakeLlm>,
        h: HeaderMap,
        axum::Json(body): axum::Json<Value>,
    ) -> axum::response::Response {
        let auth = h
            .get("authorization")
            .map(|v| v.to_str().unwrap().to_string());
        st.seen.lock().unwrap().push((auth, body.clone()));
        if st.fail.load(std::sync::atomic::Ordering::SeqCst) {
            return (
                axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                format!("upstream exploded, key was {FAKE_KEY}"),
            )
                .into_response();
        }
        if body["stream"] == true {
            let mut out = String::new();
            out.push_str("data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\n");
            for piece in ["你好", "，", "世界"] {
                out.push_str(&format!(
                    "data: {}\n\n",
                    json!({ "choices": [{ "delta": { "content": piece } }] })
                ));
            }
            out.push_str("data: [DONE]\n\n");
            return ([("content-type", "text/event-stream")], out).into_response();
        }
        axum::Json(json!({
            "choices": [{ "message": { "role": "assistant", "content": "一段话" } }]
        }))
        .into_response()
    }
    let app = axum::Router::new()
        .route("/v1/chat/completions", axum::routing::post(chat))
        .with_state(st.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    (format!("http://{addr}/v1"), st)
}

/// 6. sample：没配置 503、features.sample；没声明 403；一次给全文、流式；key 只在请求头里；次数限制 429；
/// 上游出错 502，响应里没有 key 和上游的原文。只连测试里起的假服务。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn sample_proxy() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    users(&s, &c, &["alice", "bob"]).await;
    let id = create(
        as_user(
            c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
            "alice",
        ),
        "写诗",
        json!({ "sample": {} }),
    )
    .await;
    let plain = create(
        as_user(
            c.post(s.api(&format!("/workspaces/{ws}/artifacts"))),
            "alice",
        ),
        "没声明",
        json!({}),
    )
    .await;
    let url = |a: &str| s.api(&format!("/artifacts/{a}/sample"));
    let ask = json!({ "prompt": "写一句", "system": "简短" });

    // 没配置
    let (_, a) = json(as_user(c.get(s.api(&format!("/artifacts/{id}"))), "bob")).await;
    assert_eq!(a["features"]["sample"], false);
    let (st, e) = json(as_user(c.post(url(&id)), "bob").json(&ask)).await;
    assert_eq!(st, 503, "{e}");
    assert_eq!(e["error"]["code"], "not_configured");

    let (base, llm) = fake_llm().await;
    let cfg = |rate: u32| {
        let mut cfg = SampleConfig::new(&base, Some(FAKE_KEY.into()), "fake-model");
        cfg.max_tokens = 256;
        cfg.rate = rate;
        cfg
    };
    s.core.artifacts.sample.configure(Some(cfg(20)));
    let (_, a) = json(as_user(c.get(s.api(&format!("/artifacts/{id}"))), "bob")).await;
    assert_eq!(a["features"]["sample"], true);
    // 没声明
    let (st, e) = json(as_user(c.post(url(&plain)), "bob").json(&ask)).await;
    assert_eq!(st, 403, "{e}");
    assert_eq!(e["error"]["capability"], "sample");
    // 参数不对
    let (st, _) = json(as_user(c.post(url(&id)), "bob").json(&json!({}))).await;
    assert_eq!(st, 400);

    // 一次给全文
    let (st, v) = json(as_user(c.post(url(&id)), "bob").json(&json!({
        "messages": [{ "role": "user", "content": "上一句" }, { "role": "assistant", "content": "好" }],
        "prompt": "再来",
        "system": "简短",
        "max_tokens": 9999
    })))
    .await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v, json!({ "text": "一段话" }));
    {
        let seen = llm.seen.lock().unwrap();
        let (auth, body) = seen.last().unwrap();
        assert_eq!(auth.as_deref(), Some(format!("Bearer {FAKE_KEY}").as_str()));
        assert_eq!(body["model"], "fake-model");
        assert_eq!(body["max_tokens"], 256, "不超过服务器配置的");
        assert_eq!(body["stream"], false);
        let roles: Vec<&str> = body["messages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["role"].as_str().unwrap())
            .collect();
        assert_eq!(roles, ["system", "user", "assistant", "user"]);
    }

    // 流式
    let res = as_user(c.post(url(&id)), "bob")
        .json(&json!({ "prompt": "写一句", "stream": true }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status().as_u16(), 200);
    assert!(
        res.headers()["content-type"]
            .to_str()
            .unwrap()
            .starts_with("text/event-stream")
    );
    let evs = sse_all(&res.text().await.unwrap());
    let deltas: Vec<&str> = evs
        .iter()
        .filter(|(n, _)| n == "delta")
        .map(|(_, d)| d["text"].as_str().unwrap())
        .collect();
    assert_eq!(deltas, ["你好", "，", "世界"]);
    let done = evs.iter().find(|(n, _)| n == "done").unwrap();
    assert_eq!(done.1["text"], "你好，世界");
    assert_eq!(llm.seen.lock().unwrap().last().unwrap().1["stream"], true);

    // 上游出错：502，响应里没有 key、没有上游的原文
    llm.fail.store(true, std::sync::atomic::Ordering::SeqCst);
    for stream in [false, true] {
        let res = as_user(c.post(url(&id)), "bob")
            .json(&json!({ "prompt": "写一句", "stream": stream }))
            .send()
            .await
            .unwrap();
        assert_eq!(res.status().as_u16(), 502);
        let text = res.text().await.unwrap();
        assert!(text.contains("upstream_error"), "{text}");
        assert!(
            !text.contains(FAKE_KEY) && !text.contains("exploded"),
            "{text}"
        );
    }
    llm.fail.store(false, std::sync::atomic::Ordering::SeqCst);

    // 每人每分钟的次数
    s.core.artifacts.sample.configure(Some(cfg(2)));
    for _ in 0..2 {
        let (st, _) = json(as_user(c.post(url(&id)), "alice").json(&ask)).await;
        assert_eq!(st, 200);
    }
    let (st, e) = json(as_user(c.post(url(&id)), "alice").json(&ask)).await;
    assert_eq!(st, 429, "{e}");
    assert_eq!(e["error"]["code"], "rate_limited");
    let (st, _) = json(as_user(c.post(url(&id)), "bob").json(&ask)).await;
    assert_eq!(st, 200, "别人不受影响");

    // 连不上：502
    let mut down = SampleConfig::new("http://127.0.0.1:9/v1", Some(FAKE_KEY.into()), "m");
    down.timeout = Duration::from_secs(5);
    s.core.artifacts.sample.configure(Some(down));
    let res = as_user(c.post(url(&id)), "bob")
        .json(&ask)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status().as_u16(), 502);
    let text = res.text().await.unwrap();
    assert!(
        text.contains("upstream_error") && !text.contains(FAKE_KEY),
        "{text}"
    );
    s.stop().await;
}
