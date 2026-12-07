//! [`Storage`] 的实现：SQL 和逻辑只有这一份，跑在 SQLite（[`super::sqlite`]）或 Postgres（[`super::pg`]）上。
//! 读写都是一个同步闭包，交给引擎去跑：SQLite 写交给写线程、读用连接池；Postgres 每次一个事务，写的时候整个库排队
//! （和 SQLite 只有一个写入者一样，算位置、加 seq 不会撞）。SQL 按 SQLite 写，Postgres 那边换写法见 [`super::db::pg_sql`]。
use super::Storage;
use super::db::{Conn, DbError, OptionalExt, Row, RowResult, Value, params};
use crate::access::{
    AccessSnapshot, General, GrantKind, GrantRow, Group, GroupPatch, NodeAccessRow, NodeRole,
};
use crate::model::*;
use crate::{Error, Result, ids, tree};
use async_trait::async_trait;
use std::future::Future;

/// 跑读写闭包的引擎。
pub trait Engine: Send + Sync + 'static {
    fn run<R, F>(&self, write: bool, f: F) -> impl Future<Output = Result<R>> + Send
    where
        R: Send + 'static,
        F: FnOnce(&mut Conn) -> Result<R> + Send + 'static;

    /// 单进程锁丢了（见 [`super::instance`]；只有 Postgres 会丢）。
    fn instance_lock_lost(&self) -> bool {
        false
    }
}

/// 存储：引擎 + 共用的 SQL。用 [`super::sqlite::Sqlite`] 或 [`super::pg::Postgres`]。
pub struct SqlStore<E> {
    pub(super) engine: E,
}

impl<E: Engine> SqlStore<E> {
    async fn write<R, F>(&self, f: F) -> Result<R>
    where
        R: Send + 'static,
        F: FnOnce(&mut Conn) -> Result<R> + Send + 'static,
    {
        self.engine.run(true, f).await
    }

    async fn read<R, F>(&self, f: F) -> Result<R>
    where
        R: Send + 'static,
        F: FnOnce(&mut Conn) -> Result<R> + Send + 'static,
    {
        self.engine.run(false, f).await
    }
}

const PAGE_COLS: &str = "id, workspace_id, parent_id, position, title, icon, created_by, created_at, updated_at, deleted_at, kind";

fn page_row(r: &Row) -> RowResult<Page> {
    Ok(Page {
        id: r.get(0)?,
        workspace_id: r.get(1)?,
        parent_id: r.get(2)?,
        position: r.get(3)?,
        title: r.get(4)?,
        icon: r.get(5)?,
        created_by: r.get(6)?,
        created_at: r.get(7)?,
        updated_at: r.get(8)?,
        deleted_at: r.get(9)?,
        kind: r.get(10)?,
        access: None,
        my_role: None,
        orphan: None,
    })
}

const USER_COLS: &str = "id, name, email, kind, created_at";

fn user_row(r: &Row) -> RowResult<User> {
    Ok(User {
        id: r.get(0)?,
        name: r.get(1)?,
        email: r.get(2)?,
        kind: PrincipalKind::parse(&r.get::<String>(3)?),
        created_at: r.get(4)?,
    })
}

/// 读文件记录（连同内容信息）的 SELECT，后面接 WHERE。
fn file_select() -> String {
    format!(
        "SELECT f.id, f.workspace_id, f.name, f.created_by, f.created_at, f.home_id, {} FROM files f
         JOIN blobs b ON b.hash = f.hash",
        BLOB_COLS
            .split(", ")
            .map(|x| format!("b.{x}"))
            .collect::<Vec<_>>()
            .join(", ")
    )
}

fn file_row(r: &Row) -> RowResult<FileRow> {
    Ok(FileRow {
        id: r.get(0)?,
        workspace_id: r.get(1)?,
        name: r.get(2)?,
        created_by: r.get(3)?,
        created_at: r.get(4)?,
        home_id: r.get(5)?,
        blob: blob_row(r, 6)?,
    })
}

fn get_page(c: &mut Conn, id: &str) -> Result<Option<Page>> {
    Ok(c.query_row(
        &format!("SELECT {PAGE_COLS} FROM pages WHERE id = ?1"),
        params![id],
        page_row,
    )
    .optional()?)
}

fn live_page(c: &mut Conn, id: &str) -> Result<Page> {
    match get_page(c, id)? {
        Some(p) if p.deleted_at.is_none() => Ok(p),
        _ => Err(Error::NotFound(format!("页面 {id} 不存在"))),
    }
}

/// 检查新父页面：存在、同一工作区、不在回收站。
fn check_parent(c: &mut Conn, ws: &str, parent: &str) -> Result<()> {
    match get_page(c, parent)? {
        Some(p) if p.deleted_at.is_none() && p.workspace_id == ws => Ok(()),
        _ => Err(Error::BadRequest(format!("父页面 {parent} 不存在"))),
    }
}

/// 同级（不含 except）按顺序的 (id, position)。
fn siblings(
    c: &mut Conn,
    ws: &str,
    parent: Option<&str>,
    except: &str,
) -> Result<Vec<(String, String)>> {
    let mut st = c.prepare_cached(
        "SELECT id, position FROM pages
         WHERE workspace_id = ?1 AND parent_id IS ?2 AND deleted_at IS NULL AND id != ?3 AND kind != 'row'
         ORDER BY position, id",
    )?;
    let rows = st.query_map(params![ws, parent, except], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows)
}

fn ancestors(c: &mut Conn, id: &str) -> Result<Vec<String>> {
    let mut st = c.prepare_cached(
        "WITH RECURSIVE anc(id, parent_id) AS (
            SELECT id, parent_id FROM pages WHERE id = ?1
            UNION ALL
            SELECT p.id, p.parent_id FROM pages p JOIN anc ON p.id = anc.parent_id
         ) SELECT id FROM anc",
    )?;
    let rows = st.query_map(params![id], |r| r.get(0))?;
    Ok(rows)
}

/// 把 root 和它下面还没进回收站的节点放进回收站（`trash_root` 是 root，回收站里是 root 这一项），返回放进去的（从浅到深）。
/// 删除页面、删行（删行接口、撤销加行）共用：行下面的页面跟着行（M5 安全修复第三轮：以前删行只动行自己，
/// 下面的页面还挂在回收站里的行下面，彻底删行时被连带删掉）。
fn trash_subtree(tx: &mut Conn, root: &str, now: i64) -> Result<Vec<Page>> {
    let ids: Vec<String> = {
        let mut st = tx.prepare_cached(
            "WITH RECURSIVE sub(id, depth) AS (
                SELECT id, 0 FROM pages WHERE id = ?1
                UNION ALL
                SELECT p.id, sub.depth + 1 FROM pages p JOIN sub ON p.parent_id = sub.id
                WHERE p.deleted_at IS NULL
             ) SELECT id FROM sub ORDER BY depth",
        )?;
        st.query_map(params![root], |r| r.get(0))?
    };
    let mut out = Vec::with_capacity(ids.len());
    for pid in &ids {
        let n = tx.execute(
            "UPDATE pages SET deleted_at = ?2, trash_root = ?3 WHERE id = ?1 AND deleted_at IS NULL",
            params![pid, now, root],
        )?;
        if n > 0
            && let Some(p) = get_page(tx, pid)?
        {
            out.push(p);
        }
    }
    Ok(out)
}

/// 放回 root 和跟它一起进回收站的子孙（`trash_root` 是 root 的），返回放回来的。从回收站放回、撤销删行共用。
fn restore_subtree(tx: &mut Conn, root: &str) -> Result<Vec<Page>> {
    let ids: Vec<String> = {
        let mut st = tx.prepare_cached(
            "WITH RECURSIVE sub(id) AS (
                SELECT id FROM pages WHERE id = ?1
                UNION ALL
                SELECT p.id FROM pages p JOIN sub ON p.parent_id = sub.id
                WHERE p.deleted_at IS NOT NULL AND p.trash_root = ?1
             ) SELECT id FROM sub",
        )?;
        st.query_map(params![root], |r| r.get(0))?
    };
    let mut out = Vec::with_capacity(ids.len());
    for pid in &ids {
        tx.execute(
            "UPDATE pages SET deleted_at = NULL, trash_root = NULL WHERE id = ?1",
            params![pid],
        )?;
        if let Some(p) = get_page(tx, pid)? {
            out.push(p);
        }
    }
    Ok(out)
}

fn sql_err(e: DbError) -> Error {
    match e {
        DbError::Constraint(m) => Error::Conflict(m),
        e => e.into(),
    }
}

#[async_trait]
impl<E: Engine> Storage for SqlStore<E> {
    fn instance_lock_lost(&self) -> bool {
        self.engine.instance_lock_lost()
    }

