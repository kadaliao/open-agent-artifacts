// 宿主桥（docs/m1-contract.md §5「宿主桥」，M2 的能力见 docs/m2-contract.md §6）：网页（和公开链接页面）用它把能力
// 交给沙箱 iframe 里的作品页面。
//
// 握手：只认 `event.source === iframe.contentWindow`、频道对得上的 hello；每个 hello 建一个 MessageChannel。
// 页面每次加载带一个新的 nonce：nonce 一样的是重发（不再建连接），不一样就是页面重新加载了（旧连接作废）。
// iframe 的 load：从上次 load 到这次都没收到 hello，说明新页面没有运行时（或还没握手），旧连接作废；
// 收到过就留着（新页面的 hello 常常比 load 先到，不能在 load 里一律关掉）。
//
// 房间（room）是宿主级的：一个宿主最多一条房间连接，应用的顶栏（onPeers）和页面共用；页面重新加载不断开，
// 页面走了就把它设过的 presence 清掉。宿主 dispose 时关掉。
//
// content（docs/m3-contract.md §3）：宿主记着作品已知的最新版本号（latest：票据的版本、pushVersion、自己 save 出来的、
// 冲突里服务器说的最新版）。看的是最新版时 read / list 读 latest，看旧版本时一直读那一版；每个连接记着页面手里内容的版本
// （read / save 之后变），save 拿它当 base_version，所以页面没重读就存会冲突，不会盖掉别人的版本。
// onVersion：推过的最大版本号（notified）之后的才推，自己 save 出来的先推（在回答之后），SSE 再来同一个版本就不推了。
import { isBenignPageError, METHODS, WRITE_METHODS, type ConnectInfo, type PageEventMessage, type RequestMessage, type RoomPush } from '../protocol.ts'
import type {
  AgentRequest,
  ArtifactInfo,
  ContentFile,
  ContentInput,
  DatabaseQuery,
  DatabaseSchema,
  DbRow,
  DbRowPage,
  Peer,
  Person,
  RoomSelf,
  Row,
  RowChange,
  RowPage,
  RowQuery,
  RowRule,
  SampleMessage,
  StateChange,
  StateEntry,
  StateRule,
  Theme,
  Lang,
  Thread,
  UploadedAsset,
} from '../types.ts'
import { AdapterError, oaaCode, toWire } from './errors.ts'

/** 房间连接给宿主的消息：适配器把服务器的消息整理成这几种。 */
export type RoomEvent =
  /** 自己这条连接（连上、重连后；服务器没说时宿主用 `{ conn: '', person: viewer }`） */
  | { t: 'welcome'; conn: string; person?: Person | null }
  /** 房间里的全部连接（含自己）：进出、presence 变化、重连后 */
  | { t: 'peers'; peers: Peer[] }
  | { t: 'broadcast'; from: RoomSelf; data: unknown }
  /** 服务器回的错（`rate_limited`、`too_large`、`room_full`…） */
  | { t: 'error'; code: string; message?: string }

/** `HostAdapter.room()` 给的房间连接。断线重连由它自己管（重连后重发最后一次 presence）。 */
export interface RoomConnection {
  /** 收消息；返回取消函数 */
  on(cb: (e: RoomEvent) => void): () => void
  /** 覆盖自己的 presence（断线时记着，连上后发） */
  presence(data: unknown): void
  /** 发给房间里的其他连接（断线时丢掉） */
  broadcast(data: unknown): void
  close(): void
}

/** `HostAdapter.sample` 的请求：`prompt` 和 `messages` 给一个。 */
export interface SampleRequest {
  prompt?: string
  messages?: SampleMessage[]
  system?: string
  images?: string[]
  maxTokens?: number
}

/** 宿主怎么读写数据：网页用 createHttpAdapter，公开链接用 createShareAdapter，测试用内存里的。 */
export interface HostAdapter {
  me(): Promise<Person>
  members(): Promise<Person[]>
  stateGet(key: string): Promise<StateEntry | null>
  stateSet(key: string, value: unknown, ifRev?: number): Promise<StateEntry>
  stateDelete(key: string, ifRev?: number): Promise<void>
  stateList(prefix: string): Promise<StateEntry[]>
  /** 没有评论的四个方法 → 页面拿不到 comments 能力 */
  commentsList?(): Promise<Thread[]>
  commentCreate?(body: string, anchor?: unknown): Promise<Thread>
  commentReply?(threadId: string, body: string): Promise<Thread>
  commentResolve?(threadId: string, resolved: boolean): Promise<Thread>
  /** 没有 → 页面拿不到 assets 能力 */
  upload?(file: Blob, name?: string): Promise<UploadedAsset>

  // ---- M2 的能力：方法都是可选的，没有就拿不到对应的能力 ----

  /** db：没有 dbList、dbGet → 拿不到 db。写的四个方法缺了的，对应的调用回 not_granted */
  dbList?(collection: string, q: RowQuery): Promise<RowPage>
  /** 没有这一行 → null */
  dbGet?(collection: string, id: string): Promise<Row | null>
  dbInsert?(collection: string, data: Record<string, unknown>, id?: string): Promise<Row>
  /** 浅合并，值为 null 的字段删掉 */
  dbUpdate?(collection: string, id: string, patch: Record<string, unknown>, ifRev?: number): Promise<Row>
  dbReplace?(collection: string, id: string, data: Record<string, unknown>, ifRev?: number): Promise<Row>
  dbDelete?(collection: string, id: string, ifRev?: number): Promise<void>
  /** room：宿主只在作品声明了 room 时调，一个宿主最多调一次 */
  room?(): RoomConnection
  /** databases（工作区的数据库）：没有 dbOpen、dbSchema、dbQuery → 拿不到。看的人没权限 → null */
  dbOpen?(id: string): Promise<{ id: string; title: string } | null>
  dbSchema?(id: string): Promise<DatabaseSchema>
  dbQuery?(id: string, q: DatabaseQuery): Promise<DbRowPage>
  dbAdd?(id: string, props: Record<string, unknown>): Promise<DbRow>
  dbRowUpdate?(id: string, rowId: string, props: Record<string, unknown>): Promise<DbRow>
  /** agent：两个都要有 */
  agentSend?(message: string, data?: unknown): Promise<{ id: string }>
  agentRequests?(): Promise<AgentRequest[]>
  /** sample：给了 onToken 就流式，每来一段调一次；resolve 全文 */
  sample?(req: SampleRequest, onToken?: (text: string) => void): Promise<string>

