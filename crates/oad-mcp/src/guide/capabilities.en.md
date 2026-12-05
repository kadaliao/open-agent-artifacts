# Artifact capabilities

A page gets a capability with `await oaa.use('name')`. Capabilities must be declared first (`capabilities` of
`publish_artifact`, or `declare_capabilities`); undeclared ones, and ones the current environment doesn't provide,
return `null`, and the page must cope with that. Every method returns a Promise; failures throw an `OaaError` whose `code`
is one of `unavailable`, `not_granted`, `read_only`, `conflict`, `not_found`, `too_large`, `rate_limited`, `invalid`, `failed`.

- `user`: who is viewing the page (`me()`) and the workspace members (`members()`).
- `state`: shared state, key → JSON; everyone sees the same data, synced live; with revisions (rev) for "write only if
  nobody changed it". Agents read and write it with `artifact_state`.
- `comments`: list, post, reply to and resolve comments from inside the page; comments can carry anchor data (e.g. which row).
- `assets`: upload files (images, attachments) and get URLs usable in the page.
- `downloads`: let the user download files the page generates (CSV, JSON, images…).
- `db`: (TBD) the artifact's own data: rows with owners and read/write rules. Agents use `artifact_db`.
- `room`: (TBD) who is viewing the page (presence) and messages between them (broadcast).
- `databases`: (TBD) read and write the workspace's databases with the viewer's own permissions.
- `agent`: (TBD) the page hands requests to an agent.
- `sample`: (TBD) have the server's configured model write some text.

Declare as `{"state": {}, "user": {}}` (or `["state", "user"]`). Visitors of a public link only get `user` (an anonymous
visitor) and read-only `state`.

## user

Who is viewing the page and who is in the workspace.

```js
const user = await oaa.use('user')
if (user) {
  const me = await user.me()          // { id, name, kind: 'user' | 'agent' | 'anonymous', avatar?, role? }
  const people = await user.members() // workspace members (empty on public links)
  document.querySelector('#hello').textContent = `Hello, ${me.name}`
}
```

```ts
type Person = { id: string; name: string; kind: 'user' | 'agent' | 'anonymous'; avatar?: string | null; role?: string | null }
interface UserCap { me(): Promise<Person>; members(): Promise<Person[]> }
```

## state

Shared state: key → any JSON (≤ 256 KB per value; ≤ 32 MB and 10000 keys per artifact). Use `/` in keys to build
prefixes you can list: `votes/<user id>`, `rows/<id>`. Everyone's writes are pushed to subscribed pages (your own too).

```js
const state = await oaa.use('state')
if (state) {
  // Read
  const all = await state.list('todos/')            // StateEntry[] sorted by key
  const one = await state.get('settings')           // null if missing
  // Write (throws read_only when state.readonly: visitors of a public link)
  if (!state.readonly) await state.set('todos/' + Date.now(), { text: 'Buy milk', done: false })
  // Optimistic concurrency: write only if nobody changed it; ifRev: 0 means "must not exist yet"
  try {
    await state.set('counter', (one?.value ?? 0) + 1, { ifRev: one?.rev ?? 0 })
  } catch (e) {
    if (e instanceof oaa.OaaError && e.code === 'conflict') { /* e.current is the current entry: re-read and retry */ }
  }
  await state.delete('todos/123')
  // Subscribe: writes and deletes by anyone (including you)
  const stop = state.subscribe('todos/', ({ key, entry, by }) => { /* entry null = deleted */ render() })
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

From the agent side: `artifact_state(artifact_id, action: "list", prefix: "todos/")`, `action: "get" | "set" | "delete"`
(`set` takes `key` and `value`, optionally `if_rev`).

## comments

Show and post comments inside the page. `anchor` is any JSON the page defines (≤ 4 KB) to record what the comment is
about (e.g. `{ "row": "r12" }`). A new comment by a person on the artifact notifies the agent who published the latest
version, and you see the anchor in the notification.

```js
const comments = await oaa.use('comments')
if (comments) {
  const threads = await comments.list()
  await comments.create({ body: 'Is this number right?', anchor: { row: 'r12' } })
  await comments.reply(threads[0].id, 'Fixed')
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

Upload files (picked with `<input type="file">`, exported from a canvas…) and get a URL the page can use directly.
Often combined with `state`: store `path` in state and use it when others open the page (`<img src="__oaa/files/…">`,
relative to the artifact root).

```js
const assets = await oaa.use('assets')
input.onchange = async () => {
  const file = input.files[0]
  const up = await assets.upload(file, { name: file.name })  // { id, url, path, name, size, mime }
  img.src = up.url
  // Store path, not url: url carries the current viewer's ticket and won't open for others
  await state.set('photos/' + up.id, { path: up.path, name: up.name })
}
```

```ts
/** url is absolute and carries the current viewer's ticket, for this page only; store path (`__oaa/files/<id>/<name>`, relative to the artifact root) for others */
interface Asset { id: string; url: string; path: string; name: string; size: number; mime: string }
interface AssetsCap { upload(file: Blob, opts?: { name?: string }): Promise<Asset> }
```

## downloads

`<a download>` isn't reliable in the sandbox; use this to download files (the host triggers the download in the app and
sanitizes the file name).

