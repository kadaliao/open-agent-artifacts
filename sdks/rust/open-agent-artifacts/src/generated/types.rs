// 生成的，不要手改：改 docs/openapi.json 或 sdks/operations.json，再跑 `cargo run -p codegen`（在 sdks/rust 下）。
//! 模型：`docs/openapi.json` 的 `components.schemas`。
//!
//! 只在请求里用的模型，可空可省的字段是 [`Nullable`](crate::Nullable)（不发 / 发 null / 发值）；
//! 其余的可省字段是 `Option`（`None` 不发）。
#![allow(
    rustdoc::broken_intra_doc_links,
    rustdoc::invalid_html_tags,
    rustdoc::bare_urls,
    clippy::large_enum_variant,
    clippy::doc_lazy_continuation,
    clippy::doc_overindented_list_items
)]

use serde::{Deserialize, Serialize};

/// 改访问设置：`{ "inherit": true }`，或者 `{ "inherit": false, "general": "none", "grants": [...] }`。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AccessInput {
    /// workspace / view / none；inherit 是 false 时要给
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub general: crate::Nullable<String>,
    /// 整个换掉；inherit 是 false 时不给 = 空单子（再加上自己，见约定 §1.1）
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub grants: crate::Nullable<Vec<GrantInput>>,
    pub inherit: bool,
}

/// 节点的访问设置（`GET /pages/{id}/access`）。继承时 general、grants 是访问根的。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AccessView {
    /// 调用者能不能改访问设置（full）
    pub can_manage: bool,
    pub general: General,
    pub grants: Vec<GrantView>,
    /// 继承上级（没有自己的设置）
    pub inherit: bool,
    /// 调用者在这个节点上的角色
    pub my_role: NodeRole,
    /// 访问根：设置从哪个节点来（自己有设置时是自己）；null = 一直到顶都没有设置
    #[serde(skip_serializing_if = "Option::is_none")]
    pub root: Option<String>,
}

/// 处理完了：给 ids，或者 upto（编号 ≤ upto 的都算），至少给一个。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Ack {
    /// 这些编号
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ids: Option<Vec<i64>>,
    /// 编号 ≤ 这个的
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub upto: crate::Nullable<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Acked {
    /// 标了几条
    pub acked: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AddRow {
    /// 排在这一行后面（不给放最后）
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub after: crate::Nullable<String>,
    /// 行页面的正文（Markdown）
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub body: crate::Nullable<String>,
    /// 属性：键是属性的 key 或名字，值是存的样子（选项也可以写名字）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub props: Option<serde_json::Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AddRows {
    pub rows: Vec<AddRow>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AddedRows {
    /// 新行的 id（和给的顺序一样）
    pub ids: Vec<String>,
    pub seq: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Agent {
    pub about: String,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_used_at: Option<i64>,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revoked_at: Option<i64>,
    pub scope: Scope,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub webhook: Option<String>,
    pub workspace_id: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentList {
    pub agents: Vec<AgentView>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentNotes {
    /// 取满了一页时是最后一条的编号，带 `?cursor=` 接着取；没有就是取完了
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
    pub notifications: Vec<AgentNotification>,
}

/// Agent 收到的一条通知（webhook 的正文；长轮询 / SSE 取到的也是这样）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentNotification {
    /// type 是 suggestion 时才有：accept / reject
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    pub agent: NoteAgent,
    /// 评论在作品上时才有：页面给的锚点数据（任意 JSON），没有是 null
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anchor: Option<serde_json::Value>,
    /// 评论在作品上时才有：作品编号和最新版本号
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artifact: Option<NoteArtifact>,
    /// 评论挂在哪一块上（对整页的评论是 null）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub block_id: Option<String>,
    /// type 是 suggestion 时才有：谁处理的，`{ kind, id, name }`
    #[serde(skip_serializing_if = "Option::is_none")]
    pub by: Option<serde_json::Value>,
    /// 评论（type 是 comment 时才有）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment: Option<NoteComment>,
    pub created_at: i64,
    /// 通知编号（处理完带回来当 after / cursor）
    pub id: i64,
    /// type 是 suggestion 时才有：这次处理了它提的哪些建议（编号）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ids: Option<Vec<String>>,
    pub page: NotePage,
    /// type 是 suggestion 时才有：哪一页
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_id: Option<String>,
    /// 一段可以直接当消息发给 Agent 的话（按 Agent 的语言）
    pub prompt: String,
    /// 选中的原文
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quote: Option<String>,
    /// 评论串（type 是 comment 时才有）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    /// comment（评论、页面请求）/ suggestion（它提的修订建议被接受或拒绝了）
    pub r#type: String,
}

/// Agent 列表里的一项：加上没处理的通知数和最近的 webhook 错误。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentView {
    pub about: String,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_used_at: Option<i64>,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revoked_at: Option<i64>,
    pub scope: Scope,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub webhook: Option<String>,
    pub workspace_id: String,
    pub pending: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub webhook_error: Option<String>,
}

/// 评论挂在哪：一段文字（start / end 是网页给的 Yjs RelativePosition，服务器原样存）、整段（只有 block_id）或整页（None）。
/// 作品上的评论用 `data`（页面自己定的任意 JSON，≤ 4 KB）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Anchor {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub block_id: Option<String>,
    /// 作品上的锚点：任意 JSON（≤ 4 KB），原样存、原样返回
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quote: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start: Option<String>,
}

/// 作品的一个文件：内容在 blob 存储里（按 SHA-256），版本里只记哈希。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactFile {
    /// 内容的 SHA-256（十六进制）
    pub hash: String,
    /// 按扩展名，文本类型带 `; charset=utf-8`
    pub mime: String,
    /// 作品里的路径，如 `index.html`、`js/app.js`
    pub path: String,
    pub size: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactFileList {
    pub files: Vec<ArtifactFile>,
    pub version: i64,
}

/// 工作区里的作品，最近更新的在前。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactList {
    pub artifacts: Vec<ArtifactView>,
    /// 还有下一页时，把它原样作为 `cursor` 传回来；没有了是 null
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactStateList {
    /// 按 key 排
    pub entries: Vec<StateEntry>,
}

/// 作品的类型（`ArtifactView.type`）。类型不可用（卸载了、没有作品的大版本）时 `ArtifactView.type` 是 null，
/// `type_id`、`type_major` 照旧有值。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactTypeRef {
    /// 作品自己的内容放在哪：`{ root, index, template, schema }`
    pub content: TypeContent,
    /// 页面入口（类型里的路径）
    pub entry: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    pub id: String,
    /// 作品记的大版本号
    pub major: i64,
    pub name: I18nText,
    /// 总是 false（原生类型的文档、数据库不是作品）
    pub native: bool,
    /// 作品记的大版本里装着的最新版（内容服务用的就是它）
    pub version: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactVersionList {
    /// 新的在前，不带文件清单
    pub versions: Vec<VersionView>,
}

/// 作品。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactView {
    /// 页面请求（`agent` 能力）交给的 agent：声明里指定的名字，否则最新版的作者、作品的创建者里是 agent 的那个；都不是时 null
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent: Option<AuthorRef>,
    /// 能力，如 `{ "state": {}, "user": {} }`。类型作品是类型的能力加上作品自己声明的（同名的用作品的设置）
    pub capabilities: serde_json::Value,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    /// 创建者（带名字）；创建者的账号不在了时名字是空字符串
    #[serde(skip_serializing_if = "Option::is_none")]
    pub creator: Option<AuthorRef>,
    /// 服务器提供的功能（宿主据此决定 `use()` 给不给）
    pub features: Features,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    pub id: String,
    /// 总是 `artifact`
    pub kind: String,
    pub live_version: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    pub title: String,
    /// 作品类型（M3）：`{ id, version, major, name, icon, native: false, content, entry }`。
    /// 自由作品是 null；`type_id` 有值而这里是 null 表示类型不可用（卸载了、没有这个大版本），页面显示“类型不可用”
    #[serde(skip_serializing_if = "Option::is_none")]
    pub r#type: Option<ArtifactTypeRef>,
    /// 作品类型的 id（M3）；null = 自由 HTML 作品
    #[serde(skip_serializing_if = "Option::is_none")]
    pub type_id: Option<String>,
    /// 建作品时类型的大版本号（M3）；自由作品是 null
    #[serde(skip_serializing_if = "Option::is_none")]
    pub type_major: Option<i64>,
    pub updated_at: i64,
    /// 网页里的地址
    pub url: String,
    /// 最新版（带文件清单）
    pub version: VersionView,
    pub workspace_id: String,
}

/// 上传的资源。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AssetView {
    pub id: String,
    pub mime: String,
    pub name: String,
    pub size: i64,
    /// 页面里可用的相对地址 `__oaa/files/{id}/{name}`（运行时补全成绝对地址）
    pub url: String,
}

/// 一页审计，新的在前。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AuditList {
    pub items: Vec<AuditRow>,
    /// 还有下一页时给，带上它（`before=` 或 `cursor=`）再取
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}

/// 库里的一条。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AuditRow {
    /// 动作，如 `auth.login`、`member.role_changed`、`settings.changed`
    pub action: String,
    /// 操作人的编号；系统做的（定时清理）、没登录成功的是 null
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actor_id: Option<String>,
    /// user / agent / system
    pub actor_kind: String,
    pub actor_name: String,
    /// 毫秒时间戳
    pub at: i64,
    /// 附加的信息（每种动作不一样，见 docs/m5-contract.md §9）
    pub detail: serde_json::Value,
    pub id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ip: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_name: Option<String>,
    /// 对象的类型：user、agent、invite、share、type、workspace、page、database、artifact、group……
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_agent: Option<String>,
}

