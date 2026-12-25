//! 集群（可选，只有 Postgres）：几个服务器节点配同一个库，同一时刻只有一个**主节点**开着 `Core`、读写这个库，
//! 别的节点把收到的连接转给它（见 oad-bin 的 `cluster`），它没了就接替它。“一个数据库只给一个服务器进程用”（[`super::instance`]）
//! 不变：树锁、访问索引、打开着的文档这些只在进程里有效的东西，仍然只有主节点那一份。
//!
//! - **选主**：每个节点一条连接（在自己的线程上）争同一把会话级的 advisory 锁，拿到的是主节点。拿到以后把 `oad_cluster` 表里的
//!   任期加一，写上自己的地址和这一任的口令；别的节点从这张表里知道主节点在哪。
//! - **租约**：主节点每 [`RENEW_EVERY`] 在这条连接上查一次锁和任期。[`STEP_DOWN`] 没查成就自己下台（[`Election::lost`]）；
//!   数据库 [`LEASE`] 没收到这条连接的消息就断开它、放掉锁（`idle_session_timeout`，Postgres 14 起）。先下台、后放锁。
//! - **任期校验**：主节点的每个写事务拿到写锁以后核对任期（[`Fence`]），对不上就不写。进程卡住很久又醒过来的旧主节点，
//!   迟到的增量和快照因此写不进去。新主节点打开存储时要先拿同一把写锁，旧主节点那时正在提交的事务它一定看得到。
//!
//! 当过主节点、又丢了的不再竞选：内存里的东西旧了，要重启进程。
use super::pg::{connect, pe};
use crate::{Error, Result};
use postgres::error::SqlState;
use postgres::{Client, Config};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError, mpsc};
use std::time::{Duration, Instant};
use tokio::sync::watch;

/// 数据库多久没收到主节点的消息就断开它的连接、放掉锁。
pub(crate) const LEASE: Duration = Duration::from_secs(15);
/// 不是主节点时隔多久争一次锁、看一次主节点在哪。
const CAMPAIGN_EVERY: Duration = Duration::from_millis(500);
/// 主节点隔多久续一次。
const RENEW_EVERY: Duration = Duration::from_secs(2);
/// 主节点这么久没续上就下台（要比 [`LEASE`] 短）。
const STEP_DOWN: Duration = Duration::from_secs(10);
/// 还没当上主节点时连接断了，隔多久再连。
const RECONNECT: Duration = Duration::from_secs(1);

const TABLE: &str = "SET client_min_messages = warning; CREATE TABLE IF NOT EXISTS oad_cluster (id INT PRIMARY KEY CHECK (id = 1), \
     term BIGINT NOT NULL, addr TEXT NOT NULL, token TEXT NOT NULL)";
/// 主节点那把锁：两个 int4 的键，和单进程锁一样按“库 + schema”分。
const KEYS: &str = "hashtext('oad-cluster'), hashtext(coalesce(current_schema(), ''))";

/// 现在的主节点。
#[derive(Clone, PartialEq, Eq)]
pub struct Leader {
    pub term: i64,
    /// 别的节点连它用的地址（`主机:端口`）
    pub addr: String,
    /// 这一任的口令：连它的节点要出示（能读这个库的才知道）
    pub token: String,
}

/// 这个节点看到的情况。
#[derive(Clone, Default, PartialEq, Eq)]
pub struct View {
    /// 还没有过主节点时是 None。主节点刚没了、还没有人接替时是上一任。
    pub leader: Option<Leader>,
    /// 主节点就是这个节点
    pub mine: bool,
}

/// 主节点打开存储时带上：每个写事务核对任期。
#[derive(Clone)]
pub struct Fence {
    pub(crate) sql: String,
    pub(crate) term: i64,
    /// 核对不上过：不再写
    pub(crate) lost: Arc<AtomicBool>,
}

struct Shared {
    view: watch::Sender<View>,
    /// 当上主节点以后：写事务怎么核对
    fence: Mutex<Option<Fence>>,
    /// 上一次续上的时刻（按发出查询的时刻算）
    renewed: Mutex<Instant>,
    lost: AtomicBool,
}

/// 竞选。放掉时（drop）停下线程、放锁，别的节点马上能接替。
pub struct Election {
    shared: Arc<Shared>,
    stop: Option<mpsc::Sender<()>>,
    done: Mutex<mpsc::Receiver<()>>,
}

impl Election {
    /// 开始竞选。`addr` 是别的节点连这个节点用的地址。连不上库时一直重试，不报错。
    pub fn start(url: &str, addr: &str) -> Result<Election> {
        let mut config: Config = url
            .parse()
            .map_err(|e| Error::BadRequest(format!("数据库地址不对：{e}")))?;
        keepalive(&mut config);
        let shared = Arc::new(Shared {
            view: watch::channel(View::default()).0,
            fence: Mutex::new(None),
            renewed: Mutex::new(Instant::now()),
            lost: AtomicBool::new(false),
        });
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let (done_tx, done_rx) = mpsc::channel::<()>();
        let (s, addr) = (shared.clone(), addr.to_string());
        std::thread::Builder::new()
            .name("oad-pg-cluster".into())
            .spawn(move || {
                run(&config, &addr, &s, &stop_rx);
                let _ = done_tx.send(());
            })
            .map_err(|e| Error::Internal(e.to_string()))?;
        Ok(Election {
            shared,
            stop: Some(stop_tx),
            done: Mutex::new(done_rx),
        })
    }

    pub fn watch(&self) -> watch::Receiver<View> {
        self.shared.view.subscribe()
    }

