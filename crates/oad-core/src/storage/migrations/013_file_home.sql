-- M5 安全修复（docs/m5-contract.md §9 安全修复）：上传文件的归属节点。能看到归属节点的人能读这个文件；
-- file_refs（正文里引用了哪些文件，索引器记的）只留给垃圾回收用，不再管权限。
-- files.home_id 这一列由迁移代码先加上（SQLite 的 ADD COLUMN 没有 IF NOT EXISTS，见 sqlite.rs 的 COLUMNS），
-- 这里只建索引，能重跑。
--
-- 已有文件的归属不在这里回填（M5 安全修复第二轮）：回填要用到库格子的引用，那是 Core 打开时才补记的
-- （backfill_row_file_refs），比迁移晚；回填规则也要看编辑记录。回填挪到了 Rust 里的一次性升级步骤
-- （Core::upgrade_file_access，排在补记库格子引用之后，设置键 access:file_home 记着做过没有）。
CREATE INDEX IF NOT EXISTS files_home ON files(home_id);
