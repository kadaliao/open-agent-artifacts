//! 领域逻辑：页面树、正文（CRDT）、登录、事件。不含 HTTP，HTTP 在 oad-server。
//!
//! 可替换的部分是 trait：[`Storage`]（首版 SQLite）、[`AuthProvider`]（内置账号 / 可信请求头 / 不登录）。
pub mod access;
pub mod agents;
pub mod artifact_db;
pub mod artifacts;
pub mod audit;
pub mod auth;
pub mod blob;
pub mod comments;
pub mod db;
pub mod dbcsv;
pub mod dbdoc;
pub mod dbengine;
pub mod dbschema;
pub mod docx;
pub mod env;
mod error;
pub mod events;
pub mod filehome;
pub mod groups;
pub mod history;
pub mod hub;
pub mod i18n;
pub mod ids;
pub mod jwt;
pub mod media;
pub mod mem;
pub mod members;
pub mod model;
pub mod notify;
pub mod oidc;
pub mod position;
pub mod s3;
pub mod sample;
pub mod search;
pub mod share;
pub mod signed;
pub mod ssrf;
pub mod storage;
pub mod suggestions;
#[doc(hidden)]
pub mod testhook;
pub mod transfer;
pub mod trash;
pub mod tree;
pub mod types;
pub mod tz;
pub mod unfurl;
pub mod wsettings;

pub use auth::{AuthMode, AuthProvider, AuthRequest};
pub use blob::{BlobStore, FsBlobs, MemBlobs};
pub use comments::{Anchor, AuthorRef, CommentView, NotifySpec, ThreadView};
pub use error::{Error, Result};
pub use events::{Event, EventKind, Events};
pub use hub::{DocHub, HubConfig, Targets, Writer};
pub use model::*;
pub use notify::{Notifier, NotifyConfig};
pub use oad_doc::{Node, PageDoc};
pub use storage::Storage;
pub use suggestions::{EditMode, Pick, SuggestAction, SuggestionView};

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

pub const DEFAULT_WORKSPACE: &str = "默认工作区";

/// 对作品做文档的操作。
/// 对调用者不一定看得到的节点（删除、彻底删除时挪走、拆出来的子树）做的操作出错时，换成不带编号的说法
/// （M5 安全修复第二轮：错误里不能出现调用者看不到的节点编号）。
pub(crate) fn conceal(e: Error) -> Error {
    match e {
        Error::NotFound(_) | Error::BadRequest(_) | Error::Conflict(_) | Error::Forbidden(_) => {
            Error::Conflict("页面树刚被改过，请重试".into())
        }
        e => e,
    }
}

pub fn not_a_document(id: &str) -> Error {
    Error::coded(
        409,
        "not_a_document",
        format!("{id} 是作品，不是文档：用 /artifacts/{id}（MCP 用 read_artifact）"),
        serde_json::Value::Null,
    )
}
const LOCAL_USER_EMAIL: &str = "local@localhost";

/// 文件和链接解析的配置。
#[derive(Clone)]
pub struct MediaConfig {
    pub blobs: Arc<dyn BlobStore>,
    /// 抓外部网页、图片：超时、代理（`OAA_FETCH_PROXY`）、允许的内网网段（测试、本机开发）。
    pub fetch: oad_unfurl::FetchConfig,
    /// 上传上限（字节）。
    pub max_upload: usize,
    /// 开不开链接解析（默认开）。
    pub unfurl: bool,
    /// 搜索索引的目录（`OAA_DATA_DIR/search`）；不给放内存里，每次启动重建。
    pub search_dir: Option<std::path::PathBuf>,
}

impl Default for MediaConfig {
    fn default() -> Self {
        MediaConfig {
            blobs: Arc::new(MemBlobs::default()),
            fetch: oad_unfurl::FetchConfig::default(),
            max_upload: 100 << 20,
            unfurl: true,
            search_dir: None,
        }
    }
}

/// 登录方式的配置。
#[derive(Clone)]
pub enum AuthConfig {
    Local,
    Header {
        secret: String,
    },
    None,
    Jwt(jwt::JwtConfig),
    /// 宿主自己的实现（Rust 服务把 oad-server 挂进自己的 axum 时用：宿主已经知道用户是谁）。
    /// 返回的 Principal 要是存储里有的用户（`Storage::create_user` / `user_by_external` 建、找），进工作区用 [`join_default`]。
    Custom(Arc<dyn AuthProvider>),
}

impl std::fmt::Debug for AuthConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AuthConfig::Local => f.write_str("Local"),
            AuthConfig::Header { .. } => f.write_str("Header"),
            AuthConfig::None => f.write_str("None"),
            AuthConfig::Jwt(_) => f.write_str("Jwt"),
            AuthConfig::Custom(_) => f.write_str("Custom"),
        }
    }
}

/// 翻页的 cursor（上一页给的 next_cursor，是个数）。
pub fn parse_cursor(c: Option<&str>) -> Result<Option<i64>> {
    match c.map(str::trim).filter(|c| !c.is_empty()) {
        None => Ok(None),
        Some(c) => c
            .parse::<i64>()
            .map(Some)
            .map_err(|_| Error::BadRequest("cursor 不对：用上一页给的 next_cursor".into())),
    }
}

