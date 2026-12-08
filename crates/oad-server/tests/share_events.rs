//! 公开链接的实时更新和限流（0.6）：
//! - `GET /s/{token}/_/events?page=`（SSE）只说分享范围里、访客本来就能读到的东西变了：`version`、`state`（声明了
//!   state）、`db`（`read: all` 的集合）、`database`（声明了、又在分享范围里的库，访客看得到的样子变了）；
//!   别的作品、范围外的库、没声明的库、自己设了权限的库、不是 `read: all` 的集合、没声明 state 的作品、只改了
//!   访客看不到的列，都什么也不发；事件里没有值、没有是谁；
//! - 分享撤了、根页面删了、作品挪出分享、访问设置变了：流马上结束；再连 404；
//! - 每个 IP、整个服务器同时开的流有上限（429 + Retry-After）；流只在连上时算一次限流；
//! - 读作品自己的文件（只读的 content，最新版）：`GET /s/{token}/_/content/{path}?page=`；
//! - `/s` 下的页面、接口都按 IP 限流；图片、文件单独一个桶（额度 4 倍），正常看几页图多的页面不会被限。
//!
//! 设了 OAD_TEST_POSTGRES_URL 时跑在 Postgres 上。
mod common;
use common::*;
use futures_util::StreamExt;
use oad_core::AuthConfig;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const SECRET: &str = "header-secret";

fn own(r: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
    r.header("X-OAD-Secret", SECRET)
        .header("X-OAD-User-Id", "alice")
        .header("X-OAD-User-Name", "alice")
}

