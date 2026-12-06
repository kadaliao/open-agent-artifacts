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
