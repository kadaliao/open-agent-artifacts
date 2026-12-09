# 由 codegen 生成，不要手改：python sdks/python/codegen/generate.py（来源 docs/openapi.json、sdks/operations.json）
"""接口的模型（docs/openapi.json 的 components.schemas 和 webhooks）。"""
from __future__ import annotations

import warnings
from typing import Any, Dict, List, Literal, Optional, Type, Union

from pydantic import Field

from .._models import BaseModel

__all__ = [
    "AccessInput",
    "AccessView",
    "Ack",
    "Acked",
    "AddRow",
    "AddRows",
    "AddedRows",
    "Agent",
    "AgentList",
    "AgentNotes",
    "AgentNotification",
    "AgentView",
    "Anchor",
    "ArtifactDbEvent",
    "ArtifactFile",
    "ArtifactFileList",
    "ArtifactList",
    "ArtifactStateEvent",
    "ArtifactStateList",
    "ArtifactTypeRef",
    "ArtifactVersionEvent",
    "ArtifactVersionList",
    "ArtifactView",
    "AssetView",
    "AuditList",
    "AuditRow",
    "AuthConfigBody",
    "AuthMode",
    "AuthorRef",
    "Authors",
    "BlockBody",
    "BlockContent",
    "BlockDiff",
    "BlockIds",
    "CapabilitiesBody",
    "CellChange",
    "CellOp",
    "CommentCreatedEvent",
    "CommentView",
    "Content",
    "CopyFile",
    "CreateAgent",
    "CreateArtifactBody",
    "CreateGroup",
    "CreatePage",
    "CreatedAgent",
    "DbChangedEvent",
    "DbHistory",
    "DbHistoryItem",
    "DbInfo",
    "DbProp",
    "DbRow",
    "DbSchema",
    "DbSchemaEvent",
    "DbSort",
    "DbUndone",
    "DbView",
    "Deleted",
    "DiffTo",
    "DocMark",
    "DocNode",
    "EditArtifactBody",
    "EditComment",
    "ErrorBody",
    "ErrorCode",
    "ErrorInfo",
    "ExportFormat",
    "Features",
    "FileInput",
    "General",
    "GrantInput",
    "GrantView",
    "Group",
    "GroupDetail",
    "GroupList",
    "GroupMember",
    "I18nText",
    "Ids",
    "ImportForm",
    "Inbox",
    "InboxNotification",
    "InsertRowBody",
    "InstallTypeBody",
    "InviteBy",
    "InviteInfo",
    "InviteList",
    "InviteView",
    "InviteWorkspace",
    "LoginBody",
    "Me",
    "MePatch",
    "MeUser",
    "MeWorkspace",
    "Member",
    "MemberList",
    "MemberRole",
    "MemberUser",
    "NewDb",
    "NewInvite",
    "NewSecret",
    "NewThread",
    "NewToken",
    "NodeRole",
    "NoteAgent",
    "NoteArtifact",
    "NoteComment",
    "NotePage",
    "Notify",
    "OidcInfo",
    "Page",
    "PageList",
    "PagePurgedEvent",
    "PageSuggestionsEvent",
    "PasswordBody",
    "PatchAgent",
    "PatchGroup",
    "PatchPage",
    "PatchRows",
    "PatchThread",
    "Patched",
    "Pressed",
    "PrincipalKind",
    "PropType",
    "PublishArtifactBody",
    "PublishMode",
    "PutContent",
    "PutShare",
    "PutStateBody",
    "PutViews",
    "QueryGroup",
    "QueryReq",
    "QueryResult",
    "QueryRow",
    "ReadCount",
    "ReadNotes",
    "RelationConf",
    "Reply",
    "ResolveAll",
    "Resolved",
    "RestoreArtifactBody",
    "Restored",
    "RestoredPage",
    "Role",
    "RoleBody",
    "RollupConf",
    "RowList",
    "RowView",
    "RowsDelta",
    "SampleMessage",
    "SamplePatch",
    "SampleRequest",
    "SampleView",
    "Sampled",
    "SaveBody",
    "SchemaChanged",
    "SchemaOps",
    "SchemaUndone",
    "Scope",
    "SearchResult",
    "SearchResults",
    "SelectOption",
    "Seq",
    "SettingsPatch",
    "ShareView",
    "SignFileUrls",
    "SignedFileUrls",
    "SignupBody",
    "SignupMode",
    "StateEntry",
    "SuggestAction",
    "SuggestionView",
    "TextEdit",
    "ThreadList",
    "ThreadView",
    "Ticket",
    "TrashItem",
    "TrashList",
    "TypeContent",
    "TypeDetail",
    "TypeList",
    "TypeMeta",
    "TypeRemoved",
    "TypeSummary",
    "TypesInstall",
    "Undo",
    "UndoBody",
    "UnfurlCard",
    "UploadForm",
    "Uploaded",
    "VersionAuthor",
    "VersionContent",
    "VersionDiff",
    "VersionList",
    "VersionMeta",
    "VersionView",
    "ViewObj",
    "ViewType",
    "Views",
    "Workspace",
    "WriteRowBody",
    "WsPatch",
    "WsSettingsBody",
]

# 有的字段叫 schema、json，和 pydantic.BaseModel 的老方法同名：照样能用（拿到的是字段），警告压掉
warnings.filterwarnings("ignore", message=r"Field name \"(construct|copy|dict|fields|from_orm|json|parse_obj|parse_raw|schema|validate)\" .* shadows an attribute")


class AccessInput(BaseModel):
    """改访问设置：`{ "inherit": true }`，或者 `{ "inherit": false, "general": "none", "grants": [...] }`。"""
    general: Optional[str] = None
    """workspace / view / none；inherit 是 false 时要给"""
    grants: Optional[List[GrantInput]] = None
    """整个换掉；inherit 是 false 时不给 = 空单子（再加上自己，见约定 §1.1）"""
    inherit: bool


class AccessView(BaseModel):
    """节点的访问设置（`GET /pages/{id}/access`）。继承时 general、grants 是访问根的。"""
    can_manage: bool
    """调用者能不能改访问设置（full）"""
    general: General
    grants: List[GrantView]
    inherit: bool
    """继承上级（没有自己的设置）"""
    my_role: NodeRole
    """调用者在这个节点上的角色"""
    root: Optional[str] = None
    """访问根：设置从哪个节点来（自己有设置时是自己）；null = 一直到顶都没有设置"""


class Ack(BaseModel):
    """处理完了：给 ids，或者 upto（编号 ≤ upto 的都算），至少给一个。"""
    ids: Optional[List[int]] = None
    """这些编号"""
    upto: Optional[int] = None
    """编号 ≤ 这个的"""


class Acked(BaseModel):
    acked: int
    """标了几条"""


class AddRow(BaseModel):
    after: Optional[str] = None
    """排在这一行后面（不给放最后）"""
    body: Optional[str] = None
    """行页面的正文（Markdown）"""
    props: Optional[Dict[str, Any]] = None
    """属性：键是属性的 key 或名字，值是存的样子（选项也可以写名字）"""


class AddRows(BaseModel):
    rows: List[AddRow]


class AddedRows(BaseModel):
    ids: List[str]
    """新行的 id（和给的顺序一样）"""
    seq: int


class Agent(BaseModel):
    about: str
    created_at: int
    created_by: Optional[str] = None
    id: str
    last_used_at: Optional[int] = None
    name: str
    revoked_at: Optional[int] = None
    scope: Scope
    webhook: Optional[str] = None
    workspace_id: str


class AgentList(BaseModel):
    agents: List[AgentView]


class AgentNotes(BaseModel):
    next_cursor: Optional[str] = None
    """取满了一页时是最后一条的编号，带 `?cursor=` 接着取；没有就是取完了"""
    notifications: List[AgentNotification]


class AgentNotification(BaseModel):
    """Agent 收到的一条通知（webhook 的正文；长轮询 / SSE 取到的也是这样）。"""
    action: Optional[str] = None
    """type 是 suggestion 时才有：accept / reject"""
    agent: NoteAgent
    anchor: Optional[Dict[str, Any]] = None
    """评论在作品上时才有：页面给的锚点数据（任意 JSON），没有是 null"""
    artifact: Optional[NoteArtifact] = None
    block_id: Optional[str] = None
    """评论挂在哪一块上（对整页的评论是 null）"""
    by: Optional[Dict[str, Any]] = None
    """type 是 suggestion 时才有：谁处理的，`{ kind, id, name }`"""
    comment: Optional[NoteComment] = None
    created_at: int
    id: int
    """通知编号（处理完带回来当 after / cursor）"""
    ids: Optional[List[str]] = None
    """type 是 suggestion 时才有：这次处理了它提的哪些建议（编号）"""
    page: NotePage
    page_id: Optional[str] = None
    """type 是 suggestion 时才有：哪一页"""
    prompt: str
    """一段可以直接当消息发给 Agent 的话（按 Agent 的语言）"""
    quote: Optional[str] = None
    """选中的原文"""
    thread_id: Optional[str] = None
    """评论串（type 是 comment 时才有）"""
    type: str
    """comment（评论、页面请求）/ suggestion（它提的修订建议被接受或拒绝了）"""


