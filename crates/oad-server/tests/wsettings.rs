//! 按工作区的管理员设置（docs/m5-contract.md §5）：谁能看、能改；内容 CSP 白名单（校验、改了马上生效、ETag 跟着变）；
//! sample 按工作区覆盖服务器的配置（key 只能写不能读、换了地址不发服务器的 key、地址只连公网、次数、关掉）；
//! types_install（editors 时编辑者能装、卸，只读和 agent 还是不行）。
mod common;
use common::*;
use oad_core::sample::SampleConfig;
use oad_core::{AuthConfig, NotifyConfig, Role};
use reqwest::header::{AUTHORIZATION, HeaderMap, HeaderValue};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};

fn client(tok: &str) -> reqwest::Client {
    let mut h = HeaderMap::new();
    h.insert(
        AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {tok}")).unwrap(),
    );
    oad_core::notify::install_tls();
    reqwest::Client::builder()
        .no_proxy()
        .default_headers(h)
        .build()
        .unwrap()
}

async fn login(s: &Server, email: &str, pw: &str) -> String {
    let r = http()
        .post(s.api("/auth/login"))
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

async fn user(s: &Server, email: &str, role: Role) -> reqwest::Client {
    s.core
        .add_user(email, email, "password-123", Some(role))
        .await
        .unwrap();
    client(&login(s, email, "password-123").await)
}

/// 所有者 + 管理员、编辑、只读。
async fn setup(s: &Server) -> [reqwest::Client; 4] {
    s.core
        .ensure_admin("owner@example.com", "owner-password")
        .await
        .unwrap();
    let owner = client(&login(s, "owner@example.com", "owner-password").await);
    [
        owner,
        user(s, "admin@example.com", Role::Admin).await,
        user(s, "editor@example.com", Role::Editor).await,
        user(s, "viewer@example.com", Role::Viewer).await,
    ]
}

async fn patch(c: &reqwest::Client, s: &Server, body: Value) -> (u16, Value) {
    json(
        c.patch(s.api(&format!("/workspaces/{}/settings", s.ws_id())))
            .json(&body),
    )
    .await
}

async fn get(c: &reqwest::Client, s: &Server) -> (u16, Value) {
    json(c.get(s.api(&format!("/workspaces/{}/settings", s.ws_id())))).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn access_and_csp() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::Local, fast_hub()).await;
    let [owner, admin, editor, viewer] = setup(&s).await;
    let ws = s.ws_id();

    // 默认：用服务器的
    let (st, v) = get(&owner, &s).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["content_csp_sources"], Value::Null);
    assert!(
        v["content_csp_default"]
            .as_array()
            .unwrap()
            .contains(&json!("https://cdn.jsdelivr.net"))
    );
    assert_eq!(v["types_install"], "admins");
    assert_eq!(
        v["sample"],
        json!({ "enabled": false, "base_url": null, "model": null, "api_key_set": false, "rate": "20/min", "overridden": [] })
    );

    // 谁能看、能改：所有者、管理员；编辑、只读、agent 403；没登录 401
    assert_eq!(get(&admin, &s).await.0, 200);
    assert_eq!(patch(&admin, &s, json!({})).await.0, 200);
    for c in [&editor, &viewer] {
        assert_eq!(get(c, &s).await.0, 403);
        assert_eq!(
            patch(c, &s, json!({ "types_install": "editors" })).await.0,
            403
        );
    }
    let (_, agent_tok, _) = make_agent(
        owner.post(s.api(&format!("/workspaces/{ws}/agents"))),
        "a",
        "write",
        None,
    )
    .await;
    assert_eq!(get(&client(&agent_tok), &s).await.0, 403);
    assert_eq!(patch(&client(&agent_tok), &s, json!({})).await.0, 403);
    assert_eq!(
        json(http().get(s.api(&format!("/workspaces/{ws}/settings"))))
            .await
            .0,
        401
    );
    assert!(matches!(
        json(owner.get(s.api("/workspaces/nope/settings"))).await.0,
        403 | 404
    ));
    // 认不出的字段、类型不对：400
    assert_eq!(patch(&owner, &s, json!({ "nope": 1 })).await.0, 400);
    assert_eq!(
        patch(&owner, &s, json!({ "types_install": "everyone" }))
            .await
            .0,
        400
    );
    assert_eq!(
        patch(
            &owner,
            &s,
            json!({ "content_csp_sources": "https://a.com" })
        )
        .await
        .0,
        400
    );
    assert_eq!(
        patch(&owner, &s, json!({ "sample": { "nope": 1 } }))
            .await
            .0,
        400
    );

    // CSP 白名单：每项都检查，一项不对整个不改
    for bad in [
        "*",
        "data:",
        "'unsafe-inline'",
        "https://*.com",
        "http://cdn.example.com",
        "https://cdn.example.com/x.js",
        "https://cdn.example.com; script-src *",
    ] {
        let (st, e) = patch(
            &owner,
            &s,
            json!({ "content_csp_sources": ["https://ok.example.com", bad] }),
        )
        .await;
        assert_eq!(st, 400, "{bad}");
        assert_eq!(e["error"]["code"], "bad_request", "{e}");
    }
    let many: Vec<String> = (0..51)
        .map(|i| format!("https://a{i}.example.com"))
        .collect();
    assert_eq!(
        patch(&owner, &s, json!({ "content_csp_sources": many }))
            .await
            .0,
        400
    );
    assert_eq!(get(&owner, &s).await.1["content_csp_sources"], Value::Null);
    // 小写、去掉末尾的 /、去重
    let (st, v) = patch(
        &owner,
        &s,
        json!({ "content_csp_sources": ["https://CDN.Example.com/", "https://cdn.example.com", "https://*.fonts.example.org", "http://localhost:5173"] }),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(
        v["content_csp_sources"],
        json!([
            "https://cdn.example.com",
            "https://*.fonts.example.org",
            "http://localhost:5173"
        ])
    );

    // 内容服务马上用新的（ETag 跟着变，旧的 If-None-Match 不会 304）
    let (st, art) = json(
        owner
            .post(s.api(&format!("/workspaces/{ws}/artifacts")))
            .json(&json!({ "title": "看板", "files": [{ "path": "index.html", "content": "<h1>x</h1>" }] })),
    )
    .await;
    assert_eq!(st, 201, "{art}");
    let id = art["id"].as_str().unwrap();
    let (_, tk) = json(owner.get(s.api(&format!("/artifacts/{id}/ticket")))).await;
    let url = tk["url"].as_str().unwrap().to_string();
    let fetch = |etag: Option<String>| {
        let url = url.clone();
        async move {
            let mut r = http().get(&url);
            if let Some(e) = etag {
                r = r.header("if-none-match", e);
            }
            let r = r.send().await.unwrap();
            let h = |k: &str| {
                r.headers()
                    .get(k)
                    .map(|v| v.to_str().unwrap().to_string())
                    .unwrap_or_default()
            };
            (
                r.status().as_u16(),
                h("content-security-policy"),
                h("etag"),
                h("cache-control"),
            )
        }
    };
    let (st, csp, etag1, cc) = fetch(None).await;
    assert_eq!(st, 200);
    assert!(
        csp.contains("https://cdn.example.com https://*.fonts.example.org http://localhost:5173"),
        "{csp}"
    );
    assert!(!csp.contains("jsdelivr"), "{csp}");
    assert_eq!(cc, "private, no-cache");
    assert_eq!(fetch(Some(etag1.clone())).await.0, 304);
    // 空列表：都不许
    patch(&owner, &s, json!({ "content_csp_sources": [] })).await;
    let (st, csp, etag2, _) = fetch(Some(etag1.clone())).await;
    assert_eq!(st, 200, "白名单改了，旧的 ETag 不算");
    assert_ne!(etag1, etag2);
    assert!(
        !csp.contains("cdn.example.com") && !csp.contains("jsdelivr"),
        "{csp}"
    );
    // null：回到服务器的默认
    let (_, v) = patch(&owner, &s, json!({ "content_csp_sources": null })).await;
    assert_eq!(v["content_csp_sources"], Value::Null);
    let (_, csp, _, _) = fetch(None).await;
    assert!(csp.contains("https://cdn.jsdelivr.net"), "{csp}");
    s.stop().await;
}

