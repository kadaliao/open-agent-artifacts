//! 领域对象。时间都是毫秒时间戳（UTC）。
use serde::{Deserialize, Serialize};

#[derive(
    Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, utoipa::ToSchema,
)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Viewer,
    Editor,
    /// 管成员、邀请、工作区设置（不能动所有者）
    Admin,
    Owner,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::Viewer => "viewer",
            Role::Editor => "editor",
            Role::Admin => "admin",
            Role::Owner => "owner",
        }
    }
    pub fn parse(s: &str) -> Option<Role> {
        match s {
            "viewer" => Some(Role::Viewer),
            "editor" => Some(Role::Editor),
            "admin" => Some(Role::Admin),
            "owner" => Some(Role::Owner),
            _ => None,
        }
    }
    pub fn can_write(self) -> bool {
        self >= Role::Editor
    }
    /// 能管成员、邀请、工作区设置。
    pub fn can_manage(self) -> bool {
        self >= Role::Admin
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum PrincipalKind {
    User,
    Agent,
}

impl PrincipalKind {
    pub fn as_str(self) -> &'static str {
        match self {
            PrincipalKind::User => "user",
            PrincipalKind::Agent => "agent",
        }
    }
    pub fn parse(s: &str) -> PrincipalKind {
        if s == "agent" {
            PrincipalKind::Agent
        } else {
            PrincipalKind::User
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct User {
    pub id: String,
    pub name: String,
    pub email: Option<String>,
    pub kind: PrincipalKind,
    pub created_at: i64,
}

/// 发起请求的是谁。
#[derive(Clone, Debug, PartialEq)]
pub struct Principal {
    pub user_id: String,
    pub name: String,
    pub kind: PrincipalKind,
}

impl From<&User> for Principal {
    fn from(u: &User) -> Self {
        Principal {
            user_id: u.id.clone(),
            name: u.name.clone(),
            kind: u.kind,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    #[serde(default)]
    pub icon: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct Page {
    pub id: String,
    pub workspace_id: String,
    pub parent_id: Option<String>,
    pub position: String,
    pub title: String,
    pub icon: Option<String>,
    pub created_by: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<i64>,
    /// page / database / row / artifact。
    #[serde(default = "page_kind")]
    pub kind: String,
    /// 访问根的一般访问（workspace / view / none）：页面列表和详情里按看的人给，别处（事件等）没有
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access: Option<crate::access::General>,
    /// 看的人在这个节点上的角色（viewer / editor / full）：页面列表和详情里给
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub my_role: Option<crate::access::NodeRole>,
    /// 上级看不到、自己看得到（网页放到“共享给我”下面）：页面列表和详情里给
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orphan: Option<bool>,
}

fn page_kind() -> String {
    "page".into()
}

/// 放在同级的哪里。
#[derive(Clone, Debug, PartialEq)]
pub enum Placement {
    First,
    Last,
    After(String),
}

pub struct NewPage {
    pub workspace_id: String,
    pub parent_id: Option<String>,
    pub place: Placement,
    pub title: String,
    pub icon: Option<String>,
    pub created_by: Option<String>,
    /// 正文的初始状态（Yrs v1），存成第一份快照。
    pub initial_state: Vec<u8>,
    /// page / database / row / artifact。
    pub kind: String,
}

pub struct NewUser {
    pub name: String,
    pub email: Option<String>,
    pub password_hash: Option<String>,
    pub external_id: Option<String>,
    pub kind: PrincipalKind,
}

/// 存着的正文：最近一次快照 + 之后的增量。
#[derive(Default)]
pub struct DocLog {
    pub snapshot: Option<Vec<u8>>,
    pub updates: Vec<Vec<u8>>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    Read,
    Write,
    Admin,
}

impl Scope {
    pub fn as_str(self) -> &'static str {
        match self {
            Scope::Read => "read",
            Scope::Write => "write",
            Scope::Admin => "admin",
        }
    }
    pub fn parse(s: &str) -> Option<Scope> {
        match s {
            "read" => Some(Scope::Read),
            "write" => Some(Scope::Write),
            "admin" => Some(Scope::Admin),
            _ => None,
        }
    }
    /// 在工作区成员表里对应的角色。
    pub fn role(self) -> Role {
        match self {
            Scope::Read => Role::Viewer,
            Scope::Write | Scope::Admin => Role::Editor,
        }
    }
    pub fn can_write(self) -> bool {
        self != Scope::Read
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct Agent {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub about: String,
    pub scope: Scope,
    pub webhook: Option<String>,
    #[serde(skip)]
    pub webhook_secret: String,
    pub created_by: Option<String>,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
    pub revoked_at: Option<i64>,
}

impl Agent {
    pub fn active(&self) -> bool {
        self.revoked_at.is_none()
    }
}

/// 一串评论。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct Thread {
    pub id: String,
    pub page_id: String,
    pub block_id: Option<String>,
    pub anchor_start: Option<String>,
    pub anchor_end: Option<String>,
    pub quote: Option<String>,
    pub created_by: String,
    pub created_at: i64,
    pub resolved_at: Option<i64>,
    pub resolved_by: Option<String>,
    /// 锚点的扩展数据（作品上的评论用），JSON 原文。
    #[serde(default)]
    pub anchor_data: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct Comment {
    pub id: String,
    pub thread_id: String,
    pub author_kind: PrincipalKind,
    pub author_id: String,
    pub body: String,
    pub created_at: i64,
    pub edited_at: Option<i64>,
    pub deleted_at: Option<i64>,
}

/// 存着的一条通知（Agent 的或人的）。`data` 是 JSON。
#[derive(Clone, Debug, PartialEq)]
pub struct NotificationRow {
    pub id: i64,
    pub workspace_id: String,
    /// Agent 编号或用户编号。
    pub owner_id: String,
    pub kind: String,
    pub data: serde_json::Value,
    pub created_at: i64,
    pub delivered_at: Option<i64>,
    /// Agent 的：处理完的时间；人的：已读的时间。
    pub done_at: Option<i64>,
    pub attempts: i64,
    pub error: Option<String>,
}

/// 读哪些 Agent 通知。
#[derive(Clone, Debug)]
pub enum NoteScope {
    /// 这个 Agent 自己的。
    Agent(String),
    /// 工作区里所有 Agent 的（admin）。
    Workspace(String),
}

pub struct NewAgent {
    pub workspace_id: String,
    pub name: String,
    pub about: String,
    pub scope: Scope,
    pub webhook: Option<String>,
    pub webhook_secret: String,
    pub token_hash: String,
    pub created_by: Option<String>,
}

#[derive(Default, Debug)]
pub struct AgentPatch {
    pub name: Option<String>,
    pub about: Option<String>,
    pub scope: Option<Scope>,
    pub webhook: Option<Option<String>>,
    /// 语言（zh / en；None 不改，Some(None) 清掉）
    pub locale: Option<Option<String>>,
}

pub struct NewNotification {
    pub workspace_id: String,
    /// Agent 编号或用户编号。
    pub owner_id: String,
    pub kind: String,
    pub data: serde_json::Value,
    /// 要投 webhook 时第一次投的时间。
    pub next_attempt_at: Option<i64>,
}

/// 一条链接解析缓存。
#[derive(Clone, Debug, PartialEq)]
pub struct UnfurlRow {
    pub url_key: String,
    pub data: Option<serde_json::Value>,
    pub ok: bool,
    pub fetched_at: i64,
    pub expires_at: i64,
    pub error: Option<String>,
    pub failures: i64,
}

/// 存下来的一份内容的信息。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct BlobInfo {
    pub hash: String,
    pub size: i64,
    pub mime: String,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub blurhash: Option<String>,
    pub duration_ms: Option<i64>,
}

/// 上传的文件。
#[derive(Clone, Debug, PartialEq)]
pub struct FileRow {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub created_by: Option<String>,
    pub created_at: i64,
    pub blob: BlobInfo,
    /// 归属节点（M5 安全修复）：能看到它的人能读这个文件。None = 还没有归属，只有上传者和管理员能读
    pub home_id: Option<String>,
}

/// 一个数据库的表结构、视图和版本号。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct DbMeta {
    pub db_id: String,
    pub schema: serde_json::Value,
    pub views: serde_json::Value,
    pub seq: i64,
}

/// 库里的一行。`props` 是存的样子（键是属性的 key），标题也在里面（和行页面的标题同步）。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct DbRow {
    pub id: String,
    pub db_id: String,
    pub seq: i64,
    pub position: String,
    pub props: serde_json::Map<String, serde_json::Value>,
    pub unique_id: i64,
    pub created_at: i64,
    pub created_by: Option<String>,
    pub updated_at: i64,
    pub updated_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<i64>,
}

/// 新的一行。
pub struct NewRow {
    pub props: serde_json::Map<String, serde_json::Value>,
    /// 排在这一行后面（不给就放最后）。
    pub after: Option<String>,
    pub title: String,
    /// 行页面正文的初始状态。
    pub initial_state: Vec<u8>,
}

/// 改一行的几格：值为 null 的清掉。给了 `after` 是挪位置（排在那一行后面，null 是最前面）。
#[derive(Deserialize, Clone, Debug, Default, utoipa::ToSchema)]
pub struct CellOp {
    pub row_id: String,
    #[serde(default)]
    pub set: serde_json::Map<String, serde_json::Value>,
    #[serde(default, deserialize_with = "some_or_null")]
    pub after: Option<Option<String>>,
}

/// 区分“没给”（None）和“给了 null”（Some(None)）。
fn some_or_null<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(d).map(Some)
}

/// 一格的改动。
#[derive(Serialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct CellChange {
    pub row_id: String,
    pub prop: String,
    pub old: Option<serde_json::Value>,
    pub new: Option<serde_json::Value>,
}

/// 一次表结构改动的记录。
#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct SchemaOpRow {
    pub seq: i64,
    pub op: String,
    pub before: serde_json::Value,
    pub after: serde_json::Value,
    pub by: Option<String>,
    pub at: i64,
}

/// 改表结构时顺带改的一格。`only_if` 给了的话，只有现在的值等于它才改（撤销时不盖掉之后别人写的）。
#[derive(Clone, Debug)]
pub struct CellSet {
    pub row_id: String,
    pub key: String,
    pub value: Option<serde_json::Value>,
    pub only_if: Option<Option<serde_json::Value>>,
}

/// 一次表结构改动：新表结构、新视图（不改就 None）、记进历史的 (op, before, after)、顺带改的格子。
pub struct SchemaWrite {
    pub schema: serde_json::Value,
    pub views: Option<serde_json::Value>,
    pub op: String,
    pub before: serde_json::Value,
    pub after: serde_json::Value,
    pub cells: Vec<CellSet>,
}

/// 一版里改过的人。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, utoipa::ToSchema)]
pub struct VersionAuthor {
    pub kind: PrincipalKind,
    pub id: String,
    pub name: String,
}

/// 历史版本（不含快照）。kind：auto（停下来 / 改得多了自动存）、agent（Agent 的一次写入）、restore（恢复）、manual（手动存，带名字）。
#[derive(Serialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct VersionMeta {
    pub id: i64,
    pub page_id: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub authors: Vec<VersionAuthor>,
    pub created_by: Option<String>,
    pub created_at: i64,
}

