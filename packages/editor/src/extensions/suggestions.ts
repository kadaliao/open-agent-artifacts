// 修订建议的显示和交互（docs/m3-contract.md §8.5）：
// - 整块的建议：块上带 suggestion 属性，用节点 decoration 加 class（左边一条绿 / 红竖线），节点视图（图片、代码块……）也一样画得上；
// - 点到建议（行内的 <ins>/<del>，或带建议的块）：告诉宿主是哪一组、点在哪，宿主弹“接受 / 拒绝”的小浮层；
// - 人在建议文字里打字：打出来的字不带建议标记（标记设了 inclusive: false，只管得了边上；打在中间时这里去掉）；
// - 文档里的建议编号变了（agent 提了新的、别人处理了）告诉宿主，宿主去刷新顶上的“N 处建议”。
import { Extension } from '@tiptap/core'
import type { MarkType, Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { ReplaceStep } from '@tiptap/pm/transform'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { SUGGEST_DELETE, SUGGEST_INSERT, toMillis, type SuggestionAuthor, type SuggestKind } from '../schema/suggest'
import { isChangeOrigin } from './collaboration'

/** 文档里的一组建议（一次 edit_page 的改动） */
export interface SuggestionInfo {
  id: string
  author: SuggestionAuthor | null
  created_at: number | null
  /** 插入的字（含整块插入的块里的字），不连着的几段用 “ … ” 隔开，最多 200 字 */
  inserted: string
  /** 删除的字（同上） */
  deleted: string
  /** 涉及的块编号 */
  blocks: string[]
  /** 在文档里第一次出现的位置 */
  pos: number
}

export interface OpenSuggestion {
  id: string
  /** 点到的那一段文字（或那一块）的位置，浮层放在它下面 */
  rect: DOMRect
}

export interface SuggestionsOptions {
  onOpen: (s: OpenSuggestion) => void
  /** 文档里出现的建议编号（按出现顺序）变了 */
  onChange: (ids: string[]) => void
}

export const suggestionsKey = new PluginKey<DecorationSet>('oadSuggestions')
const stripKey = new PluginKey('oadSuggestStrip')

const MAX_TEXT = 200

const blockSuggestion = (n: PMNode): { id: string; kind: SuggestKind; author: unknown; created_at: unknown } | null => {
  const s = n.attrs.suggestion
  return s && typeof s === 'object' && typeof s.id === 'string' && s.id ? s : null
}

const authorOf = (a: unknown): SuggestionAuthor | null =>
  a && typeof a === 'object' && typeof (a as SuggestionAuthor).name === 'string' ? (a as SuggestionAuthor) : null

/** 不连着的几段插入（或删除）之间的分隔，和服务器的建议列表（inserted / deleted）一样 */
const SUGGESTION_GAP = ' … '

/** 一组建议里插入或删除的字：连着的拼成一段，不连着的另起一段 */
interface Parts {
  segs: string[]
  /** 上一段文字结束的位置：下一段从这里开始才算连着 */
  end: number
}

/** 文档里所有的建议，按第一次出现的顺序 */
export function collectSuggestions(doc: PMNode): SuggestionInfo[] {
  const map = new Map<string, SuggestionInfo & { ins: Parts; del: Parts }>()
  const group = (id: string, pos: number, author: unknown, at: unknown) => {
    let g = map.get(id)
    if (!g) map.set(id, (g = { id, author: authorOf(author), created_at: toMillis(at), inserted: '', deleted: '', blocks: [], pos, ins: { segs: [], end: -1 }, del: { segs: [], end: -1 } }))
    if (!g.author) g.author = authorOf(author)
    if (g.created_at === null) g.created_at = toMillis(at)
    return g
  }
  const addBlock = (g: { blocks: string[] }, id: unknown) => {
    if (typeof id === 'string' && id && !g.blocks.includes(id)) g.blocks.push(id)
  }
  doc.descendants((node, pos, parent) => {
    const bs = node.isBlock ? blockSuggestion(node) : null
    if (bs) {
      const g = group(bs.id, pos, bs.author, bs.created_at)
      addBlock(g, node.attrs.id)
      const text = node.textContent || (node.type.name === 'pending' ? String(node.attrs.intent ?? '') : '')
      // 整块的建议自成一段
      const p = bs.kind === 'delete' ? g.del : g.ins
      if (text) p.segs.push(text)
      p.end = -1
    }
    if (node.isText) {
      for (const m of node.marks) {
        if (m.type.name !== SUGGEST_INSERT && m.type.name !== SUGGEST_DELETE) continue
        const id = m.attrs.id
        if (typeof id !== 'string' || !id) continue
        const g = group(id, pos, m.attrs.author, m.attrs.created_at)
        addBlock(g, parent?.attrs.id)
        // 紧挨着上一段（只是格式不同，如一半加粗）就接上，中间隔着别的字就另起一段
        const p = m.type.name === SUGGEST_DELETE ? g.del : g.ins
        const text = node.text ?? ''
        if (p.end === pos && p.segs.length) p.segs[p.segs.length - 1] += text
        else p.segs.push(text)
        p.end = pos + node.nodeSize
      }
    }
    return true
  })
  const cut = (p: Parts) => {
    const s = p.segs
      .map((x) => x.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(SUGGESTION_GAP)
    return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s
  }
  return [...map.values()]
    .sort((a, b) => a.pos - b.pos)
    .map(({ ins, del, ...g }) => ({ ...g, inserted: cut(ins), deleted: cut(del) }))
}

/** 文档里某一组建议；没有了返回 null */
export function suggestionInfo(doc: PMNode, id: string): SuggestionInfo | null {
  return collectSuggestions(doc).find((s) => s.id === id) ?? null
}

/** 文档里出现的建议编号（按顺序，不重复）；比 collectSuggestions 省事，只看编号 */
export function suggestionIds(doc: PMNode): string[] {
  const seen = new Set<string>()
  doc.descendants((node) => {
    const bs = node.isBlock ? blockSuggestion(node) : null
    if (bs) seen.add(bs.id)
    if (node.isText)
      for (const m of node.marks)
        if ((m.type.name === SUGGEST_INSERT || m.type.name === SUGGEST_DELETE) && typeof m.attrs.id === 'string' && m.attrs.id) seen.add(m.attrs.id)
    return true
  })
  return [...seen]
}

function blockDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    const s = blockSuggestion(node)
    if (s) {
      const kind = s.kind === 'delete' ? 'delete' : 'insert'
      decos.push(Decoration.node(pos, pos + node.nodeSize, { class: `oad-suggest-block oad-suggest-block-${kind}`, 'data-suggestion': s.id }))
    }
    // 块属性只在块上：文字段落里面不用再看
    return !node.isTextblock
  })
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

