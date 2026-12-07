//! 访问控制（docs/m5-contract.md §1、§2）：规则和继承、锁死保护、组、列表和搜索的过滤、orphan、建和移动、
//! 实时事件、长连接收回（4404、resync）、文件、通知、关系列、公开分享。
//! 矩阵测试（§8 第 1 条）在 tests/access_matrix.rs。
mod common;
use common::*;
use futures_util::{SinkExt, StreamExt};
use oad_core::AuthConfig;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio_tungstenite::tungstenite::Message as WsMsg;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use yrs::updates::encoder::Encode;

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

async fn new_page(
    s: &Server,
    c: &reqwest::Client,
    user: &str,
    parent: Option<&str>,
    title: &str,
) -> String {
    let ws = s.ws_id();
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/pages"))), user)
            .json(&json!({ "title": title, "parent_id": parent })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    v["id"].as_str().unwrap().to_string()
}

async fn put_access(
    s: &Server,
    c: &reqwest::Client,
    user: &str,
    id: &str,
    body: Value,
) -> (u16, Value) {
    json(as_user(c.put(s.api(&format!("/pages/{id}/access"))), user).json(&body)).await
}

async fn get(s: &Server, c: &reqwest::Client, user: &str, path: &str) -> (u16, Value) {
    json(as_user(c.get(s.api(path)), user)).await
}

async fn list_ids(s: &Server, c: &reqwest::Client, user: &str) -> Vec<String> {
    let (st, v) = get(s, c, user, &format!("/workspaces/{}/pages", s.ws_id())).await;
    assert_eq!(st, 200, "{v}");
    v["pages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["id"].as_str().unwrap().to_string())
        .collect()
}

/// 两个“不存在”的错误一模一样（把各自的编号换掉以后）。
fn same_not_found(a: &Value, a_id: &str, b: &Value, b_id: &str) {
    assert_eq!(a["error"]["code"], "not_found", "{a}");
    let ma = a["error"]["message"].as_str().unwrap().replace(a_id, "X");
    let mb = b["error"]["message"].as_str().unwrap().replace(b_id, "X");
    assert_eq!(ma, mb, "看不到和不存在的错误不一样：{a} / {b}");
    assert_eq!(a["error"]["code"], b["error"]["code"]);
}

/// 1. 规则、继承、锁死保护、行不能单独设、agent 的 scope 封顶、看不到和不存在一样。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rules_inheritance_and_lockout() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob", "carol", "dave"]).await;
    let (bob, carol, dave) = (ids[1].clone(), ids[2].clone(), ids[3].clone());
    set_role(&s, &c, "alice", &dave, "viewer").await;

    let p = new_page(&s, &c, "alice", None, "项目").await;
    let ch = new_page(&s, &c, "alice", Some(&p), "机密").await;
    let g = new_page(&s, &c, "alice", Some(&ch), "机密的子页").await;

    // 默认：继承、workspace；编辑者是 full，查看者是 viewer
    let (st, a) = get(&s, &c, "bob", &format!("/pages/{ch}/access")).await;
    assert_eq!(st, 200, "{a}");
    assert_eq!(a["inherit"], true);
    assert_eq!(a["root"], Value::Null);
    assert_eq!(a["general"], "workspace");
    assert_eq!(a["my_role"], "full");
    assert_eq!(a["can_manage"], true);
    let (st, pg) = get(&s, &c, "dave", &format!("/pages/{p}")).await;
    assert_eq!(st, 200);
    assert_eq!(pg["my_role"], "viewer");
    assert_eq!(pg["access"], "workspace");
    let (st, a) = get(&s, &c, "dave", &format!("/pages/{p}/access")).await;
    assert_eq!(st, 200, "查看者也能读设置");
    assert_eq!(a["can_manage"], false);
    let (st, _) = put_access(
        &s,
        &c,
        "dave",
        &p,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 403, "viewer 不能改设置");

    // alice 把“机密”设成只有 bob 能看
    let (st, a) = put_access(
        &s,
        &c,
        "alice",
        &ch,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": bob, "role": "viewer" }] }),
    )
    .await;
    assert_eq!(st, 200, "{a}");
    assert_eq!(a["inherit"], false);
    assert_eq!(a["root"], ch.as_str());
    let grants = a["grants"].as_array().unwrap();
    assert_eq!(grants.len(), 2, "从继承改成自己设置时自动加上操作人：{a}");
    assert!(
        grants
            .iter()
            .any(|g| g["id"] == ids[0].as_str() && g["role"] == "full" && g["kind"] == "user")
    );
    assert!(
        grants
            .iter()
            .any(|g| g["id"] == bob.as_str() && g["role"] == "viewer" && g["name"] == "bob")
    );

    // bob：能看不能改；子页面跟着
    let (st, pg) = get(&s, &c, "bob", &format!("/pages/{ch}")).await;
    assert_eq!(st, 200);
    assert_eq!(pg["my_role"], "viewer");
    assert_eq!(pg["access"], "none");
    let (st, _) = json(
        as_user(c.patch(s.api(&format!("/pages/{ch}"))), "bob").json(&json!({ "title": "改" })),
    )
    .await;
    assert_eq!(st, 403, "能看不能写是 403");
    let (st, pg) = get(&s, &c, "bob", &format!("/pages/{g}")).await;
    assert_eq!(st, 200);
    assert_eq!(pg["my_role"], "viewer");
    let (st, a) = get(&s, &c, "bob", &format!("/pages/{g}/access")).await;
    assert_eq!(st, 200);
    assert_eq!(a["inherit"], true);
    assert_eq!(a["root"], ch.as_str());
    assert_eq!(a["general"], "none");

    // carol、dave：和不存在一样
    let (_, missing) = get(&s, &c, "carol", "/pages/nonexistent1").await;
    for (who, id) in [("carol", &ch), ("carol", &g), ("dave", &ch)] {
        let (st, e) = get(&s, &c, who, &format!("/pages/{id}")).await;
        assert_eq!(st, 404, "{who} {id}");
        same_not_found(&e, id, &missing, "nonexistent1");
        let (st, _) = get(&s, &c, who, &format!("/pages/{id}/access")).await;
        assert_eq!(st, 404);
        let (st, e) = get(&s, &c, who, &format!("/pages/{id}/content")).await;
        assert_eq!(st, 404, "{e}");
    }
    let (st, _) = put_access(&s, &c, "carol", &ch, json!({ "inherit": true })).await;
    assert_eq!(st, 404);
    let carol_sees = list_ids(&s, &c, "carol").await;
    assert!(carol_sees.contains(&p));
    assert!(!carol_sees.contains(&ch) && !carol_sees.contains(&g));
    let bob_sees = list_ids(&s, &c, "bob").await;
    assert!(bob_sees.contains(&ch) && bob_sees.contains(&g));
    // 管理员（所有者）对每个节点都是 full
    let (_, pg) = get(&s, &c, "alice", &format!("/pages/{g}")).await;
    assert_eq!(pg["my_role"], "full");

    // 在看不到的页面下建页：和上级不存在一样
    let (st, e1) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/pages"))), "carol")
            .json(&json!({ "title": "x", "parent_id": ch })),
    )
    .await;
    assert_eq!(st, 400);
    let (_, e2) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/pages"))), "carol")
            .json(&json!({ "title": "x", "parent_id": "nonexistent1" })),
    )
    .await;
    assert_eq!(
        e1["error"]["message"].as_str().unwrap().replace(&ch, "X"),
        e2["error"]["message"]
            .as_str()
            .unwrap()
            .replace("nonexistent1", "X")
    );
    // viewer 不能在下面建
    let (st, _) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/pages"))), "bob")
            .json(&json!({ "title": "x", "parent_id": ch })),
    )
    .await;
    assert_eq!(st, 403);
    // 移动：原来的上级要 editor（bob 在“机密”上只是 viewer）
    let mine = new_page(&s, &c, "bob", None, "bob 的页").await;
    let (st, _) = json(
        as_user(c.patch(s.api(&format!("/pages/{g}"))), "bob").json(&json!({ "parent_id": mine })),
    )
    .await;
    assert_eq!(st, 403, "原来的上级只能看，不能移走");
    // 目标上级看不到：和不存在一样（400）
    let (st, _) = json(
        as_user(c.patch(s.api(&format!("/pages/{mine}"))), "carol")
            .json(&json!({ "parent_id": ch })),
    )
    .await;
    assert_eq!(st, 400);

    // general: view —— 成员最多 viewer；alice 自动加进单子
    let (st, a) = put_access(
        &s,
        &c,
        "alice",
        &p,
        json!({ "inherit": false, "general": "view" }),
    )
    .await;
    assert_eq!(st, 200, "{a}");
    let (_, pg) = get(&s, &c, "carol", &format!("/pages/{p}")).await;
    assert_eq!(pg["my_role"], "viewer");
    let (st, _) = json(
        as_user(c.patch(s.api(&format!("/pages/{p}"))), "carol").json(&json!({ "title": "改" })),
    )
    .await;
    assert_eq!(st, 403);
    // 授权可以高过一般访问；查看者被授 editor 就能改
    let (st, a) = put_access(
        &s,
        &c,
        "alice",
        &p,
        json!({ "inherit": false, "general": "view", "grants": [{ "type": "user", "id": dave, "role": "editor" }] }),
    )
    .await;
    assert_eq!(st, 200, "{a}");
    assert_eq!(
        a["grants"].as_array().unwrap().len(),
        1,
        "管理员改设置不自动加自己：{a}"
    );
    let (st, _) = json(
        as_user(c.patch(s.api(&format!("/pages/{p}"))), "dave")
            .json(&json!({ "title": "dave 改的" })),
    )
    .await;
    assert_eq!(st, 200, "查看者被授 editor 能改");
    let (st, _) = put_access(&s, &c, "alice", &p, json!({ "inherit": true })).await;
    assert_eq!(st, 200);

    // 锁死保护：bob 是“锁”的 full，改完自己不是 full 了 → 400 would_lock_out
    let lock = new_page(&s, &c, "alice", None, "锁").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &lock,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": bob, "role": "full" }] }),
    )
    .await;
    assert_eq!(st, 200);
    let (st, e) = put_access(
        &s,
        &c,
        "bob",
        &lock,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": carol, "role": "full" }] }),
    )
    .await;
    assert_eq!(st, 400, "{e}");
    assert_eq!(e["error"]["code"], "would_lock_out");
    let (st, e) = put_access(
        &s,
        &c,
        "bob",
        &lock,
        json!({ "inherit": false, "general": "view", "grants": [{ "type": "user", "id": bob, "role": "editor" }] }),
    )
    .await;
    assert_eq!(st, 400, "降成 editor 也不行：{e}");
    // 改回继承：bob 还是 full（编辑者在 workspace 下是 full），可以
    let (st, a) = put_access(&s, &c, "bob", &lock, json!({ "inherit": true })).await;
    assert_eq!(st, 200, "{a}");
    assert_eq!(a["my_role"], "full");

    // 参数检查
    for bad in [
        json!({ "inherit": false }),
        json!({ "inherit": false, "general": "everyone" }),
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": "nobody", "role": "viewer" }] }),
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": bob, "role": "owner" }] }),
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "team", "id": bob, "role": "viewer" }] }),
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "group", "id": "nogroup", "role": "viewer" }] }),
        json!({ "inherit": false, "general": "none", "grants": [
            { "type": "user", "id": bob, "role": "viewer" }, { "type": "user", "id": bob, "role": "editor" }] }),
    ] {
        let (st, e) = put_access(&s, &c, "alice", &lock, bad.clone()).await;
        assert_eq!(st, 400, "{bad} → {e}");
    }

    // 行不能单独设，读的是所在库的设置
    let (st, db) = json(
        as_user(
            c.post(s.api(&format!("/workspaces/{ws}/databases"))),
            "alice",
        )
        .json(&json!({ "title": "库", "parent_id": ch })),
    )
    .await;
    assert_eq!(st, 201, "{db}");
    let db = db["page"]["id"].as_str().unwrap().to_string();
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/databases/{db}/rows"))), "alice")
            .json(&json!({ "rows": [{ "props": {} }] })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let row = v["ids"][0].as_str().unwrap().to_string();
    let (st, e) = put_access(
        &s,
        &c,
        "alice",
        &row,
        json!({ "inherit": false, "general": "none" }),
    )
    .await;
    assert_eq!(st, 400, "{e}");
    let (st, a) = get(&s, &c, "bob", &format!("/pages/{row}/access")).await;
    assert_eq!(st, 200);
    assert_eq!(a["root"], ch.as_str());
    let (st, _) = get(&s, &c, "carol", &format!("/pages/{row}")).await;
    assert_eq!(st, 404, "行跟着库");
    let (st, _) = get(&s, &c, "carol", &format!("/databases/{db}/rows")).await;
    assert_eq!(st, 404);

    // agent：scope 封顶。read 的 agent 被授 full 也只是 viewer
    let (reader, _, _) = make_agent(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/agents"))), "alice"),
        "只读",
        "read",
        None,
    )
    .await;
    let (st, a) = put_access(
        &s,
        &c,
        "alice",
        &ch,
        json!({ "inherit": false, "general": "none", "grants": [
            { "type": "user", "id": bob, "role": "viewer" },
            { "type": "agent", "id": reader, "role": "full" }] }),
    )
    .await;
    assert_eq!(st, 200, "{a}");
    assert!(
        a["grants"]
            .as_array()
            .unwrap()
            .iter()
            .any(|g| g["id"] == reader.as_str() && g["kind"] == "agent")
    );
    let role = s
        .core
        .node_role(
            &ch,
            &oad_core::Principal {
                user_id: reader.clone(),
                name: "只读".into(),
                kind: oad_core::PrincipalKind::Agent,
            },
        )
        .await
        .unwrap();
    assert_eq!(role, oad_core::access::NodeRole::Viewer);
    // 网页给 agent 授权时发的是 type: "user"（和 GET 返回的 type user、kind agent 一致），一样收
    let (st, a) = put_access(
        &s,
        &c,
        "alice",
        &ch,
        json!({ "inherit": false, "general": "none", "grants": [
            { "type": "user", "id": reader, "role": "editor" }] }),
    )
    .await;
    assert_eq!(st, 200, "{a}");
    assert_eq!(a["grants"].as_array().unwrap().len(), 1, "{a}");
    assert!(
        a["grants"]
            .as_array()
            .unwrap()
            .iter()
            .any(|g| g["id"] == reader.as_str()
                && g["type"] == "user"
                && g["kind"] == "agent"
                && g["role"] == "editor"),
        "{a}"
    );
    // PUT 回的和 GET 一样
    let (_, got) = json(as_user(
        c.get(s.api(&format!("/pages/{ch}/access"))),
        "alice",
    ))
    .await;
    assert_eq!(got, a);
    s.stop().await;
}