pub struct NewVersion {
    pub kind: String,
    pub label: Option<String>,
    pub authors: Vec<VersionAuthor>,
    pub created_by: Option<String>,
    /// PageDoc::version()（Yrs 快照）
    pub snapshot: Vec<u8>,
    pub state_vector: Vec<u8>,
}

/// 库的一格改动（历史）。
#[derive(Serialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct DbOpRow {
    pub seq: i64,
    pub row_id: String,
    pub prop: String,
    pub old: Option<serde_json::Value>,
    pub new: Option<serde_json::Value>,
    pub by: Option<String>,
    pub at: i64,
}

/// 撤销库的一次格子改动的结果（[`crate::Storage::undo_db_ops`]）。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct DbUndo {
    /// 记成的新一次改动的 seq
    pub seq: i64,
    /// 改了标题的行和新标题
    pub titles: Vec<(String, String)>,
    /// 放回来的（撤销删行）：行和跟它一起进回收站的、它下面的页面（M5 安全修复第三轮）
    pub back: Vec<Page>,
    /// 进了回收站的（撤销加行）：行和它下面的页面（M5 安全修复第三轮）
    pub gone: Vec<Page>,
}

/// 公开分享。
#[derive(Serialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct Share {
    pub id: String,
    pub page_id: String,
    pub token: String,
    pub include_children: bool,
    pub indexable: bool,
    pub created_by: Option<String>,
    pub created_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revoked_at: Option<i64>,
}

