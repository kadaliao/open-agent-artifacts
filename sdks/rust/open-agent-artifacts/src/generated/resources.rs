// 生成的，不要手改：改 docs/openapi.json 或 sdks/operations.json，再跑 `cargo run -p codegen`（在 sdks/rust 下）。
//! 资源和接口：`client.pages().versions().list(id)`。每个接口一个请求构造器：
//! 位置参数是路径参数（和必填的查询参数）、请求体；可选的查询参数用链式方法设；`.await` 发出去。
#![allow(
    rustdoc::broken_intra_doc_links,
    rustdoc::invalid_html_tags,
    rustdoc::bare_urls,
    clippy::doc_lazy_continuation
)]

use crate::Client;
use crate::error::Result;
use crate::request::{Spec, enc};
use crate::types::*;
use futures_util::future::BoxFuture;
use std::future::IntoFuture;

/// `search` 的请求：`GET /api/v1/workspaces/{ws}/search`；返回响应里的 `results`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct SearchRequest {
    client: Client,
    ws: String,
    q: String,
    limit: Option<u64>,
    kind: Option<String>,
    per: Option<String>,
}

impl SearchRequest {
    /// 最多几条，默认 20，最多 100（查询参数 `limit`）
    pub fn limit(mut self, v: u64) -> Self {
        self.limit = Some(v);
        self
    }

    /// page / row / all（默认）（查询参数 `kind`）
    pub fn kind(mut self, v: impl Into<String>) -> Self {
        self.kind = Some(v.into());
        self
    }

    /// `block`：每块一条（同一页最多两条）；默认每页一条（查询参数 `per`）
    pub fn per(mut self, v: impl Into<String>) -> Self {
        self.per = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/search", enc(&self.ws)),
        );
        spec.query("q", self.q.to_string());
        if let Some(v) = &self.limit {
            spec.query("limit", v.to_string());
        }
        if let Some(v) = &self.kind {
            spec.query("kind", v.to_string());
        }
        if let Some(v) = &self.per {
            spec.query("per", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for SearchRequest {
    type Output = Result<Vec<SearchResult>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move {
            let r: SearchResults = client.send_json(spec?).await?;
            Ok(r.results)
        })
    }
}

impl Client {
    /// `agent.*` 的接口
    pub fn agent(&self) -> AgentApi {
        AgentApi {
            client: self.clone(),
        }
    }

    /// `agents.*` 的接口
    pub fn agents(&self) -> AgentsApi {
        AgentsApi {
            client: self.clone(),
        }
    }

    /// `artifacts.*` 的接口
    pub fn artifacts(&self) -> ArtifactsApi {
        ArtifactsApi {
            client: self.clone(),
        }
    }

    /// `auth.*` 的接口
    pub fn auth(&self) -> AuthApi {
        AuthApi {
            client: self.clone(),
        }
    }

    /// `comments.*` 的接口
    pub fn comments(&self) -> CommentsApi {
        CommentsApi {
            client: self.clone(),
        }
    }

    /// `databases.*` 的接口
    pub fn databases(&self) -> DatabasesApi {
        DatabasesApi {
            client: self.clone(),
        }
    }

    /// `files.*` 的接口
    pub fn files(&self) -> FilesApi {
        FilesApi {
            client: self.clone(),
        }
    }

    /// `groups.*` 的接口
    pub fn groups(&self) -> GroupsApi {
        GroupsApi {
            client: self.clone(),
        }
    }

    /// `invites.*` 的接口
    pub fn invites(&self) -> InvitesApi {
        InvitesApi {
            client: self.clone(),
        }
    }

    /// `links.*` 的接口
    pub fn links(&self) -> LinksApi {
        LinksApi {
            client: self.clone(),
        }
    }

    /// `me.*` 的接口
    pub fn me(&self) -> MeApi {
        MeApi {
            client: self.clone(),
        }
    }

    /// `pages.*` 的接口
    pub fn pages(&self) -> PagesApi {
        PagesApi {
            client: self.clone(),
        }
    }

    /// `threads.*` 的接口
    pub fn threads(&self) -> ThreadsApi {
        ThreadsApi {
            client: self.clone(),
        }
    }

    /// `trash.*` 的接口
    pub fn trash(&self) -> TrashApi {
        TrashApi {
            client: self.clone(),
        }
    }

    /// `types.*` 的接口
    pub fn types(&self) -> TypesApi {
        TypesApi {
            client: self.clone(),
        }
    }

    /// `workspaces.*` 的接口
    pub fn workspaces(&self) -> WorkspacesApi {
        WorkspacesApi {
            client: self.clone(),
        }
    }

    /// `GET /api/v1/workspaces/{ws}/search`；返回响应里的 `results`
    pub fn search(&self, ws: impl Into<String>, q: impl Into<String>) -> SearchRequest {
        SearchRequest {
            client: self.clone(),
            ws: ws.into(),
            q: q.into(),
            limit: None,
            kind: None,
            per: None,
        }
    }
}

/// `agent.*` 的接口。
#[derive(Clone, Debug)]
pub struct AgentApi {
    pub(crate) client: Client,
}

impl AgentApi {
    /// `agent.notifications.*` 的接口
    pub fn notifications(&self) -> AgentNotificationsApi {
        AgentNotificationsApi {
            client: self.client.clone(),
        }
    }
}

/// `agent.notifications.*` 的接口。
#[derive(Clone, Debug)]
pub struct AgentNotificationsApi {
    pub(crate) client: Client,
}

/// `agent.notifications.list` 的请求：Agent 取通知（长轮询）：没有新的就等 wait 秒。不给 after / cursor 就是还没处理（ack）的。只有 Agent 能调。
///
/// `GET /api/v1/agent/notifications`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AgentNotificationsListRequest {
    client: Client,
    after: Option<i64>,
    cursor: Option<String>,
    limit: Option<i64>,
    wait: Option<i64>,
}

impl crate::Paginated for AgentNotificationsListRequest {
    type Item = AgentNotification;

    fn cursor(&self) -> Option<String> {
        self.cursor.clone()
    }

    fn with_cursor(&self, cursor: Option<String>) -> Self {
        let mut r = self.clone();
        r.cursor = cursor;
        r
    }

    fn fetch(self) -> crate::pagination::PageFuture<AgentNotification> {
        Box::pin(async move {
            let p: AgentNotes = self.await?;
            Ok((p.notifications, p.next_cursor))
        })
    }
}

impl crate::ListAll<AgentNotificationsListRequest> {
    /// 从这个编号之后取
    pub fn after(self, v: i64) -> Self {
        self.map_request(|r| r.after(v))
    }

    /// 同 after（上次的 next_cursor）
    pub fn cursor(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.cursor(v.into()))
    }

    /// 最多几条，默认 50，最多 100
    pub fn limit(self, v: i64) -> Self {
        self.map_request(|r| r.limit(v))
    }

    /// 没有就等几秒，默认 0，最多 60
    pub fn wait(self, v: i64) -> Self {
        self.map_request(|r| r.wait(v))
    }
}

impl AgentNotificationsListRequest {
    /// 从这个编号之后取（查询参数 `after`）
    pub fn after(mut self, v: i64) -> Self {
        self.after = Some(v);
        self
    }

    /// 同 after（上次的 next_cursor）（查询参数 `cursor`）
    pub fn cursor(mut self, v: impl Into<String>) -> Self {
        self.cursor = Some(v.into());
        self
    }

    /// 最多几条，默认 50，最多 100（查询参数 `limit`）
    pub fn limit(mut self, v: i64) -> Self {
        self.limit = Some(v);
        self
    }

    /// 没有就等几秒，默认 0，最多 60（查询参数 `wait`）
    pub fn wait(mut self, v: i64) -> Self {
        self.wait = Some(v);
        self
    }

    /// 逐条取完所有页（自动带 `cursor`）。
    pub fn into_stream(self) -> crate::ListAll<Self> {
        crate::ListAll::new(self)
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::GET, "/agent/notifications".to_string());
        if let Some(v) = &self.after {
            spec.query("after", v.to_string());
        }
        if let Some(v) = &self.cursor {
            spec.query("cursor", v.to_string());
        }
        if let Some(v) = &self.limit {
            spec.query("limit", v.to_string());
        }
        if let Some(v) = &self.wait {
            spec.query("wait", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for AgentNotificationsListRequest {
    type Output = Result<AgentNotes>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `agent.notifications.ack` 的请求：`POST /api/v1/agent/notifications/ack`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AgentNotificationsAckRequest {
    client: Client,
    body: Ack,
}

impl AgentNotificationsAckRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            "/agent/notifications/ack".to_string(),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for AgentNotificationsAckRequest {
    type Output = Result<Acked>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `agent.notifications.stream` 的请求：SSE：先补发游标之后的（`?after=` / `?cursor=` 或 `Last-Event-ID` 头；都没有就是没处理的），再实时推。每条是 `event: notification`，`id` 是通知编号，`data` 是 AgentNotification。每 25 秒一个注释行保活。只有 Agent 能调。
///
/// `GET /api/v1/agent/notifications/stream`；`.await` 连上以后得到事件流，断了自动重连（带 `Last-Event-ID`）
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AgentNotificationsStreamRequest {
    client: Client,
    after: Option<i64>,
    cursor: Option<String>,
}

impl AgentNotificationsStreamRequest {
    /// 从这个编号之后（查询参数 `after`）
    pub fn after(mut self, v: i64) -> Self {
        self.after = Some(v);
        self
    }

    /// 同 after（查询参数 `cursor`）
    pub fn cursor(mut self, v: impl Into<String>) -> Self {
        self.cursor = Some(v.into());
        self
    }

    fn spec(&self, last_event_id: Option<&str>) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            "/agent/notifications/stream".to_string(),
        );
        if let Some(id) = last_event_id {
            spec.header("last-event-id", id);
        }
        match last_event_id {
            Some(id) => spec.query("after", id.to_string()),
            None => {
                if let Some(v) = &self.after {
                    spec.query("after", v.to_string());
                }
            }
        }
        if let (None, Some(v)) = (last_event_id, &self.cursor) {
            spec.query("cursor", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for AgentNotificationsStreamRequest {
    type Output = Result<crate::events::EventStream<AgentNotification>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        Box::pin(async move {
            let client = self.client.clone();
            client
                .open_events::<AgentNotification>(std::sync::Arc::new(move |last: Option<&str>| {
                    self.spec(last)
                }))
                .await
        })
    }
}

impl AgentNotificationsApi {
    /// Agent 取通知（长轮询）：没有新的就等 wait 秒。不给 after / cursor 就是还没处理（ack）的。只有 Agent 能调。
    ///
    /// `GET /api/v1/agent/notifications`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
    pub fn list(&self) -> AgentNotificationsListRequest {
        AgentNotificationsListRequest {
            client: self.client.clone(),
            after: None,
            cursor: None,
            limit: None,
            wait: None,
        }
    }

    /// 和 [`list`](Self::list) 一样，但逐条取完所有页：返回 `Stream<Item = Result<条目>>`，停止条件是没有下一页、这页是空的或游标没变。
    pub fn list_all(&self) -> crate::ListAll<AgentNotificationsListRequest> {
        self.list().into_stream()
    }

    /// `POST /api/v1/agent/notifications/ack`
    pub fn ack(&self, body: Ack) -> AgentNotificationsAckRequest {
        AgentNotificationsAckRequest {
            client: self.client.clone(),
            body,
        }
    }

    /// SSE：先补发游标之后的（`?after=` / `?cursor=` 或 `Last-Event-ID` 头；都没有就是没处理的），再实时推。每条是 `event: notification`，`id` 是通知编号，`data` 是 AgentNotification。每 25 秒一个注释行保活。只有 Agent 能调。
    ///
    /// `GET /api/v1/agent/notifications/stream`；`.await` 连上以后得到事件流，断了自动重连（带 `Last-Event-ID`）
    pub fn stream(&self) -> AgentNotificationsStreamRequest {
        AgentNotificationsStreamRequest {
            client: self.client.clone(),
            after: None,
            cursor: None,
        }
    }
}

/// `agents.*` 的接口。
#[derive(Clone, Debug)]
pub struct AgentsApi {
    pub(crate) client: Client,
}

/// `agents.list` 的请求：`GET /api/v1/workspaces/{ws}/agents`；返回响应里的 `agents`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AgentsListRequest {
    client: Client,
    ws: String,
}

impl AgentsListRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/agents", enc(&self.ws)),
        );
        Ok(spec)
    }
}

impl IntoFuture for AgentsListRequest {
    type Output = Result<Vec<AgentView>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move {
            let r: AgentList = client.send_json(spec?).await?;
            Ok(r.agents)
        })
    }
}

/// `agents.create` 的请求：`POST /api/v1/workspaces/{ws}/agents`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AgentsCreateRequest {
    client: Client,
    ws: String,
    body: CreateAgent,
}

impl AgentsCreateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/workspaces/{}/agents", enc(&self.ws)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for AgentsCreateRequest {
    type Output = Result<CreatedAgent>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `agents.update` 的请求：`PATCH /api/v1/agents/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AgentsUpdateRequest {
    client: Client,
    id: String,
    body: PatchAgent,
}

impl AgentsUpdateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::PATCH, format!("/agents/{}", enc(&self.id)));
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for AgentsUpdateRequest {
    type Output = Result<Agent>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `agents.revoke` 的请求：撤销：token 马上失效，返回撤销后的 Agent（带 revoked_at）。
///
/// `DELETE /api/v1/agents/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AgentsRevokeRequest {
    client: Client,
    id: String,
}

impl AgentsRevokeRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!("/agents/{}", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for AgentsRevokeRequest {
    type Output = Result<Agent>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `agents.rotate_token` 的请求：`POST /api/v1/agents/{id}/token`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AgentsRotateTokenRequest {
    client: Client,
    id: String,
}

impl AgentsRotateTokenRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/agents/{}/token", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for AgentsRotateTokenRequest {
    type Output = Result<NewToken>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `agents.rotate_webhook_secret` 的请求：`POST /api/v1/agents/{id}/webhook-secret`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AgentsRotateWebhookSecretRequest {
    client: Client,
    id: String,
}

impl AgentsRotateWebhookSecretRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/agents/{}/webhook-secret", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for AgentsRotateWebhookSecretRequest {
    type Output = Result<NewSecret>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl AgentsApi {
    /// `GET /api/v1/workspaces/{ws}/agents`；返回响应里的 `agents`
    pub fn list(&self, ws: impl Into<String>) -> AgentsListRequest {
        AgentsListRequest {
            client: self.client.clone(),
            ws: ws.into(),
        }
    }

    /// `POST /api/v1/workspaces/{ws}/agents`
    pub fn create(&self, ws: impl Into<String>, body: CreateAgent) -> AgentsCreateRequest {
        AgentsCreateRequest {
            client: self.client.clone(),
            ws: ws.into(),
            body,
        }
    }

    /// `PATCH /api/v1/agents/{id}`
    pub fn update(&self, id: impl Into<String>, body: PatchAgent) -> AgentsUpdateRequest {
        AgentsUpdateRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// 撤销：token 马上失效，返回撤销后的 Agent（带 revoked_at）。
    ///
    /// `DELETE /api/v1/agents/{id}`
    pub fn revoke(&self, id: impl Into<String>) -> AgentsRevokeRequest {
        AgentsRevokeRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// `POST /api/v1/agents/{id}/token`
    pub fn rotate_token(&self, id: impl Into<String>) -> AgentsRotateTokenRequest {
        AgentsRotateTokenRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// `POST /api/v1/agents/{id}/webhook-secret`
    pub fn rotate_webhook_secret(&self, id: impl Into<String>) -> AgentsRotateWebhookSecretRequest {
        AgentsRotateWebhookSecretRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }
}

/// `artifacts.*` 的接口。
#[derive(Clone, Debug)]
pub struct ArtifactsApi {
    pub(crate) client: Client,
}

/// `artifacts.list` 的请求：工作区里的作品（不含回收站里的），最近更新的在前；能看工作区就能列。每项和 get_artifact 一样（最新版带文件清单），`creator` 是创建者（带名字）。`cursor` 不是 null 时还有下一页，原样传回来接着取。
///
/// `GET /api/v1/workspaces/{ws}/artifacts`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsListRequest {
    client: Client,
    ws: String,
    sort: Option<String>,
    r#type: Option<String>,
    q: Option<String>,
    cursor: Option<String>,
    limit: Option<i64>,
}

impl crate::Paginated for ArtifactsListRequest {
    type Item = ArtifactView;

    fn cursor(&self) -> Option<String> {
        self.cursor.clone()
    }

    fn with_cursor(&self, cursor: Option<String>) -> Self {
        let mut r = self.clone();
        r.cursor = cursor;
        r
    }

    fn fetch(self) -> crate::pagination::PageFuture<ArtifactView> {
        Box::pin(async move {
            let p: ArtifactList = self.await?;
            Ok((p.artifacts, p.cursor))
        })
    }
}

impl crate::ListAll<ArtifactsListRequest> {
    /// 排序：只有 `updated`（默认，最近更新的在前）
    pub fn sort(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.sort(v.into()))
    }

    /// 只要这个类型的作品；`html` 表示自由 HTML 作品
    pub fn r#type(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.r#type(v.into()))
    }

    /// 标题里含这段（不分大小写）
    pub fn q(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.q(v.into()))
    }

    /// 上一页返回的 cursor
    pub fn cursor(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.cursor(v.into()))
    }

    /// 一页几个，1–200，默认 50
    pub fn limit(self, v: i64) -> Self {
        self.map_request(|r| r.limit(v))
    }
}

impl ArtifactsListRequest {
    /// 排序：只有 `updated`（默认，最近更新的在前）（查询参数 `sort`）
    pub fn sort(mut self, v: impl Into<String>) -> Self {
        self.sort = Some(v.into());
        self
    }

