// 现成的适配器：网页用 createHttpAdapter（用看页面的人的会话调 /api/v1，docs/m1-contract.md §3、docs/m2-contract.md、
// docs/m3-contract.md §3 的 content），
// 公开链接页面用 createShareAdapter（只读，匿名访客，§4「公开链接」；工作区的数据库只能读作品声明了、又在分享范围里的）。
// 服务器的形状见 crates/oad-server/src/{api,collab,artifacts,dbs}.rs、crates/oad-core/src/comments.rs。
// 给页面的人不带邮箱：页面是 agent 写的、不可信的代码。
import type {
  AgentRequest,
  ContentFile,
  DatabaseQuery,
  DatabaseSchema,
  DbRow,
  DbRowPage,
  Peer,
  Person,
  Row,
  RowPage,
  RowQuery,
  StateEntry,
  Thread,
  UploadedAsset,
} from '../types.ts'
import { AdapterError } from './errors.ts'
import type { ArtifactHost, HostAdapter, PushedDbChange, PushedStateChange, PushedVersion, RoomConnection, RoomEvent } from './host.ts'

type Fetch = typeof fetch
type Json = any // 服务器的 JSON，逐个字段转换

export interface HttpAdapterOptions {
  /** 服务器的地址（如 `https://docs.example.com`）；不给 = 同源。路径自动加 `/api/v1`。 */
  baseUrl?: string
  artifactId: string
  /** 作品所在的工作区：`members()` 和 `me().role` 要用。不给就第一次用到时 GET /artifacts/{id} 查 */
  workspaceId?: string
  fetch?: Fetch
  /** room 用的 WebSocket（测试、Node 里传一个）；不给用全局的 */
  WebSocket?: typeof WebSocket
  /** 跨域嵌入（JWT）时 WebSocket 带不了 cookie 和 Authorization：每次连 room 时取一次，带在 `?token=` 上 */
  token?: () => string | null | undefined
  /** 网页的地址，拼数据库行的 `url`（`{appUrl}/p/{行}`）；不给用 baseUrl，再不给用当前页面的源 */
  appUrl?: string
  /**
   * room 被服务器用 4400–4499 的关闭码关掉了（不再重连）。4404（`not_found`）是作品没了、或者看的人已经没有权限
   * （docs/m5-contract.md §1.2）：宿主据此提示、拆掉作品（`<oaa-artifact>` 发 `oaa-error`）。
   */
  onRoomClosed?: (e: RoomClosed) => void
}

/** room 被服务器关掉、不再重连时给宿主的：`code` 是 `not_found`（4404）、`forbidden`（4403）、`unauthorized`（4401）…… */
export interface RoomClosed {
  code: string
  /** WebSocket 的关闭码（4400–4499） */
  closeCode: number
  reason: string
}

export interface ShareAdapterOptions {
  /** `/s/{token}` 里的 token */
  shareToken: string
  /** 带子页面的分享里的作品：它的 id（接口带 `?page=`） */
  page?: string
  /** 服务器的地址；不给 = 同源 */
  baseUrl?: string
  fetch?: Fetch
  /** 访客显示成什么；默认 `{ id: 'anonymous', name: 'Anonymous', kind: 'anonymous' }` */
  viewer?: Person
}

const enc = encodeURIComponent
const trim = (u?: string) => (u ?? '').replace(/\/+$/, '')
const nobody: Person = { id: '', name: '', kind: 'user', avatar: null, role: null }

export function toPerson(p: Json): Person | null {
  if (!p || typeof p !== 'object') return null
  return {
    id: String(p.id ?? ''),
    name: String(p.name ?? ''),
    kind: p.kind === 'agent' ? 'agent' : p.kind === 'anonymous' ? 'anonymous' : 'user',
    avatar: p.avatar ?? null,
    role: p.role ?? null,
  }
}

export function toEntry(e: Json): StateEntry {
  return {
    key: String(e.key),
    value: e.value,
    rev: Number(e.rev),
    created_by: toPerson(e.created_by),
    updated_at: Number(e.updated_at ?? 0),
    updated_by: toPerson(e.updated_by),
  }
}

/** 服务器的 Row（docs/m2-contract.md §1）→ 页面的 Row */
export function toRow(r: Json): Row {
  return {
    id: String(r.id),
    collection: String(r.collection ?? ''),
    data: r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : {},
    rev: Number(r.rev),
    created_at: Number(r.created_at ?? 0),
    created_by: toPerson(r.created_by),
    updated_at: Number(r.updated_at ?? 0),
    updated_by: toPerson(r.updated_by),
  }
}

/** ThreadView → Thread：锚点只给页面自己存的 `anchor.data`；删掉的评论不给。 */
export function toThread(t: Json): Thread {
  return {
    id: String(t.id),
    anchor: t.anchor?.data ?? null,
    resolved: t.resolved_at != null,
    comments: (t.comments ?? [])
      .filter((c: Json) => c.deleted_at == null)
      .map((c: Json) => ({
        id: String(c.id),
        author: toPerson(c.author) ?? { ...nobody },
        body: String(c.body ?? ''),
        created_at: Number(c.created_at ?? 0),
      })),
  }
}

