//! OIDC 登录（docs/m5-contract.md §3）：本机起一个模拟提供方（发现、JWKS、authorize、token；RS256，钥匙固定写在下面，
//! 不在运行时生成），走完整的授权码 + PKCE 流程。测：账号对应（外部编号、已验证的邮箱、新建）、第一次登录自动加入、
//! 组同步、失败的错误码（state、过期、提供方报错、签名 / nonce / iss / aud / exp / alg、域名、邮箱没验证、不开放注册、
//! 账号冲突）、next 只认本站路径、cookie 的属性、发现文档和 JWKS 有缓存、审计。
mod common;
use axum::extract::{Form, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use common::*;
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use oad_core::AuthConfig;
use oad_core::members::SignupMode;
use oad_core::oidc::OidcConfig;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

/// 测试专用的 RSA 钥匙（2048 位，PKCS#1，openssl 生成一次写在这里）。
const KEY_PEM: &str = "-----BEGIN RSA PRIVATE KEY-----\n\
MIIEpAIBAAKCAQEAjaP0HkxcAiNrkTfNCmo0jSUgtqgkAi10Ke3SDRESwXEWAmtF\n\
mx5UhF37BWrPgdtWmO6IG/X3lK2R2dlrkL8XIthdVzmfgisk4tY13MR23li10lMw\n\
rhj7CgzzRVEU6qhPAhL2We+r3xJjnUTwdU1fS9fihz/tFcSZGBuUy1me8KUb2Btb\n\
oKXgoOLA31g0D/A/FPDBzTscs3oHP9pizd5fjFca4JOFX7oliMEfDaylz8dtBjkd\n\
6DDzG5OUbMF5rTS2zOCHThm5ADNbjfUnLunu9/0d2D7BqPlfEn34umgrk2xtITBG\n\
Mq3SeLMj7gAQtftp/MEF160xrdJ6uumL2wn5AwIDAQABAoIBACuKi6hmu+ASaGZX\n\
W4pIlMgQ8koETTF4LJ4ZFDndFkFuFKCAvoCNZdjdFSYYrBqUxT21EhVaWxYS92Ob\n\
QURZYfDdx2/hcGXxAmFTDXLE2G/IoHg8B5p1ZnK0AXK9Fqt+Ou99ycpi8ZhdDE9T\n\
2oGM2+8yOdpu7eCDs7ZkAC006zW5bsjaT+q7o90vtWjoSYH/4eGzz+bLfGHjonsX\n\
eEpmA0uvqnkfD5FqrOdQJ9zPmgZ2Dl2i6k52VMJsSzXXcvBtYCD5OPuvU/ouceJO\n\
lI2HVe0DfpaZ/RHfigtjdYwnAYh5kfYLMw3R4K2y8OzLurmNxJLN4KhLi7T1u1os\n\
MrNLInECgYEAwmA7uWL9PC1sxzL86Ec/05COtSi1AgdTApAyVNoRt06fgBoX2d73\n\
DSPjFOt/8SNbuPpGjKzlYGtIcfdWFvgwvcnBI0tGXG01n4zRASpBK3YQurw2bkEZ\n\
yOSBNzZx0orP9kAQVRh//ZWgTJghQHNbT/d0fwgm8dIctSmPB1kLnnMCgYEAuoum\n\
keSQPm3p0RRcOyc+JEzTbPJzUjQL3yJjTID7cQ1pjoDN4z3/MEh99ddJboywxIMs\n\
SgrrD6UxfYcHfI32kPHF8NsRbTA4ovF2GOP8G+YWMq6k3dYzKT5+WsjyjwtuScmV\n\
SfsHZKbzA90j0xV9kafLsQ1307qG1bNP6/E2hzECgYEAkD8QM1ylpxHixtUs4Ed3\n\
s050yTXjVhUPYjiWUWffe9RKA6vZhWK0njjCnVTDBrWBrP12e5EXS/1xrrmpVrRq\n\
n31o6gNDvPWCtNuwgxfTcyhT8/AWyK1hMDd7OPkbcO54tDsIo83htdNjOVQwYP76\n\
hZaTCm6HUC/oA/1KWl6Xg8cCgYAMRVlsqWNPp/1EcplqjrdIvgD+Xqh1VNUfFW0A\n\
wE9J7X7vD8v7Ub2ymGIoxMOg0QJjutkz+aniupQZ1MMKT3BTsoO5xz9LNmvTVBzX\n\
oE+aKjV1mgVgTlHJOcIoCKXkAPV9RxRZ7HhdB5peu7I6lWRQK4B7og4q0E9ESWpN\n\
c+2JUQKBgQCIYwzvCxdaLbaX03JdgQWxRNwnQts1GcP8y2wzC1JLF9VevYqrEmxU\n\
2OYfl3Oue9grC3DA4q+EMiiuhv0dvab8gYpUg0aZdCHruf6ggsmcAdKqJnW61Esu\n\
8umzMo9N6ynwzZHzd3aeFphaL/IluwZmdojw065//LAdDrCzUb5UVQ==\n\
-----END RSA PRIVATE KEY-----\n";
/// 上面那把钥匙的公钥模数（JWK 的 n）。
const KEY_N: &str = "jaP0HkxcAiNrkTfNCmo0jSUgtqgkAi10Ke3SDRESwXEWAmtFmx5UhF37BWrPgdtWmO6IG_X3lK2R2dlrkL8XIthdVzmfgisk4tY13MR23li10lMwrhj7CgzzRVEU6qhPAhL2We-r3xJjnUTwdU1fS9fihz_tFcSZGBuUy1me8KUb2BtboKXgoOLA31g0D_A_FPDBzTscs3oHP9pizd5fjFca4JOFX7oliMEfDaylz8dtBjkd6DDzG5OUbMF5rTS2zOCHThm5ADNbjfUnLunu9_0d2D7BqPlfEn34umgrk2xtITBGMq3SeLMj7gAQtftp_MEF160xrdJ6uumL2wn5Aw";
const CLIENT_ID: &str = "oad-test";
/// 带 `:`、`/`、空格：Basic 认证里要先按表单编码（RFC 6749 §2.3.1）
const CLIENT_SECRET: &str = "s3cret:with/odd chars";

fn now() -> i64 {
    oad_core::ids::now_ms() / 1000
}

/// 提供方这次签 id_token 时的花样。
#[derive(Default, Clone)]
struct Tweaks {
    nonce: Option<String>,
    /// `HS256`（拿公钥当 HMAC 密钥）、`none`
    alg: Option<&'static str>,
    /// 签完以后改 payload
    tamper: bool,
    aud: Option<Value>,
    iss: Option<String>,
    exp: Option<i64>,
    /// token 端点直接返回这个状态码
    token_status: Option<u16>,
    no_id_token: bool,
}

#[derive(Default)]
struct Mock {
    issuer: Mutex<String>,
    /// 发现文档里写的 issuer（不给就是真的）
    discovery_issuer: Mutex<Option<String>>,
    claims: Mutex<Value>,
    tweaks: Mutex<Tweaks>,
    /// code → (nonce, code_challenge, redirect_uri)
    codes: Mutex<HashMap<String, (String, String, String)>>,
    discovery_hits: AtomicUsize,
    jwks_hits: AtomicUsize,
    token_hits: AtomicUsize,
}

impl Mock {
    fn set_claims(&self, v: Value) {
        *self.claims.lock().unwrap() = v;
        *self.tweaks.lock().unwrap() = Tweaks::default();
    }
    fn tweak(&self, f: impl FnOnce(&mut Tweaks)) {
        f(&mut self.tweaks.lock().unwrap());
    }
}

/// PEM → DER（jsonwebtoken 没开 use_pem）。
fn key_der() -> Vec<u8> {
    let b64: String = KEY_PEM
        .lines()
        .filter(|l| !l.starts_with("-----"))
        .collect();
    STANDARD.decode(b64).unwrap()
}

fn sign_rs256(claims: &Value) -> String {
    let mut h = Header::new(Algorithm::RS256);
    h.kid = Some("k1".into());
    encode(&h, claims, &EncodingKey::from_rsa_der(&key_der())).unwrap()
}

async fn discovery(State(m): State<Arc<Mock>>) -> Json<Value> {
    m.discovery_hits.fetch_add(1, Ordering::SeqCst);
    let iss = m.issuer.lock().unwrap().clone();
    let shown = m
        .discovery_issuer
        .lock()
        .unwrap()
        .clone()
        .unwrap_or(iss.clone());
    Json(json!({
        "issuer": shown,
        "authorization_endpoint": format!("{iss}/authorize"),
        "token_endpoint": format!("{iss}/token"),
        "jwks_uri": format!("{iss}/jwks"),
        "response_types_supported": ["code"],
        "id_token_signing_alg_values_supported": ["RS256"],
        "token_endpoint_auth_methods_supported": ["client_secret_basic", "client_secret_post"],
        "code_challenge_methods_supported": ["S256"],
    }))
}

async fn jwks(State(m): State<Arc<Mock>>) -> Json<Value> {
    m.jwks_hits.fetch_add(1, Ordering::SeqCst);
    Json(
        json!({ "keys": [{ "kty": "RSA", "kid": "k1", "use": "sig", "alg": "RS256", "n": KEY_N, "e": "AQAB" }] }),
    )
}

async fn authorize(
    State(m): State<Arc<Mock>>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let ok = q.get("response_type").map(String::as_str) == Some("code")
        && q.get("client_id").map(String::as_str) == Some(CLIENT_ID)
        && q.get("code_challenge_method").map(String::as_str) == Some("S256")
        && q.get("scope")
            .is_some_and(|s| s.split(' ').any(|x| x == "openid"))
        && q.contains_key("state")
        && q.contains_key("nonce")
        && q.contains_key("code_challenge");
    if !ok {
        return (StatusCode::BAD_REQUEST, "bad authorize request").into_response();
    }
    let code = format!("code-{}", m.codes.lock().unwrap().len() + 1000);
    let redirect_uri = q["redirect_uri"].clone();
    m.codes.lock().unwrap().insert(
        code.clone(),
        (
            q["nonce"].clone(),
            q["code_challenge"].clone(),
            redirect_uri.clone(),
        ),
    );
    let mut u = reqwest::Url::parse(&redirect_uri).unwrap();
    u.query_pairs_mut()
        .append_pair("code", &code)
        .append_pair("state", &q["state"]);
    (StatusCode::FOUND, [("location", u.to_string())]).into_response()
}

async fn token(
    State(m): State<Arc<Mock>>,
    headers: HeaderMap,
    Form(f): Form<HashMap<String, String>>,
) -> Response {
    m.token_hits.fetch_add(1, Ordering::SeqCst);
    let t = m.tweaks.lock().unwrap().clone();
    if let Some(st) = t.token_status {
        return (StatusCode::from_u16(st).unwrap(), "boom").into_response();
    }
    let bad = |why: &str| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "invalid_grant", "why": why })),
        )
            .into_response()
    };
    // 客户端认证：Basic，两段先按表单编码
    let want = format!(
        "Basic {}",
        STANDARD.encode("oad-test:s3cret%3Awith%2Fodd+chars")
    );
    if headers.get("authorization").and_then(|v| v.to_str().ok()) != Some(want.as_str()) {
        return bad("client auth");
    }
    if f.get("grant_type").map(String::as_str) != Some("authorization_code") {
        return bad("grant_type");
    }
    let Some((nonce, challenge, redirect_uri)) = f
        .get("code")
        .and_then(|c| m.codes.lock().unwrap().remove(c))
    else {
        return bad("code");
    };
    if f.get("redirect_uri") != Some(&redirect_uri) {
        return bad("redirect_uri");
    }
    let verifier = f.get("code_verifier").cloned().unwrap_or_default();
    if URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes())) != challenge {
        return bad("pkce");
    }
    if t.no_id_token {
        return Json(json!({ "access_token": "at", "token_type": "Bearer" })).into_response();
    }
    let iss = m.issuer.lock().unwrap().clone();
    let mut claims = json!({
        "iss": t.iss.clone().unwrap_or(iss),
        "aud": t.aud.clone().unwrap_or(json!(CLIENT_ID)),
        "exp": t.exp.unwrap_or(now() + 300),
        "iat": now(),
        "nonce": t.nonce.clone().unwrap_or(nonce),
    });
    for (k, v) in m.claims.lock().unwrap().as_object().unwrap() {
        claims[k] = v.clone();
    }
    let id_token = match t.alg {
        Some("HS256") => encode(
            &Header::new(Algorithm::HS256),
            &claims,
            &EncodingKey::from_secret(KEY_N.as_bytes()).unwrap(),
        )
        .unwrap(),
        Some("none") => format!(
            "{}.{}.",
            URL_SAFE_NO_PAD.encode(br#"{"alg":"none","typ":"JWT"}"#),
            URL_SAFE_NO_PAD.encode(claims.to_string())
        ),
        _ => {
            let tok = sign_rs256(&claims);
            if t.tamper {
                let parts: Vec<&str> = tok.split('.').collect();
                let mut c2 = claims.clone();
                c2["sub"] = json!("someone-else");
                format!(
                    "{}.{}.{}",
                    parts[0],
                    URL_SAFE_NO_PAD.encode(c2.to_string()),
                    parts[2]
                )
            } else {
                tok
            }
        }
    };
    Json(json!({ "access_token": "at", "token_type": "Bearer", "id_token": id_token }))
        .into_response()
}