type Seen = Arc<Mutex<Vec<(String, Option<String>, Value)>>>;

/// 假的 OpenAI 兼容服务（两个地址各起一个）：记下 (哪个, Authorization, 请求体)。
async fn fake_llm(name: &'static str, seen: Seen) -> String {
    use axum::extract::State;
    use axum::http::HeaderMap;
    async fn chat(
        State((name, seen)): State<(&'static str, Seen)>,
        h: HeaderMap,
        axum::Json(body): axum::Json<Value>,
    ) -> axum::Json<Value> {
        let auth = h
            .get("authorization")
            .map(|v| v.to_str().unwrap().to_string());
        seen.lock().unwrap().push((name.to_string(), auth, body));
        axum::Json(json!({ "choices": [{ "message": { "role": "assistant", "content": name } }] }))
    }
    let app = axum::Router::new()
        .route("/v1/chat/completions", axum::routing::post(chat))
        .with_state((name, seen));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(l, app).await;
    });
    format!("http://{addr}/v1")
}

const ENV_KEY: &str = "sk-env-key-0123456789";
const WS_KEY: &str = "sk-workspace-key-abcdef";

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn sample_override() {
    let dir = tempfile::tempdir().unwrap();
    // webhook 的策略允许连内网（测试的假服务在 127.0.0.1）
    let notify = NotifyConfig {
        allow_private: true,
        ..Default::default()
    };
    let s = Server::start_full(
        dir.path(),
        AuthConfig::Local,
        fast_hub(),
        Default::default(),
        notify,
    )
    .await;
    let [owner, _, editor, _] = setup(&s).await;
    let ws = s.ws_id();
    let seen: Seen = Default::default();
    let env_url = fake_llm("env", seen.clone()).await;
    let ws_url = fake_llm("ws", seen.clone()).await;
    let mut cfg = SampleConfig::new(&env_url, Some(ENV_KEY.into()), "env-model");
    cfg.rate = 20;
    s.core.artifacts.sample.configure(Some(cfg));
    let (st, art) = json(
        owner
            .post(s.api(&format!("/workspaces/{ws}/artifacts")))
            .json(&json!({ "title": "写诗", "files": [{ "path": "index.html", "content": "<h1>x</h1>" }], "capabilities": { "sample": {} } })),
    )
    .await;
    assert_eq!(st, 201, "{art}");
    let id = art["id"].as_str().unwrap().to_string();
    let ask = || async {
        let (st, v) = json(
            editor
                .post(s.api(&format!("/artifacts/{id}/sample")))
                .json(&json!({ "prompt": "写一句" })),
        )
        .await;
        let last = seen.lock().unwrap().last().cloned();
        (st, v, last)
    };
    let feature = || async {
        json(owner.get(s.api(&format!("/artifacts/{id}")))).await.1["features"]["sample"].clone()
    };

    // 没覆盖：服务器的地址、key、模型
    let (st, _, last) = ask().await;
    assert_eq!(st, 200);
    let (who, auth, body) = last.unwrap();
    assert_eq!(
        (who.as_str(), auth.as_deref(), &body["model"]),
        (
            "env",
            Some(format!("Bearer {ENV_KEY}").as_str()),
            &json!("env-model")
        )
    );
    let (_, v) = get(&owner, &s).await;
    assert_eq!(
        v["sample"],
        json!({ "enabled": true, "base_url": env_url, "model": "env-model", "api_key_set": true, "rate": "20/min", "overridden": [] })
    );
    assert!(!v.to_string().contains(ENV_KEY));

    // 只换模型：还是服务器的地址和 key
    let (st, v) = patch(&owner, &s, json!({ "sample": { "model": "ws-model" } })).await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["sample"]["overridden"], json!(["model"]));
    let (_, _, last) = ask().await;
    let (who, auth, body) = last.unwrap();
    assert_eq!(
        (who.as_str(), auth.as_deref(), &body["model"]),
        (
            "env",
            Some(format!("Bearer {ENV_KEY}").as_str()),
            &json!("ws-model")
        )
    );

    // 换了地址、没给 key：服务器的 key 不跟着发过去
    let (st, v) = patch(
        &owner,
        &s,
        json!({ "sample": { "base_url": format!("{ws_url}/") } }),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["sample"]["base_url"], ws_url, "去掉末尾的 /");
    assert_eq!(v["sample"]["api_key_set"], false);
    let (st, _, last) = ask().await;
    assert_eq!(st, 200);
    let (who, auth, _) = last.unwrap();
    assert_eq!((who.as_str(), auth), ("ws", None));
    // 给了工作区的 key：用它；读的时候只说有，读不出来
    let (st, v) = patch(&owner, &s, json!({ "sample": { "api_key": WS_KEY } })).await;
    assert_eq!(st, 200);
    assert_eq!(v["sample"]["api_key_set"], true);
    assert!(!v.to_string().contains(WS_KEY));
    assert!(!get(&owner, &s).await.1.to_string().contains(WS_KEY));
    let (_, _, last) = ask().await;
    let (who, auth, _) = last.unwrap();
    assert_eq!(
        (who.as_str(), auth.as_deref()),
        ("ws", Some(format!("Bearer {WS_KEY}").as_str()))
    );
    // 只改别的项：key 还在
    patch(&owner, &s, json!({ "sample": { "model": "ws-model-2" } })).await;
    let (_, _, last) = ask().await;
    assert_eq!(
        last.unwrap().1.as_deref(),
        Some(format!("Bearer {WS_KEY}").as_str())
    );
    // 地址清掉（空字符串）：回到服务器的地址，key 用工作区自己的（给了就用给了的）
    let (_, v) = patch(
        &owner,
        &s,
        json!({ "sample": { "base_url": "", "api_key": null } }),
    )
    .await;
    assert_eq!(v["sample"]["base_url"], env_url);
    let (_, _, last) = ask().await;
    let (who, auth, _) = last.unwrap();
    assert_eq!(
        (who.as_str(), auth.as_deref()),
        ("env", Some(format!("Bearer {ENV_KEY}").as_str()))
    );

    // 次数：数字或 "N/min"
    let (st, v) = patch(&owner, &s, json!({ "sample": { "rate": "2/min" } })).await;
    assert_eq!(st, 200);
    assert_eq!(v["sample"]["rate"], "2/min");
    // 换了配置就是新的计数
    assert_eq!(ask().await.0, 200);
    assert_eq!(ask().await.0, 200);
    let (st, e, _) = ask().await;
    assert_eq!((st, &e["error"]["code"]), (429, &json!("rate_limited")));
    for bad in [
        json!(0),
        json!(10001),
        json!("abc"),
        json!("5/hour"),
        json!(1.5),
        json!(true),
    ] {
        assert_eq!(
            patch(&owner, &s, json!({ "sample": { "rate": bad } }))
                .await
                .0,
            400,
            "{bad}"
        );
    }
    patch(&owner, &s, json!({ "sample": { "rate": 30 } })).await;

    // 关掉：页面看到 features.sample = false，调用 503
    let (_, v) = patch(&owner, &s, json!({ "sample": { "enabled": false } })).await;
    assert_eq!(v["sample"]["enabled"], false);
    assert_eq!(feature().await, false);
    let (st, e, _) = ask().await;
    assert_eq!((st, &e["error"]["code"]), (503, &json!("not_configured")));
    patch(&owner, &s, json!({ "sample": { "enabled": null } })).await;
    assert_eq!(feature().await, true);

    // 其余的校验
    for (bad, why) in [
        (json!({ "base_url": "ftp://x.example.com" }), "scheme"),
        (
            json!({ "base_url": "https://user:pw@x.example.com/v1" }),
            "带用户名",
        ),
        (
            json!({ "base_url": "https://x.example.com/v1?a=1" }),
            "带 ?",
        ),
        (json!({ "base_url": "https://x.example.com/v1#a" }), "带 #"),
        (json!({ "base_url": "not a url" }), "不是地址"),
        (json!({ "model": "a\nb" }), "控制字符"),
        (json!({ "model": "m".repeat(201) }), "太长"),
        (json!({ "api_key": "sk abc" }), "key 里有空白"),
        (json!({ "enabled": "yes" }), "类型不对"),
    ] {
        assert_eq!(
            patch(&owner, &s, json!({ "sample": bad })).await.0,
            400,
            "{why}"
        );
    }

    // sample: null：全部回到服务器的
    let (_, v) = patch(&owner, &s, json!({ "sample": null })).await;
    assert_eq!(v["sample"]["overridden"], json!([]));
    assert_eq!(v["sample"]["model"], "env-model");
    // 审计里只有字段名
    let (_, a) = json(owner.get(s.api(&format!(
        "/workspaces/{ws}/audit?action=settings.changed&limit=500"
    ))))
    .await;
    assert!(!a.to_string().contains(WS_KEY) && !a.to_string().contains("ws-model"));
    s.stop().await;
}

