/**
 * Page API of Open Agent Artifacts: `window.oaa`.
 *
 * The server injects the runtime into every HTML file of an artifact, so `oaa` is always defined; you never add a
 * `<script>` for it yourself. The page runs in a sandbox (opaque origin): it cannot read the app's cookies, storage or
 * DOM and cannot call the app's HTTP API. Everything it may do on behalf of the person viewing it goes through the
 * capabilities below, and only the ones the artifact has declared
 * (e.g. `{ "state": { "rules": { "votes/": "own" } }, "user": {} }`).
 *
 * ```js
 * const { artifact, theme, lang } = await oaa.ready     // rejects with OaaError('unavailable') outside the app
 * const state = await oaa.use('state')                   // null when not declared or not available here
 * if (state) {
 *   const me = await (await oaa.use('user'))?.me()
 *   await state.set(`votes/${me.id}`, 'pizza')
 *   state.subscribe('votes/', ({ key, entry }) => render(key, entry?.value))
 * }
 * ```
 */

/** Light or dark, following the app. The runtime also sets it as `<html data-theme="…">`. */
export type Theme = 'light' | 'dark'

/** The app's interface language. The runtime also sets it as `<html lang="…">`. Show your own interface text in it. */
export type Lang = 'zh' | 'en'

/** Someone who can see the artifact: a workspace member, an agent, or an anonymous visitor of a public link. */
export interface Person {
  id: string
  name: string
  kind: 'user' | 'agent' | 'anonymous'
  /** Image URL, when the person has one. */
  avatar?: string | null
  /** Workspace role (`viewer`, `editor`, `admin`, `owner`); null for agents and visitors. */
  role?: string | null
}

/** The artifact this page belongs to. */
export interface ArtifactInfo {
  id: string
  title: string
  /** Version number of the files being shown. */
  version: number
  /** True when that version is the latest one (old versions can still be opened). */
  live: boolean
}

/** What `oaa.ready` resolves to. */
export interface ReadyInfo {
  artifact: ArtifactInfo
  theme: Theme
  /** The app's interface language (a guess from `navigator.language` when the app does not say). */
  lang: Lang
}

/** Identity of the viewer and the workspace. Capability name: `user`. */
export interface UserCap {
  /** The person looking at the page. Visitors of a public link get `{ kind: 'anonymous' }`. */
  me(): Promise<Person>
  /** Members and agents of the workspace (empty for public visitors). */
  members(): Promise<Person[]>
}

/** One value of the shared state. */
export interface StateEntry {
  key: string
  /** Any JSON value (≤ 256 KB serialized). */
  value: unknown
  /** Revision of this key: starts at 1, +1 on every write. Pass it as `ifRev` to avoid overwriting someone else. */
  rev: number
  /**
   * Who created the key (deleting and writing it again makes a new creator). Under an `own` write rule only this
   * person may change or delete it. Null for visitors of a public link.
   */
  created_by: Person | null
  /** Milliseconds since the epoch. */
  updated_at: number
  /** Who wrote it last. Null for visitors of a public link. */
  updated_by: Person | null
}

/** A change seen by `StateCap.subscribe`. `entry` is null when the key was deleted. */
export interface StateChange {
  key: string
  entry: StateEntry | null
  by: Person | null
}

/**
 * Shared key-value state of the artifact, the same for everyone who opens it (votes, checklists, sign-ups…).
 * Agents can read and write it too. Capability name: `state`.
 *
 * Keys are 1–256 characters without control characters; use `/` to group them (`votes/<user id>`) and read a group
 * with `list(prefix)` / `subscribe(prefix, …)`.
 *
 * Who may write is declared with the capability: `{ "state": { "write": "editors", "rules": { "votes/": "own" } } }`.
 * A key uses the rule of the longest matching prefix in `rules`, otherwise `write` (default `editors`):
 * `editors` — only people who can edit the artifact; `own` — anyone who can see it may create the key, but only its
 * creator may change or delete it; `all` — anyone who can see it. A write that breaks the rule rejects with
 * `not_granted`. Agents are not bound by the rules.
 */
