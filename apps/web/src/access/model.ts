// 访问控制（docs/m5-contract.md §1.6、§2）在网页里用到的类型和纯函数：节点角色、一般访问、提到（@）时算谁看不到这一页、
// 侧栏的“共享给我”、内容 CSP 白名单的格式检查、SSO 登录失败的错误码。不引界面，侧栏（主包）也用它，要小。
// 接口的类型等 A、B 合并后由 @open-agent-artifacts/client 重新生成；合并前这里照约定手写。
import type { Page, Role } from '../api'

/** 节点角色，从低到高（§1.1） */
export type NodeRole = 'none' | 'viewer' | 'editor' | 'full'
export type GrantRole = Exclude<NodeRole, 'none'>
/** 一般访问：workspace 按工作区角色；view 成员最多能看；none 只有单子上的人和组 */
export type GeneralAccess = 'workspace' | 'view' | 'none'
export type GrantType = 'user' | 'agent' | 'group'

export const GRANT_ROLES: GrantRole[] = ['viewer', 'editor', 'full']
export const GENERALS: GeneralAccess[] = ['workspace', 'view', 'none']

/** 授权单子的一项。GET 返回的 agent 是 type 'user' + kind 'agent'（§1.6 的例子）；组多一个成员数 */
export interface Grant {
  type: GrantType
  id: string
  role: GrantRole
  name?: string
  kind?: 'user' | 'agent'
  members?: number
}

/** GET /pages/{id}/access */
export interface AccessInfo {
  inherit: boolean
  /** 访问根：继承时是上级里第一个有自己设置的节点，一直没有是 null；有自己的设置时是这一页自己 */
  root: string | null
  general: GeneralAccess
  grants: Grant[]
  my_role: NodeRole
  can_manage: boolean
}

/** PUT /pages/{id}/access 的请求体 */
export type AccessInput = { inherit: true } | { inherit: false; general: GeneralAccess; grants: { type: GrantType; id: string; role: GrantRole }[] }

/** 服务器的 Page 多三个字段（§1.6，只加不改）；老服务器没有 */
export type AccessPage = Page & { access?: GeneralAccess; my_role?: NodeRole; orphan?: boolean }

const ext = (p: Page | null | undefined) => p as AccessPage | null | undefined
export const accessOf = (p: Page | null | undefined): GeneralAccess | undefined => ext(p)?.access
/** 受限的节点：一般访问不是“按工作区角色”（侧栏标小锁） */
export const isRestricted = (p: Page | null | undefined) => {
  const a = accessOf(p)
  return !!a && a !== 'workspace'
}
/** 上级看不到、自己能看到：放到侧栏的“共享给我”下面 */
export const isOrphan = (p: Page | null | undefined) => !!ext(p)?.orphan

/**
 * SSE 的 page.moved 怎么进侧栏：事件里的页面不带 orphan，按本机的列表算。挪到最外层、或者新上级在列表里：不是 orphan。
 * 新上级不在列表里（看不到的上级，或者库的一行）：本机算不准，要重新拉一遍列表（服务器算）。
 * 删上级时挪走的看不到 / 不能编辑的子树只发 page.moved（只发给看得到它的人），不再给所有人发 resync（M5 安全修复第二轮）。
 */
export function movedPage(p: Page, has: (id: string) => boolean): { page: Page; reload: boolean } {
  if (!p.parent_id || has(p.parent_id)) return { page: { ...p, orphan: false } as AccessPage, reload: false }
  return { page: p, reload: true }
}
export const myRoleOf = (p: Page | null | undefined): NodeRole | undefined => ext(p)?.my_role

/** 这一页我能不能改：服务器给了 my_role 就按它（查看者在这一页被授了 editor 也能改，编辑者被限成只能看就不能改），没给按工作区角色 */
export function canWriteNode(p: Page | null | undefined, wsCanWrite: boolean): boolean {
  const r = myRoleOf(p)
  if (!r) return wsCanWrite
  return r === 'editor' || r === 'full'
}

/** 单子上这一项是人、agent 还是组 */
export const grantKind = (g: Pick<Grant, 'type' | 'kind'>): GrantType => (g.type === 'group' ? 'group' : g.type === 'agent' || g.kind === 'agent' ? 'agent' : 'user')

/** 改单子时发给服务器的样子：只要 type、id、role。agent 照 GET 返回的那样用 type 'user'（§9） */
export const grantsInput = (grants: Grant[]) => grants.map((g) => ({ type: (g.type === 'group' ? 'group' : 'user') as GrantType, id: g.id, role: g.role }))

export const sameGrant = (a: Pick<Grant, 'type' | 'kind' | 'id'>, b: Pick<Grant, 'type' | 'kind' | 'id'>) => a.id === b.id && (grantKind(a) === 'group') === (grantKind(b) === 'group')

// ---------- 提到（@）：谁看不到这一页 ----------

export interface Who {
  kind: 'user' | 'agent'
  id: string
}
export interface VisibilityCtx {
  /** 成员 → 工作区角色；null = 成员列表还没到 */
  roles: Map<string, Role> | null
  /** 工作区里没撤销的 agent；null = 还没到 */
  agents: Set<string> | null
  /** 单子上的组 → 组里的人和 agent（GET /groups/{id}）；没拉到的组不在里面 */
  groups: Map<string, Set<string>>
}

