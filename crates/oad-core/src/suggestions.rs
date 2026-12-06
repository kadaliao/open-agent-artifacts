//! 修订建议：建议模式的写入、列出、接受 / 拒绝（SSE `page.suggestions`、给提建议的 agent 发通知）。
//! 普通模式写入时输入里的建议、占位块对照页面（作者、时间从页面取回，不能伪造），见 [`resolve_in`]。
//! 规则本身在 `oad_doc::suggest`（节点树）和 `oad_markdown::suggest`（接受、拒绝、只看原文）。
use crate::hub::{Targets, Writer};
use crate::ids::now_ms;
use crate::model::*;
use crate::{BlockOp, Core, Error, Result};
use oad_doc::suggest::{self, Known, New, Stamp};
use oad_doc::{Node, PageDoc};
use oad_markdown::suggest as ms;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};

/// 写的人和现在（新建议、新占位块的作者和时间）。
pub(crate) fn stamp(who: &Principal) -> Stamp {
    Stamp {
        author: json!({ "id": who.user_id, "name": who.name, "kind": who.kind }),
        at: now_ms(),
    }
}

/// 普通模式写入前：输入里的建议、占位块对照页面（没有就原样返回，不读整页）。
pub(crate) fn resolve_in(d: &PageDoc, who: &Principal, nodes: Vec<Node>) -> Vec<Node> {
    if !suggest::needs_resolving(&nodes) {
        return nodes;
    }
    suggest::resolve(nodes, &Known::of(&d.to_node()), &stamp(who))
}

fn conflict(c: suggest::Conflict) -> Error {
    Error::Conflict(c.0)
}

/// 写入方式：直接改，或者提建议。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum EditMode {
    #[default]
    Edit,
    Suggest,
}

/// 接受还是拒绝。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum SuggestAction {
    Accept,
    Reject,
}

impl SuggestAction {
    pub fn as_str(self) -> &'static str {
        match self {
            SuggestAction::Accept => "accept",
            SuggestAction::Reject => "reject",
        }
    }
}

/// 处理哪些建议。
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Pick {
    /// 一组（编号）
    One(String),
    /// 全部
    All,
    /// 某个作者（用户或 agent 的编号）提的全部
    Author(String),
}

/// 一组建议（同一次改动）。
#[derive(Serialize, Clone, Debug, PartialEq, utoipa::ToSchema)]
pub struct SuggestionView {
    /// 建议编号（`s` 开头）
    pub id: String,
    /// 提建议的人或 agent：`{ id, name, kind }`
    #[schema(value_type = crate::comments::AuthorRef)]
    pub author: Value,
    /// 毫秒时间戳
    pub created_at: i64,
    /// 插入的字（最多 200 字；不连着的几处用“ … ”隔开）
    pub inserted: String,
    /// 删除的字（同上）
    pub deleted: String,
    /// 涉及的顶层块编号
    pub blocks: Vec<String>,
}

impl From<ms::Group> for SuggestionView {
    fn from(g: ms::Group) -> Self {
        SuggestionView {
            id: g.id,
            author: g.author,
            created_at: g.created_at,
            inserted: g.inserted,
            deleted: g.deleted,
            blocks: g.blocks,
        }
    }
}

/// 一块的编号和它里面所有块的编号。
fn subtree_ids(n: &Node, out: &mut HashSet<String>) {
    if let Some(id) = n.attr_str("id") {
        out.insert(id.to_string());
    }
    for c in &n.content {
        subtree_ids(c, out);
    }
}

fn contains_suggestion(nodes: &[Node], id: &str) -> bool {
    nodes.iter().any(|n| {
        n.attrs
            .get(ms::SUGGESTION)
            .and_then(|s| s.get("id"))
            .and_then(Value::as_str)
            == Some(id)
            || n.marks.iter().any(|m| ms::mark_id(m) == Some(id))
            || contains_suggestion(&n.content, id)
    })
}

