# 作品的能力

页面通过 `await oaa.use('名字')` 拿能力。能力要先声明（`publish_artifact` 的 `capabilities`，或 `declare_capabilities`），
没声明的、当前环境不提供的返回 `null`，页面要能处理。所有方法都返回 Promise；失败时抛 `OaaError`，`code` 是
`unavailable`、`not_granted`、`read_only`、`conflict`、`not_found`、`too_large`、`rate_limited`、`invalid`、`failed` 之一。

- `user`：打开页面的人（`me()`）和工作区成员（`members()`）。
- `state`：共享状态，键 → JSON，所有人看到同一份、实时同步；带修订号（rev），能做“没被别人改过才写”。默认只有对作品有编辑权限的人能写，
  按键的前缀声明谁能写（投票：`votes/` 是 `own`，每人只能改自己那一票）。agent 用 `artifact_state` 读写。
- `comments`：在页面里列出、发、回复、解决评论，评论可以带锚点数据（比如评论的是哪一行）。
- `assets`：上传文件（图片、附件），得到页面里能用的地址。
- `downloads`：让用户下载页面生成的文件（CSV、JSON、图片……）。
- `db`：作品自带的数据：一行一行的记录，记着每行是谁建的，按集合声明谁能读、谁能写；能查询。适合“每人交一份、只能改自己的”：
  报名表、问卷、工单、打分。agent 用 `artifact_db` 读写。
- `room`：正在看这个作品的人：在线列表、各自的 presence（光标、选中的东西）、实时广播消息。不存盘。
- `databases`：用看页面的人自己的权限读写工作区里的数据库（应用里的表格、看板），做看板、报表、录入表单。只能访问声明里列出的库。
- `agent`：页面把请求交给作品背后的 agent（比如“加一列电话”），agent 收到通知、处理、在请求里回复。
- `sample`：让服务器配置的模型写一段文字（摘要、草稿、分类……），可以流式拿到。
- `content`：页面读写作品自己的文件，每次保存生成一个新版本（作者是看页面的人）。类型作品用它读写内容文件
  （从类型建的作品自动带上）；自由作品也能声明，改自己的文件。

声明写成 `{"state": {}, "user": {}}`（也可以写 `["state", "user"]`）。`state`（写入规则）、`db`、`databases` 要带设置时只能用对象的写法（见各节）。
公开链接的访客只有 `user`（匿名访客）、只读的 `state`、只读的 `db`（只有 `read: "all"` 的集合）、`downloads`，
只读的 `databases`（只有声明了、又在同一个分享里的库），和只读的 `content`（`read()` 读最新版，`list()` 是空的，没有 `save`）。
公开链接里的页面也是活的：访客开着页面时，`state`、`db`、`databases` 的订阅和 `content.onVersion` 照样回调（`by` 都是 null）。
旧的服务器上公开链接里 `use('content')` 是 `null`：退回用 `fetch('content/…')`（相对路径）读，读到的是打开时的那一版。

## user

谁在看页面、工作区里有谁。

```js
const user = await oaa.use('user')
if (user) {
  const me = await user.me()          // { id, name, kind: 'user' | 'agent' | 'anonymous', avatar?, role? }
  const people = await user.members() // 工作区成员（公开链接里是空的）
  document.querySelector('#hello').textContent = `你好，${me.name}`
}
```

```ts
type Person = { id: string; name: string; kind: 'user' | 'agent' | 'anonymous'; avatar?: string | null; role?: string | null }
interface UserCap { me(): Promise<Person>; members(): Promise<Person[]> }
```

## state

共享状态：键 → 任意 JSON（单个值 ≤ 256 KB，一个作品合计 ≤ 32 MB、10000 个键）。键用 `/` 分层，方便按前缀取：
`votes/<用户 id>`、`rows/<编号>`。所有人的写入都会推给订阅了的页面（包括自己）。

**谁能写**：在声明里按键的前缀写规则。不写规则时只有对作品有编辑权限的人（工作区里 editor 起）能写，只读成员、公开链接的访客只能读。

```json
{ "state": { "write": "editors", "rules": { "votes/": "own", "chat/": "all" } } }
```

