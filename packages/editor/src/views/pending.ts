// 占位块（agent 先占好、之后来写的一节）：作者名 + 要写什么，轻轻地动；放了超过 24 小时还在的显示成灰色“未完成”，不再动。
// 能编辑的人可以删掉它。直接用 DOM 写，和别的节点视图一样。
import type { NodeViewRenderer } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { isPendingStale, PENDING_STALE_MS, toMillis } from '../schema/suggest'
import { t } from '../strings'
import { blockAttrs, el } from './node-views'

// setTimeout 最多能等这么久（再长会立刻触发）
const MAX_DELAY = 2 ** 31 - 1

export const pendingView: NodeViewRenderer = (p) => {
  let node: PMNode = p.node
  const dom = el('div', 'oad-pending', { 'data-type': 'pending', contenteditable: 'false' })
  const dot = el('span', 'oad-pending-dot', { 'aria-hidden': 'true' })
  const body = el('div', 'oad-pending-body')
  const who = el('div', 'oad-pending-who')
  const intent = el('div', 'oad-pending-intent')
  body.append(who, intent)
  const del = el('button', 'oad-pending-del', { type: 'button' })
  del.textContent = '×'
  dom.append(dot, body, del)

  let timer = 0
  const render = () => {
    const a = node.attrs
    const stale = isPendingStale(a.created_at)
    dom.classList.toggle('oad-is-stale', stale)
    dom.dataset.stale = String(stale)
    const author = a.author && typeof a.author === 'object' ? (a.author as { name?: string; kind?: string }) : null
    const name = (author?.name ?? '').trim() || t('someone')
    who.textContent = (author?.kind === 'agent' ? '✦ ' : '') + name + ' · ' + (stale ? t('pendingStale') : t('pendingLabel'))
    intent.textContent = (a.intent ?? '').trim() || t('pendingNoIntent')
    del.title = t('pendingRemove')
    del.setAttribute('aria-label', t('pendingRemove'))
    del.hidden = !p.editor.isEditable
    blockAttrs(dom, node)
    // 还没过期：到点了重画一次（变灰、停下）
    clearTimeout(timer)
    const at = toMillis(a.created_at)
    if (!stale && at !== null) timer = window.setTimeout(render, Math.min(MAX_DELAY, at + PENDING_STALE_MS - Date.now() + 50))
  }
  render()

  del.addEventListener('mousedown', (e) => e.preventDefault())
  del.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    const pos = typeof p.getPos === 'function' ? p.getPos() : undefined
    if (typeof pos !== 'number' || !p.editor.isEditable) return
    const { view } = p.editor
    const cur = view.state.doc.nodeAt(pos)
    if (cur?.type.name !== 'pending') return
    view.dispatch(view.state.tr.delete(pos, pos + cur.nodeSize).scrollIntoView())
    view.focus()
  })

  // 能不能编辑变了（只读 ↔ 可写，setEditable 会发 update）：删除按钮跟着出现 / 隐藏
  const onUpdate = () => {
    if (del.hidden === p.editor.isEditable) del.hidden = !p.editor.isEditable
  }
  p.editor.on('update', onUpdate)

  return {
    dom,
    update(n) {
      if (n.type !== node.type) return false
      node = n
      render()
      return true
    },
    stopEvent: (e) => del.contains(e.target as Node),
    ignoreMutation: () => true,
    destroy() {
      clearTimeout(timer)
      p.editor.off('update', onUpdate)
    },
  }
}
