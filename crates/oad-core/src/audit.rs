//! 审计日志（docs/m5-contract.md §4）：谁在什么时候做了什么。
//!
//! - 写：[`Core::audit`] 把一条放进队列马上返回，后台任务按顺序成批写进库。写不进去只记一条错误日志，原来的操作照常成功。
//! - 请求的 IP、User-Agent：服务器在每个请求外面用 [`with_request`] 放进任务局部变量，`audit` 时取出来。
//!   不是请求里做的（后台清理、命令行）就是空的。
//! - 读：工作区的所有者、管理员（人，不含 agent），按编号倒序翻页，能按动作、操作人、对象筛选，能导出 CSV。
//! - 保留 `OAD_AUDIT_DAYS` 天（默认 365，0 = 一直留着），每天清一次。
//!
//! 其他模块怎么记一条：
//! ```ignore
//! core.audit(Entry::new(&ws, "access.changed").by(who).page(&page).detail(json!({ "before": …, "after": … })));
//! ```
use crate::model::*;
use crate::storage::Storage;
use crate::{Core, Error, Result, ids};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::future::Future;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};

/// 默认保留多少天。
pub const DEFAULT_DAYS: u32 = 365;
/// 一页最多多少条。
pub const MAX_LIMIT: i64 = 500;
/// 一页默认多少条。
pub const DEFAULT_LIMIT: i64 = 50;

/// 请求的来源（服务器给每个请求设，见 [`with_request`]）。
#[derive(Clone, Debug, Default)]
pub struct RequestMeta {
    pub ip: Option<String>,
    pub user_agent: Option<String>,
}

tokio::task_local! {
    static REQUEST: RequestMeta;
}

/// 在请求的来源下跑 `f`：这期间记的审计都带上它的 IP 和 User-Agent。
pub async fn with_request<F: Future>(meta: RequestMeta, f: F) -> F::Output {
    REQUEST.scope(meta, f).await
}

fn current_request() -> RequestMeta {
    REQUEST.try_with(|m| m.clone()).unwrap_or_default()
}

/// 要记的一条。用 [`Entry::new`] 开头，再接 `by`、`target`、`page`、`detail`。
#[derive(Clone, Debug)]
pub struct Entry {
    pub workspace_id: Option<String>,
    pub actor_id: Option<String>,
    pub actor_name: String,
    /// user / agent / system
    pub actor_kind: &'static str,
    pub action: String,
    pub target_type: Option<String>,
    pub target_id: Option<String>,
    pub target_name: Option<String>,
    pub detail: Value,
}

impl Entry {
    /// 一条动作（操作人先当是系统，用 [`Entry::by`] 换成人或 agent）。
    pub fn new(workspace_id: &str, action: impl Into<String>) -> Entry {
        Entry {
            workspace_id: Some(workspace_id.to_string()),
            actor_id: None,
            actor_name: String::new(),
            actor_kind: "system",
            action: action.into(),
            target_type: None,
            target_id: None,
            target_name: None,
            detail: json!({}),
        }
    }

    /// 谁做的。
    pub fn by(mut self, who: &Principal) -> Entry {
        self.actor_id = Some(who.user_id.clone());
        self.actor_name = who.name.clone();
        self.actor_kind = who.kind.as_str();
        self
    }

    /// 谁做的（存储里的用户）。
    pub fn by_user(self, u: &User) -> Entry {
        self.by(&Principal::from(u))
    }

    /// 对什么做的：类型（user、agent、invite、share、type、workspace、group……）、编号、名字。
    pub fn target(mut self, ty: &str, id: &str, name: Option<&str>) -> Entry {
        self.target_type = Some(ty.to_string());
        self.target_id = Some(id.to_string());
        self.target_name = name.map(str::to_string);
        self
    }

    /// 对一个节点做的：类型是节点的 kind（page / database / artifact / row），名字是标题。
    pub fn page(self, p: &Page) -> Entry {
        let kind = p.kind.clone();
        self.target(&kind, &p.id, Some(&p.title))
    }

    /// 附加的信息（JSON 对象）。
    pub fn detail(mut self, v: Value) -> Entry {
        self.detail = v;
        self
    }
}