async fn start_mock() -> Arc<Mock> {
    let m = Arc::new(Mock::default());
    let app = Router::new()
        .route("/.well-known/openid-configuration", get(discovery))
        .route("/jwks", get(jwks))
        .route("/authorize", get(authorize))
        .route("/token", post(token))
        .with_state(m.clone());
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    *m.issuer.lock().unwrap() = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    m
}

fn config(m: &Mock) -> OidcConfig {
    let mut c = OidcConfig::new(&format!("{}/", m.issuer.lock().unwrap()), CLIENT_ID);
    c.client_secret = Some(CLIENT_SECRET.into());
    c.label = "公司 SSO".into();
    c
}

/// 不跟跳转的客户端。
fn nr() -> reqwest::Client {
    oad_core::notify::install_tls();
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap()
}

fn set_cookies(r: &reqwest::Response) -> Vec<String> {
    r.headers()
        .get_all("set-cookie")
        .iter()
        .map(|v| v.to_str().unwrap().to_string())
        .collect()
}

fn cookie_val(cookies: &[String], name: &str) -> Option<String> {
    cookies.iter().find_map(|c| {
        let (k, v) = c.split(';').next()?.split_once('=')?;
        (k == name).then(|| v.to_string())
    })
}

fn location(r: &reqwest::Response) -> String {
    r.headers()["location"].to_str().unwrap().to_string()
}

