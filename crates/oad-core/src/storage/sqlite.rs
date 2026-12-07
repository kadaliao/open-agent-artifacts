//! SQLite（WAL）。写都交给一个专门的写线程（一条连接，按顺序执行），读用一个小连接池跑在 blocking 线程上，
//! 不占 tokio 的工作线程。SQL 和逻辑在 [`super::sql`]。
//! 打开时先拿数据目录的单进程锁（`<数据目录>/.lock`，见 [`super::instance`]），拿到了才升级表结构。
use super::db::Conn;
use super::instance::{self, InstanceLock};
use super::sql::{Engine, SqlStore};
use crate::{Error, Result};
use rusqlite::Connection;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, mpsc};
use tokio::sync::oneshot;

const MIGRATIONS: &[&str] = &[
    include_str!("migrations/001_init.sql"),
    include_str!("migrations/002_agents_comments.sql"),
    include_str!("migrations/003_media.sql"),
    include_str!("migrations/004_databases.sql"),
    include_str!("migrations/005_phase5.sql"),
    include_str!("migrations/006_settings.sql"),
    include_str!("migrations/007_artifacts.sql"),
    include_str!("migrations/008_artifact_rows.sql"),
    include_str!("migrations/009_state_creator.sql"),
    include_str!("migrations/010_artifact_types.sql"),
    include_str!("migrations/011_access.sql"),
    include_str!("migrations/012_audit.sql"),
    include_str!("migrations/013_file_home.sql"),
];
const READERS: usize = 4;
/// 每条连接缓存的语句数（所有 SQL 都走缓存，够放下全部）。
const STMT_CACHE: usize = 480;

type Job = Box<dyn FnOnce(&mut Connection) + Send>;

pub type Sqlite = SqlStore<SqliteEngine>;

pub struct SqliteEngine {
    writer: mpsc::Sender<Job>,
    readers: Arc<Mutex<Vec<Connection>>>,
    path: PathBuf,
}

fn open(path: &Path) -> Result<Connection> {
    let c = Connection::open(path)?;
    c.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )?;
    c.set_prepared_statement_cache_capacity(STMT_CACHE);
    Ok(c)
}

/// 迁移前先加的列：(第几个迁移, 表, 列, 类型)。SQLite 的 `ADD COLUMN` 没有 `IF NOT EXISTS`，
/// 迁移要能重跑（测试会把版本退回去再升级），所以先看表里有没有这一列。
const COLUMNS: &[(usize, &str, &str, &str)] = &[(13, "files", "home_id", "TEXT")];