    async fn create_user(&self, u: NewUser) -> Result<User> {
        self.write(move |c| {
            let user = User {
                id: ids::new_id(),
                name: u.name,
                email: u.email,
                kind: u.kind,
                created_at: ids::now_ms(),
            };
            c.execute(
                "INSERT INTO users (id, name, email, password_hash, external_id, kind, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    user.id,
                    user.name,
                    user.email,
                    u.password_hash,
                    u.external_id,
                    user.kind.as_str(),
                    user.created_at
                ],
            )
            .map_err(sql_err)?;
            Ok(user)
        })
        .await
    }

    async fn user(&self, id: &str) -> Result<Option<User>> {
        let id = id.to_string();
        self.read(move |c| {
            Ok(c.query_row(
                &format!("SELECT {USER_COLS} FROM users WHERE id = ?1"),
                params![id],
                user_row,
            )
            .optional()?)
        })
        .await
    }

    async fn user_by_email(&self, email: &str) -> Result<Option<(User, Option<String>)>> {
        let email = email.to_string();
        self.read(move |c| {
            // 邮箱不分大小写：SQLite 靠列上的 COLLATE NOCASE；Postgres 用 lower()（lower(email) 上有唯一索引）
            let sql = if c.is_pg() {
                "SELECT id, name, email, kind, created_at, password_hash FROM users WHERE lower(email) = lower(?1)"
            } else {
                "SELECT id, name, email, kind, created_at, password_hash FROM users WHERE email = ?1"
            };
            Ok(c.query_row(
                sql,
                params![email],
                |r| Ok((user_row(r)?, r.get(5)?)),
            )
            .optional()?)
        })
        .await
    }

    async fn user_by_external(&self, external_id: &str) -> Result<Option<User>> {
        let ext = external_id.to_string();
        self.read(move |c| {
            Ok(c.query_row(
                &format!("SELECT {USER_COLS} FROM users WHERE external_id = ?1"),
                params![ext],
                user_row,
            )
            .optional()?)
        })
        .await
    }

    async fn count_users(&self) -> Result<u64> {
        self.read(|c| {
            Ok(c.query_row("SELECT count(*) FROM users", params![], |r| r.get::<i64>(0))? as u64)
        })
        .await
    }

    async fn set_password(&self, user_id: &str, password_hash: &str) -> Result<()> {
        let (id, h) = (user_id.to_string(), password_hash.to_string());
        self.write(move |c| {
            c.execute(
                "UPDATE users SET password_hash = ?2 WHERE id = ?1",
                params![id, h],
            )?;
            Ok(())
        })
        .await
    }

    async fn create_session(&self, token_hash: &str, user_id: &str, expires_at: i64) -> Result<()> {
        let (t, u) = (token_hash.to_string(), user_id.to_string());
        self.write(move |c| {
            let now = ids::now_ms();
            c.execute(
                "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)",
                params![t, u, now, expires_at],
            )?;
            // 顺手清掉过期的
            c.execute("DELETE FROM sessions WHERE expires_at < ?1", params![now])?;
            Ok(())
        })
        .await
    }

    async fn session_user(&self, token_hash: &str, now: i64) -> Result<Option<User>> {
        let t = token_hash.to_string();
        self.read(move |c| {
            Ok(c.query_row(
                "SELECT u.id, u.name, u.email, u.kind, u.created_at FROM sessions s
                 JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?1 AND s.expires_at > ?2",
                params![t, now],
                user_row,
            )
            .optional()?)
        })
        .await
    }

    async fn delete_session(&self, token_hash: &str) -> Result<()> {
        let t = token_hash.to_string();
        self.write(move |c| {
            c.execute("DELETE FROM sessions WHERE token_hash = ?1", params![t])?;
            Ok(())
        })
        .await
    }

    async fn create_workspace(&self, name: &str) -> Result<Workspace> {
        let name = name.to_string();
        self.write(move |c| {
            let w = Workspace {
                icon: None,
                id: ids::new_id(),
                name,
                created_at: ids::now_ms(),
            };
            c.execute(
                "INSERT INTO workspaces (id, name, created_at) VALUES (?1, ?2, ?3)",
                params![w.id, w.name, w.created_at],
            )?;
            Ok(w)
        })
        .await
    }

    async fn workspaces(&self) -> Result<Vec<Workspace>> {
        self.read(|c| {
            let mut st = c.prepare_cached(
                "SELECT id, name, created_at, icon FROM workspaces ORDER BY created_at, id",
            )?;
            let rows = st.query_map(params![], |r| {
                Ok(Workspace {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    created_at: r.get(2)?,
                    icon: r.get(3)?,
                })
            })?;
            Ok(rows)
        })
        .await
    }

    async fn set_member(&self, workspace_id: &str, user_id: &str, role: Role) -> Result<()> {
        let (w, u) = (workspace_id.to_string(), user_id.to_string());
        self.write(move |c| {
            c.execute(
                "INSERT INTO members (workspace_id, user_id, role) VALUES (?1, ?2, ?3)
                 ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = excluded.role",
                params![w, u, role.as_str()],
            )
            .map_err(sql_err)?;
            Ok(())
        })
        .await
    }

    async fn member_role(&self, workspace_id: &str, user_id: &str) -> Result<Option<Role>> {
        let (w, u) = (workspace_id.to_string(), user_id.to_string());
        self.read(move |c| {
            let r: Option<String> = c
                .prepare_cached(
                    "SELECT role FROM members WHERE workspace_id = ?1 AND user_id = ?2",
                )?
                .query_row(params![w, u], |r| r.get(0))
                .optional()?;
            Ok(r.as_deref().and_then(Role::parse))
        })
        .await
    }

    async fn user_workspaces(&self, user_id: &str) -> Result<Vec<(Workspace, Role)>> {
        let u = user_id.to_string();
        self.read(move |c| {
            let mut st = c.prepare_cached(
                "SELECT w.id, w.name, w.created_at, m.role, w.icon FROM members m
                 JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ?1
                 ORDER BY w.created_at, w.id",
            )?;
            let rows = st.query_map(params![u], |r| {
                Ok((
                    Workspace {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        created_at: r.get(2)?,
                        icon: r.get(4)?,
                    },
                    r.get::<String>(3)?,
                ))
            })?;
            let mut out = Vec::new();
            for (w, role) in rows {
                if let Some(role) = Role::parse(&role) {
                    out.push((w, role));
                }
            }
            Ok(out)
        })
        .await
    }

    async fn create_page(&self, p: NewPage) -> Result<Page> {
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let page = insert_page(&mut tx, p, None)?;
            tx.commit()?;
            Ok(page)
        })
        .await
    }

    async fn page(&self, id: &str) -> Result<Option<Page>> {
        let id = id.to_string();
        self.read(move |c| get_page(c, &id)).await
    }

    async fn pages(&self, workspace_id: &str) -> Result<Vec<Page>> {
        let w = workspace_id.to_string();
        self.read(move |c| {
            let mut st = c.prepare_cached(&format!(
                "SELECT {PAGE_COLS} FROM pages WHERE workspace_id = ?1 AND deleted_at IS NULL AND kind != 'row'
                 ORDER BY parent_id NULLS FIRST, position, id"
            ))?;
            let rows = st.query_map(params![w], page_row)?;
            Ok(rows)
        })
        .await
    }

    async fn update_page(
        &self,
        id: &str,
        title: Option<String>,
        icon: Option<Option<String>>,
    ) -> Result<Page> {
        let id = id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let mut p = live_page(&mut tx, &id)?;
            let old_title = p.title.clone();
            if let Some(t) = title {
                p.title = t;
            }
            if let Some(i) = icon {
                p.icon = i;
            }
            p.updated_at = ids::now_ms();
            tx.execute(
                "UPDATE pages SET title = ?2, icon = ?3, updated_at = ?4 WHERE id = ?1",
                params![p.id, p.title, p.icon, p.updated_at],
            )?;
            // 行的标题就是标题那一格：跟着改，记一条改动
            if p.kind == "row"
                && p.title != old_title
                && let Some(db) = &p.parent_id
                && let Some(meta) = get_db_meta(&mut tx, db)?
                && let Some(key) = title_key_of(&meta.schema)
                && let Some(mut row) = tx
                    .query_row(
                        &format!("SELECT {ROW_COLS} FROM db_rows WHERE row_id = ?1"),
                        params![&p.id],
                        db_row_of,
                    )
                    .optional()?
            {
                let seq = bump_seq(&mut tx, db)?;
                let old = row.props.get(&key).cloned();
                let new = (!p.title.is_empty()).then(|| serde_json::Value::String(p.title.clone()));
                match &new {
                    Some(v) => row.props.insert(key.clone(), v.clone()),
                    None => row.props.remove(&key),
                };
                tx.execute(
                    "UPDATE db_rows SET props = ?2, seq = ?3, updated_at = ?4 WHERE row_id = ?1",
                    params![
                        p.id,
                        serde_json::Value::Object(row.props).to_string(),
                        seq,
                        p.updated_at
                    ],
                )?;
                log_op(
                    &mut tx,
                    &At {
                        db,
                        seq,
                        by: "",
                        at: p.updated_at,
                    },
                    &p.id,
                    &key,
                    &old,
                    &new,
                )?;
            }
            tx.commit()?;
            Ok(p)
        })
        .await
    }

    async fn move_page(
        &self,
        id: &str,
        parent_id: Option<String>,
        place: Placement,
    ) -> Result<Page> {
        let id = id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let mut p = live_page(&mut tx, &id)?;
            if let Some(parent) = &parent_id {
                check_parent(&mut tx, &p.workspace_id, parent)?;
                tree::check_cycle(&id, &ancestors(&mut tx, parent)?)?;
            }
            let sib = siblings(&mut tx, &p.workspace_id, parent_id.as_deref(), &id)?;
            p.position = tree::position_for(&sib, &place)?;
            p.parent_id = parent_id;
            p.updated_at = ids::now_ms();
            tx.execute(
                "UPDATE pages SET parent_id = ?2, position = ?3, updated_at = ?4 WHERE id = ?1",
                params![p.id, p.parent_id, p.position, p.updated_at],
            )?;
            tx.commit()?;
            Ok(p)
        })
        .await
    }

    async fn delete_page(&self, id: &str) -> Result<Vec<Page>> {
        let id = id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let root = live_page(&mut tx, &id)?;
            let now = ids::now_ms();
            // 删的是库里的一行：库里也去掉（记一条改动）
            if root.kind == "row"
                && let Some(db) = &root.parent_id
                && let Some(row) = tx
                    .query_row(
                        &format!("SELECT {ROW_COLS} FROM db_rows WHERE row_id = ?1 AND deleted_at IS NULL"),
                        params![&id],
                        db_row_of,
                    )
                    .optional()?
            {
                let seq = bump_seq(&mut tx, db)?;
                tx.execute(
                    "UPDATE db_rows SET deleted_at = ?2, seq = ?3 WHERE row_id = ?1",
                    params![id, now, seq],
                )?;
                log_op(
                    &mut tx,
                    &At {
                        db,
                        seq,
                        by: "",
                        at: now,
                    },
                    &id,
                    "*",
                    &Some(serde_json::Value::Object(row.props)),
                    &None,
                )?;
            }
            let out = trash_subtree(&mut tx, &id, now)?;
            tx.commit()?;
            Ok(out)
        })
        .await
    }

    async fn load_doc(&self, page_id: &str) -> Result<DocLog> {
        let id = page_id.to_string();
        self.read(move |c| {
            // 快照和增量在同一个读事务里读：中间插进来一次压缩的话，会漏掉被删的增量
            let mut tx = c.transaction()?;
            let snapshot = tx
                .prepare_cached("SELECT state FROM doc_snapshots WHERE page_id = ?1")?
                .query_row(params![&id], |r| r.get(0))
                .optional()?;
            let updates = tx
                .prepare_cached("SELECT data FROM doc_updates WHERE page_id = ?1 ORDER BY seq")?
                .query_map(params![&id], |r| r.get(0))?;
            tx.commit()?;
            Ok(DocLog { snapshot, updates })
        })
        .await
    }

    async fn append_update(&self, page_id: &str, update: Vec<u8>) -> Result<()> {
        let id = page_id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let now = ids::now_ms();
            tx.prepare_cached(
                "INSERT INTO doc_updates (page_id, data, created_at) VALUES (?1, ?2, ?3)",
            )?
            .execute(params![id, update, now])?;
            tx.prepare_cached("UPDATE pages SET updated_at = ?2 WHERE id = ?1")?
                .execute(params![id, now])?;
            tx.commit()?;
            Ok(())
        })
        .await
    }

    async fn compact(&self, page_id: &str, snapshot: Vec<u8>) -> Result<()> {
        let id = page_id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            tx.execute(
                "INSERT INTO doc_snapshots (page_id, state, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT (page_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at",
                params![id, snapshot, ids::now_ms()],
            )?;
            tx.execute("DELETE FROM doc_updates WHERE page_id = ?1", params![&id])?;
            tx.commit()?;
            Ok(())
        })
        .await
    }

    async fn members(&self, workspace_id: &str) -> Result<Vec<(User, Role)>> {
        let w = workspace_id.to_string();
        self.read(move |c| {
            let mut st = c.prepare_cached(
                "SELECT u.id, u.name, u.email, u.kind, u.created_at, m.role FROM members m
                 JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ?1",
            )?;
            let rows = st.query_map(params![w], |r| Ok((user_row(r)?, r.get::<String>(5)?)))?;
            let mut out = Vec::new();
            for (u, role) in rows {
                if let Some(role) = Role::parse(&role) {
                    out.push((u, role));
                }
            }
            Ok(out)
        })
        .await
    }

    async fn create_agent(&self, a: NewAgent) -> Result<Agent> {
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let now = ids::now_ms();
            let id = ids::new_id();
            tx.execute(
                "INSERT INTO users (id, name, email, password_hash, external_id, kind, created_at)
                 VALUES (?1, ?2, NULL, NULL, NULL, 'agent', ?3)",
                params![id, a.name, now],
            )?;
            tx.execute(
                &format!(
                    "INSERT INTO agents ({AGENT_COLS}, token_hash)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, NULL, ?10)"
                ),
                params![
                    id,
                    a.workspace_id,
                    a.name,
                    a.about,
                    a.scope.as_str(),
                    a.webhook,
                    a.webhook_secret,
                    a.created_by,
                    now,
                    a.token_hash
                ],
            )
            .map_err(|e| match sql_err(e) {
                Error::Conflict(_) => {
                    Error::Conflict(format!("这个工作区已经有叫 {} 的 Agent", a.name))
                }
                e => e,
            })?;
            tx.execute(
                "INSERT INTO members (workspace_id, user_id, role) VALUES (?1, ?2, ?3)",
                params![a.workspace_id, id, a.scope.role().as_str()],
            )?;
            let agent =
                get_agent(&mut tx, &id)?.ok_or_else(|| Error::Internal("建 Agent 失败".into()))?;
            tx.commit()?;
            Ok(agent)
        })
        .await
    }

    async fn agent(&self, id: &str) -> Result<Option<Agent>> {
        let id = id.to_string();
        self.read(move |c| get_agent(c, &id)).await
    }

    async fn agent_by_token(&self, token_hash: &str) -> Result<Option<Agent>> {
        let t = token_hash.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(&format!(
                "SELECT {AGENT_COLS} FROM agents WHERE token_hash = ?1 AND revoked_at IS NULL"
            ))?
            .query_row(params![t], agent_row)
            .optional()?)
        })
        .await
    }

    async fn agents(&self, workspace_id: &str) -> Result<Vec<Agent>> {
        let w = workspace_id.to_string();
        self.read(move |c| {
            let mut st = c.prepare_cached(&format!(
                "SELECT {AGENT_COLS} FROM agents WHERE workspace_id = ?1 ORDER BY created_at, id"
            ))?;
            let rows = st.query_map(params![w], agent_row)?;
            Ok(rows)
        })
        .await
    }

    async fn update_agent(&self, id: &str, p: AgentPatch) -> Result<Agent> {
        let id = id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let mut a = get_agent(&mut tx, &id)?
                .ok_or_else(|| Error::NotFound(format!("Agent {id} 不存在")))?;
            if let Some(n) = p.name {
                a.name = n;
            }
            if let Some(ab) = p.about {
                a.about = ab;
            }
            if let Some(sc) = p.scope {
                a.scope = sc;
            }
            if let Some(w) = p.webhook {
                a.webhook = w;
            }
            tx.execute(
                "UPDATE agents SET name = ?2, about = ?3, scope = ?4, webhook = ?5 WHERE id = ?1",
                params![a.id, a.name, a.about, a.scope.as_str(), a.webhook],
            )
            .map_err(|e| match sql_err(e) {
                Error::Conflict(_) => {
                    Error::Conflict(format!("这个工作区已经有叫 {} 的 Agent", a.name))
                }
                e => e,
            })?;
            tx.execute(
                "UPDATE users SET name = ?2 WHERE id = ?1",
                params![a.id, a.name],
            )?;
            if a.active() {
                tx.execute(
                    "UPDATE members SET role = ?3 WHERE workspace_id = ?1 AND user_id = ?2",
                    params![a.workspace_id, a.id, a.scope.role().as_str()],
                )?;
            }
            tx.commit()?;
            Ok(a)
        })
        .await
    }

    async fn set_agent_token(&self, id: &str, token_hash: &str) -> Result<()> {
        let (id, t) = (id.to_string(), token_hash.to_string());
        self.write(move |c| {
            c.execute(
                "UPDATE agents SET token_hash = ?2 WHERE id = ?1 AND revoked_at IS NULL",
                params![id, t],
            )?;
            Ok(())
        })
        .await
    }

    async fn set_webhook_secret(&self, id: &str, secret: &str) -> Result<()> {
        let (id, s) = (id.to_string(), secret.to_string());
        self.write(move |c| {
            c.execute(
                "UPDATE agents SET webhook_secret = ?2 WHERE id = ?1",
                params![id, s],
            )?;
            Ok(())
        })
        .await
    }

    async fn revoke_agent(&self, id: &str) -> Result<Agent> {
        let id = id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let a = get_agent(&mut tx, &id)?.ok_or_else(|| Error::NotFound(format!("Agent {id} 不存在")))?;
            tx.execute(
                "UPDATE agents SET revoked_at = coalesce(revoked_at, ?2), token_hash = NULL WHERE id = ?1",
                params![id, ids::now_ms()],
            )?;
            tx.execute(
                "DELETE FROM members WHERE workspace_id = ?1 AND user_id = ?2",
                params![a.workspace_id, id],
            )?;
            drop_access_of(&mut tx, &a.workspace_id, &id)?;
            tx.execute("DELETE FROM sessions WHERE user_id = ?1", params![&id])?;
            let a = get_agent(&mut tx, &id)?.unwrap();
            tx.commit()?;
            Ok(a)
        })
        .await
    }

    async fn touch_agent(&self, id: &str, now: i64) -> Result<()> {
        let id = id.to_string();
        self.write(move |c| {
            c.execute(
                "UPDATE agents SET last_used_at = ?2 WHERE id = ?1",
                params![id, now],
            )?;
            Ok(())
        })
        .await
    }

    async fn agent_stats(&self, workspace_id: &str) -> Result<Vec<(String, i64, Option<String>)>> {
        let w = workspace_id.to_string();
        self.read(move |c| {
            let mut st = c.prepare_cached(
                "SELECT a.id,
                    (SELECT count(*) FROM agent_notifications n WHERE n.agent_id = a.id AND n.acked_at IS NULL),
                    (SELECT n.error FROM agent_notifications n WHERE n.agent_id = a.id AND n.error IS NOT NULL
                     ORDER BY n.id DESC LIMIT 1)
                 FROM agents a WHERE a.workspace_id = ?1",
            )?;
            let rows = st.query_map(params![w], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
            Ok(rows)
        })
        .await
    }

    async fn add_doc_clients(
        &self,
        page_id: &str,
        clients: Vec<(u64, PrincipalKind, String)>,
    ) -> Result<()> {
        let p = page_id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let now = ids::now_ms();
            {
                let mut st = tx.prepare_cached(
                    "INSERT OR IGNORE INTO doc_clients (page_id, client_id, principal_kind, principal_id, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                )?;
                for (cid, kind, who) in clients {
                    st.execute(params![p, cid as i64, kind.as_str(), who, now])?;
                }
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }

    async fn doc_clients(
        &self,
        page_id: &str,
    ) -> Result<Vec<(u64, PrincipalKind, String, String)>> {
        let p = page_id.to_string();
        self.read(move |c| {
            let mut st = c.prepare_cached(
                "SELECT d.client_id, d.principal_kind, d.principal_id, coalesce(u.name, '') FROM doc_clients d
                 LEFT JOIN users u ON u.id = d.principal_id WHERE d.page_id = ?1",
            )?;
            let rows = st.query_map(params![p], |r| {
                Ok((
                    r.get::<i64>(0)? as u64,
                    PrincipalKind::parse(&r.get::<String>(1)?),
                    r.get(2)?,
                    r.get(3)?,
                ))
            })?;
            Ok(rows)
        })
        .await
    }

    async fn create_thread(&self, t: Thread, first: Comment) -> Result<()> {
        self.write(move |c| {
            let mut tx = c.transaction()?;
            tx.execute(
                &format!("INSERT INTO comment_threads ({THREAD_COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)"),
                params![
                    t.id,
                    t.page_id,
                    t.block_id,
                    t.anchor_start,
                    t.anchor_end,
                    t.quote,
                    t.created_by,
                    t.created_at,
                    t.resolved_at,
                    t.resolved_by,
                    t.anchor_data
                ],
            )?;
            insert_comment(&mut tx, &first)?;
            tx.commit()?;
            Ok(())
        })
        .await
    }

    async fn add_comment(&self, cm: Comment) -> Result<()> {
        self.write(move |c| insert_comment(c, &cm)).await
    }

    async fn thread(&self, id: &str) -> Result<Option<Thread>> {
        let id = id.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(&format!(
                "SELECT {THREAD_COLS} FROM comment_threads WHERE id = ?1"
            ))?
            .query_row(params![id], thread_row)
            .optional()?)
        })
        .await
    }

    async fn threads(
        &self,
        page_id: &str,
        resolved: Option<bool>,
    ) -> Result<Vec<(Thread, Vec<Comment>)>> {
        let p = page_id.to_string();
        self.read(move |c| {
            let filter = match resolved {
                None => "",
                Some(true) => "AND resolved_at IS NOT NULL",
                Some(false) => "AND resolved_at IS NULL",
            };
            let threads: Vec<Thread> = c
                .prepare_cached(&format!(
                    "SELECT {THREAD_COLS} FROM comment_threads WHERE page_id = ?1 {filter} ORDER BY created_at, id"
                ))?
                .query_map(params![&p], thread_row)?;
            let mut st = c.prepare_cached(&format!(
                "SELECT {COMMENT_COLS} FROM comments WHERE thread_id = ?1 ORDER BY created_at, id"
            ))?;
            let mut out = Vec::with_capacity(threads.len());
            for t in threads {
                let cs = st
                    .query_map(params![&t.id], comment_row)?;
                out.push((t, cs));
            }
            Ok(out)
        })
        .await
    }

    async fn thread_comments(&self, thread_id: &str) -> Result<Vec<Comment>> {
        let t = thread_id.to_string();
        self.read(move |c| {
            let mut st = c.prepare_cached(&format!(
                "SELECT {COMMENT_COLS} FROM comments WHERE thread_id = ?1 ORDER BY created_at, id"
            ))?;
            Ok(st.query_map(params![t], comment_row)?)
        })
        .await
    }

    async fn comment(&self, id: &str) -> Result<Option<Comment>> {
        let id = id.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(&format!(
                "SELECT {COMMENT_COLS} FROM comments WHERE id = ?1"
            ))?
            .query_row(params![id], comment_row)
            .optional()?)
        })
        .await
    }

    async fn edit_comment(&self, id: &str, body: &str, now: i64) -> Result<()> {
        let (id, b) = (id.to_string(), body.to_string());
        self.write(move |c| {
            c.execute(
                "UPDATE comments SET body = ?2, edited_at = ?3 WHERE id = ?1",
                params![id, b, now],
            )?;
            Ok(())
        })
        .await
    }

    async fn delete_comment(&self, id: &str, now: i64) -> Result<()> {
        let id = id.to_string();
        self.write(move |c| {
            c.execute(
                "UPDATE comments SET deleted_at = coalesce(deleted_at, ?2) WHERE id = ?1",
                params![id, now],
            )?;
            Ok(())
        })
        .await
    }

    async fn resolve_thread(&self, id: &str, resolved: Option<(i64, String)>) -> Result<()> {
        let id = id.to_string();
        self.write(move |c| {
            let (at, by) = resolved.map_or((None, None), |(a, b)| (Some(a), Some(b)));
            c.execute(
                "UPDATE comment_threads SET resolved_at = ?2, resolved_by = ?3 WHERE id = ?1",
                params![id, at, by],
            )?;
            Ok(())
        })
        .await
    }

    async fn add_agent_notifications(
        &self,
        rows: Vec<NewNotification>,
    ) -> Result<Vec<NotificationRow>> {
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let now = ids::now_ms();
            let mut out = Vec::new();
            for r in rows {
                let id: i64 = tx.query_row(
                    "INSERT INTO agent_notifications (workspace_id, agent_id, kind, data, created_at, next_attempt_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id",
                    params![r.workspace_id, r.owner_id, r.kind, r.data.to_string(), now, r.next_attempt_at],
                    |r| r.get(0),
                )?;
                out.push(NotificationRow {
                    id,
                    workspace_id: r.workspace_id,
                    owner_id: r.owner_id,
                    kind: r.kind,
                    data: r.data,
                    created_at: now,
                    delivered_at: None,
                    done_at: None,
                    attempts: 0,
                    error: None,
                });
            }
            tx.commit()?;
            Ok(out)
        })
        .await
    }

    async fn agent_notifications(
        &self,
        scope: NoteScope,
        after: Option<i64>,
        limit: i64,
    ) -> Result<Vec<NotificationRow>> {
        self.read(move |c| {
            let (col, key) = note_scope(&scope);
            let cond = match after {
                Some(_) => "id > ?2",
                None => "acked_at IS NULL AND CAST(?2 AS BIGINT) IS NULL",
            };
            let mut st = c.prepare_cached(&format!(
                "SELECT {NOTE_COLS} FROM agent_notifications WHERE {col} = ?1 AND {cond} ORDER BY id LIMIT ?3"
            ))?;
            Ok(st
                .query_map(params![key, after, limit], note_row)?
                )
        })
        .await
    }

    async fn ack_agent_notifications(
        &self,
        scope: NoteScope,
        ids: Vec<i64>,
        upto: Option<i64>,
        now: i64,
    ) -> Result<u64> {
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let (col, key) = note_scope(&scope);
            let mut n = 0;
            if let Some(u) = upto {
                n += tx.execute(
                    &format!("UPDATE agent_notifications SET acked_at = ?3 WHERE {col} = ?1 AND id <= ?2 AND acked_at IS NULL"),
                    params![key, u, now],
                )?;
            }
            for id in ids {
                n += tx.execute(
                    &format!("UPDATE agent_notifications SET acked_at = ?3 WHERE {col} = ?1 AND id = ?2 AND acked_at IS NULL"),
                    params![key, id, now],
                )?;
            }
            tx.commit()?;
            Ok(n as u64)
        })
        .await
    }

    async fn due_webhooks(&self, now: i64, limit: i64) -> Result<Vec<NotificationRow>> {
        self.read(move |c| {
            let mut st = c.prepare_cached(&format!(
                "SELECT {NOTE_COLS} FROM agent_notifications
                 WHERE next_attempt_at IS NOT NULL AND next_attempt_at <= ?1 ORDER BY next_attempt_at, id LIMIT ?2"
            ))?;
            Ok(st.query_map(params![now, limit], note_row)?)
        })
        .await
    }

    async fn next_webhook_at(&self) -> Result<Option<i64>> {
        self.read(|c| {
            Ok(c.query_row(
                "SELECT min(next_attempt_at) FROM agent_notifications WHERE next_attempt_at IS NOT NULL",
                params![],
                |r| r.get(0),
            )?)
        })
        .await
    }

    async fn record_delivery(
        &self,
        id: i64,
        ok: bool,
        error: Option<String>,
        next: Option<i64>,
        now: i64,
    ) -> Result<()> {
        self.write(move |c| {
            if ok {
                c.execute(
                    "UPDATE agent_notifications SET delivered_at = ?2, acked_at = coalesce(acked_at, ?2),
                     attempts = attempts + 1, error = NULL, next_attempt_at = NULL WHERE id = ?1",
                    params![id, now],
                )?;
            } else {
                c.execute(
                    "UPDATE agent_notifications SET attempts = attempts + 1, error = ?2, next_attempt_at = ?3 WHERE id = ?1",
                    params![id, error, next],
                )?;
            }
            Ok(())
        })
        .await
    }

    async fn add_user_notifications(
        &self,
        rows: Vec<NewNotification>,
    ) -> Result<Vec<NotificationRow>> {
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let now = ids::now_ms();
            let mut out = Vec::new();
            for r in rows {
                let id: i64 = tx.query_row(
                    "INSERT INTO user_notifications (user_id, workspace_id, kind, data, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
                     RETURNING id",
                    params![r.owner_id, r.workspace_id, r.kind, r.data.to_string(), now],
                    |r| r.get(0),
                )?;
                out.push(NotificationRow {
                    id,
                    workspace_id: r.workspace_id,
                    owner_id: r.owner_id,
                    kind: r.kind,
                    data: r.data,
                    created_at: now,
                    delivered_at: None,
                    done_at: None,
                    attempts: 0,
                    error: None,
                });
            }
            tx.commit()?;
            Ok(out)
        })
        .await
    }

    async fn user_notifications(
        &self,
        user_id: &str,
        after: Option<i64>,
        limit: i64,
    ) -> Result<Vec<NotificationRow>> {
        let u = user_id.to_string();
        self.read(move |c| {
            // 收件箱：新的在前；after 往旧的翻页
            let mut st = c.prepare_cached(
                "SELECT id, workspace_id, user_id, kind, data, created_at, NULL, read_at, 0, NULL
                 FROM user_notifications WHERE user_id = ?1 AND (id < ?2 OR ?2 IS NULL) ORDER BY id DESC LIMIT ?3",
            )?;
            Ok(st.query_map(params![u, after, limit], note_row)?)
        })
        .await
    }

    async fn read_user_notifications(
        &self,
        user_id: &str,
        ids: Option<Vec<i64>>,
        now: i64,
    ) -> Result<u64> {
        let u = user_id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let n = match ids {
                None => tx.execute(
                    "UPDATE user_notifications SET read_at = ?2 WHERE user_id = ?1 AND read_at IS NULL",
                    params![u, now],
                )?,
                Some(ids) => {
                    let mut n = 0;
                    for id in ids {
                        n += tx.execute(
                            "UPDATE user_notifications SET read_at = ?3 WHERE user_id = ?1 AND id = ?2 AND read_at IS NULL",
                            params![u, id, now],
                        )?;
                    }
                    n
                }
            };
            tx.commit()?;
            Ok(n as u64)
        })
        .await
    }

    async fn unread_user_notifications(&self, user_id: &str) -> Result<i64> {
        let u = user_id.to_string();
        self.read(move |c| {
            Ok(c.query_row(
                "SELECT count(*) FROM user_notifications WHERE user_id = ?1 AND read_at IS NULL",
                params![u],
                |r| r.get(0),
            )?)
        })
        .await
    }

    async fn all_pages(&self) -> Result<Vec<Page>> {
        self.read(|c| {
            let mut st = c.prepare_cached(&format!("SELECT {PAGE_COLS} FROM pages"))?;
            let rows = st.query_map(params![], page_row)?;
            Ok(rows)
        })
        .await
    }

    async fn db_seqs(&self) -> Result<Vec<(String, i64)>> {
        self.read(|c| {
            let mut st = c.prepare_cached("SELECT db_id, seq FROM databases")?;
            let rows = st.query_map(params![], |r| Ok((r.get(0)?, r.get(1)?)))?;
            Ok(rows)
        })
        .await
    }

    async fn create_database(
        &self,
        page: NewPage,
        schema: serde_json::Value,
        views: serde_json::Value,
    ) -> Result<Page> {
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let page = insert_page(&mut tx, page, None)?;
            tx.execute(
                "INSERT INTO databases (db_id, schema, views, seq, next_unique) VALUES (?1, ?2, ?3, 0, 1)",
                params![page.id, schema.to_string(), views.to_string()],
            )?;
            tx.commit()?;
            Ok(page)
        })
        .await
    }

    async fn database(&self, db_id: &str) -> Result<Option<DbMeta>> {
        let id = db_id.to_string();
        self.read(move |c| get_db_meta(c, &id)).await
    }

    async fn db_rows(
        &self,
        db_id: &str,
        since: Option<i64>,
    ) -> Result<(i64, Vec<DbRow>, Vec<String>)> {
        let id = db_id.to_string();
        self.read(move |c| {
            let mut tx = c.transaction()?;
            let meta = get_db_meta(&mut tx, &id)?.ok_or_else(|| Error::NotFound(format!("数据库 {id} 不存在")))?;
            let (rows, deleted) = match since {
                None => {
                    let mut st = tx.prepare_cached(&format!(
                        "SELECT {ROW_COLS} FROM db_rows WHERE db_id = ?1 AND deleted_at IS NULL ORDER BY position, row_id"
                    ))?;
                    let rows: Vec<DbRow> = st.query_map(params![&id], db_row_of)?;
                    (rows, Vec::new())
                }
                Some(s) => {
                    let mut st = tx.prepare_cached(&format!(
                        "SELECT {ROW_COLS} FROM db_rows WHERE db_id = ?1 AND seq > ?2 ORDER BY position, row_id"
                    ))?;
                    let all: Vec<DbRow> = st.query_map(params![id, s], db_row_of)?;
                    let (gone, live): (Vec<DbRow>, Vec<DbRow>) = all.into_iter().partition(|r| r.deleted_at.is_some());
                    (live, gone.into_iter().map(|r| r.id).collect())
                }
            };
            tx.commit()?;
            Ok((meta.seq, rows, deleted))
        })
        .await
    }

    async fn db_row(&self, row_id: &str) -> Result<Option<DbRow>> {
        let id = row_id.to_string();
        self.read(move |c| {
            Ok(
                c.prepare_cached(&format!("SELECT {ROW_COLS} FROM db_rows WHERE row_id = ?1"))?
                    .query_row(params![id], db_row_of)
                    .optional()?,
            )
        })
        .await
    }

    async fn add_db_rows(
        &self,
        db_id: &str,
        rows: Vec<NewRow>,
        by: &str,
    ) -> Result<(Vec<String>, i64)> {
        let (id, by) = (db_id.to_string(), by.to_string());
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let db = live_page(&mut tx, &id)?;
            let seq = bump_seq(&mut tx, &id)?;
            let mut next: i64 = tx.query_row("SELECT next_unique FROM databases WHERE db_id = ?1", params![&id], |r| r.get(0))?;
            // 现有行的位置（按顺序），新行插进去
            let mut order: Vec<(String, String)> = tx
                .prepare_cached("SELECT row_id, position FROM db_rows WHERE db_id = ?1 AND deleted_at IS NULL ORDER BY position, row_id")?
                .query_map(params![&id], |r| Ok((r.get(0)?, r.get(1)?)))?;
            let now = ids::now_ms();
            let mut out = Vec::with_capacity(rows.len());
            for r in rows {
                let place = match &r.after {
                    Some(a) => Placement::After(a.clone()),
                    None => Placement::Last,
                };
                let position = tree::position_for(&order, &place)?;
                let page = insert_page(
                    &mut tx,
                    NewPage {
                        workspace_id: db.workspace_id.clone(),
                        parent_id: Some(id.clone()),
                        place: Placement::Last,
                        title: r.title.clone(),
                        icon: None,
                        created_by: Some(by.clone()),
                        initial_state: r.initial_state,
                        kind: "row".into(),
                    },
                    Some(position.clone()),
                )?;
                let props = serde_json::Value::Object(r.props);
                tx.prepare_cached(&format!(
                    "INSERT INTO db_rows ({ROW_COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?7, ?8, NULL)"
                ))?
                .execute(params![page.id, id, seq, position, props.to_string(), next, now, by])?;
                log_op(&mut tx, &At { db: &id, seq, by: &by, at: now }, &page.id, "*", &None, &Some(props))?;
                next += 1;
                // 维持顺序（插在 after 后面或者最后）
                let at = match &r.after {
                    Some(a) => order.iter().position(|(rid, _)| rid == a).map_or(order.len(), |i| i + 1),
                    None => order.len(),
                };
                order.insert(at, (page.id.clone(), position));
                out.push(page.id);
            }
            tx.execute("UPDATE databases SET next_unique = ?2 WHERE db_id = ?1", params![id, next])?;
            tx.commit()?;
            Ok((out, seq))
        })
        .await
    }

    async fn patch_db_rows(
        &self,
        db_id: &str,
        title_key: &str,
        ops: Vec<CellOp>,
        by: &str,
    ) -> Result<(i64, Vec<CellChange>)> {
        let (id, tk, by) = (db_id.to_string(), title_key.to_string(), by.to_string());
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let cur: i64 = tx
                .query_row("SELECT seq FROM databases WHERE db_id = ?1", params![&id], |r| r.get(0))
                .optional()?
                .ok_or_else(|| Error::NotFound(format!("数据库 {id} 不存在")))?;
            let seq = cur + 1;
            let now = ids::now_ms();
            let mut changes = Vec::new();
            for op in ops {
                let mut row = tx
                    .prepare_cached(&format!("SELECT {ROW_COLS} FROM db_rows WHERE row_id = ?1 AND db_id = ?2 AND deleted_at IS NULL"))?
                    .query_row(params![op.row_id, id], db_row_of)
                    .optional()?
                    .ok_or_else(|| Error::NotFound(format!("库里没有行 {}", op.row_id)))?;
                let mut changed = false;
                for (k, v) in op.set {
                    let old = row.props.get(&k).cloned();
                    let new = (!v.is_null()).then_some(v);
                    if old == new {
                        continue;
                    }
                    match &new {
                        Some(v) => row.props.insert(k.clone(), v.clone()),
                        None => row.props.remove(&k),
                    };
                    if k == tk {
                        let t = new.as_ref().and_then(|v| v.as_str()).unwrap_or("").to_string();
                        tx.execute("UPDATE pages SET title = ?2, updated_at = ?3 WHERE id = ?1", params![row.id, t, now])?;
                    }
                    log_op(&mut tx, &At { db: &id, seq, by: &by, at: now }, &row.id, &k, &old, &new)?;
                    changes.push(CellChange { row_id: row.id.clone(), prop: k, old, new });
                    changed = true;
                }
                // 挪位置：排在 after 后面（None 是最前面）
                if let Some(after) = op.after {
                    let order: Vec<(String, String)> = tx
                        .prepare_cached("SELECT row_id, position FROM db_rows WHERE db_id = ?1 AND deleted_at IS NULL AND row_id != ?2 ORDER BY position, row_id")?
                        .query_map(params![id, row.id], |r| Ok((r.get(0)?, r.get(1)?)))?;
                    let place = match after {
                        Some(a) => Placement::After(a),
                        None => Placement::First,
                    };
                    let pos = tree::position_for(&order, &place).map_err(|_| Error::BadRequest("after 不是这个库里的行".into()))?;
                    if pos != row.position {
                        let (old, new) = (Some(row.position.clone().into()), Some(pos.clone().into()));
                        tx.execute("UPDATE db_rows SET position = ?2 WHERE row_id = ?1", params![row.id, pos])?;
                        tx.execute("UPDATE pages SET position = ?2 WHERE id = ?1", params![row.id, pos])?;
                        log_op(&mut tx, &At { db: &id, seq, by: &by, at: now }, &row.id, "@position", &old, &new)?;
                        changes.push(CellChange { row_id: row.id.clone(), prop: "@position".into(), old, new });
                        tx.execute("UPDATE db_rows SET seq = ?2 WHERE row_id = ?1", params![row.id, seq])?;
                    }
                }
                if changed {
                    tx.prepare_cached("UPDATE db_rows SET props = ?2, seq = ?3, updated_at = ?4, updated_by = ?5 WHERE row_id = ?1")?
                        .execute(params![row.id, serde_json::Value::Object(row.props).to_string(), seq, now, by])?;
                }
            }
            let seq = if changes.is_empty() {
                cur
            } else {
                tx.execute("UPDATE databases SET seq = ?2 WHERE db_id = ?1", params![id, seq])?;
                seq
            };
            tx.commit()?;
            Ok((seq, changes))
        })
        .await
    }

    async fn delete_db_rows(
        &self,
        db_id: &str,
        ids: Vec<String>,
        by: &str,
    ) -> Result<(i64, Vec<Page>)> {
        let (id, by) = (db_id.to_string(), by.to_string());
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let seq = bump_seq(&mut tx, &id)?;
            let now = ids::now_ms();
            let mut gone = Vec::new();
            for rid in ids {
                let Some(row) = tx
                    .prepare_cached(&format!("SELECT {ROW_COLS} FROM db_rows WHERE row_id = ?1 AND db_id = ?2 AND deleted_at IS NULL"))?
                    .query_row(params![rid, id], db_row_of)
                    .optional()?
                else {
                    continue;
                };
                tx.execute("UPDATE db_rows SET deleted_at = ?2, seq = ?3 WHERE row_id = ?1", params![rid, now, seq])?;
                // 行连同它下面的页面（M5 安全修复第三轮）
                gone.extend(trash_subtree(&mut tx, &rid, now)?);
                log_op(&mut tx, &At { db: &id, seq, by: &by, at: now }, &rid, "*", &Some(serde_json::Value::Object(row.props)), &None)?;
            }
            tx.commit()?;
            Ok((seq, gone))
        })
        .await
    }

    async fn set_db_schema(&self, db_id: &str, w: SchemaWrite, by: &str) -> Result<i64> {
        let (id, by) = (db_id.to_string(), by.to_string());
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let seq = bump_seq(&mut tx, &id)?;
            let now = ids::now_ms();
            tx.execute("UPDATE databases SET schema = ?2 WHERE db_id = ?1", params![id, w.schema.to_string()])?;
            if let Some(v) = &w.views {
                tx.execute("UPDATE databases SET views = ?2 WHERE db_id = ?1", params![id, v.to_string()])?;
            }
            tx.execute(
                "INSERT INTO db_schema_ops (db_id, seq, op, before, after, by, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![id, seq, w.op, w.before.to_string(), w.after.to_string(), by, now],
            )?;
            // 按行分好，一行读一次写一次
            let mut by_row: Vec<(String, Vec<CellSet>)> = Vec::new();
            for cs in w.cells {
                match by_row.last_mut() {
                    Some((r, v)) if *r == cs.row_id => v.push(cs),
                    _ => by_row.push((cs.row_id.clone(), vec![cs])),
                }
            }
            for (rid, sets) in by_row {
                let Some(mut row) = tx
                    .prepare_cached(&format!("SELECT {ROW_COLS} FROM db_rows WHERE row_id = ?1 AND db_id = ?2"))?
                    .query_row(params![rid, id], db_row_of)
                    .optional()?
                else {
                    continue;
                };
                let mut changed = false;
                for cs in sets {
                    let cur = row.props.get(&cs.key).cloned();
                    if cs.only_if.as_ref().is_some_and(|e| *e != cur) || cur == cs.value {
                        continue;
                    }
                    match &cs.value {
                        Some(v) => row.props.insert(cs.key.clone(), v.clone()),
                        None => row.props.remove(&cs.key),
                    };
                    log_op(&mut tx, &At { db: &id, seq, by: &by, at: now }, &rid, &cs.key, &cur, &cs.value)?;
                    changed = true;
                }
                if changed {
                    tx.prepare_cached("UPDATE db_rows SET props = ?2, seq = ?3 WHERE row_id = ?1")?
                        .execute(params![rid, serde_json::Value::Object(row.props).to_string(), seq])?;
                }
            }
            tx.commit()?;
            Ok(seq)
        })
        .await
    }

    async fn db_schema_op(&self, db_id: &str, seq: i64) -> Result<Option<SchemaOpRow>> {
        let id = db_id.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached("SELECT seq, op, before, after, by, at FROM db_schema_ops WHERE db_id = ?1 AND seq = ?2")?
                .query_row(params![id, seq], |r| {
                    let b: Option<String> = r.get(2)?;
                    let a: Option<String> = r.get(3)?;
                    Ok(SchemaOpRow {
                        seq: r.get(0)?,
                        op: r.get(1)?,
                        before: b.and_then(|x| serde_json::from_str(&x).ok()).unwrap_or_default(),
                        after: a.and_then(|x| serde_json::from_str(&x).ok()).unwrap_or_default(),
                        by: r.get(4)?,
                        at: r.get(5)?,
                    })
                })
                .optional()?)
        })
        .await
    }

    async fn user_prefs(&self, user_id: &str) -> Result<UserPrefs> {
        let id = user_id.to_string();
        self.read(move |c| {
            Ok(
                c.prepare_cached("SELECT avatar, locale, timezone FROM users WHERE id = ?1")?
                    .query_row(params![id], |r| {
                        Ok(UserPrefs {
                            avatar: r.get(0)?,
                            locale: r.get(1)?,
                            timezone: r.get(2)?,
                        })
                    })
                    .optional()?
                    .unwrap_or_default(),
            )
        })
        .await
    }

    async fn update_user(&self, user_id: &str, p: PrefsPatch) -> Result<()> {
        let id = user_id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            if let Some(n) = p.name {
                tx.execute("UPDATE users SET name = ?2 WHERE id = ?1", params![id, n])?;
            }
            if let Some(a) = p.avatar {
                tx.execute("UPDATE users SET avatar = ?2 WHERE id = ?1", params![id, a])?;
            }
            if let Some(l) = p.locale {
                tx.execute("UPDATE users SET locale = ?2 WHERE id = ?1", params![id, l])?;
            }
            if let Some(t) = p.timezone {
                tx.execute(
                    "UPDATE users SET timezone = ?2 WHERE id = ?1",
                    params![id, t],
                )?;
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }

    async fn password_hash(&self, user_id: &str) -> Result<Option<String>> {
        let id = user_id.to_string();
        self.read(move |c| {
            Ok(
                c.prepare_cached("SELECT password_hash FROM users WHERE id = ?1")?
                    .query_row(params![id], |r| r.get(0))
                    .optional()?
                    .flatten(),
            )
        })
        .await
    }

    async fn delete_user_sessions(&self, user_id: &str, keep: Option<&str>) -> Result<()> {
        let (id, keep) = (user_id.to_string(), keep.map(str::to_string));
        self.write(move |c| {
            c.execute(
                "DELETE FROM sessions WHERE user_id = ?1 AND (token_hash != ?2 OR ?2 IS NULL)",
                params![id, keep],
            )?;
            Ok(())
        })
        .await
    }

    async fn remove_member(&self, workspace_id: &str, user_id: &str) -> Result<bool> {
        let (w, u) = (workspace_id.to_string(), user_id.to_string());
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let n = tx.execute(
                "DELETE FROM members WHERE workspace_id = ?1 AND user_id = ?2",
                params![&w, &u],
            )?;
            drop_access_of(&mut tx, &w, &u)?;
            tx.commit()?;
            Ok(n > 0)
        })
        .await
    }

    async fn update_workspace(
        &self,
        id: &str,
        name: Option<String>,
        icon: Option<Option<String>>,
    ) -> Result<Workspace> {
        let id = id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            if let Some(n) = name {
                tx.execute(
                    "UPDATE workspaces SET name = ?2 WHERE id = ?1",
                    params![id, n],
                )?;
            }
            if let Some(i) = icon {
                tx.execute(
                    "UPDATE workspaces SET icon = ?2 WHERE id = ?1",
                    params![id, i],
                )?;
            }
            let w = tx
                .query_row(
                    "SELECT id, name, created_at, icon FROM workspaces WHERE id = ?1",
                    params![&id],
                    |r| {
                        Ok(Workspace {
                            id: r.get(0)?,
                            name: r.get(1)?,
                            created_at: r.get(2)?,
                            icon: r.get(3)?,
                        })
                    },
                )
                .optional()?
                .ok_or_else(|| Error::NotFound(format!("工作区 {id} 不存在")))?;
            tx.commit()?;
            Ok(w)
        })
        .await
    }

    async fn workspace(&self, id: &str) -> Result<Option<Workspace>> {
        let id = id.to_string();
        self.read(move |c| {
            Ok(c.query_row(
                "SELECT id, name, created_at, icon FROM workspaces WHERE id = ?1",
                params![&id],
                |r| {
                    Ok(Workspace {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        created_at: r.get(2)?,
                        icon: r.get(3)?,
                    })
                },
            )
            .optional()?)
        })
        .await
    }

    async fn create_invite(&self, inv: Invite) -> Result<()> {
        self.write(move |c| {
            c.execute(
                "INSERT INTO invites (token, workspace_id, role, created_by, created_at, expires_at, uses) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)",
                params![inv.token, inv.workspace_id, inv.role.as_str(), inv.created_by, inv.created_at, inv.expires_at],
            )?;
            Ok(())
        })
        .await
    }

    async fn invites(&self, workspace_id: &str) -> Result<Vec<Invite>> {
        let w = workspace_id.to_string();
        self.read(move |c| {
            let mut st = c.prepare_cached(&format!(
                "SELECT {INVITE_COLS} FROM invites WHERE workspace_id = ?1 AND revoked_at IS NULL ORDER BY created_at DESC"
            ))?;
            let rows = st.query_map(params![w], invite_row)?;
            Ok(rows)
        })
        .await
    }

    async fn invite(&self, token: &str) -> Result<Option<Invite>> {
        let t = token.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(&format!(
                "SELECT {INVITE_COLS} FROM invites WHERE token = ?1"
            ))?
            .query_row(params![t], invite_row)
            .optional()?)
        })
        .await
    }

    async fn revoke_invite(&self, token: &str) -> Result<bool> {
        let t = token.to_string();
        self.write(move |c| {
            Ok(c.execute(
                "UPDATE invites SET revoked_at = ?2 WHERE token = ?1 AND revoked_at IS NULL",
                params![t, ids::now_ms()],
            )? > 0)
        })
        .await
    }

    async fn use_invite(&self, token: &str) -> Result<()> {
        let t = token.to_string();
        self.write(move |c| {
            c.execute(
                "UPDATE invites SET uses = uses + 1 WHERE token = ?1",
                params![t],
            )?;
            Ok(())
        })
        .await
    }

    async fn share_for_page(&self, page_id: &str) -> Result<Option<Share>> {
        let id = page_id.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(&format!(
                "SELECT {SHARE_COLS} FROM shares WHERE page_id = ?1 AND revoked_at IS NULL"
            ))?
            .query_row(params![id], share_row)
            .optional()?)
        })
        .await
    }

    async fn put_share(
        &self,
        page_id: &str,
        include_children: bool,
        indexable: bool,
        by: &str,
    ) -> Result<Share> {
        let (id, by) = (page_id.to_string(), by.to_string());
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let n = tx.execute(
                "UPDATE shares SET include_children = ?2, indexable = ?3 WHERE page_id = ?1 AND revoked_at IS NULL",
                params![id, include_children, indexable],
            )?;
            if n == 0 {
                tx.execute(
                    "INSERT INTO shares (id, page_id, token, include_children, indexable, created_by, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![ids::new_id(), id, ids::new_token()[..32].to_string(), include_children, indexable, by, ids::now_ms()],
                )?;
            }
            let s = tx
                .prepare_cached(&format!("SELECT {SHARE_COLS} FROM shares WHERE page_id = ?1 AND revoked_at IS NULL"))?
                .query_row(params![&id], share_row)?;
            tx.commit()?;
            Ok(s)
        })
        .await
    }

    async fn revoke_share(&self, page_id: &str) -> Result<bool> {
        let id = page_id.to_string();
        self.write(move |c| {
            Ok(c.execute(
                "UPDATE shares SET revoked_at = ?2 WHERE page_id = ?1 AND revoked_at IS NULL",
                params![id, ids::now_ms()],
            )? > 0)
        })
        .await
    }

    async fn share_by_token(&self, token: &str) -> Result<Option<Share>> {
        let t = token.to_string();
        self.read(move |c| {
            Ok(
                c.prepare_cached(&format!("SELECT {SHARE_COLS} FROM shares WHERE token = ?1"))?
                    .query_row(params![t], share_row)
                    .optional()?,
            )
        })
        .await
    }

    async fn ancestors(&self, page_id: &str) -> Result<Vec<String>> {
        let id = page_id.to_string();
        self.read(move |c| {
            let mut v = ancestors(c, &id)?;
            v.retain(|x| *x != id);
            Ok(v)
        })
        .await
    }

    async fn page_uses_file(&self, page_id: &str, file_id: &str) -> Result<bool> {
        let (p, f) = (page_id.to_string(), file_id.to_string());
        self.read(move |c| {
            Ok(c.prepare_cached(
                "SELECT EXISTS (SELECT 1 FROM file_refs WHERE page_id = ?1 AND file_id = ?2)",
            )?
            .query_row(params![p, f], |r| r.get(0))?)
        })
        .await
    }

    async fn setting_or_init(&self, key: &str, init: &str) -> Result<String> {
        let (k, v) = (key.to_string(), init.to_string());
        self.write(move |c| {
            c.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?1, ?2)",
                params![k, v],
            )?;
            Ok(c.query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![k],
                |r| r.get(0),
            )?)
        })
        .await
    }

    async fn trash(&self, workspace_id: &str) -> Result<Vec<Page>> {
        let w = workspace_id.to_string();
        self.read(move |c| {
            let mut st = c.prepare_cached(&format!(
                "SELECT {PAGE_COLS} FROM pages p WHERE workspace_id = ?1 AND deleted_at IS NOT NULL {TRASH_ROOT}
                 ORDER BY deleted_at DESC, id"
            ))?;
            let rows = st.query_map(params![w], page_row)?;
            Ok(rows)
        })
        .await
    }

    async fn restore_page(&self, id: &str) -> Result<Vec<Page>> {
        let id = id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let root = get_page(&mut tx, &id)?
                .ok_or_else(|| Error::NotFound(format!("页面 {id} 不存在")))?;
            if root.deleted_at.is_none() {
                return Err(Error::BadRequest("这个页面不在回收站里".into()));
            }
            let parent_live = match &root.parent_id {
                Some(p) => get_page(&mut tx, p)?.is_some_and(|x| x.deleted_at.is_none()),
                None => true,
            };
            let now = ids::now_ms();
            if root.kind == "row" {
                let db = root.parent_id.clone().unwrap_or_default();
                if !parent_live {
                    return Err(Error::BadRequest(
                        "这一行所在的库也在回收站里，先恢复库".into(),
                    ));
                }
                if let Some(row) = tx
                    .query_row(
                        &format!("SELECT {ROW_COLS} FROM db_rows WHERE row_id = ?1"),
                        params![&id],
                        db_row_of,
                    )
                    .optional()?
                    && row.deleted_at.is_some()
                {
                    let seq = bump_seq(&mut tx, &db)?;
                    tx.execute(
                        "UPDATE db_rows SET deleted_at = NULL, seq = ?2 WHERE row_id = ?1",
                        params![id, seq],
                    )?;
                    log_op(
                        &mut tx,
                        &At {
                            db: &db,
                            seq,
                            by: "",
                            at: now,
                        },
                        &id,
                        "*",
                        &None,
                        &Some(serde_json::Value::Object(row.props)),
                    )?;
                }
            } else if !parent_live {
                // 上级不在了：放到最外层的最后
                let sib = siblings(&mut tx, &root.workspace_id, None, &id)?;
                let pos = tree::position_for(&sib, &Placement::Last)?;
                tx.execute(
                    "UPDATE pages SET parent_id = NULL, position = ?2 WHERE id = ?1",
                    params![id, pos],
                )?;
            }
            // 连同一起删的子孙
            let out = restore_subtree(&mut tx, &id)?;
            tx.commit()?;
            Ok(out)
        })
        .await
    }

    async fn purge_page(&self, id: &str) -> Result<(Vec<String>, Vec<String>)> {
        let id = id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let root = get_page(&mut tx, &id)?
                .ok_or_else(|| Error::NotFound(format!("页面 {id} 不存在")))?;
            if root.deleted_at.is_none() {
                return Err(Error::BadRequest("要先移到回收站才能彻底删除".into()));
            }
            // 只走回收站里的节点（库的行跟着库，M5 安全修复第三轮）：以前不看 deleted_at，挂在回收站里的节点下面、
            // 没在回收站里的页面也一起删掉
            let ids: Vec<String> = {
                let mut st = tx.prepare_cached(
                    "WITH RECURSIVE sub(id, depth) AS (
                        SELECT id, 0 FROM pages WHERE id = ?1
                        UNION ALL
                        SELECT p.id, sub.depth + 1 FROM pages p JOIN sub ON p.parent_id = sub.id
                        WHERE p.deleted_at IS NOT NULL OR p.kind = 'row'
                     ) SELECT id FROM sub ORDER BY depth DESC",
                )?;
                st.query_map(params![&id], |r| r.get(0))?
            };
            // 下面还挂着没在回收站里的页面：不删（调用方先挪走，见 Core::purge）
            for pid in &ids {
                let live: bool = tx.query_row(
                    "SELECT EXISTS (SELECT 1 FROM pages WHERE parent_id = ?1 AND deleted_at IS NULL AND kind != 'row')",
                    params![pid],
                    |r| r.get(0),
                )?;
                if live {
                    return Err(Error::Conflict(
                        "下面还有没在回收站里的页面，先把它们挪走".into(),
                    ));
                }
            }
            let mut files: Vec<String> = Vec::new();
            let mut art: Vec<String> = Vec::new();
            for pid in &ids {
                {
                    let mut st =
                        tx.prepare_cached("SELECT file_id FROM file_refs WHERE page_id = ?1")?;
                    files.extend(st.query_map(params![pid], |r| r.get::<String>(0))?);
                }
                let mut st =
                    tx.prepare_cached("SELECT hash FROM artifact_blobs WHERE page_id = ?1")?;
                art.extend(st.query_map(params![pid], |r| r.get::<String>(0))?);
            }
            for pid in &ids {
                tx.execute("DELETE FROM pages WHERE id = ?1", params![pid])?;
                // 归属节点没了：别处还在用的文件回到“没有归属”（只有上传者和管理员能读）
                tx.execute(
                    "UPDATE files SET home_id = NULL WHERE home_id = ?1",
                    params![pid],
                )?;
            }
            // 没有别的页面用的文件、没有别的文件和图片用的内容
            files.sort();
            files.dedup();
            let mut blobs = Vec::new();
            for f in files {
                let used: bool = tx.query_row(
                    "SELECT EXISTS (SELECT 1 FROM file_refs WHERE file_id = ?1)",
                    params![&f],
                    |r| r.get(0),
                )?;
                if used {
                    continue;
                }
                let Some(hash) = tx
                    .query_row("SELECT hash FROM files WHERE id = ?1", params![&f], |r| {
                        r.get::<String>(0)
                    })
                    .optional()?
                else {
                    continue;
                };
                tx.execute("DELETE FROM files WHERE id = ?1", params![&f])?;
                if !blob_in_use(&mut tx, &hash)? {
                    tx.execute("DELETE FROM blobs WHERE hash = ?1", params![&hash])?;
                    blobs.push(hash);
                }
            }
            // 作品版本用的内容（页面删了，artifact_blobs 里它的行已经跟着删了）
            art.sort();
            art.dedup();
            for hash in art {
                if !blobs.contains(&hash) && !blob_in_use(&mut tx, &hash)? {
                    tx.execute("DELETE FROM blobs WHERE hash = ?1", params![&hash])?;
                    blobs.push(hash);
                }
            }
            tx.commit()?;
            Ok((ids, blobs))
        })
        .await
    }

    async fn trash_before(&self, before: i64) -> Result<Vec<String>> {
        self.read(move |c| {
            let mut st = c.prepare_cached(&format!(
                "SELECT id FROM pages p WHERE deleted_at IS NOT NULL AND deleted_at < ?1 {TRASH_ROOT}"
            ))?;
            let rows = st.query_map(params![before], |r| r.get(0))?;
            Ok(rows)
        })
        .await
    }

    async fn set_deleted_by(&self, ids: Vec<String>, by: &str) -> Result<()> {
        let by = by.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            for id in ids {
                tx.prepare_cached("UPDATE pages SET deleted_by = ?2 WHERE id = ?1")?
                    .execute(params![id, by])?;
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }

    async fn deleted_by(&self, id: &str) -> Result<Option<String>> {
        let id = id.to_string();
        self.read(move |c| {
            Ok(
                c.prepare_cached("SELECT deleted_by FROM pages WHERE id = ?1")?
                    .query_row(params![id], |r| r.get(0))
                    .optional()?
                    .flatten(),
            )
        })
        .await
    }

    async fn add_file_refs(&self, page_id: &str, files: Vec<String>) -> Result<()> {
        let id = page_id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            for f in files {
                tx.prepare_cached("INSERT OR IGNORE INTO file_refs (page_id, file_id) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM pages WHERE id = ?1)")?
                    .execute(params![id, f])?;
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }

    async fn add_version(&self, page_id: &str, v: NewVersion) -> Result<i64> {
        let id = page_id.to_string();
        self.write(move |c| {
            let authors = serde_json::to_string(&v.authors).unwrap_or_else(|_| "[]".into());
            let vid: i64 = c
                .prepare_cached(
                    "INSERT INTO doc_versions (page_id, state, label, created_by, created_at, kind, authors, state_vector)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING id",
                )?
                .query_row(
                    params![id, v.snapshot, v.label, v.created_by, ids::now_ms(), v.kind, authors, v.state_vector],
                    |r| r.get(0),
                )?;
            Ok(vid)
        })
        .await
    }

    async fn versions(
        &self,
        page_id: &str,
        limit: usize,
        before: Option<i64>,
    ) -> Result<Vec<VersionMeta>> {
        let id = page_id.to_string();
        self.read(move |c| {
            let mut st = c.prepare_cached(
                "SELECT id, page_id, kind, label, authors, created_by, created_at FROM doc_versions
                 WHERE page_id = ?1 AND (id < ?3 OR ?3 IS NULL) ORDER BY id DESC LIMIT ?2",
            )?;
            let rows = st.query_map(params![id, limit as i64, before], version_meta)?;
            Ok(rows)
        })
        .await
    }

    async fn version(&self, page_id: &str, vid: i64) -> Result<Option<(VersionMeta, Vec<u8>)>> {
        let id = page_id.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(
                "SELECT id, page_id, kind, label, authors, created_by, created_at, state FROM doc_versions
                 WHERE page_id = ?1 AND id = ?2",
            )?
            .query_row(params![id, vid], |r| Ok((version_meta(r)?, r.get(7)?)))
            .optional()?)
        })
        .await
    }

    async fn db_ops(
        &self,
        db_id: &str,
        row: Option<&str>,
        prop: Option<&str>,
        limit: usize,
        before_seq: Option<i64>,
    ) -> Result<Vec<DbOpRow>> {
        let (id, row, prop) = (
            db_id.to_string(),
            row.map(str::to_string),
            prop.map(str::to_string),
        );
        self.read(move |c| {
            let mut st = c.prepare_cached(
                "SELECT seq, row_id, prop, old, new, by, at FROM db_ops
                 WHERE db_id = ?1 AND (row_id = ?2 OR ?2 IS NULL) AND (prop = ?3 OR ?3 IS NULL) AND (seq < ?5 OR ?5 IS NULL)
                 ORDER BY id DESC LIMIT ?4",
            )?;
            let rows = st.query_map(params![id, row, prop, limit as i64, before_seq], |r| {
                let old: Option<String> = r.get(3)?;
                let new: Option<String> = r.get(4)?;
                Ok(DbOpRow {
                    seq: r.get(0)?,
                    row_id: r.get(1)?,
                    prop: r.get(2)?,
                    old: old.and_then(|x| serde_json::from_str(&x).ok()),
                    new: new.and_then(|x| serde_json::from_str(&x).ok()),
                    by: r.get(5)?,
                    at: r.get(6)?,
                })
            })?;
            Ok(rows)
        })
        .await
    }

    async fn db_schema_ops(
        &self,
        db_id: &str,
        limit: usize,
        before_seq: Option<i64>,
    ) -> Result<Vec<SchemaOpRow>> {
        let id = db_id.to_string();
        self.read(move |c| {
            let mut st = c.prepare_cached(
                "SELECT seq, op, before, after, by, at FROM db_schema_ops WHERE db_id = ?1 AND (seq < ?3 OR ?3 IS NULL)
                 ORDER BY seq DESC LIMIT ?2",
            )?;
            let rows = st.query_map(params![id, limit as i64, before_seq], |r| {
                let b: Option<String> = r.get(2)?;
                let a: Option<String> = r.get(3)?;
                Ok(SchemaOpRow {
                    seq: r.get(0)?,
                    op: r.get(1)?,
                    before: b.and_then(|x| serde_json::from_str(&x).ok()).unwrap_or_default(),
                    after: a.and_then(|x| serde_json::from_str(&x).ok()).unwrap_or_default(),
                    by: r.get(4)?,
                    at: r.get(5)?,
                })
            })?;
            Ok(rows)
        })
        .await
    }

    async fn undo_db_ops(
        &self,
        db_id: &str,
        seq: i64,
        title_key: &str,
        by: &str,
    ) -> Result<DbUndo> {
        let (id, tk, by) = (db_id.to_string(), title_key.to_string(), by.to_string());
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let ops: Vec<(String, String, Option<String>, Option<String>)> = tx
                .prepare_cached("SELECT row_id, prop, old, new FROM db_ops WHERE db_id = ?1 AND seq = ?2 ORDER BY id DESC")?
                .query_map(params![id, seq], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
            if ops.is_empty() {
                return Err(Error::NotFound(format!("第 {seq} 次没有格子改动")));
            }
            let new_seq = bump_seq(&mut tx, &id)?;
            let now = ids::now_ms();
            let at = At { db: &id, seq: new_seq, by: &by, at: now };
            let parse = |x: &Option<String>| x.as_ref().and_then(|v| serde_json::from_str::<serde_json::Value>(v).ok());
            let mut titles = Vec::new();
            let mut back = Vec::new();
            let mut gone = Vec::new();
            for (rid, prop, old, new) in ops {
                let (old, new) = (parse(&old), parse(&new));
                let Some(mut row) = tx
                    .prepare_cached(&format!("SELECT {ROW_COLS} FROM db_rows WHERE row_id = ?1 AND db_id = ?2"))?
                    .query_row(params![rid, id], db_row_of)
                    .optional()?
                else {
                    continue;
                };
                match prop.as_str() {
                    // 新建的行：删掉，连同它下面的页面（和删行一样，M5 安全修复第三轮）
                    "*" if old.is_none() => {
                        if row.deleted_at.is_none() {
                            tx.execute("UPDATE db_rows SET deleted_at = ?2, seq = ?3 WHERE row_id = ?1", params![rid, now, new_seq])?;
                            gone.extend(trash_subtree(&mut tx, &rid, now)?);
                            log_op(&mut tx, &at, &rid, "*", &Some(serde_json::Value::Object(row.props)), &None)?;
                        }
                    }
                    // 删掉的行：放回，连同跟它一起进回收站的页面（和从回收站放回一样）
                    "*" => {
                        if row.deleted_at.is_some() {
                            tx.execute("UPDATE db_rows SET deleted_at = NULL, seq = ?2 WHERE row_id = ?1", params![rid, new_seq])?;
                            back.extend(restore_subtree(&mut tx, &rid)?);
                            log_op(&mut tx, &at, &rid, "*", &None, &Some(serde_json::Value::Object(row.props)))?;
                        }
                    }
                    "@position" => {
                        let cur = Some(serde_json::Value::String(row.position.clone()));
                        if cur == new
                            && let Some(p) = old.as_ref().and_then(|v| v.as_str())
                        {
                            tx.execute("UPDATE db_rows SET position = ?2, seq = ?3 WHERE row_id = ?1", params![rid, p, new_seq])?;
                            tx.execute("UPDATE pages SET position = ?2 WHERE id = ?1", params![rid, p])?;
                            log_op(&mut tx, &at, &rid, "@position", &cur, &old)?;
                        }
                    }
                    k => {
                        let cur = row.props.get(k).cloned();
                        // 之后又被人改过的不动
                        if cur != new || row.deleted_at.is_some() {
                            continue;
                        }
                        match &old {
                            Some(v) => row.props.insert(k.to_string(), v.clone()),
                            None => row.props.remove(k),
                        };
                        if k == tk {
                            let t = old.as_ref().and_then(|v| v.as_str()).unwrap_or("").to_string();
                            tx.execute("UPDATE pages SET title = ?2, updated_at = ?3 WHERE id = ?1", params![rid, t, now])?;
                            titles.push((rid.clone(), t));
                        }
                        tx.prepare_cached("UPDATE db_rows SET props = ?2, seq = ?3, updated_at = ?4, updated_by = ?5 WHERE row_id = ?1")?
                            .execute(params![rid, serde_json::Value::Object(row.props).to_string(), new_seq, now, by])?;
                        log_op(&mut tx, &at, &rid, k, &cur, &old)?;
                    }
                }
            }
            tx.commit()?;
            Ok(DbUndo {
                seq: new_seq,
                titles,
                back,
                gone,
            })
        })
        .await
    }

    async fn set_db_views(&self, db_id: &str, views: serde_json::Value) -> Result<()> {
        let id = db_id.to_string();
        self.write(move |c| {
            let n = c.execute(
                "UPDATE databases SET views = ?2 WHERE db_id = ?1",
                params![id, views.to_string()],
            )?;
            if n == 0 {
                return Err(Error::NotFound(format!("数据库 {id} 不存在")));
            }
            Ok(())
        })
        .await
    }

    async fn unfurl(&self, url_key: &str) -> Result<Option<UnfurlRow>> {
        let k = url_key.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(
                "SELECT url_key, data, status, fetched_at, expires_at, error, failures FROM unfurls WHERE url_key = ?1",
            )?
            .query_row(params![k], |r| {
                let data: Option<String> = r.get(1)?;
                Ok(UnfurlRow {
                    url_key: r.get(0)?,
                    data: data.and_then(|d| serde_json::from_str(&d).ok()),
                    ok: r.get::<String>(2)? == "ok",
                    fetched_at: r.get(3)?,
                    expires_at: r.get(4)?,
                    error: r.get(5)?,
                    failures: r.get(6)?,
                })
            })
            .optional()?)
        })
        .await
    }

    async fn put_unfurl(&self, row: UnfurlRow) -> Result<()> {
        self.write(move |c| {
            c.prepare_cached(
                "INSERT INTO unfurls (url_key, data, status, fetched_at, expires_at, error, failures)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT (url_key) DO UPDATE SET
                    data = coalesce(excluded.data, unfurls.data), status = excluded.status,
                    fetched_at = excluded.fetched_at, expires_at = excluded.expires_at,
                    error = excluded.error, failures = excluded.failures",
            )?
            .execute(params![
                row.url_key,
                row.data.map(|d| d.to_string()),
                if row.ok { "ok" } else { "error" },
                row.fetched_at,
                row.expires_at,
                row.error,
                row.failures
            ])?;
            Ok(())
        })
        .await
    }

    async fn put_blob(&self, b: BlobInfo) -> Result<()> {
        self.write(move |c| {
            c.prepare_cached(
                "INSERT OR IGNORE INTO blobs (hash, size, mime, width, height, blurhash, duration_ms, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )?
            .execute(params![b.hash, b.size, b.mime, b.width, b.height, b.blurhash, b.duration_ms, ids::now_ms()])?;
            Ok(())
        })
        .await
    }

    async fn blob(&self, hash: &str) -> Result<Option<BlobInfo>> {
        let h = hash.to_string();
        self.read(move |c| {
            Ok(
                c.prepare_cached(&format!("SELECT {BLOB_COLS} FROM blobs WHERE hash = ?1"))?
                    .query_row(params![h], |r| blob_row(r, 0))
                    .optional()?,
            )
        })
        .await
    }

    async fn blob_unused(&self, hash: &str) -> Result<bool> {
        let h = hash.to_string();
        self.read(move |c| {
            let listed: bool = c.query_row(
                "SELECT EXISTS (SELECT 1 FROM blobs WHERE hash = ?1)",
                params![&h],
                |r| r.get(0),
            )?;
            Ok(!listed && !blob_in_use(c, &h)?)
        })
        .await
    }

    async fn create_file(&self, f: FileRow) -> Result<()> {
        self.write(move |c| {
            c.execute(
                "INSERT INTO files (id, workspace_id, hash, name, created_by, created_at, home_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![f.id, f.workspace_id, f.blob.hash, f.name, f.created_by, f.created_at, f.home_id],
            )?;
            Ok(())
        })
        .await
    }

    async fn file(&self, id: &str) -> Result<Option<FileRow>> {
        let id = id.to_string();
        self.read(move |c| {
            Ok(
                c.prepare_cached(&format!("{} WHERE f.id = ?1", file_select()))?
                    .query_row(params![id], file_row)
                    .optional()?,
            )
        })
        .await
    }

    async fn file_copy_in(&self, home: &str, hash: &str, name: &str) -> Result<Option<FileRow>> {
        let (home, hash, name) = (home.to_string(), hash.to_string(), name.to_string());
        self.read(move |c| {
            Ok(c.prepare_cached(&format!(
                "{} WHERE f.home_id = ?1 AND f.hash = ?2 AND f.name = ?3 ORDER BY f.created_at, f.id LIMIT 1",
                file_select()
            ))?
            .query_row(params![home, hash, name], file_row)
            .optional()?)
        })
        .await
    }

    async fn put_media(&self, hash: &str, source_url: &str) -> Result<()> {
        let (h, u) = (hash.to_string(), source_url.to_string());
        self.write(move |c| {
            c.execute(
                "INSERT OR IGNORE INTO media (hash, source_url, created_at) VALUES (?1, ?2, ?3)",
                params![h, u, ids::now_ms()],
            )?;
            Ok(())
        })
        .await
    }

    async fn media_by_source(&self, source_url: &str) -> Result<Option<BlobInfo>> {
        let u = source_url.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(&format!(
                "SELECT {} FROM media m JOIN blobs b ON b.hash = m.hash WHERE m.source_url = ?1 LIMIT 1",
                BLOB_COLS.split(", ").map(|x| format!("b.{x}")).collect::<Vec<_>>().join(", ")
            ))?
            .query_row(params![u], |r| blob_row(r, 0))
            .optional()?)
        })
        .await
    }

    async fn is_media(&self, hash: &str) -> Result<bool> {
        let h = hash.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached("SELECT 1 FROM media WHERE hash = ?1")?
                .query_row(params![h], |_| Ok(()))
                .optional()?
                .is_some())
        })
        .await
    }

    async fn purge_notifications(&self, before: i64) -> Result<u64> {
        self.write(move |c| {
            let a = c.execute(
                "DELETE FROM agent_notifications WHERE created_at < ?1",
                params![before],
            )?;
            let b = c.execute(
                "DELETE FROM user_notifications WHERE created_at < ?1",
                params![before],
            )?;
            Ok((a + b) as u64)
        })
        .await
    }

    async fn create_artifact(
        &self,
        page: NewPage,
        v: NewArtifactVersion,
    ) -> Result<(Page, ArtifactRow, ArtifactVersion)> {
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let page = insert_page(&mut tx, page, None)?;
            let caps = v.capabilities.clone().unwrap_or_else(|| "{}".into());
            let (type_id, type_major) = match v.set_type.clone() {
                Some((t, m)) => (Some(t), Some(m)),
                None => (None, None),
            };
            tx.prepare_cached(
                "INSERT INTO artifacts (page_id, type_id, type_major, live_version, capabilities) VALUES (?1, ?2, ?3, 1, ?4)",
            )?
            .execute(params![&page.id, type_id, type_major, caps])?;
            let ver = insert_artifact_version(&mut tx, &page.id, 1, v)?;
            let row = get_artifact(&mut tx, &page.id)?
                .ok_or_else(|| Error::Internal("刚建的作品不见了".into()))?;
            tx.commit()?;
            Ok((page, row, ver))
        })
        .await
    }

    async fn artifact(&self, page_id: &str) -> Result<Option<ArtifactRow>> {
        let id = page_id.to_string();
        self.read(move |c| get_artifact(c, &id)).await
    }

    async fn artifact_list(
        &self,
        workspace_id: &str,
        q: ArtifactScan,
    ) -> Result<Vec<(Page, ArtifactRow)>> {
        let ws = workspace_id.to_string();
        self.read(move |c| {
            // 条件是代码里拼的，值都走参数
            let cols: Vec<String> = PAGE_COLS.split(", ").map(|c| format!("p.{c}")).collect();
            let mut sql = format!(
                "SELECT {}, a.type_id, a.live_version, a.capabilities, a.type_major
                 FROM pages p JOIN artifacts a ON a.page_id = p.id
                 WHERE p.workspace_id = ?1 AND p.deleted_at IS NULL AND p.kind = 'artifact'",
                cols.join(", ")
            );
            let like = q.q.as_deref().map(|t| {
                let mut s = String::from("%");
                for ch in t.to_lowercase().chars() {
                    if matches!(ch, '\\' | '%' | '_') {
                        s.push('\\');
                    }
                    s.push(ch);
                }
                s.push('%');
                s
            });
            let mut vals: Vec<Value> = vec![Value::Text(&ws)];
            match q.type_id.as_deref() {
                None => {}
                Some("") => sql.push_str(" AND a.type_id IS NULL"),
                Some(t) => {
                    vals.push(Value::Text(t));
                    sql.push_str(&format!(" AND a.type_id = ?{}", vals.len()));
                }
            }
            if let Some(l) = &like {
                vals.push(Value::Text(l));
                sql.push_str(&format!(
                    " AND lower(p.title) LIKE ?{} ESCAPE '\\'",
                    vals.len()
                ));
            }
            if let Some((at, id)) = &q.after {
                vals.push(Value::Int(*at));
                vals.push(Value::Text(id));
                let (n, m) = (vals.len() - 1, vals.len());
                sql.push_str(&format!(
                    " AND (p.updated_at < ?{n} OR (p.updated_at = ?{n} AND p.id < ?{m}))"
                ));
            }
            vals.push(Value::Int(q.limit));
            sql.push_str(&format!(
                " ORDER BY p.updated_at DESC, p.id DESC LIMIT ?{}",
                vals.len()
            ));
            Ok(c.prepare_cached(&sql)?.query_map(&vals, |r| {
                let page = page_row(r)?;
                let caps: String = r.get(13)?;
                let row = ArtifactRow {
                    page_id: page.id.clone(),
                    type_id: r.get(11)?,
                    type_major: r.get(14)?,
                    live_version: r.get(12)?,
                    capabilities: serde_json::from_str(&caps)
                        .unwrap_or_else(|_| serde_json::json!({})),
                };
                Ok((page, row))
            })?)
        })
        .await
    }

    async fn add_artifact_version(
        &self,
        page_id: &str,
        base: Option<i64>,
        v: NewArtifactVersion,
    ) -> Result<(ArtifactRow, ArtifactVersion)> {
        let id = page_id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            live_page(&mut tx, &id)?;
            let row = get_artifact(&mut tx, &id)?
                .ok_or_else(|| Error::NotFound(format!("作品 {id} 不存在")))?;
            if let Some(b) = base
                && b != row.live_version
            {
                return Err(version_conflict(b, row.live_version));
            }
            let seq: i64 = tx.query_row(
                "SELECT COALESCE(MAX(seq), 0) + 1 FROM artifact_versions WHERE page_id = ?1",
                params![&id],
                |r| r.get(0),
            )?;
            let caps = v.capabilities.clone();
            if let Some((t, m)) = v.set_type.clone() {
                tx.execute(
                    "UPDATE artifacts SET type_id = ?2, type_major = ?3 WHERE page_id = ?1",
                    params![&id, t, m],
                )?;
            }
            let ver = insert_artifact_version(&mut tx, &id, seq, v)?;
            match caps {
                Some(caps) => tx.execute(
                    "UPDATE artifacts SET live_version = ?2, capabilities = ?3 WHERE page_id = ?1",
                    params![&id, seq, caps],
                )?,
                None => tx.execute(
                    "UPDATE artifacts SET live_version = ?2 WHERE page_id = ?1",
                    params![&id, seq],
                )?,
            };
            tx.execute(
                "UPDATE pages SET updated_at = ?2 WHERE id = ?1",
                params![&id, ver.created_at],
            )?;
            let row = get_artifact(&mut tx, &id)?
                .ok_or_else(|| Error::NotFound(format!("作品 {id} 不存在")))?;
            tx.commit()?;
            Ok((row, ver))
        })
        .await
    }

    async fn artifact_versions(&self, page_id: &str) -> Result<Vec<ArtifactVersion>> {
        let id = page_id.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(&format!(
                "SELECT {ART_VERSION_COLS} FROM artifact_versions WHERE page_id = ?1 ORDER BY seq DESC"
            ))?
            .query_map(params![id], artifact_version_row)?)
        })
        .await
    }

    async fn artifact_version(&self, page_id: &str, seq: i64) -> Result<Option<ArtifactVersion>> {
        let id = page_id.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(&format!(
                "SELECT {ART_VERSION_COLS} FROM artifact_versions WHERE page_id = ?1 AND seq = ?2"
            ))?
            .query_row(params![id, seq], artifact_version_row)
            .optional()?)
        })
        .await
    }

    async fn set_artifact_capabilities(&self, page_id: &str, caps: &str) -> Result<ArtifactRow> {
        let (id, caps) = (page_id.to_string(), caps.to_string());
        self.write(move |c| {
            let mut tx = c.transaction()?;
            live_page(&mut tx, &id)?;
            let n = tx.execute(
                "UPDATE artifacts SET capabilities = ?2 WHERE page_id = ?1",
                params![&id, caps],
            )?;
            if n == 0 {
                return Err(Error::NotFound(format!("作品 {id} 不存在")));
            }
            tx.execute(
                "UPDATE pages SET updated_at = ?2 WHERE id = ?1",
                params![&id, ids::now_ms()],
            )?;
            let row = get_artifact(&mut tx, &id)?
                .ok_or_else(|| Error::NotFound(format!("作品 {id} 不存在")))?;
            tx.commit()?;
            Ok(row)
        })
        .await
    }

    async fn state_get(&self, page_id: &str, key: &str) -> Result<Option<StateRow>> {
        let (id, key) = (page_id.to_string(), key.to_string());
        self.read(move |c| get_state(c, &id, &key)).await
    }

    async fn state_list(&self, page_id: &str, prefix: &str) -> Result<Vec<StateRow>> {
        let (id, prefix) = (page_id.to_string(), prefix.to_string());
        self.read(move |c| {
            if prefix.is_empty() {
                return Ok(c
                    .prepare_cached(&format!(
                        "SELECT {STATE_COLS} FROM artifact_state WHERE page_id = ?1 ORDER BY key"
                    ))?
                    .query_map(params![id], state_row)?);
            }
            // 按字符数截前缀比较（SQLite、Postgres 的 substr 都按字符）
            let n = prefix.chars().count() as i64;
            Ok(c.prepare_cached(&format!(
                "SELECT {STATE_COLS} FROM artifact_state WHERE page_id = ?1 AND substr(key, 1, ?3) = ?2 ORDER BY key"
            ))?
            .query_map(params![id, prefix, n], state_row)?)
        })
        .await
    }

    async fn state_put(&self, page_id: &str, w: StateWrite) -> Result<StateOutcome> {
        let id = page_id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let (keys, bytes): (i64, i64) = tx
                .query_row(
                    "SELECT state_keys, state_bytes FROM artifacts WHERE page_id = ?1",
                    params![&id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?
                .ok_or_else(|| Error::NotFound(format!("作品 {id} 不存在")))?;
            let cur = get_state(&mut tx, &id, &w.key)?;
            if let Some(s) = not_owner(&cur, w.owner.as_deref()) {
                return Ok(StateOutcome::NotOwner(s));
            }
            if let Some(want) = w.if_rev
                && want != cur.as_ref().map_or(0, |s| s.rev)
            {
                return Ok(StateOutcome::Conflict(cur));
            }
            let size = w.value.len() as i64;
            let old = cur.as_ref().map_or(0, |s| s.value.len() as i64);
            let (keys2, bytes2) = (keys + i64::from(cur.is_none()), bytes - old + size);
            if keys2 > w.max_keys && cur.is_none() {
                return Err(Error::coded(
                    413,
                    "too_large",
                    format!("共享状态最多 {} 个键", w.max_keys),
                    serde_json::Value::Null,
                ));
            }
            if bytes2 > w.max_bytes && size > old {
                return Err(Error::coded(
                    413,
                    "too_large",
                    format!("共享状态合计不能超过 {} 字节", w.max_bytes),
                    serde_json::Value::Null,
                ));
            }
            let rev = cur.as_ref().map_or(1, |s| s.rev + 1);
            let now = ids::now_ms();
            // 改已有的键：建的人不变；新建：写的人就是建的人
            let created_by = match &cur {
                Some(s) => s.created_by.clone(),
                None => w.by.clone(),
            };
            if cur.is_some() {
                tx.prepare_cached(
                    "UPDATE artifact_state SET size = ?3, value = ?4, rev = ?5, updated_by = ?6, updated_at = ?7
                     WHERE page_id = ?1 AND key = ?2",
                )?
                .execute(params![&id, &w.key, size, &w.value, rev, &w.by, now])?;
            } else {
                tx.prepare_cached(
                    "INSERT INTO artifact_state (page_id, key, size, value, rev, created_by, updated_by, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                )?
                .execute(params![
                    &id,
                    &w.key,
                    size,
                    &w.value,
                    rev,
                    &created_by,
                    &w.by,
                    now
                ])?;
            }
            tx.prepare_cached(
                "UPDATE artifacts SET state_keys = ?2, state_bytes = ?3 WHERE page_id = ?1",
            )?
            .execute(params![&id, keys2, bytes2])?;
            tx.commit()?;
            Ok(StateOutcome::Done(Some(StateRow {
                key: w.key,
                value: w.value,
                rev,
                created_by,
                updated_by: w.by,
                updated_at: now,
            })))
        })
        .await
    }

    async fn state_delete(
        &self,
        page_id: &str,
        key: &str,
        if_rev: Option<i64>,
        owner: Option<&str>,
    ) -> Result<StateOutcome> {
        let (id, key) = (page_id.to_string(), key.to_string());
        let owner = owner.map(str::to_string);
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let cur = get_state(&mut tx, &id, &key)?;
            if let Some(s) = not_owner(&cur, owner.as_deref()) {
                return Ok(StateOutcome::NotOwner(s));
            }
            if let Some(want) = if_rev
                && want != cur.as_ref().map_or(0, |s| s.rev)
            {
                return Ok(StateOutcome::Conflict(cur));
            }
            if let Some(s) = &cur {
                tx.execute(
                    "DELETE FROM artifact_state WHERE page_id = ?1 AND key = ?2",
                    params![&id, &key],
                )?;
                tx.execute(
                    "UPDATE artifacts SET state_keys = state_keys - 1, state_bytes = state_bytes - ?2 WHERE page_id = ?1",
                    params![&id, s.value.len() as i64],
                )?;
            }
            tx.commit()?;
            Ok(StateOutcome::Done(cur))
        })
        .await
    }

    async fn put_type(&self, t: TypeRow, blobs: Vec<BlobInfo>) -> Result<()> {
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let exists: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM artifact_types WHERE workspace_id = ?1 AND id = ?2 AND version = ?3)",
                params![&t.workspace_id, &t.id, &t.version],
                |r| r.get(0),
            )?;
            if exists {
                return Err(Error::coded(
                    409,
                    "type_exists",
                    format!("类型 {} 的 {} 版已经装过了", t.id, t.version),
                    serde_json::json!({ "id": t.id, "version": t.version }),
                ));
            }
            let now = ids::now_ms();
            for b in &blobs {
                tx.prepare_cached(
                    "INSERT OR IGNORE INTO blobs (hash, size, mime, width, height, blurhash, duration_ms, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                )?
                .execute(params![b.hash, b.size, b.mime, b.width, b.height, b.blurhash, b.duration_ms, now])?;
            }
            let meta = t.meta.to_string();
            let files =
                serde_json::to_string(&t.files).map_err(|e| Error::Internal(e.to_string()))?;
            tx.prepare_cached(&format!(
                "INSERT INTO artifact_types ({TYPE_COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)"
            ))?
            .execute(params![
                &t.workspace_id,
                &t.id,
                &t.version,
                t.major,
                meta,
                files,
                t.created_by,
                t.created_at
            ])
            .map_err(sql_err)?;
            for f in &t.files {
                tx.prepare_cached(
                    "INSERT OR IGNORE INTO type_blobs (workspace_id, type_id, version, hash) VALUES (?1, ?2, ?3, ?4)",
                )?
                .execute(params![&t.workspace_id, &t.id, &t.version, f.hash])?;
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }

    async fn types(&self, workspace_id: &str) -> Result<Vec<TypeRow>> {
        let ws = workspace_id.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(&format!(
                "SELECT {TYPE_COLS} FROM artifact_types WHERE workspace_id = ?1 ORDER BY id, created_at, version"
            ))?
            .query_map(params![ws], type_row)?)
        })
        .await
    }

    async fn type_versions(&self, workspace_id: &str, id: &str) -> Result<Vec<TypeRow>> {
        let (ws, id) = (workspace_id.to_string(), id.to_string());
        self.read(move |c| {
            Ok(c.prepare_cached(&format!(
                "SELECT {TYPE_COLS} FROM artifact_types WHERE workspace_id = ?1 AND id = ?2 ORDER BY created_at, version"
            ))?
            .query_map(params![ws, id], type_row)?)
        })
        .await
    }

    async fn delete_types(
        &self,
        workspace_id: &str,
        id: &str,
        version: Option<&str>,
    ) -> Result<TypeDelete> {
        let (ws, id, version) = (
            workspace_id.to_string(),
            id.to_string(),
            version.map(str::to_string),
        );
        self.write(move |c| {
            let mut tx = c.transaction()?;
            // (版本, 大版本号)
            let all: Vec<(String, i64)> = tx
                .prepare_cached(
                    "SELECT version, major FROM artifact_types WHERE workspace_id = ?1 AND id = ?2",
                )?
                .query_map(params![&ws, &id], |r| Ok((r.get(0)?, r.get(1)?)))?;
            let gone: Vec<(String, i64)> = all
                .iter()
                .filter(|(v, _)| version.as_deref().is_none_or(|x| x == v))
                .cloned()
                .collect();
            if gone.is_empty() {
                return Ok(TypeDelete::NotFound);
            }
            // 卸完不剩别的版本的大版本：还有作品在用就整次不卸
            let mut majors: Vec<i64> = gone.iter().map(|(_, m)| *m).collect();
            majors.sort_unstable();
            majors.dedup();
            let mut in_use = 0i64;
            for m in majors {
                let left = all
                    .iter()
                    .any(|(v, x)| *x == m && !gone.iter().any(|(g, _)| g == v));
                if left {
                    continue;
                }
                let n: i64 = tx.query_row(
                    "SELECT COUNT(*) FROM artifacts a JOIN pages p ON p.id = a.page_id
                     WHERE p.workspace_id = ?1 AND p.deleted_at IS NULL AND a.type_id = ?2 AND a.type_major = ?3",
                    params![&ws, &id, m],
                    |r| r.get(0),
                )?;
                in_use += n;
            }
            if in_use > 0 {
                return Ok(TypeDelete::InUse(in_use));
            }
            let mut hashes: Vec<String> = Vec::new();
            for (v, _) in &gone {
                hashes.extend(
                    tx.prepare_cached(
                        "SELECT hash FROM type_blobs WHERE workspace_id = ?1 AND type_id = ?2 AND version = ?3",
                    )?
                    .query_map(params![&ws, &id, v], |r| r.get::<String>(0))?,
                );
                tx.execute(
                    "DELETE FROM artifact_types WHERE workspace_id = ?1 AND id = ?2 AND version = ?3",
                    params![&ws, &id, v],
                )?;
            }
            hashes.sort();
            hashes.dedup();
            let mut blobs = Vec::new();
            for h in hashes {
                if !blob_in_use(&mut tx, &h)? {
                    tx.execute("DELETE FROM blobs WHERE hash = ?1", params![&h])?;
                    blobs.push(h);
                }
            }
            tx.commit()?;
            Ok(TypeDelete::Done {
                versions: gone.into_iter().map(|(v, _)| v).collect(),
                blobs,
            })
        })
        .await
    }

    async fn share(&self, id: &str) -> Result<Option<Share>> {
        let id = id.to_string();
        self.read(move |c| {
            Ok(
                c.prepare_cached(&format!("SELECT {SHARE_COLS} FROM shares WHERE id = ?1"))?
                    .query_row(params![id], share_row)
                    .optional()?,
            )
        })
        .await
    }

    async fn artifact_record(
        &self,
        page_id: &str,
        collection: &str,
        id: &str,
    ) -> Result<Option<RecordRow>> {
        let (p, c, i) = (page_id.to_string(), collection.to_string(), id.to_string());
        self.read(move |conn| get_record(conn, &p, &c, &i)).await
    }

    async fn artifact_records(&self, page_id: &str, q: RecordScan) -> Result<Vec<RecordRow>> {
        let id = page_id.to_string();
        self.read(move |c| {
            // 列名和方向是代码里定的，不是调用方给的字符串
            let t = if q.by_updated {
                "updated_at"
            } else {
                "created_at"
            };
            let (cmp, dir) = if q.desc { ("<", "DESC") } else { (">", "ASC") };
            let sql = format!(
                "SELECT {RECORD_COLS} FROM artifact_rows
                 WHERE page_id = ?1 AND collection = ?2 AND (CAST(?3 AS TEXT) IS NULL OR created_by = ?3)
                   AND (CAST(?4 AS BIGINT) IS NULL OR {t} {cmp} ?4 OR ({t} = ?4 AND id {cmp} ?5))
                 ORDER BY {t} {dir}, id {dir} LIMIT ?6"
            );
            let (at, after_id) = match &q.after {
                Some((t, i)) => (Some(*t), i.clone()),
                None => (None, String::new()),
            };
            Ok(c.prepare_cached(&sql)?.query_map(
                params![id, q.collection, q.by, at, after_id, q.limit],
                record_row,
            )?)
        })
        .await
    }

    async fn put_artifact_record(&self, page_id: &str, w: RecordWrite) -> Result<RecordOutcome> {
        let id = page_id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let (rows, bytes): (i64, i64) = tx
                .query_row(
                    "SELECT db_rows, db_bytes FROM artifacts WHERE page_id = ?1",
                    params![&id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?
                .ok_or_else(|| Error::NotFound(format!("作品 {id} 不存在")))?;
            let cur = get_record(&mut tx, &id, &w.collection, &w.id)?;
            if let Some(want) = w.if_rev
                && want != cur.as_ref().map_or(0, |r| r.rev)
            {
                return Ok(RecordOutcome::Conflict(cur));
            }
            let lim = w.limits;
            let limit_reached =
                |msg: String| Error::coded(409, "limit_reached", msg, serde_json::Value::Null);
            if cur.is_none() {
                if rows + 1 > lim.max_rows {
                    return Err(limit_reached(format!(
                        "作品的数据最多 {} 行",
                        lim.max_rows
                    )));
                }
                // 新集合：数一下已经有几个（只在集合的第一行时数）
                let exists: bool = tx.query_row(
                    "SELECT EXISTS (SELECT 1 FROM artifact_rows WHERE page_id = ?1 AND collection = ?2)",
                    params![&id, &w.collection],
                    |r| r.get(0),
                )?;
                if !exists {
                    let n: i64 = tx.query_row(
                        "SELECT COUNT(DISTINCT collection) FROM artifact_rows WHERE page_id = ?1",
                        params![&id],
                        |r| r.get(0),
                    )?;
                    if n + 1 > lim.max_collections {
                        return Err(limit_reached(format!(
                            "作品的数据最多 {} 个集合",
                            lim.max_collections
                        )));
                    }
                }
            }
            let size = w.data.len() as i64;
            let old = cur.as_ref().map_or(0, |r| r.data.len() as i64);
            let bytes2 = bytes - old + size;
            if bytes2 > lim.max_bytes && size > old {
                return Err(Error::coded(
                    413,
                    "too_large",
                    format!("作品的数据合计不能超过 {} MB", lim.max_bytes >> 20),
                    serde_json::Value::Null,
                ));
            }
            let now = ids::now_ms();
            let row = match &cur {
                Some(r) => {
                    let row = RecordRow {
                        collection: w.collection,
                        id: w.id,
                        data: w.data,
                        rev: r.rev + 1,
                        created_by: r.created_by.clone(),
                        created_at: r.created_at,
                        updated_by: w.by,
                        updated_at: now,
                    };
                    tx.prepare_cached(
                        "UPDATE artifact_rows SET size = ?4, data = ?5, rev = ?6, updated_by = ?7, updated_at = ?8
                         WHERE page_id = ?1 AND collection = ?2 AND id = ?3",
                    )?
                    .execute(params![
                        &id,
                        &row.collection,
                        &row.id,
                        size,
                        &row.data,
                        row.rev,
                        &row.updated_by,
                        now
                    ])?;
                    row
                }
                None => {
                    // 同一个集合里建的时刻严格递增：同一毫秒建的几行也按建的先后排（翻页的游标也稳定）
                    let last: Option<i64> = tx.query_row(
                        "SELECT MAX(created_at) FROM artifact_rows WHERE page_id = ?1 AND collection = ?2",
                        params![&id, &w.collection],
                        |r| r.get(0),
                    )?;
                    let now = last.map_or(now, |l| now.max(l + 1));
                    let row = RecordRow {
                        collection: w.collection,
                        id: w.id,
                        data: w.data,
                        rev: 1,
                        created_by: w.by.clone(),
                        created_at: now,
                        updated_by: w.by,
                        updated_at: now,
                    };
                    tx.prepare_cached(
                        "INSERT INTO artifact_rows (page_id, collection, id, size, data, rev, created_by, created_at, updated_by, updated_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?6, ?7)",
                    )?
                    .execute(params![
                        &id,
                        &row.collection,
                        &row.id,
                        size,
                        &row.data,
                        &row.created_by,
                        now
                    ])?;
                    row
                }
            };
            tx.prepare_cached(
                "UPDATE artifacts SET db_rows = ?2, db_bytes = ?3 WHERE page_id = ?1",
            )?
            .execute(params![&id, rows + i64::from(cur.is_none()), bytes2])?;
            tx.commit()?;
            Ok(RecordOutcome::Done(Some(row)))
        })
        .await
    }

    async fn delete_artifact_record(
        &self,
        page_id: &str,
        collection: &str,
        id: &str,
        if_rev: Option<i64>,
    ) -> Result<RecordOutcome> {
        let (p, col, rid) = (page_id.to_string(), collection.to_string(), id.to_string());
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let cur = get_record(&mut tx, &p, &col, &rid)?;
            if let Some(want) = if_rev
                && want != cur.as_ref().map_or(0, |r| r.rev)
            {
                return Ok(RecordOutcome::Conflict(cur));
            }
            if let Some(r) = &cur {
                tx.execute(
                    "DELETE FROM artifact_rows WHERE page_id = ?1 AND collection = ?2 AND id = ?3",
                    params![&p, &col, &rid],
                )?;
                tx.execute(
                    "UPDATE artifacts SET db_rows = db_rows - 1, db_bytes = db_bytes - ?2 WHERE page_id = ?1",
                    params![&p, r.data.len() as i64],
                )?;
            }
            tx.commit()?;
            Ok(RecordOutcome::Done(cur))
        })
        .await
    }

    async fn access_snapshot(&self, workspace_id: &str) -> Result<AccessSnapshot> {
        let ws = workspace_id.to_string();
        self.read(move |c| {
            let nodes = c
                .prepare_cached(
                    "SELECT id, parent_id FROM pages WHERE workspace_id = ?1 AND kind != 'row'",
                )?
                .query_map(params![&ws], |r| Ok((r.get(0)?, r.get(1)?)))?;
            let settings = c
                .prepare_cached(
                    "SELECT a.page_id, a.general FROM node_access a JOIN pages p ON p.id = a.page_id
                     WHERE p.workspace_id = ?1",
                )?
                .query_map(params![&ws], |r| {
                    Ok((
                        r.get::<String>(0)?,
                        General::parse(&r.get::<String>(1)?).unwrap_or(General::None),
                    ))
                })?;
            let grants = c
                .prepare_cached(
                    "SELECT g.page_id, g.principal_type, g.principal_id, g.role FROM node_grants g
                     JOIN pages p ON p.id = g.page_id WHERE p.workspace_id = ?1",
                )?
                .query_map(params![&ws], grant_row)?
                .into_iter()
                .flatten()
                .collect();
            let group_members = c
                .prepare_cached(
                    "SELECT m.group_id, m.user_id FROM group_members m JOIN groups g ON g.id = m.group_id
                     WHERE g.workspace_id = ?1",
                )?
                .query_map(params![&ws], |r| Ok((r.get(0)?, r.get(1)?)))?;
            let agents = c
                .prepare_cached(
                    "SELECT id, scope FROM agents WHERE workspace_id = ?1 AND revoked_at IS NULL",
                )?
                .query_map(params![&ws], |r| {
                    Ok((
                        r.get::<String>(0)?,
                        Scope::parse(&r.get::<String>(1)?).unwrap_or(Scope::Read),
                    ))
                })?;
            Ok(AccessSnapshot {
                nodes,
                settings,
                grants,
                group_members,
                agents,
            })
        })
        .await
    }

    async fn node_access(&self, page_id: &str) -> Result<Option<NodeAccessRow>> {
        let id = page_id.to_string();
        self.read(move |c| {
            let Some((general, updated_by, updated_at)) = c
                .prepare_cached(
                    "SELECT general, updated_by, updated_at FROM node_access WHERE page_id = ?1",
                )?
                .query_row(params![&id], |r| {
                    Ok((
                        r.get::<String>(0)?,
                        r.get::<Option<String>>(1)?,
                        r.get::<i64>(2)?,
                    ))
                })
                .optional()?
            else {
                return Ok(None);
            };
            // 先人后组，同一类里按 id
            let grants = c
                .prepare_cached(
                    "SELECT page_id, principal_type, principal_id, role FROM node_grants WHERE page_id = ?1
                     ORDER BY principal_type DESC, principal_id",
                )?
                .query_map(params![&id], grant_row)?
                .into_iter()
                .flatten()
                .map(|(_, g)| g)
                .collect();
            Ok(Some(NodeAccessRow {
                page_id: id,
                general: General::parse(&general).unwrap_or(General::None),
                grants,
                updated_by,
                updated_at,
            }))
        })
        .await
    }

    async fn set_node_access(
        &self,
        page_id: &str,
        set: Option<(General, Vec<GrantRow>)>,
        by: &str,
    ) -> Result<()> {
        let (id, by) = (page_id.to_string(), by.to_string());
        self.write(move |c| {
            let mut tx = c.transaction()?;
            tx.execute("DELETE FROM node_grants WHERE page_id = ?1", params![&id])?;
            match set {
                None => {
                    tx.execute("DELETE FROM node_access WHERE page_id = ?1", params![&id])?;
                }
                Some((general, grants)) => {
                    let now = ids::now_ms();
                    let n = tx.execute(
                        "UPDATE node_access SET general = ?2, updated_by = ?3, updated_at = ?4 WHERE page_id = ?1",
                        params![&id, general.as_str(), &by, now],
                    )?;
                    if n == 0 {
                        tx.execute(
                            "INSERT INTO node_access (page_id, general, updated_by, updated_at) VALUES (?1, ?2, ?3, ?4)",
                            params![&id, general.as_str(), &by, now],
                        )
                        .map_err(sql_err)?;
                    }
                    for g in grants {
                        tx.prepare_cached(
                            "INSERT INTO node_grants (page_id, principal_type, principal_id, role) VALUES (?1, ?2, ?3, ?4)",
                        )?
                        .execute(params![&id, g.kind.as_str(), &g.id, g.role.as_str()])
                        .map_err(sql_err)?;
                    }
                }
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }

    async fn create_group(&self, g: Group) -> Result<Group> {
        self.write(move |c| {
            c.execute(
                "INSERT INTO groups (id, workspace_id, name, about, external, created_by, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![&g.id, &g.workspace_id, &g.name, &g.about, &g.external, &g.created_by, g.created_at],
            )
            .map_err(sql_err)?;
            Ok(Group { members: 0, ..g })
        })
        .await
    }

    async fn group(&self, id: &str) -> Result<Option<Group>> {
        let id = id.to_string();
        self.read(move |c| get_group(c, &id)).await
    }

    async fn groups(&self, workspace_id: &str) -> Result<Vec<Group>> {
        let ws = workspace_id.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(&format!(
                "SELECT {GROUP_COLS} FROM groups g WHERE g.workspace_id = ?1 ORDER BY g.name, g.id"
            ))?
            .query_map(params![&ws], group_row)?)
        })
        .await
    }

    async fn update_group(&self, id: &str, p: GroupPatch) -> Result<Group> {
        let id = id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            if get_group(&mut tx, &id)?.is_none() {
                return Err(Error::NotFound(format!("组 {id} 不存在")));
            }
            if let Some(n) = &p.name {
                tx.execute("UPDATE groups SET name = ?2 WHERE id = ?1", params![&id, n])
                    .map_err(sql_err)?;
            }
            if let Some(a) = &p.about {
                tx.execute(
                    "UPDATE groups SET about = ?2 WHERE id = ?1",
                    params![&id, a],
                )?;
            }
            if let Some(e) = &p.external {
                tx.execute(
                    "UPDATE groups SET external = ?2 WHERE id = ?1",
                    params![&id, e],
                )?;
            }
            let g = get_group(&mut tx, &id)?.unwrap();
            tx.commit()?;
            Ok(g)
        })
        .await
    }

    async fn delete_group(&self, id: &str) -> Result<bool> {
        let id = id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            tx.execute(
                "DELETE FROM node_grants WHERE principal_type = 'group' AND principal_id = ?1",
                params![&id],
            )?;
            let n = tx.execute("DELETE FROM groups WHERE id = ?1", params![&id])?;
            tx.commit()?;
            Ok(n > 0)
        })
        .await
    }

    async fn group_members(&self, id: &str) -> Result<Vec<User>> {
        let id = id.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(
                "SELECT u.id, u.name, u.email, u.kind, u.created_at FROM group_members m
                 JOIN users u ON u.id = m.user_id WHERE m.group_id = ?1 ORDER BY u.created_at, u.id",
            )?
            .query_map(params![&id], user_row)?)
        })
        .await
    }

    async fn set_group_member(&self, group_id: &str, user_id: &str, member: bool) -> Result<bool> {
        let (g, u) = (group_id.to_string(), user_id.to_string());
        self.write(move |c| {
            let n = if member {
                c.execute(
                    "INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?1, ?2)",
                    params![&g, &u],
                )
                .map_err(sql_err)?
            } else {
                c.execute(
                    "DELETE FROM group_members WHERE group_id = ?1 AND user_id = ?2",
                    params![&g, &u],
                )?
            };
            Ok(n > 0)
        })
        .await
    }

    async fn claim_files(
        &self,
        workspace_id: &str,
        node: &str,
        files: Vec<String>,
        uploader: Option<String>,
    ) -> Result<()> {
        let (ws, node) = (workspace_id.to_string(), node.to_string());
        self.write(move |c| {
            let mut tx = c.transaction()?;
            for f in &files {
                match &uploader {
                    Some(u) => tx.execute(
                        "UPDATE files SET home_id = ?2 WHERE id = ?1 AND home_id IS NULL AND workspace_id = ?3 AND created_by = ?4",
                        params![f, node, ws, u],
                    )?,
                    None => tx.execute(
                        "UPDATE files SET home_id = ?2 WHERE id = ?1 AND home_id IS NULL AND workspace_id = ?3",
                        params![f, node, ws],
                    )?,
                };
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }

    async fn backfill_file_homes(&self, key: &str) -> Result<Option<u64>> {
        let key = key.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let done: Option<String> = tx
                .query_row(
                    "SELECT value FROM settings WHERE key = ?1",
                    params![&key],
                    |r| r.get(0),
                )
                .optional()?;
            if done.is_some() {
                return Ok(None);
            }
            // 引用它的节点里，取同时满足这几条的、创建最早的那个；都不满足就留空（只有上传者和管理员能读）：
            // 1. 不在回收站里；
            // 2. 上传者建的（行的 created_by 是 user:<id> / agent:<id>），或者在它的编辑记录里出现过
            //    （正文的作者 doc_clients，含行详情里的正文；正文的版本历史 doc_versions；作品的版本 artifact_versions）；
            // 3. 是库的行时，也认上传者写过的格子（db_ops 里他写的、新值里有这个文件）。
            // 别人往自己的页面里写的引用（索引器从任何人写的内容里记的）不算。
            let n = tx.execute(
                "UPDATE files SET home_id = (
                    SELECT p.id FROM file_refs r JOIN pages p ON p.id = r.page_id
                    WHERE r.file_id = files.id
                      AND p.workspace_id = files.workspace_id
                      AND p.deleted_at IS NULL
                      AND (
                        p.created_by = files.created_by
                        OR p.created_by = ('user:' || files.created_by)
                        OR p.created_by = ('agent:' || files.created_by)
                        OR EXISTS (SELECT 1 FROM doc_clients d
                                   WHERE d.page_id = p.id AND d.principal_id = files.created_by)
                        OR EXISTS (SELECT 1 FROM doc_versions dv
                                   WHERE dv.page_id = p.id AND dv.created_by = files.created_by)
                        OR EXISTS (SELECT 1 FROM artifact_versions v
                                   WHERE v.page_id = p.id AND v.created_by = files.created_by)
                        OR (p.kind = 'row' AND EXISTS (
                              SELECT 1 FROM db_ops o
                              WHERE o.row_id = p.id
                                AND (o.by = ('user:' || files.created_by) OR o.by = ('agent:' || files.created_by))
                                AND o.new LIKE ('%' || files.id || '%')))
                      )
                    ORDER BY p.created_at, p.id LIMIT 1
                 ) WHERE home_id IS NULL AND created_by IS NOT NULL",
                params![],
            )?;
            tx.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                params![&key, ids::now_ms().to_string()],
            )?;
            tx.commit()?;
            Ok(Some(n as u64))
        })
        .await
    }

    async fn set_file_home(&self, file_id: &str, home: Option<&str>) -> Result<()> {
        let (f, h) = (file_id.to_string(), home.map(str::to_string));
        self.write(move |c| {
            let n = c.execute("UPDATE files SET home_id = ?2 WHERE id = ?1", params![f, h])?;
            if n == 0 {
                return Err(Error::NotFound(format!("文件 {f} 不存在")));
            }
            Ok(())
        })
        .await
    }

    async fn unowned_files(&self) -> Result<Vec<(FileRow, Vec<String>)>> {
        self.read(move |c| {
            let files: Vec<FileRow> = c
                .prepare_cached(&format!(
                    "{} WHERE f.home_id IS NULL ORDER BY f.created_at, f.id",
                    file_select()
                ))?
                .query_map(params![], file_row)?;
            let mut out = Vec::with_capacity(files.len());
            for f in files {
                let refs: Vec<String> = c
                    .prepare_cached(
                        "SELECT page_id FROM file_refs WHERE file_id = ?1 ORDER BY page_id",
                    )?
                    .query_map(params![&f.id], |r| r.get(0))?;
                out.push((f, refs));
            }
            Ok(out)
        })
        .await
    }

    async fn subtree(&self, id: &str) -> Result<Vec<Page>> {
        let id = id.to_string();
        self.read(move |c| {
            let mut st = c.prepare_cached(&format!(
                "WITH RECURSIVE sub(id, depth) AS (
                    SELECT id, 0 FROM pages WHERE id = ?1
                    UNION ALL
                    SELECT p.id, sub.depth + 1 FROM pages p JOIN sub ON p.parent_id = sub.id
                 ) SELECT {} FROM sub JOIN pages p ON p.id = sub.id ORDER BY sub.depth, p.position, p.id",
                PAGE_COLS
                    .split(", ")
                    .map(|x| format!("p.{x}"))
                    .collect::<Vec<_>>()
                    .join(", ")
            ))?;
            Ok(st.query_map(params![id], page_row)?)
        })
        .await
    }

    async fn split_trash(&self, top: &str, parent: Option<String>) -> Result<()> {
        let top = top.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            let p = get_page(&mut tx, &top)?
                .ok_or_else(|| Error::NotFound(format!("页面 {top} 不存在")))?;
            if p.deleted_at.is_none() {
                return Err(Error::BadRequest("这个页面不在回收站里".into()));
            }
            let from: Option<String> = tx.query_row(
                "SELECT trash_root FROM pages WHERE id = ?1",
                params![&top],
                |r| r.get(0),
            )?;
            let ids: Vec<String> = {
                let mut st = tx.prepare_cached(
                    "WITH RECURSIVE sub(id) AS (
                        SELECT id FROM pages WHERE id = ?1
                        UNION ALL
                        SELECT p.id FROM pages p JOIN sub ON p.parent_id = sub.id
                     ) SELECT id FROM sub",
                )?;
                st.query_map(params![&top], |r| r.get(0))?
            };
            if let Some(from) = &from {
                for id in &ids {
                    tx.execute(
                        "UPDATE pages SET trash_root = ?2 WHERE id = ?1 AND trash_root = ?3",
                        params![id, &top, from],
                    )?;
                }
            }
            let sib = siblings(&mut tx, &p.workspace_id, parent.as_deref(), &top)?;
            let pos = tree::position_for(&sib, &Placement::Last)?;
            tx.execute(
                "UPDATE pages SET parent_id = ?2, position = ?3, trash_root = ?1 WHERE id = ?1",
                params![&top, parent, pos],
            )?;
            tx.commit()?;
            Ok(())
        })
        .await
    }

    async fn db_op_cells(&self, db_id: &str, seq: i64) -> Result<Vec<(String, String)>> {
        let id = db_id.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(
                "SELECT row_id, prop FROM db_ops WHERE db_id = ?1 AND seq = ?2 ORDER BY id",
            )?
            .query_map(params![id, seq], |r| Ok((r.get(0)?, r.get(1)?)))?)
        })
        .await
    }

    async fn db_op_added_rows(&self, db_id: &str, seq: i64) -> Result<Vec<String>> {
        let id = db_id.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(
                "SELECT row_id FROM db_ops WHERE db_id = ?1 AND seq = ?2 AND prop = '*' AND old IS NULL ORDER BY id",
            )?
            .query_map(params![id, seq], |r| r.get(0))?)
        })
        .await
    }

    async fn file_pages(&self, file_id: &str) -> Result<Vec<String>> {
        let id = file_id.to_string();
        self.read(move |c| {
            Ok(c.prepare_cached(
                "SELECT page_id FROM file_refs WHERE file_id = ?1 ORDER BY page_id",
            )?
            .query_map(params![&id], |r| r.get(0))?)
        })
        .await
    }

    // M5 审计和设置
    async fn add_audit(&self, rows: Vec<crate::audit::AuditRow>) -> Result<()> {
        if rows.is_empty() {
            return Ok(());
        }
        self.write(move |c| {
            let mut tx = c.transaction()?;
            for r in &rows {
                tx.execute(
                    "INSERT INTO audit_log (workspace_id, at, actor_id, actor_name, actor_kind, action, target_type, target_id,
                     target_name, detail, ip, user_agent) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                    params![
                        r.workspace_id,
                        r.at,
                        r.actor_id,
                        r.actor_name,
                        r.actor_kind,
                        r.action,
                        r.target_type,
                        r.target_id,
                        r.target_name,
                        r.detail,
                        r.ip,
                        r.user_agent
                    ],
                )?;
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }

    async fn audit(
        &self,
        workspace_id: &str,
        q: crate::audit::AuditQuery,
    ) -> Result<Vec<crate::audit::AuditRow>> {
        let ws = workspace_id.to_string();
        self.read(move |c| {
            // 只拼用到的条件（每种组合一条缓存的语句），翻页走 (workspace_id, id) 的索引
            let mut sql = String::from(
                "SELECT id, workspace_id, at, actor_id, actor_name, actor_kind, action, target_type, target_id, target_name,
                 detail, ip, user_agent FROM audit_log WHERE workspace_id = ?1",
            );
            // 前缀 p：p <= action < (p 的最后一个字符加一)，列按字节比较
            let hi = q
                .action_prefix
                .as_deref()
                .map(|p| {
                    let mut hi = p.to_string();
                    if let Some(ch) = hi.pop() {
                        hi.push(char::from_u32(ch as u32 + 1).unwrap_or(char::MAX));
                    }
                    hi
                })
                .unwrap_or_default();
            let mut args: Vec<Value> = vec![Value::Text(&ws)];
            fn cond<'a>(sql: &mut String, args: &mut Vec<Value<'a>>, op: &str, v: Value<'a>) {
                args.push(v);
                sql.push_str(&format!(" AND {op} ?{}", args.len()));
            }
            if let Some(b) = q.before {
                cond(&mut sql, &mut args, "id <", Value::Int(b));
            }
            if let Some(a) = &q.action {
                cond(&mut sql, &mut args, "action =", Value::Text(a));
            } else if let Some(p) = &q.action_prefix {
                cond(&mut sql, &mut args, "action >=", Value::Text(p));
                cond(&mut sql, &mut args, "action <", Value::Text(&hi));
            }
            if let Some(a) = &q.actor {
                cond(&mut sql, &mut args, "actor_id =", Value::Text(a));
            }
            if let Some(t) = &q.target {
                cond(&mut sql, &mut args, "target_id =", Value::Text(t));
            }
            args.push(Value::Int(q.limit));
            sql.push_str(&format!(" ORDER BY id DESC LIMIT ?{}", args.len()));
            let rows = c.query_map(&sql, &args, |r| {
                Ok(crate::audit::AuditRow {
                    id: r.get(0)?,
                    workspace_id: r.get(1)?,
                    at: r.get(2)?,
                    actor_id: r.get(3)?,
                    actor_name: r.get(4)?,
                    actor_kind: r.get(5)?,
                    action: r.get(6)?,
                    target_type: r.get(7)?,
                    target_id: r.get(8)?,
                    target_name: r.get(9)?,
                    detail: r.get(10)?,
                    ip: r.get(11)?,
                    user_agent: r.get(12)?,
                })
            })?;
            Ok(rows)
        })
        .await
    }

    async fn purge_audit(&self, before: i64) -> Result<u64> {
        self.write(move |c| {
            Ok(c.execute("DELETE FROM audit_log WHERE at < ?1", params![before])? as u64)
        })
        .await
    }

    async fn setting(&self, key: &str) -> Result<Option<String>> {
        let k = key.to_string();
        self.read(move |c| {
            Ok(c.query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![k],
                |r| r.get(0),
            )
            .optional()?)
        })
        .await
    }

    async fn put_setting(&self, key: &str, value: Option<String>) -> Result<()> {
        let k = key.to_string();
        self.write(move |c| {
            match value {
                Some(v) => c.execute(
                    "INSERT INTO settings (key, value) VALUES (?1, ?2)
                     ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                    params![k, v],
                )?,
                None => c.execute("DELETE FROM settings WHERE key = ?1", params![k])?,
            };
            Ok(())
        })
        .await
    }

    async fn link_external_id(&self, user_id: &str, external_id: &str) -> Result<bool> {
        let (u, e) = (user_id.to_string(), external_id.to_string());
        self.write(move |c| {
            Ok(c.execute(
                "UPDATE users SET external_id = ?2 WHERE id = ?1 AND external_id IS NULL",
                params![u, e],
            )
            .map_err(sql_err)?
                > 0)
        })
        .await
    }

    async fn sync_external_groups(
        &self,
        user_id: &str,
        names: Vec<String>,
    ) -> Result<Vec<crate::oidc::GroupChange>> {
        let u = user_id.to_string();
        self.write(move |c| {
            let mut tx = c.transaction()?;
            // 这个人所在的工作区里、由 OIDC 管的组，和他现在在不在里面
            let groups: Vec<(String, String, String, String, bool)> = tx.query_map(
                "SELECT g.id, g.workspace_id, g.name, g.external,
                        EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = g.id AND gm.user_id = ?1)
                 FROM groups g JOIN members m ON m.workspace_id = g.workspace_id AND m.user_id = ?1
                 WHERE g.external IS NOT NULL ORDER BY g.workspace_id, g.name",
                params![u],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )?;
            let mut out = Vec::new();
            for (gid, ws, name, external, is_in) in groups {
                let want = names.contains(&external);
                if want && !is_in {
                    tx.execute(
                        "INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?1, ?2)",
                        params![gid, u],
                    )?;
                } else if !want && is_in {
                    tx.execute(
                        "DELETE FROM group_members WHERE group_id = ?1 AND user_id = ?2",
                        params![gid, u],
                    )?;
                } else {
                    continue;
                }
                out.push(crate::oidc::GroupChange {
                    workspace_id: ws,
                    group_id: gid,
                    name,
                    added: want,
                });
            }
            tx.commit()?;
            Ok(out)
        })
        .await
    }
}

