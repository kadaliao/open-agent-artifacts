// 宿主桥（docs/m1-contract.md §5「宿主桥」）：网页（和公开链接页面）用它把能力交给沙箱 iframe 里的作品页面。
//
// 握手：只认 `event.source === iframe.contentWindow`、频道对得上的 hello；每个 hello 建一个 MessageChannel。
// 页面每次加载带一个新的 nonce：nonce 一样的是重发（不再建连接），不一样就是页面重新加载了（旧连接作废）。
// iframe 的 load：从上次 load 到这次都没收到 hello，说明新页面没有运行时（或还没握手），旧连接作废；
// 收到过就留着（新页面的 hello 常常比 load 先到，不能在 load 里一律关掉）。
import { METHODS, WRITE_METHODS, type ConnectInfo, type RequestMessage } from '../protocol.ts'
import type { ArtifactInfo, Person, StateChange, StateEntry, Theme, Thread, UploadedAsset } from '../types.ts'
import { AdapterError, toWire } from './errors.ts'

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
  /** 只读（公开链接的访客）：写的方法一律 read_only */
  readonly?: boolean
}

export interface HostInfo {
  artifact: ArtifactInfo
  theme: Theme
  /** 作品声明的能力（`Object.keys(artifact.capabilities)`） */
  capabilities: string[]
  viewer: Person
}

export interface ArtifactHostOptions {
  iframe: HTMLIFrameElement
  /** 票据接口给的 channel */
  channel: string
  info: HostInfo
  adapter: HostAdapter
  /** 页面没处理的错误、被 CSP 挡下的加载 */
  onPageError?: (e: { message: string; stack?: string }) => void
}

/** pushState 的参数：`entry` 不给（或 entry 里没有 value，比如 SSE 里的值太大没带）时宿主自己 stateGet。 */
export interface PushedStateChange {
  key: string
  entry?: StateEntry | (Omit<StateEntry, 'value'> & { value?: unknown }) | null
  by?: Person | null
}

export interface ArtifactHost {
  setTheme(theme: Theme): void
  /** 收到 SSE `artifact.state` 时调用 */
  pushState(change: PushedStateChange): void
  /** 收到评论相关的 SSE 时调用：订阅了评论的页面会拿到新的列表 */
  pushComments(): void
  /** 拆掉：移除监听、关掉端口（页面会收到 disconnect，之后新建的宿主还能接上） */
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
}

type Params = Record<string, unknown>

const isBlob = (x: unknown): x is Blob =>
  !!x && typeof x === 'object' && typeof (x as Blob).arrayBuffer === 'function' && typeof (x as Blob).size === 'number'

// 不在应用的源里造能渲染的 object URL（下载属性之外的兜底）
const ACTIVE = /^\s*(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml|text\/xsl)\b/i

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

const bad = (message: string) => new AdapterError('invalid', message)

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

export function createArtifactHost(opts: ArtifactHostOptions): ArtifactHost {
  const { iframe, channel, adapter } = opts
  const info: HostInfo = { ...opts.info }
  const doc = iframe.ownerDocument
  const win = (doc?.defaultView ?? window) as Window
  const caps = [...new Set(info.capabilities ?? [])].filter((c) =>
    c === 'user' || c === 'state' || c === 'downloads'
      ? true
      : c === 'comments'
        ? !!(adapter.commentsList && adapter.commentCreate && adapter.commentReply && adapter.commentResolve)
        : c === 'assets'
          ? !!adapter.upload
          : false,
  )
  let conn: Conn | null = null
  let helloSinceLoad = false
  let disposed = false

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
    const c: Conn = { port: ch.port1, nonce, subs: new Map(), comments: false, refreshing: false, again: false, seen: new Map() }
    conn = c
    ch.port1.onmessage = (ev: MessageEvent) => handle(c, ev.data as RequestMessage)
    const connectInfo: ConnectInfo = {
      artifact: info.artifact,
      theme: info.theme,
      capabilities: caps,
      viewer: info.viewer,
      readonly: !!adapter.readonly,
    }
    child.postMessage({ oaa: 'connect', v: 1, channel, nonce, info: connectInfo }, '*', [ch.port2])
  }

  function onLoad() {
    if (!helloSinceLoad) close()
    helloSinceLoad = false
  }

  win.addEventListener('message', onMessage)
  iframe.addEventListener('load', onLoad)

  function handle(c: Conn, msg: RequestMessage) {
    if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') return
    const id = typeof msg.id === 'number' ? msg.id : undefined
    run(c, msg.method, (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Params).then(
      (result) => id !== undefined && post(c, { id, result: result ?? null }),
      (err) => id !== undefined && post(c, { id, error: toWire(err) }),
    )
  }

  // 推一个状态变化：订阅的前缀对得上、比推过的新才推
  function deliver(c: Conn, ch: StateChange) {
    if (c !== conn || ![...c.subs.values()].some((p) => ch.key.startsWith(p))) return
    const r = ch.entry ? ch.entry.rev : 0
    const last = c.seen.get(ch.key)
    if (last !== undefined && (r === 0 ? last === 0 : last > 0 && r <= last)) return
    c.seen.set(ch.key, r)
    post(c, { event: 'state', data: ch })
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

  async function run(c: Conn, method: string, p: Params): Promise<unknown> {
    const cap = METHODS[method]
    if (!cap) throw bad(`unknown method ${method}`)
    if (cap === 'page') {
      opts.onPageError?.({
        message: String(p.message ?? ''),
        ...(typeof p.stack === 'string' && p.stack ? { stack: p.stack } : {}),
      })
      return null
    }
    if (!caps.includes(cap)) throw new AdapterError('not_granted', `capability "${cap}" is not declared by this artifact or not available here`)
    if (adapter.readonly && WRITE_METHODS.has(method)) throw new AdapterError('read_only', 'read-only: this page is viewed through a public link')
    switch (method) {
      case 'user.me':
        return adapter.me()
      case 'user.members':
        return adapter.members()
      case 'state.get':
        return adapter.stateGet(key(p))
      case 'state.set': {
        const k = key(p)
        // 结构化克隆过来的可能是 Map、Date、BigInt……：统一按 JSON 走一遍，存的和读回来的一样
        let json: string | undefined
        try {
          json = JSON.stringify(p.value)
        } catch {
          json = undefined
        }
        if (json === undefined) throw bad('value must be JSON')
        const entry = await adapter.stateSet(k, JSON.parse(json), rev(p))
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
        if (typeof p.sub !== 'number') throw bad('sub must be a number')
        c.subs.set(p.sub, typeof p.prefix === 'string' ? p.prefix : '')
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
    }
    throw bad(`unknown method ${method}`)
  }

  return {
    setTheme(theme) {
      if (theme !== 'light' && theme !== 'dark') return
      info.theme = theme
      if (conn) post(conn, { event: 'theme', data: theme })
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
      if (!disposed && conn) refreshComments(conn)
    },
    dispose() {
      if (disposed) return
      disposed = true
      win.removeEventListener('message', onMessage)
      iframe.removeEventListener('load', onLoad)
      close(true)
    },
  }
}
