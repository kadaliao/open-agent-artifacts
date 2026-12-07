//! `GET /api/v1/artifacts/{id}/room`：作品的 room（docs/m2-contract.md §2）。不存盘，只在内存里：
//! 一个作品一个房间，谁在看（presence）、互相发消息（broadcast）。
//!
//! 握手照 guard 的 Origin 检查；没登录、没权限、没声明 room、房间满了：升级后发 `{ t: "error", code }` 再关。
//! 进来先收到 `{ t: "welcome", conn, person }`，然后是 `peers`（全量，含自己）；进出和 presence 变化时再发全量，
//! 同一个房间最多每 50 毫秒发一次（变化多时合并）。broadcast 发给房间里除自己以外的连接。
use crate::AppState;
use crate::api::{authenticate, req_lang};
use crate::i18n::SERVER;
use axum::extract::ws::{Message as WsMessage, Utf8Bytes, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, State};
use axum::http::request::Parts;
use axum::response::Response;
use futures_util::{SinkExt, StreamExt};
use oad_core::Principal;
use oad_core::i18n::{CORE, Lang, translate};
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::{Notify, mpsc};

/// 一个房间最多几个连接。
pub const MAX_CONNS: usize = 100;
/// presence 的数据最多多少字节（JSON 序列化后）。
const MAX_PRESENCE: usize = 4 << 10;
/// broadcast 的数据最多多少字节。
const MAX_BROADCAST: usize = 16 << 10;
/// 每人每秒最多几条 broadcast。
const BROADCAST_RATE: usize = 30;
/// 一条消息最大（再大直接断开）。
const MAX_MESSAGE: usize = 64 << 10;
/// 每个连接待发的消息最多积多少条；再多说明它太慢，踢掉（宿主会重连）。
const QUEUE: usize = 512;
/// peers 最多多久发一次。
const PEERS_EVERY: Duration = Duration::from_millis(50);

/// 所有房间（按作品）。
#[derive(Default)]
pub struct Rooms {
    rooms: Mutex<HashMap<String, Arc<Room>>>,
}

struct Member {
    conn: String,
    user_id: String,
    person: Value,
    data: Value,
    tx: mpsc::Sender<Utf8Bytes>,
}

#[derive(Default)]
struct Inner {
    members: Vec<Member>,
    /// 每人最近一秒的 broadcast 时刻
    sent: HashMap<String, VecDeque<Instant>>,
}

#[derive(Default)]
struct Room {
    inner: Mutex<Inner>,
    /// peers 要重发
    dirty: Notify,
    /// 空了、已经从表里拿掉
    closed: AtomicBool,
}

fn text(v: Value) -> Utf8Bytes {
    Utf8Bytes::from(v.to_string())
}

fn error(lang: Lang, code: &str, message: &str) -> Utf8Bytes {
    let message = translate(&[SERVER, CORE], lang, message);
    text(json!({ "t": "error", "code": code, "message": message }))
}

impl Room {
    /// 发一条给这些连接；积压太多的踢掉（返回有没有踢人）。
    fn fan_out(inner: &mut Inner, msg: &Utf8Bytes, except: Option<&str>) -> bool {
        let before = inner.members.len();
        inner.members.retain(|m| {
            if except == Some(m.conn.as_str()) {
                return true;
            }
            match m.tx.try_send(msg.clone()) {
                Ok(()) => true,
                Err(mpsc::error::TrySendError::Full(_)) => {
                    tracing::debug!(conn = %m.conn, "room 连接太慢，踢掉");
                    false
                }
                Err(mpsc::error::TrySendError::Closed(_)) => false,
            }
        });
        inner.members.len() != before
    }

    fn send_peers(&self) {
        let mut inner = self.inner.lock().unwrap();
        let peers: Vec<Value> = inner
            .members
            .iter()
            .map(|m| json!({ "conn": m.conn, "person": m.person, "data": m.data }))
            .collect();
        let msg = text(json!({ "t": "peers", "peers": peers }));
        if Self::fan_out(&mut inner, &msg, None) {
            // 踢了人：别人要再收一次新的
            self.dirty.notify_one();
        }
    }
}

impl Rooms {
    /// 进房间。满了是 Err。
    fn join(
        self: &Arc<Self>,
        artifact: &str,
        who: &Principal,
        tx: mpsc::Sender<Utf8Bytes>,
    ) -> Result<(Arc<Room>, String, Value), ()> {
        let mut rooms = self.rooms.lock().unwrap();
        let room = match rooms.get(artifact) {
            Some(r) => r.clone(),
            None => {
                let r = Arc::new(Room::default());
                rooms.insert(artifact.to_string(), r.clone());
                tokio::spawn(flush(r.clone()));
                r
            }
        };
        let mut inner = room.inner.lock().unwrap();
        if inner.members.len() >= MAX_CONNS {
            return Err(());
        }
        let conn = oad_core::ids::new_id();
        let person = json!({ "id": who.user_id, "name": who.name, "kind": who.kind });
        let welcome = text(json!({ "t": "welcome", "conn": conn, "person": person }));
        let _ = tx.try_send(welcome);
        inner.members.push(Member {
            conn: conn.clone(),
            user_id: who.user_id.clone(),
            person: person.clone(),
            data: Value::Null,
            tx,
        });
        drop(inner);
        room.dirty.notify_one();
        Ok((room, conn, person))
    }

