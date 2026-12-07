//! 访问控制（docs/m5-contract.md §1）：每个节点（页面、数据库、作品）谁能看、谁能改。
//!
//! - 节点角色从低到高：none、viewer、editor、full。行跟着自己的数据库，不能单独设。
//! - 节点要么继承上级，要么有自己的设置（一般访问 + 授权单子）。从节点往上第一个有自己设置的节点叫访问根，
//!   用它的设置；一直到顶都没有，就是 `general: workspace`、单子是空的。
//! - 有效角色 = max（一般访问给的，单子给本人的，单子给本人所在组的），再按 agent 的 scope 封顶；
//!   工作区的所有者、管理员对每个节点都是 full（被锁住的节点总有人能救回来）。
//! - 每个工作区在内存里放一份 [`AccessIndex`]：上级关系、设置、单子、组成员、agent 的 scope。树、设置、组、成员一变就把
//!   代次（generation）加一，下次用到时重建；一次检查是 O(深度)，结果按（用户, 访问根）缓存在这一代的索引里。
//!   工作区角色不放进索引，每次检查从库里取（和以前的 `require` 一样一次查询），角色变了照样加代次。
//! - 已经连着的长连接（同步、room、SSE）订阅 [`Core::access_watch`]：可能改变谁能看到什么的改动发生时它会变，
//!   连接据此重新判断，不用每条消息都查库。
//! - 内存里的索引只在本进程有效：和同步中心一样，一个库只给一个服务器进程用。
use crate::model::*;
use crate::{Core, Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use tokio::sync::watch;

/// 往上找访问根最多走几层（树不会有环，这是保险）。
const MAX_DEPTH: usize = 256;

/// 升级时回填文件归属做过没有（设置键，见 [`Core::upgrade_file_access`]）。
pub const FILE_HOME_KEY: &str = "access:file_home";

/// 节点角色。
#[derive(
    Serialize,
    Deserialize,
    Clone,
    Copy,
    Debug,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Hash,
    Default,
    utoipa::ToSchema,
)]
#[serde(rename_all = "lowercase")]
pub enum NodeRole {
    /// 看不到（和节点不存在一样）
    #[default]
    None,
    /// 能看、能评论、能用作品
    Viewer,
    /// 还能改内容、建子节点、移动、放回收站
    Editor,
    /// 还能改访问设置、建和撤公开链接
    Full,
}

impl NodeRole {
    pub fn as_str(self) -> &'static str {
        match self {
            NodeRole::None => "none",
            NodeRole::Viewer => "viewer",
            NodeRole::Editor => "editor",
            NodeRole::Full => "full",
        }
    }
    /// 授权单子里的角色（不收 none）。
    pub fn parse_grant(s: &str) -> Option<NodeRole> {
        match s {
            "viewer" => Some(NodeRole::Viewer),
            "editor" => Some(NodeRole::Editor),
            "full" => Some(NodeRole::Full),
            _ => None,
        }
    }
    pub fn can_view(self) -> bool {
        self >= NodeRole::Viewer
    }
    pub fn can_edit(self) -> bool {
        self >= NodeRole::Editor
    }
    /// 用工作区角色的样子表示（给按 `Role::can_write` 判断的老代码）：viewer → Viewer，editor、full → Editor。
    pub fn as_role(self) -> Role {
        if self.can_edit() {
            Role::Editor
        } else {
            Role::Viewer
        }
    }
}

/// 一般访问：工作区成员凭工作区角色能拿到什么。
#[derive(
    Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash, Default, utoipa::ToSchema,
)]
#[serde(rename_all = "lowercase")]
pub enum General {
    /// 按工作区角色（默认）
    #[default]
    Workspace,
    /// 最多是 viewer
    View,
    /// 什么都拿不到，只有单子上的人和组能进
    None,
}

impl General {
    pub fn as_str(self) -> &'static str {
        match self {
            General::Workspace => "workspace",
            General::View => "view",
            General::None => "none",
        }
    }
    pub fn parse(s: &str) -> Option<General> {
        match s {
            "workspace" => Some(General::Workspace),
            "view" => Some(General::View),
            "none" => Some(General::None),
            _ => None,
        }
    }
}

/// 单子上授给谁：人或 agent（存成 user）、组。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum GrantKind {
    User,
    Group,
}

impl GrantKind {
    pub fn as_str(self) -> &'static str {
        match self {
            GrantKind::User => "user",
            GrantKind::Group => "group",
        }
    }
    pub fn parse(s: &str) -> Option<GrantKind> {
        match s {
            "user" => Some(GrantKind::User),
            "group" => Some(GrantKind::Group),
            _ => None,
        }
    }
}

/// 存着的一条授权。
#[derive(Clone, Debug, PartialEq)]
pub struct GrantRow {
    pub kind: GrantKind,
    pub id: String,
    pub role: NodeRole,
}

/// 节点自己的设置（node_access 一行 + 它的单子）。
#[derive(Clone, Debug, PartialEq)]
pub struct NodeAccessRow {
    pub page_id: String,
    pub general: General,
    pub grants: Vec<GrantRow>,
    pub updated_by: Option<String>,
    pub updated_at: i64,
}

/// 用户组。
#[derive(Serialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct Group {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub about: String,
    /// OIDC 的组名：登录时按它同步成员；null = 只在这里管
    pub external: Option<String>,
    pub created_by: Option<String>,
    pub created_at: i64,
    /// 成员数（人和 agent）
    pub members: i64,
}

/// 改组：外层 None = 不改；external 的 Some(None) = 清掉。
#[derive(Default, Clone, Debug)]
pub struct GroupPatch {
    pub name: Option<String>,
    pub about: Option<String>,
    pub external: Option<Option<String>>,
}

/// 建访问索引用的一份快照（存储在一个读事务里取）。
#[derive(Default, Clone, Debug)]
pub struct AccessSnapshot {
    /// 工作区里的节点（不含行，含回收站里的）：(id, 上级)
    pub nodes: Vec<(String, Option<String>)>,
    /// 有自己设置的节点：(id, 一般访问)
    pub settings: Vec<(String, General)>,
    /// (节点, 授权)
    pub grants: Vec<(String, GrantRow)>,
    /// (组, 成员)
    pub group_members: Vec<(String, String)>,
    /// 没撤销的 agent：(id, scope)
    pub agents: Vec<(String, Scope)>,
}

/// 检查时的“谁”：工作区成员，带工作区角色和（agent 的）scope。
#[derive(Clone, Debug, PartialEq)]
pub struct Subject {
    pub user_id: String,
    pub kind: PrincipalKind,
    pub role: Role,
    pub scope: Option<Scope>,
}

impl Subject {
    /// 工作区的所有者、管理员（人）：每个节点都是 full。
    pub fn is_admin(&self) -> bool {
        self.kind == PrincipalKind::User && self.role.can_manage()
    }

    /// 一般访问是 workspace 时给的角色：人按工作区角色（查看者 viewer，其余 full）；agent 按 scope。
    fn base(&self) -> NodeRole {
        match (self.kind, self.scope) {
            (PrincipalKind::Agent, Some(Scope::Read)) => NodeRole::Viewer,
            (PrincipalKind::Agent, Some(Scope::Write)) => NodeRole::Editor,
            (PrincipalKind::Agent, Some(Scope::Admin)) => NodeRole::Full,
            (PrincipalKind::Agent, None) if self.role.can_write() => NodeRole::Editor,
            (PrincipalKind::Agent, None) => NodeRole::Viewer,
            (PrincipalKind::User, _) if self.role.can_write() => NodeRole::Full,
            (PrincipalKind::User, _) => NodeRole::Viewer,
        }
    }

    /// 封顶：agent 不超过 scope 给的（read 的 agent 不管被授什么都只是 viewer）；人不封顶。
    fn cap(&self) -> NodeRole {
        match self.kind {
            PrincipalKind::Agent => self.base(),
            PrincipalKind::User => NodeRole::Full,
        }
    }
}

struct Setting {
    general: General,
    grants: Vec<GrantRow>,
}

/// 一次检查的结果：角色和访问根的一般访问。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Resolved {
    pub role: NodeRole,
    pub general: General,
}

/// 一个工作区的访问索引（某一代）。见模块说明。
pub struct AccessIndex {
    pub workspace_id: String,
    generation: u64,
    /// 节点 → 上级。快照里没有行和之后新建的节点，用到时补进来（[`AccessIndex::note`]）。
    parents: RwLock<HashMap<String, Option<String>>>,
    settings: HashMap<String, Setting>,
    groups_of: HashMap<String, Vec<String>>,
    agents: HashMap<String, Scope>,
    /// 用户 → 访问根 → (算的时候的工作区角色、scope, 结果)
    #[allow(clippy::type_complexity)]
    cache: Mutex<HashMap<String, HashMap<String, (Role, Option<Scope>, NodeRole)>>>,
}