    /// 当上主节点以后，打开存储用的任期校验。
    pub fn fence(&self) -> Option<Fence> {
        lock(&self.shared.fence).clone()
    }

    /// 等到不再是主节点（锁没了、任期被别人加了、太久没续上）。只在当上以后用。
    pub async fn lost(&self) {
        loop {
            if self.shared.lost.load(Ordering::SeqCst)
                || lock(&self.shared.renewed).elapsed() > STEP_DOWN
            {
                return;
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    }
}

impl Drop for Election {
    fn drop(&mut self) {
        drop(self.stop.take());
        // 等线程放完锁（正常是一个来回）；连不上库时最多等 2 秒，连接断了锁也会放
        let _ = lock(&self.done).recv_timeout(Duration::from_secs(2));
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 网络断了、对面没了的时候，查询不会一直卡着：大约半分钟内报错。
pub(crate) fn keepalive(config: &mut Config) {
    config
        .keepalives(true)
        .keepalives_idle(Duration::from_secs(10))
        .keepalives_interval(Duration::from_secs(5))
        .keepalives_retries(3);
}

/// 拿着锁的连接加上租约：对面没了、卡住了，数据库自己断开它。
/// Postgres 14 之前没有 `idle_session_timeout`，只能靠 TCP keepalive（查得出主机没了，查不出进程卡住）。
pub(crate) fn set_lease(c: &mut Client) {
    for (k, v) in [
        ("idle_session_timeout", LEASE.as_millis() as u64),
        ("tcp_keepalives_idle", 5),
        ("tcp_keepalives_interval", 3),
        ("tcp_keepalives_count", 3),
    ] {
        if let Err(e) = c.batch_execute(&format!("SET {k} = {v}")) {
            tracing::warn!("数据库不支持 {k}：{}", pe(e));
        }
    }
}

/// 等一会儿；叫停了返回 true。
fn stopped(stop: &mpsc::Receiver<()>, wait: Duration) -> bool {
    !matches!(
        stop.recv_timeout(wait),
        Err(mpsc::RecvTimeoutError::Timeout)
    )
}

fn run(config: &Config, addr: &str, s: &Shared, stop: &mpsc::Receiver<()>) {
    loop {
        match connect(config).and_then(|mut c| campaign(&mut c, addr, s, stop)) {
            Ok(()) => return,
            Err(e) if s.view.borrow().mine => {
                s.lost.store(true, Ordering::SeqCst);
                tracing::error!("不再是主节点：{e}");
                return;
            }
            Err(e) => tracing::warn!("竞选主节点时和数据库的连接出错，稍后重试：{e}"),
        }
        if stopped(stop, RECONNECT) {
            return;
        }
    }
}

/// 在一条连接上竞选，当上以后一直续。叫停了返回 Ok；连接出错、不再是主节点返回 Err。
fn campaign(c: &mut Client, addr: &str, s: &Shared, stop: &mpsc::Receiver<()>) -> Result<()> {
    set_lease(c);
    let schema: String = c
        .query_one("SELECT quote_ident(current_schema())", &[])
        .map_err(pe)?
        .get(0);
    loop {
        let sent = Instant::now();
        let won: bool = c
            .query_one(&format!("SELECT pg_try_advisory_lock({KEYS})"), &[])
            .map_err(pe)?
            .get(0);
        if won {
            *lock(&s.renewed) = sent;
            break;
        }
        let row = match c.query_opt("SELECT term, addr, token FROM oad_cluster", &[]) {
            // 第一个主节点还没建好表
            Err(e) if e.code() == Some(&SqlState::UNDEFINED_TABLE) => None,
            r => r.map_err(pe)?,
        };
        let leader = row.map(|r| Leader {
            term: r.get(0),
            addr: r.get(1),
            token: r.get(2),
        });
        s.view.send_if_modified(|v| {
            let changed = v.leader != leader;
            v.leader = leader;
            changed
        });
        if stopped(stop, CAMPAIGN_EVERY) {
            return Ok(());
        }
    }
    c.batch_execute(TABLE).map_err(pe)?;
    let token = format!("{:032x}", rand::random::<u128>());
    let term: i64 = c
        .query_one(
            "INSERT INTO oad_cluster (id, term, addr, token) VALUES (1, 1, $1, $2) ON CONFLICT (id) \
             DO UPDATE SET term = oad_cluster.term + 1, addr = excluded.addr, token = excluded.token \
             RETURNING term",
            &[&addr, &token],
        )
        .map_err(pe)?
        .get(0);
    let sql = format!("SELECT term FROM {schema}.oad_cluster");
    *lock(&s.fence) = Some(Fence {
        sql: sql.clone(),
        term,
        lost: Arc::default(),
    });
    s.view.send_replace(View {
        leader: Some(Leader {
            term,
            addr: addr.to_string(),
            token,
        }),
        mine: true,
    });
    tracing::info!(term, "当上主节点");
    let held = format!(
        "SELECT ({sql}) = $1 AND EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND granted \
         AND pid = pg_backend_pid() AND objsubid = 2 \
         AND (classid::bigint, objid::bigint) = (SELECT a::bigint & 4294967295, b::bigint & 4294967295 \
         FROM (SELECT {KEYS}) k(a, b)))"
    );
    loop {
        if stopped(stop, RENEW_EVERY) {
            let _ = c.query_one(&format!("SELECT pg_advisory_unlock({KEYS})"), &[]);
            return Ok(());
        }
        let sent = Instant::now();
        let ok: bool = c.query_one(&held, &[&term]).map_err(pe)?.get(0);
        if !ok {
            return Err(super::instance::superseded());
        }
        *lock(&s.renewed) = sent;
    }
}
