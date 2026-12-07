-- M5 安全修复（docs/m5-contract.md §9 安全修复）：上传文件的归属节点。能看到归属节点的人能读这个文件；
-- file_refs（正文里引用了哪些文件，索引器记的）只留给垃圾回收用，不再管权限。能重跑。
ALTER TABLE files ADD COLUMN IF NOT EXISTS home_id TEXT COLLATE "C";
-- 已有文件的归属不在这里回填（M5 安全修复第二轮）：挪到了 Rust 里的一次性升级步骤（Core::upgrade_file_access，
-- 排在补记库格子引用之后，设置键 access:file_home 记着做过没有），见 SQLite 那份的说明。
CREATE INDEX IF NOT EXISTS files_home ON files(home_id);
