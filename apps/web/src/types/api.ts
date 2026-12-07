// 类型和作品库的接口（docs/m3-contract.md §2、§5、§7）。@open-agent-artifacts/client 的类型由服务器那一路重新生成（docs/openapi.json），
// 合并前这里先手写，用 client.request；要发 zip 请求体、要读 error.count 的地方自己 fetch。纯函数和类型在 util.ts。
// 新建菜单在侧栏（主包）里用这个文件，所以它要小：不引界面。
import { API, ApiError, authHeaders, client } from '../api'
import type { Artifact } from '../artifact/api'
import { getLocale } from '../i18n'
import { capsObject, detailFrom, normalizeLibraryItem, typeOf, typeUnavailable, type ArtifactTypeRef, type LibraryItem, type TypeDetail, type TypeSummary } from './util'

export * from './util'

const enc = encodeURIComponent

// ---------- 读 ----------

const lists = new Map<string, Promise<TypeSummary[]>>()
/** 调用者能不能装、卸类型（列表里的 can_install；看工作区设置 types_install）。老服务器没有这个字段：undefined */
const installable = new Map<string, boolean>()

/** 上次列类型时服务器说的“能不能装、卸”（还没列过、老服务器：undefined） */
export const canInstallTypes = (ws: string): boolean | undefined => installable.get(ws)

/** 工作区里的类型（内置 + 已安装 + 原生）。fresh：不用上次的 */
export function listTypes(ws: string, fresh = false): Promise<TypeSummary[]> {
  let p = lists.get(ws)
  if (!p || fresh) {
    p = client.request<{ types?: TypeSummary[]; can_install?: boolean } | TypeSummary[]>('GET', `/workspaces/${enc(ws)}/types`).then((r) => {
      if (Array.isArray(r)) return r
      if (typeof r?.can_install === 'boolean') installable.set(ws, r.can_install)
      return r?.types ?? []
    })
    lists.set(ws, p)
    p.catch(() => lists.get(ws) === p && lists.delete(ws))
  }
  return p
}

const details = new Map<string, Promise<TypeDetail>>()

/** 类型详情（type.json、SKILL.md、文件清单）；同一版本只拉一次 */
export function typeDetail(ws: string, id: string, version?: string | null): Promise<TypeDetail> {
  const key = `${ws}/${id}@${version ?? ''}`
  let p = details.get(key)
  if (!p) {
    p = client.request<Record<string, unknown>>('GET', `/workspaces/${enc(ws)}/types/${enc(id)}${version ? `?version=${enc(version)}` : ''}`).then((r) => detailFrom(r, id))
    details.set(key, p)
    p.catch(() => details.get(key) === p && details.delete(key))
  }
  return p
}

/** 宿主要的：主内容文件（HostInfo.content.index）和类型的能力。不是类型作品、拉不到详情时 null */
export async function typeHostInfo(ws: string, a: Artifact & { type?: ArtifactTypeRef | null }): Promise<{ index: string | null; capabilities: Record<string, unknown> } | null> {
  const ref = typeOf(a)
  if (!ref || ref.native || typeUnavailable(a)) return null
  try {
    const d = await typeDetail(ws, ref.id, ref.version)
    return { index: d.manifest.content?.index ?? null, capabilities: capsObject(d.manifest.capabilities) }
  } catch {
    return null
  }
}

// ---------- 写 ----------

/** 从类型建作品：POST /workspaces/{ws}/artifacts { type, title }，不给 files 时服务器用 template/ */
export const createFromType = (ws: string, type: string, title: string, parent_id?: string | null) =>
  client.request<Artifact>('POST', `/workspaces/${enc(ws)}/artifacts`, { type, title, ...(parent_id ? { parent_id } : {}) })

/** 带 error.count 的 ApiError（409 type_in_use） */
export type TypeApiError = ApiError & { count?: number }

async function send(method: string, path: string, body?: BodyInit, type?: string): Promise<unknown> {
  const r = await fetch(API + path, {
    method,
    credentials: 'same-origin',
    headers: { ...authHeaders(), accept: 'application/json', 'accept-language': getLocale() === 'en' ? 'en' : 'zh-CN', ...(type ? { 'content-type': type } : {}) },
    body,
  })
  if (r.ok) return r.status === 204 ? null : r.json().catch(() => null)
  let code = 'http_' + r.status
  let message = r.statusText
  let count: number | undefined
  try {
    const j = await r.json()
    code = j?.error?.code ?? code
    message = j?.error?.message ?? message
    if (typeof j?.error?.count === 'number') count = j.error.count
  } catch {
    /* 不是 JSON */
  }
  const e = new ApiError(r.status, code, message) as TypeApiError
  if (count !== undefined) e.count = count
  throw e
}

/** 从 zip 安装（工作区管理员） */
export const installTypeZip = (ws: string, zip: Blob) => send('POST', `/workspaces/${enc(ws)}/types`, zip, 'application/zip') as Promise<TypeSummary | null>

/** 从网址安装：服务器去下载（出站请求的安全检查在服务器上） */
export const installTypeUrl = (ws: string, url: string) => send('POST', `/workspaces/${enc(ws)}/types`, JSON.stringify({ url }), 'application/json') as Promise<TypeSummary | null>

/** 卸载；还有作品在用这个大版本时 409 type_in_use（error.count） */
export const uninstallType = (ws: string, id: string, version?: string | null) =>
  send('DELETE', `/workspaces/${enc(ws)}/types/${enc(id)}${version ? `?version=${enc(version)}` : ''}`)

/** 装了、卸了以后：下次打开新建菜单、设置时重新拉 */
export function forgetTypes(ws: string) {
  lists.delete(ws)
  for (const k of details.keys()) if (k.startsWith(ws + '/')) details.delete(k)
}

/** 作品库：GET /workspaces/{ws}/artifacts（按更新时间倒序）。服务器还没有这个接口时抛 404 */
export async function listLibrary(ws: string): Promise<LibraryItem[]> {
  const r = await client.request<{ artifacts?: Record<string, any>[]; items?: Record<string, any>[] } | Record<string, any>[]>('GET', `/workspaces/${enc(ws)}/artifacts?sort=updated`)
  const list = Array.isArray(r) ? r : (r?.artifacts ?? r?.items ?? [])
  return list.map(normalizeLibraryItem).sort((a, b) => b.updated_at - a.updated_at)
}