  // ---- M3 的 content（docs/m3-contract.md §3） ----

  /** content：没有 contentRead、contentList → 拿不到。读某一版的一个文件（文本）；没有这个文件 → 抛 not_found */
  contentRead?(path: string, version: number): Promise<string>
  /** 某一版里作品自己的文件 */
  contentList?(version: number): Promise<ContentFile[]>
  /**
   * 在 `base` 那一版上发新版本（patch：没提到的文件保留），作者是看的人。`base` 不是最新版 → 抛冲突
   * （`version_conflict` / `conflict`），`current` 是最新版本号。没有这个方法 → `editable` 是 false，save 回 not_granted
   */
  contentSave?(files: ContentInput[], opts: { base: number; remove?: string[]; label?: string }): Promise<{ version: number }>

  /**
   * 只读（公开链接的访客）：写的方法一律 read_only；room、agent、sample 不提供；databases 只能读
   * （适配器有 dbOpen、dbSchema、dbQuery 时，宿主照 info.databases 给，add / update 回 read_only）
   */
  readonly?: boolean
}

/** 集合的规则（声明里的 `db.collections.<名字>`）。 */
export interface CollectionRules {
  read?: RowRule
  write?: RowRule
}

/**
 * 共享状态的写入规则（声明里的 `state.write`、`state.rules`，docs/m1-contract.md §9）：一个键按 `rules` 里最长的前缀，
 * 没有对得上的用 `write`。服务器按它检查；宿主只用来算 `StateCap.readonly`。
 */
export interface StateRules {
  write: StateRule
  /** 键的前缀 → 规则 */
  rules: Record<string, StateRule>
}

export interface HostInfo {
  artifact: ArtifactInfo
  theme: Theme
  /** 网页的界面语言（M4）；不给时页面按 navigator.language 猜 */
  lang?: Lang
  /** 作品声明的能力（`Object.keys(artifact.capabilities)`；`capabilityInfo()` 能一起算出 state、db、databases） */
  capabilities: string[]
  /** 看的人；`role` 是工作区角色，`viewer` 表示没有编辑权限（和 `state` 一起算 `StateCap.readonly`） */
  viewer: Person
  /** agent 能力的目标 agent（`ArtifactView.agent`）；没有 → 页面拿不到 agent */
  agent?: Person | null
  /** 服务器的功能（`ArtifactView.features`）；`sample: false` 或没给 → 页面拿不到 sample */
  features?: { sample: boolean }
  /** 声明里的 `databases`；没有 → 页面拿不到 databases（只能访问这里列出的库） */
  databases?: { ids: string[]; write: boolean } | null
  /** 声明里的 `db.collections`：宿主先挡掉没列出的集合（服务器也会挡）；没给就不预先检查 */
  db?: Record<string, CollectionRules> | null
  /**
   * 声明里 state 的写入规则。`viewer.role` 是 `viewer` 而规则里没有 own / all 时 `StateCap.readonly` 是 true。
   * 没给就不知道规则：只有公开访客是只读。宿主不预先挡写入（服务器挡，403 → `not_granted`）。
   */
  state?: StateRules | null
  /**
   * content 能力用：类型作品的主内容文件（类型 type.json 里的 `content.index`，如 `content/board.json`），
   * `read()` 不给路径时读它。没给（自由作品）：读 `index.html`。
   */
  content?: { index?: string | null } | null
}

export interface ArtifactHostOptions {
  iframe: HTMLIFrameElement
  /** 票据接口给的 channel */
  channel: string
  info: HostInfo
  adapter: HostAdapter
  /** 页面没处理的错误、被 CSP 挡下的加载 */
  onPageError?: (e: { message: string; stack?: string }) => void
  /**
   * M5（docs/m5-contract.md §6）：给了就在 connect 里要 autoHeight，页面的高度变了（运行时节流 100ms）调它，
   * 参数是取整后的像素。`<oaa-artifact height="auto">` 用；网页的作品页不给。
   */
  onResize?: (height: number) => void
  /**
   * 页面要下载文件（downloads.save）时先调它：返回 false 就不在宿主页面里下载（宿主自己处理）。
   * `<oaa-artifact>` 用它发 `oaa-download`（可以 preventDefault）。不给就直接下载。
   */
  onDownload?: (file: { blob: Blob; filename: string; mime: string }) => boolean | void
}

/** pushState 的参数：`entry` 不给（或 entry 里没有 value，比如 SSE 里的值太大没带）时宿主自己 stateGet。 */
export interface PushedStateChange {
  key: string
  entry?: StateEntry | (Omit<StateEntry, 'value'> & { value?: unknown }) | null
  by?: Person | null
}

/** pushVersion 的参数（`versionChangeFromEvent(e)`）：作品有了第 `version` 版，`by` 是谁发的 */
export interface PushedVersion {
  version: number
  by?: Person | null
}

/** pushDb 的参数：删了给 `row: null`（或 `deleted: true`）；`row` 不给时宿主自己 dbGet（`rev` 不比推过的新就不取）。 */
export interface PushedDbChange {
  collection: string
  id: string
  rev?: number
  deleted?: boolean
  row?: Row | null
  by?: Person | null
}

