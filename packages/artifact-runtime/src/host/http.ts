// 现成的适配器：网页用 createHttpAdapter（用看页面的人的会话调 /api/v1，docs/m1-contract.md §3），
// 公开链接页面用 createShareAdapter（只读，匿名访客，§4「公开链接」）。
// 服务器的形状见 crates/oad-server/src/{api,collab}.rs、crates/oad-core/src/comments.rs。
// 给页面的人不带邮箱：页面是 agent 写的、不可信的代码。
import type { Person, StateEntry, Thread, UploadedAsset } from '../types.ts'
import { AdapterError } from './errors.ts'
import type { HostAdapter, PushedStateChange } from './host.ts'

type Fetch = typeof fetch
type Json = any // 服务器的 JSON，逐个字段转换

export interface HttpAdapterOptions {
  /** 服务器的地址（如 `https://docs.example.com`）；不给 = 同源。路径自动加 `/api/v1`。 */
  baseUrl?: string
  artifactId: string
  /** 作品所在的工作区：`members()` 和 `me().role` 要用。不给就第一次用到时 GET /artifacts/{id} 查 */
  workspaceId?: string
  fetch?: Fetch
}

export interface ShareAdapterOptions {
  /** `/s/{token}` 里的 token */
  shareToken: string
  /** 服务器的地址；不给 = 同源 */
  baseUrl?: string
  fetch?: Fetch
  /** 访客显示成什么；默认 `{ id: 'anonymous', name: 'Anonymous', kind: 'anonymous' }` */
  viewer?: Person
}

const enc = encodeURIComponent
const trim = (u?: string) => (u ?? '').replace(/\/+$/, '')

export function toPerson(p: Json): Person | null {
  if (!p || typeof p !== 'object') return null
  return {
    id: String(p.id ?? ''),
    name: String(p.name ?? ''),
    kind: p.kind === 'agent' ? 'agent' : p.kind === 'anonymous' ? 'anonymous' : 'user',
    avatar: p.avatar ?? null,
    role: p.role ?? null,
  }
}

export function toEntry(e: Json): StateEntry {
  return {
    key: String(e.key),
    value: e.value,
    rev: Number(e.rev),
    updated_at: Number(e.updated_at ?? 0),
    updated_by: toPerson(e.updated_by),
  }
}

/** ThreadView → Thread：锚点只给页面自己存的 `anchor.data`；删掉的评论不给。 */
export function toThread(t: Json): Thread {
  return {
    id: String(t.id),
    anchor: t.anchor?.data ?? null,
    resolved: t.resolved_at != null,
    comments: (t.comments ?? [])
      .filter((c: Json) => c.deleted_at == null)
      .map((c: Json) => ({
        id: String(c.id),
        author: toPerson(c.author) ?? { id: '', name: '', kind: 'user', avatar: null, role: null },
        body: String(c.body ?? ''),
        created_at: Number(c.created_at ?? 0),
      })),
  }
}

/**
 * 工作区 SSE 的 `artifact.state`（`{ page_id, key, rev, value?, deleted?, by }`）→ `host.pushState` 的参数。
 * 值太大没带时不给 entry，宿主自己去取。
 */
export function stateChangeFromEvent(e: Json): PushedStateChange {
  const by = toPerson(e.by)
  const key = String(e.key)
  if (e.deleted) return { key, entry: null, by }
  if (e.value === undefined) return { key, by }
  return { key, entry: { key, value: e.value, rev: Number(e.rev), updated_at: Number(e.updated_at ?? Date.now()), updated_by: by }, by }
}

/** 发请求；不是 2xx 时按服务器的 `{ error: { code, message, current? } }` 抛 AdapterError。 */
function requester(baseUrl: string, f: Fetch | undefined) {
  return async (method: string, path: string, body?: unknown, raw?: Blob, type?: string): Promise<Json> => {
    const headers: Record<string, string> = { accept: 'application/json' }
    const init: RequestInit = { method, credentials: 'include', headers }
    if (raw) {
      init.body = raw
      headers['content-type'] = type || 'application/octet-stream'
    } else if (body !== undefined) {
      init.body = JSON.stringify(body)
      headers['content-type'] = 'application/json'
    }
    let r: Response
    try {
      r = await (f ?? fetch)(baseUrl + path, init)
    } catch (e) {
      throw new AdapterError('failed', `network error: ${(e as Error)?.message ?? e}`)
    }
    const text = r.status === 204 ? '' : await r.text()
    let j: Json = null
    try {
      j = text ? JSON.parse(text) : null
    } catch {
      j = null
    }
    if (!r.ok) {
      const e = j?.error ?? j ?? {}
      throw new AdapterError(String(e.code ?? ''), String(e.message ?? `HTTP ${r.status}`), {
        status: r.status,
        current: e && 'current' in e ? (e.current ? toEntry(e.current) : null) : undefined,
      })
    }
    return j
  }
}

