//! OIDC 登录（docs/m5-contract.md §3）：授权码流程 + PKCE（S256），和本地密码登录并存（只能配在 `OAA_AUTH=local` 上）。
//!
//! - 开始：随机的 state、nonce、PKCE verifier 连同 `next`、回调地址、过期时间写进一个签名的 cookie（HMAC，用签文件地址的那把密钥，
//!   见 [`crate::signed`]），浏览器跳到提供方。
//! - 回来：cookie 验签、没过期、state 对上，再拿 code 换 token，验 `id_token`：签名（JWKS，和 JWT 登录共用取钥和缓存）、
//!   `iss`、`aud`、`exp`、`nonce`。只认非对称算法（RS / ES / EdDSA）。
//! - 对应账号：先按 `external_id = "oidc:" + iss + "#" + sub`；再按已验证的邮箱对上已有用户（写上 external_id）；
//!   都没有就新建（`OAA_SIGNUP=off` 时不建）。新建的人按 `OAA_OIDC_DEFAULT_ROLE` 加进默认工作区。
//! - 配了 `OAA_OIDC_GROUPS_CLAIM`：每次登录按 claim 里的组名同步 `groups.external` 非空的组。
//! - 发现文档缓存一小时（取不到时用旧的），JWKS 缓存同 [`crate::jwt`]；请求提供方 10 秒超时。
//!
//! 失败时给一个错误码（[`Failure`]），网页按它显示对应的话；提供方的原始报错不往外传。
use crate::audit::Entry;
use crate::jwt::Jwks;
use crate::members::SignupMode;
use crate::model::*;
use crate::signed::UrlSigner;
use crate::{Core, Error, Result, ids};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use jsonwebtoken::{Algorithm, Validation, decode, decode_header};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;

/// 登录流程的 cookie。
pub const FLOW_COOKIE: &str = "oad_oidc";
/// 流程多久内要走完（秒）。
pub const FLOW_TTL: i64 = 600;
/// 发现文档缓存多久。
const DISCOVERY_TTL: Duration = Duration::from_secs(3600);
/// 允许的时钟误差（秒）。
const LEEWAY: u64 = 60;

/// OIDC 的配置（`OAA_OIDC_*`）。故意不实现 Debug：免得 client secret 被打进日志。
#[derive(Clone)]
pub struct OidcConfig {
    /// 发行方地址（`OAA_OIDC_ISSUER`），发现端点是 `{issuer}/.well-known/openid-configuration`
    pub issuer: String,
    pub client_id: String,
    /// 不配就是公开客户端（只靠 PKCE）
    pub client_secret: Option<String>,
    /// 默认 `openid email profile`
    pub scopes: String,
    /// 登录页按钮上的字，默认 `SSO`
    pub label: String,
    /// 邮箱域名要在里面（小写）；空 = 不限
    pub allowed_domains: Vec<String>,
    /// 提供方验证过的邮箱和已有账号一样时，直接当作这个账号（`OAA_OIDC_TRUST_EMAIL`）。不开时只在配了
    /// `allowed_domains`（邮箱在里面才登得进来）时这样做，别的情况回 account_conflict（M5 安全修复）
    pub trust_email: bool,
    /// 第一次登录时加进默认工作区的角色；None = 不自动加入，等邀请
    pub default_role: Option<Role>,
    /// 组的 claim 名（如 `groups`）；None = 不同步
    pub groups_claim: Option<String>,
    /// 登录页只显示 SSO（密码登录仍能用）
    pub only: bool,
}

impl OidcConfig {
    pub fn new(issuer: &str, client_id: &str) -> OidcConfig {
        OidcConfig {
            issuer: issuer.trim().trim_end_matches('/').to_string(),
            client_id: client_id.trim().to_string(),
            client_secret: None,
            scopes: "openid email profile".into(),
            label: "SSO".into(),
            allowed_domains: Vec::new(),
            trust_email: false,
            default_role: Some(Role::Editor),
            groups_claim: None,
            only: false,
        }
    }
}

