//! 测试钩子：让“先检查、后写入”的操作在两步之间停一下，测试用它稳定地复现竞态（M5 安全修复第二轮）。
//!
//! 平时一个钩子都没挂，[`Pauses::at`] 只读一个原子变量就返回。测试里 [`Pauses::arm`] 挂上一个，
//! 操作走到那里时停下（[`Pause::reached`] 返回），等测试 [`Pause::release`] 以后接着做。每个钩子只停一次。
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::Notify;

/// 钩子的名字（操作里停的位置）。
pub mod at {
    /// 放回：检查完上级在不在、复制完原来的设置，写库之前。
    pub const RESTORE_WRITE: &str = "restore.write";
    /// 改访问设置：检查完权限和“会不会把自己锁在外面”，写库之前。
    pub const ACCESS_WRITE: &str = "access.write";
    /// 彻底删除：库里删完了，从文件存储里删没人用的内容之前（M5 安全修复第三轮：这时已经放开了树锁）。
    pub const BLOB_DELETE: &str = "purge.blobs";
}

#[derive(Default)]
pub struct Pauses {
    armed: AtomicBool,
    points: Mutex<HashMap<String, Arc<Pause>>>,
}

#[derive(Default)]
pub struct Pause {
    reached: Notify,
    release: Notify,
}

impl Pause {
    /// 等操作走到钩子那里。
    pub async fn reached(&self) {
        self.reached.notified().await
    }

    /// 让停着的操作接着做（还没走到也行，走到时不再停）。
    pub fn release(&self) {
        self.release.notify_one()
    }
}

impl Pauses {
    /// 挂一个钩子：下一次走到 `name` 时停下。
    pub fn arm(&self, name: &str) -> Arc<Pause> {
        let p = Arc::new(Pause::default());
        self.points
            .lock()
            .unwrap()
            .insert(name.to_string(), p.clone());
        self.armed.store(true, Ordering::SeqCst);
        p
    }

    /// 操作里的停点。
    pub(crate) async fn at(&self, name: &str) {
        if !self.armed.load(Ordering::Relaxed) {
            return;
        }
        let p = self.points.lock().unwrap().remove(name);
        if let Some(p) = p {
            p.reached.notify_one();
            p.release.notified().await;
        }
    }
}