/** 本地打进来的字（输入、输入法、贴进来的一行字）的范围，换算到最后的文档里 */
function typedRanges(trs: readonly Transaction[]): [number, number][] {
  const out: [number, number][] = []
  trs.forEach((tr, ti) => {
    if (!tr.docChanged || isChangeOrigin(tr) || tr.getMeta(stripKey) || tr.getMeta('uiEvent') === 'drop') return
    tr.steps.forEach((step, i) => {
      if (!(step instanceof ReplaceStep)) return
      const slice = step.slice
      if (!slice.size || slice.openStart || slice.openEnd) return
      let inline = true
      slice.content.forEach((n) => {
        if (!n.isInline) inline = false
      })
      if (!inline) return
      const rest = tr.mapping.slice(i + 1)
      let from = rest.map(step.from, 1)
      let to = rest.map(step.from + slice.size, -1)
      for (const later of trs.slice(ti + 1)) {
        from = later.mapping.map(from, 1)
        to = later.mapping.map(to, -1)
      }
      if (to > from) out.push([from, to])
    })
  })
  return out
}

function stripMarks(state: EditorState, ranges: [number, number][]): Transaction | null {
  const types = [state.schema.marks[SUGGEST_INSERT], state.schema.marks[SUGGEST_DELETE]].filter(Boolean) as MarkType[]
  if (!types.length || !ranges.length) return null
  const tr = state.tr
  const size = state.doc.content.size
  for (const [a, b] of ranges) {
    const from = Math.max(0, Math.min(a, size))
    const to = Math.max(from, Math.min(b, size))
    if (to <= from) continue
    for (const type of types) if (state.doc.rangeHasMark(from, to, type)) tr.removeMark(from, to, type)
  }
  if (!tr.docChanged) return null
  tr.setMeta(stripKey, true)
  return tr
}

export const Suggestions = Extension.create<SuggestionsOptions>({
  name: 'oadSuggestions',
  addOptions() {
    return { onOpen: () => {}, onChange: () => {} }
  },
  addProseMirrorPlugins() {
    const opts = this.options
    const editor = this.editor
    // 输入法组字时去标记会打断组字：先记着，组字结束后再去
    let deferred: [number, number][] = []
    const flush = (view: EditorView) => {
      if (view.isDestroyed || view.composing || !deferred.length) return
      const tr = stripMarks(view.state, deferred)
      deferred = []
      if (tr) view.dispatch(tr)
    }
    return [
      new Plugin<DecorationSet>({
        key: suggestionsKey,
        state: {
          init: (_, state) => blockDecorations(state.doc),
          apply: (tr, prev, _old, state) => (tr.docChanged ? blockDecorations(state.doc) : prev),
        },
        appendTransaction(trs, _old, state) {
          if (deferred.length) {
            for (const tr of trs) deferred = deferred.map(([a, b]) => [tr.mapping.map(a, 1), tr.mapping.map(b, -1)] as [number, number]).filter(([a, b]) => b > a)
          }
          const ranges = typedRanges(trs)
          if (!ranges.length) return null
          if (editor?.view?.composing) {
            deferred.push(...ranges)
            return null
          }
          return stripMarks(state, ranges)
        },
        props: {
          decorations: (state) => suggestionsKey.getState(state),
          handleDOMEvents: {
            compositionend(view) {
              setTimeout(() => flush(view), 0)
              return false
            },
            click(view, e) {
              const target = e.target as Element | null
              const el = target?.closest?.('[data-suggestion]') as HTMLElement | null
              if (!el || !view.dom.contains(el)) return false
              const id = el.getAttribute('data-suggestion')
              if (!id) return false
              // 一段建议折了几行：浮层放在点到的那一行下面
              const rects = Array.from(el.getClientRects())
              const hit = rects.find((r) => e.clientY >= r.top - 1 && e.clientY <= r.bottom + 1 && e.clientX >= r.left - 1 && e.clientX <= r.right + 1)
              opts.onOpen({ id, rect: hit ?? el.getBoundingClientRect() })
              return false
            },
          },
        },
        view(view) {
          let last: string | null = null
          let timer = 0
          const check = () => {
            if (view.isDestroyed) return
            const ids = suggestionIds(view.state.doc)
            const key = ids.join('\n')
            if (key === last) return
            last = key
            opts.onChange(ids)
          }
          check()
          return {
            update(v, prev) {
              if (prev.doc === v.state.doc) return
              clearTimeout(timer)
              timer = window.setTimeout(check, 120)
            },
            destroy() {
              clearTimeout(timer)
            },
          }
        },
      }),
    ]
  },
})
