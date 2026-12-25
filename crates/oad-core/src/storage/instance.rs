//! 单进程锁（docs/m5-contract.md §9“单进程”）：一个数据库只给一个服务器进程用。
//!
//! 树锁（[`crate::Core::tree_lock`]）、`Media` 的按哈希的锁、同步中心里打开着的文档、数据目录里的搜索索引、访问索引的缓存、
//! SSE 事件都只在本进程有效。两个进程连同一个库，它们挡住的竞争（私密页漏出去、刚重传的内容被删）会重新出现。
//! 所以不把这些锁做成跨进程的，而是打开存储时拿一把跨进程的锁，拿不到就不启动：
//!
//! - SQLite：数据目录（数据库文件所在的目录）里 `.lock` 文件上的独占文件锁（`File::try_lock`）。锁跟着文件句柄，
//!   句柄关掉（存储关掉、进程退出）就放了。句柄放在写线程里，排着的写都做完、连接关掉以后才放。
//! - Postgres：一条池子外的连接拿着会话级的 advisory 锁，键是两个 int4：`hashtext('oad-instance')` 和
//!   `hashtext(current_schema())`（advisory 锁本来就按库分，所以是“库 + schema”）。写事务排队用的是一个 bigint 的那种
//!   （`pg_advisory_xact_lock(hashtext(current_schema()))`），两种键在 Postgres 里是分开的两个空间（`pg_locks.objsubid`
//!   一个是 1、一个是 2），不会互相挡。见 [`super::pg`]。
//!
//! 拿不到时每隔一会儿再试，最多等 [`InstanceLock::DEFAULT_WAIT`]（重启时旧进程可能还在存页面、关连接），每隔几秒打一条日志；
//! 还拿不到就报 [`busy_pg`] / [`busy_dir`]，不启动。
use crate::{Error, Result};
use std::time::{Duration, Instant};

/// 打开存储时怎么拿单进程锁。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InstanceLock {
    /// 服务器：拿锁；被占着时每隔一会儿再试，最多等这么久，还拿不到就报错。
    Wait(Duration),
    /// 一次性的命令（命令行的 `user add`、`file unowned`、`file claim`）：只试一次、不等。
    /// 拿到了（没有服务器在用）就拿着，直到存储关掉，需要时照常升级表结构；
    /// 拿不到（服务器在跑）也打开，但不升级表结构，库的版本和这个程序对不上时报错。
    /// 只给不在内存里留状态、只读写服务器每次都从库里取的数据的命令用：不要用它开 `Core`。
    Shared,
}

impl InstanceLock {
    /// 服务器默认最多等多久。
    pub const DEFAULT_WAIT: Duration = Duration::from_secs(30);
}

impl Default for InstanceLock {
    fn default() -> Self {
        InstanceLock::Wait(Self::DEFAULT_WAIT)
    }
}

/// 等锁时隔多久再试一次。
const RETRY_EVERY: Duration = Duration::from_millis(200);
/// 等锁时隔多久打一条日志。
const LOG_EVERY: Duration = Duration::from_secs(5);

/// Postgres 的库 + schema 被别的进程占着（等到时间也没拿到）。不带地址、密码。
pub(crate) fn busy_pg(db: &str, schema: &str) -> Error {
    Error::coded(
        503,
        "instance_locked",
        format!(
            "另一个服务器进程正在用这个数据库（库 {db}，schema {schema}）。一个数据库只支持一个服务器进程：先停掉另一个进程再启动"
        ),
        serde_json::Value::Null,
    )
}

/// SQLite 的数据目录被别的进程占着（等到时间也没拿到）。
pub(crate) fn busy_dir(dir: &str) -> Error {
    Error::coded(
        503,
        "instance_locked",
        format!(
            "另一个服务器进程正在用这个数据目录（{dir}）。一个数据库只支持一个服务器进程：先停掉另一个进程再启动"
        ),
        serde_json::Value::Null,
    )
}

/// 一次性命令（[`InstanceLock::Shared`]）没拿到锁，库的表结构版本又和这个程序的不一样：不能在服务器底下升级表结构。
pub(crate) fn version_mismatch(have: i64, want: usize) -> Error {
    Error::coded(
        409,
        "instance_version",
        format!(
            "服务器进程正在用这个数据库，库的表结构是第 {have} 版，这个程序要第 {want} 版：用和服务器同一个版本的程序运行这个命令，或者先停掉服务器"
        ),
        serde_json::Value::Null,
    )
}

