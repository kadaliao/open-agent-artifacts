//! 集群（`OAA_CLUSTER_ADVERTISE`）：几个节点配同一个 Postgres 库、同一个 S3，连哪个节点都一样用。
//!
//! 同一时刻只有一个主节点（选主、租约、任期校验见 [`oad_core::storage::cluster`]）。主节点开 `Core`，在自己的端口上直接服务；
//! 别的节点把收到的每个 TCP 连接原样转给主节点的集群端口，所以网页、接口、MCP、SSE、协作的 WebSocket 都不用分别处理，
//! 同一页的正文、光标、在线状态也只有主节点上那一份。
//!
//! - 转发的连接开头先发一段 [`Hello`]：这一任的口令、哪个节点、客户端的地址（主节点按它算请求方的 IP）。之后就是原来的字节。
//! - 换了主节点：转给上一任的连接都断开，客户端重连。还没有主节点（正在接替）时新来的连接最多等 [`HOLD`]，等不到回 503。
//! - 节点之间互相报活：另一头的机器没了、网络断了（TCP 自己要很久才发现），[`DEAD`] 之后断开经过它的连接，
//!   主节点像平常断线一样清掉这些连接的光标和在线状态。
//! - 不再是主节点：服务停掉、报错，命令行的 `serve` 退出，由守护进程重启，回来当普通节点。
use crate::Env;
use axum::Router;
use axum::serve::{Listener, ListenerExt};
use oad_core::storage::cluster::{Election, Fence, Leader, View};
use std::collections::HashMap;
use std::io;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt, DuplexStream, copy_bidirectional, duplex};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::{Instant, sleep, sleep_until, timeout};
use tracing::{info, warn};

/// 没有主节点时，新来的连接最多等这么久。
const HOLD: Duration = Duration::from_secs(10);
/// 连主节点、发和收开头那一段，最多这么久。
const HANDSHAKE: Duration = Duration::from_secs(5);
/// 隔多久报一次活。
const BEAT: Duration = Duration::from_secs(2);
/// 这么久没收到另一头报活，就当它没了。
const DEAD: Duration = Duration::from_secs(10);
/// 开头那一段最长多少字节。
const HELLO_MAX: usize = 1024;

pub(crate) struct Config {
    /// 别的节点连这个节点用的地址
    advertise: String,
    /// 集群端口监听在哪
    listen: String,
}

impl Config {
    /// 没设 `OAA_CLUSTER_ADVERTISE` 是 None（单个节点，默认）。
    pub(crate) fn from_env(env: &Env) -> Result<Option<Config>, String> {
        let Some(advertise) = env.get("OAA_CLUSTER_ADVERTISE") else {
            return Ok(None);
        };
        let advertise = advertise.trim().to_string();
        let port = advertise
            .rsplit_once(':')
            .filter(|(h, _)| !h.is_empty() && !h.contains('/'))
            .and_then(|(_, p)| p.parse::<u16>().ok())
            .filter(|p| *p != 0)
            .ok_or("OAA_CLUSTER_ADVERTISE 要是 主机:端口，比如 10.0.0.1:8849")?;
        if !crate::uses_postgres(env) {
            return Err("集群要用 Postgres：设 OAA_DATABASE_URL=postgres://…".into());
        }
        if env.get("OAA_BLOB_URL").is_none() {
            return Err("集群里上传的文件要放在 S3 兼容的存储：设 OAA_BLOB_URL=s3://…".into());
        }
        let listen = env
            .get("OAA_CLUSTER_LISTEN")
            .unwrap_or_else(|| format!("0.0.0.0:{port}"));
        Ok(Some(Config { advertise, listen }))
    }

    /// 占好集群端口、开始竞选。
    pub(crate) async fn join(self, env: &Env) -> Result<Node, String> {
        let url = env.get("OAA_DATABASE_URL").unwrap_or_default();
        let peers = TcpListener::bind(&self.listen)
            .await
            .map_err(|e| format!("监听 {}（OAA_CLUSTER_LISTEN）失败：{e}", self.listen))?;
        let election = Election::start(&url, &self.advertise).map_err(|e| e.to_string())?;
        info!(advertise = %self.advertise, "集群模式");
        Ok(Node {
            advertise: self.advertise,
            peers,
            election,
        })
    }
}

