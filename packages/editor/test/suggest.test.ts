// 修订建议和占位块（docs/m3-contract.md §8.1、§8.5、§9）：
// - 照服务器会写的样子手写一份 Y 文档（标记是 XmlText 的格式属性，键是标记名、值是属性对象；块属性是 XmlElement 的属性，值是对象），
//   读进编辑器、编辑器再写回去，三样东西都不丢、形状不变；
// - 人在建议文字里打字，新打的字不带建议标记；
// - 占位块超过 24 小时算“未完成”。
// 顺带写出 fixtures/suggest.json 和 suggest.ydoc.bin（编辑器写的），服务器那边可以照着读。
import { Editor } from '@tiptap/core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { yXmlFragmentToProseMirrorRootNode } from 'y-prosemirror'
import * as Y from 'yjs'
import { OadCollaboration } from '../src/extensions/collaboration'
import { collectSuggestions, suggestionIds, Suggestions, type OpenSuggestion } from '../src/extensions/suggestions'
import { getOadSchema, isPendingStale, PENDING_STALE_MS, schemaExtensions, toMillis } from '../src/schema'

const here = dirname(fileURLToPath(import.meta.url))
const schema = getOadSchema()

const CLAUDE = { id: 'a1', name: 'Claude', kind: 'agent' }
const T = 1_764_900_000_000
const HOUR = 3600_000

const editors: Editor[] = []
afterEach(() => {
  editors.splice(0).forEach((e) => e.destroy())
  vi.useRealTimers()
})

function bind(ydoc: Y.Doc, o: { onOpen?: (s: OpenSuggestion) => void; editable?: boolean } = {}) {
  const element = document.createElement('div')
  document.body.append(element)
  const editor = new Editor({
    element,
    editable: o.editable ?? true,
    extensions: [
      ...schemaExtensions(),
      Suggestions.configure({ onOpen: o.onOpen ?? (() => {}) }),
      OadCollaboration.configure({ fragment: ydoc.getXmlFragment('default') }),
    ],
  })
  editors.push(editor)
  return editor
}

/** 服务器（yrs）会写成的样子：先挂进文档再填内容 */
function serverDoc(now = T) {
  const ydoc = new Y.Doc()
  const frag = ydoc.getXmlFragment('default')
  ydoc.transact(() => {
    const p1 = new Y.XmlElement('paragraph')
    const p2 = new Y.XmlElement('paragraph')
    const h = new Y.XmlElement('heading')
    const fresh = new Y.XmlElement('pending')
    const old = new Y.XmlElement('pending')
    frag.insert(0, [p1, p2, h, fresh, old])

    p1.setAttribute('id', 'blkS0001')
    const t1 = new Y.XmlText()
    p1.insert(0, [t1])
    t1.insert(0, '原来的')
    t1.insert(3, '新加的', { suggestInsert: { id: 's1', author: CLAUDE, created_at: T } })
    t1.insert(6, '旧的', { suggestDelete: { id: 's1', author: CLAUDE, created_at: T } })
    // 不给格式会沿用前面的（Yjs 的规矩）：给一个空的，前面的格式都不要
    t1.insert(8, '结尾', {})

    p2.setAttribute('id', 'blkS0002')
    p2.setAttribute('suggestion', { id: 's2', kind: 'insert', author: CLAUDE, created_at: T } as any)
    const t2 = new Y.XmlText()
    p2.insert(0, [t2])
    t2.insert(0, '整块插入的一段')

    h.setAttribute('id', 'blkS0003')
    h.setAttribute('level', 2 as any)
    h.setAttribute('suggestion', { id: 's2', kind: 'delete', author: CLAUDE, created_at: T } as any)
    const t3 = new Y.XmlText()
    h.insert(0, [t3])
    t3.insert(0, '要删的标题')

    fresh.setAttribute('id', 'blkS0004')
    fresh.setAttribute('intent', '写一下背景')
    fresh.setAttribute('author', CLAUDE as any)
    fresh.setAttribute('created_at', (now - HOUR) as any)

    old.setAttribute('id', 'blkS0005')
    old.setAttribute('intent', '结论')
    old.setAttribute('author', CLAUDE as any)
    old.setAttribute('created_at', (now - 25 * HOUR) as any)
  })
  return ydoc
}