/// 2. 用户组：成员能列、能看组员；管理员才能建、改、删、加减组员；名字重复 409；授权给组；删组连授权一起删；
/// 成员被移出工作区时，他的组成员身份和直接授权一起删。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn groups_and_group_grants() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob", "carol", "erin"]).await;
    let (bob, carol, erin) = (ids[1].clone(), ids[2].clone(), ids[3].clone());
    let groups = s.api(&format!("/workspaces/{ws}/groups"));

    // 只有管理员能建
    let (st, _) = json(as_user(c.post(&groups), "bob").json(&json!({ "name": "设计组" }))).await;
    assert_eq!(st, 403);
    let (st, gv) = json(
        as_user(c.post(&groups), "alice").json(&json!({ "name": " 设计组 ", "about": "做设计的" })),
    )
    .await;
    assert_eq!(st, 201, "{gv}");
    assert_eq!(gv["name"], "设计组");
    assert_eq!(gv["members"], 0);
    let gid = gv["id"].as_str().unwrap().to_string();
    let (st, e) = json(as_user(c.post(&groups), "alice").json(&json!({ "name": "设计组" }))).await;
    assert_eq!(st, 409, "{e}");
    assert_eq!(e["error"]["code"], "name_taken");
    let (st, _) = json(as_user(c.post(&groups), "alice").json(&json!({ "name": "  " }))).await;
    assert_eq!(st, 400);

    // 加组员：要是成员；非管理员不行
    let member = |g: &str, u: &str| s.api(&format!("/groups/{g}/members/{u}"));
    let (st, _) = json(as_user(c.put(member(&gid, &carol)), "bob")).await;
    assert_eq!(st, 403);
    let (st, v) = json(as_user(c.put(member(&gid, &carol)), "alice")).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["members"], 1);
    let (st, v) = json(as_user(c.put(member(&gid, &carol)), "alice")).await;
    assert_eq!(st, 200, "重复加也是 200");
    assert_eq!(v["members"], 1);
    let (st, _) = json(as_user(c.put(member(&gid, "nobody")), "alice")).await;
    assert_eq!(st, 404);
    let (st, _) = json(as_user(c.delete(member(&gid, &bob)), "alice")).await;
    assert_eq!(st, 404, "不在组里");
    // 成员能列、能看组员
    let (st, list) = json(as_user(c.get(&groups), "bob")).await;
    assert_eq!(st, 200);
    let list = &list["groups"];
    assert_eq!(list[0]["name"], "设计组");
    assert_eq!(list[0]["members"], 1);
    assert_eq!(list[0]["about"], "做设计的");
    assert_eq!(list[0]["external"], Value::Null);
    let (st, d) = json(as_user(c.get(s.api(&format!("/groups/{gid}"))), "bob")).await;
    assert_eq!(st, 200, "{d}");
    assert_eq!(d["members"].as_array().unwrap().len(), 1, "{d}");
    assert_eq!(d["members"][0]["id"], carol.as_str());
    assert_eq!(d["members"][0]["name"], "carol");
    assert_eq!(d["members"][0]["kind"], "user");
    let (st, _) = json(as_user(c.get(s.api("/groups/nogroup")), "bob")).await;
    assert_eq!(st, 404);
    // 改名
    let (st, _) = json(
        as_user(c.patch(s.api(&format!("/groups/{gid}"))), "bob").json(&json!({ "name": "x" })),
    )
    .await;
    assert_eq!(st, 403);
    let (st, v) = json(
        as_user(c.patch(s.api(&format!("/groups/{gid}"))), "alice")
            .json(&json!({ "name": "设计", "about": "", "external": "design" })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["name"], "设计");
    assert_eq!(v["external"], "design");
    // external：不给不改，null 清掉
    let (_, v) = json(
        as_user(c.patch(s.api(&format!("/groups/{gid}"))), "alice").json(&json!({ "about": "x" })),
    )
    .await;
    assert_eq!(v["external"], "design");
    let (_, v) = json(
        as_user(c.patch(s.api(&format!("/groups/{gid}"))), "alice")
            .json(&json!({ "external": null })),
    )
    .await;
    assert_eq!(v["external"], Value::Null, "{v}");
    // 建组时也能给 external；改名撞名 409 name_taken
    let (st, g3) =
        json(as_user(c.post(&groups), "alice").json(&json!({ "name": "三组", "external": "ops" })))
            .await;
    assert_eq!(st, 201, "{g3}");
    assert_eq!(g3["external"], "ops");
    let (st, e) = json(
        as_user(
            c.patch(s.api(&format!("/groups/{}", g3["id"].as_str().unwrap()))),
            "alice",
        )
        .json(&json!({ "name": "设计" })),
    )
    .await;
    assert_eq!(st, 409, "{e}");
    assert_eq!(e["error"]["code"], "name_taken");

    // 授权给组：组员能看，移出组后看不到
    let secret = new_page(&s, &c, "alice", None, "设计稿").await;
    let (st, a) = put_access(
        &s,
        &c,
        "alice",
        &secret,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "group", "id": gid, "role": "editor" }] }),
    )
    .await;
    assert_eq!(st, 200, "{a}");
    let g = a["grants"]
        .as_array()
        .unwrap()
        .iter()
        .find(|g| g["type"] == "group")
        .unwrap()
        .clone();
    assert_eq!(g["name"], "设计");
    assert_eq!(g["members"], 1);
    let (_, pg) = get(&s, &c, "carol", &format!("/pages/{secret}")).await;
    assert_eq!(pg["my_role"], "editor");
    let (st, _) = get(&s, &c, "erin", &format!("/pages/{secret}")).await;
    assert_eq!(st, 404);
    let (st, _) = json(as_user(c.delete(member(&gid, &carol)), "alice")).await;
    assert_eq!(st, 200);
    let (st, _) = get(&s, &c, "carol", &format!("/pages/{secret}")).await;
    assert_eq!(st, 404, "移出组后看不到");
    json(as_user(c.put(member(&gid, &carol)), "alice")).await;
    let (st, _) = get(&s, &c, "carol", &format!("/pages/{secret}")).await;
    assert_eq!(st, 200);

    // 删组：授权一起删
    let (st, _) = json(as_user(c.delete(s.api(&format!("/groups/{gid}"))), "bob")).await;
    assert_eq!(st, 403);
    let (st, _) = json(as_user(c.delete(s.api(&format!("/groups/{gid}"))), "alice")).await;
    assert_eq!(st, 204);
    let (_, a) = get(&s, &c, "alice", &format!("/pages/{secret}/access")).await;
    assert!(
        a["grants"]
            .as_array()
            .unwrap()
            .iter()
            .all(|g| g["type"] != "group"),
        "{a}"
    );
    let (st, _) = get(&s, &c, "carol", &format!("/pages/{secret}")).await;
    assert_eq!(st, 404);

    // 移出工作区：组成员身份、直接授权一起删
    let (_, g2) = json(as_user(c.post(&groups), "alice").json(&json!({ "name": "二组" }))).await;
    let g2 = g2["id"].as_str().unwrap().to_string();
    json(as_user(c.put(member(&g2, &erin)), "alice")).await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &secret,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": erin, "role": "viewer" }] }),
    )
    .await;
    assert_eq!(st, 200);
    let (st, _) = json(as_user(
        c.delete(s.api(&format!("/workspaces/{ws}/members/{erin}"))),
        "alice",
    ))
    .await;
    assert_eq!(st, 204);
    let (_, d) = json(as_user(c.get(s.api(&format!("/groups/{g2}"))), "alice")).await;
    assert_eq!(d["members"].as_array().map(Vec::len), Some(0), "{d}");
    let (_, a) = get(&s, &c, "alice", &format!("/pages/{secret}/access")).await;
    assert!(
        a["grants"]
            .as_array()
            .unwrap()
            .iter()
            .all(|g| g["id"] != erin.as_str()),
        "{a}"
    );
    s.stop().await;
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
        o.lock().unwrap().push(("<end>".into(), Value::Null));
    });
    out
}

