# M3 约定：类型系统 + 文档升级

在 M1、M2 上加。目标：

- 作品可以从**类型**建：类型提供页面，作品只存内容。
- 文档和数据库作为“原生类型”出现在同一个目录里。
- 文档补齐和 agent 协作的三样东西：修订建议、占位块、导入导出。

2026-12-05 对照代码定稿。开工后改约定先改这里；实现时的调整记在最后一节。

## 1. 类型的格式

一个类型是一个目录（安装时是 zip）：

```
type.json        元数据（必需）
SKILL.md         给 agent 看的写作说明（必需）：内容文件的结构、例子、注意事项
index.html       页面入口（type.json 的 entry），以及它用到的 js / css / 字体
template/…       新建作品时复制进作品的初始内容（可选）
schema.json      主内容文件的 JSON Schema（可选；有的话发布时服务器校验）
```

```json
{
  "id": "kanban",
  "version": "1.2.0",
  "name": { "zh": "看板", "en": "Kanban" },
  "description": { "zh": "按列管理卡片", "en": "Cards in columns" },
  "icon": "kanban",
  "entry": "index.html",
  "content": { "root": "content/", "index": "content/board.json", "template": "template/", "schema": "schema.json" },
  "capabilities": { "content": {}, "state": {} },
  "runtime": "1"
}
```

- `id`：`[a-z0-9-]{2,40}`。内置类型全局唯一；工作区安装的类型在工作区内唯一，不能和内置的重名。
- `version`：semver。同一个 `id` 可以装多个版本；作品记住建它时的大版本号，显示时用这个大版本里装着的最新版。
- `content.root`：作品自己的文件只能放在这个目录下（默认 `content/`）。`content.index` 是主内容文件，建作品时必须有
  （来自 `template/` 或调用方给的文件）。
- `capabilities`：类型的页面要用的能力，从类型建的作品自动带上；作品自己的声明不能多出类型没写的。
- 类型的文件和作品的文件一样受 M1 的限制（总大小、文件数、路径规则），页面同样跑在沙箱里。
- `runtime`：类型页面要的运行时大版本，现在只有 `"1"`；不认识的安装时 400 `unsupported_runtime`。
- `schema.json` 的校验：用纯 Rust、MIT / Apache-2.0 的 JSON Schema 库（draft 2020-12 的常用关键字够用），算进 §11 的体积预算；
  装类型时先编译一遍 schema，编译不过 400 `invalid_type`。
- `type.json` 缺字段、`id` 不合规、`entry` 或 `content.index` 指向的文件不存在（`template/` 里没有主内容文件也算）：400 `invalid_type`，
  `error.message` 说明是哪一项。

## 2. 从类型建的作品

- 迁移 **010**（009 是共享状态的写入规则）：`artifacts` 多两列：`type_id`（空 = 自由 HTML 作品）、`type_major`。版本清单里只有作品自己的文件（都在 `content.root` 下），
  另记一个 `type_version`（发布时用的类型版本，只用来显示）。
- 内容服务 `/c/{ticket}/{path}`：`path` 在 `content.root` 下就从作品的版本里取，否则从类型里取；入口 HTML 照样注入运行时。
- 发布、`edit_artifact`、导入：给了 `content.root` 以外的路径 400 `path_reserved_by_type`。
  有 `schema.json` 的，主内容文件不符合时 400 `invalid_content`（`error.errors` 列出前 20 条）。
- 类型被删掉或者缺了对应的大版本时，作品显示“类型不可用”的提示页（文件还在，能下载、能换类型版本）。
- `ArtifactView` 多一个 `type: { id, version, major, name, icon, native: false } | null`（version 是显示用的那个版本）。
- 作品的能力 = 类型的能力 + 作品自己声明的；作品的声明多出类型没写的能力时 400 `invalid_capabilities`（`error.capability`）。

## 3. 新能力 `content`

给类型的页面读写作品自己的内容。自由 HTML 作品也可以声明。