- 写一个键时用 `rules` 里对得上的**最长前缀**的规则（`""` 也可以当前缀，等于全部键）；没有对得上的用 `write`（不写是 `editors`）。
- `editors`：对作品有编辑权限的人才能写（新建、改、删）。
- `own`：能看作品的人都能**新建**这个键；已经有的键只有**建它的人**能改、删（有编辑权限的人也不行）。删掉以后谁都能重新建。
  键里带上自己的 id（`votes/<me.id>`），每人一条、互不覆盖。条目的 `created_by` 是建它的人。
- `all`：能看作品的人都能写任何键（谁都能改、删别人的，只适合真不在乎的数据）。
- 违反规则抛 `not_granted`（`message` 里说是哪条规则）。只读成员在没有 `own` / `all` 规则时 `state.readonly` 是 true。
- 规则只认 `editors`、`own`、`all`，前缀最长 200 个字符，最多 50 条。agent（`artifact_state`）不受规则限制。

```js
const state = await oaa.use('state')
if (state) {
  // 读
  const all = await state.list('todos/')            // 按 key 排序的 StateEntry[]
  const one = await state.get('settings')           // 没有是 null
  // 写（readonly：公开链接的访客抛 read_only；按规则写不了的人抛 not_granted）
  if (!state.readonly) await state.set('todos/' + Date.now(), { text: '买牛奶', done: false })
  // 乐观并发：只有没被别人改过才写；ifRev: 0 表示“必须还不存在”
  try {
    await state.set('counter', (one?.value ?? 0) + 1, { ifRev: one?.rev ?? 0 })
  } catch (e) {
    if (e instanceof oaa.OaaError && e.code === 'conflict') { /* e.current 是现在的值：重读再试 */ }
  }
  await state.delete('todos/123')
  // 订阅：别人和自己的写入、删除都会收到
  const stop = state.subscribe('todos/', ({ key, entry, by }) => { /* entry 为 null 表示删了 */ render() })
  // 投票（声明 state: { rules: { "votes/": "own" } } 和 user）：每人写自己的键，别人的票改不了
  const me = await (await oaa.use('user'))?.me()
  if (me) {
    try {
      await state.set('votes/' + me.id, 'A')
    } catch (e) {
      if (e instanceof oaa.OaaError && e.code === 'not_granted') { /* 规则不让写：提示“没有权限” */ }
    }
  }
}
```

```ts
interface StateEntry { key: string; value: unknown; rev: number; created_by: Person | null; updated_at: number; updated_by: Person | null }
interface StateCap {
  readonly readonly: boolean                        // 公开访客；或只读成员而声明里没有 own / all 规则
  get(key: string): Promise<StateEntry | null>
  set(key: string, value: unknown, opts?: { ifRev?: number }): Promise<StateEntry>
  delete(key: string, opts?: { ifRev?: number }): Promise<void>
  list(prefix?: string): Promise<StateEntry[]>
  subscribe(prefix: string, cb: (change: { key: string; entry: StateEntry | null; by: Person | null }) => void): () => void
}
```

agent 这边：`artifact_state(artifact_id, action: "list", prefix: "todos/")`、`action: "get" | "set" | "delete"`（`set` 给 `key`、`value`，可带 `if_rev`）。
agent 不受写入规则限制（只读权限的 agent 只能读）。

## comments

在页面里显示和发评论。`anchor` 是页面自己定的任意 JSON（≤ 4 KB），用来记评论的是什么（比如 `{ "row": "r12" }`）；
人在作品上发的新评论会通知作品最新版的作者 agent，你在通知里能看到锚点。

```js
const comments = await oaa.use('comments')
if (comments) {
  const threads = await comments.list()
  await comments.create({ body: '这一行的数字对吗？', anchor: { row: 'r12' } })
  await comments.reply(threads[0].id, '已改')
  await comments.resolve(threads[0].id, true)
  comments.subscribe(ts => renderBadges(ts.filter(t => !t.resolved)))
}
```

```ts
interface Thread { id: string; anchor: unknown | null; resolved: boolean; comments: { id: string; author: Person; body: string; created_at: number }[] }
interface CommentsCap {
  list(): Promise<Thread[]>
  create(input: { body: string; anchor?: unknown }): Promise<Thread>
  reply(threadId: string, body: string): Promise<Thread>
  resolve(threadId: string, resolved?: boolean): Promise<Thread>
  subscribe(cb: (threads: Thread[]) => void): () => void
}
```

