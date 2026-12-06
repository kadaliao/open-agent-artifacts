// 服务器的作品接口还没合进来时，用 Playwright 拦请求在内存里装一个工作区（照 docs/m1-contract.md §3、§4、docs/m2-contract.md 的形状）：
// 登录信息、页面列表、成员和 Agent、评论、作品（版本、票据、状态、导入、恢复、db 的行）、工作区数据库（只有打开和查询），
// 和 /c/{票据}/… 的作品页面（真的 runtime.js 注入进去，和服务器一样带 CSP sandbox 头）。事件流在 e2e-mock/server.mjs，用 emit() 推。
// room 的 WebSocket 用 routeWebSocket 接到内存里的 RoomHub（docs/m2-contract.md §2 的消息）；几个浏览器上下文（不同的人）
// 各自 install(ctx, { me }) 到同一个 mock，就进同一个房间。
// 真服务器好了以后，§8 的验收改在 e2e/ 里打真服务器，这个文件只留给不方便在真服务器上造的情况（比如报错的页面）。
import type { BrowserContext, Route, WebSocketRoute } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

type Json = Record<string, any>

const runtime = readFileSync(fileURLToPath(new URL('../dist/_oaa/runtime.js', import.meta.url)))
const CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; default-src 'self' data: blob:; " +
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "connect-src 'self'; form-action 'none'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'"

export const WS = 'w1'
export const ME = { id: 'u1', name: '测试用户', kind: 'user' }
export const BOB = { id: 'u2', name: 'Bob', kind: 'user' }
export const CLAUDE = { id: 'a1', name: 'Claude', kind: 'agent' }

export interface MockVersion {
  seq: number
  label: string | null
  created_at: number
  author: Json
  html: string
}
export interface MockArtifact {
  page: Json
  capabilities: Json
  versions: MockVersion[]
  state: Map<string, Json>
  /** db 的行：集合 → 行 id → Row */
  rows: Map<string, Map<string, Json>>
  /** ArtifactView.agent；不给：声明了 agent 就是 Claude */
  agent?: Json | null
}

export interface MockDatabase {
  page: Json
  rows: Json[]
}

interface RoomConn {
  conn: string
  person: Json
  data: unknown
  ws: WebSocketRoute | null
}

/** room（docs/m2-contract.md §2）：每个作品一个房间，连上先发 welcome（自己的 conn），进出和 presence 变化时给所有人发全量 peers */
export class RoomHub {
  rooms = new Map<string, Map<string, RoomConn>>()
  /** 每次连进来的作品 id（检查没声明 room 的作品不开连接） */
  opened: string[] = []
  private n = 0

  private room(id: string) {
    let r = this.rooms.get(id)
    if (!r) this.rooms.set(id, (r = new Map()))
    return r
  }

  connect(id: string, person: Json, ws: WebSocketRoute) {
    this.opened.push(id)
    const room = this.room(id)
    const c: RoomConn = { conn: 'c' + ++this.n, person, data: null, ws }
    room.set(c.conn, c)
    ws.onMessage((raw) => {
      let m: Json
      try {
        m = JSON.parse(String(raw))
      } catch {
        return
      }
      if (m.t === 'presence') {
        c.data = m.data ?? null
        this.peers(id)
      } else if (m.t === 'broadcast') {
        for (const o of room.values()) if (o !== c) this.send(o, { t: 'broadcast', from: { conn: c.conn, person }, data: m.data ?? null })
      }
    })
    ws.onClose(() => {
      room.delete(c.conn)
      this.peers(id)
    })
    this.send(c, { t: 'welcome', conn: c.conn, person })
    this.peers(id)
  }

  /** 不连浏览器的人（测 +N 用） */
  ghost(id: string, person: Json) {
    this.room(id).set('g' + ++this.n, { conn: 'g' + this.n, person, data: null, ws: null })
    this.peers(id)
  }

  clearGhosts(id: string) {
    const room = this.room(id)
    for (const [k, c] of room) if (!c.ws) room.delete(k)
    this.peers(id)
  }