/** 把 Y 文档原样读出来（和 schema.test.ts 的 readY 一样，只是不改 mark 的形状），看服务器读到的是什么 */
function rawY(parent: Y.XmlFragment | Y.XmlElement): any[] {
  return parent.toArray().map((c) =>
    c instanceof Y.XmlElement
      ? { el: c.nodeName, attrs: c.getAttributes(), children: rawY(c) }
      : { text: (c as Y.XmlText).toDelta() },
  )
}

const textNodes = (editor: Editor) => {
  const out: { text: string; marks: string[] }[] = []
  editor.state.doc.descendants((n) => {
    if (n.isText) out.push({ text: n.text!, marks: n.marks.map((m) => m.type.name) })
  })
  return out
}

describe('浮层里的摘要（collectSuggestions）', () => {
  it('同一组里不连着的几段插入 / 删除用 “ … ” 隔开；连着的（只是格式不同）接在一起', () => {
    const ins = { type: 'suggestInsert', attrs: { id: 's1', author: CLAUDE, created_at: T } }
    const del = { type: 'suggestDelete', attrs: { id: 's1', author: CLAUDE, created_at: T } }
    const bold = { type: 'bold' }
    const doc = schema.nodeFromJSON({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'blkA' },
          content: [
            { type: 'text', text: 'Goes live on ' },
            { type: 'text', text: 'Monday', marks: [bold, del] },
            { type: 'text', text: 'Tuesday', marks: [bold, ins] },
            { type: 'text', text: ', December ', marks: [bold] },
            { type: 'text', text: '14', marks: [bold, del] },
            { type: 'text', text: '15', marks: [bold, ins] },
            { type: 'text', text: ', after the freeze', marks: [ins] },
            { type: 'text', text: '.' },
          ],
        },
        { type: 'paragraph', attrs: { id: 'blkB', suggestion: { id: 's1', kind: 'insert', author: CLAUDE, created_at: T } }, content: [{ type: 'text', text: 'Tell existing customers' }] },
      ],
    })
    expect(collectSuggestions(doc)).toEqual([
      {
        id: 's1',
        author: CLAUDE,
        created_at: T,
        inserted: 'Tuesday … 15, after the freeze … Tell existing customers',
        deleted: 'Monday … 14',
        blocks: ['blkA', 'blkB'],
        pos: expect.any(Number),
      },
    ])
  })
})