/// `/auth/oidc/start`：(提供方的地址, 流程 cookie, Set-Cookie 原文)。
async fn begin(s: &Server, next: &str) -> (String, String, String) {
    let r = nr()
        .get(s.api("/auth/oidc/start"))
        .query(&[("next", next)])
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 303);
    assert_eq!(r.headers()["cache-control"], "no-store");
    let cookies = set_cookies(&r);
    let flow = cookie_val(&cookies, "oad_oidc").expect("流程 cookie");
    (location(&r), flow, cookies[0].clone())
}

/// 提供方那边“登录”，返回回调地址。
async fn provider(url: &str) -> String {
    let r = nr().get(url).send().await.unwrap();
    assert_eq!(r.status().as_u16(), 302, "{}", r.text().await.unwrap());
    location(&r)
}

/// 回调：(跳到哪, 会话令牌)。
async fn finish(callback: &str, flow: Option<&str>) -> (String, Option<String>) {
    let mut rb = nr().get(callback);
    if let Some(f) = flow {
        rb = rb.header("cookie", format!("oad_oidc={f}"));
    }
    let r = rb.send().await.unwrap();
    assert_eq!(r.status().as_u16(), 303);
    let cookies = set_cookies(&r);
    // 流程 cookie 用过就删
    assert!(
        cookies
            .iter()
            .any(|c| c.starts_with("oad_oidc=;") && c.contains("Max-Age=0")),
        "{cookies:?}"
    );
    (location(&r), cookie_val(&cookies, "oad_session"))
}

