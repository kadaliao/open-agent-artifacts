// 文档 M3 的网页部分（docs/m3-contract.md §8.5、§9、§10）的端到端测试，不要 Rust 服务器：
// 接口用 route 模拟（doc-mock.ts 叠在 artifact-mock.ts 上面），文档的同步用 routeWebSocket 接到内存里的 Y.Doc，
// Y.Doc 照服务器会写的形状手写。事件流由 e2e-mock/server.mjs 推。
//   - 修订建议：标记、“N 处建议”条、点到建议的浮层、接受一组、全部拒绝；只读的人只看标记；收件箱里的通知；
//   - 占位块：作者和要写什么，过期的灰色“未完成”，能删；
//   - 导出：Markdown / Word / HTML 发对请求并下载，PDF 打开打印视图、自动打印；
//   - 导入 Markdown / Word：上传后跳到新文档；太大、读不出来给提示。
// 截图放在 apps/web/e2e-results/。
import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as Y from 'yjs'
import { ArtifactMock, CLAUDE } from './artifact-mock'
import { block, del, DocMock, ins } from './doc-mock'

const shots = fileURLToPath(new URL('../e2e-results/', import.meta.url))
mkdirSync(shots, { recursive: true })

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const HOUR = 3600_000

let base: ArtifactMock
let docs: DocMock

/** 打开网页并等事件流连上（之后 emit 的事件页面收得到） */
async function boot(page: Page, path = '/') {
  const events = page.waitForResponse((r) => /\/api\/v1\/workspaces\/[^/]+\/events$/.test(r.url()))
  await page.goto(path)
  await events
}

/** 一页带两组建议的周报：s1 是字里的（加“登录页”、删“注册页”），s2 是整块的（加一段、删一个标题） */
function weekly() {
  const at = Date.now() - 2 * HOUR
  return docs.addDoc('周报', (f) => {
    block(f, 'paragraph', { id: 'blkW0001' }, [['本周完成了'], ['登录页', ins('s1', CLAUDE, at)], ['注册页', del('s1', CLAUDE, at)], ['的改版。']])
    block(f, 'paragraph', { id: 'blkW0002', suggestion: { id: 's2', kind: 'insert', author: CLAUDE, created_at: at } }, [['下周继续做支付。']])
    block(f, 'heading', { id: 'blkW0003', level: 2, suggestion: { id: 's2', kind: 'delete', author: CLAUDE, created_at: at } }, [['过时的小节']])
    block(f, 'paragraph', { id: 'blkW0004' }, [['以上。']])
  })
}

/** 正文片段里每块的文字和建议（看服务器那边的 Y.Doc 改成了什么样） */
function blocksOf(doc: Y.Doc) {
  return doc
    .getXmlFragment('default')
    .toArray()
    .map((el) => {
      const e = el as Y.XmlElement
      const t = e.toArray()[0]
      const delta = t instanceof Y.XmlText ? (t.toDelta() as { insert: string; attributes?: Record<string, { id: string }> }[]) : []
      return {
        type: e.nodeName,
        text: delta.map((d) => d.insert).join(''),
        marks: delta.flatMap((d) => Object.keys(d.attributes ?? {})),
        suggestion: (e.getAttribute('suggestion') as unknown as { id: string } | undefined)?.id ?? null,
      }
    })
}