class AgentView(Agent):
    """Agent 列表里的一项：加上没处理的通知数和最近的 webhook 错误。"""
    pending: int
    webhook_error: Optional[str] = None


class Anchor(BaseModel):
    """评论挂在哪：一段文字（start / end 是网页给的 Yjs RelativePosition，服务器原样存）、整段（只有 block_id）或整页（None）。
    作品上的评论用 `data`（页面自己定的任意 JSON，≤ 4 KB）。
    """
    block_id: Optional[str] = None
    data: Optional[Dict[str, Any]] = None
    """作品上的锚点：任意 JSON（≤ 4 KB），原样存、原样返回"""
    end: Optional[str] = None
    quote: Optional[str] = None
    start: Optional[str] = None


class ArtifactDbEvent(BaseModel):
    """SSE 事件 `artifact.db` 的 data。"""
    by: Optional[Dict[str, Any]] = None
    collection: Optional[str] = None
    deleted: Optional[bool] = None
    id: Optional[str] = None
    page_id: Optional[str] = None
    rev: Optional[int] = None
    row: Optional[RowView] = None


class ArtifactFile(BaseModel):
    """作品的一个文件：内容在 blob 存储里（按 SHA-256），版本里只记哈希。"""
    hash: str
    """内容的 SHA-256（十六进制）"""
    mime: str
    """按扩展名，文本类型带 `; charset=utf-8`"""
    path: str
    """作品里的路径，如 `index.html`、`js/app.js`"""
    size: int


class ArtifactFileList(BaseModel):
    files: List[ArtifactFile]
    version: int


class ArtifactList(BaseModel):
    """工作区里的作品，最近更新的在前。"""
    artifacts: List[ArtifactView]
    cursor: Optional[str] = None
    """还有下一页时，把它原样作为 `cursor` 传回来；没有了是 null"""


class ArtifactStateEvent(BaseModel):
    """SSE 事件 `artifact.state` 的 data。"""
    by: Optional[Dict[str, Any]] = None
    created_by: Optional[Dict[str, Any]] = None
    deleted: Optional[bool] = None
    key: Optional[str] = None
    page_id: Optional[str] = None
    rev: Optional[int] = None
    value: Any = None


class ArtifactStateList(BaseModel):
    entries: List[StateEntry]
    """按 key 排"""


class ArtifactTypeRef(BaseModel):
    """作品的类型（`ArtifactView.type`）。类型不可用（卸载了、没有作品的大版本）时 `ArtifactView.type` 是 null，
    `type_id`、`type_major` 照旧有值。
    """
    content: TypeContent
    """作品自己的内容放在哪：`{ root, index, template, schema }`"""
    entry: str
    """页面入口（类型里的路径）"""
    icon: Optional[str] = None
    id: str
    major: int
    """作品记的大版本号"""
    name: I18nText
    native: bool
    """总是 false（原生类型的文档、数据库不是作品）"""
    version: str
    """作品记的大版本里装着的最新版（内容服务用的就是它）"""


class ArtifactVersionEvent(BaseModel):
    """SSE 事件 `artifact.version` 的 data。"""
    author: Optional[Dict[str, Any]] = None
    page_id: Optional[str] = None
    seq: Optional[int] = None


class ArtifactVersionList(BaseModel):
    versions: List[VersionView]
    """新的在前，不带文件清单"""


class ArtifactView(BaseModel):
    """作品。"""
    agent: Optional[AuthorRef] = None
    capabilities: Dict[str, Any]
    """能力，如 `{ "state": {}, "user": {} }`。类型作品是类型的能力加上作品自己声明的（同名的用作品的设置）"""
    created_at: int
    created_by: Optional[str] = None
    creator: Optional[AuthorRef] = None
    features: Features
    """服务器提供的功能（宿主据此决定 `use()` 给不给）"""
    icon: Optional[str] = None
    id: str
    kind: str
    """总是 `artifact`"""
    live_version: int
    parent_id: Optional[str] = None
    title: str
    type: Optional[ArtifactTypeRef] = None
    type_id: Optional[str] = None
    """作品类型的 id（M3）；null = 自由 HTML 作品"""
    type_major: Optional[int] = None
    """建作品时类型的大版本号（M3）；自由作品是 null"""
    updated_at: int
    url: str
    """网页里的地址"""
    version: VersionView
    """最新版（带文件清单）"""
    workspace_id: str


class AssetView(BaseModel):
    """上传的资源。"""
    id: str
    mime: str
    name: str
    size: int
    url: str
    """页面里可用的相对地址 `__oaa/files/{id}/{name}`（运行时补全成绝对地址）"""


class AuditList(BaseModel):
    """一页审计，新的在前。"""
    items: List[AuditRow]
    next_cursor: Optional[str] = None
    """还有下一页时给，带上它（`before=` 或 `cursor=`）再取"""


class AuditRow(BaseModel):
    """库里的一条。"""
    action: str
    """动作，如 `auth.login`、`member.role_changed`、`settings.changed`"""
    actor_id: Optional[str] = None
    """操作人的编号；系统做的（定时清理）、没登录成功的是 null"""
    actor_kind: str
    """user / agent / system"""
    actor_name: str
    at: int
    """毫秒时间戳"""
    detail: Dict[str, Any]
    """附加的信息（每种动作不一样，见 docs/m5-contract.md §9）"""
    id: int
    ip: Optional[str] = None
    target_id: Optional[str] = None
    target_name: Optional[str] = None
    target_type: Optional[str] = None
    """对象的类型：user、agent、invite、share、type、workspace、page、database、artifact、group……"""
    user_agent: Optional[str] = None


class AuthConfigBody(BaseModel):
    """登录方式和站点设置。"""
    allowed_origins: Optional[List[str]] = None
    """允许跨源嵌入的宿主（`OAA_ALLOWED_ORIGINS`，加上 `OAA_PUBLIC_URL` 的 origin），如 `https://app.example.com`。
    iframe 里的网页只认这些 origin（和同源）发来的 `oad:token`；`/api/v1` 也只对它们回 CORS 头。旧版服务器没有这个字段
    """
    demo: Optional[bool] = None
    """演示登录（`OAA_DEMO_USER`，本地登录模式）：配了、账号在、而且在它所在的每个工作区都只是 viewer。
    登录页显示“进入演示（只读）”，点了 `POST /api/v1/auth/demo`。旧版服务器没有这个字段
    """
    mode: AuthMode
    """登录方式：local（账号密码）/ header（宿主反代带身份头）/ none（不登录，单人）/ jwt（宿主签的 JWT）"""
    needs_admin: Optional[bool] = None
    """账号密码登录（local）而服务器上一个账号也没有：谁都登录不了，要先建管理员
    （`open-agent-artifacts user add`，或设 `OAA_ADMIN_EMAIL` / `OAA_ADMIN_PASSWORD` 后重启）。配了 OIDC 时不算（第一个用 SSO 登录的人
    是所有者）。旧版服务器没有这个字段
    """
    oidc: Optional[OidcInfo] = None
    signup: SignupMode
    timezone: str
    """服务器的时区（IANA 名字）"""


class AuthorRef(BaseModel):
    id: str
    kind: PrincipalKind
    name: str


class Authors(BaseModel):
    """每个 Yjs client id（字符串）是谁写的。"""
    clients: Dict[str, AuthorRef]


class BlockBody(BaseModel):
    after: Optional[str] = None
    base: Optional[str] = None
    markdown: str


class BlockContent(BaseModel):
    block: DocNode
    markdown: str
    version: str


class BlockDiff(BaseModel):
    """对比里的一块。"""
    after: Optional[str] = None
    before: Optional[str] = None
    by: Optional[List[VersionAuthor]] = None
    """这块里在两版之间写了字的人"""
    id: str
    op: str
    """added / removed / changed / same"""
    type: str
    """块的类型（paragraph、heading…）"""