/// 拿着锁的连接断了（Postgres）：不再写。
pub(crate) fn lost(db: &str, schema: &str) -> Error {
    Error::coded(
        503,
        "instance_lock_lost",
        format!(
            "和数据库的连接断了，这个进程不再拿着库 {db}（schema {schema}）的单进程锁，已停止写入：重启服务器进程"
        ),
        serde_json::Value::Null,
    )
}

/// 集群里别的节点接替了（任期对不上，见 [`super::cluster`]）：不再写。
pub(crate) fn superseded() -> Error {
    Error::coded(
        503,
        "instance_lock_lost",
        "集群里别的节点接替了这个节点，这个进程已停止写入：重启服务器进程".to_string(),
        serde_json::Value::Null,
    )
}

/// 拿锁：`try_once` 返回 Ok(true) 是拿到了、Ok(false) 是被占着。
/// 返回 Ok(true) 拿到了；Ok(false) 只在 [`InstanceLock::Shared`] 时出现（被占着，不等）。
/// `Wait` 等到时间还被占着时返回 `busy()`；`gone()` 为 true 时（等结果的一方不等了）不再试，返回 Ok(false)。
pub(crate) fn acquire(
    lock: InstanceLock,
    what: &str,
    mut try_once: impl FnMut() -> Result<bool>,
    busy: impl FnOnce() -> Error,
    mut gone: impl FnMut() -> bool,
) -> Result<bool> {
    let max = match lock {
        InstanceLock::Shared => return try_once(),
        InstanceLock::Wait(d) => d,
    };
    let start = Instant::now();
    let mut logged: Option<Instant> = None;
    loop {
        if try_once()? {
            if logged.is_some() {
                tracing::info!(
                    "拿到了单进程锁（{what}），等了 {:.1} 秒",
                    start.elapsed().as_secs_f64()
                );
            }
            return Ok(true);
        }
        let waited = start.elapsed();
        if waited >= max {
            return Err(busy());
        }
        match logged {
            // 头一秒不说：同一个进程里刚关掉的旧存储放锁要几毫秒，别报成“另一个进程”
            None if waited < Duration::from_secs(1) => {}
            None => {
                tracing::warn!(
                    "另一个服务器进程正在用这个数据库（{what}），等它退出，最多等 {} 秒",
                    max.as_secs()
                );
                logged = Some(Instant::now());
            }
            Some(t) if t.elapsed() >= LOG_EVERY => {
                tracing::warn!(
                    "还在等另一个服务器进程退出（{what}）：已等 {} 秒",
                    waited.as_secs()
                );
                logged = Some(Instant::now());
            }
            Some(_) => {}
        }
        std::thread::sleep(RETRY_EVERY.min(max - waited));
        if gone() {
            return Ok(false);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn waits_then_gives_up() {
        let tries = Cell::new(0);
        let t = Instant::now();
        let r = acquire(
            InstanceLock::Wait(Duration::from_millis(500)),
            "x",
            || {
                tries.set(tries.get() + 1);
                Ok(false)
            },
            || busy_dir("x"),
            || false,
        );
        assert!(matches!(
            r,
            Err(Error::Coded {
                code: "instance_locked",
                ..
            })
        ));
        assert!(t.elapsed() >= Duration::from_millis(500));
        assert!(tries.get() >= 3, "重试了 {} 次", tries.get());
    }

    #[test]
    fn gets_it_after_a_while() {
        let tries = Cell::new(0);
        let r = acquire(
            InstanceLock::Wait(Duration::from_secs(5)),
            "x",
            || {
                tries.set(tries.get() + 1);
                Ok(tries.get() >= 3)
            },
            || busy_dir("x"),
            || false,
        );
        assert!(r.unwrap());
        assert_eq!(tries.get(), 3);
    }

    #[test]
    fn shared_tries_once() {
        let tries = Cell::new(0);
        let r = acquire(
            InstanceLock::Shared,
            "x",
            || {
                tries.set(tries.get() + 1);
                Ok(false)
            },
            || busy_dir("x"),
            || false,
        );
        assert!(!r.unwrap());
        assert_eq!(tries.get(), 1);
    }
}
