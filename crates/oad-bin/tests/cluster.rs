//! 集群：两个真的服务器进程，共用一个 Postgres 库和一个假的 S3。要设 OAD_TEST_POSTGRES_URL 才跑（没设就跳过），
//! 每个测试用自己的 schema，跑完删掉。
#![cfg(unix)]
#[path = "../../oad-server/tests/common/mod.rs"]
mod common;
use axum::body::Bytes;
use axum::extract::{Path as UrlPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use common::{YClient, block_id, eventually_for, http, json, make_agent};
use oad_core::PageDoc;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use yrs::sync::{Awareness, Message, SyncMessage};
use yrs::updates::encoder::Encode;

/// 接替主节点最多等这么久（进程没了几秒就够；主机没了、进程卡住要等数据库放锁，15 秒）。
const TAKEOVER: Duration = Duration::from_secs(40);

macro_rules! need_pg {
    () => {
        match std::env::var("OAD_TEST_POSTGRES_URL") {
            Ok(u) if !u.is_empty() => u,
            _ => {
                eprintln!("跳过：没设 OAD_TEST_POSTGRES_URL");
                return;
            }
        }
    };
}

/// 同步的 postgres 驱动不能在 tokio 线程上用：另开一个线程。
fn sql(url: &str, q: &str) -> Vec<postgres::SimpleQueryMessage> {
    let (url, q) = (url.to_string(), q.to_string());
    std::thread::spawn(move || {
        let mut c = postgres::Client::connect(&url, postgres::NoTls).unwrap();
        c.simple_query(&q).unwrap()
    })
    .join()
    .unwrap()
}

type Objects = Arc<Mutex<HashMap<String, Vec<u8>>>>;

/// 假的 S3：只有存、取、看大小、删（签名在 oad-server 的 tests/s3.rs 里测）。
async fn fake_s3() -> String {
    async fn object(
        State(st): State<Objects>,
        UrlPath(key): UrlPath<String>,
        method: axum::http::Method,
        body: Bytes,
    ) -> Response {
        let mut m = st.lock().unwrap();
        match method.as_str() {
            "PUT" => {
                m.insert(key, body.to_vec());
                StatusCode::OK.into_response()
            }
            "DELETE" => {
                m.remove(&key);
                StatusCode::NO_CONTENT.into_response()
            }
            _ => match m.get(&key) {
                Some(d) => d.clone().into_response(),
                None => StatusCode::NOT_FOUND.into_response(),
            },
        }
    }
    let app = axum::Router::new()
        .route("/{*key}", axum::routing::any(object))
        .with_state(Objects::default());
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    format!("http://{addr}")
}

fn random() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    std::collections::hash_map::RandomState::new()
        .build_hasher()
        .finish()
}

/// 空闲的端口。在系统给往外的连接随便挑的范围（Linux 32768 起、macOS 49152 起）下面挑：节点重启还要用同一个端口，
/// 中间不能被别的连接占了。几个测试同时跑，按顺序往后挑，不会挑到一样的。
fn free_port() -> u16 {
    static NEXT: std::sync::LazyLock<Mutex<u16>> =
        std::sync::LazyLock::new(|| Mutex::new(20_000 + (random() % 10_000) as u16));
    let mut next = NEXT.lock().unwrap();
    loop {
        *next += 1;
        if std::net::TcpListener::bind(("127.0.0.1", *next)).is_ok() {
            return *next;
        }
    }
}

struct Node {
    child: Option<Child>,
    port: u16,
    peer: u16,
}

impl Node {
    fn api(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}/api/v1{path}", self.port)
    }

    fn ws(&self, page: &str) -> String {
        format!("ws://127.0.0.1:{}/api/v1/sync/{page}", self.port)
    }

    fn signal(&self, sig: &str) {
        let pid = self.child.as_ref().unwrap().id().to_string();
        let ok = Command::new("kill").args([sig, &pid]).status().unwrap();
        assert!(ok.success());
    }

    /// 强制终止（SIGKILL）：什么都来不及存。
    fn kill(&mut self) {
        let mut c = self.child.take().unwrap();
        c.kill().unwrap();
        c.wait().unwrap();
    }

    /// 等它自己退出，返回是不是正常退出。
    async fn exited(&mut self) -> bool {
        let mut c = self.child.take().unwrap();
        tokio::task::spawn_blocking(move || c.wait().unwrap().success())
            .await
            .unwrap()
    }
}

