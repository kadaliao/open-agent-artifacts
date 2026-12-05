-- 共享状态的写入规则（state 能力声明里的 write / rules，见 docs/m1-contract.md §9）：`own` 要知道每个键是谁建的。
-- 以前的键没记过，用最后写它的人回填。
ALTER TABLE artifact_state ADD COLUMN created_by TEXT COLLATE "C";
UPDATE artifact_state SET created_by = updated_by;