/// 失败的原因：跳回 `/login?error=<code>`，网页按错误码显示对应的话（码和网页那一路对齐过，见 docs/m5-contract.md §9）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failure {
    /// 流程 cookie 没有、签名不对
    InvalidState,
    /// 回调里的 state 和 cookie 里的对不上
    StateMismatch,
    /// 流程超过 10 分钟
    Expired,
    /// 用户在提供方那边取消了（提供方回 `error=access_denied`）
    AccessDenied,
    /// 提供方报错（别的 error、换 token 失败、发现文档取不到）
    ProviderError,
    /// id_token 不对：签名、iss、aud、过期、alg
    InvalidToken,
    /// id_token 里的 nonce 和这次流程的对不上
    NonceMismatch,
    /// 邮箱域名不在允许范围里（或者没有邮箱）
    DomainNotAllowed,
    /// 要求已验证的邮箱，但提供方说没验证
    EmailUnverified,
    /// 服务器没配 OIDC
    NotConfigured,
    /// 站点不开放注册（`OAA_SIGNUP=off`），这个人又还没有账号
    SignupClosed,
    /// 邮箱对上的账号已经连着别的外部身份
    AccountConflict,
    /// 服务器自己出错
    ServerError,
}

impl Failure {
    pub fn code(self) -> &'static str {
        match self {
            Failure::InvalidState => "invalid_state",
            Failure::StateMismatch => "state_mismatch",
            Failure::Expired => "expired",
            Failure::AccessDenied => "access_denied",
            Failure::ProviderError => "provider_error",
            Failure::InvalidToken => "invalid_token",
            Failure::NonceMismatch => "nonce_mismatch",
            Failure::DomainNotAllowed => "domain_not_allowed",
            Failure::EmailUnverified => "email_not_verified",
            Failure::NotConfigured => "oidc_not_configured",
            Failure::SignupClosed => "signup_closed",
            Failure::AccountConflict => "account_conflict",
            Failure::ServerError => "server_error",
        }
    }
}

/// 一次登录流程里要记住的（放在签名的 cookie 里）。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Flow {
    pub state: String,
    pub nonce: String,
    pub verifier: String,
    /// 登录完跳到哪（本站的相对路径）
    pub next: String,
    /// 这次用的回调地址（换 token 时要原样再给一次）
    pub redirect_uri: String,
    /// 过期时间（unix 秒）
    pub exp: i64,
}

/// 签名 cookie 里签的那段话的前缀（和别的签名分开）。
const FLOW_MAC: &str = "oidc-flow:";

impl Flow {
    /// cookie 的值：`base64url(JSON).签名`。
    pub fn seal(&self, signer: &UrlSigner) -> String {
        let body = URL_SAFE_NO_PAD.encode(serde_json::to_vec(self).unwrap_or_default());
        let sig = signer.mac_b64(&format!("{FLOW_MAC}{body}"));
        format!("{body}.{sig}")
    }

    /// 验签、解开、看过期。
    pub fn open(signer: &UrlSigner, cookie: &str, now: i64) -> std::result::Result<Flow, Failure> {
        Self::open_with_next(signer, cookie, now).map_err(|(f, _)| f)
    }

    /// 同 [`Flow::open`]，过期时还给出里面的 next（签名对，next 可信），失败跳回登录页时带上。
    pub fn open_with_next(
        signer: &UrlSigner,
        cookie: &str,
        now: i64,
    ) -> std::result::Result<Flow, (Failure, Option<String>)> {
        let bad = (Failure::InvalidState, None);
        let (body, sig) = cookie.split_once('.').ok_or(bad.clone())?;
        if !signer.check_b64(&format!("{FLOW_MAC}{body}"), sig) {
            return Err(bad);
        }
        let raw = URL_SAFE_NO_PAD.decode(body).map_err(|_| bad.clone())?;
        let f: Flow = serde_json::from_slice(&raw).map_err(|_| bad)?;
        if f.exp <= now {
            return Err((Failure::Expired, Some(f.next)));
        }
        Ok(f)
    }
}