/// 工作区填的模型地址只连公网（默认的 webhook 策略）；服务器没配模型时打开 sample 要配齐。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn sample_ssrf_and_required() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::Local, fast_hub()).await;
    let [owner, ..] = setup(&s).await;
    for url in [
        "http://127.0.0.1:9/v1",
        "http://localhost/v1",
        "http://10.0.0.8/v1",
        "http://169.254.169.254/latest",
        "http://[::1]/v1",
    ] {
        let (st, e) = patch(
            &owner,
            &s,
            json!({ "sample": { "base_url": url, "model": "m" } }),
        )
        .await;
        assert_eq!(st, 400, "{url}：{e}");
    }
    // 服务器没配：只给 model 不够
    let (st, _) = patch(
        &owner,
        &s,
        json!({ "sample": { "enabled": true, "model": "m" } }),
    )
    .await;
    assert_eq!(st, 400);
    // 地址 + 模型：配齐了（公网地址，测试里不真的去连）
    let (st, v) = patch(
        &owner,
        &s,
        json!({ "sample": { "base_url": "https://llm.example.com/v1", "model": "m", "api_key": "k-1" } }),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    assert_eq!(
        v["sample"],
        json!({ "enabled": true, "base_url": "https://llm.example.com/v1", "model": "m", "api_key_set": true,
            "rate": "20/min", "overridden": ["base_url", "model", "api_key"] })
    );
    s.stop().await;
}