/// 走一遍：(跳到哪, 会话令牌)。
async fn sso(s: &Server, next: &str) -> (String, Option<String>) {
    let (url, flow, _) = begin(s, next).await;
    let cb = provider(&url).await;
    finish(&cb, Some(&flow)).await
}

async fn me(s: &Server, tok: &str) -> Value {
    let (st, v) = json(http().get(s.api("/me")).bearer_auth(tok)).await;
    assert_eq!(st, 200, "{v}");
    v
}

async fn audit(s: &Server, tok: &str, q: &str) -> Vec<Value> {
    let (st, v) = json(
        http()
            .get(s.api(&format!("/workspaces/{}/audit?{q}", s.ws_id())))
            .bearer_auth(tok),
    )
    .await;
    assert_eq!(st, 200, "{v}");
    v["items"].as_array().unwrap().clone()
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
async fn login_mapping_and_cookies() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::Local, fast_hub()).await;
    let m = start_mock().await;
    let ws = s.ws_id();
    // 没配：跳回登录页（oidc_not_configured），登录页不显示按钮；没有账号时要建管理员
    let r = nr()
        .get(s.api("/auth/oidc/start?next=/p/0"))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 303);
    assert_eq!(location(&r), "/login?error=oidc_not_configured&next=/p/0");
    assert!(cookie_val(&set_cookies(&r), "oad_oidc").is_none());
    let (_, cfg) = json(http().get(s.api("/auth/config"))).await;
    assert_eq!(
        (cfg["oidc"].clone(), cfg["needs_admin"].clone()),
        (Value::Null, json!(true))
    );
    // 只能和本地登录一起用：在 jwt / header 模式下配不上（见 core 的 set_oidc）
    // 下面要测按邮箱关联已有账号：没配允许的域名时要明说信提供方的邮箱（M5 安全修复，默认的情况见 email_link_needs_trust）
    let mut c = config(&m);
    c.trust_email = true;
    s.core.set_oidc(Some(c)).unwrap();
    let (_, cfg) = json(http().get(s.api("/auth/config"))).await;
    assert_eq!(cfg["oidc"], json!({ "label": "公司 SSO", "only": false }));
    assert_eq!(
        cfg["needs_admin"], false,
        "配了 OIDC：第一个用 SSO 登录的人是所有者"
    );

    // start：跳到提供方，参数齐全；流程 cookie 的属性
    let (url, _, raw) = begin(&s, "/p/abc?x=1").await;
    let u = reqwest::Url::parse(&url).unwrap();
    let q: HashMap<String, String> = u.query_pairs().into_owned().collect();
    assert!(url.starts_with(&format!("{}/authorize?", m.issuer.lock().unwrap())));
    assert_eq!(q["code_challenge_method"], "S256");
    assert_eq!(q["client_id"], CLIENT_ID);
    assert_eq!(q["scope"], "openid email profile");
    assert_eq!(
        q["redirect_uri"],
        format!("http://{}/api/v1/auth/oidc/callback", s.addr)
    );
    assert!(q["state"].len() >= 32 && q["nonce"].len() >= 32 && q["state"] != q["nonce"]);
    assert!(
        raw.contains("Path=/api/v1/auth/oidc")
            && raw.contains("HttpOnly")
            && raw.contains("SameSite=Lax")
            && !raw.contains("Secure"),
        "{raw}"
    );
    // 两次 start 的 state、nonce 都不一样
    let (url2, _, _) = begin(&s, "/").await;
    assert_ne!(url, url2);

    // 第一个人：新建，默认工作区里还没有人 → 所有者；跳回 next
    m.set_claims(json!({ "sub": "alice-1", "email": "Alice@Corp.Example", "email_verified": true, "name": "Alice  Liu" }));
    let (to, alice) = sso(&s, "/p/abc?x=1").await;
    assert_eq!(to, "/p/abc?x=1");
    let alice = alice.unwrap();
    let v = me(&s, &alice).await;
    assert_eq!(v["user"]["name"], "Alice Liu");
    assert_eq!(v["workspaces"][0]["role"], "owner");
    // 同一个人再来：还是这个账号
    let (_, again) = sso(&s, "/").await;
    assert_eq!(me(&s, &again.unwrap()).await["user"]["id"], v["user"]["id"]);

    // 第二个人：按默认角色（editor）加入；name 没有时用 preferred_username
    m.set_claims(json!({ "sub": "bob-1", "email": "bob@corp.example", "email_verified": "true", "preferred_username": "bobby" }));
    let (_, bob) = sso(&s, "/").await;
    let b = me(&s, &bob.unwrap()).await;
    assert_eq!(b["user"]["name"], "bobby");
    assert_eq!(b["workspaces"][0]["role"], "editor");

    // 已有的密码账号：已验证的邮箱对上 → 连上同一个账号（之后按外部编号认）
    let carol = s
        .core
        .add_user(
            "carol@corp.example",
            "Carol",
            "carol-password",
            Some(oad_core::Role::Viewer),
        )
        .await
        .unwrap();
    m.set_claims(
        json!({ "sub": "carol-1", "email": "carol@corp.example", "email_verified": true }),
    );
    let (_, t) = sso(&s, "/").await;
    assert_eq!(me(&s, &t.unwrap()).await["user"]["id"], carol.id);
    m.set_claims(
        json!({ "sub": "carol-1", "email": "changed@corp.example", "email_verified": true }),
    );
    let (_, t) = sso(&s, "/").await;
    assert_eq!(me(&s, &t.unwrap()).await["user"]["id"], carol.id);
    // 另一个外部身份拿着同一个邮箱：这个账号已经连着 carol-1 了 → account_conflict
    m.set_claims(
        json!({ "sub": "carol-2", "email": "carol@corp.example", "email_verified": true }),
    );
    let (to, t) = sso(&s, "/p/x").await;
    assert_eq!(
        (to.as_str(), t),
        ("/login?error=account_conflict&next=/p/x", None)
    );

    // 邮箱没验证：不拿它对账号，也不存它（不然别人能先占住一个邮箱）→ 新建一个没有邮箱的账号
    let dave = s
        .core
        .add_user("dave@corp.example", "Dave", "dave-password", None)
        .await
        .unwrap();
    m.set_claims(
        json!({ "sub": "mallory", "email": "dave@corp.example", "email_verified": false }),
    );
    let (to, t) = sso(&s, "/").await;
    assert_eq!(to, "/");
    let v = me(&s, &t.unwrap()).await;
    assert_ne!(v["user"]["id"], dave.id);
    assert!(v["user"]["email"].is_null(), "{v}");
    // dave 的密码登录不受影响
    let (st, _) = json(
        http()
            .post(s.api("/auth/login"))
            .json(&json!({ "email": "dave@corp.example", "password": "dave-password" })),
    )
    .await;
    assert_eq!(st, 200);

    // next 只认本站的路径
    m.set_claims(json!({ "sub": "alice-1" }));
    for bad in [
        "//evil.example/x",
        "https://evil.example",
        "/\\evil.example",
        "evil",
        "/a b",
    ] {
        let (to, t) = sso(&s, bad).await;
        assert_eq!(to, "/", "{bad}");
        assert!(t.is_some());
    }

    // 发现文档和 JWKS 都有缓存：上面登录了十来次，各只取了一次
    assert_eq!(m.discovery_hits.load(Ordering::SeqCst), 1);
    assert_eq!(m.jwks_hits.load(Ordering::SeqCst), 1);

    // 审计：每次成功都是 auth.login（method oidc），第一次加入是 member.joined（via oidc）
    let rows = audit(&s, &alice, "action=auth.login").await;
    assert!(rows.len() >= 5);
    assert!(
        rows.iter()
            .all(|r| r["detail"]["method"] == "oidc" || r["detail"]["method"] == "password")
    );
    let joined = audit(&s, &alice, "action=member.joined").await;
    let via: Vec<(&str, &str)> = joined
        .iter()
        .map(|r| {
            (
                r["detail"]["via"].as_str().unwrap(),
                r["detail"]["role"].as_str().unwrap(),
            )
        })
        .collect();
    assert!(
        via.contains(&("oidc", "owner")) && via.contains(&("oidc", "editor")),
        "{via:?}"
    );
    let failed = audit(&s, &alice, "action=auth.login_failed").await;
    assert_eq!(failed[0]["detail"]["reason"], "account_conflict");
    assert_eq!(failed[0]["detail"]["method"], "oidc");
    assert!(failed[0]["detail"]["email_hash"].is_string());
    assert!(
        !failed[0].to_string().contains("carol@corp.example"),
        "审计里不记邮箱原文"
    );
    let _ = ws;
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn failures() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::Local, fast_hub()).await;
    let m = start_mock().await;
    s.core.set_oidc(Some(config(&m))).unwrap();
    m.set_claims(json!({ "sub": "u-1", "email": "u1@corp.example", "email_verified": true }));
    let (_, owner) = sso(&s, "/").await;
    let owner = owner.unwrap();

    // 没带流程 cookie、cookie 被改过、state 对不上：invalid_state
    let (url, flow, _) = begin(&s, "/p/1").await;
    let cb = provider(&url).await;
    assert_eq!(
        finish(&cb, None).await,
        ("/login?error=invalid_state".into(), None)
    );
    let mut forged = flow.clone();
    forged.insert(3, 'x');
    assert_eq!(
        finish(&cb, Some(&forged)).await,
        ("/login?error=invalid_state".into(), None)
    );
    let mut cb2 = reqwest::Url::parse(&cb).unwrap();
    let code = cb2
        .query_pairs()
        .find(|(k, _)| k == "code")
        .unwrap()
        .1
        .to_string();
    cb2.query_pairs_mut()
        .clear()
        .append_pair("code", &code)
        .append_pair("state", "not-the-state");
    assert_eq!(
        finish(cb2.as_str(), Some(&flow)).await,
        ("/login?error=state_mismatch&next=/p/1".into(), None)
    );
    // 别的流程的 cookie 配这个回调：state 对不上
    let (_, other_flow, _) = begin(&s, "/").await;
    assert_eq!(
        finish(&cb, Some(&other_flow)).await,
        ("/login?error=state_mismatch".into(), None)
    );

    // 过期（超过 10 分钟）：签名对但 exp 过了 → expired
    let old = oad_core::oidc::Flow {
        state: "st".into(),
        nonce: "no".into(),
        verifier: "ve".into(),
        next: "/p/2".into(),
        redirect_uri: format!("http://{}/api/v1/auth/oidc/callback", s.addr),
        exp: now() - 1,
    };
    let sealed = old.seal(&s.core.signer);
    assert_eq!(
        finish(&s.api("/auth/oidc/callback?code=c&state=st"), Some(&sealed)).await,
        ("/login?error=expired&next=/p/2".into(), None)
    );

    // 用户在提供方那边取消：access_denied；提供方报别的错、没给 code、token 端点出错、响应里没有 id_token：provider_error
    let (_, flow, _) = begin(&s, "/p/4").await;
    let st = flow_state(&s, &flow);
    let to = finish(
        &s.api(&format!(
            "/auth/oidc/callback?error=access_denied&state={st}"
        )),
        Some(&flow),
    )
    .await;
    assert_eq!(to, ("/login?error=access_denied&next=/p/4".into(), None));
    let (_, flow, _) = begin(&s, "/").await;
    let st = flow_state(&s, &flow);
    let to = finish(
        &s.api(&format!(
            "/auth/oidc/callback?error=server_error&error_description=boom&state={st}"
        )),
        Some(&flow),
    )
    .await;
    assert_eq!(to, ("/login?error=provider_error".into(), None));
    let (_, flow, _) = begin(&s, "/").await;
    let st = flow_state(&s, &flow);
    let to = finish(
        &s.api(&format!("/auth/oidc/callback?state={st}")),
        Some(&flow),
    )
    .await;
    assert_eq!(to.0, "/login?error=provider_error");
    for t in [
        Tweaks {
            token_status: Some(500),
            ..Default::default()
        },
        Tweaks {
            no_id_token: true,
            ..Default::default()
        },
    ] {
        m.tweak(|x| *x = t);
        assert_eq!(
            sso(&s, "/").await,
            ("/login?error=provider_error".into(), None)
        );
    }
    // 同一个 code 换第二次：提供方拒绝
    m.tweak(|x| *x = Tweaks::default());
    let (url, flow, _) = begin(&s, "/").await;
    let cb = provider(&url).await;
    assert!(finish(&cb, Some(&flow)).await.1.is_some());
    assert_eq!(
        finish(&cb, Some(&flow)).await.0,
        "/login?error=provider_error"
    );

    // nonce 对不上：nonce_mismatch
    m.tweak(|x| {
        *x = Tweaks {
            nonce: Some("other".into()),
            ..Default::default()
        }
    });
    assert_eq!(
        sso(&s, "/p/3").await,
        ("/login?error=nonce_mismatch&next=/p/3".into(), None)
    );
    // id_token 不对：签名被改、HS256（拿公钥当密钥）、alg none、aud、iss、过期 → invalid_token
    let cases: Vec<(&str, Tweaks)> = vec![
        (
            "tamper",
            Tweaks {
                tamper: true,
                ..Default::default()
            },
        ),
        (
            "hs256",
            Tweaks {
                alg: Some("HS256"),
                ..Default::default()
            },
        ),
        (
            "none",
            Tweaks {
                alg: Some("none"),
                ..Default::default()
            },
        ),
        (
            "aud",
            Tweaks {
                aud: Some(json!("someone-else")),
                ..Default::default()
            },
        ),
        (
            "aud-many-no-azp",
            Tweaks {
                aud: Some(json!([CLIENT_ID, "other"])),
                ..Default::default()
            },
        ),
        (
            "iss",
            Tweaks {
                iss: Some("https://evil.example".into()),
                ..Default::default()
            },
        ),
        (
            "exp",
            Tweaks {
                exp: Some(now() - 3600),
                ..Default::default()
            },
        ),
    ];
    for (why, t) in cases {
        m.tweak(|x| *x = t);
        assert_eq!(
            sso(&s, "/p/3").await,
            ("/login?error=invalid_token&next=/p/3".into(), None),
            "{why}"
        );
    }
    // exp 在 60 秒的误差里：行
    m.tweak(|x| {
        *x = Tweaks {
            exp: Some(now() - 20),
            ..Default::default()
        }
    });
    assert!(sso(&s, "/").await.1.is_some());

    // 只许某些域名：没邮箱、别的域名 → domain_not_allowed；邮箱没验证 → email_not_verified
    let mut c = config(&m);
    c.allowed_domains = vec!["corp.example".into()];
    s.core.set_oidc(Some(c)).unwrap();
    for (claims, code) in [
        (json!({ "sub": "d-1" }), "domain_not_allowed"),
        (
            json!({ "sub": "d-2", "email": "x@other.example", "email_verified": true }),
            "domain_not_allowed",
        ),
        (
            json!({ "sub": "d-3", "email": "x@evilcorp.example", "email_verified": true }),
            "domain_not_allowed",
        ),
        (
            json!({ "sub": "d-4", "email": "x@corp.example", "email_verified": false }),
            "email_not_verified",
        ),
        (
            json!({ "sub": "d-5", "email": "x@corp.example" }),
            "email_not_verified",
        ),
    ] {
        m.set_claims(claims.clone());
        assert_eq!(
            sso(&s, "/").await.0,
            format!("/login?error={code}"),
            "{claims}"
        );
    }
    m.set_claims(json!({ "sub": "d-6", "email": "x@CORP.example", "email_verified": true }));
    assert!(sso(&s, "/").await.1.is_some());

    // 不开放注册：新的人进不来；已经有账号的照常
    s.core.set_signup_mode(SignupMode::Off);
    m.set_claims(json!({ "sub": "new-1", "email": "new@corp.example", "email_verified": true }));
    assert_eq!(sso(&s, "/").await.0, "/login?error=signup_closed");
    m.set_claims(json!({ "sub": "u-1", "email": "u1@corp.example", "email_verified": true }));
    assert!(sso(&s, "/").await.1.is_some());
    s.core.set_signup_mode(SignupMode::Invite);

    // 默认角色 none：新的人不自动加入（工作区已经有人了）
    let mut c = config(&m);
    c.default_role = None;
    s.core.set_oidc(Some(c)).unwrap();
    m.set_claims(
        json!({ "sub": "lonely", "email": "lonely@corp.example", "email_verified": true }),
    );
    let (_, t) = sso(&s, "/").await;
    let v = me(&s, &t.unwrap()).await;
    assert_eq!(v["workspaces"].as_array().unwrap().len(), 0, "{v}");

    // 发现文档里的 issuer 和配置的不一样：start 就失败
    let m2 = start_mock().await;
    *m2.discovery_issuer.lock().unwrap() = Some("https://evil.example".into());
    s.core.set_oidc(Some(config(&m2))).unwrap();
    let r = nr()
        .get(s.api("/auth/oidc/start?next=/p/9"))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 303);
    assert_eq!(location(&r), "/login?error=provider_error&next=/p/9");
    assert!(cookie_val(&set_cookies(&r), "oad_oidc").is_none());

    // 失败都记了 auth.login_failed，原因是错误码；报错不带提供方的原文
    let failed = audit(&s, &owner, "action=auth.login_failed&limit=500").await;
    let reasons: std::collections::HashSet<&str> = failed
        .iter()
        .map(|r| r["detail"]["reason"].as_str().unwrap())
        .collect();
    for r in [
        "invalid_state",
        "state_mismatch",
        "expired",
        "access_denied",
        "nonce_mismatch",
        "provider_error",
        "invalid_token",
        "domain_not_allowed",
        "email_not_verified",
        "signup_closed",
    ] {
        assert!(reasons.contains(r), "{r}：{reasons:?}");
    }
    assert!(!failed.iter().any(|r| r.to_string().contains("boom")));
    s.stop().await;
}