export interface StateCap {
  /**
   * True when this viewer cannot write at all: visitors of a public link (writes reject with `read_only`), or
   * read-only members when the declaration has no `own` / `all` rule (writes reject with `not_granted`).
   */
  readonly readonly: boolean
  /** The entry, or null when the key does not exist. */
  get(key: string): Promise<StateEntry | null>
  /**
   * Writes a value. With `ifRev`, the write only happens if the key is still at that revision (`ifRev: 0` means
   * "must not exist yet"); otherwise it rejects with `OaaError('conflict')` whose `current` is the entry now stored
   * (or null).
   */
  set(key: string, value: unknown, opts?: { ifRev?: number }): Promise<StateEntry>
  /** Deletes a key (`ifRev` works as in `set`). */
  delete(key: string, opts?: { ifRev?: number }): Promise<void>
  /** Entries whose key starts with `prefix` (all of them by default), sorted by key. */
  list(prefix?: string): Promise<StateEntry[]>
  /**
   * Calls `cb` for every change to a key starting with `prefix` ('' = every key): writes and deletions by anyone,
   * including this page. Returns a function that stops the subscription.
   */
  subscribe(prefix: string, cb: (change: StateChange) => void): () => void
}

/** One comment in a thread. `body` is Markdown. */
export interface Comment {
  id: string
  author: Person
  body: string
  /** Milliseconds since the epoch. */
  created_at: number
}

/** A comment thread on the artifact. */
export interface Thread {
  id: string
  /** Whatever the page passed as `anchor` when it created the thread (null for threads on the whole artifact). */
  anchor: unknown | null
  resolved: boolean
  comments: Comment[]
}

/**
 * The artifact's comment threads, the same ones shown in the app's comment panel. New threads notify the agent that
 * published the artifact. Capability name: `comments`.
 */
export interface CommentsCap {
  /** All threads, resolved ones included. */
  list(): Promise<Thread[]>
  /** Starts a thread. `anchor` is any JSON (≤ 4 KB) that tells the page where it belongs, e.g. `{ row: 12 }`. */
  create(input: { body: string; anchor?: unknown }): Promise<Thread>
  reply(threadId: string, body: string): Promise<Thread>
  /** Resolves a thread (or reopens it with `resolved: false`). */
  resolve(threadId: string, resolved?: boolean): Promise<Thread>
  /** Calls `cb` with all threads right away and again whenever any of them changes. Returns an unsubscribe function. */
  subscribe(cb: (threads: Thread[]) => void): () => void
}

/** A file uploaded with `AssetsCap.upload`. */
export interface Asset {
  id: string
  /**
   * Absolute URL for this page (`<img src>`, `fetch`). It contains the current viewer's access ticket, so do not
   * store it for others: store `path` instead.
   */
  url: string
  /**
   * The same file relative to the artifact's root (`__oaa/files/<id>/<name>`), valid for every viewer. From
   * `index.html` it can be used as is; from pages in subfolders, prefix it with `../` as needed.
   */
  path: string
  name: string
  size: number
  mime: string
}

/** Uploads files and gives back a URL the page can use. Capability name: `assets`. */
export interface AssetsCap {
  upload(file: Blob, opts?: { name?: string }): Promise<Asset>
}

/** Lets the viewer download a file made by the page (the sandbox itself blocks downloads). Capability name: `downloads`. */
export interface DownloadsCap {
  /** Saves `data` as `filename` (cleaned up by the app). `mime` defaults to the Blob's type, or text/plain for strings. */
  save(data: Blob | string, filename: string, mime?: string): Promise<void>
}

/** One record of a `db` collection. */
export interface Row {
  /** 1–64 characters of `A–Z a–z 0–9 _ -`; generated by the server (12 characters) unless given to `insert`. */
  id: string
  collection: string
  /** A JSON object (≤ 64 KB serialized). */
  data: Record<string, unknown>
  /** Revision of this row: starts at 1, +1 on every write. Pass it as `ifRev` to avoid overwriting someone else. */
  rev: number
  /** Milliseconds since the epoch. */
  created_at: number
  /** Who created the row (null where people are not shown, e.g. on a public link). */
  created_by: Person | null
  updated_at: number
  updated_by: Person | null
}