/** 锚点是 `{ kind: 'request', … }` 的评论串 → agent 请求：第一条是请求，后面的是回复（docs/m2-contract.md §4） */
export function toRequest(t: Json): AgentRequest {
  const first = (t.comments ?? [])[0]
  const th = toThread(t)
  return {
    id: th.id,
    message: first && first.deleted_at == null ? String(first.body ?? '') : '',
    status: th.resolved ? 'done' : 'open',
    replies: th.comments.filter((c) => c.id !== String(first?.id)).map(({ author, body, created_at }) => ({ author, body, created_at })),
  }
}

/**
 * 工作区 SSE 的 `artifact.state`（`{ page_id, key, rev, value?, deleted?, created_by?, by }`）→ `host.pushState` 的参数。
 * 值太大没带时不给 entry，宿主自己去取。
 */
export function stateChangeFromEvent(e: Json): PushedStateChange {
  const by = toPerson(e.by)
  const key = String(e.key)
  if (e.deleted) return { key, entry: null, by }
  if (e.value === undefined) return { key, by }
  const entry: StateEntry = {
    key,
    value: e.value,
    rev: Number(e.rev),
    created_by: toPerson(e.created_by),
    updated_at: Number(e.updated_at ?? Date.now()),
    updated_by: by,
  }
  return { key, entry, by }
}

/**
 * 工作区 SSE 的 `artifact.db`（`{ page_id, collection, id, rev, deleted?, by }`）→ `host.pushDb` 的参数。
 * 事件里没有行的内容：删了 → `row: null`，不然不给 row，宿主自己去取（rev 不比推过的新就不取）。
 */
export function dbChangeFromEvent(e: Json): PushedDbChange {
  const c: PushedDbChange = { collection: String(e.collection), id: String(e.id), by: toPerson(e.by) }
  if (e.rev != null) c.rev = Number(e.rev)
  if (e.deleted) c.row = null
  // 服务器在行不大时（≤ 8 KB）把整行放在事件里：直接用，省一次请求，也不会在改和删挨得很近时取到删除后的状态
  else if (e.row && typeof e.row === 'object' && !Array.isArray(e.row)) c.row = toRow({ collection: e.collection, ...e.row })
  return c
}

/** 工作区 SSE 的 `artifact.version`（`{ page_id, seq, author }`）→ `host.pushVersion` 的参数 */
export function versionChangeFromEvent(e: Json): PushedVersion {
  return { version: Number(e?.seq ?? e?.version), by: toPerson(e?.author ?? e?.by) }
}

interface ReqOpts {
  /** 请求体是这个文件本身 */
  raw?: Blob
  type?: string
  /** 冲突时 `error.current` 怎么转（默认按状态条目） */
  current?: (x: Json) => unknown
}

/** 不是 2xx 的回答 → AdapterError（服务器的 `{ error: { code, message, current? } }`）。 */
function failure(r: Response, text: string, current: (x: Json) => unknown = toEntry): AdapterError {
  let j: Json = null
  try {
    j = text ? JSON.parse(text) : null
  } catch {
    j = null
  }
  const e = j?.error ?? j ?? {}
  const obj = e && typeof e === 'object'
  return new AdapterError(String(e.code ?? ''), String(e.message ?? `HTTP ${r.status}`), {
    status: r.status,
    // 版本冲突（发新版本时 base_version 不是最新版）：current 是最新版本号
    current: obj && 'current' in e ? (e.current ? current(e.current) : null) : obj && e.live_version != null ? Number(e.live_version) : undefined,
  })
}

async function go(f: Fetch | undefined, url: string, init: RequestInit): Promise<Response> {
  try {
    return await (f ?? fetch)(url, init)
  } catch (e) {
    throw new AdapterError('failed', `network error: ${(e as Error)?.message ?? e}`)
  }
}

/** 发请求；不是 2xx 时按服务器的 `{ error: { code, message, current? } }` 抛 AdapterError。 */
function requester(baseUrl: string, f: Fetch | undefined) {
  return async (method: string, path: string, body?: unknown, o: ReqOpts = {}): Promise<Json> => {
    const headers: Record<string, string> = { accept: 'application/json' }
    const init: RequestInit = { method, credentials: 'include', headers }
    if (o.raw) {
      init.body = o.raw
      headers['content-type'] = o.type || 'application/octet-stream'
    } else if (body !== undefined) {
      init.body = JSON.stringify(body)
      headers['content-type'] = 'application/json'
    }
    const r = await go(f, baseUrl + path, init)
    const text = r.status === 204 ? '' : await r.text()
    if (!r.ok) throw failure(r, text, o.current)
    try {
      return text ? JSON.parse(text) : null
    } catch {
      return null
    }
  }
}