struct Cluster {
    url: String,
    schema: String,
    /// 多租户时每个租户另有自己的 schema，跑完也删掉
    tenants: Vec<String>,
    s3: String,
    dir: tempfile::TempDir,
    extra: Vec<(&'static str, &'static str)>,
    nodes: Vec<Node>,
}

impl Cluster {
    /// 起两个节点，等能用。
    async fn start(url: &str, extra: &[(&'static str, &'static str)]) -> Cluster {
        let schema = format!("oad_cluster_t_{:016x}", random());
        sql(url, &format!("CREATE SCHEMA {schema}"));
        let mut c = Cluster {
            url: url.into(),
            schema,
            tenants: Vec::new(),
            s3: fake_s3().await,
            dir: tempfile::tempdir().unwrap(),
            extra: extra.to_vec(),
            nodes: Vec::new(),
        };
        for i in 0..2 {
            c.nodes.push(Node {
                child: None,
                port: free_port(),
                peer: free_port(),
            });
            c.spawn(i);
        }
        let l = c.leader(None).await;
        c.ready(1 - l).await;
        c
    }

    /// 等这个节点能服务（自己是主节点，或者转得到主节点）。
    async fn ready(&self, i: usize) {
        let end = Instant::now() + TAKEOVER;
        while !self.serves(i).await {
            assert!(Instant::now() < end, "节点 {i} 没起来：\n{}", self.logs());
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    async fn serves(&self, i: usize) -> bool {
        let url = format!("http://127.0.0.1:{}/healthz", self.nodes[i].port);
        // 多租户时没带租户是 404，也算能服务
        self.nodes[i].child.is_some()
            && matches!(http().get(url).send().await, Ok(r) if r.status() != StatusCode::SERVICE_UNAVAILABLE)
    }

    fn spawn(&mut self, i: usize) {
        let dir = self.dir.path().join(format!("node{i}"));
        let log = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.dir.path().join(format!("node{i}.log")))
            .unwrap();
        let sep = if self.url.contains('?') { '&' } else { '?' };
        let n = &mut self.nodes[i];
        let vars = [
            ("OAA_AUTH", "none".to_string()),
            ("OAA_PORT", n.port.to_string()),
            ("OAA_DATA_DIR", dir.display().to_string()),
            (
                "OAA_DATABASE_URL",
                format!(
                    "{}{sep}options=-c%20search_path%3D{}",
                    self.url, self.schema
                ),
            ),
            (
                "OAA_BLOB_URL",
                format!("s3://oad/files?region=x&endpoint={}", self.s3),
            ),
            ("AWS_ACCESS_KEY_ID", "k".into()),
            ("AWS_SECRET_ACCESS_KEY", "s".into()),
            ("OAA_CLUSTER_ADVERTISE", format!("127.0.0.1:{}", n.peer)),
            ("OAA_CLUSTER_LISTEN", format!("127.0.0.1:{}", n.peer)),
        ];
        n.child = Some(
            Command::new(env!("CARGO_BIN_EXE_open-agent-artifacts"))
                .arg("serve")
                .env_clear()
                .envs(vars)
                .envs(self.extra.iter().copied())
                .stdout(Stdio::from(log.try_clone().unwrap()))
                .stderr(Stdio::from(log))
                .spawn()
                .unwrap(),
        );
    }

    /// 等有主节点、能服务，返回是第几个节点。给了 not 就等到换成别的节点。
    async fn leader(&self, not: Option<usize>) -> usize {
        let end = Instant::now() + TAKEOVER;
        loop {
            let exists = format!("SELECT to_regclass('{}.oad_cluster')::text", self.schema);
            let row = |q: &str| {
                sql(&self.url, q).into_iter().find_map(|m| match m {
                    postgres::SimpleQueryMessage::Row(r) => r.get(0).map(str::to_string),
                    _ => None,
                })
            };
            if row(&exists).is_some()
                && let Some(addr) = row(&format!("SELECT addr FROM {}.oad_cluster", self.schema))
                && let Some(i) = self
                    .nodes
                    .iter()
                    .position(|n| addr == format!("127.0.0.1:{}", n.peer))
                && Some(i) != not
                && self.serves(i).await
            {
                return i;
            }
            assert!(
                Instant::now() < end,
                "{TAKEOVER:?} 内没有主节点：\n{}",
                self.logs()
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    fn logs(&self) -> String {
        (0..self.nodes.len())
            .map(|i| {
                let p = self.dir.path().join(format!("node{i}.log"));
                format!(
                    "—— 节点 {i}\n{}",
                    std::fs::read_to_string(p).unwrap_or_default()
                )
            })
            .collect()
    }
}

impl Drop for Cluster {
    fn drop(&mut self) {
        for n in &mut self.nodes {
            if let Some(c) = &mut n.child {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
        if std::thread::panicking() {
            eprintln!("{}", self.logs());
        }
        let tenants = self.tenants.iter().map(|t| format!("t_{t}"));
        for s in tenants.chain([self.schema.clone()]) {
            sql(&self.url, &format!("DROP SCHEMA IF EXISTS {s} CASCADE"));
        }
    }
}

/// 建一页，正文是 md。
async fn page(c: &reqwest::Client, n: &Node, title: &str, md: &str) -> (String, String) {
    let (st, me) = json(c.get(n.api("/me"))).await;
    assert_eq!(st, 200, "{me}");
    let ws = me["workspaces"][0]["id"].as_str().unwrap().to_string();
    let (st, p) = json(
        c.post(n.api(&format!("/workspaces/{ws}/pages")))
            .json(&json!({ "title": title })),
    )
    .await;
    assert_eq!(st, 201, "{p}");
    let id = p["id"].as_str().unwrap().to_string();
    let r = c
        .put(n.api(&format!("/pages/{id}/content")))
        .json(&json!({ "markdown": md }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    (ws, id)
}

async fn text(c: &reqwest::Client, n: &Node, page: &str) -> String {
    let (st, v) = json(c.get(n.api(&format!("/pages/{page}/content")))).await;
    assert_eq!(st, 200, "{v}");
    v["markdown"].as_str().unwrap().to_string()
}

/// 加一段，返回服务器有没有说成功（连接断了、503 都算没成功）。
async fn append(c: &reqwest::Client, n: &Node, token: &str, page: &str, md: &str) -> bool {
    let r = c
        .post(n.api(&format!("/pages/{page}/blocks")))
        .bearer_auth(token)
        .timeout(Duration::from_secs(20))
        .json(&json!({ "markdown": md }))
        .send()
        .await;
    match r {
        Ok(r) if r.status().is_success() => r.json::<Value>().await.is_ok(),
        r => {
            eprintln!("{md} 没成功：{:?}", r.map(|r| r.status()));
            false
        }
    }
}

/// 像浏览器一样断了就重连，直到同步上。
async fn reconnect(y: &mut YClient, url: &str) {
    let end = Instant::now() + TAKEOVER;
    loop {
        y.disconnect();
        *y.state.lock().unwrap() = Default::default();
        if y.try_connect(url, &[]).await.is_ok() {
            for _ in 0..100 {
                if y.synced() {
                    return;
                }
                if y.state.lock().unwrap().closed {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        }
        assert!(Instant::now() < end, "重连不上");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

async fn eventually(what: &str, f: impl AsyncFnMut() -> bool) {
    eventually_for(what, Duration::from_secs(20), f).await
}

fn saw(y: &YClient, s: &str) -> bool {
    let st = y.state.lock().unwrap();
    st.awareness.iter().any(|a| a.contains(s))
}

fn count(text: &str, s: &str) -> usize {
    text.matches(s).count()
}

/// 两个浏览器连在两个节点上改同一页，Agent 从普通节点写：几边一致；光标和在线状态互相看得到，断开、节点没了会清掉；
/// 重复、乱序的增量不影响结果；上传的文件两边都读得到；页面树的事件（SSE）也到。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn same_page_on_two_nodes() {
    let url = need_pg!();
    let mut cl = Cluster::start(&url, &[]).await;
    let l = cl.leader(None).await;
    let f = 1 - l;
    let c = http();
    let (ws, id) = page(&c, &cl.nodes[f], "同一页", "第一段\n\n第二段\n").await;
    let mut a = YClient::new(101);
    let mut b = YClient::new(202);
    reconnect(&mut a, &cl.nodes[l].ws(&id)).await;
    reconnect(&mut b, &cl.nodes[f].ws(&id)).await;
    let (p0, p1) = (block_id(&a.node(), 0), block_id(&a.node(), 1));

    // 同时打字，有的在同一段
    for i in 0..20 {
        a.type_at(&p0, 0, &format!("甲{i},"));
        b.type_at(if i % 2 == 0 { &p0 } else { &p1 }, 0, &format!("乙{i},"));
        tokio::time::sleep(Duration::from_millis(3)).await;
    }
    let (_, token, _) = make_agent(
        c.post(cl.nodes[f].api(&format!("/workspaces/{ws}/agents"))),
        "写手",
        "write",
        None,
    )
    .await;
    assert!(append(&c, &cl.nodes[f], &token, &id, "Agent 写的").await);
    let all = |t: &str| {
        t.contains("Agent 写的")
            && (0..20).all(|i| t.contains(&format!("甲{i},")) && t.contains(&format!("乙{i},")))
    };
    eventually("两边一致", async || {
        all(&a.node().plain_text()) && a.node() == b.node()
    })
    .await;
    // Agent 写的时候两边都看得到它在写
    assert!(saw(&a, "写手") && saw(&b, "写手"));

    // 重复、乱序的增量：从两个节点发，结果只有一份，顺序对
    let other = PageDoc::from_update(303, &a.doc.encode_state()).unwrap();
    let mut ups = Vec::new();
    for i in 0..3 {
        let sv = other.state_vector();
        let line = oad_core::Node::text(format!("乱序{i}"), Vec::new());
        other.append(&[oad_core::Node::new("paragraph").children(vec![line])]);
        ups.push(Message::Sync(SyncMessage::Update(other.encode_diff(&sv).unwrap())).encode_v1());
    }
    b.send_raw(ups[2].clone());
    b.send_raw(ups[2].clone());
    a.send_raw(ups[1].clone());
    b.send_raw(ups[0].clone());
    a.send_raw(ups[0].clone());
    a.send_raw(ups[1].clone());
    eventually("乱序的都到了", async || {
        let t = text(&c, &cl.nodes[l], &id).await;
        let at: Vec<_> = (0..3).map(|i| t.find(&format!("乱序{i}"))).collect();
        at.iter().all(Option::is_some) && at.is_sorted()
    })
    .await;
    let t = text(&c, &cl.nodes[f], &id).await;
    assert!((0..3).all(|i| count(&t, &format!("乱序{i}")) == 1), "{t}");

    // 光标：连在普通节点上的浏览器的状态，主节点那边看得到；它断开后清掉
    let cursor = |y: &YClient, who: &str| {
        let mut aw = Awareness::new(y.doc.ydoc().clone());
        aw.set_local_state_raw(json!({ "user": { "name": who } }).to_string());
        y.send_raw(Message::Awareness(aw.update().unwrap()).encode_v1());
    };
    cursor(&b, "乙的光标");
    eventually("看到光标", async || saw(&a, "乙的光标")).await;
    a.state.lock().unwrap().awareness.clear();
    b.disconnect();
    eventually("断开后清掉", async || saw(&a, "null")).await;

    // 文件：从一个节点传，另一个节点读
    let (st, up) = json(
        c.post(cl.nodes[f].api(&format!("/workspaces/{ws}/files?page_id={id}")))
            .header("x-filename", "a.txt")
            .header("content-type", "text/plain")
            .body("两边都读得到"),
    )
    .await;
    assert!(st == 200 || st == 201, "{st} {up}");
    let file = up["url"].as_str().unwrap();
    let got = c
        .get(format!("http://127.0.0.1:{}{file}", cl.nodes[l].port))
        .send()
        .await
        .unwrap();
    assert_eq!(got.text().await.unwrap(), "两边都读得到");

    // 事件流：订阅在普通节点上，改动从主节点来
    let mut events = c
        .get(cl.nodes[f].api(&format!("/workspaces/{ws}/events")))
        .send()
        .await
        .unwrap();
    let (st, _) = json(
        c.patch(cl.nodes[l].api(&format!("/pages/{id}")))
            .json(&json!({ "title": "改了标题" })),
    )
    .await;
    assert_eq!(st, 200);
    let mut got = String::new();
    while !got.contains("改了标题") {
        let chunk = tokio::time::timeout(Duration::from_secs(20), events.chunk())
            .await
            .expect("20 秒内没收到事件")
            .unwrap()
            .expect("事件流断了");
        got.push_str(&String::from_utf8_lossy(&chunk));
    }

    // 普通节点整个没了：连在它上面的浏览器的光标，主节点那边会清掉
    let mut d = YClient::new(404);
    reconnect(&mut d, &cl.nodes[f].ws(&id)).await;
    cursor(&d, "丁的光标");
    eventually("看到丁的光标", async || saw(&a, "丁的光标")).await;
    a.state.lock().unwrap().awareness.clear();
    cl.nodes[f].kill();
    eventually("节点没了，清掉", async || saw(&a, "null")).await;
}

/// 主节点随时被强制终止（三轮，边写边杀，中间还会压缩）：Agent 收到成功的写入一个不少，浏览器打的字重连后都在；
/// 杀掉的节点回来当普通节点，接着用；最后一轮正常关机。全停了以后从存储里重新读，内容一样。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn leader_killed_right_after_ack() {
    let url = need_pg!();
    let mut cl = Cluster::start(&url, &[]).await;
    let c = http();
    let l = cl.leader(None).await;
    let (ws, id) = page(&c, &cl.nodes[l], "故障转移", "开头\n").await;
    let (_, token, _) = make_agent(
        c.post(cl.nodes[l].api(&format!("/workspaces/{ws}/agents"))),
        "写手",
        "write",
        None,
    )
    .await;
    let (mut a, mut b) = (YClient::new(101), YClient::new(202));
    let mut acked = Vec::new();
    let mut typed = Vec::new();
    for round in 0..4 {
        let l = cl.leader(None).await;
        let f = 1 - l;
        reconnect(&mut a, &cl.nodes[l].ws(&id)).await;
        reconnect(&mut b, &cl.nodes[f].ws(&id)).await;
        let first = block_id(&a.node(), 0);
        for n in 0..70 {
            let s = format!("〔{round}-{n}〕");
            // 轮流从两个节点写
            assert!(append(&c, &cl.nodes[n % 2], &token, &id, &s).await, "{s}");
            acked.push(s);
        }
        for (y, who) in [(&a, "甲"), (&b, "乙")] {
            let s = format!("〔{who}{round}〕");
            y.type_at(&first, 0, &s);
            typed.push(s);
        }
        // 最后一次写入一说成功就杀
        let last = format!("〔{round}-最后〕");
        assert!(append(&c, &cl.nodes[f], &token, &id, &last).await);
        if round < 3 {
            cl.nodes[l].kill();
        } else {
            cl.nodes[l].signal("-TERM");
            assert!(cl.nodes[l].exited().await, "正常关机");
        }
        let t = Instant::now();
        acked.push(last);
        // 不用等谁通知：接着往剩下的节点写，几秒内就好
        let s = format!("〔{round}-接替〕");
        while !append(&c, &cl.nodes[f], &token, &id, &s).await {
            assert!(t.elapsed() < TAKEOVER, "没人接替");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        eprintln!("第 {round} 轮：{:?} 后又能写了", t.elapsed());
        acked.push(s);
        assert_eq!(cl.leader(Some(l)).await, f);
        // 浏览器：一个换到剩下的节点，一个连回原来的（重启成了普通节点）
        cl.spawn(l);
        reconnect(&mut a, &cl.nodes[f].ws(&id)).await;
        reconnect(&mut b, &cl.nodes[l].ws(&id)).await;
        eventually("三边一致", async || {
            let t = a.node().plain_text();
            a.node() == b.node() && acked.iter().chain(&typed).all(|s| count(&t, s) >= 1)
        })
        .await;
    }
    let t = a.node().plain_text();
    for s in acked.iter().chain(&typed) {
        assert!(count(&t, s) >= 1, "丢了 {s}");
    }
    // 压缩过
    let snap = sql(
        &url,
        &format!(
            "SELECT count(*) FROM {}.doc_updates WHERE page_id = '{id}'",
            cl.schema
        ),
    );
    if let Some(postgres::SimpleQueryMessage::Row(r)) = snap
        .iter()
        .find(|m| matches!(m, postgres::SimpleQueryMessage::Row(_)))
    {
        assert!(r.get(0).unwrap().parse::<usize>().unwrap() < 200);
    }
    // 全停掉（一个强制、一个正常），只起一个，从存储里读
    let l = cl.leader(None).await;
    cl.nodes[1 - l].kill();
    cl.nodes[l].signal("-TERM");
    assert!(cl.nodes[l].exited().await);
    let before = a.node();
    cl.spawn(1 - l);
    cl.leader(Some(l)).await;
    let mut z = YClient::new(303);
    reconnect(&mut z, &cl.nodes[1 - l].ws(&id)).await;
    assert_eq!(z.node(), before);
}

/// 主节点卡住（SIGSTOP）：数据库放掉它的锁，别的节点接替；它醒过来以后，迟到的写入不生效，自己退出，重启后当普通节点。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stalled_leader_cannot_write_late() {
    let url = need_pg!();
    let mut cl = Cluster::start(&url, &[]).await;
    let c = http();
    let old = cl.leader(None).await;
    let (ws, id) = page(&c, &cl.nodes[old], "卡住", "开头\n").await;
    let (_, token, _) = make_agent(
        c.post(cl.nodes[old].api(&format!("/workspaces/{ws}/agents"))),
        "写手",
        "write",
        None,
    )
    .await;
    let mut a = YClient::new(101);
    reconnect(&mut a, &cl.nodes[old].ws(&id)).await;
    let first = block_id(&a.node(), 0);
    cl.nodes[old].signal("-STOP");
    // 卡住的时候发给它的：Agent 的写入、浏览器打的字，都在它的 TCP 缓冲里等着
    let late = {
        let (c, token, id) = (c.clone(), token.clone(), id.clone());
        let n = Node {
            child: None,
            port: cl.nodes[old].port,
            peer: 0,
        };
        tokio::spawn(async move {
            let r = c
                .post(n.api(&format!("/pages/{id}/blocks")))
                .bearer_auth(token)
                .json(&json!({ "markdown": "迟到的" }))
                .send()
                .await;
            r.is_ok_and(|r| r.status().is_success())
        })
    };
    a.type_at(&first, 0, "卡住时打的,");
    let new = cl.leader(Some(old)).await;
    assert!(append(&c, &cl.nodes[new], &token, &id, "接替以后写的").await);
    cl.nodes[old].signal("-CONT");
    assert!(!late.await.unwrap(), "旧主节点不能说写成功了");
    assert!(!cl.nodes[old].exited().await, "旧主节点报错退出");
    let t = text(&c, &cl.nodes[new], &id).await;
    assert!(t.contains("接替以后写的") && !t.contains("迟到的"), "{t}");
    // 浏览器重连以后，自己打的字补上来
    cl.spawn(old);
    reconnect(&mut a, &cl.nodes[old].ws(&id)).await;
    eventually("补上来", async || {
        let t = text(&c, &cl.nodes[new], &id).await;
        t.contains("卡住时打的") && t.contains("接替以后写的") && !t.contains("迟到的")
    })
    .await;
}

/// 多租户：每个租户一个 schema，一起跟着主节点走；接替以后各自的内容都在，互不串。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn tenants_follow_the_leader() {
    let url = need_pg!();
    // 租户的 schema 不在测试自己的 schema 里：名字带上随机数
    let tag = random();
    let names = [format!("c{tag:016x}a"), format!("c{tag:016x}b")];
    let mut cl = Cluster::start(&url, &[("OAA_TENANTS", "header:x-tenant")]).await;
    cl.tenants = names.to_vec();
    let l = cl.leader(None).await;
    let client = |t: &str| {
        let mut h = reqwest::header::HeaderMap::new();
        h.insert("x-tenant", t.parse().unwrap());
        oad_core::notify::install_tls();
        reqwest::Client::builder()
            .no_proxy()
            .default_headers(h)
            .build()
            .unwrap()
    };
    let mut pages = Vec::new();
    for t in &names {
        let md = format!("{t} 的内容");
        pages.push(page(&client(t), &cl.nodes[1 - l], t, &md).await.1);
    }
    cl.nodes[l].kill();
    cl.leader(Some(l)).await;
    for (i, t) in names.iter().enumerate() {
        let c = client(t);
        let got = text(&c, &cl.nodes[1 - l], &pages[i]).await;
        assert_eq!(got.trim(), format!("{t} 的内容"));
        let other = cl.nodes[1 - l].api(&format!("/pages/{}", pages[1 - i]));
        assert_eq!(json(c.get(other)).await.0, 404);
    }
}
