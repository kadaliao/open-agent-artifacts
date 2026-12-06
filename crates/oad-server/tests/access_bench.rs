//! 访问控制的性能（docs/m5-contract.md §1.5），默认不跑：
//! `cargo test --release -p oad-server --test access_bench -- --ignored --nocapture`
//!
//! 1 万个节点、深度 8（每层 3 个子节点），没有设置 / 200 个节点各自带设置两种情况，量：
//! - 单次检查（索引里算一个节点的角色，不含取工作区角色的那次查询）；
//! - `node_role`（整个入口：取工作区角色的一次查询 + 索引里算）；
//! - 有过滤的 `list_pages`（和不过滤的 `storage.pages` 对比）；
//! - 改了设置以后第一次检查（重建索引）。
mod common;
use common::*;
use oad_core::access::{General, GrantKind, GrantRow, NodeRole};
use oad_core::{AuthConfig, NewPage, Placement, Principal, PrincipalKind};
use std::time::{Duration, Instant};

const SECRET: &str = "header-secret";

fn median(v: &mut [Duration]) -> Duration {
    v.sort();
    v[v.len() / 2]
}

fn p99(v: &mut [Duration]) -> Duration {
    v.sort();
    v[((v.len() as f64 - 1.0) * 0.99) as usize]
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn access_bench() {
    for settings in [0usize, 200] {
        run(settings).await;
    }
}

async fn run(n_settings: usize) {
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
        let (_, me) = json(
            c.get(s.api("/me"))
                .header("X-OAD-Secret", SECRET)
                .header("X-OAD-User-Id", u)
                .header("X-OAD-User-Name", u),
        )
        .await;
        ids.push(me["user"]["id"].as_str().unwrap().to_string());
    }
    let bob = Principal {
        user_id: ids[1].clone(),
        name: "bob".into(),
        kind: PrincipalKind::User,
    };

    // 建树：每层 3 个子节点，8 层（9840 个），再在最深一层补到 1 万
    let t = Instant::now();
    let mut nodes: Vec<String> = Vec::with_capacity(10_000);
    let mut level: Vec<Option<String>> = vec![None];
    'outer: for _depth in 0..8 {
        let mut next = Vec::new();
        for parent in &level {
            for _ in 0..3 {
                let p = s
                    .core
                    .storage
                    .create_page(NewPage {
                        workspace_id: ws.clone(),
                        parent_id: parent.clone(),
                        place: Placement::Last,
                        title: "页".into(),
                        icon: None,
                        created_by: None,
                        initial_state: vec![],
                        kind: "page".into(),
                    })
                    .await
                    .unwrap();
                nodes.push(p.id.clone());
                next.push(Some(p.id));
                if nodes.len() >= 10_000 {
                    break 'outer;
                }
            }
        }
        level = next;
    }
    while nodes.len() < 10_000 {
        let parent = level[nodes.len() % level.len()].clone();
        let p = s
            .core
            .storage
            .create_page(NewPage {
                workspace_id: ws.clone(),
                parent_id: parent,
                place: Placement::Last,
                title: "页".into(),
                icon: None,
                created_by: None,
                initial_state: vec![],
                kind: "page".into(),
            })
            .await
            .unwrap();
        nodes.push(p.id);
    }
    let built = t.elapsed();

    // 200 个节点带设置：一半 none（单子上有 bob），一半 view
    for i in 0..n_settings {
        let id = &nodes[(i * 7919) % nodes.len()];
        let (general, grants) = if i % 2 == 0 {
            (
                General::None,
                vec![GrantRow {
                    kind: GrantKind::User,
                    id: bob.user_id.clone(),
                    role: NodeRole::Viewer,
                }],
            )
        } else {
            (General::View, vec![])
        };
        s.core
            .storage
            .set_node_access(id, Some((general, grants)), &ids[0])
            .await
            .unwrap();
    }
    // 改了设置：下次用到时重建
    let t = Instant::now();
    s.core.access_changed(&ws);
    s.core.node_role(&nodes[0], &bob).await.unwrap();
    let rebuild = t.elapsed();

    // 单次检查：索引里算（每个节点一次，缓存按（用户, 访问根）只省掉重复的访问根）
    let ix = s.core.access_index(&ws).await.unwrap();
    let subject = s.core.subject(&ws, &bob).await.unwrap().unwrap();
    let mut times = Vec::with_capacity(nodes.len());
    let mut visible = 0;
    for id in &nodes {
        let t = Instant::now();
        let r = ix.resolve(&subject, id).unwrap();
        times.push(t.elapsed());
        if r.role.can_view() {
            visible += 1;
        }
    }
    let check = median(&mut times);
    let check99 = p99(&mut times);

    // 整个入口 node_role（含取工作区角色的一次查询）
    let mut times = Vec::new();
    for id in nodes.iter().step_by(10) {
        let t = Instant::now();
        s.core.node_role(id, &bob).await.unwrap();
        times.push(t.elapsed());
    }
    let full = median(&mut times);

    // list_pages：不过滤（直接读库）和过滤（list_pages）
    let mut raw = Vec::new();
    let mut filtered = Vec::new();
    let mut n_listed = 0;
    for _ in 0..15 {
        let t = Instant::now();
        let all = s.core.storage.pages(&ws).await.unwrap();
        raw.push(t.elapsed());
        assert_eq!(all.len(), nodes.len());
        let t = Instant::now();
        n_listed = s.core.list_pages(&ws, &bob).await.unwrap().len();
        filtered.push(t.elapsed());
    }
    let raw = median(&mut raw);
    let filtered = median(&mut filtered);
    assert_eq!(n_listed, visible);

    println!(
        "设置 {n_settings} 个：建 1 万个节点 {built:?}；改设置后第一次检查（重建索引）{rebuild:?}\n  \
         单次检查（索引）中位数 {check:?}，p99 {check99:?}；node_role（含一次角色查询）中位数 {full:?}\n  \
         list_pages：不过滤 {raw:?}，过滤 {filtered:?}（bob 看得到 {n_listed} 个）"
    );
    assert!(
        check <= Duration::from_micros(5),
        "单次检查 {check:?} 超过 5 µs"
    );
    assert!(
        filtered <= Duration::from_millis(30),
        "list_pages {filtered:?} 超过 30 ms"
    );
    s.stop().await;
}