/// 库里的一条。
#[derive(Serialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct AuditRow {
    pub id: i64,
    #[serde(skip)]
    pub workspace_id: Option<String>,
    /// 毫秒时间戳
    pub at: i64,
    /// 操作人的编号；系统做的（定时清理）、没登录成功的是 null
    pub actor_id: Option<String>,
    pub actor_name: String,
    /// user / agent / system
    pub actor_kind: String,
    /// 动作，如 `auth.login`、`member.role_changed`、`settings.changed`
    pub action: String,
    /// 对象的类型：user、agent、invite、share、type、workspace、page、database、artifact、group……
    pub target_type: Option<String>,
    pub target_id: Option<String>,
    pub target_name: Option<String>,
    /// 附加的信息（每种动作不一样，见 docs/m5-contract.md §9）
    #[schema(value_type = Object)]
    #[serde(serialize_with = "raw_json")]
    pub detail: String,
    pub ip: Option<String>,
    pub user_agent: Option<String>,
}

fn raw_json<S: serde::Serializer>(s: &str, ser: S) -> std::result::Result<S::Ok, S::Error> {
    serde_json::from_str::<Value>(s)
        .unwrap_or_else(|_| json!({}))
        .serialize(ser)
}

/// 读的条件。
#[derive(Clone, Debug, Default)]
pub struct AuditQuery {
    /// 只要编号比它小的（翻页：上一页最后一条的编号）
    pub before: Option<i64>,
    pub limit: i64,
    /// 动作：完全一样
    pub action: Option<String>,
    /// 动作：以它开头（`auth.*` 写成 `auth.`）
    pub action_prefix: Option<String>,
    pub actor: Option<String>,
    pub target: Option<String>,
}

impl AuditQuery {
    /// 接口的参数 → 条件。`action` 以 `*` 结尾时按前缀（`auth.*`、`member*`）。limit 默认 50，最多 500。
    pub fn parse(
        before: Option<&str>,
        limit: Option<i64>,
        action: Option<&str>,
        actor: Option<&str>,
        target: Option<&str>,
    ) -> Result<AuditQuery> {
        let before = crate::parse_cursor(before)?;
        let clean = |s: Option<&str>| {
            s.map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        };
        let (action, action_prefix) = match clean(action) {
            Some(a) => match a.strip_suffix('*') {
                Some("") => (None, None),
                Some(p) => (None, Some(p.to_string())),
                None => (Some(a), None),
            },
            None => (None, None),
        };
        Ok(AuditQuery {
            before,
            limit: limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT),
            action,
            action_prefix,
            actor: clean(actor),
            target: clean(target),
        })
    }
}

/// 邮箱的指纹：小写后 SHA-256 的前 8 位十六进制（`auth.login_failed` 只记这个，不记邮箱本身）。
pub fn email_hash(email: &str) -> String {
    let h = Sha256::digest(email.trim().to_lowercase().as_bytes());
    h.iter().take(4).map(|b| format!("{b:02x}")).collect()
}

/// 令牌类的对象（邀请）在审计里的编号：令牌哈希的前 12 位（不记令牌本身，导出的 CSV 里也不会有能用的链接）。
pub fn token_ref(token: &str) -> String {
    ids::hash_token(token)[..12].to_string()
}

enum Msg {
    Row(Box<AuditRow>),
    Flush(oneshot::Sender<()>),
}

/// 审计的队列、保留天数，`admin.private_access` 的去重。
pub struct AuditLog {
    tx: mpsc::UnboundedSender<Msg>,
    days: AtomicU32,
    /// (用户, 节点) → 记过的那一天（UTC 的日序号）
    private_seen: Mutex<HashMap<(String, String), i64>>,
}