/// 登录方式和站点设置。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AuthConfigBody {
    /// 允许跨源嵌入的宿主（`OAA_ALLOWED_ORIGINS`，加上 `OAA_PUBLIC_URL` 的 origin），如 `https://app.example.com`。
    /// iframe 里的网页只认这些 origin（和同源）发来的 `oad:token`；`/api/v1` 也只对它们回 CORS 头。旧版服务器没有这个字段
    #[serde(skip_serializing_if = "Option::is_none")]
    pub allowed_origins: Option<Vec<String>>,
    /// 演示登录（`OAA_DEMO_USER`，本地登录模式）：配了、账号在、而且在它所在的每个工作区都只是 viewer。
    /// 登录页显示“进入演示（只读）”，点了 `POST /api/v1/auth/demo`。旧版服务器没有这个字段
    #[serde(skip_serializing_if = "Option::is_none")]
    pub demo: Option<bool>,
    /// 登录方式：local（账号密码）/ header（宿主反代带身份头）/ none（不登录，单人）/ jwt（宿主签的 JWT）
    pub mode: AuthMode,
    /// 账号密码登录（local）而服务器上一个账号也没有：谁都登录不了，要先建管理员
    /// （`open-agent-artifacts user add`，或设 `OAA_ADMIN_EMAIL` / `OAA_ADMIN_PASSWORD` 后重启）。配了 OIDC 时不算（第一个用 SSO 登录的人
    /// 是所有者）。旧版服务器没有这个字段
    #[serde(skip_serializing_if = "Option::is_none")]
    pub needs_admin: Option<bool>,
    /// OIDC 登录（`OAA_OIDC_*`）：登录页的 SSO 按钮打开 `/api/v1/auth/oidc/start?next=…`。没配是 null。旧版服务器没有这个字段
    #[serde(skip_serializing_if = "Option::is_none")]
    pub oidc: Option<OidcInfo>,
    pub signup: SignupMode,
    /// 服务器的时区（IANA 名字）
    pub timezone: String,
}

///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum AuthMode {
    /// `local`
    #[default]
    Local,
    /// `header`
    Header,
    /// `none`
    None,
    /// `jwt`
    Jwt,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl AuthMode {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            AuthMode::Local => "local",
            AuthMode::Header => "header",
            AuthMode::None => "none",
            AuthMode::Jwt => "jwt",
            AuthMode::Other(s) => s,
        }
    }
}

impl From<&str> for AuthMode {
    fn from(s: &str) -> Self {
        match s {
            "local" => AuthMode::Local,
            "header" => AuthMode::Header,
            "none" => AuthMode::None,
            "jwt" => AuthMode::Jwt,
            other => AuthMode::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for AuthMode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for AuthMode {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for AuthMode {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(AuthMode::from(s.as_str()))
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct AuthorRef {
    pub id: String,
    pub kind: PrincipalKind,
    pub name: String,
}

/// 每个 Yjs client id（字符串）是谁写的。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Authors {
    pub clients: std::collections::HashMap<String, AuthorRef>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct BlockBody {
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub after: crate::Nullable<String>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub base: crate::Nullable<String>,
    pub markdown: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct BlockContent {
    pub block: DocNode,
    pub markdown: String,
    pub version: String,
}

/// 对比里的一块。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct BlockDiff {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub before: Option<String>,
    /// 这块里在两版之间写了字的人
    #[serde(skip_serializing_if = "Option::is_none")]
    pub by: Option<Vec<VersionAuthor>>,
    pub id: String,
    /// added / removed / changed / same
    pub op: String,
    /// 块的类型（paragraph、heading…）
    pub r#type: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct BlockIds {
    pub ids: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CapabilitiesBody {
    /// 如 `{ "state": {}, "user": {} }`；能力：user、state、comments、assets、downloads、db、room、databases、agent、sample（见 docs/m1-contract.md、docs/m2-contract.md）
    pub capabilities: serde_json::Value,
}

/// 一格的改动。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CellChange {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub new: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old: Option<serde_json::Value>,
    pub prop: String,
    pub row_id: String,
}

/// 改一行的几格：值为 null 的清掉。给了 `after` 是挪位置（排在那一行后面，null 是最前面）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CellOp {
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub after: crate::Nullable<String>,
    pub row_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub set: Option<std::collections::HashMap<String, serde_json::Value>>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CommentView {
    pub author: AuthorRef,
    /// 删掉的是空字符串。
    pub body: String,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub edited_at: Option<i64>,
    pub id: String,
    pub thread_id: String,
}

/// 正文：`markdown`（默认）、`doc`（`?format=json`）或 `html`（`?format=html`，只读），带当前版本（改的时候作为 base 带回来）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Content {
    /// `html` 里图片、文件地址的签名什么时候过期（毫秒时间戳）；没有签名地址时是 null。只有 `?format=html` 才有。
    /// 宿主缓存这段 HTML 的话，缓存别超过这个时间（过期前重新取一次）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assets_expire_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub doc: Option<DocNode>,
    /// 只读 HTML（`?format=html`）：外面包 `<div class="oad-content">`，配 `/embed/content.css` 显示。
    /// 只有白名单里的标签和属性；公式、链接卡片是带 `data-*` 的占位；设了 `OAA_PUBLIC_URL` 时文件、页面链接是完整地址。
    /// 调用者看得到的图片、文件地址带签名（`?exp=&sig=`），不登录也打得开，过期时间见 `assets_expire_at`
    #[serde(skip_serializing_if = "Option::is_none")]
    pub html: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub markdown: Option<String>,
    /// 顶层块一共几个（给了 `limit` 才有）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<u64>,
    pub version: String,
}

/// 把文件复制到一个节点。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CopyFile {
    /// 目标节点（页面、库、行、作品）：要能写它
    pub page_id: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CreateAgent {
    /// 介绍（给人和别的 Agent 看）
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub about: crate::Nullable<String>,
    /// 1 到 40 个字，不能有空白和 @ [ ] ( ) < > 引号 逗号
    pub name: String,
    /// read / write / admin
    pub scope: String,
    /// 收通知的 webhook 地址
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub webhook: crate::Nullable<String>,
}

/// 新建作品。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CreateArtifactBody {
    /// 声明的能力，如 `{ "state": {}, "user": {} }`
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub capabilities: crate::Nullable<serde_json::Value>,
    /// 文件。自由作品要有 index.html；类型作品盖在类型的模板上（同名的换掉），都要在类型的 content.root 下
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<FileInput>>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub icon: crate::Nullable<String>,
    /// 版本标签
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub label: crate::Nullable<String>,
    /// 放在哪个页面下面（不给在根上）
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub parent_id: crate::Nullable<String>,
    /// 标题；不给用 index.html 的 `<title>`（类型作品用类型的名字）
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub title: crate::Nullable<String>,
    /// 从这个类型建（类型的 id，用它最新的版本）；不给是自由 HTML 作品
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub r#type: crate::Nullable<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CreateGroup {
    /// 说明
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub about: crate::Nullable<String>,
    /// OIDC 的组名：登录时按它同步成员
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub external: crate::Nullable<String>,
    /// 组名，工作区里不能重复
    pub name: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CreatePage {
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub after: crate::Nullable<String>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub icon: crate::Nullable<String>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub parent_id: crate::Nullable<String>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub title: crate::Nullable<String>,
}

/// 新建的 Agent；token 和 webhook_secret 只有这一次能看到。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CreatedAgent {
    pub agent: Agent,
    /// `oad_…`，当 Bearer token 用
    pub token: String,
    /// `whsec_…`，验 webhook 的签名
    pub webhook_secret: String,
}

/// 库的历史。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DbHistory {
    /// 新的在前；同一次改动（同一个 seq）的格子不会分在两页
    pub items: Vec<DbHistoryItem>,
    /// 还有下一页时给
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
    /// 库现在的 seq
    pub seq: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum DbHistoryItemBy {
    AuthorRef(AuthorRef),
    String(String),
}

impl Default for DbHistoryItemBy {
    fn default() -> Self {
        DbHistoryItemBy::AuthorRef(Default::default())
    }
}

impl From<AuthorRef> for DbHistoryItemBy {
    fn from(v: AuthorRef) -> Self {
        DbHistoryItemBy::AuthorRef(v)
    }
}

impl From<String> for DbHistoryItemBy {
    fn from(v: String) -> Self {
        DbHistoryItemBy::String(v)
    }
}

/// 历史里的一条。`kind`：`cell`（一格改了）、`row`（加 / 删了一行）、`schema`（表结构改了，只在不按行 / 属性筛时有）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DbHistoryItem {
    pub at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub by: Option<DbHistoryItemBy>,
    /// schema 有：顺带改了几格
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cells: Option<u64>,
    /// schema 有：这次动了哪些属性
    #[serde(skip_serializing_if = "Option::is_none")]
    pub changes: Option<Vec<serde_json::Value>>,
    /// cell / row / schema
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub new: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old: Option<serde_json::Value>,
    /// cell 有：属性的 key
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prop: Option<String>,
    /// cell 有：属性的名字
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prop_name: Option<String>,
    /// cell / row 有
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row_id: Option<String>,
    /// cell / row 有
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row_title: Option<String>,
    pub seq: i64,
    /// row / schema 有：一句话说明
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    /// schema 有：撤销过了
    #[serde(skip_serializing_if = "Option::is_none")]
    pub undone: Option<bool>,
}

/// 库的信息（GET /databases/{id}）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DbInfo {
    pub page: Page,
    pub schema: DbSchema,
    pub seq: i64,
    pub views: Vec<DbView>,
}

/// 一个属性（一列）。`key` 是短随机串，改名不动数据；各类型自己的配置只在那个类型上有。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DbProp {
    /// button 按下时通知的 Agent（id）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    /// button 按下时发的评论
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    /// 日期的显示：iso | zh | slash | relative
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date_format: Option<String>,
    /// 数字的格式：number | comma | percent | cny | usd（number、formula、rollup）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    /// formula 的公式
    #[serde(skip_serializing_if = "Option::is_none")]
    pub formula: Option<String>,
    pub key: String,
    /// button 的文字
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub name: String,
    /// select / multi_select / status 的选项
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<SelectOption>>,
    /// 显示几位小数
    #[serde(skip_serializing_if = "Option::is_none")]
    pub precision: Option<u32>,
    /// unique_id 的前缀（T-12）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prefix: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relation: Option<RelationConf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rollup: Option<RollupConf>,
    /// button 按下时设的值：`{ 属性 key 或名字: 值 }`
    #[serde(skip_serializing_if = "Option::is_none")]
    pub set: Option<serde_json::Value>,
    pub r#type: PropType,
}