async fn sse(s: &Server, c: &reqwest::Client, user: &str) -> Arc<Mutex<Vec<(String, Value)>>> {
    let res = as_user(
        c.get(s.api(&format!("/workspaces/{}/events", s.ws_id()))),
        user,
    )
    .send()
    .await
    .unwrap();
    assert_eq!(res.status(), 200);
    let ev = collect_sse(res);
    // 等订阅建好
    tokio::time::sleep(Duration::from_millis(150)).await;
    ev
}

fn names(ev: &Arc<Mutex<Vec<(String, Value)>>>) -> Vec<(String, Value)> {
    ev.lock().unwrap().clone()
}

/// 3. 事件按节点过滤；访问设置变了、组员变了、成员被移出时发 resync；被移出的人事件流结束。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn events_filtered_and_resync() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    let (bob, carol) = (ids[1].clone(), ids[2].clone());
    let open = new_page(&s, &c, "alice", None, "公开").await;
    let secret = new_page(&s, &c, "alice", None, "机密").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &secret,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": bob, "role": "viewer" }] }),
    )
    .await;
    assert_eq!(st, 200);

    let ev_b = sse(&s, &c, "bob").await;
    let ev_c = sse(&s, &c, "carol").await;
    for (id, t) in [(&secret, "机密改名"), (&open, "公开改名")] {
        let (st, _) = json(
            as_user(c.patch(s.api(&format!("/pages/{id}"))), "alice").json(&json!({ "title": t })),
        )
        .await;
        assert_eq!(st, 200);
    }
    eventually("bob 收到两条改名", async || {
        names(&ev_b)
            .iter()
            .filter(|(n, d)| {
                n == "page.updated" && (d["id"] == secret.as_str() || d["id"] == open.as_str())
            })
            .count()
            >= 2
    })
    .await;
    eventually("carol 收到公开的改名", async || {
        names(&ev_c)
            .iter()
            .any(|(n, d)| n == "page.updated" && d["id"] == open.as_str())
    })
    .await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(
        !names(&ev_c)
            .iter()
            .any(|(_, d)| d.to_string().contains(&secret)),
        "carol 不该收到机密页面的事件：{:?}",
        names(&ev_c)
    );

    // 访问设置变了：每个订阅者都收到 resync
    let before_b = names(&ev_b).len();
    let before_c = names(&ev_c).len();
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &secret,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": carol, "role": "viewer" }] }),
    )
    .await;
    assert_eq!(st, 200);
    let t0 = std::time::Instant::now();
    eventually("两人都收到 resync", async || {
        names(&ev_b)[before_b..].iter().any(|(n, _)| n == "resync")
            && names(&ev_c)[before_c..].iter().any(|(n, _)| n == "resync")
    })
    .await;
    assert!(t0.elapsed() < Duration::from_secs(2), "2 秒内");
    // 现在 carol 收得到，bob 收不到
    let (st, _) = json(
        as_user(c.patch(s.api(&format!("/pages/{secret}"))), "alice")
            .json(&json!({ "title": "再改" })),
    )
    .await;
    assert_eq!(st, 200);
    eventually("carol 收到机密的改名", async || {
        names(&ev_c)
            .iter()
            .any(|(n, d)| n == "page.updated" && d["id"] == secret.as_str() && d["title"] == "再改")
    })
    .await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(
        !names(&ev_b)
            .iter()
            .any(|(n, d)| n == "page.updated" && d["title"] == "再改"),
        "bob 已经看不到了"
    );

    // 组员变了也 resync
    let (_, g) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/groups"))), "alice")
            .json(&json!({ "name": "组" })),
    )
    .await;
    let gid = g["id"].as_str().unwrap();
    let before_b = names(&ev_b).len();
    let (st, _) = json(as_user(
        c.put(s.api(&format!("/groups/{gid}/members/{bob}"))),
        "alice",
    ))
    .await;
    assert_eq!(st, 200);
    eventually("组员变了 resync", async || {
        names(&ev_b)[before_b..].iter().any(|(n, _)| n == "resync")
    })
    .await;

    // 成员被移出：别人收到 resync，他自己的事件流结束
    let before_b = names(&ev_b).len();
    let (st, _) = json(as_user(
        c.delete(s.api(&format!("/workspaces/{ws}/members/{carol}"))),
        "alice",
    ))
    .await;
    assert_eq!(st, 204);
    eventually("移出成员后 resync", async || {
        names(&ev_b)[before_b..].iter().any(|(n, _)| n == "resync")
    })
    .await;
    eventually("carol 的事件流结束", async || {
        names(&ev_c).iter().any(|(n, _)| n == "<end>")
    })
    .await;
    s.stop().await;
}