## assets

上传文件（`<input type="file">` 选的、canvas 导出的……），得到页面里能直接用的地址。常和 `state` 一起用：把 `path` 存进状态，
别人打开页面时用它（`<img src="__oaa/files/…">`，相对作品根目录）。

```js
const assets = await oaa.use('assets')
input.onchange = async () => {
  const file = input.files[0]
  const up = await assets.upload(file, { name: file.name })  // { id, url, path, name, size, mime }
  img.src = up.url
  // 存 path，不存 url：url 带着当前访客的票据，别人打不开
  await state.set('photos/' + up.id, { path: up.path, name: up.name })
}
```

```ts
/** url 是带当前访客票据的绝对地址，只给这个页面用；要存下来给别人看的用 path（`__oaa/files/<id>/<name>`，相对作品根目录） */
interface Asset { id: string; url: string; path: string; name: string; size: number; mime: string }
interface AssetsCap { upload(file: Blob, opts?: { name?: string }): Promise<Asset> }
```

## downloads

沙箱里 `<a download>` 不可靠，下载文件用它（宿主在应用里触发下载，文件名会被清洗）。

```js
const downloads = await oaa.use('downloads')
const csv = rows.map(r => r.join(',')).join('\n')
await downloads.save(csv, '报名表.csv', 'text/csv')
// 也可以给 Blob：canvas.toBlob(b => downloads.save(b, 'chart.png'))
```

```ts
interface DownloadsCap { save(data: Blob | string, filename: string, mime?: string): Promise<void> }
```

## db

作品自带的数据：一行一行的记录（每行是一个 JSON 对象，≤ 64 KB），按集合分开，每行记着谁建的、谁最后改的。和 `state` 的区别：
`state` 是键值，只能按键的前缀管谁能写；`db` 的行有归属、有读写规则、能按字段查询。适合“每人交一份、只能改自己的”：报名表、问卷回收、工单、打分。

声明时列出每个集合和它的规则：

```json
{ "db": { "collections": {
    "signups":  { "read": "all", "write": "own" },
    "feedback": { "read": "own", "write": "own" },
    "config":   { "read": "all", "write": "editors" }
} } }
```

- `read`：`all`（能看作品的人都能读）、`own`（只能读自己建的；对作品有编辑权限的人能读全部，方便看问卷结果）、
  `editors`（对作品有编辑权限的人才能读）、`none`（只有 agent 能读）。
- `write`：`all`、`own`（谁都能新建，只能改、删自己建的）、`editors`、`none`。
- 集合名、行 id：1–64 个 `A–Z a–z 0–9 _ -`；`insert` 不给 id 就由服务器生成。没声明的集合、违反规则的读写都抛 `not_granted`。
- 限制：每个作品 50 个集合、10 万行、合计 64 MB，超了抛 `too_large`。
- 公开链接的访客能读 `read: "all"` 的集合，写一律 `read_only`。

```js
const db = await oaa.use('db')
if (db) {
  const signups = db.collection('signups')
  // 自己报过的那一行（where 是字段等值匹配；$by: 'me' 是自己建的）
  const { rows: [mine] } = await signups.list({ where: { $by: 'me' } })
  if (!mine) await signups.insert({ name: '张三', session: 'am' })
  else await signups.update(mine.id, { session: 'pm' })     // 浅合并；值为 null 的字段删掉
  // 全部，新的在前（order 前面加 - 是倒序）；cursor 不是 null 时还有下一页：list({ cursor })
  const { rows, cursor } = await signups.list({ order: '-created_at', limit: 100 })
  render(rows)                                               // Row: { id, data, rev, created_by, updated_at, … }
  // 订阅：谁建、改、删了一行（自己的也算；只收到看的人能读的行）
  signups.subscribe(({ id, row, by }) => { /* row 为 null 表示删了 */ refresh() })
  // 乐观并发：带 ifRev，没被别人改过才写
  const score = await db.collection('scores').get('team-a')
  try {
    await db.collection('scores').replace('team-a', { total: (score?.data.total ?? 0) + 1 }, { ifRev: score?.rev ?? 0 })
  } catch (e) {
    if (e instanceof oaa.OaaError && e.code === 'conflict') { /* e.current 是现在那一行（没有是 null）：重读再试 */ }
  }
}
```

