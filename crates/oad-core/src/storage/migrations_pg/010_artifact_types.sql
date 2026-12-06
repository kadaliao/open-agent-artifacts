-- 作品类型（Open Agent Artifacts M3，见 docs/m3-contract.md §1、§2、§5）：类型提供页面，作品只存内容。
-- 工作区安装的类型：同一个 id 可以装多个版本；文件进 blob 存储，type_blobs 记引用（卸载时据此回收）。
-- 内置类型（打进二进制的 types/、OAD_TYPES_DIR）不进库。
CREATE TABLE artifact_types (
    workspace_id TEXT COLLATE "C" NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    id TEXT COLLATE "C" NOT NULL,
    version TEXT COLLATE "C" NOT NULL,         -- semver，如 1.2.0
    major BIGINT NOT NULL,                     -- version 的大版本号（作品记的是它）
    meta TEXT COLLATE "C" NOT NULL,            -- 校验、补全过的 type.json（JSON）
    manifest TEXT COLLATE "C" NOT NULL,        -- JSON：[{ "path", "hash", "size", "mime" }]，按 path 排序
    created_by TEXT COLLATE "C",
    created_at BIGINT NOT NULL,
    PRIMARY KEY (workspace_id, id, version)
);

CREATE TABLE type_blobs (
    workspace_id TEXT COLLATE "C" NOT NULL,
    type_id TEXT COLLATE "C" NOT NULL,
    version TEXT COLLATE "C" NOT NULL,
    hash TEXT COLLATE "C" NOT NULL,
    PRIMARY KEY (workspace_id, type_id, version, hash),
    FOREIGN KEY (workspace_id, type_id, version) REFERENCES artifact_types(workspace_id, id, version) ON DELETE CASCADE
);
CREATE INDEX type_blobs_hash ON type_blobs(hash);

-- 从类型建的作品：type_id（M1 就有这一列）+ 建它时的大版本号；显示时用这个大版本里装着的最新版
ALTER TABLE artifacts ADD COLUMN type_major BIGINT;
CREATE INDEX artifacts_type ON artifacts(type_id, type_major);
-- 发布这一版时用的类型版本（只用来显示）
ALTER TABLE artifact_versions ADD COLUMN type_version TEXT COLLATE "C";