    /// 只要这个类型的作品；`html` 表示自由 HTML 作品（查询参数 `type`）
    pub fn r#type(mut self, v: impl Into<String>) -> Self {
        self.r#type = Some(v.into());
        self
    }

    /// 标题里含这段（不分大小写）（查询参数 `q`）
    pub fn q(mut self, v: impl Into<String>) -> Self {
        self.q = Some(v.into());
        self
    }

    /// 上一页返回的 cursor（查询参数 `cursor`）
    pub fn cursor(mut self, v: impl Into<String>) -> Self {
        self.cursor = Some(v.into());
        self
    }

    /// 一页几个，1–200，默认 50（查询参数 `limit`）
    pub fn limit(mut self, v: i64) -> Self {
        self.limit = Some(v);
        self
    }

    /// 逐条取完所有页（自动带 `cursor`）。
    pub fn into_stream(self) -> crate::ListAll<Self> {
        crate::ListAll::new(self)
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/artifacts", enc(&self.ws)),
        );
        if let Some(v) = &self.sort {
            spec.query("sort", v.to_string());
        }
        if let Some(v) = &self.r#type {
            spec.query("type", v.to_string());
        }
        if let Some(v) = &self.q {
            spec.query("q", v.to_string());
        }
        if let Some(v) = &self.cursor {
            spec.query("cursor", v.to_string());
        }
        if let Some(v) = &self.limit {
            spec.query("limit", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsListRequest {
    type Output = Result<ArtifactList>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.create` 的请求：建作品（第 1 版）。files 里每个文件 content（文本）和 content_base64（二进制）恰好给一个；要有 index.html。路径不能以 / 开头或结尾，不能有空段、. 或 ..，不能以 __oaa/ 开头。给了 type 是从类型建：文件是类型的模板（template/）盖上给的 files，路径都要在类型的 content.root 下（不然 400 `path_reserved_by_type`），要有主内容文件 content.index、符合类型的 schema（不然 400 `invalid_content`，`error.errors`）；capabilities 是作品自己的声明，不能多出类型的（400 `invalid_capabilities`，`error.capability`）。
///
/// `POST /api/v1/workspaces/{ws}/artifacts`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsCreateRequest {
    client: Client,
    ws: String,
    body: CreateArtifactBody,
}

impl ArtifactsCreateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/workspaces/{}/artifacts", enc(&self.ws)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsCreateRequest {
    type Output = Result<ArtifactView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.import` 的请求：导入作品：请求体是 zip（`application/zip`）或单个 HTML（`text/html`，存成 index.html）。zip 里如果所有文件都在同一个顶层目录下，去掉这一层；要有 index.html。给了 type 是导入成类型作品：zip 里的文件都要在类型的 content.root 下（没有一个在的话整体放进 content.root），单个文件存成主内容文件，再盖在类型的模板上。
///
/// `POST /api/v1/workspaces/{ws}/artifacts/import`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsImportRequest {
    client: Client,
    ws: String,
    title: Option<String>,
    parent_id: Option<String>,
    r#type: Option<String>,
    data: bytes::Bytes,
    content_type: Option<String>,
}

impl ArtifactsImportRequest {
    /// 标题；不给用 index.html 的 `<title>`（类型作品用类型的名字）（查询参数 `title`）
    pub fn title(mut self, v: impl Into<String>) -> Self {
        self.title = Some(v.into());
        self
    }

    /// 放在哪个页面下面（查询参数 `parent_id`）
    pub fn parent_id(mut self, v: impl Into<String>) -> Self {
        self.parent_id = Some(v.into());
        self
    }

    /// 导入成这个类型的作品（zip 里是作品自己的文件；单个文件存成主内容文件）（查询参数 `type`）
    pub fn r#type(mut self, v: impl Into<String>) -> Self {
        self.r#type = Some(v.into());
        self
    }

    /// 请求体的类型（`Content-Type`），不设是 `application/octet-stream`
    pub fn content_type(mut self, v: impl Into<String>) -> Self {
        self.content_type = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/workspaces/{}/artifacts/import", enc(&self.ws)),
        );
        if let Some(v) = &self.title {
            spec.query("title", v.to_string());
        }
        if let Some(v) = &self.parent_id {
            spec.query("parent_id", v.to_string());
        }
        if let Some(v) = &self.r#type {
            spec.query("type", v.to_string());
        }
        spec.raw(
            self.content_type
                .clone()
                .unwrap_or_else(|| "application/octet-stream".into()),
            self.data.clone(),
        );
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsImportRequest {
    type Output = Result<ArtifactView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.get` 的请求：`GET /api/v1/artifacts/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsGetRequest {
    client: Client,
    id: String,
}

impl ArtifactsGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/artifacts/{}", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsGetRequest {
    type Output = Result<ArtifactView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.publish` 的请求：发新版本。base_version 不是最新版时整次不生效：409，`error.code = version_conflict`，`error.live_version` 是最新版本号。类型作品只能动类型的 content.root 下的文件（不然 400 `path_reserved_by_type`）；写了主内容文件要符合类型的 schema（400 `invalid_content`）；类型不可用（被卸载、没有这个大版本）时 409 `type_unavailable`，可以用 type_major 换到装着的大版本。
///
/// `POST /api/v1/artifacts/{id}/versions`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsPublishRequest {
    client: Client,
    id: String,
    body: PublishArtifactBody,
}

impl ArtifactsPublishRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/artifacts/{}/versions", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsPublishRequest {
    type Output = Result<VersionView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.edit` 的请求：按顺序替换，每段 old_text 必须在当时的文件里恰好出现一次，有一处不满足就整次不生效：422，`error.code = edit_not_applied`，`error.index`（第几段，从 0 数）、`error.reason`（not_found / ambiguous）。base_version 不是最新版：409 `version_conflict`。
///
/// `POST /api/v1/artifacts/{id}/edit`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsEditRequest {
    client: Client,
    id: String,
    body: EditArtifactBody,
}

impl ArtifactsEditRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/artifacts/{}/edit", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsEditRequest {
    type Output = Result<VersionView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.declare_capabilities` 的请求：`PUT /api/v1/artifacts/{id}/capabilities`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsDeclareCapabilitiesRequest {
    client: Client,
    id: String,
    body: CapabilitiesBody,
}

impl ArtifactsDeclareCapabilitiesRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PUT,
            format!("/artifacts/{}/capabilities", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsDeclareCapabilitiesRequest {
    type Output = Result<ArtifactView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.ticket` 的请求：内容票据。`url` 是 `{内容域名}/c/{票据}/index.html`（iframe 的 src，sandbox 见 docs/m1-contract.md §4），`channel` 给宿主桥认运行时。票据只对这个作品的这一版有效。
///
/// `GET /api/v1/artifacts/{id}/ticket`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsTicketRequest {
    client: Client,
    id: String,
    version: Option<i64>,
}

impl ArtifactsTicketRequest {
    /// 版本号，不给是最新版（查询参数 `version`）
    pub fn version(mut self, v: i64) -> Self {
        self.version = Some(v);
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/artifacts/{}/ticket", enc(&self.id)),
        );
        if let Some(v) = &self.version {
            spec.query("version", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsTicketRequest {
    type Output = Result<Ticket>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.archive` 的请求：`GET /api/v1/artifacts/{id}/archive.zip`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsArchiveRequest {
    client: Client,
    id: String,
    version: Option<i64>,
}

impl ArtifactsArchiveRequest {
    /// 版本号，不给是最新版（查询参数 `version`）
    pub fn version(mut self, v: i64) -> Self {
        self.version = Some(v);
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/artifacts/{}/archive.zip", enc(&self.id)),
        );
        if let Some(v) = &self.version {
            spec.query("version", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsArchiveRequest {
    type Output = Result<bytes::Bytes>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_bytes(spec?).await })
    }
}

impl ArtifactsApi {
    /// `artifacts.assets.*` 的接口
    pub fn assets(&self) -> ArtifactsAssetsApi {
        ArtifactsAssetsApi {
            client: self.client.clone(),
        }
    }

    /// `artifacts.files.*` 的接口
    pub fn files(&self) -> ArtifactsFilesApi {
        ArtifactsFilesApi {
            client: self.client.clone(),
        }
    }

    /// `artifacts.rows.*` 的接口
    pub fn rows(&self) -> ArtifactsRowsApi {
        ArtifactsRowsApi {
            client: self.client.clone(),
        }
    }

    /// `artifacts.state.*` 的接口
    pub fn state(&self) -> ArtifactsStateApi {
        ArtifactsStateApi {
            client: self.client.clone(),
        }
    }

    /// `artifacts.versions.*` 的接口
    pub fn versions(&self) -> ArtifactsVersionsApi {
        ArtifactsVersionsApi {
            client: self.client.clone(),
        }
    }

    /// 工作区里的作品（不含回收站里的），最近更新的在前；能看工作区就能列。每项和 get_artifact 一样（最新版带文件清单），`creator` 是创建者（带名字）。`cursor` 不是 null 时还有下一页，原样传回来接着取。
    ///
    /// `GET /api/v1/workspaces/{ws}/artifacts`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
    pub fn list(&self, ws: impl Into<String>) -> ArtifactsListRequest {
        ArtifactsListRequest {
            client: self.client.clone(),
            ws: ws.into(),
            sort: None,
            r#type: None,
            q: None,
            cursor: None,
            limit: None,
        }
    }

    /// 和 [`list`](Self::list) 一样，但逐条取完所有页：返回 `Stream<Item = Result<条目>>`，停止条件是没有下一页、这页是空的或游标没变。
    pub fn list_all(&self, ws: impl Into<String>) -> crate::ListAll<ArtifactsListRequest> {
        self.list(ws).into_stream()
    }

    /// 建作品（第 1 版）。files 里每个文件 content（文本）和 content_base64（二进制）恰好给一个；要有 index.html。路径不能以 / 开头或结尾，不能有空段、. 或 ..，不能以 __oaa/ 开头。给了 type 是从类型建：文件是类型的模板（template/）盖上给的 files，路径都要在类型的 content.root 下（不然 400 `path_reserved_by_type`），要有主内容文件 content.index、符合类型的 schema（不然 400 `invalid_content`，`error.errors`）；capabilities 是作品自己的声明，不能多出类型的（400 `invalid_capabilities`，`error.capability`）。
    ///
    /// `POST /api/v1/workspaces/{ws}/artifacts`
    pub fn create(
        &self,
        ws: impl Into<String>,
        body: CreateArtifactBody,
    ) -> ArtifactsCreateRequest {
        ArtifactsCreateRequest {
            client: self.client.clone(),
            ws: ws.into(),
            body,
        }
    }

    /// 导入作品：请求体是 zip（`application/zip`）或单个 HTML（`text/html`，存成 index.html）。zip 里如果所有文件都在同一个顶层目录下，去掉这一层；要有 index.html。给了 type 是导入成类型作品：zip 里的文件都要在类型的 content.root 下（没有一个在的话整体放进 content.root），单个文件存成主内容文件，再盖在类型的模板上。
    ///
    /// `POST /api/v1/workspaces/{ws}/artifacts/import`
    pub fn import(
        &self,
        ws: impl Into<String>,
        data: impl Into<bytes::Bytes>,
    ) -> ArtifactsImportRequest {
        ArtifactsImportRequest {
            client: self.client.clone(),
            ws: ws.into(),
            title: None,
            parent_id: None,
            r#type: None,
            data: data.into(),
            content_type: None,
        }
    }

    /// `GET /api/v1/artifacts/{id}`
    pub fn get(&self, id: impl Into<String>) -> ArtifactsGetRequest {
        ArtifactsGetRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// 发新版本。base_version 不是最新版时整次不生效：409，`error.code = version_conflict`，`error.live_version` 是最新版本号。类型作品只能动类型的 content.root 下的文件（不然 400 `path_reserved_by_type`）；写了主内容文件要符合类型的 schema（400 `invalid_content`）；类型不可用（被卸载、没有这个大版本）时 409 `type_unavailable`，可以用 type_major 换到装着的大版本。
    ///
    /// `POST /api/v1/artifacts/{id}/versions`
    pub fn publish(
        &self,
        id: impl Into<String>,
        body: PublishArtifactBody,
    ) -> ArtifactsPublishRequest {
        ArtifactsPublishRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// 按顺序替换，每段 old_text 必须在当时的文件里恰好出现一次，有一处不满足就整次不生效：422，`error.code = edit_not_applied`，`error.index`（第几段，从 0 数）、`error.reason`（not_found / ambiguous）。base_version 不是最新版：409 `version_conflict`。
    ///
    /// `POST /api/v1/artifacts/{id}/edit`
    pub fn edit(&self, id: impl Into<String>, body: EditArtifactBody) -> ArtifactsEditRequest {
        ArtifactsEditRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `PUT /api/v1/artifacts/{id}/capabilities`
    pub fn declare_capabilities(
        &self,
        id: impl Into<String>,
        body: CapabilitiesBody,
    ) -> ArtifactsDeclareCapabilitiesRequest {
        ArtifactsDeclareCapabilitiesRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// 内容票据。`url` 是 `{内容域名}/c/{票据}/index.html`（iframe 的 src，sandbox 见 docs/m1-contract.md §4），`channel` 给宿主桥认运行时。票据只对这个作品的这一版有效。
    ///
    /// `GET /api/v1/artifacts/{id}/ticket`
    pub fn ticket(&self, id: impl Into<String>) -> ArtifactsTicketRequest {
        ArtifactsTicketRequest {
            client: self.client.clone(),
            id: id.into(),
            version: None,
        }
    }

    /// `GET /api/v1/artifacts/{id}/archive.zip`
    pub fn archive(&self, id: impl Into<String>) -> ArtifactsArchiveRequest {
        ArtifactsArchiveRequest {
            client: self.client.clone(),
            id: id.into(),
            version: None,
        }
    }
}

/// `artifacts.assets.*` 的接口。
#[derive(Clone, Debug)]
pub struct ArtifactsAssetsApi {
    pub(crate) client: Client,
}

/// `artifacts.assets.upload` 的请求：上传资源：请求体是文件。返回的 url 是页面里可用的相对地址 `__oaa/files/{id}/{name}`。作品没声明 assets 时网页会话得到 403 `capability_not_declared`。
///
/// `POST /api/v1/artifacts/{id}/assets`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsAssetsUploadRequest {
    client: Client,
    id: String,
    name: Option<String>,
    data: bytes::Bytes,
    content_type: Option<String>,
}

impl ArtifactsAssetsUploadRequest {
    /// 文件名（默认 file）（查询参数 `name`）
    pub fn name(mut self, v: impl Into<String>) -> Self {
        self.name = Some(v.into());
        self
    }

    /// 请求体的类型（`Content-Type`），不设是 `application/octet-stream`
    pub fn content_type(mut self, v: impl Into<String>) -> Self {
        self.content_type = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/artifacts/{}/assets", enc(&self.id)),
        );
        if let Some(v) = &self.name {
            spec.query("name", v.to_string());
        }
        spec.raw(
            self.content_type
                .clone()
                .unwrap_or_else(|| "application/octet-stream".into()),
            self.data.clone(),
        );
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsAssetsUploadRequest {
    type Output = Result<AssetView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl ArtifactsAssetsApi {
    /// 上传资源：请求体是文件。返回的 url 是页面里可用的相对地址 `__oaa/files/{id}/{name}`。作品没声明 assets 时网页会话得到 403 `capability_not_declared`。
    ///
    /// `POST /api/v1/artifacts/{id}/assets`
    pub fn upload(
        &self,
        id: impl Into<String>,
        data: impl Into<bytes::Bytes>,
    ) -> ArtifactsAssetsUploadRequest {
        ArtifactsAssetsUploadRequest {
            client: self.client.clone(),
            id: id.into(),
            name: None,
            data: data.into(),
            content_type: None,
        }
    }
}

/// `artifacts.files.*` 的接口。
#[derive(Clone, Debug)]
pub struct ArtifactsFilesApi {
    pub(crate) client: Client,
}

/// `artifacts.files.list` 的请求：`GET /api/v1/artifacts/{id}/files`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsFilesListRequest {
    client: Client,
    id: String,
    version: Option<i64>,
}

impl ArtifactsFilesListRequest {
    /// 版本号，不给是最新版（查询参数 `version`）
    pub fn version(mut self, v: i64) -> Self {
        self.version = Some(v);
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/artifacts/{}/files", enc(&self.id)),
        );
        if let Some(v) = &self.version {
            spec.query("version", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsFilesListRequest {
    type Output = Result<ArtifactFileList>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.files.get` 的请求：文件的原始字节。一律带 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox`；HTML、脚本、XML 按 `text/plain; charset=utf-8` 给。支持 Range、ETag。
///
/// `GET /api/v1/artifacts/{id}/files/{path}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsFilesGetRequest {
    client: Client,
    id: String,
    path: String,
    version: Option<i64>,
}

impl ArtifactsFilesGetRequest {
    /// 版本号，不给是最新版（查询参数 `version`）
    pub fn version(mut self, v: i64) -> Self {
        self.version = Some(v);
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/artifacts/{}/files/{}", enc(&self.id), enc(&self.path)),
        );
        if let Some(v) = &self.version {
            spec.query("version", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsFilesGetRequest {
    type Output = Result<bytes::Bytes>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_bytes(spec?).await })
    }
}

impl ArtifactsFilesApi {
    /// `GET /api/v1/artifacts/{id}/files`
    pub fn list(&self, id: impl Into<String>) -> ArtifactsFilesListRequest {
        ArtifactsFilesListRequest {
            client: self.client.clone(),
            id: id.into(),
            version: None,
        }
    }

    /// 文件的原始字节。一律带 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox`；HTML、脚本、XML 按 `text/plain; charset=utf-8` 给。支持 Range、ETag。
    ///
    /// `GET /api/v1/artifacts/{id}/files/{path}`
    pub fn get(&self, id: impl Into<String>, path: impl Into<String>) -> ArtifactsFilesGetRequest {
        ArtifactsFilesGetRequest {
            client: self.client.clone(),
            id: id.into(),
            path: path.into(),
            version: None,
        }
    }
}

/// `artifacts.rows.*` 的接口。
#[derive(Clone, Debug)]
pub struct ArtifactsRowsApi {
    pub(crate) client: Client,
}

/// `artifacts.rows.list` 的请求：读一页行。网页会话：集合要在 `db` 声明里（否则 403 `capability_not_declared`，`error.capability` 是 `db:<集合>`），按 read 规则：all 都能读；own 只看到自己建的（对作品有编辑权限的人看到全部）；editors、none 读不了是 403 forbidden。agent 不受规则限制。
///
/// `GET /api/v1/artifacts/{id}/db/{collection}`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsRowsListRequest {
    client: Client,
    id: String,
    collection: String,
    r#where: Option<String>,
    order: Option<String>,
    limit: Option<i64>,
    cursor: Option<String>,
}

impl crate::Paginated for ArtifactsRowsListRequest {
    type Item = RowView;

    fn cursor(&self) -> Option<String> {
        self.cursor.clone()
    }

    fn with_cursor(&self, cursor: Option<String>) -> Self {
        let mut r = self.clone();
        r.cursor = cursor;
        r
    }

    fn fetch(self) -> crate::pagination::PageFuture<RowView> {
        Box::pin(async move {
            let p: RowList = self.await?;
            Ok((p.rows, p.cursor))
        })
    }
}

impl crate::ListAll<ArtifactsRowsListRequest> {
    /// 网址编码的 JSON：字段 → 值，等值匹配，可以多个；`{"$by":"me"}` 是自己建的
    pub fn r#where(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.r#where(v.into()))
    }

    /// 字段名，`-` 开头倒序；`created_at`、`updated_at` 是行的时间。默认按建的先后
    pub fn order(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.order(v.into()))
    }

    /// 一页几行（默认 100，最多 500）
    pub fn limit(self, v: i64) -> Self {
        self.map_request(|r| r.limit(v))
    }

    /// 上一页返回的 cursor
    pub fn cursor(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.cursor(v.into()))
    }
}

