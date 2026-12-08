//! 公开分享：页面生成只读的公开链接（可选带子页面、可选允许搜索引擎），随时能关。渲染在 oad-server。
use crate::audit::Entry;
use crate::model::*;
use crate::{Core, Error, Result};
use serde_json::json;
use std::collections::BTreeSet;

/// 公开链接里一个作品的实时事件能说什么（oad-server 的 `share_events`）。每一样访客本来就能从公开接口读到：
/// 共享状态（作品声明了 state，`/s/{token}/_/state` 能读全部的键）、`read: all` 的集合（`/_/db/…`）、
/// 声明了又在分享范围里的库（`/_/databases/…`）、作品的最新版本（作品页上就写着）。
#[derive(Clone, Debug)]
pub struct LiveScope {
    pub share: Share,
    pub root: Page,
    pub artifact: Page,
    /// 声明了 state
    pub state: bool,
    /// `read: all` 的集合
    pub collections: BTreeSet<String>,
    /// 声明了（`databases.ids`）、又在这个分享范围里的库
    pub databases: BTreeSet<String>,
    /// 作品现在的版本
    pub version: i64,
    /// 类型作品（页面自己用 content 读新版本）
    pub typed: bool,
}

impl Core {
    /// 分享链接：`{public_url}/s/{token}`。
    pub fn share_url(&self, token: &str) -> String {
        let base = self.notes.page_url("");
        let base = base.trim_end_matches("/p/");
        format!("{base}/s/{token}")
    }

    pub async fn get_share(&self, page_id: &str, who: &Principal) -> Result<Share> {
        self.page_for(page_id, who, false).await?;
        self.storage
            .share_for_page(page_id)
            .await?
            .ok_or_else(|| Error::NotFound("这个页面没有分享".into()))
    }

    /// 分享（已经分享就改设置，链接不变）。要有节点的完全权限（full）。
    pub async fn put_share(
        &self,
        page_id: &str,
        who: &Principal,
        include_children: bool,
        indexable: bool,
    ) -> Result<Share> {
        let (page, _) = self
            .node_for(page_id, who, crate::access::NodeRole::Full)
            .await?;
        if page.kind == "row" {
            return Err(Error::BadRequest(
                "库里的一行不能单独分享，分享整个库".into(),
            ));
        }
        let before = self.storage.share_for_page(page_id).await?;
        let share = self
            .storage
            .put_share(
                page_id,
                include_children,
                indexable,
                &crate::dbengine::person_ref(who),
            )
            .await?;
        let changed = before
            .as_ref()
            .is_none_or(|b| b.include_children != include_children || b.indexable != indexable);
        if changed {
            self.shares_changed();
            let action = if before.is_some() {
                "share.updated"
            } else {
                "share.created"
            };
            self.audit(
                Entry::new(&page.workspace_id, action)
                    .by(who)
                    .page(&page)
                    .detail(json!({ "share_id": share.id, "include_children": include_children, "indexable": indexable })),
            );
        }
        Ok(share)
    }

    /// 撤掉分享：要有节点的完全权限（full）。
    pub async fn revoke_share(&self, page_id: &str, who: &Principal) -> Result<()> {
        let (page, _) = self
            .node_for(page_id, who, crate::access::NodeRole::Full)
            .await?;
        let before = self.storage.share_for_page(page_id).await?;
        if !self.storage.revoke_share(page_id).await? {
            return Err(Error::NotFound("这个页面没有分享".into()));
        }
        self.shares_changed();
        self.audit(
            Entry::new(&page.workspace_id, "share.revoked")
                .by(who)
                .page(&page)
                .detail(json!({ "share_id": before.map(|b| b.id) })),
        );
        Ok(())
    }

    /// 打开分享链接：分享还在、页面还在；给了子页面要在分享范围里（打开了“带子页面”，而且是分享页面的子孙）。
    /// 返回 (分享, 分享的页面, 要看的页面)。
    pub async fn open_share(
        &self,
        token: &str,
        page_id: Option<&str>,
    ) -> Result<(Share, Page, Page)> {
        let gone = || Error::NotFound("分享链接无效或已关闭".into());
        let share = self.storage.share_by_token(token).await?.ok_or_else(gone)?;
        if share.revoked_at.is_some() {
            return Err(gone());
        }
        let root = match self.storage.page(&share.page_id).await? {
            Some(p) if p.deleted_at.is_none() => p,
            _ => return Err(gone()),
        };
        let target = match page_id.filter(|p| *p != root.id) {
            None => root.clone(),
            Some(pid) => {
                let p = match self.storage.page(pid).await? {
                    Some(p) if p.deleted_at.is_none() && p.workspace_id == root.workspace_id => p,
                    _ => return Err(gone()),
                };
                // 库里的行跟着库走；别的要打开了“带子页面”
                let in_db = p.kind == "row" && p.parent_id.as_deref() == Some(root.id.as_str());
                if !(in_db || share.include_children && self.in_scope(&share, &root, &p.id).await?)
                {
                    return Err(gone());
                }
                p
            }
        };
        Ok((share, root, target))
    }

