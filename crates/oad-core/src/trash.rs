//! 回收站：列出单独删的页面、库、行；放回来（连同一起删的子页面）；彻底删（正文、版本、评论、行、索引、没人用的上传文件）；
//! 后台每天清掉放了 30 天以上的。
use crate::events::{Event, EventKind};
use crate::media::Media;
use crate::model::*;
use crate::testhook::Pauses;
use crate::{Core, Error, Result};
use serde::Serialize;
use std::sync::Arc;
use std::time::Duration;

/// 回收站里放多久（天）。
pub const TRASH_DAYS: i64 = 30;

/// 彻底删除以后，从文件存储里删没人用的内容（连同缩略图）。不拿树锁（M5 安全修复第三轮）：
/// 每份删之前拿着它的锁再查一次，又有人用了（重新上传了同样的内容、复制的文件共用它）就留着。
async fn reap_blobs(media: Arc<Media>, pauses: Arc<Pauses>, hashes: Vec<String>) {
    if hashes.is_empty() {
        return;
    }
    pauses.at(crate::testhook::at::BLOB_DELETE).await;
    media.delete_unused(&hashes, true).await;
}

#[derive(Serialize, Clone, Debug, utoipa::ToSchema)]
pub struct TrashItem {
    pub id: String,
    pub title: String,
    pub icon: Option<String>,
    pub kind: String,
    pub deleted_at: i64,
    /// 谁删的；没记是 null
    #[schema(value_type = Option<crate::comments::AuthorRef>)]
    pub deleted_by: Option<serde_json::Value>,
    /// 原来在哪个页面下（行是所在的库）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_title: Option<String>,
    pub parent_id: Option<String>,
}

impl Core {
    /// 人员引用（`user:<id>` / `agent:<id>`）→ `{ kind, id, name }`。
    pub(crate) async fn person_json(&self, r: &str) -> Option<serde_json::Value> {
        let (kind, id) = r.split_once(':')?;
        let name = self
            .storage
            .user(id)
            .await
            .ok()
            .flatten()
            .map(|u| u.name)
            .unwrap_or_default();
        Some(serde_json::json!({ "kind": kind, "id": id, "name": name }))
    }

    /// 回收站（新删的在前），只列调用者看得到的；翻页：cursor 是上一页给的 next_cursor。返回 (这一页, 下一页的 cursor)。
    pub async fn list_trash(
        &self,
        workspace_id: &str,
        who: &Principal,
        limit: usize,
        cursor: Option<&str>,
    ) -> Result<(Vec<TrashItem>, Option<String>)> {
        self.require(workspace_id, who, false).await?;
        let skip = crate::parse_cursor(cursor)?.unwrap_or(0).max(0) as usize;
        let limit = limit.clamp(1, 1000);
        let filter = self.node_filter(workspace_id, who).await?;
        let mut all = Vec::new();
        for p in self.storage.trash(workspace_id).await? {
            if filter.can_see(self, &p.id).await? {
                all.push(p);
            }
        }
        let next = (all.len() > skip + limit).then(|| (skip + limit).to_string());
        let mut out = Vec::new();
        for p in all.into_iter().skip(skip).take(limit) {
            // 原来的上级看不到就不给标题
            let parent_title = match &p.parent_id {
                Some(pid) if filter.can_see(self, pid).await? => {
                    self.storage.page(pid).await?.map(|x| x.title)
                }
                _ => None,
            };
            let by = match self.storage.deleted_by(&p.id).await? {
                Some(r) => self.person_json(&r).await,
                None => None,
            };
            out.push(TrashItem {
                id: p.id,
                title: p.title,
                icon: p.icon,
                kind: p.kind,
                deleted_at: p.deleted_at.unwrap_or_default(),
                deleted_by: by,
                parent_title,
                parent_id: p.parent_id,
            });
        }
        Ok((out, next))
    }

    /// 回收站里的页面和权限（要是这个节点的 editor；看不到和不存在一样）。
    async fn trashed(&self, id: &str, who: &Principal) -> Result<Page> {
        let p = self.trashed_for(id, who).await?;
        if p.deleted_at.is_none() {
            return Err(Error::BadRequest("这个页面不在回收站里".into()));
        }
        Ok(p)
    }