type Ws =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn ws_connect(url: &str, user: &str) -> Ws {
    let mut req = url.into_client_request().unwrap();
    let h = req.headers_mut();
    h.insert("X-OAD-Secret", SECRET.parse().unwrap());
    h.insert("X-OAD-User-Id", user.parse().unwrap());
    h.insert("X-OAD-User-Name", user.parse().unwrap());
    tokio_tungstenite::connect_async(req).await.unwrap().0
}

/// 等到连接被关，返回关闭码（没有关闭帧时是 None）。超时算失败。
async fn closed_with(ws: &mut Ws, within: Duration) -> Option<(u16, String)> {
    tokio::time::timeout(within, async {
        loop {
            match ws.next().await {
                Some(Ok(WsMsg::Close(f))) => {
                    return f.map(|f| (u16::from(f.code), f.reason.to_string()));
                }
                Some(Ok(_)) => {}
                _ => return None,
            }
        }
    })
    .await
    .expect("连接没有在时限内关掉")
}

/// 一段时间里连接没被关（收到的别的消息跳过）。
async fn stays_open(ws: &mut Ws, d: Duration) {
    let r = tokio::time::timeout(d, async {
        loop {
            match ws.next().await {
                Some(Ok(WsMsg::Close(f))) => return format!("被关了：{f:?}"),
                Some(Ok(_)) => {}
                other => return format!("断了：{other:?}"),
            }
        }
    })
    .await;
    if let Ok(why) = r {
        panic!("{why}");
    }
}