/// 库里的一行。`props` 是存的样子（键是属性的 key），标题也在里面（和行页面的标题同步）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DbRow {
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    pub db_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<i64>,
    pub id: String,
    pub position: String,
    pub props: std::collections::HashMap<String, serde_json::Value>,
    pub seq: i64,
    pub unique_id: i64,
    pub updated_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_by: Option<String>,
}

/// 表结构。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DbSchema {
    /// 下一个自动编号
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_id: Option<u64>,
    pub props: Vec<DbProp>,
}

/// 排序：`dir: "asc" | "desc"`。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DbSort {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dir: Option<String>,
    pub prop: String,
}

/// 撤销的结果：格子改动只有 `seq`；表结构改动还有新的 `schema`、`views`。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DbUndone {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub schema: Option<DbSchema>,
    /// 撤销后库的 seq
    pub seq: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub views: Option<Vec<DbView>>,
}

/// 一个视图。存的时候按表结构清理（去掉指向已删属性的排序、分组、隐藏、列宽）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DbView {
    /// 日历按哪个日期属性
    #[serde(skip_serializing_if = "Option::is_none")]
    pub calendar_by: Option<String>,
    /// 筛选：`{ op: "and" | "or", items: [{ prop, op, value } 或嵌套的组] }`
    #[serde(skip_serializing_if = "Option::is_none")]
    pub filter: Option<serde_json::Value>,
    /// 按哪个属性分组（看板的列）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_by: Option<String>,
    /// 按日期分组时怎么分：day | week | month | year | relative
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_date: Option<String>,
    /// 隐藏的属性 key
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hidden: Option<Vec<String>>,
    /// 去掉没有行的分组
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hide_empty_groups: Option<bool>,
    pub id: String,
    pub name: String,
    /// 列的顺序（属性 key）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub order: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sorts: Option<Vec<DbSort>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sub_group_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sub_group_date: Option<String>,
    /// 每列底部的汇总：`{ key: fn }`
    #[serde(skip_serializing_if = "Option::is_none")]
    pub totals: Option<serde_json::Value>,
    pub r#type: ViewType,
    /// 列宽：`{ key: 像素 }`
    #[serde(skip_serializing_if = "Option::is_none")]
    pub widths: Option<serde_json::Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Deleted {
    /// 进了回收站的页面（连子页面）
    pub deleted: Vec<String>,
}

/// 对比的另一头：版本号，或 `"current"`。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum DiffTo {
    Integer(i64),
    String(String),
}

impl Default for DiffTo {
    fn default() -> Self {
        DiffTo::Integer(Default::default())
    }
}

impl From<i64> for DiffTo {
    fn from(v: i64) -> Self {
        DiffTo::Integer(v)
    }
}

impl From<String> for DiffTo {
    fn from(v: String) -> Self {
        DiffTo::String(v)
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DocMark {
    /// 没有属性时不给
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attrs: Option<serde_json::Value>,
    pub r#type: String,
}

/// 正文的节点树（和编辑器的 ProseMirror JSON 一样）：`{ type, attrs?, content?, text?, marks? }`。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DocNode {
    /// 没有属性时不给
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attrs: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<Vec<DocNode>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub marks: Option<Vec<DocMark>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    pub r#type: String,
}

/// 改一个文本文件里的几处。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct EditArtifactBody {
    pub base_version: i64,
    /// 按顺序替换；每段 old_text 在当时的文件里要恰好出现一次
    pub edits: Vec<TextEdit>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub label: crate::Nullable<String>,
    /// 改哪个文件，默认 index.html
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub path: crate::Nullable<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct EditComment {
    /// 新的正文（Markdown）
    pub body: String,
}

/// 统一的错误：`{ error: { code, message, ... } }`。message 按调用者的语言（中文 / 英文）。
/// 有些错误带更多字段，和 code、message 放在一起：`version_conflict` 带 `live_version`；
/// `edit_not_applied` 带 `index`（第几段，从 0 数）和 `reason`（`not_found` / `ambiguous`）；
/// `rev_conflict` 带 `current`（现在的 StateEntry 或 null）；`capability_not_declared` 带 `capability`。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ErrorBody {
    pub error: ErrorInfo,
}

/// 错误码：not_found 404、bad_request 400、unauthorized 401、forbidden 403、conflict 409、gone 410（邀请过期之类）、
/// too_large 413、too_many_requests 429（带 Retry-After）、bad_gateway 502（去外部网站取东西失败）、internal 500；
/// 作品：version_conflict 409（base_version 不是最新版）、edit_not_applied 422（替换对不上）、rev_conflict 409（状态的修订号对不上）、
/// capability_not_declared 403（作品没声明这个能力）、not_a_document 409（对作品调了文档的接口）、
/// forbidden_origin 403（沙箱里的页面，Origin: null，不能调接口）；
/// M2：row_exists 409（db 新建时 id 已经有了）、limit_reached 409（db 的集合数、行数到上限）、invalid_capabilities 400（声明的库越权）、
/// no_agent 409（页面请求找不到目标 agent）、rate_limited 429（sample 次数到上限）、not_configured 503（服务器没配模型）、
/// upstream_error 502（模型服务出错）；
/// M3 类型：invalid_type 400（类型包不合规）、unsupported_runtime 400（type.json 的 runtime 不认识）、invalid_content 400
/// （主内容文件不符合类型的 schema，`error.errors`）、path_reserved_by_type 400（类型作品写 content.root 以外的路径）、
/// type_exists 409（同一版本已装、和内置类型重名）、type_in_use 409（卸载时还有作品在用，`error.count`）、
/// type_unavailable 409（作品的类型被卸载了，发布时）；
/// M5：would_lock_out 400（改访问设置后自己就不是 full 了）、name_taken 409（组名重复）。
///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum ErrorCode {
    /// `not_found`
    #[default]
    NotFound,
    /// `bad_request`
    BadRequest,
    /// `unauthorized`
    Unauthorized,
    /// `forbidden`
    Forbidden,
    /// `conflict`
    Conflict,
    /// `gone`
    Gone,
    /// `too_large`
    TooLarge,
    /// `too_many_requests`
    TooManyRequests,
    /// `bad_gateway`
    BadGateway,
    /// `internal`
    Internal,
    /// `version_conflict`
    VersionConflict,
    /// `edit_not_applied`
    EditNotApplied,
    /// `rev_conflict`
    RevConflict,
    /// `capability_not_declared`
    CapabilityNotDeclared,
    /// `not_a_document`
    NotADocument,
    /// `forbidden_origin`
    ForbiddenOrigin,
    /// `row_exists`
    RowExists,
    /// `limit_reached`
    LimitReached,
    /// `invalid_capabilities`
    InvalidCapabilities,
    /// `invalid_type`
    InvalidType,
    /// `unsupported_runtime`
    UnsupportedRuntime,
    /// `invalid_content`
    InvalidContent,
    /// `path_reserved_by_type`
    PathReservedByType,
    /// `type_exists`
    TypeExists,
    /// `type_in_use`
    TypeInUse,
    /// `type_unavailable`
    TypeUnavailable,
    /// `no_agent`
    NoAgent,
    /// `rate_limited`
    RateLimited,
    /// `not_configured`
    NotConfigured,
    /// `upstream_error`
    UpstreamError,
    /// `would_lock_out`
    WouldLockOut,
    /// `name_taken`
    NameTaken,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl ErrorCode {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            ErrorCode::NotFound => "not_found",
            ErrorCode::BadRequest => "bad_request",
            ErrorCode::Unauthorized => "unauthorized",
            ErrorCode::Forbidden => "forbidden",
            ErrorCode::Conflict => "conflict",
            ErrorCode::Gone => "gone",
            ErrorCode::TooLarge => "too_large",
            ErrorCode::TooManyRequests => "too_many_requests",
            ErrorCode::BadGateway => "bad_gateway",
            ErrorCode::Internal => "internal",
            ErrorCode::VersionConflict => "version_conflict",
            ErrorCode::EditNotApplied => "edit_not_applied",
            ErrorCode::RevConflict => "rev_conflict",
            ErrorCode::CapabilityNotDeclared => "capability_not_declared",
            ErrorCode::NotADocument => "not_a_document",
            ErrorCode::ForbiddenOrigin => "forbidden_origin",
            ErrorCode::RowExists => "row_exists",
            ErrorCode::LimitReached => "limit_reached",
            ErrorCode::InvalidCapabilities => "invalid_capabilities",
            ErrorCode::InvalidType => "invalid_type",
            ErrorCode::UnsupportedRuntime => "unsupported_runtime",
            ErrorCode::InvalidContent => "invalid_content",
            ErrorCode::PathReservedByType => "path_reserved_by_type",
            ErrorCode::TypeExists => "type_exists",
            ErrorCode::TypeInUse => "type_in_use",
            ErrorCode::TypeUnavailable => "type_unavailable",
            ErrorCode::NoAgent => "no_agent",
            ErrorCode::RateLimited => "rate_limited",
            ErrorCode::NotConfigured => "not_configured",
            ErrorCode::UpstreamError => "upstream_error",
            ErrorCode::WouldLockOut => "would_lock_out",
            ErrorCode::NameTaken => "name_taken",
            ErrorCode::Other(s) => s,
        }
    }
}

