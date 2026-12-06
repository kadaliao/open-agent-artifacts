// M5 网页部分（docs/m5-contract.md §1.6、§2–§5）的 mock：叠在 DocMock / ArtifactMock 上面（后登记的 route 先跑，管不了的 fallback 给它们）。
// 服务器的 A（权限）、B（登录审计设置）还没合进来，照约定的接口形状在内存里装一个：
//   - 访问控制：每个节点继承或自己的设置（一般访问 + 授权单子），按 §1.1 算每个人的有效角色；页面列表按看的人过滤，
//     带 access / my_role / orphan；GET / PUT /pages/{id}/access（不让把自己锁在外面：400 would_lock_out），改完推 SSE resync；
//   - 用户组：列表、详情（成员列表）、新建、改、删、加减成员；
//   - 审计日志：按动作、人、对象筛，before 翻页（next_cursor），CSV；改访问、组、设置时记一条；
//   - 工作区设置：CSP 白名单（服务器也查格式）、模型（key 只写）、谁能装类型；
//   - auth_config.oidc、没登录（/me 401）和密码登录。
// 收回权限：revoke(pageId) 让这个人 GET 是 404、同步连接 4404（DocMock.revoke）、作品的 room 4404。
import type { BrowserContext, Route } from '@playwright/test'
import { ArtifactMock, BOB, CLAUDE, ME, WS } from './artifact-mock'
import type { DocMock } from './doc-mock'

type Json = Record<string, any>
type Role = 'none' | 'viewer' | 'editor' | 'full'
type General = 'workspace' | 'view' | 'none'
interface GrantIn {
  type: 'user' | 'agent' | 'group'
  id: string
  role: Exclude<Role, 'none'>
}

export const CAT = { id: 'u3', name: 'Cat', kind: 'user' }
export const DAN = { id: 'u4', name: 'Dan', kind: 'user' }
export const READER = { id: 'a2', name: 'Reader', kind: 'agent' }

const RANK: Record<Role, number> = { none: 0, viewer: 1, editor: 2, full: 3 }
const max = (a: Role, b: Role): Role => (RANK[a] >= RANK[b] ? a : b)

export class AccessMock {
  /** 有自己设置的节点 */
  own = new Map<string, { general: General; grants: GrantIn[] }>()
  members: Json[] = [
    { user: { id: ME.id, name: ME.name, email: 'u1@example.com', avatar: null }, role: 'owner' },
    { user: { id: BOB.id, name: BOB.name, email: 'bob@example.com', avatar: null }, role: 'editor' },
    { user: { id: CAT.id, name: CAT.name, email: 'cat@example.com', avatar: null }, role: 'viewer' },
    { user: { id: DAN.id, name: DAN.name, email: 'dan@example.com', avatar: null }, role: 'editor' },
  ]
  agents: Json[] = [
    { ...CLAUDE, about: '写作品的 agent', scope: 'write', workspace_id: WS, created_at: 0, revoked_at: null },
    { ...READER, about: '只读的 agent', scope: 'read', workspace_id: WS, created_at: 0, revoked_at: null },
  ]
  groups: Json[] = []
  audit: Json[] = []
  settings: Json = {
    content_csp_sources: null,
    content_csp_default: ['https://cdn.jsdelivr.net', 'https://unpkg.com'],
    sample: { enabled: false, base_url: '', model: '', api_key_set: false, rate: '30/min' },
    types_install: 'admins',
  }
  /** 存下来的 key（测“读不出来”：GET 里永远没有它） */
  apiKey: string | null = null
  oidc: { label: string; only: boolean } | null = null
  /** /me 里账号的语言 */
  locale: 'zh' | 'en' = 'zh'
  /** 每个作品的 room 连了几次（测 4404 之后不重连） */
  roomOpens = new Map<string, number>()
  /** 没登录：/me 401，POST /auth/login 以后才有 */
  loggedOut = false
  /** 写请求（方法、路径、请求体） */
  writes: { method: string; path: string; body: any }[] = []
  /** 读请求的完整地址（带查询参数） */
  reads: string[] = []
  /** 对谁收回了哪些页（user id → 页面 id） */
  revoked = new Map<string, Set<string>>()
  private n = 0

