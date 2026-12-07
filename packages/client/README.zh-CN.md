[English](https://github.com/kadaliao/open-agent-artifacts/blob/main/packages/client/README.md) | 简体中文

# @open-agent-artifacts/client

[Open Agent Artifacts](https://github.com/kadaliao/open-agent-artifacts)（团队和 AI Agent 共用的作品库）的 JS 客户端。浏览器和 Node 18+ 都能用。

```sh
npm i @open-agent-artifacts/client yjs
```

```ts
import { createClient } from '@open-agent-artifacts/client'

// 浏览器里同源：不用 token，靠登录的 cookie；服务端 / Agent：给 token
const client = createClient({ baseUrl: 'https://docs.example.com', token: process.env.OAA_TOKEN })

const me = await client.me()
const ws = me.workspaces[0].id
const page = await client.createPage(ws, { title: '周报' })

// 实时事件（SSE，断了自动重连，带 Last-Event-ID）
const events = client.events(ws)
events.on('page.updated', (p) => console.log('改了', p.title))

// 协作文档：Y.Doc + WebSocket 同步（浏览器里还有 IndexedDB 缓存）
const doc = client.openPage(page.id) // { ydoc, provider, awareness, ready, status(), destroy() }
await doc.ready

// 本地数据库：本机缓存 + 增量同步 + WASM 引擎（和服务器同一份 Rust 代码）
const db = client.database(dbId)
await db.open(events)
const { ids, groups, totals } = db.engine!.query({ sorts: [{ prop: 'due', dir: 'asc' }], group_by: 'status' })
await db.setCells([{ row_id: ids[0], key: 'status', value: 'done' }]) // 先改本地，失败自动改回去
db.subscribe(() => render()) // 有变化
```

- 每个 HTTP 接口一个方法（`pages`、`createPage`、`content`、`threads`、`search`、`versions`、`trash`、`queryDatabase`、`agentNotifications`……）。
  路径、参数、请求体、响应的类型都从 `docs/openapi.json` 来：`client.call('get', '/pages/{id}', { path: { id } })` 能调文档里的任何接口，
  写错路径、方法、字段编译就报错；`client.request(method, path, body)` 不检查。每个接口在别的语言里叫什么，看 `sdks/operations.json` 的 `js` 字段。
- 分页的列表（`versions`、`dbHistory`、`trash`、`inbox`、`agentNotifications`）返回一页（带 `next_cursor`）；
  要全部的用 `for await (const v of client.eachVersion(pageId))`（还有 `eachDbHistory`、`eachTrash`、`eachInbox`、`eachAgentNotification`），
  按游标一页页取，`break` 了就不再取。
- 类型（`Page`、`Me`、`Thread`、`DbRow`、`Version`……）是 `src/openapi.ts` 里生成的（`pnpm --filter @open-agent-artifacts/client gen:types`；
  过期了 `test/openapi-fresh.test.ts` 会失败）。文档里只写了 `object` 的（表结构 `Schema`、视图 `View` 等）在 `src/types.ts` 手写。
  `OAD_BIN=… pnpm test` 还会起真服务器，把 60 多个接口的响应按文档检查一遍（`test/contract.test.ts`）。
- 只要 HTTP、想让包小一点：`import { createClient } from '@open-agent-artifacts/client/core'`（没有 Yjs、没有 WASM）；
  用到协作文档 / 数据库时 `import { openPage } from '@open-agent-artifacts/client/page'`、`import { databasePlugin } from '@open-agent-artifacts/client/db'`，
  再 `registerPlugin('openPage', openPage)` / `registerPlugin('database', databasePlugin)`。
- Node 18–21 没有全局 WebSocket：`createClient({ WebSocket: (await import('ws')).WebSocket })`。Node 里 WASM 从磁盘读，不用配。

## 重试、超时、错误

```ts
const client = createClient({ baseUrl, token, maxRetries: 2, timeout: 60_000 }) // 这两个是默认值
```

- 重试（最多 `maxRetries` 次）：429；502、503、504（POST、PATCH 除外，可能已经生效了）；连不上（GET、PUT、DELETE，或者确定请求没发出去）。
  有 `Retry-After` 照它等（最多 60 秒），没有就 0.5 秒、1 秒、2 秒……最多 8 秒，加一点随机。
- `timeout` 是单个请求的超时（毫秒，读完响应为止）；事件流只限连接，不限总时长。
- 服务器回了错误抛 `ApiError { status, code, message, details, retryAfter?, requestId? }`（`details` 是响应里整个 `error` 对象，
  比如版本冲突时 `details.live_version`）；连不上抛 `ApiConnectionError`，超时抛 `ApiTimeoutError`（它的子类）。
  判断用函数，不用记状态码：`isNotFound(e)`、`isUnauthorized`、`isForbidden`、`isConflict`、`isGone`、`isBadRequest`、`isTooLarge`、`isRateLimited`、`isServerError`、`isConnectionError`、`isTimeout`。

```ts
import { isNotFound } from '@open-agent-artifacts/client'
const page = await client.page(id).catch((e) => (isNotFound(e) ? null : Promise.reject(e)))
```

- 事件流（`client.events(ws)`、`client.agentEvents()`）遇到 401、403、404 不重连，`events.onError((e) => …)` 拿到错误。

## 只读 HTML、嵌入地址

```ts
const { html, version } = await client.content(pageId, 'html') // <div class="oad-content">…</div>，样式表是服务器的 /embed/content.css
import { embedUrl } from '@open-agent-artifacts/client'
iframe.src = embedUrl('https://docs.example.com', pageId, { theme: 'dark', lang: 'en', token: jwt }) // token 放在 # 后面
```

## 作品

作品是一组文件（一版一版发），服务器在沙箱里显示；页面用 `window.oaa` 拿共享状态、评论这些能力。

```ts
const ws = await client.defaultWorkspace()
const a = await client.createArtifact(ws, {
  title: '午饭投票',
  files: [{ path: 'index.html', content: '<!doctype html><h1>投票</h1>' }], // 二进制文件：{ path, content_base64 }
  capabilities: { state: { rules: { 'votes/': 'own' } }, user: {} },
})
// 小改：每段 old_text 要恰好出现一次
await client.editArtifact(a.id, { base_version: a.live_version, edits: [{ old_text: '投票', new_text: '去哪吃？' }] })
// 发新版本：base_version 要是最新版，不然 409 version_conflict
try {
  await client.publishArtifact(a.id, { base_version: 1, files: [{ path: 'app.js', content: '…' }] })
} catch (e) {
  if (isConflict(e)) console.log('最新是 v' + e.details.live_version)
}
// 共享状态：if_rev 0 = 必须还不存在；409 rev_conflict 时 e.details.current 是现在的那条
await client.setArtifactState(a.id, 'votes/alice', { value: { choice: '面' }, if_rev: 0 })
const votes = await client.artifactState(a.id, 'votes/') // [{ key, value, rev, … }]
// 从类型建（内置的清单、装的类型）：用类型的模板，或者给自己的文件（在类型的 content.root 下）
const list = await client.createArtifact(ws, { type: 'checklist', title: '上线清单' })
const html = await (await client.artifactFile(a.id, 'index.html')).text() // 文件、archive.zip、类型的文件拿到的是 Blob
```

别的作品接口：`artifacts(ws, { type, q, cursor, limit })` / `eachArtifact(ws)`、`artifact(id)`、`importArtifact(ws, zip 或 HTML, { title })`、
`artifactVersions`、`artifactVersion`、`restoreArtifactVersion`、`artifactFiles`、`artifactArchive`、`declareCapabilities`、`artifactTicket`、
`getArtifactState`（没有这个键是 null）、`deleteArtifactState`、`uploadArtifactAsset`、`artifactRows` / `eachArtifactRow`、`artifactRow`、
`insertArtifactRow`、`updateArtifactRow`、`replaceArtifactRow`、`deleteArtifactRow`；类型：`types`、`getType`、`typeFile`、`installType({ url } 或 zip)`、
`uninstallType`；修订建议：`suggestions`、`acceptSuggestion`、`rejectSuggestion`、`resolveSuggestions`；`exportPage(id, 'md' | 'html' | 'docx')`、
`importPage(ws, Markdown 或 Word, { filename })`。要在自己的页面里显示作品，用 `@open-agent-artifacts/elements` 的 `<oaa-artifact>`。

**在 CI 里把一个目录发布成作品**（`@open-agent-artifacts/client/node`）：

```ts
import { createClient, publishDir } from '@open-agent-artifacts/client/node'
const client = createClient() // OAA_BASE_URL、OAA_TOKEN（write 范围的 agent token）
const a = await publishDir(client, './dist', { title: '周报' }) // 新建
const next = await publishDir(client, './dist', { artifactId: a.id, baseVersion: a.live_version, label: process.env.GIT_SHA }) // 发新版本
```

- 跳过 `.` 开头的文件和目录（还有符号链接）；按扩展名分：`html`、`css`、`js`、`json`、`svg`、`md`……按 UTF-8 文本发，别的按 base64 发。
- 单个文件超过 `maxFileSize`（默认 100 MB，和服务器的 `OAA_MAX_UPLOAD_MB` 默认值一样）时，不发请求，抛 `FileTooLargeError { path, size, limit }`。
- 新建时可以给 `type`、`title`、`parentId`、`workspace`、`label`、`capabilities`。发新版本要给 `baseVersion`，`mode` 默认 `replace`（目录里没有的文件删掉）；
  中间有人发过新版本时，抛的 `ApiError`（409 `version_conflict`）里 `details.live_version` 是最新版本号。
- 返回发布后的作品（`live_version`、`version`）。

## 服务器端：`@open-agent-artifacts/client/node`

要密钥、要 `node:crypto` 的东西放在这个入口（浏览器里别引）。

```ts
import { createClient, signJwt, verifyWebhook } from '@open-agent-artifacts/client/node'

// baseUrl 默认 OAA_BASE_URL（再没有 http://127.0.0.1:8848），token 默认 OAA_TOKEN，不带 cookie
const admin = createClient({ baseUrl, headerSecret: process.env.OAA_HEADER_SECRET }) // OAA_AUTH=header 的服务器
// const admin = createClient({ baseUrl, jwtSecret: process.env.OAA_JWT_SECRET })   // OAA_AUTH=jwt 的服务器（HS256）

const u = admin.withUser('u-42', { name: '王小明', email: 'x@example.com' }) // 新的客户端，原来的不变
await u.pages(await u.defaultWorkspace())

// 给浏览器 / iframe 的 JWT（claims：sub、name、email、workspaces、iat、exp、iss、aud）
const jwt = signJwt(secret, 'u-42', { name: '王小明', workspaces: [{ id: ws, role: 'editor' }], ttl: 3600 })

// Agent 的 webhook：body 要原始正文（express.raw()、await req.text()……）
app.post('/oad-webhook', express.raw({ type: '*/*' }), (req, res) => {
  try {
    const note = verifyWebhook(process.env.OAA_WEBHOOK_SECRET!, req.headers, req.body) // AgentNotification
    queue.push(note)
    res.sendStatus(204)
  } catch (e) {
    res.status(400).send((e as Error).message) // WebhookVerificationError，e.kind 是 malformed / stale / signature
  }
})
```

- `withUser`：header 模式带 `X-OAD-Secret`、`X-OAD-User-Id`、`X-OAD-User-Name`（百分号编码）、`X-OAD-User-Email`；JWT 模式签一个，过期前 60 秒换新的。
  两个密钥都给或者都没给，抛 `OadConfigError`；header 模式不支持 `workspaces`。
- `verifyWebhook(secret, headers, body, { tolerance: 300, now })`：`headers` 是 Node 的 `req.headers` 或者 `Headers`，名字大小写不论。

## 测试

- `pnpm test`：单元测试；`test/conformance.test.ts` 是各语言共用的场景（`docs/sdk-contract.md` §14），
  有进程内服务器（`packages/server-node` 编好了）或者设了 `OAA_BINARY=target/debug/open-agent-artifacts` 就会跑，不然跳过要服务器的那几条。
