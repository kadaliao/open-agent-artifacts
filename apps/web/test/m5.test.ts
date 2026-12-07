// M5 网页部分的纯函数：谁看得到这一页（提到时的提示）、侧栏的“共享给我”、按节点角色能不能改、内容 CSP 白名单的格式检查、
// SSO 回调错误码和登录地址、接口回应的整理（访问设置、组、审计翻页、设置），审计动作的名字和摘要。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Page } from '../src/api'
import { setLocale } from '../src/i18n'
import { canSee, canWriteNode, cspProblem, grantKind, grantsInput, isOrphan, isRestricted, movedPage, normalizeCspSource, sameGrant, splitShared, ssoErrorKey, ssoStartUrl, type AccessInfo, type VisibilityCtx } from '../src/access/model'
import { actionLabel, AUDIT_ACTIONS, auditSummary, auditTime } from '../src/settings/audit-util'
import { zh, en } from '../src/strings'

type ApiMod = typeof import('../src/access/api')
let api: ApiMod

beforeAll(async () => {
  // access/api.ts 经 src/api.ts 引到 token.ts，加载时要读 location：给个假的浏览器环境
  vi.stubGlobal('location', { origin: 'http://localhost', protocol: 'http:', host: 'localhost', pathname: '/', search: '', hash: '' })
  vi.stubGlobal('history', { state: null, replaceState() {} })
  vi.stubGlobal('window', { parent: undefined, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) })
  api = await import('../src/access/api')
})
afterAll(() => {
  vi.unstubAllGlobals()
  setLocale('zh')
})

const page = (o: Partial<Page> & Record<string, unknown> = {}) => ({ id: 'p1', workspace_id: 'w1', parent_id: null, title: 'x', icon: null, kind: 'page', position: 'a', created_at: 0, updated_at: 0, ...o }) as unknown as Page

describe('canSee（提到的人看不看得到这一页）', () => {
  const info = (o: Partial<AccessInfo>): AccessInfo => ({ inherit: false, root: 'p1', general: 'none', grants: [], my_role: 'full', can_manage: true, ...o })
  const ctx: VisibilityCtx = {
    roles: new Map([
      ['u1', 'owner'],
      ['u2', 'editor'],
      ['u3', 'viewer'],
      ['u4', 'admin'],
    ]),
    agents: new Set(['a1', 'a2']),
    groups: new Map([['g1', new Set(['u3', 'a2'])]]),
  }
  it('一般访问不是 none：工作区成员都看得到', () => {
    expect(canSee(info({ general: 'workspace' }), { kind: 'user', id: 'u3' }, ctx)).toBe(true)
    expect(canSee(info({ general: 'view' }), { kind: 'agent', id: 'a1' }, ctx)).toBe(true)
  })
  it('none：只有单子上的人、组里的人，和管理员', () => {
    const a = info({ grants: [{ type: 'user', id: 'u2', role: 'viewer' }, { type: 'group', id: 'g1', role: 'editor' }] })
    expect(canSee(a, { kind: 'user', id: 'u2' }, ctx)).toBe(true)
    expect(canSee(a, { kind: 'user', id: 'u3' }, ctx)).toBe(true) // 组里
    expect(canSee(a, { kind: 'agent', id: 'a2' }, ctx)).toBe(true) // 组里的 agent
    expect(canSee(a, { kind: 'agent', id: 'a1' }, ctx)).toBe(false)
    expect(canSee(a, { kind: 'user', id: 'u1' }, ctx)).toBe(true) // 所有者
    expect(canSee(a, { kind: 'user', id: 'u4' }, ctx)).toBe(true) // 管理员
    expect(canSee(info({}), { kind: 'user', id: 'u2' }, ctx)).toBe(false)
  })
  it('agent 在单子上（GET 返回的 type 是 user、kind 是 agent）', () => {
    expect(canSee(info({ grants: [{ type: 'user', kind: 'agent', id: 'a1', role: 'viewer' }] }), { kind: 'agent', id: 'a1' }, ctx)).toBe(true)
  })
  it('不是工作区成员了：看不到；不知道组里有谁：不提示', () => {
    expect(canSee(info({ general: 'workspace' }), { kind: 'user', id: 'gone' }, ctx)).toBe(false)
    expect(canSee(info({ general: 'workspace' }), { kind: 'agent', id: 'revoked' }, ctx)).toBe(false)
    expect(canSee(info({ grants: [{ type: 'group', id: 'g-unknown', role: 'viewer' }] }), { kind: 'user', id: 'u2' }, ctx)).toBe(true)
  })
  it('还不知道成员表：不提示', () => {
    expect(canSee(info({}), { kind: 'user', id: 'u2' }, { roles: null, agents: null, groups: new Map() })).toBe(true)
  })
})