```ts
interface ContentCap {
  readonly version: number            // 正在看的版本
  readonly editable: boolean          // 看的人能不能保存（对作品有编辑权限，而且看的是最新版）
  read(path?: string): Promise<string>                 // 默认 content.index；相对作品根目录
  list(): Promise<{ path: string; size: number; mime: string }[]>
  save(files: { path: string; content: string }[], opts?: { remove?: string[]; label?: string }): Promise<{ version: number }>
  onVersion(cb: (v: { version: number; by: Person | null }) => void): () => void
}
```

- 路径一律是作品里的完整路径（类型作品带 `content.root` 前缀，比如 `content/board.json`）。`read()` 不给路径时：类型作品读
  `content.index`，自由作品读 `index.html`。`list()` 只列作品自己的文件。
- 自由作品也能声明 `content`（页面改自己的文件，包括 `index.html`），没有 `content.root` 的限制。
- `save` 用宿主现有的发布接口（`POST /artifacts/{id}/versions`，`mode: patch`，带当前版本号当 `base_version`），作者是看的人；
  不是最新版时 `conflict`，`current` 是最新版本号。
- 公开访客和没有编辑权限的人：`editable: false`，`save` 一律 `read_only` / `not_granted`。
- `onVersion`：别人（人或 agent）发了新版本时回调；宿主从现有的 `artifact.version` 事件转过来，自己 `save` 出来的版本也回调一次。

## 4. 内置类型和原生类型

- 内置类型放在仓库的 `types/<id>/`，构建时和网页一样打进二进制（`crates/oad-server/build.rs` 的做法，能压缩的只放 brotli）。
  M3 先带一个小的内置类型 `checklist`（团队清单，用 `content` + `state`），验证整条路；M4 的四个类型也放这里。
- 原生类型：`doc`（文档）和 `database`（数据库）出现在类型列表里（`native: true`），新建时走现有的接口和编辑器。
- `types/` 目录由服务器那一路建（带 `README.md` 说明目录格式），`types/checklist/` 由运行时和网页那一路写；
  `build.rs` 把 `types/*/` 都打进去，目录是空的也要能编译。

## 5. 安装和管理

| 方法 路径 | 说明 |
|---|---|
| `GET /workspaces/{ws}/types` | 内置 + 已安装 + 原生，按名字排；每项 `{ id, version, versions, name, description, icon, native, builtin, installed_by, installed_at }` |
| `GET /workspaces/{ws}/types/{id}?version=` | 详情：`type.json`、`SKILL.md` 原文、文件清单 |
| `GET /workspaces/{ws}/types/{id}/files/{path}` | 类型的文件（附件、`nosniff`，和 M1 读作品文件一样） |
| `POST /workspaces/{ws}/types` | 安装：请求体是 zip（`application/zip`），或 JSON `{ "url": "https://…/x.zip" }`。工作区管理员才行。同一 `id`、同一版本已装 409 `type_exists` |
| `DELETE /workspaces/{ws}/types/{id}?version=` | 卸载；还有作品在用这个大版本时 409 `type_in_use`（`error.count`） |

- 从 URL 安装复用现有出站请求的安全检查（不连内网地址，除非 `OAD_WEBHOOK_ALLOW_PRIVATE`），大小上限同作品。
- 数据：`artifact_types(workspace_id, id, version, meta JSON, manifest JSON, created_by, created_at)`，文件进 blob 存储，
  另有 `type_blobs` 记引用（同 M1 的 `artifact_blobs`），卸载时据此回收。
- 新建作品：`POST /workspaces/{ws}/artifacts` 多一个 `type` 字段，不给 `files` 时用 `template/`。

## 6. MCP

- `list_types()`：id、名字、一句话说明、版本、是不是原生。
- `describe_type(type)`：`SKILL.md`、内容文件的位置和结构（`content.root`、`content.index`、有 schema 时附上）、模板里的文件。
- `create_from_type(type, title, files?, parent_id?)`：建作品，`files` 覆盖模板里的同名文件；返回和 `publish_artifact` 一样。
  `type` 是 `doc` 时建文档（`files` 里给 `content.md`），是 `database` 时返回提示，让 agent 用数据库的工具。
