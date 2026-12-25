//! 存储接口。实现有两个：SQLite（[`sqlite::Sqlite`]）和 Postgres（[`pg::Postgres`]），共用一份 SQL 和逻辑（[`sql`]），
//! 驱动的差别收在 [`db`] 里。
//! 页面树的改动（建、移动、删除）要在一个事务里读同级、算位置、查环，所以做成整体的方法；
//! 位置和查环的算法在 [`crate::position`] / [`crate::tree`]，各实现共用。
//! 一个数据库只给一个服务器进程用：打开时拿单进程锁，见 [`instance`]。几个节点配同一个库时轮流当这个进程，见 [`cluster`]。
pub mod cluster;
pub mod db;
pub mod instance;
pub mod pg;
pub mod sql;
pub mod sqlite;

pub use instance::InstanceLock;

use crate::Result;
use crate::access::{AccessSnapshot, General, GrantRow, Group, GroupPatch, NodeAccessRow};
use crate::model::*;
use async_trait::async_trait;

#[async_trait]
pub trait Storage: Send + Sync + 'static {
    /// 单进程锁丢了（[`instance`]；Postgres 拿着锁的连接断了）：这时写都会失败，要重启进程。
    /// 没有这种锁的实现（宿主自己的存储）不用管，默认 false。
    fn instance_lock_lost(&self) -> bool {
        false
    }

    // 用户
    async fn create_user(&self, u: NewUser) -> Result<User>;
    async fn user(&self, id: &str) -> Result<Option<User>>;
    /// 用户和密码哈希。
    async fn user_by_email(&self, email: &str) -> Result<Option<(User, Option<String>)>>;
    async fn user_by_external(&self, external_id: &str) -> Result<Option<User>>;
    async fn count_users(&self) -> Result<u64>;
    async fn set_password(&self, user_id: &str, password_hash: &str) -> Result<()>;

    // 会话（只存令牌哈希）
    async fn create_session(&self, token_hash: &str, user_id: &str, expires_at: i64) -> Result<()>;
    async fn session_user(&self, token_hash: &str, now: i64) -> Result<Option<User>>;
    async fn delete_session(&self, token_hash: &str) -> Result<()>;

    // 工作区和成员
    async fn create_workspace(&self, name: &str) -> Result<Workspace>;
    async fn workspaces(&self) -> Result<Vec<Workspace>>;
    async fn set_member(&self, workspace_id: &str, user_id: &str, role: Role) -> Result<()>;
    async fn member_role(&self, workspace_id: &str, user_id: &str) -> Result<Option<Role>>;
    async fn user_workspaces(&self, user_id: &str) -> Result<Vec<(Workspace, Role)>>;

    // 页面
    async fn create_page(&self, p: NewPage) -> Result<Page>;
    /// 含回收站里的。
    async fn page(&self, id: &str) -> Result<Option<Page>>;
    /// 不含回收站里的，按 (parent, position) 排。
    async fn pages(&self, workspace_id: &str) -> Result<Vec<Page>>;
    async fn update_page(
        &self,
        id: &str,
        title: Option<String>,
        icon: Option<Option<String>>,
    ) -> Result<Page>;
    /// 移动到 parent 下的 place；不能移到自己或子孙下面。
    async fn move_page(
        &self,
        id: &str,
        parent_id: Option<String>,
        place: Placement,
    ) -> Result<Page>;
    /// 连子页一起进回收站，返回这次进回收站的页面。
    async fn delete_page(&self, id: &str) -> Result<Vec<Page>>;

    // 正文
    async fn load_doc(&self, page_id: &str) -> Result<DocLog>;
    /// 追加一条增量，顺带更新 pages.updated_at。
    async fn append_update(&self, page_id: &str, update: Vec<u8>) -> Result<()>;
    /// 存一份完整状态当快照，删掉它已经包含的增量（此刻之前存的全部）。
    async fn compact(&self, page_id: &str, snapshot: Vec<u8>) -> Result<()>;

    /// 工作区成员（含 Agent）。
    async fn members(&self, workspace_id: &str) -> Result<Vec<(User, Role)>>;

    // Agent
    /// 建 Agent：users 里一行、agents 里一行、按 scope 加进工作区。名字重复报 Conflict。
    async fn create_agent(&self, a: NewAgent) -> Result<Agent>;
    async fn agent(&self, id: &str) -> Result<Option<Agent>>;
    async fn agent_by_token(&self, token_hash: &str) -> Result<Option<Agent>>;
    async fn agents(&self, workspace_id: &str) -> Result<Vec<Agent>>;
    async fn update_agent(&self, id: &str, patch: AgentPatch) -> Result<Agent>;
    async fn set_agent_token(&self, id: &str, token_hash: &str) -> Result<()>;
    async fn set_webhook_secret(&self, id: &str, secret: &str) -> Result<()>;
    /// 撤销：作废 token、移出工作区，名字留着。
    async fn revoke_agent(&self, id: &str) -> Result<Agent>;
    async fn touch_agent(&self, id: &str, now: i64) -> Result<()>;
    /// 每个 Agent 没处理的通知数、最近一次 webhook 错误。
    async fn agent_stats(&self, workspace_id: &str) -> Result<Vec<(String, i64, Option<String>)>>;

    // 作者
    async fn add_doc_clients(
        &self,
        page_id: &str,
        clients: Vec<(u64, PrincipalKind, String)>,
    ) -> Result<()>;
    /// (client id, 类型, 编号, 名字)
    async fn doc_clients(&self, page_id: &str)
    -> Result<Vec<(u64, PrincipalKind, String, String)>>;

    // 评论
    async fn create_thread(&self, t: Thread, first: Comment) -> Result<()>;
    async fn add_comment(&self, c: Comment) -> Result<()>;
    async fn thread(&self, id: &str) -> Result<Option<Thread>>;
    /// resolved：None = 全部，Some(b) = 只要解决了 / 没解决的。
    async fn threads(
        &self,
        page_id: &str,
        resolved: Option<bool>,
    ) -> Result<Vec<(Thread, Vec<Comment>)>>;
    async fn thread_comments(&self, thread_id: &str) -> Result<Vec<Comment>>;
    async fn comment(&self, id: &str) -> Result<Option<Comment>>;
    async fn edit_comment(&self, id: &str, body: &str, now: i64) -> Result<()>;
    async fn delete_comment(&self, id: &str, now: i64) -> Result<()>;
    /// Some((时间, 谁)) = 解决，None = 重新打开。
    async fn resolve_thread(&self, id: &str, resolved: Option<(i64, String)>) -> Result<()>;

    // 通知
    async fn add_agent_notifications(
        &self,
        rows: Vec<NewNotification>,
    ) -> Result<Vec<NotificationRow>>;
    /// after 之后的（after 为 None 时只要没处理的），按编号排。
    async fn agent_notifications(
        &self,
        scope: NoteScope,
        after: Option<i64>,
        limit: i64,
    ) -> Result<Vec<NotificationRow>>;
    async fn ack_agent_notifications(
        &self,
        scope: NoteScope,
        ids: Vec<i64>,
        upto: Option<i64>,
        now: i64,
    ) -> Result<u64>;
    /// 到时间该投 webhook 的。
    async fn due_webhooks(&self, now: i64, limit: i64) -> Result<Vec<NotificationRow>>;
    /// 下一条要投的时间。
    async fn next_webhook_at(&self) -> Result<Option<i64>>;
    /// 记下一次投递的结果：送到了（也算处理完），或者失败（next 为下次时间，None = 放弃）。
    async fn record_delivery(
        &self,
        id: i64,
        ok: bool,
        error: Option<String>,
        next: Option<i64>,
        now: i64,
    ) -> Result<()>;
    async fn add_user_notifications(
        &self,
        rows: Vec<NewNotification>,
    ) -> Result<Vec<NotificationRow>>;
    async fn user_notifications(
        &self,
        user_id: &str,
        after: Option<i64>,
        limit: i64,
    ) -> Result<Vec<NotificationRow>>;
    async fn read_user_notifications(
        &self,
        user_id: &str,
        ids: Option<Vec<i64>>,
        now: i64,
    ) -> Result<u64>;
    async fn unread_user_notifications(&self, user_id: &str) -> Result<i64>;
    /// 删掉早于 before 的通知。
    async fn purge_notifications(&self, before: i64) -> Result<u64>;

    // 链接解析缓存
    async fn unfurl(&self, url_key: &str) -> Result<Option<UnfurlRow>>;
    async fn put_unfurl(&self, row: UnfurlRow) -> Result<()>;

    // 文件
    /// 记下一份内容（已有就不动）。
    async fn put_blob(&self, b: BlobInfo) -> Result<()>;
    async fn blob(&self, hash: &str) -> Result<Option<BlobInfo>>;
    /// 这份内容没人用了：`blobs` 表里没有它（彻底删除、卸载类型时删掉了，之后没人再记进来），文件、转存图片、
    /// 作品版本、类型也都不引用它。从文件存储里删之前再查一次用（M5 安全修复第三轮）。
    async fn blob_unused(&self, hash: &str) -> Result<bool>;
    async fn create_file(&self, f: FileRow) -> Result<()>;
    async fn file(&self, id: &str) -> Result<Option<FileRow>>;
    /// 归属 home 的、内容和名字都一样的文件（复制时先找有没有现成的，最早的那个）。
    async fn file_copy_in(&self, home: &str, hash: &str, name: &str) -> Result<Option<FileRow>>;
    /// 转存的外部图片：记下来源。
    async fn put_media(&self, hash: &str, source_url: &str) -> Result<()>;
    /// 这个网址转存过的图片。
    async fn media_by_source(&self, source_url: &str) -> Result<Option<BlobInfo>>;
    /// 是不是转存的图片。
    async fn is_media(&self, hash: &str) -> Result<bool>;

    // 回收站
    /// 回收站里的：单独删的页面、库、行（跟着上级一起删的不单列）。新删的在前。
    async fn trash(&self, workspace_id: &str) -> Result<Vec<Page>>;
    /// 放回来：连同一起删的子页面（删除时间一样的）；上级不在了就放到最外层。行要库还在。返回放回来的页面。
    async fn restore_page(&self, id: &str) -> Result<Vec<Page>>;
    /// 彻底删（必须在回收站里）：连子页面、正文、版本、评论、行；没有别的页面用的上传文件也删掉。
    /// 只删回收站里的（M5 安全修复第三轮）：从它往下只走在回收站里的节点（库的行跟着库）；
    /// 这些节点下面还有没在回收站里的页面时报 Conflict，什么都不删（调用方先把它们挪走）。
    /// 返回 (删掉的页面 id, 要从文件存储里删的 blob)。
    async fn purge_page(&self, id: &str) -> Result<(Vec<String>, Vec<String>)>;
    /// 在回收站里放了超过这个时刻的（单独删的那些）。
    async fn trash_before(&self, before: i64) -> Result<Vec<String>>;
    /// 记下页面用了这些上传文件。
    async fn add_file_refs(&self, page_id: &str, files: Vec<String>) -> Result<()>;
    /// 记下谁删的（回收站显示）。
    async fn set_deleted_by(&self, ids: Vec<String>, by: &str) -> Result<()>;
    async fn deleted_by(&self, id: &str) -> Result<Option<String>>;

    // 个人、成员、邀请
    async fn user_prefs(&self, user_id: &str) -> Result<UserPrefs>;
    async fn update_user(&self, user_id: &str, p: PrefsPatch) -> Result<()>;
    async fn password_hash(&self, user_id: &str) -> Result<Option<String>>;
    /// 删掉这个人的会话（keep 留着这一个）。
    async fn delete_user_sessions(&self, user_id: &str, keep: Option<&str>) -> Result<()>;
    async fn remove_member(&self, workspace_id: &str, user_id: &str) -> Result<bool>;
    async fn update_workspace(
        &self,
        id: &str,
        name: Option<String>,
        icon: Option<Option<String>>,
    ) -> Result<Workspace>;
    async fn workspace(&self, id: &str) -> Result<Option<Workspace>>;
    async fn create_invite(&self, inv: Invite) -> Result<()>;
    /// 没撤销的，新的在前。
    async fn invites(&self, workspace_id: &str) -> Result<Vec<Invite>>;
    async fn invite(&self, token: &str) -> Result<Option<Invite>>;
    async fn revoke_invite(&self, token: &str) -> Result<bool>;
    async fn use_invite(&self, token: &str) -> Result<()>;

    // 分享
    /// 这个页面现在的分享（没撤销的）。
    async fn share_for_page(&self, page_id: &str) -> Result<Option<Share>>;
    /// 分享：已经有就改设置（链接不变），没有就新建。
    async fn put_share(
        &self,
        page_id: &str,
        include_children: bool,
        indexable: bool,
        by: &str,
    ) -> Result<Share>;
    async fn revoke_share(&self, page_id: &str) -> Result<bool>;
    async fn share_by_token(&self, token: &str) -> Result<Option<Share>>;
    /// 页面的上级链（从父页面到最外层）。
    async fn ancestors(&self, page_id: &str) -> Result<Vec<String>>;
    /// 页面用过这个文件吗。
    async fn page_uses_file(&self, page_id: &str, file_id: &str) -> Result<bool>;
    /// 服务器的设置：有就返回存着的，没有就存下 `init` 再返回（几个进程同时第一次取，大家拿到的也是同一个）。
    async fn setting_or_init(&self, key: &str, init: &str) -> Result<String>;

    // 历史版本
    async fn add_version(&self, page_id: &str, v: NewVersion) -> Result<i64>;
    /// 新的在前。
    /// 新的在前；before 给了就只要编号比它小的（翻页）。
    async fn versions(
        &self,
        page_id: &str,
        limit: usize,
        before: Option<i64>,
    ) -> Result<Vec<VersionMeta>>;
    /// 一版和它的快照。
    async fn version(&self, page_id: &str, id: i64) -> Result<Option<(VersionMeta, Vec<u8>)>>;
    /// 库的格子改动：按行、属性过滤，新的在前。
    async fn db_ops(
        &self,
        db_id: &str,
        row: Option<&str>,
        prop: Option<&str>,
        limit: usize,
        before_seq: Option<i64>,
    ) -> Result<Vec<DbOpRow>>;
    /// 表结构改动，新的在前（before_seq 翻页）。
    async fn db_schema_ops(
        &self,
        db_id: &str,
        limit: usize,
        before_seq: Option<i64>,
    ) -> Result<Vec<SchemaOpRow>>;
    /// 撤销第 seq 次的格子改动（新建的行删掉、删掉的放回、格子换回原来的值；之后又被改过的格子不动），记成新的一次。
    /// 删行、放回行都连同行下面的页面，和 [`Storage::delete_db_rows`]、[`Storage::restore_page`] 一样（M5 安全修复第三轮）。
    async fn undo_db_ops(&self, db_id: &str, seq: i64, title_key: &str, by: &str)
    -> Result<DbUndo>;

    /// 所有页面（含回收站里的，搜索索引启动时对比用）。
    async fn all_pages(&self) -> Result<Vec<Page>>;
    /// 所有库现在的 seq。
    async fn db_seqs(&self) -> Result<Vec<(String, i64)>>;

    // 数据库
    /// 建库：一个 kind = database 的页面 + 表结构、视图。
    async fn create_database(
        &self,
        page: NewPage,
        schema: serde_json::Value,
        views: serde_json::Value,
    ) -> Result<Page>;
    async fn database(&self, db_id: &str) -> Result<Option<DbMeta>>;
    /// 行：since 为 None 时是全部没删的；否则是 seq > since 的（改过的和删掉的分开给）。返回 (现在的 seq, 行, 删掉的行编号)。
    async fn db_rows(
        &self,
        db_id: &str,
        since: Option<i64>,
    ) -> Result<(i64, Vec<DbRow>, Vec<String>)>;
    async fn db_row(&self, row_id: &str) -> Result<Option<DbRow>>;
    /// 加行（每行也是一个 kind = row 的页面），一次加的共用一个 seq。返回 (新行编号, seq)。
    async fn add_db_rows(
        &self,
        db_id: &str,
        rows: Vec<NewRow>,
        by: &str,
    ) -> Result<(Vec<String>, i64)>;
    /// 改格子（每格最后写入为准）；title_key 那一格同时改行页面的标题。返回 (seq, 真改了的格子)。
    async fn patch_db_rows(
        &self,
        db_id: &str,
        title_key: &str,
        ops: Vec<CellOp>,
        by: &str,
    ) -> Result<(i64, Vec<CellChange>)>;
    /// 删行：行页面连同它下面还没进回收站的页面一起进回收站（回收站里是这一行一项，和删除页面一样；M5 安全修复第三轮）。
    /// 返回 (seq, 进了回收站的页面：每行从浅到深)。
    async fn delete_db_rows(
        &self,
        db_id: &str,
        ids: Vec<String>,
        by: &str,
    ) -> Result<(i64, Vec<Page>)>;
    /// 换表结构（和视图），记一条表结构改动，顺带改格子。返回 seq。
    async fn set_db_schema(&self, db_id: &str, w: SchemaWrite, by: &str) -> Result<i64>;
    async fn db_schema_op(&self, db_id: &str, seq: i64) -> Result<Option<SchemaOpRow>>;
    async fn set_db_views(&self, db_id: &str, views: serde_json::Value) -> Result<()>;

    // 作品
    /// 建作品：一个 kind = artifact 的页面 + 第 1 版（能力声明不给就是 `{}`）。
    async fn create_artifact(
        &self,
        page: NewPage,
        v: NewArtifactVersion,
    ) -> Result<(Page, ArtifactRow, ArtifactVersion)>;
    async fn artifact(&self, page_id: &str) -> Result<Option<ArtifactRow>>;
    /// 工作区里的作品（见 [`ArtifactScan`]）。
    async fn artifact_list(
        &self,
        workspace_id: &str,
        q: ArtifactScan,
    ) -> Result<Vec<(Page, ArtifactRow)>>;
    /// 发新版本（成为最新版）。base 给了而不是最新版：409 `version_conflict`（带 live_version），什么也不写。
    /// 顺带更新 pages.updated_at。作品在回收站里报不存在。
    async fn add_artifact_version(
        &self,
        page_id: &str,
        base: Option<i64>,
        v: NewArtifactVersion,
    ) -> Result<(ArtifactRow, ArtifactVersion)>;
    /// 新的在前。
    async fn artifact_versions(&self, page_id: &str) -> Result<Vec<ArtifactVersion>>;
    async fn artifact_version(&self, page_id: &str, seq: i64) -> Result<Option<ArtifactVersion>>;
    /// 换掉能力声明（JSON 原文）。
    async fn set_artifact_capabilities(&self, page_id: &str, caps: &str) -> Result<ArtifactRow>;
    // 作品类型（工作区安装的；内置类型不进库）
    /// 装一个类型版本：内容的信息记进 blobs，用到的哈希记进 type_blobs。同一个（工作区、id、版本）已经装过：409 `type_exists`。
    async fn put_type(&self, t: TypeRow, blobs: Vec<BlobInfo>) -> Result<()>;
    /// 工作区装的类型（每个版本一行），按 id、装的先后排。
    async fn types(&self, workspace_id: &str) -> Result<Vec<TypeRow>>;
    /// 一个类型装着的各个版本（装的先后排）。
    async fn type_versions(&self, workspace_id: &str, id: &str) -> Result<Vec<TypeRow>>;
    /// 卸载：给了 version 只卸这一版，否则全部。要卸掉的大版本里不剩别的版本、又有作品（不算回收站里的）在用时
    /// [`TypeDelete::InUse`]，什么都不删。卸掉后没有别处再用的内容从 blobs 表删掉、在结果里列出。
    async fn delete_types(
        &self,
        workspace_id: &str,
        id: &str,
        version: Option<&str>,
    ) -> Result<TypeDelete>;
    // 作品的共享状态
    async fn state_get(&self, page_id: &str, key: &str) -> Result<Option<StateRow>>;
    /// 以 prefix 开头的（空串是全部），按 key 排。
    async fn state_list(&self, page_id: &str, prefix: &str) -> Result<Vec<StateRow>>;
    /// 写一个键（rev 加一；新建时记下建的人）。超过键数、总字节数上限：413 `too_large`。
    /// 给了 `w.owner` 而键已经有了、不是他建的：[`StateOutcome::NotOwner`]（先于 if_rev 检查）。
    async fn state_put(&self, page_id: &str, w: StateWrite) -> Result<StateOutcome>;
    /// 删一个键；if_rev 给了要对上（0 = 必须不存在）。owner 和 [`Storage::state_put`] 的一样。
    async fn state_delete(
        &self,
        page_id: &str,
        key: &str,
        if_rev: Option<i64>,
        owner: Option<&str>,
    ) -> Result<StateOutcome>;
    /// 分享（按编号，撤销了的也给）。
    async fn share(&self, id: &str) -> Result<Option<Share>>;
    // 作品的 db（一行一行的记录）
    async fn artifact_record(
        &self,
        page_id: &str,
        collection: &str,
        id: &str,
    ) -> Result<Option<RecordRow>>;
    /// 按时间顺序扫一个集合，最多 limit 行。
    async fn artifact_records(&self, page_id: &str, q: RecordScan) -> Result<Vec<RecordRow>>;
    /// 写一行（rev 加一）。超过行数、集合数：409 `limit_reached`；合计字节数：413 `too_large`。
    async fn put_artifact_record(&self, page_id: &str, w: RecordWrite) -> Result<RecordOutcome>;
    /// 删一行；if_rev 给了要对上（0 = 必须不存在）。
    async fn delete_artifact_record(
        &self,
        page_id: &str,
        collection: &str,
        id: &str,
        if_rev: Option<i64>,
    ) -> Result<RecordOutcome>;

    // 访问控制（M5 §1）
    /// 建访问索引用的快照（一个读事务）：节点（不含行，含回收站里的）、设置、单子、组成员、没撤销的 agent。
    async fn access_snapshot(&self, workspace_id: &str) -> Result<AccessSnapshot>;
    /// 节点自己的设置（None = 继承）。
    async fn node_access(&self, page_id: &str) -> Result<Option<NodeAccessRow>>;
    /// 换成自己的设置（单子整个换掉），或者 None = 改回继承（删掉设置和单子）。
    async fn set_node_access(
        &self,
        page_id: &str,
        set: Option<(General, Vec<GrantRow>)>,
        by: &str,
    ) -> Result<()>;
    // 用户组（M5 §2）
    /// 建组。同一个工作区里名字重复报 Conflict。
    async fn create_group(&self, g: Group) -> Result<Group>;
    /// 组（带成员数）。
    async fn group(&self, id: &str) -> Result<Option<Group>>;
    /// 工作区的组（带成员数），按名字排。
    async fn groups(&self, workspace_id: &str) -> Result<Vec<Group>>;
    async fn update_group(&self, id: &str, patch: GroupPatch) -> Result<Group>;
    /// 删组，连同单子里给这个组的授权。
    async fn delete_group(&self, id: &str) -> Result<bool>;
    /// 组的成员（人和 agent），按注册的先后排。
    async fn group_members(&self, id: &str) -> Result<Vec<User>>;
    /// 加进组（true）或移出（false）；返回有没有变。
    async fn set_group_member(&self, group_id: &str, user_id: &str, member: bool) -> Result<bool>;
    /// 引用这个上传文件的节点（file_refs）。只给垃圾回收、排查用：读权限看文件的归属节点（`FileRow::home_id`）。
    async fn file_pages(&self, file_id: &str) -> Result<Vec<String>>;
    // M5 安全修复
    /// 认领还没有归属的上传文件，归到 node：只改这个工作区里、`home_id` 还是空的；给了 `uploader` 时只改他传的。
    async fn claim_files(
        &self,
        workspace_id: &str,
        node: &str,
        files: Vec<String>,
        uploader: Option<String>,
    ) -> Result<()>;
    /// 从 M5 之前的版本升级时回填文件的归属（M5 安全修复第二轮，取代迁移 013 原来的回填）。只做一次：设置键 `key`
    /// 和回填在同一个事务里写，做过了返回 None；否则返回这次回填了几个。规则见 [`crate::access`] 的 `upgrade_file_access`。
    async fn backfill_file_homes(&self, key: &str) -> Result<Option<u64>>;
    /// 管理员把文件的归属设成某个节点（`None` = 清掉），命令行 `open-agent-artifacts file claim` 用。
    async fn set_file_home(&self, file_id: &str, home: Option<&str>) -> Result<()>;
    /// 没有归属的文件（升级后只有上传者和管理员能读的），连同引用它的节点（`file_refs`），按上传时间排。
    async fn unowned_files(&self) -> Result<Vec<(FileRow, Vec<String>)>>;
    /// 节点的整棵子树（含自己、含回收站里的），从浅到深。穿过库的行往下找（行下面可以建页面），
    /// 和 `delete_page`、`purge_page` 的递归覆盖同样的范围（M5 安全修复第二轮）。
    async fn subtree(&self, id: &str) -> Result<Vec<Page>>;
    /// 回收站里的 top（和它下面跟它同一次删的）从原来那一项里拆出来，单独成一项，挂到 parent 下（放最后）。
    async fn split_trash(&self, top: &str, parent: Option<String>) -> Result<()>;
    /// 库里第 seq 次格子改动涉及的 (行, 属性)；加 / 删行的属性是 `*`。
    async fn db_op_cells(&self, db_id: &str, seq: i64) -> Result<Vec<(String, String)>>;
    /// 库里第 seq 次改动新加的行（撤销它就是删掉这些行；M5 安全修复第三轮）。
    async fn db_op_added_rows(&self, db_id: &str, seq: i64) -> Result<Vec<String>>;
    // M5 审计和设置
    /// 写一批审计（一个事务；编号由库给）。
    async fn add_audit(&self, rows: Vec<crate::audit::AuditRow>) -> Result<()>;
    /// 工作区的审计，编号倒序（见 [`crate::audit::AuditQuery`]）。
    async fn audit(
        &self,
        workspace_id: &str,
        q: crate::audit::AuditQuery,
    ) -> Result<Vec<crate::audit::AuditRow>>;
    /// 删掉早于 before 的审计，返回删了几条。
    async fn purge_audit(&self, before: i64) -> Result<u64>;
    /// 服务器的一项设置（没有是 None）。
    async fn setting(&self, key: &str) -> Result<Option<String>>;
    /// 写一项设置；None = 删掉。
    async fn put_setting(&self, key: &str, value: Option<String>) -> Result<()>;
    /// 给还没有外部编号的用户写上（OIDC 按邮箱对上已有用户时）。已经有了（不管是不是这个）：false，什么也不改。
    async fn link_external_id(&self, user_id: &str, external_id: &str) -> Result<bool>;
    /// 按 OIDC 给的组名同步这个人的组：他所在的每个工作区里 `external` 不是 NULL 的组，名字在 `names` 里就加进去，
    /// 不在就移出来；别的组不动。返回改了的（加进 / 移出）。
    async fn sync_external_groups(
        &self,
        user_id: &str,
        names: Vec<String>,
    ) -> Result<Vec<crate::oidc::GroupChange>>;
}
