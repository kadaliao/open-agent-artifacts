# M2 约定：数据与实时

在 M1（`docs/m1-contract.md`）上加。目标：页面能做真正的团队小工具。
新增五个能力：`db`、`room`、`databases`、`agent`、`sample`。页面里的用法、宿主桥、权限检查都沿用 M1 的机制：

- 能力要事先声明。
- 页面通过 `oaa.use()` 拿到能力对象。
- 宿主用看页面的人的身份调接口。
- 服务器对网页会话检查能力是否声明过，agent token 不受此限。

## 1. `db`：作品自带的数据

和 `state` 的区别：`state` 是任何人都能写的键值；`db` 是**一行一行的记录，有归属和规则，能查询**，适合报名表、问卷回收、
工单、打分这类“每个人交一份、只能改自己的”场景。

### 声明

```json
{ "db": { "collections": {
    "signups":  { "read": "all", "write": "own" },
    "feedback": { "read": "own", "write": "own" },
    "config":   { "read": "all", "write": "editors" }
} } }
```

- `read`：`all`（能看作品的人都能读）、`own`（只读自己建的；对作品有编辑权限的人能读全部，方便看问卷结果）、
  `editors`（对作品有编辑权限的人才能读）、`none`（只有 agent 能读）。
- `write`：`all`、`own`（只能新建，以及改、删自己建的）、`editors`、`none`。
- “对作品有编辑权限”指看的人在作品所在工作区的角色能写（`Role::can_write`，editor 起）。
- 没列出的集合，网页会话一律 403 `capability_not_declared`（和 M1 一样，`error.capability` 是 `db:<集合>`）；
  违反规则 403 `forbidden`。运行时把这两个都映射成 `not_granted`。
- 公开访客：`read: all` 的集合能读（`GET /s/{token}/_/db/{collection}?page=` 等，形状同下），都不能写（`read_only`）。
- 集合名：1–64 个字符，`[A-Za-z0-9_-]`；行 id 不给就由服务器生成（12 位），给的话同样的字符规则。
- 声明里 `collections` 必须是对象，规则值不认识就 400。

### 数据

```sql
CREATE TABLE artifact_rows (
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    collection TEXT NOT NULL,
    id TEXT NOT NULL,
    data TEXT NOT NULL,          -- JSON 对象，≤ 64 KB
    rev INTEGER NOT NULL,
    created_by TEXT, created_at INTEGER NOT NULL,
    updated_by TEXT, updated_at INTEGER NOT NULL,
    PRIMARY KEY (page_id, collection, id)
);
CREATE INDEX artifact_rows_order ON artifact_rows(page_id, collection, created_at);
```

限制：每个作品 50 个集合、10 万行、合计 64 MB（`OAD_DB_MAX_MB`）。

### 接口

| 方法 路径 | 说明 |
|---|---|
| `GET /artifacts/{id}/db/{collection}?where=&order=&limit=&cursor=` | `where` 是 JSON（字段 → 值，等值匹配，可多个，`{"$by": "me"}` 表示自己建的）；`order` 是字段名，前面加 `-` 倒序，`created_at` / `updated_at` 也行；`limit` ≤ 500 |
| `GET /artifacts/{id}/db/{collection}/{row}` | |
| `POST /artifacts/{id}/db/{collection}` | `{ data, id? }` → 201 Row |
| `PATCH /artifacts/{id}/db/{collection}/{row}` | `{ data, if_rev? }`，浅合并（值为 `null` 删字段）→ Row；409 `rev_conflict` |
| `PUT /artifacts/{id}/db/{collection}/{row}` | 整行替换 |
| `DELETE /artifacts/{id}/db/{collection}/{row}?if_rev=` | |

`Row = { id, collection, data, rev, created_at, created_by: Person, updated_at, updated_by: Person }`。SSE 事件 `artifact.db`：
`{ page_id, collection, id, rev, deleted?, by }`。按 `read` 规则过滤：`own` 集合的事件只发给行的主人和有编辑权限的人；
`editors` 集合只发给有编辑权限的人；`none` 集合只发给 agent。
`where` 是 URL 编码的 JSON。`rev_conflict` 的 `error.current` 是现在那一行（读不到时 null）。
超限：413 `too_large`（单行 64 KB、作品合计 `OAD_DB_MAX_MB`）、409 `limit_reached`（集合数、行数）。