```ts
interface Row { id: string; collection: string; data: Record<string, unknown>; rev: number; created_at: number; created_by: Person | null; updated_at: number; updated_by: Person | null }
interface Collection {
  list(q?: { where?: Record<string, unknown>; order?: string; limit?: number; cursor?: string }): Promise<{ rows: Row[]; cursor: string | null }>
  get(id: string): Promise<Row | null>
  insert(data: object, opts?: { id?: string }): Promise<Row>
  update(id: string, patch: object, opts?: { ifRev?: number }): Promise<Row>
  replace(id: string, data: object, opts?: { ifRev?: number }): Promise<Row>
  delete(id: string, opts?: { ifRev?: number }): Promise<void>
  subscribe(cb: (change: { id: string; row: Row | null; by: Person | null }) => void): () => void
}
interface DbCap { collection(name: string): Collection }
```

agent 这边：`artifact_db(artifact_id, action: "list", collection: "signups")`，还有 `get`、`insert`、`update`、`replace`、`delete`
（参数 `id`、`data`、`where`、`order`、`limit`、`cursor`、`if_rev`）。agent 不受 `read` / `write` 规则限制，可以先建好数据再声明。
行的变化也会出现在工作区事件流里（`artifact.db`）。

## room

正在看这个作品的人：谁在线、各自的 presence（光标位置、选中的格子、“正在输入”）、互相广播的消息。只在服务器内存里，不存盘；
同一个人开两个标签页是两个连接（`conn`）。声明写 `{ "room": {} }`。公开链接里没有。

```js
const room = await oaa.use('room')
if (room) {
  // peers：现在在房间里的连接（含自己），[{ conn, person, data }]；data 是各自的 presence（没设过是 null）
  const show = peers => renderAvatars(peers.filter(p => p.conn !== room.self.conn))
  show(room.peers())
  room.onPeers(show)                              // 有人进出、presence 变了、断线重连后
  // presence：自己的状态（JSON，≤ 4 KB），每次覆盖上一次的。光标这种高频的自己节流
  let last = 0
  document.addEventListener('pointermove', e => {
    if (Date.now() - last < 50) return
    last = Date.now()
    room.setPresence({ x: e.clientX, y: e.clientY })
  })
  // 广播：发给其他连接（JSON，≤ 16 KB，每人每秒最多 30 条，多的丢掉），自己收不到
  room.broadcast({ type: 'confetti' })
  room.onMessage(({ from, data }) => { if (data.type === 'confetti') party(from.person.name) })
}
```

```ts
interface RoomCap {
  readonly self: { conn: string; person: Person }
  peers(): { conn: string; person: Person; data: unknown }[]
  setPresence(data: unknown): void
  broadcast(data: unknown): void
  onPeers(cb: (peers: { conn: string; person: Person; data: unknown }[]) => void): () => void
  onMessage(cb: (msg: { from: { conn: string; person: Person }; data: unknown }) => void): () => void
}
```

- presence 和广播都不保存：后进来的人只看得到当时的 presence，看不到之前的广播。要留下来的东西用 `state` 或 `db`。
- `setPresence`、`broadcast` 不返回结果；太大、太频繁时只在控制台警告。断线后自动重连，重连后会重发自己的 presence、收到新的 peers。
- 应用顶栏也用同一个房间显示正在看的人。

## databases

用**看页面的人自己的权限**读写工作区里的数据库（应用里的表格、看板），做看板、报表、录入表单。声明要列出能打开的库
（库的页面 id），`write: true` 才能加行、改行：

```json
{ "databases": { "ids": ["<库的页面 id>"], "write": false } }
```

- 只能打开声明里列出的库；看的人自己没权限的库，`open()` 给 `null`。
- 公开链接里只读：`open()` 只打开声明了、又在同一个分享里的库（带子页面分享一个同时放着作品和库的页面；只分享作品，库不会跟着公开），
  别的给 `null`；`add`、`update` 抛 `read_only`。人、创建人、编辑人这几种列（和用到它们的公式、汇总）没有值，也不能按它们筛选、排序；
  关联到分享范围外的库的列没有值；`url` 是这一行的公开页面；`updated_at` 是 0。访客看得到的东西变了 `subscribe` 会回调
  （只改了不给看的列不回调），那里的 `seq` 是另数的。