    /// 放回来，返回放回来的页面（第一个是它自己）。侧栏发 page.created，行发 db.changed。
    pub async fn restore_trash(&self, id: &str, who: &Principal) -> Result<Vec<Page>> {
        // 检查（上级在不在、复制原来的设置）和放回在同一个树锁里（M5 安全修复第二轮）：
        // 以前检查完、放回前上级被删了，就放到了最外层、没有任何设置。不是成员不排队（第三轮）
        let _tree = self.tree_lock_member(id, who).await?;
        let root = self.trashed(id, who).await?;
        // 上级不在了要放到最外层：先把原来的有效设置复制到它身上，放回来不会让更多人看到
        self.keep_access_on_restore(&root, who).await?;
        self.pauses.at(crate::testhook::at::RESTORE_WRITE).await;
        let back = self.storage.restore_page(id).await?;
        // 上级不在了会放到最外层：树变了
        if back.first().is_some_and(|p| p.parent_id != root.parent_id) {
            self.access.bump(&root.workspace_id, true);
        }
        if let Ok(ix) = self.access_index(&root.workspace_id).await {
            ix.note_all(&back);
        }
        if root.kind != "row" {
            self.audit(
                crate::audit::Entry::new(&root.workspace_id, "page.restored")
                    .by(who)
                    .page(&root)
                    .detail(serde_json::json!({ "count": back.len() })),
            );
        }
        for p in back.iter().filter(|p| p.kind != "row") {
            self.events.page(EventKind::Created, p.clone());
        }
        for p in &back {
            self.search.touch_page(&p.id);
            if p.kind == "database" {
                self.search.touch_db(&p.id);
            }
        }
        if root.kind == "row"
            && let Some(db) = &root.parent_id
            && let Some(m) = self.storage.database(db).await?
        {
            self.events.emit(Event {
                workspace_id: root.workspace_id.clone(),
                name: "db.changed",
                data: serde_json::json!({ "db_id": db, "seq": m.seq }),
                to: crate::events::Audience::Node(db.clone()),
            });
        }
        // 返回里只有调用者看得到的（一起放回来的看不到的子页不出现，M5 安全修复）
        let filter = self.node_filter(&root.workspace_id, who).await?;
        let mut out = Vec::with_capacity(back.len());
        for p in back {
            if filter.can_see(self, &p.id).await? {
                out.push(p);
            }
        }
        Ok(out)
    }

    /// 彻底删。不能编辑的子树不删（M5 安全修复；第二轮从“看不到”改成“不能编辑”）：拆出来，在回收站里单独成一项
    /// （还在回收站里的），或者挪到最外层（没删的）。
    pub async fn purge_trash(&self, id: &str, who: &Principal) -> Result<()> {
        // 不是成员不排队（第三轮）
        let tree = self.tree_lock_member(id, who).await?;
        let p = self.trashed(id, who).await?;
        // 行下面也可以有页面（第二轮）：彻底删一行也要保护
        let tops = self.protected_tops(&p, who).await?;
        if !tops.is_empty() {
            let ix = self.access_index(&p.workspace_id).await?;
            for h in tops {
                // 调用者可能看不到它：出错时错误里不带它的编号
                if h.deleted_at.is_some() {
                    self.storage
                        .split_trash(&h.id, None)
                        .await
                        .map_err(crate::conceal)?;
                } else {
                    // 它有自己的设置（同删除），挪到最外层访问不变
                    let moved = self
                        .move_keeping_access(&h, None, Some(who), "purge")
                        .await
                        .map_err(crate::conceal)?;
                    self.events.page(EventKind::Moved, moved);
                }
                ix.note(&h.id, None);
            }
            // 访问不变：只换代，不发 resync（同删除，第二轮）
            self.access.bump(&p.workspace_id, false);
        }
        let blobs = self.purge(&p, Some(who)).await?;
        if p.kind != "row" {
            self.audit(
                crate::audit::Entry::new(&p.workspace_id, "page.purged")
                    .by(who)
                    .page(&p),
            );
        }
        // 库里删完、打开着的关掉了：放开树锁，文件存储里的内容在后台删（M5 安全修复第三轮）。
        // 以前持着树锁删（每份 7 次请求，作品可能有上万份），整个工作区的建、移、删、改访问设置都要等
        drop(tree);
        if !blobs.is_empty() {
            tokio::spawn(reap_blobs(self.media.clone(), self.pauses.clone(), blobs));
        }
        Ok(())
    }