async fn server(dir: &std::path::Path, cfg: oad_server::ServerConfig) -> Server {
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

/// 信 127.0.0.1 这个代理：测试用 X-Forwarded-For 装成不同的 IP。
fn proxied(cfg: oad_server::ServerConfig) -> oad_server::ServerConfig {
    oad_server::ServerConfig {
        trusted_proxies: oad_server::client_ip::TrustedProxies::parse("127.0.0.1").unwrap(),
        ..cfg
    }
}

/// 建好的东西：项目区（分享的根）下面有订单库、客户库（看板没声明）、工资库（自己设了访问权限）、
/// 看板（作品：state、db 两个集合、三个库、content）、别的作品、没声明 state 的作品；根上有外部库。
struct Fx {
    parent: String,
    orders: String,
    customers: String,
    salary: String,
    outside: String,
    dash: String,
    other: String,
    plain: String,
    me: String,
    order_rows: Vec<String>,
}

async fn fixture(s: &Server, c: &reqwest::Client) -> Fx {
    let ws = s.ws_id();
    let (st, me) = json(own(c.get(s.api("/me")))).await;
    assert_eq!(st, 200, "{me}");
    let me = format!("user:{}", me["user"]["id"].as_str().unwrap());
    let (st, p) = json(
        own(c.post(s.api(&format!("/workspaces/{ws}/pages")))).json(&json!({ "title": "项目区" })),
    )
    .await;
    assert_eq!(st, 201, "{p}");
    let parent = p["id"].as_str().unwrap().to_string();
    let mk = |title: &'static str, parent: Option<String>, props: Value| {
        let r = own(c.post(s.api(&format!("/workspaces/{ws}/databases"))))
            .json(&json!({ "title": title, "parent_id": parent, "schema": { "props": props } }));
        async move {
            let (st, v) = json(r).await;
            assert_eq!(st, 201, "{v}");
            v["page"]["id"].as_str().unwrap().to_string()
        }
    };
    let title = json!([{ "name": "名称", "type": "title" }]);
    let outside = mk("外部库", None, title.clone()).await;
    let customers = mk("客户", Some(parent.clone()), title.clone()).await;
    let salary = mk("工资", Some(parent.clone()), title.clone()).await;
    let orders = mk(
        "订单",
        Some(parent.clone()),
        json!([
            { "name": "名称", "type": "title" },
            { "name": "金额", "type": "number" },
            { "name": "负责人", "type": "person" }
        ]),
    )
    .await;
    let (st, v) = json(
        own(c.post(s.api(&format!("/databases/{orders}/rows"))))
            .json(&json!({ "rows": [{ "props": { "名称": "一号单", "金额": 30 } }, { "props": { "名称": "二号单", "金额": 70 } }] })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let order_rows = v["ids"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x.as_str().unwrap().to_string())
        .collect();
    let (st, v) = json(
        own(c.put(s.api(&format!("/pages/{salary}/access"))))
            .json(&json!({ "inherit": false, "general": "none", "grants": [] })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let art = |title: &'static str, caps: Value| {
        let r = own(c.post(s.api(&format!("/workspaces/{ws}/artifacts")))).json(&json!({
            "title": title,
            "parent_id": parent,
            "files": [{ "path": "index.html", "content": format!("<!DOCTYPE html><title>{title}</title>v1") }],
            "capabilities": caps
        }));
        async move {
            let (st, v) = json(r).await;
            assert_eq!(st, 201, "{v}");
            v["id"].as_str().unwrap().to_string()
        }
    };
    let dash = art(
        "看板",
        json!({
            "state": {},
            "db": { "collections": {
                "signups": { "read": "all", "write": "all" },
                "notes": { "read": "own", "write": "own" }
            } },
            "databases": { "ids": [orders, outside, salary] },
            "content": {}
        }),
    )
    .await;
    let other = art(
        "别的作品",
        json!({ "state": {}, "db": { "collections": { "signups": { "read": "all", "write": "all" } } } }),
    )
    .await;
    let plain = art(
        "没声明 state",
        json!({ "db": { "collections": { "notes": { "read": "own", "write": "own" } } } }),
    )
    .await;
    Fx {
        parent,
        orders,
        customers,
        salary,
        outside,
        dash,
        other,
        plain,
        me,
        order_rows,
    }
}

async fn share(s: &Server, c: &reqwest::Client, page: &str, children: bool) -> String {
    let (st, v) = json(
        own(c.post(s.api(&format!("/pages/{page}/share"))))
            .json(&json!({ "include_children": children })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    v["token"].as_str().unwrap().to_string()
}

type Seen = Arc<Mutex<Vec<(String, Value)>>>;

/// 连上事件流（`ip` 给了就装成那个 IP），返回状态码、响应头和收到的事件（流结束时记一个 `<end>`）。
async fn connect(
    s: &Server,
    token: &str,
    page: Option<&str>,
    ip: Option<&str>,
) -> (u16, reqwest::header::HeaderMap, Seen) {
    let mut r = http().get(format!("http://{}/s/{token}/_/events", s.addr));
    if let Some(p) = page {
        r = r.query(&[("page", p)]);
    }
    if let Some(ip) = ip {
        r = r.header("x-forwarded-for", ip);
    }
    let res = r.send().await.unwrap();
    let st = res.status().as_u16();
    let headers = res.headers().clone();
    let out: Seen = Default::default();
    if st != 200 {
        return (st, headers, out);
    }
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
        o.lock().unwrap().push(("<end>".into(), Value::Null));
    });
    (st, headers, out)
}

async fn open(s: &Server, token: &str, page: Option<&str>) -> Seen {
    let (st, h, ev) = connect(s, token, page, None).await;
    assert_eq!(st, 200);
    assert_eq!(h["content-type"], "text/event-stream");
    assert_eq!(h["cache-control"], "no-cache");
    ev
}

/// 等到收到第 n 个事件（最多 5 秒），返回全部。
async fn wait(ev: &Seen, n: usize) -> Vec<(String, Value)> {
    let end = Instant::now() + Duration::from_secs(5);
    loop {
        let got = ev.lock().unwrap().clone();
        if got.len() >= n {
            return got;
        }
        assert!(Instant::now() < end, "等不到第 {n} 个事件，只有：{got:?}");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

/// 等流结束，返回用了多久。
async fn ended(ev: &Seen) -> Duration {
    let t = Instant::now();
    loop {
        if ev.lock().unwrap().iter().any(|(e, _)| e == "<end>") {
            return t.elapsed();
        }
        assert!(
            t.elapsed() < Duration::from_secs(5),
            "流没结束：{:?}",
            ev.lock().unwrap()
        );
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

fn ev(name: &str, data: Value) -> (String, Value) {
    (name.to_string(), data)
}

async fn put_state(s: &Server, c: &reqwest::Client, art: &str, key: &str, v: Value) {
    let (st, r) = json(
        own(c.put(s.api(&format!("/artifacts/{art}/state/{key}")))).json(&json!({ "value": v })),
    )
    .await;
    assert_eq!(st, 200, "{r}");
}

async fn insert(s: &Server, c: &reqwest::Client, art: &str, col: &str, data: Value) -> String {
    let (st, r) = json(
        own(c.post(s.api(&format!("/artifacts/{art}/db/{col}")))).json(&json!({ "data": data })),
    )
    .await;
    assert_eq!(st, 201, "{r}");
    r["id"].as_str().unwrap().to_string()
}

async fn patch(s: &Server, c: &reqwest::Client, db: &str, row: &str, set: Value) {
    let (st, r) = json(
        own(c.patch(s.api(&format!("/databases/{db}/rows"))))
            .json(&json!({ "ops": [{ "row_id": row, "set": set }] })),
    )
    .await;
    assert_eq!(st, 200, "{r}");
}

async fn add_row(s: &Server, c: &reqwest::Client, db: &str, name: &str) {
    let (st, r) = json(
        own(c.post(s.api(&format!("/databases/{db}/rows"))))
            .json(&json!({ "rows": [{ "props": { "名称": name } }] })),
    )
    .await;
    assert_eq!(st, 201, "{r}");
}

async fn publish(s: &Server, c: &reqwest::Client, art: &str, base: i64, body: &str) {
    let (st, r) = json(
        own(c.post(s.api(&format!("/artifacts/{art}/versions")))).json(&json!({
            "base_version": base,
            "files": [{ "path": "index.html", "content": body }]
        })),
    )
    .await;
    assert_eq!(st, 201, "{r}");
}

/// 范围里的改动都有事件，只说哪个键、哪一行、哪个库、第几版；范围外的、看不到的一律没有。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn events_only_for_what_visitors_can_read() {
    let dir = tempfile::tempdir().unwrap();
    let s = server(dir.path(), Default::default()).await;
    let c = http();
    let f = fixture(&s, &c).await;
    let token = share(&s, &c, &f.parent, true).await;
    let es = open(&s, &token, Some(&f.dash)).await;
    // 连上先说现在是第几版
    assert_eq!(
        wait(&es, 1).await,
        vec![ev("version", json!({ "version": 1 }))]
    );

    // 状态：只有键
    put_state(&s, &c, &f.dash, "votes/u1", json!({ "pick": "pizza" })).await;
    assert_eq!(
        wait(&es, 2).await[1],
        ev("state", json!({ "key": "votes/u1" }))
    );
    // read: all 的集合：行和 rev；read: own 的集合：什么也没有
    insert(&s, &c, &f.dash, "notes", json!({ "secret": 1 })).await;
    let id = insert(&s, &c, &f.dash, "signups", json!({ "name": "小王" })).await;
    assert_eq!(
        wait(&es, 3).await[2],
        ev("db", json!({ "collection": "signups", "id": id, "rev": 1 }))
    );
    let (st, _) = json(own(
        c.delete(s.api(&format!("/artifacts/{}/db/signups/{id}", f.dash)))
    ))
    .await;
    assert_eq!(st, 204);
    assert_eq!(
        wait(&es, 4).await[3],
        ev(
            "db",
            json!({ "collection": "signups", "id": id, "deleted": true })
        )
    );
    // 库：看得到的列变了才说，只说哪个库
    patch(&s, &c, &f.orders, &f.order_rows[0], json!({ "金额": 31 })).await;
    assert_eq!(
        wait(&es, 5).await[4],
        ev("database", json!({ "id": f.orders }))
    );
    // 只改了访客看不到的列（人）：不说
    patch(
        &s,
        &c,
        &f.orders,
        &f.order_rows[1],
        json!({ "负责人": [f.me] }),
    )
    .await;
    // 声明了但在范围外的库、自己设了权限的库、没声明的库：不说
    add_row(&s, &c, &f.outside, "外").await;
    add_row(&s, &c, &f.salary, "工资").await;
    add_row(&s, &c, &f.customers, "客户").await;
    // 别的作品的状态、数据：不说
    put_state(&s, &c, &f.other, "votes/u1", json!(1)).await;
    insert(&s, &c, &f.other, "signups", json!({ "x": 1 })).await;
    // 新版本：版本号
    publish(&s, &c, &f.dash, 1, "<!DOCTYPE html>v2").await;
    let got = wait(&es, 6).await;
    // 等一会儿，看看还有没有别的（上面那些要是漏了，早就到了；库的摘要两次之间隔 250 毫秒）
    tokio::time::sleep(Duration::from_millis(600)).await;
    put_state(&s, &c, &f.dash, "end", json!(1)).await;
    let got2 = wait(&es, 7).await;
    assert_eq!(got2[..6], got[..6]);
    assert_eq!(
        got2,
        vec![
            ev("version", json!({ "version": 1 })),
            ev("state", json!({ "key": "votes/u1" })),
            ev("db", json!({ "collection": "signups", "id": id, "rev": 1 })),
            ev(
                "db",
                json!({ "collection": "signups", "id": id, "deleted": true })
            ),
            ev("database", json!({ "id": f.orders })),
            ev("version", json!({ "version": 2 })),
            ev("state", json!({ "key": "end" })),
        ]
    );
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(es.lock().unwrap().len(), 7, "{:?}", es.lock().unwrap());
    // 事件里说的，公开接口都读得到
    let r = http()
        .get(format!("http://{}/s/{token}/_/state", s.addr))
        .query(&[("page", f.dash.as_str()), ("prefix", "votes/")])
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);

    // 别的作品的流：看板的改动一样不说
    let es2 = open(&s, &token, Some(&f.other)).await;
    assert_eq!(
        wait(&es2, 1).await,
        vec![ev("version", json!({ "version": 1 }))]
    );
    put_state(&s, &c, &f.dash, "votes/u2", json!(1)).await;
    patch(&s, &c, &f.orders, &f.order_rows[0], json!({ "金额": 32 })).await;
    insert(&s, &c, &f.dash, "signups", json!({ "name": "小李" })).await;
    put_state(&s, &c, &f.other, "mine", json!(1)).await;
    assert_eq!(
        wait(&es2, 2).await,
        vec![
            ev("version", json!({ "version": 1 })),
            ev("state", json!({ "key": "mine" }))
        ]
    );
    s.stop().await;
}

/// 没声明 state 的作品（`/_/state` 读不到）：状态变了不说；read: own 的集合也不说；没有库。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn undeclared_state_is_silent() {
    let dir = tempfile::tempdir().unwrap();
    let s = server(dir.path(), Default::default()).await;
    let c = http();
    let f = fixture(&s, &c).await;
    let token = share(&s, &c, &f.parent, true).await;
    let r = http()
        .get(format!("http://{}/s/{token}/_/state", s.addr))
        .query(&[("page", f.plain.as_str())])
        .send()
        .await
        .unwrap();
    assert_ne!(r.status().as_u16(), 200, "公开接口本来就读不到");
    let es = open(&s, &token, Some(&f.plain)).await;
    wait(&es, 1).await;
    // 写也写不了（作品没声明 state）
    let (st, v) = json(
        own(c.put(s.api(&format!("/artifacts/{}/state/k", f.plain)))).json(&json!({ "value": 1 })),
    )
    .await;
    assert_eq!(st, 403, "{v}");
    insert(&s, &c, &f.plain, "notes", json!({ "x": 1 })).await;
    patch(&s, &c, &f.orders, &f.order_rows[0], json!({ "金额": 99 })).await;
    publish(&s, &c, &f.plain, 1, "<!DOCTYPE html>v2").await;
    assert_eq!(
        wait(&es, 2).await,
        vec![
            ev("version", json!({ "version": 1 })),
            ev("version", json!({ "version": 2 }))
        ]
    );
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(es.lock().unwrap().len(), 2, "{:?}", es.lock().unwrap());
    s.stop().await;
}

/// 分享撤了、根页面删了、作品挪出分享、作品自己设了访问权限：流马上结束（不用等每分钟的兜底），再连 404。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn streams_end_when_access_goes_away() {
    let dir = tempfile::tempdir().unwrap();
    let s = server(dir.path(), Default::default()).await;
    let c = http();
    let f = fixture(&s, &c).await;

    // 撤掉分享
    let token = share(&s, &c, &f.parent, true).await;
    let a = open(&s, &token, Some(&f.dash)).await;
    let b = open(&s, &token, Some(&f.other)).await;
    wait(&a, 1).await;
    wait(&b, 1).await;
    let (st, v) = json(own(c.delete(s.api(&format!("/pages/{}/share", f.parent))))).await;
    assert!(st == 200 || st == 204, "{st} {v}");
    let took = ended(&a).await;
    ended(&b).await;
    println!("撤掉分享后流结束用了 {took:?}");
    assert!(took < Duration::from_secs(2), "{took:?}");
    let (st, _, _) = connect(&s, &token, Some(&f.dash), None).await;
    assert_eq!(st, 404);

    // 作品挪出分享的范围
    let token = share(&s, &c, &f.parent, true).await;
    let a = open(&s, &token, Some(&f.other)).await;
    let keep = open(&s, &token, Some(&f.dash)).await;
    wait(&a, 1).await;
    wait(&keep, 1).await;
    let (st, v) = json(
        own(c.patch(s.api(&format!("/pages/{}", f.other)))).json(&json!({ "parent_id": null })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let took = ended(&a).await;
    println!("作品挪走后流结束用了 {took:?}");
    let (st, _, _) = connect(&s, &token, Some(&f.other), None).await;
    assert_eq!(st, 404);
    // 别的作品的流不受影响
    put_state(&s, &c, &f.dash, "still", json!(1)).await;
    assert_eq!(
        wait(&keep, 2).await[1],
        ev("state", json!({ "key": "still" }))
    );

    // 作品自己设了访问权限（不跟着上级公开了）
    let (st, v) = json(
        own(c.put(s.api(&format!("/pages/{}/access", f.dash))))
            .json(&json!({ "inherit": false, "general": "none", "grants": [] })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let took = ended(&keep).await;
    println!("作品设了访问权限后流结束用了 {took:?}");

    // 库挪出范围：流还在，以后这个库的改动不说了
    let (st, v) = json(
        own(c.put(s.api(&format!("/pages/{}/access", f.dash)))).json(&json!({ "inherit": true })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let es = open(&s, &token, Some(&f.dash)).await;
    wait(&es, 1).await;
    let (st, v) = json(
        own(c.patch(s.api(&format!("/pages/{}", f.orders)))).json(&json!({ "parent_id": null })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    tokio::time::sleep(Duration::from_millis(200)).await;
    patch(&s, &c, &f.orders, &f.order_rows[0], json!({ "金额": 1 })).await;
    put_state(&s, &c, &f.dash, "end", json!(1)).await;
    assert_eq!(
        wait(&es, 2).await,
        vec![
            ev("version", json!({ "version": 1 })),
            ev("state", json!({ "key": "end" }))
        ]
    );

    // 根页面删了（作品自己就是分享的根）
    let token = share(&s, &c, &f.plain, false).await;
    let a = open(&s, &token, None).await;
    wait(&a, 1).await;
    let (st, v) = json(own(c.delete(s.api(&format!("/pages/{}", f.plain))))).await;
    assert_eq!(st, 200, "{v}");
    let took = ended(&a).await;
    println!("根页面删了以后流结束用了 {took:?}");
    let (st, _, _) = connect(&s, &token, None, None).await;
    assert_eq!(st, 404);

    // 不是作品的页面：404
    let token = share(&s, &c, &f.parent, false).await;
    let (st, _, _) = connect(&s, &token, None, None).await;
    assert_eq!(st, 404);
    s.stop().await;
}

/// 每个 IP、整个服务器同时开的流有上限；撤了分享（流结束）名额还回来。流只在连上时算一次限流。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stream_caps_and_rate_limit() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = proxied(oad_server::ServerConfig {
        rate_limit: 40,
        public_streams_per_ip: 2,
        public_streams_max: 3,
        ..Default::default()
    });
    let s = server(dir.path(), cfg).await;
    let c = http();
    let f = fixture(&s, &c).await;
    let token = share(&s, &c, &f.parent, true).await;
    let page = Some(f.dash.as_str());
    let (st, h, a1) = connect(&s, &token, page, Some("203.0.113.1")).await;
    assert_eq!(st, 200);
    assert_eq!(h["ratelimit-remaining"], "39", "连上算一次");
    let (st, _, a2) = connect(&s, &token, page, Some("203.0.113.1")).await;
    assert_eq!(st, 200);
    // 同一个 IP 第三条：429
    let (st, h, _) = connect(&s, &token, page, Some("203.0.113.1")).await;
    assert_eq!(st, 429);
    assert_eq!(h["retry-after"], "30");
    // IPv6 同一个 /64 算一个
    let (st, _, b1) = connect(&s, &token, page, Some("2001:db8:1:2::1")).await;
    assert_eq!(st, 200);
    // 整个服务器满了（3 条）：别的 IP 也 429
    let (st, h, _) = connect(&s, &token, page, Some("198.51.100.7")).await;
    assert_eq!(st, 429);
    assert_eq!(h["retry-after"], "30");
    let (st, v) = json(
        http()
            .get(format!("http://{}/s/{token}/_/events", s.addr))
            .query(&[("page", f.dash.as_str())])
            .header("x-forwarded-for", "198.51.100.8"),
    )
    .await;
    assert_eq!(st, 429);
    assert_eq!(v["error"]["code"], "too_many_streams", "{v}");

    // 事件一直来，不算限流
    // （改的人 alice 自己也按 40 次算，别改太多）
    for i in 0..20 {
        put_state(&s, &c, &f.dash, &format!("k{i}"), json!(i)).await;
    }
    let got = wait(&a1, 21).await;
    assert_eq!(got.iter().filter(|(e, _)| e == "state").count(), 20);
    let r = http()
        .get(format!("http://{}/s/{token}/_/state", s.addr))
        .query(&[("page", f.dash.as_str())])
        .header("x-forwarded-for", "203.0.113.1")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);
    assert_eq!(
        r.headers()["ratelimit-remaining"],
        "36",
        "两条流、一次 429 各算一次，这是第四次"
    );

    // 撤了分享：流都结束，名额还回来
    let (st, _) = json(own(c.delete(s.api(&format!("/pages/{}/share", f.parent))))).await;
    assert!(st == 200 || st == 204);
    for e in [&a1, &a2, &b1] {
        ended(e).await;
    }
    let token = share(&s, &c, &f.parent, true).await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    for ip in ["203.0.113.1", "203.0.113.1", "198.51.100.7"] {
        let (st, _, _) = connect(&s, &token, page, Some(ip)).await;
        assert_eq!(st, 200, "{ip}");
    }
    s.stop().await;
}

/// 只读的 content：作品声明了 content 才有；读最新版作品自己的文件，纯文本给；作品页的配置里有 content。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn public_content_reads_latest_version() {
    let dir = tempfile::tempdir().unwrap();
    let s = server(dir.path(), Default::default()).await;
    let c = http();
    let f = fixture(&s, &c).await;
    let token = share(&s, &c, &f.parent, true).await;
    let get = |page: &str, path: &str| {
        http()
            .get(format!("http://{}/s/{token}/_/content/{path}", s.addr))
            .query(&[("page", page)])
            .send()
    };
    let r = get(&f.dash, "index.html").await.unwrap();
    assert_eq!(r.status().as_u16(), 200);
    assert_eq!(r.headers()["content-type"], "text/plain; charset=utf-8");
    assert_eq!(r.headers()["x-content-type-options"], "nosniff");
    assert_eq!(r.headers()["content-disposition"], "attachment");
    assert!(r.text().await.unwrap().ends_with("v1"));
    publish(&s, &c, &f.dash, 1, "<!DOCTYPE html>v2").await;
    let r = get(&f.dash, "index.html").await.unwrap();
    assert_eq!(r.text().await.unwrap(), "<!DOCTYPE html>v2");
    // 没有的文件、没声明 content 的作品、不在分享里的：404
    assert_eq!(
        get(&f.dash, "nope.json").await.unwrap().status().as_u16(),
        404
    );
    assert_eq!(
        get(&f.other, "index.html").await.unwrap().status().as_u16(),
        404
    );
    let elsewhere = share(&s, &c, &f.plain, false).await;
    let r = http()
        .get(format!(
            "http://{}/s/{elsewhere}/_/content/index.html",
            s.addr
        ))
        .query(&[("page", f.dash.as_str())])
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 404);

    // 作品页：能力里有 content（不是类型作品：没有主内容文件），标题栏有新版本的提示，连事件流
    let page = http()
        .get(format!("http://{}/s/{token}/{}", s.addr, f.dash))
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
    let cfg = page.split("window.OAA_SHARE=").nth(1).unwrap();
    let cfg: Value = serde_json::from_str(&cfg[..cfg.find(";(function").unwrap()]).unwrap();
    assert!(
        cfg["capabilities"]
            .as_array()
            .unwrap()
            .contains(&json!("content")),
        "{cfg}"
    );
    assert_eq!(cfg["content"], Value::Null);
    assert_eq!(cfg["typed"], false);
    assert_eq!(cfg["artifact"]["version"], 2);
    assert!(page.contains("id=\"oaa-new\"") && page.contains("connectShareEvents"));
    s.stop().await;
}

fn png() -> Vec<u8> {
    let img = image::RgbImage::from_pixel(8, 8, image::Rgb([20, 120, 200]));
    let mut out = std::io::Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

/// `/s` 下都限流：一个劲地刷页面、状态、文件都会 429（带 Retry-After）；图片、文件单独一个桶。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn public_routes_are_rate_limited() {
    let dir = tempfile::tempdir().unwrap();
    let s = server(
        dir.path(),
        proxied(oad_server::ServerConfig {
            rate_limit: 40,
            ..Default::default()
        }),
    )
    .await;
    let c = http();
    let f = fixture(&s, &c).await;
    let file = page_image(&s, &c, &f.parent).await;
    let token = share(&s, &c, &f.parent, true).await;
    let base = format!("http://{}/s/{token}", s.addr);
    let hammer = |url: String, ip: &'static str, limit: usize| {
        let c = c.clone();
        async move {
            for i in 0..=limit {
                let r = c
                    .get(&url)
                    .header("x-forwarded-for", ip)
                    .send()
                    .await
                    .unwrap();
                if r.status().as_u16() == 429 {
                    assert!(r.headers().contains_key("retry-after"), "{url}");
                    return i;
                }
                assert_eq!(r.status().as_u16(), 200, "{url}");
            }
            usize::MAX
        }
    };
    assert_eq!(hammer(base.clone(), "203.0.113.10", 40).await, 40, "页面");
    assert_eq!(
        hammer(
            format!("{base}/_/state?page={}", f.dash),
            "203.0.113.11",
            40
        )
        .await,
        40,
        "状态"
    );
    assert_eq!(
        hammer(
            format!("{base}/_/content/index.html?page={}", f.dash),
            "203.0.113.12",
            40
        )
        .await,
        40,
        "作品的文件"
    );
    // 文件：额度是 4 倍；和页面、接口的桶分开
    let ip = "203.0.113.13";
    assert_eq!(hammer(format!("{base}{file}"), ip, 160).await, 160, "图片");
    let r = c
        .get(&base)
        .header("x-forwarded-for", ip)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200, "图片用完了，页面照样能看");
    s.stop().await;
}

/// 正常看公开链接（默认额度 1200）：十个图多的页面、作品发几十个请求、连着事件流，都不会被限。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn realistic_browsing_stays_under_the_limit() {
    let dir = tempfile::tempdir().unwrap();
    let s = server(
        dir.path(),
        proxied(oad_server::ServerConfig {
            rate_limit: 1200,
            ..Default::default()
        }),
    )
    .await;
    let c = http();
    let f = fixture(&s, &c).await;
    let file = page_image(&s, &c, &f.parent).await;
    let token = share(&s, &c, &f.parent, true).await;
    let base = format!("http://{}/s/{token}", s.addr);
    let ip = "203.0.113.20";
    let get = |url: String| {
        let c = c.clone();
        async move {
            let r = c
                .get(&url)
                .header("x-forwarded-for", ip)
                .send()
                .await
                .unwrap();
            assert_eq!(r.status().as_u16(), 200, "{url}");
            r.headers()["ratelimit-remaining"]
                .to_str()
                .unwrap()
                .parse::<u32>()
                .unwrap()
        }
    };
    let (st, _, _es) = connect(&s, &token, Some(&f.dash), Some(ip)).await;
    assert_eq!(st, 200);
    let mut left = (u32::MAX, u32::MAX);
    for _ in 0..10 {
        // 一个页面：HTML + 150 张图（8 个一起取，和浏览器差不多）
        get(base.clone()).await;
        let imgs = futures_util::stream::iter((0..150).map(|_| get(format!("{base}{file}"))))
            .buffer_unordered(8)
            .collect::<Vec<_>>()
            .await;
        left.1 = left.1.min(*imgs.iter().min().unwrap());
        // 作品页：HTML + 读状态、数据、库、文件几十次
        get(format!("{base}/{}", f.dash)).await;
        for i in 0..40 {
            let url = match i % 4 {
                0 => format!("{base}/_/state?page={}", f.dash),
                1 => format!("{base}/_/db/signups?page={}", f.dash),
                2 => format!("{base}/_/databases/{}?page={}", f.orders, f.dash),
                _ => format!("{base}/_/content/index.html?page={}", f.dash),
            };
            left.0 = left.0.min(get(url).await);
        }
    }
    println!(
        "剩下的额度：页面和接口 {}/1200，图片 {}/4800",
        left.0, left.1
    );
    assert!(left.0 >= 1200 - 10 * 42 - 1);
    assert!(left.1 >= 4800 - 1500);
    s.stop().await;
}

/// 在页面里放一张图，返回它在分享下的地址（`/_/files/{id}/图.png`）。
async fn page_image(s: &Server, c: &reqwest::Client, page: &str) -> String {
    let ws = s.ws_id();
    let form = reqwest::multipart::Form::new().part(
        "file",
        reqwest::multipart::Part::bytes(png()).file_name("图.png"),
    );
    let (st, up) =
        json(own(c.post(s.api(&format!("/workspaces/{ws}/files")))).multipart(form)).await;
    assert_eq!(st, 201, "{up}");
    let url = up["url"].as_str().unwrap().to_string();
    let r = own(c.put(s.api(&format!("/pages/{page}/content"))))
        .json(&json!({ "markdown": format!("![图]({url})") }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    let _ = s.core.hub.flush(page).await;
    s.core.search.flush().await;
    let id = up["id"].as_str().unwrap();
    format!("/_/files/{id}/x.png")
}
