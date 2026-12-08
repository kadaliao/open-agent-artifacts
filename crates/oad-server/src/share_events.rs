//! 公开链接的实时事件：`GET /s/{token}/_/events?page={作品}`（SSE）。只说“什么变了”，不带值、不带是谁，
//! 页面收到以后经公开接口自己重读（那些接口照样查范围、遮掉不给看的）。
//!
//! 事件（`event:` → `data:`）：
//! - `version` → `{ version }`：作品现在的版本。连上时先发一次，之后发了新版本再发；
//! - `state` → `{ key }`：共享状态里这个键变了（作品声明了 state：`/_/state` 能读全部的键）；
//! - `db` → `{ collection, id, rev }`，删了是 `{ collection, id, deleted: true }`：作品数据里 `read: all` 的集合的一行；
//! - `database` → `{ id }`：作品声明了、又在这个分享范围里的库，访客看得到的样子（表结构、视图、看得到的列）变了。
//!   只改了访客看不到的列（人、关联到分享范围外的库……）不发：先比摘要（[`oad_core::Core::share_db_digest`]）；
//! - `resync` → `{}`：一下子变得太多（或者服务器跟不上了），页面把订阅的都重读一遍。只发给看着状态、作品数据的页面。
//!
//! 别的一律不发，连“变了”也不说：分享范围外的页面、库、作品，作品没声明的库，不是 `read: all` 的集合，没声明 state
//! 的作品的状态，写的人是谁。每一样都是访客本来就能从公开接口读到的（[`oad_core::share::LiveScope`]）。
//!
//! 做法：一个分发任务（[`dispatch`]）订阅进程里的事件总线，按每条流登记的作品、库把“变了什么”记进它的待办
//! （同一个键、同一行只记一次），叫醒它。流发之前先确认范围还对：分享改了、撤了（[`oad_core::Core::share_watch`]）、
//! 访问设置变了、作品或者它们的上级挪走了、删了，都马上重新算一遍范围（不在了就结束这条流）；没动静时每分钟也算一遍兜底。
//!
//! 限制：每个 IP（IPv6 按 /64 算）同时最多 [`PER_IP`] 条、整个服务器最多 [`MAX`] 条，超了 429 + `Retry-After`；
//! 每 15 秒一行注释保活；只在连上时算一次请求限流（`OAA_RATE_LIMIT`）。
use crate::AppState;
use crate::client_ip::ClientIp;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::sse::{Event as SseEvent, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use futures_util::StreamExt;
use oad_core::Core;
use oad_core::share::LiveScope;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::convert::Infallible;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::{Notify, watch};

/// 每个 IP（IPv6 按 /64 算）同时最多开几条（[`crate::ServerConfig::public_streams_per_ip`] 的默认值）。
pub const PER_IP: usize = 20;
/// 整个服务器同时最多开几条（[`crate::ServerConfig::public_streams_max`] 的默认值）。
pub const MAX: usize = 1000;
/// 没有别的动静时多久重新算一次范围（兜底：类型换了版本、没发事件的改动）。
const RECHECK: Duration = Duration::from_secs(60);
/// 算范围出错时过多久再试。
const RETRY: Duration = Duration::from_secs(5);
/// 待办里的键、行最多记多少；再多就让页面全部重读（`resync`）。
const PENDING_MAX: usize = 1000;
/// 同一个分享里同一个库的摘要两次算之间至少隔多久：一阵连着改只算几次。
const DIGEST_GAP: Duration = Duration::from_millis(250);
/// 算过的摘要多久不用就扔掉。
const DIGEST_KEEP: Duration = Duration::from_secs(600);
/// 连满了让客户端过多久再来（秒）。
const RETRY_AFTER: u64 = 30;

/// 所有公开事件流：登记、计数、分发、库的摘要。放在 [`AppState`] 里。
pub(crate) struct Streams {
    per_ip: usize,
    max: usize,
    inner: Mutex<Inner>,
    started: OnceLock<()>,
    /// 库 → 代次：库的事件（`db.changed`、`db.schema`）一来就换一个新的（全局递增，不回收），算过的摘要据此知道自己旧了
    gens: Mutex<HashMap<String, u64>>,
    next_gen: AtomicU64,
    /// (分享, 库) → 算过的摘要；同一个分享的访客看到的一样，大家共用
    digests: Mutex<HashMap<(String, String), DigestSlot>>,
}

#[derive(Default)]
struct Inner {
    next: u64,
    regs: HashMap<u64, Arc<Reg>>,
    ips: HashMap<IpKey, usize>,
}

/// 一条流登记的：分发任务按它挑事件。
struct Reg {
    ws: String,
    artifact: String,
    /// 看着的库（按它挑 `db.changed`）、和范围有关的节点（作品、库、分享的页面和中间的上级：挪走、删了要重新算范围）。
    /// 流每次算完范围更新
    route: Mutex<Route>,
    pending: Mutex<Pending>,
    wake: Notify,
}

#[derive(Default)]
struct Route {
    dbs: BTreeSet<String>,
    nodes: HashSet<String>,
}

/// 两次发之间攒下的“什么变了”。
#[derive(Default)]
struct Pending {
    recheck: bool,
    lagged: bool,
    overflow: bool,
    state: BTreeSet<String>,
    /// (集合, 行) → rev（None = 删了）
    rows: BTreeMap<(String, String), Option<i64>>,
    dbs: BTreeSet<String>,
}

impl Pending {
    fn is_empty(&self) -> bool {
        !self.recheck
            && !self.lagged
            && !self.overflow
            && self.state.is_empty()
            && self.rows.is_empty()
            && self.dbs.is_empty()
    }

    fn full(&mut self) {
        if self.state.len() + self.rows.len() > PENDING_MAX {
            self.state.clear();
            self.rows.clear();
            self.overflow = true;
        }
    }

    /// 算范围出错时把拿出来的放回去（下次再发）。
    fn merge(&mut self, o: Pending) {
        self.recheck |= o.recheck;
        self.lagged |= o.lagged;
        self.overflow |= o.overflow;
        self.state.extend(o.state);
        for (k, v) in o.rows {
            self.rows.insert(k, v);
        }
        self.dbs.extend(o.dbs);
        self.full();
    }
}

/// 一个 (分享, 库) 的摘要：算的时候锁着，同时来的流等它算完用同一个结果。
type DigestSlot = Arc<tokio::sync::Mutex<Digest>>;

#[derive(Default)]
struct Digest {
    generation: u64,
    at: Option<Instant>,
    value: Option<String>,
}

/// 按 IP 计数的键：IPv4 一个地址一个，IPv6 按 /64（一台机器常常有一整段）。
#[derive(Clone, Copy, Debug, Hash, PartialEq, Eq)]
enum IpKey {
    V4(Ipv4Addr),
    V6([u8; 8]),
    Unknown,
}

impl IpKey {
    fn of(ip: Option<IpAddr>) -> IpKey {
        match ip.map(|i| i.to_canonical()) {
            Some(IpAddr::V4(a)) => IpKey::V4(a),
            Some(IpAddr::V6(a)) => {
                let mut k = [0; 8];
                k.copy_from_slice(&a.octets()[..8]);
                IpKey::V6(k)
            }
            None => IpKey::Unknown,
        }
    }
}

/// 占着的名额：流结束（访客走了、范围不在了、关机）时还回去。
struct Slot {
    streams: Arc<Streams>,
    id: u64,
    ip: IpKey,
}

impl Drop for Slot {
    fn drop(&mut self) {
        let mut g = self.streams.inner.lock().unwrap();
        g.regs.remove(&self.id);
        if let Some(n) = g.ips.get_mut(&self.ip) {
            *n -= 1;
            if *n == 0 {
                g.ips.remove(&self.ip);
            }
        }
    }
}

impl Streams {
    pub(crate) fn new(per_ip: usize, max: usize) -> Streams {
        Streams {
            per_ip,
            max,
            inner: Mutex::default(),
            started: OnceLock::new(),
            gens: Mutex::default(),
            next_gen: AtomicU64::new(0),
            digests: Mutex::default(),
        }
    }

    /// 第一条流来的时候起分发任务（先订阅再起，中间的事件不会漏）。
    fn start(self: &Arc<Self>, core: &Arc<Core>) {
        self.started.get_or_init(|| {
            let rx = core.events.subscribe();
            tokio::spawn(dispatch(core.clone(), self.clone(), rx));
        });
    }

    /// 占一个名额；满了是 None。
    fn register(self: &Arc<Self>, ip: IpKey, ws: &str, artifact: &str) -> Option<(Arc<Reg>, Slot)> {
        let mut g = self.inner.lock().unwrap();
        let n = g.ips.get(&ip).copied().unwrap_or(0);
        if g.regs.len() >= self.max || n >= self.per_ip {
            return None;
        }
        g.next += 1;
        let id = g.next;
        let reg = Arc::new(Reg {
            ws: ws.to_string(),
            artifact: artifact.to_string(),
            route: Mutex::default(),
            // 第一次先算范围再发
            pending: Mutex::new(Pending {
                recheck: true,
                ..Default::default()
            }),
            wake: Notify::new(),
        });
        reg.wake.notify_one();
        g.regs.insert(id, reg.clone());
        *g.ips.entry(ip).or_default() += 1;
        Some((
            reg,
            Slot {
                streams: self.clone(),
                id,
                ip,
            },
        ))
    }

    fn gen_of(&self, db: &str) -> u64 {
        self.gens.lock().unwrap().get(db).copied().unwrap_or(0)
    }

    /// 一条事件记进关心它的流的待办。不查库：只按登记的作品、库、节点挑。
    fn route(&self, ev: &oad_core::Event) {
        let d = &ev.data;
        let db = match ev.name {
            "db.changed" | "db.schema" => d["db_id"].as_str(),
            _ => None,
        };
        if let Some(db) = db {
            let g = self.next_gen.fetch_add(1, Ordering::SeqCst) + 1;
            self.gens.lock().unwrap().insert(db.to_string(), g);
        }
        let page = d["page_id"].as_str();
        let g = self.inner.lock().unwrap();
        for r in g.regs.values().filter(|r| r.ws == ev.workspace_id) {
            let mine = page == Some(r.artifact.as_str());
            let mut p = r.pending.lock().unwrap();
            let hit = match ev.name {
                "artifact.state" if mine => match d["key"].as_str() {
                    Some(k) => {
                        p.state.insert(k.to_string());
                        true
                    }
                    None => false,
                },
                "artifact.db" if mine => match (d["collection"].as_str(), d["id"].as_str()) {
                    (Some(c), Some(id)) => {
                        let rev = if d["deleted"] == true {
                            None
                        } else {
                            d["rev"].as_i64()
                        };
                        p.rows.insert((c.to_string(), id.to_string()), rev);
                        true
                    }
                    _ => false,
                },
                // 新版本：版本号、声明（能力可能跟着变）都重新读
                "artifact.version" if mine => {
                    p.recheck = true;
                    true
                }
                "db.changed" | "db.schema" => match db {
                    Some(db) if r.route.lock().unwrap().dbs.contains(db) => {
                        p.dbs.insert(db.to_string());
                        true
                    }
                    _ => false,
                },
                // 作品、库、分享的页面或者中间的上级挪走了、删了：范围可能变了
                "page.moved" | "page.deleted" | "page.purged" | "page.updated" => {
                    let id = d["id"].as_str().unwrap_or_default();
                    let hit = r.route.lock().unwrap().nodes.contains(id)
                        && (ev.name != "page.updated" || id == r.artifact);
                    p.recheck |= hit;
                    hit
                }
                _ => false,
            };
            p.full();
            drop(p);
            if hit {
                r.wake.notify_one();
            }
        }
    }

    /// 分发任务落下了事件：每条流都重新算范围、比库的摘要；看着状态、作品数据的让页面全部重读。
    fn lagged(&self) {
        let g = self.inner.lock().unwrap();
        for r in g.regs.values() {
            let mut p = r.pending.lock().unwrap();
            p.lagged = true;
            p.recheck = true;
            drop(p);
            r.wake.notify_one();
        }
    }

    /// 一个分享里一个库访客看得到的样子的摘要：同一个分享的流共用，库没变（代次一样）就用算过的；
    /// 两次算之间至少隔 [`DIGEST_GAP`]。不在范围里了、出错了是 None。
    async fn digest(&self, core: &Core, sc: &LiveScope, db: &str) -> Option<String> {
        let slot = self
            .digests
            .lock()
            .unwrap()
            .entry((sc.share.id.clone(), db.to_string()))
            .or_default()
            .clone();
        let mut d = slot.lock().await;
        if d.at.is_some() && d.generation == self.gen_of(db) {
            return d.value.clone();
        }
        if let Some(at) = d.at {
            let since = at.elapsed();
            if since < DIGEST_GAP {
                tokio::time::sleep(DIGEST_GAP - since).await;
            }
        }
        // 等的时候又来的改动也算进去
        let generation = self.gen_of(db);
        let at = Instant::now();
        match core.share_db_digest(&sc.share, &sc.root, db).await {
            Ok(v) => {
                d.generation = generation;
                d.at = Some(at);
                d.value = v.clone();
                v
            }
            Err(e) => {
                tracing::warn!(db, "算公开链接里库的摘要失败：{e}");
                None
            }
        }
    }

    /// 扔掉很久没算过的摘要。
    fn tidy(&self) {
        self.digests
            .lock()
            .unwrap()
            .retain(|_, s| match s.try_lock() {
                Ok(d) => d.at.is_some_and(|a| a.elapsed() < DIGEST_KEEP),
                Err(_) => true,
            });
    }
}

/// 分发任务：订阅事件总线，按登记的范围记进各条流的待办。关机时结束。
async fn dispatch(
    core: Arc<Core>,
    streams: Arc<Streams>,
    mut rx: tokio::sync::broadcast::Receiver<oad_core::Event>,
) {
    let stop = core.on_shutdown();
    tokio::pin!(stop);
    let mut tidy = tokio::time::interval(Duration::from_secs(60));
    loop {
        tokio::select! {
            _ = &mut stop => return,
            _ = tidy.tick() => streams.tidy(),
            ev = rx.recv() => match ev {
                Ok(ev) => streams.route(&ev),
                Err(RecvError::Lagged(_)) => streams.lagged(),
                Err(RecvError::Closed) => return,
            },
        }
    }
}

/// 一条流的状态（SSE 响应的 body 拿着它；访客断开时跟着扔掉，名额还回去）。
struct Live {
    core: Arc<Core>,
    streams: Arc<Streams>,
    reg: Arc<Reg>,
    _slot: Slot,
    token: String,
    page: Option<String>,
    scope: Option<LiveScope>,
    /// 告诉过的版本
    version: i64,
    /// 告诉过的每个库的样子（摘要）
    dbs: HashMap<String, Option<String>>,
    shares: watch::Receiver<u64>,
    access: watch::Receiver<u64>,
    next_check: tokio::time::Instant,
    out: VecDeque<SseEvent>,
}

fn sse(name: &'static str, data: Value) -> SseEvent {
    SseEvent::default()
        .event(name)
        .json_data(&data)
        .unwrap_or_default()
}

impl Live {
    /// 等到有东西要发（或者流该结束了：None）。
    async fn next(mut self) -> Option<(Result<SseEvent, Infallible>, Live)> {
        loop {
            if let Some(e) = self.out.pop_front() {
                return Some((Ok(e), self));
            }
            let mut recheck = false;
            tokio::select! {
                biased;
                r = self.shares.changed() => {
                    r.ok()?;
                    recheck = true;
                }
                r = self.access.changed() => {
                    r.ok()?;
                    recheck = true;
                }
                _ = self.reg.wake.notified() => {}
                _ = tokio::time::sleep_until(self.next_check) => recheck = true,
            }
            let p = std::mem::take(&mut *self.reg.pending.lock().unwrap());
            if p.is_empty() && !recheck {
                continue;
            }
            if recheck || p.recheck || p.lagged || self.scope.is_none() {
                match self
                    .core
                    .live_scope(&self.token, self.page.as_deref())
                    .await
                {
                    Ok(Some(sc)) => {
                        self.set_scope(sc).await;
                        self.next_check = tokio::time::Instant::now() + RECHECK;
                    }
                    // 分享撤了、根页面没了、作品不在分享里了：结束
                    Ok(None) => return None,
                    Err(e) => {
                        tracing::warn!(artifact = %self.reg.artifact, "公开链接的事件流检查范围失败：{e}");
                        self.reg.pending.lock().unwrap().merge(p);
                        self.next_check = tokio::time::Instant::now() + RETRY;
                        continue;
                    }
                }
            }
            self.flush(p).await;
        }
    }

    /// 新算出来的范围：更新分发用的库和节点；新进来的库先记下现在的样子（之后变了才说）。
    async fn set_scope(&mut self, sc: LiveScope) {
        let mut nodes: HashSet<String> = HashSet::new();
        nodes.insert(sc.root.id.clone());
        for id in std::iter::once(&sc.artifact.id).chain(&sc.databases) {
            nodes.insert(id.clone());
            if let Ok(anc) = self.core.storage.ancestors(id).await {
                // 到分享的页面为止（再往上的挪动不影响范围）
                for a in anc {
                    let stop = a == sc.root.id;
                    nodes.insert(a);
                    if stop {
                        break;
                    }
                }
            }
        }
        {
            let mut r = self.reg.route.lock().unwrap();
            r.dbs = sc.databases.clone();
            r.nodes = nodes;
        }
        self.dbs.retain(|db, _| sc.databases.contains(db));
        for db in &sc.databases {
            if !self.dbs.contains_key(db) {
                let d = self.streams.digest(&self.core, &sc, db).await;
                self.dbs.insert(db.clone(), d);
            }
        }
        self.scope = Some(sc);
    }

    /// 按（刚确认过的）范围把待办变成事件。
    async fn flush(&mut self, p: Pending) {
        let Some(sc) = self.scope.clone() else {
            return;
        };
        if sc.version > self.version {
            self.version = sc.version;
            self.out
                .push_back(sse("version", json!({ "version": sc.version })));
        }
        let rows = sc.state || !sc.collections.is_empty();
        if (p.overflow || p.lagged) && rows {
            self.out.push_back(sse("resync", json!({})));
        } else {
            if sc.state {
                for key in p.state {
                    self.out.push_back(sse("state", json!({ "key": key })));
                }
            }
            for ((collection, id), rev) in p.rows {
                if !sc.collections.contains(&collection) {
                    continue;
                }
                let data = match rev {
                    Some(rev) => json!({ "collection": collection, "id": id, "rev": rev }),
                    None => json!({ "collection": collection, "id": id, "deleted": true }),
                };
                self.out.push_back(sse("db", data));
            }
        }
        let dbs: Vec<String> = if p.lagged {
            sc.databases.iter().cloned().collect()
        } else {
            p.dbs
                .into_iter()
                .filter(|d| sc.databases.contains(d))
                .collect()
        };
        for db in dbs {
            let d = self.streams.digest(&self.core, &sc, &db).await;
            if d.is_some() && self.dbs.get(&db) != Some(&d) {
                self.dbs.insert(db.clone(), d);
                self.out.push_back(sse("database", json!({ "id": db })));
            }
        }
    }
}

#[derive(Deserialize)]
pub(crate) struct EventsQuery {
    /// 带子页面的分享里的作品
    page: Option<String>,
}

fn refuse(code: StatusCode, err: &'static str, msg: &str, retry: Option<u64>) -> Response {
    let mut r = crate::ApiError::new(code, err, msg).into_response();
    if let Some(s) = retry {
        r.headers_mut()
            .insert(header::RETRY_AFTER, HeaderValue::from(s));
    }
    r
}

/// `GET /s/{token}/_/events?page=`：见模块说明。分享无效、不是作品 404；连满了 429。
pub(crate) async fn events(
    State(s): State<AppState>,
    Path(token): Path<String>,
    Query(q): Query<EventsQuery>,
    ext: axum::http::Extensions,
) -> Response {
    let gone = || {
        refuse(
            StatusCode::NOT_FOUND,
            "not_found",
            "分享链接无效或已关闭",
            None,
        )
    };
    let (root, target) = match s.core.open_share(&token, q.page.as_deref()).await {
        Ok((_, root, target)) => (root, target),
        Err(oad_core::Error::NotFound(_)) => return gone(),
        Err(e) => return crate::ApiError::from(e).into_response(),
    };
    if target.kind != oad_core::artifacts::KIND {
        return gone();
    }
    // 先订阅再登记：这之后的改动都看得到；第一次发之前先算一遍范围（登记时已经记了要算）
    let shares = s.core.share_watch();
    let access = s.core.access_watch(&root.workspace_id);
    let streams = s.live.clone();
    streams.start(&s.core);
    let ip = IpKey::of(ext.get::<ClientIp>().map(|c| c.0));
    let Some((reg, slot)) = streams.register(ip, &root.workspace_id, &target.id) else {
        return refuse(
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_streams",
            "公开链接的实时更新连得太多了，稍后再试",
            Some(RETRY_AFTER),
        );
    };
    let st = Live {
        core: s.core.clone(),
        streams,
        reg,
        _slot: slot,
        token,
        page: q.page,
        scope: None,
        version: 0,
        dbs: HashMap::new(),
        shares,
        access,
        next_check: tokio::time::Instant::now() + RECHECK,
        out: VecDeque::new(),
    };
    let stream = futures_util::stream::unfold(st, Live::next);
    // 先发一行注释：响应头马上出去（经代理时客户端不用等第一个事件）；关机时结束
    let hello = futures_util::stream::once(async { Ok(SseEvent::default().comment("ok")) });
    let stream = hello.chain(stream).take_until(s.core.on_shutdown());
    let mut r = Sse::new(stream)
        .keep_alive(KeepAlive::default())
        .into_response();
    let h: &mut HeaderMap = r.headers_mut();
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    h.insert("x-accel-buffering", HeaderValue::from_static("no"));
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ip_keys() {
        let k = |s: &str| IpKey::of(Some(s.parse().unwrap()));
        assert_eq!(k("203.0.113.9"), k("::ffff:203.0.113.9"));
        assert_ne!(k("203.0.113.9"), k("203.0.113.10"));
        // 同一个 /64 算一个
        assert_eq!(k("2001:db8:1:2::1"), k("2001:db8:1:2:ffff::9"));
        assert_ne!(k("2001:db8:1:2::1"), k("2001:db8:1:3::1"));
        assert_eq!(IpKey::of(None), IpKey::Unknown);
    }

    #[test]
    fn pending_overflows_into_resync() {
        let mut p = Pending::default();
        for i in 0..=PENDING_MAX {
            p.state.insert(format!("k{i}"));
        }
        p.full();
        assert!(p.overflow && p.state.is_empty());
        let mut q = Pending::default();
        q.merge(p);
        assert!(q.overflow && !q.is_empty());
    }
}