class BlockIds(BaseModel):
    ids: List[str]


class CapabilitiesBody(BaseModel):
    capabilities: Dict[str, Any]
    """如 `{ "state": {}, "user": {} }`；能力：user、state、comments、assets、downloads、db、room、databases、agent、sample（见 docs/m1-contract.md、docs/m2-contract.md）"""


class CellChange(BaseModel):
    """一格的改动。"""
    new: Any = None
    old: Any = None
    prop: str
    row_id: str


class CellOp(BaseModel):
    """改一行的几格：值为 null 的清掉。给了 `after` 是挪位置（排在那一行后面，null 是最前面）。"""
    after: Optional[str] = None
    row_id: str
    set: Optional[Dict[str, Any]] = None


class CommentCreatedEvent(BaseModel):
    """SSE 事件 `comment.created` 的 data。"""
    comment_id: Optional[str] = None
    page_id: Optional[str] = None
    thread: Optional[ThreadView] = None
    thread_id: Optional[str] = None


class CommentView(BaseModel):
    author: AuthorRef
    body: str
    """删掉的是空字符串。"""
    created_at: int
    deleted_at: Optional[int] = None
    edited_at: Optional[int] = None
    id: str
    thread_id: str


class Content(BaseModel):
    """正文：`markdown`（默认）、`doc`（`?format=json`）或 `html`（`?format=html`，只读），带当前版本（改的时候作为 base 带回来）。"""
    assets_expire_at: Optional[int] = None
    """`html` 里图片、文件地址的签名什么时候过期（毫秒时间戳）；没有签名地址时是 null。只有 `?format=html` 才有。
    宿主缓存这段 HTML 的话，缓存别超过这个时间（过期前重新取一次）
    """
    doc: Optional[DocNode] = None
    html: Optional[str] = None
    """只读 HTML（`?format=html`）：外面包 `<div class="oad-content">`，配 `/embed/content.css` 显示。
    只有白名单里的标签和属性；公式、链接卡片是带 `data-*` 的占位；设了 `OAA_PUBLIC_URL` 时文件、页面链接是完整地址。
    调用者看得到的图片、文件地址带签名（`?exp=&sig=`），不登录也打得开，过期时间见 `assets_expire_at`
    """
    markdown: Optional[str] = None
    total: Optional[int] = None
    """顶层块一共几个（给了 `limit` 才有）"""
    version: str


class CopyFile(BaseModel):
    """把文件复制到一个节点。"""
    page_id: str
    """目标节点（页面、库、行、作品）：要能写它"""


class CreateAgent(BaseModel):
    about: Optional[str] = None
    """介绍（给人和别的 Agent 看）"""
    name: str
    """1 到 40 个字，不能有空白和 @ [ ] ( ) < > 引号 逗号"""
    scope: str
    """read / write / admin"""
    webhook: Optional[str] = None
    """收通知的 webhook 地址"""


class CreateArtifactBody(BaseModel):
    """新建作品。"""
    capabilities: Optional[Dict[str, Any]] = None
    """声明的能力，如 `{ "state": {}, "user": {} }`"""
    files: Optional[List[FileInput]] = None
    """文件。自由作品要有 index.html；类型作品盖在类型的模板上（同名的换掉），都要在类型的 content.root 下"""
    icon: Optional[str] = None
    label: Optional[str] = None
    """版本标签"""
    parent_id: Optional[str] = None
    """放在哪个页面下面（不给在根上）"""
    title: Optional[str] = None
    """标题；不给用 index.html 的 `<title>`（类型作品用类型的名字）"""
    type: Optional[str] = None
    """从这个类型建（类型的 id，用它最新的版本）；不给是自由 HTML 作品"""


class CreateGroup(BaseModel):
    about: Optional[str] = None
    """说明"""
    external: Optional[str] = None
    """OIDC 的组名：登录时按它同步成员"""
    name: str
    """组名，工作区里不能重复"""


class CreatePage(BaseModel):
    after: Optional[str] = None
    icon: Optional[str] = None
    parent_id: Optional[str] = None
    title: Optional[str] = None


class CreatedAgent(BaseModel):
    """新建的 Agent；token 和 webhook_secret 只有这一次能看到。"""
    agent: Agent
    token: str
    """`oad_…`，当 Bearer token 用"""
    webhook_secret: str
    """`whsec_…`，验 webhook 的签名"""


class DbChangedEvent(BaseModel):
    """SSE 事件 `db.changed` 的 data。"""
    db_id: Optional[str] = None
    seq: Optional[int] = None


class DbHistory(BaseModel):
    """库的历史。"""
    items: List[DbHistoryItem]
    """新的在前；同一次改动（同一个 seq）的格子不会分在两页"""
    next_cursor: Optional[str] = None
    """还有下一页时给"""
    seq: int
    """库现在的 seq"""


class DbHistoryItem(BaseModel):
    """历史里的一条。`kind`：`cell`（一格改了）、`row`（加 / 删了一行）、`schema`（表结构改了，只在不按行 / 属性筛时有）。"""
    at: int
    by: Optional[Union[AuthorRef, str]] = None
    cells: Optional[int] = None
    """schema 有：顺带改了几格"""
    changes: Optional[List[Dict[str, Any]]] = None
    """schema 有：这次动了哪些属性"""
    kind: str
    """cell / row / schema"""
    new: Any = None
    old: Any = None
    prop: Optional[str] = None
    """cell 有：属性的 key"""
    prop_name: Optional[str] = None
    """cell 有：属性的名字"""
    row_id: Optional[str] = None
    """cell / row 有"""
    row_title: Optional[str] = None
    """cell / row 有"""
    seq: int
    summary: Optional[str] = None
    """row / schema 有：一句话说明"""
    undone: Optional[bool] = None
    """schema 有：撤销过了"""


class DbInfo(BaseModel):
    """库的信息（GET /databases/{id}）。"""
    page: Page
    schema: DbSchema  # pyright: ignore[reportIncompatibleMethodOverride, reportIncompatibleVariableOverride]
    seq: int
    views: List[DbView]


class DbProp(BaseModel):
    """一个属性（一列）。`key` 是短随机串，改名不动数据；各类型自己的配置只在那个类型上有。"""
    agent: Optional[str] = None
    """button 按下时通知的 Agent（id）"""
    comment: Optional[str] = None
    """button 按下时发的评论"""
    date_format: Optional[str] = None
    """日期的显示：iso | zh | slash | relative"""
    format: Optional[str] = None
    """数字的格式：number | comma | percent | cny | usd（number、formula、rollup）"""
    formula: Optional[str] = None
    """formula 的公式"""
    key: str
    label: Optional[str] = None
    """button 的文字"""
    name: str
    options: Optional[List[SelectOption]] = None
    """select / multi_select / status 的选项"""
    precision: Optional[int] = None
    """显示几位小数"""
    prefix: Optional[str] = None
    """unique_id 的前缀（T-12）"""
    relation: Optional[RelationConf] = None
    rollup: Optional[RollupConf] = None
    set: Optional[Dict[str, Any]] = None
    """button 按下时设的值：`{ 属性 key 或名字: 值 }`"""
    type: PropType


class DbRow(BaseModel):
    """库里的一行。`props` 是存的样子（键是属性的 key），标题也在里面（和行页面的标题同步）。"""
    created_at: int
    created_by: Optional[str] = None
    db_id: str
    deleted_at: Optional[int] = None
    id: str
    position: str
    props: Dict[str, Any]
    seq: int
    unique_id: int
    updated_at: int
    updated_by: Optional[str] = None


class DbSchema(BaseModel):
    """表结构。"""
    next_id: Optional[int] = None
    """下一个自动编号"""
    props: List[DbProp]


class DbSchemaEvent(BaseModel):
    """SSE 事件 `db.schema` 的 data。"""
    db_id: Optional[str] = None


class DbSort(BaseModel):
    """排序：`dir: "asc" | "desc"`。"""
    dir: Optional[str] = None
    prop: str


class DbUndone(BaseModel):
    """撤销的结果：格子改动只有 `seq`；表结构改动还有新的 `schema`、`views`。"""
    schema: Optional[DbSchema] = None  # pyright: ignore[reportIncompatibleMethodOverride, reportIncompatibleVariableOverride]
    seq: int
    """撤销后库的 seq"""
    views: Optional[List[DbView]] = None


