//! Postgres。用同步的 postgres 驱动跑在 blocking 线程上，连接放在一个小池子里，每条连接缓存准备好的语句。
//! 每次读写是一个事务：读用 REPEATABLE READ（几条 SELECT 看到同一个快照，和 SQLite 的读事务一样）；
//! 写先拿一把事务级的 advisory 锁，同一个 schema 同时只有一个写事务（和 SQLite 只有一个写入者一样）。
//! 这只保证一条条写入不撞；树锁、文件内容的锁、打开着的文档、搜索索引、访问索引都在进程的内存里，
//! 所以一个库（+ schema）只能给一个服务器进程用：打开时拿单进程锁，拿不到不启动（[`PgLock`]、[`super::instance`]）。
//! SQL 和逻辑在 [`super::sql`]，表结构在 migrations_pg/。
//! 地址里写 `sslmode=require` 时走 TLS（rustls，按公共 CA 验证书），否则不加密。
use super::cluster::{self, Fence};
use super::db::{Conn, DbError, PgClient, RowResult, Value, pg_sql};
use super::instance::{self, InstanceLock};
use super::sql::{Engine, SqlStore};
use crate::{Error, Result};
use postgres::types::ToSql;
use postgres::{Client, Config, IsolationLevel, NoTls, Statement, Transaction};
use std::collections::HashMap;
use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;
use tokio::sync::Semaphore;

const MIGRATIONS: &[&str] = &[
    include_str!("migrations_pg/001_init.sql"),
    include_str!("migrations_pg/002_agents_comments.sql"),
    include_str!("migrations_pg/003_media.sql"),
    include_str!("migrations_pg/004_databases.sql"),
    include_str!("migrations_pg/005_phase5.sql"),
    include_str!("migrations_pg/006_settings.sql"),
    include_str!("migrations_pg/007_artifacts.sql"),
    include_str!("migrations_pg/008_artifact_rows.sql"),
    include_str!("migrations_pg/009_state_creator.sql"),
    include_str!("migrations_pg/010_artifact_types.sql"),
    include_str!("migrations_pg/011_access.sql"),
    include_str!("migrations_pg/012_audit.sql"),
    include_str!("migrations_pg/013_file_home.sql"),
];
/// 默认最多几条连接。
pub const MAX_CONNS: usize = 10;
/// 写事务排队用的锁（按 schema 分）。一个 bigint 的键。
const WRITE_LOCK: &str = "SELECT pg_advisory_xact_lock(hashtext(coalesce(current_schema(), '')))";
/// 单进程锁的两个 int4 键（advisory 锁本来就按库分，所以是“库 + schema”），连同给人看的库名和 schema 名。
/// 两个 int4 的键和 [`WRITE_LOCK`] 一个 bigint 的键在 Postgres 里是分开的两个空间（`pg_locks.objsubid`
/// 分别是 2 和 1），不会互相挡。
const INSTANCE_KEYS: &str = "SELECT hashtext('oad-instance'), hashtext(coalesce(current_schema(), '')), \
     current_database()::text, coalesce(current_schema(), '')::text";
/// 隔多久查一次单进程锁还在不在。
const CHECK_EVERY: Duration = Duration::from_secs(5);

pub type Postgres = SqlStore<PgEngine>;

pub struct PgEngine {
    pool: Arc<Pool>,
}

struct Pool {
    config: Config,
    idle: Mutex<Vec<PgConn>>,
    permits: Arc<Semaphore>,
    /// 单进程锁（[`InstanceLock::Shared`] 没拿到时是 None）。放在池子里：正在跑的读写（拿着池子的 Arc）都做完才放。
    lock: Mutex<Option<PgLock>>,
    /// 集群的主节点：每个写事务核对任期（[`super::cluster`]）
    fence: Option<Fence>,
}

struct PgConn {
    client: Client,
    /// 原来的 SQL → 准备好的语句
    stmts: HashMap<String, Statement>,
}

/// TLS：rustls（ring）+ webpki 的根证书。
fn tls() -> tokio_postgres_rustls::MakeRustlsConnect {
    crate::notify::install_tls();
    let roots = rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    };
    let cfg = rustls::ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth();
    tokio_postgres_rustls::MakeRustlsConnect::new(cfg)
}