/// 登录完跳去的地方：只认本站的相对路径（`/` 开头、不是 `//`、没有反斜杠和控制字符）。不合格的返回 None。
pub fn safe_next(next: &str) -> Option<String> {
    let n = next.trim();
    let ok = n.starts_with('/')
        && !n.starts_with("//")
        && !n.contains('\\')
        && n.len() <= 2000
        && !n.chars().any(|c| c.is_control() || c.is_whitespace());
    ok.then(|| n.to_string())
}

/// 32 字节随机数，base64url。
fn random_b64() -> String {
    URL_SAFE_NO_PAD.encode(rand::random::<[u8; 32]>())
}

/// PKCE S256：base64url(SHA-256(verifier))。
pub fn pkce_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// OIDC 同步组时改了的一个组。
#[derive(Clone, Debug, PartialEq)]
pub struct GroupChange {
    pub workspace_id: String,
    pub group_id: String,
    pub name: String,
    /// true 加进去，false 移出来
    pub added: bool,
}

#[derive(Deserialize, Clone, Debug)]
struct Discovery {
    issuer: String,
    authorization_endpoint: String,
    token_endpoint: String,
    jwks_uri: String,
    #[serde(default)]
    token_endpoint_auth_methods_supported: Vec<String>,
}

/// 配好的 OIDC 提供方。
pub struct Oidc {
    cfg: OidcConfig,
    http: reqwest::Client,
    discovery: Mutex<Option<(Instant, Arc<Discovery>)>>,
    jwks: Jwks,
}

/// 回调带回来的参数。
#[derive(Deserialize, Clone, Debug, Default)]
pub struct Callback {
    pub code: Option<String>,
    pub state: Option<String>,
    /// 提供方报错时有（access_denied 之类）；原文不往外传
    pub error: Option<String>,
}

/// 登录成功：会话令牌、用户、跳去哪。
pub struct Success {
    pub token: String,
    pub user: User,
    pub next: String,
}

/// id_token 里用到的 claims（别的原样留在 raw 里，取组用）。
struct IdClaims {
    sub: String,
    email: Option<String>,
    email_verified: bool,
    name: Option<String>,
    raw: Value,
}