/// 把用户加进默认工作区：工作区里还没人就当所有者，否则是编辑者。已经是成员的不动。
pub async fn join_default(
    storage: &dyn Storage,
    workspace_id: &str,
    user_id: &str,
) -> Result<Role> {
    if let Some(r) = storage.member_role(workspace_id, user_id).await? {
        return Ok(r);
    }
    let first = storage.count_users().await? <= 1;
    let role = if first { Role::Owner } else { Role::Editor };
    storage.set_member(workspace_id, user_id, role).await?;
    Ok(role)
}

/// 默认工作区：第一个；还没有就建一个。
pub async fn default_workspace(storage: &dyn Storage) -> Result<Workspace> {
    match storage.workspaces().await?.into_iter().next() {
        Some(w) => Ok(w),
        None => storage.create_workspace(DEFAULT_WORKSPACE).await,
    }
}

/// 建内置账号用户（带密码），加进工作区：给了 role 就是这个角色，否则按 [`join_default`]。返回用户和角色。
/// 只用存储（不记审计，审计由调用方记 `member.joined`）：命令行 `user add` 不开 `Core`，服务器在跑时也能用。
pub async fn add_user(
    storage: &dyn Storage,
    workspace_id: &str,
    email: &str,
    name: &str,
    password: &str,
    role: Option<Role>,
) -> Result<(User, Role)> {
    let email = email.trim();
    if email.is_empty() || !email.contains('@') {
        return Err(Error::BadRequest("邮箱格式不对".into()));
    }
    if password.len() < 8 {
        return Err(Error::BadRequest("密码至少 8 位".into()));
    }
    let user = storage
        .create_user(NewUser {
            name: if name.is_empty() {
                email.split('@').next().unwrap_or(email).into()
            } else {
                name.into()
            },
            email: Some(email.into()),
            password_hash: Some(auth::hash_password(password).await?),
            external_id: None,
            kind: PrincipalKind::User,
        })
        .await
        .map_err(|e| match e {
            Error::Conflict(_) => Error::Conflict(format!("邮箱 {email} 已经注册过")),
            e => e,
        })?;
    let role = match role {
        Some(r) => {
            storage.set_member(workspace_id, &user.id, r).await?;
            r
        }
        None => join_default(storage, workspace_id, &user.id).await?,
    };
    Ok((user, role))
}

/// [`add_user`] 之后记的审计（`member.joined`，`via: admin`）。
pub fn user_added(workspace_id: &str, user: &User, role: Role) -> audit::Entry {
    audit::Entry::new(workspace_id, "member.joined")
        .target("user", &user.id, Some(&user.name))
        .detail(serde_json::json!({ "via": "admin", "role": role.as_str() }))
}

pub struct Core {
    pub storage: Arc<dyn Storage>,
    pub hub: DocHub,
    pub events: Events,
    pub auth: Arc<dyn AuthProvider>,
    /// 默认工作区（新用户加进这里）。
    pub default_workspace: Workspace,
    /// 通知：存、投 webhook、叫醒等着的。
    pub notes: Arc<Notifier>,
    /// 文件和图片。
    pub media: Arc<media::Media>,
    /// 链接解析（没开时为 None）。
    pub unfurls: Option<Arc<unfurl::UnfurlService>>,
    /// 全文搜索。
    pub search: Arc<search::SearchService>,
    /// 关机信号：SSE、WebSocket 等长连接看到它就结束，HTTP 服务才能停下来。
    shutdown: tokio::sync::watch::Sender<bool>,
    /// Agent 最后一次记使用时间的时刻（少写库）。
    touched: Mutex<HashMap<String, i64>>,
    /// 数据库的计算引擎（缓存）。
    pub dbcache: dbengine::DbCache,
    /// 服务器的时区（数据库算“今天”、相对日期、创建时间的显示）：`OAA_TZ`（IANA 名字）> 系统的。
    pub timezone: jiff::tz::TimeZone,
    /// 本地登录模式下怎么注册（`OAA_SIGNUP`），见 [`Core::signup_mode`]。
    signup: std::sync::atomic::AtomicU8,
    /// 签文件地址（`?exp=&sig=`）的密钥，见 [`signed`]。
    pub signer: signed::UrlSigner,
    /// 作品的限制、票据校验的缓存，见 [`artifacts`]。
    pub artifacts: artifacts::Artifacts,
    /// 内置的作品类型（服务器启动时设），见 [`types`]。
    pub types: types::Types,
    /// 访问控制的索引和代次，见 [`access`]。
    pub access: Arc<access::AccessHub>,
    /// M5：审计日志的写入队列，见 [`audit`]。
    pub audit_log: audit::AuditLog,
    /// M5：按工作区的管理员设置（缓存），见 [`wsettings`]。
    pub wsettings: wsettings::WsSettings,
    /// M5：OIDC 登录（没配是空的），见 [`oidc`]。
    pub oidc: oidc::OidcSlot,
    /// 按工作区的树锁（M5 安全修复第二轮），见 [`Core::tree_lock`]。
    tree_locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// 测试钩子（平时不挂），见 [`testhook`]。后台任务（彻底删除后删文件存储里的内容）也用，所以是 Arc。
    #[doc(hidden)]
    pub pauses: Arc<testhook::Pauses>,
    /// 公开分享建了、改了设置、撤掉了就加一（公开链接的实时事件流据此重新检查，见 [`Core::share_watch`]）。
    share_changes: tokio::sync::watch::Sender<u64>,
}