pub(crate) fn pe(e: postgres::Error) -> Error {
    DbError::from(e).into()
}

pub(crate) fn connect(config: &Config) -> Result<Client> {
    match config.get_ssl_mode() {
        // sslmode=require：加密，按公共 CA 验证书
        postgres::config::SslMode::Require => config.connect(tls()).map_err(pe),
        _ => config.connect(NoTls).map_err(pe),
    }
}

/// 单进程锁：一条池子外的连接（在自己的线程上）拿着会话级的 advisory 锁，存储关掉时放（见 [`super::instance`]）。
///
/// 每 [`CHECK_EVERY`] 查一次锁还在不在（连接断了锁就没了）。没了就记 error 日志、从此不再写（写事务报
/// `instance_lock_lost`），不重新拿：断开的这段时间里可能有别的进程拿到锁、改过库，这个进程内存里的东西
/// （打开着的文档、访问索引）就旧了，接着写会盖掉别人写的。重启进程会从库里重建，重启时照常等锁。
/// 命令行的 `serve` 看到锁没了会退出（让守护进程重启它），见 oad-bin。
struct PgLock {
    /// 断开（drop）就是叫线程放锁、关连接
    stop: Option<mpsc::Sender<()>>,
    /// 线程放完锁、关完连接时发
    done: mpsc::Receiver<()>,
    lost: Arc<AtomicBool>,
    db: String,
    schema: String,
}

/// 拿锁线程报告的结果：拿到了是 Some（库名、schema 名），`Shared` 时被占着是 None。
type Taken = Result<Option<(String, String)>>;

impl PgLock {
    /// 起一个线程连上库、拿锁（按 `lock` 等）。拿到了返回 Some；`Shared` 时被占着返回 None（连接已关）。
    /// `lease`：集群里的节点，这条连接加上租约（[`cluster::set_lease`]），主机没了、进程卡住时锁会自己放。
    async fn take(config: &Config, lock: InstanceLock, lease: bool) -> Result<Option<PgLock>> {
        let mut config = config.clone();
        // 网络断了、对面没了的时候，查锁的语句不会一直卡着
        cluster::keepalive(&mut config);
        let (ready_tx, ready_rx) = tokio::sync::oneshot::channel::<Taken>();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let (done_tx, done_rx) = mpsc::channel::<()>();
        let lost = Arc::new(AtomicBool::new(false));
        let flag = lost.clone();
        std::thread::Builder::new()
            .name("oad-pg-instance-lock".into())
            .spawn(move || lock_thread(config, lock, lease, ready_tx, stop_rx, done_tx, flag))
            .map_err(|e| Error::Internal(e.to_string()))?;
        match ready_rx.await {
            Ok(Ok(Some((db, schema)))) => Ok(Some(PgLock {
                stop: Some(stop_tx),
                done: done_rx,
                lost,
                db,
                schema,
            })),
            Ok(Ok(None)) => Ok(None),
            Ok(Err(e)) => Err(e),
            Err(_) => Err(Error::Internal("拿单进程锁的线程退出了".into())),
        }
    }
}

impl Drop for PgLock {
    fn drop(&mut self) {
        drop(self.stop.take());
        // 等线程放完锁（正常是一个来回）：同一个进程里接着重新打开时不用等。连不上库时最多等 2 秒
        let _ = self.done.recv_timeout(Duration::from_secs(2));
    }
}