  /** 房间里现在有几条连接（含假的人） */
  count(id: string) {
    return this.rooms.get(id)?.size ?? 0
  }

  private send(c: RoomConn, m: unknown) {
    try {
      c.ws?.send(JSON.stringify(m))
    } catch {
      /* 页面已经关了 */
    }
  }

  private peers(id: string) {
    const room = this.room(id)
    const peers = [...room.values()].map(({ conn, person, data }) => ({ conn, person, data }))
    for (const c of room.values()) this.send(c, { t: 'peers', peers })
  }
}

export class ArtifactMock {
  pages: Json[] = []
  artifacts = new Map<string, MockArtifact>()
  threads = new Map<string, Json[]>()
  tickets = new Map<string, { id: string; seq: number; channel: string }>()
  databases = new Map<string, MockDatabase>()
  room = new RoomHub()
  /** ArtifactView.features */
  features = { sample: false }
  /** 读请求的路径（看宿主取了哪些行） */
  reads: string[] = []
  /** 写请求（方法、路径、请求体） */
  writes: { method: string; path: string; body: any; type?: string }[] = []
  /** 没模拟的请求（调试用） */
  unknown: string[] = []
  private n = 0

  constructor(public base: string) {}

  id = (p: string) => p + (++this.n).toString(36).padStart(4, '0')

  addDoc(title: string) {
    const page = { id: this.id('doc'), workspace_id: WS, parent_id: null, title, icon: null, kind: 'page', position: 'a' + this.pages.length, created_at: Date.now(), updated_at: Date.now() }
    this.pages.push(page)
    return page
  }

  /** 加一个作品：htmls 是各版的 HTML（第一项是 v1） */
  addArtifact(title: string, htmls: string[], o: { capabilities?: Json; author?: Json; id?: string; parent_id?: string | null; spacingMs?: number } = {}) {
    const now = Date.now()
    const page = { id: o.id ?? this.id('art'), workspace_id: WS, parent_id: o.parent_id ?? null, title, icon: null, kind: 'artifact', position: 'b' + this.pages.length, created_at: now, updated_at: now }
    this.pages.push(page)
    const versions = htmls.map((html, i) => ({ seq: i + 1, label: null, created_at: now - (htmls.length - i) * (o.spacingMs ?? 3600_000), author: o.author ?? CLAUDE, html }))
    const a: MockArtifact = { page, capabilities: o.capabilities ?? { state: {}, user: {}, comments: {} }, versions, state: new Map(), rows: new Map() }
    this.artifacts.set(page.id, a)
    return a
  }

  /** 发布一个新版本（agent 改的） */
  publish(id: string, html: string, author: Json = CLAUDE) {
    const a = this.artifacts.get(id)!
    const v = { seq: a.versions.length + 1, label: null, created_at: Date.now(), author, html }
    a.versions.push(v)
    return v
  }

  /** 工作区数据库（侧栏里是一个 database 页面） */
  addDatabase(title: string, rows: Json[] = []) {
    const page = { id: this.id('db'), workspace_id: WS, parent_id: null, title, icon: null, kind: 'database', position: 'c' + this.pages.length, created_at: Date.now(), updated_at: Date.now() }
    this.pages.push(page)
    const d: MockDatabase = { page, rows }
    this.databases.set(page.id, d)
    return d
  }

  /** db 的一行（像服务器那样记着谁建的） */
  putRow(id: string, collection: string, rowId: string, data: Json, by: Json = ME) {
    const a = this.artifacts.get(id)!
    const col = a.rows.get(collection) ?? new Map()
    a.rows.set(collection, col)
    const cur = col.get(rowId)
    const now = Date.now()
    const row = { id: rowId, collection, data, rev: (cur?.rev ?? 0) + 1, created_at: cur?.created_at ?? now, created_by: cur?.created_by ?? by, updated_at: now, updated_by: by }
    col.set(rowId, row)
    return row
  }