- `publish_artifact` / `edit_artifact` / `read_artifact` 对类型作品只操作作品自己的文件；`read_artifact` 的摘要写明类型和版本。
- `artifact_guide` 加一节：什么时候用类型、怎么先 `list_types` 再 `describe_type`。

## 7. 网页

- 新建菜单：文档、数据库、上传 HTML / zip，下面列出可用的类型（图标 + 名字 + 一句话）。
- 作品库（`/library`）：工作区里所有作品，按类型筛选、搜索、按更新时间排；每项显示类型图标、标题、作者、最新版本。
- 工作区设置里的“类型”：列表、从 zip 或网址安装、卸载（显示在用的作品数）。
- 类型作品的页面：顶栏显示类型名；“更多”里能看类型的说明（`SKILL.md` 渲染成 HTML）。

## 8. 文档：修订建议

### 8.1 数据（服务器、编辑器、Markdown 三处共用这些名字）

- 行内：标记 `suggestInsert` 和 `suggestDelete`，属性 `{ id, author, created_at }`。`author` 是 `{ id, name, kind }`（`kind` 是
  `user` / `agent`），`created_at` 是毫秒时间戳。插入的字带 `suggestInsert`；删除的字还在，带 `suggestDelete`（划掉显示）。
- 整块：任何块级节点都可以带属性 `suggestion: { id, kind: "insert" | "delete", author, created_at }`（编辑器用全局属性加上）。
  它是**展示属性之外**的普通属性：Markdown 往返要保留（见 8.2），oad-doc 的 reconcile 也要保留。
- `id` 是一次 `edit_page` 产生的一组改动共用的编号（`s` 开头、短随机串）；接受、拒绝按 `id` 整组处理。
- 两路必须一起合并：y-prosemirror 遇到编辑器 schema 里没有的标记或节点会把它们从文档里删掉。

### 8.2 Markdown 里的写法（CriticMarkup）

- 行内：`{++插入的字++}[^s:<id>]`、`{--删除的字--}[^s:<id>]`。
- 整块：块前单独一行 `<?suggest insert s:<id>?>` 或 `<?suggest delete s:<id>?>`，作用到紧跟的那一块。
- `read_page`（和 `read_blocks` 之类读正文的工具）用这个写法显示建议，块编号照旧。
- 解析：带已有编号的 CriticMarkup 还原成原来的建议（作者、时间从页面里原样取回，不能借此伪造作者）；
  编号在页面里不存在、或者没写编号的，在普通模式下按字面文字处理，在建议模式下当成新建议。
- 导出、搜索索引、页面摘要按“全部拒绝”处理（只看原文：去掉插入的字，保留删除标记下的字）。

### 8.3 MCP

- `edit_page` 加 `mode: "edit" | "suggest"`（默认 `edit`）：
  - `replace`：旧块和新块是同一种块、各一块时，按词比较（`similar` 已经在 oad-doc 里），生成行内的插入、删除标记；
    否则旧块整块标删除、新块整块标插入。
  - `insert_after` / `insert_before` / `append`：新块整块标插入。`delete`：整块标删除（块还在）。
  - 返回里写明这次的建议编号。
- `rewrite_page` 也支持 `mode: "suggest"`：先按块对齐（块编号相同的配对），再按上面的规则逐块生成；成本太高可以先不做，
  但要在实现调整里说明。
- 在已经有建议的块上再提建议：新改动另起一个编号，旧建议保持原样。

### 8.4 HTTP、事件、通知

| 方法 路径 | 说明 |
|---|---|
| `GET /pages/{id}/suggestions` | `[{ id, author, created_at, inserted, deleted, blocks }]`：`inserted` / `deleted` 是文字摘要（各最多 200 字），`blocks` 是涉及的块编号 |
| `POST /pages/{id}/suggestions/{sid}/accept`、`…/reject` | 整组处理；编号不存在 404 |
| `POST /pages/{id}/suggestions/resolve` | `{ action: "accept" \| "reject", author? }`：全部（或某个作者的）一起处理；返回处理了哪些编号 |