fn migrate(c: &mut Connection) -> Result<()> {
    let v: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(v as usize) {
        let tx = c.transaction()?;
        for (n, table, col, ty) in COLUMNS {
            if *n != i + 1 {
                continue;
            }
            let has: bool = tx.query_row(
                &format!(
                    "SELECT EXISTS (SELECT 1 FROM pragma_table_info('{table}') WHERE name = ?1)"
                ),
                [col],
                |r| r.get(0),
            )?;
            if !has {
                tx.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {col} {ty}"))?;
            }
        }
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

/// 数据目录的单进程锁：`<数据库文件所在的目录>/.lock` 上的独占文件锁。拿到了返回文件句柄（拿着它就是拿着锁），
/// `Shared` 时被占着返回 None。
fn lock_dir(db: &Path, lock: InstanceLock) -> Result<Option<File>> {
    let dir = match db.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    let path = dir.join(".lock");
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&path)
        .map_err(|e| Error::Storage(format!("打不开锁文件 {}：{e}", path.display())))?;
    // 日志、报错里写绝对路径（`./data` 看不出是哪个目录）
    let shown = std::fs::canonicalize(dir)
        .unwrap_or_else(|_| dir.to_path_buf())
        .display()
        .to_string();
    let got = instance::acquire(
        lock,
        &format!("数据目录 {shown}"),
        || match file.try_lock() {
            Ok(()) => Ok(true),
            Err(std::fs::TryLockError::WouldBlock) => Ok(false),
            Err(std::fs::TryLockError::Error(e)) => {
                Err(Error::Storage(format!("锁不上 {}：{e}", path.display())))
            }
        },
        || instance::busy_dir(&shown),
        || false,
    )?;
    Ok(got.then_some(file))
}

impl Sqlite {
    /// 打开（没有就建）数据库文件并升级表结构。先拿数据目录的单进程锁，被占着时最多等 30 秒
    /// （[`InstanceLock::default`]）。等的时候会阻塞当前线程：在 tokio 里用 `spawn_blocking` 调。
    pub fn open(path: impl AsRef<Path>) -> Result<Sqlite> {
        Self::open_with(path, InstanceLock::default())
    }

    /// 同上，指定怎么拿单进程锁（见 [`InstanceLock`]）。
    pub fn open_with(path: impl AsRef<Path>, lock: InstanceLock) -> Result<Sqlite> {
        let path = path.as_ref().to_path_buf();
        let held = lock_dir(&path, lock)?;
        let mut w = open(&path)?;
        if held.is_some() {
            migrate(&mut w)?;
        } else {
            // 一次性命令、服务器在跑：不在服务器底下升级表结构
            let v: i64 = w.query_row("PRAGMA user_version", [], |r| r.get(0))?;
            if v != MIGRATIONS.len() as i64 {
                return Err(instance::version_mismatch(v, MIGRATIONS.len()));
            }
        }
        let (tx, rx) = mpsc::channel::<Job>();
        std::thread::Builder::new()
            .name("oad-sqlite-writer".into())
            .spawn(move || {
                while let Ok(job) = rx.recv() {
                    job(&mut w);
                }
                // 排着的写都做完、连接关掉以后才放锁：下一个进程打开时不会和这里还没做完的写交错
                drop(w);
                drop(held);
            })
            .map_err(|e| Error::Internal(e.to_string()))?;
        Ok(SqlStore {
            engine: SqliteEngine {
                writer: tx,
                readers: Arc::new(Mutex::new(Vec::new())),
                path,
            },
        })
    }
}

impl SqliteEngine {
    async fn write<R, F>(&self, f: F) -> Result<R>
    where
        R: Send + 'static,
        F: FnOnce(&mut Conn) -> Result<R> + Send + 'static,
    {
        let (tx, rx) = oneshot::channel();
        self.writer
            .send(Box::new(move |c| {
                let _ = tx.send(f(&mut Conn::Lite(c)));
            }))
            .map_err(|_| Error::Storage("写线程已退出".into()))?;
        rx.await
            .map_err(|_| Error::Storage("写线程已退出".into()))?
    }

    async fn read<R, F>(&self, f: F) -> Result<R>
    where
        R: Send + 'static,
        F: FnOnce(&mut Conn) -> Result<R> + Send + 'static,
    {
        let pool = self.readers.clone();
        let path = self.path.clone();
        tokio::task::spawn_blocking(move || {
            let conn = pool.lock().unwrap().pop();
            let conn = match conn {
                Some(c) => c,
                None => {
                    let c = open(&path)?;
                    c.pragma_update(None, "query_only", 1)?;
                    c
                }
            };
            let r = f(&mut Conn::Lite(&conn));
            let mut p = pool.lock().unwrap();
            if p.len() < READERS {
                p.push(conn);
            }
            r
        })
        .await
        .map_err(|e| Error::Internal(e.to_string()))?
    }
}

impl Engine for SqliteEngine {
    async fn run<R, F>(&self, write: bool, f: F) -> Result<R>
    where
        R: Send + 'static,
        F: FnOnce(&mut Conn) -> Result<R> + Send + 'static,
    {
        if write {
            self.write(f).await
        } else {
            self.read(f).await
        }
    }
}
