// 作品的接口（docs/m1-contract.md §3）。@open-agent-artifacts/client 还没有这些方法（M5 才加进 SDK），这里用 client.request 自己拼。
// 侧栏的“上传 HTML / zip”也用这个文件，所以它要小：不引宿主桥和界面。
import { API, ApiError, authHeaders, client, type Page } from '../api'
import { getLocale } from '../i18n'
import type { ArtifactTypeRef } from '../types/util'
import { ticketFresh } from './util'

export interface ArtifactPerson {
  id: string
  name: string
  kind: string
  avatar?: string | null
}

/** VersionView：列表接口里没有 files */
export interface ArtifactVersion {
  seq: number
  label?: string | null
  created_at: number
  author?: ArtifactPerson | null
  file_count?: number
  size?: number
  files?: { path: string; size: number; mime: string; hash: string }[]
}

/** ArtifactView */
export interface Artifact {
  id: string
  workspace_id: string
  parent_id?: string | null
  title: string
  icon?: string | null
  kind: 'artifact'
  type_id?: string | null
  /** 从类型建的作品（docs/m3-contract.md §2）：{ id, version, major, name, icon, native }；自由作品、M2 的服务器没有 */
  type?: ArtifactTypeRef | null
  live_version: number
  capabilities: Record<string, unknown>
  created_by?: string | null
  created_at: number
  updated_at: number
  url?: string
  version?: ArtifactVersion | null
  /** agent 能力的目标 agent（docs/m2-contract.md §4）：声明了 agent、也找得到能接请求的 agent 时才有。M1 的服务器没有这个字段 */
  agent?: ArtifactPerson | null
  /** 服务器的功能（§5）：配了模型 sample 才是 true。M1 的服务器没有这个字段 */
  features?: { sample: boolean }
}

/** GET /artifacts/{id}/ticket */
export interface Ticket {
  url: string
  channel: string
  version: number
  expires_at: number
}

/** SSE artifact.version */
export interface VersionEvent {
  page_id: string
  seq: number
  author?: ArtifactPerson | null
}

const enc = encodeURIComponent

export const getArtifact = (id: string) => client.request<Artifact>('GET', `/artifacts/${enc(id)}`)

export const listVersions = (id: string) =>
  client.request<{ versions: ArtifactVersion[] }>('GET', `/artifacts/${enc(id)}/versions`).then((r) => [...(r?.versions ?? [])].sort((a, b) => b.seq - a.seq))

export const restoreVersion = (id: string, seq: number, base?: number) =>
  client.request<ArtifactVersion>('POST', `/artifacts/${enc(id)}/versions/${seq}/restore`, base ? { base_version: base } : {})

export const archiveUrl = (id: string, version?: number | null) => `${API}/artifacts/${enc(id)}/archive.zip${version ? `?version=${version}` : ''}`

// 票据按（作品, 版本）记着：再打开同一版时还离过期远就接着用，只在（重新）加载页面时检查
const tickets = new Map<string, Ticket>()

/** 拿某一版（不给 = 最新版）的票据。known：已经知道最新版是第几版（看最新版时用它找记着的票据）；fresh：一定重新要 */
export async function getTicket(id: string, version: number | null, o: { known?: number; fresh?: boolean } = {}): Promise<Ticket> {
  const seq = version ?? o.known
  const hit = seq ? tickets.get(`${id}:${seq}`) : undefined
  if (!o.fresh && ticketFresh(hit)) return hit!
  const t = await client.request<Ticket>('GET', `/artifacts/${enc(id)}/ticket${version ? `?version=${version}` : ''}`)
  tickets.set(`${id}:${t.version}`, t)
  return t
}

/** 服务器给的作品 → 侧栏用的 Page（位置等 page.created 事件或重新拉列表时补上） */
export const artifactPage = (a: Artifact): Page => ({
  id: a.id,
  workspace_id: a.workspace_id,
  parent_id: a.parent_id ?? null,
  title: a.title ?? '',
  icon: a.icon ?? null,
  kind: 'artifact',
  position: '',
  created_at: a.created_at,
  updated_at: a.updated_at,
})

/** 上传一个 HTML 或 zip，建一个作品（POST /workspaces/{ws}/artifacts/import） */
export async function importArtifact(ws: string, file: Blob, type: string, q: { title?: string; parent_id?: string | null } = {}): Promise<Artifact> {
  const qs = new URLSearchParams()
  if (q.title) qs.set('title', q.title)
  if (q.parent_id) qs.set('parent_id', q.parent_id)
  const loc = getLocale()
  const r = await fetch(`${API}/workspaces/${enc(ws)}/artifacts/import${qs.toString() ? '?' + qs : ''}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { ...authHeaders(), 'content-type': type, accept: 'application/json', 'accept-language': loc === 'en' ? 'en' : 'zh-CN' },
    body: file,
  })
  if (!r.ok) {
    let code = 'http_' + r.status
    let message = r.statusText
    try {
      const j = await r.json()
      code = j?.error?.code ?? code
      message = j?.error?.message ?? message
    } catch {
      /* 不是 JSON */
    }
    throw new ApiError(r.status, code, message)
  }
  return (await r.json()) as Artifact
}