- 声明时服务器检查**声明的人**（你）能读这些库（`write: true` 时要能写），而且库和作品在同一个工作区，否则 `invalid_capabilities`。
  注意页面可以把读到的东西写进 `state` 给别人看，所以只列需要的库。
- `DbRow.props` 按属性的 key 给，值是存的样子：select / status 是选项 id（用 `schema()` 里属性的 `options` 换成名字），
  日期是 `{ start, end? }`。公式、汇总这些算出来的值也在里面。`title` 是标题属性的值，`url` 是这一行在应用里的地址。
  属性的 `format`（`number`、`comma`、`percent`、`cny`、`usd`）、`precision`、`date_format` 是应用里怎么显示它；
  `query()` 还返回 `total`：符合条件的总行数。
- `query` 的筛选、排序和应用里的视图一样：`filter: { op: 'and', items: [{ prop, cond, value }] }`（`prop` 写 key 或名字，
  `cond` 是 `eq`、`neq`、`contains`、`gt`、`lt`、`empty`……，选项可以写名字），`sort: [{ prop, dir: 'desc' }]`；
  也可以直接用某个视图（`view: 视图 id`）。一次最多 500 行（默认 100），`cursor` 取下一页。
- `subscribe` 只告诉你“库变了”（谁改的都算），自己重新 `query`。

```js
const databases = await oaa.use('databases')
const tasks = databases && await databases.open('<库的页面 id>')
if (tasks) {
  const { props } = await tasks.schema()            // props: [{ key, name, type, options?, format? }]，views: [{ id, name, type }]
  const status = props.find(p => p.type === 'status')
  const load = async () => {
    const { rows } = await tasks.query({ filter: { op: 'and', items: [{ prop: status.key, cond: 'neq', value: '完成' }] }, limit: 500 })
    const columns = status.options.map(o => ({ name: o.name, cards: rows.filter(r => r.props[status.key] === o.id) }))
    renderBoard(columns)                            // DbRow: { id, title, props, url, updated_at }
  }
  await load()
  tasks.subscribe(load)                             // 库有变化：重新查
  // write: true 时：属性用名字或 key，选项可以写名字
  const row = await tasks.add({ 名称: '写周报', 状态: '进行中' })
  await tasks.update(row.id, { 状态: '完成' })
}
```

```ts
interface Database {
  readonly id: string
  readonly title: string
  schema(): Promise<{ props: { key: string; name: string; type: string; options?: unknown; format?: string; precision?: number; date_format?: string; prefix?: string }[]; views: { id: string; name: string; type: string }[] }>
  query(q?: { view?: string; filter?: unknown; sort?: unknown; limit?: number; cursor?: string }): Promise<{ rows: DbRow[]; cursor: string | null; total: number }>
  add(props: Record<string, unknown>): Promise<DbRow>
  update(rowId: string, props: Record<string, unknown>): Promise<DbRow>
  subscribe(cb: (change: { seq: number }) => void): () => void
}
interface DbRow { id: string; title: string; props: Record<string, unknown>; url: string; updated_at: number }
interface DatabasesCap { open(id: string): Promise<Database | null> }
```

## agent

页面把请求交给作品背后的 agent：用户在页面里点个按钮、写一句话（“把标题改成蓝色”“加一列电话”），agent 收到通知去做，
在请求里回复，做完标成已解决。声明写 `{ "agent": {} }`（交给最新版的作者，不是 agent 时交给作品的创建者），或
`{ "agent": { "name": "Claude" } }` 指定一个；找不到能接请求的 agent 时 `use('agent')` 是 `null`。公开链接里没有。

```js
const agent = await oaa.use('agent')
if (agent) {
  button.textContent = `让 ${agent.agent.name} 改`
  button.onclick = async () => {
    await agent.send(input.value, { data: { row: selected.id } })   // data：随请求一起给 agent 的 JSON
  }
  const render = async () => {
    for (const r of await agent.requests()) {        // 新的在前，最多 50 个
      show(r.message, r.status, r.replies.map(x => `${x.author.name}：${x.body}`))   // status: 'open' | 'done'
    }
  }
  await render()
  agent.subscribe(render)                           // 有回复、标成已解决时：重新取
}
```