fn str_claim(v: &Value, k: &str) -> Option<String> {
    v.get(k)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

impl IdClaims {
    fn parse(raw: Value) -> Option<IdClaims> {
        let sub = str_claim(&raw, "sub")?;
        // 有的提供方把 email_verified 给成字符串 "true"
        let email_verified = match raw.get("email_verified") {
            Some(Value::Bool(b)) => *b,
            Some(Value::String(s)) => s.eq_ignore_ascii_case("true"),
            _ => false,
        };
        let name = str_claim(&raw, "name").or_else(|| str_claim(&raw, "preferred_username"));
        Some(IdClaims {
            sub,
            email: str_claim(&raw, "email"),
            email_verified,
            name,
            raw,
        })
    }

    /// 组：claim 是字符串数组或一个字符串；没有就是空的（这个人从所有外部组里移出）。
    fn groups(&self, claim: &str) -> Vec<String> {
        match self.raw.get(claim) {
            Some(Value::Array(a)) => a
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect(),
            Some(Value::String(s)) => vec![s.clone()],
            _ => Vec::new(),
        }
    }
}

/// 邮箱的域名（小写）。
fn domain_of(email: &str) -> Option<String> {
    let (local, d) = email.rsplit_once('@')?;
    (!local.is_empty() && !d.is_empty()).then(|| d.trim().to_ascii_lowercase())
}

impl Oidc {
    pub fn new(cfg: OidcConfig) -> Result<Oidc> {
        if cfg.issuer.is_empty() || cfg.client_id.is_empty() {
            return Err(Error::BadRequest(
                "OIDC 要配 OAA_OIDC_ISSUER 和 OAA_OIDC_CLIENT_ID".into(),
            ));
        }
        if !(cfg.issuer.starts_with("https://") || cfg.issuer.starts_with("http://")) {
            return Err(Error::BadRequest(
                "OAA_OIDC_ISSUER 要是 http(s):// 开头的地址".into(),
            ));
        }
        crate::notify::install_tls();
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(10))
            .user_agent("open-agent-artifacts")
            .build()
            .map_err(|e| Error::Internal(e.to_string()))?;
        Ok(Oidc {
            cfg,
            http,
            discovery: Mutex::new(None),
            jwks: Jwks::default(),
        })
    }

    pub fn config(&self) -> &OidcConfig {
        &self.cfg
    }

    /// 发现文档（缓存一小时；过期后取不到时接着用旧的）。发行方要和配置的一样。
    async fn discovery(&self) -> std::result::Result<Arc<Discovery>, Failure> {
        let cached = self.discovery.lock().unwrap().clone();
        if let Some((at, d)) = &cached
            && at.elapsed() < DISCOVERY_TTL
        {
            return Ok(d.clone());
        }
        let url = format!("{}/.well-known/openid-configuration", self.cfg.issuer);
        let fetched = async {
            let r = self
                .http
                .get(&url)
                .send()
                .await
                .and_then(|r| r.error_for_status())
                .map_err(|e| format!("取不到：{}", e.without_url()))?;
            let body = r
                .bytes()
                .await
                .map_err(|e| format!("取不到：{}", e.without_url()))?;
            let d: Discovery =
                serde_json::from_slice(&body).map_err(|e| format!("格式不对：{e}"))?;
            if d.issuer.trim_end_matches('/') != self.cfg.issuer {
                return Err("里面的 issuer 和 OAA_OIDC_ISSUER 不一样".to_string());
            }
            Ok(d)
        }
        .await;
        match fetched {
            Ok(d) => {
                let d = Arc::new(d);
                *self.discovery.lock().unwrap() = Some((Instant::now(), d.clone()));
                Ok(d)
            }
            Err(why) => {
                tracing::warn!("OIDC 的发现文档{why}");
                match cached {
                    Some((_, d)) => Ok(d),
                    None => Err(Failure::ProviderError),
                }
            }
        }
    }

    /// 开始登录：(跳去提供方的地址, 流程 cookie 的值)。
    async fn begin(
        &self,
        signer: &UrlSigner,
        redirect_uri: &str,
        next: &str,
    ) -> std::result::Result<(String, String), Failure> {
        let d = self.discovery().await?;
        let flow = Flow {
            state: random_b64(),
            nonce: random_b64(),
            verifier: random_b64(),
            next: safe_next(next).unwrap_or_else(|| "/".into()),
            redirect_uri: redirect_uri.to_string(),
            exp: crate::signed::now_secs() + FLOW_TTL,
        };
        let mut u = url::Url::parse(&d.authorization_endpoint).map_err(|_| {
            tracing::warn!("OIDC 的 authorization_endpoint 不是合法的地址");
            Failure::ProviderError
        })?;
        u.query_pairs_mut()
            .append_pair("response_type", "code")
            .append_pair("client_id", &self.cfg.client_id)
            .append_pair("redirect_uri", redirect_uri)
            .append_pair("scope", &self.cfg.scopes)
            .append_pair("state", &flow.state)
            .append_pair("nonce", &flow.nonce)
            .append_pair("code_challenge", &pkce_challenge(&flow.verifier))
            .append_pair("code_challenge_method", "S256");
        Ok((u.to_string(), flow.seal(signer)))
    }

    /// 用 code 换 id_token。
    async fn exchange(
        &self,
        d: &Discovery,
        flow: &Flow,
        code: &str,
    ) -> std::result::Result<String, Failure> {
        let mut pairs: Vec<(&str, &str)> = vec![
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", &flow.redirect_uri),
            ("code_verifier", &flow.verifier),
        ];
        let mut rb = self
            .http
            .post(&d.token_endpoint)
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .header(reqwest::header::ACCEPT, "application/json");
        match self.cfg.client_secret.as_deref().filter(|s| !s.is_empty()) {
            None => pairs.push(("client_id", &self.cfg.client_id)),
            Some(secret) => {
                let methods = &d.token_endpoint_auth_methods_supported;
                let post = methods.iter().any(|m| m == "client_secret_post")
                    && !methods.iter().any(|m| m == "client_secret_basic");
                if post {
                    pairs.push(("client_id", &self.cfg.client_id));
                    pairs.push(("client_secret", secret));
                } else {
                    // RFC 6749 §2.3.1：Basic 里的两段先按表单编码
                    let enc = |s: &str| {
                        url::form_urlencoded::byte_serialize(s.as_bytes()).collect::<String>()
                    };
                    rb = rb.basic_auth(enc(&self.cfg.client_id), Some(enc(secret)));
                }
            }
        }
        // 表单在这里一次拼好（form_urlencoded::Serializer 不是 Send，不能跨 await）
        let body = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs(pairs)
            .finish();
        let res = rb.body(body).send().await.map_err(|e| {
            tracing::warn!(timeout = e.is_timeout(), "OIDC 换 token 时连不上提供方");
            Failure::ProviderError
        })?;
        let status = res.status();
        if !status.is_success() {
            tracing::warn!(status = status.as_u16(), "OIDC 换 token 失败");
            return Err(Failure::ProviderError);
        }
        let v: Value = match res.bytes().await {
            Ok(b) => serde_json::from_slice(&b).unwrap_or(Value::Null),
            Err(_) => Value::Null,
        };
        match v.get("id_token").and_then(Value::as_str) {
            Some(t) => Ok(t.to_string()),
            None => {
                tracing::warn!("OIDC 换 token 的响应里没有 id_token");
                Err(Failure::ProviderError)
            }
        }
    }

    /// 验 id_token：非对称签名（JWKS）、iss、aud、exp、nonce。
    async fn verify(
        &self,
        d: &Discovery,
        token: &str,
        nonce: &str,
    ) -> std::result::Result<IdClaims, Failure> {
        let header = decode_header(token).map_err(|_| Failure::InvalidToken)?;
        if !matches!(
            header.alg,
            Algorithm::RS256
                | Algorithm::RS384
                | Algorithm::RS512
                | Algorithm::ES256
                | Algorithm::ES384
                | Algorithm::EdDSA
        ) {
            return Err(Failure::InvalidToken);
        }
        let key = match self.jwks.key(&self.http, &d.jwks_uri, &header).await {
            Ok(Some(k)) => k,
            Ok(None) => return Err(Failure::InvalidToken),
            Err(e) => {
                tracing::warn!("OIDC：{e}");
                return Err(Failure::ProviderError);
            }
        };
        let mut v = Validation::new(key.1);
        v.leeway = LEEWAY;
        v.set_required_spec_claims(&["exp", "sub", "iss", "aud"]);
        v.set_issuer(&[&d.issuer]);
        v.set_audience(&[&self.cfg.client_id]);
        let raw = decode::<Value>(token, &key.0, &v)
            .map_err(|_| Failure::InvalidToken)?
            .claims;
        // 给了好几个 aud 时 azp 要是我们
        if raw
            .get("aud")
            .and_then(Value::as_array)
            .is_some_and(|a| a.len() > 1)
            && raw.get("azp").and_then(Value::as_str) != Some(self.cfg.client_id.as_str())
        {
            return Err(Failure::InvalidToken);
        }
        let got = raw.get("nonce").and_then(Value::as_str).unwrap_or("");
        if !bool::from(got.as_bytes().ct_eq(nonce.as_bytes())) {
            return Err(Failure::NonceMismatch);
        }
        IdClaims::parse(raw).ok_or(Failure::InvalidToken)
    }

    /// 邮箱域名的限制：配了允许的域名，就要有提供方验证过的、在范围里的邮箱。
    fn check_domain(&self, c: &IdClaims) -> std::result::Result<(), Failure> {
        if self.cfg.allowed_domains.is_empty() {
            return Ok(());
        }
        let Some(email) = &c.email else {
            return Err(Failure::DomainNotAllowed);
        };
        if !c.email_verified {
            return Err(Failure::EmailUnverified);
        }
        match domain_of(email) {
            Some(d) if self.cfg.allowed_domains.contains(&d) => Ok(()),
            _ => Err(Failure::DomainNotAllowed),
        }
    }
}