impl From<&str> for ErrorCode {
    fn from(s: &str) -> Self {
        match s {
            "not_found" => ErrorCode::NotFound,
            "bad_request" => ErrorCode::BadRequest,
            "unauthorized" => ErrorCode::Unauthorized,
            "forbidden" => ErrorCode::Forbidden,
            "conflict" => ErrorCode::Conflict,
            "gone" => ErrorCode::Gone,
            "too_large" => ErrorCode::TooLarge,
            "too_many_requests" => ErrorCode::TooManyRequests,
            "bad_gateway" => ErrorCode::BadGateway,
            "internal" => ErrorCode::Internal,
            "version_conflict" => ErrorCode::VersionConflict,
            "edit_not_applied" => ErrorCode::EditNotApplied,
            "rev_conflict" => ErrorCode::RevConflict,
            "capability_not_declared" => ErrorCode::CapabilityNotDeclared,
            "not_a_document" => ErrorCode::NotADocument,
            "forbidden_origin" => ErrorCode::ForbiddenOrigin,
            "row_exists" => ErrorCode::RowExists,
            "limit_reached" => ErrorCode::LimitReached,
            "invalid_capabilities" => ErrorCode::InvalidCapabilities,
            "invalid_type" => ErrorCode::InvalidType,
            "unsupported_runtime" => ErrorCode::UnsupportedRuntime,
            "invalid_content" => ErrorCode::InvalidContent,
            "path_reserved_by_type" => ErrorCode::PathReservedByType,
            "type_exists" => ErrorCode::TypeExists,
            "type_in_use" => ErrorCode::TypeInUse,
            "type_unavailable" => ErrorCode::TypeUnavailable,
            "no_agent" => ErrorCode::NoAgent,
            "rate_limited" => ErrorCode::RateLimited,
            "not_configured" => ErrorCode::NotConfigured,
            "upstream_error" => ErrorCode::UpstreamError,
            "would_lock_out" => ErrorCode::WouldLockOut,
            "name_taken" => ErrorCode::NameTaken,
            other => ErrorCode::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for ErrorCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for ErrorCode {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for ErrorCode {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(ErrorCode::from(s.as_str()))
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ErrorInfo {
    pub code: ErrorCode,
    /// 给人看的原因
    pub message: String,
}

/// 导出格式。
///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum ExportFormat {
    /// `md`
    #[default]
    Md,
    /// `html`
    Html,
    /// `docx`
    Docx,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl ExportFormat {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            ExportFormat::Md => "md",
            ExportFormat::Html => "html",
            ExportFormat::Docx => "docx",
            ExportFormat::Other(s) => s,
        }
    }
}

impl From<&str> for ExportFormat {
    fn from(s: &str) -> Self {
        match s {
            "md" => ExportFormat::Md,
            "html" => ExportFormat::Html,
            "docx" => ExportFormat::Docx,
            other => ExportFormat::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for ExportFormat {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for ExportFormat {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for ExportFormat {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(ExportFormat::from(s.as_str()))
    }
}

/// 服务器这边配没配的功能。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Features {
    /// 配了模型（`OAA_LLM_*`），`sample` 能用
    pub sample: bool,
}

/// 发布时的一个文件：`content`（文本）和 `content_base64`（二进制）恰好给一个。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct FileInput {
    /// 文本内容（UTF-8）
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub content: crate::Nullable<String>,
    /// 二进制内容，base64
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub content_base64: crate::Nullable<String>,
    /// 作品里的路径，如 `index.html`、`js/app.js`
    pub path: String,
}

/// 一般访问：工作区成员凭工作区角色能拿到什么。
///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum General {
    /// `workspace`
    #[default]
    Workspace,
    /// `view`
    View,
    /// `none`
    None,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl General {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            General::Workspace => "workspace",
            General::View => "view",
            General::None => "none",
            General::Other(s) => s,
        }
    }
}

impl From<&str> for General {
    fn from(s: &str) -> Self {
        match s {
            "workspace" => General::Workspace,
            "view" => General::View,
            "none" => General::None,
            other => General::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for General {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for General {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for General {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(General::from(s.as_str()))
    }
}

/// 一条授权（`PUT /pages/{id}/access` 的请求体里）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct GrantInput {
    pub id: String,
    /// viewer / editor / full
    pub role: String,
    /// user / agent / group
    pub r#type: String,
}

/// `GET /pages/{id}/access` 里单子上的一项。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct GrantView {
    pub id: String,
    /// 人或 agent（type 是 user 时）：user / agent
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<PrincipalKind>,
    /// 组的成员数（type 是 group 时）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub members: Option<i64>,
    pub name: String,
    pub role: NodeRole,
    /// user（人或 agent）/ group
    pub r#type: String,
}

/// 用户组。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Group {
    pub about: String,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    /// OIDC 的组名：登录时按它同步成员；null = 只在这里管
    #[serde(skip_serializing_if = "Option::is_none")]
    pub external: Option<String>,
    pub id: String,
    /// 成员数（人和 agent）
    pub members: i64,
    pub name: String,
    pub workspace_id: String,
}

/// 组和组员（`GET /groups/{id}`）：和列表里的一样，只是 members 是组员列表（不是人数）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct GroupDetail {
    pub about: String,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    /// OIDC 的组名：登录时按它同步成员；null = 只在这里管
    #[serde(skip_serializing_if = "Option::is_none")]
    pub external: Option<String>,
    pub id: String,
    /// 组员（人和 agent），按注册的先后排
    pub members: Vec<GroupMember>,
    pub name: String,
    pub workspace_id: String,
}

/// 工作区的组，按名字排；members 是人数。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct GroupList {
    pub groups: Vec<Group>,
}

/// 组员（`GET /groups/{id}` 的 members 里一项）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct GroupMember {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    pub id: String,
    /// user / agent
    pub kind: PrincipalKind,
    pub name: String,
}

/// 中英两种语言的一句话（type.json 里可以只写一种，另一种用同一句）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct I18nText {
    pub en: String,
    pub zh: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Ids {
    /// 要删的行（进回收站）
    pub ids: Vec<String>,
}

/// multipart 导入的字段。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ImportForm {
    /// CSV 文件（第一行是列名）
    pub file: String,
    /// 放在哪个页面下
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub parent_id: crate::Nullable<String>,
    /// 库名
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub title: crate::Nullable<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Inbox {
    /// 取满了一页时是最后一条（最旧的）的编号，带 `?cursor=` 往旧的翻；没有就是到头了
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
    /// 新的在前
    pub notifications: Vec<InboxNotification>,
    /// 没读的总数
    pub unread: i64,
}

/// 收件箱里的一条。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct InboxNotification {
    pub created_at: i64,
    /// 页面、评论串、谁写的之类（按 type 不同）
    pub data: serde_json::Value,
    pub id: i64,
    /// 没读是 null
    #[serde(skip_serializing_if = "Option::is_none")]
    pub read_at: Option<i64>,
    /// mention / reply / resolved
    pub r#type: String,
    pub workspace_id: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct InsertRowBody {
    /// 这一行的数据（JSON 对象，序列化后 ≤ 64 KB）
    pub data: serde_json::Value,
    /// 行 id（1–64 个字符，字母、数字、_、-）；不给由服务器生成（12 位）
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub id: crate::Nullable<String>,
}

/// 从网址装。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct InstallTypeBody {
    /// zip 的地址（http / https，不能是内网地址）
    pub url: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct InviteBy {
    pub name: String,
}

/// 邀请链接打开时看到的（不用登录）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct InviteInfo {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<i64>,
    /// 谁发的邀请；发邀请的人不在了是 null
    #[serde(skip_serializing_if = "Option::is_none")]
    pub invited_by: Option<InviteBy>,
    pub role: Role,
    /// 能不能凭它注册
    pub signup: bool,
    pub workspace: InviteWorkspace,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct InviteList {
    /// 还能用的
    pub invites: Vec<InviteView>,
}

/// 一条邀请链接。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct InviteView {
    pub created_at: i64,
    /// 毫秒时间戳；null = 不过期
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<i64>,
    /// 凭它加入后的角色
    pub role: Role,
    pub token: String,
    /// 发给别人的完整链接
    pub url: String,
    /// 用过几次
    pub uses: i64,
}

/// 邀请到哪个工作区。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct InviteWorkspace {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct LoginBody {
    pub email: String,
    pub password: String,
}

/// 我是谁、在哪些工作区。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Me {
    pub user: MeUser,
    pub workspaces: Vec<MeWorkspace>,
}

