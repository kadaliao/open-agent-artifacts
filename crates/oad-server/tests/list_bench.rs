//! 接口层的性能（默认不跑，§8 第 9 条：有权限检查后比 M4 慢不超过 10%）：
//! `cargo test --release -p oad-server --test list_bench -- --ignored --nocapture`
//!
//! 1 万个节点（每层 3 个子节点，8 层，最深一层补齐），一个工作区 editor（bob）经 HTTP：
//! - `GET /workspaces/{ws}/pages`：整个响应读完的时间；
//! - 打开文档：`GET /pages/{id}/content?format=json`（1000 块）的首字节时间。
//!
//! 这个文件只用 M4 就有的接口，同一份可以放到 M4 的代码上跑，比较两边的数字。
//! `OAD_BENCH_RESTRICT=1` 时另外把 10 棵子树设成“仅指定的人”（bob 看不到），看有设置时的数字（M5 才有，M4 上不设）。
mod common;
use common::*;
use oad_core::{AuthConfig, Principal, PrincipalKind};
use serde_json::json;
use std::time::{Duration, Instant};

const SECRET: &str = "header-secret";

fn as_user(r: reqwest::RequestBuilder, id: &str) -> reqwest::RequestBuilder {
    r.header("X-OAD-Secret", SECRET)
        .header("X-OAD-User-Id", id)
        .header("X-OAD-User-Name", id)
}

fn stats(mut v: Vec<Duration>) -> String {
    v.sort();
    let ms = |d: Duration| d.as_secs_f64() * 1000.0;
    format!(
        "中位数 {:.2} ms，p90 {:.2} ms，最小 {:.2} ms（{} 次）",
        ms(v[v.len() / 2]),
        ms(v[v.len() * 9 / 10]),
        ms(v[0]),
        v.len()
    )
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn list_pages_and_open_doc() {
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
    let ws = s.ws_id();
    let mut ids = Vec::new();
    for u in ["alice", "bob"] {
        let (_, me) = json(as_user(c.get(s.api("/me")), u)).await;
        ids.push(me["user"]["id"].as_str().unwrap().to_string());
    }
    let alice = Principal {
        user_id: ids[0].clone(),
        name: "alice".into(),
        kind: PrincipalKind::User,
    };
    let mut nodes: Vec<String> = Vec::with_capacity(10_000);
    let mut level: Vec<Option<String>> = vec![None];
    'outer: for _ in 0..9 {
        let mut next = Vec::new();
        for parent in &level {
            for i in 0..3 {
                if nodes.len() >= 10_000 {
                    break 'outer;
                }
                let p = s
                    .core
                    .create_page(
                        &ws,
                        &alice,
                        parent.clone(),
                        None,
                        Some(format!("节点 {i}")),
                        None,
                    )
                    .await
                    .unwrap();
                nodes.push(p.id.clone());
                next.push(Some(p.id));
            }
        }
        level = next;
    }
    // 1000 块的文档
    let md: String = (0..1000)
        .map(|i| format!("第 {i} 段，有 **加粗** 和一些中文、English words.\n\n"))
        .collect();
    let doc = nodes[5].clone();
    let r = as_user(c.put(s.api(&format!("/pages/{doc}/content"))), "alice")
        .json(&json!({ "markdown": md }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 204);
    if std::env::var("OAD_BENCH_RESTRICT").is_ok() {
        // 10 棵第三层的子树：只有 alice
        for id in &nodes[12..22] {
            let (st, v) = json(
                as_user(c.put(s.api(&format!("/pages/{id}/access"))), "alice")
                    .json(&json!({ "inherit": false, "general": "none", "grants": [] })),
            )
            .await;
            assert_eq!(st, 200, "{v}");
        }
    }
    let list = s.api(&format!("/workspaces/{ws}/pages"));
    let open = s.api(&format!("/pages/{doc}/content?format=json"));
    // 预热
    for _ in 0..5 {
        let r = as_user(c.get(&list), "bob").send().await.unwrap();
        assert_eq!(r.status().as_u16(), 200);
        r.bytes().await.unwrap();
        as_user(c.get(&open), "bob")
            .send()
            .await
            .unwrap()
            .bytes()
            .await
            .unwrap();
    }
    let mut lt = Vec::new();
    let mut n = 0;
    for _ in 0..60 {
        let t = Instant::now();
        let r = as_user(c.get(&list), "bob").send().await.unwrap();
        let b = r.bytes().await.unwrap();
        lt.push(t.elapsed());
        n = serde_json::from_slice::<serde_json::Value>(&b).unwrap()["pages"]
            .as_array()
            .unwrap()
            .len();
    }
    let mut ot = Vec::new();
    for _ in 0..60 {
        let t = Instant::now();
        let r = as_user(c.get(&open), "bob").send().await.unwrap();
        ot.push(t.elapsed());
        assert_eq!(r.status().as_u16(), 200);
        r.bytes().await.unwrap();
    }
    println!("节点 {}，bob 看到 {n} 个", nodes.len());
    println!("GET /workspaces/{{ws}}/pages：{}", stats(lt));
    println!("打开文档（1000 块）首字节：{}", stats(ot));
    s.stop().await;
}
