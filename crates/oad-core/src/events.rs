//! 页面树的实时事件（给 SSE）。进程内广播，慢的订阅者会丢掉旧事件（lagged），重新拉列表即可。
use crate::artifact_db::Rule;
use crate::model::{Page, PrincipalKind, Role};
use serde::Serialize;
use tokio::sync::broadcast;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, utoipa::ToSchema)]
pub enum EventKind {
    #[serde(rename = "page.created")]
    Created,
    #[serde(rename = "page.updated")]
    Updated,
    #[serde(rename = "page.moved")]
    Moved,
    #[serde(rename = "page.deleted")]
    Deleted,
}

impl EventKind {
    pub fn as_str(self) -> &'static str {
        match self {
            EventKind::Created => "page.created",
            EventKind::Updated => "page.updated",
            EventKind::Moved => "page.moved",
            EventKind::Deleted => "page.deleted",
        }
    }
}

/// 事件发给工作区里的谁。
#[derive(Clone, Debug, Default, PartialEq)]
pub enum Audience {
    /// 工作区里的人都能收
    #[default]
    All,
    /// 只发给这个用户（人的通知）
    User(String),
    /// 作品 db 的一行变了：agent 都收；人按集合的读规则（None = 声明里没有这个集合，人都不收）。
    /// `own` 只发给行的主人和对作品有编辑权限的人。
    Rows {
        read: Option<Rule>,
        owner: Option<String>,
    },
}

impl Audience {
    /// 订阅的人能不能收这条（kind、role 是订阅时的）。
    pub fn admits(&self, user_id: &str, kind: PrincipalKind, role: Role) -> bool {
        match self {
            Audience::All => true,
            Audience::User(u) => u == user_id,
            Audience::Rows { read, owner } => {
                kind == PrincipalKind::Agent
                    || match read {
                        Some(Rule::All) => true,
                        Some(Rule::Own) => role.can_write() || owner.as_deref() == Some(user_id),
                        Some(Rule::Editors) => role.can_write(),
                        Some(Rule::None) | None => false,
                    }
            }
        }
    }
}

/// 工作区里的一条实时事件。
#[derive(Clone, Debug)]
pub struct Event {
    pub workspace_id: String,
    /// 事件名：page.created、comment.created、notification ……
    pub name: &'static str,
    pub data: serde_json::Value,
    /// 发给谁
    pub to: Audience,
}

#[derive(Clone)]
pub struct Events {
    tx: broadcast::Sender<Event>,
}

impl Default for Events {
    fn default() -> Self {
        Events {
            tx: broadcast::channel(1024).0,
        }
    }
}

impl Events {
    pub fn emit(&self, ev: Event) {
        let _ = self.tx.send(ev);
    }
    pub fn page(&self, kind: EventKind, page: Page) {
        self.emit(Event {
            workspace_id: page.workspace_id.clone(),
            name: kind.as_str(),
            data: serde_json::to_value(&page).unwrap_or_default(),
            to: Audience::All,
        });
    }
    pub fn subscribe(&self) -> broadcast::Receiver<Event> {
        self.tx.subscribe()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn row_audience() {
        let own = Audience::Rows {
            read: Some(Rule::Own),
            owner: Some("u1".into()),
        };
        let (u, a) = (PrincipalKind::User, PrincipalKind::Agent);
        assert!(own.admits("u1", u, Role::Viewer));
        assert!(!own.admits("u2", u, Role::Viewer));
        assert!(own.admits("u2", u, Role::Editor));
        assert!(own.admits("a1", a, Role::Viewer));
        let none = Audience::Rows {
            read: None,
            owner: Some("u1".into()),
        };
        assert!(!none.admits("u1", u, Role::Owner));
        assert!(none.admits("a1", a, Role::Viewer));
        let editors = Audience::Rows {
            read: Some(Rule::Editors),
            owner: None,
        };
        assert!(!editors.admits("u1", u, Role::Viewer));
        assert!(editors.admits("u1", u, Role::Admin));
        assert!(Audience::User("u1".into()).admits("u1", u, Role::Viewer));
        assert!(!Audience::User("u1".into()).admits("u2", u, Role::Owner));
    }
}