impl ArtifactsRowsListRequest {
    /// 网址编码的 JSON：字段 → 值，等值匹配，可以多个；`{"$by":"me"}` 是自己建的（查询参数 `where`）
    pub fn r#where(mut self, v: impl Into<String>) -> Self {
        self.r#where = Some(v.into());
        self
    }

    /// 字段名，`-` 开头倒序；`created_at`、`updated_at` 是行的时间。默认按建的先后（查询参数 `order`）
    pub fn order(mut self, v: impl Into<String>) -> Self {
        self.order = Some(v.into());
        self
    }

    /// 一页几行（默认 100，最多 500）（查询参数 `limit`）
    pub fn limit(mut self, v: i64) -> Self {
        self.limit = Some(v);
        self
    }

    /// 上一页返回的 cursor（查询参数 `cursor`）
    pub fn cursor(mut self, v: impl Into<String>) -> Self {
        self.cursor = Some(v.into());
        self
    }

    /// 逐条取完所有页（自动带 `cursor`）。
    pub fn into_stream(self) -> crate::ListAll<Self> {
        crate::ListAll::new(self)
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/artifacts/{}/db/{}", enc(&self.id), enc(&self.collection)),
        );
        if let Some(v) = &self.r#where {
            spec.query("where", v.to_string());
        }
        if let Some(v) = &self.order {
            spec.query("order", v.to_string());
        }
        if let Some(v) = &self.limit {
            spec.query("limit", v.to_string());
        }
        if let Some(v) = &self.cursor {
            spec.query("cursor", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsRowsListRequest {
    type Output = Result<RowList>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.rows.get` 的请求：`GET /api/v1/artifacts/{id}/db/{collection}/{row}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsRowsGetRequest {
    client: Client,
    id: String,
    collection: String,
    row: String,
}

impl ArtifactsRowsGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!(
                "/artifacts/{}/db/{}/{}",
                enc(&self.id),
                enc(&self.collection),
                enc(&self.row)
            ),
        );
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsRowsGetRequest {
    type Output = Result<RowView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.rows.insert` 的请求：新建一行（rev = 1，created_by 是调用者）。给的 id 已经有了：409 `row_exists`，`error.current` 是现有那一行（读不到时 null）。一行超过 64 KB、作品合计超过 `OAA_DB_MAX_MB`：413 too_large；集合数（50）、行数（10 万）到上限：409 `limit_reached`。
///
/// `POST /api/v1/artifacts/{id}/db/{collection}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsRowsInsertRequest {
    client: Client,
    id: String,
    collection: String,
    body: InsertRowBody,
}

impl ArtifactsRowsInsertRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/artifacts/{}/db/{}", enc(&self.id), enc(&self.collection)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsRowsInsertRequest {
    type Output = Result<RowView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.rows.update` 的请求：浅合并：data 里的字段盖上去，值为 null 的删掉。if_rev 对不上：409 `rev_conflict`，`error.current` 是现在那一行（读不到时 null）。write 规则是 own 时只能改自己建的（否则 403 forbidden）。
///
/// `PATCH /api/v1/artifacts/{id}/db/{collection}/{row}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsRowsUpdateRequest {
    client: Client,
    id: String,
    collection: String,
    row: String,
    body: WriteRowBody,
}

impl ArtifactsRowsUpdateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PATCH,
            format!(
                "/artifacts/{}/db/{}/{}",
                enc(&self.id),
                enc(&self.collection),
                enc(&self.row)
            ),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsRowsUpdateRequest {
    type Output = Result<RowView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.rows.replace` 的请求：整行替换；行不存在就建（if_rev 给 0 表示必须是新建）。冲突、规则、限额同 PATCH 和 POST。
///
/// `PUT /api/v1/artifacts/{id}/db/{collection}/{row}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsRowsReplaceRequest {
    client: Client,
    id: String,
    collection: String,
    row: String,
    body: WriteRowBody,
}

impl ArtifactsRowsReplaceRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PUT,
            format!(
                "/artifacts/{}/db/{}/{}",
                enc(&self.id),
                enc(&self.collection),
                enc(&self.row)
            ),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsRowsReplaceRequest {
    type Output = Result<RowView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.rows.delete` 的请求：删一行（本来就没有也算成功）。if_rev 对不上：409 `rev_conflict`。
///
/// `DELETE /api/v1/artifacts/{id}/db/{collection}/{row}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsRowsDeleteRequest {
    client: Client,
    id: String,
    collection: String,
    row: String,
    if_rev: Option<i64>,
}

impl ArtifactsRowsDeleteRequest {
    /// 要对上的修订号（查询参数 `if_rev`）
    pub fn if_rev(mut self, v: i64) -> Self {
        self.if_rev = Some(v);
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!(
                "/artifacts/{}/db/{}/{}",
                enc(&self.id),
                enc(&self.collection),
                enc(&self.row)
            ),
        );
        if let Some(v) = &self.if_rev {
            spec.query("if_rev", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsRowsDeleteRequest {
    type Output = Result<()>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_empty(spec?).await })
    }
}

impl ArtifactsRowsApi {
    /// 读一页行。网页会话：集合要在 `db` 声明里（否则 403 `capability_not_declared`，`error.capability` 是 `db:<集合>`），按 read 规则：all 都能读；own 只看到自己建的（对作品有编辑权限的人看到全部）；editors、none 读不了是 403 forbidden。agent 不受规则限制。
    ///
    /// `GET /api/v1/artifacts/{id}/db/{collection}`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
    pub fn list(
        &self,
        id: impl Into<String>,
        collection: impl Into<String>,
    ) -> ArtifactsRowsListRequest {
        ArtifactsRowsListRequest {
            client: self.client.clone(),
            id: id.into(),
            collection: collection.into(),
            r#where: None,
            order: None,
            limit: None,
            cursor: None,
        }
    }

    /// 和 [`list`](Self::list) 一样，但逐条取完所有页：返回 `Stream<Item = Result<条目>>`，停止条件是没有下一页、这页是空的或游标没变。
    pub fn list_all(
        &self,
        id: impl Into<String>,
        collection: impl Into<String>,
    ) -> crate::ListAll<ArtifactsRowsListRequest> {
        self.list(id, collection).into_stream()
    }

    /// `GET /api/v1/artifacts/{id}/db/{collection}/{row}`
    pub fn get(
        &self,
        id: impl Into<String>,
        collection: impl Into<String>,
        row: impl Into<String>,
    ) -> ArtifactsRowsGetRequest {
        ArtifactsRowsGetRequest {
            client: self.client.clone(),
            id: id.into(),
            collection: collection.into(),
            row: row.into(),
        }
    }

    /// 新建一行（rev = 1，created_by 是调用者）。给的 id 已经有了：409 `row_exists`，`error.current` 是现有那一行（读不到时 null）。一行超过 64 KB、作品合计超过 `OAA_DB_MAX_MB`：413 too_large；集合数（50）、行数（10 万）到上限：409 `limit_reached`。
    ///
    /// `POST /api/v1/artifacts/{id}/db/{collection}`
    pub fn insert(
        &self,
        id: impl Into<String>,
        collection: impl Into<String>,
        body: InsertRowBody,
    ) -> ArtifactsRowsInsertRequest {
        ArtifactsRowsInsertRequest {
            client: self.client.clone(),
            id: id.into(),
            collection: collection.into(),
            body,
        }
    }

    /// 浅合并：data 里的字段盖上去，值为 null 的删掉。if_rev 对不上：409 `rev_conflict`，`error.current` 是现在那一行（读不到时 null）。write 规则是 own 时只能改自己建的（否则 403 forbidden）。
    ///
    /// `PATCH /api/v1/artifacts/{id}/db/{collection}/{row}`
    pub fn update(
        &self,
        id: impl Into<String>,
        collection: impl Into<String>,
        row: impl Into<String>,
        body: WriteRowBody,
    ) -> ArtifactsRowsUpdateRequest {
        ArtifactsRowsUpdateRequest {
            client: self.client.clone(),
            id: id.into(),
            collection: collection.into(),
            row: row.into(),
            body,
        }
    }

    /// 整行替换；行不存在就建（if_rev 给 0 表示必须是新建）。冲突、规则、限额同 PATCH 和 POST。
    ///
    /// `PUT /api/v1/artifacts/{id}/db/{collection}/{row}`
    pub fn replace(
        &self,
        id: impl Into<String>,
        collection: impl Into<String>,
        row: impl Into<String>,
        body: WriteRowBody,
    ) -> ArtifactsRowsReplaceRequest {
        ArtifactsRowsReplaceRequest {
            client: self.client.clone(),
            id: id.into(),
            collection: collection.into(),
            row: row.into(),
            body,
        }
    }

    /// 删一行（本来就没有也算成功）。if_rev 对不上：409 `rev_conflict`。
    ///
    /// `DELETE /api/v1/artifacts/{id}/db/{collection}/{row}`
    pub fn delete(
        &self,
        id: impl Into<String>,
        collection: impl Into<String>,
        row: impl Into<String>,
    ) -> ArtifactsRowsDeleteRequest {
        ArtifactsRowsDeleteRequest {
            client: self.client.clone(),
            id: id.into(),
            collection: collection.into(),
            row: row.into(),
            if_rev: None,
        }
    }
}

/// `artifacts.state.*` 的接口。
#[derive(Clone, Debug)]
pub struct ArtifactsStateApi {
    pub(crate) client: Client,
}

/// `artifacts.state.list` 的请求：共享状态。作品没声明 state 时，网页会话得到 403 `capability_not_declared`（agent 不受限）。
///
/// `GET /api/v1/artifacts/{id}/state`；返回响应里的 `entries`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsStateListRequest {
    client: Client,
    id: String,
    prefix: Option<String>,
}

impl ArtifactsStateListRequest {
    /// 键的前缀，不给是全部（查询参数 `prefix`）
    pub fn prefix(mut self, v: impl Into<String>) -> Self {
        self.prefix = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/artifacts/{}/state", enc(&self.id)),
        );
        if let Some(v) = &self.prefix {
            spec.query("prefix", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsStateListRequest {
    type Output = Result<Vec<StateEntry>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move {
            let r: ArtifactStateList = client.send_json(spec?).await?;
            Ok(r.entries)
        })
    }
}

/// `artifacts.state.get` 的请求：`GET /api/v1/artifacts/{id}/state/{key}`；404 时返回 `None`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsStateGetRequest {
    client: Client,
    id: String,
    key: String,
}

impl ArtifactsStateGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/artifacts/{}/state/{}", enc(&self.id), enc(&self.key)),
        );
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsStateGetRequest {
    type Output = Result<Option<StateEntry>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_optional(spec?).await })
    }
}

/// `artifacts.state.set` 的请求：写一个键（rev 加一；新建时记下建的人 created_by）。if_rev 对不上：409，`error.code = rev_conflict`，`error.current` 是现在的条目（不存在是 null）。网页会话按声明里 state 的写入规则（`write`、`rules`：editors / own / all，默认 editors），违反了 403 `forbidden`（`error.message` 说明是哪条规则）；agent 不受规则限制。值太大、键太多、合计太大：413 too_large。
///
/// `PUT /api/v1/artifacts/{id}/state/{key}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsStateSetRequest {
    client: Client,
    id: String,
    key: String,
    body: PutStateBody,
}

impl ArtifactsStateSetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PUT,
            format!("/artifacts/{}/state/{}", enc(&self.id), enc(&self.key)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsStateSetRequest {
    type Output = Result<StateEntry>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.state.delete` 的请求：删一个键（本来就没有也算成功）。写入规则和写一样：违反了 403 `forbidden`；if_rev 对不上 409 `rev_conflict`。
///
/// `DELETE /api/v1/artifacts/{id}/state/{key}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsStateDeleteRequest {
    client: Client,
    id: String,
    key: String,
    if_rev: Option<i64>,
}

impl ArtifactsStateDeleteRequest {
    /// 要对上的修订号（0 = 必须不存在）（查询参数 `if_rev`）
    pub fn if_rev(mut self, v: i64) -> Self {
        self.if_rev = Some(v);
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!("/artifacts/{}/state/{}", enc(&self.id), enc(&self.key)),
        );
        if let Some(v) = &self.if_rev {
            spec.query("if_rev", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsStateDeleteRequest {
    type Output = Result<()>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_empty(spec?).await })
    }
}

impl ArtifactsStateApi {
    /// 共享状态。作品没声明 state 时，网页会话得到 403 `capability_not_declared`（agent 不受限）。
    ///
    /// `GET /api/v1/artifacts/{id}/state`；返回响应里的 `entries`
    pub fn list(&self, id: impl Into<String>) -> ArtifactsStateListRequest {
        ArtifactsStateListRequest {
            client: self.client.clone(),
            id: id.into(),
            prefix: None,
        }
    }

    /// `GET /api/v1/artifacts/{id}/state/{key}`；404 时返回 `None`
    pub fn get(&self, id: impl Into<String>, key: impl Into<String>) -> ArtifactsStateGetRequest {
        ArtifactsStateGetRequest {
            client: self.client.clone(),
            id: id.into(),
            key: key.into(),
        }
    }

    /// 写一个键（rev 加一；新建时记下建的人 created_by）。if_rev 对不上：409，`error.code = rev_conflict`，`error.current` 是现在的条目（不存在是 null）。网页会话按声明里 state 的写入规则（`write`、`rules`：editors / own / all，默认 editors），违反了 403 `forbidden`（`error.message` 说明是哪条规则）；agent 不受规则限制。值太大、键太多、合计太大：413 too_large。
    ///
    /// `PUT /api/v1/artifacts/{id}/state/{key}`
    pub fn set(
        &self,
        id: impl Into<String>,
        key: impl Into<String>,
        body: PutStateBody,
    ) -> ArtifactsStateSetRequest {
        ArtifactsStateSetRequest {
            client: self.client.clone(),
            id: id.into(),
            key: key.into(),
            body,
        }
    }

    /// 删一个键（本来就没有也算成功）。写入规则和写一样：违反了 403 `forbidden`；if_rev 对不上 409 `rev_conflict`。
    ///
    /// `DELETE /api/v1/artifacts/{id}/state/{key}`
    pub fn delete(
        &self,
        id: impl Into<String>,
        key: impl Into<String>,
    ) -> ArtifactsStateDeleteRequest {
        ArtifactsStateDeleteRequest {
            client: self.client.clone(),
            id: id.into(),
            key: key.into(),
            if_rev: None,
        }
    }
}

/// `artifacts.versions.*` 的接口。
#[derive(Clone, Debug)]
pub struct ArtifactsVersionsApi {
    pub(crate) client: Client,
}

/// `artifacts.versions.list` 的请求：`GET /api/v1/artifacts/{id}/versions`；返回响应里的 `versions`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsVersionsListRequest {
    client: Client,
    id: String,
}

impl ArtifactsVersionsListRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/artifacts/{}/versions", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsVersionsListRequest {
    type Output = Result<Vec<VersionView>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move {
            let r: ArtifactVersionList = client.send_json(spec?).await?;
            Ok(r.versions)
        })
    }
}

/// `artifacts.versions.get` 的请求：`GET /api/v1/artifacts/{id}/versions/{seq}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsVersionsGetRequest {
    client: Client,
    id: String,
    seq: i64,
}

impl ArtifactsVersionsGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/artifacts/{}/versions/{}", enc(&self.id), self.seq),
        );
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsVersionsGetRequest {
    type Output = Result<VersionView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `artifacts.versions.restore` 的请求：`POST /api/v1/artifacts/{id}/versions/{seq}/restore`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ArtifactsVersionsRestoreRequest {
    client: Client,
    id: String,
    seq: i64,
    body: RestoreArtifactBody,
}

impl ArtifactsVersionsRestoreRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/artifacts/{}/versions/{}/restore", enc(&self.id), self.seq),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for ArtifactsVersionsRestoreRequest {
    type Output = Result<VersionView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl ArtifactsVersionsApi {
    /// `GET /api/v1/artifacts/{id}/versions`；返回响应里的 `versions`
    pub fn list(&self, id: impl Into<String>) -> ArtifactsVersionsListRequest {
        ArtifactsVersionsListRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// `GET /api/v1/artifacts/{id}/versions/{seq}`
    pub fn get(&self, id: impl Into<String>, seq: i64) -> ArtifactsVersionsGetRequest {
        ArtifactsVersionsGetRequest {
            client: self.client.clone(),
            id: id.into(),
            seq,
        }
    }

    /// `POST /api/v1/artifacts/{id}/versions/{seq}/restore`
    pub fn restore(
        &self,
        id: impl Into<String>,
        seq: i64,
        body: RestoreArtifactBody,
    ) -> ArtifactsVersionsRestoreRequest {
        ArtifactsVersionsRestoreRequest {
            client: self.client.clone(),
            id: id.into(),
            seq,
            body,
        }
    }
}

/// `auth.*` 的接口。
#[derive(Clone, Debug)]
pub struct AuthApi {
    pub(crate) client: Client,
}

/// `auth.config` 的请求：`GET /api/v1/auth/config`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AuthConfigRequest {
    client: Client,
}

impl AuthConfigRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::GET, "/auth/config".to_string());
        Ok(spec)
    }
}

impl IntoFuture for AuthConfigRequest {
    type Output = Result<AuthConfigBody>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `auth.login` 的请求：`POST /api/v1/auth/login`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AuthLoginRequest {
    client: Client,
    body: LoginBody,
}

impl AuthLoginRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::POST, "/auth/login".to_string());
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for AuthLoginRequest {
    type Output = Result<Me>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `auth.demo` 的请求：演示登录（`OAA_DEMO_USER`，本地登录模式）：不用密码，以配的演示账号登录，Set-Cookie 带会话（1 天）。这个账号只能看：改东西的接口都回 403 `demo_read_only`（退出登录、库的查询、文件签名、把通知标成已读除外），自己的资料、密码也不能改。没配演示账号时 404；账号在哪个工作区不只是 viewer 时 403（不让进）；每个 IP 每小时最多 20 次，超了 429 + Retry-After。
///
/// `POST /api/v1/auth/demo`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AuthDemoRequest {
    client: Client,
}

impl AuthDemoRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::POST, "/auth/demo".to_string());
        Ok(spec)
    }
}

impl IntoFuture for AuthDemoRequest {
    type Output = Result<Me>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `auth.logout` 的请求：`POST /api/v1/auth/logout`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AuthLogoutRequest {
    client: Client,
}

impl AuthLogoutRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::POST, "/auth/logout".to_string());
        Ok(spec)
    }
}

impl IntoFuture for AuthLogoutRequest {
    type Output = Result<()>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_empty(spec?).await })
    }
}

/// `auth.signup` 的请求：注册（本地登录模式）。OAA_SIGNUP：invite（默认，要凭邀请）、open、off。
///
/// `POST /api/v1/auth/signup`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct AuthSignupRequest {
    client: Client,
    body: SignupBody,
}

impl AuthSignupRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::POST, "/auth/signup".to_string());
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for AuthSignupRequest {
    type Output = Result<Me>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl AuthApi {
    /// `GET /api/v1/auth/config`
    pub fn config(&self) -> AuthConfigRequest {
        AuthConfigRequest {
            client: self.client.clone(),
        }
    }

    /// `POST /api/v1/auth/login`
    pub fn login(&self, body: LoginBody) -> AuthLoginRequest {
        AuthLoginRequest {
            client: self.client.clone(),
            body,
        }
    }

    /// 演示登录（`OAA_DEMO_USER`，本地登录模式）：不用密码，以配的演示账号登录，Set-Cookie 带会话（1 天）。这个账号只能看：改东西的接口都回 403 `demo_read_only`（退出登录、库的查询、文件签名、把通知标成已读除外），自己的资料、密码也不能改。没配演示账号时 404；账号在哪个工作区不只是 viewer 时 403（不让进）；每个 IP 每小时最多 20 次，超了 429 + Retry-After。
    ///
    /// `POST /api/v1/auth/demo`
    pub fn demo(&self) -> AuthDemoRequest {
        AuthDemoRequest {
            client: self.client.clone(),
        }
    }

    /// `POST /api/v1/auth/logout`
    pub fn logout(&self) -> AuthLogoutRequest {
        AuthLogoutRequest {
            client: self.client.clone(),
        }
    }

    /// 注册（本地登录模式）。OAA_SIGNUP：invite（默认，要凭邀请）、open、off。
    ///
    /// `POST /api/v1/auth/signup`
    pub fn signup(&self, body: SignupBody) -> AuthSignupRequest {
        AuthSignupRequest {
            client: self.client.clone(),
            body,
        }
    }
}

/// `comments.*` 的接口。
#[derive(Clone, Debug)]
pub struct CommentsApi {
    pub(crate) client: Client,
}

/// `comments.update` 的请求：只有作者能改。
///
/// `PATCH /api/v1/comments/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct CommentsUpdateRequest {
    client: Client,
    id: String,
    body: EditComment,
}

