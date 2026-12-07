//! 用户组（docs/m5-contract.md §2）：工作区里的一组人和 agent，访问设置的授权单子可以直接给组。
//!
//! - 成员都能列组（名字、说明、成员数），也能看一个组有谁；建、改、删、加减成员要管理员（所有者、管理员，agent 不行）。
//! - 组员必须是这个工作区的成员；被移出工作区时，存储层一起把他移出所有组。
//! - 删组时授权单子里给这个组的授权一起删。组和组员一变，访问索引加代次，长连接重新判断。
use crate::access::{Group, GroupPatch};
use crate::audit::Entry;
use crate::ids::{new_id, now_ms};
use crate::model::*;
use crate::{Core, Error, Result};

/// 组名最长多少个字。
const NAME_MAX: usize = 100;
/// 说明最长多少个字。
const ABOUT_MAX: usize = 2000;

/// 组员（`GET /groups/{id}` 的 members 里一项）。
#[derive(serde::Serialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct GroupMember {
    pub id: String,
    pub name: String,
    /// user / agent
    pub kind: PrincipalKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
}

/// 组和组员（`GET /groups/{id}`）：和列表里的一样，只是 members 是组员列表（不是人数）。
#[derive(serde::Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct GroupDetail {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub about: String,
    /// OIDC 的组名：登录时按它同步成员；null = 只在这里管
    pub external: Option<String>,
    pub created_by: Option<String>,
    pub created_at: i64,
    /// 组员（人和 agent），按注册的先后排
    pub members: Vec<GroupMember>,
}

fn not_found(id: &str) -> Error {
    Error::NotFound(format!("组 {id} 不存在"))
}

fn clean_name(name: &str) -> Result<String> {
    let n = name.trim();
    if n.is_empty() {
        return Err(Error::BadRequest("组名不能是空的".into()));
    }
    if n.chars().count() > NAME_MAX {
        return Err(Error::BadRequest("组名最多 100 个字".into()));
    }
    Ok(n.to_string())
}

fn check_about(about: &str) -> Result<()> {
    if about.chars().count() > ABOUT_MAX {
        return Err(Error::BadRequest("说明最多 2000 个字".into()));
    }
    Ok(())
}

/// 名字重复（唯一索引冲突）：409 `name_taken`。
fn name_taken(name: &str) -> impl FnOnce(Error) -> Error + '_ {
    move |e| match e {
        Error::Conflict(_) => Error::coded(
            409,
            "name_taken",
            format!("已经有叫 {name} 的组了"),
            serde_json::Value::Null,
        ),
        e => e,
    }
}

/// OIDC 的组名：去掉两头空白，空的当没有。
fn clean_external(e: Option<String>) -> Result<Option<String>> {
    let e = e.map(|x| x.trim().to_string()).filter(|x| !x.is_empty());
    if e.as_ref().is_some_and(|x| x.chars().count() > NAME_MAX * 2) {
        return Err(Error::BadRequest("external 最多 200 个字".into()));
    }
    Ok(e)
}

impl Core {
    /// 管组的人：工作区的所有者、管理员（agent 不行）。
    async fn require_group_admin(&self, workspace_id: &str, who: &Principal) -> Result<()> {
        let role = self.require(workspace_id, who, false).await?;
        if who.kind == PrincipalKind::Agent || !role.can_manage() {
            return Err(Error::Forbidden("只有管理员能管用户组".into()));
        }
        Ok(())
    }

    /// 组，调用者要是它所在工作区的成员；不是成员和不存在一样报 404。
    async fn group_for(&self, id: &str, who: &Principal) -> Result<Group> {
        let g = self.storage.group(id).await?.ok_or_else(|| not_found(id))?;
        if self
            .storage
            .member_role(&g.workspace_id, &who.user_id)
            .await?
            .is_none()
        {
            return Err(not_found(id));
        }
        Ok(g)
    }

    /// 工作区的组（成员都能列），按名字排。
    pub async fn list_groups(&self, workspace_id: &str, who: &Principal) -> Result<Vec<Group>> {
        self.require(workspace_id, who, false).await?;
        self.storage.groups(workspace_id).await
    }

    /// 一个组和它的组员（成员都能看）。
    pub async fn group_detail(&self, id: &str, who: &Principal) -> Result<GroupDetail> {
        let g = self.group_for(id, who).await?;
        let mut members = Vec::new();
        for u in self.storage.group_members(id).await? {
            let avatar = self.storage.user_prefs(&u.id).await?.avatar;
            members.push(GroupMember {
                id: u.id,
                name: u.name,
                kind: u.kind,
                email: u.email,
                avatar,
            });
        }
        Ok(GroupDetail {
            id: g.id,
            workspace_id: g.workspace_id,
            name: g.name,
            about: g.about,
            external: g.external,
            created_by: g.created_by,
            created_at: g.created_at,
            members,
        })
    }

