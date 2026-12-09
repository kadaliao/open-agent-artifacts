//! `GET /api/v1/sync/{page_id}`：标准 y-websocket 协议。消息原样转给页面的同步中心，同步中心要发的原样发出去。
//! 没登录、没权限、页面不存在：升级后发 auth 的 permission-denied 再关连接。
//! 连着的时候权限被收回（看不到了）：用关闭码 4404（reason `not_found`）关，客户端不要重连；
//! 能写变成只能看（或者反过来）：普通地关，客户端重连后按新的角色进来。
//! 演示账号（`OAA_DEMO_USER`）总是只读：节点上单独授了编辑也一样（见 [`crate::demo`]）。
use crate::AppState;
use crate::api::authenticate;
use axum::extract::ws::{Message as WsMessage, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, State};
use axum::http::request::Parts;
use axum::response::Response;
use futures_util::{SinkExt, StreamExt};
use oad_core::{Principal, Role};
use yrs::sync::Message;
use yrs::updates::encoder::Encode;

/// 一条消息最大 16MB（一万段的整页状态约 3.5MB）。
const MAX_MESSAGE: usize = 16 << 20;

#[utoipa::path(get, path = "/sync/{page_id}", tag = "content", params(("page_id" = String, Path)),
    description = "WebSocket（y-websocket 协议）：协同编辑。没权限时升级后发 permission-denied 再关。",
    responses((status = 101, description = "升级成 WebSocket")))]
pub async fn handler(
    State(s): State<AppState>,
    Path(page_id): Path<String>,
    ws: WebSocketUpgrade,
    parts: Parts,
) -> Response {
    let access = match authenticate(&s, &parts).await {
        Ok(Some(p)) => s
            .core
            .page_for(&page_id, &p, false)
            .await
            .map_err(|e| e.code().to_string())
            .and_then(|(page, role)| {
                // 作品没有文档内容：不让它进同步中心（不然能往作品页面里写一份文档）
                if page.kind == oad_core::artifacts::KIND {
                    Err("not_a_document".to_string())
                } else {
                    Ok((role, p, page.workspace_id))
                }
            }),
        Ok(None) => Err("unauthorized".to_string()),
        Err(e) => Err(e.code.to_string()),
    };
    ws.max_message_size(MAX_MESSAGE)
        .on_upgrade(move |socket| serve(socket, s, page_id, access))
}

async fn serve(
    mut socket: WebSocket,
    s: AppState,
    page_id: String,
    access: Result<(Role, Principal, String), String>,
) {
    let (_, who, ws) = match access {
        Ok(r) => r,
        Err(reason) => {
            let msg = Message::Auth(Some(reason)).encode_v1();
            let _ = socket.send(WsMessage::Binary(msg.into())).await;
            let _ = socket.send(WsMessage::Close(None)).await;
            return;
        }
    };
    // 先订阅，再查一次权限，再加入（M5 安全修复）：升级前那次检查到这里之间收回的权限也看得到，
    // 之后的变化由订阅通知
    let mut changes = s.core.access_watch(&ws);
    changes.borrow_and_update();
    let role = match s.core.page_for(&page_id, &who, false).await {
        Ok((_, now)) => now,
        Err(e) => {
            let msg = Message::Auth(Some(e.code().to_string())).encode_v1();
            let _ = socket.send(WsMessage::Binary(msg.into())).await;
            let _ = socket.send(WsMessage::Close(None)).await;
            return;
        }
    };
    // 演示账号只能看：查不出来是不是时也按只读算
    let demo = crate::demo::is_demo(&s, &who).await.unwrap_or(true);
    let writable = role.can_write() && !demo;
    let me = who.clone();
    let conn = match s.core.hub.join(&page_id, !writable, who).await {
        Ok(c) => c,
        Err(e) => {
            tracing::warn!(page = %page_id, "加入同步失败：{e}");
            let _ = socket.send(WsMessage::Close(None)).await;
            return;
        }
    };
    let (handle, mut rx) = (conn.handle, conn.rx);
    let (mut sink, mut stream) = socket.split();
    let mut shutdown = std::pin::pin!(s.core.on_shutdown());
    loop {
        tokio::select! {
            _ = &mut shutdown => {
                let _ = sink.send(WsMessage::Close(None)).await;
                break;
            }
            _ = crate::access::next_change(&mut changes) => {
                match s.core.page_for(&page_id, &me, false).await {
                    Ok((_, now)) if (now.can_write() && !demo) == writable => {}
                    // 能不能写变了：重连后按新的角色进来
                    Ok(_) => {
                        let _ = sink.send(WsMessage::Close(None)).await;
                        break;
                    }
                    Err(e) if e.code() == "internal" => {}
                    // 看不到了（或者不再是成员）
                    Err(_) => {
                        let _ = sink.send(crate::access::close_not_found()).await;
                        break;
                    }
                }
            }
            out = rx.recv() => match out {
                Some(b) => {
                    if sink.send(WsMessage::Binary(b)).await.is_err() {
                        break;
                    }
                }
                // 同步中心把它踢了（太慢）或已关闭
                None => {
                    let _ = sink.send(WsMessage::Close(None)).await;
                    break;
                }
            },
            inc = stream.next() => match inc {
                // 同步中心积压时这里会等，不再读这个连接（背压）
                Some(Ok(WsMessage::Binary(b))) => {
                    if !handle.send(b.to_vec()).await {
                        break;
                    }
                }
                Some(Ok(WsMessage::Close(_))) | Some(Err(_)) | None => break,
                Some(Ok(_)) => {}
            },
        }
    }
}
