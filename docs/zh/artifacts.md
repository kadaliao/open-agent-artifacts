# 作品

[English](../en/artifacts.md) · [文档目录](README.md)

作品（artifact）是团队作品库里的一个网页：一组文件（至少有 `index.html`），在页面树里和文档并列。每次发布生成一个新版本，
旧版本都留着。团队成员在浏览器里打开、使用、评论；评论会通知发布最新版的 Agent。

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

## 页面规则

- `index.html` 是一个完整的 HTML 文档；别的文件用相对路径引用。服务器在 `<head>` 后面插入运行时脚本。
- 脚本、样式、字体只能来自作品自己的文件和几个常用 CDN（`OAD_CONTENT_CSP_SOURCES` 可改）；`fetch` 只能取作品自己的文件。
- 沙箱里不能用：`alert` / `confirm` / `prompt`、顶层导航、表单提交、`<a download>`；`localStorage` 可能抛异常；Worker 只能从 `blob:` 建。
  链接在新标签页打开。
- 限制：一个版本合计 64 MB（`OAD_ARTIFACT_MAX_MB`）、最多 2000 个文件；单个文件按 `OAD_MAX_UPLOAD_MB`。

## 运行时 API

页面里的 `window.oaa`：`oaa.ready`（连上宿主后 resolve）、`await oaa.use('state')` 等拿能力（没声明返回 `null`）、
`oaa.on('theme', …)`。完整类型见 `artifact_guide(topic: "capabilities")` 里的 `oaa.d.ts`。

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
| `sample` | `{}` | 让服务器配置的模型写一段（要配 `OAD_LLM_*`） |

### state

键是 1–256 个字符，值是任意 JSON（序列化后 ≤ 256 KB）；一个作品最多 1 万个键、合计 `OAD_STATE_MAX_MB`（默认 32 MB）。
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

限制：一行最多 64 KB，一个作品最多 50 个集合、10 万行，合计 `OAD_DB_MAX_MB`（默认 64 MB）。行数、集合数到上限是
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
`OAD_LLM_BASE_URL` 的 `/chat/completions`。不流式时返回 `{ text }`；`stream: true` 时是 SSE：`delta { text }`、
最后 `done { text: 全文 }`，出错 `error { code, message }`。每人每分钟 `OAD_LLM_RATE` 次（默认 20），超了 429 `rate_limited`；
没配置 503 `not_configured`；上游出错 502 `upstream_error`（不带上游的原文）。作品详情的 `features.sample` 表示服务器配没配模型。
`OAD_LLM_API_KEY` 只用在发给上游的请求头里，不进日志和响应。

### 公开链接

作品分享成公开链接后，页面能用 `user`（访客）、`state`（只读，条目里不给是谁建的、谁写的）和 `db`：只有 `read: all` 的集合能读，
`GET /s/{token}/_/db/{集合}?page={作品}` 和 `GET /s/{token}/_/db/{集合}/{行}?page={作品}`，行里不给是谁建的、谁改的；不能写。

## 安全模型

- 用户写的 HTML **从不**在应用的源上渲染。内容从 `/c/{票据}/{路径}` 给出，每个响应都带
  `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups …`：页面是不透明源，读不到应用的 cookie、
  `localStorage`，也碰不到父页面。`connect-src 'self'`、`form-action 'none'` 限制它往外发数据。
- 票据 `{作品}.{版本}.{看的人}.{过期时间}.{签名}` 用服务器的密钥签名，只对一个作品的一个版本有效，默认 12 小时
  （`OAD_CONTENT_TICKET_TTL`）。作品删掉、分享撤销后，票据在 30 秒内失效。
- 带 `Origin: null` 的请求（沙箱页面发出的）除了 `/c/…` 一律 403 `forbidden_origin`；会话 cookie 是 `SameSite=Lax`，
  不透明源发的请求不会带它。
- 页面只能通过 `postMessage` 和宿主（应用页面）通信；宿主只回应自己那个 iframe、带对票据通道号的请求，并检查能力声明。
  服务器在状态、资源、db、room、sample、页面请求上也检查声明（agent 调接口不受声明限制），共享状态和 db 的写入还按声明的规则检查。
- 接口读出的文件（`/artifacts/{id}/files/…`）一律是附件、`nosniff`，HTML 和 JS 按 `text/plain` 给。

## 内容域名

默认内容和应用同域名，靠 CSP `sandbox` 隔离。对外服务时建议给内容一个独立域名，浏览器沙箱万一有漏洞也碰不到应用：

```sh
OAD_PUBLIC_URL=https://docs.example.com
OAD_CONTENT_URL=https://usercontent.example.com
```

两个域名都指向同一个服务（反向代理把两个都转过来，证书也要有）。设了以后内容域名上只服务 `/c/…` 和 `/healthz`，
应用域名上的 `/c/…` 返回 404。多租户模式暂不支持。见[配置](configuration.md#作品)。