### 页面 API

```ts
interface DbCap {
  collection(name: string): Collection
}
interface Collection {
  list(q?: { where?: Record<string, unknown>; order?: string; limit?: number; cursor?: string }): Promise<{ rows: Row[]; cursor: string | null }>
  get(id: string): Promise<Row | null>
  insert(data: object, opts?: { id?: string }): Promise<Row>
  update(id: string, patch: object, opts?: { ifRev?: number }): Promise<Row>
  replace(id: string, data: object, opts?: { ifRev?: number }): Promise<Row>
  delete(id: string, opts?: { ifRev?: number }): Promise<void>
  subscribe(cb: (change: { id: string; row: Row | null; by: Person | null }) => void): () => void
}
```

### MCP

`artifact_db`：`artifact_id`、`action: "list" | "get" | "insert" | "update" | "replace" | "delete"`、`collection`、`id?`、
`data?`、`where?`、`order?`、`limit?`、`cursor?`、`if_rev?`。agent 不受 `read` / `write` 规则限制（`read` 范围的 agent 只能读）。

## 2. `room`：正在看的人

不存盘，只在服务器内存里。

- WebSocket `GET /api/v1/artifacts/{id}/room`（会话或 token 认证），由宿主打开、转给页面；公开访客不提供。
  握手照现有的 `guard`（Origin 必须是允许的源，`Origin: null` 拒绝）；网页会话要求作品声明了 `room`。
- 一个房间对应一个作品（不分版本），最多 100 个连接，满了握手后发 `{ t: "error", code: "room_full" }` 再关。
- 消息（JSON）：
  - 客户端发：`{ t: "presence", data }`（≤ 4 KB，覆盖自己的）、`{ t: "broadcast", data }`（≤ 16 KB，每人每秒最多 30 条）。
  - 服务器发：`{ t: "peers", peers: [{ conn, person, data }] }`（进出房间和 presence 变化时发全量）、
    `{ t: "broadcast", from: { conn, person }, data }`。
- 页面 API：

```ts
interface RoomCap {
  readonly self: { conn: string; person: Person }
  peers(): { conn: string; person: Person; data: unknown }[]
  setPresence(data: unknown): void
  broadcast(data: unknown): void
  onPeers(cb: (peers: ReturnType<RoomCap['peers']>) => void): () => void
  onMessage(cb: (msg: { from: { conn: string; person: Person }; data: unknown }) => void): () => void
}
```

同一个人开多个标签页是多个 `conn`。宿主断线自动重连（退避），重连后页面收到新的 `peers`。
超过频率的 `broadcast` 直接丢掉，回 `{ t: "error", code: "rate_limited" }`；消息太大回 `too_large`。

## 3. `databases`：工作区的数据库（我们独有）

页面用**看的人自己的权限**读写工作区里的 Notion 式数据库，做看板、报表、录入表单。

- 声明要列出数据库：`{ "databases": { "ids": ["<库的 page_id>"], "write": false } }`。只能访问列出的库。
  `write: true` 时，能写的人才能写；公开访客一律不提供。
- **防越权**：声明（发布或 `declare_capabilities`）时服务器检查声明的人能读这些库（`write: true` 时要能写），
  而且库和作品在同一个工作区，否则 400 `invalid_capabilities`。这样页面能拿到的数据不会超过作者自己能看的范围
  （页面可以把读到的东西写进 `state` 给别人看）。
- 页面 API：

```ts
interface DatabasesCap {
  open(id: string): Promise<Database | null>        // 没列出或看的人没权限 → null
}
interface Database {
  readonly id: string; readonly title: string
  schema(): Promise<{ props: { key: string; name: string; type: string; options?: unknown }[]; views: { id: string; name: string; type: string }[] }>
  query(q?: { view?: string; filter?: unknown; sort?: unknown; limit?: number; cursor?: string }): Promise<{ rows: DbRow[]; cursor: string | null }>
  add(props: Record<string, unknown>): Promise<DbRow>           // 用属性名或 key
  update(rowId: string, props: Record<string, unknown>): Promise<DbRow>
  subscribe(cb: (change: { seq: number }) => void): () => void   // 库有变化（来自现有的 db.changed 事件），页面自己重新查
}
type DbRow = { id: string; title: string; props: Record<string, unknown>; url: string; updated_at: number }
```

