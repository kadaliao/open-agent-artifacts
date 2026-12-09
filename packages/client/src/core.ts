// 薄封装：每个 HTTP 接口一个方法，返回解析好的 JSON。浏览器（cookie 或 token）和 Node 18+（token）都能用。
// 路径、请求体、响应的类型都从 docs/openapi.json 生成的 openapi.ts 来（call() 按 paths 检查），文档和这里对不上时编译就报错。
import type { paths } from './openapi.ts'
import type * as T from './types.ts'
import type {
  AgentNotification,
  AuthConfig,
  Cond,
  DbHistory,
  DbHistoryItem,
  DbMeta,
  Filter,
  InboxItem,
  InboxNotification,
  InviteInfo,
  Schema,
  Thread,
  TrashItem,
  TrashList,
  Version,
  View,
} from './types.ts'
import type { DbStore } from './db/store.ts'
import { ApiConnectionError, ApiError, ApiTimeoutError, errorFrom, isApiError, parseRetryAfter } from './errors.ts'
import { openEvents, type EventsHandle } from './events.ts'
import { VERSION } from './version.ts'
import type { OpenPageOptions, PageConn } from './page.ts'

// 协作文档（要 Yjs）和本地数据库（要 WASM 引擎）放在另外两个模块里，用到才加载：
// import '@open-agent-artifacts/client'（全部）或者 '@open-agent-artifacts/client/page'、'@open-agent-artifacts/client/db' 会把它们登记到这里。
export type OpenPageFn = (id: string, o: OpenPageOptions & { url: string; token?: string; WebSocket?: unknown }) => PageConn
export type DbFactory = (client: OadClient, id: string) => DbStore
export interface ClientPlugins {
  openPage?: OpenPageFn
  database?: DbFactory
}
const globalPlugins: ClientPlugins = {}
/** 全局登记（所有客户端都能用）。打包工具可能把只为副作用引入的模块摇掉，所以要显式调一次：
 *    import { openPage } from '@open-agent-artifacts/client/page';  registerPlugin('openPage', openPage) */
export function registerPlugin<K extends keyof ClientPlugins>(k: K, f: NonNullable<ClientPlugins[K]>) {
  globalPlugins[k] = f
}

export interface ClientOptions {
  /** 服务器地址，比如 https://docs.example.com；空字符串是同源（网页里） */
  baseUrl?: string
  /** Agent / 服务端用的 token（Authorization: Bearer），也可以是 JWT。不给就靠 cookie（浏览器里登录过） */
  token?: string | (() => string | null | undefined)
  /** 'include' | 'same-origin' | 'omit'：浏览器里带不带 cookie。默认 baseUrl 为空时 same-origin，否则 include */
  credentials?: RequestCredentials
  /** 换掉 fetch（测试、代理） */
  fetch?: typeof fetch
  /** 服务器给人看的错误信息用哪种语言 */
  locale?: string | (() => string)
  /** 每个请求多带的头（比如 header 登录时宿主自己转发） */
  headers?: Record<string, string>
  /** Node 18–21 没有全局 WebSocket：传一个进来（比如 ws 包） */
  WebSocket?: unknown
  /** 失败了最多重试几次（默认 2）：429；502 / 503 / 504（POST、PATCH 除外）；连不上（GET、PUT、DELETE，或者确定没发出去） */
  maxRetries?: number
  /** 连不上（请求没拿到响应）时要不要重试，默认要。网页里设 false：断网了马上报错，不白等一秒多；429、503 这些照样重试 */
  retryConnectionErrors?: boolean
  /** 单个请求的超时（毫秒，默认 60 秒；0 是不限）。事件流只限连接，不限总时长 */
  timeout?: number
}

/** 正文：format 是 'html' 时返回 { html, version }（服务器 0.3 起有） */
export interface HtmlContent {
  html: string
  version: string
  total?: number | null
  /** html 里图片、文件地址的签名什么时候过期（毫秒时间戳）；没有签名地址时是 null。缓存这段 HTML 别超过它 */
  assets_expire_at?: number | null
}