```ts
interface AgentCap {
  readonly agent: Person
  send(message: string, opts?: { data?: unknown }): Promise<{ id: string }>
  requests(): Promise<{ id: string; message: string; status: 'open' | 'done'; replies: { author: Person; body: string; created_at: number }[] }[]>
  subscribe(cb: () => void): () => void
}
```

你（agent）这边：请求是作品上的一个评论串，作者是看页面的人，锚点是 `{ "kind": "request", "data": … }`。通知里有请求内容、
`data`、作品编号和最新版本号。做完在这个串里回复（必要时先用 `edit_artifact` / `publish_artifact` 发新版本），最后用
`comment(thread_id, resolve: true)` 标成已解决，页面里的 `status` 就变成 `done`。请求也会出现在评论栏里。

## sample

让服务器配置的模型写一段文字：摘要、草稿、分类、提取……按看页面的人算次数（每人每分钟 20 次，超了 `rate_limited`）。
声明写 `{ "sample": {} }`。服务器没配模型时、公开链接里 `use('sample')` 是 `null`。

```js
const llm = await oaa.use('sample')
if (llm) {
  // 一句话
  const title = await llm.sample(`给这段话起个标题：${text}`, { maxTokens: 50 })
  // 多轮、系统提示、图片（data: URL，合计 ≤ 4 MB）；onToken 流式拿到每一段
  out.textContent = ''
  const full = await llm.sample(
    { system: '你是简洁的助手', messages: [{ role: 'user', content: '总结这张图' }], images: [dataUrl] },
    { onToken: t => (out.textContent += t) },
  )
}
```

```ts
interface SampleInput { messages: { role: 'user' | 'assistant'; content: string }[]; system?: string; images?: string[] }
interface SampleCap {
  sample(prompt: string | SampleInput, opts?: { maxTokens?: number; onToken?: (text: string) => void }): Promise<string>
}
```

- 模型出错时抛 `failed`；太频繁抛 `rate_limited`；图片太大抛 `too_large`。
- 用的是哪个模型由服务器决定，页面选不了；别让页面依赖某个模型的特定行为。

## content

页面读写作品自己的文件。类型作品（看板、清单这种从类型建的作品）的页面是类型给的，作品只存内容文件，页面用 `content`
读内容、把人在页面上的改动存成新版本；自由作品也能声明 `{ "content": {} }`，让页面改自己的文件（包括 `index.html`）。
从类型建的作品自动带上类型声明的能力，不用再声明。

- 路径一律是作品里的完整路径，不带开头的 `/`：类型作品的文件都在类型的 `content.root` 下（比如 `content/board.json`），
  写到外面抛 `invalid`；自由作品没有这个限制。
- `read()` 不给路径：类型作品读主内容文件（类型的 `content.index`），自由作品读 `index.html`。读的是最新版（看旧版本时读那一版）。
- `save(files, { remove?, label? })` 在页面手里的那一版（`content.version`）上发一个新版本，没提到的文件保留，作者是看页面的人。
  有人先发了新版本时抛 `conflict`，`e.current` 是最新版本号：重新 `read()`、合并、再存。类型有 schema 时，主内容文件不符合抛 `invalid`。
- `editable`：看的人能不能保存（对作品有编辑权限，而且看的是最新版）。只读成员 `save` 抛 `not_granted`；公开链接里 `content` 只能读
  （`read()` 读最新版，`list()` 是空的），`onVersion` 照样回调。
- `onVersion(cb)`：作品有了新版本就回调（别人存的、agent 发的、这个页面自己存的都算），`by` 是谁发的。收到后重新 `read()`。
- 你（agent）改内容：`publish_artifact` / `edit_artifact` 带 `base_version` 改内容文件，打开着的页面会收到 `onVersion`。