export interface ArtifactHost {
  setTheme(theme: Theme): void
  /** 网页切换了界面语言 */
  setLang(lang: Lang): void
  /** 收到 SSE `artifact.state` 时调用 */
  pushState(change: PushedStateChange): void
  /** 收到评论相关的 SSE 时调用：订阅了评论的页面会拿到新的列表，订阅了 agent 请求的页面会收到通知 */
  pushComments(): void
  /** 收到 SSE `artifact.db` 时调用（`dbChangeFromEvent(e)`） */
  pushDb(change: PushedDbChange): void
  /** 收到 SSE `db.changed { db_id, seq }` 时调用：页面订阅了这个库的会收到 `{ seq }` */
  pushDatabase(dbId: string, seq: number): void
  /** 收到 SSE `artifact.version` 时调用（`versionChangeFromEvent(e)`）：订阅了 content.onVersion 的页面会收到 */
  pushVersion(change: PushedVersion): void
  /**
   * 事件可能落下了（事件流断开重连了、服务器说 `resync`）：页面订阅的重读一遍，变了的推给页面。状态按订阅的前缀
   * 整个重读（删了的也推）；作品数据按订阅的集合读最近改过的 100 行；订阅的库各推一次。推过的同一个 rev 不再推。
   */
  pushResync(): void
  /**
   * 正在看这个作品的人（作品声明了 room、适配器支持时）：和页面共用一条房间连接。已经知道的马上给一次，
   * 之后每次变化再给。返回取消函数；没有 room 时什么都不做。
   */
  onPeers(cb: (peers: Peer[]) => void): () => void
  /** 拆掉：移除监听、关掉端口和房间连接（页面会收到 disconnect，之后新建的宿主还能接上） */
  dispose(): void
}

interface Conn {
  port: MessagePort
  nonce?: string
  /** 订阅号 → 前缀 */
  subs: Map<number, string>
  comments: boolean
  refreshing: boolean
  again: boolean
  /** 已经推给页面的每个键的 rev（0 = 删了），去掉重复、过时的推送 */
  seen: Map<string, number>
  /** db：订阅号 → 集合；推过的行（`集合\n行`）的 rev */
  rowSubs: Map<number, string>
  rowSeen: Map<string, number>
  /** databases：订阅号 → 库；推过的 seq */
  dbSubs: Map<number, string>
  dbSeen: Map<string, number>
  agent: boolean
  /** 进了房间（room.join） */
  room: boolean
  /** 设过 presence：页面走了要清掉 */
  presence: boolean
  /** 订阅了 content.onVersion */
  content: boolean
  /** 页面手里内容的版本：save 的 base_version */
  cv: number
}

type Params = Record<string, unknown>

const isBlob = (x: unknown): x is Blob =>
  !!x && typeof x === 'object' && typeof (x as Blob).arrayBuffer === 'function' && typeof (x as Blob).size === 'number'

// 不在应用的源里造能渲染的 object URL（下载属性之外的兜底）
const ACTIVE = /^\s*(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml|text\/xsl)\b/i

/** 集合名、行 id：1–64 个 `[A-Za-z0-9_-]`（docs/m2-contract.md §1） */
const NAME = /^[A-Za-z0-9_-]{1,64}$/
/** room 的消息上限（服务器也查）：presence 4 KB、broadcast 16 KB */
const PRESENCE_MAX = 4 * 1024
const BROADCAST_MAX = 16 * 1024
/** 页面 room.join 时最多等多久第一份 peers */
const JOIN_WAIT = 3000
/** list / query 一次最多几行 */
const MAX_LIMIT = 500

/** autoHeight：页面报的高度最多当这么高（像素） */
const MAX_HEIGHT = 1_000_000

/** 作品里的路径（content 能力）：宿主只挡明显不对的，规则（content.root、保留路径）服务器查 */
const MAX_PATH = 512

/** 下载的文件名：只留最后一段，去掉控制字符、方向控制符、Windows 不认的字符和首尾的点、空白，最多 200 字。 */
export function sanitizeFilename(name: unknown, fallback = 'download'): string {
  let s = String(name ?? '').normalize('NFC')
  s = s.split(/[\\/]/).pop() ?? ''
  s = s.replace(/[\u0000-\u001f\u007f-\u009f<>:"|?*​-‏‪-‮⁦-⁩﻿]/g, '_')
  s = s.replace(/^[\s.]+|[\s.]+$/g, '')
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = '_' + s
  const chars = Array.from(s)
  if (chars.length > 200) {
    const ext = /\.[^.]{1,16}$/.exec(s)?.[0] ?? ''
    s = chars.slice(0, 200 - ext.length).join('') + ext
  }
  return s || fallback
}

const STATE_RULES: readonly string[] = ['editors', 'own', 'all']
const stateRule = (v: unknown): StateRule | undefined => (STATE_RULES.includes(v as string) ? (v as StateRule) : undefined)

/**
 * 作品的能力声明（`ArtifactView.capabilities`：对象，或名字数组）→ HostInfo 的 `capabilities`、`state`、`db`、`databases`。
 * 网页和公开链接页面建宿主时可以直接用：`info: { …, ...capabilityInfo(artifact.capabilities) }`。
 */
export function capabilityInfo(declared: unknown): Pick<HostInfo, 'capabilities' | 'state' | 'db' | 'databases'> {
  const o: Record<string, any> = Array.isArray(declared)
    ? Object.fromEntries(declared.map((n) => [String(n), {}]))
    : declared && typeof declared === 'object'
      ? (declared as Record<string, unknown>)
      : {}
  // state：没写的用默认（write: editors）；不认识的规则按 editors 算（服务器存的声明都检查过）
  let state: StateRules | null = null
  if (o.state != null && o.state !== false) {
    const rules: Record<string, StateRule> = {}
    const r = o.state?.rules
    if (r && typeof r === 'object' && !Array.isArray(r))
      for (const [prefix, v] of Object.entries(r as Record<string, unknown>)) rules[prefix] = stateRule(v) ?? 'editors'
    state = { write: stateRule(o.state?.write) ?? 'editors', rules }
  }
  const cols = o.db?.collections
  let db: Record<string, CollectionRules> | null = null
  if (cols && typeof cols === 'object' && !Array.isArray(cols)) {
    db = {}
    for (const [name, r] of Object.entries(cols as Record<string, any>)) db[name] = { read: r?.read, write: r?.write }
  }
  const d = o.databases
  const databases = d && Array.isArray(d.ids) ? { ids: d.ids.map(String), write: d.write === true } : null
  return { capabilities: Object.keys(o), state, db, databases }
}

/** 看的人写不了任何状态键：没有编辑权限（工作区角色 viewer），声明里又没有 own / all 规则。不知道角色、规则时 false。 */
export function stateReadonlyFor(viewer: Person | null | undefined, state: StateRules | null | undefined): boolean {
  if (!state || viewer?.role !== 'viewer') return false
  const open = (r: unknown) => r === 'own' || r === 'all'
  return !open(state.write) && !Object.values(state.rules ?? {}).some(open)
}

const bad = (message: string) => new AdapterError('invalid', message)
const denied = (message: string) => new AdapterError('not_granted', message)

function key(p: Params): string {
  const k = p.key
  if (typeof k !== 'string' || !k || k.length > 256 || /[\u0000-\u001f\u007f]/.test(k))
    throw bad('key must be 1–256 characters without control characters')
  return k
}

function rev(p: Params): number | undefined {
  const r = p.ifRev
  if (r === undefined || r === null) return undefined
  if (typeof r !== 'number' || !Number.isInteger(r) || r < 0) throw bad('ifRev must be a non-negative integer')
  return r
}

function str(v: unknown, name: string): string {
  if (typeof v !== 'string' || !v) throw bad(`${name} must be a non-empty string`)
  return v
}

function opt<T>(v: unknown, check: (x: unknown) => boolean, message: string): T | undefined {
  if (v === undefined || v === null) return undefined
  if (!check(v)) throw bad(message)
  return v as T
}

const isStr = (x: unknown) => typeof x === 'string'
const isLimit = (x: unknown) => typeof x === 'number' && Number.isInteger(x) && x > 0 && x <= MAX_LIMIT

// 结构化克隆过来的可能是 Map、Date、BigInt……：统一按 JSON 走一遍，存的和读回来的一样
function json(v: unknown, name: string): unknown {
  let s: string | undefined
  try {
    s = JSON.stringify(v)
  } catch {
    s = undefined
  }
  if (s === undefined) throw bad(`${name} must be JSON`)
  return JSON.parse(s)
}

function object(v: unknown, name: string): Record<string, unknown> {
  const x = json(v, name)
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw bad(`${name} must be an object`)
  return x as Record<string, unknown>
}

/** JSON 序列化后的字节数 */
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v) ?? '').length