    /// 彻底删只删回收站里的（M5 安全修复第三轮）：子树里没在回收站里的节点（挂在回收站里的节点下面的），
    /// 取最上面的挪到最外层，谁能看到、谁能改都不变（自己没有设置的先复制现在的有效设置）。
    /// 删行、撤销加行现在都连同行下面的页面一起进回收站，正常不会有这样的节点；第三轮之前删的行留下的会有。
    /// 库的行跟着库（行不单独挪）。持树锁时调。
    async fn rescue_live(&self, p: &Page, who: Option<&Principal>) -> Result<()> {
        let mut doomed: std::collections::HashSet<String> = std::collections::HashSet::new();
        doomed.insert(p.id.clone());
        let mut live = Vec::new();
        // 从浅到深：上级先算
        for n in self.storage.subtree(&p.id).await? {
            if n.id == p.id || !n.parent_id.as_ref().is_some_and(|x| doomed.contains(x)) {
                continue;
            }
            if n.deleted_at.is_some() || n.kind == "row" {
                doomed.insert(n.id);
            } else {
                live.push(n);
            }
        }
        if live.is_empty() {
            return Ok(());
        }
        for n in live {
            tracing::warn!(
                "彻底删 {} 时下面有没在回收站里的页面 {}：挪到最外层",
                p.id,
                n.id
            );
            // 调用者可能看不到它：出错时错误里不带它的编号
            let moved = self
                .move_keeping_access(&n, None, who, "purge")
                .await
                .map_err(crate::conceal)?;
            self.events.page(EventKind::Moved, moved);
        }
        // 谁能看到什么不变：只让索引换代，不发 resync
        self.access.bump(&p.workspace_id, false);
        Ok(())
    }

    /// 彻底删的库里那部分（持树锁时调）。返回要从文件存储里删的内容：调用方放开树锁以后再删（[`reap_blobs`]）。
    async fn purge(&self, p: &Page, who: Option<&Principal>) -> Result<Vec<String>> {
        self.rescue_live(p, who).await?;
        // 打开着的（它自己、子树里的页面和行）先关掉，没存的不要了，再删库里的行（M5 安全修复第 7 项）。
        // 以前只先关它自己，删完再关子页：关的时候存盘（增量、版本、压缩）写进已经删掉的页面，外键报错，
        // 存盘按存储错误无限重试，关子页一直不返回，DELETE /trash/{id} 也就一直不返回（关机也卡住）
        for id in self.hub.loaded_ids() {
            if id == p.id || self.storage.ancestors(&id).await?.contains(&p.id) {
                self.hub.discard(&id).await;
            }
        }
        let (ids, blobs) = self.storage.purge_page(&p.id).await?;
        for id in &ids {
            // 关掉以后、删之前又被打开了的（删了以后存盘发现页面不在了就放弃，不会卡住）
            self.hub.discard(id).await;
            self.search.touch_page(id);
            self.dbcache.forget(id);
        }
        if p.kind == "database" {
            self.search.touch_db(&p.id);
        }
        self.events.emit(Event {
            workspace_id: p.workspace_id.clone(),
            name: "page.purged",
            data: serde_json::json!({ "id": p.id }),
            to: crate::events::Audience::Node(p.id.clone()),
        });
        Ok(blobs)
    }

    /// 清掉回收站里放了 days 天以上的，返回清了几个。每一项拿一次树锁，文件存储里的内容放开锁以后再删（第三轮）。
    pub async fn purge_expired(&self, days: i64) -> Result<usize> {
        let before = crate::ids::now_ms() - days * 24 * 3600 * 1000;
        let ids = self.storage.trash_before(before).await?;
        let mut n = 0;
        for id in ids {
            let tree = self.tree_lock_for(&id).await?;
            let Some(p) = self
                .storage
                .page(&id)
                .await?
                .filter(|p| p.deleted_at.is_some())
            else {
                continue;
            };
            let blobs = self.purge(&p, None).await?;
            if p.kind != "row" {
                self.audit(
                    crate::audit::Entry::new(&p.workspace_id, "page.purged")
                        .page(&p)
                        .detail(serde_json::json!({ "auto": true, "days": days })),
                );
            }
            n += 1;
            drop(tree);
            // 本来就在后台：一项一项删，不另起任务
            reap_blobs(self.media.clone(), self.pauses.clone(), blobs).await;
        }
        Ok(n)
    }

    /// 后台：起来一分钟后清一次，之后每天一次；关机时停。
    pub fn spawn_trash_purger(self: &Arc<Self>) {
        let core = Arc::downgrade(self);
        let stop = self.on_shutdown();
        tokio::spawn(async move {
            let work = async move {
                tokio::time::sleep(Duration::from_secs(60)).await;
                loop {
                    let Some(c) = core.upgrade() else { return };
                    match c.purge_expired(TRASH_DAYS).await {
                        Ok(0) => {}
                        Ok(n) => {
                            tracing::info!("回收站清掉了 {n} 个放了 {TRASH_DAYS} 天以上的页面")
                        }
                        Err(e) => tracing::warn!("清回收站失败：{e}"),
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