    /// 页面在不在这个分享里（就是它，或者带子页面时是它的子孙，中间没有删掉的）。
    /// 子孙（或者中间的上级）有自己的访问设置的不算：分享的人不一定看得到它们，不能借分享公开出去。
    pub async fn in_scope(&self, share: &Share, root: &Page, page_id: &str) -> Result<bool> {
        if page_id == root.id {
            return Ok(true);
        }
        if !share.include_children {
            return Ok(false);
        }
        let anc = self.storage.ancestors(page_id).await?;
        let Some(i) = anc.iter().position(|a| *a == root.id) else {
            return Ok(false);
        };
        for a in &anc[..i] {
            if self
                .storage
                .page(a)
                .await?
                .is_none_or(|p| p.deleted_at.is_some())
            {
                return Ok(false);
            }
        }
        let ix = self.access_index(&root.workspace_id).await?;
        Ok(!(ix.has_own(page_id) || anc[..i].iter().any(|a| ix.has_own(a))))
    }

    /// 上传文件在不在这个分享里（M5 安全修复）：它的归属节点在分享范围里（行看所在的库，分享的就是这个库也算）。
    /// 没有归属的不在。正文里引用了它不算（引用谁都能写）。
    pub async fn share_has_file(&self, share: &Share, root: &Page, f: &FileRow) -> Result<bool> {
        if f.workspace_id != root.workspace_id {
            return Ok(false);
        }
        let Some(home) = &f.home_id else {
            return Ok(false);
        };
        let node = match self.storage.page(home).await? {
            Some(p) if p.deleted_at.is_none() && p.workspace_id == root.workspace_id => p,
            _ => return Ok(false),
        };
        if node.kind == "row" {
            let Some(db) = &node.parent_id else {
                return Ok(false);
            };
            return Ok(*db == root.id || self.in_scope(share, root, db).await?);
        }
        self.in_scope(share, root, &node.id).await
    }

    /// 公开分享里的作品用 `databases` 能力读的库（只读）：要同时满足
    /// 1. 作品自己在这个分享里（就是分享的页面，或者带子页面时在范围里）；
    /// 2. 库列在作品声明的 `databases.ids` 里；
    /// 3. 库也在这个分享范围里（和表格往下翻的 `/s/{token}/_/rows/{db}` 一样）。
    ///
    /// 不满足的、不是库的、库不在了的，一律和库不存在一样 404（不透露有没有这个库）。
    pub async fn share_database(
        &self,
        share: &Share,
        root: &Page,
        artifact: &Page,
        db_id: &str,
    ) -> Result<(Page, DbMeta)> {
        let gone = || Error::NotFound(format!("数据库 {db_id} 不存在"));
        if artifact.kind != crate::artifacts::KIND
            || artifact.deleted_at.is_some()
            || artifact.workspace_id != root.workspace_id
            || !self.in_scope(share, root, &artifact.id).await?
        {
            return Err(gone());
        }
        let row = self.artifact_row(artifact).await?.ok_or_else(gone)?;
        if !crate::artifacts::declared_databases(&row.capabilities)
            .iter()
            .any(|d| d == db_id)
        {
            return Err(gone());
        }
        self.shared_db(share, root, db_id).await?.ok_or_else(gone)
    }

    /// 分享范围里的库（就是分享的页面，或者带子页面时在范围里）；不是库、不在了、不在范围里是 None。
    async fn shared_db(
        &self,
        share: &Share,
        root: &Page,
        db_id: &str,
    ) -> Result<Option<(Page, DbMeta)>> {
        let Some(page) = self.storage.page(db_id).await?.filter(|p| {
            p.kind == "database" && p.deleted_at.is_none() && p.workspace_id == root.workspace_id
        }) else {
            return Ok(None);
        };
        if !(db_id == root.id || self.in_scope(share, root, db_id).await?) {
            return Ok(None);
        }
        Ok(self.storage.database(db_id).await?.map(|meta| (page, meta)))
    }

    /// 公开作品页给宿主桥的库：作品声明了的（`databases.ids`）里在这个分享范围里的，按声明的顺序。
    /// 调用方已经确认作品在分享里（[`Core::open_share`]）。
    pub async fn shared_databases(
        &self,
        share: &Share,
        root: &Page,
        caps: &serde_json::Value,
    ) -> Result<Vec<String>> {
        let mut out = Vec::new();
        for id in crate::artifacts::declared_databases(caps) {
            if self.shared_db(share, root, &id).await?.is_some() {
                out.push(id);
            }
        }
        Ok(out)
    }