/// Core 上的 OIDC（没配是 None）。
#[derive(Default)]
pub struct OidcSlot {
    inner: RwLock<Option<Arc<Oidc>>>,
}

impl Core {
    /// 配置 OIDC 登录（None = 关掉）。只能和本地密码登录（`OAA_AUTH=local`）一起用。
    pub fn set_oidc(&self, cfg: Option<OidcConfig>) -> Result<()> {
        let o = match cfg {
            Some(c) => {
                if self.auth.mode() != crate::AuthMode::Local {
                    return Err(Error::BadRequest(
                        "OIDC 登录只能和本地登录（OAA_AUTH=local）一起用".into(),
                    ));
                }
                Some(Arc::new(Oidc::new(c)?))
            }
            None => None,
        };
        *self.oidc.inner.write().unwrap() = o;
        Ok(())
    }

    pub fn oidc(&self) -> Option<Arc<Oidc>> {
        self.oidc.inner.read().unwrap().clone()
    }

    /// 开始 OIDC 登录：(跳去提供方的地址, 流程 cookie 的值)。`redirect_uri` 是本站的回调地址。
    pub async fn oidc_start(
        &self,
        redirect_uri: &str,
        next: &str,
    ) -> std::result::Result<(String, String), Failure> {
        let o = self.oidc().ok_or(Failure::NotConfigured)?;
        o.begin(&self.signer, redirect_uri, next).await
    }