/// 4. 已经连着的同步、room：权限收回 2 秒内用 4404 关；能写变只能看时普通地关（重连后只读）；不相干的变化不影响。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn revoke_closes_sync_and_room() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    let bob = ids[1].clone();
    let page = new_page(&s, &c, "alice", None, "协作").await;
    let grant = |role: &str| json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": bob, "role": role }] });
    let (st, _) = put_access(&s, &c, "alice", &page, grant("editor")).await;
    assert_eq!(st, 200);

    // 同步：bob 连上
    let mut w = ws_connect(&s.ws(&page), "bob").await;
    w.send(WsMsg::Binary(
        yrs::sync::Message::Sync(yrs::sync::SyncMessage::SyncStep1(Default::default()))
            .encode_v1()
            .into(),
    ))
    .await
    .unwrap();
    // 不相干的改动（别的页面的设置）：不断开
    let other = new_page(&s, &c, "alice", None, "别的").await;
    put_access(
        &s,
        &c,
        "alice",
        &other,
        json!({ "inherit": false, "general": "view" }),
    )
    .await;
    stays_open(&mut w, Duration::from_millis(500)).await;
    // editor → viewer：普通地关（客户端重连后只读）
    put_access(&s, &c, "alice", &page, grant("viewer")).await;
    let code = closed_with(&mut w, Duration::from_secs(2)).await;
    assert!(code.as_ref().is_none_or(|(c, _)| *c != 4404), "{code:?}");
    // 重连（只读）后收回：4404
    let mut w = ws_connect(&s.ws(&page), "bob").await;
    w.send(WsMsg::Binary(
        yrs::sync::Message::Sync(yrs::sync::SyncMessage::SyncStep1(Default::default()))
            .encode_v1()
            .into(),
    ))
    .await
    .unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    let t0 = std::time::Instant::now();
    put_access(
        &s,
        &c,
        "alice",
        &page,
        json!({ "inherit": false, "general": "none", "grants": [] }),
    )
    .await;
    let code = closed_with(&mut w, Duration::from_secs(2)).await;
    assert_eq!(code, Some((4404, "not_found".to_string())));
    assert!(t0.elapsed() < Duration::from_secs(2));
    // 再连：升级后发 permission-denied（not_found）
    let mut y = YClient::new(7);
    y.connect(
        &s.ws(&page),
        &[
            ("X-OAD-Secret", SECRET),
            ("X-OAD-User-Id", "bob"),
            ("X-OAD-User-Name", "bob"),
        ],
    )
    .await;
    eventually("被拒", async || y.state.lock().unwrap().denied.is_some()).await;
    assert_eq!(y.state.lock().unwrap().denied.as_deref(), Some("not_found"));

    // room：被移出工作区 → 4404
    let (st, a) = json(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/artifacts"))), "alice").json(&json!({
            "title": "白板",
            "files": [{ "path": "index.html", "content": "<!DOCTYPE html><html><body>x</body></html>" }],
            "capabilities": { "room": {} }
        })),
    )
    .await;
    assert_eq!(st, 201, "{a}");
    let art = a["id"].as_str().unwrap().to_string();
    let room_url = format!("ws://{}/api/v1/artifacts/{art}/room", s.addr);
    let mut r = ws_connect(&room_url, "bob").await;
    let welcome = tokio::time::timeout(Duration::from_secs(5), r.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(welcome.to_string().contains("welcome"), "{welcome}");
    // 作品设成 bob 看不到
    let t0 = std::time::Instant::now();
    put_access(
        &s,
        &c,
        "alice",
        &art,
        json!({ "inherit": false, "general": "none", "grants": [] }),
    )
    .await;
    let code = closed_with(&mut r, Duration::from_secs(2)).await;
    assert_eq!(code, Some((4404, "not_found".to_string())));
    assert!(t0.elapsed() < Duration::from_secs(2));
    // 移出工作区：同步连接也 4404
    put_access(&s, &c, "alice", &art, json!({ "inherit": true })).await;
    let mut r = ws_connect(&room_url, "carol").await;
    tokio::time::timeout(Duration::from_secs(5), r.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let carol = ids[2].clone();
    json(as_user(
        c.delete(s.api(&format!("/workspaces/{ws}/members/{carol}"))),
        "alice",
    ))
    .await;
    let code = closed_with(&mut r, Duration::from_secs(2)).await;
    assert_eq!(code, Some((4404, "not_found".to_string())));
    s.stop().await;
}

/// 4b. 连上的同时收回权限（M5 安全修复）：同步和 room 都是先订阅权限变化、再查一次权限、再进服务，
/// 升级前那次检查之后收回的也看得到——连接要么被拒，要么很快被关，不会留着。
/// （竞态：修之前不一定每次都失败；修之后每次都要过。）
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn revoke_while_connecting_is_not_missed() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob"]).await;
    let bob = ids[1].clone();
    let grant = json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": bob, "role": "editor" }] });
    let revoked = json!({ "inherit": false, "general": "none", "grants": [] });
    for i in 0..8 {
        let page = new_page(&s, &c, "alice", None, &format!("竞态 {i}")).await;
        let (st, _) = put_access(&s, &c, "alice", &page, grant.clone()).await;
        assert_eq!(st, 200);
        let url = s.ws(&page);
        let (mut w, (st, _)) = tokio::join!(
            ws_connect(&url, "bob"),
            put_access(&s, &c, "alice", &page, revoked.clone())
        );
        assert_eq!(st, 200);
        closed_with(&mut w, Duration::from_secs(3)).await;
    }
    for i in 0..4 {
        let (st, a) = json(
            as_user(c.post(s.api(&format!("/workspaces/{ws}/artifacts"))), "alice").json(&json!({
                "title": format!("白板 {i}"),
                "files": [{ "path": "index.html", "content": "<!DOCTYPE html><html><body>x</body></html>" }],
                "capabilities": { "room": {} }
            })),
        )
        .await;
        assert_eq!(st, 201, "{a}");
        let art = a["id"].as_str().unwrap().to_string();
        let (st, _) = put_access(&s, &c, "alice", &art, grant.clone()).await;
        assert_eq!(st, 200);
        let url = format!("ws://{}/api/v1/artifacts/{art}/room", s.addr);
        let (mut r, (st, _)) = tokio::join!(
            ws_connect(&url, "bob"),
            put_access(&s, &c, "alice", &art, revoked.clone())
        );
        assert_eq!(st, 200);
        closed_with(&mut r, Duration::from_secs(3)).await;
    }
    s.stop().await;
}