impl AccessIndex {
    pub fn build(workspace_id: &str, generation: u64, snap: AccessSnapshot) -> AccessIndex {
        let mut settings: HashMap<String, Setting> = snap
            .settings
            .into_iter()
            .map(|(id, general)| {
                (
                    id,
                    Setting {
                        general,
                        grants: Vec::new(),
                    },
                )
            })
            .collect();
        for (page, g) in snap.grants {
            if let Some(s) = settings.get_mut(&page) {
                s.grants.push(g);
            }
        }
        let mut groups_of: HashMap<String, Vec<String>> = HashMap::new();
        for (g, u) in snap.group_members {
            groups_of.entry(u).or_default().push(g);
        }
        AccessIndex {
            workspace_id: workspace_id.to_string(),
            generation,
            parents: RwLock::new(snap.nodes.into_iter().collect()),
            settings,
            groups_of,
            agents: snap.agents.into_iter().collect(),
            cache: Mutex::new(HashMap::new()),
        }
    }

    pub fn generation(&self) -> u64 {
        self.generation
    }

    /// 记下一个不在索引里的节点的上级（快照里没有的行、建索引以后新建的节点）。已经有的不改（M5 安全修复）：
    /// 调用方从库里读到的上级可能比索引旧（读完以后别人移走了它），写回去就会按旧的上级算权限。
    /// 同一代的索引里已经有的上级就是对的：换上级（移动、放回到别处、彻底删时拆出来）都会换代，换代后从库里重建。
    pub fn note(&self, id: &str, parent: Option<&str>) {
        if self.parents.read().unwrap().contains_key(id) {
            return;
        }
        self.parents
            .write()
            .unwrap()
            .entry(id.to_string())
            .or_insert_with(|| parent.map(str::to_string));
    }

    /// 一批页面（列页面时）。和 [`AccessIndex::note`] 一样只补没有的。
    pub fn note_all(&self, pages: &[Page]) {
        {
            let p = self.parents.read().unwrap();
            if pages.iter().all(|x| p.contains_key(&x.id)) {
                return;
            }
        }
        let mut p = self.parents.write().unwrap();
        for x in pages {
            p.entry(x.id.clone()).or_insert_with(|| x.parent_id.clone());
        }
    }

    /// 节点有没有自己的设置。
    pub fn has_own(&self, id: &str) -> bool {
        self.settings.contains_key(id)
    }

    /// agent 的 scope（索引里有的、没撤销的）。
    pub fn agent_scope(&self, id: &str) -> Option<Scope> {
        self.agents.get(id).copied()
    }

    fn in_group(&self, user: &str, group: &str) -> bool {
        self.groups_of
            .get(user)
            .is_some_and(|gs| gs.iter().any(|g| g == group))
    }

    /// 节点的访问根（Ok(None) = 一直到顶都没有设置）。Err(id) = 这个节点（或它的某个上级）不在索引里。
    pub fn root_of(&self, node: &str) -> std::result::Result<Option<String>, String> {
        let parents = self.parents.read().unwrap();
        self.walk(&parents, node).map(|r| r.map(str::to_string))
    }

    fn walk<'a>(
        &'a self,
        parents: &'a HashMap<String, Option<String>>,
        node: &'a str,
    ) -> std::result::Result<Option<&'a str>, String> {
        let mut cur = node;
        for _ in 0..MAX_DEPTH {
            if let Some((k, _)) = self.settings.get_key_value(cur) {
                return Ok(Some(k.as_str()));
            }
            match parents.get(cur) {
                Some(Some(p)) => cur = p.as_str(),
                Some(None) => return Ok(None),
                None => return Err(cur.to_string()),
            }
        }
        // 有环（不该有）：当作最严的设置
        Ok(Some(""))
    }

    /// 在这个访问根的设置下的角色。
    fn role_under(&self, s: &Subject, setting: Option<&Setting>) -> NodeRole {
        if s.is_admin() {
            return NodeRole::Full;
        }
        let Some(st) = setting else {
            return s.base();
        };
        let mut r = match st.general {
            General::Workspace => s.base(),
            General::View => s.base().min(NodeRole::Viewer),
            General::None => NodeRole::None,
        };
        for g in &st.grants {
            let hit = match g.kind {
                GrantKind::User => g.id == s.user_id,
                GrantKind::Group => self.in_group(&s.user_id, &g.id),
            };
            if hit && g.role > r {
                r = g.role;
            }
        }
        r.min(s.cap())
    }

    /// 管理员不算“管理员对每个节点都是 full”这条规则时能不能看到（按编辑者的样子算，单子和组照算）。
    /// 审计 `admin.private_access` 用。节点不在索引里：None。
    pub fn visible_without_admin(&self, s: &Subject, node: &str) -> Option<bool> {
        let parents = self.parents.read().unwrap();
        let root = self.walk(&parents, node).ok()?;
        let plain = Subject {
            role: Role::Editor,
            ..s.clone()
        };
        let role = match root {
            None => self.role_under(&plain, None),
            Some(r) => match self.settings.get(r) {
                Some(st) => self.role_under(&plain, Some(st)),
                None => NodeRole::None,
            },
        };
        Some(role.can_view())
    }

    /// 工作区里有没有节点有自己的设置。没有时每个节点都是工作区的默认（成员按工作区角色都看得到）。
    pub fn has_settings(&self) -> bool {
        !self.settings.is_empty()
    }

    /// 索引里认得的、这个人看不到的节点（搜索在查询里排除用）。没有设置、管理员时是空的。
    /// 不在索引里的节点（刚建的、行）不在里面，调用方照旧逐个检查；行按所在的库排除。
    pub fn hidden_nodes(&self, s: &Subject) -> Vec<String> {
        if self.settings.is_empty() || s.is_admin() {
            return vec![];
        }
        let ids: Vec<String> = self.parents.read().unwrap().keys().cloned().collect();
        ids.into_iter()
            .filter(|id| self.resolve(s, id).is_ok_and(|r| !r.role.can_view()))
            .collect()
    }

    /// 一次检查：O(深度)。Err(id) = 不认识的节点，调用方从库里取了 [`AccessIndex::note`] 再来。
    pub fn resolve(&self, s: &Subject, node: &str) -> std::result::Result<Resolved, String> {
        let parents = self.parents.read().unwrap();
        let root = self.walk(&parents, node)?;
        let Some(root) = root else {
            return Ok(Resolved {
                role: self.role_under(s, None),
                general: General::Workspace,
            });
        };
        let Some(setting) = self.settings.get(root) else {
            // 有环
            return Ok(Resolved {
                role: if s.is_admin() {
                    NodeRole::Full
                } else {
                    NodeRole::None
                },
                general: General::None,
            });
        };
        let general = setting.general;
        {
            let cache = self.cache.lock().unwrap();
            if let Some((r, sc, role)) = cache.get(&s.user_id).and_then(|m| m.get(root))
                && *r == s.role
                && *sc == s.scope
            {
                return Ok(Resolved {
                    role: *role,
                    general,
                });
            }
        }
        let role = self.role_under(s, Some(setting));
        self.cache
            .lock()
            .unwrap()
            .entry(s.user_id.clone())
            .or_default()
            .insert(root.to_string(), (s.role, s.scope, role));
        Ok(Resolved { role, general })
    }
}

/// 一个工作区的代次和当前的索引。
struct Space {
    /// 索引的代次：树、设置、组、成员变了就加一
    generation: AtomicU64,
    /// 可能改变了谁能看到什么时加一：长连接据此重新判断
    epoch: watch::Sender<u64>,
    current: Mutex<Option<Arc<AccessIndex>>>,
    building: tokio::sync::Mutex<()>,
}

impl Default for Space {
    fn default() -> Self {
        Space {
            generation: AtomicU64::new(1),
            epoch: watch::channel(0).0,
            current: Mutex::new(None),
            building: tokio::sync::Mutex::new(()),
        }
    }
}

/// 所有工作区的访问索引（[`Core::access`]）。
#[derive(Default)]
pub struct AccessHub {
    spaces: Mutex<HashMap<String, Arc<Space>>>,
}

impl AccessHub {
    fn space(&self, ws: &str) -> Arc<Space> {
        self.spaces
            .lock()
            .unwrap()
            .entry(ws.to_string())
            .or_default()
            .clone()
    }

    /// 树、设置、组、成员变了：索引下次用到时重建。`visibility`：可能改变了谁能看到什么
    /// （访问设置、组成员、成员被移出或改了角色、跨访问根的移动），长连接要重新判断、SSE 发 resync。
    pub fn bump(&self, ws: &str, visibility: bool) {
        let sp = self.space(ws);
        sp.generation.fetch_add(1, Ordering::SeqCst);
        if visibility {
            sp.epoch.send_modify(|e| *e += 1);
        }
    }

    /// 订阅“谁能看到什么可能变了”。
    pub fn watch(&self, ws: &str) -> watch::Receiver<u64> {
        self.space(ws).epoch.subscribe()
    }

    /// 新建的节点：放进当前的索引（没有索引就不用管，建的时候会从库里读）。
    pub fn note_page(&self, page: &Page) {
        let sp = self.space(&page.workspace_id);
        if let Some(ix) = sp.current.lock().unwrap().as_ref() {
            ix.note(&page.id, page.parent_id.as_deref());
        }
    }
}