class DbView(BaseModel):
    """一个视图。存的时候按表结构清理（去掉指向已删属性的排序、分组、隐藏、列宽）。"""
    calendar_by: Optional[str] = None
    """日历按哪个日期属性"""
    filter: Optional[Dict[str, Any]] = None
    """筛选：`{ op: "and" | "or", items: [{ prop, op, value } 或嵌套的组] }`"""
    group_by: Optional[str] = None
    """按哪个属性分组（看板的列）"""
    group_date: Optional[str] = None
    """按日期分组时怎么分：day | week | month | year | relative"""
    hidden: Optional[List[str]] = None
    """隐藏的属性 key"""
    hide_empty_groups: Optional[bool] = None
    """去掉没有行的分组"""
    id: str
    name: str
    order: Optional[List[str]] = None
    """列的顺序（属性 key）"""
    sorts: Optional[List[DbSort]] = None
    sub_group_by: Optional[str] = None
    sub_group_date: Optional[str] = None
    totals: Optional[Dict[str, Any]] = None
    """每列底部的汇总：`{ key: fn }`"""
    type: ViewType
    widths: Optional[Dict[str, Any]] = None
    """列宽：`{ key: 像素 }`"""


class Deleted(BaseModel):
    deleted: List[str]
    """进了回收站的页面（连子页面）"""


class DocMark(BaseModel):
    attrs: Optional[Dict[str, Any]] = None
    """没有属性时不给"""
    type: str


class DocNode(BaseModel):
    """正文的节点树（和编辑器的 ProseMirror JSON 一样）：`{ type, attrs?, content?, text?, marks? }`。"""
    attrs: Optional[Dict[str, Any]] = None
    """没有属性时不给"""
    content: Optional[List[DocNode]] = None
    marks: Optional[List[DocMark]] = None
    text: Optional[str] = None
    type: str


class EditArtifactBody(BaseModel):
    """改一个文本文件里的几处。"""
    base_version: int
    edits: List[TextEdit]
    """按顺序替换；每段 old_text 在当时的文件里要恰好出现一次"""
    label: Optional[str] = None
    path: Optional[str] = None
    """改哪个文件，默认 index.html"""


class EditComment(BaseModel):
    body: str
    """新的正文（Markdown）"""


class ErrorBody(BaseModel):
    """统一的错误：`{ error: { code, message, ... } }`。message 按调用者的语言（中文 / 英文）。
    有些错误带更多字段，和 code、message 放在一起：`version_conflict` 带 `live_version`；
    `edit_not_applied` 带 `index`（第几段，从 0 数）和 `reason`（`not_found` / `ambiguous`）；
    `rev_conflict` 带 `current`（现在的 StateEntry 或 null）；`capability_not_declared` 带 `capability`。
    """
    error: ErrorInfo


class ErrorInfo(BaseModel):
    code: ErrorCode
    message: str
    """给人看的原因"""


class Features(BaseModel):
    """服务器这边配没配的功能。"""
    sample: bool
    """配了模型（`OAA_LLM_*`），`sample` 能用"""


class FileInput(BaseModel):
    """发布时的一个文件：`content`（文本）和 `content_base64`（二进制）恰好给一个。"""
    content: Optional[str] = None
    """文本内容（UTF-8）"""
    content_base64: Optional[str] = None
    """二进制内容，base64"""
    path: str
    """作品里的路径，如 `index.html`、`js/app.js`"""


class GrantInput(BaseModel):
    """一条授权（`PUT /pages/{id}/access` 的请求体里）。"""
    id: str
    role: str
    """viewer / editor / full"""
    type: str
    """user / agent / group"""


class GrantView(BaseModel):
    """`GET /pages/{id}/access` 里单子上的一项。"""
    id: str
    kind: Optional[PrincipalKind] = None
    members: Optional[int] = None
    """组的成员数（type 是 group 时）"""
    name: str
    role: NodeRole
    type: str
    """user（人或 agent）/ group"""


class Group(BaseModel):
    """用户组。"""
    about: str
    created_at: int
    created_by: Optional[str] = None
    external: Optional[str] = None
    """OIDC 的组名：登录时按它同步成员；null = 只在这里管"""
    id: str
    members: int
    """成员数（人和 agent）"""
    name: str
    workspace_id: str


class GroupDetail(BaseModel):
    """组和组员（`GET /groups/{id}`）：和列表里的一样，只是 members 是组员列表（不是人数）。"""
    about: str
    created_at: int
    created_by: Optional[str] = None
    external: Optional[str] = None
    """OIDC 的组名：登录时按它同步成员；null = 只在这里管"""
    id: str
    members: List[GroupMember]
    """组员（人和 agent），按注册的先后排"""
    name: str
    workspace_id: str


class GroupList(BaseModel):
    """工作区的组，按名字排；members 是人数。"""
    groups: List[Group]


class GroupMember(BaseModel):
    """组员（`GET /groups/{id}` 的 members 里一项）。"""
    avatar: Optional[str] = None
    email: Optional[str] = None
    id: str
    kind: PrincipalKind
    """user / agent"""
    name: str


class I18nText(BaseModel):
    """中英两种语言的一句话（type.json 里可以只写一种，另一种用同一句）。"""
    en: str
    zh: str


class Ids(BaseModel):
    ids: List[str]
    """要删的行（进回收站）"""


class ImportForm(BaseModel):
    """multipart 导入的字段。"""
    file: str
    """CSV 文件（第一行是列名）"""
    parent_id: Optional[str] = None
    """放在哪个页面下"""
    title: Optional[str] = None
    """库名"""


class Inbox(BaseModel):
    next_cursor: Optional[str] = None
    """取满了一页时是最后一条（最旧的）的编号，带 `?cursor=` 往旧的翻；没有就是到头了"""
    notifications: List[InboxNotification]
    """新的在前"""
    unread: int
    """没读的总数"""


class InboxNotification(BaseModel):
    """收件箱里的一条。"""
    created_at: int
    data: Dict[str, Any]
    """页面、评论串、谁写的之类（按 type 不同）"""
    id: int
    read_at: Optional[int] = None
    """没读是 null"""
    type: str
    """mention / reply / resolved"""
    workspace_id: str


class InsertRowBody(BaseModel):
    data: Dict[str, Any]
    """这一行的数据（JSON 对象，序列化后 ≤ 64 KB）"""
    id: Optional[str] = None
    """行 id（1–64 个字符，字母、数字、_、-）；不给由服务器生成（12 位）"""


class InstallTypeBody(BaseModel):
    """从网址装。"""
    url: str
    """zip 的地址（http / https，不能是内网地址）"""


class InviteBy(BaseModel):
    name: str


class InviteInfo(BaseModel):
    """邀请链接打开时看到的（不用登录）。"""
    expires_at: Optional[int] = None
    invited_by: Optional[InviteBy] = None
    role: Role
    signup: bool
    """能不能凭它注册"""
    workspace: InviteWorkspace


class InviteList(BaseModel):
    invites: List[InviteView]
    """还能用的"""


class InviteView(BaseModel):
    """一条邀请链接。"""
    created_at: int
    expires_at: Optional[int] = None
    """毫秒时间戳；null = 不过期"""
    role: Role
    """凭它加入后的角色"""
    token: str
    url: str
    """发给别人的完整链接"""
    uses: int
    """用过几次"""


class InviteWorkspace(BaseModel):
    """邀请到哪个工作区。"""
    icon: Optional[str] = None
    id: str
    name: str


class LoginBody(BaseModel):
    email: str
    password: str


class Me(BaseModel):
    """我是谁、在哪些工作区。"""
    user: MeUser
    workspaces: List[MeWorkspace]


class MePatch(BaseModel):
    """改个人资料：只改给了的字段；给 null 是清掉。"""
    avatar: Optional[str] = None
    """头像（emoji 或图片地址）"""
    locale: Optional[str] = None
    """zh / en；null = 跟浏览器"""
    name: Optional[str] = None
    timezone: Optional[str] = None
    """IANA 时区名；null = 跟服务器"""


class MeUser(BaseModel):
    avatar: Optional[str] = None
    demo: Optional[bool] = None
    """演示账号（`OAA_DEMO_USER`）：只能看，改东西的接口都回 403 `demo_read_only`（自己的资料、密码也不能改）。
    旧版服务器没有这个字段
    """
    email: Optional[str] = None
    id: str
    kind: PrincipalKind
    locale: Optional[str] = None
    """zh / en / null（跟浏览器）"""
    name: str
    timezone: Optional[str] = None


class MeWorkspace(BaseModel):
    icon: Optional[str] = None
    id: str
    name: str
    role: Role


class Member(BaseModel):
    role: Role
    user: MemberUser