/// 页面属性的修改。`Option<Option<_>>`：外层 None = 不改，Some(None) = 清空。
#[derive(Default, Debug)]
pub struct PagePatch {
    pub title: Option<String>,
    pub icon: Option<Option<String>>,
    /// 移动：新的父页面（Some(None) = 移到根）。
    pub parent_id: Option<Option<String>>,
    /// 移动：同级里排在它前面的页面（Some(None) = 放最前）。给了 parent_id 没给 after 就放最后。
    pub after: Option<Option<String>>,
}

impl Core {
    /// 建好各部分；没有工作区时建默认工作区，不登录模式下建本机用户。
    pub async fn open(
        storage: Arc<dyn Storage>,
        auth: AuthConfig,
        hub: HubConfig,
    ) -> Result<Arc<Core>> {
        Self::open_with(storage, auth, hub, NotifyConfig::default()).await
    }

    /// 同 [`Core::open`]，带通知的配置。会起一个后台任务投 webhook、清旧通知，关机时停。
    pub async fn open_with(
        storage: Arc<dyn Storage>,
        auth: AuthConfig,
        hub: HubConfig,
        notify: NotifyConfig,
    ) -> Result<Arc<Core>> {
        Self::open_full(storage, auth, hub, notify, MediaConfig::default()).await
    }

    /// 全部配置：再加上文件存哪、链接解析怎么抓。
    pub async fn open_full(
        storage: Arc<dyn Storage>,
        auth: AuthConfig,
        hub: HubConfig,
        notify: NotifyConfig,
        media_cfg: MediaConfig,
    ) -> Result<Arc<Core>> {
        let default_workspace = default_workspace(storage.as_ref()).await?;
        // 访问索引：JWT 登录按 claims 改了成员角色时也要让它加代次（长连接重新判断）
        let access = Arc::new(access::AccessHub::default());
        let provider: Arc<dyn AuthProvider> = match auth {
            AuthConfig::Local => Arc::new(auth::LocalAuth::new(storage.clone())),
            AuthConfig::Custom(p) => p,
            AuthConfig::Header { secret } => Arc::new(auth::HeaderAuth::new(
                storage.clone(),
                secret,
                default_workspace.id.clone(),
            )),
            AuthConfig::Jwt(cfg) => Arc::new(jwt::JwtAuth::new(
                storage.clone(),
                cfg,
                default_workspace.id.clone(),
                access.clone(),
            )?),
            AuthConfig::None => {
                let user = match storage.user_by_email(LOCAL_USER_EMAIL).await? {
                    Some((u, _)) => u,
                    None => {
                        storage
                            .create_user(NewUser {
                                name: "本机用户".into(),
                                email: Some(LOCAL_USER_EMAIL.into()),
                                password_hash: None,
                                external_id: None,
                                kind: PrincipalKind::User,
                            })
                            .await?
                    }
                };
                storage
                    .set_member(&default_workspace.id, &user.id, Role::Owner)
                    .await?;
                Arc::new(auth::NoAuth::new(&user))
            }
        };
        let signer = signed::UrlSigner::load(storage.as_ref()).await?;
        let events = Events::default();
        let notes = Notifier::new(storage.clone(), events.clone(), notify);
        let fetcher = oad_unfurl::Fetcher::new(media_cfg.fetch.clone())
            .map_err(|e| Error::Internal(e.to_string()))?;
        let media = Arc::new(media::Media::new(
            storage.clone(),
            media_cfg.blobs.clone(),
            fetcher,
            media_cfg.max_upload,
        ));
        let unfurls = if media_cfg.unfurl {
            let u = oad_unfurl::Unfurler::new(media_cfg.fetch.clone())
                .map_err(|e| Error::Internal(e.to_string()))?;
            Some(unfurl::UnfurlService::new(
                storage.clone(),
                media.clone(),
                u,
            ))
        } else {
            None
        };
        let hub = DocHub::new(storage.clone(), events.clone(), hub);
        if let Some(u) = &unfurls {
            hub.set_prefetch(u.prefetch_sink());
        }
        let (stop_tx, _) = tokio::sync::watch::channel(false);
        let mut stop_rx = stop_tx.subscribe();
        let (search, index_sink) = search::SearchService::start(
            media_cfg.search_dir.as_deref(),
            storage.clone(),
            media_cfg.blobs.clone(),
            events.subscribe(),
            async move {
                let _ = stop_rx.wait_for(|s| *s).await;
            },
        )?;
        hub.set_indexer(index_sink);
        let storage_for_audit = storage.clone();
        let core = Arc::new(Core {
            search,
            hub,
            media,
            unfurls,
            storage,
            events,
            auth: provider,
            default_workspace,
            notes: notes.clone(),
            shutdown: stop_tx,
            touched: Mutex::new(HashMap::new()),
            dbcache: Default::default(),
            timezone: tz::server_tz(),
            signup: std::sync::atomic::AtomicU8::new(members::SignupMode::from_env() as u8),
            signer,
            artifacts: Default::default(),
            types: Default::default(),
            access,
            audit_log: audit::AuditLog::start(storage_for_audit),
            wsettings: Default::default(),
            oidc: Default::default(),
            tree_locks: Default::default(),
            pauses: Default::default(),
            share_changes: tokio::sync::watch::channel(0).0,
        });
        notes.attach(&core);
        // 从 M5 之前的版本升级：补记库格子的引用、回填文件的归属（只做一次）。做完再接请求，
        // 不然刚升级的那一阵，已有的文件只有上传者和管理员能读。失败了记日志、照常启动，下次启动再做
        if let Err(e) = core.upgrade_file_access().await {
            tracing::warn!("升级时回填文件的归属失败（下次启动再做）：{e}");
        }
        tokio::spawn(notes.run(Box::pin(core.on_shutdown())));
        core.spawn_trash_purger();
        core.spawn_audit_purger();
        Ok(core)
    }