- 宿主用现有的 `/databases/{id}/…` 接口实现，过滤和排序的格式与现有 `POST /databases/{id}/query` 相同，
  变化来自工作区事件流里现有的 `db.changed { db_id, seq }`。服务器这边除了声明时的检查，不需要新接口。

## 4. `agent`：页面把请求交给 agent

- 声明：`{ "agent": {} }` 或 `{ "agent": { "name": "Claude" } }`。不指定时，交给最新版的作者（必须是 agent），
  否则交给作品的创建者（是 agent 时）；都不是 agent 时 `use('agent')` 返回 `null`。
- 实现复用评论：一次请求就是作品上的一个评论串，用现有的 `POST /pages/{id}/comments`，
  `anchor: { data: { "kind": "request", "data": … } }`，作者是看页面的人。服务器认出 `kind: "request"`：网页会话要求作品声明了
  `agent`（否则 403 `capability_not_declared`）；通知只发给目标 agent（不再按评论的规则发给别人）；找不到目标 agent 时 409 `no_agent`。
  agent 在这个串里回复，做完用现有的 `comment` 工具带 `resolve: true` 标成已解决（不新增工具）。
- `requests()`：宿主用 `GET /pages/{id}/comments`，取锚点 `kind` 是 `request` 的串，新的在前，最多 50 个；`status` 由串是否已解决得出。
- `ArtifactView` 多一个 `agent: Person | null`（按上面的规则算出的目标 agent），宿主据此决定 `use('agent')` 是不是 `null`。
- 页面 API：

```ts
interface AgentCap {
  readonly agent: Person
  send(message: string, opts?: { data?: unknown }): Promise<{ id: string }>
  requests(): Promise<{ id: string; message: string; status: 'open' | 'done'; replies: { author: Person; body: string; created_at: number }[] }[]>
  subscribe(cb: () => void): () => void
}
```

- 通知的 prompt 写明这是页面发来的请求、请求内容和 `data`、作品编号和最新版本号，以及做完后怎么做：在串里回复，必要时发新版本，
  最后用 `comment(thread_id, resolve: true)` 标成已解决。通知正文的 `anchor` 就是 `{ kind: "request", data }`。
- 作品的其他变化（状态、`db` 行）不进通知（太频繁），agent 用工作区事件流订阅 `artifact.state` / `artifact.db`。

## 5. `sample`：让模型写一段

- 服务器配置 OpenAI 兼容接口：`OAD_LLM_BASE_URL`、`OAD_LLM_API_KEY`、`OAD_LLM_MODEL`，可选 `OAD_LLM_MAX_TOKENS`（默认 1024）。
  没配置时 `use('sample')` 返回 `null`。
- `POST /api/v1/artifacts/{id}/sample`：`{ prompt? , messages?, system?, max_tokens?, images? }` → `{ text }`；`stream: true` 时用 SSE 逐段返回：
  `event: delta` / `data: {"text":"…"}`，结束 `event: done` / `data: {"text":"全文"}`，出错 `event: error` / `data: {"code","message"}`。
  `messages` 是 `[{ role: "user" | "assistant", content: string }]`；`images` 是 data URL，合计 ≤ 4 MB。上游调 `{base}/chat/completions`。
  每个用户每分钟 20 次（`OAD_LLM_RATE`），超了 429 `rate_limited`；没配置 503 `not_configured`；上游出错 502 `upstream_error`
  （`message` 里不带 key、不带上游的原始响应）。网页会话要求声明了 `sample`。公开访客不提供。
- `ArtifactView` 多一个 `features: { sample: boolean }`（服务器配了模型就是 true），宿主据此决定 `use('sample')` 是不是 `null`。
- `OAD_LLM_API_KEY` 不进日志、不进任何响应。
- 页面 API：`sample(prompt: string | { messages, system?, images? }, opts?: { maxTokens?: number; onToken?: (t: string) => void }): Promise<string>`。
- 测试用本地假的 OpenAI 兼容服务，不调真实模型。

