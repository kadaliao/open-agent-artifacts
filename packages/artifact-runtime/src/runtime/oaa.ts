// 页面里的 window.oaa（docs/m1-contract.md §5）。这里只是工厂，不碰全局：窗口、父窗口、频道都从 env 传进来，
// 测试用假窗口；真正挂到 window 上的是 ./index.ts。打包后 gzip ≤ 6 KB（test/size.test.ts 检查），写得省一点。
import type { Capabilities, Oaa, OaaErrorCode, ReadyInfo, StateChange, Theme, Thread } from '../oaa.d.ts'
import type { ConnectInfo, PushMessage, ResponseMessage } from '../protocol.ts'

export interface RuntimeEnv {
  /** 页面自己的窗口：收握手消息、error、unhandledrejection、securitypolicyviolation */
  win: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>
  /** window.parent；不在 iframe 里（直接打开内容地址）时为 null */
  parent: { postMessage(message: unknown, targetOrigin: string): void } | null
  /** <script data-oaa-channel> */
  channel: string | null
  /** <html>：设 data-theme */
  root?: { setAttribute(name: string, value: string): void } | null
  /** matchMedia('(prefers-color-scheme: dark)')：连上宿主之前先跟系统 */
  dark?: { matches: boolean; addEventListener?(type: 'change', fn: () => void): void } | null
  /** 作品根目录的地址（/c/{ticket}/），把资源的相对地址补成绝对地址 */
  base?: string
  nonce?: string
}

const CAPS = ['user', 'state', 'comments', 'assets', 'downloads']
const INTERVAL = 250
const MAX_HELLO = 20
const MAX_ERRORS = 100

type Fn<T = any> = (x: T) => void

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
  const stateSubs = new Map<number, [string, Fn<StateChange>]>()
  const commentSubs = new Map<number, Fn<Thread[]>>()
  const themeCbs = new Set<Fn<Theme>>()
  const queued: { message: string; stack?: string }[] = []

  let resolveReady!: Fn<ReadyInfo>
  let rejectReady!: Fn<unknown>
  const ready = new Promise<ReadyInfo>((res, rej) => ((resolveReady = res), (rejectReady = rej)))
  ready.catch(() => {}) // 没人 await 时不算未处理的 rejection

  const unavailable = (m = 'not connected to the app') => new OaaError('unavailable', m)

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

  function onPort(e: MessageEvent) {
    const d = e.data as ResponseMessage & PushMessage
    if (!d) return
    if (d.id != null) {
      const p = pending.get(d.id)
      if (!p) return
      pending.delete(d.id)
      if (d.error) p[1](new OaaError(d.error.code, d.error.message, 'current' in d.error ? d.error.current : undefined))
      else p[0](d.result)
    } else if (d.event === 'state') {
      const c = d.data as StateChange
      for (const [prefix, cb] of stateSubs.values()) if (c.key.startsWith(prefix)) safe(cb, c)
    } else if (d.event === 'comments') {
      for (const cb of commentSubs.values()) safe(cb, d.data as Thread[])
    } else if (d.event === 'theme') {
      applyTheme(d.data as Theme, true)
    } else if (d.event === 'disconnect') {
      drop()
      start() // 宿主换了（比如网页重建了宿主）：重新握手
    }
  }

  function connect(p: MessagePort, i: ConnectInfo) {
    clearTimeout(timer)
    win.removeEventListener('message', onWindow as EventListener)
    port = p
    info = i
    p.onmessage = onPort
    applyTheme(i.theme, readyDone)
    // 重连时把订阅重新登记到新宿主
    for (const [sub, [prefix]] of stateSubs) fire('state.subscribe', { sub, prefix })
    if (commentSubs.size) fire('comments.subscribe')
    for (const q of queued.splice(0)) p.postMessage({ method: 'page.error', params: q })
    readyDone = true
    resolveReady({ artifact: i.artifact, theme: i.theme })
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

  // ---- 页面报错转给宿主 ----
  function report(message: unknown, stack?: unknown) {
    if (errors++ >= MAX_ERRORS) return
    const q = { message: String(message).slice(0, 2000), stack: stack ? String(stack).slice(0, 8000) : undefined }
    if (port) port.postMessage({ method: 'page.error', params: q })
    else if (queued.length < 20) queued.push(q)
  }
  win.addEventListener('error', ((e: ErrorEvent) =>
    report(e.message || 'Error', e.error?.stack || (e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : ''))) as EventListener)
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
  const caps: Capabilities = {
    user: { me: () => send('user.me'), members: () => send('user.members') },
    state: {
      get readonly() {
        return !!info?.readonly
      },
      get: (key) => send('state.get', { key }),
      set: (key, value, o) => send('state.set', { key, value, ifRev: o?.ifRev }),
      delete: (key, o) => send('state.delete', { key, ifRev: o?.ifRev }).then(() => {}),
      list: (prefix = '') => send('state.list', { prefix }),
      subscribe(prefix, cb) {
        const sub = ++subSeq
        prefix = String(prefix ?? '')
        stateSubs.set(sub, [prefix, cb])
        if (port) fire('state.subscribe', { sub, prefix })
        return () => {
          if (stateSubs.delete(sub) && port) fire('state.unsubscribe', { sub })
        }
      },
    },
    comments: {
      list: () => send('comments.list'),
      create: (input) => send('comments.create', { body: input?.body, anchor: input?.anchor }),
      reply: (threadId, body) => send('comments.reply', { threadId, body }),
      resolve: (threadId, resolved = true) => send('comments.resolve', { threadId, resolved }),
      subscribe(cb) {
        const sub = ++subSeq
        commentSubs.set(sub, cb)
        if (port) fire('comments.subscribe') // 每次都发：宿主马上推一次完整列表
        return () => {
          if (commentSubs.delete(sub) && !commentSubs.size && port) fire('comments.unsubscribe')
        }
      },
    },
    assets: {
      upload: (file, o) =>
        send('assets.upload', { file, name: o?.name }).then((a) => ({ ...a, path: a.url, url: abs(a.url) })),
    },
    downloads: { save: (data, filename, mime) => send('downloads.save', { data, filename, mime }).then(() => {}) },
  }

  return {
    version: '1',
    ready,
    use: ((name: string) =>
      ready.then(
        () => (CAPS.includes(name) && info!.capabilities.includes(name) ? caps[name as keyof Capabilities] : null),
        () => null,
      )) as Oaa['use'],
    on(event: string, cb: Fn<Theme>) {
      if (event !== 'theme' || typeof cb !== 'function') return () => {}
      themeCbs.add(cb)
      return () => void themeCbs.delete(cb)
    },
    OaaError: OaaError as unknown as Oaa['OaaError'],
  }
}