/** 嵌入网页的地址：<base>/p/<id>?embed=1[&theme=][&lang=][#token=]。token 放在 # 后面，不进服务器日志和 Referer */
export function embedUrl(baseUrl: string, pageId: string, o: { theme?: 'light' | 'dark' | string; lang?: string; token?: string } = {}): string {
  let u = baseUrl.replace(/\/+$/, '') + '/p/' + encodeURIComponent(pageId) + '?embed=1'
  if (o.theme) u += '&theme=' + encodeURIComponent(o.theme)
  if (o.lang) u += '&lang=' + encodeURIComponent(o.lang)
  if (o.token) u += '#token=' + o.token
  return u
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** 第 n 次重试前等多久（毫秒）：Retry-After 照它（最多 60 秒）；没有就 0.5 秒 × 2^n，最多 8 秒，加 0–25% 的随机 */
export function retryDelay(n: number, retryAfter?: number): number {
  if (retryAfter !== undefined) return Math.min(60, retryAfter) * 1000
  return Math.min(8000, 500 * 2 ** n) * (1 + Math.random() * 0.25)
}
// 这些错误码说明连接根本没建起来（请求没发出去），POST 也能放心重发
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_CONNECT'])
const notSent = (e: unknown) => {
  const c = (e as { cause?: { code?: string } })?.cause
  return !!c && NOT_SENT.has(c.code ?? '')
}
// 不直接写 process：浏览器项目（没有 @types/node）也要能编译这个文件
const IS_NODE = (() => {
  const g = globalThis as { process?: { versions?: { node?: string } }; window?: unknown }
  return !!g.process?.versions?.node && typeof g.window === 'undefined'
})()


// ---------- 从 paths 推出每个操作的类型 ----------
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete'
/** 这个路径有哪些方法 */
export type MethodOf<P extends keyof paths> = { [K in Method]: [NonNullable<paths[P][K]>] extends [never] ? never : K }[Method]
type Op<P extends keyof paths, M extends Method> = NonNullable<paths[P][M]>
type Json<X> = X extends { content: { 'application/json': infer J } } ? J : undefined
/** 成功时的响应体（200 / 201；204 是 undefined） */
export type ResponseOf<P extends keyof paths, M extends MethodOf<P>> =
  Op<P, M> extends { responses: infer R }
    ? R extends { 200: infer A }
      ? Json<A>
      : R extends { 201: infer B }
        ? Json<B>
        : undefined
    : never
/** 请求体（JSON） */
export type BodyOf<P extends keyof paths, M extends MethodOf<P>> = Op<P, M> extends { requestBody?: infer B } ? ([NonNullable<B>] extends [never] ? never : Json<NonNullable<B>>) : never
/** 查询参数 */
export type QueryOf<P extends keyof paths, M extends MethodOf<P>> = Op<P, M> extends { parameters: { query?: infer Q } } ? NonNullable<Q> : never
type PathParams<P extends string> = P extends `${string}{${infer K}}${infer Rest}` ? Record<K | keyof PathParams<Rest>, string | number> : Record<never, never>

/** 一页的结果：带 next_cursor 的那几个列表（版本、库的历史、回收站、Agent 通知、收件箱） */
export interface PageOf<I> {
  items: I[]
  next_cursor?: string | null
}
/** 按 next_cursor 一页一页往下取，逐条给出来。break 出循环就不再取了。 */
export async function* paginate<I>(fetchPage: (cursor: string | undefined) => Promise<PageOf<I>>): AsyncGenerator<I, void, undefined> {
  let cursor: string | undefined
  for (;;) {
    const p = await fetchPage(cursor)
    for (const x of p.items) yield x
    // 没有下一页、这页是空的、或者游标没往前走（服务器的毛病）：停
    if (!p.next_cursor || !p.items.length || p.next_cursor === cursor) return
    cursor = p.next_cursor
  }
}

/** 文档里只写了 object 的（表结构、视图）：按手写的类型看 */
const loose = <X>(p: Promise<unknown>) => p as Promise<X>

/** 原样发出去的请求体（文件、字节、文字） */
export type Body = Blob | ArrayBuffer | Uint8Array | string

/** 作品自带数据的查询：where 是 { 字段: 值 }（也可以直接给 JSON 字符串），order 是字段名（前面加 - 是倒序） */
export interface ArtifactRowQuery {
  where?: Record<string, unknown> | string
  order?: string
  limit?: number
  cursor?: string
}
/** 审计日志的筛选（docs/m5-contract.md §4）：cursor / before 是上一页的 next_cursor；action 以 * 结尾按前缀 */
export interface AuditQuery {
  cursor?: string
  before?: string
  limit?: number
  action?: string
  actor?: string
  target?: string
}
const rowQuery = (q: ArtifactRowQuery) => ({ ...q, where: q.where === undefined || typeof q.where === 'string' ? q.where : JSON.stringify(q.where) })

const val = <V>(v: V | (() => V)) => (typeof v === 'function' ? (v as () => V)() : v)

export function createClient(opts: ClientOptions = {}, extra: ClientPlugins = {}) {
  const plugins = new Proxy({} as ClientPlugins, { get: (_, k: keyof ClientPlugins) => extra[k] ?? globalPlugins[k] })
  const base = (opts.baseUrl ?? '').replace(/\/$/, '')
  const API = base + '/api/v1'
  const f = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  const credentials = opts.credentials ?? (base ? 'include' : 'same-origin')
  const maxRetries = opts.maxRetries ?? 2
  const timeout = opts.timeout ?? 60_000
  const headers = (json: boolean): Record<string, string> => {
    // 浏览器不让改 User-Agent，只在 Node 里带
    const h: Record<string, string> = IS_NODE ? { 'user-agent': 'open-agent-artifacts-js/' + VERSION } : {}
    Object.assign(h, opts.headers ?? {})
    const tok = opts.token ? val(opts.token) : null
    if (tok) h.authorization = 'Bearer ' + tok
    const loc = opts.locale ? val(opts.locale) : null
    if (loc) h['accept-language'] = loc === 'en' ? 'en' : loc === 'zh' ? 'zh-CN' : loc
    if (json) h['content-type'] = 'application/json'
    return h
  }

  /** 发请求，带超时和重试；read 在超时的范围里读响应（读完才算这个请求结束） */
  async function send<R>(url: string, init: RequestInit, read: (r: Response) => Promise<R>): Promise<R> {
    const method = (init.method ?? 'GET').toUpperCase()
    const idempotent = method === 'GET' || method === 'HEAD' || method === 'PUT' || method === 'DELETE'
    for (let n = 0; ; n++) {
      const ctrl = new AbortController()
      let timedOut = false
      const t = timeout > 0 ? setTimeout(() => ((timedOut = true), ctrl.abort()), timeout) : null
      try {
        let r: Response
        try {
          r = await f(url, { ...init, credentials, signal: ctrl.signal })
        } catch (e) {
          if (timedOut) throw new ApiTimeoutError(`${method} ${url}：${timeout} 毫秒没有响应`)
          if (n < maxRetries && opts.retryConnectionErrors !== false && (idempotent || notSent(e))) {
            await sleep(retryDelay(n))
            continue
          }
          throw new ApiConnectionError(`${method} ${url}：连不上（${(e as Error)?.message ?? e}）`, { cause: e })
        }
        if (!r.ok) {
          const retryable = r.status === 429 || ((r.status === 502 || r.status === 503 || r.status === 504) && method !== 'POST' && method !== 'PATCH')
          if (retryable && n < maxRetries) {
            const wait = retryDelay(n, parseRetryAfter(r.headers.get('retry-after')))
            await r.body?.cancel().catch(() => {})
            if (t) clearTimeout(t)
            await sleep(wait)
            continue
          }
          throw await errorFrom(r)
        }
        try {
          return await read(r)
        } catch (e) {
          if (timedOut) throw new ApiTimeoutError(`${method} ${url}：${timeout} 毫秒没有读完`)
          throw e
        }
      } finally {
        if (t) clearTimeout(t)
      }
    }
  }

  const readJson = async <R>(r: Response): Promise<R> => {
    if (r.status === 204) return undefined as R
    const text = await r.text()
    return (text ? JSON.parse(text) : undefined) as R
  }

  /** 发一个任意的请求（路径不在文档里、或者想自己拼时用） */
  function req<R>(method: string, path: string, body?: unknown): Promise<R> {
    return send(API + path, { method, headers: headers(body !== undefined), body: body === undefined ? undefined : JSON.stringify(body) }, readJson<R>)
  }

  /** 拿二进制（文件、导出的 CSV） */
  const blob = (path: string, q?: Record<string, string | number | undefined>) => {
    const qs = q ? Object.entries(q).filter(([, v]) => v !== undefined) : []
    return send(API + path + (qs.length ? '?' + new URLSearchParams(qs.map(([k, v]) => [k, String(v)])) : ''), { headers: headers(false) }, (r) => r.blob())
  }
  const enc = encodeURIComponent
  /** 请求体就是文件本身（作品的 zip、资源、导入的 Markdown）：type 不给时用 Blob 的类型，再没有是 application/octet-stream */
  const raw = <R>(method: string, path: string, data: Body, type?: string, q: Record<string, string | number | undefined> = {}) => {
    const qs = Object.entries(q).filter(([, v]) => v !== undefined && v !== '') as [string, string][]
    const ct = type || (data instanceof Blob && data.type) || 'application/octet-stream'
    return send(
      API + path + (qs.length ? '?' + new URLSearchParams(qs.map(([k, v]) => [k, String(v)])) : ''),
      { method, headers: { ...headers(false), 'content-type': ct }, body: data as BodyInit },
      (r) => readJson<R>(r),
    )
  }
  let defaultWs: Promise<string> | null = null

  /** 按文档调一个接口：路径模板、方法、参数、请求体、响应都有类型 */
  function call<P extends keyof paths & string, M extends MethodOf<P>>(
    method: M,
    path: P,
    o: { path?: PathParams<P>; query?: QueryOf<P, M> | Record<string, string | number | boolean | undefined>; body?: BodyOf<P, M> } = {},
  ): Promise<ResponseOf<P, M>> {
    let url: string = path.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(String((o.path as Record<string, unknown>)?.[k] ?? '')))
    if (o.query) {
      const q = Object.entries(o.query as Record<string, unknown>).filter(([, v]) => v !== undefined && v !== null)
      if (q.length) url += '?' + new URLSearchParams(q.map(([k, v]) => [k, String(v)]))
    }
    return req<ResponseOf<P, M>>(method.toUpperCase(), url, o.body)
  }

  const dbs = new Map<string, DbStore>()

  function contentFn(id: string, format: 'html', q?: { limit?: number }): Promise<HtmlContent>
  function contentFn(id: string, format?: 'markdown' | 'json', q?: { limit?: number }): Promise<ResponseOf<'/pages/{id}/content', 'get'>>
  function contentFn(id: string, format: 'markdown' | 'json' | 'html' = 'markdown', q: { limit?: number } = {}) {
    return call('get', '/pages/{id}/content', { path: { id }, query: { format, ...q } })
  }

  const client = {
    baseUrl: base,
    apiUrl: API,
    request: req,
    call,

    // ---------- 登录、自己 ----------
    authConfig: () => call('get', '/auth/config') as Promise<AuthConfig>,
    login: (email: string, password: string) => call('post', '/auth/login', { body: { email, password } }),
    /** 演示登录（服务器配了 OAA_DEMO_USER 时，auth_config.demo 为 true）：不用密码，以只读的演示账号登录 */
    demoLogin: () => call('post', '/auth/demo'),
    logout: () => call('post', '/auth/logout'),
    signup: (b: BodyOf<'/auth/signup', 'post'>) => call('post', '/auth/signup', { body: b }),
    me: () => call('get', '/me'),
    /** /me 里第一个工作区的 id（取一次就记住） */
    defaultWorkspace: (): Promise<string> =>
      (defaultWs ??= call('get', '/me').then(
        (m) => {
          const id = m.workspaces[0]?.id
          if (!id) throw new Error('这个用户还没有工作区')
          return id
        },
        (e) => {
          defaultWs = null
          throw e
        },
      )),
    patchMe: (b: BodyOf<'/me', 'patch'>) => call('patch', '/me', { body: b }),
    changePassword: (current: string, next: string) => call('post', '/me/password', { body: { current, new: next } }),

    // ---------- 页面 ----------
    pages: (ws: string) => call('get', '/workspaces/{ws}/pages', { path: { ws } }).then((r) => r.pages),
    createPage: (ws: string, b: BodyOf<'/workspaces/{ws}/pages', 'post'>) => call('post', '/workspaces/{ws}/pages', { path: { ws }, body: b }),
    page: (id: string) => call('get', '/pages/{id}', { path: { id } }),
    // 移动：after 不给 = 放最后，after: null = 放最前
    patchPage: (id: string, b: BodyOf<'/pages/{id}', 'patch'>) => call('patch', '/pages/{id}', { path: { id }, body: b }),
    deletePage: (id: string) => call('delete', '/pages/{id}', { path: { id } }),
    /** 正文：Markdown（默认）、文档 JSON 或只读 HTML（{ html, version }），带 version（改的时候当 base）。limit：只要前 N 个顶层块 */
    content: contentFn,
    putContent: (id: string, b: BodyOf<'/pages/{id}/content', 'put'>) => call('put', '/pages/{id}/content', { path: { id }, body: b }),
    block: (id: string, block: string) => call('get', '/pages/{id}/blocks/{block_id}', { path: { id, block_id: block } }),
    putBlock: (id: string, block: string, b: BodyOf<'/pages/{id}/blocks/{block_id}', 'put'>) =>
      call('put', '/pages/{id}/blocks/{block_id}', { path: { id, block_id: block }, body: b }),
    insertBlocks: (id: string, b: BodyOf<'/pages/{id}/blocks', 'post'>) => call('post', '/pages/{id}/blocks', { path: { id }, body: b }),
    deleteBlock: (id: string, block: string) => call('delete', '/pages/{id}/blocks/{block_id}', { path: { id, block_id: block } }),
    authors: (id: string) => call('get', '/pages/{id}/authors', { path: { id } }),

    // ---------- 评论 ----------
    threads: (page: string, resolved: 'all' | 'true' | 'false' = 'all') =>
      call('get', '/pages/{id}/comments', { path: { id: page }, query: { resolved } }).then((r) => r.threads),
    createThread: (page: string, b: BodyOf<'/pages/{id}/comments', 'post'>) => call('post', '/pages/{id}/comments', { path: { id: page }, body: b }),
    reply: (thread: string, b: BodyOf<'/threads/{id}/comments', 'post'>) => call('post', '/threads/{id}/comments', { path: { id: thread }, body: b }),
    editComment: (id: string, body: string) => call('patch', '/comments/{id}', { path: { id }, body: { body } }),
    deleteComment: (id: string) => call('delete', '/comments/{id}', { path: { id } }),
    resolveThread: (id: string, resolved: boolean) => call('patch', '/threads/{id}', { path: { id }, body: { resolved } }),

    // ---------- Agent ----------
    agents: (ws: string) => call('get', '/workspaces/{ws}/agents', { path: { ws } }).then((r) => r.agents),
    createAgent: (ws: string, b: BodyOf<'/workspaces/{ws}/agents', 'post'>) => call('post', '/workspaces/{ws}/agents', { path: { ws }, body: b }),
    patchAgent: (id: string, b: BodyOf<'/agents/{id}', 'patch'>) => call('patch', '/agents/{id}', { path: { id }, body: b }),
    revokeAgent: (id: string) => call('delete', '/agents/{id}', { path: { id } }),
    reissueToken: (id: string) => call('post', '/agents/{id}/token', { path: { id } }),
    reissueWebhookSecret: (id: string) => call('post', '/agents/{id}/webhook-secret', { path: { id } }),
    /** Agent 自己取通知（要 Agent 的 token）。wait：没有就等几秒（长轮询，最多 60） */
    agentNotifications: (q: QueryOf<'/agent/notifications', 'get'> = {}) => call('get', '/agent/notifications', { query: q }),
    ackAgentNotifications: (b: BodyOf<'/agent/notifications/ack', 'post'>) => call('post', '/agent/notifications/ack', { body: b }),
    /** 从 after 往后逐条取完（不等新的） */
    eachAgentNotification: (q: { after?: number; limit?: number } = {}): AsyncGenerator<AgentNotification> =>
      paginate((cursor) => call('get', '/agent/notifications', { query: { ...q, cursor } }).then((r) => ({ items: r.notifications, next_cursor: r.next_cursor }))),
    /** Agent 通知的实时流（SSE，事件名 notification，data 是 AgentNotification）；断了自动重连，从上次收到的接着来 */
    agentEvents: (q: { after?: number } = {}): EventsHandle =>
      openEvents(`${API}/agent/notifications/stream${q.after !== undefined ? '?after=' + q.after : ''}`, {
        credentials,
        headers: () => headers(false),
        fetch: f,
        timeout,
      }),

    // ---------- 成员、邀请、工作区 ----------
    members: (ws: string) => call('get', '/workspaces/{ws}/members', { path: { ws } }).then((r) => r.members),
    patchMember: (ws: string, user: string, role: T.Role) => call('patch', '/workspaces/{ws}/members/{user}', { path: { ws, user }, body: { role } }),
    removeMember: (ws: string, user: string) => call('delete', '/workspaces/{ws}/members/{user}', { path: { ws, user } }),
    patchWorkspace: (ws: string, b: BodyOf<'/workspaces/{ws}', 'patch'>) => call('patch', '/workspaces/{ws}', { path: { ws }, body: b }),
    invites: (ws: string) => call('get', '/workspaces/{ws}/invites', { path: { ws } }).then((r) => r.invites),
    createInvite: (ws: string, b: BodyOf<'/workspaces/{ws}/invites', 'post'>) => call('post', '/workspaces/{ws}/invites', { path: { ws }, body: b }),
    deleteInvite: (ws: string, token: string) => call('delete', '/workspaces/{ws}/invites/{token}', { path: { ws, token } }),
    inviteInfo: (token: string) => call('get', '/invites/{token}', { path: { token } }) as Promise<InviteInfo>,
    acceptInvite: (token: string) => call('post', '/invites/{token}/accept', { path: { token } }),

    // ---------- 收件箱 ----------
    /** 一页（新的在前）；items 是拍平以后的 */
    inbox: (q: QueryOf<'/me/notifications', 'get'> = {}) =>
      call('get', '/me/notifications', { query: { limit: 50, ...q } }).then((r) => ({ ...r, items: r.notifications.map(flatInbox) })),
    eachInbox: (q: { limit?: number } = {}): AsyncGenerator<InboxItem> =>
      paginate((cursor) => call('get', '/me/notifications', { query: { ...q, cursor } }).then((r) => ({ items: r.notifications.map(flatInbox), next_cursor: r.next_cursor }))),
    markRead: (b: BodyOf<'/me/notifications/read', 'post'>) => call('post', '/me/notifications/read', { body: b }),

    // ---------- 数据库 ----------
    createDatabase: (ws: string, b: BodyOf<'/workspaces/{ws}/databases', 'post'>) =>
      loose<DbMeta>(call('post', '/workspaces/{ws}/databases', { path: { ws }, body: b })),
    getDatabase: (id: string) => loose<DbMeta>(call('get', '/databases/{id}', { path: { id } })),
    /** 从 CSV 建一个库（第一行是表头） */
    importCsv: (ws: string, csv: string | Blob, q: { title?: string; parent_id?: string } = {}) => {
      const qs = Object.entries(q).filter(([, v]) => v !== undefined && v !== null) as [string, string][]
      return send(
        `${API}/workspaces/${enc(ws)}/databases/import${qs.length ? '?' + new URLSearchParams(qs) : ''}`,
        { method: 'POST', headers: { ...headers(false), 'content-type': 'text/csv' }, body: csv },
        (r) => readJson<DbMeta>(r),
      )
    },
    /** 导出成 CSV（文字） */
    exportCsv: (id: string) => send(`${API}/databases/${enc(id)}/export.csv`, { headers: headers(false) }, (r) => r.text()),
    dbRows: (id: string, since?: number) => call('get', '/databases/{id}/rows', { path: { id }, query: { since } }),
    addRows: (id: string, rows: BodyOf<'/databases/{id}/rows', 'post'>['rows']) => call('post', '/databases/{id}/rows', { path: { id }, body: { rows } }),
    patchRows: (id: string, ops: BodyOf<'/databases/{id}/rows', 'patch'>['ops']) => call('patch', '/databases/{id}/rows', { path: { id }, body: { ops } }),
    deleteRows: (id: string, ids: string[]) => call('delete', '/databases/{id}/rows', { path: { id }, body: { ids } }),
    deleteRow: (id: string, row: string) => call('delete', '/databases/{id}/rows/{row}', { path: { id, row } }),
    /** 服务器算的查询（筛选、排序、分组、汇总，带 computed） */
    queryDatabase: (id: string, q: BodyOf<'/databases/{id}/query', 'post'>) => call('post', '/databases/{id}/query', { path: { id }, body: q }),
    patchSchema: (id: string, ops: Record<string, unknown>[]) =>
      loose<{ schema: Schema; seq: number; changes: Record<string, unknown>[]; warnings?: string[] }>(
        call('patch', '/databases/{id}/schema', { path: { id }, body: { ops } as BodyOf<'/databases/{id}/schema', 'patch'> }),
      ),
    undoSchema: (id: string, seq: number) =>
      loose<{ schema: Schema; seq: number; views: View[] }>(call('post', '/databases/{id}/schema/undo', { path: { id }, body: { seq } })),
    putViews: (id: string, views: View[]) =>
      loose<{ views: View[] }>(call('put', '/databases/{id}/views', { path: { id }, body: { views } as unknown as BodyOf<'/databases/{id}/views', 'put'> })),
    addView: (id: string, view: Partial<View>) =>
      loose<View>(call('post', '/databases/{id}/views', { path: { id }, body: view as BodyOf<'/databases/{id}/views', 'post'> })),
    patchView: (id: string, view: string, b: Partial<View>) =>
      loose<View>(call('patch', '/databases/{id}/views/{view}', { path: { id, view }, body: b as BodyOf<'/databases/{id}/views/{view}', 'patch'> })),
    deleteView: (id: string, view: string) => call('delete', '/databases/{id}/views/{view}', { path: { id, view } }),
    pressButton: (id: string, row: string, key: string) => call('post', '/databases/{id}/button/{row}/{key}', { path: { id, row, key } }),
    /** 库的历史，一页（新的在前） */
    dbHistory: (db: string, q: QueryOf<'/databases/{id}/history', 'get'> = {}) =>
      call('get', '/databases/{id}/history', { path: { id: db }, query: q }) as Promise<DbHistory>,
    eachDbHistory: (db: string, q: { row?: string; prop?: string; limit?: number } = {}): AsyncGenerator<DbHistoryItem> =>
      paginate((cursor) => (call('get', '/databases/{id}/history', { path: { id: db }, query: { ...q, cursor } }) as Promise<DbHistory>)),
    dbUndo: (db: string, seq: number) => call('post', '/databases/{id}/history/undo', { path: { id: db }, body: { seq } }),

    // ---------- 搜索、历史版本 ----------
    search: (ws: string, q: string, limit = 20, kind: 'page' | 'row' | 'all' = 'all') =>
      call('get', '/workspaces/{ws}/search', { path: { ws }, query: { q, limit, kind } }).then((r) => r.results),
    /** 版本，一页（新的在前） */
    versions: (page: string, q: QueryOf<'/pages/{id}/versions', 'get'> = {}) => call('get', '/pages/{id}/versions', { path: { id: page }, query: q }),
    eachVersion: (page: string, q: { limit?: number } = {}): AsyncGenerator<Version> =>
      paginate((cursor) => call('get', '/pages/{id}/versions', { path: { id: page }, query: { ...q, cursor } }).then((r) => ({ items: r.versions, next_cursor: r.next_cursor }))),
    version: (page: string, v: number | string) => call('get', '/pages/{id}/versions/{v}', { path: { id: page, v } }),
    versionDiff: (page: string, v: number | string, to: number | 'current' = 'current') =>
      call('get', '/pages/{id}/versions/{v}/diff', { path: { id: page, v }, query: { to } }),
    restoreVersion: (page: string, v: number | string) => call('post', '/pages/{id}/versions/{v}/restore', { path: { id: page, v } }),
    saveVersion: (page: string, label: string) => call('post', '/pages/{id}/versions', { path: { id: page }, body: { label } }),

    // ---------- 回收站 ----------
    /** 一页（新删的在前） */
    trash: (ws: string, q: QueryOf<'/workspaces/{ws}/trash', 'get'> = {}) => call('get', '/workspaces/{ws}/trash', { path: { ws }, query: q }) as Promise<TrashList>,
    eachTrash: (ws: string, q: { limit?: number } = {}): AsyncGenerator<TrashItem> =>
      paginate((cursor) => call('get', '/workspaces/{ws}/trash', { path: { ws }, query: { ...q, cursor } }) as Promise<TrashList>),
    restoreTrash: (id: string) => call('post', '/trash/{id}/restore', { path: { id } }),
    purgeTrash: (id: string) => call('delete', '/trash/{id}', { path: { id } }),

    // ---------- 分享 ----------
    getShare: (page: string) =>
      call('get', '/pages/{id}/share', { path: { id: page } }).catch((e) => {
        if (isApiError(e) && e.status === 404) return null
        throw e
      }),
    createShare: (page: string, b: BodyOf<'/pages/{id}/share', 'post'>) => call('post', '/pages/{id}/share', { path: { id: page }, body: b }),
    revokeShare: (page: string) => call('delete', '/pages/{id}/share', { path: { id: page } }),

    // ---------- 文件、链接卡片 ----------
    /** 上传文件（浏览器里有进度）。file 可以是 File / Blob，也可以是字节或字符串（这时用 name 给文件名）。
     *  pageId：归属节点（页面、库、行、作品），能看到它的人能读这个文件；不给时只有自己和管理员能读，
     *  之后经接口写进哪个节点就归到哪里 */
    upload(
      ws: string,
      input: Blob | ArrayBuffer | Uint8Array | string,
      o?: ((f: number) => void) | { name?: string; onProgress?: (f: number) => void; pageId?: string },
    ): Promise<T.Uploaded> {
      const opt = typeof o === 'function' ? { onProgress: o } : (o ?? {})
      const onProgress = opt.onProgress
      const file: Blob & { name?: string } = input instanceof Blob ? input : new Blob([input as BlobPart])
      const name = opt.name || file.name || 'file'
      const pageId = 'pageId' in opt ? opt.pageId : undefined
      const url = `${API}/workspaces/${encodeURIComponent(ws)}/files` + (pageId ? `?page_id=${encodeURIComponent(pageId)}` : '')
      if (typeof XMLHttpRequest !== 'undefined' && onProgress) {
        return new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest()
          xhr.open('POST', url)
          xhr.withCredentials = credentials !== 'omit'
          for (const [k, v] of Object.entries(headers(false))) xhr.setRequestHeader(k, v)
          xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              try {
                resolve(JSON.parse(xhr.responseText))
              } catch (e) {
                reject(e)
              }
            } else {
              let code = 'http_' + xhr.status
              let message = xhr.statusText
              try {
                const j = JSON.parse(xhr.responseText)
                code = j?.error?.code ?? code
                message = j?.error?.message ?? message
              } catch {
                /* 不是 JSON */
              }
              reject(new ApiError(xhr.status, code, message))
            }
          }
          xhr.onerror = () => reject(new ApiConnectionError('上传失败：连不上'))
          const fd = new FormData()
          fd.append('file', file, name)
          xhr.send(fd)
        })
      }
      const fd = new FormData()
      fd.append('file', file, name)
      return send(url, { method: 'POST', headers: headers(false), body: fd }, (r) => r.json())
    },
    /** 下载文件（Blob）；w：图片要多宽的缩略图 */
    download: (id: string, q: { w?: number } = {}) => blob(`/files/${enc(id)}`, q),
    /** 同上，地址里带文件名（下载时浏览器用这个名字） */
    downloadNamed: (id: string, name: string, q: { w?: number } = {}) => blob(`/files/${enc(id)}/${enc(name)}`, q),
    /** 按内容哈希取媒体（图片、附件） */
    media: (hash: string, q: { w?: number } = {}) => blob(`/media/${enc(hash)}`, q),
    /** 给文件、转存的图片签名：拿到不用登录就能打开的地址（<img>、链接带不了 token 时用）。urls 是 /api/v1/files/…、/api/v1/media/… 或文件 id，
     *  返回的 urls 一一对应（看不到的、不是本站文件的是 null），expires_at 是过期时间（毫秒）。签名不含 w，可以自己加 &w= */
    signFileUrls: (urls: string[]) => call('post', '/files/sign', { body: { urls } }),
    /** 把文件复制到一个节点（粘贴、拖进来别处的图片和文件时用）：新文件和原来的共用内容，归属这个节点。
     *  要能读原来的文件、能写这个节点；归属已经是它的原样返回 */
    copyFile: (id: string, pageId: string) => call('post', '/files/{id}/copy', { path: { id }, body: { page_id: pageId } }),
    /** 链接解析（卡片用）；失败返回 null */
    unfurl: (url: string) => call('get', '/unfurl', { query: { url } }).catch(() => null),

    // ---------- 作品（docs/m1-contract.md §3；M5 加进 SDK，docs/m5-contract.md §7） ----------
    /** 工作区里的作品，一页（最近更新的在前）；cursor 是下一页，没有了是 null */
    artifacts: (ws: string, q: { sort?: string; type?: string; q?: string; cursor?: string; limit?: number } = {}) =>
      call('get', '/workspaces/{ws}/artifacts', { path: { ws }, query: q }),
    /** 逐个取完所有作品（自动带 cursor 翻页） */
    eachArtifact: (ws: string, q: { sort?: string; type?: string; q?: string; limit?: number } = {}): AsyncGenerator<T.Artifact> =>
      paginate((cursor) => call('get', '/workspaces/{ws}/artifacts', { path: { ws }, query: { ...q, cursor } }).then((r) => ({ items: r.artifacts, next_cursor: r.cursor }))),
    /** 新建作品：files（自由作品要有 index.html），或 type（从类型建，不给 files 用类型的模板） */
    createArtifact: (ws: string, b: BodyOf<'/workspaces/{ws}/artifacts', 'post'>) => call('post', '/workspaces/{ws}/artifacts', { path: { ws }, body: b }),
    /** 上传一个 zip 或单个 HTML 建作品（zip 里只有一个顶层目录时去掉这一层） */
    importArtifact: (ws: string, data: Body, q: { title?: string; parent_id?: string; type?: string; contentType?: string } = {}) => {
      const { contentType, ...rest } = q
      return raw<T.Artifact>('POST', `/workspaces/${enc(ws)}/artifacts/import`, data, contentType, rest)
    },
    artifact: (id: string) => call('get', '/artifacts/{id}', { path: { id } }),
    /** 发新版本：base_version 要是最新版，不然 409 version_conflict（ApiError.details.live_version 是最新版本号） */
    publishArtifact: (id: string, b: BodyOf<'/artifacts/{id}/versions', 'post'>) => call('post', '/artifacts/{id}/versions', { path: { id }, body: b }),
    /** 按 old_text / new_text 改一个文本文件（每段 old_text 要恰好出现一次），生成新版本 */
    editArtifact: (id: string, b: BodyOf<'/artifacts/{id}/edit', 'post'>) => call('post', '/artifacts/{id}/edit', { path: { id }, body: b }),
    /** 版本（新的在前，不带文件清单） */
    artifactVersions: (id: string) => call('get', '/artifacts/{id}/versions', { path: { id } }).then((r) => r.versions),
    artifactVersion: (id: string, seq: number) => call('get', '/artifacts/{id}/versions/{seq}', { path: { id, seq } }),
    /** 把第 seq 版恢复成新的一版（base_version 给了就要是最新版） */
    restoreArtifactVersion: (id: string, seq: number, b: { base_version?: number } = {}) =>
      req<T.ArtifactVersion>('POST', `/artifacts/${enc(id)}/versions/${seq}/restore`, b),
    /** 某一版（不给是最新版）的文件清单 */
    artifactFiles: (id: string, q: { version?: number } = {}) => call('get', '/artifacts/{id}/files', { path: { id }, query: q }),
    /** 一个文件的原始字节（path 是作品里的路径，如 js/app.js） */
    artifactFile: (id: string, path: string, q: { version?: number } = {}) => blob(`/artifacts/${enc(id)}/files/${path.split('/').map(enc).join('/')}`, q),
    /** 整个作品打成 zip */
    artifactArchive: (id: string, q: { version?: number } = {}) => blob(`/artifacts/${enc(id)}/archive.zip`, q),
    /** 换掉能力声明，如 { state: {}, user: {} } */
    declareCapabilities: (id: string, capabilities: Record<string, unknown> | string[]) =>
      call('put', '/artifacts/{id}/capabilities', { path: { id }, body: { capabilities: capabilities as Record<string, never> } }),
    /** 内容票据：{ url, channel, version, expires_at }（iframe 的地址和宿主桥认运行时用的通道号） */
    artifactTicket: (id: string, q: { version?: number } = {}) => call('get', '/artifacts/{id}/ticket', { path: { id }, query: q }),
    /** 共享状态（按 key 排）；prefix 只要这个前缀的 */
    artifactState: (id: string, prefix?: string) =>
      call('get', '/artifacts/{id}/state', { path: { id }, query: { prefix } }).then((r) => r.entries as T.StateEntry[]),
    /** 一条状态；没有这个键是 null */
    getArtifactState: (id: string, key: string): Promise<T.StateEntry | null> =>
      call('get', '/artifacts/{id}/state/{key}', { path: { id, key } }).then(
        (r) => r as T.StateEntry,
        (e) => {
          if (isApiError(e) && e.status === 404 && e.code === 'not_found') return null
          throw e
        },
      ),
    /** 写一条状态。if_rev：要对上的修订号（0 = 必须还不存在），对不上 409 rev_conflict，ApiError.details.current 是现在的那条 */
    setArtifactState: (id: string, key: string, b: { value: unknown; if_rev?: number | null }) =>
      call('put', '/artifacts/{id}/state/{key}', { path: { id, key }, body: b as BodyOf<'/artifacts/{id}/state/{key}', 'put'> }).then((r) => r as T.StateEntry),
    deleteArtifactState: (id: string, key: string, q: { if_rev?: number } = {}) => call('delete', '/artifacts/{id}/state/{key}', { path: { id, key }, query: q }),
    /** 上传资源（页面里用 __oaa/files/{id}/{name}） */
    uploadArtifactAsset: (id: string, data: Body, q: { name?: string; contentType?: string } = {}) =>
      raw<T.ArtifactAsset>('POST', `/artifacts/${enc(id)}/assets`, data, q.contentType, { name: q.name ?? (data as { name?: string })?.name }),
    /** 作品自带数据（db 能力）的一页行。where 可以给对象（转成 JSON） */
    artifactRows: (id: string, collection: string, q: ArtifactRowQuery = {}) =>
      call('get', '/artifacts/{id}/db/{collection}', { path: { id, collection }, query: rowQuery(q) }).then((r) => r as T.ArtifactRowList),
    eachArtifactRow: (id: string, collection: string, q: Omit<ArtifactRowQuery, 'cursor'> = {}): AsyncGenerator<T.ArtifactRow> =>
      paginate((cursor) =>
        call('get', '/artifacts/{id}/db/{collection}', { path: { id, collection }, query: rowQuery({ ...q, cursor }) }).then((r) => ({
          items: r.rows as T.ArtifactRow[],
          next_cursor: r.cursor,
        })),
      ),
    artifactRow: (id: string, collection: string, row: string) =>
      call('get', '/artifacts/{id}/db/{collection}/{row}', { path: { id, collection, row } }).then((r) => r as T.ArtifactRow),
    insertArtifactRow: (id: string, collection: string, b: { data: Record<string, unknown>; id?: string }) =>
      call('post', '/artifacts/{id}/db/{collection}', { path: { id, collection }, body: b as BodyOf<'/artifacts/{id}/db/{collection}', 'post'> }).then((r) => r as T.ArtifactRow),
    /** 浅合并：值为 null 的字段删掉 */
    updateArtifactRow: (id: string, collection: string, row: string, b: { data: Record<string, unknown>; if_rev?: number | null }) =>
      call('patch', '/artifacts/{id}/db/{collection}/{row}', { path: { id, collection, row }, body: b as BodyOf<'/artifacts/{id}/db/{collection}/{row}', 'patch'> }).then(
        (r) => r as T.ArtifactRow,
      ),
    replaceArtifactRow: (id: string, collection: string, row: string, b: { data: Record<string, unknown>; if_rev?: number | null }) =>
      call('put', '/artifacts/{id}/db/{collection}/{row}', { path: { id, collection, row }, body: b as BodyOf<'/artifacts/{id}/db/{collection}/{row}', 'put'> }).then(
        (r) => r as T.ArtifactRow,
      ),
    deleteArtifactRow: (id: string, collection: string, row: string, q: { if_rev?: number } = {}) =>
      call('delete', '/artifacts/{id}/db/{collection}/{row}', { path: { id, collection, row }, query: q }),

    // ---------- 类型（docs/m3-contract.md） ----------
    /** 工作区能用的类型（内置 + 装的 + 原生） */
    types: (ws: string) => call('get', '/workspaces/{ws}/types', { path: { ws } }).then((r) => r.types),
    /** 类型详情（type.json、SKILL.md、文件清单）；version 不给是最新版 */
    getType: (ws: string, id: string, q: { version?: string } = {}) => call('get', '/workspaces/{ws}/types/{id}', { path: { ws, id }, query: q }),
    typeFile: (ws: string, id: string, path: string, q: { version?: string } = {}) =>
      blob(`/workspaces/${enc(ws)}/types/${enc(id)}/files/${path.split('/').map(enc).join('/')}`, q),
    /** 装一个类型：{ url }（zip 的地址），或者 zip 本身（Blob / 字节） */
    installType: (ws: string, src: { url: string } | Blob | ArrayBuffer | Uint8Array) =>
      src instanceof Blob || src instanceof ArrayBuffer || ArrayBuffer.isView(src)
        ? raw<T.TypeSummary>('POST', `/workspaces/${enc(ws)}/types`, src, 'application/zip')
        : call('post', '/workspaces/{ws}/types', { path: { ws }, body: src }),
    /** 卸载（version 不给卸掉全部版本）；还有作品在用时 409 type_in_use */
    uninstallType: (ws: string, id: string, q: { version?: string } = {}) => call('delete', '/workspaces/{ws}/types/{id}', { path: { ws, id }, query: q }),

    // ---------- 访问设置、用户组（docs/m5-contract.md §1、§2） ----------
    /** 节点的访问设置（能看就能读）：继承时 general、grants 是访问根的；my_role、can_manage 是调用者的 */
    pageAccess: (id: string) => call('get', '/pages/{id}/access', { path: { id } }).then((r) => r as T.AccessView),
    /** 改访问设置（要 full）：{ inherit: true }，或者 { inherit: false, general, grants }；改完自己不是 full 时 400 would_lock_out */
    setPageAccess: (id: string, b: T.AccessInput) => call('put', '/pages/{id}/access', { path: { id }, body: b }).then((r) => r as T.AccessView),
    /** 工作区的组（成员都能列）：名字、说明、成员数 */
    groups: (ws: string) => call('get', '/workspaces/{ws}/groups', { path: { ws } }).then((r) => r.groups as T.UserGroup[]),
    /** 建组（管理员）；重名 409 name_taken */
    createGroup: (ws: string, b: BodyOf<'/workspaces/{ws}/groups', 'post'>) =>
      call('post', '/workspaces/{ws}/groups', { path: { ws }, body: b }).then((r) => r as T.UserGroup),
    /** 一个组和它的组员 */
    group: (id: string) => call('get', '/groups/{id}', { path: { id } }).then((r) => r as T.GroupDetail),
    /** 改组名、说明、SSO 组名（external: null 清掉）（管理员） */
    patchGroup: (id: string, b: BodyOf<'/groups/{id}', 'patch'>) => call('patch', '/groups/{id}', { path: { id }, body: b }).then((r) => r as T.UserGroup),
    /** 删组（管理员），授权单子里给这个组的一起删 */
    deleteGroup: (id: string) => call('delete', '/groups/{id}', { path: { id } }),
    /** 把工作区成员（人或 agent）加进组（管理员） */
    addGroupMember: (id: string, user: string) => call('put', '/groups/{id}/members/{user_id}', { path: { id, user_id: user } }).then((r) => r as T.UserGroup),
    removeGroupMember: (id: string, user: string) =>
      call('delete', '/groups/{id}/members/{user_id}', { path: { id, user_id: user } }).then((r) => r as T.UserGroup),

    // ---------- 审计日志、工作区设置（docs/m5-contract.md §4、§5，管理员） ----------
    /** 一页审计，新的在前；带上 next_cursor 取下一页。action 以 * 结尾按前缀（auth.*） */
    auditLog: (ws: string, q: AuditQuery = {}) => call('get', '/workspaces/{ws}/audit', { path: { ws }, query: q }).then((r) => r as T.AuditList),
    eachAudit: (ws: string, q: Omit<AuditQuery, 'cursor' | 'before'> = {}): AsyncGenerator<T.AuditRow> =>
      paginate((cursor) =>
        call('get', '/workspaces/{ws}/audit', { path: { ws }, query: { ...q, cursor } }).then((r) => ({ items: r.items as T.AuditRow[], next_cursor: r.next_cursor })),
      ),
    /** 审计导出成 CSV（参数一样；limit 是最多导出几条，不给是全部） */
    auditCsv: (ws: string, q: AuditQuery = {}) => blob(`/workspaces/${enc(ws)}/audit.csv`, { ...q }),
    /** 工作区设置：内容 CSP 白名单、sample 的模型配置（key 只给 api_key_set）、谁能装类型 */
    wsSettings: (ws: string) => call('get', '/workspaces/{ws}/settings', { path: { ws } }).then((r) => r as T.WsSettings),
    /** 改工作区设置：只改给了的项，回完整的设置 */
    patchWsSettings: (ws: string, b: BodyOf<'/workspaces/{ws}/settings', 'patch'>) =>
      call('patch', '/workspaces/{ws}/settings', { path: { ws }, body: b }).then((r) => r as T.WsSettings),

    // ---------- 修订建议（docs/m3-contract.md） ----------
    suggestions: (page: string) => call('get', '/pages/{id}/suggestions', { path: { id: page } }),
    acceptSuggestion: (page: string, sid: string) => call('post', '/pages/{id}/suggestions/{sid}/accept', { path: { id: page, sid } }),
    rejectSuggestion: (page: string, sid: string) => call('post', '/pages/{id}/suggestions/{sid}/reject', { path: { id: page, sid } }),
    /** 一起接受或拒绝（author 给了只处理这个人或 agent 提的） */
    resolveSuggestions: (page: string, b: BodyOf<'/pages/{id}/suggestions/resolve', 'post'>) => call('post', '/pages/{id}/suggestions/resolve', { path: { id: page }, body: b }),

    // ---------- 导出、导入 ----------
    /** 导出一页：md（默认）、html、docx */
    exportPage: (id: string, format?: 'md' | 'html' | 'docx') => blob(`/pages/${enc(id)}/export`, { format }),
    /** 导入 Markdown 或 Word 建一个新文档。认不出格式时按 filename 的扩展名 */
    importPage: (ws: string, data: Body, q: { title?: string; parent_id?: string; filename?: string; contentType?: string } = {}) => {
      const { contentType, ...rest } = q
      return raw<T.Page>('POST', `/workspaces/${enc(ws)}/import`, data, contentType, { filename: (data as { name?: string })?.name, ...rest })
    },

    /** 工作区的实时事件（SSE，断了自动重连，带 Last-Event-ID） */
    events: (ws: string): EventsHandle => openEvents(`${API}/workspaces/${enc(ws)}/events`, { credentials, headers: () => headers(false), fetch: f, timeout }),
    /** 一页的协作文档：Y.Doc + WebSocket 同步 + 浏览器里的 IndexedDB 缓存 */
    openPage: (id: string, o: OpenPageOptions = {}): PageConn => {
      if (!plugins.openPage) throw new Error("@open-agent-artifacts/client：openPage 要先 import '@open-agent-artifacts/client/page'（或者从 '@open-agent-artifacts/client' 整个引入）")
      return plugins.openPage(id, {
        url: syncUrl(),
        token: opts.token ? val(opts.token) ?? undefined : undefined,
        WebSocket: opts.WebSocket,
        ...o,
      })
    },
    /** 一个数据库：本机缓存 + 增量同步 + WASM 引擎算筛选排序分组；同一个 id 拿到的是同一个对象 */
    database(id: string): DbStore {
      let s = dbs.get(id)
      if (!s) {
        if (!plugins.database) throw new Error("@open-agent-artifacts/client：database 要先 import '@open-agent-artifacts/client/db'（或者从 '@open-agent-artifacts/client' 整个引入）")
        dbs.set(id, (s = plugins.database(client, id)))
      }
      return s
    },
  }

  function syncUrl() {
    if (base) return base.replace(/^http/, 'ws') + '/api/v1/sync'
    const loc = typeof location !== 'undefined' ? location : null
    return loc ? `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/api/v1/sync` : 'ws://127.0.0.1:8848/api/v1/sync'
  }

  return client
}

export type OadClient = ReturnType<typeof createClient>
export * from './types.ts'
export * from './errors.ts'
export { VERSION } from './version.ts'
export { openEvents, type EventsHandle } from './events.ts'
export type { OpenPageOptions, PageConn, PageStatus } from './page.ts'
export type { DbStore, EventSource_ as EventsLike, Status as DbStatus } from './db/store.ts'
export type { T as Types }

/** 筛选条件是不是一组（嵌套的 and / or） */
export const isGroup = (x: Cond | Filter): x is Filter => (x as Filter).items !== undefined

/** 收件箱一条：data 里的字段摊平到外面 */
export const flatInbox = (n: InboxNotification): InboxItem => ({ ...(n.data as Partial<InboxItem>), ...n, data: undefined })

/** 评论串的锚点（没挂在文字上时各项为空） */
export function threadAnchor(t: Thread) {
  return {
    block_id: t.anchor?.block_id ?? null,
    start: t.anchor?.start ?? null,
    end: t.anchor?.end ?? null,
    quote: t.anchor?.quote ?? '',
  }
}
