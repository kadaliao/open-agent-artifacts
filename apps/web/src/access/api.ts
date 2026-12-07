// M5 的接口（docs/m5-contract.md §1.6、§2、§4、§5）：节点的访问设置、用户组、审计日志、工作区设置。
// @open-agent-artifacts/client 里还没有（A、B 合并后由合并的人登记、重新生成），先用 client.request 照约定的形状调；
// 响应里拿不准的地方（列表放在哪个键、翻页的游标叫什么）在 normalize* 里都认，记在约定 §9。
import { API, authHeaders, client, type Role } from '../api'
import { fail } from '../docs/http'
import { dispositionName } from '../docs/util'
import type { AccessInfo, AccessInput, GeneralAccess, Grant, NodeRole } from './model'

const enc = encodeURIComponent
type Json = Record<string, any>

// ---------- 节点的访问设置（§1.6） ----------

const ROLES = ['viewer', 'editor', 'full']
/** 整理 GET / PUT 的回应。不认识的值按最严的算（一般访问当 none、角色当 viewer、不能管理）：只影响显示，权限由服务器管 */
export function normalizeAccess(r: Json): AccessInfo {
  return {
    inherit: r.inherit !== false,
    root: typeof r.root === 'string' ? r.root : null,
    general: (['workspace', 'view', 'none'].includes(r.general) ? r.general : 'none') as GeneralAccess,
    grants: Array.isArray(r.grants)
      ? (r.grants as Grant[]).filter((g) => g && typeof g.id === 'string').map((g) => ({ ...g, type: g.type === 'group' || g.type === 'agent' ? g.type : 'user', role: ROLES.includes(g.role) ? g.role : 'viewer' }))
      : [],
    my_role: (['none', ...ROLES].includes(r.my_role) ? r.my_role : 'viewer') as NodeRole,
    can_manage: r.can_manage === true,
  }
}

export const getAccess = (id: string) => client.request<Json>('GET', `/pages/${enc(id)}/access`).then(normalizeAccess)

/** 改访问设置；服务器回的不是完整的设置时再读一遍 */
export async function putAccess(id: string, body: AccessInput): Promise<AccessInfo> {
  const r = await client.request<Json | undefined>('PUT', `/pages/${enc(id)}/access`, body)
  return r && typeof r === 'object' && 'general' in r ? normalizeAccess(r) : getAccess(id)
}

// ---------- 用户组（§2） ----------

export interface GroupMember {
  id: string
  name: string
  kind: 'user' | 'agent'
  email?: string | null
  avatar?: string | null
}
export interface Group {
  id: string
  name: string
  about: string
  /** 来自 SSO 的组名（登录时按它同步成员）；null = 只在这里管 */
  external: string | null
  /** 成员数 */
  count: number
  /** GET /groups/{id} 才有 */
  members?: GroupMember[]
}

function normalizeMember(m: Json): GroupMember {
  // 可能是 { id, name, kind } 或 { user: { id, name, … } }
  const u = m.user && typeof m.user === 'object' ? { ...m.user, kind: m.user.kind ?? m.kind } : m
  return { id: String(u.id), name: String(u.name ?? u.id), kind: u.kind === 'agent' ? 'agent' : 'user', email: u.email ?? null, avatar: u.avatar ?? null }
}

export function normalizeGroup(r: Json): Group {
  // 列表里 members 是成员数；详情里 members 是成员列表（也认 users / member_list）
  const list = Array.isArray(r.members) ? r.members : Array.isArray(r.users) ? r.users : Array.isArray(r.member_list) ? r.member_list : null
  const members = list ? (list as Json[]).map(normalizeMember) : undefined
  const count = typeof r.members === 'number' ? r.members : typeof r.member_count === 'number' ? r.member_count : (members?.length ?? 0)
  return { id: String(r.id), name: String(r.name ?? ''), about: String(r.about ?? r.description ?? ''), external: typeof r.external === 'string' && r.external ? r.external : null, count, ...(members ? { members } : {}) }
}

const listOf = (r: unknown, ...keys: string[]): Json[] => {
  if (Array.isArray(r)) return r
  for (const k of keys) {
    const v = (r as Json | null)?.[k]
    if (Array.isArray(v)) return v
  }
  return []
}

export const listGroups = (ws: string) =>
  client.request<unknown>('GET', `/workspaces/${enc(ws)}/groups`).then((r) => listOf(r, 'groups', 'items').map(normalizeGroup).sort((a, b) => a.name.localeCompare(b.name)))
export const getGroup = (id: string) => client.request<Json>('GET', `/groups/${enc(id)}`).then(normalizeGroup)
export const createGroup = (ws: string, b: { name: string; about?: string; external?: string | null }) => client.request<Json>('POST', `/workspaces/${enc(ws)}/groups`, b).then(normalizeGroup)
export const patchGroup = (id: string, b: { name?: string; about?: string; external?: string | null }) =>
  client.request<Json | undefined>('PATCH', `/groups/${enc(id)}`, b).then((r) => (r && typeof r === 'object' && 'id' in r ? normalizeGroup(r) : null))
export const deleteGroup = (id: string) => client.request<void>('DELETE', `/groups/${enc(id)}`)
export const addGroupMember = (id: string, user: string) => client.request<void>('PUT', `/groups/${enc(id)}/members/${enc(user)}`)
export const removeGroupMember = (id: string, user: string) => client.request<void>('DELETE', `/groups/${enc(id)}/members/${enc(user)}`)

// ---------- 审计日志（§4） ----------