/**
 * 一个人或 agent 能不能看到这一页（§1.1：有效角色至少是 viewer）。
 * 管理员（工作区所有者、管理员）永远能看到；一般访问不是 none 时成员和 agent 都能看到；none 时要在单子上，或者在单子上的组里。
 * 拿不准的（成员列表、组成员还没拉到）算能看到：宁可不提示，也不乱提示。
 */
export function canSee(a: AccessInfo, who: Who, ctx: VisibilityCtx): boolean {
  if (who.kind === 'user') {
    if (!ctx.roles) return true
    const role = ctx.roles.get(who.id)
    // 不是工作区成员了（以前评论过的人）：看不到
    if (role === undefined) return false
    if (role === 'owner' || role === 'admin') return true
  } else {
    if (!ctx.agents) return true
    if (!ctx.agents.has(who.id)) return false
  }
  if (a.general !== 'none') return true
  let unsure = false
  for (const g of a.grants) {
    if (grantKind(g) === 'group') {
      const ms = ctx.groups.get(g.id)
      if (!ms) unsure = true
      else if (ms.has(who.id)) return true
    } else if (g.id === who.id) return true
  }
  return unsure
}

// ---------- 侧栏 ----------

/** 顶层节点分成两份：工作区的树、“共享给我”（orphan 的节点和它们的子树） */
export function splitShared<T extends { page: Page }>(roots: T[]): { main: T[]; shared: T[] } {
  const main: T[] = []
  const shared: T[] = []
  for (const n of roots) (isOrphan(n.page) ? shared : main).push(n)
  return { main, shared }
}

// ---------- 内容 CSP 白名单（§5） ----------

export type CspProblem = 'empty' | 'keyword' | 'scheme' | 'format' | 'dup'

/** 规范成小写、去掉结尾的 / */
export const normalizeCspSource = (s: string) => s.trim().replace(/\/+$/, '').toLowerCase()

const HOST = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*$/
const PORT = /^([1-9][0-9]{0,4})$/

/**
 * 一项来源合不合格：只能是 https://host[:port]、https://*.host，或者 http://localhost[:port]、http://127.0.0.1[:port]。
 * `*`、`data:`、`'unsafe-…'` 这类通配和关键字都不行；不带路径。合格返回 null。
 */
export function cspProblem(raw: string, existing: string[] = []): CspProblem | null {
  const s = normalizeCspSource(raw)
  if (!s) return 'empty'
  // *、'self'、'unsafe-inline'、data:、blob:、https:（只有协议）
  if (s === '*' || s.includes("'") || /^[a-z][a-z0-9+.-]*:$/.test(s)) return 'keyword'
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#@]+)$/.exec(s)
  if (!m) return 'format'
  const [, scheme, authority] = m
  const hp = /^(.*?)(?::([^:]*))?$/.exec(authority)!
  const host = hp[1]
  const port = hp[2]
  if (host === '*') return 'keyword'
  if (port !== undefined && (!PORT.test(port) || Number(port) > 65535)) return 'format'
  if (scheme === 'http') {
    if (host !== 'localhost' && host !== '127.0.0.1') return 'scheme'
  } else if (scheme === 'https') {
    const bare = host.startsWith('*.') ? host.slice(2) : host
    if (!HOST.test(bare)) return 'format'
  } else return 'scheme'
  if (existing.map(normalizeCspSource).includes(s)) return 'dup'
  return null
}

// ---------- SSO 登录失败（§3） ----------

/** 回调失败时跳回登录页带的错误码（?error=）→ 界面上的那句话的键。没见过的码给通用的那句 */
const OIDC_ERRORS: Record<string, string> = {
  state_mismatch: 'ssoErrState',
  invalid_state: 'ssoErrState',
  expired: 'ssoErrExpired',
  state_expired: 'ssoErrExpired',
  domain_not_allowed: 'ssoErrDomain',
  email_not_verified: 'ssoErrEmailUnverified',
  provider_error: 'ssoErrProvider',
  access_denied: 'ssoErrDenied',
  invalid_token: 'ssoErrToken',
  nonce_mismatch: 'ssoErrToken',
  not_invited: 'ssoErrNotInvited',
  signup_closed: 'ssoErrNotInvited',
  account_disabled: 'ssoErrDisabled',
  oidc_not_configured: 'ssoErrNotConfigured',
  account_conflict: 'ssoErrConflict',
  server_error: 'ssoErrServer',
}
// 只认自己的键（地址里的 ?error=constructor 之类不能取到原型上的东西）
export const ssoErrorKey = (code: string | null | undefined): string | null => (code ? (Object.hasOwn(OIDC_ERRORS, code) ? OIDC_ERRORS[code] : 'ssoErrGeneric') : null)

/** SSO 开始登录的地址：next 只给本站的相对路径（服务器也会再查一遍） */
export function ssoStartUrl(next: string): string {
  const safe = next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') && !next.startsWith('/login') ? next : '/'
  return '/api/v1/auth/oidc/start?next=' + encodeURIComponent(safe)
}