describe('单子', () => {
  it('grantKind / sameGrant', () => {
    expect(grantKind({ type: 'user' })).toBe('user')
    expect(grantKind({ type: 'user', kind: 'agent' })).toBe('agent')
    expect(grantKind({ type: 'agent' })).toBe('agent')
    expect(grantKind({ type: 'group' })).toBe('group')
    expect(sameGrant({ type: 'user', kind: 'agent', id: 'a1' }, { type: 'agent', id: 'a1' })).toBe(true)
    expect(sameGrant({ type: 'group', id: 'x' }, { type: 'user', id: 'x' })).toBe(false)
  })
  it('发给服务器时只要 type、id、role，agent 用 type user', () => {
    expect(
      grantsInput([
        { type: 'user', kind: 'agent', id: 'a1', name: 'Claude', role: 'editor' },
        { type: 'group', id: 'g1', name: '设计组', members: 3, role: 'viewer' },
        { type: 'user', id: 'u2', role: 'full' },
      ]),
    ).toEqual([
      { type: 'user', id: 'a1', role: 'editor' },
      { type: 'group', id: 'g1', role: 'viewer' },
      { type: 'user', id: 'u2', role: 'full' },
    ])
  })
})

describe('节点角色和侧栏', () => {
  it('canWriteNode：有 my_role 按它，没有按工作区角色', () => {
    expect(canWriteNode(page(), true)).toBe(true)
    expect(canWriteNode(page(), false)).toBe(false)
    expect(canWriteNode(page({ my_role: 'viewer' }), true)).toBe(false)
    expect(canWriteNode(page({ my_role: 'editor' }), false)).toBe(true)
    expect(canWriteNode(page({ my_role: 'full' }), false)).toBe(true)
    expect(canWriteNode(undefined, true)).toBe(true)
  })
  it('isRestricted：view 和 none 有小锁', () => {
    expect(isRestricted(page())).toBe(false)
    expect(isRestricted(page({ access: 'workspace' }))).toBe(false)
    expect(isRestricted(page({ access: 'view' }))).toBe(true)
    expect(isRestricted(page({ access: 'none' }))).toBe(true)
  })
  it('splitShared：orphan 的放到“共享给我”', () => {
    const roots = [{ page: page({ id: 'a' }) }, { page: page({ id: 'b', orphan: true }) }, { page: page({ id: 'c', orphan: false }) }]
    const { main, shared } = splitShared(roots)
    expect(main.map((n) => n.page.id)).toEqual(['a', 'c'])
    expect(shared.map((n) => n.page.id)).toEqual(['b'])
  })
  it('movedPage：page.moved 的 orphan 按本机列表算，新上级不在列表里就重新拉', () => {
    const has = (id: string) => id === 'seen'
    // 挪到最外层：原来是 orphan 的也不再是
    let m = movedPage(page({ id: 'h', parent_id: null }), has)
    expect(m.reload).toBe(false)
    expect(isOrphan(m.page)).toBe(false)
    expect('orphan' in m.page).toBe(true)
    // 新上级在列表里
    m = movedPage(page({ id: 'h', parent_id: 'seen' }), has)
    expect(m.reload).toBe(false)
    expect(isOrphan(m.page)).toBe(false)
    // 新上级不在列表里（看不到，或者是库的一行）：本机算不准，重新拉
    m = movedPage(page({ id: 'h', parent_id: 'hidden' }), has)
    expect(m.reload).toBe(true)
    expect(m.page.parent_id).toBe('hidden')
  })
})