describe('Y 文档往返', () => {
  it('服务器写的建议标记、整块建议、占位块读进编辑器都在，属性是对象', () => {
    const ydoc = serverDoc()
    const editor = bind(ydoc)
    const json = editor.getJSON()
    const p1 = json.content![0]
    expect(p1.content).toEqual([
      { type: 'text', text: '原来的' },
      { type: 'text', text: '新加的', marks: [{ type: 'suggestInsert', attrs: { id: 's1', author: CLAUDE, created_at: T } }] },
      { type: 'text', text: '旧的', marks: [{ type: 'suggestDelete', attrs: { id: 's1', author: CLAUDE, created_at: T } }] },
      { type: 'text', text: '结尾' },
    ])
    expect(json.content![1].attrs).toEqual({ id: 'blkS0002', suggestion: { id: 's2', kind: 'insert', author: CLAUDE, created_at: T } })
    expect(json.content![2].attrs).toEqual({ id: 'blkS0003', level: 2, suggestion: { id: 's2', kind: 'delete', author: CLAUDE, created_at: T } })
    expect(json.content![3]).toEqual({ type: 'pending', attrs: { id: 'blkS0004', intent: '写一下背景', author: CLAUDE, created_at: T - HOUR, suggestion: null } })
    // y-prosemirror 认不出的东西会删掉：一个字都没少
    expect(editor.state.doc.textContent).toBe('原来的新加的旧的结尾整块插入的一段要删的标题')
    expect(ydoc.getXmlFragment('default').length).toBe(5)

    expect(collectSuggestions(editor.state.doc)).toEqual([
      { id: 's1', author: CLAUDE, created_at: T, inserted: '新加的', deleted: '旧的', blocks: ['blkS0001'], pos: expect.any(Number) },
      { id: 's2', author: CLAUDE, created_at: T, inserted: '整块插入的一段', deleted: '要删的标题', blocks: ['blkS0002', 'blkS0003'], pos: expect.any(Number) },
    ])
    expect(suggestionIds(editor.state.doc)).toEqual(['s1', 's2'])
  })

  it('编辑器改了别处以后写回 Y 文档，建议和占位块的形状不变', () => {
    const ydoc = serverDoc()
    const before = JSON.stringify(rawY(ydoc.getXmlFragment('default')).slice(0, 5))
    const editor = bind(ydoc)
    // 在最后加一段（本地改动，y-prosemirror 会把整份文档和 Y 对一遍）
    editor.commands.insertContentAt(editor.state.doc.content.size, { type: 'paragraph', content: [{ type: 'text', text: '人加的' }] })
    const after = rawY(ydoc.getXmlFragment('default'))
    expect(after).toHaveLength(6)
    expect(JSON.stringify(after.slice(0, 5))).toBe(before)
  })

  it('编辑器写进 Y 文档的形状：标记 = 格式属性 { 标记名: 属性对象 }，块属性 = 对象；编码成更新再解出来也一样', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'blkF0001' },
          content: [
            { type: 'text', text: '前 ' },
            { type: 'text', text: '加', marks: [{ type: 'suggestInsert', attrs: { id: 's7', author: CLAUDE, created_at: T } }] },
            { type: 'text', text: '粗删', marks: [{ type: 'suggestDelete', attrs: { id: 's7', author: CLAUDE, created_at: T } }, { type: 'bold' }] },
          ],
        },
        { type: 'paragraph', attrs: { id: 'blkF0002', suggestion: { id: 's8', kind: 'delete', author: CLAUDE, created_at: T } }, content: [{ type: 'text', text: '整段删' }] },
        { type: 'pending', attrs: { id: 'blkF0003', intent: '待写的一节', author: CLAUDE, created_at: T } },
      ],
    }
    const ydoc = new Y.Doc()
    ydoc.clientID = 1
    ydoc.getText('title').insert(0, '修订建议 Suggestions')
    const editor = bind(ydoc)
    editor.commands.setContent(doc)
    editor.destroy()

    const read = (d: Y.Doc) => rawY(d.getXmlFragment('default'))
    const want = [
      {
        el: 'paragraph',
        attrs: { id: 'blkF0001' },
        children: [
          {
            text: [
              { insert: '前 ' },
              { insert: '加', attributes: { suggestInsert: { id: 's7', author: CLAUDE, created_at: T } } },
              { insert: '粗删', attributes: { suggestDelete: { id: 's7', author: CLAUDE, created_at: T }, bold: {} } },
            ],
          },
        ],
      },
      { el: 'paragraph', attrs: { id: 'blkF0002', suggestion: { id: 's8', kind: 'delete', author: CLAUDE, created_at: T } }, children: [{ text: [{ insert: '整段删' }] }] },
      // 原子块：y-prosemirror 也给它放一个空的 XmlText
      { el: 'pending', attrs: { id: 'blkF0003', intent: '待写的一节', author: CLAUDE, created_at: T }, children: [] },
    ]
    expect(read(ydoc)).toEqual(want)
    // 存成二进制再读：对象原样回来（不是字符串）
    const bin = Y.encodeStateAsUpdate(ydoc)
    const again = new Y.Doc()
    Y.applyUpdate(again, bin)
    expect(read(again)).toEqual(want)
    const back = yXmlFragmentToProseMirrorRootNode(again.getXmlFragment('default'), schema).toJSON()
    expect(back.content[0].content[2].marks).toEqual([
      { type: 'suggestDelete', attrs: { id: 's7', author: CLAUDE, created_at: T } },
      { type: 'bold' },
    ])
    expect(back.content[1].attrs.suggestion).toEqual({ id: 's8', kind: 'delete', author: CLAUDE, created_at: T })

    const dir = join(here, 'fixtures')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'suggest.json'), JSON.stringify(doc, null, 2) + '\n')
    writeFileSync(join(dir, 'suggest.ydoc.bin'), bin)
  })
})