    /// 公开链接里这个作品的实时事件现在能说什么（见 [`LiveScope`]）。分享撤了、根页面没了、作品不在分享范围里了、
    /// 不是作品了都是 None：事件流该结束了。`page` 和别的公开接口的 `?page=` 一样（带子页面的分享里的作品）。
    pub async fn live_scope(&self, token: &str, page: Option<&str>) -> Result<Option<LiveScope>> {
        let (share, root, artifact) = match self.open_share(token, page).await {
            Ok(x) => x,
            Err(Error::NotFound(_)) => return Ok(None),
            Err(e) => return Err(e),
        };
        if artifact.kind != crate::artifacts::KIND {
            return Ok(None);
        }
        let Some(row) = self.artifact_row(&artifact).await? else {
            return Ok(None);
        };
        let caps = &row.capabilities;
        let declared = |n: &str| crate::artifacts::declared(caps, n);
        let collections = if declared("db") {
            caps.get("db")
                .and_then(|d| d.get("collections"))
                .and_then(serde_json::Value::as_object)
                .map(|m| {
                    m.keys()
                        .filter(|c| {
                            crate::artifact_db::collection_rules(caps, c)
                                .is_some_and(|r| r.read == crate::artifact_db::Rule::All)
                        })
                        .cloned()
                        .collect()
                })
                .unwrap_or_default()
        } else {
            BTreeSet::new()
        };
        let databases = if declared("databases") {
            self.shared_databases(&share, &root, caps)
                .await?
                .into_iter()
                .collect()
        } else {
            BTreeSet::new()
        };
        Ok(Some(LiveScope {
            state: declared("state"),
            collections,
            databases,
            version: row.live_version,
            typed: row.type_id.is_some(),
            share,
            root,
            artifact,
        }))
    }

    /// 公开分享里一个库访客看得到的样子的摘要（[`Core::db_public_digest`]：表结构、视图、全部行看得到的列）。
    /// 库不在这个分享范围里了是 None。
    pub async fn share_db_digest(
        &self,
        share: &Share,
        root: &Page,
        db_id: &str,
    ) -> Result<Option<String>> {
        let Some((page, meta)) = self.shared_db(share, root, db_id).await? else {
            return Ok(None);
        };
        let hide = self.share_hidden_dbs(share, root, db_id).await?;
        self.db_public_digest(&page, &meta, &hide).await.map(Some)
    }

    /// 公开分享里作品读库的表结构（[`Core::share_database`] 的三条都满足才给）。
    pub async fn share_db_info(
        &self,
        share: &Share,
        root: &Page,
        artifact: &Page,
        db_id: &str,
    ) -> Result<serde_json::Value> {
        let (page, meta) = self.share_database(share, root, artifact, db_id).await?;
        crate::db::public_db_info(&page, &meta)
    }

    /// 公开分享里作品查库（[`Core::share_database`] 的三条都满足才查）。关联到分享范围外的库的列，
    /// 和“是谁”的列（人、创建人、编辑人，用到它们的公式、汇总）不给值；按“是谁”的列筛选、排序回 400。
    pub async fn share_db_query(
        &self,
        share: &Share,
        root: &Page,
        artifact: &Page,
        db_id: &str,
        q: crate::db::PublicQuery,
    ) -> Result<serde_json::Value> {
        let (page, meta) = self.share_database(share, root, artifact, db_id).await?;
        let hide = self.share_hidden_dbs(share, root, db_id).await?;
        self.db_public_query(&page, &meta, &hide, q).await
    }

    /// 公开分享里看一个库时不给看的关联库：不在分享范围里的。关联到它们的列（和因此算出来的）在分享页上写“无权查看”，
    /// 筛选、排序也拿不到它们（[`Core::db_public_table`] 的 `hide`）。
    pub async fn share_hidden_dbs(
        &self,
        share: &Share,
        root: &Page,
        db_id: &str,
    ) -> Result<std::collections::BTreeSet<String>> {
        let mut out = std::collections::BTreeSet::new();
        let (Some(page), Some(meta)) = (
            self.storage.page(db_id).await?,
            self.storage.database(db_id).await?,
        ) else {
            return Ok(out);
        };
        let schema = crate::dbengine::parse_schema(&meta.schema)?;
        for id in crate::access::related_dbs(&page, &schema) {
            if !self.in_scope(share, root, &id).await? {
                out.insert(id);
            }
        }
        Ok(out)
    }
}