describe('内容 CSP 白名单', () => {
  it('能用的', () => {
    for (const s of ['https://cdn.jsdelivr.net', 'https://*.example.com', 'https://cdn.example.com:8443', 'http://localhost', 'http://localhost:5173', 'http://127.0.0.1:8080', 'HTTPS://CDN.Example.com/'])
      expect(cspProblem(s), s).toBeNull()
    expect(normalizeCspSource(' HTTPS://CDN.Example.com/ ')).toBe('https://cdn.example.com')
  })
  it('不能用的', () => {
    const cases: [string, string][] = [
      ['', 'empty'],
      ['   ', 'empty'],
      ['*', 'keyword'],
      ["'self'", 'keyword'],
      ["'unsafe-inline'", 'keyword'],
      ['data:', 'keyword'],
      ['blob:', 'keyword'],
      ['https:', 'keyword'],
      ['https://*', 'keyword'],
      ['http://example.com', 'scheme'],
      ['http://localhost.evil.com', 'scheme'],
      ['ws://example.com', 'scheme'],
      ['cdn.example.com', 'format'],
      ['https://cdn.example.com/lib.js', 'format'],
      ['https://cdn.example.com?x=1', 'format'],
      ['https://user@cdn.example.com', 'format'],
      ['https://cdn.example.com:99999', 'format'],
      ['https://cdn.exa mple.com', 'format'],
      ['https://-bad.example.com', 'format'],
      ['https://a.*.example.com', 'format'],
    ]
    for (const [s, want] of cases) expect(cspProblem(s), s).toBe(want)
    expect(cspProblem('https://unpkg.com/', ['https://unpkg.com'])).toBe('dup')
  })
})

describe('SSO', () => {
  it('错误码 → 字符串的键；不认识的给通用的', () => {
    expect(ssoErrorKey('state_mismatch')).toBe('ssoErrState')
    expect(ssoErrorKey('expired')).toBe('ssoErrExpired')
    expect(ssoErrorKey('domain_not_allowed')).toBe('ssoErrDomain')
    expect(ssoErrorKey('email_not_verified')).toBe('ssoErrEmailUnverified')
    expect(ssoErrorKey('provider_error')).toBe('ssoErrProvider')
    expect(ssoErrorKey('not_invited')).toBe('ssoErrNotInvited')
    // 服务器那一路后来加的两个
    expect(ssoErrorKey('account_conflict')).toBe('ssoErrConflict')
    expect(ssoErrorKey('server_error')).toBe('ssoErrServer')
    expect(ssoErrorKey('<script>')).toBe('ssoErrGeneric')
    expect(ssoErrorKey('constructor')).toBe('ssoErrGeneric')
    expect(ssoErrorKey('__proto__')).toBe('ssoErrGeneric')
    expect(ssoErrorKey('')).toBeNull()
    // 地址里没有错误码：不显示
  })
  it('登录地址：next 只认本站的相对路径，登录页本身回到首页', () => {
    expect(ssoStartUrl('/p/abc?x=1')).toBe('/api/v1/auth/oidc/start?next=%2Fp%2Fabc%3Fx%3D1')
    expect(ssoStartUrl('/login?password=1')).toBe('/api/v1/auth/oidc/start?next=%2F')
    for (const bad of ['https://evil.com/', '//evil.com', '/\\evil.com', 'javascript:alert(1)']) expect(ssoStartUrl(bad)).toBe('/api/v1/auth/oidc/start?next=%2F')
  })
})