    /// 建内置账号用户（带密码），加进默认工作区。
    pub async fn add_user(
        &self,
        email: &str,
        name: &str,
        password: &str,
        role: Option<Role>,
    ) -> Result<User> {
        let ws = &self.default_workspace.id;
        let (user, role) = add_user(&*self.storage, ws, email, name, password, role).await?;
        self.audit(user_added(ws, &user, role));
        Ok(user)
    }

    /// 首次启动：还没有用户时用给定的邮箱密码建管理员。返回是否建了。
    /// 某人看日期用的时区。现在都是服务器的；以后按人 / Agent 的偏好（users.timezone）。
    pub fn timezone_for(&self, _who: Option<&Principal>) -> jiff::tz::TimeZone {
        self.timezone.clone()
    }

    /// 现在的时钟（数据库引擎用）：服务器时区在此刻的偏移。
    pub fn db_clock(&self) -> oad_db::Clock {
        let now = oad_db::Clock::system().now_ms;
        oad_db::Clock::new(now, tz::offset_minutes(&self.timezone, now))
    }

    pub async fn ensure_admin(&self, email: &str, password: &str) -> Result<bool> {
        if self.storage.count_users().await? > 0 {
            return Ok(false);
        }
        self.add_user(email, "", password, Some(Role::Owner))
            .await?;
        Ok(true)
    }

    /// 在工作区里的角色；不是成员报 forbidden。
    pub async fn role(&self, workspace_id: &str, who: &Principal) -> Result<Role> {
        self.storage
            .member_role(workspace_id, &who.user_id)
            .await?
            .ok_or_else(|| Error::Forbidden("不是这个工作区的成员".into()))
    }

    /// 一个工作区的树锁（M5 安全修复第二轮）。会改树结构（建、移动、删除、放回、彻底删除）或者访问设置（`set_access`、
    /// 组和组员、成员的角色）的操作，检查和写入都在持锁时做：同一个工作区里一次只做一个，检查时看到的就是写入时的样子。
    /// 这些操作很少，串行不影响性能。HTTP 和 MCP 都经过 Core 的这些方法，所以都走这把锁。
    /// 不可重入：持锁时不要再调会拿这把锁的公开方法。
    pub async fn tree_lock(&self, workspace_id: &str) -> tokio::sync::OwnedMutexGuard<()> {
        let m = self
            .tree_locks
            .lock()
            .unwrap()
            .entry(workspace_id.to_string())
            .or_default()
            .clone();
        m.lock_owned().await
    }

    /// 节点所在工作区的树锁。节点不存在时不锁（调用方接着做自己的检查，照常报不存在）。
    pub(crate) async fn tree_lock_for(
        &self,
        id: &str,
    ) -> Result<Option<tokio::sync::OwnedMutexGuard<()>>> {
        Ok(match self.storage.page(id).await? {
            Some(p) => Some(self.tree_lock(&p.workspace_id).await),
            None => None,
        })
    }

    /// 同上，先查调用者是不是节点所在工作区的成员（M5 安全修复第三轮）：不是成员不在别人的树锁上排队，
    /// 和节点不存在一样马上报 404（报错一样，看不出这个编号在不在）。完整的检查照旧在锁里做。
    pub(crate) async fn tree_lock_member(
        &self,
        id: &str,
        who: &Principal,
    ) -> Result<tokio::sync::OwnedMutexGuard<()>> {
        let missing = || Error::NotFound(format!("页面 {id} 不存在"));
        let p = self.storage.page(id).await?.ok_or_else(missing)?;
        if self
            .storage
            .member_role(&p.workspace_id, &who.user_id)
            .await?
            .is_none()
        {
            return Err(missing());
        }
        Ok(self.tree_lock(&p.workspace_id).await)
    }

