//! MCP 的中英文：给 Agent 的固定文字、工具说明、参数说明、服务说明都在 [`MCP`] 这一张表里。
//! 中文原文就是键；英文 Agent（`PATCH /api/v1/agents/{id}` 设 `locale: "en"`）拿英文。
use oad_core::i18n::{CORE, DB_ENGINE, Lang, Table, t_in, translate};

/// 一句固定文字：`tr!(lang, "已建页面《{title}》", title = x)`。
macro_rules! tr {
    ($lang:expr, $zh:expr $(, $k:ident = $v:expr)* $(,)?) => {
        $crate::i18n::t($lang, $zh, &[$((stringify!($k), ($v).to_string().as_str())),*])
    };
}
pub(crate) use tr;

pub fn t(lang: Lang, zh: &str, args: &[(&str, &str)]) -> String {
    t_in(&[MCP, CORE, DB_ENGINE], lang, zh, args)
}

/// 已经拼好的中文（core 的错误信息等）翻成英文；对不上的原样。
pub fn tr_msg(lang: Lang, msg: &str) -> String {
    translate(&[MCP, CORE, DB_ENGINE], lang, msg)
}

/// 给模型的服务说明（initialize 的 instructions）。
pub const INSTRUCTIONS: &str = "这是 Open Agent Artifacts：团队和 AI agent 共用的作品库，里面有作品（网页）、文档和数据库。\n\
- 页面正文按“块”组织（段落、标题、列表、表格……）。read_page 返回的正文里，每个顶层块前面有一行 ⟦块编号⟧，改的时候用这个编号指定块。\n\
- 改页面前先 read_page，拿到 base；edit_page / rewrite_page 时把 base 带回来。服务器在那个版本上改再合并，你读完之后别人新打的字不会被你覆盖。\n\
- 小改用 edit_page（按块替换、插入、删除，几步一起执行）；大改才用 rewrite_page（整页换，没变的块沿用编号，评论还挂着）。\n\
- 改一个列表、表格时，把整块的新 Markdown 给出来，服务器会沿用没变的项的编号。\n\
- 有人在评论里叫你时，用 my_notifications 取通知；回复和标成已解决用 comment。\n\
- 数据库（表格）：db_create 建库，db_schema 改列，db_add 加行，db_update 改格子，db_query 按条件查。属性和值都写名字（“状态”: “进行中”），不用写编号。\n\
  库里的每一行也是一个页面：行的正文照样用 read_page / edit_page（page_id 就是行 id），read_page 读行时先列属性。\n\
- 作品（artifact）是团队作品库里的网页（HTML 等一组文件，每次发布是一个新版本）：第一次写前先读 artifact_guide；publish_artifact 新建或发新版本，edit_artifact 小改，read_artifact 读。改的时候带上 base_version（最新版本号），冲突了就重读再改。\n\
- 想让人先过目再生效时，edit_page / rewrite_page 带 mode: \"suggest\"：改动变成修订建议（read_page 里是 {++插入++}[^s:编号]、{--删除--}[^s:编号] 这样的 CriticMarkup），人接受了才算数。\n\
- 写长文档可以先建骨架：每一节先放一行 <?pending 这一节要写什么?>（占位块，别人能看到你要写什么），再用 edit_page 的 replace 逐个换成正文。详见 artifact_guide(topic: \"docs\")。\n\
- 页面可以各自设访问权限：看不到的页面工具会报“不存在”。别把私密页面里的内容写到别人能看到的地方，详见 artifact_guide(topic: \"docs\")。\n\
- 写给人看的内容用页面原来的语言。";

const INSTRUCTIONS_EN: &str = "This is Open Agent Artifacts: a library shared by a team and its AI agents, holding artifacts (web pages), documents and databases.\n\
- Page bodies are made of blocks (paragraphs, headings, lists, tables...). In the body returned by read_page, every top-level block is preceded by a line ⟦block_id⟧; use that id to target the block when editing.\n\
- Before editing a page, call read_page to get base, and pass base back to edit_page / rewrite_page. The server applies your change on that version and merges, so text others typed after your read is not overwritten.\n\
- Use edit_page for small changes (replace, insert or delete blocks, several steps at once); use rewrite_page only for big rewrites (replaces the whole page; unchanged blocks keep their ids and comments stay attached).\n\
- When changing a list or a table, give the new Markdown of the whole block; the server keeps the ids of unchanged items.\n\
- When someone mentions you in a comment, fetch it with my_notifications; reply and resolve with comment.\n\
- Databases (tables): db_create creates one, db_schema changes columns, db_add adds rows, db_update changes cells, db_query queries by conditions. Write properties and values by name (\"Status\": \"In progress\"), not by id.\n\
  Every row of a database is also a page: read and edit a row's body with read_page / edit_page (page_id is the row id); read_page on a row lists its properties first.\n\
- Artifacts are web pages in the team's library (a set of files such as HTML; every publish is a new version): read artifact_guide before writing your first one; publish_artifact creates one or publishes a new version, edit_artifact makes small changes, read_artifact reads it. Pass base_version (the latest version number) when changing one; on a conflict, read again and redo the change.\n\
- When people should review a change before it takes effect, pass mode: \"suggest\" to edit_page / rewrite_page: the change becomes a suggestion (CriticMarkup such as {++inserted++}[^s:id] and {--deleted--}[^s:id] in read_page) and only counts once a person accepts it.\n\
- For a long document you can lay out a skeleton first: put a line <?pending what this section will say?> for each section (a placeholder block, so others see what you are about to write), then replace them one by one with edit_page. See artifact_guide(topic: \"docs\").\n\
- Pages can have their own access settings: tools say \"not found\" for pages you cannot see. Do not copy content from private pages to places others can see; see artifact_guide(topic: \"docs\").\n\
- Write content meant for people in the page's original language.";