/// 个人偏好（头像、语言、时区）。
#[derive(Serialize, Clone, Debug, Default, PartialEq, utoipa::ToSchema)]
pub struct UserPrefs {
    pub avatar: Option<String>,
    pub locale: Option<String>,
    pub timezone: Option<String>,
}

/// 偏好的修改：外层 None 不改，Some(None) 清掉。
#[derive(Default, Clone, Debug)]
pub struct PrefsPatch {
    pub name: Option<String>,
    pub avatar: Option<Option<String>>,
    pub locale: Option<Option<String>>,
    pub timezone: Option<Option<String>>,
}

/// 邀请链接。
#[derive(Serialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct Invite {
    pub token: String,
    pub workspace_id: String,
    pub role: Role,
    pub created_by: Option<String>,
    pub created_at: i64,
    pub expires_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revoked_at: Option<i64>,
    pub uses: i64,
}

/// 作品的一个文件：内容在 blob 存储里（按 SHA-256），版本里只记哈希。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct ArtifactFile {
    /// 作品里的路径，如 `index.html`、`js/app.js`
    pub path: String,
    pub size: i64,
    /// 按扩展名，文本类型带 `; charset=utf-8`
    pub mime: String,
    /// 内容的 SHA-256（十六进制）
    pub hash: String,
}