/// 成员离开工作区：删掉他在这个工作区里的组成员身份和直接给他的授权。
fn drop_access_of(tx: &mut Conn, ws: &str, user: &str) -> Result<()> {
    tx.execute(
        "DELETE FROM group_members WHERE user_id = ?2
         AND group_id IN (SELECT id FROM groups WHERE workspace_id = ?1)",
        params![ws, user],
    )?;
    tx.execute(
        "DELETE FROM node_grants WHERE principal_type = 'user' AND principal_id = ?2
         AND page_id IN (SELECT id FROM pages WHERE workspace_id = ?1)",
        params![ws, user],
    )?;
    Ok(())
}

const GROUP_COLS: &str =
    "g.id, g.workspace_id, g.name, g.about, g.external, g.created_by, g.created_at,
    (SELECT count(*) FROM group_members m WHERE m.group_id = g.id)";

fn group_row(r: &Row) -> RowResult<Group> {
    Ok(Group {
        id: r.get(0)?,
        workspace_id: r.get(1)?,
        name: r.get(2)?,
        about: r.get(3)?,
        external: r.get(4)?,
        created_by: r.get(5)?,
        created_at: r.get(6)?,
        members: r.get(7)?,
    })
}

fn get_group(c: &mut Conn, id: &str) -> Result<Option<Group>> {
    Ok(c.prepare_cached(&format!(
        "SELECT {GROUP_COLS} FROM groups g WHERE g.id = ?1"
    ))?
    .query_row(params![id], group_row)
    .optional()?)
}

