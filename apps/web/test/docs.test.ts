// 文档 M3 的纯函数（src/docs/util.ts、src/docs/route.ts）：导出的文件名、导入的文件类型和报错、建议通知的文字、打印视图的地址
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { printOf, printPath } from '../src/docs/route'
import { dispositionName, DOCX_TYPE, exportName, importDocType, ImportError, importErrorText, MD_TYPE, suggestionLabel } from '../src/docs/util'
import { setLocale } from '../src/i18n'

beforeAll(() => {
  setLocale('zh', { persist: false })
})
afterAll(() => {
  setLocale('auto', { persist: false })
})

describe('dispositionName', () => {
  it('非 ASCII 的标题用 filename*', () => {
    expect(dispositionName(`attachment; filename="export.md"; filename*=UTF-8''%E5%91%A8%E6%8A%A5%20%E7%AC%AC1%E6%9C%9F.md`)).toBe('周报 第1期.md')
    expect(dispositionName(`attachment; filename*=utf-8''%E6%96%87%E6%A1%A3.docx`)).toBe('文档.docx')
  })
  it('只有 filename：带引号、不带引号、转义', () => {
    expect(dispositionName('attachment; filename="Weekly report.html"')).toBe('Weekly report.html')
    expect(dispositionName('attachment; filename=plain.md')).toBe('plain.md')
    expect(dispositionName('attachment; filename="a \\"q\\".md"')).toBe('a "q".md')
  })
  it('filename* 编码坏了退回 filename；什么都没有是 null', () => {
    expect(dispositionName(`attachment; filename="ok.md"; filename*=UTF-8''%E5%91`)).toBe('ok.md')
    expect(dispositionName('attachment')).toBeNull()
    expect(dispositionName(null)).toBeNull()
  })
})

describe('exportName', () => {
  it('标题当文件名，去掉不能用的字符', () => {
    expect(exportName('周报：第 1/2 期', 'md', '无标题')).toBe('周报：第 1 2 期.md')
    expect(exportName('a:b*c?', 'md', '无标题')).toBe('a b c.md')
    expect(exportName('  ', 'docx', '无标题')).toBe('无标题.docx')
    expect(exportName('Notes', 'html', 'Untitled')).toBe('Notes.html')
  })
})

describe('importDocType', () => {
  it('按扩展名，其次按类型', () => {
    expect(importDocType({ name: 'a.md', type: '' })).toBe(MD_TYPE)
    expect(importDocType({ name: 'A.MARKDOWN' })).toBe(MD_TYPE)
    expect(importDocType({ name: 'notes.txt', type: 'text/plain' })).toBe(MD_TYPE)
    expect(importDocType({ name: 'r.docx', type: '' })).toBe(DOCX_TYPE)
    expect(importDocType({ name: 'blob', type: DOCX_TYPE })).toBe(DOCX_TYPE)
    expect(importDocType({ name: 'x', type: 'text/markdown' })).toBe(MD_TYPE)
  })
  it('别的不收（.doc、PDF、图片）', () => {
    expect(importDocType({ name: 'old.doc', type: 'application/msword' })).toBeNull()
    expect(importDocType({ name: 'a.pdf', type: 'application/pdf' })).toBeNull()
    expect(importDocType({ name: 'a.png', type: 'image/png' })).toBeNull()
  })
})

describe('importErrorText', () => {
  it('413 太大、400 读不出来、别的原样带上', () => {
    expect(importErrorText({ status: 413, code: 'too_large', message: 'x' })).toBe('文件太大了，最大 20 MB')
    expect(importErrorText({ status: 400, code: 'invalid_document', message: '不是 docx' })).toBe('这个文件读不出来：不是 docx')
    expect(importErrorText({ status: 500, code: 'internal', message: '炸了' })).toBe('导入失败：炸了')
    expect(importErrorText(new ImportError('只能导入 Markdown'))).toBe('只能导入 Markdown')
  })
})

describe('suggestionLabel', () => {
  it('接受、拒绝、一处、多处', () => {
    expect(suggestionLabel({ ids: ['s1', 's2'], action: 'accept' }, '周报')).toBe('接受了你在《周报》里的 2 处建议')
    expect(suggestionLabel({ ids: ['s1'], action: 'reject' }, '周报')).toBe('拒绝了你在《周报》里的 1 处建议')
    expect(suggestionLabel({ ids: ['s1', 's2', 's3'], action: 'reject' }, '')).toBe('拒绝了你在《无标题》里的 3 处建议')
  })
  it('英文', () => {
    setLocale('en', { persist: false })
    try {
      expect(suggestionLabel({ ids: ['s1', 's2'], action: 'accept' }, 'Weekly')).toBe('accepted 2 of your suggestions in “Weekly”')
      expect(suggestionLabel({ ids: ['s1'], action: 'accept' }, 'Weekly')).toBe('accepted your suggestion in “Weekly”')
    } finally {
      setLocale('zh', { persist: false })
    }
  })
})

describe('printOf', () => {
  it('/p/{id}/print', () => {
    expect(printOf(printPath('doc0001'))).toBe('doc0001')
    expect(printOf('/p/doc0001/print?x=1')).toBe('doc0001')
    expect(printOf('/p/doc0001')).toBeNull()
    expect(printOf('/p/doc0001/full')).toBeNull()
    expect(printOf('/p/doc0001/printer')).toBeNull()
  })
})

describe('firstScreenHtml：修订建议和占位块', () => {
  it('建议标记、整块建议、占位块', async () => {
    // firstscreen.ts 引 api.ts（主包的接口），那边读 location：给个假的
    vi.stubGlobal('location', new URL('http://127.0.0.1/p/x'))
    const { firstScreenHtml } = await import('../src/firstscreen')
    vi.unstubAllGlobals()
    const s = { id: 's1', author: { id: 'a1', name: 'Claude', kind: 'agent' }, created_at: 1 }
    const html = firstScreenHtml({
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '新', marks: [{ type: 'suggestInsert', attrs: s }] }, { type: 'text', text: '旧', marks: [{ type: 'suggestDelete', attrs: s }, { type: 'bold' }] }] },
        { type: 'heading', attrs: { level: 2, suggestion: { ...s, kind: 'delete' } }, content: [{ type: 'text', text: '删掉的标题' }] },
        { type: 'callout', attrs: { kind: 'note', suggestion: { ...s, kind: 'insert' } }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }] },
        { type: 'pending', attrs: { intent: '写<风险>', author: s.author, created_at: 1 } },
      ],
    })
    expect(html).toBe(
      '<p><ins class="oad-suggest-ins">新</ins><del class="oad-suggest-del"><strong>旧</strong></del></p>' +
        '<h2 class="oad-suggest-block oad-suggest-block-delete">删掉的标题</h2>' +
        '<div class="oad-suggest-block oad-suggest-block-insert oad-callout" data-type="callout" data-kind="note"><p>x</p></div>' +
        '<div class="oad-pending" data-type="pending"><span class="oad-pending-dot"></span><div class="oad-pending-body"><div class="oad-pending-intent">写&lt;风险&gt;</div></div></div>',
    )
  })
})