/// 上传一个文件，返回 (id, url)。
async fn upload(s: &Server, c: &reqwest::Client, user: &str, name: &str) -> (String, String) {
    let form = reqwest::multipart::Form::new().part(
        "file",
        reqwest::multipart::Part::bytes(b"hello world".to_vec()).file_name(name.to_string()),
    );
    let (st, f) = json(
        as_user(
            c.post(s.api(&format!("/workspaces/{}/files", s.ws_id()))),
            user,
        )
        .multipart(form),
    )
    .await;
    assert_eq!(st, 201, "{f}");
    (
        f["id"].as_str().unwrap().to_string(),
        f["url"].as_str().unwrap().to_string(),
    )
}

/// 5. 文件：能看到引用它的节点、上传者、管理员能读；还没被引用的只有上传者和管理员；签名、链接卡片同样。
/// 搜索、回收站、最近也只给看得到的。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn files_search_and_trash_follow_access() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    let bob = ids[1].clone();
    let secret = new_page(&s, &c, "alice", None, "机密").await;
    let (fid, url) = upload(&s, &c, "alice", "plan.txt").await;
    let (st, v) = json(
        as_user(c.put(s.api(&format!("/pages/{secret}/content"))), "alice").json(&json!({
            "markdown": format!("紫罗兰计划的细节\n\n[附件]({url})\n")
        })),
    )
    .await;
    assert!(st == 200 || st == 204, "{v}");
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &secret,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": bob, "role": "viewer" }] }),
    )
    .await;
    assert_eq!(st, 200);
    // 等搜索索引（也记 file_refs）
    let search = |u: &'static str| {
        let c = c.clone();
        let url = s.api(&format!(
            "/workspaces/{ws}/search?q={}",
            urlencoding("紫罗兰")
        ));
        async move { json(as_user(c.get(url), u)).await.1 }
    };
    eventually("bob 搜得到", async || {
        search("bob").await["results"]
            .as_array()
            .is_some_and(|a| !a.is_empty())
    })
    .await;
    let r = search("carol").await;
    assert_eq!(r["results"].as_array().map(Vec::len), Some(0), "{r}");

    let file = s.api(&format!("/files/{fid}"));
    for (who, want) in [("alice", 200), ("bob", 200), ("carol", 404)] {
        let st = as_user(c.get(&file), who).send().await.unwrap().status();
        assert_eq!(st, want, "{who}");
    }
    let (_, sig) = json(
        as_user(c.post(s.api("/files/sign")), "carol").json(&json!({ "urls": [url.clone()] })),
    )
    .await;
    assert!(!sig.to_string().contains("sig="), "看不到的不签名：{sig}");
    let (_, sig) =
        json(as_user(c.post(s.api("/files/sign")), "bob").json(&json!({ "urls": [url.clone()] })))
            .await;
    assert!(sig.to_string().contains("sig="), "{sig}");
    let (st, _) = json(as_user(
        c.get(s.api(&format!("/unfurl?url={}", urlencoding(&url)))),
        "carol",
    ))
    .await;
    assert_eq!(st, 404);

    // 还没被引用的：上传者、管理员能读，别人不能
    let (fid2, _) = upload(&s, &c, "bob", "draft.txt").await;
    let file2 = s.api(&format!("/files/{fid2}"));
    for (who, want) in [("alice", 200), ("bob", 200), ("carol", 404)] {
        let st = as_user(c.get(&file2), who).send().await.unwrap().status();
        assert_eq!(st, want, "{who}");
    }

    // 回收站：看不到的不列
    let child = new_page(&s, &c, "alice", Some(&secret), "机密的子页").await;
    let (st, _) = json(as_user(
        c.delete(s.api(&format!("/pages/{child}"))),
        "alice",
    ))
    .await;
    assert_eq!(st, 200);
    let trash = |u: &'static str| {
        let c = c.clone();
        let url = s.api(&format!("/workspaces/{ws}/trash"));
        async move { json(as_user(c.get(url), u)).await.1 }
    };
    assert!(trash("alice").await.to_string().contains(&child));
    assert!(!trash("carol").await.to_string().contains(&child));
    let (st, _) = json(as_user(
        c.post(s.api(&format!("/trash/{child}/restore"))),
        "carol",
    ))
    .await;
    assert_eq!(st, 404);
    let (st, _) = json(as_user(
        c.post(s.api(&format!("/trash/{child}/restore"))),
        "bob",
    ))
    .await;
    assert_eq!(st, 403, "能看不能写");
    s.stop().await;
}

