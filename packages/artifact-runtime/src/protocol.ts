// 桥协议的消息（docs/m1-contract.md §5「桥协议」）。
//
// 握手走 window.postMessage（targetOrigin '*'：页面是不透明源），之后都走宿主建的 MessageChannel：
//   页面 → 宿主  { oaa: 'hello', v: 1, channel, nonce }                 没回应每 250ms 重发，最多 20 次
//   宿主 → 页面  { oaa: 'connect', v: 1, channel, nonce, info } + port2
//   请求 { id, method, params } → 回答 { id, result } | { id, error: { code, message, current? } }
//   不要回答的通知：请求里不带 id（page.error）
//   宿主推送 { event, data }：state、comments、theme；disconnect（宿主关掉了，页面重新握手）
//
// nonce：页面每次加载随机生成一个。宿主收到同一个 nonce 的重发 hello（connect 还在路上）时不再建新连接；
// 换了 nonce 就是页面重新加载了，旧连接作废。
import type { ArtifactInfo, OaaErrorCode, Person, Theme } from './types.ts'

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
  /** 实际提供的能力：声明了的、宿主（和适配器）支持的 */
  capabilities: string[]
  viewer: Person
  /** 适配器只读（公开链接的访客） */
  readonly: boolean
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
  event: 'state' | 'comments' | 'theme' | 'disconnect'
  data?: unknown
}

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
])