describe('打字不继承建议标记', () => {
  /** 某段文字在文档里的位置 */
  const posOf = (editor: Editor, s: string) => {
    let at = -1
    editor.state.doc.descendants((n, pos) => {
      if (at < 0 && n.isText && n.text!.includes(s)) at = pos + n.text!.indexOf(s)
    })
    return at
  }
  const type = (editor: Editor, pos: number, text: string) => editor.view.dispatch(editor.state.tr.insertText(text, pos))

  it('打在插入建议的中间、删除建议的中间、建议的边上：新字都不带标记', () => {
    const ydoc = serverDoc()
    const e = bind(ydoc)
    type(e, posOf(e, '加的'), 'A') // 新|加的 中间
    type(e, posOf(e, '旧') + 1, 'B') // 旧|的 中间
    type(e, posOf(e, '结尾'), 'C') // 删除建议的末尾边上
    type(e, posOf(e, '新'), 'D') // 插入建议的开头边上
    expect(textNodes(e).slice(0, 9)).toEqual([
      { text: '原来的D', marks: [] },
      { text: '新', marks: ['suggestInsert'] },
      { text: 'A', marks: [] },
      { text: '加的', marks: ['suggestInsert'] },
      { text: '旧', marks: ['suggestDelete'] },
      { text: 'B', marks: [] },
      { text: '的', marks: ['suggestDelete'] },
      { text: 'C结尾', marks: [] },
      { text: '整块插入的一段', marks: [] },
    ])
    // Y 文档里也是：新字没有建议的格式属性，原来的建议原样
    const delta = (ydoc.getXmlFragment('default').get(0) as Y.XmlElement).get(0) as Y.XmlText
    expect(delta.toDelta()).toEqual([
      { insert: '原来的D' },
      { insert: '新', attributes: { suggestInsert: { id: 's1', author: CLAUDE, created_at: T } } },
      { insert: 'A' },
      { insert: '加的', attributes: { suggestInsert: { id: 's1', author: CLAUDE, created_at: T } } },
      { insert: '旧', attributes: { suggestDelete: { id: 's1', author: CLAUDE, created_at: T } } },
      { insert: 'B' },
      { insert: '的', attributes: { suggestDelete: { id: 's1', author: CLAUDE, created_at: T } } },
      { insert: 'C结尾' },
    ])
  })

  it('替换一段建议文字（选中后打字）：新字也不带', () => {
    const e = bind(serverDoc())
    const from = posOf(e, '新加的')
    e.view.dispatch(e.state.tr.insertText('改', from, from + 2))
    expect(textNodes(e).slice(0, 2)).toEqual([
      { text: '原来的改', marks: [] },
      { text: '的', marks: ['suggestInsert'] },
    ])
  })

  it('同步过来的（服务器写的）建议标记照样保留', () => {
    const ydoc = serverDoc()
    const e = bind(ydoc)
    const t = (ydoc.getXmlFragment('default').get(0) as Y.XmlElement).get(0) as Y.XmlText
    t.insert(t.length, '又一处', { suggestInsert: { id: 's3', author: CLAUDE, created_at: T + 1 } })
    expect(textNodes(e).find((x) => x.text === '又一处')).toEqual({ text: '又一处', marks: ['suggestInsert'] })
    expect(suggestionIds(e.state.doc)).toEqual(['s1', 's3', 's2'])
  })

  it('在整块建议的末尾回车：新的一块不带建议；从中间拆开：两半都还是那条建议', () => {
    const e = bind(serverDoc())
    e.commands.setTextSelection(posOf(e, '的一段') + 3)
    e.commands.splitBlock()
    let blocks = e.getJSON().content!.slice(1, 3)
    expect(blocks[0].attrs?.suggestion?.id).toBe('s2')
    expect(blocks[1].attrs?.suggestion ?? null).toBeNull()
    expect(blocks[1].content ?? []).toEqual([])

    e.commands.setTextSelection(posOf(e, '的一段'))
    e.commands.splitBlock()
    blocks = e.getJSON().content!.slice(1, 3)
    expect(blocks.map((b) => (b.content![0] as { text?: string }).text)).toEqual(['整块插入', '的一段'])
    expect(blocks.map((b) => b.attrs?.suggestion?.id)).toEqual(['s2', 's2'])
  })

  it('贴进来的 HTML 里的 <ins>/<del>、占位块不会变成建议', () => {
    const e = bind(new Y.Doc())
    e.commands.setContent('<p>x</p>')
    e.commands.setTextSelection(2)
    // jsdom 没有 ClipboardEvent，给一个普通事件
    e.view.pasteHTML('<p><ins class="oad-suggest-ins" data-suggestion="s9">贴的</ins><del class="oad-suggest-del" data-suggestion="s9">也是</del></p><div data-type="pending" class="oad-pending">伪造</div>', new Event('paste') as ClipboardEvent)
    expect(suggestionIds(e.state.doc)).toEqual([])
    let pending = 0
    e.state.doc.descendants((n) => void (n.type.name === 'pending' && pending++))
    expect(pending).toBe(0)
    expect(e.state.doc.textContent).toContain('贴的也是')
  })
})