class MemberList(BaseModel):
    """工作区的人（按加入先后）和 Agent。"""
    agents: List[AgentView]
    members: List[Member]


class MemberRole(BaseModel):
    role: Role
    user_id: str


class MemberUser(BaseModel):
    avatar: Optional[str] = None
    email: Optional[str] = None
    id: str
    name: str


class NewDb(BaseModel):
    """建库（POST /workspaces/{ws}/databases 的正文）。"""
    after: Optional[str] = None
    """放在同级里这个页面后面"""
    parent_id: Optional[str] = None
    schema: Optional[Dict[str, Any]] = None  # pyright: ignore[reportIncompatibleMethodOverride, reportIncompatibleVariableOverride]
    """表结构 `{ props: [{ name, type, … }] }`，和 DbSchema 一样，但属性可以不给 key（自动分配），
    选项可以只写名字（`options: ["做", "完"]`）。不给只有标题
    """
    title: Optional[str] = None
    views: Optional[List[Dict[str, Any]]] = None
    """视图（和 DbView 一样，id 可以不给）；不给是一个表格视图"""


class NewInvite(BaseModel):
    expires_in: Optional[int] = None
    """多少秒后过期；不给 = 不过期"""
    role: str
    """viewer / editor / admin / owner"""


class NewSecret(BaseModel):
    webhook_secret: str
    """新的 webhook 签名密钥"""


class NewThread(BaseModel):
    anchor: Optional[Anchor] = None
    body: str
    """Markdown；`@[名字](agent:<id>)` / `@[名字](user:<id>)` 或 `@名字` 叫人"""
    notify: Optional[Notify] = None


class NewToken(BaseModel):
    token: str
    """新 token（旧的马上失效）"""


class NoteAgent(BaseModel):
    id: str
    name: str


class NoteArtifact(BaseModel):
    id: str
    live_version: int


class NoteComment(BaseModel):
    author: Dict[str, Any]
    """`{ kind, id, name }`"""
    body: str
    id: str


class NotePage(BaseModel):
    id: str
    title: str
    url: str


class OidcInfo(BaseModel):
    """登录页的 SSO 按钮。"""
    label: str
    """按钮上的字（`OAA_OIDC_LABEL`，默认 `SSO`）"""
    only: bool
    """登录页只显示 SSO（`OAA_OIDC_ONLY`）；密码登录仍可用 `/login?password=1` 进"""


class Page(BaseModel):
    access: Optional[General] = None
    created_at: int
    created_by: Optional[str] = None
    deleted_at: Optional[int] = None
    icon: Optional[str] = None
    id: str
    kind: Optional[str] = None
    """page / database / row / artifact。"""
    my_role: Optional[NodeRole] = None
    orphan: Optional[bool] = None
    """上级看不到、自己看得到（网页放到“共享给我”下面）：页面列表和详情里给"""
    parent_id: Optional[str] = None
    position: str
    title: str
    updated_at: int
    workspace_id: str


class PageList(BaseModel):
    pages: List[Page]
    """不含回收站里的、库里的行；按 (parent_id, position) 排"""


class PagePurgedEvent(BaseModel):
    """SSE 事件 `page.purged` 的 data。"""
    id: Optional[str] = None


class PageSuggestionsEvent(BaseModel):
    """SSE 事件 `page.suggestions` 的 data。"""
    action: Optional[Union[Literal["accept", "reject"], str]] = None
    by: Optional[Dict[str, Any]] = None
    ids: Optional[List[str]] = None
    page_id: Optional[str] = None


class PasswordBody(BaseModel):
    current: str
    """现在的密码"""
    new: str
    """新密码"""


class PatchAgent(BaseModel):
    about: Optional[str] = None
    locale: Optional[str] = None
    """通知里那段话用的语言：zh / en；null = 跟工作区"""
    name: Optional[str] = None
    scope: Optional[str] = None
    """read / write / admin"""
    webhook: Optional[str] = None
    """null = 不用 webhook"""


class PatchGroup(BaseModel):
    about: Optional[str] = None
    external: Optional[str] = None
    """OIDC 的组名；null 清掉，不给不改"""
    name: Optional[str] = None


class PatchPage(BaseModel):
    after: Optional[str] = None
    icon: Optional[str] = None
    parent_id: Optional[str] = None
    title: Optional[str] = None


class PatchRows(BaseModel):
    ops: List[CellOp]


class PatchThread(BaseModel):
    resolved: bool
    """true = 解决，false = 重新打开"""


class Patched(BaseModel):
    """改了的格子和改完的 seq。"""
    changes: List[CellChange]
    """真的变了的格子（值没变的不在里面）"""
    seq: int


class Pressed(BaseModel):
    """按按钮的结果。"""
    changes: List[CellChange]
    """按钮设的属性里真的变了的格子"""
    seq: int
    thread_id: Optional[str] = None
    """按钮带评论时，发在这一行上的评论串"""


class PublishArtifactBody(BaseModel):
    """发新版本。"""
    base_version: int
    """基于哪一版改（要是最新版，不然 409 `version_conflict`，带 `live_version`）"""
    capabilities: Optional[Dict[str, Any]] = None
    """同时换掉能力声明"""
    files: Optional[List[FileInput]] = None
    label: Optional[str] = None
    mode: Optional[PublishMode] = None
    """patch（默认）：没提到的文件保留；replace：只留这次给的"""
    remove: Optional[List[str]] = None
    """要删的文件"""
    type_major: Optional[int] = None
    """类型作品：换到类型的这个大版本（要装着；类型不可用时用它换到装着的大版本）"""


class PutContent(BaseModel):
    base: Optional[str] = None
    """读的时候拿到的版本：在那个版本上改，这期间别人写的不会被覆盖"""
    doc: Optional[DocNode] = None
    markdown: Optional[str] = None


class PutShare(BaseModel):
    """分享设置；不给正文就都是 false。"""
    include_children: Optional[bool] = None
    """子页面也公开"""
    indexable: Optional[bool] = None
    """允许搜索引擎收录"""


class PutStateBody(BaseModel):
    if_rev: Optional[int] = None
    """要对上的修订号；0 = 必须还不存在"""
    value: Any
    """任意 JSON（序列化后 ≤ 256 KB）"""


class QueryGroup(BaseModel):
    """一个分组。空值的分组 `key` 是 ""，排在最后。"""
    color: Optional[str] = None
    count: int
    groups: Optional[List[QueryGroup]] = None
    """子分组（视图有 sub_group_by 时）"""
    ids: List[str]
    key: str
    name: str
    totals: Optional[Dict[str, Any]] = None


class QueryReq(BaseModel):
    """服务器算的查询（给 Agent、给不想加载全部数据的客户端）。给了 view_id 就从那个视图出发，别的字段覆盖它。"""
    filter: Optional[Dict[str, Any]] = None
    """筛选 `{ op: "and" | "or", items: [...] }`"""
    group_by: Optional[str] = None
    limit: Optional[int] = None
    offset: Optional[int] = None
    search: Optional[str] = None
    sorts: Optional[List[Dict[str, Any]]] = None
    """排序 `[{ key, dir }]`"""
    totals: Optional[Dict[str, Any]] = None
    """每列底部的汇总：`{ 属性 key: 汇总方式 }`"""
    view_id: Optional[str] = None


class QueryResult(BaseModel):
    """查询结果。"""
    groups: Optional[List[QueryGroup]] = None
    """按 group_by 分的组；没分组不给"""
    ids: List[str]
    """按排序的行 id（给了 limit / offset 是那一段）"""
    rows: List[QueryRow]
    """这一段的行，带算出来的值"""
    seq: int
    """库现在的 seq"""
    total: int
    """符合条件的总行数"""
    totals: Optional[Dict[str, Any]] = None
    """每列底部的汇总（键是属性的 key）；没要不给"""


class QueryRow(BaseModel):
    """查出来的一行：存的样子（`props`，键是属性的 key，空值不存），加上 `computed`（公式、汇总、反向关联算出来的值）。
    和 `DbRow` 不同：不带 `db_id`、`position`（顺序看 `ids`），时间是毫秒数。
    """
    computed: Dict[str, Any]
    created_at: Optional[float] = None
    """毫秒时间戳"""
    created_by: Optional[str] = None
    id: str
    props: Dict[str, Any]
    seq: int
    unique_id: Optional[int] = None
    """自动编号"""
    updated_at: Optional[float] = None
    """毫秒时间戳"""
    updated_by: Optional[str] = None


class ReadCount(BaseModel):
    read: int
    """标了几条"""


