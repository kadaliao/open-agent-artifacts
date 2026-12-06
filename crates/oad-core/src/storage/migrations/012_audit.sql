-- M5 审计日志（docs/m5-contract.md §4）：谁在什么时候做了什么。普通的内容编辑不记（版本历史里有）。
-- workspace_id 可以是 NULL（不属于哪个工作区的）；detail 是 JSON；actor_kind 是 user / agent / system。
CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT,
    at INTEGER NOT NULL,
    actor_id TEXT,
    actor_name TEXT NOT NULL DEFAULT '',
    actor_kind TEXT NOT NULL DEFAULT 'user',
    action TEXT NOT NULL,
    target_type TEXT,
    target_id TEXT,
    target_name TEXT,
    detail TEXT NOT NULL DEFAULT '{}',
    ip TEXT,
    user_agent TEXT
);
CREATE INDEX IF NOT EXISTS audit_ws_at ON audit_log(workspace_id, at);
CREATE INDEX IF NOT EXISTS audit_ws_action ON audit_log(workspace_id, action, at);
-- 按编号倒着翻页（编号和写入顺序一致）
CREATE INDEX IF NOT EXISTS audit_ws_id ON audit_log(workspace_id, id);
CREATE INDEX IF NOT EXISTS audit_at ON audit_log(at);

-- OIDC 登录按 groups.external 同步组成员要用这两张表。它们由迁移 011（M5 A 路，访问控制）建，和约定 §1.3 一样；
-- 这里是 IF NOT EXISTS 的同一份，011 已经建了就什么也不做。合并以后可以删掉这一段。
CREATE TABLE IF NOT EXISTS groups (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '',
    external TEXT,
    created_by TEXT, created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS groups_name ON groups(workspace_id, name);
CREATE TABLE IF NOT EXISTS group_members (
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS group_members_user ON group_members(user_id);