## 6. 宿主（`packages/artifact-runtime` 的 host）

沿用 M1 的分工：页面 ↔ 宿主走 MessageChannel，宿主通过 `HostAdapter` 调接口，事件由应用从自己的事件流推给宿主。

- `HostAdapter` 新增的方法都是可选的，没有就对应能力拿不到（`use()` 返回 `null`）：
  `dbList / dbGet / dbInsert / dbUpdate / dbReplace / dbDelete`、`room?(): RoomConnection`（宿主只在作品声明了 `room` 时调）、
  `dbOpen / dbSchema / dbQuery / dbAdd / dbRowUpdate`（工作区数据库）、`agentSend / agentRequests`、`sample`。
- `createHttpAdapter` 全部实现；`room` 用 WebSocket 连 `/api/v1/artifacts/{id}/room`（地址从 `baseUrl` 算，http→ws），断线按 1、2、4…30 秒退避重连。
  `createShareAdapter` 只实现 `read: all` 的 `db` 读取（`/s/{token}/_/db/...`）。
- `HostInfo` 多 `agent: Person | null`、`features: { sample: boolean }`、`databases: { ids: string[]; write: boolean } | null`、
  `db: Record<string, { read, write }> | null`（都来自 `ArtifactView` 和声明）。
- `ArtifactHost` 新增：`pushDb(change)`（应用收到 `artifact.db` 时调，变化来自事件里的行号，宿主按需 `dbGet`）、
  `pushDatabase(dbId, seq)`（收到 `db.changed` 时调）、`onPeers(cb)`（应用顶栏显示正在看的人，和页面共用一个房间连接）。
  导出 `dbChangeFromEvent(e)`，和 `stateChangeFromEvent` 同一个风格。
- 页面里的 `oaa.d.ts` 加 `DbCap`、`Collection`、`Row`、`RoomCap`、`DatabasesCap`、`Database`、`DbRow`、`AgentCap`、`SampleCap`；
  MCP 的能力说明（`crates/oad-mcp/src/guide/capabilities.*.md`）同步写上，`test/guide-sync.test.ts` 会检查两边一致。

## 7. 网页

- 作品顶栏显示正在看的人（来自 `room`，作品声明了 `room` 时）。
- 作品的“请求”出现在评论栏里，带“来自页面”的标记。
- 能力声明在“更多 → 能力”里可以看（只读列表，说明每个能力能做什么）。

## 8. 验收

1. **报名表**：`db` 集合 `write: own`。三个用户各报一行，只能改自己的；agent 用 `artifact_db list` 读到三行。
2. **看板**：页面声明 `databases`，读工作区的“任务库”按状态分组显示。网页里改一张卡片的状态，页面 1 秒内跟着变。
   没有该库权限的人打开时，页面拿到 `null`。
3. **多人小页面**：`room` 显示在线的人和光标。两个浏览器互相看到对方的光标移动（延迟 < 200ms，本机）。
4. **叫 agent**：页面按钮 `agent.send("把标题改成蓝色")`，agent 收到通知，用 `edit_artifact` 发新版本并回复、标成已解决。
   页面的 `requests()` 看到状态变成 `done`，网页顶部出现“有新版本”。
5. **sample**：配置指向假的模型服务，页面拿到文本和流式片段；没配置时 `use('sample')` 为 `null`。
6. 运行时 gzip 仍 ≤ 8 KB；SQLite 和 Postgres 都通过。

## 9. 实现时的调整

服务器、运行时、网页三路实现时对上面约定的补充和改动（以这里为准）：

- **room**
  - 握手成功后服务器先发 `{ t: "welcome", conn, person }`，再发第一份 `peers`。
  - `peers` 里包括自己（页面用 `room.self.conn` 区分）；`broadcast` 不发回给发送者。
  - 出错在升级成 WebSocket 之后发 `{ t: "error", code, message }`，`code` 有 `bad_request`、`too_large`、`rate_limited`、`room_full`、
    `capability_not_declared`、`not_found`。
  - 限流按“每人每房间每秒 30 条”算，同一个人的多个标签页共用额度。peers 合并发送，最快 50ms 一次；单条消息最大 64 KB；
    发送队列满了踢掉慢连接。只读权限的 agent 进不了房间。
  - 运行时：`use('room')` 等到第一份 peers（最多 3 秒）再返回；页面重新加载或离开时宿主把它的 presence 清成 `null`；
    presence 超 4 KB、broadcast 超 16 KB 在宿主就挡下。