impl AuditLog {
    /// 起后台写入任务（要在 tokio 里调）。Core 没了（发送端都关了）任务就结束。
    pub fn start(storage: Arc<dyn Storage>) -> AuditLog {
        let (tx, mut rx) = mpsc::unbounded_channel::<Msg>();
        tokio::spawn(async move {
            let mut batch: Vec<AuditRow> = Vec::new();
            let mut waiters: Vec<oneshot::Sender<()>> = Vec::new();
            while let Some(m) = rx.recv().await {
                let mut next = Some(m);
                while let Some(m) = next.take() {
                    match m {
                        Msg::Row(r) => batch.push(*r),
                        Msg::Flush(w) => waiters.push(w),
                    }
                    if batch.len() < 200 {
                        next = rx.try_recv().ok();
                    }
                }
                if !batch.is_empty() {
                    let n = batch.len();
                    if let Err(e) = storage.add_audit(std::mem::take(&mut batch)).await {
                        // 不带内容（里面有名字、IP）
                        tracing::error!("审计日志写不进去（{n} 条）：{e}");
                    }
                }
                for w in waiters.drain(..) {
                    let _ = w.send(());
                }
            }
        });
        AuditLog {
            tx,
            days: AtomicU32::new(days_from_env()),
            private_seen: Mutex::new(HashMap::new()),
        }
    }
}

/// `OAD_AUDIT_DAYS`：没设、不是数时默认 365。
fn days_from_env() -> u32 {
    std::env::var("OAD_AUDIT_DAYS")
        .ok()
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(DEFAULT_DAYS)
}

fn trim_to(s: Option<String>, max: usize) -> Option<String> {
    s.map(|v| v.chars().take(max).collect())
}

impl Entry {
    /// 要写进库的一行：时间是现在，IP、User-Agent 取这次请求的（不在请求里时是空的）。
    pub fn into_row(self) -> AuditRow {
        let req = current_request();
        AuditRow {
            id: 0,
            workspace_id: self.workspace_id,
            at: ids::now_ms(),
            actor_id: self.actor_id,
            actor_name: self.actor_name.chars().take(200).collect(),
            actor_kind: self.actor_kind.to_string(),
            action: self.action,
            target_type: self.target_type,
            target_id: self.target_id,
            target_name: trim_to(self.target_name, 300),
            detail: if self.detail.is_object() {
                self.detail.to_string()
            } else {
                "{}".into()
            },
            ip: trim_to(req.ip, 64),
            user_agent: trim_to(req.user_agent, 300),
        }
    }
}

impl Core {
    /// 记一条审计（不等写完；写不进去只记错误日志）。时间是现在，IP、User-Agent 取这次请求的。
    pub fn audit(&self, e: Entry) {
        let row = e.into_row();
        if self.audit_log.tx.send(Msg::Row(Box::new(row))).is_err() {
            tracing::error!("审计日志的写入任务不在了");
        }
    }

    /// 等到此刻之前记的都写进库了（读审计前、关机时、测试里用）。
    pub async fn audit_flush(&self) {
        let (tx, rx) = oneshot::channel();
        if self.audit_log.tx.send(Msg::Flush(tx)).is_ok() {
            let _ = tokio::time::timeout(Duration::from_secs(10), rx).await;
        }
    }

    /// 管理员靠“管理员对每个节点都是 full”这条规则打开一个节点时记 `admin.private_access`（约定 §1.1）。
    /// 同一个人、同一个节点，一天（UTC）最多记一条。A 路的权限检查在判断出“只靠管理员兜底才能进”时调它。
    pub fn audit_private_access(&self, who: &Principal, page: &Page) {
        let day = ids::now_ms() / 86_400_000;
        {
            let mut seen = self.audit_log.private_seen.lock().unwrap();
            let key = (who.user_id.clone(), page.id.clone());
            if seen.get(&key) == Some(&day) {
                return;
            }
            if seen.len() > 50_000 {
                seen.retain(|_, d| *d == day);
            }
            seen.insert(key, day);
        }
        self.audit(
            Entry::new(&page.workspace_id, "admin.private_access")
                .by(who)
                .page(page),
        );
    }

    /// 不属于哪个工作区的事（登录、改密码）：在这个人所在的每个工作区各记一条（还不在任何工作区的记到默认工作区）。
    pub async fn audit_for_user(&self, who: &Principal, action: &str, detail: Value) {
        let mut wss: Vec<String> = match self.storage.user_workspaces(&who.user_id).await {
            Ok(v) => v.into_iter().map(|(w, _)| w.id).collect(),
            Err(e) => {
                tracing::error!("记审计时读不到这个人的工作区：{e}");
                Vec::new()
            }
        };
        if wss.is_empty() {
            wss.push(self.default_workspace.id.clone());
        }
        for ws in wss {
            self.audit(Entry::new(&ws, action).by(who).detail(detail.clone()));
        }
    }