fn urlencoding(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

/// 6. 通知：提到看不到的人照常记、不发通知；agent 看不到就不叫；收回后收件箱里不再给。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn notifications_follow_access() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    let (bob, carol) = (ids[1].clone(), ids[2].clone());
    let (agent, token, _) = make_agent(
        as_user(c.post(s.api(&format!("/workspaces/{ws}/agents"))), "alice"),
        "助手",
        "write",
        None,
    )
    .await;
    let secret = new_page(&s, &c, "alice", None, "机密").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &secret,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": bob, "role": "viewer" }] }),
    )
    .await;
    assert_eq!(st, 200);
    let (st, t) = json(
        as_user(c.post(s.api(&format!("/pages/{secret}/comments"))), "alice").json(&json!({
            "body": format!("@[bob](user:{bob}) @[carol](user:{carol}) @[助手](agent:{agent}) 看看")
        })),
    )
    .await;
    assert_eq!(st, 201, "{t}");
    assert!(
        t["comments"][0]["body"].as_str().unwrap().contains("carol"),
        "照常记下"
    );
    let inbox = |u: &'static str| {
        let c = c.clone();
        let url = s.api("/me/notifications");
        async move { json(as_user(c.get(url), u)).await.1 }
    };
    eventually("bob 收到", async || {
        inbox("bob").await["notifications"]
            .as_array()
            .is_some_and(|a| !a.is_empty())
    })
    .await;
    assert_eq!(
        inbox("carol").await["notifications"]
            .as_array()
            .unwrap()
            .len(),
        0
    );
    let notes = |tok: String| {
        let c = c.clone();
        let url = s.api("/agent/notifications");
        async move {
            json(c.get(url).bearer_auth(tok)).await.1["notifications"]
                .as_array()
                .cloned()
                .unwrap_or_default()
        }
    };
    assert!(notes(token.clone()).await.is_empty(), "看不到的 agent 不叫");

    // 收回 bob：之前的通知不再给，未读数也不算它
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &secret,
        json!({ "inherit": false, "general": "none", "grants": [] }),
    )
    .await;
    assert_eq!(st, 200);
    let b = inbox("bob").await;
    assert_eq!(b["notifications"].as_array().unwrap().len(), 0, "{b}");
    assert_eq!(b["unread"], 0, "{b}");

    // 授给 agent 以后再提到：叫它
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &secret,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "agent", "id": agent, "role": "editor" }] }),
    )
    .await;
    assert_eq!(st, 200);
    let (st, _) = json(
        as_user(c.post(s.api(&format!("/pages/{secret}/comments"))), "alice")
            .json(&json!({ "body": format!("@[助手](agent:{agent}) 这次能看了") })),
    )
    .await;
    assert_eq!(st, 201);
    let got = notes(token.clone()).await;
    assert_eq!(got.len(), 1, "{got:?}");
    // 再收回：还没处理的那条不再给（标成处理完）
    put_access(
        &s,
        &c,
        "alice",
        &secret,
        json!({ "inherit": false, "general": "none", "grants": [] }),
    )
    .await;
    assert!(notes(token.clone()).await.is_empty());
    // MCP：看不到的页面报“不存在”
    let m = mcp_client(&s, &token).await.unwrap();
    let (t, err) = call(&m, "read_page", json!({ "page_id": secret })).await;
    assert!(err && t.contains("不存在"), "{t}");
    let (t, err) = call(&m, "list_pages", json!({})).await;
    assert!(!err && !t.contains(&secret), "{t}");
    s.stop().await;
}