impl CommentsUpdateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PATCH,
            format!("/comments/{}", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for CommentsUpdateRequest {
    type Output = Result<CommentView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `comments.delete` 的请求：`DELETE /api/v1/comments/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct CommentsDeleteRequest {
    client: Client,
    id: String,
}

impl CommentsDeleteRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!("/comments/{}", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for CommentsDeleteRequest {
    type Output = Result<()>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_empty(spec?).await })
    }
}

impl CommentsApi {
    /// 只有作者能改。
    ///
    /// `PATCH /api/v1/comments/{id}`
    pub fn update(&self, id: impl Into<String>, body: EditComment) -> CommentsUpdateRequest {
        CommentsUpdateRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `DELETE /api/v1/comments/{id}`
    pub fn delete(&self, id: impl Into<String>) -> CommentsDeleteRequest {
        CommentsDeleteRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }
}

/// `databases.*` 的接口。
#[derive(Clone, Debug)]
pub struct DatabasesApi {
    pub(crate) client: Client,
}

/// `databases.create` 的请求：`POST /api/v1/workspaces/{ws}/databases`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesCreateRequest {
    client: Client,
    ws: String,
    body: NewDb,
}

impl DatabasesCreateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/workspaces/{}/databases", enc(&self.ws)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for DatabasesCreateRequest {
    type Output = Result<DbInfo>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `databases.import_csv` 的请求：`POST /api/v1/workspaces/{ws}/databases/import`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesImportCsvRequest {
    client: Client,
    ws: String,
    title: Option<String>,
    parent_id: Option<String>,
    data: bytes::Bytes,
}

impl DatabasesImportCsvRequest {
    /// 库名（multipart 里的 title 优先；都没有用文件名）（查询参数 `title`）
    pub fn title(mut self, v: impl Into<String>) -> Self {
        self.title = Some(v.into());
        self
    }

    /// 放在哪个页面下（不给放在根上）（查询参数 `parent_id`）
    pub fn parent_id(mut self, v: impl Into<String>) -> Self {
        self.parent_id = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/workspaces/{}/databases/import", enc(&self.ws)),
        );
        if let Some(v) = &self.title {
            spec.query("title", v.to_string());
        }
        if let Some(v) = &self.parent_id {
            spec.query("parent_id", v.to_string());
        }
        spec.raw("text/csv", self.data.clone());
        Ok(spec)
    }
}

impl IntoFuture for DatabasesImportCsvRequest {
    type Output = Result<DbInfo>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `databases.get` 的请求：`GET /api/v1/databases/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesGetRequest {
    client: Client,
    id: String,
}

impl DatabasesGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/databases/{}", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for DatabasesGetRequest {
    type Output = Result<DbInfo>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `databases.query` 的请求：`POST /api/v1/databases/{id}/query`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesQueryRequest {
    client: Client,
    id: String,
    body: QueryReq,
}

impl DatabasesQueryRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/databases/{}/query", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for DatabasesQueryRequest {
    type Output = Result<QueryResult>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `databases.export_csv` 的请求：`GET /api/v1/databases/{id}/export.csv`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesExportCsvRequest {
    client: Client,
    id: String,
}

impl DatabasesExportCsvRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/databases/{}/export.csv", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for DatabasesExportCsvRequest {
    type Output = Result<bytes::Bytes>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_bytes(spec?).await })
    }
}

/// `databases.press_button` 的请求：`POST /api/v1/databases/{id}/button/{row}/{key}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesPressButtonRequest {
    client: Client,
    id: String,
    row: String,
    key: String,
}

impl DatabasesPressButtonRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!(
                "/databases/{}/button/{}/{}",
                enc(&self.id),
                enc(&self.row),
                enc(&self.key)
            ),
        );
        Ok(spec)
    }
}

impl IntoFuture for DatabasesPressButtonRequest {
    type Output = Result<Pressed>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl DatabasesApi {
    /// `databases.history.*` 的接口
    pub fn history(&self) -> DatabasesHistoryApi {
        DatabasesHistoryApi {
            client: self.client.clone(),
        }
    }

    /// `databases.rows.*` 的接口
    pub fn rows(&self) -> DatabasesRowsApi {
        DatabasesRowsApi {
            client: self.client.clone(),
        }
    }

    /// `databases.schema.*` 的接口
    pub fn schema(&self) -> DatabasesSchemaApi {
        DatabasesSchemaApi {
            client: self.client.clone(),
        }
    }

    /// `databases.views.*` 的接口
    pub fn views(&self) -> DatabasesViewsApi {
        DatabasesViewsApi {
            client: self.client.clone(),
        }
    }

    /// `POST /api/v1/workspaces/{ws}/databases`
    pub fn create(&self, ws: impl Into<String>, body: NewDb) -> DatabasesCreateRequest {
        DatabasesCreateRequest {
            client: self.client.clone(),
            ws: ws.into(),
            body,
        }
    }

    /// `POST /api/v1/workspaces/{ws}/databases/import`
    pub fn import_csv(
        &self,
        ws: impl Into<String>,
        data: impl Into<bytes::Bytes>,
    ) -> DatabasesImportCsvRequest {
        DatabasesImportCsvRequest {
            client: self.client.clone(),
            ws: ws.into(),
            title: None,
            parent_id: None,
            data: data.into(),
        }
    }

    /// `GET /api/v1/databases/{id}`
    pub fn get(&self, id: impl Into<String>) -> DatabasesGetRequest {
        DatabasesGetRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// `POST /api/v1/databases/{id}/query`
    pub fn query(&self, id: impl Into<String>, body: QueryReq) -> DatabasesQueryRequest {
        DatabasesQueryRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `GET /api/v1/databases/{id}/export.csv`
    pub fn export_csv(&self, id: impl Into<String>) -> DatabasesExportCsvRequest {
        DatabasesExportCsvRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// `POST /api/v1/databases/{id}/button/{row}/{key}`
    pub fn press_button(
        &self,
        id: impl Into<String>,
        row: impl Into<String>,
        key: impl Into<String>,
    ) -> DatabasesPressButtonRequest {
        DatabasesPressButtonRequest {
            client: self.client.clone(),
            id: id.into(),
            row: row.into(),
            key: key.into(),
        }
    }
}

/// `databases.history.*` 的接口。
#[derive(Clone, Debug)]
pub struct DatabasesHistoryApi {
    pub(crate) client: Client,
}

/// `databases.history.list` 的请求：`GET /api/v1/databases/{id}/history`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesHistoryListRequest {
    client: Client,
    id: String,
    row: Option<String>,
    prop: Option<String>,
    limit: Option<u64>,
    cursor: Option<String>,
}

impl crate::Paginated for DatabasesHistoryListRequest {
    type Item = DbHistoryItem;

    fn cursor(&self) -> Option<String> {
        self.cursor.clone()
    }

    fn with_cursor(&self, cursor: Option<String>) -> Self {
        let mut r = self.clone();
        r.cursor = cursor;
        r
    }

    fn fetch(self) -> crate::pagination::PageFuture<DbHistoryItem> {
        Box::pin(async move {
            let p: DbHistory = self.await?;
            Ok((p.items, p.next_cursor))
        })
    }
}

impl crate::ListAll<DatabasesHistoryListRequest> {
    /// 只看这一行
    pub fn row(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.row(v.into()))
    }

    /// 只看这个属性（key 或名字）
    pub fn prop(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.prop(v.into()))
    }

    /// 一页几条，默认 200，最多 1000
    pub fn limit(self, v: u64) -> Self {
        self.map_request(|r| r.limit(v))
    }

    /// 上一页给的 `next_cursor`
    pub fn cursor(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.cursor(v.into()))
    }
}

impl DatabasesHistoryListRequest {
    /// 只看这一行（查询参数 `row`）
    pub fn row(mut self, v: impl Into<String>) -> Self {
        self.row = Some(v.into());
        self
    }

    /// 只看这个属性（key 或名字）（查询参数 `prop`）
    pub fn prop(mut self, v: impl Into<String>) -> Self {
        self.prop = Some(v.into());
        self
    }

    /// 一页几条，默认 200，最多 1000（查询参数 `limit`）
    pub fn limit(mut self, v: u64) -> Self {
        self.limit = Some(v);
        self
    }

    /// 上一页给的 `next_cursor`（查询参数 `cursor`）
    pub fn cursor(mut self, v: impl Into<String>) -> Self {
        self.cursor = Some(v.into());
        self
    }