/// 一个人在一个工作区里看节点：列表、搜索、事件流过滤用。工作区角色取一次（长连接在 [`Core::access_watch`] 变了时重取）。
#[derive(Clone, Debug)]
pub struct NodeFilter {
    pub workspace_id: String,
    /// None = 不是这个工作区的成员（什么都看不到）
    pub subject: Option<Subject>,
}

impl NodeFilter {
    /// 节点的角色（行按所在的库；不存在、别的工作区的是 none）。
    pub async fn role(&self, core: &Core, node: &str) -> Result<NodeRole> {
        Ok(self.resolve(core, node).await?.role)
    }

    pub async fn can_see(&self, core: &Core, node: &str) -> Result<bool> {
        Ok(self.role(core, node).await?.can_view())
    }

    pub async fn resolve(&self, core: &Core, node: &str) -> Result<Resolved> {
        let Some(s) = &self.subject else {
            return Ok(Resolved {
                role: NodeRole::None,
                general: General::Workspace,
            });
        };
        let ix = core.access_index(&self.workspace_id).await?;
        core.index_resolve(&ix, s, node).await
    }
}

/// `GET /pages/{id}/access` 里单子上的一项。
#[derive(Serialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct GrantView {
    /// user（人或 agent）/ group
    #[serde(rename = "type")]
    pub kind: String,
    pub id: String,
    pub name: String,
    /// 人或 agent（type 是 user 时）：user / agent
    #[serde(rename = "kind", skip_serializing_if = "Option::is_none")]
    pub user_kind: Option<PrincipalKind>,
    /// 组的成员数（type 是 group 时）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub members: Option<i64>,
    pub role: NodeRole,
}

/// 节点的访问设置（`GET /pages/{id}/access`）。继承时 general、grants 是访问根的。
#[derive(Serialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct AccessView {
    /// 继承上级（没有自己的设置）
    pub inherit: bool,
    /// 访问根：设置从哪个节点来（自己有设置时是自己）；null = 一直到顶都没有设置
    pub root: Option<String>,
    pub general: General,
    pub grants: Vec<GrantView>,
    /// 调用者在这个节点上的角色
    pub my_role: NodeRole,
    /// 调用者能不能改访问设置（full）
    pub can_manage: bool,
}

/// 一条授权（`PUT /pages/{id}/access` 的请求体里）。
#[derive(Deserialize, Clone, Debug, utoipa::ToSchema)]
pub struct GrantInput {
    /// user / agent / group
    #[serde(rename = "type")]
    pub kind: String,
    pub id: String,
    /// viewer / editor / full
    pub role: String,
}

/// 改访问设置：`{ "inherit": true }`，或者 `{ "inherit": false, "general": "none", "grants": [...] }`。
#[derive(Deserialize, Clone, Debug, Default, utoipa::ToSchema)]
pub struct AccessInput {
    pub inherit: bool,
    /// workspace / view / none；inherit 是 false 时要给
    pub general: Option<String>,
    /// 整个换掉；inherit 是 false 时不给 = 空单子（再加上自己，见约定 §1.1）
    pub grants: Option<Vec<GrantInput>>,
}

fn lock_out() -> Error {
    Error::coded(
        400,
        "would_lock_out",
        "改完以后你自己就没有完全权限了：先把自己加进单子（full）",
        Value::Null,
    )
}

impl Core {
    /// 工作区当前的访问索引（过期了就重建）。
    pub async fn access_index(&self, ws: &str) -> Result<Arc<AccessIndex>> {
        let sp = self.access.space(ws);
        let generation = sp.generation.load(Ordering::SeqCst);
        if let Some(ix) = sp.current.lock().unwrap().as_ref()
            && ix.generation == generation
        {
            return Ok(ix.clone());
        }
        let _b = sp.building.lock().await;
        let generation = sp.generation.load(Ordering::SeqCst);
        if let Some(ix) = sp.current.lock().unwrap().as_ref()
            && ix.generation == generation
        {
            return Ok(ix.clone());
        }
        // 先读代次再读库：读库期间又变了的话，下次用到时代次对不上，再建一次
        let snap = self.storage.access_snapshot(ws).await?;
        let ix = Arc::new(AccessIndex::build(ws, generation, snap));
        *sp.current.lock().unwrap() = Some(ix.clone());
        Ok(ix)
    }

    /// 订阅一个工作区“谁能看到什么可能变了”（长连接用）。
    pub fn access_watch(&self, ws: &str) -> watch::Receiver<u64> {
        self.access.watch(ws)
    }

    /// 工作区里改了访问相关的东西（给别的模块用：比如登录时按 OIDC 同步了组成员）。
    pub fn access_changed(&self, ws: &str) {
        self.access.bump(ws, true);
    }

    /// 检查时的“谁”。不是成员（或者撤销了的 agent）是 None。
    pub async fn subject(&self, ws: &str, who: &Principal) -> Result<Option<Subject>> {
        let Some(role) = self.storage.member_role(ws, &who.user_id).await? else {
            return Ok(None);
        };
        let scope = if who.kind == PrincipalKind::Agent {
            let ix = self.access_index(ws).await?;
            match ix.agent_scope(&who.user_id) {
                Some(s) => Some(s),
                None => match self.storage.agent(&who.user_id).await? {
                    Some(a) if a.active() && a.workspace_id == ws => Some(a.scope),
                    _ => return Ok(None),
                },
            }
        } else {
            None
        };
        Ok(Some(Subject {
            user_id: who.user_id.clone(),
            kind: who.kind,
            role,
            scope,
        }))
    }

    /// 在索引上算一个节点（不认识的节点从库里补；不存在、别的工作区的是 none）。
    pub(crate) async fn index_resolve(
        &self,
        ix: &AccessIndex,
        s: &Subject,
        node: &str,
    ) -> Result<Resolved> {
        let none = Resolved {
            role: NodeRole::None,
            general: General::Workspace,
        };
        for _ in 0..MAX_DEPTH {
            match ix.resolve(s, node) {
                Ok(r) => return Ok(r),
                Err(missing) => match self.storage.page(&missing).await? {
                    Some(p) if p.workspace_id == ix.workspace_id => {
                        ix.note(&p.id, p.parent_id.as_deref())
                    }
                    _ => return Ok(none),
                },
            }
        }
        Ok(none)
    }

    /// 一个人在一个工作区里看节点用的过滤器。
    pub async fn node_filter(&self, ws: &str, who: &Principal) -> Result<NodeFilter> {
        Ok(NodeFilter {
            workspace_id: ws.to_string(),
            subject: self.subject(ws, who).await?,
        })
    }

    /// 调用者在这个页面上的角色和访问根的一般访问（页面已经从库里取出来了）。
    pub(crate) async fn resolve_on(&self, page: &Page, who: &Principal) -> Result<Resolved> {
        let Some(s) = self.subject(&page.workspace_id, who).await? else {
            return Ok(Resolved {
                role: NodeRole::None,
                general: General::Workspace,
            });
        };
        let ix = self.access_index(&page.workspace_id).await?;
        // 节点自己的上级用库里刚读到的（新建的节点也就进了索引）
        ix.note(&page.id, page.parent_id.as_deref());
        self.index_resolve(&ix, &s, &page.id).await
    }

    /// 调用者在这个节点上的角色（行按所在的库）。不存在、在回收站里、看不到都是 none。
    pub async fn node_role(&self, id: &str, who: &Principal) -> Result<NodeRole> {
        match self.storage.page(id).await? {
            Some(p) if p.deleted_at.is_none() => Ok(self.resolve_on(&p, who).await?.role),
            _ => Ok(NodeRole::None),
        }
    }

    /// 节点（不含回收站里的）和调用者的角色，至少要 `need`：看不到报不存在（和真不存在一样），
    /// 看得到但不够报 403。
    pub async fn node_for(
        &self,
        id: &str,
        who: &Principal,
        need: NodeRole,
    ) -> Result<(Page, NodeRole)> {
        let page = match self.storage.page(id).await? {
            Some(p) if p.deleted_at.is_none() => p,
            _ => return Err(Error::NotFound(format!("页面 {id} 不存在"))),
        };
        let r = self.resolve_on(&page, who).await?;
        check_need(id, r.role, need)?;
        // 访问根是“只有单子上的人”：管理员只靠管理员身份打开的，记审计（同一个人同一个节点一天一条）
        if r.general == General::None && r.role == NodeRole::Full && who.kind == PrincipalKind::User
        {
            self.note_private_access(&page, who).await;
        }
        Ok((page, r.role))
    }

    async fn note_private_access(&self, page: &Page, who: &Principal) {
        let Ok(Some(s)) = self.subject(&page.workspace_id, who).await else {
            return;
        };
        if !s.is_admin() {
            return;
        }
        let Ok(ix) = self.access_index(&page.workspace_id).await else {
            return;
        };
        if ix.visible_without_admin(&s, &page.id) == Some(false) {
            self.audit_private_access(who, page);
        }
    }