pub(crate) struct Node {
    advertise: String,
    peers: TcpListener,
    election: Election,
}

impl Node {
    /// 先当普通节点，轮到了就用 `build` 建好服务、当主节点，直到叫停（`stopped`）或者出错。
    pub(crate) async fn run<F>(
        self,
        front: TcpListener,
        stopped: oneshot::Receiver<()>,
        build: impl FnOnce(Fence) -> F,
    ) -> io::Result<()>
    where
        F: Future<Output = Result<Router, String>>,
    {
        let (tx, mut stop) = watch::channel(false);
        tokio::spawn(async move {
            let _ = stopped.await;
            tx.send_replace(true);
        });
        if !self.follow(&front, &mut stop).await {
            return Ok(());
        }
        let Some(fence) = self.election.fence() else {
            return Err(io::Error::other("当上了主节点，没有任期"));
        };
        let app = build(fence).await.map_err(io::Error::other)?;
        self.lead(front, app, stop).await
    }

    /// 不是主节点时：把连接转给主节点。当上主节点返回 true，叫停返回 false。
    async fn follow(&self, front: &TcpListener, stop: &mut watch::Receiver<bool>) -> bool {
        let link = Arc::new(Link {
            node: self.advertise.clone(),
            view: self.election.watch(),
            alive: Alive::default(),
        });
        let beat = tokio::spawn(beat(link.clone()));
        let mut view = self.election.watch();
        let promoted = loop {
            tokio::select! {
                _ = until(stop, |s| *s) => break false,
                ok = until(&mut view, |v| v.mine) => break ok,
                c = front.accept() => match c {
                    Ok((client, peer)) => {
                        tokio::spawn(forward(link.clone(), client, peer));
                    }
                    Err(e) => {
                        warn!("接受连接失败：{e}");
                        sleep(Duration::from_secs(1)).await;
                    }
                },
            }
        };
        beat.abort();
        promoted
    }

    /// 当上主节点以后：在自己的端口上服务，也服务别的节点转来的连接。不再是主节点时报错。
    /// 返回时放掉集群的锁（正常关的时候页面已经存好了），别的节点接替。
    async fn lead(
        self,
        front: TcpListener,
        app: Router,
        stop: watch::Receiver<bool>,
    ) -> io::Result<()> {
        let token = match self.election.watch().borrow().leader.clone() {
            Some(l) => l.token,
            None => return Err(io::Error::other("还不是主节点")),
        };
        let peers = Peers::start(self.peers, token, self.advertise)?;
        let stopped = |mut stop: watch::Receiver<bool>| async move {
            until(&mut stop, |s| *s).await;
        };
        let local = axum::serve(
            front,
            app.clone()
                .into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(stopped(stop.clone()));
        // tap_io：axum 只给 TcpListener 和它包的监听准备了 ConnectInfo<SocketAddr>
        let remote = axum::serve(
            peers.tap_io(|_| {}),
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(stopped(stop));
        tokio::select! {
            r = async { tokio::try_join!(local.into_future(), remote.into_future()) } => r.map(|_| ()),
            _ = self.election.lost() => Err(io::Error::other(
                "这个节点不再是集群的主节点（和数据库的连接断了，或者别的节点接替了）：退出，重启以后重新加入",
            )),
        }
    }
}

/// 等到值满足条件；发送端没了返回 false。（`wait_for` 返回的引用拿着锁，不能跨 await。）
async fn until<T>(rx: &mut watch::Receiver<T>, f: impl FnMut(&T) -> bool) -> bool {
    rx.wait_for(f).await.is_ok()
}

/// 另一头最后一次报活的时刻。
struct Alive(Mutex<Instant>);

impl Default for Alive {
    fn default() -> Self {
        Alive(Mutex::new(Instant::now()))
    }
}

impl Alive {
    fn beat(&self) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = Instant::now();
    }

    /// 等到 [`DEAD`] 没报活。
    async fn dead(&self) {
        loop {
            let at = *self.0.lock().unwrap_or_else(PoisonError::into_inner) + DEAD;
            if at <= Instant::now() {
                return;
            }
            sleep_until(at).await;
        }
    }
}

/// 转发的连接开头发的：两个字节的长度，加一段 JSON。
struct Hello {
    token: String,
    node: String,
    /// 客户端的地址；报活的连接是 None
    peer: Option<SocketAddr>,
}

impl Hello {
    async fn send(&self, s: &mut TcpStream) -> io::Result<()> {
        let b = serde_json::json!({
            "token": self.token,
            "node": self.node,
            "peer": self.peer.map(|p| p.to_string()),
        })
        .to_string();
        let mut out = (b.len() as u16).to_be_bytes().to_vec();
        out.extend_from_slice(b.as_bytes());
        s.write_all(&out).await
    }