    pub async fn require(&self, workspace_id: &str, who: &Principal, write: bool) -> Result<Role> {
        let role = self.role(workspace_id, who).await?;
        if write && !role.can_write() {
            return Err(Error::Forbidden("只读权限".into()));
        }
        Ok(role)
    }

    /// 页面（不含回收站里的）和调用者的角色。
    ///
    /// 按节点的访问设置检查（见 [`access`]）：看不到和不存在一样报 404；能看不能写报 403。
    /// 返回的角色是调用者在这个节点上的角色，用工作区角色的样子表示（[`access::NodeRole::as_role`]）。
    pub async fn page_for(&self, id: &str, who: &Principal, write: bool) -> Result<(Page, Role)> {
        let need = if write {
            access::NodeRole::Editor
        } else {
            access::NodeRole::Viewer
        };
        let (page, role) = self.node_for(id, who, need).await?;
        Ok((page, role.as_role()))
    }

    /// 文档页面（作品不是：409 `not_a_document`，作品用 `/artifacts/{id}`）。
    pub async fn doc_for(&self, id: &str, who: &Principal, write: bool) -> Result<(Page, Role)> {
        let (page, role) = self.page_for(id, who, write).await?;
        if page.kind == artifacts::KIND {
            return Err(not_a_document(id));
        }
        Ok((page, role))
    }

    /// 侧栏的页面：只给看得到的，带上 access、my_role、orphan（见 [`Core::visible_pages`]）。
    pub async fn list_pages(&self, workspace_id: &str, who: &Principal) -> Result<Vec<Page>> {
        // 工作区角色只取一次（subject 里取了；不是成员时再走 require 报 403，和以前一样）
        let Some(s) = self.subject(workspace_id, who).await? else {
            self.require(workspace_id, who, false).await?;
            return Ok(Vec::new());
        };
        let pages = self.storage.pages(workspace_id).await?;
        self.visible_pages_as(workspace_id, &s, pages).await
    }

    pub async fn create_page(
        &self,
        workspace_id: &str,
        who: &Principal,
        parent_id: Option<String>,
        after: Option<String>,
        title: Option<String>,
        icon: Option<String>,
    ) -> Result<Page> {
        let _tree = self
            .check_place(workspace_id, who, parent_id.as_deref())
            .await?;
        let title = title.unwrap_or_default();
        // 正文的初始状态：标题写进 Y.Text "title"，和 pages.title 一致
        let doc = PageDoc::new(oad_doc::server_client_id());
        doc.set_title(&title);
        let page = self
            .storage
            .create_page(NewPage {
                workspace_id: workspace_id.into(),
                parent_id,
                place: after.map(Placement::After).unwrap_or(Placement::Last),
                title,
                icon,
                created_by: Some(who.user_id.clone()),
                initial_state: doc.encode_state(),
                kind: "page".into(),
            })
            .await?;
        self.access.note_page(&page);
        self.events.page(EventKind::Created, page.clone());
        Ok(page)
    }

    pub async fn update_page(&self, id: &str, who: &Principal, patch: PagePatch) -> Result<Page> {
        let (mut page, _) = self.page_for(id, who, true).await?;
        if let Some(title) = patch.title {
            // 标题在正文文档里，写进去后由同步中心同步到 pages.title（并发 page.updated）
            self.hub.set_title(id, title).await?;
        }
        if patch.icon.is_some() {
            page = self.storage.update_page(id, None, patch.icon).await?;
            self.events.page(EventKind::Updated, page.clone());
        }
        if patch.parent_id.is_some() || patch.after.is_some() {
            // 移动：检查和写入在树锁里（M5 安全修复第二轮），拿到锁以后重新读一遍
            let _tree = self.tree_lock(&page.workspace_id).await;
            page = self.page_for(id, who, true).await?.0;
            let parent = patch.parent_id.unwrap_or_else(|| page.parent_id.clone());
            let place = match patch.after {
                None => Placement::Last,
                Some(None) => Placement::First,
                Some(Some(a)) => Placement::After(a),
            };
            // 换了上级：新上级要 editor（顶层看工作区角色），原来的上级也要 editor
            let reparent = parent != page.parent_id;
            if reparent {
                self.check_place_in(&page.workspace_id, who, parent.as_deref())
                    .await?;
                if let Some(old) = &page.parent_id {
                    self.node_for(old, who, access::NodeRole::Editor)
                        .await
                        .map_err(|e| match e {
                            Error::NotFound(_) => {
                                Error::Forbidden("没有原来上级的编辑权限，不能移走".into())
                            }
                            e => e,
                        })?;
                } else {
                    self.require(&page.workspace_id, who, true).await?;
                }
                // 自己没有设置、换了访问根：移过去以后谁能看到它会变，要有它的完全权限（M5 安全修复）
                if self.access_would_change(&page, parent.as_deref()).await?
                    && self.node_role(id, who).await? != access::NodeRole::Full
                {
                    return Err(Error::coded(
                        403,
                        "access_would_change",
                        "移过去以后能看到这一页的人会变，要有这一页的完全权限才能这样移",
                        serde_json::Value::Null,
                    ));
                }
            }
            let visibility = self.moving(&page, parent.as_deref()).await?;
            page = self.storage.move_page(id, parent, place).await?;
            if reparent {
                self.access.bump(&page.workspace_id, visibility);
            }
            self.events.page(EventKind::Moved, page.clone());
        }
        match self.storage.page(id).await? {
            Some(p) => Ok(p),
            None => Ok(page),
        }
    }