/// node_grants 的一行：(节点, 授权)；认不出来的类型、角色跳过（None）。
fn grant_row(r: &Row) -> RowResult<Option<(String, GrantRow)>> {
    let page: String = r.get(0)?;
    let kind = GrantKind::parse(&r.get::<String>(1)?);
    let id: String = r.get(2)?;
    let role = NodeRole::parse_grant(&r.get::<String>(3)?);
    Ok(kind
        .zip(role)
        .map(|(kind, role)| (page, GrantRow { kind, id, role })))
}

const RECORD_COLS: &str =
    "collection, id, data, rev, created_by, created_at, updated_by, updated_at";

fn record_row(r: &Row) -> RowResult<RecordRow> {
    Ok(RecordRow {
        collection: r.get(0)?,
        id: r.get(1)?,
        data: r.get(2)?,
        rev: r.get(3)?,
        created_by: r.get(4)?,
        created_at: r.get(5)?,
        updated_by: r.get(6)?,
        updated_at: r.get(7)?,
    })
}

fn get_record(
    c: &mut Conn,
    page_id: &str,
    collection: &str,
    id: &str,
) -> Result<Option<RecordRow>> {
    Ok(c.prepare_cached(&format!(
        "SELECT {RECORD_COLS} FROM artifact_rows WHERE page_id = ?1 AND collection = ?2 AND id = ?3"
    ))?
    .query_row(params![page_id, collection, id], record_row)
    .optional()?)
}

