// 文档 M3 的接口（docs/m3-contract.md §8.4、§10）：修订建议、导出。导入在 importDoc.ts（侧栏用，在主包里，分开免得把这些也带进主包）。
// @open-agent-artifacts/client 的类型由服务器那一路重新生成（docs/openapi.json），合并前这里先手写，合并时再换成 client 里的。
import { API, authHeaders, client } from '../api'
import { fail, lang } from './http'
import { dispositionName, type ExportFormat } from './util'

export type { ExportFormat } from './util'

const enc = encodeURIComponent

export interface SuggestionPerson {
  id: string
  name: string
  kind: 'user' | 'agent' | string
}

/** GET /pages/{id}/suggestions 的一项：一组建议（一次 edit_page 的改动） */
export interface SuggestionSummary {
  id: string
  author: SuggestionPerson | null
  created_at: number
  /** 插入的字、删除的字的摘要（各最多 200 字） */
  inserted: string
  deleted: string
  /** 涉及的块编号 */
  blocks: string[]
}

export type SuggestAction = 'accept' | 'reject'

/** SSE page.suggestions */
export interface SuggestionsEvent {
  page_id: string
  ids: string[]
  action: SuggestAction
  by?: SuggestionPerson | null
}

/** 约定里写的是数组；也认 { suggestions: [...] } */
export async function listSuggestions(pageId: string): Promise<SuggestionSummary[]> {
  const r = await client.request<SuggestionSummary[] | { suggestions?: SuggestionSummary[] }>('GET', `/pages/${enc(pageId)}/suggestions`)
  const list = Array.isArray(r) ? r : (r?.suggestions ?? [])
  return list.filter((s) => s && typeof s.id === 'string')
}

/** 接受 / 拒绝一组（按编号整组处理）；结果通过同步回到文档 */
export const resolveSuggestion = (pageId: string, sid: string, action: SuggestAction) =>
  client.request<unknown>('POST', `/pages/${enc(pageId)}/suggestions/${enc(sid)}/${action}`)

/** 全部接受 / 全部拒绝（给了 author 只处理那个人的）；返回处理了哪些编号 */
export async function resolveAll(pageId: string, action: SuggestAction, author?: string): Promise<string[]> {
  const r = await client.request<{ ids?: string[] } | string[] | null>('POST', `/pages/${enc(pageId)}/suggestions/resolve`, author ? { action, author } : { action })
  return Array.isArray(r) ? r : (r?.ids ?? [])
}

// ---------- 导出 ----------

export const exportUrl = (pageId: string, format: ExportFormat) => `${API}/pages/${enc(pageId)}/export?format=${format}`

/** 导出（附件下载）：带上登录（嵌入时是 token），取回来再交给浏览器存 */
export async function downloadExport(pageId: string, format: ExportFormat, fallbackName: string) {
  const r = await fetch(exportUrl(pageId, format), {
    credentials: 'same-origin',
    headers: { ...authHeaders(), 'accept-language': lang() },
  })
  if (!r.ok) await fail(r)
  const blob = await r.blob()
  const name = dispositionName(r.headers.get('content-disposition')) ?? fallbackName
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.rel = 'noopener'
  a.style.display = 'none'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return name
}
