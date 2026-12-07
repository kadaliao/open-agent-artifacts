//! `sample` 能力（docs/m2-contract.md §5）：页面让模型写一段。服务器转给配置好的 OpenAI 兼容接口（`{base}/chat/completions`），
//! 可以一次给全文，也可以流式逐段给。
//!
//! key（`OAA_LLM_API_KEY`）只放在请求头里：不进日志、不进错误信息、不进响应；上游的原始响应也不往外传。
use crate::model::Principal;
use crate::{Core, Error, Result};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

/// 图片（data URL）合计最多多少字节。
pub const MAX_IMAGES: usize = 4 << 20;
/// 文字（prompt、system、messages）合计最多多少字节。
const MAX_TEXT: usize = 256 << 10;
/// messages 最多几条。
const MAX_MESSAGES: usize = 100;

/// 模型的配置（`OAA_LLM_*`）。故意不实现 Debug：免得 key 被打进日志。
#[derive(Clone)]
pub struct SampleConfig {
    /// 如 `https://api.openai.com/v1`（后面拼 `/chat/completions`）
    pub base_url: String,
    /// 可以不给（本地模型）
    pub api_key: Option<String>,
    pub model: String,
    /// 一次最多写多少 token（页面要的更多时按这个）
    pub max_tokens: u32,
    /// 每个人每分钟最多几次
    pub rate: u32,
    /// 整个请求（含流式读完）最长多久
    pub timeout: Duration,
}

impl SampleConfig {
    pub fn new(base_url: &str, api_key: Option<String>, model: &str) -> SampleConfig {
        SampleConfig {
            base_url: base_url.trim().trim_end_matches('/').to_string(),
            api_key: api_key.filter(|k| !k.is_empty()),
            model: model.trim().to_string(),
            max_tokens: 1024,
            rate: 20,
            timeout: Duration::from_secs(300),
        }
    }
}

pub(crate) struct Inner {
    pub(crate) cfg: SampleConfig,
    http: reqwest::Client,
    /// 每个人最近一分钟的调用时刻
    hits: Mutex<HashMap<String, VecDeque<Instant>>>,
}

/// 模型（没配置时什么都不做）。服务器的配置（`OAA_LLM_*`）在这里；工作区覆盖的见 [`crate::wsettings`]。
#[derive(Default)]
pub struct Sampler {
    inner: RwLock<Option<Arc<Inner>>>,
    /// 工作区覆盖了配置时用的：工作区 → (配置的指纹, 模型)
    pub(crate) by_ws: Mutex<HashMap<String, (String, Arc<Inner>)>>,
}

impl Inner {
    /// `guarded`：只连公网地址、不跟随跳转（工作区管理员填的地址用，防 SSRF）。
    pub(crate) fn new(cfg: SampleConfig, guarded: bool) -> Inner {
        crate::notify::install_tls();
        let mut b = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(cfg.timeout)
            .user_agent("open-agent-artifacts");
        if guarded {
            b = b
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .dns_resolver(Arc::new(crate::ssrf::GuardedResolver));
        }
        Inner {
            cfg,
            http: b.build().expect("建 HTTP 客户端失败"),
            hits: Mutex::new(HashMap::new()),
        }
    }
}

impl Sampler {
    /// 配置模型；None = 关掉。
    pub fn configure(&self, cfg: Option<SampleConfig>) {
        let inner = cfg.map(|cfg| Arc::new(Inner::new(cfg, false)));
        *self.inner.write().unwrap() = inner;
        self.by_ws.lock().unwrap().clear();
    }

    pub fn configured(&self) -> bool {
        self.inner.read().unwrap().is_some()
    }

    pub(crate) fn get(&self) -> Option<Arc<Inner>> {
        self.inner.read().unwrap().clone()
    }

    /// 服务器的配置（含 key，只在服务器内部用）。
    pub(crate) fn server_config(&self) -> Option<SampleConfig> {
        self.get().map(|i| i.cfg.clone())
    }
}

impl Inner {
    /// 记一次；这一分钟超了 `rate` 就 429。
    fn hit(&self, user: &str) -> Result<()> {
        let now = Instant::now();
        let mut hits = self.hits.lock().unwrap();
        // 顺手清掉一分钟内没用过的人
        if hits.len() > 1000 {
            hits.retain(|_, q| q.back().is_some_and(|t| now - *t < Duration::from_secs(60)));
        }
        let q = hits.entry(user.to_string()).or_default();
        while q
            .front()
            .is_some_and(|t| now - *t >= Duration::from_secs(60))
        {
            q.pop_front();
        }
        if q.len() >= self.cfg.rate as usize {
            return Err(Error::coded(
                429,
                "rate_limited",
                format!(
                    "让模型写的次数太多了（每人每分钟最多 {} 次）",
                    self.cfg.rate
                ),
                Value::Null,
            ));
        }
        q.push_back(now);
        Ok(())
    }
}

/// 一条对话。
#[derive(Deserialize, Clone, Debug, utoipa::ToSchema)]
pub struct SampleMessage {
    /// `user` 或 `assistant`
    pub role: String,
    pub content: String,
}