export function createArtifactHost(opts: ArtifactHostOptions): ArtifactHost {
  const { iframe, channel, adapter } = opts
  const info: HostInfo = { ...opts.info }
  const doc = iframe.ownerDocument
  const win = (doc?.defaultView ?? window) as Window
  const ro = !!adapter.readonly
  const a = adapter
  const offered = (c: string): boolean => {
    switch (c) {
      case 'user':
      case 'state':
      case 'downloads':
        return true
      case 'comments':
        return !!(a.commentsList && a.commentCreate && a.commentReply && a.commentResolve)
      case 'assets':
        return !!a.upload
      case 'db':
        return !!(a.dbList && a.dbGet)
      case 'room':
        return !ro && !!a.room
      case 'databases':
        // 只读（公开链接）也给：读的三个方法有就行，写的方法在 run() 里回 read_only
        return !!(info.databases && Array.isArray(info.databases.ids) && a.dbOpen && a.dbSchema && a.dbQuery)
      case 'agent':
        return !ro && !!(info.agent && a.agentSend && a.agentRequests)
      case 'sample':
        return !ro && !!(info.features?.sample && a.sample)
      case 'content':
        return !!(a.contentRead && a.contentList)
    }
    return false
  }
  const caps = [...new Set(info.capabilities ?? [])].filter(offered)
  let conn: Conn | null = null
  let helloSinceLoad = false
  let disposed = false

  // ---- content（见文件开头） ----
  const art = info.artifact
  let latest = Number(art.version) || 0
  let notified = latest
  // 能不能保存：适配器能写、看的是最新版、看的人有编辑权限（工作区角色不是 viewer；不知道角色时交给服务器判断）
  const editable = !ro && !!a.contentSave && !!art.live && info.viewer?.kind !== 'anonymous' && info.viewer?.role !== 'viewer'
  /** read / list 读哪一版：看最新版时是已知的最新版，看旧版本时就是那一版 */
  const target = () => (art.live ? latest : Number(art.version) || 0)

  // ---- 房间（宿主级，见文件开头） ----
  let room: RoomConnection | null = null
  let roomOff: (() => void) | undefined
  let roomSelf: RoomSelf | null = null
  let roomPeers: Peer[] | null = null
  const peerCbs = new Set<(peers: Peer[]) => void>()
  let joinWaiters: (() => void)[] = []

  const post = (c: Conn, msg: unknown) => {
    try {
      c.port.postMessage(msg)
    } catch {
      // 带的东西克隆不了（适配器给了奇怪的值）：至少让页面的 Promise 结束
      const m = msg as { id?: number }
      if (m.id != null) c.port.postMessage({ id: m.id, error: { code: 'failed', message: 'result could not be sent to the page' } })
    }
  }

  // notify：页面还在、宿主要走了（dispose），告诉页面重新握手；页面重新加载了的（旧文档已经没了）不用说
  function close(notify = false) {
    if (!conn) return
    const c = conn
    conn = null
    if (c.presence && room) room.presence(null)
    if (notify) post(c, { event: 'disconnect' })
    c.port.close()
  }

  function onMessage(e: MessageEvent) {
    const d = e.data
    if (disposed || !d || d.oaa !== 'hello' || d.v !== 1 || d.channel !== channel) return
    const child = iframe.contentWindow
    if (!child || e.source !== child) return
    const nonce = typeof d.nonce === 'string' ? d.nonce : undefined
    if (conn && nonce && conn.nonce === nonce) return // 重发的 hello，connect 已经在路上
    close()
    helloSinceLoad = true
    const ch = new MessageChannel()
    const c: Conn = {
      port: ch.port1,
      nonce,
      subs: new Map(),
      comments: false,
      refreshing: false,
      again: false,
      seen: new Map(),
      rowSubs: new Map(),
      rowSeen: new Map(),
      dbSubs: new Map(),
      dbSeen: new Map(),
      agent: false,
      room: false,
      presence: false,
      content: false,
      cv: target(),
    }
    conn = c
    ch.port1.onmessage = (ev: MessageEvent) => handle(c, ev.data as RequestMessage)
    const connectInfo: ConnectInfo = {
      artifact: info.artifact,
      theme: info.theme,
      ...(info.lang ? { lang: info.lang } : {}),
      capabilities: caps,
      viewer: info.viewer,
      readonly: ro,
      stateReadonly: ro || stateReadonlyFor(info.viewer, info.state),
      agent: caps.includes('agent') ? info.agent! : null,
      content: caps.includes('content') ? { version: c.cv, editable } : null,
      ...(opts.onResize ? { autoHeight: true } : {}),
    }
    child.postMessage({ oaa: 'connect', v: 1, channel, nonce, info: connectInfo }, '*', [ch.port2])
  }

  function onLoad() {
    if (!helloSinceLoad) close()
    helloSinceLoad = false
  }

  win.addEventListener('message', onMessage)
  iframe.addEventListener('load', onLoad)

  function handle(c: Conn, msg: RequestMessage | PageEventMessage) {
    if (!msg || typeof msg !== 'object') return
    if ('event' in msg) return pageEvent(c, msg)
    if (typeof msg.method !== 'string') return
    const id = typeof msg.id === 'number' ? msg.id : undefined
    run(c, msg.method, (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Params).then(
      (result) => id !== undefined && post(c, { id, result: result ?? null }),
      (err) => id !== undefined && post(c, { id, error: toWire(err) }),
    )
  }

  /** 页面主动发来的事（M5 的 resize）：只认当前连接，宿主要了 autoHeight 才有 */
  function pageEvent(c: Conn, msg: PageEventMessage) {
    if (c !== conn || disposed || msg.event !== 'resize' || !opts.onResize) return
    const h = Number((msg.data as { height?: unknown } | null)?.height)
    if (!Number.isFinite(h) || h < 0) return
    try {
      opts.onResize(Math.min(Math.ceil(h), MAX_HEIGHT))
    } catch (err) {
      console.error(err)
    }
  }

  // 推一个状态变化：订阅的前缀对得上、比推过的新才推
  function deliver(c: Conn, ch: StateChange) {
    if (c !== conn || ![...c.subs.values()].some((p) => ch.key.startsWith(p))) return
    if (stale(c.seen, ch.key, ch.entry ? ch.entry.rev : 0)) return
    post(c, { event: 'state', data: ch })
  }

  /** 和推过的比：同一个或更旧的 rev（0 = 删了）不再推；不是就记下来。 */
  function stale(seen: Map<string, number>, k: string, r: number): boolean {
    const last = seen.get(k)
    if (last !== undefined && (r === 0 ? last === 0 : last > 0 && r <= last)) return true
    seen.set(k, r)
    return false
  }

  // 推一行的变化：有人订阅这个集合、比推过的新才推
  function deliverRow(c: Conn, collection: string, ch: RowChange) {
    if (c !== conn || ![...c.rowSubs.values()].includes(collection)) return
    if (stale(c.rowSeen, `${collection}\n${ch.id}`, ch.row ? ch.row.rev : 0)) return
    post(c, { event: 'db', data: { collection, ...ch } })
  }

  function refreshComments(c: Conn) {
    if (c !== conn || !c.comments || !adapter.commentsList) return
    if (c.refreshing) {
      c.again = true
      return
    }
    c.refreshing = true
    adapter
      .commentsList()
      .then(
        (threads) => c === conn && c.comments && post(c, { event: 'comments', data: threads }),
        () => {},
      )
      .finally(() => {
        c.refreshing = false
        if (c.again) {
          c.again = false
          refreshComments(c)
        }
      })
  }

  // ---- 房间 ----

  function ensureRoom(): boolean {
    if (room) return true
    if (disposed || !caps.includes('room')) return false
    room = adapter.room!()
    roomOff = room.on(onRoom)
    return true
  }

  const toPage = (data: RoomPush) => conn?.room && post(conn, { event: 'room', data })

  function onRoom(e: RoomEvent) {
    if (disposed || !e) return
    if (e.t === 'welcome') {
      roomSelf = { conn: String(e.conn ?? ''), person: e.person ?? info.viewer }
      toPage({ t: 'self', self: roomSelf })
    } else if (e.t === 'peers') {
      const peers = Array.isArray(e.peers) ? e.peers : []
      roomPeers = peers
      for (const cb of peerCbs) {
        try {
          cb(peers)
        } catch (err) {
          console.error(err)
        }
      }
      toPage({ t: 'peers', peers })
      flushJoins()
    } else if (e.t === 'broadcast' || e.t === 'error') {
      toPage(e)
    }
  }

  function flushJoins() {
    const w = joinWaiters
    joinWaiters = []
    for (const f of w) f()
  }

  async function join(c: Conn) {
    if (!ensureRoom()) throw denied('room is not available here')
    c.room = true
    if (!roomPeers)
      await new Promise<void>((resolve) => {
        const t = setTimeout(done, JOIN_WAIT)
        function done() {
          clearTimeout(t)
          resolve()
        }
        joinWaiters.push(done)
      })
    return { self: roomSelf ?? { conn: '', person: info.viewer }, peers: roomPeers ?? [] }
  }

  function roomData(p: Params, max: number, what: string) {
    const v = json(p.data === undefined ? null : p.data, what)
    if (bytes(v) > max) throw new AdapterError('too_large', `${what} must be at most ${max / 1024} KB as JSON`)
    return v
  }

  // ---- db ----

  /** 集合名；声明里有规则时先挡一道（服务器也挡）：没列出的、`none`、公开访客读不是 `all` 的 → not_granted */
  function collection(p: Params, write: boolean): string {
    const name = p.collection
    if (typeof name !== 'string' || !NAME.test(name)) throw bad('collection must be 1–64 characters of A–Z a–z 0–9 _ -')
    const rules = info.db
    if (rules) {
      if (!Object.hasOwn(rules, name)) throw denied(`collection "${name}" is not declared by this artifact`)
      const r = rules[name] ?? {}
      if (write ? r.write === 'none' : r.read === 'none' || (ro && r.read !== undefined && r.read !== 'all'))
        throw denied(`collection "${name}" does not allow ${write ? 'writing' : 'reading'} here`)
    }
    return name
  }

  function rowId(v: unknown): string {
    if (typeof v !== 'string' || !NAME.test(v)) throw bad('row id must be 1–64 characters of A–Z a–z 0–9 _ -')
    return v
  }

  function writer<K extends 'dbInsert' | 'dbUpdate' | 'dbReplace' | 'dbDelete'>(k: K): NonNullable<HostAdapter[K]> {
    const f = adapter[k]
    if (!f) throw denied('writing rows is not available here')
    return f.bind(adapter) as NonNullable<HostAdapter[K]>
  }

  // ---- databases ----

  /** 只能访问声明里列出的库 */
  function database(p: Params): string {
    const id = str(p.id, 'id')
    if (!info.databases!.ids.includes(id)) throw denied(`database ${id} is not declared by this artifact`)
    return id
  }

  function dbWriter<K extends 'dbAdd' | 'dbRowUpdate'>(k: K): NonNullable<HostAdapter[K]> {
    const f = adapter[k]
    if (!info.databases!.write || !f) throw denied('this artifact may only read databases')
    return f.bind(adapter) as NonNullable<HostAdapter[K]>
  }

  // ---- content ----

  function contentPath(v: unknown, name = 'path'): string {
    if (typeof v !== 'string' || !v || v.length > MAX_PATH || v.startsWith('/') || /[\u0000-\u001f\u007f\\]/.test(v))
      throw bad(`${name} must be a path inside the artifact, like "content/data.json"`)
    return v
  }

  /** 有了第 v 版：记成已知的最新版；比推过的新就推给订阅了的页面 */
  function newVersion(v: number, by: Person | null) {
    if (!Number.isFinite(v) || v <= 0) return
    if (v > latest) latest = v
    if (v <= notified) return
    notified = v
    const c = conn
    if (c && c.content) post(c, { event: 'content', data: { version: v, by } })
  }

  async function contentSave(c: Conn, p: Params) {
    if (!a.contentSave || !editable) {
      if (art.live) throw denied('this viewer may not change the artifact')
      // 看的是旧版本：让服务器说冲突（current 是最新版本号）
      if (!a.contentSave) throw denied('saving is not available here')
    }
    if (!Array.isArray(p.files)) throw bad('files must be an array of { path, content }')
    const files: ContentInput[] = (p.files as unknown[]).map((f, i) => {
      const x = f as Params
      if (!x || typeof x !== 'object' || typeof x.content !== 'string') throw bad(`files[${i}] must be { path, content: string }`)
      return { path: contentPath(x.path, `files[${i}].path`), content: x.content }
    })
    const remove = opt<unknown[]>(p.remove, Array.isArray, 'remove must be an array of paths')?.map((r, i) => contentPath(r, `remove[${i}]`))
    const label = opt<string>(p.label, isStr, 'label must be a string')
    if (!files.length && !remove?.length) throw bad('nothing to save: give files or remove')
    let r: { version: number }
    try {
      r = await a.contentSave!(files, { base: c.cv, ...(remove?.length ? { remove } : {}), ...(label ? { label } : {}) })
    } catch (e) {
      // 冲突：服务器说的最新版记下来，页面重读时读到它（onVersion 等 SSE 来了再推，带着是谁发的）
      const x = e as AdapterError
      if (oaaCode(x?.code, x?.status) === 'conflict' && typeof x.current === 'number' && x.current > latest) latest = x.current
      throw e
    }
    const v = Number(r?.version)
    if (!Number.isInteger(v) || v <= 0) throw new AdapterError('failed', 'the server did not say which version was saved')
    c.cv = v
    if (v > latest) latest = v
    // 先回答（页面的 content.version 先变），再推 onVersion
    setTimeout(() => newVersion(v, info.viewer), 0)
    return { version: v }
  }

  // ---- sample ----

  function sampleRequest(p: Params): SampleRequest {
    const input = p.input
    const req: SampleRequest = {}
    if (typeof input === 'string') {
      if (!input) throw bad('prompt must not be empty')
      req.prompt = input
    } else if (input && typeof input === 'object' && Array.isArray((input as Params).messages)) {
      const i = input as Params
      req.messages = (i.messages as unknown[]).map((m) => {
        const x = m as Params
        if (!x || (x.role !== 'user' && x.role !== 'assistant') || typeof x.content !== 'string')
          throw bad("messages must be [{ role: 'user' | 'assistant', content: string }]")
        return { role: x.role, content: x.content }
      })
      if (!req.messages.length) throw bad('messages must not be empty')
      const system = opt<string>(i.system, isStr, 'system must be a string')
      if (system !== undefined) req.system = system
      const images = opt<string[]>(i.images, (x) => Array.isArray(x) && x.every((u) => typeof u === 'string' && u.startsWith('data:')), 'images must be data: URLs')
      if (images?.length) req.images = images
    } else throw bad('prompt must be a string or { messages, system?, images? }')
    const max = opt<number>(p.maxTokens, (x) => typeof x === 'number' && Number.isInteger(x) && x > 0, 'maxTokens must be a positive integer')
    if (max !== undefined) req.maxTokens = max
    return req
  }

  function save(p: Params) {
    const filename = sanitizeFilename(p.filename)
    const mime = typeof p.mime === 'string' && p.mime ? p.mime : undefined
    const data = p.data
    let blob: Blob
    if (typeof data === 'string') blob = new Blob([data], { type: mime ?? 'text/plain;charset=utf-8' })
    else if (isBlob(data)) blob = mime && mime !== data.type ? new Blob([data], { type: mime }) : data
    else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data))
      blob = new Blob([data as ArrayBuffer], { type: mime ?? 'application/octet-stream' })
    else throw bad('data must be a Blob or a string')
    // 宿主想自己处理（<oaa-artifact> 的 oaa-download 被 preventDefault）：给它原来的类型，不在这里下载
    if (opts.onDownload?.({ blob, filename, mime: blob.type }) === false) return null
    if (ACTIVE.test(blob.type)) blob = new Blob([blob], { type: 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    const a = doc.createElement('a')
    a.href = url
    a.download = filename
    a.rel = 'noopener'
    a.style.display = 'none'
    doc.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    return null
  }

  const subNo = (p: Params) => {
    if (typeof p.sub !== 'number') throw bad('sub must be a number')
    return p.sub
  }

  async function run(c: Conn, method: string, p: Params): Promise<unknown> {
    const cap = METHODS[method]
    if (!cap) throw bad(`unknown method ${method}`)
    if (cap === 'page') {
      // 运行时已经不报 ResizeObserver 的无害提示；旧版的运行时（浏览器缓存里的、旧服务器发的）还会报上来：不记
      if (isBenignPageError(String(p.message ?? ''))) return null
      opts.onPageError?.({
        message: String(p.message ?? ''),
        ...(typeof p.stack === 'string' && p.stack ? { stack: p.stack } : {}),
      })
      return null
    }
    if (!caps.includes(cap)) throw denied(`capability "${cap}" is not declared by this artifact or not available here`)
    if (ro && WRITE_METHODS.has(method)) throw new AdapterError('read_only', 'read-only: this page is viewed through a public link')
    switch (method) {
      case 'user.me':
        return adapter.me()
      case 'user.members':
        return adapter.members()
      case 'state.get':
        return adapter.stateGet(key(p))
      case 'state.set': {
        const k = key(p)
        const entry = await adapter.stateSet(k, json(p.value, 'value'), rev(p))
        deliver(c, { key: k, entry, by: info.viewer })
        return entry
      }
      case 'state.delete': {
        const k = key(p)
        await adapter.stateDelete(k, rev(p))
        deliver(c, { key: k, entry: null, by: info.viewer })
        return null
      }
      case 'state.list':
        return adapter.stateList(typeof p.prefix === 'string' ? p.prefix : '')
      case 'state.subscribe':
        c.subs.set(subNo(p), typeof p.prefix === 'string' ? p.prefix : '')
        return null
      case 'state.unsubscribe':
        c.subs.delete(p.sub as number)
        return null
      case 'comments.list':
        return adapter.commentsList!()
      case 'comments.subscribe':
        c.comments = true
        refreshComments(c)
        return null
      case 'comments.unsubscribe':
        c.comments = false
        return null
      case 'comments.create': {
        const t = await adapter.commentCreate!(str(p.body, 'body'), p.anchor === undefined ? undefined : p.anchor)
        refreshComments(c)
        return t
      }
      case 'comments.reply': {
        const t = await adapter.commentReply!(str(p.threadId, 'threadId'), str(p.body, 'body'))
        refreshComments(c)
        return t
      }
      case 'comments.resolve': {
        const t = await adapter.commentResolve!(str(p.threadId, 'threadId'), p.resolved !== false)
        refreshComments(c)
        return t
      }
      case 'assets.upload': {
        if (!isBlob(p.file)) throw bad('file must be a Blob')
        const name = typeof p.name === 'string' && p.name ? p.name : (p.file as File).name || undefined
        return adapter.upload!(p.file, name)
      }
      case 'downloads.save':
        return save(p)

      // ---- db ----
      case 'db.list': {
        const col = collection(p, false)
        const q: RowQuery = {}
        const where = opt<unknown>(p.where, (x) => typeof x === 'object' && !Array.isArray(x), 'where must be an object')
        if (where !== undefined) q.where = object(where, 'where')
        const order = opt<string>(p.order, isStr, 'order must be a field name')
        if (order) q.order = order
        const limit = opt<number>(p.limit, isLimit, `limit must be an integer from 1 to ${MAX_LIMIT}`)
        if (limit !== undefined) q.limit = limit
        const cursor = opt<string>(p.cursor, isStr, 'cursor must be a string')
        if (cursor) q.cursor = cursor
        return adapter.dbList!(col, q)
      }
      case 'db.get':
        return adapter.dbGet!(collection(p, false), rowId(p.id))
      case 'db.insert': {
        const col = collection(p, true)
        const data = object(p.data, 'data')
        const id = p.id === undefined || p.id === null ? undefined : rowId(p.id)
        const row = await writer('dbInsert')(col, data, id)
        deliverRow(c, col, { id: row.id, row, by: info.viewer })
        return row
      }
      case 'db.update':
      case 'db.replace': {
        const col = collection(p, true)
        const id = rowId(p.id)
        const data = object(p.data, method === 'db.update' ? 'patch' : 'data')
        const row = await writer(method === 'db.update' ? 'dbUpdate' : 'dbReplace')(col, id, data, rev(p))
        deliverRow(c, col, { id, row, by: info.viewer })
        return row
      }
      case 'db.delete': {
        const col = collection(p, true)
        const id = rowId(p.id)
        await writer('dbDelete')(col, id, rev(p))
        deliverRow(c, col, { id, row: null, by: info.viewer })
        return null
      }
      case 'db.subscribe':
        c.rowSubs.set(subNo(p), collection(p, false))
        return null
      case 'db.unsubscribe':
        c.rowSubs.delete(p.sub as number)
        return null

      // ---- room ----
      case 'room.join':
        return join(c)
      case 'room.presence': {
        const v = roomData(p, PRESENCE_MAX, 'presence')
        if (!ensureRoom()) return null
        room!.presence(v)
        c.presence = true
        return null
      }
      case 'room.broadcast': {
        const v = roomData(p, BROADCAST_MAX, 'broadcast')
        if (ensureRoom()) room!.broadcast(v)
        return null
      }

      // ---- databases ----
      case 'databases.open': {
        const id = str(p.id, 'id')
        if (!info.databases!.ids.includes(id)) return null // 没列出的库：和没权限一样是 null
        const d = await adapter.dbOpen!(id)
        return d ? { id: String(d.id || id), title: String(d.title ?? '') } : null
      }
      case 'databases.schema':
        return adapter.dbSchema!(database(p))
      case 'databases.query': {
        const id = database(p)
        const q: DatabaseQuery = {}
        const view = opt<string>(p.view, isStr, 'view must be a view id')
        if (view) q.view = view
        if (p.filter !== undefined && p.filter !== null) q.filter = json(p.filter, 'filter')
        if (p.sort !== undefined && p.sort !== null) q.sort = json(p.sort, 'sort')
        const limit = opt<number>(p.limit, isLimit, `limit must be an integer from 1 to ${MAX_LIMIT}`)
        if (limit !== undefined) q.limit = limit
        const cursor = opt<string>(p.cursor, isStr, 'cursor must be a string')
        if (cursor) q.cursor = cursor
        return adapter.dbQuery!(id, q)
      }
      case 'databases.add': {
        const id = database(p)
        return dbWriter('dbAdd')(id, object(p.props, 'props'))
      }
      case 'databases.update': {
        const id = database(p)
        return dbWriter('dbRowUpdate')(id, str(p.rowId, 'rowId'), object(p.props, 'props'))
      }
      case 'databases.subscribe':
        c.dbSubs.set(subNo(p), database(p))
        return null
      case 'databases.unsubscribe':
        c.dbSubs.delete(p.sub as number)
        return null

      // ---- agent ----
      case 'agent.send': {
        const message = str(p.message, 'message')
        const r = await adapter.agentSend!(message, p.data === undefined ? undefined : json(p.data, 'data'))
        if (c === conn && c.agent) post(c, { event: 'agent' })
        return { id: String(r.id) }
      }
      case 'agent.requests':
        return adapter.agentRequests!()
      case 'agent.subscribe':
        c.agent = true
        return null
      case 'agent.unsubscribe':
        c.agent = false
        return null

      // ---- sample ----
      case 'sample.run': {
        const req = sampleRequest(p)
        const sid = p.sid
        const onToken =
          p.stream && typeof sid === 'number'
            ? (text: string) => {
                if (c === conn && typeof text === 'string' && text) post(c, { event: 'sample', data: { sid, text } })
              }
            : undefined
        return adapter.sample!(req, onToken)
      }

      // ---- content ----
      case 'content.read': {
        const path = p.path === undefined || p.path === null ? info.content?.index || 'index.html' : contentPath(p.path)
        const v = target()
        const text = await adapter.contentRead!(path, v)
        if (typeof text !== 'string') throw new AdapterError('failed', 'the file could not be read as text')
        c.cv = v
        return { content: text, version: v }
      }
      case 'content.list':
        return adapter.contentList!(target())
      case 'content.save':
        return contentSave(c, p)
      case 'content.subscribe':
        c.content = true
        return null
      case 'content.unsubscribe':
        c.content = false
        return null
    }
    throw bad(`unknown method ${method}`)
  }

  return {
    setTheme(theme) {
      if (theme !== 'light' && theme !== 'dark') return
      info.theme = theme
      if (conn) post(conn, { event: 'theme', data: theme })
    },
    setLang(lang) {
      if ((lang !== 'zh' && lang !== 'en') || lang === info.lang) return
      info.lang = lang
      if (conn) post(conn, { event: 'lang', data: lang })
    },
    pushState(change) {
      const c = conn
      if (disposed || !c || !change || typeof change.key !== 'string') return
      const k = change.key
      if (![...c.subs.values()].some((p) => k.startsWith(p))) return
      const by = change.by ?? null
      const e = change.entry
      if (e === undefined || (e !== null && e.value === undefined))
        adapter.stateGet(k).then((entry) => deliver(c, { key: k, entry, by }), () => {})
      else deliver(c, { key: k, entry: e as StateEntry | null, by })
    },
    pushComments() {
      const c = conn
      if (disposed || !c) return
      refreshComments(c)
      if (c.agent) post(c, { event: 'agent' })
    },
    pushDb(change) {
      const c = conn
      if (disposed || !c || !change || typeof change.collection !== 'string' || typeof change.id !== 'string') return
      const { collection: col, id } = change
      if (![...c.rowSubs.values()].includes(col)) return
      const by = change.by ?? null
      if (change.deleted || change.row !== undefined) return deliverRow(c, col, { id, row: change.deleted ? null : change.row!, by })
      // 没带行：同一个或更旧的 rev 已经推过就不取了
      const last = c.rowSeen.get(`${col}\n${id}`)
      if (typeof change.rev === 'number' && last !== undefined && last > 0 && change.rev <= last) return
      adapter.dbGet?.(col, id).then((row) => deliverRow(c, col, { id, row, by }), () => {})
    },
    pushDatabase(dbId, seq) {
      const c = conn
      if (disposed || !c || typeof dbId !== 'string' || ![...c.dbSubs.values()].includes(dbId)) return
      const n = Number(seq)
      const last = c.dbSeen.get(dbId)
      if (Number.isFinite(n) && last !== undefined && n <= last) return
      if (Number.isFinite(n)) c.dbSeen.set(dbId, n)
      post(c, { event: 'database', data: { id: dbId, seq: n } })
    },
    pushVersion(change) {
      if (disposed || !change) return
      newVersion(Number(change.version), change.by ?? null)
    },
    pushResync() {
      const c = conn
      if (disposed || !c) return
      for (const prefix of new Set(c.subs.values())) {
        adapter.stateList(prefix).then(
          (list) => {
            const have = new Set<string>()
            for (const e of list) {
              have.add(e.key)
              deliver(c, { key: e.key, entry: e, by: null })
            }
            for (const [k, r] of [...c.seen]) if (r > 0 && k.startsWith(prefix) && !have.has(k)) deliver(c, { key: k, entry: null, by: null })
          },
          () => {},
        )
      }
      if (adapter.dbList)
        for (const col of new Set(c.rowSubs.values())) {
          adapter.dbList(col, { order: '-updated_at', limit: 100 }).then(
            (pg) => {
              for (const row of pg.rows) deliverRow(c, col, { id: row.id, row, by: null })
            },
            () => {},
          )
        }
      for (const db of new Set(c.dbSubs.values())) {
        const n = (c.dbSeen.get(db) ?? 0) + 1
        c.dbSeen.set(db, n)
        post(c, { event: 'database', data: { id: db, seq: n } })
      }
    },
    onPeers(cb) {
      if (disposed || typeof cb !== 'function' || !ensureRoom()) return () => {}
      peerCbs.add(cb)
      if (roomPeers) cb(roomPeers)
      return () => void peerCbs.delete(cb)
    },
    dispose() {
      if (disposed) return
      disposed = true
      win.removeEventListener('message', onMessage)
      iframe.removeEventListener('load', onLoad)
      close(true)
      peerCbs.clear()
      flushJoins()
      roomOff?.()
      room?.close()
      room = null
    },
  }
}
