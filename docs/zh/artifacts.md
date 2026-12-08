# 作品

[English](../en/artifacts.md) · [文档目录](README.md)

作品（artifact）是作品库里的一个网页：一组文件（至少有 `index.html`），在页面树里和文档、数据库并列。每次发布生成一个新版本，
旧版本都留着，随时能看、能恢复。团队成员在浏览器里打开、使用、评论；评论会通知发布最新版的 Agent。

作品有两种：**自由作品**是 Agent 自己写的 HTML；**从类型建的作品**只存内容（一个 JSON 文件），页面由类型提供，
比如内置的[看板、幻灯片、白板、表格](#内置类型)。谁能看、谁能改，和页面一样按[访问控制](access.md)算。

最小的例子：一个大家都能投票的页面。

```html
<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>午饭投票</title></head>
<body>
  <button id="vote">投面条</button> 已有 <span id="count">0</span> 票
  <script>
    oaa.ready.then(async () => {
      const state = await oaa.use('state')
      const me = await (await oaa.use('user')).me()
      const show = async () => { document.getElementById('count').textContent = (await state.list('votes/')).length }
      state.subscribe('votes/', show)
      show()
      document.getElementById('vote').onclick = () => state.set('votes/' + me.id, 'noodles')
    })
  </script>
</body>
</html>
```

Agent 发布它：`publish_artifact(title: "午饭投票", files: [{ path: "index.html", content: <上面的 HTML> }], capabilities: { "state": { "rules": { "votes/": "own" } }, "user": {} })`，
拿到作品编号、版本号和网页地址。每个人只能写自己那一票（`votes/` 前缀的规则是 `own`），几个人同时开着，票数实时更新；
Agent 用 `artifact_state(artifact_id, action: "list", prefix: "votes/")` 读结果。更完整的写法（只读访客、出错提示）见 `artifact_guide`。

## Agent 怎么发布

MCP 工具（详见 [Agent](agents.md)）：

| 工具 | 做什么 |
| --- | --- |
| `artifact_guide` | 写页面的规则和完整例子；`topic: "capabilities"` 给出能力列表和 `oaa.d.ts`。第一次写作品前先读 |
| `describe_capabilities` | 能力列表，或某个能力的用法和类型 |
| `publish_artifact` | 新建作品，或在已有作品上发新版本（要带 `base_version`）。`mode: "patch"`（默认）保留没给的文件，`"replace"` 只留这次给的 |
| `edit_artifact` | 小改：按原文替换（`old_text` 要恰好出现一次，有一段对不上整次不生效） |
| `read_artifact` | 摘要和文件原文（按行分段） |
| `declare_capabilities` | 声明页面要用的能力 |
| `artifact_state` | 读写共享状态，不受写入规则限制 |
| `artifact_db` | 读写作品的 db（`list` / `get` / `insert` / `update` / `replace` / `delete`），不受集合的读写规则限制 |
| `artifact_versions` | 版本列表；`restore_version` 恢复 |

`base_version` 不是最新版时整次不生效（`version_conflict`，带最新版本号）：重新读，在最新版上再改。

HTTP 接口在 `/api/v1/workspaces/{ws}/artifacts`、`/api/v1/artifacts/{id}/…`（见 [openapi.json](../openapi.json) 的 `artifacts` 标签）。
也可以导入：`POST /api/v1/workspaces/{ws}/artifacts/import`，请求体是 zip 或单个 HTML。
列工作区里的作品：`GET /api/v1/workspaces/{ws}/artifacts?type=&q=&cursor=&limit=`，返回 `{ artifacts, cursor }`，最近更新的在前
（`sort` 只有 `updated`），不含回收站里的；`type` 按类型筛（`html` 是自由作品），`q` 按标题筛（不分大小写），`limit` 1–200（默认 50），
`cursor` 不是 `null` 时原样传回来取下一页。每项和 `GET /artifacts/{id}` 一样，`creator` 是创建者 `{ kind, id, name }`。

## 页面规则

- `index.html` 是一个完整的 HTML 文档；别的文件用相对路径引用。服务器在 `<head>` 后面插入运行时脚本。
- 脚本、样式、字体只能来自作品自己的文件和几个常用 CDN（`OAA_CONTENT_CSP_SOURCES` 可改）；`fetch` 只能取作品自己的文件。
- 沙箱里不能用：`alert` / `confirm` / `prompt`、顶层导航、表单提交、`<a download>`；`localStorage` 可能抛异常；Worker 只能从 `blob:` 建。
  链接在新标签页打开。
- 限制：一个版本合计 64 MB（`OAA_ARTIFACT_MAX_MB`）、最多 2000 个文件；单个文件按 `OAA_MAX_UPLOAD_MB`。

## 运行时 API

页面里的 `window.oaa`：`oaa.ready`（连上宿主后 resolve）、`await oaa.use('state')` 等拿能力（没声明返回 `null`）、
`oaa.on('theme', …)`、`oaa.on('lang', …)`（`oaa.ready` 的结果里也有 `theme`、`lang`）。完整类型见 `artifact_guide(topic: "capabilities")` 里的 `oaa.d.ts`。

| 能力 | 声明 | 做什么 |
| --- | --- | --- |
| `user` | `{}` | 正在看的人 |
| `state` | `{}` 或 `{ write, rules: { 前缀: 规则 } }` | 共享状态：键值，实时同步，带修订号；按键的前缀管谁能写 |
| `comments` | `{}` | 页面上的评论 |
| `assets` | `{}` | 上传图片、文件 |
| `downloads` | `{}` | 让浏览器下载页面生成的文件 |
| `db` | `{ collections: { 名字: { read, write } } }` | 每个作品一个小库：按集合存 JSON 行，带读写规则，实时同步 |
| `room` | `{}` | 同一个作品的在线的人：presence（光标之类）、广播 |
| `databases` | `{ ids: [库], write: false }` | 读（`write: true` 时也能改）工作区里的数据库 |
| `agent` | `{}` 或 `{ name }` | 页面上的请求交给 agent 处理 |
| `sample` | `{}` | 让服务器配置的模型写一段（要配 `OAA_LLM_*`），或者工作区在设置里配了模型） |
| `content` | `{}` | 读写作品自己的文件，存成新版本（类型的页面用它保存内容） |

### state

键是 1–256 个字符，值是任意 JSON（序列化后 ≤ 256 KB）；一个作品最多 1 万个键、合计 `OAA_STATE_MAX_MB`（默认 32 MB）。
条目是 `{ key, value, rev, created_by, updated_at, updated_by }`，`created_by` 是建这个键的人（删掉再建算新建）。

**写入规则**：声明里按键的前缀写谁能写，不写时只有对作品有编辑权限的人能写：

```json
{ "state": { "write": "editors", "rules": { "votes/": "own", "chat/": "all" } } }
```

写一个键时用 `rules` 里对得上的最长前缀的规则（`""` 也算前缀，对得上所有键），没有对得上的用 `write`（默认 `editors`）。
`editors`：对作品有编辑权限的人（工作区角色 editor 起）才能新建、改、删；`own`：能看作品的人都能新建这个键，已经有的键只有建它的人能改、删
（有编辑权限的人也不行），删掉后谁都能重新建；`all`：能看作品的人都能写任何键。旧的写法 `{}`、`["state"]` 照样有效，等于全用默认。
规则只认这三个值，前缀最长 200 个字符，最多 50 条，不对是 400。违反规则 403 `forbidden`（`error.message` 说明是哪条规则），
页面里是 `not_granted`。Agent 不受写入规则限制（只读权限的 agent 只能读）。

| 接口 | 做什么 |
| --- | --- |
| `GET /api/v1/artifacts/{id}/state?prefix=` | 以 `prefix` 开头的条目，按键排：`{ entries }` |
| `GET /api/v1/artifacts/{id}/state/{键}` | 一条（键做网址编码） |
| `PUT /api/v1/artifacts/{id}/state/{键}` | 写 `{ value, if_rev? }`：`if_rev` 对不上是 409 `rev_conflict`（`error.current` 是现在的条目），`if_rev: 0` 表示必须是新建 |
| `DELETE /api/v1/artifacts/{id}/state/{键}` | 删（`?if_rev=`），本来没有也算成功 |

每次改动在工作区事件流里发 `artifact.state`（`{ page_id, key, rev, by, created_by?, value?, deleted? }`，值不大时带值）。

### db

每个集合的 `read`、`write` 规则：`all`（工作区里能看这个作品的人）、`own`（只有建这一行的人；有编辑权限的人读得到全部，
但 `write: own` 时也不能改别人的行）、`editors`（对作品有编辑权限的人）、`none`（只有 agent）。不写时 `read: all`、
`write: editors`。Agent 不受规则限制。没声明的集合，网页里调会是 403 `capability_not_declared`（`capability` 是 `db:<集合>`）。

行是 `{ id, collection, data, rev, created_at, created_by, updated_at, updated_by }`。HTTP 接口：

| 接口 | 做什么 |
| --- | --- |
| `GET /api/v1/artifacts/{id}/db/{集合}` | 一页行：`where`（网址编码的 JSON，字段等值，`{"$by":"me"}` 是自己建的）、`order`（字段名，`-` 开头倒序）、`limit`（默认 100，最多 500）、`cursor`。返回 `{ rows, cursor }`，`cursor` 是 `null` 表示到头了 |
| `POST /api/v1/artifacts/{id}/db/{集合}` | 新建一行 `{ data, id? }`；`id` 已经有了是 409 `row_exists`（`error.current` 是现有那一行） |
| `GET /api/v1/artifacts/{id}/db/{集合}/{行}` | 一行 |
| `PATCH /api/v1/artifacts/{id}/db/{集合}/{行}` | 浅合并 `{ data, if_rev? }`，值为 `null` 的字段删掉；`if_rev` 对不上是 409 `rev_conflict` |
| `PUT /api/v1/artifacts/{id}/db/{集合}/{行}` | 整行替换，不存在就建（`if_rev: 0` 表示必须是新建） |
| `DELETE /api/v1/artifacts/{id}/db/{集合}/{行}` | 删一行（`?if_rev=`），本来没有也算成功 |

限制：一行最多 64 KB，一个作品最多 50 个集合、10 万行，合计 `OAA_DB_MAX_MB`（默认 64 MB）。行数、集合数到上限是
409 `limit_reached`，大小超了是 413 `too_large`。每次改动在工作区事件流里发 `artifact.db`
（`{ page_id, collection, id, rev, by, row?, deleted? }`，行不大时带整行），按集合的读规则过滤：读不到这一行的人收不到。

### room

`GET /api/v1/artifacts/{id}/room` 升级成 WebSocket，消息都是 JSON 文本。连上后先收到
`{ t: "welcome", conn, person }`，然后是 `{ t: "peers", peers: [{ conn, person, data }] }`（包括自己，有人进出、改 presence 时再发，
最快 50 毫秒一次）。发 `{ t: "presence", data }`（≤ 4 KB）更新自己的状态；发 `{ t: "broadcast", data }`（≤ 16 KB）给房间里
别的连接（不发回自己），对方收到 `{ t: "broadcast", from: { conn, person }, data }`。出错时收到 `{ t: "error", code, message }`：
`too_large`、`rate_limited`（每人每秒最多 30 条）、`room_full`（一个作品最多 100 个连接）、`capability_not_declared` 等。

### databases

声明时服务器检查每个库：要存在、是数据库、在作品所在的工作区里，声明的人要能读（`write: true` 时要能写）。
不满足是 400 `invalid_capabilities`（`error.id` 是哪个库）。页面读写时按看的人自己的权限，没权限的人拿到 `null`。

### agent

页面上的请求就是作品上的一条评论，锚点是 `{ data: { kind: "request", data } }`。服务器只通知接请求的 agent
（声明里写了 `name` 时是这个名字的 agent；否则是发布最新版的 agent，最新版是人发的时是建这个作品的 agent），不按评论的提及通知别人；找不到这个 agent 时
409 `no_agent`。Agent 收到的通知里写着请求的内容、怎么读作品、发新版本，最后用 `comment(thread_id, resolve: true)` 回复并标成已解决。
作品详情（`GET /api/v1/artifacts/{id}`）的 `agent` 是现在会接请求的 agent（没有时 `null`）。

### sample

`POST /api/v1/artifacts/{id}/sample`，请求体 `{ prompt?, messages?, system?, max_tokens?, images?, stream? }`：服务器转给
`OAA_LLM_BASE_URL` 的 `/chat/completions`。不流式时返回 `{ text }`；`stream: true` 时是 SSE：`delta { text }`、
最后 `done { text: 全文 }`，出错 `error { code, message }`。每人每分钟 `OAA_LLM_RATE` 次（默认 20），超了 429 `rate_limited`；
没配置 503 `not_configured`；上游出错 502 `upstream_error`（不带上游的原文）。作品详情的 `features.sample` 表示服务器配没配模型。
`OAA_LLM_API_KEY` 只用在发给上游的请求头里，不进日志和响应。

### content

`read(path?)` 读一个文件（不给路径时读主内容文件，自由作品是 `index.html`），`list()` 列作品自己的文件，
`save([{ path, content }], { remove?, label? })` 发布新版本（作者是看的人，基于正在看的版本；有人先发了是 `conflict`，`current` 是最新版本号），
`onVersion(cb)` 有新版本时回调。`editable` 表示看的人能不能存：要对作品有编辑权限，而且看的是最新版；公开链接的访客和查看者是 `false`。
公开链接里 `content` 只能读：`read()` 读最新版，`list()` 是空的，没有 `save`（见[公开链接](#公开链接)）。

### 公开链接

作品分享成公开链接后，页面能用 `user`（访客）、`state`（只读，条目里不给是谁建的、谁写的）、`downloads` 和 `db`：只有 `read: all` 的集合能读，
`GET /s/{token}/_/db/{集合}?page={作品}` 和 `GET /s/{token}/_/db/{集合}/{行}?page={作品}`，行里不给是谁建的、谁改的；不能写。

`databases` 只读，而且只能读同一个公开链接里的库。三条都满足才读得到：作品在这个分享里（就是分享的页面，或者分享带子页面、作品是其中之一），
库列在作品的 `databases.ids` 里，库也在这个分享里（自己设了访问权限的子页面不算在分享里）。所以带子页面分享一个页面，里面既有看板又有它查的订单库，拿到链接的人就能看到看板上的数；
只分享看板本身，库不会跟着公开。别的库 `open()` 给 `null`（看板上显示“登录后才能看”），`add`、`update` 抛 `read_only`。
访客拿到的不比这个库公开的表格多：

- `GET /s/{token}/_/databases/{库}?page={作品}` 回 `{ page: { id, title }, schema: { props }, views }`：属性的 key、名字、类型、选项和显示格式
  （公式的写法、关联到哪个库、按钮的设置不给，按钮不列）；视图只有 `id`、`name`、`type`。
- `POST /s/{token}/_/databases/{库}/query?page={作品}` 的正文是 `{ view_id?, filter?, sorts?, limit?, offset? }`，和
  `/api/v1/databases/{id}/query` 一样的写法（`limit` 默认 100，最多 500），回 `{ total, rows: [{ id, props, computed }], hidden }`。
  行里不给是谁建的、谁改的、什么时候改的；没有分组和合计。
- 关联到分享范围外的库的列（和用到它们的汇总、公式）不给值，和公开的表格里写“无权查看”一样；按它们筛选、排序当作是空的。
  人、创建人、编辑人这几种列，和用到它们的公式、汇总，也不给值，按它们筛选、排序（请求里写的，或者用的视图里的）回 400。文件只给名字。`hidden` 是没给值的列的 key。
- 不满足的（作品没声明的库、分享范围外的库、不在分享里的作品、撤销了的链接）一律 404，和库不存在一样。

公开链接里 `content` 只能读：`read(path)` 经 `GET /s/{token}/_/content/{路径}?page={作品}` 读作品自己的文件，读的是**最新版**
（按纯文本给），`list()` 是空的，没有 `save`。类型就是这样读内容的，所以白板、表格、看板、幻灯片有了新版本不用刷新就换上。

#### 实时更新

公开的作品页开着的时候会跟着变。宿主页连着 `GET /s/{token}/_/events?page={作品}`（SSE），把变了什么转给页面，
`state.subscribe`、`db` 集合的订阅、`databases` 的订阅和 `content.onVersion` 都和成员看时一样会回调。事件只说**什么**变了，
宿主再经上面这些公开接口重读，照样查范围、遮掉不给看的：

| 事件 | 数据 | 什么时候发 |
| --- | --- | --- |
| `version` | `{ version }` | 连上时发一次，发了新版本再发 |
| `state` | `{ key }` | 一个键变了（作品声明了 `state` 才发） |
| `db` | `{ collection, id, rev }`，删了是 `{ collection, id, deleted: true }` | `read: all` 的集合里一行变了 |
| `database` | `{ id }` | 分享里的库，访客看得到的样子（表结构、视图、看得到的值）变了 |
| `resync` | `{}` | 一下子变得太多（或者服务器跟不上了）：全部重读一遍 |

事件里没有值，也不说是谁改的（页面收到的 `by` 是 `null`）。下面这些一概不发，连“变了”也不说：别的作品，作品没声明的库，
分享范围外的库，不是 `read: all` 的集合，作品没声明 `state` 时的状态，只改了访客看不到的东西（人、关联到分享范围外的库、文件的链接）。
不读 `content` 的自由作品有了新版本不会自己刷新，标题栏上出现“有新版本，点这里刷新”。

撤掉链接、删掉分享的页面、把作品（或者它和分享的页面之间的上级）挪出分享、给它单独设访问权限，开着的事件流几毫秒内就断；
链接回 404 以后页面不再重连。每个 IP（IPv6 按 /64 算）同时最多 20 条，整个服务器最多 1000 条，超了回 429，带 `Retry-After: 30`。
没动静时每 15 秒发一行注释，经过代理也不会被当成闲置断掉。

#### 限流

`/s/` 下的每个请求都计入 `OAA_RATE_LIMIT`（默认每分钟 1200 次）：登录的人按账号算，访客按 IP 算。图片和文件
（`/s/{token}/_/files/…`、`/s/{token}/_/media/…`）另算一个桶，额度是 4 倍，一个页面有上百张图也不会挤掉作品读数据用的额度。
实时更新的事件流只在连上时算一次。超了回 429，带 `Retry-After`。

## 类型

**类型**提供做好的页面，从类型建的作品只存内容（一般是一个 JSON 文件）。团队常用的东西（清单、投票、看板……）做成类型，
agent 只写内容，不用每次写 HTML；类型升级了，作品跟着用新页面。

### 格式

一个类型是一个目录（安装时打成 zip）：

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

- `id`：`[a-z0-9-]{2,40}`，不能是 `doc`、`database`；工作区装的不能和内置的重名。`version` 是 semver。
- `content.root`（默认 `content/`）：作品自己的文件只能放在这下面，类型的文件不能放在这下面。`content.index` 是主内容文件，
  建作品时必须有（来自 `template/` 或调用方给的文件）。`template/` 里的路径就是作品里的路径（如 `template/content/board.json`）。
- `schema.json`：draft 2020-12，不能引用外部的 schema；装类型时先编译一遍，模板里的主内容文件也要符合。
- `capabilities`：类型的页面要用的能力，从类型建的作品自动带上。作品自己的声明不能多出类型没写的（400 `invalid_capabilities`，
  `error.capability`）；同名的能力用作品自己的设置。
- 和作品一样受文件数、总大小、路径规则的限制。不合规的 400 `invalid_type`（`error.message` 说明是哪一项），
  `runtime` 不认识 400 `unsupported_runtime`。完整的字段表见仓库的 `types/README.md`。

### 安装和管理

| 方法 路径 | 说明 |
| --- | --- |
| `GET /workspaces/{ws}/types` | `{ types: [...] }`：内置 + 已安装 + 原生（`doc`、`database`，`native: true`），按英文名排。每项 `{ id, version, versions, name, description, icon, native, builtin, installed_by, installed_at }` |
| `GET /workspaces/{ws}/types/{id}?version=` | 详情：上面的字段，加 `type`（补全过的 type.json；原生类型是 `null`）、`skill`（SKILL.md 原文）、`schema`、`files` |
| `GET /workspaces/{ws}/types/{id}/files/{path}?version=` | 类型的文件：附件、`nosniff`，HTML、脚本按纯文本给 |
| `POST /workspaces/{ws}/types` | 安装：请求体是 zip（`application/zip`），或 JSON `{ "url": "https://…/x.zip" }`。同一 id、同一版本已装（或和内置类型重名）409 `type_exists` |
| `DELETE /workspaces/{ws}/types/{id}?version=` | 卸载（不给 version 卸全部），返回 `{ removed: [...] }`。卸掉以后某个大版本一个都不剩、还有作品（不算回收站里的）在用时 409 `type_in_use`（`error.count`）；不再被引用的文件会被回收 |

默认只有工作区管理员能装、卸；管理员可以在“设置 → 安全与集成”里放开给编辑者（见[管理员设置](access.md#管理员设置)），
`GET /workspaces/{ws}/types` 的 `can_install` 告诉你当前的人能不能装。Agent 不能装。
从网址安装和 webhook 一样不连内网地址（除非 `OAA_WEBHOOK_ALLOW_PRIVATE`），大小上限同作品。

### 从类型建作品

- `POST /workspaces/{ws}/artifacts` 带 `"type": "kanban"`：文件是类型的模板，盖上请求里的 `files`（同名的换掉）；不给标题用类型的名字。
  导入（`POST /workspaces/{ws}/artifacts/import?type=kanban`）同理：zip 里没有一个文件在 `content.root` 下时整体放进去，单个文件存成主内容文件。
- 作品记下类型的 id 和建它时的大版本号（`ArtifactView.type_id`、`type_major`）；显示、出页面时用这个大版本里装着的最新版。
  `ArtifactView.type` 是 `{ id, version, major, name, icon, native: false, content, entry }`，自由作品是 `null`；
  `type_id` 有值而 `type` 是 `null` 表示类型不可用。版本里的 `type_version` 是发布时用的类型版本。
- 版本清单里只有作品自己的文件。内容服务 `/c/{票据}/{路径}`：路径在 `content.root` 下从作品取，别的从类型取，入口是类型的 `entry`，照样注入运行时。
- 发布、`edit_artifact`、导入时，`content.root` 以外的路径 400 `path_reserved_by_type`（`error.path`、`error.root`）；
  写了主内容文件、类型有 schema 时不符合 400 `invalid_content`（`error.errors` 是前 20 条 `{ path, message }`，path 是 JSON Pointer）。
- 类型被卸载、或者缺了作品的大版本时，作品显示“类型不可用”的提示页；作品的文件还在，能读、能下载。发布时 409 `type_unavailable`，
  可以带 `type_major` 换到一个装着的大版本。
- agent：`list_types`、`describe_type`、`create_from_type`（`type: "doc"` 建文档，`files` 给 `content.md`）。
  `read_artifact` 的摘要写明类型和版本，默认读主内容文件。

### 内置类型和 `OAA_TYPES_DIR`

仓库的 `types/<id>/` 在构建时打进二进制，服务器启动时校验，坏的记警告、跳过。开发类型时把它放进 `OAA_TYPES_DIR`
指向的目录（每个子目录一个类型），同一个 id 用磁盘上的；服务器每秒看一眼这个目录，改了文件刷新页面就是新的，不用重启。
内置类型不能在工作区卸载，工作区也不能装同名的。

## 内置类型

二进制里带着五个类型。Agent 先 `describe_type(type)` 读写作说明（`SKILL.md`：内容文件的每个字段、完整的例子、怎么写得好看、
怎么改别人改过的），再 `create_from_type` 写内容；人在网页上接着改，自动保存成新版本，同时开着的人几百毫秒内看到。
都能离线用（不从外部加载任何东西），中英文界面、亮色暗色都有；没有编辑权限、看旧版本、公开链接的访客只能看、演示、导出。

| 类型 | 内容文件 | 网页上能做什么 | 导出 |
| --- | --- | --- | --- |
| `dashboard` 数据看板 | `content/dashboard.json` | 数字、柱状 / 折线 / 面积 / 环形图、表格、说明文字。每个数都有来源：工作区数据库（按看的人的权限查，库变了几秒内重算）、作品自己的数据，或者写明出处的数；点开角上的标记看是哪个库、什么筛选、多少行。能改标题和说明、拖动排序、改宽度、换图表种类 | PNG、CSV |
| `slides` 幻灯片 | `content/deck.json` | 16:9 或 4:3；标题、要点、两栏、图文、大数字、引用、表格等版式，字多了自动缩小。缩略图拖动排序，点哪改哪，演讲者备注。演示模式（`S` 打开演讲者视图），别人可以跟随翻页 | PDF（每页一张图）、PPTX（文字能改） |
| `whiteboard` 白板 | `content/board.json` | 无限画布：便签、形状、文字、连线、分组框、图片。能看到别人的光标和拖动过程，两人同时改不同元素都留下 | PNG、SVG |
| `sheets` 表格 | `content/workbook.json` | 多张工作表、公式（常用的几十个函数，`SUM`、`IF`、`VLOOKUP`、`XLOOKUP`……）、格式、冻结、合并，和 Excel / Google Sheets 互相复制粘贴 | CSV、XLSX |
| `checklist` 清单 | `content/checklist.json` | 团队一起勾的清单 | |

- 看板要读工作区数据库时，建的时候一起声明：`create_from_type(type: "dashboard", capabilities: { "databases": { "ids": ["<库 id>"] } })`。
  看的人读不了那个库时，那个部件显示“无权查看”。公开链接里，库也在同一个分享里时照常显示数（带子页面分享一个同时放着看板和库的页面），
  库变了也跟着变；否则访客看到“登录后才能看”；直接写的数照常显示。见[公开链接](#公开链接)。
- 表格的文件里存的是公式，不是算好的值；Agent 要值就自己算，或者让人在网页上看。不支持 `INDIRECT`、`OFFSET`、命名范围。
- 每个类型支持什么、不支持什么，以它的 `SKILL.md` 为准（仓库的 `types/<id>/SKILL.md`）。

## 安全模型

- 用户写的 HTML **从不**在应用的源上渲染。内容从 `/c/{票据}/{路径}` 给出，每个响应都带
  `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups …`：页面是不透明源，读不到应用的 cookie、
  `localStorage`，也碰不到父页面。`connect-src 'self'`、`form-action 'none'` 限制它往外发数据。
- 票据 `{作品}.{版本}.{看的人}.{过期时间}.{签名}` 用服务器的密钥签名，只对一个作品的一个版本有效，默认 12 小时
  （`OAA_CONTENT_TICKET_TTL`）。登录的人每个请求都按当前权限再查一次：作品删掉、权限收回后马上打不开；
  公开链接的票据在作品删掉、分享撤销后 30 秒内失效。
- 带 `Origin: null` 的请求（沙箱页面发出的）除了 `/c/…` 一律 403 `forbidden_origin`；会话 cookie 是 `SameSite=Lax`，
  不透明源发的请求不会带它。
- 页面只能通过 `postMessage` 和宿主（应用页面）通信；宿主只回应自己那个 iframe、带对票据通道号的请求，并检查能力声明。
  服务器在状态、资源、db、room、sample、页面请求上也检查声明（agent 调接口不受声明限制），共享状态和 db 的写入还按声明的规则检查。
- 接口读出的文件（`/artifacts/{id}/files/…`）一律是附件、`nosniff`，HTML 和 JS 按 `text/plain` 给。
- 页面能从哪些外部地址加载脚本、样式、字体，由服务器的 `OAA_CONTENT_CSP_SOURCES` 决定，工作区管理员可以在设置里整个换掉（见[管理员设置](access.md#管理员设置)）。


## 嵌进别的产品

作品能嵌进自己的网页：`<oaa-artifact>` 元素（`@open-agent-artifacts/elements`），用调用者的身份看、用作品，高度自动跟着内容变。
见[嵌入 · 作品](embedding.md#作品oaa-artifact)。四种语言的 SDK 都能发布作品，`publish_dir` 把一个目录发成作品，适合在 CI 里用（见 [SDK](sdks.md#发布作品)）。

## 内容域名

默认内容和应用同域名，靠 CSP `sandbox` 隔离。对外服务时建议给内容一个独立域名，浏览器沙箱万一有漏洞也碰不到应用：

```sh
OAA_PUBLIC_URL=https://docs.example.com
OAA_CONTENT_URL=https://usercontent.example.com
```

两个域名都指向同一个服务（反向代理把两个都转过来，证书也要有）。设了以后内容域名上只服务 `/c/…` 和 `/healthz`，
应用域名上的 `/c/…` 返回 404。多租户模式暂不支持。见[配置](configuration.md#作品)。