export interface AuditEntry {
  id: number | string
  /** 毫秒（秒也认，见 toMs） */
  at: number
  actor_id: string | null
  actor_name: string
  actor_kind: 'user' | 'agent' | string
  action: string
  target_type: string | null
  target_id: string | null
  target_name: string | null
  detail: Json
  ip: string | null
  user_agent: string | null
}
export interface AuditFilter {
  action?: string
  actor?: string
  target?: string
}
export interface AuditPage {
  items: AuditEntry[]
  /** 下一页的 before；null = 没有了 */
  next: string | null
}

function normalizeEntry(e: Json): AuditEntry {
  let detail: Json = {}
  if (e.detail && typeof e.detail === 'object') detail = e.detail
  else if (typeof e.detail === 'string')
    try {
      const d = JSON.parse(e.detail)
      if (d && typeof d === 'object') detail = d
    } catch {
      /* 不是 JSON */
    }
  return {
    id: e.id,
    at: Number(e.at ?? 0),
    actor_id: e.actor_id ?? null,
    actor_name: e.actor_name ?? '',
    actor_kind: e.actor_kind ?? 'user',
    action: String(e.action ?? ''),
    target_type: e.target_type ?? null,
    target_id: e.target_id ?? null,
    target_name: e.target_name ?? null,
    detail,
    ip: e.ip ?? null,
    user_agent: e.user_agent ?? null,
  }
}

/** 翻页：响应给了游标（next_before / next_cursor / next）就原样带回 before=；没给、这一页满了就用最后一条的 id */
export function normalizeAudit(r: unknown, limit: number): AuditPage {
  const items = listOf(r, 'items', 'entries', 'events', 'audit').map(normalizeEntry)
  const o = (Array.isArray(r) ? {} : (r ?? {})) as Json
  // 服务器给了下一页的游标（null = 没有了）就照它；没给就按“这页满了，拿最后一条的 id 当 before”
  const key = ['next_before', 'next_cursor', 'next'].find((k) => k in o)
  const cursor = key ? o[key] : undefined
  const next = cursor !== undefined ? (cursor === null || cursor === '' ? null : String(cursor)) : items.length >= limit ? String(items[items.length - 1].id) : null
  return { items, next }
}

export const auditQuery = (f: AuditFilter, extra: Record<string, string | number | undefined> = {}) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries({ ...extra, action: f.action, actor: f.actor, target: f.target })) if (v !== undefined && v !== '') q.set(k, String(v))
  const s = q.toString()
  return s ? '?' + s : ''
}

export const AUDIT_PAGE = 50
export const listAudit = (ws: string, f: AuditFilter, before?: string | null, limit = AUDIT_PAGE) =>
  client.request<unknown>('GET', `/workspaces/${enc(ws)}/audit${auditQuery(f, { before: before ?? undefined, limit })}`).then((r) => normalizeAudit(r, limit))

export const auditCsvUrl = (ws: string, f: AuditFilter) => `${API}/workspaces/${enc(ws)}/audit.csv${auditQuery(f)}`

/** 导出 CSV：带上登录取回来再交给浏览器存（和文档导出一样；出错时能给一句话，不会存下一个装着报错的文件） */
export async function downloadAuditCsv(ws: string, f: AuditFilter) {
  const r = await fetch(auditCsvUrl(ws, f), { credentials: 'same-origin', headers: authHeaders() })
  if (!r.ok) await fail(r)
  const url = URL.createObjectURL(await r.blob())
  const a = document.createElement('a')
  a.href = url
  a.download = dispositionName(r.headers.get('content-disposition')) ?? `audit-${new Date().toISOString().slice(0, 10)}.csv`
  a.rel = 'noopener'
  a.style.display = 'none'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

// ---------- 工作区设置（§5） ----------

export interface SampleSettings {
  enabled: boolean
  base_url: string
  model: string
  api_key_set: boolean
  rate: string | null
}
export interface WsSettings {
  /** null = 用服务器的默认 */
  content_csp_sources: string[] | null
  content_csp_default: string[]
  sample: SampleSettings
  types_install: 'admins' | 'editors'
}
export type SettingsPatch = {
  content_csp_sources?: string[] | null
  sample?: Partial<Pick<SampleSettings, 'enabled' | 'base_url' | 'model'>> & { api_key?: string }
  types_install?: 'admins' | 'editors'
}

export function normalizeSettings(r: Json): WsSettings {
  const s = (r.sample ?? {}) as Json
  return {
    content_csp_sources: Array.isArray(r.content_csp_sources) ? r.content_csp_sources.map(String) : null,
    content_csp_default: Array.isArray(r.content_csp_default) ? r.content_csp_default.map(String) : [],
    sample: { enabled: !!s.enabled, base_url: s.base_url ?? '', model: s.model ?? '', api_key_set: !!s.api_key_set, rate: s.rate ?? null },
    types_install: r.types_install === 'editors' ? 'editors' : 'admins',
  }
}

export const getSettings = (ws: string) => client.request<Json>('GET', `/workspaces/${enc(ws)}/settings`).then(normalizeSettings)
export async function patchSettings(ws: string, b: SettingsPatch): Promise<WsSettings> {
  const r = await client.request<Json | undefined>('PATCH', `/workspaces/${enc(ws)}/settings`, b)
  return r && typeof r === 'object' && 'sample' in r ? normalizeSettings(r) : getSettings(ws)
}

/** 工作区角色是不是管理员（所有者、管理员） */
export const isAdminRole = (r: Role | string | null | undefined) => r === 'owner' || r === 'admin'