    /// 回调：验流程、换 token、验 id_token、对应账号、同步组、建会话。失败时第二项是流程里的 next（解得开的话）。
    pub async fn oidc_finish(
        &self,
        cookie: Option<&str>,
        cb: &Callback,
    ) -> std::result::Result<Success, (Failure, Option<String>)> {
        let flow = match cookie {
            Some(c) => Flow::open_with_next(&self.signer, c, crate::signed::now_secs()),
            None => Err((Failure::InvalidState, None)),
        };
        let flow = match flow {
            Ok(f) => f,
            Err((f, next)) => {
                self.audit_login_failed(None, "oidc", f.code());
                return Err((f, next));
            }
        };
        let next = Some(flow.next.clone());
        let fail = |f: Failure, email: Option<&str>| {
            self.audit_login_failed(email, "oidc", f.code());
            (f, next.clone())
        };
        let state = cb.state.as_deref().unwrap_or("");
        if !bool::from(state.as_bytes().ct_eq(flow.state.as_bytes())) {
            return Err(fail(Failure::StateMismatch, None));
        }
        if let Some(e) = &cb.error {
            let f = if e == "access_denied" {
                Failure::AccessDenied
            } else {
                Failure::ProviderError
            };
            return Err(fail(f, None));
        }
        let Some(code) = cb.code.as_deref().filter(|c| !c.is_empty()) else {
            return Err(fail(Failure::ProviderError, None));
        };
        let o = self
            .oidc()
            .ok_or_else(|| fail(Failure::NotConfigured, None))?;
        let d = o.discovery().await.map_err(|f| fail(f, None))?;
        let token = o
            .exchange(&d, &flow, code)
            .await
            .map_err(|f| fail(f, None))?;
        let claims = o
            .verify(&d, &token, &flow.nonce)
            .await
            .map_err(|f| fail(f, None))?;
        let email = claims.email.clone();
        o.check_domain(&claims)
            .map_err(|f| fail(f, email.as_deref()))?;
        // 按邮箱关联已有账号：配了允许的域名（上面查过邮箱在里面）或者明说信提供方的邮箱才行
        let link_by_email = o.config().trust_email || !o.config().allowed_domains.is_empty();
        let (user, created) = self
            .oidc_user(&d.issuer, &claims, link_by_email)
            .await
            .map_err(|f| fail(f, email.as_deref()))?;
        if created {
            self.oidc_join(&user, o.config().default_role).await;
        }
        if let Some(claim) = &o.config().groups_claim {
            self.oidc_sync_groups(&user, claims.groups(claim)).await;
        }
        let token = ids::new_token();
        let expires = ids::now_ms() + crate::auth::SESSION_DAYS * 24 * 3600 * 1000;
        if let Err(e) = self
            .storage
            .create_session(&ids::hash_token(&token), &user.id, expires)
            .await
        {
            tracing::error!("OIDC 登录建会话失败：{e}");
            return Err(fail(Failure::ServerError, email.as_deref()));
        }
        self.audit_login(&user, "oidc").await;
        Ok(Success {
            token,
            user,
            next: flow.next,
        })
    }