/// 改个人资料：只改给了的字段；给 null 是清掉。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MePatch {
    /// 头像（emoji 或图片地址）
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub avatar: crate::Nullable<String>,
    /// zh / en；null = 跟浏览器
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub locale: crate::Nullable<String>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub name: crate::Nullable<String>,
    /// IANA 时区名；null = 跟服务器
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub timezone: crate::Nullable<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MeUser {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
    /// 演示账号（`OAA_DEMO_USER`）：只能看，改东西的接口都回 403 `demo_read_only`（自己的资料、密码也不能改）。
    /// 旧版服务器没有这个字段
    #[serde(skip_serializing_if = "Option::is_none")]
    pub demo: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    pub id: String,
    pub kind: PrincipalKind,
    /// zh / en / null（跟浏览器）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locale: Option<String>,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timezone: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MeWorkspace {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    pub id: String,
    pub name: String,
    pub role: Role,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Member {
    pub role: Role,
    pub user: MemberUser,
}

/// 工作区的人（按加入先后）和 Agent。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MemberList {
    pub agents: Vec<AgentView>,
    pub members: Vec<Member>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MemberRole {
    pub role: Role,
    pub user_id: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MemberUser {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    pub id: String,
    pub name: String,
}

/// 建库（POST /workspaces/{ws}/databases 的正文）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct NewDb {
    /// 放在同级里这个页面后面
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub after: crate::Nullable<String>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub parent_id: crate::Nullable<String>,
    /// 表结构 `{ props: [{ name, type, … }] }`，和 DbSchema 一样，但属性可以不给 key（自动分配），
    /// 选项可以只写名字（`options: ["做", "完"]`）。不给只有标题
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub schema: crate::Nullable<serde_json::Value>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub title: crate::Nullable<String>,
    /// 视图（和 DbView 一样，id 可以不给）；不给是一个表格视图
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub views: crate::Nullable<Vec<serde_json::Value>>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct NewInvite {
    /// 多少秒后过期；不给 = 不过期
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub expires_in: crate::Nullable<i64>,
    /// viewer / editor / admin / owner
    pub role: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct NewSecret {
    /// 新的 webhook 签名密钥
    pub webhook_secret: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct NewThread {
    /// 挂在哪；不给 = 整页
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub anchor: crate::Nullable<Anchor>,
    /// Markdown；`@[名字](agent:<id>)` / `@[名字](user:<id>)` 或 `@名字` 叫人
    pub body: String,
    /// 叫谁：不给 / null = 按规则，false = 谁也不叫，`["agent:<id>", ...]` = 只叫这些
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub notify: crate::Nullable<Notify>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct NewToken {
    /// 新 token（旧的马上失效）
    pub token: String,
}

/// 节点角色。
///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum NodeRole {
    /// `none`
    #[default]
    None,
    /// `viewer`
    Viewer,
    /// `editor`
    Editor,
    /// `full`
    Full,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl NodeRole {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            NodeRole::None => "none",
            NodeRole::Viewer => "viewer",
            NodeRole::Editor => "editor",
            NodeRole::Full => "full",
            NodeRole::Other(s) => s,
        }
    }
}

impl From<&str> for NodeRole {
    fn from(s: &str) -> Self {
        match s {
            "none" => NodeRole::None,
            "viewer" => NodeRole::Viewer,
            "editor" => NodeRole::Editor,
            "full" => NodeRole::Full,
            other => NodeRole::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for NodeRole {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for NodeRole {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for NodeRole {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(NodeRole::from(s.as_str()))
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct NoteAgent {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct NoteArtifact {
    pub id: String,
    pub live_version: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct NoteComment {
    /// `{ kind, id, name }`
    pub author: serde_json::Value,
    pub body: String,
    pub id: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct NotePage {
    pub id: String,
    pub title: String,
    pub url: String,
}

/// 评论时叫谁：false = 谁也不叫，`["agent:<id>", ...]` = 只叫这些（不给 / null = 按规则）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Notify {
    Bool(bool),
    List(Vec<String>),
}

impl Default for Notify {
    fn default() -> Self {
        Notify::Bool(Default::default())
    }
}

impl From<bool> for Notify {
    fn from(v: bool) -> Self {
        Notify::Bool(v)
    }
}

impl From<Vec<String>> for Notify {
    fn from(v: Vec<String>) -> Self {
        Notify::List(v)
    }
}

/// 登录页的 SSO 按钮。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct OidcInfo {
    /// 按钮上的字（`OAA_OIDC_LABEL`，默认 `SSO`）
    pub label: String,
    /// 登录页只显示 SSO（`OAA_OIDC_ONLY`）；密码登录仍可用 `/login?password=1` 进
    pub only: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Page {
    /// 访问根的一般访问（workspace / view / none）：页面列表和详情里按看的人给，别处（事件等）没有
    #[serde(skip_serializing_if = "Option::is_none")]
    pub access: Option<General>,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    pub id: String,
    /// page / database / row / artifact。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// 看的人在这个节点上的角色（viewer / editor / full）：页面列表和详情里给
    #[serde(skip_serializing_if = "Option::is_none")]
    pub my_role: Option<NodeRole>,
    /// 上级看不到、自己看得到（网页放到“共享给我”下面）：页面列表和详情里给
    #[serde(skip_serializing_if = "Option::is_none")]
    pub orphan: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    pub position: String,
    pub title: String,
    pub updated_at: i64,
    pub workspace_id: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PageList {
    /// 不含回收站里的、库里的行；按 (parent_id, position) 排
    pub pages: Vec<Page>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PasswordBody {
    /// 现在的密码
    pub current: String,
    /// 新密码
    pub new: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PatchAgent {
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub about: crate::Nullable<String>,
    /// 通知里那段话用的语言：zh / en；null = 跟工作区
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub locale: crate::Nullable<String>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub name: crate::Nullable<String>,
    /// read / write / admin
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub scope: crate::Nullable<String>,
    /// null = 不用 webhook
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub webhook: crate::Nullable<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PatchGroup {
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub about: crate::Nullable<String>,
    /// OIDC 的组名；null 清掉，不给不改
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub external: crate::Nullable<String>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub name: crate::Nullable<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PatchPage {
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub after: crate::Nullable<String>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub icon: crate::Nullable<String>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub parent_id: crate::Nullable<String>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub title: crate::Nullable<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PatchRows {
    pub ops: Vec<CellOp>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PatchThread {
    /// true = 解决，false = 重新打开
    pub resolved: bool,
}

/// 改了的格子和改完的 seq。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Patched {
    /// 真的变了的格子（值没变的不在里面）
    pub changes: Vec<CellChange>,
    pub seq: i64,
}

/// 按按钮的结果。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Pressed {
    /// 按钮设的属性里真的变了的格子
    pub changes: Vec<CellChange>,
    pub seq: i64,
    /// 按钮带评论时，发在这一行上的评论串
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
}

///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum PrincipalKind {
    /// `user`
    #[default]
    User,
    /// `agent`
    Agent,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl PrincipalKind {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            PrincipalKind::User => "user",
            PrincipalKind::Agent => "agent",
            PrincipalKind::Other(s) => s,
        }
    }
}

impl From<&str> for PrincipalKind {
    fn from(s: &str) -> Self {
        match s {
            "user" => PrincipalKind::User,
            "agent" => PrincipalKind::Agent,
            other => PrincipalKind::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for PrincipalKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for PrincipalKind {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for PrincipalKind {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(PrincipalKind::from(s.as_str()))
    }
}

/// 属性类型。
///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum PropType {
    /// `title`
    #[default]
    Title,
    /// `text`
    Text,
    /// `number`
    Number,
    /// `select`
    Select,
    /// `multi_select`
    MultiSelect,
    /// `status`
    Status,
    /// `date`
    Date,
    /// `person`
    Person,
    /// `checkbox`
    Checkbox,
    /// `url`
    Url,
    /// `email`
    Email,
    /// `phone`
    Phone,
    /// `files`
    Files,
    /// `created_time`
    CreatedTime,
    /// `updated_time`
    UpdatedTime,
    /// `created_by`
    CreatedBy,
    /// `updated_by`
    UpdatedBy,
    /// `relation`
    Relation,
    /// `rollup`
    Rollup,
    /// `formula`
    Formula,
    /// `unique_id`
    UniqueId,
    /// `button`
    Button,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl PropType {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            PropType::Title => "title",
            PropType::Text => "text",
            PropType::Number => "number",
            PropType::Select => "select",
            PropType::MultiSelect => "multi_select",
            PropType::Status => "status",
            PropType::Date => "date",
            PropType::Person => "person",
            PropType::Checkbox => "checkbox",
            PropType::Url => "url",
            PropType::Email => "email",
            PropType::Phone => "phone",
            PropType::Files => "files",
            PropType::CreatedTime => "created_time",
            PropType::UpdatedTime => "updated_time",
            PropType::CreatedBy => "created_by",
            PropType::UpdatedBy => "updated_by",
            PropType::Relation => "relation",
            PropType::Rollup => "rollup",
            PropType::Formula => "formula",
            PropType::UniqueId => "unique_id",
            PropType::Button => "button",
            PropType::Other(s) => s,
        }
    }
}

impl From<&str> for PropType {
    fn from(s: &str) -> Self {
        match s {
            "title" => PropType::Title,
            "text" => PropType::Text,
            "number" => PropType::Number,
            "select" => PropType::Select,
            "multi_select" => PropType::MultiSelect,
            "status" => PropType::Status,
            "date" => PropType::Date,
            "person" => PropType::Person,
            "checkbox" => PropType::Checkbox,
            "url" => PropType::Url,
            "email" => PropType::Email,
            "phone" => PropType::Phone,
            "files" => PropType::Files,
            "created_time" => PropType::CreatedTime,
            "updated_time" => PropType::UpdatedTime,
            "created_by" => PropType::CreatedBy,
            "updated_by" => PropType::UpdatedBy,
            "relation" => PropType::Relation,
            "rollup" => PropType::Rollup,
            "formula" => PropType::Formula,
            "unique_id" => PropType::UniqueId,
            "button" => PropType::Button,
            other => PropType::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for PropType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for PropType {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for PropType {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(PropType::from(s.as_str()))
    }
}

/// 发新版本。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PublishArtifactBody {
    /// 基于哪一版改（要是最新版，不然 409 `version_conflict`，带 `live_version`）
    pub base_version: i64,
    /// 同时换掉能力声明
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub capabilities: crate::Nullable<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<FileInput>>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub label: crate::Nullable<String>,
    /// patch（默认）：没提到的文件保留；replace：只留这次给的
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<PublishMode>,
    /// 要删的文件
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remove: Option<Vec<String>>,
    /// 类型作品：换到类型的这个大版本（要装着；类型不可用时用它换到装着的大版本）
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub type_major: crate::Nullable<i64>,
}

/// 发新版本的方式。
///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum PublishMode {
    /// `patch`
    #[default]
    Patch,
    /// `replace`
    Replace,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl PublishMode {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            PublishMode::Patch => "patch",
            PublishMode::Replace => "replace",
            PublishMode::Other(s) => s,
        }
    }
}

impl From<&str> for PublishMode {
    fn from(s: &str) -> Self {
        match s {
            "patch" => PublishMode::Patch,
            "replace" => PublishMode::Replace,
            other => PublishMode::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for PublishMode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for PublishMode {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for PublishMode {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(PublishMode::from(s.as_str()))
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PutContent {
    /// 读的时候拿到的版本：在那个版本上改，这期间别人写的不会被覆盖
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub base: crate::Nullable<String>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub doc: crate::Nullable<DocNode>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub markdown: crate::Nullable<String>,
}

/// 分享设置；不给正文就都是 false。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PutShare {
    /// 子页面也公开
    #[serde(skip_serializing_if = "Option::is_none")]
    pub include_children: Option<bool>,
    /// 允许搜索引擎收录
    #[serde(skip_serializing_if = "Option::is_none")]
    pub indexable: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PutStateBody {
    /// 要对上的修订号；0 = 必须还不存在
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub if_rev: crate::Nullable<i64>,
    /// 任意 JSON（序列化后 ≤ 256 KB）
    pub value: serde_json::Value,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PutViewsObject {
    pub views: Vec<ViewObj>,
}

/// 换掉全部视图的正文：视图的数组，或 `{ views: [...] }`。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum PutViews {
    List(Vec<ViewObj>),
    Object(PutViewsObject),
}

impl Default for PutViews {
    fn default() -> Self {
        PutViews::List(Default::default())
    }
}

impl From<Vec<ViewObj>> for PutViews {
    fn from(v: Vec<ViewObj>) -> Self {
        PutViews::List(v)
    }
}

impl From<PutViewsObject> for PutViews {
    fn from(v: PutViewsObject) -> Self {
        PutViews::Object(v)
    }
}

/// 一个分组。空值的分组 `key` 是 ""，排在最后。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct QueryGroup {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    pub count: u64,
    /// 子分组（视图有 sub_group_by 时）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub groups: Option<Vec<QueryGroup>>,
    pub ids: Vec<String>,
    pub key: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub totals: Option<serde_json::Value>,
}

/// 服务器算的查询（给 Agent、给不想加载全部数据的客户端）。给了 view_id 就从那个视图出发，别的字段覆盖它。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct QueryReq {
    /// 筛选 `{ op: "and" | "or", items: [...] }`
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub filter: crate::Nullable<serde_json::Value>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub group_by: crate::Nullable<String>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub limit: crate::Nullable<u64>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub offset: crate::Nullable<u64>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub search: crate::Nullable<String>,
    /// 排序 `[{ key, dir }]`
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub sorts: crate::Nullable<Vec<serde_json::Value>>,
    /// 每列底部的汇总：`{ 属性 key: 汇总方式 }`
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub totals: crate::Nullable<serde_json::Value>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub view_id: crate::Nullable<String>,
}

/// 查询结果。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct QueryResult {
    /// 按 group_by 分的组；没分组不给
    #[serde(skip_serializing_if = "Option::is_none")]
    pub groups: Option<Vec<QueryGroup>>,
    /// 按排序的行 id（给了 limit / offset 是那一段）
    pub ids: Vec<String>,
    /// 这一段的行，带算出来的值
    pub rows: Vec<QueryRow>,
    /// 库现在的 seq
    pub seq: i64,
    /// 符合条件的总行数
    pub total: u64,
    /// 每列底部的汇总（键是属性的 key）；没要不给
    #[serde(skip_serializing_if = "Option::is_none")]
    pub totals: Option<serde_json::Value>,
}

/// 查出来的一行：存的样子（`props`，键是属性的 key，空值不存），加上 `computed`（公式、汇总、反向关联算出来的值）。
/// 和 `DbRow` 不同：不带 `db_id`、`position`（顺序看 `ids`），时间是毫秒数。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct QueryRow {
    pub computed: serde_json::Value,
    /// 毫秒时间戳
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    pub id: String,
    pub props: serde_json::Value,
    pub seq: i64,
    /// 自动编号
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unique_id: Option<i64>,
    /// 毫秒时间戳
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_by: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ReadCount {
    /// 标了几条
    pub read: u64,
}

/// 标成已读：给 ids，或者 `all: true`。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ReadNotes {
    /// 全部
    #[serde(skip_serializing_if = "Option::is_none")]
    pub all: Option<bool>,
    /// 这些编号
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub ids: crate::Nullable<Vec<i64>>,
}

/// 关联：指向哪个库；`mirror_of` 有值时是双向关联的反向那一半。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct RelationConf {
    pub db_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mirror_of: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Reply {
    /// Markdown
    pub body: String,
    /// 同 NewThread.notify
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub notify: crate::Nullable<Notify>,
}

/// 一起处理。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ResolveAll {
    pub action: SuggestAction,
    /// 只处理这个人或 agent（编号）提的；不给是全部
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub author: crate::Nullable<String>,
}

/// 处理了哪些建议。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Resolved {
    pub action: SuggestAction,
    /// 处理了的建议编号（没有要处理的是空的）
    pub ids: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct RestoreArtifactBody {
    /// 给了就要是最新版（不然 409）
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub base_version: crate::Nullable<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Restored {
    /// 恢复后新存的一版（kind = restore）
    pub version: VersionMeta,
}

/// 放回来的那个页面，加上 `restored`（连同放回来的所有页面 id）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct RestoredPage {
    /// 访问根的一般访问（workspace / view / none）：页面列表和详情里按看的人给，别处（事件等）没有
    #[serde(skip_serializing_if = "Option::is_none")]
    pub access: Option<General>,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    pub id: String,
    /// page / database / row / artifact。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// 看的人在这个节点上的角色（viewer / editor / full）：页面列表和详情里给
    #[serde(skip_serializing_if = "Option::is_none")]
    pub my_role: Option<NodeRole>,
    /// 上级看不到、自己看得到（网页放到“共享给我”下面）：页面列表和详情里给
    #[serde(skip_serializing_if = "Option::is_none")]
    pub orphan: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    pub position: String,
    pub title: String,
    pub updated_at: i64,
    pub workspace_id: String,
    /// 放回来的所有页面（这个和一起删的子页面）
    pub restored: Vec<String>,
}

///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum Role {
    /// `viewer`
    #[default]
    Viewer,
    /// `editor`
    Editor,
    /// `admin`
    Admin,
    /// `owner`
    Owner,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl Role {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            Role::Viewer => "viewer",
            Role::Editor => "editor",
            Role::Admin => "admin",
            Role::Owner => "owner",
            Role::Other(s) => s,
        }
    }
}

impl From<&str> for Role {
    fn from(s: &str) -> Self {
        match s {
            "viewer" => Role::Viewer,
            "editor" => Role::Editor,
            "admin" => Role::Admin,
            "owner" => Role::Owner,
            other => Role::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for Role {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for Role {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for Role {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(Role::from(s.as_str()))
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct RoleBody {
    /// viewer / editor / admin / owner
    pub role: String,
}

/// 汇总：沿关联属性 `relation` 取对方库的属性 `prop`，按 `fn` 归总。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct RollupConf {
    pub r#fn: String,
    pub prop: String,
    pub relation: String,
}

/// 一页行。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct RowList {
    /// 还有下一页时给下一页的游标
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    pub rows: Vec<RowView>,
}

/// 一行（给页面、agent 的样子）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct RowView {
    pub collection: String,
    pub created_at: i64,
    /// 建这行的人（公开访客看到的是 null）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<AuthorRef>,
    /// 这一行的数据（JSON 对象）
    pub data: serde_json::Value,
    pub id: String,
    /// 修订号：新建是 1，每次写 +1
    pub rev: i64,
    pub updated_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_by: Option<AuthorRef>,
}

/// 增量（GET /databases/{id}/rows）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct RowsDelta {
    pub deleted: Vec<String>,
    pub rows: Vec<DbRow>,
    pub seq: i64,
}

/// 一条对话。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SampleMessage {
    pub content: String,
    /// `user` 或 `assistant`
    pub role: String,
}

/// 改 sample：只改给了的项；给 null 或空字符串是清掉这一项（回到服务器的）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SamplePatch {
    /// 只能写；读的时候只给 `api_key_set`
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub api_key: crate::Nullable<String>,
    /// OpenAI 兼容接口的地址，如 `https://api.openai.com/v1`
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub base_url: crate::Nullable<String>,
    /// false = 这个工作区不用 sample
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub enabled: crate::Nullable<bool>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub model: crate::Nullable<String>,
    /// 每人每分钟几次：数字或 `"30/min"`
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub rate: crate::Nullable<serde_json::Value>,
}

/// 页面的请求：`prompt` 和 `messages` 至少给一个（都给时 prompt 接在最后当一条 user 消息）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SampleRequest {
    /// 图片（data URL，合计 ≤ 4 MB），跟在最后一条 user 消息里
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub images: crate::Nullable<Vec<String>>,
    /// 最多写多少 token（不能超过服务器配置的）
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub max_tokens: crate::Nullable<u32>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub messages: crate::Nullable<Vec<SampleMessage>>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub prompt: crate::Nullable<String>,
    /// true：用 SSE 逐段返回
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stream: Option<bool>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub system: crate::Nullable<String>,
}

/// 接口里的 sample：实际生效的配置，key 只说有没有。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SampleView {
    /// 有没有 key（key 本身读不出来）
    pub api_key_set: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    /// 页面现在能不能用 sample
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// 工作区自己设了哪几项（`enabled`、`base_url`、`model`、`api_key`、`rate`）；空 = 全用服务器的
    pub overridden: Vec<String>,
    /// 每人每分钟几次，如 `30/min`
    pub rate: String,
}

/// 模型写的全文。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Sampled {
    pub text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SaveBody {
    /// 这一版的名字
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub label: crate::Nullable<String>,
}

/// 改完的表结构。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SchemaChanged {
    /// 动了哪些属性（`{ op, key, name, … }`）
    pub changes: Vec<serde_json::Value>,
    /// 新的表结构
    pub schema: DbSchema,
    /// 这次改动的 seq（历史里撤销用；什么也没变时是现在的 seq）
    pub seq: i64,
    /// 改了但有问题的地方（比如公式有错）；没有就不给
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warnings: Option<Vec<String>>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SchemaOps {
    /// 依次做的改动：`{ op: "add" | "update" | "delete" | "move" | …, … }`，见 docs/phase4-contract.md
    pub ops: Vec<serde_json::Value>,
}

/// 撤销后的表结构和视图。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SchemaUndone {
    pub schema: DbSchema,
    pub seq: i64,
    pub views: Vec<DbView>,
}

///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum Scope {
    /// `read`
    #[default]
    Read,
    /// `write`
    Write,
    /// `admin`
    Admin,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl Scope {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            Scope::Read => "read",
            Scope::Write => "write",
            Scope::Admin => "admin",
            Scope::Other(s) => s,
        }
    }
}

impl From<&str> for Scope {
    fn from(s: &str) -> Self {
        match s {
            "read" => Scope::Read,
            "write" => Scope::Write,
            "admin" => Scope::Admin,
            other => Scope::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for Scope {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for Scope {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for Scope {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(Scope::from(s.as_str()))
    }
}

/// 一条搜索结果（GET /workspaces/{ws}/search）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SearchResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub block_id: Option<String>,
    /// 这个页面命中了几处（标题、正文的段）
    pub blocks: u64,
    /// 行所在的库
    #[serde(skip_serializing_if = "Option::is_none")]
    pub db_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// page / database / row / artifact
    pub kind: String,
    pub page_id: String,
    pub score: f64,
    pub snippet: String,
    pub title: String,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SearchResults {
    pub results: Vec<SearchResult>,
}

/// 选项。status 的有 `group`：todo / doing / done。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SelectOption {
    pub color: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    pub id: String,
    pub name: String,
}

/// 改完后库的 seq。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Seq {
    pub seq: i64,
}

/// 改设置：只改给了的项。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SettingsPatch {
    /// 作品页面能加载脚本、样式、字体的来源；null = 用服务器的默认，`[]` = 都不许
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub content_csp_sources: crate::Nullable<Vec<String>>,
    /// null = 全部回到服务器的配置
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub sample: crate::Nullable<SamplePatch>,
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub types_install: crate::Nullable<TypesInstall>,
}

/// 页面的公开分享链接。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ShareView {
    pub created_at: i64,
    /// 子页面也公开
    pub include_children: bool,
    /// 允许搜索引擎收录
    pub indexable: bool,
    pub token: String,
    /// 公开的网址（`/s/<token>`）
    pub url: String,
}

/// 签名地址的请求。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SignFileUrls {
    /// 要签的：文件地址 `/api/v1/files/<id>[/<文件名>]`、转存图片的地址 `/api/v1/media/<hash>`（根相对的或者带域名的，可以带 `?w=`），
    /// 或者只给文件 id。最多 500 个
    pub urls: Vec<String>,
}

/// 签好的地址。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SignedFileUrls {
    /// 签名什么时候过期（毫秒时间戳）。有效期是 `OAA_SIGNED_URL_TTL`（默认 24 小时），往后凑整到一个刻度（最多一小时）
    pub expires_at: i64,
    /// 和请求的 `urls` 一一对应：原来的地址加上 `exp`、`sig`（只给 id 的是 `/api/v1/files/<id>?exp=…&sig=…`）；
    /// 不是本站的文件、不存在、调用者看不到的是 null
    pub urls: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SignupBody {
    pub email: String,
    /// 邀请的 token（OAA_SIGNUP=invite 时必须有），注册完直接加入那个工作区
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub invite: crate::Nullable<String>,
    /// 显示的名字；不给就用邮箱 @ 前面那段
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub password: String,
}

/// 注册方式。
///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum SignupMode {
    /// `invite`
    #[default]
    Invite,
    /// `open`
    Open,
    /// `off`
    Off,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl SignupMode {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            SignupMode::Invite => "invite",
            SignupMode::Open => "open",
            SignupMode::Off => "off",
            SignupMode::Other(s) => s,
        }
    }
}

impl From<&str> for SignupMode {
    fn from(s: &str) -> Self {
        match s {
            "invite" => SignupMode::Invite,
            "open" => SignupMode::Open,
            "off" => SignupMode::Off,
            other => SignupMode::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for SignupMode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for SignupMode {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for SignupMode {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(SignupMode::from(s.as_str()))
    }
}

/// 共享状态里的一条。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct StateEntry {
    /// 建这个键的人（删掉再建算新建；写入规则 `own` 按它判断；公开链接里是 null）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<AuthorRef>,
    pub key: String,
    /// 这个键的修订号，从 1 起，每次写 +1
    pub rev: i64,
    pub updated_at: i64,
    /// 最后写的人（公开链接里是 null）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_by: Option<AuthorRef>,
    /// 任意 JSON
    pub value: serde_json::Value,
}

/// 接受还是拒绝。
///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum SuggestAction {
    /// `accept`
    #[default]
    Accept,
    /// `reject`
    Reject,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl SuggestAction {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            SuggestAction::Accept => "accept",
            SuggestAction::Reject => "reject",
            SuggestAction::Other(s) => s,
        }
    }
}

impl From<&str> for SuggestAction {
    fn from(s: &str) -> Self {
        match s {
            "accept" => SuggestAction::Accept,
            "reject" => SuggestAction::Reject,
            other => SuggestAction::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for SuggestAction {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for SuggestAction {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for SuggestAction {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(SuggestAction::from(s.as_str()))
    }
}

/// 一组建议（同一次改动）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SuggestionView {
    /// 提建议的人或 agent：`{ id, name, kind }`
    pub author: AuthorRef,
    /// 涉及的顶层块编号
    pub blocks: Vec<String>,
    /// 毫秒时间戳
    pub created_at: i64,
    /// 删除的字（同上）
    pub deleted: String,
    /// 建议编号（`s` 开头）
    pub id: String,
    /// 插入的字（最多 200 字；不连着的几处用“ … ”隔开）
    pub inserted: String,
}

/// 一处替换：`old_text` 在当时的文件里要恰好出现一次。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TextEdit {
    pub new_text: String,
    pub old_text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ThreadList {
    pub threads: Vec<ThreadView>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ThreadView {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anchor: Option<Anchor>,
    pub comments: Vec<CommentView>,
    pub created_at: i64,
    pub created_by: AuthorRef,
    pub id: String,
    pub page_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolved_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolved_by: Option<AuthorRef>,
}

/// 内容票据。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Ticket {
    /// 宿主桥认运行时用的通道号
    pub channel: String,
    /// 过期时间（unix 秒）
    pub expires_at: i64,
    /// `index.html` 的完整地址（`{内容域名}/c/{票据}/index.html`）
    pub url: String,
    pub version: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TrashItem {
    pub deleted_at: i64,
    /// 谁删的；没记是 null
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted_by: Option<AuthorRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    pub id: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    /// 原来在哪个页面下（行是所在的库）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_title: Option<String>,
    pub title: String,
}

/// 回收站里的页面、库、行（只列单独删的，新删的在前）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TrashList {
    pub items: Vec<TrashItem>,
    /// 还有下一页时给
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}

/// type.json 的 `content`：作品自己的内容放在哪里。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TypeContent {
    /// 主内容文件（作品里的完整路径，在 root 下），建作品时必须有
    pub index: String,
    /// 作品自己的文件只能放在这个目录下（以 `/` 结尾，默认 `content/`）
    pub root: String,
    /// 类型包里主内容文件的 JSON Schema（有的话发布时服务器校验）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub schema: Option<String>,
    /// 类型包里的模板目录（以 `/` 结尾，默认 `template/`）：新建作品时复制进作品
    pub template: String,
}

/// 类型的详情。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TypeDetail {
    /// 内置类型（随服务器带的，不能卸载）
    pub builtin: bool,
    pub description: I18nText,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed_at: Option<i64>,
    /// 装最新版的人（内置、原生类型是 null）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed_by: Option<AuthorRef>,
    pub name: I18nText,
    /// 原生类型（文档、数据库）：新建走它们自己的接口
    pub native: bool,
    /// 最新版本（原生类型是 null）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// 装着的所有版本（新的在前；内置类型只有一个，原生类型是空的）
    pub versions: Vec<String>,
    /// 类型的文件
    pub files: Vec<ArtifactFile>,
    /// 主内容文件的 JSON Schema（有的话）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub schema: Option<serde_json::Value>,
    /// SKILL.md 原文（给 agent 看的写作说明）
    pub skill: String,
    /// 这个版本的 type.json（校验、补全过的；原生类型是 null）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub r#type: Option<TypeMeta>,
}

/// 工作区能用的类型。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TypeList {
    /// 调用者能不能装、卸类型（管理员；工作区设置 `types_install` 是 `editors` 时编辑者也能；agent 不能）
    pub can_install: bool,
    /// 内置 + 工作区装的 + 原生（文档、数据库），按英文名排
    pub types: Vec<TypeSummary>,
}

/// 校验、补全过的 type.json。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TypeMeta {
    /// 类型的页面要用的能力（从类型建的作品自动带上）
    pub capabilities: serde_json::Value,
    pub content: TypeContent,
    pub description: I18nText,
    /// 页面入口（类型包里的 HTML，默认 index.html）
    pub entry: String,
    /// 图标（一个词，如 kanban，或一个 emoji）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// `[a-z0-9-]{2,40}`
    pub id: String,
    pub name: I18nText,
    /// 运行时大版本，现在只有 "1"
    pub runtime: String,
    /// semver
    pub version: String,
}

/// 卸掉的版本。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TypeRemoved {
    pub removed: Vec<String>,
}

/// 类型列表里的一项。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TypeSummary {
    /// 内置类型（随服务器带的，不能卸载）
    pub builtin: bool,
    pub description: I18nText,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed_at: Option<i64>,
    /// 装最新版的人（内置、原生类型是 null）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed_by: Option<AuthorRef>,
    pub name: I18nText,
    /// 原生类型（文档、数据库）：新建走它们自己的接口
    pub native: bool,
    /// 最新版本（原生类型是 null）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// 装着的所有版本（新的在前；内置类型只有一个，原生类型是空的）
    pub versions: Vec<String>,
}

/// 谁能装、卸类型。
///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum TypesInstall {
    /// `admins`
    #[default]
    Admins,
    /// `editors`
    Editors,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl TypesInstall {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            TypesInstall::Admins => "admins",
            TypesInstall::Editors => "editors",
            TypesInstall::Other(s) => s,
        }
    }
}

