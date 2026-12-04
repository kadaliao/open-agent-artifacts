/**
 * Page API of Open Agent Artifacts: `window.oaa`.
 *
 * The server injects the runtime into every HTML file of an artifact, so `oaa` is always defined; you never add a
 * `<script>` for it yourself. The page runs in a sandbox (opaque origin): it cannot read the app's cookies, storage or
 * DOM and cannot call the app's HTTP API. Everything it may do on behalf of the person viewing it goes through the
 * capabilities below, and only the ones the artifact has declared (e.g. `{ "state": {}, "user": {} }`).
 *
 * ```js
 * const { artifact, theme } = await oaa.ready           // rejects with OaaError('unavailable') outside the app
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
  /** Milliseconds since the epoch. */
  updated_at: number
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
 */
export interface StateCap {
  /** True for visitors of a public link: they can read but every write rejects with `read_only`. */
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

/** Every capability by name, for `oaa.use`. */
export interface Capabilities {
  user: UserCap
  state: StateCap
  comments: CommentsCap
  assets: AssetsCap
  downloads: DownloadsCap
}

/**
 * Why a call failed:
 * - `unavailable`: not running inside the app (e.g. the content URL opened directly), or the connection was lost.
 * - `not_granted`: the capability was not declared, or the viewer may not do this.
 * - `read_only`: a write by a public visitor.
 * - `conflict`: `ifRev` did not match; `current` holds what is stored now.
 * - `not_found`, `too_large`, `rate_limited`, `invalid` (bad arguments), `failed` (anything else).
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
  /** For `conflict`: the entry currently stored (null when the key does not exist). */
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
   * (e.g. `comments` on a public link, or the page is not inside the app). Never rejects.
   */
  use<K extends keyof Capabilities>(name: K): Promise<Capabilities[K] | null>
  use(name: string): Promise<unknown | null>
  /** Called when the app switches between light and dark. Returns a function that removes the listener. */
  on(event: 'theme', cb: (theme: Theme) => void): () => void
  readonly OaaError: OaaErrorConstructor
}

declare global {
  /**
   * The artifact runtime. Also reports uncaught errors, unhandled promise rejections and blocked (CSP) loads of the
   * page to the app, where people can copy them to the agent.
   */
  var oaa: Oaa
}