/// 7. 关系列指到看不到的库：只给 { id, hidden: true }；查询、导出、MCP 的显示写“无权查看”。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn relation_to_hidden_database() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    users(&s, &c, &["alice", "carol"]).await;
    let mk = |title: &str| {
        let c = c.clone();
        let url = s.api(&format!("/workspaces/{ws}/databases"));
        let body =
            json!({ "title": title, "schema": { "props": [{ "name": "名称", "type": "title" }] } });
        async move {
            let (st, v) = json(as_user(c.post(url), "alice").json(&body)).await;
            assert_eq!(st, 201, "{v}");
            v["page"]["id"].as_str().unwrap().to_string()
        }
    };
    let projects = mk("项目").await;
    let tasks = mk("任务").await;
    let (st, v) = json(
        as_user(
            c.patch(s.api(&format!("/databases/{tasks}/schema"))),
            "alice",
        )
        .json(&json!({
            "ops": [{ "op": "add", "name": "项目", "type": "relation", "db_id": projects }]
        })),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    let (_, v) = json(
        as_user(
            c.post(s.api(&format!("/databases/{projects}/rows"))),
            "alice",
        )
        .json(&json!({ "rows": [{ "props": { "名称": "绝密项目" } }] })),
    )
    .await;
    let prow = v["ids"][0].as_str().unwrap().to_string();
    let (st, v) = json(
        as_user(c.post(s.api(&format!("/databases/{tasks}/rows"))), "alice")
            .json(&json!({ "rows": [{ "props": { "名称": "写报告", "项目": "绝密项目" } }] })),
    )
    .await;
    assert_eq!(st, 201, "{v}");
    let (_, meta) = get(&s, &c, "alice", &format!("/databases/{tasks}")).await;
    let key = meta["schema"]["props"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["name"] == "项目")
        .unwrap()["key"]
        .as_str()
        .unwrap()
        .to_string();
    // 还看得到：正常
    let (_, rows) = get(&s, &c, "carol", &format!("/databases/{tasks}/rows")).await;
    assert_eq!(rows["rows"][0]["props"][&key], json!([prow]));
    // 项目库设成只有 alice
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &projects,
        json!({ "inherit": false, "general": "none", "grants": [] }),
    )
    .await;
    assert_eq!(st, 200);
    let (_, rows) = get(&s, &c, "carol", &format!("/databases/{tasks}/rows")).await;
    assert_eq!(
        rows["rows"][0]["props"][&key],
        json!([{ "id": prow, "hidden": true }])
    );
    let (_, q) = json(
        as_user(c.post(s.api(&format!("/databases/{tasks}/query"))), "carol").json(&json!({})),
    )
    .await;
    assert!(!q.to_string().contains("绝密项目"), "{q}");
    assert_eq!(
        q["rows"][0]["props"][&key],
        json!([{ "id": prow, "hidden": true }])
    );
    let csv = as_user(
        c.get(s.api(&format!("/databases/{tasks}/export.csv"))),
        "carol",
    )
    .send()
    .await
    .unwrap()
    .text()
    .await
    .unwrap();
    assert!(
        !csv.contains("绝密项目") && csv.contains("无权查看"),
        "{csv}"
    );
    // alice 照常
    let (_, rows) = get(&s, &c, "alice", &format!("/databases/{tasks}/rows")).await;
    assert_eq!(rows["rows"][0]["props"][&key], json!([prow]));
    s.stop().await;
}

/// 8. 公开链接：建、撤要 full；带子页面时，有自己访问设置的子页面不在分享里。orphan：上级看不到时给 orphan。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn shares_and_orphans() {
    let dir = tempfile::tempdir().unwrap();
    let s = header_server(dir.path()).await;
    let c = http();
    let ws = s.ws_id();
    let ids = users(&s, &c, &["alice", "bob", "carol"]).await;
    let (bob, carol) = (ids[1].clone(), ids[2].clone());
    let root = new_page(&s, &c, "alice", None, "手册").await;
    let open_child = new_page(&s, &c, "alice", Some(&root), "公开的章节").await;
    let private_child = new_page(&s, &c, "alice", Some(&root), "内部的章节").await;
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &private_child,
        json!({ "inherit": false, "general": "none", "grants": [{ "type": "user", "id": carol, "role": "viewer" }] }),
    )
    .await;
    assert_eq!(st, 200);
    // bob 在“手册”上只有 editor（不是 full）：不能分享
    let (st, _) = put_access(
        &s,
        &c,
        "alice",
        &root,
        json!({ "inherit": false, "general": "view", "grants": [{ "type": "user", "id": bob, "role": "editor" }] }),
    )
    .await;
    assert_eq!(st, 200);
    let share = s.api(&format!("/pages/{root}/share"));
    let (st, _) =
        json(as_user(c.post(&share), "bob").json(&json!({ "include_children": true }))).await;
    assert_eq!(st, 403);
    let (st, sh) =
        json(as_user(c.post(&share), "alice").json(&json!({ "include_children": true }))).await;
    assert!(st == 200 || st == 201, "{sh}");
    let url = sh["url"].as_str().unwrap().to_string();
    let token = url.rsplit('/').next().unwrap().to_string();
    let base = format!("http://{}/s/{token}", s.addr);
    let html = c.get(&base).send().await.unwrap().text().await.unwrap();
    assert!(html.contains("公开的章节"), "继承的子页面在分享里");
    assert!(!html.contains("内部的章节"), "有自己设置的子页面不列");
    let st = c
        .get(format!("{base}/{private_child}"))
        .send()
        .await
        .unwrap()
        .status();
    assert_eq!(st, 404);
    let st = c
        .get(format!("{base}/{open_child}"))
        .send()
        .await
        .unwrap()
        .status();
    assert_eq!(st, 200);
    let (st, _) = json(as_user(c.delete(&share), "bob")).await;
    assert_eq!(st, 403);

    // orphan：carol 看不到“手册”（view → 她是 viewer，看得到）；改成 none 后“内部的章节”是 orphan
    put_access(
        &s,
        &c,
        "alice",
        &root,
        json!({ "inherit": false, "general": "none", "grants": [] }),
    )
    .await;
    let (_, list) = get(&s, &c, "carol", &format!("/workspaces/{ws}/pages")).await;
    let list = list["pages"].as_array().unwrap();
    assert_eq!(list.len(), 1, "{list:?}");
    assert_eq!(list[0]["id"], private_child.as_str());
    assert_eq!(list[0]["orphan"], true);
    assert_eq!(list[0]["parent_id"], root.as_str(), "parent_id 照旧");
    let (_, pg) = get(&s, &c, "carol", &format!("/pages/{private_child}")).await;
    assert_eq!(pg["orphan"], true);
    let (_, pg) = get(&s, &c, "alice", &format!("/pages/{private_child}")).await;
    assert!(pg.get("orphan").is_none_or(|o| o != true));
    s.stop().await;
}
