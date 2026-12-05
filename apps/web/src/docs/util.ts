// 文档 M3 用的纯函数：导出的文件名、导入的文件类型和报错、建议通知的文字。不碰 DOM 和接口，单元测试在 test/docs.test.ts。
import { t } from '../strings'

export type ExportFormat = 'md' | 'docx' | 'html'

/** Content-Disposition 里的文件名：先看 filename*（RFC 5987，非 ASCII 的标题），再看 filename */
export function dispositionName(h: string | null | undefined): string | null {
  if (!h) return null
  const star = /filename\*\s*=\s*([^;]+)/i.exec(h)
  if (star) {
    let v = star[1].trim().replace(/^"(.*)"$/, '$1')
    const m = /^([\w-]+)'[^']*'(.*)$/.exec(v)
    if (m) v = m[2]
    try {
      const s = decodeURIComponent(v)
      if (s) return s
    } catch {
      /* 编码坏了：用 filename */
    }
  }
  const plain = /filename\s*=\s*("((?:[^"\\]|\\.)*)"|[^;]+)/i.exec(h)
  if (!plain) return null
  const s = (plain[2] !== undefined ? plain[2].replace(/\\(.)/g, '$1') : plain[1]).trim()
  return s || null
}

/** 服务器没给文件名时自己起：标题去掉文件名里不能有的字符；没有标题用“无标题” */
export function exportName(title: string, format: ExportFormat, untitled: string) {
  // eslint-disable-next-line no-control-regex
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || untitled
  return `${base}.${format}`
}

export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
export const MD_TYPE = 'text/markdown'
/** 最大 20 MB（服务器超了回 413） */
export const IMPORT_MAX = 20 * 1024 * 1024

/** 能导入的文件：Markdown（.md、.markdown、.txt）或 Word（.docx）；先按扩展名，其次按类型 */
export function importDocType(file: { name?: string; type?: string }): typeof MD_TYPE | typeof DOCX_TYPE | null {
  const name = (file.name ?? '').toLowerCase()
  const type = (file.type ?? '').toLowerCase()
  if (name.endsWith('.docx') || type === DOCX_TYPE) return DOCX_TYPE
  if (/\.(md|markdown|mdown|mkd|txt)$/.test(name) || /^text\/(markdown|x-markdown|plain)/.test(type)) return MD_TYPE
  return null
}

/** 文件不对、太大时在本地就抛的错（message 是给人看的） */
export class ImportError extends Error {}

/** 导入失败 → 给人看的话：413 太大、400 读不出来（error.code 是 too_large / invalid_document） */
export function importErrorText(e: unknown): string {
  if (e instanceof ImportError) return e.message
  const x = e && typeof e === 'object' ? (e as { status?: unknown; code?: unknown; message?: unknown }) : null
  const msg = typeof x?.message === 'string' ? x.message : String(e)
  if (x?.status === 413 || x?.code === 'too_large') return t('importTooLarge')
  if (x?.status === 400 || x?.code === 'invalid_document') return t('importInvalid', { msg })
  return t('importFailed', { msg })
}

/** 建议被处理了的通知（docs/m3-contract.md §8.4，data 是 { page_id, ids, action, by }）：“X ” 后面那句 */
export function suggestionLabel(n: { ids?: unknown; action?: unknown }, title: string) {
  const count = Array.isArray(n.ids) ? n.ids.length : 0
  const page = title || t('untitled')
  const reject = n.action === 'reject'
  if (count === 1) return t(reject ? 'notifSuggestionRejectOne' : 'notifSuggestionAcceptOne', { page })
  return t(reject ? 'notifSuggestionReject' : 'notifSuggestionAccept', { page, n: count || '' })
}