const query = (q: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') s.set(k, String(v))
  const t = s.toString()
  return t ? '?' + t : ''
}
const rowQuery = (q: RowQuery = {}, page?: string) =>
  query({ where: q.where ? JSON.stringify(q.where) : undefined, order: q.order, limit: q.limit, cursor: q.cursor, page })
const rowPage = (j: Json): RowPage => ({ rows: (j?.rows ?? []).map(toRow), cursor: j?.cursor ?? j?.next_cursor ?? null })
const is404 = (e: unknown) => (e as AdapterError).status === 404 && (e as AdapterError).code !== 'capability_not_declared'

// ---- 工作区的数据库：网页（/api/v1/databases/…）和公开链接（/s/{token}/_/databases/…）的回答是同一个形状 ----

const titleKeyOf = (schema: Json): string | null => (schema?.props ?? []).find((p: Json) => p?.type === 'title')?.key ?? null

/** 库的信息（`{ page, schema, views }`）→ 页面的 DatabaseSchema */
function toSchema(j: Json): DatabaseSchema {
  return {
    props: (j?.schema?.props ?? []).map((p: Json) => ({
      key: String(p.key),
      name: String(p.name ?? ''),
      type: String(p.type ?? ''),
      ...(Array.isArray(p.options) ? { options: p.options } : {}),
      // 显示用的设置：页面按库里设的格式显示（金额、百分比、日期写法）
      ...(typeof p.format === 'string' ? { format: p.format } : {}),
      ...(typeof p.precision === 'number' ? { precision: p.precision } : {}),
      ...(typeof p.date_format === 'string' ? { date_format: p.date_format } : {}),
      ...(typeof p.prefix === 'string' ? { prefix: p.prefix } : {}),
    })),
    views: (j?.views ?? []).map((v: Json) => ({ id: String(v.id), name: String(v.name ?? ''), type: String(v.type ?? '') })),
  }
}

/** DatabaseQuery → 查询接口的正文；cursor 是下一段的 offset */
function queryBody(q: DatabaseQuery): { body: Record<string, unknown>; offset: number } {
  const offset = Math.max(0, parseInt(q.cursor ?? '0', 10) || 0)
  const body: Record<string, unknown> = { limit: q.limit ?? 100, offset }
  if (q.view) body.view_id = q.view
  if (q.filter !== undefined) body.filter = q.filter
  if (q.sort !== undefined) body.sorts = Array.isArray(q.sort) ? q.sort : [q.sort]
  return { body, offset }
}

/** 查询的回答 → DbRowPage。total：符合条件的总行数（页面据此显示“共 N 行”、判断要不要取全） */
function toRowPage(j: Json, offset: number, toDbRow: (r: Json) => DbRow): DbRowPage {
  const rows = (j?.rows ?? []).map(toDbRow)
  const next = offset + rows.length
  const total = Number(j?.total ?? 0)
  return { rows, cursor: rows.length && next < total ? String(next) : null, total }
}

/** 查出来的一行（`{ id, props, computed, updated_at? }`）→ DbRow；`url` 是这一行在哪儿打开 */
function toDbRow(r: Json, tk: string | null, url: string): DbRow {
  const props = { ...(r.props ?? {}), ...(r.computed ?? {}) }
  return {
    id: String(r.id),
    title: tk && props[tk] != null ? String(props[tk]) : '',
    props,
    url,
    updated_at: Number(r.updated_at ?? 0),
  }
}

/** 标题属性的 key：查询结果里没有表结构，按库记着（取表结构时更新） */
function titleKeys(info: (id: string) => Promise<Json>) {
  const keys = new Map<string, Promise<string | null>>()
  return {
    /** 取库的信息，顺便记下标题属性 */
    async info(id: string) {
      const j = await info(id)
      keys.set(id, Promise.resolve(titleKeyOf(j?.schema)))
      return j
    },
    of(id: string) {
      let p = keys.get(id)
      if (!p) {
        p = info(id).then(
          (j) => titleKeyOf(j?.schema),
          () => null,
        )
        keys.set(id, p)
      }
      return p
    },
  }
}

/** 服务器的房间消息 → RoomEvent（docs/m2-contract.md §2）。自己的连接号：`welcome`（或 peers 里的 `self`）。 */
function roomEvents(m: Json, last: { self?: string }): RoomEvent[] {
  if (!m || typeof m !== 'object') return []
  const out: RoomEvent[] = []
  const s = m.self ?? m.you
  const own = ['welcome', 'hello', 'self', 'joined'].includes(m.t) ? (m.conn ?? s?.conn ?? s) : m.t === 'peers' ? (s?.conn ?? s) : null
  if (own != null && typeof own !== 'object' && String(own) !== last.self) {
    last.self = String(own)
    out.push({ t: 'welcome', conn: String(own), person: toPerson(m.person ?? s?.person) })
  }
  const peer = (p: Json): Peer => ({ conn: String(p?.conn ?? ''), person: toPerson(p?.person) ?? { ...nobody }, data: p?.data ?? null })
  if (m.t === 'peers') out.push({ t: 'peers', peers: (Array.isArray(m.peers) ? m.peers : []).map(peer) })
  else if (m.t === 'broadcast') out.push({ t: 'broadcast', from: { conn: String(m.from?.conn ?? ''), person: toPerson(m.from?.person) ?? { ...nobody } }, data: m.data ?? null })
  else if (m.t === 'error') out.push({ t: 'error', code: String(m.code ?? 'failed'), ...(m.message ? { message: String(m.message) } : {}) })
  return out
}

