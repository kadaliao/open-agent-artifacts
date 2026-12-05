-- 作品（Open Agent Artifacts M1，见 docs/m1-contract.md §1）：pages.kind 新增取值 'artifact'（列已经有了）。
-- 作品 = 一组文件的一个个版本；文件内容放 blob 存储（按 SHA-256 去重），版本里只记哈希。
CREATE TABLE artifacts (
    page_id TEXT COLLATE "C" PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
    type_id TEXT COLLATE "C",                  -- M3 起用；NULL = 自由 HTML 作品
    live_version BIGINT NOT NULL,              -- artifact_versions.seq
    capabilities TEXT COLLATE "C" NOT NULL DEFAULT '{}',   -- 声明的能力，JSON 对象
    state_keys BIGINT NOT NULL DEFAULT 0,      -- 共享状态现在有几个键、值一共多少字节（写的时候查上限，不用每次数一遍）
    state_bytes BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE artifact_versions (
    page_id TEXT COLLATE "C" NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    seq BIGINT NOT NULL,                       -- 从 1 起，每个作品内递增
    files TEXT COLLATE "C" NOT NULL,           -- JSON：[{ "path", "hash", "size", "mime" }]，按 path 排序
    label TEXT COLLATE "C",
    created_by TEXT COLLATE "C",               -- users.id（人或 agent）
    created_at BIGINT NOT NULL,
    PRIMARY KEY (page_id, seq)
);

-- 共享状态（state 能力）：键 → JSON
CREATE TABLE artifact_state (
    page_id TEXT COLLATE "C" NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    key TEXT COLLATE "C" NOT NULL,
    size BIGINT NOT NULL,                      -- value 的字节数
    value TEXT COLLATE "C" NOT NULL,           -- JSON
    rev BIGINT NOT NULL,                       -- 这个键的修订号，从 1 起，每次写 +1
    updated_by TEXT COLLATE "C",
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (page_id, key)
);

-- 作品各版本用到的内容：彻底删除时，没有任何文件、转存图片、作品版本用的 blob 才删
CREATE TABLE artifact_blobs (
    page_id TEXT COLLATE "C" NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    hash TEXT COLLATE "C" NOT NULL,
    PRIMARY KEY (page_id, hash)
);
CREATE INDEX artifact_blobs_hash ON artifact_blobs(hash);

-- 评论锚点的扩展数据（作品上的评论用；文档评论照旧用 block_id / anchor_start / anchor_end / quote）
ALTER TABLE comment_threads ADD COLUMN anchor_data TEXT COLLATE "C";   -- JSON，≤ 4 KB