/// 页面的请求：`prompt` 和 `messages` 至少给一个（都给时 prompt 接在最后当一条 user 消息）。
#[derive(Deserialize, Clone, Debug, Default, utoipa::ToSchema)]
pub struct SampleRequest {
    pub prompt: Option<String>,
    pub messages: Option<Vec<SampleMessage>>,
    pub system: Option<String>,
    /// 最多写多少 token（不能超过服务器配置的）
    pub max_tokens: Option<u32>,
    /// 图片（data URL，合计 ≤ 4 MB），跟在最后一条 user 消息里
    pub images: Option<Vec<String>>,
    /// true：用 SSE 逐段返回
    #[serde(default)]
    pub stream: bool,
}

pub(crate) fn not_configured() -> Error {
    Error::coded(
        503,
        "not_configured",
        "服务器没有配置模型（OAA_LLM_BASE_URL、OAA_LLM_MODEL）",
        Value::Null,
    )
}

/// 502：不带 key、不带上游的原始响应。
pub fn upstream_error(status: Option<u16>) -> Error {
    let msg = match status {
        Some(s) => format!("模型服务出错了（HTTP {s}）"),
        None => "连不上模型服务".to_string(),
    };
    Error::coded(502, "upstream_error", msg, Value::Null)
}

/// 拼给上游的请求体。
fn build_body(cfg: &SampleConfig, r: &SampleRequest) -> Result<Value> {
    let mut msgs: Vec<Value> = Vec::new();
    let mut text = 0usize;
    if let Some(s) = r.system.as_deref().filter(|s| !s.trim().is_empty()) {
        text += s.len();
        msgs.push(json!({ "role": "system", "content": s }));
    }
    let given = r.messages.as_deref().unwrap_or_default();
    if given.len() > MAX_MESSAGES {
        return Err(Error::BadRequest(format!(
            "messages 最多 {MAX_MESSAGES} 条"
        )));
    }
    for m in given {
        if m.role != "user" && m.role != "assistant" {
            return Err(Error::BadRequest(
                "messages 里的 role 只能是 user 或 assistant".into(),
            ));
        }
        text += m.content.len();
        msgs.push(json!({ "role": m.role, "content": m.content }));
    }
    if let Some(p) = r.prompt.as_deref().filter(|p| !p.trim().is_empty()) {
        text += p.len();
        msgs.push(json!({ "role": "user", "content": p }));
    }
    if !msgs.iter().any(|m| m["role"] != "system") {
        return Err(Error::BadRequest("要给 prompt 或 messages".into()));
    }
    if text > MAX_TEXT {
        return Err(Error::coded(
            413,
            "too_large",
            format!("文字太长了（合计最多 {} KB）", MAX_TEXT >> 10),
            Value::Null,
        ));
    }
    let images = r.images.as_deref().unwrap_or_default();
    if !images.is_empty() {
        if images.iter().map(String::len).sum::<usize>() > MAX_IMAGES {
            return Err(Error::coded(
                413,
                "too_large",
                format!("图片合计最多 {} MB", MAX_IMAGES >> 20),
                Value::Null,
            ));
        }
        if images
            .iter()
            .any(|i| !i.starts_with("data:image/") || !i.contains(";base64,"))
        {
            return Err(Error::BadRequest(
                "images 要是图片的 data URL（data:image/...;base64,...）".into(),
            ));
        }
        // 图片放进最后一条 user 消息
        let Some(last) = msgs.iter_mut().rev().find(|m| m["role"] == "user") else {
            return Err(Error::BadRequest("带图片时要有一条 user 消息".into()));
        };
        let mut parts = vec![json!({ "type": "text", "text": last["content"] })];
        for i in images {
            parts.push(json!({ "type": "image_url", "image_url": { "url": i } }));
        }
        last["content"] = Value::Array(parts);
    }
    let max = r
        .max_tokens
        .filter(|m| *m > 0)
        .unwrap_or(cfg.max_tokens)
        .min(cfg.max_tokens);
    Ok(json!({
        "model": cfg.model,
        "messages": msgs,
        "max_tokens": max,
        "stream": r.stream,
    }))
}

/// 流式的结果：一段段读（`next` 给下一段，读完给 None）。
pub struct SampleStream {
    resp: reqwest::Response,
    buf: Vec<u8>,
    done: bool,
    pending: VecDeque<String>,
}

impl SampleStream {
    /// 下一段文字；上游结束了是 None。出错是 502 `upstream_error`。
    pub async fn next(&mut self) -> Result<Option<String>> {
        loop {
            if let Some(t) = self.pending.pop_front() {
                return Ok(Some(t));
            }
            if self.done {
                return Ok(None);
            }
            // 先处理已经收到的整行
            if let Some(i) = self.buf.iter().position(|b| *b == b'\n') {
                let line: Vec<u8> = self.buf.drain(..=i).collect();
                self.line(&line);
                continue;
            }
            match self.resp.chunk().await {
                Ok(Some(c)) => self.buf.extend_from_slice(&c),
                Ok(None) => {
                    let rest = std::mem::take(&mut self.buf);
                    self.line(&rest);
                    self.done = true;
                }
                Err(e) => {
                    tracing::warn!(timeout = e.is_timeout(), "模型服务的流式响应中断了");
                    self.done = true;
                    return Err(upstream_error(None));
                }
            }
        }
    }