/// 单进程锁的线程：连上、拿锁、报告结果；然后拿着锁定时查，等叫停时放锁、关连接。
fn lock_thread(
    config: Config,
    lock: InstanceLock,
    lease: bool,
    ready: tokio::sync::oneshot::Sender<Taken>,
    stop: mpsc::Receiver<()>,
    done: mpsc::Sender<()>,
    lost: Arc<AtomicBool>,
) {
    let prepared = connect(&config).and_then(|mut c| {
        if lease {
            cluster::set_lease(&mut c);
        }
        let r = c.query_one(INSTANCE_KEYS, &[]).map_err(pe)?;
        let keys: (i32, i32) = (r.get(0), r.get(1));
        Ok((c, keys, r.get::<_, String>(2), r.get::<_, String>(3)))
    });
    let (mut client, keys, db, schema) = match prepared {
        Ok(x) => x,
        Err(e) => {
            let _ = ready.send(Err(e));
            return;
        }
    };
    let got = instance::acquire(
        lock,
        &format!("库 {db}，schema {schema}"),
        || {
            client
                .query_one("SELECT pg_try_advisory_lock($1, $2)", &[&keys.0, &keys.1])
                .map(|r| r.get::<_, bool>(0))
                .map_err(pe)
        },
        || instance::busy_pg(&db, &schema),
        || ready.is_closed(),
    );
    match got {
        Ok(true) => {
            if ready.send(Ok(Some((db.clone(), schema.clone())))).is_err() {
                // 等结果的一方不在了（打开被取消）：关掉连接，锁跟着放
                return;
            }
        }
        Ok(false) => {
            let _ = ready.send(Ok(None));
            return;
        }
        Err(e) => {
            let _ = ready.send(Err(e));
            return;
        }
    }
    let mut held = true;
    loop {
        match stop.recv_timeout(CHECK_EVERY) {
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if !held {
                    continue;
                }
                // 锁还在不在：pg_locks 里这条连接拿着的、两个 int4 键的那把（objsubid = 2）
                let check = client
                    .query_one(
                        "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND granted \
                         AND pid = pg_backend_pid() AND classid = $1 AND objid = $2 AND objsubid = 2)",
                        &[&(keys.0 as u32), &(keys.1 as u32)],
                    )
                    .map(|r| r.get::<_, bool>(0));
                let why = match check {
                    Ok(true) => continue,
                    Ok(false) => "连接还在，锁不在了".to_string(),
                    Err(e) => DbError::from(e).to_string(),
                };
                held = false;
                lost.store(true, Ordering::Relaxed);
                tracing::error!(
                    "单进程锁丢了（库 {db}，schema {schema}）：{why}。这个进程已停止写入，重启服务器进程才能恢复"
                );
            }
            // 叫停（存储关掉了）：放锁、关连接
            _ => {
                if held {
                    let _ =
                        client.query_one("SELECT pg_advisory_unlock($1, $2)", &[&keys.0, &keys.1]);
                }
                drop(client);
                let _ = done.send(());
                return;
            }
        }
    }
}

impl Pool {
    fn take(&self) -> Result<PgConn> {
        if let Some(c) = self.idle.lock().unwrap().pop() {
            return Ok(c);
        }
        Ok(PgConn {
            client: connect(&self.config)?,
            stmts: HashMap::new(),
        })
    }

    /// 单进程锁丢了时的报错（没丢、没拿锁时是 None）。
    fn lock_lost(&self) -> Option<Error> {
        if self
            .fence
            .as_ref()
            .is_some_and(|f| f.lost.load(Ordering::SeqCst))
        {
            return Some(instance::superseded());
        }
        let g = self.lock.lock().unwrap();
        let l = g.as_ref()?;
        l.lost
            .load(Ordering::Relaxed)
            .then(|| instance::lost(&l.db, &l.schema))
    }

    fn put(&self, c: PgConn) {
        if !c.client.is_closed() {
            self.idle.lock().unwrap().push(c);
        }
    }
}

impl Drop for Pool {
    fn drop(&mut self) {
        // postgres::Client 关连接要 block_on，不能在 tokio 的工作线程上做：换个线程关
        let idle = std::mem::take(&mut *self.idle.lock().unwrap());
        if !idle.is_empty() {
            let _ = std::thread::Builder::new()
                .name("oad-pg-close".into())
                .spawn(move || drop(idle));
        }
    }
}

/// 一个事务里的连接。
struct PgTx<'t> {
    tx: Transaction<'t>,
    stmts: &'t mut HashMap<String, Statement>,
}

fn refs<'a>(params: &'a [Value]) -> Vec<&'a (dyn ToSql + Sync)> {
    params.iter().map(|v| v as &(dyn ToSql + Sync)).collect()
}