export function createHttpAdapter(opts: HttpAdapterOptions): HostAdapter {
  const req = requester(trim(opts.baseUrl) + '/api/v1', opts.fetch)
  const art = `/artifacts/${enc(opts.artifactId)}`
  const page = `/pages/${enc(opts.artifactId)}`
  let ws: Promise<string> | undefined = opts.workspaceId ? Promise.resolve(opts.workspaceId) : undefined
  const workspace = () =>
    (ws ??= req('GET', art).then(
      (a) => String(a.workspace_id),
      (e) => {
        ws = undefined
        throw e
      },
    ))
  const stateUrl = (key: string, ifRev?: number) =>
    `${art}/state/${enc(key)}${ifRev === undefined ? '' : `?if_rev=${ifRev}`}`
  const threads = async (): Promise<Thread[]> => ((await req('GET', `${page}/comments?resolved=all`)).threads ?? []).map(toThread)

  return {
    async me() {
      const [j, w] = await Promise.all([req('GET', '/me'), workspace().catch(() => undefined)])
      const u = j.user
      return {
        id: String(u.id),
        name: String(u.name ?? ''),
        kind: u.kind === 'agent' ? 'agent' : 'user',
        avatar: u.avatar ?? null,
        role: (j.workspaces ?? []).find((x: Json) => x.id === w)?.role ?? null,
      }
    },
    async members() {
      const j = await req('GET', `/workspaces/${enc(await workspace())}/members`)
      return [
        ...(j.members ?? []).map((m: Json) => ({
          id: String(m.user.id),
          name: String(m.user.name ?? ''),
          kind: 'user' as const,
          avatar: m.user.avatar ?? null,
          role: m.role ?? null,
        })),
        ...(j.agents ?? [])
          .filter((a: Json) => a.revoked_at == null)
          .map((a: Json) => ({ id: String(a.id), name: String(a.name ?? ''), kind: 'agent' as const, avatar: null, role: null })),
      ]
    },
    async stateGet(key) {
      try {
        return toEntry(await req('GET', stateUrl(key)))
      } catch (e) {
        if ((e as AdapterError).status === 404 && (e as AdapterError).code !== 'capability_not_declared') return null
        throw e
      }
    },
    async stateSet(key, value, ifRev) {
      return toEntry(await req('PUT', stateUrl(key), ifRev === undefined ? { value } : { value, if_rev: ifRev }))
    },
    async stateDelete(key, ifRev) {
      await req('DELETE', stateUrl(key, ifRev))
    },
    async stateList(prefix) {
      return ((await req('GET', `${art}/state?prefix=${enc(prefix)}`)).entries ?? []).map(toEntry)
    },
    commentsList: threads,
    async commentCreate(body, anchor) {
      return toThread(await req('POST', `${page}/comments`, anchor === undefined ? { body } : { body, anchor: { data: anchor } }))
    },
    async commentReply(threadId, body) {
      // 回复接口只回这条评论（CommentView）：再取一次整串
      await req('POST', `/threads/${enc(threadId)}/comments`, { body })
      const t = (await threads()).find((x) => x.id === threadId)
      if (!t) throw new AdapterError('not_found', 'thread not found')
      return t
    },
    async commentResolve(threadId, resolved) {
      return toThread(await req('PATCH', `/threads/${enc(threadId)}`, { resolved }))
    },
    async upload(file, name): Promise<UploadedAsset> {
      const n = name || (file as File).name || 'file'
      const a = await req('POST', `${art}/assets?name=${enc(n)}`, undefined, file, file.type)
      return { id: String(a.id), url: String(a.url), name: String(a.name ?? n), size: Number(a.size ?? file.size), mime: String(a.mime ?? file.type) }
    },
  }
}

export function createShareAdapter(opts: ShareAdapterOptions): HostAdapter {
  const req = requester(`${trim(opts.baseUrl)}/s/${enc(opts.shareToken)}/_`, opts.fetch)
  const viewer: Person = opts.viewer ?? { id: 'anonymous', name: 'Anonymous', kind: 'anonymous', avatar: null, role: null }
  const list = async (prefix: string) => ((await req('GET', `/state?prefix=${enc(prefix)}`)).entries ?? []).map(toEntry)
  const readOnly = () => Promise.reject(new AdapterError('read_only', 'read-only: this page is viewed through a public link'))
  return {
    readonly: true,
    me: async () => ({ ...viewer }),
    members: async () => [],
    stateGet: async (key) => (await list(key)).find((e: StateEntry) => e.key === key) ?? null,
    stateSet: readOnly,
    stateDelete: readOnly,
    stateList: list,
  }
}