impl From<&str> for TypesInstall {
    fn from(s: &str) -> Self {
        match s {
            "admins" => TypesInstall::Admins,
            "editors" => TypesInstall::Editors,
            other => TypesInstall::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for TypesInstall {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for TypesInstall {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for TypesInstall {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(TypesInstall::from(s.as_str()))
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Undo {
    /// 要撤销的那次表结构改动
    pub seq: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct UndoBody {
    /// 要撤销的那次改动（历史里的 seq）
    pub seq: i64,
}

/// 链接卡片。除了 kind / provider / source / url 都可能缺；按 kind 还有别的字段
/// （canonical_url、description、site_name、favicon、author、thumbnail、media、published_at、embed；
/// 上传的文件有 name、mime、size、width、height、blurhash、duration_ms；本站的库有 db_id、view_id、icon、views）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct UnfurlCard {
    /// video / post / repo / issue / pull_request / article / image / file / bookmark / database
    pub kind: String,
    /// youtube / x / github / bilibili / wechat / generic；上传的文件是 upload，本站的库是 oad
    pub provider: String,
    /// api / syndication / oembed / html / url_only
    pub source: String,
    /// 过期了先给旧的，后台在刷新
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stale: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub url: String,
}

/// multipart 上传的表单。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct UploadForm {
    /// 文件（文件名取这个字段的 filename）
    pub file: String,
}

/// 上传接口的返回。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Uploaded {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blurhash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<i64>,
    pub id: String,
    pub mime: String,
    pub name: String,
    pub size: i64,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<i64>,
}

/// 一版里改过的人。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct VersionAuthor {
    pub id: String,
    pub kind: PrincipalKind,
    pub name: String,
}

/// 某一版的内容。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct VersionContent {
    pub doc: DocNode,
    pub markdown: String,
    pub version: VersionMeta,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct VersionDiff {
    /// 按块的增删改，按新的顺序
    pub blocks: Vec<BlockDiff>,
    pub from: i64,
    pub to: DiffTo,
}

/// 版本列表，新的在前。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct VersionList {
    /// 还有下一页时给，带上它再取
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
    pub versions: Vec<VersionMeta>,
}

/// 历史版本（不含快照）。kind：auto（停下来 / 改得多了自动存）、agent（Agent 的一次写入）、restore（恢复）、manual（手动存，带名字）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct VersionMeta {
    pub authors: Vec<VersionAuthor>,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    pub id: i64,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub page_id: String,
}

/// 作品的一个版本。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct VersionView {
    /// 发布的人或 agent
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<AuthorRef>,
    pub created_at: i64,
    pub file_count: u64,
    /// 文件清单（按路径排；版本列表里不带）。类型作品只有作品自己的文件（都在类型的 content.root 下）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<ArtifactFile>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub seq: i64,
    /// 所有文件合计（字节）
    pub size: i64,
    /// 类型作品：发布这一版时用的类型版本（只用来显示）；自由作品是 null
    #[serde(skip_serializing_if = "Option::is_none")]
    pub type_version: Option<String>,
}