/** A change seen by `Collection.subscribe`. `row` is null when the row was deleted. */
export interface RowChange {
  id: string
  row: Row | null
  by: Person | null
}

/** What `Collection.list` takes. */
export interface RowQuery {
  /**
   * Equality filters, field → value (all must match), e.g. `{ status: 'open' }`. `{ $by: 'me' }` keeps the rows
   * created by the viewer.
   */
  where?: Record<string, unknown>
  /** Field name to sort by (`-` in front for descending); `created_at` and `updated_at` work too. Default: oldest first. */
  order?: string
  /** At most this many rows (1–500). */
  limit?: number
  /** `cursor` of the previous page. */
  cursor?: string
}

/** A page of rows; `cursor` is null on the last page. */
export interface RowPage {
  rows: Row[]
  cursor: string | null
}

/**
 * A collection of rows, with the rules declared for it (who may read and write which rows). The server enforces them:
 * writing a row the viewer may not write rejects with `not_granted`.
 */
export interface Collection {
  list(q?: RowQuery): Promise<RowPage>
  /** The row, or null when it does not exist (or the viewer may not read it). */
  get(id: string): Promise<Row | null>
  /** Adds a row created by the viewer. With `id`, rejects with `conflict` when it is taken. */
  insert(data: object, opts?: { id?: string }): Promise<Row>
  /**
   * Shallow-merges `patch` into the row's data (a field set to null is removed). With `ifRev`, only if the row is
   * still at that revision; otherwise rejects with `conflict` whose `current` is the row now stored (or null).
   */
  update(id: string, patch: object, opts?: { ifRev?: number }): Promise<Row>
  /** Replaces the row's data (`ifRev` as in `update`). */
  replace(id: string, data: object, opts?: { ifRev?: number }): Promise<Row>
  delete(id: string, opts?: { ifRev?: number }): Promise<void>
  /**
   * Calls `cb` for every row of this collection that is added, changed or deleted, by anyone (this page included);
   * only rows the viewer may read. Returns a function that stops the subscription.
   */
  subscribe(cb: (change: RowChange) => void): () => void
}

/**
 * The artifact's own records: rows in named collections, each row owned by whoever created it. Good for sign-up
 * sheets, surveys, tickets, scores: "everyone submits one, and may only change their own". Capability name: `db`,
 * declared with the rules of each collection:
 * `{ "db": { "collections": { "signups": { "read": "all", "write": "own" } } } }`.
 * `read` / `write`: `all`, `own` (own rows; editors of the artifact read all), `editors`, `none` (agents only).
 */
export interface DbCap {
  /** A declared collection (other names reject every call with `not_granted`). */
  collection(name: string): Collection
}

/** The connection of this page in the room. The same person in two tabs is two connections. */
export interface RoomSelf {
  conn: string
  person: Person
}

/** Someone in the room: a connection, who it is and the presence data it set (null until it sets some). */
export interface Peer {
  conn: string
  person: Person
  data: unknown
}

/** A message sent with `RoomCap.broadcast`. */
export interface RoomMessage {
  from: RoomSelf
  data: unknown
}

/**
 * Who has the artifact open right now, live: presence (cursors, selections, "typing…") and broadcast messages.
 * Nothing is stored. Not available on public links. Capability name: `room`.
 */
export interface RoomCap {
  /** This page's own connection. */
  readonly self: RoomSelf
  /** Everyone in the room now, this page included. */
  peers(): Peer[]
  /** Replaces this page's presence data (JSON, ≤ 4 KB), shown to everyone in `peers()`. */
  setPresence(data: unknown): void
  /** Sends `data` (JSON, ≤ 16 KB) to the other connections in the room; at most 30 per second, the rest are dropped. */
  broadcast(data: unknown): void
  /**
   * Calls `cb` with everyone in the room whenever someone joins, leaves or changes presence (and after a reconnect).
   * Returns a function that removes the listener.
   */
  onPeers(cb: (peers: Peer[]) => void): () => void
  /** Calls `cb` for every message broadcast by another connection. Returns a function that removes the listener. */
  onMessage(cb: (msg: RoomMessage) => void): () => void
}