    /// 回收站里的节点：放回来、彻底删要 editor。
    pub(crate) async fn trashed_for(&self, id: &str, who: &Principal) -> Result<Page> {
        let page = self
            .storage
            .page(id)
            .await?
            .ok_or_else(|| Error::NotFound(format!("页面 {id} 不存在")))?;
        let role = self.resolve_on(&page, who).await?.role;
        check_need(id, role, NodeRole::Editor)?;
        Ok(page)
    }

    /// 在 parent 下建节点（None = 顶层）：顶层看工作区角色（要能写），parent 下要 parent 的 editor。
    /// 看不到的上级和不存在的一样报（“父页面 … 不存在”）。
    ///
    /// 检查前先拿工作区的树锁（M5 安全修复第二轮），返回锁：调用方拿着它写库，检查和写入之间树不会变。
    /// 只想先查一遍、写之前再查的调用方直接 `drop` 掉。
    pub(crate) async fn check_place(
        &self,
        ws: &str,
        who: &Principal,
        parent: Option<&str>,
    ) -> Result<tokio::sync::OwnedMutexGuard<()>> {
        // 不是成员：和以前一样 403（先查，不给随便写的工作区编号建锁）
        self.role(ws, who).await?;
        let tree = self.tree_lock(ws).await;
        self.check_place_in(ws, who, parent).await?;
        Ok(tree)
    }

    /// 同上，调用方已经拿着树锁。
    pub(crate) async fn check_place_in(
        &self,
        ws: &str,
        who: &Principal,
        parent: Option<&str>,
    ) -> Result<()> {
        let Some(parent) = parent else {
            self.require(ws, who, true).await?;
            return Ok(());
        };
        // 不是成员：和以前一样 403
        self.role(ws, who).await?;
        let gone = || Error::BadRequest(format!("父页面 {parent} 不存在"));
        let page = match self.storage.page(parent).await? {
            Some(p) if p.deleted_at.is_none() && p.workspace_id == ws => p,
            _ => return Err(gone()),
        };
        let role = self.resolve_on(&page, who).await?.role;
        if !role.can_view() {
            return Err(gone());
        }
        if !role.can_edit() {
            return Err(Error::Forbidden("只读权限".into()));
        }
        Ok(())
    }

    /// 只留下调用者看得到的页面，填上 access、my_role、orphan（上级看不到、自己看得到）。
    pub async fn visible_pages(
        &self,
        ws: &str,
        who: &Principal,
        pages: Vec<Page>,
    ) -> Result<Vec<Page>> {
        let Some(s) = self.subject(ws, who).await? else {
            return Ok(Vec::new());
        };
        self.visible_pages_as(ws, &s, pages).await
    }

    /// 同上，“谁”已经取好了。
    pub(crate) async fn visible_pages_as(
        &self,
        ws: &str,
        s: &Subject,
        pages: Vec<Page>,
    ) -> Result<Vec<Page>> {
        let s = s.clone();
        let ix = self.access_index(ws).await?;
        // 快路：工作区里没有节点有自己的设置时，每个节点都是工作区的默认，角色都一样，不用逐个算
        if !ix.has_settings() {
            let role = ix.role_under(&s, None);
            if role.can_view() {
                return Ok(pages
                    .into_iter()
                    .map(|mut p| {
                        p.access = Some(General::Workspace);
                        p.my_role = Some(role);
                        p
                    })
                    .collect());
            }
        }
        ix.note_all(&pages);
        let mut roles: HashMap<String, Resolved> = HashMap::with_capacity(pages.len());
        for p in &pages {
            let r = match ix.resolve(&s, &p.id) {
                Ok(r) => r,
                Err(_) => self.index_resolve(&ix, &s, &p.id).await?,
            };
            roles.insert(p.id.clone(), r);
        }
        let mut out = Vec::with_capacity(pages.len());
        for mut p in pages {
            let r = roles[&p.id];
            if !r.role.can_view() {
                continue;
            }
            let parent_seen = match &p.parent_id {
                None => true,
                Some(pid) => match roles.get(pid) {
                    Some(x) => x.role.can_view(),
                    None => self.index_resolve(&ix, &s, pid).await?.role.can_view(),
                },
            };
            p.access = Some(r.general);
            p.my_role = Some(r.role);
            p.orphan = (!parent_seen).then_some(true);
            out.push(p);
        }
        Ok(out)
    }

    /// 一个页面给调用者看的样子：带上 access、my_role、orphan。
    pub async fn page_view(&self, id: &str, who: &Principal) -> Result<Page> {
        let (page, _) = self.node_for(id, who, NodeRole::Viewer).await?;
        let mut v = self
            .visible_pages(&page.workspace_id, who, vec![page.clone()])
            .await?;
        Ok(v.pop().unwrap_or(page))
    }

    /// 节点的访问设置（能看就能读）。行给所在库的。
    pub async fn get_access(&self, id: &str, who: &Principal) -> Result<AccessView> {
        let (page, _) = self.node_for(id, who, NodeRole::Viewer).await?;
        self.access_view(&page, who).await
    }

    async fn access_view(&self, page: &Page, who: &Principal) -> Result<AccessView> {
        let node = node_of(page);
        let r = self.resolve_on(page, who).await?;
        let ix = self.access_index(&page.workspace_id).await?;
        let root = match ix.root_of(&node) {
            Ok(r) => r.filter(|x| !x.is_empty()),
            Err(_) => None,
        };
        let own = match &root {
            Some(r) => self.storage.node_access(r).await?,
            None => None,
        };
        let (general, grants) = match own {
            Some(a) => (a.general, a.grants),
            None => (General::Workspace, Vec::new()),
        };
        let mut views = Vec::with_capacity(grants.len());
        for g in grants {
            match g.kind {
                GrantKind::User => {
                    let (name, kind) = match self.storage.user(&g.id).await? {
                        Some(u) => (u.name, u.kind),
                        None => (String::new(), PrincipalKind::User),
                    };
                    views.push(GrantView {
                        kind: "user".into(),
                        id: g.id,
                        name,
                        user_kind: Some(kind),
                        members: None,
                        role: g.role,
                    });
                }
                GrantKind::Group => {
                    let (name, members) = match self.storage.group(&g.id).await? {
                        Some(x) => (x.name, x.members),
                        None => (String::new(), 0),
                    };
                    views.push(GrantView {
                        kind: "group".into(),
                        id: g.id,
                        name,
                        user_kind: None,
                        members: Some(members),
                        role: g.role,
                    });
                }
            }
        }
        Ok(AccessView {
            inherit: root.as_deref() != Some(node.as_str()),
            root,
            general,
            grants: views,
            my_role: r.role,
            can_manage: r.role == NodeRole::Full,
        })
    }

    /// 改访问设置（要 full）。改完自己必须还是 full（管理员除外），否则 400 `would_lock_out`；
    /// 从继承改成自己设置时，单子自动加上操作人的 full。
    pub async fn set_access(
        &self,
        id: &str,
        who: &Principal,
        input: AccessInput,
    ) -> Result<AccessView> {
        // 检查和写入在树锁里（M5 安全修复第二轮）：检查完、写之前别人移进来的节点也按写入后的设置算。
        // 不是成员不排队（第三轮）
        let _tree = self.tree_lock_member(id, who).await?;
        let (page, _) = self.node_for(id, who, NodeRole::Full).await?;
        if page.kind == "row" {
            return Err(Error::BadRequest(
                "行跟着所在的数据库，不能单独设访问权限".into(),
            ));
        }
        let ws = page.workspace_id.clone();
        let subject = self
            .subject(&ws, who)
            .await?
            .ok_or_else(|| Error::NotFound(format!("页面 {id} 不存在")))?;
        let before = self.storage.node_access(id).await?;
        let had_own = before.is_some();
        let set = if input.inherit {
            None
        } else {
            let general = match input.general.as_deref().map(str::trim) {
                Some(g) => General::parse(g).ok_or_else(|| {
                    Error::BadRequest(format!("general 只能是 workspace、view、none，不是 {g}"))
                })?,
                None => {
                    return Err(Error::BadRequest(
                        "不继承时要给 general（workspace、view、none）".into(),
                    ));
                }
            };
            let mut grants = self
                .check_grants(&ws, input.grants.unwrap_or_default())
                .await?;
            if !had_own
                && !grants
                    .iter()
                    .any(|g| g.kind == GrantKind::User && g.id == who.user_id)
            {
                grants.push(GrantRow {
                    kind: GrantKind::User,
                    id: who.user_id.clone(),
                    role: NodeRole::Full,
                });
            }
            Some((general, grants))
        };
        // 改完以后自己还得是 full（管理员不受限）
        if !subject.is_admin() {
            let after = self.role_after(&page, &subject, set.as_ref()).await?;
            if after != NodeRole::Full {
                return Err(lock_out());
            }
        }
        let before = match &before {
            Some(b) => self.access_detail(Some((b.general, &b.grants))).await,
            None => self.access_detail(None).await,
        };
        let after = match &set {
            Some((g, grants)) => self.access_detail(Some((*g, grants))).await,
            None => self.access_detail(None).await,
        };
        self.pauses.at(crate::testhook::at::ACCESS_WRITE).await;
        self.storage.set_node_access(id, set, &who.user_id).await?;
        self.access.bump(&ws, true);
        // 审计：变更前后的设置（HTTP 和 MCP 都走这里）；没变不记
        if before != after {
            self.audit(
                crate::audit::Entry::new(&ws, "access.changed")
                    .by(who)
                    .page(&page)
                    .detail(serde_json::json!({ "before": before, "after": after })),
            );
        }
        self.access_view(&page, who).await
    }