    pub async fn delete_page(&self, id: &str, who: &Principal) -> Result<Vec<Page>> {
        // 检查和写入在树锁里（M5 安全修复第二轮）；不是成员不排队（第三轮）
        let _tree = self.tree_lock_member(id, who).await?;
        let (page, _) = self.page_for(id, who, true).await?;
        // 不能编辑的子树不删（M5 安全修复，第二轮从“看不到”改成“不能编辑”）：挪出来，谁能看到、谁能改都不变。
        // 删的是一行也一样：行下面可以建页面（第二轮）；行下面的挪到库的上级下面（第三轮）。
        // 已经单独进了回收站的（有自己的 trash_root）不挪、不报错，直接跳过：删除本来就不碰回收站里的（第二轮）
        self.spare_protected(&page, who).await?;
        let gone = self.storage.delete_page(id).await?;
        self.storage
            .set_deleted_by(vec![id.to_string()], &dbengine::person_ref(who))
            .await?;
        if page.kind != "row" {
            self.audit(
                audit::Entry::new(&page.workspace_id, "page.trashed")
                    .by(who)
                    .page(&page),
            );
        }
        // 库里的行不在侧栏里，不发 page.deleted；删的是一行就发 db.changed
        for p in gone.iter().filter(|p| p.kind != "row") {
            self.events.page(EventKind::Deleted, p.clone());
        }
        if page.kind == "row"
            && let Some(db) = &page.parent_id
            && let Some(m) = self.storage.database(db).await?
        {
            self.events.emit(Event {
                workspace_id: page.workspace_id.clone(),
                name: "db.changed",
                data: serde_json::json!({ "db_id": db, "seq": m.seq }),
                to: crate::events::Audience::Node(db.clone()),
            });
        }
        // 返回里只有调用者看得到的（第二轮）。行按所在的库算，同一个库只查一次
        let filter = self.node_filter(&page.workspace_id, who).await?;
        let mut seen: HashMap<String, bool> = HashMap::new();
        let mut out = Vec::with_capacity(gone.len());
        for p in gone {
            let node = match (&p.kind[..], &p.parent_id) {
                ("row", Some(db)) => db.clone(),
                _ => p.id.clone(),
            };
            let ok = match seen.get(&node) {
                Some(v) => *v,
                None => {
                    let v = filter.can_see(self, &node).await?;
                    seen.insert(node, v);
                    v
                }
            };
            if ok {
                out.push(p);
            }
        }
        Ok(out)
    }

    /// 正文（节点树）和当前版本。
    pub async fn content(&self, id: &str, who: &Principal) -> Result<(Node, Vec<u8>)> {
        self.doc_for(id, who, false).await?;
        self.hub.content(id).await
    }

    /// 正文的前 `limit` 个顶层块（打开大页面时先画第一屏），连同顶层块总数和当前版本。
    pub async fn content_head(
        &self,
        id: &str,
        who: &Principal,
        limit: Option<usize>,
    ) -> Result<(Node, usize, Vec<u8>)> {
        self.doc_for(id, who, false).await?;
        self.hub.content_head(id, limit).await
    }

    /// 整页替换：对得上的块沿用编号、只改变了的地方。给了 base（读的时候拿到的版本）就在那个版本上改，
    /// 这期间别人写的不会被覆盖。
    pub async fn set_content(
        &self,
        id: &str,
        who: &Principal,
        doc: Node,
        base: Option<Vec<u8>>,
    ) -> Result<()> {
        let (page, _) = self.doc_for(id, who, true).await?;
        // 引用的别处的文件：按这一次是谁写的复制、改写（filehome.rs）
        let (mut nodes, files) = self
            .place_nodes(&page.workspace_id, id, who, vec![doc])
            .await?;
        let doc = nodes
            .pop()
            .ok_or_else(|| Error::Internal("改写后的文档不见了".into()))?;
        let w = Writer {
            principal: who.clone(),
            block: None,
        };
        let me = who.clone();
        self.hub
            .edit(
                id,
                Some(w),
                base,
                Targets {
                    all: true,
                    ..Default::default()
                },
                move |d| {
                    let mut doc = doc;
                    doc.content = suggestions::resolve_in(d, &me, doc.content);
                    d.set_content(&doc);
                    Ok(())
                },
            )
            .await?;
        self.claim_files(&page.workspace_id, id, who, files).await
    }

    /// 当前版本（写完之后给 Agent 接着改用）。
    pub async fn version(&self, id: &str, who: &Principal) -> Result<Vec<u8>> {
        self.doc_for(id, who, false).await?;
        self.hub.version(id).await
    }