- 有编辑权限的人和有写权限的 agent 才能处理（agent 用 HTTP 或 SDK，这次不加 MCP 工具）。
- 接受：去掉插入的标记、删掉标了删除的字和块；拒绝反过来。是服务器上的一次正常编辑，走现有同步和历史。
- SSE `page.suggestions { page_id, ids, action, by }`。
- 通知：处理了 agent 提的建议时，给那个 agent 发一条 `type: "suggestion"` 的通知（一次操作一条：`{ page_id, ids, action, by }`）。

### 8.5 网页编辑器

- 插入显示成绿色下划线、删除显示成红色删除线；整块的建议在块左边画一条竖线（绿 / 红）。
- 点到建议上出现小浮层：作者、时间、“接受 / 拒绝”（整组）。页面顶部有建议时显示“N 处建议”条，带“全部接受 / 全部拒绝”。
- 人自己打字的建议模式（像 Word 的修订）这次不做；人在建议文字里打字，打出来的字不带建议标记。

## 9. 文档：占位块

- 新的块节点 `pending`（原子块，没有内容）：属性 `intent`（这一节要写什么）、`author`（同 8.1）、`created_at`。
- Markdown：单独一行 `<?pending 这一节要写什么?>`。`create_page`、`edit_page`、`rewrite_page` 的输入里写这一行就建占位块
  （作者是调用的 agent 或人），`read_page` 也这样显示，带块编号；agent 之后用 `replace` 把它换成正文。
- 网页：显示成带说明的占位（作者名 + intent，轻微的动画）；人可以删。超过 24 小时还在的显示成“未完成”（灰色，不再动）。
- 搜索、导出、页面摘要跳过占位块。

## 10. 文档：导入导出

- 导出：`GET /pages/{id}/export?format=md|html|docx`（附件下载，`Content-Disposition` 里的文件名用标题，非 ASCII 用 `filename*`）。
  - `md`：现有的序列化（建议按全部拒绝、跳过占位块，图片用绝对地址）。
  - `html`：一个独立的 HTML 文件（内联样式，图片用绝对地址），用 oad-markdown 现有的 HTML 输出。
  - `docx`：服务器上生成（标题、段落、粗斜体删除线代码链接、列表和任务列表、引用、代码块、表格、图片、分割线；
    页面里内嵌的数据库视图导出成表格）。图片从 blob 存储取，取不到的写成链接。
- PDF：网页的打印视图 `/p/{id}/print`（打印样式），“更多 → 导出 PDF”打开它并调浏览器打印；服务器不带浏览器。
- 导入：`POST /workspaces/{ws}/import?parent_id=&title=`，请求体是 `.md` 或 `.docx`（按 Content-Type，其次按 `filename` 参数），
  建出一个新文档，返回页面（同 `create_page`）。`docx` 里的图片存成页面的附件（走现有的媒体接口）；标题不给时用文档里的
  第一个一级标题或文件名。最大 20 MB，超了 413 `too_large`；解析失败 400 `invalid_document`。
- docx 读写库：纯 Rust、MIT / Apache-2.0；选之前比较体积，算进 §11 的预算。
- 网页：“更多”里加导出（Markdown、Word、HTML、PDF）；新建菜单里加“导入 Markdown / Word”。

## 11. 验收

1. **第三方类型**：测试里打一个 zip（投票类型，用 `content` + `state`），管理员从网页安装；agent `list_types` 看到它、
   `describe_type` 拿到 `SKILL.md`、`create_from_type` 建出作品；人在网页上投票、用 `content.save` 改问题，生成新版本；
   agent `read_artifact` 读到新内容；内容路径越界被拒；卸载时提示在用。
2. **内置类型** `checklist` 离线可用（不碰 CDN），从新建菜单建出来能用。
3. **建议模式**：人写的文档，agent 用 `edit_page mode: "suggest"` 改两处；网页上看到两组建议，接受一组、拒绝一组，正文正确；
   agent 收到汇总通知，`read_page` 里不再有 CriticMarkup。