class ReadNotes(BaseModel):
    """标成已读：给 ids，或者 `all: true`。"""
    all: Optional[bool] = None
    """全部"""
    ids: Optional[List[int]] = None
    """这些编号"""


class RelationConf(BaseModel):
    """关联：指向哪个库；`mirror_of` 有值时是双向关联的反向那一半。"""
    db_id: str
    mirror_of: Optional[str] = None


class Reply(BaseModel):
    body: str
    """Markdown"""
    notify: Optional[Notify] = None


class ResolveAll(BaseModel):
    """一起处理。"""
    action: SuggestAction
    author: Optional[str] = None
    """只处理这个人或 agent（编号）提的；不给是全部"""


class Resolved(BaseModel):
    """处理了哪些建议。"""
    action: SuggestAction
    ids: List[str]
    """处理了的建议编号（没有要处理的是空的）"""


class RestoreArtifactBody(BaseModel):
    base_version: Optional[int] = None
    """给了就要是最新版（不然 409）"""


class Restored(BaseModel):
    version: VersionMeta
    """恢复后新存的一版（kind = restore）"""


class RestoredPage(Page):
    """放回来的那个页面，加上 `restored`（连同放回来的所有页面 id）。"""
    restored: List[str]
    """放回来的所有页面（这个和一起删的子页面）"""


class RoleBody(BaseModel):
    role: str
    """viewer / editor / admin / owner"""


class RollupConf(BaseModel):
    """汇总：沿关联属性 `relation` 取对方库的属性 `prop`，按 `fn` 归总。"""
    fn: str
    prop: str
    relation: str


class RowList(BaseModel):
    """一页行。"""
    cursor: Optional[str] = None
    """还有下一页时给下一页的游标"""
    rows: List[RowView]


class RowView(BaseModel):
    """一行（给页面、agent 的样子）。"""
    collection: str
    created_at: int
    created_by: Optional[AuthorRef] = None
    data: Dict[str, Any]
    """这一行的数据（JSON 对象）"""
    id: str
    rev: int
    """修订号：新建是 1，每次写 +1"""
    updated_at: int
    updated_by: Optional[AuthorRef] = None


class RowsDelta(BaseModel):
    """增量（GET /databases/{id}/rows）。"""
    deleted: List[str]
    rows: List[DbRow]
    seq: int


class SampleMessage(BaseModel):
    """一条对话。"""
    content: str
    role: str
    """`user` 或 `assistant`"""


class SamplePatch(BaseModel):
    """改 sample：只改给了的项；给 null 或空字符串是清掉这一项（回到服务器的）。"""
    api_key: Optional[str] = None
    """只能写；读的时候只给 `api_key_set`"""
    base_url: Optional[str] = None
    """OpenAI 兼容接口的地址，如 `https://api.openai.com/v1`"""
    enabled: Optional[bool] = None
    """false = 这个工作区不用 sample"""
    model: Optional[str] = None
    rate: Optional[Dict[str, Any]] = None
    """每人每分钟几次：数字或 `"30/min"`"""


class SampleRequest(BaseModel):
    """页面的请求：`prompt` 和 `messages` 至少给一个（都给时 prompt 接在最后当一条 user 消息）。"""
    images: Optional[List[str]] = None
    """图片（data URL，合计 ≤ 4 MB），跟在最后一条 user 消息里"""
    max_tokens: Optional[int] = None
    """最多写多少 token（不能超过服务器配置的）"""
    messages: Optional[List[SampleMessage]] = None
    prompt: Optional[str] = None
    stream: Optional[bool] = None
    """true：用 SSE 逐段返回"""
    system: Optional[str] = None


class SampleView(BaseModel):
    """接口里的 sample：实际生效的配置，key 只说有没有。"""
    api_key_set: bool
    """有没有 key（key 本身读不出来）"""
    base_url: Optional[str] = None
    enabled: bool
    """页面现在能不能用 sample"""
    model: Optional[str] = None
    overridden: List[str]
    """工作区自己设了哪几项（`enabled`、`base_url`、`model`、`api_key`、`rate`）；空 = 全用服务器的"""
    rate: str
    """每人每分钟几次，如 `30/min`"""


class Sampled(BaseModel):
    """模型写的全文。"""
    text: str


class SaveBody(BaseModel):
    label: Optional[str] = None
    """这一版的名字"""


class SchemaChanged(BaseModel):
    """改完的表结构。"""
    changes: List[Dict[str, Any]]
    """动了哪些属性（`{ op, key, name, … }`）"""
    schema: DbSchema  # pyright: ignore[reportIncompatibleMethodOverride, reportIncompatibleVariableOverride]
    """新的表结构"""
    seq: int
    """这次改动的 seq（历史里撤销用；什么也没变时是现在的 seq）"""
    warnings: Optional[List[str]] = None
    """改了但有问题的地方（比如公式有错）；没有就不给"""


class SchemaOps(BaseModel):
    ops: List[Dict[str, Any]]
    """依次做的改动：`{ op: "add" | "update" | "delete" | "move" | …, … }`，见 docs/phase4-contract.md"""


class SchemaUndone(BaseModel):
    """撤销后的表结构和视图。"""
    schema: DbSchema  # pyright: ignore[reportIncompatibleMethodOverride, reportIncompatibleVariableOverride]
    seq: int
    views: List[DbView]


class SearchResult(BaseModel):
    """一条搜索结果（GET /workspaces/{ws}/search）。"""
    block_id: Optional[str] = None
    blocks: int
    """这个页面命中了几处（标题、正文的段）"""
    db_id: Optional[str] = None
    """行所在的库"""
    icon: Optional[str] = None
    kind: str
    """page / database / row / artifact"""
    page_id: str
    score: float
    snippet: str
    title: str
    updated_at: int


class SearchResults(BaseModel):
    results: List[SearchResult]


class SelectOption(BaseModel):
    """选项。status 的有 `group`：todo / doing / done。"""
    color: str
    group: Optional[str] = None
    id: str
    name: str


class Seq(BaseModel):
    """改完后库的 seq。"""
    seq: int


class SettingsPatch(BaseModel):
    """改设置：只改给了的项。"""
    content_csp_sources: Optional[List[str]] = None
    """作品页面能加载脚本、样式、字体的来源；null = 用服务器的默认，`[]` = 都不许"""
    sample: Optional[SamplePatch] = None
    types_install: Optional[TypesInstall] = None


class ShareView(BaseModel):
    """页面的公开分享链接。"""
    created_at: int
    include_children: bool
    """子页面也公开"""
    indexable: bool
    """允许搜索引擎收录"""
    token: str
    url: str
    """公开的网址（`/s/<token>`）"""


class SignFileUrls(BaseModel):
    """签名地址的请求。"""
    urls: List[str]
    """要签的：文件地址 `/api/v1/files/<id>[/<文件名>]`、转存图片的地址 `/api/v1/media/<hash>`（根相对的或者带域名的，可以带 `?w=`），
    或者只给文件 id。最多 500 个
    """


class SignedFileUrls(BaseModel):
    """签好的地址。"""
    expires_at: int
    """签名什么时候过期（毫秒时间戳）。有效期是 `OAA_SIGNED_URL_TTL`（默认 24 小时），往后凑整到一个刻度（最多一小时）"""
    urls: List[Optional[str]]
    """和请求的 `urls` 一一对应：原来的地址加上 `exp`、`sig`（只给 id 的是 `/api/v1/files/<id>?exp=…&sig=…`）；
    不是本站的文件、不存在、调用者看不到的是 null
    """


class SignupBody(BaseModel):
    email: str
    invite: Optional[str] = None
    """邀请的 token（OAA_SIGNUP=invite 时必须有），注册完直接加入那个工作区"""
    name: Optional[str] = None
    """显示的名字；不给就用邮箱 @ 前面那段"""
    password: str


class StateEntry(BaseModel):
    """共享状态里的一条。"""
    created_by: Optional[AuthorRef] = None
    key: str
    rev: int
    """这个键的修订号，从 1 起，每次写 +1"""
    updated_at: int
    updated_by: Optional[AuthorRef] = None
    value: Any
    """任意 JSON"""


class SuggestionView(BaseModel):
    """一组建议（同一次改动）。"""
    author: AuthorRef
    """提建议的人或 agent：`{ id, name, kind }`"""
    blocks: List[str]
    """涉及的顶层块编号"""
    created_at: int
    """毫秒时间戳"""
    deleted: str
    """删除的字（同上）"""
    id: str
    """建议编号（`s` 开头）"""
    inserted: str
    """插入的字（最多 200 字；不连着的几处用“ … ”隔开）"""