test.describe('文档 M3', () => {
  test.beforeEach(async ({ baseURL }) => {
    base = new ArtifactMock(baseURL!)
    docs = new DocMock(base)
  })

  test('修订建议：标记和“2 处建议”条；点到建议弹浮层，接受一组；全部拒绝', async ({ page, context }) => {
    await docs.install(context)
    const d = weekly()
    await boot(page, `/p/${d.id}`)

    // 标记：字里的插入（绿下划线）、删除（红删除线），整块的左边竖线
    const prose = page.locator('.oad-prose')
    await expect(prose.locator('ins.oad-suggest-ins')).toHaveText('登录页')
    await expect(prose.locator('del.oad-suggest-del')).toHaveText('注册页')
    await expect(prose.locator('.oad-suggest-block-insert')).toHaveText('下周继续做支付。')
    await expect(prose.locator('.oad-suggest-block-delete')).toHaveText('过时的小节')
    const insStyle = await prose.locator('ins.oad-suggest-ins').evaluate((e) => getComputedStyle(e).textDecorationLine)
    expect(insStyle).toContain('underline')
    const delStyle = await prose.locator('del.oad-suggest-del').evaluate((e) => getComputedStyle(e).textDecorationLine)
    expect(delStyle).toContain('line-through')

    // 顶上的条：按组数，2 处
    const bar = page.getByTestId('suggestion-bar')
    await expect(bar).toContainText('2 处建议')
    await expect(bar).toContainText('Claude')
    await expect(bar.locator('[data-action="accept-all"]')).toBeVisible()
    await expect(bar.locator('[data-action="reject-all"]')).toBeVisible()
    expect(docs.calls.some((c) => c.method === 'GET' && c.path === `/pages/${d.id}/suggestions`)).toBe(true)
    await page.waitForTimeout(200)
    await page.screenshot({ path: shots + 'docs-suggestions.png' })

    // 点到“登录页”：浮层说是 Claude 的建议，加了什么、删了什么
    await prose.locator('ins.oad-suggest-ins').click()
    const pop = page.locator('.sugg-pop')
    await expect(pop).toHaveAttribute('data-suggestion-id', 's1')
    await expect(pop).toContainText('Claude')
    await expect(pop.locator('.sugg-pop-line.is-ins')).toContainText('登录页')
    await expect(pop.locator('.sugg-pop-line.is-del')).toContainText('注册页')
    await page.screenshot({ path: shots + 'docs-suggestion-popover.png' })

    // Esc 收起；再点一次，接受
    await page.keyboard.press('Escape')
    await expect(pop).toHaveCount(0)
    await prose.locator('del.oad-suggest-del').click()
    await expect(pop).toHaveAttribute('data-suggestion-id', 's1')
    await pop.locator('[data-action="accept"]').click()
    await expect.poll(() => docs.calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual([`/pages/${d.id}/suggestions/s1/accept`])
    await expect(pop).toHaveCount(0)
    // 结果是同步回来的：“登录页”留下、没有标记，“注册页”没了
    await expect(prose.locator('ins.oad-suggest-ins')).toHaveCount(0)
    await expect(prose.locator('del.oad-suggest-del')).toHaveCount(0)
    await expect(prose.locator('p').first()).toHaveText('本周完成了登录页的改版。')
    await expect(bar).toContainText('1 处建议')

    // 全部拒绝：整块插入的那段没了，要删的标题留下、没有竖线
    await bar.locator('[data-action="reject-all"]').click()
    await expect.poll(() => docs.calls.filter((c) => c.path === `/pages/${d.id}/suggestions/resolve`).map((c) => c.body)).toEqual([{ action: 'reject' }])
    await expect(bar).toHaveCount(0)
    await expect(prose.locator('.oad-suggest-block-insert, .oad-suggest-block-delete')).toHaveCount(0)
    await expect(prose.getByText('下周继续做支付。')).toHaveCount(0)
    await expect(prose.locator('h2')).toHaveText('过时的小节')
    expect(blocksOf(docs.doc(d.id))).toEqual([
      { type: 'paragraph', text: '本周完成了登录页的改版。', marks: [], suggestion: null },
      { type: 'heading', text: '过时的小节', marks: [], suggestion: null },
      { type: 'paragraph', text: '以上。', marks: [], suggestion: null },
    ])
    expect(base.unknown.filter((u) => /suggest|export|import/.test(u))).toEqual([])
  })

  test('别人处理了建议（SSE page.suggestions）：条跟着变；已经处理过的再点接受给提示', async ({ page, context }) => {
    await docs.install(context)
    const d = weekly()
    await boot(page, `/p/${d.id}`)
    const bar = page.getByTestId('suggestion-bar')
    await expect(bar).toContainText('2 处建议')

    // 先打开 s1 的浮层，然后别人在服务器上把 s2 接受了
    await page.locator('ins.oad-suggest-ins').click()
    await expect(page.locator('.sugg-pop')).toHaveAttribute('data-suggestion-id', 's1')
    docs.resolve(d.id, new Set(['s2']), 'accept')
    await base.emit('page.suggestions', { page_id: d.id, ids: ['s2'], action: 'accept', by: { id: 'u2', name: 'Bob', kind: 'user' } })
    await expect(bar).toContainText('1 处建议')
    await expect(page.locator('.oad-prose h2')).toHaveCount(0)
    await expect(page.locator('.oad-prose')).toContainText('下周继续做支付。')

    // 点接受时服务器说这组已经没了（404）：浮层里给提示，不收起
    await page.route(`**/api/v1/pages/${d.id}/suggestions/s1/accept`, (r) =>
      r.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'not_found', message: 'not_found' } }) }),
    )
    await page.locator('.sugg-pop [data-action="accept"]').click()
    await expect(page.locator('.sugg-pop-error')).toHaveText('这处建议已经处理过了')
    await page.unroute(`**/api/v1/pages/${d.id}/suggestions/s1/accept`)

    // s1 也被别人处理了：文档里没有了，浮层自己收起
    docs.resolve(d.id, new Set(['s1']), 'reject')
    await expect(page.locator('.sugg-pop')).toHaveCount(0)
    await expect(bar).toHaveCount(0)
    await expect(page.locator('.oad-prose p').first()).toHaveText('本周完成了注册页的改版。')
  })

  test('只读的人：看得到标记和条，没有接受、拒绝按钮；收件箱里有建议被处理的通知', async ({ page, context }) => {
    await docs.install(context, { role: 'viewer' })
    const d = weekly()
    docs.notifications.push({
      id: 'n1',
      type: 'suggestion',
      data: { page_id: d.id, ids: ['s7', 's8'], action: 'accept', by: { id: 'u2', name: 'Bob', kind: 'user' } },
      read_at: null,
      created_at: Date.now() - 60_000,
    })
    await boot(page, `/p/${d.id}`)
    const prose = page.locator('.oad-prose')
    await expect(prose.locator('ins.oad-suggest-ins')).toHaveText('登录页')
    await expect(prose.locator('.oad-suggest-block-insert')).toHaveCount(1)
    const bar = page.getByTestId('suggestion-bar')
    await expect(bar).toContainText('2 处建议')
    await expect(bar.locator('button')).toHaveCount(0)

    await prose.locator('ins.oad-suggest-ins').click()
    const pop = page.locator('.sugg-pop')
    await expect(pop).toContainText('Claude')
    await expect(pop.locator('button')).toHaveCount(0)
    await expect(pop).toContainText('你只能看')
    await page.screenshot({ path: shots + 'docs-suggestion-viewer.png' })
    await page.keyboard.press('Escape')
    expect(docs.calls.filter((c) => c.method === 'POST')).toEqual([])

    // 通知：“Bob 接受了你在《周报》里的 2 处建议”
    await expect(page.getByTestId('inbox-count')).toHaveText('1')
    await page.getByTestId('inbox-count').click()
    await expect(page.locator('.inbox-item').first()).toContainText('Bob 接受了你在《周报》里的 2 处建议')
  })

  test('占位块：作者和要写什么；过了 24 小时灰色“未完成”、不再动；能删', async ({ page, context }) => {
    await docs.install(context)
    const now = Date.now()
    const d = docs.addDoc('方案', (f) => {
      block(f, 'paragraph', { id: 'blkP0001' }, [['背景。']])
      block(f, 'pending', { id: 'blkP0002', intent: '这里写风险和应对', author: CLAUDE, created_at: now - HOUR })
      block(f, 'pending', { id: 'blkP0003', intent: '预算表', author: CLAUDE, created_at: now - 25 * HOUR })
    })
    await boot(page, `/p/${d.id}`)
    const pending = page.locator('.oad-prose .oad-pending')
    await expect(pending).toHaveCount(2)
    const fresh = pending.nth(0)
    const stale = pending.nth(1)
    await expect(fresh.locator('.oad-pending-who')).toHaveText('✦ Claude · 待写')
    await expect(fresh.locator('.oad-pending-intent')).toHaveText('这里写风险和应对')
    await expect(fresh).not.toHaveClass(/oad-is-stale/)
    expect(await fresh.evaluate((e) => getComputedStyle(e).animationName)).toBe('oad-pending-shimmer')
    await expect(stale.locator('.oad-pending-who')).toHaveText('✦ Claude · 未完成')
    await expect(stale).toHaveClass(/oad-is-stale/)
    expect(await stale.evaluate((e) => getComputedStyle(e).animationName)).toBe('none')
    await page.waitForTimeout(200)
    await page.screenshot({ path: shots + 'docs-pending.png' })

    // 删掉过期的那个：同步到服务器
    await stale.hover()
    await stale.locator('.oad-pending-del').click()
    await expect(pending).toHaveCount(1)
    await expect
      .poll(() =>
        docs
          .doc(d.id)
          .getXmlFragment('default')
          .toArray()
          .map((e) => (e as Y.XmlElement).nodeName),
      )
      .toEqual(['paragraph', 'pending'])
  })

  test('导出：Markdown、Word、HTML 发对请求并下载；PDF 打开打印视图、加载完自动打印', async ({ page, context }) => {
    await docs.install(context)
    // window.print 换成记一下（无头浏览器里不会真的弹打印框）
    await context.addInitScript(() => {
      const w = window as any
      w.__printed = 0
      w.print = () => void w.__printed++
    })
    const d = docs.addDoc('季度总结', (f) => {
      block(f, 'heading', { id: 'blkE0001', level: 1 }, [['一、目标']])
      block(f, 'paragraph', { id: 'blkE0002' }, [['今年做完了 '], ['三件事', { bold: true }], ['。']])
      block(f, 'codeBlock', { id: 'blkE0003', language: 'ts' }, [['const x = "很长的一行代码 ".repeat(20)']])
      block(f, 'paragraph', { id: 'blkE0004' }, [['新加的', ins('s9', CLAUDE)]])
    })
    await boot(page, `/p/${d.id}`)
    await expect(page.locator('.oad-prose h1')).toHaveText('一、目标')

    const more = page.locator('.topbar [data-tool="more"]')
    for (const [fmt, name] of [
      ['md', '季度总结.md'],
      ['docx', '季度总结.docx'],
      ['html', '季度总结.html'],
    ] as const) {
      await more.click()
      const menu = page.locator('.doc-menu')
      await expect(menu).toContainText('导出')
      if (fmt === 'md') {
        await page.waitForTimeout(200)
        await page.screenshot({ path: shots + 'docs-export-menu.png' })
      }
      const download = page.waitForEvent('download')
      await menu.locator(`[data-export="${fmt}"]`).click()
      const dl = await download
      expect(dl.suggestedFilename()).toBe(name)
      await expect(menu).toHaveCount(0)
    }
    expect(docs.calls.filter((c) => c.path.endsWith('/export')).map((c) => [c.method, c.path, c.query.format])).toEqual([
      ['GET', `/pages/${d.id}/export`, 'md'],
      ['GET', `/pages/${d.id}/export`, 'docx'],
      ['GET', `/pages/${d.id}/export`, 'html'],
    ])

    // PDF：新标签页打开 /p/{id}/print，只读的正文，没有侧栏和顶栏，加载完自己打印
    await more.click()
    const popup = context.waitForEvent('page')
    await page.locator('.doc-menu [data-export="pdf"]').click()
    const print = await popup
    await print.waitForLoadState()
    expect(new URL(print.url()).pathname).toBe(`/p/${d.id}/print`)
    await expect(print.locator('.print-title')).toHaveText('季度总结')
    await expect(print.locator('.print-doc .oad-prose h1')).toHaveText('一、目标')
    await expect(print.locator('.print-doc')).toContainText('三件事')
    // 建议按“全部拒绝”打：插入的不打
    await expect(print.locator('.print-doc ins.oad-suggest-ins')).toBeHidden()
    await expect(print.locator('.sidebar')).toHaveCount(0)
    await expect(print.locator('.topbar')).toHaveCount(0)
    await expect(print.locator('.print-doc [contenteditable="true"]')).toHaveCount(0)
    await expect.poll(() => print.evaluate(() => (window as any).__printed), { timeout: 15_000 }).toBe(1)
    await expect(print.locator('.print-doc')).toHaveAttribute('data-ready', 'true')
    await print.emulateMedia({ media: 'print' })
    // 打印样式：代码块不截断（换行）、没有导航
    expect(await print.locator('.print-doc pre').first().evaluate((e) => getComputedStyle(e).whiteSpace)).toBe('pre-wrap')
    await expect(print.locator('.print-bar')).toBeHidden()
    await print.screenshot({ path: shots + 'docs-print.png', fullPage: true })
    // 再点“打印”按钮也能打印
    await print.emulateMedia({ media: 'screen' })
    await print.locator('.print-bar [data-action="print"]').click()
    await expect.poll(() => print.evaluate(() => (window as any).__printed)).toBe(2)
    await print.close()
  })

  test('导入 Markdown / Word：上传后跳到新文档；太大、读不出来、类型不对给提示', async ({ page, context }) => {
    await docs.install(context)
    docs.addDoc('笔记')
    await boot(page)

    const chooser = page.waitForEvent('filechooser')
    await page.locator('[data-action="import-doc"]').click()
    await (await chooser).setFiles({ name: '计划.md', mimeType: 'text/markdown', buffer: Buffer.from('# 下季度计划\n\n第一条：先做导入导出') })
    await expect(page).toHaveURL(/\/p\/doc/)
    const id = new URL(page.url()).pathname.split('/')[2]
    await expect(page.locator('.oad-prose')).toContainText('导入的正文：第一条：先做导入导出')
    await expect(page.locator(`.tree-row[data-page-id="${id}"]`)).toContainText('下季度计划')
    const md = docs.calls.find((c) => c.path === '/workspaces/w1/import')!
    expect(md.method).toBe('POST')
    expect(md.type).toBe('text/markdown; charset=utf-8')
    expect(md.query).toEqual({ filename: '计划.md' })
    expect(Buffer.from(md.body).toString('utf8')).toBe('# 下季度计划\n\n第一条：先做导入导出')

    // Word：按 docx 的类型发
    const chooser2 = page.waitForEvent('filechooser')
    await page.locator('[data-action="import-doc"]').click()
    await (await chooser2).setFiles({ name: '会议纪要.docx', mimeType: DOCX, buffer: Buffer.from('PK\u0003\u0004fake') })
    await expect(page).not.toHaveURL(new RegExp(`/p/${id}$`))
    await expect.poll(() => docs.calls.filter((c) => c.path === '/workspaces/w1/import').map((c) => c.type)).toEqual(['text/markdown; charset=utf-8', DOCX])

    // 服务器说太大（413）、读不出来（400）：弹提示，不跳
    docs.importErrors['大文件.docx'] = { status: 413, code: 'too_large', message: 'file too large' }
    docs.importErrors['坏的.docx'] = { status: 400, code: 'invalid_document', message: '不是有效的 docx' }
    const at = page.url()
    for (const [name, want] of [
      ['大文件.docx', '文件太大了，最大 20 MB'],
      ['坏的.docx', '这个文件读不出来：不是有效的 docx'],
      ['图片.png', '只能导入 Markdown（.md）或 Word（.docx）文件'],
    ] as const) {
      const ch = page.waitForEvent('filechooser')
      // alert 开着时页面停住，setFiles 要等它关掉：先挂好关它的处理
      const message = new Promise<string>((resolve) =>
        page.once('dialog', (dlg) => {
          resolve(dlg.message())
          dlg.dismiss()
        }),
      )
      await page.locator('[data-action="import-doc"]').click()
      await (await ch).setFiles({ name, mimeType: name.endsWith('.png') ? 'image/png' : DOCX, buffer: Buffer.from('x') })
      expect(await message).toBe(want)
      expect(page.url()).toBe(at)
    }
    // 类型不对的根本没发
    expect(docs.calls.filter((c) => c.path === '/workspaces/w1/import').map((c) => c.query.filename)).toEqual(['计划.md', '会议纪要.docx', '大文件.docx', '坏的.docx'])

    // 右键菜单“在里面导入”：带 parent_id
    const parent = page.locator('.tree-row').filter({ hasText: '笔记' })
    await parent.click({ button: 'right' })
    const ch = page.waitForEvent('filechooser')
    await page.getByRole('menuitem', { name: '在里面导入 Markdown / Word' }).click()
    await (await ch).setFiles({ name: '子页.md', mimeType: 'text/markdown', buffer: Buffer.from('子页的正文') })
    await expect.poll(() => docs.calls.filter((c) => c.path === '/workspaces/w1/import').at(-1)?.query).toEqual({ parent_id: base.pages[0].id, filename: '子页.md' })
    await expect(page.locator('.oad-prose')).toContainText('导入的正文：子页的正文')
  })
})
