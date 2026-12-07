//! OpenAPI 3.1：从代码里的 `#[utoipa::path]` 和 `ToSchema` 生成，`GET /api/v1/openapi.json` 给出，也写进 `docs/openapi.json`
//! （`cargo test -p oad-server --test openapi` 检查它和代码一致；`OAD_WRITE_OPENAPI=1` 时重写）。
//! 实时事件（SSE）和 Agent 的 webhook 写在 `webhooks` 里（OpenAPI 3.1 自带的字段）。
use serde::Serialize;
use serde_json::{Value, json};
use utoipa::openapi::security::{ApiKey, ApiKeyValue, HttpAuthScheme, HttpBuilder, SecurityScheme};
use utoipa::{Modify, OpenApi, ToSchema};

/// 统一的错误：`{ error: { code, message, ... } }`。message 按调用者的语言（中文 / 英文）。
/// 有些错误带更多字段，和 code、message 放在一起：`version_conflict` 带 `live_version`；
/// `edit_not_applied` 带 `index`（第几段，从 0 数）和 `reason`（`not_found` / `ambiguous`）；
/// `rev_conflict` 带 `current`（现在的 StateEntry 或 null）；`capability_not_declared` 带 `capability`。
#[derive(Serialize, ToSchema)]
pub struct ErrorBody {
    pub error: ErrorInfo,
}

#[derive(Serialize, ToSchema)]
pub struct ErrorInfo {
    pub code: ErrorCode,
    /// 给人看的原因
    pub message: String,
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
#[derive(Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    NotFound,
    BadRequest,
    Unauthorized,
    Forbidden,
    Conflict,
    Gone,
    TooLarge,
    TooManyRequests,
    BadGateway,
    Internal,
    VersionConflict,
    EditNotApplied,
    RevConflict,
    CapabilityNotDeclared,
    NotADocument,
    ForbiddenOrigin,
    RowExists,
    LimitReached,
    InvalidCapabilities,
    InvalidType,
    UnsupportedRuntime,
    InvalidContent,
    PathReservedByType,
    TypeExists,
    TypeInUse,
    TypeUnavailable,
    NoAgent,
    RateLimited,
    NotConfigured,
    UpstreamError,
    WouldLockOut,
    NameTaken,
}

/// 正文的节点树（和编辑器的 ProseMirror JSON 一样）：`{ type, attrs?, content?, text?, marks? }`。
#[derive(Serialize, ToSchema)]
pub struct DocNode {
    #[serde(rename = "type")]
    pub ty: String,
    /// 没有属性时不给
    #[schema(value_type = Object, required = false)]
    pub attrs: Option<Value>,
    #[schema(no_recursion)]
    pub content: Option<Vec<DocNode>>,
    pub text: Option<String>,
    pub marks: Option<Vec<DocMark>>,
}

#[derive(Serialize, ToSchema)]
pub struct DocMark {
    #[serde(rename = "type")]
    pub ty: String,
    /// 没有属性时不给
    #[schema(value_type = Object, required = false)]
    pub attrs: Option<Value>,
}

/// 人：`{ kind, id, name }`（AuthorRef），认不出的是原样的引用字符串，或者 null。
pub(crate) fn person_or_ref() -> utoipa::openapi::schema::Schema {
    use utoipa::openapi::schema::{ObjectBuilder, OneOfBuilder, Ref, Schema, Type};
    Schema::OneOf(
        OneOfBuilder::new()
            .item(Ref::from_schema_name("AuthorRef"))
            .item(ObjectBuilder::new().schema_type(Type::String))
            .item(ObjectBuilder::new().schema_type(Type::Null))
            .build(),
    )
}

/// 任意 JSON（包括 null）。
pub(crate) fn any_json() -> utoipa::openapi::schema::Object {
    use utoipa::openapi::schema::{Object, SchemaType};
    Object::with_type(SchemaType::AnyValue)
}

struct Security;

impl Modify for Security {
    fn modify(&self, api: &mut utoipa::openapi::OpenApi) {
        let c = api.components.get_or_insert_with(Default::default);
        c.add_security_scheme(
            "bearer",
            SecurityScheme::Http(
                HttpBuilder::new()
                    .scheme(HttpAuthScheme::Bearer)
                    .description(Some(
                        "会话令牌（登录后的 cookie 值）、Agent 的 token（oad_…），或者 OAA_AUTH=jwt 时宿主签的 JWT",
                    ))
                    .build(),
            ),
        );
        c.add_security_scheme(
            "cookie",
            SecurityScheme::ApiKey(ApiKey::Cookie(ApiKeyValue::new(
                oad_core::auth::SESSION_COOKIE,
            ))),
        );
        c.add_security_scheme(
            "header",
            SecurityScheme::ApiKey(ApiKey::Header(ApiKeyValue::with_description(
                "X-OAD-Secret",
                "OAA_AUTH=header：宿主反代带 X-OAD-Secret 和 X-OAD-User-Id / -Name / -Email",
            ))),
        );
        api.security = Some(vec![
            utoipa::openapi::security::SecurityRequirement::new("bearer", Vec::<String>::new()),
            utoipa::openapi::security::SecurityRequirement::new("cookie", Vec::<String>::new()),
            utoipa::openapi::security::SecurityRequirement::new("header", Vec::<String>::new()),
        ]);
    }
}

