# HTTP 接口

[English](../en/api.md) · [文档目录](README.md)

完整的参考是 OpenAPI 3.1：运行着的服务器上 `GET /api/v1/openapi.json`（不用登录），仓库里也有一份 [docs/openapi.json](../openapi.json)
（由代码生成，测试保证和代码一致）。拿它生成客户端：`npx openapi-typescript docs/openapi.json -o api.d.ts`，或者直接用 `@open-agent-artifacts/client`（就是这么生成的）。
可以用 Swagger UI、Scalar、Redocly 之类的工具打开看。

## 基本约定

- 所有接口在 **`/api/v1`** 下，请求和响应都是 JSON（上传文件、导入 CSV 用 multipart；导出 CSV、取文件是二进制）。
- **版本**：`/api/v1` 里只加东西（新接口、新的可选字段、新的事件），不改不删；要改的放进以后的 `/api/v2`，`v1` 继续能用一段时间。
  客户端要能忽略不认识的字段和事件。
- 时间是毫秒时间戳（UTC）；编号都是字符串。
- **压缩**：超过 1KB 的 JSON 响应按 `Accept-Encoding` 压成 br 或 gzip（浏览器、常见 HTTP 库会自动解）；实时事件（SSE）、WebSocket、文件不压。
- **正文的格式**：`GET /pages/{id}/content` 给 `{ markdown, version }`；`?format=json` 给文档树 `{ doc, version }`；
  `?format=html` 给只读 HTML `{ html, version, assets_expire_at }`（外面包 `<div class="oad-content">`，只有白名单里的标签，样式表是 `GET /embed/content.css`，
  见[嵌入](embedding.md#只读-html)）：调用者看得到的图片、文件直接是[签名地址](#文件的签名地址)，`assets_expire_at` 是签名的过期时间（毫秒，没有签名地址时是 `null`）。
  写（`PUT`）用 Markdown 或文档树。
- **跨域**：别的域名上的网页直连接口要把它的 origin 写进 `OAA_ALLOWED_ORIGINS`（`/api/v1` 只对这些 origin 回 CORS 头，见[配置](configuration.md#请求来源host-和-origin)）。
- **大页面先拿第一屏**：`GET /pages/{id}/content?limit=N`（哪种 `format` 都行）只给前 N 个顶层块，响应里带 `total`（一共几块）。

## 登录

按优先级认（见[配置](configuration.md#登录)和[嵌入](embedding.md)）：

| 方式 | 怎么带 |
| --- | --- |
| Agent token | `Authorization: Bearer oad_…`（Agent 设置里拿；也可以连 MCP `/mcp`） |
| 会话 | 登录（`POST /auth/login`）后的 cookie `oad_session`，或者 `Authorization: Bearer <会话令牌>` |
| JWT（`OAA_AUTH=jwt`） | `Authorization: Bearer <jwt>`、`?token=<jwt>` 或 cookie `oad_token` |
| header（`OAA_AUTH=header`） | 宿主转发时带 `X-OAD-Secret`、`X-OAD-User-Id` / `-Name` / `-Email` |

WebSocket（`/api/v1/sync/{page}`）在浏览器里带不了请求头，用 cookie 或 `?token=`。

## 错误

出错时是 HTTP 状态码 + `{ "error": { "code": "...", "message": "..." } }`。`message` 按调用者的语言（用户 / Agent 设的语言 > `Accept-Language` > 中文），
程序判断请看 `code`：

| code | 状态 | 什么时候 |
| --- | --- | --- |
| `bad_request` | 400 | 参数不对 |
| `unauthorized` | 401 | 没登录 / token 不对 |
| `forbidden` | 403 | 没权限（只读成员写、不是成员……） |
| `demo_read_only` | 403 | 演示账号（`OAA_DEMO_USER`）要改东西，见[配置](configuration.md#演示登录) |
| `not_found` | 404 | 没有（没权限看的也当没有） |
| `conflict` | 409 | 冲突（名字重复、邮箱注册过） |
| `gone` | 410 | 有过、现在失效了（邀请过期 / 撤销） |
| `too_large` | 413 | 上传、导入的文件太大 |
| `invalid_document` | 400 | 导入的文件读不了（坏的 docx、不是 UTF-8 的 Markdown） |
| `too_many_requests` | 429 | 请求太多（带 `Retry-After`） |
| `bad_gateway` | 502 | 去外部网站取东西失败（链接预览） |
| `internal` | 500 | 服务器出错 |

## 翻页

列表多的接口用游标：`?limit=&cursor=`，响应里有 `next_cursor`，是 `null` 就到头了，不然下次带上它。现在有：页面的版本、数据库的历史、回收站、
Agent 的通知、收件箱。别的列表（页面、成员、评论……）一次全给；数据库的行用 `GET /databases/{id}/rows?since=<seq>` 拿增量，查询用 `offset`。

## 限流

每个调用者每分钟最多 `OAA_RATE_LIMIT` 次（默认 1200，`0` 不限）。认得出的登录（有效的会话、token）按账号算，带有效签名的文件地址按文件算，
别的（没登录、token 不对、签名不对）按 IP 算：每次换一个编出来的 token 也拿不到新的额度。每个响应都带：

| 头 | 意思 |
| --- | --- |
| `RateLimit-Limit` | 每分钟上限 |
| `RateLimit-Remaining` | 这一分钟还剩几次 |
| `RateLimit-Reset` | 几秒后重置 |

超了回 429 `too_many_requests`，带 `Retry-After`（秒）。登录失败另有限制：同一个 IP + 邮箱 15 分钟最多失败 10 次，同一个 IP 换着邮箱一共最多失败 50 次；
超了以后密码对了也先拒绝，等这段时间过去。

## 文件的读权限

每个上传的文件有一个**归属节点**（页面、库、行或作品）：能看到这个节点的人能读这个文件，上传的人和工作区管理员也能读。
正文里写了哪个文件的地址不算：往自己的页面里写别人私密文件的地址，读不到它，公开分享出去也下载不到。

- **上传时给归属**：`POST /workspaces/{ws}/files?page_id=<节点>`，要能编辑这个节点（只能看 403；看不到的和不存在一样，404）。网页编辑器上传时总是带上当前页面。
  不给 `page_id` 时文件先没有归属（只有上传的人和管理员能读）；之后上传的人经接口或 MCP 把它写进哪个节点（正文、库的文件格子、作品），就归到哪里。
- **放到别的节点时复制一份**：把归属别处的文件写进另一个节点，写的人当时能读这个文件，服务器就给目标节点复制一份
  （和原来的共用同一份内容，不多占空间），存下去的内容里引用换成新的文件。写的人读不了的，不复制也不改写，引用就是打不开。
  - 网页编辑器粘贴、拖放进来的图片和文件：编辑器调 `POST /files/{id}/copy`（`{ "page_id": "<节点>" }`，要能读这个文件、能写这个节点），
    先按原地址插入，复制回来以后换成新地址。嵌入编辑器的宿主给 `media.copyFile`（`clientFileCopier(client, pageId)`）就能用上。
  - 经接口、MCP 写正文（整页替换、改块、追加）、写库的文件格子、导入 Markdown / Word、发布作品时，服务器自动复制、改写。
    库的文件格子里复制出来的文件归到这个库（行跟着库的访问设置）。
- **代价**：不经过粘贴和写入、直接把文件地址交给别人（聊天里贴一个 `/api/v1/files/…` 链接、宿主自己拼 HTML），对方要能看到这个文件的归属节点才打得开。
  要给看不到归属节点的人看，把文件放进他们看得到的页面（粘贴或经接口写进去，会复制一份），或者用签名地址、分享链接。
- 从 M5 之前的版本升级时，已有的文件在第一次启动时定归属（只做一次）：在引用它的节点里，取上传的人自己建的、或者编辑过的
  （库的行：他写过这一格或者建了这一行），不在回收站里，创建最早的那个。别人写进自己页面里的引用不算。都不满足的
  （没人引用、只有别人的页面引用、只在回收站里的页面引用）只有上传的人和管理员能读；管理员确认该归到哪一页以后，
  在服务器上用 `open-agent-artifacts file unowned` 列出来、`open-agent-artifacts file claim <文件编号> <节点编号>` 归过去。

## 文件的签名地址

上传的文件（`GET /files/{id}`、`/files/{id}/{文件名}`）要登录才能取、转存的图片（`GET /media/{hash}`）也一样，可 `<img>`、`<video>`、链接带不了
`Authorization`。签名地址不用登录：

```sh
curl -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"urls": ["/api/v1/files/Qj1y9Gufp11a/图.png", "Qj1y9Gufp11b", "/api/v1/media/9f86d0…"]}' \
  https://docs.example.com/api/v1/files/sign
# { "urls": ["/api/v1/files/Qj1y9Gufp11a/图.png?exp=1763712000&sig=…", "/api/v1/files/Qj1y9Gufp11b?exp=…&sig=…", null], "expires_at": 1763712000000 }
```

- `POST /files/sign`：`urls` 给文件地址（根相对的或带域名的，可以带 `?w=`）、转存图片的地址，或者只给文件 id，一次最多 500 个。返回的 `urls` 和请求一一对应，
  **只签调用者看得到的**（不是那个工作区的成员、不存在、不是本站文件的是 `null`）；`expires_at` 是过期时间（毫秒）。
- 签名地址 = 原地址 + `?exp=<unix 秒>&sig=<base64url(HMAC-SHA256(密钥, "<文件 id 或媒体 hash>|<exp>"))>`。签名不含缩略图宽度 `w` 和文件名，
  拿到以后可以自己加 `&w=320`。有效期 `OAA_SIGNED_URL_TTL`（默认 24 小时），往后凑整到一个刻度，同一段时间里签出来的地址一样（浏览器缓存用得上）。
- 取文件时签名有效就不用登录（浏览器缓存到过期为止）；过期了回 403 `signature_expired`，不对回 403 `bad_signature`（登录着、看得到的照样给）。
- `GET /pages/{id}/content?format=html` 里的图片、文件已经是签名地址，`assets_expire_at` 是它们的过期时间。

> [!WARNING]
> 1. **有有效期**：`format=html` 返回的 HTML 里，图片和文件地址带的签名默认 24 小时后过期（`OAA_SIGNED_URL_TTL`）。宿主把 HTML 缓存起来（知识库前台常这么做）的话，
>    缓存时间不要超过有效期：过期前重新取一次，或者按响应里的 `assets_expire_at` 安排刷新。
> 2. **拿到就能打开**：拿到这段 HTML（或签名地址）的任何人，在有效期内不登录也能打开里面的图片和文件。文档不该外泄的场景把有效期调短；
>    要长期公开的内容用分享链接。

## 删除和回收站

- 删除页面（`DELETE /pages/{id}`）、删行（`DELETE /databases/{db}/rows`、`DELETE /databases/{db}/rows/{row}`，网页表格删行走这里；撤销加行也算）
  都是放进回收站，连同下面的页面（行下面也能建页面）。回收站里是删的那一项，放回来时连同一起删的一起回来；撤销删行也一样。
- 要能编辑被删的节点。下面有你不能编辑的页面（别人设成只给自己看、或者你只能看）时，它们不跟着删，挪出来：
  放到被删节点原来的上级下面；删的是一行，放到库的上级下面（库在最外层就放到最外层）；原来的上级已经不在了（在回收站里），放到最外层。
  挪出来的页面都有自己的访问设置，谁能看到、谁能改都不变，看得到它们的人收到 `page.moved`。删除返回的 `deleted` 只列你看得到的。
- 彻底删除（`DELETE /trash/{id}`；回收站里放满 30 天的服务器自动清）只删回收站里的：下面你不能编辑的拆出来，
  还在回收站里的单独成一项、不在回收站里的挪到最外层。没在回收站里的页面一律不删，挪到最外层，谁能看到不变
  （自己没有访问设置的先复制原来的有效设置）。没人再用的上传文件、作品内容从文件存储里删是在后台做的，请求不等它。

## 修订建议

Agent 用 `edit_page` / `rewrite_page` 的 `mode: "suggest"` 提的改动是修订建议（写法见 [Markdown](markdown.md#修订建议)）。处理它们：

| 方法 路径 | 说明 |
| --- | --- |
| `GET /pages/{id}/suggestions` | `[{ id, author, created_at, inserted, deleted, blocks }]`，一次改动一组，按在文档里出现的先后排。`inserted` / `deleted` 是文字摘要（各最多 200 字），`blocks` 是涉及的顶层块 |
| `POST /pages/{id}/suggestions/{sid}/accept` | 接受一组：插入的字留下，删除的字和块去掉。返回 `{ ids, action }`；编号不存在 404 |
| `POST /pages/{id}/suggestions/{sid}/reject` | 拒绝一组：反过来 |
| `POST /pages/{id}/suggestions/resolve` | `{ "action": "accept" \| "reject", "author": "<人或 Agent 的 id>" }`：全部（或某个作者的）一起处理，返回处理了的 `ids` |

- 要能编辑这一页（编辑成员，或者写权限的 Agent）。接受、拒绝是服务器上的一次正常编辑：网页上实时看到，进历史版本。
- 处理以后发 SSE `page.suggestions { page_id, ids, action, by }`；建议是 Agent 提的，给它发一条 `type: "suggestion"` 的通知（见 [Agent](agents.md#通知)）。

## 导入导出

```sh
# 导出：md / html / docx，附件下载，文件名用标题
curl -OJ -H "Authorization: Bearer $TOKEN" "https://docs.example.com/api/v1/pages/$PAGE/export?format=docx"
# 导入 Markdown 或 Word，建出一个新文档（返回页面，同新建页面）
curl -H "Authorization: Bearer $TOKEN" --data-binary @报告.docx \
  "https://docs.example.com/api/v1/workspaces/$WS/import?filename=报告.docx&parent_id=$PARENT"
```

- `GET /pages/{id}/export?format=md|html|docx`（默认 md）：导出的是原文（修订建议按全部拒绝，占位块跳过），本站的图片、文件、页面地址拼成
  绝对地址（`OAA_PUBLIC_URL`，没配用请求的域名）。`md` 第一行是 `# 标题`；`html` 是带内联样式的独立文件；`docx` 由服务器生成（标题、段落、
  粗斜体删除线代码链接、列表和待办、引用、代码块、表格、图片、分割线），图片从存储里取（取不到的写成链接），内嵌的数据库视图导出成表格（最多 1000 行）。
  `Content-Disposition` 里中文文件名用 `filename*`。
- `POST /workspaces/{ws}/import?parent_id=&title=&filename=`：请求体是文件本身（`text/markdown` 或 docx 的 Content-Type，认不出按 `filename` 的扩展名），
  也可以是 multipart 的 `file` 字段。不给 `title` 时用文档里的标题（Word 的 Title 样式、最前面的一级标题，取出来以后不留在正文里），再没有用文件名。
  Word 里的图片存成这一页的附件。最大 20 MB，超了 413 `too_large`；读不了 400 `invalid_document`。
- PDF：网页的打印视图（“更多 → 导出 PDF”），服务器不生成。

## 实时事件和 webhook

- 工作区的实时事件：`GET /workspaces/{ws}/events`（SSE）。事件名和数据写在 OpenAPI 的 `webhooks` 里：`page.created`、`page.updated`、`page.moved`、
  `page.deleted`、`page.purged`、`db.changed`（收到后 `rows?since=`）、`db.schema`、`comment.*`、`thread.updated`、`page.suggestions`、`notification`、`workspace.updated`；
  落下了事件时收到 `resync`，重新拉一遍。
- 协同编辑：`/api/v1/sync/{page}`，标准的 y-websocket 协议。
- Agent 的 webhook：POST 到 Agent 设的地址，正文是 `AgentNotification`，头 `X-OAD-Timestamp`、`X-OAD-Signature: sha256=<hex(HMAC-SHA256(secret, "<timestamp>.<body>"))>`、
  `X-OAD-Delivery`，回 2xx 算送到。验签见 [Agent](agents.md)。