  constructor(
    public base: ArtifactMock,
    public docs?: DocMock,
  ) {}

  id = (p: string) => p + (++this.n).toString(36).padStart(3, '0')

  // ---------- 造数据 ----------

  setAccess(pageId: string, general: General, grants: GrantIn[] = []) {
    this.own.set(pageId, { general, grants })
  }

  addGroup(name: string, memberIds: string[] = [], o: { about?: string; external?: string | null } = {}) {
    const g = { id: this.id('grp'), name, about: o.about ?? '', external: o.external ?? null, members: [...memberIds], created_at: Date.now() }
    this.groups.push(g)
    return g
  }

  /** 审计：一条（at 毫秒） */
  log(action: string, o: Json = {}) {
    const e = {
      id: this.audit.length + 1,
      workspace_id: WS,
      at: o.at ?? Date.now(),
      actor_id: o.actor === null ? null : (o.actor?.id ?? ME.id),
      actor_name: o.actor === null ? '' : (o.actor?.name ?? ME.name),
      actor_kind: o.actor?.kind ?? 'user',
      action,
      target_type: o.target_type ?? null,
      target_id: o.target_id ?? null,
      target_name: o.target_name ?? null,
      detail: o.detail ?? {},
      ip: o.ip ?? '10.0.0.8',
      user_agent: o.user_agent ?? 'Mozilla/5.0 (Macintosh) Chrome/140',
    }
    this.audit.push(e)
    return e
  }

  /** 收回权限：这个人再 GET 是 404；开着的同步连接、作品的 room 用 4404 关；推 SSE resync */
  async revoke(pageId: string, userId: string) {
    let set = this.revoked.get(userId)
    if (!set) this.revoked.set(userId, (set = new Set()))
    set.add(pageId)
    this.docs?.revoke(pageId)
    for (const c of this.base.room.rooms.get(pageId)?.values() ?? []) c.ws?.close({ code: 4404, reason: 'not_found' })
    await this.base.emit('resync', {})
  }

  // ---------- 按 §1.1 算有效角色 ----------

  private pageOf(id: string) {
    return this.base.pages.find((p) => p.id === id)
  }
  /** 访问根：从这个节点往上第一个有自己设置的 */
  rootOf(id: string): string | null {
    let p = this.pageOf(id)
    let guard = 0
    while (p && guard++ < 50) {
      if (this.own.has(p.id)) return p.id
      p = p.parent_id ? this.pageOf(p.parent_id) : undefined
    }
    return null
  }
  settingOf(id: string) {
    const root = this.rootOf(id)
    return { root, ...(root ? this.own.get(root)! : { general: 'workspace' as General, grants: [] as GrantIn[] }) }
  }
  wsRole(userId: string): string | null {
    return this.members.find((m) => m.user.id === userId)?.role ?? (this.agents.some((a) => a.id === userId) ? 'agent' : null)
  }
  roleOf(id: string, userId: string): Role {
    if (this.revoked.get(userId)?.has(id)) return 'none'
    const ws = this.wsRole(userId)
    if (!ws) return 'none'
    if (ws === 'owner' || ws === 'admin') return 'full'
    const agent = this.agents.find((a) => a.id === userId)
    const s = this.settingOf(id)
    let r: Role = 'none'
    if (s.general === 'workspace') r = agent ? (agent.scope === 'read' ? 'viewer' : agent.scope === 'admin' ? 'full' : 'editor') : ws === 'viewer' ? 'viewer' : 'full'
    else if (s.general === 'view') r = 'viewer'
    for (const g of s.grants) {
      if (g.type === 'group' ? this.groups.find((x) => x.id === g.id)?.members.includes(userId) : g.id === userId) r = max(r, g.role)
    }
    if (agent?.scope === 'read' && RANK[r] > 1) r = 'viewer'
    return r
  }
  pageFor(p: Json, userId: string) {
    const parentVisible = p.parent_id ? this.roleOf(p.parent_id, userId) !== 'none' && !!this.pageOf(p.parent_id) : true
    return { ...p, access: this.settingOf(p.id).general, my_role: this.roleOf(p.id, userId), orphan: !parentVisible }
  }
  nameOf(type: string, id: string) {
    if (type === 'group') return this.groups.find((g) => g.id === id)?.name ?? id
    return this.members.find((m) => m.user.id === id)?.user.name ?? this.agents.find((a) => a.id === id)?.name ?? id
  }
  accessView(id: string, userId: string) {
    const s = this.settingOf(id)
    const my = this.roleOf(id, userId)
    return {
      inherit: !this.own.has(id),
      root: s.root,
      general: s.general,
      grants: s.grants.map((g) => {
        if (g.type === 'group') {
          const gr = this.groups.find((x) => x.id === g.id)
          return { type: 'group', id: g.id, name: gr?.name ?? g.id, members: gr?.members.length ?? 0, role: g.role }
        }
        const agent = this.agents.some((a) => a.id === g.id)
        return { type: 'user', id: g.id, name: this.nameOf('user', g.id), kind: agent ? 'agent' : 'user', role: g.role }
      }),
      my_role: my,
      can_manage: my === 'full',
    }
  }