/// 限流头：每个响应都带 `RateLimit-Limit`、`RateLimit-Remaining`、`RateLimit-Reset`（秒）；超了 429 + `Retry-After`。
struct RateHeaders;

impl Modify for RateHeaders {
    fn modify(&self, api: &mut utoipa::openapi::OpenApi) {
        let mut ext = api.extensions.take().unwrap_or_default();
        ext.merge(
            utoipa::openapi::extensions::ExtensionsBuilder::new()
                .add(
                    "x-rate-limit",
                    json!({
                        "headers": ["RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset"],
                        "exceeded": { "status": 429, "code": "too_many_requests", "header": "Retry-After" },
                        "config": "OAA_RATE_LIMIT（每个调用者每分钟多少次，0 不限）",
                    }),
                )
                .add(
                    "x-pagination",
                    json!({
                        "style": "cursor",
                        "request": ["limit", "cursor"],
                        "response": "next_cursor（没有就是最后一页）",
                    }),
                )
                .build(),
        );
        api.extensions = Some(ext);
    }
}

/// 实时事件和 webhook：写进 OpenAPI 3.1 的 `webhooks`（直接写进最后的 JSON：utoipa 读不回任意类型的 schema）。
fn webhooks() -> Value {
    let mut hooks = serde_json::Map::new();
    let mut add = |name: &str, summary: &str, schema: Value| {
        hooks.insert(
            name.to_string(),
            json!({ "post": {
                "summary": summary,
                "requestBody": { "content": { "application/json": { "schema": schema } } },
                "responses": { "200": { "description": "收到" } }
            }}),
        );
    };
    let page = json!({ "$ref": "#/components/schemas/Page" });
    add(
        "agent.notification",
        "Agent 的 webhook：POST 到 Agent 设的地址；头 X-OAD-Timestamp（毫秒）、X-OAD-Signature: sha256=<hex(HMAC-SHA256(webhook_secret, \"<timestamp>.<body>\"))>、X-OAD-Delivery（通知编号）。回 2xx 算送到，否则退避重试",
        json!({ "$ref": "#/components/schemas/AgentNotification" }),
    );
    add(
        "page.created",
        "SSE（GET /workspaces/{ws}/events）：新建 / 从回收站放回的页面",
        page.clone(),
    );
    add(
        "page.updated",
        "SSE：页面改了标题、图标（行的标题改了也有，kind = row）",
        page.clone(),
    );
    add("page.moved", "SSE：页面挪了位置", page.clone());
    add("page.deleted", "SSE：页面进了回收站（行不发）", page);
    add(
        "page.purged",
        "SSE：页面彻底删了",
        json!({ "type": "object", "properties": { "id": { "type": "string" } } }),
    );
    add(
        "db.changed",
        "SSE：库的行变了，拉 rows?since=",
        json!({ "type": "object", "properties": { "db_id": { "type": "string" }, "seq": { "type": "integer" } } }),
    );
    add(
        "db.schema",
        "SSE：库的表结构或视图变了",
        json!({ "type": "object", "properties": { "db_id": { "type": "string" } } }),
    );
    add(
        "workspace.updated",
        "SSE：工作区改了名字、图标",
        json!({ "$ref": "#/components/schemas/Workspace" }),
    );
    add(
        "comment.created",
        "SSE：新评论",
        json!({ "type": "object", "properties": {
        "page_id": { "type": "string" }, "thread_id": { "type": "string" }, "comment_id": { "type": "string" },
        "thread": { "$ref": "#/components/schemas/ThreadView" } } }),
    );
    add(
        "comment.updated",
        "SSE：评论改了",
        json!({ "type": "object" }),
    );
    add(
        "comment.deleted",
        "SSE：评论删了",
        json!({ "type": "object" }),
    );
    add(
        "thread.updated",
        "SSE：评论串解决 / 重新打开",
        json!({ "type": "object" }),
    );
    add(
        "notification",
        "SSE：给本人的通知（收件箱）",
        json!({ "type": "object" }),
    );
    let by = json!({ "type": "object", "properties": {
        "id": { "type": "string" }, "name": { "type": "string" }, "kind": { "type": "string" } } });
    add(
        "artifact.version",
        "SSE：作品发了新版本（发布、改、恢复）",
        json!({ "type": "object", "properties": {
        "page_id": { "type": "string" }, "seq": { "type": "integer" }, "author": by } }),
    );
    add(
        "artifact.state",
        "SSE：作品的共享状态改了；写入时带 created_by（建这个键的人），value 序列化后不超过 8 KB 才带，删掉时 deleted 为 true",
        json!({ "type": "object", "properties": {
        "page_id": { "type": "string" }, "key": { "type": "string" }, "rev": { "type": "integer" },
        "value": {}, "deleted": { "type": "boolean" }, "created_by": by, "by": by } }),
    );
    add(
        "artifact.db",
        "SSE：作品 db 的一行变了（新建、改、删）。按集合的读规则过滤：own 只发给行的主人和对作品有编辑权限的人，\
editors 只发给有编辑权限的人，none 和没声明的集合只发给 agent。删掉时 deleted 为 true；没删且数据序列化后不超过 8 KB 时带整行 row",
        json!({ "type": "object", "properties": {
        "page_id": { "type": "string" }, "collection": { "type": "string" }, "id": { "type": "string" },
        "rev": { "type": "integer" }, "deleted": { "type": "boolean" },
        "row": { "$ref": "#/components/schemas/RowView" }, "by": by } }),
    );
    add(
        "page.suggestions",
        "SSE：页面的修订建议被接受或拒绝了（ids 是处理了的建议编号，action 是 accept / reject）",
        json!({ "type": "object", "properties": {
        "page_id": { "type": "string" }, "ids": { "type": "array", "items": { "type": "string" } },
        "action": { "type": "string", "enum": ["accept", "reject"] }, "by": by } }),
    );
    add(
        "resync",
        "SSE：落下了事件，重新拉列表",
        json!({ "type": "object" }),
    );
    Value::Object(hooks)
}