    /// 审计里的一边：`{ "inherit": true }`，或者 `{ general, grants: [{ type, id, name, role }] }`（名字是记的时候的）。
    async fn access_detail(&self, set: Option<(General, &[GrantRow])>) -> Value {
        let Some((general, grants)) = set else {
            return serde_json::json!({ "inherit": true });
        };
        // 先人后组、同类按编号排（和存储读出来的顺序一样），前后好比
        let mut sorted: Vec<&GrantRow> = grants.iter().collect();
        sorted.sort_by(|a, b| {
            (a.kind == GrantKind::Group, &a.id).cmp(&(b.kind == GrantKind::Group, &b.id))
        });
        let mut out = Vec::with_capacity(grants.len());
        for g in sorted {
            // 单子里 agent 和人一样存成 user：审计里按账号的种类写 agent
            let (ty, name) = match g.kind {
                GrantKind::User => match self.storage.user(&g.id).await.ok().flatten() {
                    Some(u) if u.kind == PrincipalKind::Agent => ("agent", Some(u.name)),
                    u => ("user", u.map(|u| u.name)),
                },
                GrantKind::Group => (
                    "group",
                    self.storage
                        .group(&g.id)
                        .await
                        .ok()
                        .flatten()
                        .map(|x| x.name),
                ),
            };
            out.push(serde_json::json!({
                "type": ty,
                "id": g.id,
                "name": name.unwrap_or_default(),
                "role": g.role.as_str(),
            }));
        }
        serde_json::json!({ "general": general.as_str(), "grants": out })
    }

    /// 假设节点的设置改成 set（None = 继承），这个人在它上面的角色。
    async fn role_after(
        &self,
        page: &Page,
        s: &Subject,
        set: Option<&(General, Vec<GrantRow>)>,
    ) -> Result<NodeRole> {
        if s.is_admin() {
            return Ok(NodeRole::Full);
        }
        match set {
            Some((general, grants)) => {
                let ix = self.access_index(&page.workspace_id).await?;
                let st = Setting {
                    general: *general,
                    grants: grants.clone(),
                };
                Ok(ix.role_under(s, Some(&st)))
            }
            // 继承：看上级（顶层就是工作区的默认）
            None => match &page.parent_id {
                Some(p) => {
                    let ix = self.access_index(&page.workspace_id).await?;
                    Ok(self.index_resolve(&ix, s, p).await?.role)
                }
                None => {
                    let ix = self.access_index(&page.workspace_id).await?;
                    Ok(ix.role_under(s, None))
                }
            },
        }
    }

    /// 检查授权单子：只能给本工作区的成员（人、agent）和组；同一个人 / 组只能出现一次。
    async fn check_grants(&self, ws: &str, input: Vec<GrantInput>) -> Result<Vec<GrantRow>> {
        if input.len() > 500 {
            return Err(Error::BadRequest("单子太长了（最多 500 项）".into()));
        }
        let mut out: Vec<GrantRow> = Vec::with_capacity(input.len());
        let mut seen = HashSet::new();
        for g in input {
            let role = NodeRole::parse_grant(g.role.trim()).ok_or_else(|| {
                Error::BadRequest(format!("role 只能是 viewer、editor、full，不是 {}", g.role))
            })?;
            let id = g.id.trim().to_string();
            let kind = match g.kind.trim() {
                "user" | "agent" => {
                    if self.storage.member_role(ws, &id).await?.is_none() {
                        return Err(Error::BadRequest(format!("{id} 不是这个工作区的成员")));
                    }
                    GrantKind::User
                }
                "group" => {
                    if !self
                        .storage
                        .group(&id)
                        .await?
                        .is_some_and(|x| x.workspace_id == ws)
                    {
                        return Err(Error::BadRequest(format!("组 {id} 不存在")));
                    }
                    GrantKind::Group
                }
                t => {
                    return Err(Error::BadRequest(format!(
                        "type 只能是 user、agent、group，不是 {t}"
                    )));
                }
            };
            if !seen.insert((kind, id.clone())) {
                return Err(Error::BadRequest(format!("{id} 在单子里出现了两次")));
            }
            out.push(GrantRow { kind, id, role });
        }
        Ok(out)
    }

    /// 节点的访问根（不认识的上级从库里补）。算不出来（有环、不在这个工作区）当作最严的（`Some("")`）。
    pub(crate) async fn index_root(&self, ix: &AccessIndex, node: &str) -> Result<Option<String>> {
        for _ in 0..MAX_DEPTH {
            match ix.root_of(node) {
                Ok(r) => return Ok(r),
                Err(missing) => match self.storage.page(&missing).await? {
                    Some(p) if p.workspace_id == ix.workspace_id => {
                        ix.note(&p.id, p.parent_id.as_deref())
                    }
                    _ => return Ok(Some(String::new())),
                },
            }
        }
        Ok(Some(String::new()))
    }

    /// 移到 new_parent 下会不会改变节点的有效访问（M5 安全修复）：节点自己没有设置、访问根换了。
    /// 算不出来的当作会变（宁可多拒）。
    pub(crate) async fn access_would_change(
        &self,
        page: &Page,
        new_parent: Option<&str>,
    ) -> Result<bool> {
        if page.parent_id.as_deref() == new_parent {
            return Ok(false);
        }
        let ix = self.access_index(&page.workspace_id).await?;
        if ix.has_own(&page.id) {
            return Ok(false);
        }
        let a = match &page.parent_id {
            Some(p) => self.index_root(&ix, p).await?,
            None => None,
        };
        let b = match new_parent {
            Some(p) => self.index_root(&ix, p).await?,
            None => None,
        };
        let unknown = |x: &Option<String>| x.as_deref() == Some("");
        Ok(a != b || unknown(&a) || unknown(&b))
    }

    /// 放回来时上级不在了、要放到最外层（M5 安全修复）：节点自己没有设置的，先把它原来的有效设置（访问根的一般访问和单子）
    /// 复制到它自己身上，放回来以后谁能看到它不变。审计记 `access.changed`，`reason: "restore"`。
    pub(crate) async fn keep_access_on_restore(&self, page: &Page, who: &Principal) -> Result<()> {
        let Some(parent) = &page.parent_id else {
            return Ok(());
        };
        if page.kind == "row" {
            return Ok(());
        }
        if self
            .storage
            .page(parent)
            .await?
            .is_some_and(|p| p.deleted_at.is_none())
        {
            return Ok(());
        }
        if self.pin_access(page, Some(who), "restore").await? {
            self.access.bump(&page.workspace_id, true);
        }
        Ok(())
    }

    /// 节点自己没有设置时，把它现在的有效设置（访问根的一般访问和单子）复制到它身上：之后挪到哪里，谁能看到、谁能改都不变。
    /// 访问根是工作区的默认（一直到顶都没有设置）时不用复制。返回复制了没有。
    /// 复制了就让索引换代（不发 resync：谁能看到什么没变），审计记 `access.changed`，detail 带 `reason`
    /// （`restore`：放回时原来的上级不在了；`purge`：彻底删时挪走没在回收站里的节点；`delete`：删除时挪走的节点）。
    /// `who` 是 None 时是服务器自己做的（后台清回收站）。
    pub(crate) async fn pin_access(
        &self,
        page: &Page,
        who: Option<&Principal>,
        reason: &str,
    ) -> Result<bool> {
        let ix = self.access_index(&page.workspace_id).await?;
        if ix.has_own(&page.id) {
            return Ok(false);
        }
        let root = match &page.parent_id {
            Some(p) => self.index_root(&ix, p).await?,
            None => None,
        };
        let set = match root.as_deref() {
            // 原来就是工作区的默认：放到最外层也一样
            None => return Ok(false),
            Some("") => (General::None, Vec::new()),
            Some(r) => match self.storage.node_access(r).await? {
                Some(a) => (a.general, a.grants),
                None => (General::None, Vec::new()),
            },
        };
        let after = self.access_detail(Some((set.0, &set.1))).await;
        self.storage
            .set_node_access(&page.id, Some(set), who.map_or("", |w| w.user_id.as_str()))
            .await?;
        self.access.bump(&page.workspace_id, false);
        let mut e = crate::audit::Entry::new(&page.workspace_id, "access.changed");
        if let Some(w) = who {
            e = e.by(w);
        }
        self.audit(e.page(page).detail(serde_json::json!({
            "before": { "inherit": true },
            "after": after,
            "reason": reason,
        })));
        Ok(true)
    }