/** 断线后第 n 次重连前等多久：1、2、4…30 秒 */
export const roomBackoff = (n: number) => Math.min(1000 * 2 ** n, 30_000)

const CLOSE_CODES: Record<number, string> = { 4400: 'bad_request', 4401: 'unauthorized', 4403: 'forbidden', 4404: 'not_found' }
/** 4400–4499：服务器不让连（和 y-websocket 一样不重连）。code 按关闭码定，没列出的用 reason（像个错误码时）。 */
export function roomClosedFor(closeCode: number, reason = ''): RoomClosed | null {
  if (!(closeCode >= 4400 && closeCode <= 4499)) return null
  const code = CLOSE_CODES[closeCode] ?? (/^[a-z][a-z_]*$/.test(reason) ? reason : 'closed')
  return { code, closeCode, reason }
}

/**
 * room 的 WebSocket（`/api/v1/artifacts/{id}/room`）：断线按 1、2、4…30 秒退避重连（收到 peers 才算连好，退避从头算），
 * 连上后重发最后一次 presence。服务器用 4400–4499 关掉时不再重连：给页面一条 `error`，再告诉宿主（onClosed）。
 */
function openRoom(
  url: string,
  WS: typeof WebSocket,
  token?: () => string | null | undefined,
  onClosed?: (e: RoomClosed) => void,
): RoomConnection {
  const cbs = new Set<(e: RoomEvent) => void>()
  let ws: WebSocket | null = null
  let closed = false
  let fails = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let presence: { data: unknown } | null = null
  let last: { self?: string } = {}
  const send = (m: unknown) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m))
  }
  const retry = () => {
    if (closed) return
    clearTimeout(timer)
    timer = setTimeout(connect, roomBackoff(fails++))
  }
  function connect() {
    if (closed) return
    const tk = token?.()
    let s: WebSocket
    try {
      s = new WS(tk ? `${url}${url.includes('?') ? '&' : '?'}token=${enc(tk)}` : url)
    } catch {
      return retry()
    }
    ws = s
    last = {}
    s.onopen = () => {
      if (ws === s && presence) send({ t: 'presence', data: presence.data })
    }
    s.onmessage = (ev) => {
      if (ws !== s) return
      let m: Json
      try {
        m = JSON.parse(String(ev.data))
      } catch {
        return
      }
      for (const e of roomEvents(m, last)) {
        if (e.t === 'peers') fails = 0
        for (const cb of cbs) cb(e)
      }
    }
    s.onclose = (ev?: CloseEvent) => {
      if (ws !== s) return
      ws = null
      const end = roomClosedFor(Number(ev?.code), String(ev?.reason ?? ''))
      if (!end) return retry()
      closed = true
      clearTimeout(timer)
      const e: RoomEvent = { t: 'error', code: end.code, ...(end.reason ? { message: end.reason } : {}) }
      for (const cb of cbs) cb(e)
      onClosed?.(end)
    }
    s.onerror = () => {} // 之后会 close
  }
  connect()
  return {
    on(cb) {
      cbs.add(cb)
      return () => void cbs.delete(cb)
    },
    presence(data) {
      presence = { data }
      send({ t: 'presence', data })
    },
    broadcast(data) {
      send({ t: 'broadcast', data })
    },
    close() {
      closed = true
      clearTimeout(timer)
      const s = ws
      ws = null
      s?.close()
    },
  }
}

/** SSE 的一段（空行隔开的几行）→ 事件名和 JSON 数据；没有数据、不是 JSON 的是 null。 */
function sseBlock(b: string): { event: string; data: Json } | null {
  let event = 'message'
  const data: string[] = []
  for (const line of b.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue
    const i = line.indexOf(':')
    const field = i < 0 ? line : line.slice(0, i)
    let v = i < 0 ? '' : line.slice(i + 1)
    if (v.startsWith(' ')) v = v.slice(1)
    if (field === 'event') event = v
    else if (field === 'data') data.push(v)
  }
  if (!data.length) return null
  try {
    return { event, data: JSON.parse(data.join('\n')) }
  } catch {
    return null
  }
}