/// 还有没有文件、转存图片、作品版本用这份内容。
fn blob_in_use(tx: &mut Conn, hash: &str) -> Result<bool> {
    Ok(tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM files WHERE hash = ?1) OR EXISTS (SELECT 1 FROM media WHERE hash = ?1)
         OR EXISTS (SELECT 1 FROM artifact_blobs WHERE hash = ?1) OR EXISTS (SELECT 1 FROM type_blobs WHERE hash = ?1)",
        params![hash],
        |r| r.get(0),
    )?)
}

const TYPE_COLS: &str = "workspace_id, id, version, major, meta, manifest, created_by, created_at";

fn type_row(r: &Row) -> RowResult<TypeRow> {
    let meta: String = r.get(4)?;
    let files: String = r.get(5)?;
    Ok(TypeRow {
        workspace_id: r.get(0)?,
        id: r.get(1)?,
        version: r.get(2)?,
        major: r.get(3)?,
        // 都是服务器自己写的；读不出来当空的
        meta: serde_json::from_str(&meta).unwrap_or(serde_json::Value::Null),
        files: serde_json::from_str(&files).unwrap_or_default(),
        created_by: r.get(6)?,
        created_at: r.get(7)?,
    })
}

const ART_VERSION_COLS: &str = "page_id, seq, files, label, created_by, created_at, type_version";