class TextEdit(BaseModel):
    """一处替换：`old_text` 在当时的文件里要恰好出现一次。"""
    new_text: str
    old_text: str


class ThreadList(BaseModel):
    threads: List[ThreadView]


class ThreadView(BaseModel):
    anchor: Optional[Anchor] = None
    comments: List[CommentView]
    created_at: int
    created_by: AuthorRef
    id: str
    page_id: str
    resolved_at: Optional[int] = None
    resolved_by: Optional[AuthorRef] = None


class Ticket(BaseModel):
    """内容票据。"""
    channel: str
    """宿主桥认运行时用的通道号"""
    expires_at: int
    """过期时间（unix 秒）"""
    url: str
    """`index.html` 的完整地址（`{内容域名}/c/{票据}/index.html`）"""
    version: int


class TrashItem(BaseModel):
    deleted_at: int
    deleted_by: Optional[AuthorRef] = None
    icon: Optional[str] = None
    id: str
    kind: str
    parent_id: Optional[str] = None
    parent_title: Optional[str] = None
    """原来在哪个页面下（行是所在的库）"""
    title: str


class TrashList(BaseModel):
    """回收站里的页面、库、行（只列单独删的，新删的在前）。"""
    items: List[TrashItem]
    next_cursor: Optional[str] = None
    """还有下一页时给"""


class TypeContent(BaseModel):
    """type.json 的 `content`：作品自己的内容放在哪里。"""
    index: str
    """主内容文件（作品里的完整路径，在 root 下），建作品时必须有"""
    root: str
    """作品自己的文件只能放在这个目录下（以 `/` 结尾，默认 `content/`）"""
    schema: Optional[str] = None  # pyright: ignore[reportIncompatibleMethodOverride, reportIncompatibleVariableOverride]
    """类型包里主内容文件的 JSON Schema（有的话发布时服务器校验）"""
    template: str
    """类型包里的模板目录（以 `/` 结尾，默认 `template/`）：新建作品时复制进作品"""


class TypeSummary(BaseModel):
    """类型列表里的一项。"""
    builtin: bool
    """内置类型（随服务器带的，不能卸载）"""
    description: I18nText
    icon: Optional[str] = None
    id: str
    installed_at: Optional[int] = None
    installed_by: Optional[AuthorRef] = None
    name: I18nText
    native: bool
    """原生类型（文档、数据库）：新建走它们自己的接口"""
    version: Optional[str] = None
    """最新版本（原生类型是 null）"""
    versions: List[str]
    """装着的所有版本（新的在前；内置类型只有一个，原生类型是空的）"""


class TypeDetail(TypeSummary):
    """类型的详情。"""
    files: List[ArtifactFile]
    """类型的文件"""
    schema: Optional[Dict[str, Any]] = None  # pyright: ignore[reportIncompatibleMethodOverride, reportIncompatibleVariableOverride]
    """主内容文件的 JSON Schema（有的话）"""
    skill: str
    """SKILL.md 原文（给 agent 看的写作说明）"""
    type: Optional[TypeMeta] = None


class TypeList(BaseModel):
    """工作区能用的类型。"""
    can_install: bool
    """调用者能不能装、卸类型（管理员；工作区设置 `types_install` 是 `editors` 时编辑者也能；agent 不能）"""
    types: List[TypeSummary]
    """内置 + 工作区装的 + 原生（文档、数据库），按英文名排"""


class TypeMeta(BaseModel):
    """校验、补全过的 type.json。"""
    capabilities: Dict[str, Any]
    """类型的页面要用的能力（从类型建的作品自动带上）"""
    content: TypeContent
    description: I18nText
    entry: str
    """页面入口（类型包里的 HTML，默认 index.html）"""
    icon: Optional[str] = None
    """图标（一个词，如 kanban，或一个 emoji）"""
    id: str
    """`[a-z0-9-]{2,40}`"""
    name: I18nText
    runtime: str
    """运行时大版本，现在只有 "1"
    """
    version: str
    """semver"""


class TypeRemoved(BaseModel):
    """卸掉的版本。"""
    removed: List[str]


class Undo(BaseModel):
    seq: int
    """要撤销的那次表结构改动"""


class UndoBody(BaseModel):
    seq: int
    """要撤销的那次改动（历史里的 seq）"""


class UnfurlCard(BaseModel):
    """链接卡片。除了 kind / provider / source / url 都可能缺；按 kind 还有别的字段
    （canonical_url、description、site_name、favicon、author、thumbnail、media、published_at、embed；
    上传的文件有 name、mime、size、width、height、blurhash、duration_ms；本站的库有 db_id、view_id、icon、views）。
    """
    kind: str
    """video / post / repo / issue / pull_request / article / image / file / bookmark / database"""
    provider: str
    """youtube / x / github / bilibili / wechat / generic；上传的文件是 upload，本站的库是 oad"""
    source: str
    """api / syndication / oembed / html / url_only"""
    stale: Optional[bool] = None
    """过期了先给旧的，后台在刷新"""
    title: Optional[str] = None
    url: str


class UploadForm(BaseModel):
    """multipart 上传的表单。"""
    file: str
    """文件（文件名取这个字段的 filename）"""


class Uploaded(BaseModel):
    """上传接口的返回。"""
    blurhash: Optional[str] = None
    duration_ms: Optional[int] = None
    height: Optional[int] = None
    id: str
    mime: str
    name: str
    size: int
    url: str
    width: Optional[int] = None


class VersionAuthor(BaseModel):
    """一版里改过的人。"""
    id: str
    kind: PrincipalKind
    name: str


class VersionContent(BaseModel):
    """某一版的内容。"""
    doc: DocNode
    markdown: str
    version: VersionMeta


class VersionDiff(BaseModel):
    blocks: List[BlockDiff]
    """按块的增删改，按新的顺序"""
    from_: int = Field(alias="from")
    to: DiffTo


class VersionList(BaseModel):
    """版本列表，新的在前。"""
    next_cursor: Optional[str] = None
    """还有下一页时给，带上它再取"""
    versions: List[VersionMeta]


class VersionMeta(BaseModel):
    """历史版本（不含快照）。kind：auto（停下来 / 改得多了自动存）、agent（Agent 的一次写入）、restore（恢复）、manual（手动存，带名字）。"""
    authors: List[VersionAuthor]
    created_at: int
    created_by: Optional[str] = None
    id: int
    kind: str
    label: Optional[str] = None
    page_id: str


class VersionView(BaseModel):
    """作品的一个版本。"""
    author: Optional[AuthorRef] = None
    created_at: int
    file_count: int
    files: Optional[List[ArtifactFile]] = None
    """文件清单（按路径排；版本列表里不带）。类型作品只有作品自己的文件（都在类型的 content.root 下）"""
    label: Optional[str] = None
    seq: int
    size: int
    """所有文件合计（字节）"""
    type_version: Optional[str] = None
    """类型作品：发布这一版时用的类型版本（只用来显示）；自由作品是 null"""


class Views(BaseModel):
    """库的全部视图。"""
    views: List[DbView]


class Workspace(BaseModel):
    created_at: int
    icon: Optional[str] = None
    id: str
    name: str


class WriteRowBody(BaseModel):
    data: Dict[str, Any]
    """PATCH：要改的字段（浅合并，值为 null 删掉这个字段）；PUT：整行的数据"""
    if_rev: Optional[int] = None
    """要对上的修订号（PUT 时 0 = 必须是新建）"""


class WsPatch(BaseModel):
    icon: Optional[str] = None
    """图标（emoji 或图片地址）；null = 去掉"""
    name: Optional[str] = None
    """新名字"""


class WsSettingsBody(BaseModel):
    """工作区的设置。"""
    content_csp_default: List[str]
    """服务器的默认（`OAA_CONTENT_CSP_SOURCES`）"""
    content_csp_sources: Optional[List[str]] = None
    """作品页面能加载脚本、样式、字体的来源；null = 用服务器的默认（`content_csp_default`）"""
    sample: SampleView
    """`sample` 能力用的模型：实际生效的配置（没设的项用服务器的 `OAA_LLM_*`）；key 读不出来，只给 `api_key_set`"""
    types_install: TypesInstall
    """谁能装、卸类型"""


AuthMode = Union[Literal["local", "header", "none", "jwt"], str]

DiffTo = Union[int, str]
"""对比的另一头：版本号，或 `"current"`。"""

