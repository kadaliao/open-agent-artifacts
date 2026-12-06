//! 访问权限的工具（docs/m5-contract.md §1.6）：get_access、set_access、list_groups。
//! 和别的工具一样挂在 [`OadMcp`] 上，用自己的路由（`access_router`），在 [`OadMcp::new`] 里合进去。
use crate::i18n::tr;
use crate::{OadMcp, PageArg, caller, fail, ok};
use oad_core::access::{AccessInput, AccessView, General, GrantInput, NodeRole};
use oad_core::i18n::Lang;
use rmcp::handler::server::tool::Extension;
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::CallToolResult;
use rmcp::{ErrorData, schemars, tool, tool_router};
use serde::Deserialize;

#[derive(Deserialize, schemars::JsonSchema)]
pub struct GrantArg {
    /// user（人）/ agent / group（组）。
    #[serde(rename = "type")]
    pub type_: String,
    /// 人、agent 或组的编号。
    pub id: String,
    /// viewer（能看、能评论）/ editor（能改）/ full（还能改访问设置）。
    pub role: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub struct SetAccessArgs {
    pub page_id: String,
    /// true：删掉自己的设置，改回继承上级（其他参数不用给）。
    pub inherit: Option<bool>,
    /// 一般访问：workspace（成员按各自的工作区角色）/ view（成员最多只能看）/ none（只有授权单子上的人和组）。不给就保持现在的。
    pub general: Option<String>,
    /// 授权单子，整个换掉：[{type, id, role}]。不给就保持现在的。
    pub grants: Option<Vec<GrantArg>>,
}

fn general_text(lang: Lang, g: General) -> String {
    match g {
        General::Workspace => tr!(lang, "workspace（成员按各自的工作区角色）"),
        General::View => tr!(lang, "view（成员最多只能看）"),
        General::None => tr!(lang, "none（只有授权单子上的人和组）"),
    }
}

fn role_text(r: NodeRole) -> &'static str {
    r.as_str()
}

/// 访问设置给 Agent 看。
fn render_access(lang: Lang, page_id: &str, v: &AccessView) -> String {
    let mut s = tr!(lang, "访问设置（page_id: {id}）\n", id = page_id);
    s.push_str(&match (&v.root, v.inherit) {
        (Some(r), true) => tr!(lang, "继承上级：设置来自 page_id: {root}\n", root = r),
        (None, _) => tr!(lang, "继承上级：一直到顶都没有设置，用默认的\n"),
        (Some(_), false) => tr!(lang, "这个节点有自己的设置\n"),
    });
    s.push_str(&tr!(
        lang,
        "一般访问：{general}\n",
        general = general_text(lang, v.general)
    ));
    if v.grants.is_empty() {
        s.push_str(&tr!(lang, "授权单子：空\n"));
    } else {
        s.push_str(&tr!(lang, "授权单子：\n"));
        for g in &v.grants {
            let line = match (g.kind.as_str(), g.user_kind) {
                ("group", _) => tr!(
                    lang,
                    "- 组《{name}》（id: {id}，{n} 人）：{role}\n",
                    name = g.name,
                    id = g.id,
                    n = g.members.unwrap_or(0),
                    role = role_text(g.role)
                ),
                (_, Some(oad_core::PrincipalKind::Agent)) => tr!(
                    lang,
                    "- agent {name}（id: {id}）：{role}\n",
                    name = g.name,
                    id = g.id,
                    role = role_text(g.role)
                ),
                _ => tr!(
                    lang,
                    "- {name}（id: {id}）：{role}\n",
                    name = g.name,
                    id = g.id,
                    role = role_text(g.role)
                ),
            };
            s.push_str(&line);
        }
    }
    s.push_str(&tr!(
        lang,
        "你的角色：{role}{manage}",
        role = role_text(v.my_role),
        manage = if v.can_manage {
            tr!(lang, "（能改访问设置）")
        } else {
            String::new()
        }
    ));
    s
}

#[tool_router(router = access_router, vis = "pub(crate)")]
impl OadMcp {
    #[tool(
        description = "看一个页面、库或作品的访问设置：继承上级还是自己设的、一般访问（workspace / view / none）、授权单子（人、agent、组和各自的角色）、你自己的角色。"
    )]
    async fn get_access(
        &self,
        Extension(parts): Extension<http::request::Parts>,
        Parameters(a): Parameters<PageArg>,
    ) -> Result<CallToolResult, ErrorData> {
        let (who, lang) = who!(self, parts);
        let v = tri!(lang, self.core.get_access(&a.page_id, &who).await);
        ok(render_access(lang, &a.page_id, &v))
    }

    #[tool(
        description = "改一个页面、库或作品的访问设置（要 full）：inherit: true 改回继承上级；否则给 general 和 / 或 grants（不给的保持现在的）。改完后你自己必须还是 full，否则拒绝（would_lock_out）。只在有人明确要求时改。返回改后的设置。"
    )]
    async fn set_access(
        &self,
        Extension(parts): Extension<http::request::Parts>,
        Parameters(a): Parameters<SetAccessArgs>,
    ) -> Result<CallToolResult, ErrorData> {
        let (who, lang) = who!(self, parts);
        let input = if a.inherit == Some(true) {
            AccessInput {
                inherit: true,
                ..Default::default()
            }
        } else {
            // 不给的保持现在的（继承来的就以继承来的为起点）
            let now = tri!(lang, self.core.get_access(&a.page_id, &who).await);
            let grants = match a.grants {
                Some(g) => g
                    .into_iter()
                    .map(|g| GrantInput {
                        kind: g.type_,
                        id: g.id,
                        role: g.role,
                    })
                    .collect(),
                None => now
                    .grants
                    .iter()
                    .map(|g| GrantInput {
                        kind: g.kind.clone(),
                        id: g.id.clone(),
                        role: g.role.as_str().to_string(),
                    })
                    .collect(),
            };
            AccessInput {
                inherit: false,
                general: Some(
                    a.general
                        .unwrap_or_else(|| now.general.as_str().to_string()),
                ),
                grants: Some(grants),
            }
        };
        let v = tri!(lang, self.core.set_access(&a.page_id, &who, input).await);
        ok(format!(
            "{}\n{}",
            tr!(lang, "已改访问设置。"),
            render_access(lang, &a.page_id, &v)
        ))
    }

    #[tool(
        description = "工作区的用户组：组名、group id、人数、说明。授权给组时用 group id（set_access 的 grants 里 type: group）。"
    )]
    async fn list_groups(
        &self,
        Extension(parts): Extension<http::request::Parts>,
    ) -> Result<CallToolResult, ErrorData> {
        let (who, lang) = who!(self, parts);
        let ws = tri!(lang, self.workspace(&who).await);
        let groups = tri!(lang, self.core.list_groups(&ws, &who).await);
        if groups.is_empty() {
            return ok(tr!(lang, "工作区里还没有用户组。"));
        }
        let mut s = String::new();
        for g in groups {
            s.push_str(&tr!(
                lang,
                "- {name}（group id: {id}，{n} 人）",
                name = g.name,
                id = g.id,
                n = g.members
            ));
            if !g.about.is_empty() {
                s.push_str(&tr!(lang, "：{about}", about = g.about));
            }
            s.push('\n');
        }
        ok(s)
    }
}