    /// 出房间：空了就从表里拿掉。
    fn leave(&self, artifact: &str, room: &Arc<Room>, conn: &str) {
        let mut rooms = self.rooms.lock().unwrap();
        let mut inner = room.inner.lock().unwrap();
        let Some(i) = inner.members.iter().position(|m| m.conn == conn) else {
            return;
        };
        let m = inner.members.remove(i);
        if !inner.members.iter().any(|x| x.user_id == m.user_id) {
            inner.sent.remove(&m.user_id);
        }
        if inner.members.is_empty() {
            if rooms.get(artifact).is_some_and(|r| Arc::ptr_eq(r, room)) {
                rooms.remove(artifact);
            }
            room.closed.store(true, Ordering::SeqCst);
        }
        drop(inner);
        room.dirty.notify_one();
    }
}

/// 房间的 peers 发送：有变化就发，两次之间至少隔 PEERS_EVERY（这段时间里的变化合成一次）。
async fn flush(room: Arc<Room>) {
    loop {
        room.dirty.notified().await;
        if room.closed.load(Ordering::SeqCst) {
            return;
        }
        room.send_peers();
        tokio::time::sleep(PEERS_EVERY).await;
    }
}

#[utoipa::path(get, operation_id = "artifact_room", path = "/artifacts/{id}/room", tag = "artifacts", params(("id" = String, Path, description = "作品")),
    description = "WebSocket：作品的 room（谁在看、互相发消息），见 docs/m2-contract.md §2。消息是 JSON 文本：\
客户端发 `{t:\"presence\",data}`（≤ 4 KB，覆盖自己的）、`{t:\"broadcast\",data}`（≤ 16 KB，每人每秒最多 30 条）；\
服务器发 `{t:\"welcome\",conn,person}`（进来后第一条）、`{t:\"peers\",peers:[{conn,person,data}]}`（全量，含自己）、\
`{t:\"broadcast\",from:{conn,person},data}`（不发回给自己）、`{t:\"error\",code,message}`（`rate_limited`、`too_large`、`bad_request`）。\
网页会话要求作品声明了 room。没权限、没声明、房间满了（100 个连接，`room_full`）：升级后发 error 再关。公开访客不提供。",
    responses((status = 101, description = "升级成 WebSocket")))]
pub async fn handler(
    State(s): State<AppState>,
    Path(id): Path<String>,
    ws: WebSocketUpgrade,
    parts: Parts,
) -> Response {
    let who = authenticate(&s, &parts).await;
    let lang = req_lang(
        &s,
        who.as_ref().ok().and_then(Option::as_ref),
        &parts.headers,
    )
    .await;
    let access = match who {
        Ok(Some(p)) => match s.core.room_access(&id, &p).await {
            Ok(page) => Ok((p, page.workspace_id)),
            // 500 的细节不往外给
            Err(e) if e.code() == "internal" => Err(("internal".into(), "服务器出错了".into())),
            Err(e) => Err((e.code().to_string(), e.to_string())),
        },
        Ok(None) => Err(("unauthorized".to_string(), "没有登录".to_string())),
        Err(e) => Err((e.code.to_string(), e.message)),
    };
    ws.max_message_size(MAX_MESSAGE)
        .on_upgrade(move |socket| serve(socket, s, id, access, lang))
}