ErrorCode = Union[Literal["not_found", "bad_request", "unauthorized", "forbidden", "conflict", "gone", "too_large", "too_many_requests", "bad_gateway", "internal", "version_conflict", "edit_not_applied", "rev_conflict", "capability_not_declared", "not_a_document", "forbidden_origin", "row_exists", "limit_reached", "invalid_capabilities", "invalid_type", "unsupported_runtime", "invalid_content", "path_reserved_by_type", "type_exists", "type_in_use", "type_unavailable", "no_agent", "rate_limited", "not_configured", "upstream_error", "would_lock_out", "name_taken"], str]
"""错误码：not_found 404、bad_request 400、unauthorized 401、forbidden 403、conflict 409、gone 410（邀请过期之类）、
too_large 413、too_many_requests 429（带 Retry-After）、bad_gateway 502（去外部网站取东西失败）、internal 500；
作品：version_conflict 409（base_version 不是最新版）、edit_not_applied 422（替换对不上）、rev_conflict 409（状态的修订号对不上）、
capability_not_declared 403（作品没声明这个能力）、not_a_document 409（对作品调了文档的接口）、
forbidden_origin 403（沙箱里的页面，Origin: null，不能调接口）；
M2：row_exists 409（db 新建时 id 已经有了）、limit_reached 409（db 的集合数、行数到上限）、invalid_capabilities 400（声明的库越权）、
no_agent 409（页面请求找不到目标 agent）、rate_limited 429（sample 次数到上限）、not_configured 503（服务器没配模型）、
upstream_error 502（模型服务出错）；
M3 类型：invalid_type 400（类型包不合规）、unsupported_runtime 400（type.json 的 runtime 不认识）、invalid_content 400
（主内容文件不符合类型的 schema，`error.errors`）、path_reserved_by_type 400（类型作品写 content.root 以外的路径）、
type_exists 409（同一版本已装、和内置类型重名）、type_in_use 409（卸载时还有作品在用，`error.count`）、
type_unavailable 409（作品的类型被卸载了，发布时）；
M5：would_lock_out 400（改访问设置后自己就不是 full 了）、name_taken 409（组名重复）。
"""

ExportFormat = Union[Literal["md", "html", "docx"], str]
"""导出格式。"""

General = Union[Literal["workspace", "view", "none"], str]
"""一般访问：工作区成员凭工作区角色能拿到什么。"""

NodeRole = Union[Literal["none", "viewer", "editor", "full"], str]
"""节点角色。"""

Notify = Union[bool, List[str]]
"""评论时叫谁：false = 谁也不叫，`["agent:<id>", ...]` = 只叫这些（不给 / null = 按规则）。"""

PrincipalKind = Union[Literal["user", "agent"], str]

PropType = Union[Literal["title", "text", "number", "select", "multi_select", "status", "date", "person", "checkbox", "url", "email", "phone", "files", "created_time", "updated_time", "created_by", "updated_by", "relation", "rollup", "formula", "unique_id", "button"], str]
"""属性类型。"""

PublishMode = Union[Literal["patch", "replace"], str]
"""发新版本的方式。"""

ViewObj = Dict[str, Any]
"""一个视图（DbView 的样子；id 不给或重复时分配新的，type 不给是 table，name 不给是“视图”）。"""

PutViews = Union[List[ViewObj], Dict[str, Any]]
"""换掉全部视图的正文：视图的数组，或 `{ views: [...] }`。"""

Role = Union[Literal["viewer", "editor", "admin", "owner"], str]

Scope = Union[Literal["read", "write", "admin"], str]

SignupMode = Union[Literal["invite", "open", "off"], str]
"""注册方式。"""

SuggestAction = Union[Literal["accept", "reject"], str]
"""接受还是拒绝。"""

TypesInstall = Union[Literal["admins", "editors"], str]
"""谁能装、卸类型。"""

ViewType = Union[Literal["table", "board", "calendar", "gallery", "list"], str]
"""视图类型。"""


# 工作区事件流里，事件名 → data 的模型（没列的给原始 JSON）
EVENT_MODELS: Dict[str, Type[BaseModel]] = {
    "agent.notification": AgentNotification,
    "artifact.db": ArtifactDbEvent,
    "artifact.state": ArtifactStateEvent,
    "artifact.version": ArtifactVersionEvent,
    "comment.created": CommentCreatedEvent,
    "db.changed": DbChangedEvent,
    "db.schema": DbSchemaEvent,
    "page.created": Page,
    "page.deleted": Page,
    "page.moved": Page,
    "page.purged": PagePurgedEvent,
    "page.suggestions": PageSuggestionsEvent,
    "page.updated": Page,
    "workspace.updated": Workspace,
}

# 互相引用的、引用后面类型别名的：都定义完了再解析一遍
for _m in (
    AccessInput,
    AccessView,
    Ack,
    Acked,
    AddRow,
    AddRows,
    AddedRows,
    Agent,
    AgentList,
    AgentNotes,
    AgentNotification,
    AgentView,
    Anchor,
    ArtifactDbEvent,
    ArtifactFile,
    ArtifactFileList,
    ArtifactList,
    ArtifactStateEvent,
    ArtifactStateList,
    ArtifactTypeRef,
    ArtifactVersionEvent,
    ArtifactVersionList,
    ArtifactView,
    AssetView,
    AuditList,
    AuditRow,
    AuthConfigBody,
    AuthorRef,
    Authors,
    BlockBody,
    BlockContent,
    BlockDiff,
    BlockIds,
    CapabilitiesBody,
    CellChange,
    CellOp,
    CommentCreatedEvent,
    CommentView,
    Content,
    CopyFile,
    CreateAgent,
    CreateArtifactBody,
    CreateGroup,
    CreatePage,
    CreatedAgent,
    DbChangedEvent,
    DbHistory,
    DbHistoryItem,
    DbInfo,
    DbProp,
    DbRow,
    DbSchema,
    DbSchemaEvent,
    DbSort,
    DbUndone,
    DbView,
    Deleted,
    DocMark,
    DocNode,
    EditArtifactBody,
    EditComment,
    ErrorBody,
    ErrorInfo,
    Features,
    FileInput,
    GrantInput,
    GrantView,
    Group,
    GroupDetail,
    GroupList,
    GroupMember,
    I18nText,
    Ids,
    ImportForm,
    Inbox,
    InboxNotification,
    InsertRowBody,
    InstallTypeBody,
    InviteBy,
    InviteInfo,
    InviteList,
    InviteView,
    InviteWorkspace,
    LoginBody,
    Me,
    MePatch,
    MeUser,
    MeWorkspace,
    Member,
    MemberList,
    MemberRole,
    MemberUser,
    NewDb,
    NewInvite,
    NewSecret,
    NewThread,
    NewToken,
    NoteAgent,
    NoteArtifact,
    NoteComment,
    NotePage,
    OidcInfo,
    Page,
    PageList,
    PagePurgedEvent,
    PageSuggestionsEvent,
    PasswordBody,
    PatchAgent,
    PatchGroup,
    PatchPage,
    PatchRows,
    PatchThread,
    Patched,
    Pressed,
    PublishArtifactBody,
    PutContent,
    PutShare,
    PutStateBody,
    QueryGroup,
    QueryReq,
    QueryResult,
    QueryRow,
    ReadCount,
    ReadNotes,
    RelationConf,
    Reply,
    ResolveAll,
    Resolved,
    RestoreArtifactBody,
    Restored,
    RestoredPage,
    RoleBody,
    RollupConf,
    RowList,
    RowView,
    RowsDelta,
    SampleMessage,
    SamplePatch,
    SampleRequest,
    SampleView,
    Sampled,
    SaveBody,
    SchemaChanged,
    SchemaOps,
    SchemaUndone,
    SearchResult,
    SearchResults,
    SelectOption,
    Seq,
    SettingsPatch,
    ShareView,
    SignFileUrls,
    SignedFileUrls,
    SignupBody,
    StateEntry,
    SuggestionView,
    TextEdit,
    ThreadList,
    ThreadView,
    Ticket,
    TrashItem,
    TrashList,
    TypeContent,
    TypeSummary,
    TypeDetail,
    TypeList,
    TypeMeta,
    TypeRemoved,
    Undo,
    UndoBody,
    UnfurlCard,
    UploadForm,
    Uploaded,
    VersionAuthor,
    VersionContent,
    VersionDiff,
    VersionList,
    VersionMeta,
    VersionView,
    Views,
    Workspace,
    WriteRowBody,
    WsPatch,
    WsSettingsBody,
):
    _m.model_rebuild()
del _m