    /// 一块和当前版本。
    pub async fn block(
        &self,
        id: &str,
        block_id: &str,
        who: &Principal,
    ) -> Result<(Node, Vec<u8>)> {
        self.doc_for(id, who, false).await?;
        let b = block_id.to_string();
        let (node, version) = self.hub.block(id, &b).await?;
        let node = node.ok_or_else(|| Error::NotFound(format!("找不到块 {block_id}")))?;
        Ok((node, version))
    }

    /// 替换一块，返回替换后的块编号。base 同 [`Core::set_content`]。
    pub async fn replace_block(
        &self,
        id: &str,
        block_id: &str,
        who: &Principal,
        nodes: Vec<Node>,
        base: Option<Vec<u8>>,
    ) -> Result<Vec<String>> {
        let (page, _) = self.doc_for(id, who, true).await?;
        let (nodes, files) = self.place_nodes(&page.workspace_id, id, who, nodes).await?;
        let b = block_id.to_string();
        let w = Writer {
            principal: who.clone(),
            block: Some(b.clone()),
        };
        let me = who.clone();
        let out = self
            .hub
            .edit(
                id,
                Some(w),
                base,
                Targets {
                    content: vec![b.clone()],
                    ..Default::default()
                },
                move |d| Ok(d.replace_block(&b, &suggestions::resolve_in(d, &me, nodes))?),
            )
            .await?;
        self.claim_files(&page.workspace_id, id, who, files).await?;
        Ok(out)
    }

    /// 插入：after 为 None 时加到最后。返回新块的编号。
    pub async fn insert_blocks(
        &self,
        id: &str,
        after: Option<String>,
        who: &Principal,
        nodes: Vec<Node>,
    ) -> Result<Vec<String>> {
        let (page, _) = self.doc_for(id, who, true).await?;
        let (nodes, files) = self.place_nodes(&page.workspace_id, id, who, nodes).await?;
        let w = Writer {
            principal: who.clone(),
            block: after.clone(),
        };
        let me = who.clone();
        let out = self
            .hub
            .edit(id, Some(w), None, Targets::default(), move |d| {
                let nodes = suggestions::resolve_in(d, &me, nodes);
                match after {
                    Some(a) => Ok(d.insert_after(Some(&a), &nodes)?),
                    None => Ok(d.append(&nodes)),
                }
            })
            .await?;
        self.claim_files(&page.workspace_id, id, who, files).await?;
        Ok(out)
    }

    pub async fn delete_block(&self, id: &str, block_id: &str, who: &Principal) -> Result<()> {
        self.doc_for(id, who, true).await?;
        let b = block_id.to_string();
        let w = Writer {
            principal: who.clone(),
            block: Some(b.clone()),
        };
        self.hub
            .edit(id, Some(w), None, Targets::default(), move |d| {
                Ok(d.delete_block(&b)?)
            })
            .await
    }

    /// 按块改，ops 依次执行、一次事务（一个出错就都不改）。返回每一步涉及的块编号。
    pub async fn edit_blocks(
        &self,
        id: &str,
        who: &Principal,
        base: Option<Vec<u8>>,
        ops: Vec<BlockOp>,
    ) -> Result<Vec<Vec<String>>> {
        Ok(self
            .edit_blocks_mode(id, who, base, ops, EditMode::Edit)
            .await?
            .0)
    }