    /// 挪到 dest 下（放最后），谁能看到、谁能改都不变：自己没有设置、挪过去访问根会变的，先复制现在的有效设置
    /// （[`Core::pin_access`]）。持树锁时调。
    pub(crate) async fn move_keeping_access(
        &self,
        page: &Page,
        dest: Option<&str>,
        who: Option<&Principal>,
        reason: &str,
    ) -> Result<Page> {
        if self.access_would_change(page, dest).await? {
            self.pin_access(page, who, reason).await?;
        }
        self.storage
            .move_page(&page.id, dest.map(str::to_string), Placement::Last)
            .await
    }

    /// 删除 page 时挪出来的子树放到哪里（M5 安全修复第三轮）：
    /// - 被删节点原来的上级；删的是一行就放到库的上级下面（以前放在库下面：不是行的页面挂在库下面，表格、侧栏都不显示），
    ///   库在最外层就放到最外层；
    /// - 这个上级不能用了（不在、在回收站里、不在这个工作区）就放到最外层。挪出来的子树最上面的节点都有自己的设置，
    ///   放到哪里谁能看到都不变。以前照样往里挪，`move_page` 一直报错，删除总是 409“请重试”，
    ///   而没有这种子树的节点删得掉，两者的差别告诉调用者“下面有你看不到的东西”。
    pub(crate) async fn spare_dest(&self, page: &Page) -> Result<Option<String>> {
        let mut dest = page.parent_id.clone();
        if page.kind == "row"
            && let Some(db) = &dest
        {
            dest = self.storage.page(db).await?.and_then(|d| d.parent_id);
        }
        let Some(d) = dest else {
            return Ok(None);
        };
        Ok(match self.storage.page(&d).await? {
            Some(p) if p.deleted_at.is_none() && p.workspace_id == page.workspace_id => Some(d),
            _ => None,
        })
    }

    /// 删除 page（进回收站）之前：子树里调用者不能编辑的部分（[`Core::protected_tops`]，已经单独进了回收站的不算）
    /// 挪到 [`Core::spare_dest`] 下，其余的才跟着进回收站。删除页面、删行（删行接口、撤销加行）都走这里（第三轮：
    /// 以前删行接口、撤销加行不挪，行下面的私密页挂在回收站里的行下面，彻底删行时被连带删掉）。持树锁时调。
    pub(crate) async fn spare_protected(&self, page: &Page, who: &Principal) -> Result<()> {
        let tops: Vec<Page> = self
            .protected_tops(page, who)
            .await?
            .into_iter()
            .filter(|h| h.deleted_at.is_none())
            .collect();
        if tops.is_empty() {
            return Ok(());
        }
        let dest = self.spare_dest(page).await?;
        let ix = self.access_index(&page.workspace_id).await?;
        for h in tops {
            // 这些节点一定有自己的设置：它的上级调用者能编辑、它不能，两者的访问根不同（第三轮：放到最外层也靠这一条）。
            // 万一没有（不该发生），先复制它现在的有效设置再挪，谁能看到照样不变
            debug_assert!(ix.has_own(&h.id), "挪出来的子树 {} 没有自己的设置", h.id);
            if !ix.has_own(&h.id) {
                tracing::error!(
                    "删除时挪出来的子树 {} 没有自己的设置，先复制有效设置再挪",
                    h.id
                );
            }
            // 调用者可能看不到它：出错时错误里不带它的编号
            let moved = self
                .move_keeping_access(&h, dest.as_deref(), Some(who), "delete")
                .await
                .map_err(crate::conceal)?;
            ix.note(&moved.id, moved.parent_id.as_deref());
            // 看得到它的人收到 page.moved（按节点过滤），侧栏跟着变
            self.events.page(crate::EventKind::Moved, moved);
        }
        // 挪走的节点自己有设置，谁能看到、谁能改都不变：只让索引换代，不加 epoch、不给 SSE 发 resync（第二轮）。
        // 以前发 resync，所有订阅者都收得到，删的人就知道了“这个节点下面有我看不到的东西”
        self.access.bump(&page.workspace_id, false);
        Ok(())
    }

    /// 节点子树里调用者不能编辑的、最上面的那些（不含节点自己，不含行）：删除、彻底删除不碰它们。
    /// M5 安全修复保护的是“看不到的”，第二轮改成“不能编辑的”：只能看的子页、只读的库（连同它的行）也不能被上级的编辑者删掉。
    /// 这样的节点一定有自己的设置（上级能编辑、它不能，访问根就不是同一个），挪到别处谁能看到、谁能改都不变。
    pub(crate) async fn protected_tops(&self, page: &Page, who: &Principal) -> Result<Vec<Page>> {
        let ix = self.access_index(&page.workspace_id).await?;
        if !ix.has_settings() {
            return Ok(Vec::new());
        }
        let filter = self.node_filter(&page.workspace_id, who).await?;
        let mut spared: HashSet<String> = HashSet::new();
        let mut tops = Vec::new();
        // 从浅到深：上级先算
        for n in self.storage.subtree(&page.id).await? {
            if n.id == page.id {
                continue;
            }
            ix.note(&n.id, n.parent_id.as_deref());
            if n.parent_id.as_ref().is_some_and(|p| spared.contains(p)) {
                spared.insert(n.id.clone());
                continue;
            }
            // 行没有自己的设置，跟着库：库能编辑，行就能编辑
            if n.kind != "row" && !filter.role(self, &n.id).await?.can_edit() {
                spared.insert(n.id.clone());
                tops.push(n);
            }
        }
        Ok(tops)
    }

    /// 节点在树里移动了（parent 变了）：之前算（移动前的索引），跨了访问根就算“谁能看到什么变了”。
    pub(crate) async fn moving(&self, page: &Page, new_parent: Option<&str>) -> Result<bool> {
        if page.parent_id.as_deref() == new_parent {
            return Ok(false);
        }
        let ix = self.access_index(&page.workspace_id).await?;
        if ix.has_own(&page.id) {
            // 自己有设置：子树的角色不变，但上级能不能看到（orphan）会变
            return Ok(true);
        }
        let root = |p: Option<&str>| -> Option<Option<String>> {
            match p {
                None => Some(None),
                Some(p) => ix.root_of(p).ok(),
            }
        };
        let (a, b) = (root(page.parent_id.as_deref()), root(new_parent));
        Ok(a.is_none() || b.is_none() || a != b)
    }
}

impl Core {
    /// 某个成员（人或 agent，按编号）能不能看到这个节点：发通知、投 webhook 前用。
    pub async fn member_can_see(
        &self,
        ws: &str,
        user_id: &str,
        kind: PrincipalKind,
        node: &str,
    ) -> Result<bool> {
        let who = Principal {
            user_id: user_id.to_string(),
            name: String::new(),
            kind,
        };
        let Some(s) = self.subject(ws, &who).await? else {
            return Ok(false);
        };
        let ix = self.access_index(ws).await?;
        Ok(self.index_resolve(&ix, &s, node).await?.role.can_view())
    }

    /// 能不能读这个上传文件（§1.2，M5 安全修复改成按归属）：上传者、工作区管理员、能看到归属节点（`home_id`）的人。
    /// 还没有归属的只有上传者和管理员能读；例外是成员的头像（同一个工作区的成员都能看）。
    /// 正文里引用了它（file_refs）不算：引用是索引器从正文里抽的，不知道是谁写的，往自己的页面里写别人私密文件的
    /// 地址不能让人多看到什么。
    pub async fn can_read_file(&self, f: &FileRow, who: &Principal) -> Result<bool> {
        let Some(s) = self.subject(&f.workspace_id, who).await? else {
            return Ok(false);
        };
        if s.is_admin() || f.created_by.as_deref() == Some(who.user_id.as_str()) {
            return Ok(true);
        }
        if let Some(home) = &f.home_id {
            let ix = self.access_index(&f.workspace_id).await?;
            if self.index_resolve(&ix, &s, home).await?.role.can_view() {
                return Ok(true);
            }
        }
        // 头像：上传的人现在用着它、也是这个工作区的成员
        if let Some(up) = &f.created_by
            && self
                .storage
                .user_prefs(up)
                .await?
                .avatar
                .as_deref()
                .and_then(crate::media::own_file_id)
                .is_some_and(|id| id == f.id)
            && self
                .storage
                .member_role(&f.workspace_id, up)
                .await?
                .is_some()
        {
            return Ok(true);
        }
        Ok(false)
    }

    /// 管理员把文件归到一个节点（M5 安全修复第二轮；命令行 `open-agent-artifacts file claim`）：升级以后回填不到归属的文件
    /// 只有上传者和管理员能读，管理员确认它该属于哪一页以后用这个。节点要在、不在回收站里、和文件在同一个工作区；
    /// 已经有归属的也改。不查调用者的权限：只给服务器的运维用（能打开数据目录或数据库的人）。
    pub async fn set_file_home(&self, file_id: &str, node_id: &str) -> Result<FileRow> {
        set_file_home(self.storage.as_ref(), file_id, node_id).await
    }

