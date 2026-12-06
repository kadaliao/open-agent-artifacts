// 宿主和运行时共用的数据形状（docs/m1-contract.md §5，M2 的 db、room、databases、agent、sample 见 docs/m2-contract.md，
// M3 的 content 见 docs/m3-contract.md §3）。页面看到的 API 以手写的 oaa.d.ts 为准；
// 这里的类型和它一一对应（test/dts-compat.ts 在 typecheck 时检查两边一致），单独放一份是为了宿主的类型声明
// 不带上 oaa.d.ts 里的全局 `oaa`。

export type Theme = 'light' | 'dark'
/** 宿主网页的界面语言 */
export type Lang = 'zh' | 'en'

export interface Person {
  id: string
  name: string
  kind: 'user' | 'agent' | 'anonymous'
  avatar?: string | null
  role?: string | null
}

export interface ArtifactInfo {
  id: string
  title: string
  version: number
  live: boolean
}

export interface StateEntry {
  key: string
  value: unknown
  rev: number
  /** 建这个键的人（写入规则 `own` 按它判断；公开链接里是 null） */
  created_by: Person | null
  updated_at: number
  updated_by: Person | null
}

/** 共享状态的写入规则（声明里 `state.write` / `state.rules` 的值） */
export type StateRule = 'editors' | 'own' | 'all'

export interface StateChange {
  key: string
  entry: StateEntry | null
  by: Person | null
}

export interface Comment {
  id: string
  author: Person
  body: string
  created_at: number
}

export interface Thread {
  id: string
  anchor: unknown | null
  resolved: boolean
  comments: Comment[]
}

/** 适配器上传后给的：`url` 可以是相对作品根目录的地址（`__oaa/files/{id}/{name}`），运行时补成绝对地址。 */
export interface UploadedAsset {
  id: string
  url: string
  name: string
  size: number
  mime: string
}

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

export const ERROR_CODES: readonly OaaErrorCode[] = [
  'unavailable',
  'not_granted',
  'read_only',
  'conflict',
  'not_found',
  'too_large',
  'rate_limited',
  'invalid',
  'failed',
]

// ---- db：作品自带的数据（一行一行的记录） ----

export interface Row {
  id: string
  collection: string
  data: Record<string, unknown>
  rev: number
  created_at: number
  created_by: Person | null
  updated_at: number
  updated_by: Person | null
}

export interface RowChange {
  id: string
  row: Row | null
  by: Person | null
}

export interface RowQuery {
  where?: Record<string, unknown>
  order?: string
  limit?: number
  cursor?: string
}

export interface RowPage {
  rows: Row[]
  cursor: string | null
}

/** 集合的读写规则（声明里的 `read` / `write`） */
export type RowRule = 'all' | 'own' | 'editors' | 'none'

// ---- room：正在看的人 ----

export interface RoomSelf {
  conn: string
  person: Person
}

export interface Peer {
  conn: string
  person: Person
  data: unknown
}

export interface RoomMessage {
  from: RoomSelf
  data: unknown
}

// ---- databases：工作区的数据库 ----

export interface DatabaseProp {
  key: string
  name: string
  type: string
  options?: unknown
  /** 数字的显示：number、comma、percent、cny、usd */
  format?: string
  precision?: number
  /** 日期的显示：iso、zh、slash、relative */
  date_format?: string
  prefix?: string
}

export interface DatabaseView {
  id: string
  name: string
  type: string
}

export interface DatabaseSchema {
  props: DatabaseProp[]
  views: DatabaseView[]
}

export interface DatabaseQuery {
  view?: string
  filter?: unknown
  sort?: unknown
  limit?: number
  cursor?: string
}

export interface DbRow {
  id: string
  title: string
  props: Record<string, unknown>
  url: string
  updated_at: number
}

export interface DbRowPage {
  rows: DbRow[]
  cursor: string | null
  /** 符合条件的总行数 */
  total: number
}

export interface DatabaseChange {
  seq: number
}

// ---- agent：页面把请求交给 agent ----

export interface AgentReply {
  author: Person
  body: string
  created_at: number
}

export interface AgentRequest {
  id: string
  message: string
  status: 'open' | 'done'
  replies: AgentReply[]
}

// ---- sample：让模型写一段 ----

export interface SampleMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface SampleInput {
  messages: SampleMessage[]
  system?: string
  /** data URL（`data:image/png;base64,…`），合计 ≤ 4 MB */
  images?: string[]
}

// ---- content：作品自己的文件（类型作品的内容，docs/m3-contract.md §3） ----

/** 作品里的一个文件（`list()` 给的）：路径是作品里的完整路径（类型作品带 `content.root` 前缀） */
export interface ContentFile {
  path: string
  size: number
  mime: string
}

/** `save()` 要写的一个文件（文本） */
export interface ContentInput {
  path: string
  content: string
}

/** 作品有了新版本（`onVersion`）：别人发的，或者这个页面自己 `save` 的 */
export interface ContentVersion {
  version: number
  by: Person | null
}

/** 运行时认识、宿主能提供的能力。 */
export const CAPABILITIES = ['user', 'state', 'comments', 'assets', 'downloads', 'db', 'room', 'databases', 'agent', 'sample', 'content'] as const
export type Capability = (typeof CAPABILITIES)[number]