/// 一个视图（DbView 的样子；id 不给或重复时分配新的，type 不给是 table，name 不给是“视图”）。
pub type ViewObj = serde_json::Value;

/// 视图类型。
///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum ViewType {
    /// `table`
    #[default]
    Table,
    /// `board`
    Board,
    /// `calendar`
    Calendar,
    /// `gallery`
    Gallery,
    /// `list`
    List,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl ViewType {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            ViewType::Table => "table",
            ViewType::Board => "board",
            ViewType::Calendar => "calendar",
            ViewType::Gallery => "gallery",
            ViewType::List => "list",
            ViewType::Other(s) => s,
        }
    }
}

impl From<&str> for ViewType {
    fn from(s: &str) -> Self {
        match s {
            "table" => ViewType::Table,
            "board" => ViewType::Board,
            "calendar" => ViewType::Calendar,
            "gallery" => ViewType::Gallery,
            "list" => ViewType::List,
            other => ViewType::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for ViewType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for ViewType {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for ViewType {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(ViewType::from(s.as_str()))
    }
}

/// 库的全部视图。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Views {
    pub views: Vec<DbView>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Workspace {
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct WriteRowBody {
    /// PATCH：要改的字段（浅合并，值为 null 删掉这个字段）；PUT：整行的数据
    pub data: serde_json::Value,
    /// 要对上的修订号（PUT 时 0 = 必须是新建）
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub if_rev: crate::Nullable<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct WsPatch {
    /// 图标（emoji 或图片地址）；null = 去掉
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub icon: crate::Nullable<String>,
    /// 新名字
    #[serde(skip_serializing_if = "crate::Nullable::is_omitted")]
    pub name: crate::Nullable<String>,
}

/// 工作区的设置。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct WsSettingsBody {
    /// 服务器的默认（`OAA_CONTENT_CSP_SOURCES`）
    pub content_csp_default: Vec<String>,
    /// 作品页面能加载脚本、样式、字体的来源；null = 用服务器的默认（`content_csp_default`）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content_csp_sources: Option<Vec<String>>,
    /// `sample` 能力用的模型：实际生效的配置（没设的项用服务器的 `OAA_LLM_*`）；key 读不出来，只给 `api_key_set`
    pub sample: SampleView,
    /// 谁能装、卸类型
    pub types_install: TypesInstall,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactDbEventBy {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactDbEvent {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub by: Option<ArtifactDbEventBy>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub collection: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rev: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row: Option<RowView>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactStateEventBy {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactStateEventCreatedBy {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactStateEvent {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub by: Option<ArtifactStateEventBy>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<ArtifactStateEventCreatedBy>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rev: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<serde_json::Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactVersionEventAuthor {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtifactVersionEvent {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<ArtifactVersionEventAuthor>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seq: Option<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CommentCreatedEvent {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread: Option<ThreadView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DbChangedEvent {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub db_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seq: Option<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DbSchemaEvent {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub db_id: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PagePurgedEvent {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
}

///
/// 服务器以后加了新的值时是 `Other`。
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum PageSuggestionsEventAction {
    /// `accept`
    #[default]
    Accept,
    /// `reject`
    Reject,
    /// 这个版本的 SDK 还不认识的值
    Other(String),
}

impl PageSuggestionsEventAction {
    /// 线上的写法
    pub fn as_str(&self) -> &str {
        match self {
            PageSuggestionsEventAction::Accept => "accept",
            PageSuggestionsEventAction::Reject => "reject",
            PageSuggestionsEventAction::Other(s) => s,
        }
    }
}

impl From<&str> for PageSuggestionsEventAction {
    fn from(s: &str) -> Self {
        match s {
            "accept" => PageSuggestionsEventAction::Accept,
            "reject" => PageSuggestionsEventAction::Reject,
            other => PageSuggestionsEventAction::Other(other.to_string()),
        }
    }
}

impl std::fmt::Display for PageSuggestionsEventAction {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Serialize for PageSuggestionsEventAction {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for PageSuggestionsEventAction {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(PageSuggestionsEventAction::from(s.as_str()))
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PageSuggestionsEventBy {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PageSuggestionsEvent {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<PageSuggestionsEventAction>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub by: Option<PageSuggestionsEventBy>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ids: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_id: Option<String>,
}

/// 工作区事件流（`client.workspaces().events(ws)`）里一条事件的数据，按事件名解析好。
///
/// 不认识的事件名、或者数据和模型对不上时是 `Other`（原始 JSON）。
#[derive(Clone, Debug, PartialEq)]
#[non_exhaustive]
pub enum WorkspaceEvent {
    /// `artifact.db`：SSE：作品 db 的一行变了（新建、改、删）。按集合的读规则过滤：own 只发给行的主人和对作品有编辑权限的人，editors 只发给有编辑权限的人，none 和没声明的集合只发给 agent。删掉时 deleted 为 true；没删且数据序列化后不超过 8 KB 时带整行 row
    ArtifactDb(ArtifactDbEvent),
    /// `artifact.state`：SSE：作品的共享状态改了；写入时带 created_by（建这个键的人），value 序列化后不超过 8 KB 才带，删掉时 deleted 为 true
    ArtifactState(ArtifactStateEvent),
    /// `artifact.version`：SSE：作品发了新版本（发布、改、恢复）
    ArtifactVersion(ArtifactVersionEvent),
    /// `comment.created`：SSE：新评论
    CommentCreated(CommentCreatedEvent),
    /// `comment.deleted`：SSE：评论删了
    CommentDeleted(serde_json::Value),
    /// `comment.updated`：SSE：评论改了
    CommentUpdated(serde_json::Value),
    /// `db.changed`：SSE：库的行变了，拉 rows?since=
    DbChanged(DbChangedEvent),
    /// `db.schema`：SSE：库的表结构或视图变了
    DbSchema(DbSchemaEvent),
    /// `notification`：SSE：给本人的通知（收件箱）
    Notification(serde_json::Value),
    /// `page.created`：SSE（GET /workspaces/{ws}/events）：新建 / 从回收站放回的页面
    PageCreated(Page),
    /// `page.deleted`：SSE：页面进了回收站（行不发）
    PageDeleted(Page),
    /// `page.moved`：SSE：页面挪了位置
    PageMoved(Page),
    /// `page.purged`：SSE：页面彻底删了
    PagePurged(PagePurgedEvent),
    /// `page.suggestions`：SSE：页面的修订建议被接受或拒绝了（ids 是处理了的建议编号，action 是 accept / reject）
    PageSuggestions(PageSuggestionsEvent),
    /// `page.updated`：SSE：页面改了标题、图标（行的标题改了也有，kind = row）
    PageUpdated(Page),
    /// `resync`：SSE：落下了事件，重新拉列表
    Resync(serde_json::Value),
    /// `thread.updated`：SSE：评论串解决 / 重新打开
    ThreadUpdated(serde_json::Value),
    /// `workspace.updated`：SSE：工作区改了名字、图标
    WorkspaceUpdated(Workspace),
    /// 别的事件（原始 JSON）
    Other(serde_json::Value),
}

impl WorkspaceEvent {
    /// 按事件名解析 `data`。
    pub fn parse(name: &str, data: serde_json::Value) -> WorkspaceEvent {
        fn conv<T: serde::de::DeserializeOwned>(v: &serde_json::Value) -> Option<T> {
            T::deserialize(v).ok()
        }
        let parsed = match name {
            "artifact.db" => conv(&data).map(WorkspaceEvent::ArtifactDb),
            "artifact.state" => conv(&data).map(WorkspaceEvent::ArtifactState),
            "artifact.version" => conv(&data).map(WorkspaceEvent::ArtifactVersion),
            "comment.created" => conv(&data).map(WorkspaceEvent::CommentCreated),
            "comment.deleted" => conv(&data).map(WorkspaceEvent::CommentDeleted),
            "comment.updated" => conv(&data).map(WorkspaceEvent::CommentUpdated),
            "db.changed" => conv(&data).map(WorkspaceEvent::DbChanged),
            "db.schema" => conv(&data).map(WorkspaceEvent::DbSchema),
            "notification" => conv(&data).map(WorkspaceEvent::Notification),
            "page.created" => conv(&data).map(WorkspaceEvent::PageCreated),
            "page.deleted" => conv(&data).map(WorkspaceEvent::PageDeleted),
            "page.moved" => conv(&data).map(WorkspaceEvent::PageMoved),
            "page.purged" => conv(&data).map(WorkspaceEvent::PagePurged),
            "page.suggestions" => conv(&data).map(WorkspaceEvent::PageSuggestions),
            "page.updated" => conv(&data).map(WorkspaceEvent::PageUpdated),
            "resync" => conv(&data).map(WorkspaceEvent::Resync),
            "thread.updated" => conv(&data).map(WorkspaceEvent::ThreadUpdated),
            "workspace.updated" => conv(&data).map(WorkspaceEvent::WorkspaceUpdated),
            _ => None,
        };
        parsed.unwrap_or(WorkspaceEvent::Other(data))
    }
}