describe('接口回应的整理', () => {
  it('访问设置：缺的字段给保守的默认', () => {
    const a = api.normalizeAccess({ inherit: false, root: 'p1', general: 'none', grants: [{ type: 'user', id: 'u2', name: 'Bob', kind: 'user', role: 'editor' }], my_role: 'viewer' })
    expect(a.can_manage).toBe(false)
    expect(a.grants).toHaveLength(1)
    // 不认识的 general / role：按最严的
    const b = api.normalizeAccess({ general: 'weird', grants: [{ type: 'user', id: 'x', role: 'owner' }] })
    expect(b.general).toBe('none')
    expect(b.grants[0].role).toBe('viewer')
    expect(b.can_manage).toBe(false)
  })
  it('组：成员数是数字或者成员列表', () => {
    expect(api.normalizeGroup({ id: 'g1', name: '设计组', members: 3 })).toMatchObject({ id: 'g1', name: '设计组', about: '', external: null, count: 3 })
    const g = api.normalizeGroup({ id: 'g1', name: 'x', description: '说明', external: 'design', members: [{ id: 'u1', name: 'A' }, { id: 'a1', name: 'C', kind: 'agent' }] })
    expect(g.count).toBe(2)
    expect(g.about).toBe('说明')
    expect(g.members?.map((m) => m.kind)).toEqual(['user', 'agent'])
  })
  it('审计翻页：照服务器给的游标；没给按“这页满了拿最后一条的 id”', () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 100 - i, at: 1, action: 'auth.login' }))
    expect(api.normalizeAudit({ items: items(2), next_cursor: 'c2' }, 50).next).toBe('c2')
    expect(api.normalizeAudit({ items: items(2), next_before: 98 }, 50).next).toBe('98')
    expect(api.normalizeAudit({ items: items(50), next_cursor: null }, 50).next).toBeNull()
    expect(api.normalizeAudit({ items: items(50) }, 50).next).toBe('51')
    expect(api.normalizeAudit({ items: items(3) }, 50).next).toBeNull()
    expect(api.normalizeAudit({ entries: items(1) }, 50).items).toHaveLength(1)
    // 回应里回显的请求参数 before 不当游标
    expect(api.normalizeAudit({ items: items(3), before: 200 }, 50).next).toBeNull()
  })
  it('审计的查询参数：空的不带', () => {
    expect(api.auditQuery({})).toBe('')
    expect(api.auditQuery({ action: 'auth.login', actor: '', target: undefined }, { limit: 50 })).toBe('?limit=50&action=auth.login')
  })
  it('设置：api_key 从来不在里面，缺的给默认', () => {
    const s = api.normalizeSettings({ content_csp_sources: null, sample: { enabled: true, api_key_set: true, api_key: 'leak' } })
    expect(s.content_csp_sources).toBeNull()
    expect(s.content_csp_default).toEqual([])
    expect(s.sample).toEqual({ enabled: true, base_url: '', model: '', api_key_set: true, rate: null })
    expect(s.types_install).toBe('admins')
    expect(JSON.stringify(s)).not.toContain('leak')
  })
})

describe('审计动作', () => {
  it('约定里的动作都有中英文的名字', () => {
    const all = AUDIT_ACTIONS.flatMap((c) => c.actions)
    // §4 列的 24 个，加上 group.* 展开的 5 个
    expect(all.length).toBe(29)
    expect(new Set(all.map(([a]) => a)).size).toBe(29)
    for (const [, k] of all) {
      expect(zh[k], k).toBeTruthy()
      expect(en[k], k).toBeTruthy()
    }
    for (const c of AUDIT_ACTIONS) expect(en[c.cat]).toBeTruthy()
  })
  it('名字和摘要', () => {
    setLocale('zh')
    expect(actionLabel('access.changed')).toBe('改了谁能访问')
    expect(actionLabel('something.new')).toBe('something.new')
    expect(auditSummary({ action: 'auth.login', detail: { method: 'oidc' } })).toBe('用 SSO')
    expect(auditSummary({ action: 'auth.login_failed', detail: { email_hash: 'abcdef0123456789' } })).toBe('邮箱指纹 abcdef01')
    expect(auditSummary({ action: 'member.role_changed', detail: { from: 'viewer', to: 'admin' } })).toBe('只读 → 管理员')
    expect(auditSummary({ action: 'access.changed', detail: { before: { general: 'workspace', grants: [] }, after: { inherit: true } } })).toBe('工作区成员 → 继承上级')
    expect(auditSummary({ action: 'settings.changed', detail: { fields: ['sample', 'types_install', 'other'] } })).toBe('改了：模型、谁能装类型、other')
    expect(auditSummary({ action: 'share.created', detail: {} })).toBeNull()
    setLocale('en')
    expect(actionLabel('group.member_added')).toBe(en.auditGroupMemberAdded)
    expect(auditSummary({ action: 'settings.changed', detail: { fields: ['content_csp_sources', 'sample'] } })).toBe(`${en.auditDetailFields.replace('{fields}', en.auditFieldCsp + ', ' + en.auditFieldSample)}`)
    setLocale('zh')
  })
  it('时间：今年的不写年份', () => {
    const now = new Date(2026, 11, 7, 12)
    expect(auditTime(new Date(2026, 2, 5, 9, 7).getTime(), 'en', now)).not.toMatch(/2026/)
    expect(auditTime(new Date(2025, 2, 5, 9, 7).getTime(), 'en', now)).toMatch(/2025/)
    expect(auditTime(NaN, 'zh', now)).toBe('')
  })
})
