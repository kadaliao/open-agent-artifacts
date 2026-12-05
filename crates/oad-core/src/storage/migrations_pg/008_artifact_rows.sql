-- 作品自带的数据（db 能力，Open Agent Artifacts M2，见 docs/m2-contract.md §1）：一行一行的记录，有归属（created_by）和修订号。
CREATE TABLE artifact_rows (
    page_id TEXT COLLATE "C" NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    collection TEXT COLLATE "C" NOT NULL,
    id TEXT COLLATE "C" NOT NULL,
    size BIGINT NOT NULL,                      -- data 的字节数
    data TEXT COLLATE "C" NOT NULL,            -- JSON 对象，≤ 64 KB
    rev BIGINT NOT NULL,                       -- 这一行的修订号，从 1 起，每次写 +1
    created_by TEXT COLLATE "C",
    created_at BIGINT NOT NULL,
    updated_by TEXT COLLATE "C",
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (page_id, collection, id)
);
CREATE INDEX artifact_rows_order ON artifact_rows(page_id, collection, created_at);

-- 限额用的计数（写行时在同一个事务里维护，不用每次数一遍）
ALTER TABLE artifacts ADD COLUMN db_rows BIGINT NOT NULL DEFAULT 0;
ALTER TABLE artifacts ADD COLUMN db_bytes BIGINT NOT NULL DEFAULT 0;