    async fn read(s: &mut TcpStream) -> io::Result<Hello> {
        let bad = || io::Error::new(io::ErrorKind::InvalidData, "开头的格式不对");
        let len = s.read_u16().await? as usize;
        if len > HELLO_MAX {
            return Err(bad());
        }
        let mut b = vec![0; len];
        s.read_exact(&mut b).await?;
        let v: serde_json::Value = serde_json::from_slice(&b).map_err(|_| bad())?;
        let text = |k: &str| v[k].as_str().map(str::to_string);
        Ok(Hello {
            token: text("token").ok_or_else(bad)?,
            node: text("node").ok_or_else(bad)?,
            peer: match text("peer") {
                Some(p) => Some(p.parse().map_err(|_| bad())?),
                None => None,
            },
        })
    }
}

/// 普通节点这一头：到主节点的转发。
struct Link {
    node: String,
    view: watch::Receiver<View>,
    /// 主节点报的活
    alive: Alive,
}

impl Link {
    /// 连上主节点、发完开头那一段。
    async fn dial(&self, leader: &Leader, peer: Option<SocketAddr>) -> io::Result<TcpStream> {
        let go = async {
            let mut s = TcpStream::connect(&leader.addr).await?;
            let _ = s.set_nodelay(true);
            let hello = Hello {
                token: leader.token.clone(),
                node: self.node.clone(),
                peer,
            };
            hello.send(&mut s).await?;
            Ok(s)
        };
        timeout(HANDSHAKE, go)
            .await
            .unwrap_or_else(|_| Err(io::ErrorKind::TimedOut.into()))
    }

    /// 同上，连不上（还没有主节点、主节点刚没了）就等着再试，最多 [`HOLD`]。
    /// 等的时候自己当上了主节点，就连自己的集群端口。
    async fn dial_wait(&self, peer: SocketAddr) -> Option<(i64, TcpStream)> {
        let end = Instant::now() + HOLD;
        let mut view = self.view.clone();
        loop {
            let leader = view.borrow_and_update().leader.clone();
            if let Some(l) = leader {
                tokio::select! {
                    r = self.dial(&l, Some(peer)) => if let Ok(s) = r {
                        self.alive.beat();
                        return Some((l.term, s));
                    },
                    // 卡在连一台没了的机器上时换了主节点：马上连新的
                    _ = view.changed() => continue,
                }
            }
            if Instant::now() >= end {
                return None;
            }
            tokio::select! {
                _ = view.changed() => {}
                _ = sleep(Duration::from_millis(200)) => {}
            }
        }
    }