/** A property (column) of a workspace database. `options` (select, multi_select, status): `[{ id, name, color }]`. */
export interface DatabaseProp {
  key: string
  name: string
  /** `title`, `text`, `number`, `select`, `multi_select`, `status`, `date`, `person`, `checkbox`, `url`, … */
  type: string
  options?: unknown
  /** How numbers are shown in the app: `number`, `comma` (thousands separators), `percent`, `cny` or `usd`. */
  format?: string
  /** Decimal places for numbers (absent: as the value is). */
  precision?: number
  /** How dates are shown: `iso` (2026-11-15), `zh` (2026年11月15日), `slash` (2026/11/15) or `relative`. */
  date_format?: string
  /** Prefix of an auto-number property (`T-` in T-12). */
  prefix?: string
}

export interface DatabaseView {
  id: string
  name: string
  /** `table`, `board`, `calendar`, `gallery` or `list` */
  type: string
}

export interface DatabaseSchema {
  props: DatabaseProp[]
  views: DatabaseView[]
}

/** What `Database.query` takes: the same filter and sort format as the app's database views. */
export interface DatabaseQuery {
  /** Start from this view's filter and sort. */
  view?: string
  /**
   * `{ op: 'and' | 'or', items: [{ prop: <key or name>, cond: 'eq' | 'neq' | 'contains' | 'gt' | 'empty' | …, value }] }`;
   * groups can nest. Options may be given by name.
   */
  filter?: unknown
  /** `[{ prop: <key or name>, dir: 'asc' | 'desc' }]` (a single object works too) */
  sort?: unknown
  /** At most this many rows (1–500, default 100). */
  limit?: number
  cursor?: string
}

/** A row of a workspace database. */
export interface DbRow {
  id: string
  /** Value of the title property. */
  title: string
  /**
   * Values by property key (see `schema()` for names), as stored: select and status hold option ids, dates
   * `{ start, end? }`, people user ids. Computed properties (formula, rollup…) are included.
   */
  props: Record<string, unknown>
  /** The row's page in the app, or on a public link its public page (open it with `window.open`). */
  url: string
  /** Milliseconds since the epoch (0 on a public link). */
  updated_at: number
}

/** A page of database rows; `cursor` is null on the last page. */
export interface DbRowPage {
  rows: DbRow[]
  cursor: string | null
  /** How many rows match the query in all (every page). */
  total: number
}

/** Something changed in a watched database: query it again. */
export interface DatabaseChange {
  /**
   * Grows with every change. On a public link it is a counter of the page's own (visitors are not told how often the
   * database changes, only that what they can see of it did).
   */
  seq: number
}

/** A workspace database, read (and written) with the viewer's own permissions. */
export interface Database {
  readonly id: string
  readonly title: string
  schema(): Promise<DatabaseSchema>
  query(q?: DatabaseQuery): Promise<DbRowPage>
  /** Adds a row; `props` by property name or key (options may be given by name). Needs `write: true`. */
  add(props: Record<string, unknown>): Promise<DbRow>
  /** Sets some properties of a row (null clears one). Needs `write: true`. */
  update(rowId: string, props: Record<string, unknown>): Promise<DbRow>
  /** Calls `cb` whenever the database changes (anyone, anywhere). Returns a function that stops the subscription. */
  subscribe(cb: (change: DatabaseChange) => void): () => void
}

/**
 * The workspace's databases (the app's tables and boards), with the permissions of the person viewing the page: for
 * dashboards, boards, entry forms. Capability name: `databases`, declared with the databases it may open:
 * `{ "databases": { "ids": ["<database page id>"], "write": false } }`. On a public link it is read-only and only opens
 * declared databases that are part of the same share (e.g. a page shared with its subpages that holds both the artifact
 * and the database); `add` / `update` throw `read_only` and person properties have no values. `subscribe` still fires
 * there while the page is open, when what visitors can see of the database changes.
 */
