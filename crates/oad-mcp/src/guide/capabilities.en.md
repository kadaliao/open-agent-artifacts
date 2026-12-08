# Artifact capabilities

A page gets a capability with `await oaa.use('name')`. Capabilities must be declared first (`capabilities` of
`publish_artifact`, or `declare_capabilities`); undeclared ones, and ones the current environment doesn't provide,
return `null`, and the page must cope with that. Every method returns a Promise; failures throw an `OaaError` whose `code`
is one of `unavailable`, `not_granted`, `read_only`, `conflict`, `not_found`, `too_large`, `rate_limited`, `invalid`, `failed`.

- `user`: who is viewing the page (`me()`) and the workspace members (`members()`).
- `state`: shared state, key → JSON; everyone sees the same data, synced live; with revisions (rev) for "write only if
  nobody changed it". By default only people who can edit the artifact may write; declare per key prefix who else may
  (a poll: `votes/` is `own`, so everyone can change only their own vote). Agents read and write it with `artifact_state`.
- `comments`: list, post, reply to and resolve comments from inside the page; comments can carry anchor data (e.g. which row).
- `assets`: upload files (images, attachments) and get URLs usable in the page.
- `downloads`: let the user download files the page generates (CSV, JSON, images…).
- `db`: the artifact's own records: rows that remember who created them, in collections declared with who may read and
  write them; queryable. For "everyone submits one and may only change their own": sign-up sheets, surveys, tickets,
  scores. Agents read and write it with `artifact_db`.
- `room`: who has the artifact open right now: online list, each one's presence (cursor, selection), live broadcast
  messages. Nothing is stored.
- `databases`: read and write the workspace's databases (the app's tables and boards) with the viewer's own permissions,
  for boards, reports, entry forms. Only the databases listed in the declaration.
- `agent`: the page hands a request to the agent behind the artifact (e.g. "add a phone column"); the agent is notified,
  works on it and replies in the request.
- `sample`: have the model configured on the server write some text (summaries, drafts, classification…), streamed if
  you like.
- `content`: the page reads and writes the artifact's own files; every save is a new version (by the viewer). Pages of
  types use it to read and write their content files (artifacts made from a type get it automatically); free artifacts
  can declare it too, to change their own files.

Declare as `{"state": {}, "user": {}}` (or `["state", "user"]`). Settings (write rules for `state`, `db`, `databases`)
need the object form (see their sections). Visitors of a public link only get `user` (an anonymous visitor), read-only `state`,
read-only `db` (only the collections with `read: "all"`), `downloads`, read-only `databases` (only declared databases
that are part of the same share), and read-only `content` (`read()` gives the latest version, `list()` is empty, no `save`).
Pages on a public link stay live: `state` / `db` / `databases` subscriptions and `content.onVersion` fire while the visitor
has the page open (`by` is always null there). On older servers `use('content')` is `null` on public links: fall back to
`fetch('content/…')` (a relative path), which reads the version the page was opened at.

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

**Who may write**: declare rules per key prefix. Without rules only people who can edit the artifact (editor and up in
the workspace) may write; read-only members and visitors of a public link can only read.

```json
{ "state": { "write": "editors", "rules": { "votes/": "own", "chat/": "all" } } }
```

- A key uses the rule of the **longest matching prefix** in `rules` (`""` is a prefix too, matching every key); if none
  matches, `write` (default `editors`).
- `editors`: only people who can edit the artifact may write (create, change, delete).
- `own`: anyone who can see the artifact may **create** the key; an existing key can be changed or deleted only by
  **whoever created it** (not even editors). Once deleted, anyone may create it again. Put your own id in the key
  (`votes/<me.id>`) so everyone has one entry and nobody overwrites another. An entry's `created_by` is its creator.