4. **占位块**：agent 先建骨架（三个占位），再逐个填；另一个浏览器里实时看到占位变成正文。
5. **导入导出**：md 往返不丢内容；docx 导出后能被 docx 库读回（标题、列表、表格、图片都在）；导入一个 docx 得到正确的文档。
6. SQLite 和 Postgres 都通过；二进制增加不超过 3 MiB（JSON Schema 库、docx 库、内置类型都算在内，和 M2 结束时的二进制比）。

## 12. 分工

- **类型 · 服务器**：§1、§2、§4（`types/` 目录和打包）、§5、§6，`content` 能力的声明校验，`ArtifactView.type`，测试。
- **类型 · 运行时和网页**：§3 的运行时和宿主，§7，内置类型 `types/checklist/`，mock e2e。
- **文档 · 服务器**：§8.1–8.4、§9、§10 的服务器部分（oad-markdown、oad-doc、oad-mcp、oad-core、oad-server），测试。
- **文档 · 网页**：§8.5、§9、§10 的网页部分（packages/editor、apps/web），mock e2e。
- 真服务器验收（§11）在合并以后做。

## 13. 实现时的调整

各路实现时对上面约定的补充和改动（以这里为准）。

### 文档 · 服务器（§8–§10）

- **建议模式的 `replace` 比 §8.3 细**：新旧块先按块对齐（类型和文字），对上的逐块按词比较（中日韩文字一个字一个词；两处改动之间
  只隔着空白、或者隔着的没变的字不比两边的改动长时并成一处，“{--周五--}{++下周一++}” 而不是 “{++下++}周{--五--}{++一++}”）；列表、引用、表格逐层比（列表项按位置配对，
  表格要行列数一样、每格一段）。代码块、原子块（图片、嵌入、公式……）、块属性变了的、段落里行内原子节点（提及、行内公式）有改动的，
  整块替换（旧块标删除、新块标插入）。没变的块不动。`rewrite_page` 的建议模式做了，同样按块对齐（输入里没有块编号，按内容对齐）。
- **一次建议模式的 `edit_page` 里同一块（或它里面的块）只能改一步**，否则 400（“分两次改”）：服务器上的编辑改到一半不能回滚，
  所以先把每一步的结果都算好再写。
- **整块建议上不能再标整块删除**：块上有别人没处理的整块建议时，再对它提整块的删除（或整块替换）回 409 `conflict`，
  要先接受或拒绝那条。行内的建议照 §8.3：新改动另起编号，旧的保持原样。
- **借已有编号写别的字**：普通模式下，编号在页面里有、字也对得上的还原原来的作者和时间；编号对得上但字不一样的去掉标记，按普通文字写入
  （不是写成字面的 CriticMarkup）。HTTP 写 JSON 正文（`PUT /pages/{id}/content` 的 `doc`）里的建议标记、`suggestion` 属性、占位块的
  `author` / `created_at` 同样对照页面处理，标记里写的作者不算数；编号不存在的标记和 Markdown 一样写成字面的 CriticMarkup 文字。限制：网页走 Yjs 同步直接写的内容服务器不检查（恶意的同步客户端仍然能写任意作者）。
- **“全部拒绝”的范围**：除了导出、搜索索引，`GET /pages/{id}/content?format=html`（给外面嵌入的只读 HTML）和分享页也只看原文，不显示占位块。
  `format=markdown` / `json`、`read_page` 和 Y 文档照样带建议和占位块。
- **处理建议的返回**：`accept`、`reject`、`resolve` 都返回 `{ ids, action }`；没有要处理的（`resolve` 时）`ids` 是空数组，不发 SSE、不发通知。
  `resolve` 的 `author` 是人或 agent 的编号。提建议本身不发 `page.suggestions`（网页从同步里看到）。
- **通知的形状**：`AgentNotification` 的 `thread_id`、`comment` 改成可选（`suggestion` 通知没有），加了可选的 `page_id`、`ids`、`action`、`by`。
  SDK 跟着重新生成：Go 的 `ThreadID` / `Comment` 变成 `Opt[...]`，Rust 变成 `Option<...>`（用到它们的代码要改，小的破坏性改动）。
  agent 自己处理自己的建议不给自己发通知；撤销了的、别的工作区的 agent 不发。