  /** agent（或别人）在一串里回复；resolve 时顺便标成已解决。都推评论事件 */
  async reply(threadId: string, body: string, o: { author?: Json; resolve?: boolean } = {}) {
    for (const [pid, list] of this.threads) {
      const th = list.find((x) => x.id === threadId)
      if (!th) continue
      const c = { id: this.id('c'), thread_id: th.id, author: o.author ?? CLAUDE, body, created_at: Date.now(), edited_at: null, deleted_at: null }
      th.comments.push(c)
      await this.emit('comment.created', { page_id: pid, comment: c })
      if (o.resolve) {
        th.resolved_at = Date.now()
        th.resolved_by = o.author ?? CLAUDE
        await this.emit('thread.updated', { page_id: pid, thread: th })
      }
      return c
    }
    throw new Error('no thread ' + threadId)
  }

  addThread(pageId: string, body: string, o: { anchor?: Json | null; author?: Json } = {}) {
    const id = this.id('th')
    const now = Date.now()
    const th = {
      id,
      page_id: pageId,
      anchor: o.anchor ?? null,
      created_at: now,
      created_by: o.author ?? ME,
      resolved_at: null,
      resolved_by: null,
      comments: [{ id: this.id('c'), thread_id: id, author: o.author ?? ME, body, created_at: now, edited_at: null, deleted_at: null }],
    }
    const list = this.threads.get(pageId) ?? []
    list.push(th)
    this.threads.set(pageId, list)
    return th
  }

  /** 推一条工作区事件（e2e-mock/server.mjs 的事件流） */
  async emit(type: string, data: Json) {
    const r = await fetch(this.base + '/__test/emit', { method: 'POST', body: JSON.stringify({ type, data }) })
    return (await r.json()).sent as number
  }

  versionView(a: MockArtifact, v: MockVersion, files = false) {
    const size = Buffer.byteLength(v.html)
    return {
      seq: v.seq,
      label: v.label,
      created_at: v.created_at,
      author: v.author,
      file_count: 1,
      size,
      ...(files ? { files: [{ path: 'index.html', size, mime: 'text/html; charset=utf-8', hash: 'h' + v.seq }] } : {}),
    }
  }

  view(a: MockArtifact) {
    const live = a.versions[a.versions.length - 1]
    const declared = Array.isArray(a.capabilities) ? a.capabilities.includes('agent') : !!a.capabilities && 'agent' in a.capabilities
    return {
      ...a.page,
      kind: 'artifact',
      type_id: null,
      live_version: live.seq,
      capabilities: a.capabilities,
      created_by: 'a1',
      url: this.base + '/p/' + a.page.id,
      version: this.versionView(a, live, true),
      agent: declared ? (a.agent === undefined ? CLAUDE : a.agent) : null,
      features: this.features,
    }
  }

  ticket(id: string, seq: number) {
    const n = ++this.n
    const tk = `${id}.${seq}.u1.${Math.floor(Date.now() / 1000) + 43200}.sig${n}`
    const channel = `chan${n}`.padEnd(32, '0')
    this.tickets.set(tk, { id, seq, channel })
    return { url: `${this.base}/c/${tk}/index.html`, channel, version: seq, expires_at: Date.now() + 12 * 3600_000 }
  }

  stateEntry(a: MockArtifact, key: string) {
    return a.state.get(key) ?? null
  }

  /** 装到一个浏览器上下文：me 是这个上下文里登录的人（默认“测试用户”） */
  async install(ctx: BrowserContext, o: { me?: Json } = {}) {
    const me = o.me ?? ME
    await ctx.route((u) => u.pathname.startsWith('/api/v1/') && !/\/events$/.test(u.pathname), (route) => this.api(route, me))
    await ctx.route((u) => u.pathname.startsWith('/c/'), (route) => this.content(route))
    await ctx.routeWebSocket(/\/api\/v1\/artifacts\/[^/]+\/room(\?|$)/, (ws) => {
      const id = decodeURIComponent(/\/artifacts\/([^/]+)\/room/.exec(new URL(ws.url()).pathname)![1])
      const caps = this.artifacts.get(id)?.capabilities
      // 和服务器一样：网页会话要求作品声明了 room
      if (!caps || !(Array.isArray(caps) ? caps.includes('room') : 'room' in caps)) return ws.close({ code: 4403, reason: 'capability_not_declared' })
      this.room.connect(id, me, ws)
    })
  }