    /// 写内容时认领文件（M5 安全修复）：HTTP 或 MCP 往 node 里写了引用这些文件的内容，写的人是上传者（或者管理员）时，
    /// 还没有归属的就归到 node。已经有归属的不动；索引器不调这个（它不知道内容是谁写的）。
    pub(crate) async fn claim_files(
        &self,
        ws: &str,
        node: &str,
        who: &Principal,
        files: Vec<String>,
    ) -> Result<()> {
        if files.is_empty() {
            return Ok(());
        }
        let admin = self.subject(ws, who).await?.is_some_and(|s| s.is_admin());
        let uploader = (!admin).then(|| who.user_id.clone());
        self.storage.claim_files(ws, node, files, uploader).await
    }

    /// 从 M5 之前的版本升级时的一次性步骤（Core 打开时做完再接请求，M5 安全修复第二轮）：
    /// 1. 补记库里“文件”格子的引用（`backfill_row_file_refs`）；
    /// 2. 补记正文里的引用（`backfill_body_file_refs`）：旧版本靠索引异步记，停机前没索引到的页面会漏；
    /// 3. 回填已有文件的归属（`Storage::backfill_file_homes`）。要用到前两步记下的引用，所以排在最后；
    ///    以前在迁移 013 里做，比第 1 步早，库格子里的附件回填不到归属。
    ///
    /// 回填规则：引用这个文件的节点里，取同时满足下面几条的、创建最早的那个；都不满足就留空（只有上传者和管理员能读）。
    /// - 不在回收站里；
    /// - 上传者建的，或者在它的编辑记录里出现过（正文的作者，含行详情里的正文；正文的版本历史；作品的版本）；
    /// - 是库的行时，也认上传者写过的格子（库历史里他写的、新值里有这个文件）。
    ///
    /// 别人往自己的页面里写进来的引用不算：升级前人人能读文件，谁都可能把别人的文件地址写进自己更早的页面。
    /// 第 1、3 步各用一个设置键记着做过没有（`access:row_file_refs`、`access:file_home`），第 2 步跟着第 3 步的键，
    /// 做完才记，中途停了下次重做（都能重跑）。
    pub(crate) async fn upgrade_file_access(&self) -> Result<()> {
        upgrade_file_access(self.storage.as_ref()).await
    }
}

/// 见 [`Core::set_file_home`]。只用存储：命令行不开 `Core` 也能用（服务器在跑时也行，见 [`crate::storage::InstanceLock::Shared`]）。
pub async fn set_file_home(
    storage: &dyn crate::Storage,
    file_id: &str,
    node_id: &str,
) -> Result<FileRow> {
    let f = storage
        .file(file_id)
        .await?
        .ok_or_else(|| Error::NotFound(format!("文件 {file_id} 不存在")))?;
    match storage.page(node_id).await? {
        Some(p) if p.workspace_id != f.workspace_id => {
            return Err(Error::BadRequest(format!(
                "节点 {node_id} 和文件不在同一个工作区"
            )));
        }
        Some(p) if p.deleted_at.is_none() => {}
        _ => {
            return Err(Error::NotFound(format!(
                "节点 {node_id} 不存在（或者在回收站里）"
            )));
        }
    }
    storage.set_file_home(file_id, Some(node_id)).await?;
    storage
        .file(file_id)
        .await?
        .ok_or_else(|| Error::NotFound(format!("文件 {file_id} 不存在")))
}

/// 见 [`Core::upgrade_file_access`]。只用存储：命令行列没有归属的文件之前也做一遍（做过了什么也不做）。
pub async fn upgrade_file_access(storage: &dyn crate::Storage) -> Result<()> {
    backfill_row_file_refs(storage).await?;
    backfill_body_file_refs(storage).await?;
    if let Some(n) = storage.backfill_file_homes(FILE_HOME_KEY).await?
        && n > 0
    {
        tracing::info!("升级：按上传者建过、编辑过的节点回填了 {n} 个文件的归属");
    }
    Ok(())
}

/// 正文里引用的上传文件，以前是搜索索引过后台异步记进 file_refs 的：旧版本停机前还没来得及索引的页面没记上，
/// 回填归属时就找不到引用它的页面（升级后只有上传者和管理员能读，而且新版的索引和回填谁先谁后不一定）。
/// 所以回填归属之前，把每一页的正文过一遍、补记引用。和回填归属算一次：归属回填做过了就不做（补记能重跑）。
async fn backfill_body_file_refs(storage: &dyn crate::Storage) -> Result<()> {
    if storage.setting(FILE_HOME_KEY).await?.is_some() {
        return Ok(());
    }
    let mut n = 0usize;
    for p in storage.all_pages().await? {
        // 作品的文件在上传时就记了引用（`artifacts::store_file`），不在正文里
        if p.kind == crate::artifacts::KIND {
            continue;
        }
        let log = storage.load_doc(&p.id).await?;
        if log.snapshot.is_none() && log.updates.is_empty() {
            continue;
        }
        let files = tokio::task::spawn_blocking(move || -> Result<Vec<String>> {
            let doc = crate::PageDoc::new(oad_doc::server_client_id());
            if let Some(s) = &log.snapshot {
                doc.apply_update(s)?;
            }
            for u in &log.updates {
                doc.apply_update(u)?;
            }
            let mut out = Vec::new();
            crate::search::collect_files(&doc.to_node(), &mut out);
            Ok(out)
        })
        .await
        .map_err(|e| Error::Internal(e.to_string()))??;
        if !files.is_empty() {
            storage.add_file_refs(&p.id, files).await?;
            n += 1;
        }
    }
    if n > 0 {
        tracing::info!("升级：从 {n} 个页面的正文里补记了上传文件的引用");
    }
    Ok(())
}

/// 以前库里“文件”格子用的上传文件没记 file_refs（只记了正文里的）：补记一次（行 → 文件），之后由搜索索引跟着记。
async fn backfill_row_file_refs(storage: &dyn crate::Storage) -> Result<()> {
    const KEY: &str = "access:row_file_refs";
    if storage.setting(KEY).await?.is_some() {
        return Ok(());
    }
    for (db, _) in storage.db_seqs().await? {
        let (_, rows, _) = storage.db_rows(&db, None).await?;
        for r in rows {
            let files = row_files(&r);
            if !files.is_empty() {
                storage.add_file_refs(&r.id, files).await?;
            }
        }
    }
    // 做完才记（中途停了下次重做；补记是 INSERT OR IGNORE，能重跑）
    storage
        .put_setting(KEY, Some(crate::ids::now_ms().to_string()))
        .await
}

impl Core {
    /// 这个库里调用者看不到内容的属性（§1.2 数据库的关系列）：关联到看不到的库的关系列，
    /// 以及沿着它们汇总的、公式里用到它们的（一直传下去）。
    pub(crate) async fn hidden_props(
        &self,
        db: &Page,
        schema: &oad_db::schema::Schema,
        who: &Principal,
    ) -> Result<HashSet<String>> {
        Ok(self.relation_mask(db, schema, who).await?.props)
    }

    /// 调用者看这个库时要遮住的：看不到的关联库，和因此看不到的列。查询、导出用 `engine_masked(dbs)`：
    /// 引擎里不装这些库，按这些列筛选、排序、分组、算公式和汇总时，关联的行当作不存在（不能拿来试探）。
    pub(crate) async fn relation_mask(
        &self,
        db: &Page,
        schema: &oad_db::schema::Schema,
        who: &Principal,
    ) -> Result<RelMask> {
        let mut dbs = BTreeSet::new();
        for id in related_dbs(db, schema) {
            if !self.node_role(&id, who).await?.can_view() {
                dbs.insert(id);
            }
        }
        Ok(RelMask::new(schema, dbs))
    }
}

/// 看一个库时要遮住的关联：`dbs` 是看不到的关联库，`props` 是因此看不到的列
/// （关联到它们的关系列，沿着这些列汇总的，公式里用到这些列的，一直传下去）。
#[derive(Debug, Default, Clone)]
pub struct RelMask {
    pub dbs: BTreeSet<String>,
    pub props: HashSet<String>,
}

impl RelMask {
    pub fn new(schema: &oad_db::schema::Schema, dbs: BTreeSet<String>) -> RelMask {
        let mut hidden = HashSet::new();
        for p in &schema.props {
            if let Some(r) = &p.relation
                && dbs.contains(&r.db_id)
            {
                hidden.insert(p.key.clone());
            }
        }
        if hidden.is_empty() {
            return RelMask { dbs, props: hidden };
        }
        loop {
            let before = hidden.len();
            for p in &schema.props {
                if hidden.contains(&p.key) {
                    continue;
                }
                let by_rollup = p.rollup.as_ref().is_some_and(|r| {
                    hidden.contains(&r.relation)
                        || schema
                            .find(&r.relation)
                            .is_some_and(|x| hidden.contains(&x.key))
                });
                let by_formula = p.formula.as_ref().is_some_and(|f| {
                    schema.props.iter().any(|q| {
                        hidden.contains(&q.key) && (f.contains(&q.name) || f.contains(&q.key))
                    })
                });
                if by_rollup || by_formula {
                    hidden.insert(p.key.clone());
                }
            }
            if hidden.len() == before {
                break;
            }
        }
        RelMask { dbs, props: hidden }
    }