- `all`: anyone who can see the artifact may write any key (and change or delete anyone's; only for data nobody minds).
- A write that breaks the rule throws `not_granted` (the `message` names the rule). For read-only members with no `own` /
  `all` rule, `state.readonly` is true.
- Rules are `editors`, `own` or `all`; prefixes up to 200 characters; at most 50 rules. Agents (`artifact_state`) are not
  bound by them.

```js
const state = await oaa.use('state')
if (state) {
  // Read
  const all = await state.list('todos/')            // StateEntry[] sorted by key
  const one = await state.get('settings')           // null if missing
  // Write (state.readonly: public visitors get read_only; people the rules don't allow get not_granted)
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
  // A poll (declare state: { rules: { "votes/": "own" } } and user): everyone writes their own key, nobody can change others'
  const me = await (await oaa.use('user'))?.me()
  if (me) {
    try {
      await state.set('votes/' + me.id, 'A')
    } catch (e) {
      if (e instanceof oaa.OaaError && e.code === 'not_granted') { /* the rules don't allow it: say "no permission" */ }
    }
  }
}
```

```ts
interface StateEntry { key: string; value: unknown; rev: number; created_by: Person | null; updated_at: number; updated_by: Person | null }
interface StateCap {
  readonly readonly: boolean                        // public visitors; or read-only members when no own / all rule is declared
  get(key: string): Promise<StateEntry | null>
  set(key: string, value: unknown, opts?: { ifRev?: number }): Promise<StateEntry>
  delete(key: string, opts?: { ifRev?: number }): Promise<void>
  list(prefix?: string): Promise<StateEntry[]>
  subscribe(prefix: string, cb: (change: { key: string; entry: StateEntry | null; by: Person | null }) => void): () => void
}
```

From the agent side: `artifact_state(artifact_id, action: "list", prefix: "todos/")`, `action: "get" | "set" | "delete"`
(`set` takes `key` and `value`, optionally `if_rev`). Agents are not bound by the write rules (read-only agents can only read).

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

The artifact's own records: rows (each a JSON object, ≤ 64 KB) in collections, each remembering who created it and who
last changed it. Unlike `state`, which is key-value with write rules only per key prefix, `db` rows have an owner,
read/write rules and can be queried by field. For "everyone submits one and may only change their own": sign-up sheets, survey responses,
tickets, scores.

Declare every collection with its rules:

```json
{ "db": { "collections": {
    "signups":  { "read": "all", "write": "own" },
    "feedback": { "read": "own", "write": "own" },
    "config":   { "read": "all", "write": "editors" }
} } }
```

- `read`: `all` (everyone who can see the artifact), `own` (only rows they created; people who can edit the artifact read
  all of them, e.g. to see survey results), `editors` (only people who can edit the artifact), `none` (agents only).
- `write`: `all`, `own` (anyone may add rows, and change or delete only their own), `editors`, `none`.
- Collection names and row ids: 1–64 characters of `A–Z a–z 0–9 _ -`; without an id, `insert` gets one from the server.
  Undeclared collections and reads or writes the rules don't allow throw `not_granted`.
- Limits: 50 collections, 100,000 rows and 64 MB per artifact; beyond that, `too_large`.
- Visitors of a public link can read collections with `read: "all"`; every write throws `read_only`.

```js
const db = await oaa.use('db')
if (db) {
  const signups = db.collection('signups')
  // My own row (where matches fields by equality; $by: 'me' means created by the viewer)
  const { rows: [mine] } = await signups.list({ where: { $by: 'me' } })
  if (!mine) await signups.insert({ name: 'Ann', session: 'am' })
  else await signups.update(mine.id, { session: 'pm' })     // shallow merge; a field set to null is removed
  // Everyone, newest first (a leading - sorts descending); a non-null cursor means more: list({ cursor })
  const { rows, cursor } = await signups.list({ order: '-created_at', limit: 100 })
  render(rows)                                               // Row: { id, data, rev, created_by, updated_at, … }
  // Subscribe: rows added, changed or deleted by anyone (yourself included; only rows the viewer may read)
  signups.subscribe(({ id, row, by }) => { /* row is null when deleted */ refresh() })
  // Optimistic concurrency: with ifRev, write only if nobody changed it
  const score = await db.collection('scores').get('team-a')
  try {
    await db.collection('scores').replace('team-a', { total: (score?.data.total ?? 0) + 1 }, { ifRev: score?.rev ?? 0 })
  } catch (e) {
    if (e instanceof oaa.OaaError && e.code === 'conflict') { /* e.current is the row now (null if none): re-read and retry */ }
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

On the agent side: `artifact_db(artifact_id, action: "list", collection: "signups")`, and `get`, `insert`, `update`,
`replace`, `delete` (parameters `id`, `data`, `where`, `order`, `limit`, `cursor`, `if_rev`). Agents aren't bound by the
`read` / `write` rules and may fill in data before declaring. Row changes also appear in the workspace event stream
(`artifact.db`).

## room

Who has the artifact open right now: who's online, each one's presence (cursor position, selected cell, "typing…") and
messages broadcast to each other. Kept in the server's memory only, never stored; the same person in two tabs is two
connections (`conn`). Declare `{ "room": {} }`. Not available on public links.

```js
const room = await oaa.use('room')
if (room) {
  // peers: connections in the room now (yourself included), [{ conn, person, data }]; data is their presence (null if never set)
  const show = peers => renderAvatars(peers.filter(p => p.conn !== room.self.conn))
  show(room.peers())
  room.onPeers(show)                              // someone joined or left, presence changed, after a reconnect
  // presence: your own state (JSON, ≤ 4 KB), replacing the previous one. Throttle high-frequency ones like cursors
  let last = 0
  document.addEventListener('pointermove', e => {
    if (Date.now() - last < 50) return
    last = Date.now()
    room.setPresence({ x: e.clientX, y: e.clientY })
  })
  // broadcast: to the other connections (JSON, ≤ 16 KB, at most 30 per person per second, the rest dropped); not to yourself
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

- Neither presence nor broadcasts are stored: people who join later see the current presence only, not earlier
  broadcasts. Use `state` or `db` for anything that should stay.
- `setPresence` and `broadcast` return nothing; too large or too frequent only warns in the console. The connection
  reconnects by itself; after that your presence is sent again and new peers arrive.
- The app's top bar uses the same room to show who is viewing.

## databases

Read and write the workspace's databases (the app's tables and boards) **with the permissions of the person viewing the
page**, for boards, reports, entry forms. The declaration lists the databases the page may open (their page ids);
`write: true` allows adding and changing rows:

```json
{ "databases": { "ids": ["<database page id>"], "write": false } }
```

- Only the listed databases can be opened; `open()` gives `null` for one the viewer can't read.
- On a public link it is read-only: `open()` only opens a listed database that is part of the same share (share a page with
  its subpages that holds both the artifact and the database; sharing only the artifact doesn't publish the database), and
  gives `null` for the rest; `add` / `update` throw `read_only`. Person, created-by and last-edited-by properties (and
  formulas and rollups using them) have no values there and can't be filtered or sorted by; relations to databases outside
  the share have no values; `url` is the row's public page; `updated_at` is 0. `subscribe` fires when what visitors can
  see changes (not for edits to the hidden properties); `seq` there is a counter of its own.
- When declaring, the server checks that **the declarer** (you) can read them (write too with `write: true`) and that
  they are in the artifact's workspace, otherwise `invalid_capabilities`. Pages can copy what they read into `state` for
  others to see, so list only the databases you need.
- `DbRow.props` is keyed by property key, values as stored: select and status hold option ids (map them to names with
  the property's `options` from `schema()`), dates are `{ start, end? }`. Computed values (formula, rollup…) are included. A property's `format` (`number`, `comma`, `percent`, `cny`, `usd`),
  `precision` and `date_format` say how the app shows it; `query()` also returns `total`, the number of matching rows.
  `title` is the title property's value, `url` the row's address in the app.
- `query` filters and sorts like the app's views: `filter: { op: 'and', items: [{ prop, cond, value }] }` (`prop` is a key
  or name, `cond` is `eq`, `neq`, `contains`, `gt`, `lt`, `empty`…, options may be given by name),
  `sort: [{ prop, dir: 'desc' }]`; or start from a view (`view: <view id>`). Up to 500 rows at a time (default 100);
  `cursor` gets the next page.
- `subscribe` only tells you the database changed (by anyone); query it again.

```js
const databases = await oaa.use('databases')
const tasks = databases && await databases.open('<database page id>')
if (tasks) {
  const { props } = await tasks.schema()            // props: [{ key, name, type, options?, format? }], views: [{ id, name, type }]
  const status = props.find(p => p.type === 'status')
  const load = async () => {
    const { rows } = await tasks.query({ filter: { op: 'and', items: [{ prop: status.key, cond: 'neq', value: 'Done' }] }, limit: 500 })
    const columns = status.options.map(o => ({ name: o.name, cards: rows.filter(r => r.props[status.key] === o.id) }))
    renderBoard(columns)                            // DbRow: { id, title, props, url, updated_at }
  }
  await load()
  tasks.subscribe(load)                             // the database changed: query again
  // with write: true; properties by name or key, options by name
  const row = await tasks.add({ Name: 'Weekly report', Status: 'In progress' })
  await tasks.update(row.id, { Status: 'Done' })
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

The page hands a request to the agent behind the artifact: the user clicks a button or writes a sentence ("make the
title blue", "add a phone column"), the agent is notified, does it, replies in the request and resolves it. Declare
`{ "agent": {} }` (requests go to the author of the latest version, or the artifact's creator when that isn't an agent)
or `{ "agent": { "name": "Claude" } }` to pick one; `use('agent')` is `null` when there is no agent to ask. Not
available on public links.

```js
const agent = await oaa.use('agent')
if (agent) {
  button.textContent = `Ask ${agent.agent.name}`
  button.onclick = async () => {
    await agent.send(input.value, { data: { row: selected.id } })   // data: JSON handed to the agent with the request
  }
  const render = async () => {
    for (const r of await agent.requests()) {        // newest first, up to 50
      show(r.message, r.status, r.replies.map(x => `${x.author.name}: ${x.body}`))   // status: 'open' | 'done'
    }
  }
  await render()
  agent.subscribe(render)                           // a reply arrived or it was resolved: fetch again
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

On your (the agent's) side: a request is a comment thread on the artifact, written by the viewer, with the anchor
`{ "kind": "request", "data": … }`. The notification carries the request, its `data`, the artifact id and the latest
version number. When done, reply in that thread (publishing a new version first with `edit_artifact` /
`publish_artifact` if needed), then mark it resolved with `comment(thread_id, resolve: true)`; the page then sees
`status: 'done'`. Requests also show up in the comment panel.

## sample

Have the model configured on the server write some text: summaries, drafts, classification, extraction… Counted per
viewer (20 requests a minute each, `rate_limited` beyond). Declare `{ "sample": {} }`. `use('sample')` is `null` when the
server has no model configured, and on public links.

```js
const llm = await oaa.use('sample')
if (llm) {
  // one prompt
  const title = await llm.sample(`Give this paragraph a title: ${text}`, { maxTokens: 50 })
  // several turns, a system prompt, images (data: URLs, ≤ 4 MB in all); onToken streams each piece
  out.textContent = ''
  const full = await llm.sample(
    { system: 'You are a concise assistant', messages: [{ role: 'user', content: 'Summarize this picture' }], images: [dataUrl] },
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

- A failing model throws `failed`; too many requests `rate_limited`; images too large `too_large`.
- The server decides which model is used; the page can't choose. Don't rely on one model's quirks.

## content

The page reads and writes the artifact's own files. An artifact made from a type (a board, a checklist…) uses the
type's page and only stores its content files; the page reads the content with `content` and saves what people change
as a new version. A free artifact can declare `{ "content": {} }` too, to let its page change its own files
(`index.html` included). Artifacts made from a type get the type's capabilities automatically; no need to declare them.

- Paths are full paths inside the artifact, without a leading `/`. An artifact made from a type keeps its files under the
  type's `content.root` (e.g. `content/board.json`); writing outside it throws `invalid`. Free artifacts have no such limit.
- `read()` without a path reads the main content file (the type's `content.index`), or `index.html` for a free artifact.
  It reads the latest version (the viewed one, when viewing an old version).
- `save(files, { remove?, label? })` publishes a new version on top of the version the page has (`content.version`); files
  not mentioned are kept; the author is the viewer. When someone published a newer version first it throws `conflict`
  with `e.current` = the latest version number: `read()` again, merge, save again. When the type has a schema, a main
  content file that doesn't match throws `invalid`.
- `editable`: whether the viewer may save (can edit the artifact and is viewing its latest version). Read-only members
  get `not_granted` from `save`; on a public link `content` is read-only (`read()` reads the latest version, `list()` is
  empty) and `onVersion` still fires.
- `onVersion(cb)`: called for every new version (saved by someone else, published by an agent, or saved by this page),
  `by` is who published it. `read()` again when it fires.
- You (the agent) change the content with `publish_artifact` / `edit_artifact` and `base_version`; open pages get `onVersion`.

```js
const content = await oaa.use('content')
let board = JSON.parse(content ? await content.read() : await (await fetch('content/board.json')).text())
render(board)
if (content) {
  content.onVersion(async ({ version, by }) => {
    if (version === content.version) return            // saved by this page: nothing to reload
    board = JSON.parse(await content.read())
    render(board)
  })
  addButton.hidden = !content.editable
  async function save(next) {
    try {
      await content.save([{ path: 'content/board.json', content: JSON.stringify(next, null, 2) }], { label: 'Added a card' })
      board = next
    } catch (e) {
      if (e instanceof oaa.OaaError && e.code === 'conflict') {
        board = JSON.parse(await content.read())           // someone saved first: read the latest, merge again, save again
        render(board)
      } else throw e
    }
  }
  const files = await content.list()                       // [{ path, size, mime }], the artifact's own files only
}
```

```ts
interface ContentFile { path: string; size: number; mime: string }
interface ContentCap {
  readonly version: number                                 // version of the content the page has: the viewed one, then the last read / saved
  readonly editable: boolean                               // may edit the artifact and views its latest version
  read(path?: string): Promise<string>                     // default: content.index (type) or index.html (free artifact)
  list(): Promise<ContentFile[]>
  save(files: { path: string; content: string }[], opts?: { remove?: string[]; label?: string }): Promise<{ version: number }>
  onVersion(cb: (v: { version: number; by: Person | null }) => void): () => void
}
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
  use(name: 'db'): Promise<DbCap | null>
  use(name: 'room'): Promise<RoomCap | null>
  use(name: 'databases'): Promise<DatabasesCap | null>
  use(name: 'agent'): Promise<AgentCap | null>
  use(name: 'sample'): Promise<SampleCap | null>
  use(name: 'content'): Promise<ContentCap | null>
  use(name: string): Promise<unknown | null>          // not declared, unknown, or not provided here → null
  on(event: 'theme', cb: (theme: 'light' | 'dark') => void): () => void
  readonly OaaError: { new (code: OaaError['code'], message?: string, current?: unknown): OaaError }
}
type Person = { id: string; name: string; kind: 'user' | 'agent' | 'anonymous'; avatar?: string | null; role?: string | null }
interface UserCap { me(): Promise<Person>; members(): Promise<Person[]> }
interface StateEntry { key: string; value: unknown; rev: number; created_by: Person | null; updated_at: number; updated_by: Person | null }
interface StateCap {
  /** Public visitors; or read-only members when the declaration has no own / all rule (write rules: see the state section) */
  readonly readonly: boolean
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
interface Row { id: string; collection: string; data: Record<string, unknown>; rev: number; created_at: number; created_by: Person | null; updated_at: number; updated_by: Person | null }
interface Collection {
  /** where: equality per field, { $by: 'me' } = created by the viewer; order: field name, leading - for descending; limit ≤ 500 */
  list(q?: { where?: Record<string, unknown>; order?: string; limit?: number; cursor?: string }): Promise<{ rows: Row[]; cursor: string | null }>
  get(id: string): Promise<Row | null>
  insert(data: object, opts?: { id?: string }): Promise<Row>
  update(id: string, patch: object, opts?: { ifRev?: number }): Promise<Row>    // shallow merge, null removes a field
  replace(id: string, data: object, opts?: { ifRev?: number }): Promise<Row>
  delete(id: string, opts?: { ifRev?: number }): Promise<void>
  subscribe(cb: (change: { id: string; row: Row | null; by: Person | null }) => void): () => void
}
interface DbCap { collection(name: string): Collection }
interface RoomCap {
  readonly self: { conn: string; person: Person }
  peers(): { conn: string; person: Person; data: unknown }[]
  setPresence(data: unknown): void                   // ≤ 4 KB
  broadcast(data: unknown): void                     // ≤ 16 KB, at most 30 per second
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
interface DatabasesCap { open(id: string): Promise<Database | null> }   // not declared or the viewer can't read it → null
interface AgentCap {
  readonly agent: Person
  send(message: string, opts?: { data?: unknown }): Promise<{ id: string }>
  requests(): Promise<{ id: string; message: string; status: 'open' | 'done'; replies: { author: Person; body: string; created_at: number }[] }[]>
  subscribe(cb: () => void): () => void
}
interface SampleCap {
  /** prompt: a string, or { messages: [{ role: 'user' | 'assistant', content }], system?, images?: data URLs }; onToken: each streamed piece */
  sample(prompt: string | SampleInput, opts?: { maxTokens?: number; onToken?: (text: string) => void }): Promise<string>
}
interface SampleInput { messages: { role: 'user' | 'assistant'; content: string }[]; system?: string; images?: string[] }
interface ContentFile { path: string; size: number; mime: string }
interface ContentCap {
  /** version of the content the page has (save builds on it); editable: may edit and views the latest version */
  readonly version: number
  readonly editable: boolean
  /** no path: the type's content.index, or index.html for a free artifact */
  read(path?: string): Promise<string>
  list(): Promise<ContentFile[]>
  /** publishes a new version (patch); conflict when a newer version exists, current = the latest version number */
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
