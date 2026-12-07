-- M5 安全修复（docs/m5-contract.md §9 安全修复）：上传文件的归属节点。能看到归属节点的人能读这个文件；
-- file_refs（正文里引用了哪些文件，索引器记的）只留给垃圾回收用，不再管权限。
-- files.home_id 这一列由迁移代码先加上（SQLite 的 ADD COLUMN 没有 IF NOT EXISTS，见 sqlite.rs 的 COLUMNS），
-- 这里只回填和建索引，能重跑。
--
-- 回填：有引用的，取创建最早的那个引用节点（同一个工作区里的）；没有引用的留空（只有上传者和管理员能读）。
UPDATE files SET home_id = (
    SELECT r.page_id FROM file_refs r JOIN pages p ON p.id = r.page_id
    WHERE r.file_id = files.id AND p.workspace_id = files.workspace_id
    ORDER BY p.created_at, p.id LIMIT 1
) WHERE home_id IS NULL;
CREATE INDEX IF NOT EXISTS files_home ON files(home_id);