    /// 等到主节点不再是第 term 任的那个。
    async fn replaced(&self, term: i64) {
        let mut view = self.view.clone();
        until(&mut view, |v| {
            v.leader.as_ref().is_none_or(|l| l.term != term)
        })
        .await;
    }
}

/// 把一个客户端的连接转给主节点，直到有一头关了、换了主节点或者主节点没了。
async fn forward(link: Arc<Link>, mut client: TcpStream, peer: SocketAddr) {
    let _ = client.set_nodelay(true);
    let Some((term, mut up)) = link.dial_wait(peer).await else {
        let _ = timeout(HANDSHAKE, unavailable(&mut client)).await;
        return;
    };
    // 等的时候自己当上了主节点：连的是自己，不用看报活
    let mine = link.view.borrow().mine;
    tokio::select! {
        _ = copy_bidirectional(&mut client, &mut up) => {}
        _ = link.replaced(term) => {}
        _ = link.alive.dead(), if !mine => {}
    }
}

/// 没有主节点：回一个 503。先读一点请求再回，不然关连接时对方可能收不到。
async fn unavailable(client: &mut TcpStream) -> io::Result<()> {
    let _ = client.read(&mut [0; 4096]).await?;
    client
        .write_all(
            b"HTTP/1.1 503 Service Unavailable\r\nRetry-After: 1\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        )
        .await?;
    client.shutdown().await
}

/// 给主节点报活、收它报的活。连不上就过一会儿再试。
async fn beat(link: Arc<Link>) {
    loop {
        let leader = link.view.borrow().leader.clone();
        if let Some(l) = leader {
            let ping = async {
                let mut s = link.dial(&l, None).await?;
                loop {
                    timeout(HANDSHAKE, async {
                        s.write_u8(0).await?;
                        s.read_u8().await
                    })
                    .await??;
                    link.alive.beat();
                    sleep(BEAT).await;
                }
            };
            let _: io::Result<()> = tokio::select! {
                r = ping => r,
                _ = link.replaced(l.term) => Ok(()),
            };
        }
        sleep(Duration::from_millis(500)).await;
    }
}

/// 主节点这一头：别的节点转来的连接，当成客户端直接连上来的交给 HTTP 服务。
struct Peers {
    rx: mpsc::Receiver<(DuplexStream, SocketAddr)>,
    addr: SocketAddr,
}

impl Peers {
    /// `me` 是这个节点自己（它的 `OAA_CLUSTER_ADVERTISE`）。
    fn start(listener: TcpListener, token: String, me: String) -> io::Result<Peers> {
        let addr = listener.local_addr()?;
        let (tx, rx) = mpsc::channel(64);
        tokio::spawn(async move {
            let nodes: Arc<Mutex<HashMap<String, Arc<Alive>>>> = Arc::default();
            loop {
                tokio::select! {
                    // HTTP 服务停了
                    _ = tx.closed() => return,
                    c = listener.accept() => match c {
                        Ok((s, from)) => {
                            let (nodes, tx) = (nodes.clone(), tx.clone());
                            let (token, me) = (token.clone(), me.clone());
                            tokio::spawn(async move {
                                if let Err(e) = serve_peer(s, &nodes, &token, &me, tx).await {
                                    warn!(%from, "集群端口上的连接：{e}");
                                }
                            });
                        }
                        Err(e) => {
                            warn!("集群端口接受连接失败：{e}");
                            sleep(Duration::from_secs(1)).await;
                        }
                    },
                }
            }
        });
        Ok(Peers { rx, addr })
    }
}

impl Listener for Peers {
    type Io = DuplexStream;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (DuplexStream, SocketAddr) {
        match self.rx.recv().await {
            Some(c) => c,
            None => std::future::pending().await,
        }
    }

    fn local_addr(&self) -> io::Result<SocketAddr> {
        Ok(self.addr)
    }
}

/// 口令比对：花的时间和内容无关。
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

async fn serve_peer(
    mut s: TcpStream,
    nodes: &Mutex<HashMap<String, Arc<Alive>>>,
    token: &str,
    me: &str,
    tx: mpsc::Sender<(DuplexStream, SocketAddr)>,
) -> io::Result<()> {
    let _ = s.set_nodelay(true);
    let hello = timeout(HANDSHAKE, Hello::read(&mut s)).await??;
    if !same(&hello.token, token) {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "口令不对（不是这个集群的节点，或者它还没看到换了主节点）",
        ));
    }
    // 接替时等在这个节点上的连接：自己转给自己，当上主节点以后就不报活了，不用看
    let own = hello.node == me;
    let alive = nodes
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .entry(hello.node)
        .or_default()
        .clone();
    alive.beat();
    let Some(peer) = hello.peer else {
        // 报活的连接：断了不用管，过一会儿没有新的就当这个节点没了
        while let Ok(Ok(_)) = timeout(DEAD, s.read_u8()).await {
            alive.beat();
            s.write_u8(0).await?;
        }
        return Ok(());
    };
    let (io, mut inner) = duplex(64 * 1024);
    if tx.send((io, peer)).await.is_err() {
        return Ok(());
    }
    tokio::select! {
        _ = copy_bidirectional(&mut s, &mut inner) => {}
        _ = alive.dead(), if !own => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(kv: &[(&str, &str)]) -> Result<Option<Config>, String> {
        let mut env = Env::default();
        for (k, v) in kv {
            env.set(k, *v);
        }
        Config::from_env(&env)
    }

    #[test]
    fn config() {
        let (pg, s3) = (
            ("OAA_DATABASE_URL", "postgres://h/db"),
            ("OAA_BLOB_URL", "s3://b/p"),
        );
        assert!(cfg(&[pg, s3]).unwrap().is_none());
        let adv = ("OAA_CLUSTER_ADVERTISE", "10.0.0.1:8849");
        let c = cfg(&[pg, s3, adv]).unwrap().unwrap();
        assert_eq!(
            (c.advertise.as_str(), c.listen.as_str()),
            ("10.0.0.1:8849", "0.0.0.0:8849")
        );
        let c = cfg(&[pg, s3, adv, ("OAA_CLUSTER_LISTEN", "10.0.0.1:9000")]);
        assert_eq!(c.unwrap().unwrap().listen, "10.0.0.1:9000");
        // SQLite、本地文件存储都不行；地址要写全
        assert!(cfg(&[s3, adv]).is_err());
        assert!(cfg(&[pg, adv]).is_err());
        for bad in ["10.0.0.1", ":8849", "http://a:1", "a:0", "a:x"] {
            assert!(
                cfg(&[pg, s3, ("OAA_CLUSTER_ADVERTISE", bad)]).is_err(),
                "{bad}"
            );
        }
    }

    #[tokio::test]
    async fn peers_need_the_token() {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let mut peers = Peers::start(l, "right".into(), "a".into()).unwrap();
        let client: SocketAddr = "203.0.113.9:1234".parse().unwrap();
        let hello = |token: &str| Hello {
            token: token.into(),
            node: "b".into(),
            peer: Some(client),
        };
        // 口令不对：直接断开，不交给 HTTP 服务
        let mut s = TcpStream::connect(addr).await.unwrap();
        hello("wrong").send(&mut s).await.unwrap();
        assert!(matches!(s.read(&mut [0; 8]).await, Ok(0) | Err(_)));
        assert!(peers.rx.try_recv().is_err());
        // 对的：收到的是客户端的地址和它发的字节
        let mut s = TcpStream::connect(addr).await.unwrap();
        hello("right").send(&mut s).await.unwrap();
        s.write_all(b"hi").await.unwrap();
        let (mut io, from) = peers.accept().await;
        assert_eq!(from, client);
        let mut b = [0; 2];
        io.read_exact(&mut b).await.unwrap();
        assert_eq!(&b, b"hi");
        // 那个节点断了：这一头读到结束
        drop(s);
        assert_eq!(io.read(&mut b).await.unwrap(), 0);
    }

    /// 接替时等在这个节点上的连接，当上主节点以后是自己转给自己的：没有报活，也不能断。别的节点没报活就断。
    #[tokio::test]
    async fn own_connections_need_no_beat() {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let mut peers = Peers::start(l, "t".into(), "me".into()).unwrap();
        let mut conns = Vec::new();
        for node in ["me", "b"] {
            let hello = Hello {
                token: "t".into(),
                node: node.into(),
                peer: Some("203.0.113.9:1234".parse().unwrap()),
            };
            let mut s = TcpStream::connect(addr).await.unwrap();
            hello.send(&mut s).await.unwrap();
            conns.push((s, peers.accept().await.0));
        }
        sleep(DEAD + Duration::from_secs(1)).await;
        let mut b = [0; 2];
        let (s, io) = &mut conns[0];
        s.write_all(b"hi").await.unwrap();
        io.read_exact(&mut b).await.unwrap();
        assert_eq!(&b, b"hi");
        assert_eq!(conns[1].1.read(&mut b).await.unwrap(), 0);
    }
}