export interface DatabasesCap {
  /** A declared database, or null when it is not declared, the viewer cannot read it, or (on a public link) it isn't shared. */
  open(id: string): Promise<Database | null>
}

/** A reply in a request thread. `body` is Markdown. */
export interface AgentReply {
  author: Person
  body: string
  created_at: number
}

/** A request sent with `AgentCap.send`, with the agent's replies; `done` once the agent resolved it. */
export interface AgentRequest {
  id: string
  message: string
  status: 'open' | 'done'
  replies: AgentReply[]
}

/**
 * Hands a request from the page to the agent behind the artifact (e.g. "add a column for phone numbers"). The agent is
 * notified, works on it (often publishing a new version), replies and resolves it. Capability name: `agent`
 * (`{ "agent": {} }`, or `{ "agent": { "name": "Claude" } }`); null when the artifact has no agent to ask.
 */
export interface AgentCap {
  /** The agent requests go to. */
  readonly agent: Person
  /** Sends a request as the viewer. `data` is any JSON the agent should see along with it. */
  send(message: string, opts?: { data?: unknown }): Promise<{ id: string }>
  /** The latest requests (newest first, up to 50). */
  requests(): Promise<AgentRequest[]>
  /** Calls `cb` when a request changes (new reply, resolved…): call `requests()` again. Returns an unsubscribe function. */
  subscribe(cb: () => void): () => void
}

/** One turn of a conversation for `SampleCap.sample`. */
export interface SampleMessage {
  role: 'user' | 'assistant'
  content: string
}

/** A conversation for `SampleCap.sample`: messages, an optional system prompt and images (data: URLs, ≤ 4 MB in all). */
export interface SampleInput {
  messages: SampleMessage[]
  system?: string
  images?: string[]
}

/**
 * Asks the language model configured on the server to write some text (summaries, drafts, classification…), as the
 * viewer: each person may make 20 requests a minute (`rate_limited` beyond). Capability name: `sample`; null when no
 * model is configured, and on public links.
 */
export interface SampleCap {
  /** The model's answer. With `onToken`, it is also streamed piece by piece as it is written. */
  sample(prompt: string | SampleInput, opts?: { maxTokens?: number; onToken?: (text: string) => void }): Promise<string>
}

/** A file of the artifact, as listed by `ContentCap.list`. */
export interface ContentFile {
  /** Full path inside the artifact, e.g. `content/board.json` (artifacts made from a type keep their files under the type's `content.root`). */
  path: string
  /** Bytes. */
  size: number
  /** e.g. `application/json; charset=utf-8` */
  mime: string
}

/** A text file to write with `ContentCap.save`. */
export interface ContentInput {
  path: string
  content: string
}

/** A new version of the artifact, seen by `ContentCap.onVersion`. */
export interface ContentVersion {
  version: number
  /** Who published it (a person, or an agent); null when not known, and always on a public link. */
  by: Person | null
}

/**
 * The artifact's own files, read and written by the page: the content of an artifact made from a type (the type
 * provides the page, the artifact only stores its content, e.g. `content/board.json`), or any file of a free HTML
 * artifact (`index.html` included). Every `save` publishes a new version of the artifact, as the viewer.
 * Capability name: `content` (`{ "content": {} }`; artifacts made from a type that uses it get it automatically).
 *
 * Paths are full paths inside the artifact, without a leading `/`. Concurrency is by version: `save` only works on
 * top of the latest version, so read again after `onVersion` (or after a `conflict`) and save on top of it.
 *
 * On a public link it is read-only: `read` gives the artifact's own files of the latest version, `list` is empty,
 * `save` rejects with `read_only`, and `onVersion` fires (with `by: null`) when a new version is published while the
 * visitor has the page open. (Servers before 0.6 offer no `content` on public links.)
 */