    /// 同 [`Core::edit_blocks`]，`mode` 是 `Suggest` 时改动写成修订建议（见 `oad_doc::suggest`），
    /// 另外返回这次的建议编号（其实什么都没改时是 None）。
    pub async fn edit_blocks_mode(
        &self,
        id: &str,
        who: &Principal,
        base: Option<Vec<u8>>,
        ops: Vec<BlockOp>,
        mode: EditMode,
    ) -> Result<(Vec<Vec<String>>, Option<String>)> {
        let (page, _) = self.doc_for(id, who, true).await?;
        if ops.is_empty() {
            return Err(Error::BadRequest("ops 是空的".into()));
        }
        // 引用的别处的文件：按这一次是谁写的复制、改写（filehome.rs）
        let mut files: Vec<String> = Vec::new();
        let mut ops = ops;
        for op in &ops {
            if let Some(md) = op.markdown() {
                for n in &oad_markdown::parse(md).content {
                    search::collect_files(n, &mut files);
                }
            }
        }
        let map = self
            .place_files(&page.workspace_id, Some(id), who, &files)
            .await?;
        if !map.is_empty() {
            for op in &mut ops {
                if let Some(md) = op.markdown_mut() {
                    *md = media::rewrite_file_ids(md, &map);
                }
            }
        }
        let w = Writer {
            principal: who.clone(),
            block: ops.iter().find_map(|o| o.block().map(str::to_string)),
        };
        let mut targets = Targets::default();
        for op in &ops {
            match op {
                BlockOp::Replace { block, .. } => targets.content.push(block.clone()),
                BlockOp::InsertAfter { block, .. } | BlockOp::InsertBefore { block, .. } => {
                    targets.refs.push(block.clone())
                }
                // 删一块：不管在那之后它有没有变，删的都是同一个元素
                BlockOp::Delete { block } => targets.refs.push(block.clone()),
                BlockOp::Append { .. } => {}
            }
        }
        let me = who.clone();
        let out = self
            .hub
            .edit(id, Some(w), base, targets, move |d| {
                let who = &me;
                // 直接写在文档上、没法撤回：先检查一遍，有一步不行就都不改
                let mut gone = std::collections::HashSet::new();
                for (i, op) in ops.iter().enumerate() {
                    if let Some(b) = op.block()
                        && (gone.contains(b) || !d.has_block(b))
                    {
                        return Err(Error::NotFound(format!("第 {} 步：找不到块 {b}", i + 1)));
                    }
                    if let BlockOp::Delete { block } = op {
                        gone.insert(block.clone());
                    }
                }
                if mode == EditMode::Suggest {
                    return suggestions::suggest_ops(d, who, &ops);
                }
                // 输入里的建议、占位块对照页面：要对照时整页只读一次（改之前的样子）
                let mut known: Option<oad_doc::suggest::Known> = None;
                let stamp = suggestions::stamp(who);
                let mut md = |m: &str| {
                    let nodes = oad_markdown::parse(m).content;
                    if !oad_doc::suggest::needs_resolving(&nodes) {
                        return nodes;
                    }
                    let k = known.get_or_insert_with(|| oad_doc::suggest::Known::of(&d.to_node()));
                    oad_doc::suggest::resolve(nodes, k, &stamp)
                };
                let mut out = Vec::new();
                for (i, op) in ops.iter().enumerate() {
                    let r = match op {
                        BlockOp::Replace { block, markdown } => {
                            d.replace_block(block, &md(markdown))
                        }
                        BlockOp::InsertAfter { block, markdown } => {
                            d.insert_after(Some(block), &md(markdown))
                        }
                        BlockOp::InsertBefore { block, markdown } => {
                            d.insert_before(block, &md(markdown))
                        }
                        BlockOp::Append { markdown } => Ok(d.append(&md(markdown))),
                        BlockOp::Delete { block } => {
                            d.delete_block(block).map(|_| vec![block.clone()])
                        }
                    };
                    out.push(r.map_err(|e| match Error::from(e) {
                        Error::NotFound(m) => Error::NotFound(format!("第 {} 步：{m}", i + 1)),
                        e => e,
                    })?);
                }
                Ok((out, None))
            })
            .await?;
        self.claim_files(&page.workspace_id, id, who, files).await?;
        Ok(out)
    }

    /// 关机：先通知长连接结束，再把所有打开的页面存好。
    pub async fn shutdown(&self) {
        self.shutdown.send_replace(true);
        self.audit_flush().await;
        self.hub.shutdown().await;
        // 搜索任务收到同一个停止信号；等它退出、放掉索引的写锁
        self.search.close().await;
    }

    /// 等关机信号（已经在关机就马上返回）。
    /// 订阅“公开分享变了”（建、改设置、撤掉）：值是变了几次，只用来叫醒。
    pub fn share_watch(&self) -> tokio::sync::watch::Receiver<u64> {
        self.share_changes.subscribe()
    }

    pub(crate) fn shares_changed(&self) {
        self.share_changes.send_modify(|n| *n += 1);
    }

    pub fn on_shutdown(&self) -> impl Future<Output = ()> + Send + use<> {
        let mut rx = self.shutdown.subscribe();
        async move {
            let _ = rx.wait_for(|&v| v).await;
        }
    }
}

/// edit_blocks 的一步。
#[derive(Clone, Debug, PartialEq)]
pub enum BlockOp {
    Replace { block: String, markdown: String },
    InsertAfter { block: String, markdown: String },
    InsertBefore { block: String, markdown: String },
    Append { markdown: String },
    Delete { block: String },
}

impl BlockOp {
    pub fn block(&self) -> Option<&str> {
        match self {
            BlockOp::Replace { block, .. }
            | BlockOp::InsertAfter { block, .. }
            | BlockOp::InsertBefore { block, .. }
            | BlockOp::Delete { block } => Some(block),
            BlockOp::Append { .. } => None,
        }
    }

    /// 这一步要写进去的 Markdown（删除没有）。
    pub fn markdown(&self) -> Option<&str> {
        match self {
            BlockOp::Replace { markdown, .. }
            | BlockOp::InsertAfter { markdown, .. }
            | BlockOp::InsertBefore { markdown, .. }
            | BlockOp::Append { markdown } => Some(markdown),
            BlockOp::Delete { .. } => None,
        }
    }

    fn markdown_mut(&mut self) -> Option<&mut String> {
        match self {
            BlockOp::Replace { markdown, .. }
            | BlockOp::InsertAfter { markdown, .. }
            | BlockOp::InsertBefore { markdown, .. }
            | BlockOp::Append { markdown } => Some(markdown),
            BlockOp::Delete { .. } => None,
        }
    }
}
