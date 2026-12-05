# 作品的能力

页面通过 `await oaa.use('名字')` 拿能力。能力要先声明（`publish_artifact` 的 `capabilities`，或 `declare_capabilities`），
没声明的、当前环境不提供的返回 `null`，页面要能处理。所有方法都返回 Promise；失败时抛 `OaaError`，`code` 是
`unavailable`、`not_granted`、`read_only`、`conflict`、`not_found`、`too_large`、`rate_limited`、`invalid`、`failed` 之一。

- `user`：打开页面的人（`me()`）和工作区成员（`members()`）。
- `state`：共享状态，键 → JSON，所有人看到同一份、实时同步；带修订号（rev），能做“没被别人改过才写”。agent 用 `artifact_state` 读写。
- `comments`：在页面里列出、发、回复、解决评论，评论可以带锚点数据（比如评论的是哪一行）。
- `assets`：上传文件（图片、附件），得到页面里能用的地址。
- `downloads`：让用户下载页面生成的文件（CSV、JSON、图片……）。
- `db`：（待补）作品自带的数据，一行一行的记录，有归属和读写规则。agent 用 `artifact_db` 读写。
- `room`：（待补）正在看页面的人（presence）和互相发消息（broadcast）。
- `databases`：（待补）用看的人自己的权限读写工作区里的数据库。
- `agent`：（待补）页面把请求交给 agent。
- `sample`：（待补）让服务器配置的模型写一段。

声明写成 `{"state": {}, "user": {}}`（也可以写 `["state", "user"]`）。公开链接的访客只有 `user`（匿名访客）和只读的 `state`。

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

```js
const state = await oaa.use('state')
if (state) {
  // 读
  const all = await state.list('todos/')            // 按 key 排序的 StateEntry[]
  const one = await state.get('settings')           // 没有是 null
  // 写（readonly 时会抛 read_only：公开链接的访客）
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
}
```

```ts
interface StateEntry { key: string; value: unknown; rev: number; updated_at: number; updated_by: Person | null }
interface StateCap {
  readonly readonly: boolean
  get(key: string): Promise<StateEntry | null>
  set(key: string, value: unknown, opts?: { ifRev?: number }): Promise<StateEntry>
  delete(key: string, opts?: { ifRev?: number }): Promise<void>
  list(prefix?: string): Promise<StateEntry[]>
  subscribe(prefix: string, cb: (change: { key: string; entry: StateEntry | null; by: Person | null }) => void): () => void
}
```

agent 这边：`artifact_state(artifact_id, action: "list", prefix: "todos/")`、`action: "get" | "set" | "delete"`（`set` 给 `key`、`value`，可带 `if_rev`）。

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

（待补）

```js
const db = await oaa.use('db')
```

```ts
// 见 docs/m2-contract.md §1
```

## room

（待补）

```js
const room = await oaa.use('room')
```

```ts
// 见 docs/m2-contract.md §2
```

## databases

（待补）

```js
const databases = await oaa.use('databases')
```

```ts
// 见 docs/m2-contract.md §3
```

## agent

（待补）

```js
const agent = await oaa.use('agent')
```

```ts
// 见 docs/m2-contract.md §4
```

## sample

（待补）

```js
const sample = await oaa.use('sample')
```

```ts
// 见 docs/m2-contract.md §5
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
  use(name: string): Promise<unknown | null>          // 没声明、不认识、当前环境不提供 → null
  on(event: 'theme', cb: (theme: 'light' | 'dark') => void): () => void
  readonly OaaError: { new (code: OaaError['code'], message?: string, current?: unknown): OaaError }
}
type Person = { id: string; name: string; kind: 'user' | 'agent' | 'anonymous'; avatar?: string | null; role?: string | null }
interface UserCap { me(): Promise<Person>; members(): Promise<Person[]> }
interface StateEntry { key: string; value: unknown; rev: number; updated_at: number; updated_by: Person | null }
interface StateCap {
  readonly readonly: boolean                          // 公开访客为 true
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
interface OaaError extends Error {
  readonly name: 'OaaError'
  readonly code: 'unavailable' | 'not_granted' | 'read_only' | 'conflict' | 'not_found' | 'too_large' | 'rate_limited' | 'invalid' | 'failed'
  readonly current?: unknown
}
declare const oaa: Oaa
```