- **MCP**：工具数不变（28 个）。给 agent 的说明放在 `artifact_guide(topic: "docs")`（建议模式、占位块、骨架的例子），服务说明里加了两行。
  建议模式的结果末尾写建议编号；内容没变时说明没有提出建议。接受、拒绝照 §8.4 不加 MCP 工具。
- **列表项上的整块建议**：Markdown 里标记写在这一项内容后面、另起一行（缩进到项里）；列表项的第一段带整块建议时写在 `- ` 后面那一行。
  解析时最后一行的标记算在整项上。
- **WASM**：`@open-agent-docs/markdown-wasm` 加了 `original(docJson)`（按全部拒绝、去掉占位块），网页导出、预览可以用。
- **导出**：`md` 第一行是 `# 标题`（导入时最前面的一级标题又当回标题，往返一致）；`md` / `html` 里本站的图片、文件地址是绝对地址但不带签名
  （要登录或分享链接才能打开），用 `OAD_PUBLIC_URL`，没配用请求的域名。`docx` 只嵌入本工作区上传的图片（`/api/v1/files/…`，转成 PNG，
  宽度最多 576px），外站图片和转存图片不去下载，写成链接；内嵌的数据库视图按视图的筛选和排序导出成表格，最多 1000 行，调用者看不到的库写成链接。
  文件名去掉 `/ \ : * ? " < > |` 这些字符，`filename=` 给一个 ASCII 的，`filename*` 给原名。
- **导入**：Content-Type `text/plain` 也当 Markdown，扩展名 `.markdown` / `.txt` 也认；也接受 multipart 的 `file` 字段（文件名当 `filename`）。
  格式认不出是 400 `bad_request`。Word 的 Title 样式（没有就用最前面的一级标题）当标题，取出来以后不留在正文里；Word 里的修订按“插入的算、
  删除的不算”读；合并的单元格不保留合并，文本框、批注不读。Word 里存不了的图片（太大、不是图片）跳过。docx 解压后超过 200 MB 当坏文件。
- **docx 库和体积**：`docx-rs` 0.4.22（MIT，纯 Rust，不开默认特性；会多带一份 zip 8.x）。macOS arm64 的 release 二进制从 28,258,112 字节
  （M2 结束，`ee03d5b`）到 29,978,832 字节，文档这一路合计 +1,720,720 字节（约 1.64 MiB），其中只加 docx-rs 的试验是 +1,092,224 字节（约 1.04 MiB）。

### 类型 · 服务器

- **`ArtifactView.type`** 是 `{ id, version, major, name, icon, native: false, content, entry }`，比约定多 `content`
  （`{ root, index, template, schema }`）和 `entry`（页面入口）。**类型不可用**（卸载了、没有作品的大版本）时 `type` 是 `null`、
  `type_id` 照旧有值（和网页那一路商定的判断方式；不另设 `available`）。`ArtifactView` 另加 `type_major`（建作品时的大版本号，自由作品 `null`）
  和 `creator`（创建者 `{ kind, id, name }`，账号不在了时 name 是空字符串；`created_by` 照旧是 id）。
  `VersionView` 多 `type_version`（发布这一版时用的类型版本，自由作品 `null`）。
- **作品的能力**：`capabilities` 返回的是合并后的（类型的 + 作品自己的，同名的整个用作品的设置）；库里只存作品自己的，
  `PUT /artifacts/{id}/capabilities` 换的也是作品自己的。服务器所有按声明做的检查（state 的写入规则、db、room、页面请求、公开链接）都用合并后的。
- **列表、详情、卸载的响应**：列表是 `{ types: [...] }`，按 `name.en`（不分大小写）排。详情是列表项的字段加 `type`（校验、补全过的 type.json：
  `content` 的四项、`capabilities` 都有值）、`skill`、`schema`、`files`；原生类型的详情 `type: null`、`files: []`，`skill` 是一段说明（文档怎么建、数据库用哪些工具）。
  类型的文件接口也认 `?version=`。卸载返回 `{ removed: ["1.0.0", …] }`。
