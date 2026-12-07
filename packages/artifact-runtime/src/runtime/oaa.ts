// 页面里的 window.oaa（docs/m1-contract.md §5，M2 的能力见 docs/m2-contract.md，M3 的 content 见 docs/m3-contract.md §3）。这里只是工厂，不碰全局：窗口、父窗口、
// 频道都从 env 传进来，测试用假窗口；真正挂到 window 上的是 ./index.ts。打包后 gzip ≤ 8 KB（test/size.test.ts 检查），
// 写得省一点。
import type {
  Capabilities,
  Collection,
  Database,
  Lang,
  Oaa,
  OaaErrorCode,
  Peer,
  ReadyInfo,
  RoomCap,
  RoomSelf,
  Theme,
} from '../oaa.d.ts'
import { isBenignPageError, type ConnectInfo, type PushMessage, type ResponseMessage, type RoomPush } from '../protocol.ts'

export interface RuntimeEnv {
  /** 页面自己的窗口：收握手消息、error、unhandledrejection、securitypolicyviolation */
  win: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>
  /** window.parent；不在 iframe 里（直接打开内容地址）时为 null */
  parent: { postMessage(message: unknown, targetOrigin: string): void } | null
  /** <script data-oaa-channel> */
  channel: string | null
  /** <html>：设 data-theme、lang */
  root?: { setAttribute(name: string, value: string): void } | null
  /** matchMedia('(prefers-color-scheme: dark)')：连上宿主之前先跟系统 */
  dark?: { matches: boolean; addEventListener?(type: 'change', fn: () => void): void } | null
  /** navigator.language：宿主没给界面语言时按它猜 */
  language?: string
  /** 作品根目录的地址（/c/{ticket}/），把资源的相对地址补成绝对地址 */
  base?: string
  nonce?: string
  /**
   * 宿主要 autoHeight 时（M5）：observe 开始看文档的大小（变了就调 cb），height 是现在的高度（像素）。
   * index.ts 用 ResizeObserver 看 `<html>`；没有 ResizeObserver 的环境给 null，就不报。
   */
  size?: { observe(cb: () => void): void; height(): number } | null
}

const CAPS = ['user', 'state', 'comments', 'assets', 'downloads', 'db', 'room', 'databases', 'agent', 'sample', 'content']
const INTERVAL = 250
const MAX_HELLO = 20
const MAX_ERRORS = 100
/** 报高度的节流（毫秒） */
const RESIZE_MS = 100

type Fn<T = any> = (x: T) => void
/** 带订阅号的订阅：[方法前缀（state / db / databases）, 对上什么（前缀、集合、库）, 回调, 登记时的参数] */
type Sub = [string, string, Fn, object]

// 字段都用 declare：不生成类字段（target es2020 下会带进一堆辅助函数）
class OaaError extends Error {
  declare readonly name: 'OaaError'
  declare readonly code: OaaErrorCode
  declare readonly current?: unknown
  constructor(code: OaaErrorCode, message?: string, current?: unknown) {
    super(message || code)
    const self = this as { name: string; code: OaaErrorCode; current?: unknown }
    self.name = 'OaaError'
    self.code = code
    if (current !== undefined) self.current = current
  }
}

