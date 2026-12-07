// 桥协议的消息（docs/m1-contract.md §5「桥协议」）。
//
// 握手走 window.postMessage（targetOrigin '*'：页面是不透明源），之后都走宿主建的 MessageChannel：
//   页面 → 宿主  { oaa: 'hello', v: 1, channel, nonce }                 没回应每 250ms 重发，最多 20 次
//   宿主 → 页面  { oaa: 'connect', v: 1, channel, nonce, info } + port2
//   请求 { id, method, params } → 回答 { id, result } | { id, error: { code, message, current? } }
//   不要回答的通知：请求里不带 id（page.error）
//   宿主推送 { event, data }：state、comments、theme、lang；disconnect（宿主关掉了，页面重新握手）；
//   M2：db（{ collection, id, row, by }）、database（{ id, seq }）、agent（请求有变化）、
//   room（{ t: 'self' | 'peers' | 'broadcast' | 'error', … }）、sample（{ sid, text }：流式的一段）；
//   M3：content（{ version, by }：作品有了新版本，docs/m3-contract.md §3）
//   M5：页面 → 宿主 { event: 'resize', data: { height } }（宿主在 connect 的 info 里给了 autoHeight 才发，docs/m5-contract.md §6）
//
// nonce：页面每次加载随机生成一个。宿主收到同一个 nonce 的重发 hello（connect 还在路上）时不再建新连接；
// 换了 nonce 就是页面重新加载了，旧连接作废。
import type { ArtifactInfo, Lang, OaaErrorCode, Person, Theme } from './types.ts'

export const PROTOCOL_VERSION = 1

export interface HelloMessage {
  oaa: 'hello'
  v: 1
  channel: string
  nonce?: string
}

export interface ConnectInfo {
  artifact: ArtifactInfo
  theme: Theme
  /** 宿主的界面语言（M4 加的；旧宿主不给，运行时按 navigator.language 猜） */
  lang?: Lang
  /** 实际提供的能力：声明了的、宿主（和适配器）支持的 */
  capabilities: string[]
  viewer: Person
  /** 适配器只读（公开链接的访客） */
  readonly: boolean
  /**
   * 共享状态写不了（`StateCap.readonly`）：适配器只读，或者看的人没有编辑权限、声明里又没有 own / all 规则。
   * 旧的宿主不给，运行时用 `readonly`。
   */
  stateReadonly?: boolean
  /** agent 能力的目标 agent（提供了 agent 能力时才有） */
  agent?: Person | null
  /**
   * content 能力（提供了才有）：`version` 是页面手里内容的版本（一开始是正在看的那一版，之后跟着 read / save 变），
   * `editable` 是看的人能不能保存（有编辑权限、看的是最新版、不是只读适配器）。
   */
  content?: { version: number; editable: boolean } | null
  /**
   * M5：宿主要页面报自己的高度（`<oaa-artifact height="auto">` 按它改 iframe 的高度）。为 true 时运行时用 ResizeObserver
   * 看 `<html>`，高度变了（节流 100ms）发 `{ event: 'resize', data: { height } }`。网页的作品页不要，不给。
   */
  autoHeight?: boolean
}

export interface ConnectMessage {
  oaa: 'connect'
  v: 1
  channel: string
  nonce?: string
  info: ConnectInfo
}

export interface RequestMessage {
  id?: number
  method: string
  params?: unknown
}

export interface WireError {
  code: OaaErrorCode
  message: string
  current?: unknown
}

export interface ResponseMessage {
  id: number
  result?: unknown
  error?: WireError
}

export interface PushMessage {
  event: 'state' | 'comments' | 'theme' | 'lang' | 'disconnect' | 'db' | 'database' | 'agent' | 'room' | 'sample' | 'content'
  data?: unknown
}

/** 页面主动告诉宿主的事（不要回答，走端口）：M5 的 resize */
export interface PageEventMessage {
  event: 'resize'
  data: { height: number }
}

/** 宿主推给页面的房间事件（event: 'room'） */
export type RoomPush =
  | { t: 'self'; self: { conn: string; person: Person } }
  | { t: 'peers'; peers: { conn: string; person: Person; data: unknown }[] }
  | { t: 'broadcast'; from: { conn: string; person: Person }; data: unknown }
  | { t: 'error'; code: string; message?: string }

/** 每个方法要的能力；page.* 不要。 */
export const METHODS: Record<string, string> = {
  'user.me': 'user',
  'user.members': 'user',
  'state.get': 'state',
  'state.set': 'state',
  'state.delete': 'state',
  'state.list': 'state',
  'state.subscribe': 'state',
  'state.unsubscribe': 'state',
  'comments.list': 'comments',
  'comments.create': 'comments',
  'comments.reply': 'comments',
  'comments.resolve': 'comments',
  'comments.subscribe': 'comments',
  'comments.unsubscribe': 'comments',
  'assets.upload': 'assets',
  'downloads.save': 'downloads',
  'db.list': 'db',
  'db.get': 'db',
  'db.insert': 'db',
  'db.update': 'db',
  'db.replace': 'db',
  'db.delete': 'db',
  'db.subscribe': 'db',
  'db.unsubscribe': 'db',
  'room.join': 'room',
  'room.presence': 'room',
  'room.broadcast': 'room',
  'databases.open': 'databases',
  'databases.schema': 'databases',
  'databases.query': 'databases',
  'databases.add': 'databases',
  'databases.update': 'databases',
  'databases.subscribe': 'databases',
  'databases.unsubscribe': 'databases',
  'agent.send': 'agent',
  'agent.requests': 'agent',
  'agent.subscribe': 'agent',
  'agent.unsubscribe': 'agent',
  'sample.run': 'sample',
  'content.read': 'content',
  'content.list': 'content',
  'content.save': 'content',
  'content.subscribe': 'content',
  'content.unsubscribe': 'content',
  'page.error': 'page',
}

/** 只读适配器（公开链接）下拒绝的方法。 */
export const WRITE_METHODS = new Set([
  'state.set',
  'state.delete',
  'comments.create',
  'comments.reply',
  'comments.resolve',
  'assets.upload',
  'db.insert',
  'db.update',
  'db.replace',
  'db.delete',
  'room.presence',
  'room.broadcast',
  'databases.add',
  'databases.update',
  'agent.send',
  'sample.run',
  'content.save',
])

/**
 * 浏览器的无害提示，不算页面错误（运行时不转给宿主，宿主收到也不记）：ResizeObserver 一帧里没送完的通知留到下一帧，
 * 浏览器在 window 上发一个 error 事件说一声（新的 Chrome、Firefox 是 “…completed with undelivered notifications.”，
 * 旧的 Chrome 是 “…limit exceeded”）。只认这一句，别的都照报。
 */
export const isBenignPageError = (message: string) => /^ResizeObserver loop (completed with undelivered notifications|limit exceeded)\.?$/.test(message.trim())