    /// 登录成功：`auth.login`，detail 里是登录方式（password / oidc）。
    pub async fn audit_login(&self, user: &User, method: &str) {
        self.audit_for_user(
            &Principal::from(user),
            "auth.login",
            json!({ "method": method }),
        )
        .await;
    }

    /// 登录失败：记到默认工作区，只记邮箱的指纹（[`email_hash`]），不记邮箱、密码。
    pub fn audit_login_failed(&self, email: Option<&str>, method: &str, reason: &str) {
        let mut d = json!({ "method": method, "reason": reason });
        if let Some(e) = email.map(str::trim).filter(|e| !e.is_empty()) {
            d["email_hash"] = json!(email_hash(e));
        }
        self.audit(Entry::new(&self.default_workspace.id, "auth.login_failed").detail(d));
    }

    /// 能看审计的人：工作区的所有者、管理员（人；agent 不行）。
    async fn require_audit_reader(&self, workspace_id: &str, who: &Principal) -> Result<()> {
        if who.kind == PrincipalKind::Agent {
            return Err(Error::Forbidden("Agent 不能看审计日志".into()));
        }
        let role = self.require(workspace_id, who, false).await?;
        if !role.can_manage() {
            return Err(Error::Forbidden("只有管理员能看审计日志".into()));
        }
        Ok(())
    }

    /// 一页审计（新的在前），和下一页的游标（还有更多时）。
    pub async fn list_audit(
        &self,
        workspace_id: &str,
        who: &Principal,
        q: AuditQuery,
    ) -> Result<(Vec<AuditRow>, Option<String>)> {
        self.require_audit_reader(workspace_id, who).await?;
        self.audit_flush().await;
        let limit = q.limit;
        let mut rows = self
            .storage
            .audit(
                workspace_id,
                AuditQuery {
                    limit: limit + 1,
                    ..q
                },
            )
            .await?;
        let next = if rows.len() as i64 > limit {
            rows.truncate(limit as usize);
            rows.last().map(|r| r.id.to_string())
        } else {
            None
        };
        Ok((rows, next))
    }

    /// 导出前检查权限、把队列写完（之后用 [`Core::audit_page`] 一批批地读）。
    pub async fn begin_audit_export(&self, workspace_id: &str, who: &Principal) -> Result<()> {
        self.require_audit_reader(workspace_id, who).await?;
        self.audit_flush().await;
        Ok(())
    }

    /// 导出时读一批（不再检查权限，先调 [`Core::begin_audit_export`]）。
    pub async fn audit_page(&self, workspace_id: &str, q: AuditQuery) -> Result<Vec<AuditRow>> {
        self.storage.audit(workspace_id, q).await
    }

    pub fn audit_days(&self) -> u32 {
        self.audit_log.days.load(Ordering::Relaxed)
    }

    /// 改保留天数（0 = 一直留着）。启动时按 `OAD_AUDIT_DAYS`。
    pub fn set_audit_days(&self, days: u32) {
        self.audit_log.days.store(days, Ordering::Relaxed);
    }

    /// 删掉超过保留天数的，返回删了几条。
    pub async fn purge_audit(&self) -> Result<u64> {
        let days = self.audit_days();
        if days == 0 {
            return Ok(0);
        }
        self.audit_flush().await;
        let before = ids::now_ms() - days as i64 * 86_400_000;
        self.storage.purge_audit(before).await
    }

    /// 后台：起来一分钟后清一次，之后每天一次；关机时停。
    pub fn spawn_audit_purger(self: &Arc<Self>) {
        let core = Arc::downgrade(self);
        let stop = self.on_shutdown();
        tokio::spawn(async move {
            let work = async move {
                tokio::time::sleep(Duration::from_secs(60)).await;
                loop {
                    let Some(c) = core.upgrade() else { return };
                    match c.purge_audit().await {
                        Ok(0) => {}
                        Ok(n) => tracing::info!("审计日志清掉了 {n} 条超过保留天数的"),
                        Err(e) => tracing::warn!("清审计日志失败：{e}"),
                    }
                    drop(c);
                    tokio::time::sleep(Duration::from_secs(24 * 3600)).await;
                }
            };
            tokio::select! {
                _ = work => {}
                _ = stop => {}
            }
        });
    }
}