/// Agent 收到的一条通知（webhook 的正文；长轮询 / SSE 取到的也是这样）。
#[derive(Serialize, ToSchema)]
pub struct AgentNotification {
    /// 通知编号（处理完带回来当 after / cursor）
    pub id: i64,
    pub created_at: i64,
    /// comment（评论、页面请求）/ suggestion（它提的修订建议被接受或拒绝了）
    #[serde(rename = "type")]
    pub kind: String,
    pub agent: NoteAgent,
    pub page: NotePage,
    /// 评论串（type 是 comment 时才有）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    /// 评论（type 是 comment 时才有）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment: Option<NoteComment>,
    /// 评论挂在哪一块上（对整页的评论是 null）
    pub block_id: Option<String>,
    /// 选中的原文
    pub quote: Option<String>,
    /// 一段可以直接当消息发给 Agent 的话（按 Agent 的语言）
    pub prompt: String,
    /// 评论在作品上时才有：作品编号和最新版本号
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artifact: Option<NoteArtifact>,
    /// 评论在作品上时才有：页面给的锚点数据（任意 JSON），没有是 null
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(value_type = Option<Object>)]
    pub anchor: Option<Value>,
    /// type 是 suggestion 时才有：哪一页
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_id: Option<String>,
    /// type 是 suggestion 时才有：这次处理了它提的哪些建议（编号）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ids: Option<Vec<String>>,
    /// type 是 suggestion 时才有：accept / reject
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    /// type 是 suggestion 时才有：谁处理的，`{ kind, id, name }`
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(value_type = Option<Object>)]
    pub by: Option<Value>,
}

#[derive(Serialize, ToSchema)]
pub struct NoteArtifact {
    pub id: String,
    pub live_version: i64,
}

#[derive(Serialize, ToSchema)]
pub struct NoteAgent {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, ToSchema)]
pub struct NotePage {
    pub id: String,
    pub title: String,
    pub url: String,
}

#[derive(Serialize, ToSchema)]
pub struct NoteComment {
    pub id: String,
    /// `{ kind, id, name }`
    #[schema(value_type = Object)]
    pub author: Value,
    pub body: String,
}

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Open Agent Artifacts",
        description = "团队和 AI agent 共用的作品库。接口都在 /api/v1 下；Agent 也可以用 MCP（/mcp）。",
        license(name = "MIT OR Apache-2.0")
    ),
    servers((url = "/api/v1")),
    modifiers(&Security, &RateHeaders),
    components(schemas(ErrorBody, ErrorInfo, ErrorCode, DocNode, DocMark, AgentNotification, NoteAgent, NotePage, NoteComment, NoteArtifact))
)]
pub struct ApiDoc;