- **db**
  - 集合规则没写时默认 `read: all`、`write: editors`。`write: own` 下有编辑权限的人也不能改别人的行。
  - 新建时 `id` 已存在：409 `row_exists`，`error.current` 是现有那一行。
  - `PUT` 行不存在就新建；删除不存在的行也算成功。
  - 列表响应 `{ rows, cursor }`，`cursor` 是不透明字符串；`limit` 限制在 1–500；按普通字段排序在内存里做。
  - 同一集合里新行的 `created_at` 严格递增（同一毫秒的加 1ms），排序和翻页稳定。
  - `artifact.db` 事件里行不超过 8 KB 时带整行。
  - `Row.created_by` / `updated_by` 是 `Person | null`；公开链接一律 `null`，访客用 `$by: "me"` 得到空列表。
  - 公开链接：读规则不是 `all` 的集合 403 `forbidden`；分享页给页面的能力里多了 `db`。
- **databases**
  - `invalid_capabilities` 只用于库不存在、不是数据库、不在作品的工作区、声明的人没有读写权限，`error.id` 指出是哪个库；
    声明格式错仍然是 `bad_request`。一次最多 50 个库。建作品、发新版本、改声明三处都检查。
  - `DbRow.props` 按属性 key 给存的值（选项类给选项 id），算出来的值（公式、汇总）也合并进去；`cursor` 是 offset；
    `limit` 默认 100、最多 500。页面的 `sort` 转成服务器的 `sorts`，排序项是 `{ prop, dir }`。
  - `add` / `update` 写完再取回那一行（现有接口只回 id 和 seq），取回的行里没有算出来的值。
- **agent**
  - 目标 agent：声明里写了 `name` 按名字找（先精确，再不分大小写），找不到就是没有；没写就用发布最新版的 agent，
    最新版是人发的就用建作品的 agent。只认同一工作区里、状态正常、有写权限的 agent；找不到 409 `no_agent`。
  - 通知的 `type` 仍是 `comment`，靠 `anchor.kind === "request"` 区分。请求里 @ 到的人和别的 agent 都不通知。
  - 运行时：没给 `data` 时发 `null`；`message` 是串的第一条评论，回复是其余没删的评论；`comments.list()` 里也有请求串。
- **sample**
  - `OAD_LLM_API_KEY` 可以不设（本机不要 key 的模型服务）；连上游走系统代理；开始流式之前的错误按普通 JSON 错误返回。
  - 请求文本最多 256 KB、`messages` 最多 100 条；图片必须是 data URL，挂在最后一条用户消息上。`OAD_LLM_RATE` 最小按 1 算。
  - 页面里 `use('sample')` 拿到的是带 `.sample(prompt, opts)` 方法的对象。
- **错误码到运行时**：`limit_reached` → `too_large`，`no_agent` → `not_found`，`not_configured` / `room_full` → `unavailable`，
  `upstream_error` → `failed`，`invalid_capabilities` → `invalid`，`row_exists` → `conflict`。
- **宿主接口**：`HostInfo` 的新字段都是可选的；导出 `capabilityInfo(声明)` 算出 `{ capabilities, db, databases }`；
  `HttpAdapterOptions` 多了 `WebSocket`、`token()`（跨域嵌入时房间连接带 `?token=`）、`appUrl`。
- **网页**：评论栏组件加了可选的 `threadTag`（“来自页面”标记）；顶栏的人：自己不显示（人数里算上），同一个人只算一次，
  换版本时保留上一次的名单最多 5 秒，别人重连时走掉的人多留 1.5 秒。
- **SDK**：db、room、sample 的接口在 `sdks/operations.json` 的 `skip` 里（M5 再进 SDK）。
- **已知的空缺**：事件流断线重连后，db 行和数据库的变化不会补推，页面要自己重新查。