- **卸载的规则**：只有卸掉以后某个大版本一个版本都不剩、还有作品在用它时才 409 `type_in_use`；`count` 不算回收站里的作品
  （它们恢复后显示“类型不可用”）。内置、原生类型不能卸（400）。工作区装的类型和内置类型同 id 时 409 `type_exists`（带 `builtin: true`）。
  agent（哪怕是 write）不能装、卸（403）。
- **建作品时缺主内容文件**：400 `invalid_content`，`errors: [{ path: "", message }]`。原生类型的 id 传给 `POST …/artifacts` 是 400。
- **schema 只在写了主内容文件（或者换了大版本）时校验**，不是每次发布都校验：类型升级后旧内容不合新 schema 时，改别的文件照样能发。
  `errors[].path` 是 JSON Pointer（根是空字符串），`message` 是校验库给的英文。
- **发布多一个 `type_major`**（HTTP 和 MCP 的 `publish_artifact` 都有）：换到这个大版本（要装着）。作品的类型不可用时，发布、`edit_artifact`、
  声明能力都是 409 `type_unavailable`（`error.id`、`error.major`），带 `type_major` 换到装着的大版本就能发；恢复旧版本不受影响。
- **导入**：`POST …/artifacts/import?type=`。zip 里没有一个文件在 `content.root` 下时整体放进 `content.root`（导出的类型作品 zip 去掉顶层目录后就是这样）；
  单个文件存成主内容文件。
- **type.json 的细节**：`name`、`description` 可以是字符串（两种语言都用它）；`capabilities` 可以写数组；`entry` 要是 `.html` / `.htm`、不能在 `content.root` 下；
  `content.root` 和 `content.template` 不能互相包含；类型的文件不能在 `content.root` 下；模板里的文件要在 `template/` + `content.root` 下，
  模板不空时要有主内容文件。`id` 和内置类型重名的包可以作为内置类型用（`OAD_TYPES_DIR` 覆盖打包的）。
- **JSON Schema 库**：boon 0.6.1（纯 Rust，MIT OR Apache-2.0；新带进来的 appendlist、fluent-uri 是 MIT，borrow-or-share 是 MIT-0）。
  默认 draft 2020-12；不能 `$ref` 外部的 schema（加载器一律拒绝，文件、网址都不读）。
- **内容服务**（给运行时和网页那一路）：`Core::resolve_content(作品, 版本, 路径)` 决定从哪取：路径为空是类型的 `entry`（自由作品 `index.html`）；
  在 `content.root` 下从作品的版本取；别的从类型取（作品记的大版本里装着的最新版；内置类型的文件在内存里，照样有 ETag、Range）；
  HTML 照样注入运行时。票据的 `url` 指向 `entry`。类型不可用时，空路径和 `.html` 路径给一张中英双语的提示页（200，`text/html`，
  `<body data-oaa-type-unavailable>`，不注入运行时），作品自己的文件照样给，别的 404。
- **内置类型从哪来**：`crates/oad-server/build.rs` 把 `types/*/`（只认子目录，跳过 `.` 开头的）打进二进制（能压 10% 以上的只放 brotli），
  `crates/oad-server/src/types.rs` 第一次用到时解开、校验一次（坏的记警告、跳过）；`AppState::new` 设到 `core.types` 上，
  再加上 `ServerConfig::types_dir`（命令行程序里是 `OAD_TYPES_DIR`）里的，同一个 id 用后面的。那个目录里的文件变了（路径、大小、修改时间，
  每秒看一次）就重新读，不用重启（2026-12-07 M4 开发时补上）。
- **MCP**：工具从 28 个变成 31 个（`list_types`、`describe_type`、`create_from_type`，放在 `oad-mcp/src/types.rs` 自己的路由里）。
  `create_from_type` 建文档时 `files` 里只认 `content.md`；`database` 返回提示（不算出错）。`read_artifact` 对类型作品默认读主内容文件。
  主内容文件不合 schema 时，MCP 的错误把 `errors` 一条条列出来。`artifact_guide` 的 pages 一节开头加了“先看有没有合适的类型”。