    /// 逐条取完所有页（自动带 `cursor`）。
    pub fn into_stream(self) -> crate::ListAll<Self> {
        crate::ListAll::new(self)
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/databases/{}/history", enc(&self.id)),
        );
        if let Some(v) = &self.row {
            spec.query("row", v.to_string());
        }
        if let Some(v) = &self.prop {
            spec.query("prop", v.to_string());
        }
        if let Some(v) = &self.limit {
            spec.query("limit", v.to_string());
        }
        if let Some(v) = &self.cursor {
            spec.query("cursor", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for DatabasesHistoryListRequest {
    type Output = Result<DbHistory>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `databases.history.undo` 的请求：`POST /api/v1/databases/{id}/history/undo`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesHistoryUndoRequest {
    client: Client,
    id: String,
    body: UndoBody,
}

impl DatabasesHistoryUndoRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/databases/{}/history/undo", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for DatabasesHistoryUndoRequest {
    type Output = Result<DbUndone>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl DatabasesHistoryApi {
    /// `GET /api/v1/databases/{id}/history`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
    pub fn list(&self, id: impl Into<String>) -> DatabasesHistoryListRequest {
        DatabasesHistoryListRequest {
            client: self.client.clone(),
            id: id.into(),
            row: None,
            prop: None,
            limit: None,
            cursor: None,
        }
    }

    /// 和 [`list`](Self::list) 一样，但逐条取完所有页：返回 `Stream<Item = Result<条目>>`，停止条件是没有下一页、这页是空的或游标没变。
    pub fn list_all(&self, id: impl Into<String>) -> crate::ListAll<DatabasesHistoryListRequest> {
        self.list(id).into_stream()
    }

    /// `POST /api/v1/databases/{id}/history/undo`
    pub fn undo(&self, id: impl Into<String>, body: UndoBody) -> DatabasesHistoryUndoRequest {
        DatabasesHistoryUndoRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }
}

/// `databases.rows.*` 的接口。
#[derive(Clone, Debug)]
pub struct DatabasesRowsApi {
    pub(crate) client: Client,
}

/// `databases.rows.list` 的请求：`GET /api/v1/databases/{id}/rows`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesRowsListRequest {
    client: Client,
    id: String,
    since: Option<i64>,
}

impl DatabasesRowsListRequest {
    /// 只要这个 seq 之后改了的行（和删了的行 id）；不给是全量（查询参数 `since`）
    pub fn since(mut self, v: i64) -> Self {
        self.since = Some(v);
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/databases/{}/rows", enc(&self.id)),
        );
        if let Some(v) = &self.since {
            spec.query("since", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for DatabasesRowsListRequest {
    type Output = Result<RowsDelta>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `databases.rows.add` 的请求：`POST /api/v1/databases/{id}/rows`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesRowsAddRequest {
    client: Client,
    id: String,
    body: AddRows,
}

impl DatabasesRowsAddRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/databases/{}/rows", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for DatabasesRowsAddRequest {
    type Output = Result<AddedRows>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `databases.rows.update` 的请求：`PATCH /api/v1/databases/{id}/rows`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesRowsUpdateRequest {
    client: Client,
    id: String,
    body: PatchRows,
}

impl DatabasesRowsUpdateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PATCH,
            format!("/databases/{}/rows", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for DatabasesRowsUpdateRequest {
    type Output = Result<Patched>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `databases.rows.delete` 的请求：`DELETE /api/v1/databases/{id}/rows`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesRowsDeleteRequest {
    client: Client,
    id: String,
    body: Ids,
}

impl DatabasesRowsDeleteRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!("/databases/{}/rows", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for DatabasesRowsDeleteRequest {
    type Output = Result<Seq>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `databases.rows.delete_one` 的请求：`DELETE /api/v1/databases/{id}/rows/{row}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesRowsDeleteOneRequest {
    client: Client,
    id: String,
    row: String,
}

impl DatabasesRowsDeleteOneRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!("/databases/{}/rows/{}", enc(&self.id), enc(&self.row)),
        );
        Ok(spec)
    }
}

impl IntoFuture for DatabasesRowsDeleteOneRequest {
    type Output = Result<Seq>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl DatabasesRowsApi {
    /// `GET /api/v1/databases/{id}/rows`
    pub fn list(&self, id: impl Into<String>) -> DatabasesRowsListRequest {
        DatabasesRowsListRequest {
            client: self.client.clone(),
            id: id.into(),
            since: None,
        }
    }

    /// `POST /api/v1/databases/{id}/rows`
    pub fn add(&self, id: impl Into<String>, body: AddRows) -> DatabasesRowsAddRequest {
        DatabasesRowsAddRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `PATCH /api/v1/databases/{id}/rows`
    pub fn update(&self, id: impl Into<String>, body: PatchRows) -> DatabasesRowsUpdateRequest {
        DatabasesRowsUpdateRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `DELETE /api/v1/databases/{id}/rows`
    pub fn delete(&self, id: impl Into<String>, body: Ids) -> DatabasesRowsDeleteRequest {
        DatabasesRowsDeleteRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `DELETE /api/v1/databases/{id}/rows/{row}`
    pub fn delete_one(
        &self,
        id: impl Into<String>,
        row: impl Into<String>,
    ) -> DatabasesRowsDeleteOneRequest {
        DatabasesRowsDeleteOneRequest {
            client: self.client.clone(),
            id: id.into(),
            row: row.into(),
        }
    }
}

/// `databases.schema.*` 的接口。
#[derive(Clone, Debug)]
pub struct DatabasesSchemaApi {
    pub(crate) client: Client,
}

/// `databases.schema.update` 的请求：`PATCH /api/v1/databases/{id}/schema`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesSchemaUpdateRequest {
    client: Client,
    id: String,
    body: SchemaOps,
}

impl DatabasesSchemaUpdateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PATCH,
            format!("/databases/{}/schema", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for DatabasesSchemaUpdateRequest {
    type Output = Result<SchemaChanged>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `databases.schema.undo` 的请求：`POST /api/v1/databases/{id}/schema/undo`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesSchemaUndoRequest {
    client: Client,
    id: String,
    body: Undo,
}

impl DatabasesSchemaUndoRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/databases/{}/schema/undo", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for DatabasesSchemaUndoRequest {
    type Output = Result<SchemaUndone>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl DatabasesSchemaApi {
    /// `PATCH /api/v1/databases/{id}/schema`
    pub fn update(&self, id: impl Into<String>, body: SchemaOps) -> DatabasesSchemaUpdateRequest {
        DatabasesSchemaUpdateRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `POST /api/v1/databases/{id}/schema/undo`
    pub fn undo(&self, id: impl Into<String>, body: Undo) -> DatabasesSchemaUndoRequest {
        DatabasesSchemaUndoRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }
}

/// `databases.views.*` 的接口。
#[derive(Clone, Debug)]
pub struct DatabasesViewsApi {
    pub(crate) client: Client,
}

/// `databases.views.create` 的请求：`POST /api/v1/databases/{id}/views`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesViewsCreateRequest {
    client: Client,
    id: String,
    body: serde_json::Value,
}

impl DatabasesViewsCreateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/databases/{}/views", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for DatabasesViewsCreateRequest {
    type Output = Result<DbView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `databases.views.replace` 的请求：`PUT /api/v1/databases/{id}/views`；返回响应里的 `views`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesViewsReplaceRequest {
    client: Client,
    id: String,
    body: PutViews,
}

impl DatabasesViewsReplaceRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PUT,
            format!("/databases/{}/views", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for DatabasesViewsReplaceRequest {
    type Output = Result<Vec<DbView>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move {
            let r: Views = client.send_json(spec?).await?;
            Ok(r.views)
        })
    }
}

/// `databases.views.update` 的请求：`PATCH /api/v1/databases/{id}/views/{view}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesViewsUpdateRequest {
    client: Client,
    id: String,
    view: String,
    body: serde_json::Value,
}

impl DatabasesViewsUpdateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PATCH,
            format!("/databases/{}/views/{}", enc(&self.id), enc(&self.view)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for DatabasesViewsUpdateRequest {
    type Output = Result<DbView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `databases.views.delete` 的请求：`DELETE /api/v1/databases/{id}/views/{view}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct DatabasesViewsDeleteRequest {
    client: Client,
    id: String,
    view: String,
}

impl DatabasesViewsDeleteRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!("/databases/{}/views/{}", enc(&self.id), enc(&self.view)),
        );
        Ok(spec)
    }
}

impl IntoFuture for DatabasesViewsDeleteRequest {
    type Output = Result<()>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_empty(spec?).await })
    }
}

impl DatabasesViewsApi {
    /// `POST /api/v1/databases/{id}/views`
    pub fn create(
        &self,
        id: impl Into<String>,
        body: serde_json::Value,
    ) -> DatabasesViewsCreateRequest {
        DatabasesViewsCreateRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `PUT /api/v1/databases/{id}/views`；返回响应里的 `views`
    pub fn replace(&self, id: impl Into<String>, body: PutViews) -> DatabasesViewsReplaceRequest {
        DatabasesViewsReplaceRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `PATCH /api/v1/databases/{id}/views/{view}`
    pub fn update(
        &self,
        id: impl Into<String>,
        view: impl Into<String>,
        body: serde_json::Value,
    ) -> DatabasesViewsUpdateRequest {
        DatabasesViewsUpdateRequest {
            client: self.client.clone(),
            id: id.into(),
            view: view.into(),
            body,
        }
    }

    /// `DELETE /api/v1/databases/{id}/views/{view}`
    pub fn delete(
        &self,
        id: impl Into<String>,
        view: impl Into<String>,
    ) -> DatabasesViewsDeleteRequest {
        DatabasesViewsDeleteRequest {
            client: self.client.clone(),
            id: id.into(),
            view: view.into(),
        }
    }
}

/// `files.*` 的接口。
#[derive(Clone, Debug)]
pub struct FilesApi {
    pub(crate) client: Client,
}

/// `files.upload` 的请求：上传文件：`multipart/form-data` 的 `file` 字段，或者原始正文 + `X-Filename` 头（文件名按网址规则编码）。大小上限见 OAA_MAX_UPLOAD_MB。图片会算宽高和 blurhash，音视频算时长。
///
/// `POST /api/v1/workspaces/{ws}/files`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct FilesUploadRequest {
    client: Client,
    ws: String,
    page_id: Option<String>,
    filename: String,
    data: bytes::Bytes,
}

impl FilesUploadRequest {
    /// 归属节点（页面、库、行、作品），要能编辑它（只能看 403，看不到 404）：能看到它的人能读这个文件。不给时只有上传者和管理员能读，之后上传者经接口或 MCP 把它写进哪个节点就归到哪里（查询参数 `page_id`）
    pub fn page_id(mut self, v: impl Into<String>) -> Self {
        self.page_id = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/workspaces/{}/files", enc(&self.ws)),
        );
        if let Some(v) = &self.page_id {
            spec.query("page_id", v.to_string());
        }
        spec.header("x-filename", enc(&self.filename));
        spec.raw("application/octet-stream", self.data.clone());
        Ok(spec)
    }
}

impl IntoFuture for FilesUploadRequest {
    type Output = Result<Uploaded>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `files.download` 的请求：同 `/files/{id}/{name}`，不带文件名。
///
/// `GET /api/v1/files/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct FilesDownloadRequest {
    client: Client,
    id: String,
    w: Option<u32>,
    exp: Option<i64>,
    sig: Option<String>,
    range: Option<String>,
}

impl FilesDownloadRequest {
    /// 缩略图宽度（图片才有，给 WebP）（查询参数 `w`）
    pub fn w(mut self, v: u32) -> Self {
        self.w = Some(v);
        self
    }

    /// 签名地址的过期时间（unix 秒），见 `POST /files/sign`（查询参数 `exp`）
    pub fn exp(mut self, v: i64) -> Self {
        self.exp = Some(v);
        self
    }

    /// 签名，和 `exp` 一起给；有效就不用登录（查询参数 `sig`）
    pub fn sig(mut self, v: impl Into<String>) -> Self {
        self.sig = Some(v.into());
        self
    }

    /// `bytes=a-b`，只认一段（请求头参数 `Range`）
    pub fn range(mut self, v: impl Into<String>) -> Self {
        self.range = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::GET, format!("/files/{}", enc(&self.id)));
        if let Some(v) = &self.w {
            spec.query("w", v.to_string());
        }
        if let Some(v) = &self.exp {
            spec.query("exp", v.to_string());
        }
        if let Some(v) = &self.sig {
            spec.query("sig", v.to_string());
        }
        if let Some(v) = &self.range {
            spec.header("Range", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for FilesDownloadRequest {
    type Output = Result<bytes::Bytes>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_bytes(spec?).await })
    }
}

/// `files.download_named` 的请求：下载上传的文件：原来的类型；带 ETag、长缓存、Range。`?w=` 给图片的缩略图（WebP）。SVG、HTML 之类带 `Content-Security-Policy: sandbox`，SVG 当附件下载。不是这个工作区的成员当不存在（404）。带了有效的签名（`?exp=&sig=`，见 `POST /files/sign`）就不用登录；签名过期了或者不对回 403（登录了、看得到的照样给）。
///
/// `GET /api/v1/files/{id}/{name}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct FilesDownloadNamedRequest {
    client: Client,
    id: String,
    name: String,
    w: Option<u32>,
    exp: Option<i64>,
    sig: Option<String>,
    range: Option<String>,
}

impl FilesDownloadNamedRequest {
    /// 缩略图宽度（图片才有，给 WebP）（查询参数 `w`）
    pub fn w(mut self, v: u32) -> Self {
        self.w = Some(v);
        self
    }

    /// 签名地址的过期时间（unix 秒），见 `POST /files/sign`（查询参数 `exp`）
    pub fn exp(mut self, v: i64) -> Self {
        self.exp = Some(v);
        self
    }

    /// 签名，和 `exp` 一起给；有效就不用登录（查询参数 `sig`）
    pub fn sig(mut self, v: impl Into<String>) -> Self {
        self.sig = Some(v.into());
        self
    }

    /// `bytes=a-b`，只认一段（请求头参数 `Range`）
    pub fn range(mut self, v: impl Into<String>) -> Self {
        self.range = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/files/{}/{}", enc(&self.id), enc(&self.name)),
        );
        if let Some(v) = &self.w {
            spec.query("w", v.to_string());
        }
        if let Some(v) = &self.exp {
            spec.query("exp", v.to_string());
        }
        if let Some(v) = &self.sig {
            spec.query("sig", v.to_string());
        }
        if let Some(v) = &self.range {
            spec.header("Range", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for FilesDownloadNamedRequest {
    type Output = Result<bytes::Bytes>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_bytes(spec?).await })
    }
}

/// `files.media` 的请求：转存的外部图片（链接卡片的封面、头像之类），按内容的 hash。登录了就能看，带了有效的签名（`?exp=&sig=`）也行。`?w=` 给缩略图（WebP），支持 Range。
///
/// `GET /api/v1/media/{hash}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct FilesMediaRequest {
    client: Client,
    hash: String,
    w: Option<u32>,
    exp: Option<i64>,
    sig: Option<String>,
    range: Option<String>,
}

impl FilesMediaRequest {
    /// 缩略图宽度（查询参数 `w`）
    pub fn w(mut self, v: u32) -> Self {
        self.w = Some(v);
        self
    }

    /// 签名地址的过期时间（unix 秒），见 `POST /files/sign`（查询参数 `exp`）
    pub fn exp(mut self, v: i64) -> Self {
        self.exp = Some(v);
        self
    }

    /// 签名，和 `exp` 一起给；有效就不用登录（查询参数 `sig`）
    pub fn sig(mut self, v: impl Into<String>) -> Self {
        self.sig = Some(v.into());
        self
    }

    /// `bytes=a-b`，只认一段（请求头参数 `Range`）
    pub fn range(mut self, v: impl Into<String>) -> Self {
        self.range = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::GET, format!("/media/{}", enc(&self.hash)));
        if let Some(v) = &self.w {
            spec.query("w", v.to_string());
        }
        if let Some(v) = &self.exp {
            spec.query("exp", v.to_string());
        }
        if let Some(v) = &self.sig {
            spec.query("sig", v.to_string());
        }
        if let Some(v) = &self.range {
            spec.header("Range", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for FilesMediaRequest {
    type Output = Result<bytes::Bytes>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_bytes(spec?).await })
    }
}

/// `files.sign` 的请求：给文件、转存的图片签名，拿到不用登录就能打开的地址（`<img>`、链接带不了 `Authorization`：跨域 iframe、Web Component、宿主自己渲染的 HTML 用）。签名不包含 `w` 和文件名，拿到以后可以自己加 `w=`。只签调用者看得到的；拿到地址的人在有效期内不登录也能打开，别外传。
///
/// `POST /api/v1/files/sign`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct FilesSignRequest {
    client: Client,
    body: SignFileUrls,
}

impl FilesSignRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::POST, "/files/sign".to_string());
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for FilesSignRequest {
    type Output = Result<SignedFileUrls>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `files.copy` 的请求：把一个上传文件复制到某个节点（编辑器粘贴、拖进来别处的图片和文件时调）：新文件和原来的共用同一份内容，归属是这个节点（能看到这个节点的人能读）。要能读原来的文件、能写这个节点。原来的归属已经是它就原样返回；没有归属、是自己传的就直接归过去。同一个节点里已经有内容和名字都一样的文件时返回那一个。读不了的文件、看不到的节点是 404，能看不能写是 403。
///
/// `POST /api/v1/files/{id}/copy`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct FilesCopyRequest {
    client: Client,
    id: String,
    body: CopyFile,
}

impl FilesCopyRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/files/{}/copy", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for FilesCopyRequest {
    type Output = Result<Uploaded>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl FilesApi {
    /// 上传文件：`multipart/form-data` 的 `file` 字段，或者原始正文 + `X-Filename` 头（文件名按网址规则编码）。大小上限见 OAA_MAX_UPLOAD_MB。图片会算宽高和 blurhash，音视频算时长。
    ///
    /// `POST /api/v1/workspaces/{ws}/files`
    pub fn upload(
        &self,
        ws: impl Into<String>,
        filename: impl Into<String>,
        data: impl Into<bytes::Bytes>,
    ) -> FilesUploadRequest {
        FilesUploadRequest {
            client: self.client.clone(),
            ws: ws.into(),
            page_id: None,
            filename: filename.into(),
            data: data.into(),
        }
    }

    /// 同 `/files/{id}/{name}`，不带文件名。
    ///
    /// `GET /api/v1/files/{id}`
    pub fn download(&self, id: impl Into<String>) -> FilesDownloadRequest {
        FilesDownloadRequest {
            client: self.client.clone(),
            id: id.into(),
            w: None,
            exp: None,
            sig: None,
            range: None,
        }
    }

    /// 下载上传的文件：原来的类型；带 ETag、长缓存、Range。`?w=` 给图片的缩略图（WebP）。SVG、HTML 之类带 `Content-Security-Policy: sandbox`，SVG 当附件下载。不是这个工作区的成员当不存在（404）。带了有效的签名（`?exp=&sig=`，见 `POST /files/sign`）就不用登录；签名过期了或者不对回 403（登录了、看得到的照样给）。
    ///
    /// `GET /api/v1/files/{id}/{name}`
    pub fn download_named(
        &self,
        id: impl Into<String>,
        name: impl Into<String>,
    ) -> FilesDownloadNamedRequest {
        FilesDownloadNamedRequest {
            client: self.client.clone(),
            id: id.into(),
            name: name.into(),
            w: None,
            exp: None,
            sig: None,
            range: None,
        }
    }

    /// 转存的外部图片（链接卡片的封面、头像之类），按内容的 hash。登录了就能看，带了有效的签名（`?exp=&sig=`）也行。`?w=` 给缩略图（WebP），支持 Range。
    ///
    /// `GET /api/v1/media/{hash}`
    pub fn media(&self, hash: impl Into<String>) -> FilesMediaRequest {
        FilesMediaRequest {
            client: self.client.clone(),
            hash: hash.into(),
            w: None,
            exp: None,
            sig: None,
            range: None,
        }
    }

    /// 给文件、转存的图片签名，拿到不用登录就能打开的地址（`<img>`、链接带不了 `Authorization`：跨域 iframe、Web Component、宿主自己渲染的 HTML 用）。签名不包含 `w` 和文件名，拿到以后可以自己加 `w=`。只签调用者看得到的；拿到地址的人在有效期内不登录也能打开，别外传。
    ///
    /// `POST /api/v1/files/sign`
    pub fn sign(&self, body: SignFileUrls) -> FilesSignRequest {
        FilesSignRequest {
            client: self.client.clone(),
            body,
        }
    }

    /// 把一个上传文件复制到某个节点（编辑器粘贴、拖进来别处的图片和文件时调）：新文件和原来的共用同一份内容，归属是这个节点（能看到这个节点的人能读）。要能读原来的文件、能写这个节点。原来的归属已经是它就原样返回；没有归属、是自己传的就直接归过去。同一个节点里已经有内容和名字都一样的文件时返回那一个。读不了的文件、看不到的节点是 404，能看不能写是 403。
    ///
    /// `POST /api/v1/files/{id}/copy`
    pub fn copy(&self, id: impl Into<String>, body: CopyFile) -> FilesCopyRequest {
        FilesCopyRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }
}

/// `groups.*` 的接口。
#[derive(Clone, Debug)]
pub struct GroupsApi {
    pub(crate) client: Client,
}

/// `groups.list` 的请求：`GET /api/v1/workspaces/{ws}/groups`；返回响应里的 `groups`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct GroupsListRequest {
    client: Client,
    ws: String,
}

impl GroupsListRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/groups", enc(&self.ws)),
        );
        Ok(spec)
    }
}

impl IntoFuture for GroupsListRequest {
    type Output = Result<Vec<Group>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move {
            let r: GroupList = client.send_json(spec?).await?;
            Ok(r.groups)
        })
    }
}

/// `groups.create` 的请求：`POST /api/v1/workspaces/{ws}/groups`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct GroupsCreateRequest {
    client: Client,
    ws: String,
    body: CreateGroup,
}

impl GroupsCreateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/workspaces/{}/groups", enc(&self.ws)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for GroupsCreateRequest {
    type Output = Result<Group>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `groups.get` 的请求：`GET /api/v1/groups/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct GroupsGetRequest {
    client: Client,
    id: String,
}

impl GroupsGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::GET, format!("/groups/{}", enc(&self.id)));
        Ok(spec)
    }
}

impl IntoFuture for GroupsGetRequest {
    type Output = Result<GroupDetail>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `groups.update` 的请求：`PATCH /api/v1/groups/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct GroupsUpdateRequest {
    client: Client,
    id: String,
    body: PatchGroup,
}

impl GroupsUpdateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::PATCH, format!("/groups/{}", enc(&self.id)));
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for GroupsUpdateRequest {
    type Output = Result<Group>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `groups.delete` 的请求：`DELETE /api/v1/groups/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct GroupsDeleteRequest {
    client: Client,
    id: String,
}

impl GroupsDeleteRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!("/groups/{}", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for GroupsDeleteRequest {
    type Output = Result<()>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_empty(spec?).await })
    }
}

impl GroupsApi {
    /// `groups.members.*` 的接口
    pub fn members(&self) -> GroupsMembersApi {
        GroupsMembersApi {
            client: self.client.clone(),
        }
    }

    /// `GET /api/v1/workspaces/{ws}/groups`；返回响应里的 `groups`
    pub fn list(&self, ws: impl Into<String>) -> GroupsListRequest {
        GroupsListRequest {
            client: self.client.clone(),
            ws: ws.into(),
        }
    }

    /// `POST /api/v1/workspaces/{ws}/groups`
    pub fn create(&self, ws: impl Into<String>, body: CreateGroup) -> GroupsCreateRequest {
        GroupsCreateRequest {
            client: self.client.clone(),
            ws: ws.into(),
            body,
        }
    }

    /// `GET /api/v1/groups/{id}`
    pub fn get(&self, id: impl Into<String>) -> GroupsGetRequest {
        GroupsGetRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// `PATCH /api/v1/groups/{id}`
    pub fn update(&self, id: impl Into<String>, body: PatchGroup) -> GroupsUpdateRequest {
        GroupsUpdateRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `DELETE /api/v1/groups/{id}`
    pub fn delete(&self, id: impl Into<String>) -> GroupsDeleteRequest {
        GroupsDeleteRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }
}

/// `groups.members.*` 的接口。
#[derive(Clone, Debug)]
pub struct GroupsMembersApi {
    pub(crate) client: Client,
}

/// `groups.members.add` 的请求：`PUT /api/v1/groups/{id}/members/{user_id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct GroupsMembersAddRequest {
    client: Client,
    id: String,
    user_id: String,
}

impl GroupsMembersAddRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PUT,
            format!("/groups/{}/members/{}", enc(&self.id), enc(&self.user_id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for GroupsMembersAddRequest {
    type Output = Result<Group>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `groups.members.remove` 的请求：`DELETE /api/v1/groups/{id}/members/{user_id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct GroupsMembersRemoveRequest {
    client: Client,
    id: String,
    user_id: String,
}

impl GroupsMembersRemoveRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!("/groups/{}/members/{}", enc(&self.id), enc(&self.user_id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for GroupsMembersRemoveRequest {
    type Output = Result<Group>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl GroupsMembersApi {
    /// `PUT /api/v1/groups/{id}/members/{user_id}`
    pub fn add(
        &self,
        id: impl Into<String>,
        user_id: impl Into<String>,
    ) -> GroupsMembersAddRequest {
        GroupsMembersAddRequest {
            client: self.client.clone(),
            id: id.into(),
            user_id: user_id.into(),
        }
    }

    /// `DELETE /api/v1/groups/{id}/members/{user_id}`
    pub fn remove(
        &self,
        id: impl Into<String>,
        user_id: impl Into<String>,
    ) -> GroupsMembersRemoveRequest {
        GroupsMembersRemoveRequest {
            client: self.client.clone(),
            id: id.into(),
            user_id: user_id.into(),
        }
    }
}

/// `invites.*` 的接口。
#[derive(Clone, Debug)]
pub struct InvitesApi {
    pub(crate) client: Client,
}

/// `invites.get` 的请求：打开邀请链接时看的：哪个工作区、什么角色、谁邀请的。不用登录。
///
/// `GET /api/v1/invites/{token}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct InvitesGetRequest {
    client: Client,
    token: String,
}

impl InvitesGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/invites/{}", enc(&self.token)),
        );
        Ok(spec)
    }
}

impl IntoFuture for InvitesGetRequest {
    type Output = Result<InviteInfo>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `invites.accept` 的请求：接受邀请，加入工作区（已经在里面的不降角色）。返回加入后的 /me。
///
/// `POST /api/v1/invites/{token}/accept`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct InvitesAcceptRequest {
    client: Client,
    token: String,
}

impl InvitesAcceptRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/invites/{}/accept", enc(&self.token)),
        );
        Ok(spec)
    }
}

impl IntoFuture for InvitesAcceptRequest {
    type Output = Result<Me>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `invites.list` 的请求：`GET /api/v1/workspaces/{ws}/invites`；返回响应里的 `invites`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct InvitesListRequest {
    client: Client,
    ws: String,
}

impl InvitesListRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/invites", enc(&self.ws)),
        );
        Ok(spec)
    }
}

impl IntoFuture for InvitesListRequest {
    type Output = Result<Vec<InviteView>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move {
            let r: InviteList = client.send_json(spec?).await?;
            Ok(r.invites)
        })
    }
}

/// `invites.create` 的请求：`POST /api/v1/workspaces/{ws}/invites`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct InvitesCreateRequest {
    client: Client,
    ws: String,
    body: NewInvite,
}