describe('显示', () => {
  it('行内建议画成 <ins>/<del>，整块建议的块带 class；点了告诉宿主是哪一组', () => {
    const opened: string[] = []
    const e = bind(serverDoc(), { onOpen: (s) => opened.push(s.id) })
    const dom = e.view.dom
    expect(dom.querySelector('ins.oad-suggest-ins[data-suggestion="s1"]')?.textContent).toBe('新加的')
    expect(dom.querySelector('del.oad-suggest-del[data-suggestion="s1"]')?.textContent).toBe('旧的')
    expect(dom.querySelector('p.oad-suggest-block-insert[data-suggestion="s2"]')?.textContent).toBe('整块插入的一段')
    expect(dom.querySelector('h2.oad-suggest-block-delete[data-suggestion="s2"]')?.textContent).toBe('要删的标题')
    dom.querySelector('ins')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    dom.querySelector('h2')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(opened).toEqual(['s1', 's2'])
  })

  it('占位块：作者名 + 要写什么；超过 24 小时的显示“未完成”；能编辑时可以删', () => {
    const now = Date.now()
    const ydoc = serverDoc(now)
    const e = bind(ydoc)
    const views = e.view.dom.querySelectorAll<HTMLElement>('.oad-pending')
    expect(views).toHaveLength(2)
    expect(views[0].classList.contains('oad-is-stale')).toBe(false)
    expect(views[0].querySelector('.oad-pending-who')!.textContent).toBe('✦ Claude · 待写')
    expect(views[0].querySelector('.oad-pending-intent')!.textContent).toBe('写一下背景')
    expect(views[1].classList.contains('oad-is-stale')).toBe(true)
    expect(views[1].querySelector('.oad-pending-who')!.textContent).toBe('✦ Claude · 未完成')
    expect(views[0].dataset.id).toBe('blkS0004')

    // 删掉：Y 文档里也没了
    const del = views[1].querySelector<HTMLButtonElement>('.oad-pending-del')!
    expect(del.hidden).toBe(false)
    del.click()
    expect(e.view.dom.querySelectorAll('.oad-pending')).toHaveLength(1)
    expect(rawY(ydoc.getXmlFragment('default')).filter((x) => x.el === 'pending')).toHaveLength(1)

    // 只读：没有删除按钮
    e.setEditable(false)
    expect(e.view.dom.querySelector<HTMLButtonElement>('.oad-pending-del')!.hidden).toBe(true)
  })

  it('到了 24 小时自己变灰', () => {
    const e = bind(new Y.Doc())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const start = Date.now()
    e.commands.setContent({ type: 'doc', content: [{ type: 'pending', attrs: { intent: '快到点了', author: CLAUDE, created_at: start - PENDING_STALE_MS + 1000 } }] })
    const view = e.view.dom.querySelector<HTMLElement>('.oad-pending')!
    expect(view.classList.contains('oad-is-stale')).toBe(false)
    vi.advanceTimersByTime(1100)
    expect(view.classList.contains('oad-is-stale')).toBe(true)
  })
})

describe('isPendingStale', () => {
  const now = 1_764_900_000_000
  it('超过 24 小时才算', () => {
    expect(isPendingStale(now - 23 * HOUR, now)).toBe(false)
    expect(isPendingStale(now - PENDING_STALE_MS, now)).toBe(false)
    expect(isPendingStale(now - PENDING_STALE_MS - 1, now)).toBe(true)
    expect(isPendingStale(now - 25 * HOUR, now)).toBe(true)
  })
  it('秒也认；没有时间、乱写的不算过期', () => {
    expect(isPendingStale(Math.floor((now - 25 * HOUR) / 1000), now)).toBe(true)
    expect(isPendingStale(String(now - 25 * HOUR), now)).toBe(true)
    expect(isPendingStale(null, now)).toBe(false)
    expect(isPendingStale(undefined, now)).toBe(false)
    expect(isPendingStale('abc', now)).toBe(false)
    expect(toMillis(0)).toBeNull()
  })
})