    /// 建组（管理员）。名字在工作区里不能重复（409 `name_taken`）。external 是 OIDC 的组名（可以不给）。
    pub async fn create_group(
        &self,
        workspace_id: &str,
        who: &Principal,
        name: &str,
        about: Option<&str>,
        external: Option<String>,
    ) -> Result<Group> {
        self.require_group_admin(workspace_id, who).await?;
        let name = clean_name(name)?;
        let about = about.unwrap_or("").trim().to_string();
        check_about(&about)?;
        let external = clean_external(external)?;
        let g = self
            .storage
            .create_group(Group {
                id: new_id(),
                workspace_id: workspace_id.to_string(),
                name: name.clone(),
                about,
                external,
                created_by: Some(who.user_id.clone()),
                created_at: now_ms(),
                members: 0,
            })
            .await
            .map_err(name_taken(&name))?;
        self.audit(
            Entry::new(workspace_id, "group.created")
                .by(who)
                .target("group", &g.id, Some(&g.name))
                .detail(serde_json::json!({ "external": g.external })),
        );
        Ok(g)
    }

    /// 改组名、说明、OIDC 组名（管理员；external 给 null 清掉）。
    pub async fn update_group(
        &self,
        id: &str,
        who: &Principal,
        mut patch: GroupPatch,
    ) -> Result<Group> {
        let g = self.group_for(id, who).await?;
        self.require_group_admin(&g.workspace_id, who).await?;
        if let Some(n) = &patch.name {
            patch.name = Some(clean_name(n)?);
        }
        if let Some(a) = &patch.about {
            let a = a.trim().to_string();
            check_about(&a)?;
            patch.about = Some(a);
        }
        if let Some(e) = patch.external.take() {
            patch.external = Some(clean_external(e)?);
        }
        let name = patch.name.clone().unwrap_or_default();
        // 审计只记改了哪些字段（和之前一样的不算）
        let mut fields = Vec::new();
        if patch.name.as_ref().is_some_and(|n| *n != g.name) {
            fields.push("name");
        }
        if patch.about.as_ref().is_some_and(|a| *a != g.about) {
            fields.push("about");
        }
        if patch.external.as_ref().is_some_and(|e| *e != g.external) {
            fields.push("external");
        }
        let out = self
            .storage
            .update_group(id, patch)
            .await
            .map_err(name_taken(&name))?;
        if !fields.is_empty() {
            self.audit(
                Entry::new(&g.workspace_id, "group.updated")
                    .by(who)
                    .target("group", id, Some(&out.name))
                    .detail(serde_json::json!({ "fields": fields, "from_name": g.name })),
            );
        }
        Ok(out)
    }

    /// 删组（管理员），授权单子里给这个组的一起删。
    pub async fn delete_group(&self, id: &str, who: &Principal) -> Result<()> {
        let g = self.group_for(id, who).await?;
        self.require_group_admin(&g.workspace_id, who).await?;
        // 会改有效访问（单子里给这个组的一起删）：在树锁里做（M5 安全修复第二轮）。
        // 锁外先查一遍（不是管理员不排队），锁里再查一遍（等锁时可能被降了角色，第三轮）
        let _tree = self.tree_lock(&g.workspace_id).await;
        let g = self.group_for(id, who).await?;
        self.require_group_admin(&g.workspace_id, who).await?;
        if !self.storage.delete_group(id).await? {
            return Err(not_found(id));
        }
        self.access.bump(&g.workspace_id, true);
        self.audit(
            Entry::new(&g.workspace_id, "group.deleted")
                .by(who)
                .target("group", id, Some(&g.name))
                .detail(serde_json::json!({ "members": g.members })),
        );
        Ok(())
    }

    /// 加进组 / 移出组（管理员）。加的要是这个工作区的成员（人或 agent）。返回现在的组。
    pub async fn set_group_member(
        &self,
        id: &str,
        user_id: &str,
        who: &Principal,
        member: bool,
    ) -> Result<Group> {
        let g = self.group_for(id, who).await?;
        self.require_group_admin(&g.workspace_id, who).await?;
        // 组员变了有效访问跟着变：在树锁里做（M5 安全修复第二轮）。锁里再查一遍（同删组，第三轮）
        let _tree = self.tree_lock(&g.workspace_id).await;
        let g = self.group_for(id, who).await?;
        self.require_group_admin(&g.workspace_id, who).await?;
        if member
            && self
                .storage
                .member_role(&g.workspace_id, user_id)
                .await?
                .is_none()
        {
            return Err(Error::NotFound(format!("成员 {user_id} 不存在")));
        }
        if self.storage.set_group_member(id, user_id, member).await? {
            self.access.bump(&g.workspace_id, true);
            let user_name = self
                .storage
                .user(user_id)
                .await?
                .map(|u| u.name)
                .unwrap_or_default();
            let action = if member {
                "group.member_added"
            } else {
                "group.member_removed"
            };
            self.audit(
                Entry::new(&g.workspace_id, action)
                    .by(who)
                    .target("group", id, Some(&g.name))
                    .detail(serde_json::json!({ "user_id": user_id, "user_name": user_name })),
            );
        } else if !member {
            return Err(Error::NotFound(format!("成员 {user_id} 不在这个组里")));
        }
        self.storage.group(id).await?.ok_or_else(|| not_found(id))
    }
}
