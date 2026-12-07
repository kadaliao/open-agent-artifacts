//! 单进程锁（SQLite）：同一个数据目录只能有一个打开着的存储，等一会儿还拿不到就报错；关掉以后能马上再开；
//! 不同的数据目录互不影响；一次性命令（`Shared`）不等。Postgres 的在 storage_pg.rs。
use oad_core::storage::InstanceLock;
use oad_core::storage::sqlite::Sqlite;
use oad_core::{AuthConfig, Core, Error, HubConfig, Storage};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

const SHORT: InstanceLock = InstanceLock::Wait(Duration::from_millis(600));

async fn open(dir: &Path, lock: InstanceLock) -> oad_core::Result<Sqlite> {
    let db = dir.join("oad.db");
    // 等锁会阻塞线程：不占运行时（旧的存储可能要靠运行时收尾才放锁）
    tokio::task::spawn_blocking(move || Sqlite::open_with(db, lock))
        .await
        .unwrap()
}

fn shown(dir: &Path) -> String {
    std::fs::canonicalize(dir).unwrap().display().to_string()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn second_core_on_same_dir_fails_until_first_is_dropped() {
    let dir = tempfile::tempdir().unwrap();
    let storage: Arc<dyn Storage> = Arc::new(open(dir.path(), SHORT).await.unwrap());
    let core = Core::open(storage, AuthConfig::None, HubConfig::default())
        .await
        .unwrap();

    // 第二个：重试一会儿（这里 0.6 秒，服务器默认 30 秒）还拿不到，报错说清楚是哪个数据目录
    let t = Instant::now();
    let e = open(dir.path(), SHORT)
        .await
        .err()
        .expect("第二个应该打不开");
    assert!(
        t.elapsed() >= Duration::from_millis(600),
        "{:?}",
        t.elapsed()
    );
    assert!(
        matches!(
            &e,
            Error::Coded {
                code: "instance_locked",
                ..
            }
        ),
        "{e:?}"
    );
    let msg = e.to_string();
    assert!(
        msg.contains("另一个服务器进程正在用这个数据目录")
            && msg.contains(&shown(dir.path()))
            && msg.contains("一个数据库只支持一个服务器进程"),
        "{msg}"
    );
    let en = oad_core::i18n::translate(&[oad_core::i18n::CORE], oad_core::i18n::Lang::En, &msg);
    assert!(
        en.starts_with("Another server process is already using this data directory (")
            && en.contains("Only one server process per database is supported"),
        "{en}"
    );
    // 第一个照常能写
    core.storage.create_workspace("还能写").await.unwrap();

    // 关掉、放掉以后马上能再开（写线程收尾后放锁，不用等 30 秒）
    core.shutdown().await;
    drop(core);
    let t = Instant::now();
    let storage: Arc<dyn Storage> = Arc::new(
        open(dir.path(), InstanceLock::Wait(Duration::from_secs(10)))
            .await
            .unwrap(),
    );
    assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
    let core = Core::open(storage, AuthConfig::None, HubConfig::default())
        .await
        .unwrap();
    assert!(
        core.storage
            .workspaces()
            .await
            .unwrap()
            .iter()
            .any(|w| w.name == "还能写")
    );
    core.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn different_dirs_do_not_block_each_other() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let sa = open(a.path(), SHORT).await.unwrap();
    let t = Instant::now();
    let sb = open(b.path(), SHORT).await.unwrap();
    assert!(
        t.elapsed() < Duration::from_millis(500),
        "{:?}",
        t.elapsed()
    );
    sa.create_workspace("a").await.unwrap();
    sb.create_workspace("b").await.unwrap();
    // 锁文件在各自的数据目录里
    assert!(a.path().join(".lock").exists() && b.path().join(".lock").exists());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn shared_does_not_wait() {
    let dir = tempfile::tempdir().unwrap();
    // 没有服务器：Shared 拿到锁、拿着（这时服务器来了要等）
    let cli = open(dir.path(), InstanceLock::Shared).await.unwrap();
    assert!(open(dir.path(), SHORT).await.is_err());
    drop(cli);
    let server = open(dir.path(), InstanceLock::Wait(Duration::from_secs(10)))
        .await
        .unwrap();

    // 服务器在跑：Shared 只试一次、不等，照样打开，读写服务器每次都从库里取的数据
    let t = Instant::now();
    let cli = open(dir.path(), InstanceLock::Shared).await.unwrap();
    assert!(
        t.elapsed() < Duration::from_millis(500),
        "{:?}",
        t.elapsed()
    );
    let ws = cli.create_workspace("命令行建的").await.unwrap();
    assert_eq!(
        server.workspace(&ws.id).await.unwrap().unwrap().name,
        "命令行建的"
    );
    drop(cli);

    // 服务器在跑、库的表结构版本和程序对不上：不在服务器底下升级，报错
    let c = rusqlite::Connection::open(dir.path().join("oad.db")).unwrap();
    let v: i64 = c
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    c.pragma_update(None, "user_version", v - 1).unwrap();
    let e = open(dir.path(), InstanceLock::Shared).await.err().unwrap();
    assert!(
        matches!(
            &e,
            Error::Coded {
                code: "instance_version",
                ..
            }
        ),
        "{e:?}"
    );
    let v2: i64 = c
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    assert_eq!(v2, v - 1, "没有升级");
    c.pragma_update(None, "user_version", v).unwrap();
    drop(server);
}