/// 各模块的接口合在一起（每个模块一个 `Doc`）。
pub fn openapi() -> utoipa::openapi::OpenApi {
    let mut api = ApiDoc::openapi();
    for part in [
        crate::api::Doc::openapi(),
        crate::artifacts::Doc::openapi(),
        crate::types::Doc::openapi(),
        crate::artifact_db::Doc::openapi(),
        crate::sample::Doc::openapi(),
        crate::collab::Doc::openapi(),
        crate::files::Doc::openapi(),
        crate::dbs::Doc::openapi(),
        crate::history::Doc::openapi(),
        crate::trash::Doc::openapi(),
        crate::members::Doc::openapi(),
        crate::share::Doc::openapi(),
        crate::suggestions::Doc::openapi(),
        crate::transfer::Doc::openapi(),
        crate::access::Doc::openapi(),
        crate::oidc::Doc::openapi(),
        crate::audit::Doc::openapi(),
        crate::wsettings::Doc::openapi(),
    ] {
        api.merge(part);
    }
    api
}

/// 整份 OpenAPI（JSON），键按字母排，方便比较。
pub fn spec() -> Value {
    let mut v = serde_json::to_value(openapi()).unwrap_or_default();
    v["webhooks"] = webhooks();
    tidy(&mut v);
    sort(v)
}

/// 补上规范要求的字段：每个响应要有 description、每个操作要有 summary、operationId 不能重复。
fn tidy(v: &mut Value) {
    let reason = |code: &str| match code {
        "101" => "升级成 WebSocket",
        "200" => "成功",
        "201" => "建好了",
        "204" => "成功，没有内容",
        "206" => "一段内容（Range）",
        "304" => "没变（ETag）",
        "400" => "参数不对",
        "401" => "没有登录",
        "403" => "没有权限",
        "404" => "找不到",
        "409" => "冲突",
        "410" => "已失效",
        "413" => "太大",
        "416" => "Range 不对",
        "422" => "没改成",
        "429" => "请求太多",
        "502" => "外部网站出错",
        _ => "响应",
    };
    let mut seen: std::collections::HashMap<String, usize> = Default::default();
    for section in ["paths", "webhooks"] {
        let Some(paths) = v[section].as_object_mut() else {
            continue;
        };
        for (path, ops) in paths.iter_mut() {
            let Some(ops) = ops.as_object_mut() else {
                continue;
            };
            for (method, op) in ops.iter_mut() {
                if let Some(rs) = op["responses"].as_object_mut() {
                    for (code, r) in rs.iter_mut() {
                        if r.get("description").is_none() {
                            r["description"] = json!(reason(code));
                        }
                    }
                }
                if op.get("summary").is_none() {
                    let s = op
                        .get("description")
                        .and_then(Value::as_str)
                        .and_then(|d| d.lines().next())
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("{} {path}", method.to_uppercase()));
                    op["summary"] = json!(s);
                }
                let id = op
                    .get("operationId")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .unwrap_or_else(|| {
                        path.replace(['.', '/', '{', '}'], "_")
                            .trim_matches('_')
                            .to_string()
                    });
                *seen.entry(id).or_default() += 1;
            }
        }
    }
    // 重复的 operationId 前面加上标签
    for section in ["paths", "webhooks"] {
        let Some(paths) = v[section].as_object_mut() else {
            continue;
        };
        for (path, ops) in paths.iter_mut() {
            let Some(ops) = ops.as_object_mut() else {
                continue;
            };
            for (_, op) in ops.iter_mut() {
                let id = op
                    .get("operationId")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .unwrap_or_else(|| {
                        path.replace(['.', '/', '{', '}'], "_")
                            .trim_matches('_')
                            .to_string()
                    });
                let id = if seen.get(&id).copied().unwrap_or(0) > 1 {
                    let tag = op["tags"][0].as_str().unwrap_or(section);
                    format!("{tag}_{id}")
                } else {
                    id
                };
                op["operationId"] = json!(id);
            }
        }
    }
    v["info"]["license"]["identifier"] = json!("MIT OR Apache-2.0");
}

fn sort(v: Value) -> Value {
    match v {
        Value::Object(m) => {
            let mut keys: Vec<_> = m.into_iter().collect();
            keys.sort_by(|a, b| a.0.cmp(&b.0));
            Value::Object(keys.into_iter().map(|(k, v)| (k, sort(v))).collect())
        }
        Value::Array(a) => Value::Array(a.into_iter().map(sort).collect()),
        v => v,
    }
}