/// 一个最小的类型包（zip）。
fn type_zip(id: &str) -> Vec<u8> {
    use std::io::Write;
    let tj = json!({
        "id": id, "version": "1.0.0", "name": { "zh": "投票", "en": "Poll" },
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
    for (name, data) in files {
        w.start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        w.write_all(&data).unwrap();
    }
    w.finish().unwrap().into_inner()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn types_install() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::Local, fast_hub()).await;
    let [owner, admin, editor, viewer] = setup(&s).await;
    let ws = s.ws_id();
    let install = |c: &reqwest::Client, id: &str| {
        json(
            c.post(s.api(&format!("/workspaces/{ws}/types")))
                .header("content-type", "application/zip")
                .body(type_zip(id)),
        )
    };
    let uninstall = |c: &reqwest::Client, id: &str| {
        json(c.delete(s.api(&format!("/workspaces/{ws}/types/{id}"))))
    };
    let (_, agent_tok, _) = make_agent(
        owner.post(s.api(&format!("/workspaces/{ws}/agents"))),
        "a",
        "write",
        None,
    )
    .await;
    let agent = client(&agent_tok);
    // 默认 admins：管理员行，编辑不行
    assert_eq!(install(&admin, "t-admin").await.0, 201);
    let (st, e) = install(&editor, "t-editor").await;
    assert_eq!(st, 403, "{e}");
    assert_eq!(uninstall(&editor, "t-admin").await.0, 403);
    // editors：编辑能装、能卸；只读、agent 还是不行
    let (st, v) = patch(&owner, &s, json!({ "types_install": "editors" })).await;
    assert_eq!((st, &v["types_install"]), (200, &json!("editors")));
    assert_eq!(install(&editor, "t-editor").await.0, 201);
    assert!(matches!(uninstall(&editor, "t-admin").await.0, 200 | 204));
    assert_eq!(install(&viewer, "t-viewer").await.0, 403);
    assert_eq!(install(&agent, "t-agent").await.0, 403);
    assert_eq!(uninstall(&agent, "t-editor").await.0, 403);
    // 改回 admins：马上生效
    patch(&admin, &s, json!({ "types_install": "admins" })).await;
    assert_eq!(install(&editor, "t-editor-2").await.0, 403);
    assert_eq!(get(&owner, &s).await.1["types_install"], "admins");
    s.stop().await;
}
