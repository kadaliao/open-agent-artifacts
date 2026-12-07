// 粘贴、拖放进来的本站文件：复制一份归到这一页，回来以后把地址换掉（docs/m5-contract.md §9 安全修复第 1 项）。
import { Editor } from '@tiptap/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FileCopy, serverFileId } from '../src/extensions/file-copy'
import { MediaServicesExt } from '../src/extensions/media'
import { schemaExtensions } from '../src/schema'

const editors: Editor[] = []
afterEach(() => editors.splice(0).forEach((e) => e.destroy()))

const OLD = 'AAAAAAAAAAAA'
const NEW = 'BBBBBBBBBBBB'

function make(copyFile: ((id: string) => Promise<unknown>) | null) {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: [...schemaExtensions(), MediaServicesExt.configure({ get: () => ({ copyFile: copyFile as never }) }), FileCopy],
    content: '<p>开头</p>',
  })
  editors.push(editor)
  return editor
}

// 模拟一次粘贴：插一张图片、一个指向文件的链接，带上 uiEvent
function paste(editor: Editor) {
  const { schema } = editor.state
  const img = schema.nodes.image.create({ src: `/api/v1/files/${OLD}/a.png`, alt: '图' })
  const link = schema.text('附件', [schema.marks.link.create({ href: `/api/v1/files/${OLD}` })])
  const p = schema.nodes.paragraph.create(null, link)
  const tr = editor.state.tr.insert(editor.state.doc.content.size, [img, p]).setMeta('uiEvent', 'paste')
  editor.view.dispatch(tr)
}

const srcs = (editor: Editor) => {
  const out: string[] = []
  editor.state.doc.descendants((n) => {
    if (n.type.name === 'image') out.push(n.attrs.src)
    for (const m of n.marks) if (m.type.name === 'link') out.push(m.attrs.href)
  })
  return out
}

const settle = () => new Promise((r) => setTimeout(r, 0))

describe('粘贴时复制文件', () => {
  it('认得出本站文件地址，别的不算', () => {
    expect(serverFileId(`/api/v1/files/${OLD}`)).toBe(OLD)
    expect(serverFileId(`/api/v1/files/${OLD}/名字.png?w=320`)).toBe(OLD)
    expect(serverFileId(`${location.origin}/api/v1/files/${OLD}`)).toBe(OLD)
    expect(serverFileId(`https://evil.example/api/v1/files/${OLD}`)).toBeNull()
    expect(serverFileId(`//evil.example/api/v1/files/${OLD}`)).toBeNull()
    expect(serverFileId(`/api/v1/files/${OLD}X`)).toBeNull()
    expect(serverFileId('/api/v1/media/abc')).toBeNull()
  })

  it('粘贴后复制，回来以后换成新地址；同一个文件只复制一次', async () => {
    const copy = vi.fn(async () => ({ id: NEW, url: `/api/v1/files/${NEW}/a.png`, name: 'a.png', mime: 'image/png', size: 1 }))
    const e = make(copy)
    paste(e)
    expect(srcs(e)).toEqual([`/api/v1/files/${OLD}/a.png`, `/api/v1/files/${OLD}`])
    await settle()
    await settle()
    expect(copy).toHaveBeenCalledTimes(1)
    expect(copy).toHaveBeenCalledWith(OLD)
    expect(srcs(e)).toEqual([`/api/v1/files/${NEW}/a.png`, `/api/v1/files/${NEW}`])
  })

  it('复制失败（读不了、写不了）就保持原地址', async () => {
    const copy = vi.fn(async () => {
      throw new Error('404')
    })
    const e = make(copy)
    paste(e)
    await settle()
    await settle()
    expect(copy).toHaveBeenCalledTimes(1)
    expect(srcs(e)).toEqual([`/api/v1/files/${OLD}/a.png`, `/api/v1/files/${OLD}`])
  })

  it('不是粘贴（打字、程序改）不复制；宿主没给 copyFile 也不复制', async () => {
    const copy = vi.fn(async () => ({ id: NEW, url: `/api/v1/files/${NEW}` }))
    const e = make(copy)
    const { schema } = e.state
    e.view.dispatch(e.state.tr.insert(e.state.doc.content.size, schema.nodes.image.create({ src: `/api/v1/files/${OLD}` })))
    await settle()
    expect(copy).not.toHaveBeenCalled()
    const e2 = make(null)
    paste(e2)
    await settle()
    expect(srcs(e2)).toEqual([`/api/v1/files/${OLD}/a.png`, `/api/v1/files/${OLD}`])
  })
})