  groupView(g: Json, full = false) {
    const base = { id: g.id, name: g.name, about: g.about, external: g.external, created_at: g.created_at }
    if (!full) return { ...base, members: g.members.length }
    return {
      ...base,
      members: g.members.map((uid: string) => {
        const m = this.members.find((x) => x.user.id === uid)
        if (m) return { id: uid, name: m.user.name, kind: 'user', email: m.user.email, avatar: null }
        const a = this.agents.find((x) => x.id === uid)
        return { id: uid, name: a?.name ?? uid, kind: 'agent' }
      }),
    }
  }

  // ---------- 装到浏览器上下文 ----------

  /** 先装 DocMock（或 ArtifactMock），再装这个。role：/me 里这个人的工作区角色（不给按成员表） */
  async install(ctx: BrowserContext, o: { me?: Json } = {}) {
    const me = o.me ?? ME
    await ctx.route(
      (u) => u.pathname.startsWith('/api/v1/') && !/\/events$/.test(u.pathname),
      (route) => this.api(route, me),
    )
    // room：收回了的人连进来直接 4404；别的和 ArtifactMock 一样
    await ctx.routeWebSocket(/\/api\/v1\/artifacts\/[^/]+\/room(\?|$)/, (ws) => {
      const id = decodeURIComponent(/\/artifacts\/([^/]+)\/room/.exec(new URL(ws.url()).pathname)![1])
      this.roomOpens.set(id, (this.roomOpens.get(id) ?? 0) + 1)
      if (this.revoked.get(me.id)?.has(id) || !this.base.artifacts.has(id)) return ws.close({ code: 4404, reason: 'not_found' })
      const caps = this.base.artifacts.get(id)!.capabilities
      if (!caps || !(Array.isArray(caps) ? caps.includes('room') : 'room' in caps)) return ws.close({ code: 4403, reason: 'capability_not_declared' })
      this.base.room.connect(id, me, ws)
    })
  }

