//! 公开分享：页面生成只读的公开链接（可选带子页面、可选允许搜索引擎），随时能关。渲染在 oad-server。
use crate::audit::Entry;
use crate::model::*;
use crate::{Core, Error, Result};
use serde_json::json;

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
        if ix.has_own(page_id) || anc[..i].iter().any(|a| ix.has_own(a)) {
            return Ok(false);
        }
        Ok(true)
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
