-- 作品自带的数据（db 能力，Open Agent Artifacts M2，见 docs/m2-contract.md §1）：一行一行的记录，有归属（created_by）和修订号。
CREATE TABLE artifact_rows (
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    collection TEXT NOT NULL,
    id TEXT NOT NULL,
    size INTEGER NOT NULL,                     -- data 的字节数（放在 data 前面：算合计不用读大值）
    data TEXT NOT NULL,                        -- JSON 对象，≤ 64 KB
    rev INTEGER NOT NULL,                      -- 这一行的修订号，从 1 起，每次写 +1
    created_by TEXT,
    created_at INTEGER NOT NULL,
    updated_by TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (page_id, collection, id)
);
CREATE INDEX artifact_rows_order ON artifact_rows(page_id, collection, created_at);

-- 限额用的计数（写行时在同一个事务里维护，不用每次数一遍）
ALTER TABLE artifacts ADD COLUMN db_rows INTEGER NOT NULL DEFAULT 0;
ALTER TABLE artifacts ADD COLUMN db_bytes INTEGER NOT NULL DEFAULT 0;