/// 解开流程 cookie 拿 state（测试里直接用服务器的签名钥匙）。
fn flow_state(s: &Server, cookie: &str) -> String {
    oad_core::oidc::Flow::open(&s.core.signer, cookie, now())
        .unwrap()
        .state
}

/// 按已验证的邮箱关联已有账号（M5 安全修复）：默认不关联（account_conflict，也不另建一个）；配了允许的域名、
/// 或者 `trust_email` 时才关联。
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn email_link_needs_trust() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::Local, fast_hub()).await;
    let m = start_mock().await;
    s.core
        .ensure_admin("admin@corp.example", "admin-password")
        .await
        .unwrap();
    let carol = s
        .core
        .add_user("carol@corp.example", "Carol", "carol-password", None)
        .await
        .unwrap();
    let users_before = sql(dir.path(), "SELECT cast(count(*) AS text) FROM users");

    // 默认（没配域名、没开 trust_email）：同邮箱的人来自提供方 → account_conflict，不登进 carol，也不新建
    s.core.set_oidc(Some(config(&m))).unwrap();
    m.set_claims(json!({ "sub": "evil-1", "email": "carol@corp.example", "email_verified": true }));
    let (to, t) = sso(&s, "/p/x").await;
    assert_eq!(
        (to.as_str(), t),
        ("/login?error=account_conflict&next=/p/x", None)
    );
    assert_eq!(
        sql(dir.path(), "SELECT cast(count(*) AS text) FROM users"),
        users_before
    );
    assert_eq!(
        sql(
            dir.path(),
            &format!(
                "SELECT coalesce(external_id, '') FROM users WHERE id = '{}'",
                carol.id
            )
        ),
        [""]
    );
    // 别的邮箱照常新建
    m.set_claims(json!({ "sub": "new-1", "email": "new@corp.example", "email_verified": true }));
    assert!(sso(&s, "/").await.1.is_some());

    // 配了允许的域名（邮箱在里面）：关联
    let mut c = config(&m);
    c.allowed_domains = vec!["corp.example".into()];
    s.core.set_oidc(Some(c)).unwrap();
    m.set_claims(
        json!({ "sub": "carol-1", "email": "carol@corp.example", "email_verified": true }),
    );
    let (_, t) = sso(&s, "/").await;
    assert_eq!(me(&s, &t.unwrap()).await["user"]["id"], carol.id);

    // 只开 trust_email：关联
    let dave = s
        .core
        .add_user("dave@other.example", "Dave", "dave-password", None)
        .await
        .unwrap();
    let mut c = config(&m);
    c.trust_email = true;
    s.core.set_oidc(Some(c)).unwrap();
    m.set_claims(json!({ "sub": "dave-1", "email": "dave@other.example", "email_verified": true }));
    let (_, t) = sso(&s, "/").await;
    assert_eq!(me(&s, &t.unwrap()).await["user"]["id"], dave.id);
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn secure_cookie_and_only() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = oad_server::ServerConfig {
        cookie_secure: true,
        ..Default::default()
    };
    let s = Server::start_with(dir.path(), AuthConfig::Local, fast_hub(), cfg).await;
    let m = start_mock().await;
    let mut c = config(&m);
    c.only = true;
    s.core.set_oidc(Some(c)).unwrap();
    let (_, cfg) = json(http().get(s.api("/auth/config"))).await;
    assert_eq!(cfg["oidc"]["only"], true);
    let (_, _, raw) = begin(&s, "/").await;
    assert!(raw.contains("; Secure"), "{raw}");
    m.set_claims(json!({ "sub": "x" }));
    let (url, flow, _) = begin(&s, "/").await;
    // OAD_COOKIE_SECURE 时回调地址是 https（站点在 TLS 后面）；测试服务器是明文的，换回 http 去访问
    let cb = provider(&url).await;
    assert!(cb.starts_with("https://"), "{cb}");
    let cb = cb.replacen("https://", "http://", 1);
    let r = nr()
        .get(&cb)
        .header("cookie", format!("oad_oidc={flow}"))
        .send()
        .await
        .unwrap();
    let cookies = set_cookies(&r);
    assert!(
        cookies
            .iter()
            .filter(|c| c.starts_with("oad_session=") || c.starts_with("oad_oidc="))
            .all(|c| c.contains("HttpOnly") && c.contains("; Secure")),
        "{cookies:?}"
    );
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn group_sync() {
    let dir = tempfile::tempdir().unwrap();
    let s = Server::start(dir.path(), AuthConfig::Local, fast_hub()).await;
    let m = start_mock().await;
    let mut c = config(&m);
    c.groups_claim = Some("groups".into());
    s.core.set_oidc(Some(c)).unwrap();
    let ws = s.ws_id();
    // 第一次登录：先成为成员（同步只管这个人所在的工作区）
    m.set_claims(json!({ "sub": "g-1", "email": "g1@corp.example", "email_verified": true }));
    let (_, tok) = sso(&s, "/").await;
    let tok = tok.unwrap();
    let uid = me(&s, &tok).await["user"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    // 两个由 OIDC 管的组、一个本地组（external 是 NULL，手动加了这个人）、一个别的工作区的组
    sql(
        dir.path(),
        &format!(
            "INSERT INTO groups (id, workspace_id, name, external, created_at) VALUES
             ('g-eng', '{ws}', '工程', 'eng', 0), ('g-ops', '{ws}', '运维', 'ops', 0), ('g-local', '{ws}', '本地', NULL, 0)"
        ),
    );
    sql(
        dir.path(),
        &format!("INSERT INTO group_members (group_id, user_id) VALUES ('g-local', '{uid}')"),
    );
    let mine = || {
        sql(
            dir.path(),
            &format!(
                "SELECT group_id FROM group_members WHERE user_id = '{uid}' ORDER BY group_id"
            ),
        )
    };
    // 组成员变了：访问索引的 epoch 加一（已经连着的长连接马上重新判断）；没变的不加
    let mut rx = s.core.access_watch(&ws);
    rx.borrow_and_update();
    m.set_claims(json!({ "sub": "g-1", "groups": ["eng", "ops", "unknown", "ENG"] }));
    assert!(sso(&s, "/").await.1.is_some());
    assert_eq!(mine(), ["g-eng", "g-local", "g-ops"]);
    assert!(rx.has_changed().unwrap(), "组成员变了没加 epoch");
    rx.borrow_and_update();
    assert!(sso(&s, "/").await.1.is_some());
    assert!(!rx.has_changed().unwrap(), "组成员没变也加了 epoch");
    // 少了 ops：移出；本地组不动；组名大小写要完全一样
    m.set_claims(json!({ "sub": "g-1", "groups": ["eng"] }));
    sso(&s, "/").await;
    assert_eq!(mine(), ["g-eng", "g-local"]);
    // 一个字符串也行
    m.set_claims(json!({ "sub": "g-1", "groups": "ops" }));
    sso(&s, "/").await;
    assert_eq!(mine(), ["g-local", "g-ops"]);
    // 没有这个 claim：从所有 OIDC 管的组移出
    m.set_claims(json!({ "sub": "g-1" }));
    sso(&s, "/").await;
    assert_eq!(mine(), ["g-local"]);
    // 审计：group.member_added / group.member_removed
    let rows = audit(&s, &tok, "action=group.*&limit=500").await;
    let got: Vec<(String, String)> = rows
        .iter()
        .rev()
        .map(|r| {
            (
                r["action"].as_str().unwrap().to_string(),
                r["target_id"].as_str().unwrap().to_string(),
            )
        })
        .collect();
    let want: Vec<(String, String)> = [
        ("group.member_added", "g-eng"),
        ("group.member_added", "g-ops"),
        ("group.member_removed", "g-ops"),
        ("group.member_removed", "g-eng"),
        ("group.member_added", "g-ops"),
        ("group.member_removed", "g-ops"),
    ]
    .iter()
    .map(|(a, b)| (a.to_string(), b.to_string()))
    .collect();
    assert_eq!(got, want);
    assert_eq!(rows[0]["detail"]["user_id"], uid);
    s.stop().await;
}