impl InvitesCreateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/workspaces/{}/invites", enc(&self.ws)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for InvitesCreateRequest {
    type Output = Result<InviteView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `invites.revoke` 的请求：`DELETE /api/v1/workspaces/{ws}/invites/{token}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct InvitesRevokeRequest {
    client: Client,
    ws: String,
    token: String,
}

impl InvitesRevokeRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!("/workspaces/{}/invites/{}", enc(&self.ws), enc(&self.token)),
        );
        Ok(spec)
    }
}

impl IntoFuture for InvitesRevokeRequest {
    type Output = Result<()>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_empty(spec?).await })
    }
}

impl InvitesApi {
    /// 打开邀请链接时看的：哪个工作区、什么角色、谁邀请的。不用登录。
    ///
    /// `GET /api/v1/invites/{token}`
    pub fn get(&self, token: impl Into<String>) -> InvitesGetRequest {
        InvitesGetRequest {
            client: self.client.clone(),
            token: token.into(),
        }
    }

    /// 接受邀请，加入工作区（已经在里面的不降角色）。返回加入后的 /me。
    ///
    /// `POST /api/v1/invites/{token}/accept`
    pub fn accept(&self, token: impl Into<String>) -> InvitesAcceptRequest {
        InvitesAcceptRequest {
            client: self.client.clone(),
            token: token.into(),
        }
    }

    /// `GET /api/v1/workspaces/{ws}/invites`；返回响应里的 `invites`
    pub fn list(&self, ws: impl Into<String>) -> InvitesListRequest {
        InvitesListRequest {
            client: self.client.clone(),
            ws: ws.into(),
        }
    }

    /// `POST /api/v1/workspaces/{ws}/invites`
    pub fn create(&self, ws: impl Into<String>, body: NewInvite) -> InvitesCreateRequest {
        InvitesCreateRequest {
            client: self.client.clone(),
            ws: ws.into(),
            body,
        }
    }

    /// `DELETE /api/v1/workspaces/{ws}/invites/{token}`
    pub fn revoke(&self, ws: impl Into<String>, token: impl Into<String>) -> InvitesRevokeRequest {
        InvitesRevokeRequest {
            client: self.client.clone(),
            ws: ws.into(),
            token: token.into(),
        }
    }
}

/// `links.*` 的接口。
#[derive(Clone, Debug)]
pub struct LinksApi {
    pub(crate) client: Client,
}

/// `links.unfurl` 的请求：解析一个网址成卡片：上传的文件直接从库里给，本站的库给视图列表，别的网址去抓（有缓存，图片转存到 /media）。
///
/// `GET /api/v1/unfurl`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct LinksUnfurlRequest {
    client: Client,
    url: String,
}

impl LinksUnfurlRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::GET, "/unfurl".to_string());
        spec.query("url", self.url.to_string());
        Ok(spec)
    }
}

impl IntoFuture for LinksUnfurlRequest {
    type Output = Result<UnfurlCard>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl LinksApi {
    /// 解析一个网址成卡片：上传的文件直接从库里给，本站的库给视图列表，别的网址去抓（有缓存，图片转存到 /media）。
    ///
    /// `GET /api/v1/unfurl`
    pub fn unfurl(&self, url: impl Into<String>) -> LinksUnfurlRequest {
        LinksUnfurlRequest {
            client: self.client.clone(),
            url: url.into(),
        }
    }
}

/// `me.*` 的接口。
#[derive(Clone, Debug)]
pub struct MeApi {
    pub(crate) client: Client,
}

/// `me.get` 的请求：`GET /api/v1/me`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct MeGetRequest {
    client: Client,
}

impl MeGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::GET, "/me".to_string());
        Ok(spec)
    }
}

impl IntoFuture for MeGetRequest {
    type Output = Result<Me>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `me.update` 的请求：`PATCH /api/v1/me`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct MeUpdateRequest {
    client: Client,
    body: MePatch,
}

impl MeUpdateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::PATCH, "/me".to_string());
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for MeUpdateRequest {
    type Output = Result<Me>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `me.change_password` 的请求：改密码（本地登录）。别的会话都退出，这次请求用的会话保留。
///
/// `POST /api/v1/me/password`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct MeChangePasswordRequest {
    client: Client,
    body: PasswordBody,
}

impl MeChangePasswordRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::POST, "/me/password".to_string());
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for MeChangePasswordRequest {
    type Output = Result<()>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_empty(spec?).await })
    }
}

impl MeApi {
    /// `me.notifications.*` 的接口
    pub fn notifications(&self) -> MeNotificationsApi {
        MeNotificationsApi {
            client: self.client.clone(),
        }
    }

    /// `GET /api/v1/me`
    pub fn get(&self) -> MeGetRequest {
        MeGetRequest {
            client: self.client.clone(),
        }
    }

    /// `PATCH /api/v1/me`
    pub fn update(&self, body: MePatch) -> MeUpdateRequest {
        MeUpdateRequest {
            client: self.client.clone(),
            body,
        }
    }

    /// 改密码（本地登录）。别的会话都退出，这次请求用的会话保留。
    ///
    /// `POST /api/v1/me/password`
    pub fn change_password(&self, body: PasswordBody) -> MeChangePasswordRequest {
        MeChangePasswordRequest {
            client: self.client.clone(),
            body,
        }
    }
}

/// `me.notifications.*` 的接口。
#[derive(Clone, Debug)]
pub struct MeNotificationsApi {
    pub(crate) client: Client,
}

/// `me.notifications.list` 的请求：`GET /api/v1/me/notifications`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct MeNotificationsListRequest {
    client: Client,
    after: Option<i64>,
    cursor: Option<String>,
    limit: Option<i64>,
}

impl crate::Paginated for MeNotificationsListRequest {
    type Item = InboxNotification;

    fn cursor(&self) -> Option<String> {
        self.cursor.clone()
    }

    fn with_cursor(&self, cursor: Option<String>) -> Self {
        let mut r = self.clone();
        r.cursor = cursor;
        r
    }

    fn fetch(self) -> crate::pagination::PageFuture<InboxNotification> {
        Box::pin(async move {
            let p: Inbox = self.await?;
            Ok((p.notifications, p.next_cursor))
        })
    }
}

impl crate::ListAll<MeNotificationsListRequest> {
    /// 从这个编号往旧的翻
    pub fn after(self, v: i64) -> Self {
        self.map_request(|r| r.after(v))
    }

    /// 同 after（上次的 next_cursor）
    pub fn cursor(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.cursor(v.into()))
    }

    /// 最多几条，默认 50，最多 100
    pub fn limit(self, v: i64) -> Self {
        self.map_request(|r| r.limit(v))
    }
}

impl MeNotificationsListRequest {
    /// 从这个编号往旧的翻（查询参数 `after`）
    pub fn after(mut self, v: i64) -> Self {
        self.after = Some(v);
        self
    }

    /// 同 after（上次的 next_cursor）（查询参数 `cursor`）
    pub fn cursor(mut self, v: impl Into<String>) -> Self {
        self.cursor = Some(v.into());
        self
    }

    /// 最多几条，默认 50，最多 100（查询参数 `limit`）
    pub fn limit(mut self, v: i64) -> Self {
        self.limit = Some(v);
        self
    }

    /// 逐条取完所有页（自动带 `cursor`）。
    pub fn into_stream(self) -> crate::ListAll<Self> {
        crate::ListAll::new(self)
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::GET, "/me/notifications".to_string());
        if let Some(v) = &self.after {
            spec.query("after", v.to_string());
        }
        if let Some(v) = &self.cursor {
            spec.query("cursor", v.to_string());
        }
        if let Some(v) = &self.limit {
            spec.query("limit", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for MeNotificationsListRequest {
    type Output = Result<Inbox>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `me.notifications.mark_read` 的请求：`POST /api/v1/me/notifications/read`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct MeNotificationsMarkReadRequest {
    client: Client,
    body: ReadNotes,
}

impl MeNotificationsMarkReadRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::POST, "/me/notifications/read".to_string());
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for MeNotificationsMarkReadRequest {
    type Output = Result<ReadCount>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl MeNotificationsApi {
    /// `GET /api/v1/me/notifications`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
    pub fn list(&self) -> MeNotificationsListRequest {
        MeNotificationsListRequest {
            client: self.client.clone(),
            after: None,
            cursor: None,
            limit: None,
        }
    }

    /// 和 [`list`](Self::list) 一样，但逐条取完所有页：返回 `Stream<Item = Result<条目>>`，停止条件是没有下一页、这页是空的或游标没变。
    pub fn list_all(&self) -> crate::ListAll<MeNotificationsListRequest> {
        self.list().into_stream()
    }

    /// `POST /api/v1/me/notifications/read`
    pub fn mark_read(&self, body: ReadNotes) -> MeNotificationsMarkReadRequest {
        MeNotificationsMarkReadRequest {
            client: self.client.clone(),
            body,
        }
    }
}

/// `pages.*` 的接口。
#[derive(Clone, Debug)]
pub struct PagesApi {
    pub(crate) client: Client,
}

/// `pages.list` 的请求：`GET /api/v1/workspaces/{ws}/pages`；返回响应里的 `pages`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesListRequest {
    client: Client,
    ws: String,
}

impl PagesListRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/pages", enc(&self.ws)),
        );
        Ok(spec)
    }
}

impl IntoFuture for PagesListRequest {
    type Output = Result<Vec<Page>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move {
            let r: PageList = client.send_json(spec?).await?;
            Ok(r.pages)
        })
    }
}

/// `pages.create` 的请求：`POST /api/v1/workspaces/{ws}/pages`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesCreateRequest {
    client: Client,
    ws: String,
    body: CreatePage,
}

impl PagesCreateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/workspaces/{}/pages", enc(&self.ws)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for PagesCreateRequest {
    type Output = Result<Page>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.get` 的请求：`GET /api/v1/pages/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesGetRequest {
    client: Client,
    id: String,
}

impl PagesGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::GET, format!("/pages/{}", enc(&self.id)));
        Ok(spec)
    }
}

impl IntoFuture for PagesGetRequest {
    type Output = Result<Page>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.update` 的请求：`PATCH /api/v1/pages/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesUpdateRequest {
    client: Client,
    id: String,
    body: PatchPage,
}

impl PagesUpdateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::PATCH, format!("/pages/{}", enc(&self.id)));
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for PagesUpdateRequest {
    type Output = Result<Page>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.delete` 的请求：`DELETE /api/v1/pages/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesDeleteRequest {
    client: Client,
    id: String,
}

impl PagesDeleteRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::DELETE, format!("/pages/{}", enc(&self.id)));
        Ok(spec)
    }
}

impl IntoFuture for PagesDeleteRequest {
    type Output = Result<Deleted>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.authors` 的请求：`GET /api/v1/pages/{id}/authors`；返回响应里的 `clients`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesAuthorsRequest {
    client: Client,
    id: String,
}

impl PagesAuthorsRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/pages/{}/authors", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for PagesAuthorsRequest {
    type Output = Result<std::collections::HashMap<String, AuthorRef>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move {
            let r: Authors = client.send_json(spec?).await?;
            Ok(r.clients)
        })
    }
}

/// `pages.export` 的请求：`GET /api/v1/pages/{id}/export`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesExportRequest {
    client: Client,
    id: String,
    format: Option<String>,
}

impl PagesExportRequest {
    /// md（默认）/ html / docx（查询参数 `format`）
    pub fn format(mut self, v: impl Into<String>) -> Self {
        self.format = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/pages/{}/export", enc(&self.id)),
        );
        if let Some(v) = &self.format {
            spec.query("format", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for PagesExportRequest {
    type Output = Result<bytes::Bytes>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_bytes(spec?).await })
    }
}

/// `pages.import` 的请求：`POST /api/v1/workspaces/{ws}/import`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesImportRequest {
    client: Client,
    ws: String,
    parent_id: Option<String>,
    title: Option<String>,
    filename: Option<String>,
    data: bytes::Bytes,
    content_type: Option<String>,
}

impl PagesImportRequest {
    /// 放在哪个页面下（不给放在根上）（查询参数 `parent_id`）
    pub fn parent_id(mut self, v: impl Into<String>) -> Self {
        self.parent_id = Some(v.into());
        self
    }

    /// 标题（不给用文档里的标题：Word 的 Title 样式、最前面的一级标题，再没有用文件名）（查询参数 `title`）
    pub fn title(mut self, v: impl Into<String>) -> Self {
        self.title = Some(v.into());
        self
    }

    /// 文件名（Content-Type 认不出格式时按扩展名 .md / .docx 认，也用来当标题）（查询参数 `filename`）
    pub fn filename(mut self, v: impl Into<String>) -> Self {
        self.filename = Some(v.into());
        self
    }

    /// 请求体的类型（`Content-Type`），不设是 `application/octet-stream`
    pub fn content_type(mut self, v: impl Into<String>) -> Self {
        self.content_type = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/workspaces/{}/import", enc(&self.ws)),
        );
        if let Some(v) = &self.parent_id {
            spec.query("parent_id", v.to_string());
        }
        if let Some(v) = &self.title {
            spec.query("title", v.to_string());
        }
        if let Some(v) = &self.filename {
            spec.query("filename", v.to_string());
        }
        spec.raw(
            self.content_type
                .clone()
                .unwrap_or_else(|| "application/octet-stream".into()),
            self.data.clone(),
        );
        Ok(spec)
    }
}

impl IntoFuture for PagesImportRequest {
    type Output = Result<Page>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl PagesApi {
    /// `pages.access.*` 的接口
    pub fn access(&self) -> PagesAccessApi {
        PagesAccessApi {
            client: self.client.clone(),
        }
    }

    /// `pages.blocks.*` 的接口
    pub fn blocks(&self) -> PagesBlocksApi {
        PagesBlocksApi {
            client: self.client.clone(),
        }
    }

    /// `pages.content.*` 的接口
    pub fn content(&self) -> PagesContentApi {
        PagesContentApi {
            client: self.client.clone(),
        }
    }

    /// `pages.share.*` 的接口
    pub fn share(&self) -> PagesShareApi {
        PagesShareApi {
            client: self.client.clone(),
        }
    }

    /// `pages.suggestions.*` 的接口
    pub fn suggestions(&self) -> PagesSuggestionsApi {
        PagesSuggestionsApi {
            client: self.client.clone(),
        }
    }

    /// `pages.versions.*` 的接口
    pub fn versions(&self) -> PagesVersionsApi {
        PagesVersionsApi {
            client: self.client.clone(),
        }
    }

    /// `GET /api/v1/workspaces/{ws}/pages`；返回响应里的 `pages`
    pub fn list(&self, ws: impl Into<String>) -> PagesListRequest {
        PagesListRequest {
            client: self.client.clone(),
            ws: ws.into(),
        }
    }

    /// `POST /api/v1/workspaces/{ws}/pages`
    pub fn create(&self, ws: impl Into<String>, body: CreatePage) -> PagesCreateRequest {
        PagesCreateRequest {
            client: self.client.clone(),
            ws: ws.into(),
            body,
        }
    }

    /// `GET /api/v1/pages/{id}`
    pub fn get(&self, id: impl Into<String>) -> PagesGetRequest {
        PagesGetRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// `PATCH /api/v1/pages/{id}`
    pub fn update(&self, id: impl Into<String>, body: PatchPage) -> PagesUpdateRequest {
        PagesUpdateRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `DELETE /api/v1/pages/{id}`
    pub fn delete(&self, id: impl Into<String>) -> PagesDeleteRequest {
        PagesDeleteRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// `GET /api/v1/pages/{id}/authors`；返回响应里的 `clients`
    pub fn authors(&self, id: impl Into<String>) -> PagesAuthorsRequest {
        PagesAuthorsRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// `GET /api/v1/pages/{id}/export`
    pub fn export(&self, id: impl Into<String>) -> PagesExportRequest {
        PagesExportRequest {
            client: self.client.clone(),
            id: id.into(),
            format: None,
        }
    }

    /// `POST /api/v1/workspaces/{ws}/import`
    pub fn import(
        &self,
        ws: impl Into<String>,
        data: impl Into<bytes::Bytes>,
    ) -> PagesImportRequest {
        PagesImportRequest {
            client: self.client.clone(),
            ws: ws.into(),
            parent_id: None,
            title: None,
            filename: None,
            data: data.into(),
            content_type: None,
        }
    }
}

/// `pages.access.*` 的接口。
#[derive(Clone, Debug)]
pub struct PagesAccessApi {
    pub(crate) client: Client,
}

/// `pages.access.get` 的请求：`GET /api/v1/pages/{id}/access`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesAccessGetRequest {
    client: Client,
    id: String,
}

impl PagesAccessGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/pages/{}/access", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for PagesAccessGetRequest {
    type Output = Result<AccessView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.access.set` 的请求：`PUT /api/v1/pages/{id}/access`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesAccessSetRequest {
    client: Client,
    id: String,
    body: AccessInput,
}

impl PagesAccessSetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PUT,
            format!("/pages/{}/access", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for PagesAccessSetRequest {
    type Output = Result<AccessView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl PagesAccessApi {
    /// `GET /api/v1/pages/{id}/access`
    pub fn get(&self, id: impl Into<String>) -> PagesAccessGetRequest {
        PagesAccessGetRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// `PUT /api/v1/pages/{id}/access`
    pub fn set(&self, id: impl Into<String>, body: AccessInput) -> PagesAccessSetRequest {
        PagesAccessSetRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }
}

/// `pages.blocks.*` 的接口。
#[derive(Clone, Debug)]
pub struct PagesBlocksApi {
    pub(crate) client: Client,
}

/// `pages.blocks.insert` 的请求：`POST /api/v1/pages/{id}/blocks`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesBlocksInsertRequest {
    client: Client,
    id: String,
    body: BlockBody,
}

impl PagesBlocksInsertRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/pages/{}/blocks", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for PagesBlocksInsertRequest {
    type Output = Result<BlockIds>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.blocks.get` 的请求：`GET /api/v1/pages/{id}/blocks/{block_id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesBlocksGetRequest {
    client: Client,
    id: String,
    block_id: String,
}

impl PagesBlocksGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/pages/{}/blocks/{}", enc(&self.id), enc(&self.block_id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for PagesBlocksGetRequest {
    type Output = Result<BlockContent>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.blocks.replace` 的请求：`PUT /api/v1/pages/{id}/blocks/{block_id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesBlocksReplaceRequest {
    client: Client,
    id: String,
    block_id: String,
    body: BlockBody,
}

impl PagesBlocksReplaceRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PUT,
            format!("/pages/{}/blocks/{}", enc(&self.id), enc(&self.block_id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for PagesBlocksReplaceRequest {
    type Output = Result<BlockIds>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.blocks.delete` 的请求：`DELETE /api/v1/pages/{id}/blocks/{block_id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesBlocksDeleteRequest {
    client: Client,
    id: String,
    block_id: String,
}

impl PagesBlocksDeleteRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!("/pages/{}/blocks/{}", enc(&self.id), enc(&self.block_id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for PagesBlocksDeleteRequest {
    type Output = Result<()>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_empty(spec?).await })
    }
}

impl PagesBlocksApi {
    /// `POST /api/v1/pages/{id}/blocks`
    pub fn insert(&self, id: impl Into<String>, body: BlockBody) -> PagesBlocksInsertRequest {
        PagesBlocksInsertRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `GET /api/v1/pages/{id}/blocks/{block_id}`
    pub fn get(&self, id: impl Into<String>, block_id: impl Into<String>) -> PagesBlocksGetRequest {
        PagesBlocksGetRequest {
            client: self.client.clone(),
            id: id.into(),
            block_id: block_id.into(),
        }
    }

    /// `PUT /api/v1/pages/{id}/blocks/{block_id}`
    pub fn replace(
        &self,
        id: impl Into<String>,
        block_id: impl Into<String>,
        body: BlockBody,
    ) -> PagesBlocksReplaceRequest {
        PagesBlocksReplaceRequest {
            client: self.client.clone(),
            id: id.into(),
            block_id: block_id.into(),
            body,
        }
    }

    /// `DELETE /api/v1/pages/{id}/blocks/{block_id}`
    pub fn delete(
        &self,
        id: impl Into<String>,
        block_id: impl Into<String>,
    ) -> PagesBlocksDeleteRequest {
        PagesBlocksDeleteRequest {
            client: self.client.clone(),
            id: id.into(),
            block_id: block_id.into(),
        }
    }
}

/// `pages.content.*` 的接口。
#[derive(Clone, Debug)]
pub struct PagesContentApi {
    pub(crate) client: Client,
}

/// `pages.content.get` 的请求：`GET /api/v1/pages/{id}/content`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesContentGetRequest {
    client: Client,
    id: String,
    format: Option<String>,
    limit: Option<u64>,
}

impl PagesContentGetRequest {
    /// markdown（默认）/ json / html（只读 HTML，见 `Content.html`）（查询参数 `format`）
    pub fn format(mut self, v: impl Into<String>) -> Self {
        self.format = Some(v.into());
        self
    }

    /// 只要前 N 个顶层块（先画第一屏），响应里带 `total`（查询参数 `limit`）
    pub fn limit(mut self, v: u64) -> Self {
        self.limit = Some(v);
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/pages/{}/content", enc(&self.id)),
        );
        if let Some(v) = &self.format {
            spec.query("format", v.to_string());
        }
        if let Some(v) = &self.limit {
            spec.query("limit", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for PagesContentGetRequest {
    type Output = Result<Content>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.content.replace` 的请求：`PUT /api/v1/pages/{id}/content`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesContentReplaceRequest {
    client: Client,
    id: String,
    body: PutContent,
}

impl PagesContentReplaceRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PUT,
            format!("/pages/{}/content", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for PagesContentReplaceRequest {
    type Output = Result<()>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_empty(spec?).await })
    }
}

impl PagesContentApi {
    /// `GET /api/v1/pages/{id}/content`
    pub fn get(&self, id: impl Into<String>) -> PagesContentGetRequest {
        PagesContentGetRequest {
            client: self.client.clone(),
            id: id.into(),
            format: None,
            limit: None,
        }
    }

    /// `PUT /api/v1/pages/{id}/content`
    pub fn replace(&self, id: impl Into<String>, body: PutContent) -> PagesContentReplaceRequest {
        PagesContentReplaceRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }
}

/// `pages.share.*` 的接口。
#[derive(Clone, Debug)]
pub struct PagesShareApi {
    pub(crate) client: Client,
}

/// `pages.share.get` 的请求：`GET /api/v1/pages/{id}/share`；404 时返回 `None`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesShareGetRequest {
    client: Client,
    id: String,
}

impl PagesShareGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/pages/{}/share", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for PagesShareGetRequest {
    type Output = Result<Option<ShareView>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_optional(spec?).await })
    }
}

/// `pages.share.enable` 的请求：打开分享或改设置（已经分享了的，链接不变）。
///
/// `POST /api/v1/pages/{id}/share`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesShareEnableRequest {
    client: Client,
    id: String,
    body: PutShare,
}

impl PagesShareEnableRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/pages/{}/share", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for PagesShareEnableRequest {
    type Output = Result<ShareView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.share.disable` 的请求：关掉分享，链接马上失效。
///
/// `DELETE /api/v1/pages/{id}/share`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesShareDisableRequest {
    client: Client,
    id: String,
}

impl PagesShareDisableRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!("/pages/{}/share", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for PagesShareDisableRequest {
    type Output = Result<()>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_empty(spec?).await })
    }
}

impl PagesShareApi {
    /// `GET /api/v1/pages/{id}/share`；404 时返回 `None`
    pub fn get(&self, id: impl Into<String>) -> PagesShareGetRequest {
        PagesShareGetRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// 打开分享或改设置（已经分享了的，链接不变）。
    ///
    /// `POST /api/v1/pages/{id}/share`
    pub fn enable(&self, id: impl Into<String>, body: PutShare) -> PagesShareEnableRequest {
        PagesShareEnableRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// 关掉分享，链接马上失效。
    ///
    /// `DELETE /api/v1/pages/{id}/share`
    pub fn disable(&self, id: impl Into<String>) -> PagesShareDisableRequest {
        PagesShareDisableRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }
}

/// `pages.suggestions.*` 的接口。
#[derive(Clone, Debug)]
pub struct PagesSuggestionsApi {
    pub(crate) client: Client,
}

/// `pages.suggestions.list` 的请求：`GET /api/v1/pages/{id}/suggestions`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesSuggestionsListRequest {
    client: Client,
    id: String,
}

impl PagesSuggestionsListRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/pages/{}/suggestions", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for PagesSuggestionsListRequest {
    type Output = Result<Vec<SuggestionView>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.suggestions.accept` 的请求：`POST /api/v1/pages/{id}/suggestions/{sid}/accept`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesSuggestionsAcceptRequest {
    client: Client,
    id: String,
    sid: String,
}

impl PagesSuggestionsAcceptRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!(
                "/pages/{}/suggestions/{}/accept",
                enc(&self.id),
                enc(&self.sid)
            ),
        );
        Ok(spec)
    }
}

impl IntoFuture for PagesSuggestionsAcceptRequest {
    type Output = Result<Resolved>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.suggestions.reject` 的请求：`POST /api/v1/pages/{id}/suggestions/{sid}/reject`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesSuggestionsRejectRequest {
    client: Client,
    id: String,
    sid: String,
}

impl PagesSuggestionsRejectRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!(
                "/pages/{}/suggestions/{}/reject",
                enc(&self.id),
                enc(&self.sid)
            ),
        );
        Ok(spec)
    }
}

impl IntoFuture for PagesSuggestionsRejectRequest {
    type Output = Result<Resolved>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.suggestions.resolve` 的请求：`POST /api/v1/pages/{id}/suggestions/resolve`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesSuggestionsResolveRequest {
    client: Client,
    id: String,
    body: ResolveAll,
}

impl PagesSuggestionsResolveRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/pages/{}/suggestions/resolve", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for PagesSuggestionsResolveRequest {
    type Output = Result<Resolved>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl PagesSuggestionsApi {
    /// `GET /api/v1/pages/{id}/suggestions`
    pub fn list(&self, id: impl Into<String>) -> PagesSuggestionsListRequest {
        PagesSuggestionsListRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// `POST /api/v1/pages/{id}/suggestions/{sid}/accept`
    pub fn accept(
        &self,
        id: impl Into<String>,
        sid: impl Into<String>,
    ) -> PagesSuggestionsAcceptRequest {
        PagesSuggestionsAcceptRequest {
            client: self.client.clone(),
            id: id.into(),
            sid: sid.into(),
        }
    }

    /// `POST /api/v1/pages/{id}/suggestions/{sid}/reject`
    pub fn reject(
        &self,
        id: impl Into<String>,
        sid: impl Into<String>,
    ) -> PagesSuggestionsRejectRequest {
        PagesSuggestionsRejectRequest {
            client: self.client.clone(),
            id: id.into(),
            sid: sid.into(),
        }
    }

    /// `POST /api/v1/pages/{id}/suggestions/resolve`
    pub fn resolve(
        &self,
        id: impl Into<String>,
        body: ResolveAll,
    ) -> PagesSuggestionsResolveRequest {
        PagesSuggestionsResolveRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }
}

/// `pages.versions.*` 的接口。
#[derive(Clone, Debug)]
pub struct PagesVersionsApi {
    pub(crate) client: Client,
}

/// `pages.versions.list` 的请求：`GET /api/v1/pages/{id}/versions`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesVersionsListRequest {
    client: Client,
    id: String,
    limit: Option<u64>,
    cursor: Option<String>,
}

impl crate::Paginated for PagesVersionsListRequest {
    type Item = VersionMeta;

    fn cursor(&self) -> Option<String> {
        self.cursor.clone()
    }

    fn with_cursor(&self, cursor: Option<String>) -> Self {
        let mut r = self.clone();
        r.cursor = cursor;
        r
    }

    fn fetch(self) -> crate::pagination::PageFuture<VersionMeta> {
        Box::pin(async move {
            let p: VersionList = self.await?;
            Ok((p.versions, p.next_cursor))
        })
    }
}

impl crate::ListAll<PagesVersionsListRequest> {
    /// 一页几条，默认 200
    pub fn limit(self, v: u64) -> Self {
        self.map_request(|r| r.limit(v))
    }

    /// 上一页给的 `next_cursor`
    pub fn cursor(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.cursor(v.into()))
    }
}

impl PagesVersionsListRequest {
    /// 一页几条，默认 200（查询参数 `limit`）
    pub fn limit(mut self, v: u64) -> Self {
        self.limit = Some(v);
        self
    }

    /// 上一页给的 `next_cursor`（查询参数 `cursor`）
    pub fn cursor(mut self, v: impl Into<String>) -> Self {
        self.cursor = Some(v.into());
        self
    }

    /// 逐条取完所有页（自动带 `cursor`）。
    pub fn into_stream(self) -> crate::ListAll<Self> {
        crate::ListAll::new(self)
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/pages/{}/versions", enc(&self.id)),
        );
        if let Some(v) = &self.limit {
            spec.query("limit", v.to_string());
        }
        if let Some(v) = &self.cursor {
            spec.query("cursor", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for PagesVersionsListRequest {
    type Output = Result<VersionList>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.versions.create` 的请求：`POST /api/v1/pages/{id}/versions`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesVersionsCreateRequest {
    client: Client,
    id: String,
    body: SaveBody,
}

impl PagesVersionsCreateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/pages/{}/versions", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for PagesVersionsCreateRequest {
    type Output = Result<VersionMeta>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.versions.get` 的请求：`GET /api/v1/pages/{id}/versions/{v}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesVersionsGetRequest {
    client: Client,
    id: String,
    v: i64,
}

impl PagesVersionsGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/pages/{}/versions/{}", enc(&self.id), self.v),
        );
        Ok(spec)
    }
}

impl IntoFuture for PagesVersionsGetRequest {
    type Output = Result<VersionContent>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.versions.diff` 的请求：`GET /api/v1/pages/{id}/versions/{v}/diff`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesVersionsDiffRequest {
    client: Client,
    id: String,
    v: i64,
    to: Option<String>,
}

impl PagesVersionsDiffRequest {
    /// 和哪一版比：版本号，或 `current`（默认，现在的正文）（查询参数 `to`）
    pub fn to(mut self, v: impl Into<String>) -> Self {
        self.to = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/pages/{}/versions/{}/diff", enc(&self.id), self.v),
        );
        if let Some(v) = &self.to {
            spec.query("to", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for PagesVersionsDiffRequest {
    type Output = Result<VersionDiff>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `pages.versions.restore` 的请求：`POST /api/v1/pages/{id}/versions/{v}/restore`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct PagesVersionsRestoreRequest {
    client: Client,
    id: String,
    v: i64,
}

impl PagesVersionsRestoreRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/pages/{}/versions/{}/restore", enc(&self.id), self.v),
        );
        Ok(spec)
    }
}

impl IntoFuture for PagesVersionsRestoreRequest {
    type Output = Result<Restored>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl PagesVersionsApi {
    /// `GET /api/v1/pages/{id}/versions`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
    pub fn list(&self, id: impl Into<String>) -> PagesVersionsListRequest {
        PagesVersionsListRequest {
            client: self.client.clone(),
            id: id.into(),
            limit: None,
            cursor: None,
        }
    }

    /// 和 [`list`](Self::list) 一样，但逐条取完所有页：返回 `Stream<Item = Result<条目>>`，停止条件是没有下一页、这页是空的或游标没变。
    pub fn list_all(&self, id: impl Into<String>) -> crate::ListAll<PagesVersionsListRequest> {
        self.list(id).into_stream()
    }

    /// `POST /api/v1/pages/{id}/versions`
    pub fn create(&self, id: impl Into<String>, body: SaveBody) -> PagesVersionsCreateRequest {
        PagesVersionsCreateRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `GET /api/v1/pages/{id}/versions/{v}`
    pub fn get(&self, id: impl Into<String>, v: i64) -> PagesVersionsGetRequest {
        PagesVersionsGetRequest {
            client: self.client.clone(),
            id: id.into(),
            v,
        }
    }

    /// `GET /api/v1/pages/{id}/versions/{v}/diff`
    pub fn diff(&self, id: impl Into<String>, v: i64) -> PagesVersionsDiffRequest {
        PagesVersionsDiffRequest {
            client: self.client.clone(),
            id: id.into(),
            v,
            to: None,
        }
    }

    /// `POST /api/v1/pages/{id}/versions/{v}/restore`
    pub fn restore(&self, id: impl Into<String>, v: i64) -> PagesVersionsRestoreRequest {
        PagesVersionsRestoreRequest {
            client: self.client.clone(),
            id: id.into(),
            v,
        }
    }
}

/// `threads.*` 的接口。
#[derive(Clone, Debug)]
pub struct ThreadsApi {
    pub(crate) client: Client,
}

/// `threads.list` 的请求：`GET /api/v1/pages/{id}/comments`；返回响应里的 `threads`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ThreadsListRequest {
    client: Client,
    id: String,
    resolved: Option<String>,
}

impl ThreadsListRequest {
    /// false（默认，没解决的）/ true / all（查询参数 `resolved`）
    pub fn resolved(mut self, v: impl Into<String>) -> Self {
        self.resolved = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/pages/{}/comments", enc(&self.id)),
        );
        if let Some(v) = &self.resolved {
            spec.query("resolved", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for ThreadsListRequest {
    type Output = Result<Vec<ThreadView>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move {
            let r: ThreadList = client.send_json(spec?).await?;
            Ok(r.threads)
        })
    }
}

/// `threads.create` 的请求：`POST /api/v1/pages/{id}/comments`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ThreadsCreateRequest {
    client: Client,
    id: String,
    body: NewThread,
}

impl ThreadsCreateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/pages/{}/comments", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for ThreadsCreateRequest {
    type Output = Result<ThreadView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `threads.update` 的请求：`PATCH /api/v1/threads/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ThreadsUpdateRequest {
    client: Client,
    id: String,
    body: PatchThread,
}

impl ThreadsUpdateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PATCH,
            format!("/threads/{}", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for ThreadsUpdateRequest {
    type Output = Result<ThreadView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `threads.reply` 的请求：`POST /api/v1/threads/{id}/comments`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct ThreadsReplyRequest {
    client: Client,
    id: String,
    body: Reply,
}

impl ThreadsReplyRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/threads/{}/comments", enc(&self.id)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for ThreadsReplyRequest {
    type Output = Result<CommentView>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl ThreadsApi {
    /// `GET /api/v1/pages/{id}/comments`；返回响应里的 `threads`
    pub fn list(&self, id: impl Into<String>) -> ThreadsListRequest {
        ThreadsListRequest {
            client: self.client.clone(),
            id: id.into(),
            resolved: None,
        }
    }

    /// `POST /api/v1/pages/{id}/comments`
    pub fn create(&self, id: impl Into<String>, body: NewThread) -> ThreadsCreateRequest {
        ThreadsCreateRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `PATCH /api/v1/threads/{id}`
    pub fn update(&self, id: impl Into<String>, body: PatchThread) -> ThreadsUpdateRequest {
        ThreadsUpdateRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }

    /// `POST /api/v1/threads/{id}/comments`
    pub fn reply(&self, id: impl Into<String>, body: Reply) -> ThreadsReplyRequest {
        ThreadsReplyRequest {
            client: self.client.clone(),
            id: id.into(),
            body,
        }
    }
}

/// `trash.*` 的接口。
#[derive(Clone, Debug)]
pub struct TrashApi {
    pub(crate) client: Client,
}

/// `trash.list` 的请求：`GET /api/v1/workspaces/{ws}/trash`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct TrashListRequest {
    client: Client,
    ws: String,
    limit: Option<u64>,
    cursor: Option<String>,
}

impl crate::Paginated for TrashListRequest {
    type Item = TrashItem;

    fn cursor(&self) -> Option<String> {
        self.cursor.clone()
    }

    fn with_cursor(&self, cursor: Option<String>) -> Self {
        let mut r = self.clone();
        r.cursor = cursor;
        r
    }

    fn fetch(self) -> crate::pagination::PageFuture<TrashItem> {
        Box::pin(async move {
            let p: TrashList = self.await?;
            Ok((p.items, p.next_cursor))
        })
    }
}

impl crate::ListAll<TrashListRequest> {
    /// 一页几条，默认 200
    pub fn limit(self, v: u64) -> Self {
        self.map_request(|r| r.limit(v))
    }

    /// 上一页给的 `next_cursor`
    pub fn cursor(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.cursor(v.into()))
    }
}

impl TrashListRequest {
    /// 一页几条，默认 200（查询参数 `limit`）
    pub fn limit(mut self, v: u64) -> Self {
        self.limit = Some(v);
        self
    }

    /// 上一页给的 `next_cursor`（查询参数 `cursor`）
    pub fn cursor(mut self, v: impl Into<String>) -> Self {
        self.cursor = Some(v.into());
        self
    }

    /// 逐条取完所有页（自动带 `cursor`）。
    pub fn into_stream(self) -> crate::ListAll<Self> {
        crate::ListAll::new(self)
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/trash", enc(&self.ws)),
        );
        if let Some(v) = &self.limit {
            spec.query("limit", v.to_string());
        }
        if let Some(v) = &self.cursor {
            spec.query("cursor", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for TrashListRequest {
    type Output = Result<TrashList>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `trash.restore` 的请求：`POST /api/v1/trash/{id}/restore`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct TrashRestoreRequest {
    client: Client,
    id: String,
}

impl TrashRestoreRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/trash/{}/restore", enc(&self.id)),
        );
        Ok(spec)
    }
}

impl IntoFuture for TrashRestoreRequest {
    type Output = Result<RestoredPage>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `trash.purge` 的请求：`DELETE /api/v1/trash/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct TrashPurgeRequest {
    client: Client,
    id: String,
}

impl TrashPurgeRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(reqwest::Method::DELETE, format!("/trash/{}", enc(&self.id)));
        Ok(spec)
    }
}

impl IntoFuture for TrashPurgeRequest {
    type Output = Result<()>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_empty(spec?).await })
    }
}

impl TrashApi {
    /// `GET /api/v1/workspaces/{ws}/trash`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
    pub fn list(&self, ws: impl Into<String>) -> TrashListRequest {
        TrashListRequest {
            client: self.client.clone(),
            ws: ws.into(),
            limit: None,
            cursor: None,
        }
    }

    /// 和 [`list`](Self::list) 一样，但逐条取完所有页：返回 `Stream<Item = Result<条目>>`，停止条件是没有下一页、这页是空的或游标没变。
    pub fn list_all(&self, ws: impl Into<String>) -> crate::ListAll<TrashListRequest> {
        self.list(ws).into_stream()
    }

    /// `POST /api/v1/trash/{id}/restore`
    pub fn restore(&self, id: impl Into<String>) -> TrashRestoreRequest {
        TrashRestoreRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }

    /// `DELETE /api/v1/trash/{id}`
    pub fn purge(&self, id: impl Into<String>) -> TrashPurgeRequest {
        TrashPurgeRequest {
            client: self.client.clone(),
            id: id.into(),
        }
    }
}

/// `types.*` 的接口。
#[derive(Clone, Debug)]
pub struct TypesApi {
    pub(crate) client: Client,
}

/// `types.list` 的请求：`GET /api/v1/workspaces/{ws}/types`；返回响应里的 `types`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct TypesListRequest {
    client: Client,
    ws: String,
}

impl TypesListRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/types", enc(&self.ws)),
        );
        Ok(spec)
    }
}

impl IntoFuture for TypesListRequest {
    type Output = Result<Vec<TypeSummary>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move {
            let r: TypeList = client.send_json(spec?).await?;
            Ok(r.types)
        })
    }
}

/// `types.get` 的请求：类型的详情。原生类型（doc、database）没有 meta、文件，skill 是一段说明。
///
/// `GET /api/v1/workspaces/{ws}/types/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct TypesGetRequest {
    client: Client,
    ws: String,
    id: String,
    version: Option<String>,
}