pub static MCP: Table = &[
    (INSTRUCTIONS, INSTRUCTIONS_EN),
    // 工具说明
    (
        "全文搜索页面和数据库的行：中文按词、英文按词干，标题优先。返回页面编号（行就是行 id）、标题和命中的片段（**加粗**的是命中的词），命中在正文里时还给块编号。不知道页面编号时先用它，或者用 list_pages 看目录。",
        "Full-text search over pages and database rows (Chinese by word, English by stem; titles rank first). Returns page ids (for a row, the row id), titles and matching snippets (matched words in **bold**), plus the block id when the hit is in the body. Use it when you don't know a page id, or browse with list_pages.",
    ),
    (
        "页面目录：缩进表示层级，每行是标题、page_id 和更新时间；数据库、作品会标出种类。",
        "Page tree: indentation shows nesting; each line has the title, page_id and last update time; databases and artifacts are marked.",
    ),
    (
        "读一个页面：标题、正文（每个顶层块前面一行 ⟦块编号⟧，块内容是 Markdown）、base（改的时候带回来）和没解决的评论概要。页面很长时分段读：结果末尾会告诉你下一段从哪块开始。",
        "Read a page: title, body (each top-level block preceded by a line ⟦block_id⟧, block content in Markdown), base (pass it back when editing) and a summary of unresolved comments. Long pages are read in parts: the end of the result tells you which block the next part starts at.",
    ),
    (
        "建一个新页面（可以带正文 Markdown），返回 page_id、网页链接和 base。",
        "Create a new page (optionally with a Markdown body). Returns page_id, the web link and base.",
    ),
    (
        "按块改页面。ops 依次执行、一次提交（一步出错就都不改）：replace{block, markdown} 换掉一块（markdown 可以是多块）；insert_after{block, markdown} / insert_before{block, markdown} 插入；append{markdown} 加到最后；delete{block} 删掉。block 是 read_page 里 ⟦⟧ 中的编号，只能是顶层块：改列表、表格里的一项就把整个列表 / 表格的新 Markdown 给出来。一定带上 read_page 给的 base。返回每一步涉及的块编号和新的 base（接着改就用新的）。mode: \"suggest\" 时改动写成修订建议（换掉的字划掉、新字标成插入，delete 只标删除），人在网页上接受了才生效，返回建议编号。",
        "Edit a page block by block. ops run in order and commit together (if one step fails nothing changes): replace{block, markdown} replaces a block (markdown may be several blocks); insert_after{block, markdown} / insert_before{block, markdown} insert; append{markdown} adds at the end; delete{block} deletes. block is the id inside ⟦⟧ from read_page and must be a top-level block: to change one item of a list or table, give the new Markdown of the whole list / table. Always pass the base from read_page. Returns the block ids touched by each step and the new base (use it for further edits). With mode: \"suggest\" the change is written as a suggestion (replaced words struck through, new words marked as inserted, delete only marks the block as deleted) and takes effect once a person accepts it on the web; returns the suggestion id.",
    ),
    (
        "整页换成新的 Markdown（大改时用；小改用 edit_page）。没变的块沿用编号，挂在上面的评论还在。带上 read_page 给的 base。可以顺便改标题。mode: \"suggest\" 时按块对齐，把改动写成修订建议，返回建议编号。",
        "Replace the whole page with new Markdown (for big rewrites; use edit_page for small changes). Unchanged blocks keep their ids and their comments stay attached. Pass the base from read_page. Can also change the title. With mode: \"suggest\" blocks are aligned and the changes are written as a suggestion; returns the suggestion id.",
    ),
    (
        "改页面的标题、图标，或者移动页面（parent_id 给 \"root\" 移到最外层；after 给 \"first\" 放同级最前）。",
        "Change a page's title or icon, or move it (parent_id \"root\" moves it to the top level; after \"first\" puts it first among its siblings).",
    ),
    (
        "把页面（连同子页面）移到回收站。",
        "Move a page (with its subpages) to the trash.",
    ),
    (
        "列出页面的评论串：每串挂在哪一块（⟦块编号⟧ 和当时选中的原文）、谁说了什么、回复。默认只列没解决的。",
        "List a page's comment threads: which block each is attached to (⟦block_id⟧ and the text selected at the time), who said what, and replies. Only unresolved threads by default.",
    ),
    (
        "评论：给 page_id + body 写一条新评论（可以加 block 挂在某一块上）；给 thread_id + body 回复一串；给 thread_id + resolve: true 把这串标成已解决（false 重新打开），可以和 body 一起给（先回复再解决）。",
        "Comment: page_id + body writes a new comment (add block to attach it to a block); thread_id + body replies to a thread; thread_id + resolve: true marks the thread resolved (false reopens it), and can be combined with body (reply first, then resolve).",
    ),
    (
        "上传一个文件（图片、PDF、表格……，内容用 base64），存到这个工作区。返回能直接放进页面的 Markdown：图片是 ![](网址)，别的文件是单独一行的网址（网页里显示成文件卡片）。再用 edit_page / create_page 把它写进页面。写进哪一页，看得到那一页的人就能看；写进去之前只有你和管理员能看。",
        "Upload a file (image, PDF, spreadsheet..., content in base64) to this workspace. Returns Markdown you can put straight into a page: images are ![](url), other files are a URL on its own line (shown as a file card on the web). Then write it into a page with edit_page / create_page. Whoever can see the page you write it into can see the file; until then only you and admins can.",
    ),
    (
        "页面的历史版本：新的在前，每版有版本号、时间、种类（自动 / Agent 写入 / 恢复 / 手动）和改过的人；还列出每一版比上一版改了哪些块。要回到某一版用 restore_version。",
        "A page's version history, newest first: each version has its number, time, kind (auto / agent write / restore / manual) and who changed it, plus which blocks changed compared with the previous version. Use restore_version to go back to a version.",
    ),
    (
        "把页面或作品恢复到某一版（页面用 page_history 里的版本号，作品用 artifact_versions 里的）。恢复是一次新的改动，之后的历史都还在，随时能再恢复回来。",
        "Restore a page or an artifact to an earlier version (for pages the number from page_history, for artifacts the one from artifact_versions). Restoring is a new change; later history is kept, so you can always restore back.",
    ),
    (
        "建一个数据库（表格）。返回 db_id 和表结构。之后用 db_add 加行、db_query 查。",
        "Create a database (table). Returns db_id and the schema. Then add rows with db_add and query with db_query.",
    ),
    (
        "改数据库的表结构（加列、改名、改类型、删列、改选项、改公式），属性写名字。一批改动一起提交。返回新的表结构和这次改动的 seq（撤销：db_schema(ops: [{op: \"undo\", seq}])，删掉的列和值都能放回来）。",
        "Change a database's schema (add, rename, retype or delete columns, change options or formulas), naming properties by name. A batch of changes commits together. Returns the new schema and the seq of this change (undo: db_schema(ops: [{op: \"undo\", seq}]); deleted columns and their values come back).",
    ),
    (
        "查数据库的行：按条件筛选、排序、搜索，返回 Markdown 表格（值是名字，不是编号），每行带 row_id，末尾是总数。不给条件就是全部（按库里的顺序）。行的正文用 read_page(row_id) 读。",
        "Query database rows: filter, sort and search; returns a Markdown table (values are names, not ids) with row_id on every row and the total at the end. No conditions means all rows (in database order). Read a row's body with read_page(row_id).",
    ),
    (
        "往数据库里加行。属性写名字，值也写名字（选项名、人名、行的名称、日期 2026-11-20、勾选 是 / 否）；单选、多选里没有的选项会新加上。返回新行的 row_id。",
        "Add rows to a database. Write properties by name and values by name too (option names, people's names, row names, dates like 2026-11-20, checkboxes as true / false); options missing from a select or multi-select are added. Returns the new row_ids.",
    ),
    (
        "改数据库里的行：`[{ row_id, set: { \"状态\": \"已完成\", \"价格\": 120 } }]`，属性和值写名字，null 清空。只改给了的格子（别人同时改别的格子不受影响）。公式、汇总这些算出来的不能改。",
        "Change database rows: `[{ row_id, set: { \"Status\": \"Done\", \"Price\": 120 } }]`, properties and values by name, null clears. Only the given cells change (others editing other cells at the same time are unaffected). Computed values such as formulas and rollups can't be changed.",
    ),
    (
        "取发给你的通知（比如有人在评论里叫你）。每条带一段说明：哪个页面、哪一段、评论内容、该怎么回复。处理完后下次调用时把最后一条的编号作为 after 传进来，它和之前的会标成已处理。可以用 wait 等新通知（最多 60 秒）。",
        "Fetch notifications for you (e.g. someone mentioned you in a comment). Each comes with a note: which page, which passage, the comment and how to reply. When done, pass the last notification's id as after on the next call to mark it and earlier ones handled. Use wait to wait for new notifications (up to 60 seconds).",
    ),
    // 参数说明
    (
        "要找的词，在标题和正文里按子串匹配（不分大小写）。",
        "Words to find, matched as substrings in titles and bodies (case-insensitive).",
    ),
    (
        "最多返回几页，默认 10。",
        "Maximum number of pages to return, default 10.",
    ),
    (
        "只列这个页面下面的子页面；不给就列整个工作区。",
        "Only list the subpages of this page; omit to list the whole workspace.",
    ),
    (
        "从这个块开始读（分段读长页面时用上次结果末尾给的编号）。",
        "Start reading at this block (for long pages, use the id given at the end of the previous result).",
    ),
    (
        "最多读几块，默认 200。",
        "Maximum number of blocks to read, default 200.",
    ),
    (
        "正文 Markdown（可以不给，建空页）。",
        "Body Markdown (optional; omit for an empty page).",
    ),
    (
        "父页面；不给就建在最外层。",
        "Parent page; omit to create at the top level.",
    ),
    (
        "放在同级里哪个页面后面；不给就放最后。",
        "Put it after this sibling page; omit to put it last.",
    ),
    (
        "把 block 换成 markdown（可以是多块）",
        "Replace block with markdown (may be several blocks)",
    ),
    ("在 block 后面插入 markdown", "Insert markdown after block"),
    ("在 block 前面插入 markdown", "Insert markdown before block"),
    (
        "在页面最后加上 markdown",
        "Append markdown at the end of the page",
    ),
    ("删掉 block", "Delete block"),
    (
        "操作：replace / insert_after / insert_before / append / delete。",
        "Operation: replace / insert_after / insert_before / append / delete.",
    ),
    (
        "块编号（read_page 里 ⟦⟧ 中的那串）；append 不用给。",
        "Block id (the string inside ⟦⟧ in read_page); not needed for append.",
    ),
    (
        "新内容（Markdown）；delete 不用给。",
        "New content (Markdown); not needed for delete.",
    ),
    (
        "read_page 给的 base，原样带回来。",
        "The base from read_page, passed back unchanged.",
    ),
    (
        "依次执行的操作；一步出错就都不改。",
        "Operations run in order; if one step fails nothing changes.",
    ),
    (
        "整页的新正文（Markdown）。",
        "The new body of the whole page (Markdown).",
    ),
    (
        "直接改，还是提修订建议。",
        "Edit directly, or make a suggestion.",
    ),
    (
        "edit（默认）直接改；suggest 把改动写成修订建议，人接受了才生效（同一块一次只能改一步）。",
        "edit (default) changes the page directly; suggest writes the change as a suggestion that takes effect once a person accepts it (one step per block in a single call).",
    ),
    (
        "edit（默认）直接改；suggest 按块对齐后把改动写成修订建议，人接受了才生效。",
        "edit (default) changes the page directly; suggest aligns the blocks and writes the changes as a suggestion that takes effect once a person accepts it.",
    ),
    (
        "这次的改动是修订建议，编号 {sid}（read_page 里显示成带 [^s:{sid}] 的 CriticMarkup）。人在网页上接受或拒绝，处理了会通知你。",
        "This change is a suggestion with id {sid} (shown in read_page as CriticMarkup tagged [^s:{sid}]). A person accepts or rejects it on the web; you will be notified when they do.",
    ),
    (
        "和现在的内容一样，没有提出建议。",
        "Same as the current content; no suggestion was made.",
    ),
    ("顺便改标题。", "Also change the title."),
    (
        "图标（一个 emoji）；给空字符串清掉。",
        "Icon (one emoji); an empty string clears it.",
    ),
    (
        "移到这个页面下面；给 \"root\" 移到最外层。",
        "Move under this page; \"root\" moves it to the top level.",
    ),
    (
        "移动时放在同级里这个页面后面；给 \"first\" 放最前；不给放最后。",
        "When moving, put it after this sibling page; \"first\" puts it first; omit to put it last.",
    ),
    (
        "也列出已解决的，默认只列没解决的。",
        "Also list resolved threads; by default only unresolved ones.",
    ),
    (
        "新评论：评论哪个页面。",
        "New comment: the page to comment on.",
    ),
    (
        "回复 / 解决：哪一串评论。",
        "Reply / resolve: which thread.",
    ),
    ("评论内容（Markdown）。", "Comment text (Markdown)."),
    (
        "新评论挂在哪一块上（块编号）；不给就是对整页的评论。",
        "Block to attach a new comment to (block id); omit for a comment on the whole page.",
    ),
    (
        "true：把这串标成已解决；false：重新打开。",
        "true: mark the thread resolved; false: reopen it.",
    ),
    (
        "文件名（带扩展名，比如 chart.png）。",
        "File name (with extension, e.g. chart.png).",
    ),
    ("文件内容，base64 编码。", "File content, base64-encoded."),
    (
        "最多列几版，默认 30。",
        "Maximum number of versions to list, default 30.",
    ),
    (
        "版本号（页面：page_history 里 # 后面的数；作品：artifact_versions 里 v 后面的数）。",
        "Version number (pages: the number after # in page_history; artifacts: the number after v in artifact_versions).",
    ),
    (
        "属性（列），按顺序：`[{ \"name\": \"状态\", \"type\": \"status\" }, { \"name\": \"价格\", \"type\": \"number\", \"format\": \"cny\" },\n{ \"name\": \"标签\", \"type\": \"multi_select\", \"options\": [\"急\", \"慢\"] }, { \"name\": \"总价\", \"type\": \"formula\", \"formula\": \"prop(\\\"价格\\\") * 2\" }]`。\n类型：title、text、number、select、multi_select、status、date、person、checkbox、url、email、phone、files、\ncreated_time、updated_time、created_by、updated_by、relation（给 db_id，twoway: true 是双向）、rollup（给 relation、prop、fn）、formula、unique_id、button。\n标题列自动有（叫“名称”）；想换名字就放一个 type 为 title 的。",
        "Properties (columns), in order: `[{ \"name\": \"Status\", \"type\": \"status\" }, { \"name\": \"Price\", \"type\": \"number\", \"format\": \"usd\" },\n{ \"name\": \"Tags\", \"type\": \"multi_select\", \"options\": [\"urgent\", \"later\"] }, { \"name\": \"Total\", \"type\": \"formula\", \"formula\": \"prop(\\\"Price\\\") * 2\" }]`.\nTypes: title, text, number, select, multi_select, status, date, person, checkbox, url, email, phone, files,\ncreated_time, updated_time, created_by, updated_by, relation (give db_id; twoway: true makes it two-way), rollup (give relation, prop, fn), formula, unique_id, button.\nThe title column exists automatically; to rename it, include one with type title.",
    ),
    (
        "建在哪个页面下面；不给就在最外层。",
        "Parent page; omit to create at the top level.",
    ),
    (
        "依次执行的改动，一步出错就都不改：\n`{op: \"add\", name, type, options?, formula?, format?, after?}`、`{op: \"rename\", prop, name}`、`{op: \"change_type\", prop, type}`（能转的值转过去）、\n`{op: \"delete\", prop}`、`{op: \"set_options\", prop, options}`、`{op: \"set_formula\", prop, formula}`、`{op: \"update\", prop, ...}`、`{op: \"move\", prop, after?}`、\n`{op: \"undo\", seq}`（撤销第 seq 次表结构改动，seq 是之前 db_schema 返回的）。prop 写属性名。",
        "Changes run in order; if one step fails nothing changes:\n`{op: \"add\", name, type, options?, formula?, format?, after?}`, `{op: \"rename\", prop, name}`, `{op: \"change_type\", prop, type}` (convertible values are converted),\n`{op: \"delete\", prop}`, `{op: \"set_options\", prop, options}`, `{op: \"set_formula\", prop, formula}`, `{op: \"update\", prop, ...}`, `{op: \"move\", prop, after?}`,\n`{op: \"undo\", seq}` (undo schema change number seq, as returned earlier by db_schema). prop is the property name.",
    ),
    (
        "筛选：`{ \"op\": \"and\", \"items\": [{ \"prop\": \"状态\", \"cond\": \"eq\", \"value\": \"进行中\" }, { \"prop\": \"价格\", \"cond\": \"gt\", \"value\": 100 }] }`，\n可以嵌套 `{ op: \"or\", items: [...] }`。cond：eq、neq、contains、not_contains、starts_with、gt、gte、lt、lte、empty、not_empty、is_within（past_week、next_month…）、checked…",
        "Filter: `{ \"op\": \"and\", \"items\": [{ \"prop\": \"Status\", \"cond\": \"eq\", \"value\": \"In progress\" }, { \"prop\": \"Price\", \"cond\": \"gt\", \"value\": 100 }] }`,\ncan nest `{ op: \"or\", items: [...] }`. cond: eq, neq, contains, not_contains, starts_with, gt, gte, lt, lte, empty, not_empty, is_within (past_week, next_month...), checked...",
    ),
    (
        "排序：`[{ \"prop\": \"价格\", \"dir\": \"desc\" }]`。",
        "Sorts: `[{ \"prop\": \"Price\", \"dir\": \"desc\" }]`.",
    ),
    (
        "从这个视图（名字或 id）的筛选、排序出发。",
        "Start from the filters and sorts of this view (name or id).",
    ),
    (
        "搜索：任一格包含这些字。",
        "Search: any cell contains this text.",
    ),
    (
        "最多几行，默认 50（最多 500）。",
        "Maximum rows, default 50 (at most 500).",
    ),
    ("跳过前几行（翻页）。", "Skip this many rows (paging)."),
    (
        "每行一个对象：`{ \"名称\": \"写周报\", \"状态\": \"进行中\", \"截止\": \"2026-11-20\", \"负责人\": \"张三\" }`；\n可以带 `body`（行的正文，Markdown）和 `after`（排在这一行后面）。",
        "One object per row: `{ \"Name\": \"Write weekly report\", \"Status\": \"In progress\", \"Due\": \"2026-11-20\", \"Owner\": \"Alice\" }`;\nmay include `body` (the row's body, Markdown) and `after` (place after this row).",
    ),
    (
        "要改的格子：`{ \"状态\": \"已完成\" }`；写 null 清空。",
        "Cells to change: `{ \"Status\": \"Done\" }`; null clears.",
    ),
    (
        "上次处理到的通知编号：编号不大于它的会标成已处理，只返回它之后的。不给就返回所有还没处理的。",
        "Id of the last notification you handled: notifications up to it are marked handled and only later ones are returned. Omit to get all unhandled ones.",
    ),
    (
        "没有新通知时最多等几秒（0 到 60），默认不等。",
        "Seconds to wait when there are no new notifications (0 to 60); default no waiting.",
    ),
    // 出错
    (
        "要用 Agent 的 token：Authorization: Bearer oad_...",
        "An agent token is required: Authorization: Bearer oad_...",
    ),
    ("找不到：{m}", "Not found: {m}"),
    ("没有权限：{m}", "Forbidden: {m}"),
    ("参数不对：{m}", "Bad arguments: {m}"),
    ("冲突：{m}", "Conflict: {m}"),
    ("已失效：{m}", "Gone: {m}"),
    (
        "去外部网站取东西失败：{m}",
        "Fetching from an external site failed: {m}",
    ),
    ("没有登录：{m}", "Not signed in: {m}"),
    (
        "服务器内部错误，稍后再试",
        "Internal server error, try again later",
    ),
    ("没有 Agent token", "No agent token"),
    (
        "base 不对：要原样用 read_page 给的 base",
        "Invalid base: pass back the base from read_page unchanged",
    ),
    ("Agent 已撤销", "The agent has been revoked"),
    ("第 {n} 步要给 block", "Step {n} needs block"),
    ("第 {n} 步要给 markdown", "Step {n} needs markdown"),
    (
        "给了 thread_id，还要给 body 或 resolve",
        "With thread_id, also give body or resolve",
    ),
    (
        "要给 page_id（新评论）或 thread_id（回复 / 解决）",
        "Give page_id (new comment) or thread_id (reply / resolve)",
    ),
    ("新评论要给 body", "A new comment needs body"),
    (
        "content_base64 不是合法的 base64",
        "content_base64 is not valid base64",
    ),
    (
        "props 里每一项要是 { name, type, ... }",
        "Each item in props must be { name, type, ... }",
    ),
    ("没有视图「{v}」", "No view \"{v}\""),
    ("rows 是空的", "rows is empty"),
    ("{row} 不是数据库里的行", "{row} is not a database row"),
    (
        "页面里没有块 ⟦{id}⟧（顶层块才行）",
        "The page has no block ⟦{id}⟧ (only top-level blocks work)",
    ),
    // 工具结果
    (
        "这是一个数据库（db_id: {id}，共 {seq} 次改动）。属性：\n{schema}查行用 db_query(db_id: \"{id}\")，加行 db_add，改行 db_update。\n\n",
        "This is a database (db_id: {id}, {seq} schema changes). Properties:\n{schema}Query rows with db_query(db_id: \"{id}\"), add rows with db_add, change rows with db_update.\n\n",
    ),
    (
        "已建页面《{title}》\npage_id: {id}\n网页：{url}\nbase: {base}",
        "Created page \"{title}\"\npage_id: {id}\nWeb: {url}\nbase: {base}",
    ),
    (
        "已重写，现在共 {n} 块。\nbase: {base}",
        "Rewritten; the page now has {n} blocks.\nbase: {base}",
    ),
    (
        "已更新：《{title}》 page_id: {id}",
        "Updated: \"{title}\" page_id: {id}",
    ),
    ("，图标 {icon}", ", icon {icon}"),
    ("，现在在 {parent} 下面", ", now under {parent}"),
    ("，现在在最外层", ", now at the top level"),
    (
        "已移到回收站：《{title}》和它的 {n} 个子页面",
        "Moved to trash: \"{title}\" and its {n} subpages",
    ),
    ("已移到回收站：《{title}》", "Moved to trash: \"{title}\""),
    ("已回复（comment_id: {id}）", "Replied (comment_id: {id})"),
    ("已标成已解决", "marked resolved"),
    ("已重新打开", "reopened"),
    ("，", ", "),
    ("{what}（thread_id: {id}）", "{what} (thread_id: {id})"),
    ("已评论（thread_id: {id}）", "Commented (thread_id: {id})"),
    ("{mime}，{size} 字节", "{mime}, {size} bytes"),
    ("，{w}×{h}", ", {w}×{h}"),
    (
        "已上传《{name}》（{info}）。放进页面用这段 Markdown：\n{md}",
        "Uploaded \"{name}\" ({info}). Put it into a page with this Markdown:\n{md}",
    ),
    (
        "已恢复到第 {v} 版（新的一版是 #{new}）\nbase: {base}",
        "Restored to version {v} (the new version is #{new})\nbase: {base}",
    ),
    (
        "已建数据库《{title}》\ndb_id: {id}\n网页：{url}\n属性：\n{schema}{notes}",
        "Created database \"{title}\"\ndb_id: {id}\nWeb: {url}\nProperties:\n{schema}{notes}",
    ),
    (
        "已撤销第 {s} 次改动（新的 seq: {seq}）\n",
        "Undid change {s} (new seq: {seq})\n",
    ),
    ("没有变化", "No changes"),
    (
        "已改表结构（{n} 处，seq: {seq}；撤销用这个 seq）\n",
        "Schema changed ({n} changes, seq: {seq}; undo with this seq)\n",
    ),
    (
        "{notes}《{title}》现在的属性：\n{schema}",
        "{notes}Current properties of \"{title}\":\n{schema}",
    ),
    (
        "已加 {n} 行，row_id：\n{list}",
        "Added {n} rows, row_id:\n{list}",
    ),
    (
        "没有变化（值和原来一样）",
        "No changes (the values are the same as before)",
    ),
    ("已改 {n} 格", "Changed {n} cells"),
    (
        "注意，这些公式 / 汇总现在算不出来：\n{lines}\n",
        "Note: these formulas / rollups can't be computed now:\n{lines}\n",
    ),
    // render
    ("（无标题）", "(untitled)"),
    ("（不知道是谁）", "(unknown)"),
    (
        "没有找到和「{q}」有关的页面。",
        "No pages found for \"{q}\".",
    ),
    ("找到 {n} 条：\n", "Found {n}:\n"),
    ("（数据库的行）", " (database row)"),
    ("无标题", "Untitled"),
    (
        "- 《{title}》{kind} page_id: {id}",
        "- \"{title}\"{kind} page_id: {id}",
    ),
    (" · 块 ⟦{b}⟧", " · block ⟦{b}⟧"),
    ("［数据库］", "[database] "),
    (
        "{indent}- {icon}{kind}{title} （page_id: {id}，更新于 {time}）\n",
        "{indent}- {icon}{kind}{title} (page_id: {id}, updated {time})\n",
    ),
    ("《{title}》下面的页面：\n", "Pages under \"{title}\":\n"),
    ("找不到页面 {id}。", "Page {id} not found."),
    ("（没有子页面）", "(no subpages)"),
    ("工作区里还没有页面。", "The workspace has no pages yet."),
    ("\n共 {n} 个页面。", "\n{n} pages in total."),
    (
        "# {title}\npage_id: {id} · 更新于 {time} · 共 {n} 块\nbase: {base}\n",
        "# {title}\npage_id: {id} · updated {time} · {n} blocks\nbase: {base}\n",
    ),
    ("\n（正文是空的）\n", "\n(the body is empty)\n"),
    (
        "\n（前面还有 {n} 块没显示）",
        "\n({n} earlier blocks not shown)",
    ),
    (
        "\n（后面还有 {n} 块。接着读：read_page(page_id: \"{id}\", from_block: \"{next}\")）\n",
        "\n({n} more blocks. Continue with: read_page(page_id: \"{id}\", from_block: \"{next}\"))\n",
    ),
    (
        "\n没解决的评论（{n} 串，详细用 list_comments）：\n",
        "\nUnresolved comments ({n} threads; details via list_comments):\n",
    ),
    (
        "- thread_id: {id} · {at} · {by}：{body}{more}\n",
        "- thread_id: {id} · {at} · {by}: {body}{more}\n",
    ),
    ("（另有 {n} 条回复）", " ({n} more replies)"),
    ("挂在 ⟦{b}⟧", "on ⟦{b}⟧"),
    ("挂在页面上", "on the page"),
    ("对整页", "on the whole page"),
    ("已改好（{n} 步）：\n", "Done ({n} steps):\n"),
    ("替换 ⟦{b}⟧ → {ids}", "Replaced ⟦{b}⟧ → {ids}"),
    ("在 ⟦{b}⟧ 后面插入 {ids}", "Inserted {ids} after ⟦{b}⟧"),
    ("在 ⟦{b}⟧ 前面插入 {ids}", "Inserted {ids} before ⟦{b}⟧"),
    ("在最后加上 {ids}", "Appended {ids}"),
    ("删掉 ⟦{b}⟧", "Deleted ⟦{b}⟧"),
    ("新的 base: {base}", "New base: {base}"),
    (
        "《{title}》没有没解决的评论。",
        "\"{title}\" has no unresolved comments.",
    ),
    ("《{title}》没有评论。", "\"{title}\" has no comments."),
    (
        "《{title}》的评论（没解决的 {n} 串）：\n",
        "Unresolved comments on \"{title}\" ({n} threads):\n",
    ),
    (
        "《{title}》的评论（{n} 串）：\n",
        "Comments on \"{title}\" ({n} threads):\n",
    ),
    ("已解决", "resolved"),
    ("没解决", "unresolved"),
    (
        "\n【thread_id: {id}】{at} · {state}\n",
        "\n[thread_id: {id}] {at} · {state}\n",
    ),
    ("  - （已删除）\n", "  - (deleted)\n"),
    (
        "  - {who}（{time}）：{body}\n",
        "  - {who} ({time}): {body}\n",
    ),
    ("没有新通知。", "No new notifications."),
    ("{n} 条通知：\n", "{n} notifications:\n"),
    (
        "\n【通知 {id}】（给 {to}，{time}）\n",
        "\n[Notification {id}] (to {to}, {time})\n",
    ),
    (
        "\n处理完后调用 my_notifications(after: {last}) 把这些标成已处理并取新的。",
        "\nWhen done, call my_notifications(after: {last}) to mark these handled and fetch new ones.",
    ),
    (
        "《{title}》（db_id: {id}）\n\n",
        "\"{title}\" (db_id: {id})\n\n",
    ),
    ("没有符合条件的行。\n", "No matching rows.\n"),
    ("这一段没有行。\n", "No rows in this range.\n"),
    ("\n共 {n} 行\n", "\n{n} rows in total\n"),
    (
        "\n共 {total} 行，这里是第 {from}–{to} 行",
        "\n{total} rows in total; these are rows {from}–{to}",
    ),
    ("。下一段：offset: {end}", ". Next page: offset: {end}"),
    (
        "这是数据库《{title}》（db_id: {id}）里的一行。属性：\n",
        "This is a row of database \"{title}\" (db_id: {id}). Properties:\n",
    ),
    ("（都是空的）\n", "(all empty)\n"),
    (
        "改属性用 db_update；下面是这一行的正文。\n\n",
        "Change properties with db_update; the row's body follows.\n\n",
    ),
    (
        "《{title}》（page_id: {id}）的历史，新的在前：\n",
        "History of \"{title}\" (page_id: {id}), newest first:\n",
    ),
    ("还没有存过版本。\n", "No versions saved yet.\n"),
    ("Agent 写入", "agent write"),
    ("恢复", "restore"),
    ("手动", "manual"),
    ("自动", "auto"),
    (" · 「{label}」", " · \"{label}\""),
    (
        "（加 {a} 块、改 {c} 块、删 {r} 块）",
        " (blocks: {a} added, {c} changed, {r} removed)",
    ),
    // 作品：工具说明
    (
        "作品（artifact，团队作品库里的网页）怎么写：页面要求、沙箱里不能用什么、能从哪些 CDN 加载、运行时 window.oaa、发布和改版的规则，带一个完整的例子。第一次写作品前先读。topic: \"capabilities\" 给出能力列表和 oaa.d.ts；topic: \"docs\" 讲文档（页面）的建议模式和占位块。",
        "How to write artifacts (web pages in the team's library): page requirements, what doesn't work in the sandbox, which CDNs can be loaded, the window.oaa runtime, rules for publishing and revising, with a complete example. Read it before writing your first artifact. topic: \"capabilities\" gives the capability list and oaa.d.ts; topic: \"docs\" covers suggest mode and placeholder blocks in documents (pages).",
    ),
    (
        "作品页面能用的能力（user、state、comments、assets、downloads、db、room、databases、agent、sample、content）。不给 capability：每个能力一行说明；给了：这个能力的用法示例和类型定义。",
        "Capabilities artifact pages can use (user, state, comments, assets, downloads, db, room, databases, agent, sample, content). Without capability: one line per capability; with it: usage examples and type definitions for that capability.",
    ),
    (
        "发布作品：不给 artifact_id 就新建一个（files 里至少要有 index.html，一个完整的 HTML 文档）；给了就在它上面发新版本，必须带 base_version（read_artifact 给的最新版本号，不是最新就整次不生效）。mode 默认 patch：没给的文件保留；replace：只留这次给的。小改用 edit_artifact。返回 artifact_id、版本号、网页地址和文件清单。写之前先看 artifact_guide。",
        "Publish an artifact: without artifact_id a new one is created (files must include index.html, one complete HTML document); with it a new version is published on top of it, and base_version is required (the latest version number from read_artifact; if it isn't the latest, nothing changes). mode defaults to patch: files you don't send are kept; replace keeps only the files you send. Use edit_artifact for small changes. Returns artifact_id, the version number, the web link and the file list. Read artifact_guide before writing.",
    ),
    (
        "小改作品：在一个文件里按原文替换。edits 依次执行：每段的 old_text 要和文件原文一字不差（包括空白和缩进），而且只出现一次；有一段对不上整次都不生效。改完发一个新版本。必须带 base_version（read_artifact 给的最新版本号）。失败时会说第几段、为什么：先 read_artifact 看清现在的内容再试。",
        "Make small changes to an artifact by replacing text in one file. edits run in order: each old_text must match the file exactly (whitespace and indentation included) and occur exactly once; if one doesn't match, nothing is applied. The result is published as a new version. base_version is required (the latest version number from read_artifact). On failure you're told which edit and why: read_artifact to see the current content, then retry.",
    ),
    (
        "读作品：摘要（标题、类型、最新版本号、声明的能力、文件清单）加一个文件的原文（默认 index.html，类型作品默认主内容文件；按行分段，后面还有时给 offset 接着读）。二进制文件只给大小和类型。改作品前先读，拿最新版本号当 base_version。",
        "Read an artifact: a summary (title, type, latest version number, declared capabilities, file list) plus the text of one file (index.html by default, the main content file for an artifact made from a type; by line ranges, and when there's more you get the offset to continue). Binary files only show size and type. Read before changing an artifact and use the latest version number as base_version.",
    ),
    (
        "声明作品页面要用的能力（user、state、comments、assets、downloads、db、room、databases、agent、sample、content），整个替换掉原来的声明。没声明的能力页面里 oaa.use() 拿到的是 null。不发新版本。",
        "Declare the capabilities an artifact's page uses (user, state, comments, assets, downloads, db, room, databases, agent, sample, content), replacing the previous declaration. Undeclared capabilities return null from oaa.use() in the page. Doesn't publish a new version.",
    ),
    // 作品类型（M3）：工具说明、参数说明、给模型读的文字
    (
        "工作区能用的作品类型：每个类型的 id、名字、一句话说明、版本，是不是原生（doc 文档、database 数据库）。类型提供做好的页面，你只写内容。要做清单、看板、投票这类常见的东西时先看这里。",
        "Artifact types available in the workspace: each type's id, name, one-line description, version, and whether it's native (doc for documents, database for databases). A type provides a finished page; you only write the content. Check here first when making something common like a checklist, a kanban board or a poll.",
    ),
    (
        "一个作品类型的详情：写作说明（SKILL.md）、内容文件放在哪（content.root、主内容文件 content.index）、内容的 JSON Schema（有的话）、模板里的文件、页面用的能力。用类型建作品前先读。",
        "Details of an artifact type: its writing guide (SKILL.md), where the content files go (content.root, the main content file content.index), the content's JSON Schema (if any), the files in its template, and the capabilities its page uses. Read it before creating an artifact from a type.",
    ),
    (
        "从类型建作品：files 盖掉模板里的同名文件，路径都要在类型的 content.root 下；主内容文件不符合类型的 schema 时不建，错误里列出哪里不对。返回和 publish_artifact 一样（artifact_id、版本号、网页地址、文件清单）。type 是 doc 时建文档（files 里给 content.md）；database 请用 db_create。先用 describe_type 看说明。",
        "Create an artifact from a type: files replace the template's files with the same path, and all paths must be under the type's content.root; if the main content file doesn't match the type's schema nothing is created and the error lists what's wrong. Returns the same as publish_artifact (artifact_id, version number, web link, file list). With type doc a document is created (give content.md in files); for database use db_create. Read the guide with describe_type first.",
    ),
    (
        "类型的 id（list_types 给的，如 kanban）。",
        "The type's id (from list_types, e.g. kanban).",
    ),
    (
        "类型的 id（list_types 给的）。doc 建文档；database 不在这里建（用 db_create）。",
        "The type's id (from list_types). doc creates a document; databases aren't created here (use db_create).",
    ),
    (
        "标题；不给用类型的名字。",
        "Title; defaults to the type's name.",
    ),
    (
        "内容文件：[{ path, content }]，盖掉模板里的同名文件；路径要在类型的 content.root 下（describe_type 给的）。doc 类型给 content.md（Markdown 正文）。",
        "Content files: [{ path, content }], replacing the template's files with the same path; paths must be under the type's content.root (from describe_type). For the doc type give content.md (the Markdown body).",
    ),
    (
        "放在哪个页面下面；不给就在最外层。",
        "Which page to put it under; top level if omitted.",
    ),
    (
        "作品自己的能力声明（写法同 declare_capabilities），和类型的能力合在一起；不能多出类型声明了的能力。比如看板列出要读的库：{\"databases\": {\"ids\": [\"<库的 page_id>\"]}}。",
        "The artifact's own capability declaration (written as for declare_capabilities), merged with the type's; it may only set capabilities the type declares. For example a dashboard listing the databases it reads: {\"databases\": {\"ids\": [\"<database page_id>\"]}}.",
    ),
    (
        "文档没有能力声明，不要给 capabilities",
        "Docs have no capability declaration: leave out capabilities",
    ),
    (
        "类型作品：换到类型的这个大版本（要装着；类型不可用时用它换到装着的大版本）。",
        "For an artifact made from a type: switch to this major version of the type (it must be installed; when the type is unavailable, use it to move to an installed major version).",
    ),
    ("原生", "native"),
    (
        "工作区能用的类型（{n} 个）：\n",
        "Types available in this workspace ({n}):\n",
    ),
    (
        "用某个类型前先 describe_type(type) 看它的写作说明和内容格式，再 create_from_type 建。doc 是文档，database 是数据库（用 db_create 等工具）。",
        "Before using a type, call describe_type(type) for its writing guide and content format, then create with create_from_type. doc is a document; database is a database (use db_create and the other database tools).",
    ),
    (
        "版本：{version}（装着的：{all}）\n",
        "Version: {version} (installed: {all})\n",
    ),
    (
        "内容：作品自己的文件放在 {root} 下，主内容文件是 {index}。页面（{entry} 等）是类型的，不能改。\n",
        "Content: the artifact's own files go under {root}; the main content file is {index}. The page ({entry} and the rest) belongs to the type and can't be changed.\n",
    ),
    (
        "页面用的能力（建出来的作品自动带上）：{caps}\n",
        "Capabilities the page uses (artifacts made from it get them automatically): {caps}\n",
    ),
    (
        "模板：没有（建作品时要给主内容文件 {index}）\n",
        "Template: none (give the main content file {index} when creating)\n",
    ),
    (
        "模板里的文件（建作品时复制进去，files 里同名的盖掉）：{files}\n",
        "Files in the template (copied in when creating; files with the same path replace them): {files}\n",
    ),
    (
        "主内容文件要符合这个 JSON Schema（发布时服务器校验）：\n",
        "The main content file must match this JSON Schema (the server checks it on publish):\n",
    ),
    (
        "建：create_from_type(type: \"{id}\", title, files: [{ path: \"{index}\", content: … }])；改：read_artifact、edit_artifact、publish_artifact（只能动 {root} 下的文件）。\n",
        "Create: create_from_type(type: \"{id}\", title, files: [{ path: \"{index}\", content: … }]); revise: read_artifact, edit_artifact, publish_artifact (only files under {root}).\n",
    ),
    (
        "数据库不用 create_from_type 建：用 db_create 建库（给列），db_add 加行，db_schema 改列，db_query 查。",
        "Databases aren't created with create_from_type: use db_create to create one (with its columns), db_add to add rows, db_schema to change columns and db_query to query.",
    ),
    (
        "文档只认 content.md（Markdown 正文），不认 {path}",
        "A document only takes content.md (the Markdown body), not {path}",
    ),
    (
        "类型：{name}（{id} {version}）· 只能改 {root} 下的文件，主内容文件 {index}（describe_type 看格式）\n",
        "Type: {name} ({id} {version}) · only files under {root} can be changed; main content file {index} (see describe_type for the format)\n",
    ),
    (
        "类型：{id}（{major}.x，不可用：没装或被卸载了；文件还在，能读，发新版本时用 type_major 换到装着的大版本）\n",
        "Type: {id} ({major}.x, unavailable: not installed or uninstalled; the files are still here and readable; when publishing, use type_major to move to an installed major version)\n",
    ),
    ("（根）", "(root)"),
    (
        "读写作品的 db（页面里 db 能力用的数据：一个个集合，每行是一个 JSON 对象，有建的人和修订号）。action：list（可带 where、order、limit、cursor）、get（给 id）、insert（给 data，id 可选）、update（给 id、data，浅合并）、replace（给 id、data，整行替换，不存在就建）、delete（给 id）；写的时候可带 if_rev。agent 不受集合的读写规则限制（只读权限的 agent 只能读）。写入会实时推给打开着页面的人。",
        "Read and write an artifact's db (the data behind the page's db capability: collections whose rows are JSON objects, each with its creator and a revision). action: list (optionally where, order, limit, cursor), get (with id), insert (with data, id optional), update (with id and data, shallow merge), replace (with id and data, replaces the whole row, creating it if missing), delete (with id); writes may carry if_rev. Agents aren't bound by the collections' read/write rules (read-only agents can only read). Writes are pushed live to people who have the page open.",
    ),
    (
        "读写作品的共享状态（页面里 state 能力用的那份数据，键 → JSON）。action：list（按 prefix 列出）、get（给 key）、set（给 key、value，可带 if_rev：只有现在的修订号是它才写，0 表示必须还不存在）、delete（给 key，可带 if_rev）。agent 不受声明里 state 的写入规则限制（只读权限的 agent 只能读）。写入会实时推给打开着页面的人。",
        "Read and write an artifact's shared state (the data behind the page's state capability, key → JSON). action: list (by prefix), get (with key), set (with key and value, optionally if_rev: write only if the current revision is that; 0 means it must not exist yet), delete (with key, optionally if_rev). Agents aren't bound by the write rules declared for state (read-only agents can only read). Writes are pushed live to people who have the page open.",
    ),
    (
        "作品的版本列表：新的在前，每版有版本号、时间、发布者、文件数和说明。要回到某一版用 restore_version。",
        "An artifact's versions, newest first: version number, time, who published it, file count and note. Use restore_version to go back to one.",
    ),
    // 作品：参数说明
    (
        "pages（默认）：怎么写作品页面；capabilities：能力列表和 oaa.d.ts；docs：文档的修订建议、占位块和访问权限。",
        "pages (default): how to write artifact pages; capabilities: the capability list and oaa.d.ts; docs: suggestions, placeholder blocks and access in documents.",
    ),
    (
        "能力名：user、state、comments、assets、downloads、db、room、databases、agent、sample。",
        "Capability name: user, state, comments, assets, downloads, db, room, databases, agent, sample.",
    ),
    (
        "作品里的路径，如 index.html、js/app.js、img/logo.png。",
        "Path inside the artifact, e.g. index.html, js/app.js, img/logo.png.",
    ),
    ("文本内容。", "Text content."),
    (
        "二进制内容（base64），和 content 二选一。",
        "Binary content (base64); give either this or content.",
    ),
    (
        "要改的作品；不给就新建。",
        "The artifact to update; omit to create a new one.",
    ),
    (
        "改已有作品时必须给：你读到的最新版本号。",
        "Required when updating an artifact: the latest version number you read.",
    ),
    (
        "标题；新建时不给就用 index.html 的 <title>。",
        "Title; when creating, defaults to the <title> of index.html.",
    ),
    ("图标（一个 emoji）。", "Icon (one emoji)."),
    (
        "新建时放在哪个页面下面；不给就在最外层。",
        "When creating: the parent page; top level if omitted.",
    ),
    (
        "文件：[{ path, content }]，二进制文件用 content_base64 代替 content。",
        "Files: [{ path, content }]; for binary files use content_base64 instead of content.",
    ),
    ("要删掉的文件路径。", "Paths of files to delete."),
    (
        "patch（默认）：没给的文件保留；replace：只留这次给的文件。",
        "patch (default): files you don't send are kept; replace: only the files you send are kept.",
    ),
    (
        "声明页面要用的能力，如 {\"state\": {}, \"user\": {}}（也可以写 [\"state\", \"user\"]）；不给就不改。",
        "Capabilities the page uses, e.g. {\"state\": {}, \"user\": {}} (or [\"state\", \"user\"]); omit to leave them unchanged.",
    ),
    (
        "这一版的说明（比如“改了配色”）。",
        "A note for this version (e.g. \"new colors\").",
    ),
    (
        "要换掉的原文，必须在文件里恰好出现一次。",
        "The original text to replace; must occur exactly once in the file.",
    ),
    (
        "换成的新内容（给空字符串就是删掉）。",
        "The new text (an empty string deletes the original).",
    ),
    (
        "你读到的最新版本号（read_artifact 给的）。",
        "The latest version number you read (from read_artifact).",
    ),
    (
        "改哪个文件，默认 index.html（类型作品默认主内容文件）。",
        "Which file to change; index.html by default (the main content file for an artifact made from a type).",
    ),
    (
        "依次执行的替换：[{ old_text, new_text }]。",
        "Replacements applied in order: [{ old_text, new_text }].",
    ),
    (
        "读哪个文件，默认 index.html（类型作品默认主内容文件）。",
        "Which file to read; index.html by default (the main content file for an artifact made from a type).",
    ),
    (
        "读哪一版，默认最新版。",
        "Which version to read; the latest by default.",
    ),
    (
        "从第几行开始（从 1 数），默认 1。",
        "Line to start from (counting from 1); 1 by default.",
    ),
    (
        "最多读几行，默认 2000。",
        "Maximum number of lines; 2000 by default.",
    ),
    (
        "如 {\"state\": {}, \"user\": {}}，或 [\"state\", \"user\"]；给 {} 清空。",
        "e.g. {\"state\": {}, \"user\": {}}, or [\"state\", \"user\"]; {} clears them.",
    ),
    ("list / get / set / delete。", "list / get / set / delete."),
    ("键，如 votes/u1。", "Key, e.g. votes/u1."),
    (
        "set 要写的值（任意 JSON）。",
        "The value to write with set (any JSON).",
    ),
    (
        "只有现在的修订号是它才改；0 表示必须还不存在。",
        "Only change it if the current revision is this; 0 means it must not exist yet.",
    ),
    (
        "list 只列这个前缀下的键；不给列全部。",
        "With list, only keys under this prefix; all keys if omitted.",
    ),
    (
        "list / get / insert / update / replace / delete。",
        "list / get / insert / update / replace / delete.",
    ),
    ("集合名，如 signups。", "Collection name, e.g. signups."),
    (
        "行 id：get / update / replace / delete 要给；insert 可以不给（自动生成）。",
        "Row id: required for get / update / replace / delete; optional for insert (generated if omitted).",
    ),
    (
        "insert / replace 的整行数据；update 要改的字段（浅合并，值为 null 删掉这个字段）。都是 JSON 对象。",
        "The whole row for insert / replace; the fields to change for update (shallow merge; null removes a field). Always a JSON object.",
    ),
    (
        "list 的条件：字段 → 值，等值匹配，如 {\"status\": \"open\"}。",
        "Conditions for list: field → value, equality, e.g. {\"status\": \"open\"}.",
    ),
    (
        "list 的排序：字段名，前面加 - 倒序；created_at / updated_at 是行的时间。默认按建的先后。",
        "Sort for list: a field name, prefixed with - for descending; created_at / updated_at are the row's times. Defaults to creation order.",
    ),
    (
        "list 一页几行，默认 100，最多 500。",
        "Rows per page for list; 100 by default, at most 500.",
    ),
    (
        "list 的下一页：上一页给的 cursor。",
        "Next page for list: the cursor from the previous page.",
    ),
    (
        "update / replace / delete：只有现在的修订号是它才写。",
        "update / replace / delete: only write if the current revision is this.",
    ),
    // 作品：返回的文字
    (
        "版本冲突：{m}。先用 read_artifact 读最新版，在最新版上重新改，不要直接重试。",
        "Version conflict: {m}. Read the latest version with read_artifact and redo your change on it; don't just retry.",
    ),
    (
        "没改成，整次都没生效：{m}。先用 read_artifact 看清文件现在的内容，再带上更多上下文重试。",
        "Nothing was changed: {m}. Use read_artifact to see the file's current content, then retry with more context.",
    ),
    (
        "这是作品，不是文档：用 read_artifact 读，publish_artifact / edit_artifact 改。",
        "This is an artifact, not a document: read it with read_artifact and change it with publish_artifact / edit_artifact.",
    ),
    ("\n现在的值：{value}", "\nCurrent value: {value}"),
    ("太大了：{m}", "Too large: {m}"),
    (
        "《{title}》是作品，不是文档（artifact_id: {id}）。用 read_artifact(artifact_id: \"{id}\") 读，publish_artifact / edit_artifact 改。",
        "\"{title}\" is an artifact, not a document (artifact_id: {id}). Read it with read_artifact(artifact_id: \"{id}\") and change it with publish_artifact / edit_artifact.",
    ),
    (
        "已把作品恢复到 v{v}（新的一版是 v{new}）\nartifact_id: {id}\nversion: {new}",
        "Restored the artifact to v{v} (the new version is v{new})\nartifact_id: {id}\nversion: {new}",
    ),
    (
        "topic 只能是 pages、capabilities 或 docs",
        "topic must be pages, capabilities or docs",
    ),
    (
        "不认识的能力 {name}，可用的有：{all}",
        "Unknown capability {name}; available: {all}",
    ),
    (
        "改已有作品要给 base_version（read_artifact 给的最新版本号）",
        "Updating an existing artifact needs base_version (the latest version number from read_artifact)",
    ),
    ("get / set / delete 要给 key", "get / set / delete need key"),
    (
        "get / update / replace / delete 要给 id",
        "get / update / replace / delete need id",
    ),
    (
        "insert / update / replace 要给 data",
        "insert / update / replace need data",
    ),
    (
        "已写入 {collection}/{id}（rev {rev}）",
        "Wrote {collection}/{id} (rev {rev})",
    ),
    ("已删掉 {collection}/{id}", "Deleted {collection}/{id}"),
    ("集合 {c} 里没有行。", "Collection {c} has no rows."),
    (
        "集合 {c}（这一页 {n} 行）：\n",
        "Collection {c} ({n} rows on this page):\n",
    ),
    (
        "- {id} = {data}（rev {rev}，{who} 建于 {time}）\n",
        "- {id} = {data} (rev {rev}, created by {who} at {time})\n",
    ),
    (
        "还有下一页：cursor: {cursor}",
        "More on the next page: cursor: {cursor}",
    ),
    (
        "最后由 {who} 改于 {time}\n",
        "Last changed by {who} at {time}\n",
    ),
    ("set 要给 value", "set needs value"),
    (
        "（下面读的是 v{v}，不是最新版）\n",
        "(Below is v{v}, not the latest version)\n",
    ),
    ("已写入 {key}（rev {rev}）", "Wrote {key} (rev {rev})"),
    ("已删掉 {key}", "Deleted {key}"),
    (
        "页面里用 `await oaa.use('名字')` 拿，先用 publish_artifact 的 capabilities 或 declare_capabilities 声明。某个能力的用法：describe_capabilities(capability: \"state\")。",
        "In the page, get one with `await oaa.use('name')`; declare it first with the capabilities of publish_artifact or with declare_capabilities. Usage of one capability: describe_capabilities(capability: \"state\").",
    ),
    ("{n} 字节", "{n} bytes"),
    ("（没有声明）", "(none declared)"),
    (
        "# {title}\nartifact_id: {id} · 最新版 v{v} · 更新于 {time}\n网页：{url}\n能力：{caps}\n",
        "# {title}\nartifact_id: {id} · latest v{v} · updated {time}\nWeb: {url}\nCapabilities: {caps}\n",
    ),
    (
        "文件（{n} 个，共 {size}）：\n",
        "Files ({n}, {size} in total):\n",
    ),
    (
        "- {path}（{mime}，{size}）\n",
        "- {path} ({mime}, {size})\n",
    ),
    (
        "已新建作品《{title}》，发布了 v{v}\n",
        "Created artifact \"{title}\" and published v{v}\n",
    ),
    (
        "已发布 v{v}《{title}》\n",
        "Published v{v} of \"{title}\"\n",
    ),
    (
        "artifact_id: {id}\nversion: {v}\n网页：{url}\n能力：{caps}\n",
        "artifact_id: {id}\nversion: {v}\nWeb: {url}\nCapabilities: {caps}\n",
    ),
    (
        "接着改用 base_version: {v}。",
        "For further changes use base_version: {v}.",
    ),
    (
        "## {path}（v{v}）\n（空文件）\n",
        "## {path} (v{v})\n(empty file)\n",
    ),
    (
        "## {path}（v{v}，共 {total} 行）\noffset 超出了文件末尾。\n",
        "## {path} (v{v}, {total} lines)\noffset is past the end of the file.\n",
    ),
    (
        "## {path}（v{v}，共 {total} 行）\n",
        "## {path} (v{v}, {total} lines)\n",
    ),
    (
        "## {path}（v{v}，第 {from}–{to} 行，共 {total} 行）\n",
        "## {path} (v{v}, lines {from}–{to} of {total})\n",
    ),
    (
        "（后面还有；接着读：offset: {next}）\n",
        "(More follows; continue with offset: {next})\n",
    ),
    (
        "## {path}（v{v}）\n二进制文件（{mime}，{size}），不显示内容。\n",
        "## {path} (v{v})\nBinary file ({mime}, {size}); content not shown.\n",
    ),
    (
        "《{title}》的版本（共 {n} 个，最新 v{v}）：\n",
        "Versions of \"{title}\" ({n} in total, latest v{v}):\n",
    ),
    (
        "- v{v} · {time} · {who} · {n} 个文件，{size}",
        "- v{v} · {time} · {who} · {n} files, {size}",
    ),
    ("……还有更早的 {n} 个版本\n", "…and {n} older versions\n"),
    (
        "要回到某一版用 restore_version(page_id: \"{id}\", version: 版本号)；恢复也是发一个新版本。",
        "To go back to a version use restore_version(page_id: \"{id}\", version: number); restoring publishes a new version.",
    ),
    (
        "- {key} = {value}（rev {rev}，{who}，{time}）\n",
        "- {key} = {value} (rev {rev}, {who}, {time})\n",
    ),
    (
        "- {key} = {value}（rev {rev}，{creator} 建的，{who} 最后改于 {time}）\n",
        "- {key} = {value} (rev {rev}, created by {creator}, last written by {who} at {time})\n",
    ),
    ("共享状态是空的。", "The shared state is empty."),
    ("前缀 {p} 下面没有状态。", "No state under prefix {p}."),
    ("共享状态（共 {n} 条）：\n", "Shared state ({n} entries):\n"),
    (
        "共享状态（前缀 {p}，共 {n} 条）：\n",
        "Shared state (prefix {p}, {n} entries):\n",
    ),
    (
        "《{title}》现在声明的能力：{caps}",
        "Capabilities now declared by \"{title}\": {caps}",
    ),
    ("（作品）", " (artifact)"),
    ("［作品］", "[artifact] "),
    (" · 锚点 {data}", " · anchor {data}"),
    // M5：访问权限
    (
        "看一个页面、库或作品的访问设置：继承上级还是自己设的、一般访问（workspace / view / none）、授权单子（人、agent、组和各自的角色）、你自己的角色。",
        "Show the access settings of a page, database or artifact: inherited from the parent or its own, the general access (workspace / view / none), the grants (people, agents, groups and their roles), and your own role.",
    ),
    (
        "改一个页面、库或作品的访问设置（要 full）：inherit: true 改回继承上级；否则给 general 和 / 或 grants（不给的保持现在的）。改完后你自己必须还是 full，否则拒绝（would_lock_out）。只在有人明确要求时改。返回改后的设置。",
        "Change the access settings of a page, database or artifact (needs full): inherit: true goes back to inheriting from the parent; otherwise give general and/or grants (what you leave out stays as it is). You must still be full afterwards, otherwise it is refused (would_lock_out). Only change access when someone explicitly asks. Returns the new settings.",
    ),
    (
        "工作区的用户组：组名、group id、人数、说明。授权给组时用 group id（set_access 的 grants 里 type: group）。",
        "The workspace's user groups: name, group id, member count and description. Use the group id to grant access to a group (type: group in set_access grants).",
    ),
    (
        "user（人）/ agent / group（组）。",
        "user (a person) / agent / group.",
    ),
    (
        "人、agent 或组的编号。",
        "Id of the person, agent or group.",
    ),
    (
        "viewer（能看、能评论）/ editor（能改）/ full（还能改访问设置）。",
        "viewer (can view and comment) / editor (can edit) / full (can also change access).",
    ),
    (
        "true：删掉自己的设置，改回继承上级（其他参数不用给）。",
        "true: drop the node's own settings and inherit from the parent again (no other arguments needed).",
    ),
    (
        "一般访问：workspace（成员按各自的工作区角色）/ view（成员最多只能看）/ none（只有授权单子上的人和组）。不给就保持现在的。",
        "General access: workspace (members get their workspace role) / view (members can at most view) / none (only the people and groups in the grants). Left out = keep the current one.",
    ),
    (
        "授权单子，整个换掉：[{type, id, role}]。不给就保持现在的。",
        "The grants, replaced as a whole: [{type, id, role}]. Left out = keep the current ones.",
    ),
    (
        "workspace（成员按各自的工作区角色）",
        "workspace (members get their workspace role)",
    ),
    ("view（成员最多只能看）", "view (members can at most view)"),
    (
        "none（只有授权单子上的人和组）",
        "none (only the people and groups in the grants)",
    ),
    (
        "访问设置（page_id: {id}）\n",
        "Access settings (page_id: {id})\n",
    ),
    (
        "继承上级：设置来自 page_id: {root}\n",
        "Inherited: the settings come from page_id: {root}\n",
    ),
    (
        "继承上级：一直到顶都没有设置，用默认的\n",
        "Inherited: no settings all the way up, so the defaults apply\n",
    ),
    ("这个节点有自己的设置\n", "This node has its own settings\n"),
    ("一般访问：{general}\n", "General access: {general}\n"),
    ("授权单子：空\n", "Grants: none\n"),
    ("授权单子：\n", "Grants:\n"),
    (
        "- 组《{name}》（id: {id}，{n} 人）：{role}\n",
        "- group \"{name}\" (id: {id}, {n} members): {role}\n",
    ),
    (
        "- agent {name}（id: {id}）：{role}\n",
        "- agent {name} (id: {id}): {role}\n",
    ),
    (
        "- {name}（id: {id}）：{role}\n",
        "- {name} (id: {id}): {role}\n",
    ),
    ("你的角色：{role}{manage}", "Your role: {role}{manage}"),
    ("（能改访问设置）", " (can change access)"),
    ("已改访问设置。", "Access settings changed."),
    (
        "工作区里还没有用户组。",
        "The workspace has no user groups yet.",
    ),
    (
        "- {name}（group id: {id}，{n} 人）",
        "- {name} (group id: {id}, {n} members)",
    ),
    ("：{about}", ": {about}"),
];

