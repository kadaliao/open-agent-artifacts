// 粘贴、拖放进来的本站文件（图片、文件卡片、链接到 /api/v1/files/<id>）：复制一份归到这一页。
// 服务器按文件的归属节点判断谁能读（docs/m5-contract.md §9 安全修复）。从受限页面复制来的图片，地址还是指向原来那一页的文件，
// 这一页的读者看不到；粘贴时调宿主给的 copyFile（POST /api/v1/files/{id}/copy），拿到新文件再把地址换掉。
// 先按原地址插入，异步换：换的时候按块编号找到同一个块（用户可能已经接着编辑了），只换还是原地址的。
// 复制失败（读不了原文件 404、写不了这一页 403、断网）就保持原地址，不打断粘贴。
import { Extension, combineTransactionSteps, getChangedRanges, type Editor } from '@tiptap/core'
import type { Mark, Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { knownImages } from '../views/image'
import { media } from './media'

const key = new PluginKey('oadFileCopy')
const FILE_RE = /^\/api\/v1\/files\/([A-Za-z0-9]{12})(?![A-Za-z0-9])/

/** 本站上传文件的编号：相对地址 /api/v1/files/<id>…，或者同域的绝对地址。别的不算 */
export function serverFileId(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null
  let path = url
  if (!url.startsWith('/')) {
    try {
      const u = new URL(url)
      if (typeof location === 'undefined' || u.origin !== location.origin) return null
      path = u.pathname
    } catch {
      return null
    }
  } else if (url.startsWith('//')) return null
  return FILE_RE.exec(path)?.[1] ?? null
}

const ATTRS = ['src', 'url', 'href'] as const

interface Found {
  block: string
  id: string
}

// 节点（和它里面的链接）用到的本站文件
function filesIn(node: PMNode, out: Set<string>) {
  for (const a of ATTRS) {
    const id = serverFileId(node.attrs[a])
    if (id) out.add(id)
  }
  for (const m of node.marks) {
    const id = serverFileId(m.attrs.href)
    if (id) out.add(id)
  }
}

function replaceId(url: string, from: string, to: string) {
  return url.replace(`/api/v1/files/${from}`, `/api/v1/files/${to}`)
}

// 这一块里还指向 from 的地址换成 to（节点属性、链接）
function swap(editor: Editor, block: string, from: string, to: string, onSwap: (url: string) => void) {
  const { state, view } = editor
  let hit = null as { at: number; node: PMNode } | null
  state.doc.descendants((n, pos) => {
    if (hit) return false
    if (n.isBlock && n.attrs.id === block) {
      hit = { at: pos, node: n }
      return false
    }
    return true
  })
  if (!hit) return
  const { at, node: blockNode } = hit
  const tr = state.tr
  const visit = (n: PMNode, pos: number) => {
    for (const a of ATTRS) {
      const v = n.attrs[a]
      if (serverFileId(v) === from) {
        const nu = replaceId(v as string, from, to)
        tr.setNodeAttribute(pos, a, nu)
        onSwap(nu)
      }
    }
    if (n.isText) {
      for (const m of n.marks) {
        if (serverFileId(m.attrs.href) === from) {
          const mk = m.type.create({ ...m.attrs, href: replaceId(m.attrs.href, from, to) }) as Mark
          tr.removeMark(pos, pos + n.nodeSize, m).addMark(pos, pos + n.nodeSize, mk)
        }
      }
    }
  }
  visit(blockNode, at)
  blockNode.descendants((n, p) => {
    visit(n, at + 1 + p)
  })
  if (!tr.docChanged) return
  tr.setMeta('addToHistory', false)
  view.dispatch(tr)
}

function copyAll(editor: Editor, found: Found[]) {
  const svc = media(editor)
  const copy = svc.copyFile
  if (!copy) return
  const byId = new Map<string, string[]>()
  for (const f of found) byId.set(f.id, [...(byId.get(f.id) ?? []), f.block])
  for (const [id, blocks] of byId) {
    copy(id).then(
      (r) => {
        const to = r.id ?? serverFileId(r.url)
        if (!to || to === id || editor.isDestroyed) return
        for (const b of blocks)
          swap(editor, b, id, to, (url) => {
            if (r.mime?.startsWith('image/')) knownImages.set(url, { width: r.width, height: r.height, blurhash: r.blurhash })
            else svc.remember(url, { kind: 'file', provider: 'generic', url, name: r.name, mime: r.mime, size: r.size, duration_ms: r.duration_ms, width: r.width, height: r.height })
          })
      },
      () => {
        /* 读不了、写不了：保持原地址 */
      },
    )
  }
}

const pasted = (tr: Transaction) => {
  const e = tr.getMeta('uiEvent')
  return e === 'paste' || e === 'drop'
}

/** 粘贴、拖放进来的本站文件复制到这一页（宿主给了 MediaServices.copyFile 才做） */
export const FileCopy = Extension.create({
  name: 'oadFileCopy',
  // 排在块编号插件后面：看到的是分配好编号的块
  priority: 10,
  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      new Plugin({
        key,
        appendTransaction(trs, oldState, newState) {
          if (!trs.some(pasted) || !media(editor).copyFile) return null
          const doc = newState.doc
          const found: Found[] = []
          const seen = new Set<string>()
          for (const { newRange } of getChangedRanges(combineTransactionSteps(oldState.doc, [...trs]))) {
            const from = Math.max(0, Math.min(newRange.from, doc.content.size))
            const to = Math.max(from, Math.min(newRange.to, doc.content.size))
            let block: string | null = null
            doc.nodesBetween(from, to, (n) => {
              if (n.isBlock && typeof n.attrs.id === 'string' && n.attrs.id) block = n.attrs.id
              if (!block) return true
              const ids = new Set<string>()
              filesIn(n, ids)
              for (const id of ids) {
                const k = block + ' ' + id
                if (!seen.has(k)) {
                  seen.add(k)
                  found.push({ block, id })
                }
              }
              return true
            })
          }
          // 这次改动处理完以后再发请求
          if (found.length) queueMicrotask(() => copyAll(editor, found))
          return null
        },
      }),
    ]
  },
})

/** 用 @open-agent-artifacts/client 复制文件到 pageId：给 OadEditor 的 media.copyFile 用 */
export function clientFileCopier(client: { copyFile: (id: string, pageId: string) => Promise<unknown> }, pageId: string) {
  return (id: string) => client.copyFile(id, pageId) as Promise<import('../media/types').Uploaded>
}