/// CSV 的表头。
pub const CSV_HEADER: [&str; 12] = [
    "id",
    "at",
    "actor_id",
    "actor_name",
    "actor_kind",
    "action",
    "target_type",
    "target_id",
    "target_name",
    "detail",
    "ip",
    "user_agent",
];

/// 表格软件会把 `=`、`+`、`-`、`@` 开头的格子当公式：前面加一个 `'`。
fn cell(s: &str) -> String {
    if s.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        format!("'{s}")
    } else {
        s.to_string()
    }
}

/// 一批审计写成 CSV（`header` 时带 BOM 和表头）。时间是 UTC 的 RFC 3339。
pub fn csv_chunk(rows: &[AuditRow], header: bool) -> Result<Vec<u8>> {
    let mut w = csv::WriterBuilder::new().from_writer(Vec::new());
    if header {
        w.write_record(CSV_HEADER)
            .map_err(|e| Error::Internal(e.to_string()))?;
    }
    for r in rows {
        let at = jiff::Timestamp::from_millisecond(r.at)
            .map(|t| t.to_string())
            .unwrap_or_default();
        let opt = |v: &Option<String>| cell(v.as_deref().unwrap_or(""));
        w.write_record([
            r.id.to_string(),
            at,
            opt(&r.actor_id),
            cell(&r.actor_name),
            r.actor_kind.clone(),
            cell(&r.action),
            opt(&r.target_type),
            opt(&r.target_id),
            opt(&r.target_name),
            cell(&r.detail),
            opt(&r.ip),
            opt(&r.user_agent),
        ])
        .map_err(|e| Error::Internal(e.to_string()))?;
    }
    let mut out = w.into_inner().map_err(|e| Error::Internal(e.to_string()))?;
    if header {
        out.splice(0..0, "\u{FEFF}".bytes());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_parsing() {
        let q = AuditQuery::parse(Some("120"), Some(9999), Some("auth.*"), Some(""), None).unwrap();
        assert_eq!(q.before, Some(120));
        assert_eq!(q.limit, MAX_LIMIT);
        assert_eq!(q.action, None);
        assert_eq!(q.action_prefix.as_deref(), Some("auth."));
        assert_eq!(q.actor, None);
        let q = AuditQuery::parse(None, None, Some("member.joined"), None, Some("u1")).unwrap();
        assert_eq!(q.limit, DEFAULT_LIMIT);
        assert_eq!(q.action.as_deref(), Some("member.joined"));
        assert_eq!(q.target.as_deref(), Some("u1"));
        let q = AuditQuery::parse(None, Some(0), Some("*"), None, None).unwrap();
        assert_eq!((q.limit, q.action, q.action_prefix), (1, None, None));
        assert!(AuditQuery::parse(Some("x"), None, None, None, None).is_err());
    }

    #[test]
    fn hashes() {
        assert_eq!(email_hash(" A@Example.com "), email_hash("a@example.com"));
        assert_eq!(email_hash("a@example.com").len(), 8);
        assert_ne!(email_hash("a@example.com"), email_hash("b@example.com"));
        assert_eq!(token_ref("abc").len(), 12);
    }

    #[test]
    fn csv_cells() {
        let r = AuditRow {
            id: 7,
            workspace_id: None,
            at: 0,
            actor_id: None,
            actor_name: "=cmd|' /C calc'!A0".into(),
            actor_kind: "user".into(),
            action: "auth.login".into(),
            target_type: None,
            target_id: None,
            target_name: Some("名字, 带逗号".into()),
            detail: "{\"a\":1}".into(),
            ip: Some("127.0.0.1".into()),
            user_agent: None,
        };
        let s = String::from_utf8(csv_chunk(&[r], true).unwrap()).unwrap();
        assert!(s.starts_with("\u{FEFF}id,at,actor_id"));
        assert!(s.contains("1970-01-01T00:00:00Z"));
        assert!(s.contains("'=cmd"), "{s}");
        assert!(s.contains("\"名字, 带逗号\""));
        assert!(s.contains("\"{\"\"a\"\":1}\""));
    }
}
