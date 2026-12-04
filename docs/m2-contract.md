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

- `read`：`all`（能看作品的人都能读）、`own`（只读自己建的）、`editors`（editor 起才能读）、`none`（只有 agent 能读）。
- `write`：`all`、`own`（只能新建，以及改、删自己建的）、`editors`、`none`。
- 没列出的集合，网页会话一律拒绝（`not_granted`）。
- 公开访客：`read: all` 的能读，都不能写。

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
`{ page_id, collection, id, rev, deleted?, by }`。按 `read` 规则过滤：`own` 集合的事件只发给行的主人和 editor 起的人。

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

## 3. `databases`：工作区的数据库（我们独有）

页面用**看的人自己的权限**读写工作区里的 Notion 式数据库，做看板、报表、录入表单。

- 声明要列出数据库：`{ "databases": { "ids": ["<库的 page_id>"], "write": false } }`。只能访问列出的库。
  `write: true` 时，能写的人才能写；公开访客一律不提供。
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
  subscribe(cb: (change: { rowId: string; row: DbRow | null }) => void): () => void
}
type DbRow = { id: string; title: string; props: Record<string, unknown>; url: string; updated_at: number }
```

- 宿主用现有的 `/databases/{id}/…` 接口实现，过滤和排序的格式与现有 `POST /databases/{id}/query` 相同，变化来自现有事件。

## 4. `agent`：页面把请求交给 agent

- 声明：`{ "agent": {} }` 或 `{ "agent": { "name": "Claude" } }`。不指定时，交给最新版的作者（必须是 agent），
  否则交给作品的创建者（是 agent 时）；都不是 agent 时 `use('agent')` 返回 `null`。
- 实现复用评论：一次请求就是作品上的一个评论串，`anchor_data = { "kind": "request", "data": … }`，作者是看页面的人，
  通知只发给目标 agent。agent 在这个串里回复，做完就把它标成已解决。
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
  最后用 `resolve_comment` 标成已解决。现有 MCP 工具里如果没有解决评论串的工具，新增 `resolve_comment(thread_id)`。

## 5. `sample`：让模型写一段

- 服务器配置 OpenAI 兼容接口：`OAD_LLM_BASE_URL`、`OAD_LLM_API_KEY`、`OAD_LLM_MODEL`，可选 `OAD_LLM_MAX_TOKENS`（默认 1024）。
  没配置时 `use('sample')` 返回 `null`。
- `POST /api/v1/artifacts/{id}/sample`：`{ prompt? , messages?, system?, max_tokens?, images? }` → `{ text }`；`stream: true` 时用 SSE 逐段返回。
  每个用户每分钟 20 次（`OAD_LLM_RATE`）。公开访客不提供。
- 页面 API：`sample(prompt: string | { messages, system?, images? }, opts?: { maxTokens?: number; onToken?: (t: string) => void }): Promise<string>`。
- 测试用本地假的 OpenAI 兼容服务，不调真实模型。

## 6. 网页

- 作品顶栏显示正在看的人（来自 `room`，作品声明了 `room` 时）。
- 作品的“请求”出现在评论栏里，带“来自页面”的标记。
- 能力声明在“更多 → 能力”里可以看（只读列表，说明每个能力能做什么）。

## 7. 验收

1. **报名表**：`db` 集合 `write: own`。三个用户各报一行，只能改自己的；agent 用 `artifact_db list` 读到三行。
2. **看板**：页面声明 `databases`，读工作区的“任务库”按状态分组显示。网页里改一张卡片的状态，页面 1 秒内跟着变。
   没有该库权限的人打开时，页面拿到 `null`。
3. **多人小页面**：`room` 显示在线的人和光标。两个浏览器互相看到对方的光标移动（延迟 < 200ms，本机）。
4. **叫 agent**：页面按钮 `agent.send("把标题改成蓝色")`，agent 收到通知，用 `edit_artifact` 发新版本并回复、标成已解决。
   页面的 `requests()` 看到状态变成 `done`，网页顶部出现“有新版本”。
5. **sample**：配置指向假的模型服务，页面拿到文本和流式片段；没配置时 `use('sample')` 为 `null`。
6. 运行时 gzip 仍 ≤ 8 KB；SQLite 和 Postgres 都通过。