    /// id_token → 用户：先按外部编号，再按已验证的邮箱，最后新建。返回 (用户, 是不是新建的)。
    /// 已验证的邮箱和已有账号一样、`link_by_email` 又是 false：回 account_conflict（M5 安全修复）——
    /// 谁都能在公共的提供方注册一个同样的邮箱，不能凭这个登进别人的账号；也不另建一个同邮箱的账号。
    async fn oidc_user(
        &self,
        issuer: &str,
        c: &IdClaims,
        link_by_email: bool,
    ) -> std::result::Result<(User, bool), Failure> {
        let internal = |e: Error| {
            tracing::error!("OIDC 登录读写用户失败：{e}");
            Failure::ServerError
        };
        let ext = format!("oidc:{}#{}", issuer.trim_end_matches('/'), c.sub);
        if let Some(u) = self
            .storage
            .user_by_external(&ext)
            .await
            .map_err(internal)?
        {
            return Ok((u, false));
        }
        let verified_email = c.email.as_deref().filter(|_| c.email_verified);
        if let Some(email) = verified_email
            && let Some((u, _)) = self.storage.user_by_email(email).await.map_err(internal)?
            && u.kind == PrincipalKind::User
        {
            if !link_by_email {
                return Err(Failure::AccountConflict);
            }
            return if self
                .storage
                .link_external_id(&u.id, &ext)
                .await
                .map_err(internal)?
            {
                Ok((u, false))
            } else {
                Err(Failure::AccountConflict)
            };
        }
        if self.signup_mode() == SignupMode::Off {
            return Err(Failure::SignupClosed);
        }
        let name: String = c
            .name
            .clone()
            .or_else(|| {
                verified_email
                    .and_then(|e| e.split('@').next())
                    .map(str::to_string)
            })
            .unwrap_or_else(|| c.sub.clone())
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(80)
            .collect();
        let new = NewUser {
            name: if name.is_empty() { "SSO".into() } else { name },
            // 没验证过的邮箱不存：不然别人能先占住一个邮箱
            email: verified_email.map(str::to_string),
            password_hash: None,
            external_id: Some(ext.clone()),
            kind: PrincipalKind::User,
        };
        match self.storage.create_user(new).await {
            Ok(u) => Ok((u, true)),
            // 两个请求同时建：后到的去读先到的；邮箱同时被别人注册了：算冲突
            Err(Error::Conflict(_)) => match self.storage.user_by_external(&ext).await {
                Ok(Some(u)) => Ok((u, false)),
                Ok(None) => Err(Failure::AccountConflict),
                Err(e) => Err(internal(e)),
            },
            Err(e) => Err(internal(e)),
        }
    }

    /// 新用户加进默认工作区：工作区还没有人时当所有者，否则按配置的角色（None 不加，等邀请）。
    async fn oidc_join(&self, user: &User, role: Option<Role>) {
        let ws = &self.default_workspace.id;
        let r = async {
            let empty = !self
                .storage
                .members(ws)
                .await?
                .iter()
                .any(|(u, _)| u.kind == PrincipalKind::User && u.id != user.id);
            let role = if empty { Some(Role::Owner) } else { role };
            if let Some(role) = role {
                self.storage.set_member(ws, &user.id, role).await?;
                // 成员和角色变了：长连接重新判断（新成员自己还没有连接，这里是保险）
                self.access_changed(ws);
                self.audit(
                    Entry::new(ws, "member.joined")
                        .by_user(user)
                        .target("user", &user.id, Some(&user.name))
                        .detail(json!({ "via": "oidc", "role": role.as_str() })),
                );
            }
            Ok::<_, Error>(())
        }
        .await;
        if let Err(e) = r {
            tracing::error!("OIDC 新用户加进默认工作区失败：{e}");
        }
    }