fn artifact_version_row(r: &Row) -> RowResult<ArtifactVersion> {
    let files: String = r.get(2)?;
    Ok(ArtifactVersion {
        page_id: r.get(0)?,
        seq: r.get(1)?,
        // 清单是服务器自己写的；读不出来当空的（不让一个坏行拖垮整个列表）
        files: serde_json::from_str(&files).unwrap_or_default(),
        label: r.get(3)?,
        created_by: r.get(4)?,
        created_at: r.get(5)?,
        type_version: r.get(6)?,
    })
}

fn get_artifact(c: &mut Conn, id: &str) -> Result<Option<ArtifactRow>> {
    Ok(c.prepare_cached(
        "SELECT page_id, type_id, live_version, capabilities, type_major FROM artifacts WHERE page_id = ?1",
    )?
    .query_row(params![id], |r| {
        let caps: String = r.get(3)?;
        Ok(ArtifactRow {
            page_id: r.get(0)?,
            type_id: r.get(1)?,
            type_major: r.get(4)?,
            live_version: r.get(2)?,
            capabilities: serde_json::from_str(&caps).unwrap_or_else(|_| serde_json::json!({})),
        })
    })
    .optional()?)
}

/// 写一个版本：没记过的内容记进 blobs，用到的哈希记进 artifact_blobs（彻底删除时据此判断 blob 还在不在用）。
fn insert_artifact_version(
    tx: &mut Conn,
    page_id: &str,
    seq: i64,
    v: NewArtifactVersion,
) -> Result<ArtifactVersion> {
    let now = ids::now_ms();
    for b in &v.blobs {
        tx.prepare_cached(
            "INSERT OR IGNORE INTO blobs (hash, size, mime, width, height, blurhash, duration_ms, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        )?
        .execute(params![b.hash, b.size, b.mime, b.width, b.height, b.blurhash, b.duration_ms, now])?;
    }
    for f in &v.files {
        tx.prepare_cached("INSERT OR IGNORE INTO artifact_blobs (page_id, hash) VALUES (?1, ?2)")?
            .execute(params![page_id, f.hash])?;
    }
    let files = serde_json::to_string(&v.files).map_err(|e| Error::Internal(e.to_string()))?;
    tx.prepare_cached(&format!(
        "INSERT INTO artifact_versions ({ART_VERSION_COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"
    ))?
    .execute(params![
        page_id,
        seq,
        files,
        v.label,
        v.created_by,
        now,
        v.type_version
    ])?;
    Ok(ArtifactVersion {
        page_id: page_id.to_string(),
        seq,
        files: v.files,
        label: v.label,
        created_by: v.created_by,
        created_at: now,
        type_version: v.type_version,
    })
}

fn version_conflict(base: i64, live: i64) -> Error {
    Error::coded(
        409,
        "version_conflict",
        format!("base_version {base} 不是最新版（最新是 v{live}），先读最新版再改"),
        serde_json::json!({ "live_version": live }),
    )
}

const STATE_COLS: &str = "key, value, rev, created_by, updated_by, updated_at";

fn state_row(r: &Row) -> RowResult<StateRow> {
    Ok(StateRow {
        key: r.get(0)?,
        value: r.get(1)?,
        rev: r.get(2)?,
        created_by: r.get(3)?,
        updated_by: r.get(4)?,
        updated_at: r.get(5)?,
    })
}

/// 写入规则是 `own`（给了 owner）而键已经有了、又不是这个人建的：现在那一条。
fn not_owner(cur: &Option<StateRow>, owner: Option<&str>) -> Option<StateRow> {
    match (cur, owner) {
        (Some(s), Some(me)) if s.created_by.as_deref() != Some(me) => Some(s.clone()),
        _ => None,
    }
}

fn get_state(c: &mut Conn, page_id: &str, key: &str) -> Result<Option<StateRow>> {
    Ok(c.prepare_cached(&format!(
        "SELECT {STATE_COLS} FROM artifact_state WHERE page_id = ?1 AND key = ?2"
    ))?
    .query_row(params![page_id, key], state_row)
    .optional()?)
}

const AGENT_COLS: &str = "id, workspace_id, name, about, scope, webhook, webhook_secret, created_by, created_at, last_used_at, revoked_at";

fn agent_row(r: &Row) -> RowResult<Agent> {
    Ok(Agent {
        id: r.get(0)?,
        workspace_id: r.get(1)?,
        name: r.get(2)?,
        about: r.get(3)?,
        scope: Scope::parse(&r.get::<String>(4)?).unwrap_or(Scope::Read),
        webhook: r.get(5)?,
        webhook_secret: r.get(6)?,
        created_by: r.get(7)?,
        created_at: r.get(8)?,
        last_used_at: r.get(9)?,
        revoked_at: r.get(10)?,
    })
}

fn get_agent(c: &mut Conn, id: &str) -> Result<Option<Agent>> {
    Ok(
        c.prepare_cached(&format!("SELECT {AGENT_COLS} FROM agents WHERE id = ?1"))?
            .query_row(params![id], agent_row)
            .optional()?,
    )
}

const THREAD_COLS: &str = "id, page_id, block_id, anchor_start, anchor_end, quote, created_by, created_at, resolved_at, resolved_by, anchor_data";

fn thread_row(r: &Row) -> RowResult<Thread> {
    Ok(Thread {
        id: r.get(0)?,
        page_id: r.get(1)?,
        block_id: r.get(2)?,
        anchor_start: r.get(3)?,
        anchor_end: r.get(4)?,
        quote: r.get(5)?,
        created_by: r.get(6)?,
        created_at: r.get(7)?,
        resolved_at: r.get(8)?,
        resolved_by: r.get(9)?,
        anchor_data: r.get(10)?,
    })
}

const COMMENT_COLS: &str =
    "id, thread_id, author_kind, author_id, body, created_at, edited_at, deleted_at";

fn comment_row(r: &Row) -> RowResult<Comment> {
    Ok(Comment {
        id: r.get(0)?,
        thread_id: r.get(1)?,
        author_kind: PrincipalKind::parse(&r.get::<String>(2)?),
        author_id: r.get(3)?,
        body: r.get(4)?,
        created_at: r.get(5)?,
        edited_at: r.get(6)?,
        deleted_at: r.get(7)?,
    })
}

fn insert_comment(c: &mut Conn, cm: &Comment) -> Result<()> {
    c.execute(
        &format!("INSERT INTO comments ({COMMENT_COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)"),
        params![
            cm.id,
            cm.thread_id,
            cm.author_kind.as_str(),
            cm.author_id,
            cm.body,
            cm.created_at,
            cm.edited_at,
            cm.deleted_at
        ],
    )?;
    Ok(())
}

const NOTE_COLS: &str =
    "id, workspace_id, agent_id, kind, data, created_at, delivered_at, acked_at, attempts, error";

fn note_row(r: &Row) -> RowResult<NotificationRow> {
    let data: String = r.get(4)?;
    Ok(NotificationRow {
        id: r.get(0)?,
        workspace_id: r.get(1)?,
        owner_id: r.get(2)?,
        kind: r.get(3)?,
        data: serde_json::from_str(&data).unwrap_or(serde_json::Value::Null),
        created_at: r.get(5)?,
        delivered_at: r.get(6)?,
        done_at: r.get(7)?,
        attempts: r.get(8)?,
        error: r.get(9)?,
    })
}

fn note_scope(s: &NoteScope) -> (&'static str, String) {
    match s {
        NoteScope::Agent(a) => ("agent_id", a.clone()),
        NoteScope::Workspace(w) => ("workspace_id", w.clone()),
    }
}

const BLOB_COLS: &str = "hash, size, mime, width, height, blurhash, duration_ms";

fn blob_row(r: &Row, at: usize) -> RowResult<BlobInfo> {
    Ok(BlobInfo {
        hash: r.get(at)?,
        size: r.get(at + 1)?,
        mime: r.get(at + 2)?,
        width: r.get(at + 3)?,
        height: r.get(at + 4)?,
        blurhash: r.get(at + 5)?,
        duration_ms: r.get(at + 6)?,
    })
}

/// 插一个页面（含正文的第一份快照）。position 不给就按 p.place 在同级里算。
fn insert_page(tx: &mut Conn, p: NewPage, position: Option<String>) -> Result<Page> {
    let ws_ok = tx
        .query_row(
            "SELECT 1 FROM workspaces WHERE id = ?1",
            params![&p.workspace_id],
            |_| Ok(()),
        )
        .optional()?
        .is_some();
    if !ws_ok {
        return Err(Error::NotFound(format!("工作区 {} 不存在", p.workspace_id)));
    }
    let id = ids::new_id();
    let position = match position {
        Some(pos) => pos,
        None => {
            if let Some(parent) = &p.parent_id {
                check_parent(tx, &p.workspace_id, parent)?;
            }
            let sib = siblings(tx, &p.workspace_id, p.parent_id.as_deref(), &id)?;
            tree::position_for(&sib, &p.place)?
        }
    };
    let now = ids::now_ms();
    let page = Page {
        position,
        id,
        workspace_id: p.workspace_id,
        parent_id: p.parent_id,
        title: p.title,
        icon: p.icon,
        created_by: p.created_by,
        created_at: now,
        updated_at: now,
        deleted_at: None,
        kind: p.kind,
        access: None,
        my_role: None,
        orphan: None,
    };
    tx.prepare_cached(&format!(
        "INSERT INTO pages ({PAGE_COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, ?10)"
    ))?
    .execute(params![
        page.id,
        page.workspace_id,
        page.parent_id,
        page.position,
        page.title,
        page.icon,
        page.created_by,
        page.created_at,
        page.updated_at,
        page.kind
    ])?;
    tx.prepare_cached(
        "INSERT INTO doc_snapshots (page_id, state, updated_at) VALUES (?1, ?2, ?3)",
    )?
    .execute(params![page.id, p.initial_state, now])?;
    Ok(page)
}

fn get_db_meta(c: &mut Conn, db_id: &str) -> Result<Option<DbMeta>> {
    Ok(
        c.prepare_cached("SELECT db_id, schema, views, seq FROM databases WHERE db_id = ?1")?
            .query_row(params![db_id], |r| {
                let schema: String = r.get(1)?;
                let views: String = r.get(2)?;
                Ok(DbMeta {
                    db_id: r.get(0)?,
                    schema: serde_json::from_str(&schema).unwrap_or_default(),
                    views: serde_json::from_str(&views).unwrap_or_default(),
                    seq: r.get(3)?,
                })
            })
            .optional()?,
    )
}

const INVITE_COLS: &str =
    "token, workspace_id, role, created_by, created_at, expires_at, revoked_at, uses";

fn invite_row(r: &Row) -> RowResult<Invite> {
    Ok(Invite {
        token: r.get(0)?,
        workspace_id: r.get(1)?,
        role: Role::parse(&r.get::<String>(2)?).unwrap_or(Role::Viewer),
        created_by: r.get(3)?,
        created_at: r.get(4)?,
        expires_at: r.get(5)?,
        revoked_at: r.get(6)?,
        uses: r.get(7)?,
    })
}

const SHARE_COLS: &str =
    "id, page_id, token, include_children, indexable, created_by, created_at, revoked_at";

fn share_row(r: &Row) -> RowResult<Share> {
    Ok(Share {
        id: r.get(0)?,
        page_id: r.get(1)?,
        token: r.get(2)?,
        include_children: r.get(3)?,
        indexable: r.get(4)?,
        created_by: r.get(5)?,
        created_at: r.get(6)?,
        revoked_at: r.get(7)?,
    })
}

/// 回收站里单独删的（上级没有跟它同时删）。
const TRASH_ROOT: &str = "AND (p.trash_root = p.id OR p.trash_root IS NULL AND (p.parent_id IS NULL OR NOT EXISTS (SELECT 1 FROM pages q WHERE q.id = p.parent_id AND q.deleted_at = p.deleted_at)))";

const ROW_COLS: &str = "row_id, db_id, seq, position, props, unique_id, created_at, created_by, updated_at, updated_by, deleted_at";

fn db_row_of(r: &Row) -> RowResult<DbRow> {
    let props: String = r.get(4)?;
    Ok(DbRow {
        id: r.get(0)?,
        db_id: r.get(1)?,
        seq: r.get(2)?,
        position: r.get(3)?,
        props: serde_json::from_str(&props).unwrap_or_default(),
        unique_id: r.get(5)?,
        created_at: r.get(6)?,
        created_by: r.get(7)?,
        updated_at: r.get(8)?,
        updated_by: r.get(9)?,
        deleted_at: r.get(10)?,
    })
}

/// 库的 seq 加一，返回新的。
fn bump_seq(tx: &mut Conn, db_id: &str) -> Result<i64> {
    let seq: Option<i64> = tx
        .prepare_cached("UPDATE databases SET seq = seq + 1 WHERE db_id = ?1 RETURNING seq")?
        .query_row(params![db_id], |r| r.get(0))
        .optional()?;
    seq.ok_or_else(|| Error::NotFound(format!("数据库 {db_id} 不存在")))
}

fn json_opt(v: &Option<serde_json::Value>) -> Option<String> {
    v.as_ref().map(|v| v.to_string())
}

/// 记一格改动时的公共部分：哪个库、第几版、谁、什么时候。
struct At<'a> {
    db: &'a str,
    seq: i64,
    by: &'a str,
    at: i64,
}

fn log_op(
    tx: &mut Conn,
    w: &At,
    row: &str,
    prop: &str,
    old: &Option<serde_json::Value>,
    new: &Option<serde_json::Value>,
) -> Result<()> {
    tx.prepare_cached(
        "INSERT INTO db_ops (db_id, seq, row_id, prop, old, new, by, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
    )?
    .execute(params![w.db, w.seq, row, prop, json_opt(old), json_opt(new), w.by, w.at])?;
    Ok(())
}

/// 表结构里标题属性的 key（第一个 type = title 的）。
fn title_key_of(schema: &serde_json::Value) -> Option<String> {
    schema["props"]
        .as_array()?
        .iter()
        .find(|p| p["type"] == "title")
        .and_then(|p| p["key"].as_str())
        .map(str::to_string)
}

fn version_meta(r: &Row) -> RowResult<VersionMeta> {
    let authors: String = r.get(4)?;
    Ok(VersionMeta {
        id: r.get(0)?,
        page_id: r.get(1)?,
        kind: r.get(2)?,
        label: r.get(3)?,
        authors: serde_json::from_str(&authors).unwrap_or_default(),
        created_by: r.get(5)?,
        created_at: r.get(6)?,
    })
}