/// 建议模式的 edit_blocks：先全部算好（有一步不行就都不改），再写。返回每步涉及的块和这次的建议编号
/// （其实什么都没改时是 None）。
pub(crate) fn suggest_ops(
    d: &PageDoc,
    who: &Principal,
    ops: &[BlockOp],
) -> Result<(Vec<Vec<String>>, Option<String>)> {
    let page = d.to_node();
    let known = Known::of(&page);
    let s = New {
        id: suggest::new_suggestion_id(),
        stamp: stamp(who),
    };
    let md = |m: &str| oad_markdown::parse(m).content;
    // 同一块（或它里面的块）只能改一次：都按改之前的样子算
    let mut touched: Vec<(usize, HashSet<String>)> = Vec::new();
    for (i, op) in ops.iter().enumerate() {
        let Some(b) = op.block() else { continue };
        let mut ids = HashSet::from([b.to_string()]);
        if matches!(op, BlockOp::Replace { .. } | BlockOp::Delete { .. })
            && let Some(n) = d.block(b)
        {
            subtree_ids(&n, &mut ids);
        }
        for (j, other) in &touched {
            if other.contains(b) || ids.iter().any(|x| other.contains(x)) {
                return Err(Error::BadRequest(format!(
                    "建议模式下第 {} 步和第 {} 步改到了同一块，分两次改",
                    j + 1,
                    i + 1
                )));
            }
        }
        touched.push((i, ids));
    }
    enum Plan {
        Replace(String, Vec<Node>),
        After(String, Vec<Node>),
        Before(String, Vec<Node>),
        Append(Vec<Node>),
        Delete(String, Node),
    }
    let old = |b: &str, i: usize| {
        d.block(b)
            .ok_or_else(|| Error::NotFound(format!("第 {} 步：找不到块 {b}", i + 1)))
    };
    let mut plans = Vec::with_capacity(ops.len());
    for (i, op) in ops.iter().enumerate() {
        let step = |e: Error| match e {
            Error::Conflict(m) => Error::Conflict(format!("第 {} 步：{m}", i + 1)),
            e => e,
        };
        plans.push(match op {
            BlockOp::Replace { block, markdown } => {
                let o = old(block, i)?;
                let r = suggest::replace(&o, md(markdown), &known, &s)
                    .map_err(conflict)
                    .map_err(step)?;
                Plan::Replace(block.clone(), r)
            }
            BlockOp::InsertAfter { block, markdown } => {
                Plan::After(block.clone(), suggest::insert(md(markdown), &known, &s))
            }
            BlockOp::InsertBefore { block, markdown } => {
                Plan::Before(block.clone(), suggest::insert(md(markdown), &known, &s))
            }
            BlockOp::Append { markdown } => Plan::Append(suggest::insert(md(markdown), &known, &s)),
            BlockOp::Delete { block } => {
                let o = old(block, i)?;
                let r = suggest::delete(&o, &s).map_err(conflict).map_err(step)?;
                Plan::Delete(block.clone(), r)
            }
        });
    }
    let used = plans.iter().any(|p| match p {
        Plan::Replace(_, n) | Plan::After(_, n) | Plan::Before(_, n) | Plan::Append(n) => {
            contains_suggestion(n, &s.id)
        }
        Plan::Delete(_, n) => contains_suggestion(std::slice::from_ref(n), &s.id),
    });
    let mut out = Vec::with_capacity(plans.len());
    for (i, p) in plans.into_iter().enumerate() {
        let r = match p {
            Plan::Replace(b, n) => d.replace_block(&b, &n),
            Plan::After(b, n) => d.insert_after(Some(&b), &n),
            Plan::Before(b, n) => d.insert_before(&b, &n),
            Plan::Append(n) => Ok(d.append(&n)),
            Plan::Delete(b, n) => d.replace_block(&b, &[n]).map(|_| vec![b]),
        };
        out.push(r.map_err(|e| match Error::from(e) {
            Error::NotFound(m) => Error::NotFound(format!("第 {} 步：{m}", i + 1)),
            e => e,
        })?);
    }
    Ok((out, used.then_some(s.id)))
}