async fn serve(
    mut socket: WebSocket,
    s: AppState,
    artifact: String,
    access: Result<(Principal, String), (String, String)>,
    lang: Lang,
) {
    let (who, ws) = match access {
        Ok(p) => p,
        Err((code, message)) => {
            let _ = socket
                .send(WsMessage::Text(error(lang, &code, &message)))
                .await;
            let _ = socket.send(WsMessage::Close(None)).await;
            return;
        }
    };
    // 权限收回（看不到了）：关闭码 4404，客户端不要重连。先订阅、再查一次权限、再进房间（M5 安全修复）：
    // 升级前那次检查到订阅之间收回的权限也看得到
    let mut changes = s.core.access_watch(&ws);
    changes.borrow_and_update();
    if let Err(e) = s.core.room_access(&artifact, &who).await {
        let (code, message) = if e.code() == "internal" {
            ("internal".to_string(), "服务器出错了".to_string())
        } else {
            (e.code().to_string(), e.to_string())
        };
        let _ = socket
            .send(WsMessage::Text(error(lang, &code, &message)))
            .await;
        let _ = socket.send(WsMessage::Close(None)).await;
        return;
    }
    let (tx, mut rx) = mpsc::channel::<Utf8Bytes>(QUEUE);
    let rooms = s.rooms.clone();
    let Ok((room, conn, person)) = rooms.join(&artifact, &who, tx) else {
        let msg = format!("房间满了（最多 {MAX_CONNS} 个连接）");
        let _ = socket
            .send(WsMessage::Text(error(lang, "room_full", &msg)))
            .await;
        let _ = socket.send(WsMessage::Close(None)).await;
        return;
    };
    let (mut sink, mut stream) = socket.split();
    let mut shutdown = std::pin::pin!(s.core.on_shutdown());
    loop {
        tokio::select! {
            _ = &mut shutdown => {
                let _ = sink.send(WsMessage::Close(None)).await;
                break;
            }
            _ = crate::access::next_change(&mut changes) => {
                match s.core.room_access(&artifact, &who).await {
                    Ok(_) => {}
                    Err(e) if e.code() == "internal" => {}
                    Err(e) if e.code() == "not_found" => {
                        let _ = sink.send(crate::access::close_not_found()).await;
                        break;
                    }
                    // 还看得到、但不能再参与了（比如 agent 的 scope 降成了 read）
                    Err(e) => {
                        let _ = sink
                            .send(WsMessage::Text(error(lang, e.code(), &e.to_string())))
                            .await;
                        let _ = sink.send(WsMessage::Close(None)).await;
                        break;
                    }
                }
            }
            out = rx.recv() => match out {
                Some(m) => {
                    if sink.send(WsMessage::Text(m)).await.is_err() {
                        break;
                    }
                }
                // 太慢被踢了
                None => {
                    let _ = sink.send(WsMessage::Close(None)).await;
                    break;
                }
            },
            inc = stream.next() => match inc {
                Some(Ok(WsMessage::Text(t))) => {
                    if let Some(reply) = handle(&room, &conn, &who, &person, t.as_str(), lang)
                        && sink.send(WsMessage::Text(reply)).await.is_err()
                    {
                        break;
                    }
                }
                Some(Ok(WsMessage::Close(_))) | Some(Err(_)) | None => break,
                Some(Ok(_)) => {}
            },
        }
    }
    rooms.leave(&artifact, &room, &conn);
}

/// 处理客户端发来的一条；要回给它自己的（出错）返回 Some。
fn handle(
    room: &Room,
    conn: &str,
    who: &Principal,
    person: &Value,
    raw: &str,
    lang: Lang,
) -> Option<Utf8Bytes> {
    let Ok(v) = serde_json::from_str::<Value>(raw) else {
        return Some(error(lang, "bad_request", "消息要是 JSON"));
    };
    let data = v.get("data").cloned().unwrap_or(Value::Null);
    match v.get("t").and_then(Value::as_str) {
        Some("presence") => {
            if data.to_string().len() > MAX_PRESENCE {
                return Some(error(
                    lang,
                    "too_large",
                    &format!("presence 太大了（最多 {} KB）", MAX_PRESENCE >> 10),
                ));
            }
            let mut inner = room.inner.lock().unwrap();
            if let Some(m) = inner.members.iter_mut().find(|m| m.conn == conn) {
                m.data = data;
            }
            drop(inner);
            room.dirty.notify_one();
            None
        }
        Some("broadcast") => {
            let body = json!({ "t": "broadcast", "from": { "conn": conn, "person": person }, "data": data });
            if data.to_string().len() > MAX_BROADCAST {
                return Some(error(
                    lang,
                    "too_large",
                    &format!("broadcast 太大了（最多 {} KB）", MAX_BROADCAST >> 10),
                ));
            }
            let mut inner = room.inner.lock().unwrap();
            let now = Instant::now();
            let q = inner.sent.entry(who.user_id.clone()).or_default();
            while q
                .front()
                .is_some_and(|t| now - *t >= Duration::from_secs(1))
            {
                q.pop_front();
            }
            if q.len() >= BROADCAST_RATE {
                return Some(error(
                    lang,
                    "rate_limited",
                    &format!("broadcast 太频繁了（每人每秒最多 {BROADCAST_RATE} 条）"),
                ));
            }
            q.push_back(now);
            if Room::fan_out(&mut inner, &text(body), Some(conn)) {
                room.dirty.notify_one();
            }
            None
        }
        _ => Some(error(
            lang,
            "bad_request",
            "不认识的消息（t 只能是 presence 或 broadcast）",
        )),
    }
}