```js
const content = await oaa.use('content')
let board = JSON.parse(content ? await content.read() : await (await fetch('content/board.json')).text())
render(board)
if (content) {
  content.onVersion(async ({ version, by }) => {
    if (version === content.version) return            // 自己刚存的，不用重读
    board = JSON.parse(await content.read())
    render(board)
  })
  addButton.hidden = !content.editable
  async function save(next) {
    try {
      await content.save([{ path: 'content/board.json', content: JSON.stringify(next, null, 2) }], { label: '加了一张卡片' })
      board = next
    } catch (e) {
      if (e instanceof oaa.OaaError && e.code === 'conflict') {
        board = JSON.parse(await content.read())           // 别人先存了：读最新的，重新合并后再存
        render(board)
      } else throw e
    }
  }
  const files = await content.list()                       // [{ path, size, mime }]，只有作品自己的文件
}
```

```ts
interface ContentFile { path: string; size: number; mime: string }
interface ContentCap {
  readonly version: number                                 // 页面手里内容的版本：正在看的那一版，之后是最近一次 read / save 的
  readonly editable: boolean                               // 有编辑权限，而且看的是最新版
  read(path?: string): Promise<string>                     // 默认 content.index（类型作品）或 index.html（自由作品）
  list(): Promise<ContentFile[]>
  save(files: { path: string; content: string }[], opts?: { remove?: string[]; label?: string }): Promise<{ version: number }>
  onVersion(cb: (v: { version: number; by: Person | null }) => void): () => void
}
```

## oaa.d.ts