- **`content` 能力**：声明校验接受 `content`，设置一律规整成 `{}`。`capabilities.{zh,en}.md` 里 `content` 那一节由运行时那一路写；
  在那之前 MCP 的 `describe_capabilities(content)` 报不认识，oad-mcp 的 `sections` 测试对缺了的 `content` 一节先跳过。
- **列作品（约定里漏了，补上）**：`GET /workspaces/{ws}/artifacts?sort=updated&type=&q=&cursor=&limit=` 返回 `{ artifacts: [ArtifactView…], cursor }`。
  能看工作区就能列（权限是工作区级的），不含回收站里的、不含文档；按 `updated_at` 倒序、同一时刻按 id 倒序；`sort` 只认 `updated`（别的 400）；
  `type` 按类型 id 筛，`html` 是自由作品；`q` 按标题筛（不分大小写，`%`、`_` 按字面算）；`limit` 1–200，默认 50；`cursor` 是不透明字符串，
  不是 null 时原样传回来取下一页，格式不对 400。每项和 `GET /artifacts/{id}` 一样（带最新版的文件清单、`creator`）。operation_id `list_artifacts`，
  SDK 先跳过（M5）。
- **搜索**：类型作品的搜索文字是它自己的文本文件连起来（自由作品照旧是 `index.html` 里的字）。
- **体积**：`cargo build --release -p oad-bin`（macOS arm64）28,274,656 → 29,135,184 字节，多 860,528 字节（约 0.82 MiB，在这一路 1 MiB 的预算内）；
  带进来的是 boon 和它的依赖、类型的代码和翻译。`types/` 现在是空的，内置类型另算。

### 类型 · 运行时和网页

- 宿主拿主内容文件：网页从类型详情（或 `ArtifactView.type.content.index`）取，经 `HostInfo.content = { index }` 交给宿主；
  `content.read()` 不给路径时读它。
- `content.save` 的 `base_version` 是页面最后一次读或存的版本（不是已知的最新版）：页面没重读就存会 `conflict`，不会悄悄盖掉别人的改动。
- 公开链接的适配器没有 content：`oaa.use('content')` 得到 `null`（不是 `editable: false` 的对象），页面退回用相对路径 fetch 内容文件。
- “有新版本”提示：类型作品一律不弹（页面自己重读）；自由作品声明了 content、而且这一版是自己存的才不弹。
- 新建菜单是侧栏额外的“新建…”按钮，原来的几个按钮保留。作品库用服务器的 `creator` 显示作者。
- 没做：换类型版本的界面（服务器的发布接口有 `type_major`，网页 M4 再加）；`/p/{id}/full` 不显示“类型不可用”；
  顶栏“正在看的人”只看作品自己声明的能力（类型声明的 `room` 不算）。
- 内置类型 `checklist`：勾选在 `checks/<条目 id>`，值 `{ done: true }`，取消就删键；编辑者改条目时冲突了先读最新再重放改动；
  内容文件坏了只提示、不让改。

### 文档 · 网页

- 只设 `inclusive: false` 不够：光标在建议文字中间时新打的字仍会带上标记。编辑器加了插件，把本地打字和粘贴进来的字上的
  建议标记去掉（远端同步、拖拽不管，输入法拼字结束后再去）。
- 在块中间按回车拆块，两半都带同一组整块建议（Tiptap 复制属性）；在块末尾拆，新块不带。
- 两个建议标记排在 Link 外面，是最外层。`pending` 在 BLOCK_TYPES 里，有块编号和 `suggestion` 属性：服务器写占位块也要给块编号。
- 只有确定页面是文档（或库的行）之后才拉建议列表，免得对作品发这个请求。
- 导入：不传 `title`，由服务器取第一个一级标题或文件名；`.txt` 当 Markdown；本地先查类型和 20 MB 上限。
- 打印视图一律浅色，建议按“全部拒绝”打，占位块不打。粘贴 HTML 时不识别建议和占位块。