export interface ContentCap {
  /** Version of the content this page has: the version being viewed, then the one last read or saved. */
  readonly version: number
  /**
   * True when the viewer may save: they can edit the artifact and are viewing its latest version. Read-only
   * members and visitors of a public link get false (`save` rejects with `not_granted` / `read_only`).
   */
  readonly editable: boolean
  /**
   * The text of a file of the latest version (of the version being viewed, for an old version). Without `path`:
   * the type's main content file (`content.index`, e.g. `content/board.json`), or `index.html` for a free artifact.
   * Rejects with `not_found` when there is no such file.
   */
  read(path?: string): Promise<string>
  /** The artifact's own files (not the type's), sorted by path. */
  list(): Promise<ContentFile[]>
  /**
   * Writes files (and removes `remove`) as a new version on top of `version`; files not mentioned are kept.
   * Rejects with `conflict` (`current`: the latest version number) when someone published a newer version meanwhile:
   * `read()` again, merge, save again. `invalid` for paths a type reserves for itself, or content that does not
   * match the type's schema.
   */
  save(files: ContentInput[], opts?: { remove?: string[]; label?: string }): Promise<{ version: number }>
  /**
   * Calls `cb` whenever the artifact gets a new version: published by someone else (a person or an agent), or saved by
   * this page. Returns a function that stops the subscription.
   */
  onVersion(cb: (v: ContentVersion) => void): () => void
}

/** Every capability by name, for `oaa.use`. */
export interface Capabilities {
  user: UserCap
  state: StateCap
  comments: CommentsCap
  assets: AssetsCap
  downloads: DownloadsCap
  db: DbCap
  room: RoomCap
  databases: DatabasesCap
  agent: AgentCap
  sample: SampleCap
  content: ContentCap
}

/**
 * Why a call failed:
 * - `unavailable`: not running inside the app (e.g. the content URL opened directly), or the connection was lost.
 * - `not_granted`: the capability was not declared, or the viewer may not do this (e.g. a `db` rule).
 * - `read_only`: a write by a public visitor.
 * - `conflict`: `ifRev` did not match; `current` holds what is stored now (a `StateEntry` or a `Row`, or null). For
 *   `content.save`: a newer version exists; `current` is its number.
 * - `not_found`, `too_large` (also: a `db` limit reached), `rate_limited`, `invalid` (bad arguments),
 *   `failed` (anything else, e.g. the model failed).
 */
export type OaaErrorCode =
  | 'unavailable'
  | 'not_granted'
  | 'read_only'
  | 'conflict'
  | 'not_found'
  | 'too_large'
  | 'rate_limited'
  | 'invalid'
  | 'failed'

/** Errors rejected by `oaa` calls. Check `err instanceof oaa.OaaError` and `err.code`. */
export interface OaaError extends Error {
  readonly name: 'OaaError'
  readonly code: OaaErrorCode
  /** For `conflict`: the entry or row currently stored (null when it does not exist), or the latest version number for `content.save`. */
  readonly current?: unknown
}

export interface OaaErrorConstructor {
  new (code: OaaErrorCode, message?: string, current?: unknown): OaaError
  readonly prototype: OaaError
}

export interface Oaa {
  /** Version of the page API. */
  readonly version: '1'
  /** Resolves once connected to the app. Rejects with `OaaError('unavailable')` when the page is not inside the app. */
  readonly ready: Promise<ReadyInfo>
  /**
   * A capability, or null when the artifact has not declared it, the name is unknown, or it is not available here
   * (e.g. `comments` on a public link, `sample` without a configured model, or the page is not inside the app).
   * Never rejects.
   */
  use<K extends keyof Capabilities>(name: K): Promise<Capabilities[K] | null>
  use(name: string): Promise<unknown | null>
  /** Called when the app switches between light and dark. Returns a function that removes the listener. */
  on(event: 'theme', cb: (theme: Theme) => void): () => void
  /** Called when the app switches its interface language. Returns a function that removes the listener. */
  on(event: 'lang', cb: (lang: Lang) => void): () => void
  readonly OaaError: OaaErrorConstructor
}

declare global {
  /**
   * The artifact runtime. Also reports uncaught errors, unhandled promise rejections and blocked (CSP) loads of the
   * page to the app, where people can copy them to the agent.
   */
  var oaa: Oaa
}