/// 作品（pages 里 kind = artifact 的那一行之外的部分）。
#[derive(Clone, Debug, PartialEq)]
pub struct ArtifactRow {
    pub page_id: String,
    /// M3 起用；None = 自由 HTML 作品
    pub type_id: Option<String>,
    /// 建它时类型的大版本号（自由作品是 None）
    pub type_major: Option<i64>,
    pub live_version: i64,
    /// 声明的能力（JSON 对象）。存的是作品自己声明的；经 [`crate::Core::artifact_row`] 取出的是加上了类型的能力的
    pub capabilities: serde_json::Value,
}

/// 作品的一个版本。
#[derive(Clone, Debug, PartialEq)]
pub struct ArtifactVersion {
    pub page_id: String,
    pub seq: i64,
    /// 按 path 排好
    pub files: Vec<ArtifactFile>,
    pub label: Option<String>,
    pub created_by: Option<String>,
    pub created_at: i64,
    /// 发布这一版时用的类型版本（只用来显示；自由作品是 None）
    pub type_version: Option<String>,
}

/// 要发的新版本：文件（按 path 排好）、这些文件内容的信息（没记过的记进 blobs 表）、标签、作者；
/// capabilities 给了就同时换掉能力声明（JSON 原文）。
#[derive(Default)]
pub struct NewArtifactVersion {
    pub files: Vec<ArtifactFile>,
    pub blobs: Vec<BlobInfo>,
    pub label: Option<String>,
    pub created_by: Option<String>,
    pub capabilities: Option<String>,
    /// 记在这一版上的类型版本
    pub type_version: Option<String>,
    /// 给了就把作品的类型设成 (类型 id, 大版本号)（建作品、换类型的大版本时）
    pub set_type: Option<(String, i64)>,
}

/// 工作区安装的一个类型版本（artifact_types 的一行）。
#[derive(Clone, Debug, PartialEq)]
pub struct TypeRow {
    pub workspace_id: String,
    pub id: String,
    pub version: String,
    pub major: i64,
    /// 校验、补全过的 type.json
    pub meta: serde_json::Value,
    /// 类型的文件（按 path 排好）
    pub files: Vec<ArtifactFile>,
    pub created_by: Option<String>,
    pub created_at: i64,
}