```ts
interface Oaa {
  readonly version: '1'
  /** 连上宿主后 resolve。不在宿主里（比如直接打开内容地址）时 reject OaaError('unavailable')。 */
  ready: Promise<{ artifact: { id: string; title: string; version: number; live: boolean }; theme: 'light' | 'dark' }>
  use(name: 'user'): Promise<UserCap | null>
  use(name: 'state'): Promise<StateCap | null>
  use(name: 'comments'): Promise<CommentsCap | null>
  use(name: 'assets'): Promise<AssetsCap | null>
  use(name: 'downloads'): Promise<DownloadsCap | null>
  use(name: 'db'): Promise<DbCap | null>
  use(name: 'room'): Promise<RoomCap | null>
  use(name: 'databases'): Promise<DatabasesCap | null>
  use(name: 'agent'): Promise<AgentCap | null>
  use(name: 'sample'): Promise<SampleCap | null>
  use(name: 'content'): Promise<ContentCap | null>
  use(name: string): Promise<unknown | null>          // 没声明、不认识、当前环境不提供 → null
  on(event: 'theme', cb: (theme: 'light' | 'dark') => void): () => void
  readonly OaaError: { new (code: OaaError['code'], message?: string, current?: unknown): OaaError }
}
type Person = { id: string; name: string; kind: 'user' | 'agent' | 'anonymous'; avatar?: string | null; role?: string | null }
interface UserCap { me(): Promise<Person>; members(): Promise<Person[]> }
interface StateEntry { key: string; value: unknown; rev: number; created_by: Person | null; updated_at: number; updated_by: Person | null }
interface StateCap {
  /** 公开访客；或只读成员而声明里没有 own / all 规则（写入规则见 state 一节） */
  readonly readonly: boolean
  get(key: string): Promise<StateEntry | null>
  set(key: string, value: unknown, opts?: { ifRev?: number }): Promise<StateEntry>
  delete(key: string, opts?: { ifRev?: number }): Promise<void>
  list(prefix?: string): Promise<StateEntry[]>
  /** 订阅某个前缀（'' 是全部）的变化：别人（和自己）写入、删除都会收到。返回取消函数。 */
  subscribe(prefix: string, cb: (change: { key: string; entry: StateEntry | null; by: Person | null }) => void): () => void
}
interface Thread { id: string; anchor: unknown | null; resolved: boolean; comments: { id: string; author: Person; body: string; created_at: number }[] }
interface CommentsCap {
  list(): Promise<Thread[]>
  create(input: { body: string; anchor?: unknown }): Promise<Thread>
  reply(threadId: string, body: string): Promise<Thread>
  resolve(threadId: string, resolved?: boolean): Promise<Thread>
  subscribe(cb: (threads: Thread[]) => void): () => void
}
/** url 是带当前访客票据的绝对地址，只给这个页面用；要存下来给别人看的用 path（`__oaa/files/<id>/<name>`，相对作品根目录） */
interface Asset { id: string; url: string; path: string; name: string; size: number; mime: string }
interface AssetsCap { upload(file: Blob, opts?: { name?: string }): Promise<Asset> }
interface DownloadsCap { save(data: Blob | string, filename: string, mime?: string): Promise<void> }
interface Row { id: string; collection: string; data: Record<string, unknown>; rev: number; created_at: number; created_by: Person | null; updated_at: number; updated_by: Person | null }
interface Collection {
  /** where：字段 → 值的等值匹配，{ $by: 'me' } 是自己建的；order：字段名，前面加 - 倒序；limit ≤ 500 */
  list(q?: { where?: Record<string, unknown>; order?: string; limit?: number; cursor?: string }): Promise<{ rows: Row[]; cursor: string | null }>
  get(id: string): Promise<Row | null>
  insert(data: object, opts?: { id?: string }): Promise<Row>
  update(id: string, patch: object, opts?: { ifRev?: number }): Promise<Row>    // 浅合并，值为 null 删字段
  replace(id: string, data: object, opts?: { ifRev?: number }): Promise<Row>
  delete(id: string, opts?: { ifRev?: number }): Promise<void>
  subscribe(cb: (change: { id: string; row: Row | null; by: Person | null }) => void): () => void
}
interface DbCap { collection(name: string): Collection }
interface RoomCap {
  readonly self: { conn: string; person: Person }
  peers(): { conn: string; person: Person; data: unknown }[]
  setPresence(data: unknown): void                   // ≤ 4 KB
  broadcast(data: unknown): void                     // ≤ 16 KB，每秒最多 30 条
  onPeers(cb: (peers: { conn: string; person: Person; data: unknown }[]) => void): () => void
  onMessage(cb: (msg: { from: { conn: string; person: Person }; data: unknown }) => void): () => void
}
interface DbRow { id: string; title: string; props: Record<string, unknown>; url: string; updated_at: number }
interface Database {
  readonly id: string
  readonly title: string
  schema(): Promise<{ props: { key: string; name: string; type: string; options?: unknown; format?: string; precision?: number; date_format?: string; prefix?: string }[]; views: { id: string; name: string; type: string }[] }>
  query(q?: { view?: string; filter?: unknown; sort?: unknown; limit?: number; cursor?: string }): Promise<{ rows: DbRow[]; cursor: string | null; total: number }>
  add(props: Record<string, unknown>): Promise<DbRow>
  update(rowId: string, props: Record<string, unknown>): Promise<DbRow>
  subscribe(cb: (change: { seq: number }) => void): () => void
}
interface DatabasesCap { open(id: string): Promise<Database | null> }   // 没列出或看的人没权限 → null
interface AgentCap {
  readonly agent: Person
  send(message: string, opts?: { data?: unknown }): Promise<{ id: string }>
  requests(): Promise<{ id: string; message: string; status: 'open' | 'done'; replies: { author: Person; body: string; created_at: number }[] }[]>
  subscribe(cb: () => void): () => void
}
interface SampleCap {
  /** prompt：一句话，或 { messages: [{ role: 'user' | 'assistant', content }], system?, images?: data URL[] }；onToken：流式的每一段 */
  sample(prompt: string | SampleInput, opts?: { maxTokens?: number; onToken?: (text: string) => void }): Promise<string>
}
interface SampleInput { messages: { role: 'user' | 'assistant'; content: string }[]; system?: string; images?: string[] }
interface ContentFile { path: string; size: number; mime: string }
interface ContentCap {
  /** 页面手里内容的版本（save 在它上面存）；editable：有编辑权限、看的是最新版 */
  readonly version: number
  readonly editable: boolean
  /** 不给路径：类型的 content.index，自由作品是 index.html */
  read(path?: string): Promise<string>
  list(): Promise<ContentFile[]>
  /** 发新版本（patch）；有更新的版本时 conflict，current 是最新版本号 */
  save(files: { path: string; content: string }[], opts?: { remove?: string[]; label?: string }): Promise<{ version: number }>
  onVersion(cb: (v: { version: number; by: Person | null }) => void): () => void
}
interface OaaError extends Error {
  readonly name: 'OaaError'
  readonly code: 'unavailable' | 'not_granted' | 'read_only' | 'conflict' | 'not_found' | 'too_large' | 'rate_limited' | 'invalid' | 'failed'
  readonly current?: unknown
}
declare const oaa: Oaa
```