export function createOaa(env: RuntimeEnv): Oaa {
  const { win, parent, channel } = env
  const nonce = env.nonce ?? Math.random().toString(36).slice(2) + Date.now().toString(36)
  let port: MessagePort | null = null
  let info: ConnectInfo | null = null
  let readyDone = false
  let seq = 0
  let tries = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let errors = 0
  const pending = new Map<number, [Fn, Fn]>()
  const subs = new Map<number, Sub>()
  // 没有订阅号的订阅（宿主那边只记“订了没有”）：评论、agent 请求、新版本（content.onVersion）
  const commentSubs = new Map<number, Fn>()
  const agentSubs = new Map<number, Fn>()
  const versionSubs = new Map<number, Fn>()
  // content：页面手里内容的版本（宿主在 connect、read、save 的回答里给）
  let cv = 0
  const tokens = new Map<number, Fn<string>>()
  const themeCbs = new Set<Fn<Theme>>()
  const langCbs = new Set<Fn<Lang>>()
  const queued: { message: string; stack?: string }[] = []

  let resolveReady!: Fn<ReadyInfo>
  let rejectReady!: Fn<unknown>
  const ready = new Promise<ReadyInfo>((res, rej) => ((resolveReady = res), (rejectReady = rej)))
  ready.catch(() => {}) // 没人 await 时不算未处理的 rejection

  const unavailable = (m = 'not connected to the app') => new OaaError('unavailable', m)
  const warn = (e: unknown) => console.warn('[oaa]', (e as Error)?.message ?? e)

  // 调用页面的回调；抛错不打断别的回调：打到控制台、报给宿主
  const safe = <T>(cb: Fn<T>, x: T) => {
    try {
      cb(x)
    } catch (e) {
      console.error(e)
      report(e instanceof Error ? `${e.name}: ${e.message}` : String(e), (e as Error)?.stack)
    }
  }

  let theme: Theme = env.dark?.matches ? 'dark' : 'light'
  const applyTheme = (t: Theme, fire: boolean) => {
    const changed = t !== theme
    theme = t
    env.root?.setAttribute('data-theme', t)
    if (fire && changed) for (const cb of themeCbs) safe(cb, t)
  }
  applyTheme(theme, false)
  env.dark?.addEventListener?.('change', () => info || applyTheme(env.dark!.matches ? 'dark' : 'light', false))

  let lang: Lang = /^zh/i.test(env.language || '') ? 'zh' : 'en'
  const applyLang = (l: Lang | undefined, fire: boolean) => {
    if (l !== 'zh' && l !== 'en') return
    const changed = l !== lang
    lang = l
    env.root?.setAttribute('lang', l)
    if (fire && changed) for (const cb of langCbs) safe(cb, l)
  }
  env.root?.setAttribute('lang', lang)

  function send(method: string, params?: unknown, transfer?: Transferable[]): Promise<any> {
    return new Promise((res, rej) => {
      if (!port) return rej(unavailable())
      const id = ++seq
      pending.set(id, [res, rej])
      try {
        port.postMessage({ id, method, params }, transfer || [])
      } catch (e) {
        pending.delete(id)
        rej(new OaaError('invalid', (e as Error)?.message))
      }
    })
  }
  const fire = (method: string, params?: unknown) => send(method, params).catch(() => {})

  // ---- 房间：use('room') 时进房间（宿主等到第一份 peers 才回），之后宿主推 self / peers / broadcast / error ----
  let self: RoomSelf
  let peers: Peer[] = []
  let joining: Promise<RoomCap | null> | null = null
  let presence: [unknown] | null = null
  const peerCbs = new Set<Fn<Peer[]>>()
  const msgCbs = new Set<Fn>()
  const setPeers = (p: Peer[], notify: boolean) => {
    peers = p
    if (notify) for (const cb of peerCbs) safe(cb, p.slice())
  }
  const join = (again: boolean) =>
    send('room.join').then((r: { self: RoomSelf; peers: Peer[] }) => {
      self = r.self
      setPeers(r.peers, again)
    })
  const onRoom = (m: RoomPush) => {
    if (m.t === 'self') self = m.self
    else if (m.t === 'peers') setPeers(m.peers, true)
    else if (m.t === 'broadcast') for (const cb of msgCbs) safe(cb, { from: m.from, data: m.data })
    else if (m.t === 'error') warn(`room: ${m.code}${m.message ? ' ' + m.message : ''}`)
  }
  const listen = <T>(set: Set<Fn<T>>, cb: Fn<T>) => (set.add(cb), () => void set.delete(cb))

  function onPort(e: MessageEvent) {
    const d = e.data as ResponseMessage & PushMessage
    if (!d) return
    if (d.id != null) {
      const p = pending.get(d.id)
      if (!p) return
      pending.delete(d.id)
      if (d.error) p[1](new OaaError(d.error.code, d.error.message, 'current' in d.error ? d.error.current : undefined))
      else p[0](d.result)
      return
    }
    const x = d.data as any
    switch (d.event) {
      case 'state':
        for (const [m, k, cb] of subs.values()) if (m === 'state' && x.key.startsWith(k)) safe(cb, x)
        break
      case 'db':
        for (const [m, k, cb] of subs.values()) if (m === 'db' && k === x.collection) safe(cb, { id: x.id, row: x.row, by: x.by })
        break
      case 'database':
        for (const [m, k, cb] of subs.values()) if (m === 'databases' && k === x.id) safe(cb, { seq: x.seq })
        break
      case 'comments':
        for (const cb of commentSubs.values()) safe(cb, x)
        break
      case 'agent':
        for (const cb of agentSubs.values()) safe(cb, undefined)
        break
      case 'content':
        for (const cb of versionSubs.values()) safe(cb, x)
        break
      case 'room':
        onRoom(x)
        break
      case 'sample': {
        const cb = tokens.get(x.sid)
        if (cb) safe(cb, x.text)
        break
      }
      case 'theme':
        applyTheme(x as Theme, true)
        break
      case 'lang':
        applyLang(x as Lang, true)
        break
      case 'disconnect':
        drop()
        start() // 宿主换了（比如网页重建了宿主）：重新握手
    }
  }

  function connect(p: MessagePort, i: ConnectInfo) {
    clearTimeout(timer)
    win.removeEventListener('message', onWindow as EventListener)
    port = p
    info = i
    cv = i.content?.version ?? i.artifact.version
    p.onmessage = onPort
    applyTheme(i.theme, readyDone)
    applyLang(i.lang, readyDone)
    // 重连时把订阅重新登记到新宿主
    for (const [sub, [m, , , params]] of subs) fire(m + '.subscribe', { ...params, sub })
    if (commentSubs.size) fire('comments.subscribe')
    if (agentSubs.size) fire('agent.subscribe')
    if (versionSubs.size) fire('content.subscribe')
    // 进过房间的：重新进（新宿主是新的房间连接），再把自己的 presence 设回去
    if (joining) join(true).then(() => presence && send('room.presence', { data: presence[0] })).catch(warn)
    for (const q of queued.splice(0)) p.postMessage({ method: 'page.error', params: q })
    // 新连接（宿主换了也算）：高度重新报一次
    sentHeight = -1
    if (i.autoHeight) watchSize()
    readyDone = true
    resolveReady({ artifact: i.artifact, theme: i.theme, lang })
  }

  function drop() {
    port?.close()
    port = null
    for (const [, rej] of pending.values()) rej(unavailable('disconnected from the app'))
    pending.clear()
  }

  function onWindow(e: MessageEvent) {
    const d = e.data
    if (d && d.oaa === 'connect' && d.v === 1 && d.channel === channel && d.nonce === nonce && e.source === parent && e.ports?.[0])
      connect(e.ports[0], d.info)
  }

  function hello() {
    if (port) return
    if (tries++ >= MAX_HELLO) {
      win.removeEventListener('message', onWindow as EventListener)
      return rejectReady(unavailable('no app answered: open this page from the app'))
    }
    parent!.postMessage({ oaa: 'hello', v: 1, channel, nonce }, '*')
    timer = setTimeout(hello, INTERVAL)
  }

  function start() {
    tries = 0
    win.addEventListener('message', onWindow as EventListener)
    hello()
  }

  if (parent && channel) start()
  else rejectReady(unavailable(parent ? 'missing data-oaa-channel' : 'not inside the app'))

  // ---- 自动高度（M5，docs/m5-contract.md §6）：宿主要 autoHeight 时报 <html> 的高度，变了才报，节流 100ms ----
  let watching = false
  let sentHeight = -1
  let sentAt = 0
  let sizeTimer: ReturnType<typeof setTimeout> | undefined
  function reportSize() {
    const sz = env.size
    if (!port || !info?.autoHeight || !sz) return
    const wait = sentAt + RESIZE_MS - Date.now()
    if (wait > 0) {
      sizeTimer ??= setTimeout(() => {
        sizeTimer = undefined
        reportSize()
      }, wait)
      return
    }
    const h = Math.max(0, Math.ceil(sz.height()))
    if (h === sentHeight || !Number.isFinite(h)) return
    sentHeight = h
    sentAt = Date.now()
    port.postMessage({ event: 'resize', data: { height: h } })
  }
  function watchSize() {
    if (!watching && env.size) {
      watching = true
      env.size.observe(reportSize)
    }
    reportSize()
  }

  // ---- 页面报错转给宿主 ----
  function report(message: unknown, stack?: unknown) {
    if (errors++ >= MAX_ERRORS) return
    const q = { message: String(message).slice(0, 2000), stack: stack ? String(stack).slice(0, 8000) : undefined }
    if (port) port.postMessage({ method: 'page.error', params: q })
    else if (queued.length < 20) queued.push(q)
  }
  win.addEventListener('error', ((e: ErrorEvent) => {
    // ResizeObserver 的那句无害提示不是错误，不报
    if (!e.error && isBenignPageError(e.message || '')) return
    report(e.message || 'Error', e.error?.stack || (e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : ''))
  }) as EventListener)
  win.addEventListener('unhandledrejection', ((e: PromiseRejectionEvent) => {
    const r = e.reason
    report(r instanceof Error ? `${r.name}: ${r.message}` : `Unhandled rejection: ${String(r)}`, r?.stack)
  }) as EventListener)
  win.addEventListener('securitypolicyviolation', ((e: SecurityPolicyViolationEvent) =>
    report(`Blocked by the sandbox (CSP ${e.effectiveDirective}): ${e.blockedURI || 'inline'}`, e.sourceFile ? `${e.sourceFile}:${e.lineNumber}` : '')) as EventListener)

  // ---- 能力 ----
  let subSeq = 0
  const abs = (u: string) => {
    try {
      return env.base ? new URL(u, env.base).href : u
    } catch {
      return u
    }
  }
  /** 带订阅号的订阅：m 是方法前缀，k 是推送时对的东西（前缀、集合、库 id） */
  const subscribe = (m: string, k: string, cb: Fn, params: object) => {
    const sub = ++subSeq
    subs.set(sub, [m, k, cb, params])
    if (port) fire(m + '.subscribe', { ...params, sub })
    return () => {
      if (subs.delete(sub) && port) fire(m + '.unsubscribe', { sub })
    }
  }
  /** 只记“订了没有”的订阅：每次订都告诉宿主（评论会马上推一次），最后一个取消时告诉宿主 */
  const flag = (map: Map<number, Fn>, m: string, cb: Fn) => {
    const sub = ++subSeq
    map.set(sub, cb)
    if (port) fire(m + '.subscribe')
    return () => {
      if (map.delete(sub) && !map.size && port) fire(m + '.unsubscribe')
    }
  }
  const voidly = (p: Promise<unknown>) => p.then(() => {})

  const collections = new Map<string, Collection>()
  const collection = (name: string): Collection => {
    name = String(name)
    let c = collections.get(name)
    if (!c) {
      const r = (method: string, o?: object) => send('db.' + method, { ...o, collection: name })
      collections.set(
        name,
        (c = {
          list: (q) => r('list', q),
          get: (id) => r('get', { id }),
          insert: (data, o) => r('insert', { data, id: o?.id }),
          update: (id, data, o) => r('update', { id, data, ifRev: o?.ifRev }),
          replace: (id, data, o) => r('replace', { id, data, ifRev: o?.ifRev }),
          delete: (id, o) => voidly(r('delete', { id, ifRev: o?.ifRev })),
          subscribe: (cb) => subscribe('db', name, cb, { collection: name }),
        }),
      )
    }
    return c
  }

  const database = (d: { id: string; title: string }): Database => {
    const id = d.id
    return {
      id,
      title: d.title,
      schema: () => send('databases.schema', { id }),
      query: (q) => send('databases.query', { ...q, id }),
      add: (props) => send('databases.add', { id, props }),
      update: (rowId, props) => send('databases.update', { id, rowId, props }),
      subscribe: (cb) => subscribe('databases', id, cb, { id }),
    }
  }

  const room: RoomCap = {
    get self() {
      return self
    },
    peers: () => peers.slice(),
    setPresence(data) {
      presence = [data]
      send('room.presence', { data }).catch(warn)
    },
    broadcast: (data) => void send('room.broadcast', { data }).catch(warn),
    onPeers: (cb) => listen(peerCbs, cb),
    onMessage: (cb) => listen(msgCbs, cb),
  }

  /** read / save 的回答带着版本号：记下来（content.version） */
  const at = <T extends { version: number }>(r: T) => ((cv = r.version), r)

  const caps: Capabilities = {
    user: { me: () => send('user.me'), members: () => send('user.members') },
    state: {
      get readonly() {
        return !!(info?.stateReadonly ?? info?.readonly)
      },
      get: (key) => send('state.get', { key }),
      set: (key, value, o) => send('state.set', { key, value, ifRev: o?.ifRev }),
      delete: (key, o) => voidly(send('state.delete', { key, ifRev: o?.ifRev })),
      list: (prefix = '') => send('state.list', { prefix }),
      subscribe: (prefix, cb) => {
        prefix = String(prefix ?? '')
        return subscribe('state', prefix, cb, { prefix })
      },
    },
    comments: {
      list: () => send('comments.list'),
      create: (input) => send('comments.create', { body: input?.body, anchor: input?.anchor }),
      reply: (threadId, body) => send('comments.reply', { threadId, body }),
      resolve: (threadId, resolved = true) => send('comments.resolve', { threadId, resolved }),
      subscribe: (cb) => flag(commentSubs, 'comments', cb), // 每次都发：宿主马上推一次完整列表
    },
    assets: {
      upload: (file, o) =>
        send('assets.upload', { file, name: o?.name }).then((a) => ({ ...a, path: a.url, url: abs(a.url) })),
    },
    downloads: { save: (data, filename, mime) => voidly(send('downloads.save', { data, filename, mime })) },
    db: { collection },
    room,
    databases: { open: (id) => send('databases.open', { id }).then((d) => d && database(d)) },
    agent: {
      get agent() {
        return info!.agent!
      },
      send: (message, o) => send('agent.send', { message, data: o?.data }),
      requests: () => send('agent.requests'),
      subscribe: (cb) => flag(agentSubs, 'agent', cb),
    },
    sample: {
      sample(input, o) {
        const sid = ++subSeq
        const cb = o?.onToken
        if (typeof cb === 'function') tokens.set(sid, cb)
        return send('sample.run', { input, maxTokens: o?.maxTokens, stream: tokens.has(sid), sid }).finally(() => tokens.delete(sid))
      },
    },
    content: {
      get version() {
        return cv
      },
      get editable() {
        return !!info?.content?.editable
      },
      read: (path) => send('content.read', { path }).then((r) => at(r).content),
      list: () => send('content.list'),
      save: (files, o) => send('content.save', { files, remove: o?.remove, label: o?.label }).then((r) => ({ version: at(r).version })),
      onVersion: (cb) => flag(versionSubs, 'content', cb),
    },
  }

  const get = (name: string): unknown =>
    name !== 'room'
      ? caps[name as keyof Capabilities]
      : (joining ??= join(false).then(
          () => room,
          () => (joining = null),
        ))

  return {
    version: '1',
    ready,
    use: ((name: string) =>
      ready.then(
        () => (CAPS.includes(name) && info!.capabilities.includes(name) ? get(name) : null),
        () => null,
      )) as Oaa['use'],
    on(event: string, cb: Fn) {
      const set = event === 'theme' ? themeCbs : event === 'lang' ? langCbs : null
      if (!set || typeof cb !== 'function') return () => {}
      set.add(cb)
      return () => void set.delete(cb)
    },
    OaaError: OaaError as unknown as Oaa['OaaError'],
  }
}