impl PgClient for PgTx<'_> {
    fn prepare(&mut self, sql: &str) -> RowResult<Statement> {
        if let Some(st) = self.stmts.get(sql) {
            return Ok(st.clone());
        }
        let st = self.tx.prepare(&pg_sql(sql))?;
        self.stmts.insert(sql.to_string(), st.clone());
        Ok(st)
    }

    fn query(&mut self, st: &Statement, params: &[Value]) -> RowResult<Vec<postgres::Row>> {
        Ok(self.tx.query(st, &refs(params))?)
    }

    fn execute(&mut self, st: &Statement, params: &[Value]) -> RowResult<u64> {
        Ok(self.tx.execute(st, &refs(params))?)
    }
}

impl PgConn {
    fn run<R>(
        &mut self,
        write: bool,
        fence: Option<&Fence>,
        f: impl FnOnce(&mut Conn) -> Result<R>,
    ) -> Result<R> {
        let tx = if write {
            self.client.transaction()
        } else {
            self.client
                .build_transaction()
                .isolation_level(IsolationLevel::RepeatableRead)
                .read_only(true)
                .start()
        }
        .map_err(pe)?;
        let mut t = PgTx {
            tx,
            stmts: &mut self.stmts,
        };
        if write {
            let st = t.prepare(WRITE_LOCK)?;
            t.execute(&st, &[])?;
            // 拿到写锁以后再核对任期（READ COMMITTED：这条语句看得到接替的节点刚提交的）
            if let Some(f) = fence {
                let st = t.prepare(&f.sql)?;
                let term: Option<i64> = t.query(&st, &[])?.first().map(|r| r.get(0));
                if term != Some(f.term) {
                    f.lost.store(true, Ordering::SeqCst);
                    return Err(instance::superseded());
                }
            }
        }
        match f(&mut Conn::Pg(&mut t)) {
            Ok(v) => {
                t.tx.commit().map_err(pe)?;
                Ok(v)
            }
            Err(e) => {
                let _ = t.tx.rollback();
                Err(e)
            }
        }
    }
}

fn migrate(c: &mut Client) -> Result<()> {
    let mut tx = c.transaction().map_err(pe)?;
    tx.batch_execute(&format!(
        "{WRITE_LOCK}; CREATE TABLE IF NOT EXISTS oad_migrations (version BIGINT NOT NULL)"
    ))
    .map_err(pe)?;
    let v: i64 = tx
        .query_one("SELECT coalesce(max(version), 0) FROM oad_migrations", &[])
        .map_err(pe)?
        .get(0);
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(v as usize) {
        tx.batch_execute(sql).map_err(pe)?;
        tx.execute(
            "INSERT INTO oad_migrations (version) VALUES ($1)",
            &[&((i + 1) as i64)],
        )
        .map_err(pe)?;
    }
    tx.commit().map_err(pe)
}

/// schema 名只能是小写字母、数字、下划线（拼进 SQL 里）。
fn check_schema(s: &str) -> Result<()> {
    let ok = !s.is_empty()
        && s.len() <= 63
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        && !s.as_bytes()[0].is_ascii_digit();
    if ok {
        Ok(())
    } else {
        Err(Error::BadRequest(format!("schema 名不合法：{s}")))
    }
}

impl Postgres {
    /// 连上库并升级表结构。url 如 `postgres://user:pass@host:5432/db`。
    /// 先拿这个库（+ schema）的单进程锁，被占着时最多等 30 秒（[`InstanceLock::default`]），见 [`super::instance`]。
    pub async fn connect(url: &str) -> Result<Postgres> {
        Self::connect_with(url, None, MAX_CONNS).await
    }

    /// 同上，表都放在 schema 里（没有就建）；最多 max_conns 条连接（另有一条拿着单进程锁）。
    pub async fn connect_with(
        url: &str,
        schema: Option<&str>,
        max_conns: usize,
    ) -> Result<Postgres> {
        Self::connect_full(url, schema, max_conns, InstanceLock::default()).await
    }

    /// 同上，指定怎么拿单进程锁（见 [`InstanceLock`]）。
    pub async fn connect_full(
        url: &str,
        schema: Option<&str>,
        max_conns: usize,
        lock: InstanceLock,
    ) -> Result<Postgres> {
        Self::connect_fenced(url, schema, max_conns, lock, None).await
    }