```js
const downloads = await oaa.use('downloads')
const csv = rows.map(r => r.join(',')).join('\n')
await downloads.save(csv, 'signups.csv', 'text/csv')
// Blobs work too: canvas.toBlob(b => downloads.save(b, 'chart.png'))
```

```ts
interface DownloadsCap { save(data: Blob | string, filename: string, mime?: string): Promise<void> }
```

## db

(TBD)

```js
const db = await oaa.use('db')
```

```ts
// See docs/m2-contract.md §1
```

## room

(TBD)

```js
const room = await oaa.use('room')
```

```ts
// See docs/m2-contract.md §2
```

## databases

(TBD)

```js
const databases = await oaa.use('databases')
```

```ts
// See docs/m2-contract.md §3
```

## agent

(TBD)

```js
const agent = await oaa.use('agent')
```

```ts
// See docs/m2-contract.md §4
```

## sample

(TBD)

```js
const sample = await oaa.use('sample')
```

```ts
// See docs/m2-contract.md §5
```

## oaa.d.ts

```ts
interface Oaa {
  readonly version: '1'
  /** Resolves once connected to the host. Rejects with OaaError('unavailable') outside a host (e.g. the content URL opened directly). */
  ready: Promise<{ artifact: { id: string; title: string; version: number; live: boolean }; theme: 'light' | 'dark' }>
  use(name: 'user'): Promise<UserCap | null>
  use(name: 'state'): Promise<StateCap | null>
  use(name: 'comments'): Promise<CommentsCap | null>
  use(name: 'assets'): Promise<AssetsCap | null>
  use(name: 'downloads'): Promise<DownloadsCap | null>
  use(name: string): Promise<unknown | null>          // not declared, unknown, or not provided here → null
  on(event: 'theme', cb: (theme: 'light' | 'dark') => void): () => void
  readonly OaaError: { new (code: OaaError['code'], message?: string, current?: unknown): OaaError }
}
type Person = { id: string; name: string; kind: 'user' | 'agent' | 'anonymous'; avatar?: string | null; role?: string | null }
interface UserCap { me(): Promise<Person>; members(): Promise<Person[]> }
interface StateEntry { key: string; value: unknown; rev: number; updated_at: number; updated_by: Person | null }
interface StateCap {
  readonly readonly: boolean                          // true for public visitors
  get(key: string): Promise<StateEntry | null>
  set(key: string, value: unknown, opts?: { ifRev?: number }): Promise<StateEntry>
  delete(key: string, opts?: { ifRev?: number }): Promise<void>
  list(prefix?: string): Promise<StateEntry[]>
  /** Subscribe to changes under a prefix ('' = all): writes and deletes by others (and yourself). Returns an unsubscribe function. */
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
/** url is absolute and carries the current viewer's ticket, for this page only; store path (`__oaa/files/<id>/<name>`, relative to the artifact root) for others */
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