    /// 按 claim 里的组名同步 `external` 非空的组，改了的记 `group.member_added` / `group.member_removed`。
    async fn oidc_sync_groups(&self, user: &User, names: Vec<String>) {
        match self.storage.sync_external_groups(&user.id, names).await {
            Ok(changes) => {
                // 组成员变了：访问索引的代次加一，已经连着的长连接马上重新判断、SSE 发 resync
                let mut bumped: Vec<&str> = Vec::new();
                for c in &changes {
                    if !bumped.contains(&c.workspace_id.as_str()) {
                        self.access_changed(&c.workspace_id);
                        bumped.push(&c.workspace_id);
                    }
                }
                for c in changes {
                    let action = if c.added {
                        "group.member_added"
                    } else {
                        "group.member_removed"
                    };
                    self.audit(
                        Entry::new(&c.workspace_id, action)
                            .by_user(user)
                            .target("group", &c.group_id, Some(&c.name))
                            .detail(json!({ "user_id": user.id, "user_name": user.name, "via": "oidc" })),
                    );
                }
            }
            Err(e) => tracing::error!("OIDC 同步组失败：{e}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn next_paths() {
        assert_eq!(safe_next("/p/abc?x=1#y").as_deref(), Some("/p/abc?x=1#y"));
        assert_eq!(safe_next("/").as_deref(), Some("/"));
        assert_eq!(safe_next("//evil.com"), None);
        assert_eq!(safe_next("/\\evil.com"), None);
        assert_eq!(safe_next("https://evil.com"), None);
        assert_eq!(safe_next("evil"), None);
        assert_eq!(safe_next("/a b"), None);
        assert_eq!(safe_next("/a\nb"), None);
        assert_eq!(safe_next(""), None);
        assert_eq!(safe_next(&format!("/{}", "a".repeat(3000))), None);
    }

    #[test]
    fn flow_cookie() {
        let s = UrlSigner::with_key(b"k");
        let f = Flow {
            state: "st".into(),
            nonce: "no".into(),
            verifier: "ve".into(),
            next: "/p/x".into(),
            redirect_uri: "http://h/cb".into(),
            exp: 2_000,
        };
        let c = f.seal(&s);
        assert_eq!(Flow::open(&s, &c, 1_000), Ok(f.clone()));
        assert_eq!(Flow::open(&s, &c, 2_000), Err(Failure::Expired));
        // 别的密钥签的、改过内容的、格式不对的都不认
        assert_eq!(
            Flow::open(&UrlSigner::with_key(b"k2"), &c, 1_000),
            Err(Failure::InvalidState)
        );
        let (body, sig) = c.split_once('.').unwrap();
        let other = Flow {
            next: "/evil".into(),
            ..f.clone()
        }
        .seal(&s);
        let other_body = other.split_once('.').unwrap().0;
        assert_eq!(
            Flow::open(&s, &format!("{other_body}.{sig}"), 1_000),
            Err(Failure::InvalidState)
        );
        assert_eq!(Flow::open(&s, body, 1_000), Err(Failure::InvalidState));
        assert_eq!(Flow::open(&s, "", 1_000), Err(Failure::InvalidState));
    }

    #[test]
    fn pkce() {
        // RFC 7636 附录 B 的例子
        assert_eq!(
            pkce_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn claims() {
        let c = IdClaims::parse(
            json!({ "sub": "s", "email": "A@Ex.com", "email_verified": "true",
            "preferred_username": "alice", "groups": ["a", "b", 3] }),
        )
        .unwrap();
        assert!(c.email_verified);
        assert_eq!(c.name.as_deref(), Some("alice"));
        assert_eq!(c.groups("groups"), vec!["a", "b"]);
        assert_eq!(c.groups("roles"), Vec::<String>::new());
        assert!(IdClaims::parse(json!({ "email": "x" })).is_none());
        assert_eq!(domain_of("a@Ex.COM").as_deref(), Some("ex.com"));
        assert_eq!(domain_of("@ex.com"), None);
        assert_eq!(domain_of("nobody"), None);
    }
}