    /// 同上，集群的主节点带上任期校验（见 [`super::cluster`]）。
    pub async fn connect_fenced(
        url: &str,
        schema: Option<&str>,
        max_conns: usize,
        lock: InstanceLock,
        fence: Option<Fence>,
    ) -> Result<Postgres> {
        let mut config: Config = url
            .parse()
            .map_err(|e| Error::BadRequest(format!("数据库地址不对：{e}")))?;
        if let Some(s) = schema {
            check_schema(s)?;
            let opts = format!(
                "{} -c search_path={s}",
                config.get_options().unwrap_or_default()
            );
            config.options(opts.trim());
        }
        if fence.is_some() {
            // 主机在事务中间没了：数据库断开那条连接、放掉写锁，不然接替的节点一直等
            let opts = format!(
                "{} -c idle_in_transaction_session_timeout={}",
                config.get_options().unwrap_or_default(),
                cluster::LEASE.as_millis()
            );
            config.options(opts.trim());
        }
        let lease = fence.is_some();
        let pool = Arc::new(Pool {
            config,
            idle: Mutex::new(Vec::new()),
            permits: Arc::new(Semaphore::new(max_conns.max(1))),
            lock: Mutex::new(None),
            fence,
        });
        // 先建 schema：单进程锁的键用 current_schema()，schema 不在时它是空的
        let p = pool.clone();
        let schema = schema.map(str::to_string);
        tokio::task::spawn_blocking(move || {
            let mut c = p.take()?;
            if let Some(s) = &schema {
                let r = c
                    .client
                    .batch_execute(&format!("CREATE SCHEMA IF NOT EXISTS {s}"));
                match r.map_err(DbError::from) {
                    // 别的进程同时在建：不要紧
                    Ok(()) | Err(DbError::Constraint(_)) => {}
                    Err(e) => return Err(Error::Storage(format!("建 schema {s} 失败：{e}"))),
                }
            }
            p.put(c);
            Ok(())
        })
        .await
        .map_err(|e| Error::Internal(e.to_string()))??;
        // 拿到单进程锁以后才升级表结构：不在别的进程底下改表
        let held = PgLock::take(&pool.config, lock, lease).await?;
        let migrating = held.is_some();
        *pool.lock.lock().unwrap() = held;
        let p = pool.clone();
        tokio::task::spawn_blocking(move || {
            let mut c = p.take()?;
            if migrating {
                migrate(&mut c.client)?;
            } else {
                // 一次性命令、服务器在跑：不在服务器底下升级表结构，版本对不上就不做
                let v: i64 = c
                    .client
                    .query_one("SELECT coalesce(max(version), 0) FROM oad_migrations", &[])
                    .map(|r| r.get(0))
                    .unwrap_or(0);
                if v != MIGRATIONS.len() as i64 {
                    return Err(instance::version_mismatch(v, MIGRATIONS.len()));
                }
            }
            p.put(c);
            Ok(())
        })
        .await
        .map_err(|e| Error::Internal(e.to_string()))??;
        Ok(SqlStore {
            engine: PgEngine { pool },
        })
    }
}

impl Engine for PgEngine {
    fn run<R, F>(&self, write: bool, f: F) -> impl Future<Output = Result<R>> + Send
    where
        R: Send + 'static,
        F: FnOnce(&mut Conn) -> Result<R> + Send + 'static,
    {
        let pool = self.pool.clone();
        async move {
            // 单进程锁丢了就不再写（见 PgLock）
            if write && let Some(e) = pool.lock_lost() {
                return Err(e);
            }
            let permit = pool
                .permits
                .clone()
                .acquire_owned()
                .await
                .map_err(|e| Error::Internal(e.to_string()))?;
            tokio::task::spawn_blocking(move || {
                let mut c = pool.take()?;
                let r = c.run(write, pool.fence.as_ref(), f);
                pool.put(c);
                drop(permit);
                r
            })
            .await
            .map_err(|e| Error::Internal(e.to_string()))?
        }
    }

    fn instance_lock_lost(&self) -> bool {
        self.pool.lock_lost().is_some()
    }
}