    /// SSE 的一行：`data: {...}` 取 `choices[0].delta.content`；`data: [DONE]` 结束。
    fn line(&mut self, raw: &[u8]) {
        let s = String::from_utf8_lossy(raw);
        let Some(d) = s.trim().strip_prefix("data:") else {
            return;
        };
        let d = d.trim();
        if d == "[DONE]" {
            self.done = true;
            return;
        }
        if let Ok(v) = serde_json::from_str::<Value>(d)
            && let Some(t) = v["choices"][0]["delta"]["content"].as_str()
            && !t.is_empty()
        {
            self.pending.push_back(t.to_string());
        }
    }
}

/// 一次调用的结果：全文，或者流。
pub enum SampleReply {
    Text(String),
    Stream(SampleStream),
}

impl Core {
    /// 让模型写一段（约定 §5）。网页会话要求作品声明了 `sample`；read 范围的 agent 不行。
    /// 先检查、计数、连上上游并确认状态码正常，再把结果（全文或流）交给调用方。
    pub async fn sample(
        &self,
        artifact_id: &str,
        who: &Principal,
        req: &SampleRequest,
    ) -> Result<SampleReply> {
        let (page, row, role) = self.artifact_for(artifact_id, who, false).await?;
        Self::take_part(who, role)?;
        Self::require_declared(who, &row, "sample")?;
        let inner = self
            .sampler_for(&page.workspace_id)
            .await?
            .ok_or_else(not_configured)?;
        let body = build_body(&inner.cfg, req)?;
        inner.hit(&who.user_id)?;
        let mut rb = inner
            .http
            .post(format!("{}/chat/completions", inner.cfg.base_url))
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body.to_string());
        if let Some(k) = &inner.cfg.api_key {
            rb = rb.bearer_auth(k);
        }
        let resp = match rb.send().await {
            Ok(r) => r,
            Err(e) => {
                // 只记错误的种类：reqwest 的错误文本里有地址
                tracing::warn!(
                    timeout = e.is_timeout(),
                    connect = e.is_connect(),
                    "连不上模型服务"
                );
                return Err(upstream_error(None));
            }
        };
        let status = resp.status();
        if !status.is_success() {
            tracing::warn!(status = status.as_u16(), "模型服务返回错误");
            return Err(upstream_error(Some(status.as_u16())));
        }
        if req.stream {
            return Ok(SampleReply::Stream(SampleStream {
                resp,
                buf: Vec::new(),
                done: false,
                pending: VecDeque::new(),
            }));
        }
        let v: Value = match resp.bytes().await {
            Ok(b) => serde_json::from_slice(&b).unwrap_or(Value::Null),
            Err(e) => {
                tracing::warn!(timeout = e.is_timeout(), "模型服务的响应读不出来");
                return Err(upstream_error(Some(status.as_u16())));
            }
        };
        match v["choices"][0]["message"]["content"].as_str() {
            Some(t) => Ok(SampleReply::Text(t.to_string())),
            None => {
                tracing::warn!("模型服务的响应里没有 choices[0].message.content");
                Err(upstream_error(Some(status.as_u16())))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg() -> SampleConfig {
        SampleConfig::new("http://x/v1/", Some("k".into()), "m")
    }

    #[test]
    fn body() {
        let c = cfg();
        assert_eq!(c.base_url, "http://x/v1");
        let b = build_body(
            &c,
            &SampleRequest {
                prompt: Some("hi".into()),
                system: Some("be brief".into()),
                max_tokens: Some(5000),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(b["max_tokens"], 1024);
        assert_eq!(b["messages"][0]["role"], "system");
        assert_eq!(b["messages"][1], json!({ "role": "user", "content": "hi" }));
        assert!(build_body(&c, &SampleRequest::default()).is_err());
        let bad = SampleRequest {
            messages: Some(vec![SampleMessage {
                role: "system".into(),
                content: "x".into(),
            }]),
            ..Default::default()
        };
        assert!(build_body(&c, &bad).is_err());
        let img = SampleRequest {
            prompt: Some("what is it".into()),
            images: Some(vec!["data:image/png;base64,AAAA".into()]),
            ..Default::default()
        };
        let b = build_body(&c, &img).unwrap();
        assert_eq!(b["messages"][0]["content"][1]["type"], "image_url");
        let img = SampleRequest {
            prompt: Some("x".into()),
            images: Some(vec!["https://example.com/a.png".into()]),
            ..Default::default()
        };
        assert!(build_body(&c, &img).is_err());
    }

    #[test]
    fn rate() {
        let s = Sampler::default();
        assert!(!s.configured());
        let mut c = cfg();
        c.rate = 2;
        s.configure(Some(c));
        let i = s.get().unwrap();
        assert!(i.hit("u").is_ok());
        assert!(i.hit("u").is_ok());
        assert_eq!(i.hit("u").unwrap_err().code(), "rate_limited");
        assert!(i.hit("v").is_ok());
    }
}