  private async api(route: Route, me: Json) {
    const req = route.request()
    const url = new URL(req.url())
    const p = url.pathname.slice('/api/v1'.length)
    const method = req.method()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    const err = (status: number, code: string, message = code) => json({ error: { code, message } }, status)
    // 只看 JSON 的请求体（别的，比如导入作品的 HTML，交给下面的 mock）
    let body: any = null
    if (method !== 'GET' && method !== 'DELETE' && (req.headers()['content-type'] ?? '').includes('json')) {
      try {
        body = req.postDataJSON()
      } catch {
        body = null
      }
    }
    const record = () => this.writes.push({ method, path: p, body })
    let m: RegExpExecArray | null
    const role = this.wsRole(me.id) ?? 'editor'
    const isAdmin = role === 'owner' || role === 'admin'

    // ---- 登录 ----
    if (p === '/auth/config') return json({ mode: 'local', signup: 'closed', needs_admin: false, oidc: this.oidc })
    if (p === '/auth/login' && method === 'POST') {
      record()
      if (body?.password !== 'secret-pass') return err(401, 'unauthorized')
      this.loggedOut = false
      return json({ user: { ...me, email: me.id + '@example.com', avatar: null, locale: this.locale }, workspaces: [{ id: WS, name: '测试工作区', role, icon: null }] })
    }
    if (p === '/me') {
      if (this.loggedOut) return err(401, 'unauthorized')
      return json({ user: { ...me, email: me.id + '@example.com', avatar: null, locale: this.locale }, workspaces: [{ id: WS, name: '测试工作区', role, icon: null }] })
    }

    // ---- 成员、agent ----
    if (p === `/workspaces/${WS}/members` && method === 'GET') return json({ members: this.members, agents: this.agents })
    if (p === `/workspaces/${WS}/agents` && method === 'GET') return json({ agents: this.agents })

    // ---- 页面（按看的人过滤） ----
    if (p === `/workspaces/${WS}/pages` && method === 'GET') return json({ pages: this.base.pages.filter((x) => this.roleOf(x.id, me.id) !== 'none').map((x) => this.pageFor(x, me.id)) })
    if ((m = /^\/pages\/([^/]+)$/.exec(p)) && method === 'GET') {
      const page = this.pageOf(m[1])
      if (!page || this.roleOf(page.id, me.id) === 'none') return err(404, 'not_found')
      return json(this.pageFor(page, me.id))
    }
    if ((m = /^\/artifacts\/([^/]+)(\/.*)?$/.exec(p)) && this.revoked.get(me.id)?.has(m[1])) return err(404, 'not_found')
    if ((m = /^\/pages\/([^/]+)\/access$/.exec(p))) {
      const id = m[1]
      if (!this.pageOf(id) || this.roleOf(id, me.id) === 'none') return err(404, 'not_found')
      if (method === 'GET') return json(this.accessView(id, me.id))
      if (method === 'PUT') {
        record()
        if (this.roleOf(id, me.id) !== 'full') return err(403, 'forbidden')
        const before = this.own.get(id) ? { general: this.own.get(id)!.general, grants: this.own.get(id)!.grants } : { inherit: true }
        const prev = this.own.get(id)
        if (body.inherit) this.own.delete(id)
        else {
          const grants: GrantIn[] = (body.grants ?? []).map((g: Json) => ({ type: g.type === 'group' ? 'group' : 'user', id: g.id, role: g.role }))
          // 从继承改成自己设置：单子自动加上操作人的 full
          if (!prev && !isAdmin && !grants.some((g) => g.type !== 'group' && g.id === me.id)) grants.push({ type: 'user', id: me.id, role: 'full' })
          this.own.set(id, { general: body.general, grants })
        }
        // 不让人把自己锁在外面（管理员不受限）
        if (!isAdmin && this.roleOf(id, me.id) !== 'full') {
          if (prev) this.own.set(id, prev)
          else this.own.delete(id)
          return err(400, 'would_lock_out', 'would lock you out')
        }
        const after = this.own.get(id) ? { general: this.own.get(id)!.general, grants: this.own.get(id)!.grants } : { inherit: true }
        this.log('access.changed', { actor: me, target_type: 'page', target_id: id, target_name: this.pageOf(id)!.title, detail: { before, after } })
        await this.base.emit('resync', {})
        return json(this.accessView(id, me.id))
      }
    }

    // ---- 用户组 ----
    if (p === `/workspaces/${WS}/groups`) {
      if (method === 'GET') return json({ groups: this.groups.map((g) => this.groupView(g)) })
      if (method === 'POST') {
        record()
        if (!isAdmin) return err(403, 'forbidden')
        if (this.groups.some((g) => g.name === body.name)) return err(409, 'name_taken', 'name taken')
        const g = this.addGroup(body.name, [], { about: body.about, external: body.external })
        this.log('group.created', { actor: me, target_type: 'group', target_id: g.id, target_name: g.name })
        return json(this.groupView(g, true), 201)
      }
    }
    if ((m = /^\/groups\/([^/]+)(?:\/members\/([^/]+))?$/.exec(p))) {
      const g = this.groups.find((x) => x.id === m![1])
      if (!g) return err(404, 'not_found')
      if (!m[2]) {
        if (method === 'GET') return json(this.groupView(g, true))
        record()
        if (!isAdmin) return err(403, 'forbidden')
        if (method === 'PATCH') {
          if (body.name !== undefined && this.groups.some((x) => x !== g && x.name === body.name)) return err(409, 'name_taken', 'name taken')
          for (const k of ['name', 'about', 'external']) if (body[k] !== undefined) g[k] = body[k]
          this.log('group.updated', { actor: me, target_type: 'group', target_id: g.id, target_name: g.name })
          return json(this.groupView(g, true))
        }
        if (method === 'DELETE') {
          this.groups = this.groups.filter((x) => x !== g)
          // 授权单子里的这个组一起删
          for (const s of this.own.values()) s.grants = s.grants.filter((x) => !(x.type === 'group' && x.id === g.id))
          this.log('group.deleted', { actor: me, target_type: 'group', target_id: g.id, target_name: g.name })
          return route.fulfill({ status: 204 })
        }
      } else {
        record()
        if (!isAdmin) return err(403, 'forbidden')
        const uid = decodeURIComponent(m[2])
        if (method === 'PUT' && !g.members.includes(uid)) g.members.push(uid)
        if (method === 'DELETE') g.members = g.members.filter((x: string) => x !== uid)
        this.log(method === 'PUT' ? 'group.member_added' : 'group.member_removed', { actor: me, target_type: 'group', target_id: g.id, target_name: g.name, detail: { user: this.nameOf('user', uid) } })
        await this.base.emit('resync', {})
        return route.fulfill({ status: 204 })
      }
    }

    // ---- 审计 ----
    if ((m = /^\/workspaces\/[^/]+\/audit(\.csv)?$/.exec(p)) && method === 'GET') {
      this.reads.push(p + url.search)
      if (!isAdmin) return err(403, 'forbidden')
      const q = url.searchParams
      let list = [...this.audit].reverse()
      if (q.get('action')) list = list.filter((e) => e.action === q.get('action'))
      if (q.get('actor')) list = list.filter((e) => e.actor_id === q.get('actor'))
      if (q.get('target')) list = list.filter((e) => e.target_id === q.get('target'))
      if (m[1]) {
        const esc = (v: unknown) => (v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v))
        const csv = ['at,actor,action,target,ip', ...list.map((e) => [new Date(e.at).toISOString(), e.actor_name, e.action, e.target_name ?? e.target_id, e.ip].map(esc).join(','))].join('\n')
        return route.fulfill({ status: 200, headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="audit.csv"' }, body: csv })
      }
      const before = q.get('before')
      if (before) list = list.filter((e) => e.id < Number(before))
      const limit = Number(q.get('limit') ?? 50)
      const items = list.slice(0, limit)
      return json({ items, next_cursor: list.length > limit ? String(items[items.length - 1].id) : null })
    }

    // ---- 工作区设置 ----
    if (p === `/workspaces/${WS}/settings`) {
      if (!isAdmin) return err(403, 'forbidden')
      if (method === 'GET') return json(this.settings)
      if (method === 'PATCH') {
        record()
        const fields: string[] = []
        if ('content_csp_sources' in body) {
          const bad = (body.content_csp_sources ?? []).find((x: string) => !/^(https:\/\/(\*\.)?[a-z0-9.-]+(:\d+)?|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(x))
          if (bad) return err(400, 'invalid_csp_source', `不能用这个来源：${bad}`)
          this.settings.content_csp_sources = body.content_csp_sources
          fields.push('content_csp_sources')
        }
        if (body.sample) {
          const s = this.settings.sample
          for (const k of ['enabled', 'base_url', 'model']) if (body.sample[k] !== undefined) s[k] = body.sample[k]
          if (body.sample.api_key !== undefined) {
            this.apiKey = body.sample.api_key || null
            s.api_key_set = !!this.apiKey
          }
          fields.push('sample')
        }
        if (body.types_install) {
          this.settings.types_install = body.types_install
          fields.push('types_install')
        }
        this.log('settings.changed', { actor: me, target_type: 'workspace', target_id: WS, target_name: '测试工作区', detail: { fields } })
        return json(this.settings)
      }
    }
    return route.fallback()
  }
}