/// 卸载类型的结果。
#[derive(Clone, Debug, PartialEq)]
pub enum TypeDelete {
    /// 卸掉了这些版本；blobs 是没有别处再用、已经从 blobs 表删掉的内容（要再从文件存储里删）
    Done {
        versions: Vec<String>,
        blobs: Vec<String>,
    },
    /// 还有这么多作品（不含回收站里的）在用要卸掉的大版本，什么都没删
    InUse(i64),
    /// 没装这个类型（或这个版本）
    NotFound,
}

/// 作品共享状态里的一个键。
#[derive(Clone, Debug, PartialEq)]
pub struct StateRow {
    pub key: String,
    /// JSON 原文
    pub value: String,
    pub rev: i64,
    /// 建这个键的人（删掉再建算新建）
    pub created_by: Option<String>,
    pub updated_by: Option<String>,
    pub updated_at: i64,
}

/// 写一个状态键：if_rev 给了就要对上（0 = 必须还不存在）；写完不能超过键数、总字节数的上限。
pub struct StateWrite {
    pub key: String,
    /// JSON 原文
    pub value: String,
    pub if_rev: Option<i64>,
    /// 写的人（新建时也记成建的人）
    pub by: Option<String>,
    /// 写入规则是 `own` 时：键已经有了的话，要是这个人建的（否则 [`StateOutcome::NotOwner`]）
    pub owner: Option<String>,
    pub max_keys: i64,
    pub max_bytes: i64,
}

/// 写 / 删状态的结果。
#[derive(Clone, Debug, PartialEq)]
pub enum StateOutcome {
    /// 成了：写完的那一条；删除时是删掉的那一条（本来就没有是 None）。
    Done(Option<StateRow>),
    /// rev 对不上：现在的值（不存在是 None）。
    Conflict(Option<StateRow>),
    /// 给了 owner，键却是别人建的：现在的值。什么都没改。
    NotOwner(StateRow),
}

/// 作品 db 能力里的一行（存储里的样子）。
#[derive(Clone, Debug, PartialEq)]
pub struct RecordRow {
    pub collection: String,
    pub id: String,
    /// JSON 原文（对象）
    pub data: String,
    /// 这一行的修订号，从 1 起，每次写 +1
    pub rev: i64,
    pub created_by: Option<String>,
    pub created_at: i64,
    pub updated_by: Option<String>,
    pub updated_at: i64,
}

/// 作品 db 的限额：行数、合计字节数、集合数（写的时候在同一个事务里查）。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RecordLimits {
    pub max_rows: i64,
    pub max_bytes: i64,
    pub max_collections: i64,
}

/// 写一行。if_rev：Some(0) = 必须还不存在（新建）；Some(n) = 现在的 rev 必须是 n；None = 有就覆盖、没有就建。
pub struct RecordWrite {
    pub collection: String,
    pub id: String,
    /// JSON 原文（对象）
    pub data: String,
    pub if_rev: Option<i64>,
    pub by: Option<String>,
    pub limits: RecordLimits,
}

/// 按时间顺序扫一个集合（过滤、按数据字段排序在调用方做）。
#[derive(Clone, Debug, PartialEq)]
pub struct RecordScan {
    pub collection: String,
    /// 只要这个人建的
    pub by: Option<String>,
    /// 按 updated_at（true）还是 created_at（false）排；同一时刻按 id
    pub by_updated: bool,
    pub desc: bool,
    /// 从这一行之后（不含）：(时间, id)
    pub after: Option<(i64, String)>,
    pub limit: i64,
}

/// 列工作区里的作品（不含回收站里的），按 updated_at 倒序，同一时刻按 id 倒序。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ArtifactScan {
    /// 只要这个类型的；`Some("")` 表示只要自由 HTML 作品
    pub type_id: Option<String>,
    /// 标题里含这段（不分大小写）
    pub q: Option<String>,
    /// 从这一个之后（不含）：(updated_at, id)
    pub after: Option<(i64, String)>,
    pub limit: i64,
}

/// 写 / 删一行的结果。
#[derive(Clone, Debug, PartialEq)]
pub enum RecordOutcome {
    /// 成了：写完的那一行；删除时是删掉的那一行（本来就没有是 None）。
    Done(Option<RecordRow>),
    /// rev 对不上：现在的那一行（不存在是 None）。
    Conflict(Option<RecordRow>),
}
