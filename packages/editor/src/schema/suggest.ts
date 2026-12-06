// 修订建议和占位块（docs/m3-contract.md §8.1、§9）。名字一个字母都不能差：服务器（oad-doc、oad-markdown）往 Y 文档里写的就是这些，
// y-prosemirror 碰到 schema 里没有的标记或节点会把那段内容删掉。
// - 行内：标记 suggestInsert / suggestDelete，属性 { id, author, created_at }。在 Y 文档里是 XmlText 的格式属性：键是标记名，值是属性对象。
// - 整块：所有块都可以带属性 suggestion: { id, kind: 'insert' | 'delete', author, created_at }（XmlElement 的属性，值是对象）。
// - 占位块 pending：原子块，属性 intent、author、created_at（外加块编号 id）。
// author 是 { id, name, kind: 'user' | 'agent' }，created_at 是毫秒时间戳。
// 这些只从文档来（服务器写的），不从粘贴的 HTML 里认：人贴进来的文字不会变成建议，也借不了别人的名字。
import { Extension, Mark, Node, mergeAttributes } from '@tiptap/core'
import { pendingView } from '../views/pending'
import { BLOCK_TYPES } from './ids'

export interface SuggestionAuthor {
  id: string
  name: string
  kind: 'user' | 'agent' | string
}

export type SuggestKind = 'insert' | 'delete'

/** 行内建议标记的属性 */
export interface SuggestMarkAttrs {
  id: string | null
  author: SuggestionAuthor | null
  created_at: number | null
}

/** 整块建议（块的 suggestion 属性） */
export interface BlockSuggestion {
  id: string
  kind: SuggestKind
  author: SuggestionAuthor | null
  created_at: number | null
}

export const SUGGEST_INSERT = 'suggestInsert'
export const SUGGEST_DELETE = 'suggestDelete'
export const SUGGEST_MARKS = [SUGGEST_INSERT, SUGGEST_DELETE] as const

const markAttrs = {
  id: { default: null },
  author: { default: null },
  created_at: { default: null },
}

// 不认 HTML：复制出去再贴回来就是普通文字（见文件开头）。inclusive: false：在建议的边上接着打字，新字不带标记；
// 打在建议文字中间时 ProseMirror 还是会沿用，那种情况由 extensions/suggestions.ts 的插件去掉。
export const SuggestInsert = Mark.create({
  name: SUGGEST_INSERT,
  inclusive: false,
  addAttributes() {
    return markAttrs
  },
  parseHTML() {
    return []
  },
  renderHTML({ mark }) {
    return ['ins', { class: 'oad-suggest-ins', 'data-suggestion': mark.attrs.id ?? '' }, 0]
  },
})

export const SuggestDelete = Mark.create({
  name: SUGGEST_DELETE,
  inclusive: false,
  addAttributes() {
    return markAttrs
  },
  parseHTML() {
    return []
  },
  renderHTML({ mark }) {
    return ['del', { class: 'oad-suggest-del', 'data-suggestion': mark.attrs.id ?? '' }, 0]
  },
})

/** 所有块都能带的 suggestion 属性。画法（左边的竖线）用 decoration，见 extensions/suggestions.ts，节点视图也一样能画上 */
export const SuggestionAttr = Extension.create({
  name: 'oadSuggestionAttr',
  addGlobalAttributes() {
    return [
      {
        types: [...BLOCK_TYPES],
        attributes: {
          suggestion: {
            default: null,
            // 在建议的块里回车，新的那一块是人写的，不带建议
            keepOnSplit: false,
            rendered: false,
            parseHTML: () => null,
          },
        },
      },
    ]
  },
})

/** 占位块超过这么久还在就算“未完成”（灰色，不再动） */
export const PENDING_STALE_MS = 24 * 3600_000

/** 时间戳统一成毫秒（万一给的是秒） */
export function toMillis(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n) || n <= 0) return null
  return n < 1e12 ? n * 1000 : n
}

/** 占位块是不是已经放了超过 24 小时；没有时间的不算 */
export function isPendingStale(createdAt: unknown, now = Date.now()): boolean {
  const t = toMillis(createdAt)
  return t !== null && now - t > PENDING_STALE_MS
}

export const Pending = Node.create({
  name: 'pending',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      intent: { default: '' },
      author: { default: null },
      created_at: { default: null },
    }
  },
  parseHTML() {
    return []
  },
  renderHTML({ node, HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'pending', class: 'oad-pending' }), node.attrs.intent || '']
  },
  addNodeView() {
    return pendingView
  },
})
