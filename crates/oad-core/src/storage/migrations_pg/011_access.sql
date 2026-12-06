-- 访问控制和用户组（Open Agent Artifacts M5，见 docs/m5-contract.md §1、§2）。
-- 节点（页面、数据库、作品）默认继承上级；有自己设置的节点在 node_access 里有一行，完整取代上级的设置。
-- 全部 IF NOT EXISTS：能重跑（测试会把迁移版本退回去再升级）。
CREATE TABLE IF NOT EXISTS node_access (
    page_id TEXT COLLATE "C" PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
    general TEXT COLLATE "C" NOT NULL,         -- workspace | view | none
    updated_by TEXT COLLATE "C",
    updated_at BIGINT NOT NULL
);

-- 授权单子：给人、agent（都存成 user，按 users.kind 区分）或组
CREATE TABLE IF NOT EXISTS node_grants (
    page_id TEXT COLLATE "C" NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    principal_type TEXT COLLATE "C" NOT NULL,  -- user | group
    principal_id TEXT COLLATE "C" NOT NULL,
    role TEXT COLLATE "C" NOT NULL,            -- viewer | editor | full
    PRIMARY KEY (page_id, principal_type, principal_id)
);
CREATE INDEX IF NOT EXISTS node_grants_principal ON node_grants(principal_type, principal_id);

CREATE TABLE IF NOT EXISTS groups (
    id TEXT COLLATE "C" PRIMARY KEY,
    workspace_id TEXT COLLATE "C" NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT COLLATE "C" NOT NULL,
    about TEXT COLLATE "C" NOT NULL DEFAULT '',
    external TEXT COLLATE "C",                 -- OIDC 的组名（§3）；NULL = 只在这里管
    created_by TEXT COLLATE "C",
    created_at BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS groups_name ON groups(workspace_id, name);

CREATE TABLE IF NOT EXISTS group_members (
    group_id TEXT COLLATE "C" NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    user_id TEXT COLLATE "C" NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS group_members_user ON group_members(user_id);