/** 读 SSE：每个事件调一次 onEvent，返回 true 就不读了。读完（流结束）返回 false。 */
async function readSse(body: ReadableStream<Uint8Array>, onEvent: (event: string, data: Json) => boolean | void): Promise<boolean> {
  const reader = body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  try {
    for (;;) {
      const { value, done: end } = await reader.read()
      buf += end ? dec.decode() : dec.decode(value, { stream: true })
      const parts = buf.split(/\r?\n\r?\n/)
      buf = end ? '' : parts.pop()!
      for (const p of parts) {
        const e = sseBlock(p)
        if (e && onEvent(e.event, e.data)) return true
      }
      if (end) return false
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}

/** sample 的 SSE：`event: delta` 每段调 onToken，`event: done` 是全文，`event: error` 抛错。 */
async function readSample(body: ReadableStream<Uint8Array>, onToken: (t: string) => void): Promise<string> {
  let soFar = ''
  let done: string | undefined
  await readSse(body, (ev, j) => {
    if (ev === 'delta' && typeof j?.text === 'string' && j.text) {
      soFar += j.text
      onToken(j.text)
    } else if (ev === 'done') done = typeof j?.text === 'string' ? j.text : soFar
    else if (ev === 'error') throw new AdapterError(String(j?.code ?? 'failed'), String(j?.message ?? 'the model failed'))
    return done !== undefined
  })
  if (done !== undefined) return done
  throw new AdapterError('failed', 'the model stream ended early')
}

export function createHttpAdapter(opts: HttpAdapterOptions): HostAdapter {
  const api = trim(opts.baseUrl) + '/api/v1'
  const req = requester(api, opts.fetch)
  const art = `/artifacts/${enc(opts.artifactId)}`
  const page = `/pages/${enc(opts.artifactId)}`
  const here = (globalThis as { location?: Location }).location
  const app = trim(opts.appUrl) || trim(opts.baseUrl) || here?.origin || ''
  let ws: Promise<string> | undefined = opts.workspaceId ? Promise.resolve(opts.workspaceId) : undefined
  const workspace = () =>
    (ws ??= req('GET', art).then(
      (a) => String(a.workspace_id),
      (e) => {
        ws = undefined
        throw e
      },
    ))
  const stateUrl = (key: string, ifRev?: number) =>
    `${art}/state/${enc(key)}${ifRev === undefined ? '' : `?if_rev=${ifRev}`}`
  const threadsRaw = async (): Promise<Json[]> => (await req('GET', `${page}/comments?resolved=all`)).threads ?? []
  const threads = async (): Promise<Thread[]> => (await threadsRaw()).map(toThread)
  const rows = (col: string) => `${art}/db/${enc(col)}`
  const row = (col: string, id: string) => `${rows(col)}/${enc(id)}`
  const withRev = (data: Record<string, unknown>, ifRev?: number) => (ifRev === undefined ? { data } : { data, if_rev: ifRev })
  const cur = { current: toRow }
  // 作品里的路径：每一段单独编码（服务器的路由是 /files/{*path}）
  const fileUrl = (path: string, version: number) => `${art}/files/${path.split('/').map(enc).join('/')}?version=${version}`

  // 工作区的数据库
  const dbUrl = (id: string) => `/databases/${enc(id)}`
  const tks = titleKeys((id) => req('GET', dbUrl(id)))
  const rowOf = (r: Json, tk: string | null) => toDbRow(r, tk, `${app}/p/${enc(String(r.id))}`)
  /** 写完后取这一行：先取 seq 之后改了的（一般就是这一行），没有再取全部 */
  const fetchRow = async (id: string, rowId: string, seq: unknown): Promise<DbRow> => {
    const since = typeof seq === 'number' && seq > 0 ? `?since=${seq - 1}` : ''
    const find = async (q: string) => ((await req('GET', `${dbUrl(id)}/rows${q}`))?.rows ?? []).find((x: Json) => x?.id === rowId)
    const r = (await find(since)) ?? (since ? await find('') : undefined)
    if (!r) throw new AdapterError('not_found', 'row not found', { status: 404 })
    return rowOf(r, await tks.of(id))
  }

  return {
    async me() {
      const [j, w] = await Promise.all([req('GET', '/me'), workspace().catch(() => undefined)])
      const u = j.user
      return {
        id: String(u.id),
        name: String(u.name ?? ''),
        kind: u.kind === 'agent' ? 'agent' : 'user',
        avatar: u.avatar ?? null,
        role: (j.workspaces ?? []).find((x: Json) => x.id === w)?.role ?? null,
      }
    },
    async members() {
      const j = await req('GET', `/workspaces/${enc(await workspace())}/members`)
      return [
        ...(j.members ?? []).map((m: Json) => ({
          id: String(m.user.id),
          name: String(m.user.name ?? ''),
          kind: 'user' as const,
          avatar: m.user.avatar ?? null,
          role: m.role ?? null,
        })),
        ...(j.agents ?? [])
          .filter((a: Json) => a.revoked_at == null)
          .map((a: Json) => ({ id: String(a.id), name: String(a.name ?? ''), kind: 'agent' as const, avatar: null, role: null })),
      ]
    },
    async stateGet(key) {
      try {
        return toEntry(await req('GET', stateUrl(key)))
      } catch (e) {
        if (is404(e)) return null
        throw e
      }
    },
    async stateSet(key, value, ifRev) {
      return toEntry(await req('PUT', stateUrl(key), ifRev === undefined ? { value } : { value, if_rev: ifRev }))
    },
    async stateDelete(key, ifRev) {
      await req('DELETE', stateUrl(key, ifRev))
    },
    async stateList(prefix) {
      return ((await req('GET', `${art}/state?prefix=${enc(prefix)}`)).entries ?? []).map(toEntry)
    },
    commentsList: threads,
    async commentCreate(body, anchor) {
      return toThread(await req('POST', `${page}/comments`, anchor === undefined ? { body } : { body, anchor: { data: anchor } }))
    },
    async commentReply(threadId, body) {
      // 回复接口只回这条评论（CommentView）：再取一次整串
      await req('POST', `/threads/${enc(threadId)}/comments`, { body })
      const t = (await threads()).find((x) => x.id === threadId)
      if (!t) throw new AdapterError('not_found', 'thread not found')
      return t
    },
    async commentResolve(threadId, resolved) {
      return toThread(await req('PATCH', `/threads/${enc(threadId)}`, { resolved }))
    },
    async upload(file, name): Promise<UploadedAsset> {
      const n = name || (file as File).name || 'file'
      const a = await req('POST', `${art}/assets?name=${enc(n)}`, undefined, { raw: file, type: file.type })
      return { id: String(a.id), url: String(a.url), name: String(a.name ?? n), size: Number(a.size ?? file.size), mime: String(a.mime ?? file.type) }
    },

    // ---- db（docs/m2-contract.md §1） ----
    async dbList(col, q) {
      return rowPage(await req('GET', rows(col) + rowQuery(q)))
    },
    async dbGet(col, id) {
      try {
        return toRow(await req('GET', row(col, id)))
      } catch (e) {
        if (is404(e)) return null
        throw e
      }
    },
    async dbInsert(col, data, id) {
      return toRow(await req('POST', rows(col), id === undefined ? { data } : { data, id }, cur))
    },
    async dbUpdate(col, id, patch, ifRev) {
      return toRow(await req('PATCH', row(col, id), withRev(patch, ifRev), cur))
    },
    async dbReplace(col, id, data, ifRev) {
      return toRow(await req('PUT', row(col, id), withRev(data, ifRev), cur))
    },
    async dbDelete(col, id, ifRev) {
      await req('DELETE', row(col, id) + (ifRev === undefined ? '' : `?if_rev=${ifRev}`), undefined, cur)
    },

    // ---- room（§2） ----
    room() {
      const u = new URL(`${api}${art}/room`, here?.href ?? 'http://localhost/')
      u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
      const WS = opts.WebSocket ?? (globalThis as { WebSocket?: typeof WebSocket }).WebSocket
      if (!WS) throw new AdapterError('unavailable', 'WebSocket is not available')
      return openRoom(u.href, WS, opts.token, opts.onRoomClosed)
    },

    // ---- databases（§3）：现有的 /databases/{id}/… 接口，用看的人自己的权限 ----
    async dbOpen(id) {
      try {
        const j = await tks.info(id)
        return { id: String(j?.page?.id ?? id), title: String(j?.page?.title ?? '') }
      } catch (e) {
        const s = (e as AdapterError).status
        if (s === 403 || s === 404) return null
        throw e
      }
    },
    async dbSchema(id): Promise<DatabaseSchema> {
      return toSchema(await tks.info(id))
    },
    async dbQuery(id, q) {
      const { body, offset } = queryBody(q)
      const [j, tk] = await Promise.all([req('POST', `${dbUrl(id)}/query`, body), tks.of(id)])
      return toRowPage(j, offset, (r) => rowOf(r, tk))
    },
    async dbAdd(id, props) {
      const j = await req('POST', `${dbUrl(id)}/rows`, { rows: [{ props }] })
      return fetchRow(id, String(j?.ids?.[0]), j?.seq)
    },
    async dbRowUpdate(id, rowId, props) {
      const j = await req('PATCH', `${dbUrl(id)}/rows`, { ops: [{ row_id: rowId, set: props }] })
      return fetchRow(id, rowId, j?.seq)
    },

    // ---- agent（§4）：一次请求就是作品上锚点 kind 为 request 的一个评论串 ----
    async agentSend(message, data) {
      const t = await req('POST', `${page}/comments`, { body: message, anchor: { data: { kind: 'request', data: data ?? null } } })
      return { id: String(t?.id) }
    },
    async agentRequests() {
      return (await threadsRaw())
        .filter((t) => t?.anchor?.data?.kind === 'request')
        .sort((a, b) => Number(b.created_at ?? 0) - Number(a.created_at ?? 0))
        .slice(0, 50)
        .map(toRequest)
    },

    // ---- content（docs/m3-contract.md §3）：现有的读文件、文件清单、发新版本接口 ----
    async contentRead(path, version) {
      const r = await go(opts.fetch, api + fileUrl(path, version), { method: 'GET', credentials: 'include', headers: { accept: '*/*' } })
      const text = await r.text()
      if (!r.ok) throw failure(r, text)
      return text
    },
    async contentList(version): Promise<ContentFile[]> {
      const j = await req('GET', `${art}/files?version=${version}`)
      return (j?.files ?? [])
        .map((f: Json) => ({ path: String(f.path), size: Number(f.size ?? 0), mime: String(f.mime ?? '') }))
        .sort((a: ContentFile, b: ContentFile) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    },
    async contentSave(files, o) {
      const body: Record<string, unknown> = { base_version: o.base, mode: 'patch', files: files.map((f) => ({ path: f.path, content: f.content })) }
      if (o.remove?.length) body.remove = o.remove
      if (o.label) body.label = o.label
      const v = await req('POST', `${art}/versions`, body)
      return { version: Number(v?.seq ?? v?.version) }
    },

    // ---- sample（§5） ----
    async sample(r, onToken) {
      const body: Record<string, unknown> = {}
      if (r.prompt !== undefined) body.prompt = r.prompt
      if (r.messages) body.messages = r.messages
      if (r.system !== undefined) body.system = r.system
      if (r.images?.length) body.images = r.images
      if (r.maxTokens !== undefined) body.max_tokens = r.maxTokens
      if (!onToken) return String((await req('POST', `${art}/sample`, body))?.text ?? '')
      body.stream = true
      const res = await go(opts.fetch, `${api}${art}/sample`, {
        method: 'POST',
        credentials: 'include',
        headers: { accept: 'text/event-stream', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw failure(res, await res.text())
      if (!/event-stream/i.test(res.headers.get('content-type') ?? '') || !res.body) {
        // 服务器没按流式回：整段当一次
        let t = ''
        try {
          t = String(JSON.parse(await res.text())?.text ?? '')
        } catch {
          t = ''
        }
        if (t) onToken(t)
        return t
      }
      return readSample(res.body, onToken)
    },
  }
}

export function createShareAdapter(opts: ShareAdapterOptions): HostAdapter {
  const share = `${trim(opts.baseUrl)}/s/${enc(opts.shareToken)}`
  const req = requester(`${share}/_`, opts.fetch)
  const viewer: Person = opts.viewer ?? { id: 'anonymous', name: 'Anonymous', kind: 'anonymous', avatar: null, role: null }
  const pg = opts.page
  const list = async (prefix: string) =>
    ((await req('GET', `/state?prefix=${enc(prefix)}${pg ? `&page=${enc(pg)}` : ''}`)).entries ?? []).map(toEntry)
  const readOnly = () => Promise.reject(new AdapterError('read_only', 'read-only: this page is viewed through a public link'))
  // databases：只读，只有作品声明了、又在这个分享范围里的库（服务器挡别的，一律 404）
  const dbUrl = (id: string) => `/databases/${enc(id)}`
  const tks = titleKeys((id) => req('GET', dbUrl(id) + query({ page: pg })))
  // 行在分享页里打开（`/s/{token}/{行}`）；网页的 `/p/…` 访客打不开
  const here = (globalThis as { location?: Location }).location
  const origin = opts.baseUrl ? '' : (here?.origin ?? '')
  const rowOf = (r: Json, tk: string | null) => toDbRow(r, tk, `${origin}${share}/${enc(String(r.id))}`)
  return {
    readonly: true,
    me: async () => ({ ...viewer }),
    members: async () => [],
    stateGet: async (key) => (await list(key)).find((e: StateEntry) => e.key === key) ?? null,
    stateSet: readOnly,
    stateDelete: readOnly,
    stateList: list,
    // db：只有 read: all 的集合能读（服务器挡别的）
    async dbList(col, q) {
      return rowPage(await req('GET', `/db/${enc(col)}${rowQuery(q, pg)}`))
    },
    async dbGet(col, id) {
      try {
        return toRow(await req('GET', `/db/${enc(col)}/${enc(id)}${query({ page: pg })}`))
      } catch (e) {
        if (is404(e)) return null
        throw e
      }
    },
    // databases（只读）：没有 dbAdd、dbRowUpdate，宿主对只读适配器的写一律回 read_only
    async dbOpen(id) {
      try {
        const j = await tks.info(id)
        return { id: String(j?.page?.id ?? id), title: String(j?.page?.title ?? '') }
      } catch (e) {
        if ((e as AdapterError).status === 404) return null
        throw e
      }
    },
    async dbSchema(id) {
      return toSchema(await tks.info(id))
    },
    async dbQuery(id, q) {
      const { body, offset } = queryBody(q)
      const [j, tk] = await Promise.all([req('POST', `${dbUrl(id)}/query${query({ page: pg })}`, body), tks.of(id)])
      return toRowPage(j, offset, (r) => rowOf(r, tk))
    },
    // content（只读）：服务器只给最新版的、作品自己的文件（类型作品只有 content.root 下的），version 不看；
    // 不列文件（list 是空的）。没有 contentSave：宿主给的 content 能力 editable 是 false
    async contentRead(path) {
      const r = await go(opts.fetch, `${share}/_/content/${path.split('/').map(enc).join('/')}${query({ page: pg })}`, {
        method: 'GET',
        credentials: 'include',
        headers: { accept: '*/*' },
      })
      const text = await r.text()
      if (!r.ok) throw failure(r, text)
      return text
    },
    async contentList() {
      return []
    },
  }
}

/** connectShareEvents 的参数。 */
export interface ShareEventsOptions {
  /** `/s/{token}` 里的 token */
  shareToken: string
  /** 带子页面的分享里的作品：它的 id */
  page?: string
  /** 服务器的地址；不给 = 同源 */
  baseUrl?: string
  /** 事件推给它（createArtifactHost 建的宿主） */
  host: Pick<ArtifactHost, 'pushState' | 'pushDb' | 'pushDatabase' | 'pushVersion' | 'pushResync'>
  /** 页面打开时的版本（作品页给的 `artifact.version`）：比它新的版本来了才调 onVersion */
  version?: number
  /** 作品有了比 `version` 新的版本（标题栏提示“有新版本”用） */
  onVersion?: (version: number) => void
  fetch?: Fetch
  /** 第 n 次重连前等多久（毫秒）；默认 1 秒起翻倍、最多 30 秒，加一点随机 */
  backoff?: (attempt: number) => number
}

export interface ShareEvents {
  /** 断开，不再重连 */
  close(): void
}

const backoffMs = (n: number) => Math.min(30_000, 1000 * 2 ** Math.min(n, 5)) * (0.75 + Math.random() * 0.5)

/**
 * 公开链接的实时事件（`GET /s/{token}/_/events?page=`，SSE）连到宿主：状态、作品数据、库、新版本推给页面
 * （`state.subscribe`、`db.subscribe`、`databases` 的 `subscribe`、`content.onVersion`）。事件里只有“什么变了”
 * （键、行、库、版本号），没有值、没有是谁：宿主经公开接口自己重读（读到的照样是遮过的）。
 * 断了自动重连（重连后让宿主把订阅的都重读一遍，`pushResync`）；连满了（429）按 `Retry-After` 再来；
 * 分享没了（404）就不连了。
 */
export function connectShareEvents(opts: ShareEventsOptions): ShareEvents {
  const url = `${trim(opts.baseUrl)}/s/${enc(opts.shareToken)}/_/events${query({ page: opts.page })}`
  const h = opts.host
  const wait = opts.backoff ?? backoffMs
  let known = Number(opts.version) || 0
  // database 事件的 seq：服务器不给库自己的（那是库总共改了几次），这里自己数，只增不减
  let seq = 0
  let closed = false
  let ctl: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let attempt = 0
  let connected = false

  function onEvent(name: string, d: Json) {
    switch (name) {
      case 'version': {
        const v = Number(d?.version)
        if (!Number.isFinite(v) || v <= 0) return
        h.pushVersion({ version: v, by: null })
        if (v > known) {
          known = v
          opts.onVersion?.(v)
        }
        return
      }
      case 'state':
        if (typeof d?.key === 'string') h.pushState({ key: d.key, by: null })
        return
      case 'db':
        if (typeof d?.collection !== 'string' || typeof d?.id !== 'string') return
        if (d.deleted) h.pushDb({ collection: d.collection, id: d.id, row: null, by: null })
        else h.pushDb({ collection: d.collection, id: d.id, ...(typeof d.rev === 'number' ? { rev: d.rev } : {}), by: null })
        return
      case 'database':
        if (typeof d?.id === 'string') h.pushDatabase(d.id, ++seq)
        return
      case 'resync':
        h.pushResync()
        return
    }
  }

  function later(ms: number) {
    if (closed) return
    timer = setTimeout(() => {
      timer = null
      void connect()
    }, ms)
  }

  async function connect() {
    if (closed) return
    ctl = new AbortController()
    let r: Response
    try {
      r = await (opts.fetch ?? fetch)(url, { method: 'GET', credentials: 'include', headers: { accept: 'text/event-stream' }, signal: ctl.signal })
    } catch {
      return later(wait(attempt++))
    }
    if (r.status === 404 || r.status === 410) return void r.body?.cancel().catch(() => {})
    if (!r.ok || !r.body) {
      r.body?.cancel().catch(() => {})
      const after = Number(r.headers.get('retry-after'))
      return later(Number.isFinite(after) && after > 0 ? after * 1000 : wait(attempt++))
    }
    // 重连上了：断开的时候可能落下了事件，让宿主把订阅的都重读一遍
    if (connected) h.pushResync()
    connected = true
    attempt = 0
    try {
      await readSse(r.body, (ev, d) => {
        onEvent(ev, d)
        return closed
      })
    } catch {
      // 断了
    }
    // 服务器结束了这条流（分享撤了、作品不在分享里了也是这样）：再连一次，404 就不连了
    later(wait(attempt++))
  }

  void connect()
  return {
    close() {
      closed = true
      if (timer) clearTimeout(timer)
      ctl?.abort()
    },
  }
}
