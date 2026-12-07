//! 上传文件的归属和复制（M5 安全修复，见 docs/m5-contract.md §9 安全修复）。
//!
//! 每个上传文件有一个归属节点（`files.home_id`）：能看到它的人能读这个文件。正文里引用了谁（file_refs）只给垃圾回收用。
//! 内容从一个节点搬到另一个节点（粘贴、agent 抄一张图、导入、发布作品）时，按“这一次写入是谁做的”处理引用的文件：
//! - 归属就是目标节点：不动；
//! - 还没有归属：写的人是上传者（或管理员）时归到目标节点（写成功以后，[`Core::claim_files`]）；
//! - 归属别的节点、写的人当时能读：给目标节点复制一份（同一份内容，只多一行记录），内容里的引用换成复制出来的；
//! - 写的人读不了：不复制、不改写，引用就是打不开。
use crate::access::NodeRole;
use crate::ids::{new_id, now_ms};
use crate::model::*;
use crate::{Core, Error, Result};
use oad_markdown::Node;
use std::collections::HashMap;

/// 旧文件 id → 复制出来的新 id。
pub type FileMap = HashMap<String, String>;

impl Core {
    /// 内容要写进 node（None：节点还没建出来，复制出来的先不归属，建好以后由 [`Core::claim_files`] 认领）时，
    /// 引用的文件里归属别处、`who` 能读的，复制一份归到 node。返回要改写的对照。调用方先查好 `who` 能写 node。
    pub(crate) async fn place_files(
        &self,
        ws: &str,
        node: Option<&str>,
        who: &Principal,
        files: &[String],
    ) -> Result<FileMap> {
        let mut map = FileMap::new();
        for id in files {
            let Some(f) = self.storage.file(id).await? else {
                continue;
            };
            if f.workspace_id != ws {
                continue;
            }
            let Some(home) = &f.home_id else {
                // 没有归属的：写成功以后认领（只认领自己传的）
                continue;
            };
            if Some(home.as_str()) == node || !self.can_read_file(&f, who).await? {
                continue;
            }
            let c = self.copy_into(&f, node, who).await?;
            map.insert(f.id.clone(), c.id);
        }
        Ok(map)
    }

    /// 复制一份归到 node（同一份内容）。node 里已经有内容和名字都一样的就用它。
    async fn copy_into(&self, f: &FileRow, node: Option<&str>, who: &Principal) -> Result<FileRow> {
        if let Some(n) = node
            && let Some(c) = self.storage.file_copy_in(n, &f.blob.hash, &f.name).await?
        {
            return Ok(c);
        }
        let row = FileRow {
            id: new_id(),
            workspace_id: f.workspace_id.clone(),
            name: f.name.clone(),
            created_by: Some(who.user_id.clone()),
            created_at: now_ms(),
            blob: f.blob.clone(),
            home_id: node.map(str::to_string),
        };
        self.storage.create_file(row.clone()).await?;
        if let Some(n) = node {
            // 垃圾回收看 file_refs：先记上，不等索引
            self.storage.add_file_refs(n, vec![row.id.clone()]).await?;
        }
        Ok(row)
    }

    /// 把文件复制到一个节点（`POST /files/{id}/copy`，编辑器粘贴、拖进来别处的图片和文件时调）：
    /// 要能读这个文件、能写这个节点。归属已经是它的原样返回；没有归属、是自己传的（或管理员）就直接归过去。
    pub async fn copy_file(
        &self,
        file_id: &str,
        node_id: &str,
        who: &Principal,
    ) -> Result<FileRow> {
        let nf = || Error::NotFound(format!("文件 {file_id} 不存在"));
        let f = self.storage.file(file_id).await?.ok_or_else(nf)?;
        if !self.can_read_file(&f, who).await? {
            return Err(nf());
        }
        let (page, _) = self.node_for(node_id, who, NodeRole::Editor).await?;
        if page.workspace_id != f.workspace_id {
            return Err(nf());
        }
        match &f.home_id {
            Some(h) if *h == page.id => Ok(f),
            None => {
                self.claim_files(&page.workspace_id, &page.id, who, vec![f.id.clone()])
                    .await?;
                let f = self.storage.file(file_id).await?.ok_or_else(nf)?;
                if f.home_id.as_deref() == Some(page.id.as_str()) {
                    Ok(f)
                } else {
                    // 不是自己传的（只有管理员读得到别人没归属的文件）：复制
                    self.copy_into(&f, Some(&page.id), who).await
                }
            }
            Some(_) => self.copy_into(&f, Some(&page.id), who).await,
        }
    }

    /// 写进 node 的块：复制引用的文件、改写引用。返回改写后的块和所有引用的文件（写完以后认领用）。
    pub(crate) async fn place_nodes(
        &self,
        ws: &str,
        node: &str,
        who: &Principal,
        nodes: Vec<Node>,
    ) -> Result<(Vec<Node>, Vec<String>)> {
        let mut files = Vec::new();
        for n in &nodes {
            crate::search::collect_files(n, &mut files);
        }
        let map = self.place_files(ws, Some(node), who, &files).await?;
        Ok((rewrite_nodes(nodes, &map)?, files))
    }
}

/// 块里引用的文件换成新 id（所有字符串里的 `/api/v1/files/<id>`）。
pub(crate) fn rewrite_nodes(nodes: Vec<Node>, map: &FileMap) -> Result<Vec<Node>> {
    if map.is_empty() {
        return Ok(nodes);
    }
    let mut v = serde_json::to_value(&nodes).map_err(|e| Error::Internal(e.to_string()))?;
    crate::media::rewrite_file_ids_json(&mut v, map);
    serde_json::from_value(v).map_err(|e| Error::Internal(e.to_string()))
}
