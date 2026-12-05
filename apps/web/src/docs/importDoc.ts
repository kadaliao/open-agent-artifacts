// 侧栏“导入 Markdown / Word”：把文件交给服务器建成一个新文档，放进侧栏，打开它（docs/m3-contract.md §10）。
// 侧栏在主包里，这个文件要小：不引编辑器和界面。
import { API, authHeaders, type Page } from '../api'
import { navigate, pagePath } from '../lib'
import type { PageStore } from '../store'
import { t } from '../strings'
import { fail, lang } from './http'
import { IMPORT_MAX, ImportError, importDocType, MD_TYPE } from './util'

export { importErrorText } from './util'

/** POST /workspaces/{ws}/import：请求体是文件本身，带 Content-Type 和 filename；返回建出来的文档（同 create_page）。
 *  标题不给：服务器用文档里的第一个一级标题，没有就用文件名 */
export async function importDocument(ws: string, file: Blob & { name?: string }, type: string, q: { parent_id?: string | null; title?: string } = {}): Promise<Page> {
  const qs = new URLSearchParams()
  if (q.parent_id) qs.set('parent_id', q.parent_id)
  if (q.title) qs.set('title', q.title)
  if (file.name) qs.set('filename', file.name)
  const r = await fetch(`${API}/workspaces/${encodeURIComponent(ws)}/import${qs.toString() ? '?' + qs : ''}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { ...authHeaders(), 'content-type': type === MD_TYPE ? MD_TYPE + '; charset=utf-8' : type, accept: 'application/json', 'accept-language': lang() },
    body: file,
  })
  if (!r.ok) await fail(r)
  return (await r.json()) as Page
}

export async function importAndOpen(store: PageStore, file: File, parent: string | null = null) {
  const type = importDocType(file)
  if (!type) throw new ImportError(t('importBadType'))
  if (file.size > IMPORT_MAX) throw new ImportError(t('importTooLarge'))
  const page = await importDocument(store.ws, file, type, { parent_id: parent })
  // 服务器的 page.created 可能先到了（带着真的位置）：别用空位置盖掉
  const known = store.pages.get(page.id)
  store.upsert({ ...page, kind: page.kind ?? 'page', ...(known && !page.position ? { position: known.position } : {}) })
  navigate(pagePath(page.id))
  return page
}