/// 包一层引号（不进表：这种只有变量的模板反查时会误认别的句子）。
pub fn quote(lang: Lang, s: &str) -> String {
    match lang {
        Lang::Zh => format!("「{s}」"),
        Lang::En => format!(" \"{s}\""),
    }
}

/// 列举的分隔：中文“、”，英文“, ”。
pub fn list_sep(lang: Lang) -> &'static str {
    match lang {
        Lang::Zh => "、",
        Lang::En => ", ",
    }
}

/// “名字（Agent）”。
pub fn agent_name(lang: Lang, name: &str) -> String {
    match lang {
        Lang::Zh => format!("{name}（Agent）"),
        Lang::En => format!("{name} (agent)"),
    }
}

/// “- 名字：值”。
pub fn kv_line(lang: Lang, k: &str, v: &str) -> String {
    match lang {
        Lang::Zh => format!("- {k}：{v}\n"),
        Lang::En => format!("- {k}: {v}\n"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{BTreeSet, HashSet};

    pub(crate) fn is_cjk(c: char) -> bool {
        matches!(c as u32, 0x3000..=0x303F | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xFF00..=0xFFEF)
    }

    fn holes(s: &str) -> BTreeSet<String> {
        let mut out = BTreeSet::new();
        let mut rest = s;
        while let Some(i) = rest.find('{') {
            let after = &rest[i + 1..];
            match after.find('}') {
                Some(j) if j > 0 && after[..j].chars().all(|c| c.is_alphanumeric() || c == '_') => {
                    out.insert(after[..j].to_string());
                    rest = &after[j + 1..];
                }
                _ => rest = after,
            }
        }
        out
    }

    #[test]
    fn table_is_sound() {
        let mut seen = HashSet::new();
        for (zh, en) in MCP {
            assert!(seen.insert(*zh), "重复的键：{zh}");
            assert_eq!(holes(zh), holes(en), "变量对不上：{zh} / {en}");
            assert!(!en.chars().any(is_cjk), "英文里有中文：{en}");
        }
    }

    #[test]
    fn forward_and_back() {
        assert_eq!(
            tr!(
                Lang::En,
                "已建页面《{title}》\npage_id: {id}\n网页：{url}\nbase: {base}",
                title = "A",
                id = 1,
                url = "u",
                base = "b"
            ),
            "Created page \"A\"\npage_id: 1\nWeb: u\nbase: b"
        );
        assert_eq!(tr!(Lang::Zh, "已改 {n} 格", n = 3), "已改 3 格");
        assert_eq!(tr_msg(Lang::En, "第 2 步要给 block"), "Step 2 needs block");
        assert_eq!(
            tr_msg(Lang::En, "页面里没有块 ⟦x⟧（顶层块才行）"),
            "The page has no block ⟦x⟧ (only top-level blocks work)"
        );
    }
}
