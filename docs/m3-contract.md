# M3 约定：类型系统 + 文档升级（草稿）

在 M1、M2 上加。目标：

- 作品可以从**类型**建：类型提供页面，作品只存内容。
- 文档和数据库作为“原生类型”出现在同一个目录里。
- 文档补齐和 agent 协作的三样东西：修订建议、占位块、导入导出。

本文件在 M3 开工前还会对照代码再定一遍；开工后改约定先改这里。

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

## 2. 从类型建的作品

- `artifacts` 多两列：`type_id`（空 = 自由 HTML 作品）、`type_major`。版本清单里只有作品自己的文件（都在 `content.root` 下），
  另记一个 `type_version`（发布时用的类型版本，只用来显示）。
- 内容服务 `/c/{ticket}/{path}`：`path` 在 `content.root` 下就从作品的版本里取，否则从类型里取；入口 HTML 照样注入运行时。
- 发布、`edit_artifact`、导入：给了 `content.root` 以外的路径 400 `path_reserved_by_type`。
  有 `schema.json` 的，主内容文件不符合时 400 `invalid_content`（`error.errors` 列出前 20 条）。
- 类型被删掉或者缺了对应的大版本时，作品显示“类型不可用”的提示页（文件还在，能下载、能换类型版本）。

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

- `save` 用宿主现有的发布接口（`POST /artifacts/{id}/versions`，`mode: patch`，带当前版本号当 `base_version`），作者是看的人；
  不是最新版时 `conflict`，`current` 是最新版本号。
- 公开访客和没有编辑权限的人：`editable: false`，`save` 一律 `read_only` / `not_granted`。

## 4. 内置类型和原生类型

- 内置类型放在仓库的 `types/<id>/`，构建时和网页一样打进二进制（`crates/oad-server/build.rs` 的做法，能压缩的只放 brotli）。
  M3 先带一个小的内置类型 `checklist`（团队清单，用 `content` + `state`），验证整条路；M4 的四个类型也放这里。
- 原生类型：`doc`（文档）和 `database`（数据库）出现在类型列表里（`native: true`），新建时走现有的接口和编辑器。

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

- 数据：建议是正文里的标记。插入的文字带 `suggest_insert` 标记，删除的文字带 `suggest_delete` 标记（字还在，划掉显示）；
  整块的插入、删除用块属性 `suggestion: { id, kind }`。标记的属性都有 `id`、`author`（agent 或人）、`created_at`。
  一次编辑产生的所有改动共用一个 `id`，接受、拒绝按 `id` 整组处理。
- MCP `edit_page` 加 `mode: "suggest"`：改动按建议写入，不直接改正文。`read_page` 用 CriticMarkup 显示建议
  （`{++插入++}`、`{--删除--}`，后面跟 `[^s:<id>]`），让 agent 看得出哪些还没被处理。
- HTTP：`GET /pages/{id}/suggestions`（按 `id` 分组：作者、时间、插入和删除的文字摘要）、
  `POST /pages/{id}/suggestions/{sid}/accept`、`…/reject`、`POST /pages/{id}/suggestions/resolve`（`{ action, author? }` 全部接受或拒绝）。
- 接受：去掉插入的标记、删掉标了删除的字；拒绝反过来。都是服务器上的一次正常编辑，走现有同步。
- 事件和通知：SSE `page.suggestions { page_id, id, action, by }`；建议被处理后通知提出它的 agent（一条汇总，不是每条一个）。
- 网页编辑器：插入显示成绿色下划线、删除显示成红色删除线；悬停或侧栏里逐条“接受 / 拒绝”，顶部“全部接受 / 全部拒绝”。
  人自己打字的建议模式（像 Word 的修订）这次不做。
- 导出（md、docx）时建议按“全部拒绝”处理（只导出原文），`read_page` 例外（显示 CriticMarkup）。

## 9. 文档：占位块

- 新的块类型 `pending`：属性 `intent`（这一节要写什么）、`by`（谁放的）。网页显示成带说明的占位（轻微的动画），人可以删。
- MCP：`create_page` 和 `edit_page` 的 Markdown 里用 `<?pending 这一节要写什么?>` 一行表示占位块；
  `read_page` 同样这样显示，并给出块编号，agent 之后用 `replace` 把它换成正文。
- 搜索、导出跳过占位块；占位超过 24 小时没被换掉的，网页显示成“未完成”（灰色，不再动）。

## 10. 文档：导入导出

- 导出：`GET /pages/{id}/export?format=md|docx|html`（附件下载，文件名用标题）。`docx` 在服务器上生成（标题、段落、列表、
  引用、代码、表格、图片、链接；数据库视图导出成表格）。PDF 由网页的打印视图做（`/p/{id}/print`，打印样式，“更多 → 导出 PDF”调浏览器打印），
  服务器不带浏览器。
- 导入：`POST /workspaces/{ws}/import`，请求体是 `.md` 或 `.docx`（按 Content-Type 或文件名），可带 `parent_id`；
  `docx` 里的图片存成页面的附件。建出一个新文档，返回页面。
- 选 docx 库时先确认许可证（MIT / Apache-2.0）和二进制体积。

## 11. 验收

1. **第三方类型**：测试里打一个 zip（投票类型，用 `content` + `state`），管理员从网页安装；agent `list_types` 看到它、
   `describe_type` 拿到 `SKILL.md`、`create_from_type` 建出作品；人在网页上投票、用 `content.save` 改问题，生成新版本；
   agent `read_artifact` 读到新内容；内容路径越界被拒；卸载时提示在用。
2. **内置类型** `checklist` 离线可用（不碰 CDN），从新建菜单建出来能用。
3. **建议模式**：人写的文档，agent 用 `edit_page mode: "suggest"` 改两处；网页上看到两组建议，接受一组、拒绝一组，正文正确；
   agent 收到汇总通知，`read_page` 里不再有 CriticMarkup。
4. **占位块**：agent 先建骨架（三个占位），再逐个填；另一个浏览器里实时看到占位变成正文。
5. **导入导出**：md 往返不丢内容；docx 导出后能被 docx 库读回（标题、列表、表格、图片都在）；导入一个 docx 得到正确的文档。
6. SQLite 和 Postgres 都通过；二进制增加不超过 3 MiB（docx 库算在内）。