  private content(route: Route) {
    const url = new URL(route.request().url())
    const m = /^\/c\/([^/]+)\/(.*)$/.exec(url.pathname)!
    const tk = this.tickets.get(m[1])
    const headers = { 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*', 'referrer-policy': 'no-referrer' }
    if (!tk) return route.fulfill({ status: 403, contentType: 'text/plain; charset=utf-8', headers, body: 'bad ticket' })
    if (m[2] === '__oaa/runtime.js') return route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', headers, body: runtime })
    const a = this.artifacts.get(tk.id)!
    const v = a.versions.find((x) => x.seq === tk.seq)!
    if (m[2] !== '' && m[2] !== 'index.html') return route.fulfill({ status: 404, contentType: 'text/plain', headers, body: 'not found' })
    // 和服务器一样：在 <head> 后面注入运行时
    const tag = `<script src="/c/${m[1]}/__oaa/runtime.js" data-oaa-channel="${tk.channel}"></script>`
    const html = /<head[^>]*>/i.test(v.html) ? v.html.replace(/<head[^>]*>/i, (h) => h + tag) : tag + v.html
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', headers, body: html })
  }

  private async api(route: Route, me: Json) {
    const req = route.request()
    const url = new URL(req.url())
    const p = url.pathname.slice('/api/v1'.length)
    const method = req.method()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    const err = (status: number, code: string, extra: Json = {}) => json({ error: { code, message: code, ...extra } }, status)
    let body: any = null
    if (method !== 'GET' && method !== 'DELETE') {
      const type = req.headers()['content-type'] ?? ''
      body = type.includes('json') ? req.postDataJSON() : req.postDataBuffer()
      this.writes.push({ method, path: p, body: type.includes('json') ? body : body?.toString('utf8'), type })
    } else if (method === 'DELETE') this.writes.push({ method, path: p, body: null })
    else this.reads.push(p)
    let m: RegExpExecArray | null

    if (p === '/auth/config') return json({ mode: 'local', signup: 'closed', needs_admin: false })
    if (p === '/me') return json({ user: { ...me, email: me.id + '@example.com', avatar: null, locale: 'zh' }, workspaces: [{ id: WS, name: '测试工作区', role: me === ME ? 'owner' : 'editor', icon: null }] })
    if (p === '/me/notifications') return json({ notifications: [], next_cursor: null, unread: 0 })
    if (p === `/workspaces/${WS}/pages`) return json({ pages: this.pages })
    if (p === `/workspaces/${WS}/members`)
      return json({
        members: [
          { user: { id: ME.id, name: ME.name, email: 'u1@example.com', avatar: null }, role: 'owner' },
          { user: { id: BOB.id, name: BOB.name, email: 'u2@example.com', avatar: null }, role: 'editor' },
        ],
        agents: [{ ...CLAUDE, about: '写作品的 agent', scope: 'write', workspace_id: WS, created_at: 0, revoked_at: null }],
      })
    if (p === `/workspaces/${WS}/agents`) return json({ agents: [{ ...CLAUDE, about: '写作品的 agent', scope: 'write', workspace_id: WS, created_at: 0, revoked_at: null }] })
    if (p === `/workspaces/${WS}/artifacts/import` && method === 'POST') {
      const title = url.searchParams.get('title') ?? ''
      const a = this.addArtifact(title, [String(body)], { author: ME, parent_id: url.searchParams.get('parent_id') })
      return json(this.view(a), 201)
    }
    if ((m = /^\/pages\/([^/]+)$/.exec(p))) {
      const page = this.pages.find((x) => x.id === m![1])
      if (!page) return err(404, 'not_found')
      if (method === 'GET') return json(page)
      if (method === 'PATCH') {
        Object.assign(page, body)
        return json(page)
      }
      if (method === 'DELETE') {
        this.pages = this.pages.filter((x) => x.id !== page.id)
        return json({ ok: true })
      }
    }
    if ((m = /^\/pages\/([^/]+)\/content$/.exec(p))) return err(409, 'not_a_document')
    // M5（docs/m5-contract.md §1.6、§2）：分享对话框会读访问设置、组。这里给最简单的（继承工作区默认、没有组）；
    // 要测访问控制的用 access-mock.ts 叠在上面
    if ((m = /^\/pages\/([^/]+)\/access$/.exec(p)) && method === 'GET') {
      if (!this.pages.some((x) => x.id === m![1])) return err(404, 'not_found')
      return json({ inherit: true, root: null, general: 'workspace', grants: [], my_role: 'full', can_manage: me === ME })
    }
    if (p === `/workspaces/${WS}/groups` && method === 'GET') return json({ groups: [] })
    if ((m = /^\/pages\/([^/]+)\/share$/.exec(p))) {
      if (method === 'GET') return err(404, 'not_found')
      if (method === 'POST') return json({ token: 'shr1', url: '/s/shr1', include_children: false, indexable: false, created_at: Date.now() })
    }
    if ((m = /^\/pages\/([^/]+)\/comments$/.exec(p))) {
      const list = this.threads.get(m[1]) ?? []
      if (method === 'GET') return json({ threads: list })
      const th = this.addThread(m[1], body.body, { anchor: body.anchor ?? null, author: me })
      this.emit('comment.created', { page_id: m[1], thread: th, comment: th.comments[0] })
      return json(th, 201)
    }
    if ((m = /^\/threads\/([^/]+)\/comments$/.exec(p)) && method === 'POST') {
      for (const [pid, list] of this.threads) {
        const th = list.find((x) => x.id === m![1])
        if (!th) continue
        const c = { id: this.id('c'), thread_id: th.id, author: me, body: body.body, created_at: Date.now(), edited_at: null, deleted_at: null }
        th.comments.push(c)
        this.emit('comment.created', { page_id: pid, comment: c })
        return json(c, 201)
      }
      return err(404, 'not_found')
    }
    if ((m = /^\/threads\/([^/]+)$/.exec(p)) && method === 'PATCH') {
      for (const [pid, list] of this.threads) {
        const th = list.find((x) => x.id === m![1])
        if (!th) continue
        th.resolved_at = body.resolved ? Date.now() : null
        this.emit('thread.updated', { page_id: pid, thread: th })
        return json(th)
      }
      return err(404, 'not_found')
    }

    if ((m = /^\/artifacts\/([^/]+)(\/.*)?$/.exec(p))) {
      const a = this.artifacts.get(m[1])
      if (!a) return err(404, 'not_found')
      const rest = m[2] ?? ''
      let r: RegExpExecArray | null
      if (rest === '' && method === 'GET') return json(this.view(a))
      if (rest === '/versions' && method === 'GET') return json({ versions: [...a.versions].reverse().map((v) => this.versionView(a, v)) })
      if ((r = /^\/versions\/(\d+)\/restore$/.exec(rest)) && method === 'POST') {
        const live = a.versions[a.versions.length - 1].seq
        if (body?.base_version !== undefined && body.base_version !== live) return err(409, 'version_conflict', { live_version: live })
        const from = a.versions.find((v) => v.seq === Number(r![1]))
        if (!from) return err(404, 'not_found')
        const v = this.publish(a.page.id, from.html, ME)
        return json(this.versionView(a, v, true), 201)
      }
      if (rest === '/ticket' && method === 'GET') {
        const want = url.searchParams.get('version')
        const seq = want ? Number(want) : a.versions[a.versions.length - 1].seq
        if (!a.versions.some((v) => v.seq === seq)) return err(404, 'not_found')
        return json(this.ticket(a.page.id, seq))
      }
      if (rest === '/archive.zip' && method === 'GET')
        return route.fulfill({ status: 200, contentType: 'application/zip', headers: { 'content-disposition': `attachment; filename="${a.page.id}.zip"` }, body: Buffer.from('PK\u0005\u0006' + '\0'.repeat(18)) })
      // db 的行（docs/m2-contract.md §1）：读、新建；只认声明了的集合
      if ((r = /^\/db\/([^/]+)(?:\/([^/]+))?$/.exec(rest))) {
        const col = decodeURIComponent(r[1])
        const rowId = r[2] ? decodeURIComponent(r[2]) : null
        if (!a.capabilities?.db?.collections?.[col]) return err(403, 'capability_not_declared', { capability: 'db:' + col })
        const rows = a.rows.get(col) ?? new Map<string, Json>()
        if (rowId && method === 'GET') return rows.has(rowId) ? json(rows.get(rowId)) : err(404, 'not_found')
        if (!rowId && method === 'GET') return json({ rows: [...rows.values()], cursor: null })
        if (!rowId && method === 'POST') return json(this.putRow(a.page.id, col, body.id ?? this.id('r'), body.data ?? {}, me), 201)
      }
      if (rest === '/state' && method === 'GET') {
        const prefix = url.searchParams.get('prefix') ?? ''
        return json({ entries: [...a.state.values()].filter((e) => e.key.startsWith(prefix)).sort((x, y) => (x.key < y.key ? -1 : 1)) })
      }
      if ((r = /^\/state\/(.+)$/.exec(rest))) {
        const key = decodeURIComponent(r[1])
        const cur = a.state.get(key) ?? null
        if (method === 'GET') return cur ? json(cur) : err(404, 'not_found')
        if (method === 'PUT') {
          if (body.if_rev !== undefined && (cur?.rev ?? 0) !== body.if_rev) return err(409, 'rev_conflict', { current: cur })
          const e = { key, value: body.value, rev: (cur?.rev ?? 0) + 1, updated_at: Date.now(), updated_by: me }
          a.state.set(key, e)
          return json(e)
        }
        if (method === 'DELETE') {
          a.state.delete(key)
          return route.fulfill({ status: 204 })
        }
      }
    }
    if ((m = /^\/databases\/([^/]+)(\/.*)?$/.exec(p))) {
      // 工作区数据库：只有宿主的 dbOpen / dbSchema（GET）和 dbQuery（POST …/query）
      const d = this.databases.get(m[1])
      if (!d) return err(404, 'not_found')
      if (!m[2] && method === 'GET')
        return json({ page: d.page, schema: { props: [{ key: 'title', name: '名称', type: 'title' }, { key: 'status', name: '状态', type: 'select' }] }, views: [{ id: 'v1', name: '表格', type: 'table' }] })
      if (m[2] === '/query' && method === 'POST') return json({ rows: d.rows, total: d.rows.length })
    }
    this.unknown.push(method + ' ' + p)
    return err(404, 'not_found')
  }
}

// ---------- 作品页面样例 ----------

/** 投票：用 state、user；订阅 votes/ 前缀；把收到的变化放进 window.changes */
export const votePage = (label: string) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Vote</title>
<style>body{font:14px system-ui;margin:16px} :root[data-theme=dark] body{background:#111;color:#eee}</style></head>
<body><h1 id="ver">${label}</h1><p id="status">loading</p><p>me: <b id="me"></b></p>
<button id="pizza">pizza</button> <button id="sushi">sushi</button>
<ul id="log"></ul>
<script>
  window.changes = []
  oaa.ready.then(async (r) => {
    const state = await oaa.use('state')
    const user = await oaa.use('user')
    const me = await user.me()
    document.getElementById('me').textContent = me.name
    window.oaaInfo = r
    state.subscribe('votes/', (c) => {
      window.changes.push(c)
      const li = document.createElement('li')
      li.className = 'change'
      li.textContent = c.key + '=' + JSON.stringify(c.entry && c.entry.value)
      document.getElementById('log').append(li)
    })
    for (const id of ['pizza', 'sushi'])
      document.getElementById(id).onclick = () => state.set('votes/' + me.id, { pick: id }).then(() => (document.getElementById('status').textContent = 'voted ' + id))
    document.getElementById('status').textContent = 'ready v' + r.artifact.version + ' ' + r.theme
  }, (e) => (document.getElementById('status').textContent = 'failed ' + e.code))
</script></body></html>`

/** 一加载就出错：没处理的异常、没处理的 rejection */
export const brokenPage = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Broken</title></head>
<body><p id="status">broken</p>
<script>
  setTimeout(() => { throw new TypeError('chart is undefined') }, 0)
  Promise.reject(new Error('data.json 404'))
</script></body></html>`

export const plainPage = (text: string) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${text}</title></head><body><h1 id="ver">${text}</h1>
<p id="status">loading</p><script>oaa.ready.then((r) => (document.getElementById('status').textContent = 'ready v' + r.artifact.version + (r.artifact.live ? ' live' : ' old')))</script></body></html>`

/** 多人小页面：进房间（和顶栏共用宿主的那条连接），把房间里的人写出来 */
export const roomPage = (label: string) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Room</title>
<style>body{font:14px system-ui;margin:16px} :root[data-theme=dark] body{background:#111;color:#eee}</style></head>
<body><h1 id="ver">${label}</h1><p id="status">loading</p><ul id="peers"></ul>
<script>
  oaa.ready.then(async () => {
    window.room = await oaa.use('room')
    const show = (ps) => {
      document.getElementById('peers').innerHTML = ''
      for (const p of ps) {
        const li = document.createElement('li')
        li.textContent = p.person.name + (p.conn === room.self.conn ? ' (me)' : '')
        document.getElementById('peers').append(li)
      }
    }
    show(room.peers())
    room.onPeers(show)
    document.getElementById('status').textContent = 'in room as ' + room.self.person.name
  }, (e) => (document.getElementById('status').textContent = 'failed ' + e.code))
</script></body></html>`

/** 叫 agent：发请求（带 data），列出请求和回复；有变化（回复、解决）时重新取 */
export const agentPage = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Ask</title>
<style>body{font:14px system-ui;margin:16px} li{margin:4px 0} :root[data-theme=dark] body{background:#111;color:#eee}</style></head>
<body><h1>换个颜色</h1><p id="status">loading</p><button id="send">让 agent 把标题改成蓝色</button><ul id="reqs"></ul>
<script>
  oaa.ready.then(async () => {
    const agent = await oaa.use('agent')
    if (!agent) return (document.getElementById('status').textContent = 'no agent')
    const render = async () => {
      const list = await agent.requests()
      document.getElementById('reqs').innerHTML = ''
      for (const r of list) {
        const li = document.createElement('li')
        li.className = 'req'
        li.dataset.status = r.status
        li.textContent = r.message + ' · ' + r.status + r.replies.map((x) => ' · ' + x.author.name + '：' + x.body).join('')
        document.getElementById('reqs').append(li)
      }
    }
    agent.subscribe(render)
    await render()
    document.getElementById('send').onclick = () => agent.send('把标题改成蓝色', { data: { color: 'blue' } }).then(render)
    document.getElementById('status').textContent = 'ready ' + agent.agent.name
  }, (e) => (document.getElementById('status').textContent = 'failed ' + e.code))
</script></body></html>`

/** 报名表 + 看板：订阅 db 的集合和一个工作区数据库，收到的变化放进 window.rowChanges / dbChanges */
export const dbPage = (dbId: string) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Sign-ups</title></head>
<body><p id="status">loading</p><ul id="log"></ul>
<script>
  window.rowChanges = []
  window.dbChanges = []
  const log = (s) => { const li = document.createElement('li'); li.className = 'change'; li.textContent = s; document.getElementById('log').append(li) }
  oaa.ready.then(async () => {
    const db = await oaa.use('db')
    window.signups = db.collection('signups')
    signups.subscribe((c) => { rowChanges.push(c); log('row ' + c.id + ' ' + (c.row ? JSON.stringify(c.row.data) + ' rev ' + c.row.rev : 'deleted') + ' by ' + (c.by ? c.by.name : '-')) })
    const dbs = await oaa.use('databases')
    window.board = await dbs.open(${JSON.stringify(dbId)})
    board.subscribe((c) => { dbChanges.push(c); log('database seq ' + c.seq) })
    document.getElementById('status').textContent = 'ready ' + board.title
  }, (e) => (document.getElementById('status').textContent = 'failed ' + e.code))
</script></body></html>`