    pub fn is_empty(&self) -> bool {
        self.dbs.is_empty()
    }
}

/// 库的关系列关联到的别的库（不含自己）。
pub fn related_dbs(db: &Page, schema: &oad_db::schema::Schema) -> BTreeSet<String> {
    schema
        .props
        .iter()
        .filter_map(|p| p.relation.as_ref())
        .filter(|r| !r.db_id.is_empty() && r.db_id != db.id)
        .map(|r| r.db_id.clone())
        .collect()
}

/// 看不到的关系列只给 `{ id, hidden: true }`；算出来的（汇总、公式）不给。
pub(crate) fn mask_props(props: &mut serde_json::Map<String, Value>, hidden: &HashSet<String>) {
    for k in hidden {
        if let Some(v) = props.get_mut(k) {
            *v = mask_value(std::mem::take(v));
        }
    }
}

fn mask_value(v: Value) -> Value {
    let one = |x: Value| match x {
        Value::String(id) => serde_json::json!({ "id": id, "hidden": true }),
        Value::Object(o) => match o.get("id").and_then(Value::as_str) {
            Some(id) => serde_json::json!({ "id": id, "hidden": true }),
            None => serde_json::json!({ "hidden": true }),
        },
        _ => serde_json::json!({ "hidden": true }),
    };
    match v {
        Value::Array(a) => Value::Array(a.into_iter().map(one).collect()),
        Value::Null => Value::Null,
        Value::String(s) => Value::Array(vec![one(Value::String(s))]),
        _ => Value::Null,
    }
}

/// 看不到的格子给人看的文字。
pub(crate) fn hidden_text(lang: crate::i18n::Lang) -> String {
    crate::i18n::t_in(&[crate::i18n::CORE], lang, "无权查看", &[])
}

/// 行的格子里用到的本站上传文件（文件、网址之类的格子里的地址）。
pub fn row_files(r: &DbRow) -> Vec<String> {
    props_files(&r.props)
}

/// 一组格子里用到的本站上传文件。
pub fn props_files(props: &serde_json::Map<String, Value>) -> Vec<String> {
    fn walk(v: &Value, out: &mut Vec<String>) {
        match v {
            Value::String(s) => {
                if let Some(id) = crate::media::own_file_id(s)
                    && !out.contains(&id)
                {
                    out.push(id);
                }
            }
            Value::Array(a) => a.iter().for_each(|x| walk(x, out)),
            Value::Object(o) => o.values().for_each(|x| walk(x, out)),
            _ => {}
        }
    }
    let mut out = Vec::new();
    for v in props.values() {
        walk(v, &mut out);
    }
    out
}

/// 设置挂在哪个节点上：行是所在的库。
fn node_of(page: &Page) -> String {
    if page.kind == "row"
        && let Some(db) = &page.parent_id
    {
        return db.clone();
    }
    page.id.clone()
}

fn check_need(id: &str, role: NodeRole, need: NodeRole) -> Result<()> {
    if !role.can_view() {
        return Err(Error::NotFound(format!("页面 {id} 不存在")));
    }
    if role < need {
        return Err(Error::Forbidden(if need == NodeRole::Full {
            "要有完全权限（full）".into()
        } else {
            "只读权限".into()
        }));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snap() -> AccessSnapshot {
        // a ─ b ─ c ─ d；e 在顶层
        AccessSnapshot {
            nodes: vec![
                ("a".into(), None),
                ("b".into(), Some("a".into())),
                ("c".into(), Some("b".into())),
                ("d".into(), Some("c".into())),
                ("e".into(), None),
            ],
            settings: vec![("b".into(), General::None), ("d".into(), General::View)],
            grants: vec![
                (
                    "b".into(),
                    GrantRow {
                        kind: GrantKind::Group,
                        id: "g1".into(),
                        role: NodeRole::Editor,
                    },
                ),
                (
                    "b".into(),
                    GrantRow {
                        kind: GrantKind::User,
                        id: "v".into(),
                        role: NodeRole::Full,
                    },
                ),
                (
                    "d".into(),
                    GrantRow {
                        kind: GrantKind::User,
                        id: "ra".into(),
                        role: NodeRole::Full,
                    },
                ),
            ],
            group_members: vec![("g1".into(), "ed".into())],
            agents: vec![("ra".into(), Scope::Read), ("wa".into(), Scope::Write)],
        }
    }

    fn who(id: &str, kind: PrincipalKind, role: Role, scope: Option<Scope>) -> Subject {
        Subject {
            user_id: id.into(),
            kind,
            role,
            scope,
        }
    }

    #[test]
    fn roles() {
        let ix = AccessIndex::build("w", 1, snap());
        let u = PrincipalKind::User;
        let role = |s: &Subject, n: &str| ix.resolve(s, n).unwrap().role;
        let owner = who("o", u, Role::Owner, None);
        let editor = who("x", u, Role::Editor, None);
        let in_group = who("ed", u, Role::Viewer, None);
        let viewer = who("v", u, Role::Viewer, None);
        // 没有设置：按工作区角色
        assert_eq!(role(&editor, "a"), NodeRole::Full);
        assert_eq!(role(&editor, "e"), NodeRole::Full);
        assert_eq!(role(&in_group, "a"), NodeRole::Viewer);
        // b 是 none：组里的人是 editor（高过工作区角色），单子上的查看者是 full，别的编辑者看不到
        assert_eq!(role(&editor, "b"), NodeRole::None);
        assert_eq!(role(&editor, "c"), NodeRole::None);
        assert_eq!(role(&in_group, "c"), NodeRole::Editor);
        assert_eq!(role(&viewer, "c"), NodeRole::Full);
        // d 自己有设置（view），完整取代 b 的：编辑者最多 viewer
        assert_eq!(role(&editor, "d"), NodeRole::Viewer);
        assert_eq!(role(&in_group, "d"), NodeRole::Viewer);
        assert_eq!(role(&viewer, "d"), NodeRole::Viewer);
        // 管理员什么都是 full
        assert_eq!(role(&owner, "b"), NodeRole::Full);
        assert_eq!(role(&who("ad", u, Role::Admin, None), "d"), NodeRole::Full);
        assert_eq!(ix.resolve(&editor, "c").unwrap().general, General::None);
        assert_eq!(
            ix.resolve(&editor, "a").unwrap().general,
            General::Workspace
        );
        // 访问根
        assert_eq!(ix.root_of("c").unwrap().as_deref(), Some("b"));
        assert_eq!(ix.root_of("a").unwrap(), None);
        assert_eq!(ix.root_of("zz"), Err("zz".to_string()));
        // 缓存的结果跟着工作区角色变
        assert_eq!(
            role(&who("x", u, Role::Viewer, None), "d"),
            NodeRole::Viewer
        );
        assert_eq!(role(&who("x", u, Role::Admin, None), "c"), NodeRole::Full);
    }

    #[test]
    fn agents_are_capped() {
        let ix = AccessIndex::build("w", 1, snap());
        let a = PrincipalKind::Agent;
        let read = who("ra", a, Role::Viewer, Some(Scope::Read));
        let write = who("wa", a, Role::Editor, Some(Scope::Write));
        let admin = who("aa", a, Role::Editor, Some(Scope::Admin));
        let role = |s: &Subject, n: &str| ix.resolve(s, n).unwrap().role;
        assert_eq!(role(&read, "a"), NodeRole::Viewer);
        assert_eq!(role(&write, "a"), NodeRole::Editor);
        assert_eq!(role(&admin, "a"), NodeRole::Full);
        // read 的 agent 被授了 full 也只是 viewer
        assert_eq!(role(&read, "d"), NodeRole::Viewer);
        // agent 不算工作区管理员：none 的节点进不去
        assert_eq!(role(&admin, "b"), NodeRole::None);
    }

    #[test]
    fn missing_and_noted() {
        let ix = AccessIndex::build("w", 1, snap());
        let s = who("x", PrincipalKind::User, Role::Editor, None);
        assert_eq!(ix.resolve(&s, "new"), Err("new".to_string()));
        ix.note("new", Some("c"));
        assert_eq!(ix.resolve(&s, "new").unwrap().role, NodeRole::None);
        // 同一代里不改（M5 安全修复）：读到的可能是移动之前的旧上级。移动会换代，新的一代从库里重建
        ix.note("new", Some("e"));
        assert_eq!(ix.resolve(&s, "new").unwrap().role, NodeRole::None);
        // 快照里有的也一样
        ix.note("c", Some("e"));
        assert_eq!(ix.resolve(&s, "c").unwrap().role, NodeRole::None);
        let mut sn = snap();
        sn.nodes.push(("new".into(), Some("e".into())));
        let ix = AccessIndex::build("w", 2, sn);
        assert_eq!(ix.resolve(&s, "new").unwrap().role, NodeRole::Full);
    }
}