impl Core {
    /// 建议模式的整页重写：顶层块对齐后逐块生成建议。返回这次的建议编号（其实什么都没改时是 None）。
    pub async fn suggest_content(
        &self,
        id: &str,
        who: &Principal,
        doc: Node,
        base: Option<Vec<u8>>,
    ) -> Result<Option<String>> {
        self.doc_for(id, who, true).await?;
        let w = Writer {
            principal: who.clone(),
            block: None,
        };
        let who = who.clone();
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
                    let old = d.to_node();
                    let s = New {
                        id: suggest::new_suggestion_id(),
                        stamp: stamp(&who),
                    };
                    let new =
                        suggest::rewrite(&old, &doc, &Known::of(&old), &s).map_err(conflict)?;
                    let used = contains_suggestion(&new.content, &s.id);
                    d.set_content(&new);
                    Ok(used.then_some(s.id))
                },
            )
            .await
    }

    /// 页面里的建议，按第一次出现的位置排。
    pub async fn suggestions(&self, id: &str, who: &Principal) -> Result<Vec<SuggestionView>> {
        self.doc_for(id, who, false).await?;
        let (doc, _) = self.hub.content(id).await?;
        Ok(ms::groups(&doc).into_iter().map(Into::into).collect())
    }

    /// 接受或拒绝建议：服务器上的一次正常编辑（走同步和历史，写的人是 who）。返回处理了哪些编号。
    /// 发 SSE `page.suggestions`；处理的是 agent 提的建议时给那个 agent 发一条通知（自己处理自己的不发）。
    pub async fn resolve_suggestions(
        &self,
        id: &str,
        who: &Principal,
        pick: Pick,
        action: SuggestAction,
    ) -> Result<Vec<String>> {
        let (page, _) = self.doc_for(id, who, true).await?;
        let w = Writer {
            principal: who.clone(),
            block: None,
        };
        let accept = action == SuggestAction::Accept;
        let groups = self
            .hub
            .edit(
                id,
                Some(w),
                None,
                Targets {
                    all: true,
                    ..Default::default()
                },
                move |d| {
                    let doc = d.to_node();
                    let all = ms::groups(&doc);
                    let picked: Vec<ms::Group> = match &pick {
                        Pick::One(sid) => {
                            let g = all
                                .into_iter()
                                .find(|g| &g.id == sid)
                                .ok_or_else(|| Error::NotFound(format!("找不到建议 {sid}")))?;
                            vec![g]
                        }
                        Pick::All => all,
                        Pick::Author(a) => all
                            .into_iter()
                            .filter(|g| g.author.get("id").and_then(Value::as_str) == Some(a))
                            .collect(),
                    };
                    if !picked.is_empty() {
                        let ids: HashSet<&str> = picked.iter().map(|g| g.id.as_str()).collect();
                        d.set_content(&ms::apply(&doc, &|x| ids.contains(x), accept));
                    }
                    Ok(picked)
                },
            )
            .await?;
        let ids: Vec<String> = groups.iter().map(|g| g.id.clone()).collect();
        if ids.is_empty() {
            return Ok(ids);
        }
        let by = json!({ "kind": who.kind, "id": who.user_id, "name": who.name });
        self.events.emit(crate::events::Event {
            workspace_id: page.workspace_id.clone(),
            name: "page.suggestions",
            data: json!({ "page_id": page.id, "ids": ids, "action": action.as_str(), "by": by }),
            to: crate::events::Audience::Node(page.id.clone()),
        });
        // 每个 agent 一条：它提的、这次被处理的那些编号
        let mut per_agent: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for g in &groups {
            if g.author.get("kind").and_then(Value::as_str) == Some("agent")
                && let Some(a) = g.author.get("id").and_then(Value::as_str)
                && a != who.user_id
            {
                per_agent
                    .entry(a.to_string())
                    .or_default()
                    .push(g.id.clone());
            }
        }
        let url = self.notes.page_url(&page.id);
        let mut rows = Vec::new();
        for (aid, sids) in per_agent {
            let Some(a) = self.storage.agent(&aid).await? else {
                continue;
            };
            if a.revoked_at.is_some() || a.workspace_id != page.workspace_id {
                continue;
            }
            // 已经看不到这一页了：不通知
            if !self
                .member_can_see(&page.workspace_id, &a.id, PrincipalKind::Agent, &page.id)
                .await?
            {
                continue;
            }
            let lang = self.lang_of(&a.id).await;
            let prompt = prompt_for(&page, &sids, action, who, lang);
            rows.push(NewNotification {
                workspace_id: page.workspace_id.clone(),
                owner_id: a.id.clone(),
                kind: "suggestion".into(),
                data: json!({
                    "type": "suggestion",
                    "agent": { "id": a.id, "name": a.name },
                    "page": { "id": page.id, "title": page.title, "url": url },
                    "page_id": page.id,
                    "ids": sids,
                    "action": action.as_str(),
                    "by": by,
                    "prompt": prompt,
                }),
                next_attempt_at: a.webhook.is_some().then(now_ms),
            });
        }
        if !rows.is_empty() {
            self.notes.push_agent(rows).await?;
        }
        Ok(ids)
    }
}

fn prompt_for(
    page: &Page,
    ids: &[String],
    action: SuggestAction,
    who: &Principal,
    lang: crate::i18n::Lang,
) -> String {
    let tr =
        |zh: &str, args: &[(&str, &str)]| crate::i18n::t_in(&[crate::i18n::CORE], lang, zh, args);
    let title = if page.title.is_empty() {
        tr("（无标题）", &[])
    } else {
        page.title.clone()
    };
    let list = ids.join(", ");
    let args = [
        ("who", who.name.as_str()),
        ("title", title.as_str()),
        ("page", page.id.as_str()),
        ("ids", list.as_str()),
    ];
    match action {
        SuggestAction::Accept => tr(
            "{who} 接受了你在页面《{title}》（page_id: {page}）里提的建议 {ids}，改动已经写进正文。要接着改先用 read_page 看最新的内容。",
            &args,
        ),
        SuggestAction::Reject => tr(
            "{who} 拒绝了你在页面《{title}》（page_id: {page}）里提的建议 {ids}，正文恢复原样。要接着改先用 read_page 看最新的内容。",
            &args,
        ),
    }
}