impl TypesGetRequest {
    /// 哪个版本（不给是最新的）（查询参数 `version`）
    pub fn version(mut self, v: impl Into<String>) -> Self {
        self.version = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/types/{}", enc(&self.ws), enc(&self.id)),
        );
        if let Some(v) = &self.version {
            spec.query("version", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for TypesGetRequest {
    type Output = Result<TypeDetail>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `types.file` 的请求：类型的文件的原始字节。一律带 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox`；HTML、脚本、XML 按 `text/plain; charset=utf-8` 给。支持 ETag。
///
/// `GET /api/v1/workspaces/{ws}/types/{id}/files/{path}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct TypesFileRequest {
    client: Client,
    ws: String,
    id: String,
    path: String,
    version: Option<String>,
}

impl TypesFileRequest {
    /// 哪个版本（不给是最新的）（查询参数 `version`）
    pub fn version(mut self, v: impl Into<String>) -> Self {
        self.version = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!(
                "/workspaces/{}/types/{}/files/{}",
                enc(&self.ws),
                enc(&self.id),
                enc(&self.path)
            ),
        );
        if let Some(v) = &self.version {
            spec.query("version", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for TypesFileRequest {
    type Output = Result<bytes::Bytes>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_bytes(spec?).await })
    }
}

/// `types.install` 的请求：装一个类型（工作区管理员才行）。请求体是 zip（`application/zip`），或 JSON `{ "url": "https://…/x.zip" }`（不连内网地址，大小上限同作品）。zip 里所有文件都在同一个顶层目录下时去掉这一层。类型不合规 400 `invalid_type`（message 说明是哪一项），运行时版本不认识 400 `unsupported_runtime`；同一 id、同一版本已装，或者和内置类型重名，409 `type_exists`。
///
/// `POST /api/v1/workspaces/{ws}/types`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct TypesInstallRequest {
    client: Client,
    ws: String,
    body: InstallTypeBody,
}

impl TypesInstallRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::POST,
            format!("/workspaces/{}/types", enc(&self.ws)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for TypesInstallRequest {
    type Output = Result<TypeSummary>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `types.uninstall` 的请求：卸载：给了 version 只卸这一版，否则所有版本。还有作品（不算回收站里的）在用要卸掉的大版本（同一大版本没有别的版本留下）时 409 `type_in_use`，`error.count` 是作品数。内置、原生类型不能卸（400）。卸掉以后不再被引用的文件会被回收。
///
/// `DELETE /api/v1/workspaces/{ws}/types/{id}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct TypesUninstallRequest {
    client: Client,
    ws: String,
    id: String,
    version: Option<String>,
}

impl TypesUninstallRequest {
    /// 哪个版本（不给是最新的）（查询参数 `version`）
    pub fn version(mut self, v: impl Into<String>) -> Self {
        self.version = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!("/workspaces/{}/types/{}", enc(&self.ws), enc(&self.id)),
        );
        if let Some(v) = &self.version {
            spec.query("version", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for TypesUninstallRequest {
    type Output = Result<TypeRemoved>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl TypesApi {
    /// `GET /api/v1/workspaces/{ws}/types`；返回响应里的 `types`
    pub fn list(&self, ws: impl Into<String>) -> TypesListRequest {
        TypesListRequest {
            client: self.client.clone(),
            ws: ws.into(),
        }
    }

    /// 类型的详情。原生类型（doc、database）没有 meta、文件，skill 是一段说明。
    ///
    /// `GET /api/v1/workspaces/{ws}/types/{id}`
    pub fn get(&self, ws: impl Into<String>, id: impl Into<String>) -> TypesGetRequest {
        TypesGetRequest {
            client: self.client.clone(),
            ws: ws.into(),
            id: id.into(),
            version: None,
        }
    }

    /// 类型的文件的原始字节。一律带 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox`；HTML、脚本、XML 按 `text/plain; charset=utf-8` 给。支持 ETag。
    ///
    /// `GET /api/v1/workspaces/{ws}/types/{id}/files/{path}`
    pub fn file(
        &self,
        ws: impl Into<String>,
        id: impl Into<String>,
        path: impl Into<String>,
    ) -> TypesFileRequest {
        TypesFileRequest {
            client: self.client.clone(),
            ws: ws.into(),
            id: id.into(),
            path: path.into(),
            version: None,
        }
    }

    /// 装一个类型（工作区管理员才行）。请求体是 zip（`application/zip`），或 JSON `{ "url": "https://…/x.zip" }`（不连内网地址，大小上限同作品）。zip 里所有文件都在同一个顶层目录下时去掉这一层。类型不合规 400 `invalid_type`（message 说明是哪一项），运行时版本不认识 400 `unsupported_runtime`；同一 id、同一版本已装，或者和内置类型重名，409 `type_exists`。
    ///
    /// `POST /api/v1/workspaces/{ws}/types`
    pub fn install(&self, ws: impl Into<String>, body: InstallTypeBody) -> TypesInstallRequest {
        TypesInstallRequest {
            client: self.client.clone(),
            ws: ws.into(),
            body,
        }
    }

    /// 卸载：给了 version 只卸这一版，否则所有版本。还有作品（不算回收站里的）在用要卸掉的大版本（同一大版本没有别的版本留下）时 409 `type_in_use`，`error.count` 是作品数。内置、原生类型不能卸（400）。卸掉以后不再被引用的文件会被回收。
    ///
    /// `DELETE /api/v1/workspaces/{ws}/types/{id}`
    pub fn uninstall(&self, ws: impl Into<String>, id: impl Into<String>) -> TypesUninstallRequest {
        TypesUninstallRequest {
            client: self.client.clone(),
            ws: ws.into(),
            id: id.into(),
            version: None,
        }
    }
}

/// `workspaces.*` 的接口。
#[derive(Clone, Debug)]
pub struct WorkspacesApi {
    pub(crate) client: Client,
}

/// `workspaces.update` 的请求：改工作区的名字、图标（admin 以上）。
///
/// `PATCH /api/v1/workspaces/{ws}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct WorkspacesUpdateRequest {
    client: Client,
    ws: String,
    body: WsPatch,
}

impl WorkspacesUpdateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PATCH,
            format!("/workspaces/{}", enc(&self.ws)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for WorkspacesUpdateRequest {
    type Output = Result<Workspace>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `workspaces.events` 的请求：SSE：工作区的实时事件，事件名和数据见 webhooks（page.created、db.changed……）。慢了会收到 resync。
///
/// `GET /api/v1/workspaces/{ws}/events`；`.await` 连上以后得到事件流，断了自动重连（带 `Last-Event-ID`）
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct WorkspacesEventsRequest {
    client: Client,
    ws: String,
}

impl WorkspacesEventsRequest {
    fn spec(&self, last_event_id: Option<&str>) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/events", enc(&self.ws)),
        );
        if let Some(id) = last_event_id {
            spec.header("last-event-id", id);
        }
        Ok(spec)
    }
}

impl IntoFuture for WorkspacesEventsRequest {
    type Output = Result<crate::events::EventStream<WorkspaceEvent>>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        Box::pin(async move {
            let client = self.client.clone();
            client
                .open_events::<WorkspaceEvent>(std::sync::Arc::new(move |last: Option<&str>| {
                    self.spec(last)
                }))
                .await
        })
    }
}

impl WorkspacesApi {
    /// `workspaces.audit.*` 的接口
    pub fn audit(&self) -> WorkspacesAuditApi {
        WorkspacesAuditApi {
            client: self.client.clone(),
        }
    }

    /// `workspaces.members.*` 的接口
    pub fn members(&self) -> WorkspacesMembersApi {
        WorkspacesMembersApi {
            client: self.client.clone(),
        }
    }

    /// `workspaces.settings.*` 的接口
    pub fn settings(&self) -> WorkspacesSettingsApi {
        WorkspacesSettingsApi {
            client: self.client.clone(),
        }
    }

    /// 改工作区的名字、图标（admin 以上）。
    ///
    /// `PATCH /api/v1/workspaces/{ws}`
    pub fn update(&self, ws: impl Into<String>, body: WsPatch) -> WorkspacesUpdateRequest {
        WorkspacesUpdateRequest {
            client: self.client.clone(),
            ws: ws.into(),
            body,
        }
    }

    /// SSE：工作区的实时事件，事件名和数据见 webhooks（page.created、db.changed……）。慢了会收到 resync。
    ///
    /// `GET /api/v1/workspaces/{ws}/events`；`.await` 连上以后得到事件流，断了自动重连（带 `Last-Event-ID`）
    pub fn events(&self, ws: impl Into<String>) -> WorkspacesEventsRequest {
        WorkspacesEventsRequest {
            client: self.client.clone(),
            ws: ws.into(),
        }
    }
}

/// `workspaces.audit.*` 的接口。
#[derive(Clone, Debug)]
pub struct WorkspacesAuditApi {
    pub(crate) client: Client,
}

/// `workspaces.audit.list` 的请求：审计日志（工作区的所有者、管理员）：谁在什么时候做了什么，新的在前。动作见 docs/m5-contract.md §4。
///
/// `GET /api/v1/workspaces/{ws}/audit`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct WorkspacesAuditListRequest {
    client: Client,
    ws: String,
    before: Option<String>,
    cursor: Option<String>,
    limit: Option<i64>,
    action: Option<String>,
    actor: Option<String>,
    target: Option<String>,
}

impl crate::Paginated for WorkspacesAuditListRequest {
    type Item = AuditRow;

    fn cursor(&self) -> Option<String> {
        self.cursor.clone()
    }

    fn with_cursor(&self, cursor: Option<String>) -> Self {
        let mut r = self.clone();
        r.cursor = cursor;
        r
    }

    fn fetch(self) -> crate::pagination::PageFuture<AuditRow> {
        Box::pin(async move {
            let p: AuditList = self.await?;
            Ok((p.items, p.next_cursor))
        })
    }
}

impl crate::ListAll<WorkspacesAuditListRequest> {
    /// 只要编号比它小的：上一页给的 `next_cursor`
    pub fn before(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.before(v.into()))
    }

    /// 同 `before`（和别的列表接口的翻页参数一样）
    pub fn cursor(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.cursor(v.into()))
    }

    /// 一页几条，默认 50，最多 500（导出 CSV 时是最多导出几条，不给就全部）
    pub fn limit(self, v: i64) -> Self {
        self.map_request(|r| r.limit(v))
    }

    /// 动作，如 `member.role_changed`；以 `*` 结尾按前缀，如 `auth.*`
    pub fn action(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.action(v.into()))
    }

    /// 操作人的编号
    pub fn actor(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.actor(v.into()))
    }

    /// 对象的编号
    pub fn target(self, v: impl Into<String>) -> Self {
        self.map_request(|r| r.target(v.into()))
    }
}

impl WorkspacesAuditListRequest {
    /// 只要编号比它小的：上一页给的 `next_cursor`（查询参数 `before`）
    pub fn before(mut self, v: impl Into<String>) -> Self {
        self.before = Some(v.into());
        self
    }

    /// 同 `before`（和别的列表接口的翻页参数一样）（查询参数 `cursor`）
    pub fn cursor(mut self, v: impl Into<String>) -> Self {
        self.cursor = Some(v.into());
        self
    }

    /// 一页几条，默认 50，最多 500（导出 CSV 时是最多导出几条，不给就全部）（查询参数 `limit`）
    pub fn limit(mut self, v: i64) -> Self {
        self.limit = Some(v);
        self
    }

    /// 动作，如 `member.role_changed`；以 `*` 结尾按前缀，如 `auth.*`（查询参数 `action`）
    pub fn action(mut self, v: impl Into<String>) -> Self {
        self.action = Some(v.into());
        self
    }

    /// 操作人的编号（查询参数 `actor`）
    pub fn actor(mut self, v: impl Into<String>) -> Self {
        self.actor = Some(v.into());
        self
    }

    /// 对象的编号（查询参数 `target`）
    pub fn target(mut self, v: impl Into<String>) -> Self {
        self.target = Some(v.into());
        self
    }

    /// 逐条取完所有页（自动带 `cursor`）。
    pub fn into_stream(self) -> crate::ListAll<Self> {
        crate::ListAll::new(self)
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/audit", enc(&self.ws)),
        );
        if let Some(v) = &self.before {
            spec.query("before", v.to_string());
        }
        if let Some(v) = &self.cursor {
            spec.query("cursor", v.to_string());
        }
        if let Some(v) = &self.limit {
            spec.query("limit", v.to_string());
        }
        if let Some(v) = &self.action {
            spec.query("action", v.to_string());
        }
        if let Some(v) = &self.actor {
            spec.query("actor", v.to_string());
        }
        if let Some(v) = &self.target {
            spec.query("target", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for WorkspacesAuditListRequest {
    type Output = Result<AuditList>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `workspaces.audit.export_csv` 的请求：审计日志导出成 CSV（UTF-8 带 BOM），参数和列表一样，按编号倒序一批批流式输出。列：id、at（UTC 时间）、actor_id、actor_name、actor_kind、action、target_type、target_id、target_name、detail（JSON）、ip、user_agent。`=`、`+`、`-`、`@` 开头的格子前面加 `'`。
///
/// `GET /api/v1/workspaces/{ws}/audit.csv`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct WorkspacesAuditExportCsvRequest {
    client: Client,
    ws: String,
    before: Option<String>,
    cursor: Option<String>,
    limit: Option<i64>,
    action: Option<String>,
    actor: Option<String>,
    target: Option<String>,
}

impl WorkspacesAuditExportCsvRequest {
    /// 只要编号比它小的：上一页给的 `next_cursor`（查询参数 `before`）
    pub fn before(mut self, v: impl Into<String>) -> Self {
        self.before = Some(v.into());
        self
    }

    /// 同 `before`（和别的列表接口的翻页参数一样）（查询参数 `cursor`）
    pub fn cursor(mut self, v: impl Into<String>) -> Self {
        self.cursor = Some(v.into());
        self
    }

    /// 一页几条，默认 50，最多 500（导出 CSV 时是最多导出几条，不给就全部）（查询参数 `limit`）
    pub fn limit(mut self, v: i64) -> Self {
        self.limit = Some(v);
        self
    }

    /// 动作，如 `member.role_changed`；以 `*` 结尾按前缀，如 `auth.*`（查询参数 `action`）
    pub fn action(mut self, v: impl Into<String>) -> Self {
        self.action = Some(v.into());
        self
    }

    /// 操作人的编号（查询参数 `actor`）
    pub fn actor(mut self, v: impl Into<String>) -> Self {
        self.actor = Some(v.into());
        self
    }

    /// 对象的编号（查询参数 `target`）
    pub fn target(mut self, v: impl Into<String>) -> Self {
        self.target = Some(v.into());
        self
    }

    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/audit.csv", enc(&self.ws)),
        );
        if let Some(v) = &self.before {
            spec.query("before", v.to_string());
        }
        if let Some(v) = &self.cursor {
            spec.query("cursor", v.to_string());
        }
        if let Some(v) = &self.limit {
            spec.query("limit", v.to_string());
        }
        if let Some(v) = &self.action {
            spec.query("action", v.to_string());
        }
        if let Some(v) = &self.actor {
            spec.query("actor", v.to_string());
        }
        if let Some(v) = &self.target {
            spec.query("target", v.to_string());
        }
        Ok(spec)
    }
}

impl IntoFuture for WorkspacesAuditExportCsvRequest {
    type Output = Result<bytes::Bytes>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_bytes(spec?).await })
    }
}

impl WorkspacesAuditApi {
    /// 审计日志（工作区的所有者、管理员）：谁在什么时候做了什么，新的在前。动作见 docs/m5-contract.md §4。
    ///
    /// `GET /api/v1/workspaces/{ws}/audit`。一页；逐条取完所有页用 `list_all` 或 `.into_stream()`
    pub fn list(&self, ws: impl Into<String>) -> WorkspacesAuditListRequest {
        WorkspacesAuditListRequest {
            client: self.client.clone(),
            ws: ws.into(),
            before: None,
            cursor: None,
            limit: None,
            action: None,
            actor: None,
            target: None,
        }
    }

    /// 和 [`list`](Self::list) 一样，但逐条取完所有页：返回 `Stream<Item = Result<条目>>`，停止条件是没有下一页、这页是空的或游标没变。
    pub fn list_all(&self, ws: impl Into<String>) -> crate::ListAll<WorkspacesAuditListRequest> {
        self.list(ws).into_stream()
    }

    /// 审计日志导出成 CSV（UTF-8 带 BOM），参数和列表一样，按编号倒序一批批流式输出。列：id、at（UTC 时间）、actor_id、actor_name、actor_kind、action、target_type、target_id、target_name、detail（JSON）、ip、user_agent。`=`、`+`、`-`、`@` 开头的格子前面加 `'`。
    ///
    /// `GET /api/v1/workspaces/{ws}/audit.csv`
    pub fn export_csv(&self, ws: impl Into<String>) -> WorkspacesAuditExportCsvRequest {
        WorkspacesAuditExportCsvRequest {
            client: self.client.clone(),
            ws: ws.into(),
            before: None,
            cursor: None,
            limit: None,
            action: None,
            actor: None,
            target: None,
        }
    }
}

/// `workspaces.members.*` 的接口。
#[derive(Clone, Debug)]
pub struct WorkspacesMembersApi {
    pub(crate) client: Client,
}

/// `workspaces.members.list` 的请求：`GET /api/v1/workspaces/{ws}/members`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct WorkspacesMembersListRequest {
    client: Client,
    ws: String,
}

impl WorkspacesMembersListRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/members", enc(&self.ws)),
        );
        Ok(spec)
    }
}

impl IntoFuture for WorkspacesMembersListRequest {
    type Output = Result<MemberList>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `workspaces.members.set_role` 的请求：`PATCH /api/v1/workspaces/{ws}/members/{user}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct WorkspacesMembersSetRoleRequest {
    client: Client,
    ws: String,
    user: String,
    body: RoleBody,
}

impl WorkspacesMembersSetRoleRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PATCH,
            format!("/workspaces/{}/members/{}", enc(&self.ws), enc(&self.user)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for WorkspacesMembersSetRoleRequest {
    type Output = Result<MemberRole>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `workspaces.members.remove` 的请求：`DELETE /api/v1/workspaces/{ws}/members/{user}`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct WorkspacesMembersRemoveRequest {
    client: Client,
    ws: String,
    user: String,
}

impl WorkspacesMembersRemoveRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::DELETE,
            format!("/workspaces/{}/members/{}", enc(&self.ws), enc(&self.user)),
        );
        Ok(spec)
    }
}

impl IntoFuture for WorkspacesMembersRemoveRequest {
    type Output = Result<()>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_empty(spec?).await })
    }
}

impl WorkspacesMembersApi {
    /// `GET /api/v1/workspaces/{ws}/members`
    pub fn list(&self, ws: impl Into<String>) -> WorkspacesMembersListRequest {
        WorkspacesMembersListRequest {
            client: self.client.clone(),
            ws: ws.into(),
        }
    }

    /// `PATCH /api/v1/workspaces/{ws}/members/{user}`
    pub fn set_role(
        &self,
        ws: impl Into<String>,
        user: impl Into<String>,
        body: RoleBody,
    ) -> WorkspacesMembersSetRoleRequest {
        WorkspacesMembersSetRoleRequest {
            client: self.client.clone(),
            ws: ws.into(),
            user: user.into(),
            body,
        }
    }

    /// `DELETE /api/v1/workspaces/{ws}/members/{user}`
    pub fn remove(
        &self,
        ws: impl Into<String>,
        user: impl Into<String>,
    ) -> WorkspacesMembersRemoveRequest {
        WorkspacesMembersRemoveRequest {
            client: self.client.clone(),
            ws: ws.into(),
            user: user.into(),
        }
    }
}

/// `workspaces.settings.*` 的接口。
#[derive(Clone, Debug)]
pub struct WorkspacesSettingsApi {
    pub(crate) client: Client,
}

/// `workspaces.settings.get` 的请求：工作区的设置（所有者、管理员）：内容 CSP 白名单、sample 用的模型、谁能装类型。
///
/// `GET /api/v1/workspaces/{ws}/settings`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct WorkspacesSettingsGetRequest {
    client: Client,
    ws: String,
}

impl WorkspacesSettingsGetRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::GET,
            format!("/workspaces/{}/settings", enc(&self.ws)),
        );
        Ok(spec)
    }
}

impl IntoFuture for WorkspacesSettingsGetRequest {
    type Output = Result<WsSettingsBody>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

/// `workspaces.settings.update` 的请求：改工作区的设置（所有者、管理员），只改给了的项。
///
/// - `content_csp_sources`：每一项只能是 `https://主机[:端口]`、`https://*.主机`，或者 `http://localhost[:端口]`、`http://127.0.0.1[:端口]`，最多 50 项；null 回到服务器的默认，`[]` 是都不许。改了马上生效。
/// - `sample`：只改给了的项，给 null 或空字符串是清掉这一项（回到服务器的配置）；`sample: null` 全部清掉。`api_key` 只能写不能读，明文存在库里（数据库的备份里也有）。换了 `base_url` 时不会用服务器的 key；工作区填的地址只能是公网地址。`rate` 是数字或 `"30/min"`。
/// - `types_install`：`admins`（默认）或 `editors`。
///
/// 每次改都记一条审计 `settings.changed`（只记改了哪些项）。
///
/// `PATCH /api/v1/workspaces/{ws}/settings`
#[derive(Clone, Debug)]
#[must_use = "请求要 .await 才会发出去"]
pub struct WorkspacesSettingsUpdateRequest {
    client: Client,
    ws: String,
    body: SettingsPatch,
}

impl WorkspacesSettingsUpdateRequest {
    fn spec(&self) -> Result<Spec> {
        #[allow(unused_mut)]
        let mut spec = Spec::new(
            reqwest::Method::PATCH,
            format!("/workspaces/{}/settings", enc(&self.ws)),
        );
        spec.json(&self.body)?;
        Ok(spec)
    }
}

impl IntoFuture for WorkspacesSettingsUpdateRequest {
    type Output = Result<WsSettingsBody>;
    type IntoFuture = BoxFuture<'static, Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        let spec = self.spec();
        let client = self.client;
        Box::pin(async move { client.send_json(spec?).await })
    }
}

impl WorkspacesSettingsApi {
    /// 工作区的设置（所有者、管理员）：内容 CSP 白名单、sample 用的模型、谁能装类型。
    ///
    /// `GET /api/v1/workspaces/{ws}/settings`
    pub fn get(&self, ws: impl Into<String>) -> WorkspacesSettingsGetRequest {
        WorkspacesSettingsGetRequest {
            client: self.client.clone(),
            ws: ws.into(),
        }
    }

    /// 改工作区的设置（所有者、管理员），只改给了的项。
    ///
    /// - `content_csp_sources`：每一项只能是 `https://主机[:端口]`、`https://*.主机`，或者 `http://localhost[:端口]`、`http://127.0.0.1[:端口]`，最多 50 项；null 回到服务器的默认，`[]` 是都不许。改了马上生效。
    /// - `sample`：只改给了的项，给 null 或空字符串是清掉这一项（回到服务器的配置）；`sample: null` 全部清掉。`api_key` 只能写不能读，明文存在库里（数据库的备份里也有）。换了 `base_url` 时不会用服务器的 key；工作区填的地址只能是公网地址。`rate` 是数字或 `"30/min"`。
    /// - `types_install`：`admins`（默认）或 `editors`。
    ///
    /// 每次改都记一条审计 `settings.changed`（只记改了哪些项）。
    ///
    /// `PATCH /api/v1/workspaces/{ws}/settings`
    pub fn update(
        &self,
        ws: impl Into<String>,
        body: SettingsPatch,
    ) -> WorkspacesSettingsUpdateRequest {
        WorkspacesSettingsUpdateRequest {
            client: self.client.clone(),
            ws: ws.into(),
            body,
        }
    }
}
