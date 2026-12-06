// 作品页（docs/m1-contract.md §7）的端到端测试，不要 Rust 服务器：接口和 /c/{票据}/… 用 route 模拟（artifact-mock.ts），
// 作品页面里是真的 runtime.js（dist/_oaa/runtime.js），宿主桥和运行时在沙箱 iframe 里真的握手。事件流由 e2e-mock/server.mjs 推。
// 截图放在 apps/web/e2e-results/。
import { expect, test, type Frame, type FrameLocator, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ArtifactMock, brokenPage, CLAUDE, plainPage, votePage } from './artifact-mock'

const shots = fileURLToPath(new URL('../e2e-results/', import.meta.url))
mkdirSync(shots, { recursive: true })

let mock: ArtifactMock

test.beforeEach(async ({ context, baseURL }) => {
  mock = new ArtifactMock(baseURL!)
  await mock.install(context)
  // “复制给 agent”：记下复制了什么（无头浏览器里读不了剪贴板）
  await context.addInitScript(() => {
    const w = window as any
    try {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (s: string) => void (w.__copied = s) }, configurable: true })
    } catch {
      /* 忽略 */
    }
  })
})

/** 打开网页并等事件流连上（之后 emit 的事件页面收得到） */
async function boot(page: Page, path = '/') {
  const events = page.waitForResponse((r) => /\/api\/v1\/workspaces\/[^/]+\/events$/.test(r.url()))
  await page.goto(path)
  await events
}

const frameOf = (page: Page): FrameLocator => page.frameLocator('iframe.art-frame')
async function artifactFrame(page: Page): Promise<Frame> {
  await expect(page.locator('iframe.art-frame')).toHaveCount(1)
  const el = await page.locator('iframe.art-frame').elementHandle()
  return (await el!.contentFrame())!
}

test('从侧栏打开作品；页面 state.set 打到 PUT；SSE 的 artifact.state 推到页面的订阅；主题跟着应用', async ({ page }) => {
  mock.addDoc('笔记')
  const a = mock.addArtifact('午饭投票', [votePage('vote-v1')])
  a.state.set('votes/u3', { key: 'votes/u3', value: { pick: 'noodles' }, rev: 2, updated_at: Date.now(), updated_by: { id: 'u3', name: 'Cat', kind: 'user' } })
  await boot(page)
  const row = page.locator(`.tree-row[data-page-id="${a.page.id}"]`)
  await expect(row.locator('.artifact-icon')).toBeVisible()
  await row.click()
  await expect(page).toHaveURL(new RegExp(`/p/${a.page.id}$`))
  const f = frameOf(page)
  await expect(f.locator('#status')).toHaveText('ready v1 light')
  await expect(f.locator('#me')).toHaveText('测试用户')

  // 沙箱：属性和不透明源
  const iframe = page.locator('iframe.art-frame')
  await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox')
  await expect(iframe).toHaveAttribute('allow', 'fullscreen; clipboard-write')
  const frame = await artifactFrame(page)
  expect(await frame.evaluate(() => origin)).toBe('null')
  expect(await frame.evaluate(() => (window as any).oaaInfo.artifact)).toEqual({ id: a.page.id, title: '午饭投票', version: 1, live: true })

  // 页面写状态 → PUT /artifacts/{id}/state/{key}；自己写的马上推给自己的订阅
  await f.locator('#pizza').click()
  await expect(f.locator('#status')).toHaveText('voted pizza')
  const put = mock.writes.find((w) => w.method === 'PUT')!
  expect(decodeURIComponent(put.path)).toBe(`/artifacts/${a.page.id}/state/votes/u1`)
  expect(put.body).toEqual({ value: { pick: 'pizza' } })
  await expect(f.locator('.change')).toHaveText(['votes/u1={"pick":"pizza"}'])

  // 别人写的（工作区 SSE）→ host.pushState → 页面的订阅
  await mock.emit('artifact.state', { page_id: a.page.id, key: 'votes/u2', rev: 1, value: { pick: 'sushi' }, by: { id: 'u2', name: 'Bob', kind: 'user' } })
  await expect(f.locator('.change').nth(1)).toHaveText('votes/u2={"pick":"sushi"}')
  // 值太大没带：宿主自己 GET 那个键
  await mock.emit('artifact.state', { page_id: a.page.id, key: 'votes/u3', rev: 2, by: { id: 'u3', name: 'Cat', kind: 'user' } })
  await expect(f.locator('.change').nth(2)).toHaveText('votes/u3={"pick":"noodles"}')
  // 别的作品的、别的前缀的不推
  await mock.emit('artifact.state', { page_id: 'other', key: 'votes/x', rev: 1, value: 1, by: null })
  await mock.emit('artifact.state', { page_id: a.page.id, key: 'tally', rev: 1, value: 1, by: null })
  await page.waitForTimeout(300)
  expect(await frame.evaluate(() => (window as any).changes.map((c: any) => c.key))).toEqual(['votes/u1', 'votes/u2', 'votes/u3'])

  // 主题：侧栏的按钮 跟随系统 → 浅色 → 深色
  const themeBtn = page.locator('.side-foot .icon-btn').first()
  await themeBtn.click()
  await themeBtn.click()
  await expect.poll(() => frame.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
  await page.screenshot({ path: shots + 'artifact-dark.png' })
  await themeBtn.click()
  await expect.poll(() => frame.evaluate(() => document.documentElement.dataset.theme)).toBe('light')
  expect(mock.unknown).toEqual([])
})

test('版本：连续的自动保存折成一串，点开能看里面每一版（docs/m4-contract.md §2.2）', async ({ page }) => {
  const a = mock.addArtifact('自动保存', ['a', 'b', 'c', 'd', 'e'].map((x) => plainPage('content-' + x)), { spacingMs: 60_000, author: { id: 'u9', name: '小赵', kind: 'user' } })
  await boot(page, `/p/${a.page.id}`)
  await expect(frameOf(page).locator('#ver')).toHaveText('content-e')
  await page.locator('.art-ver').click()
  // 最新版 v5 单独一行，v4–v1 折起来
  const run = page.locator('.art-version-run')
  await expect(run).toHaveCount(1)
  await expect(run).toContainText('v1–4')
  await expect(run).toContainText('自动保存 4 次')
  await expect(run).toContainText('小赵')
  await expect(page.locator('.art-version[data-seq]')).toHaveCount(1)
  await run.click()
  await expect(run).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.art-version-runitems .art-version[data-seq]')).toHaveCount(4)
  await page.waitForTimeout(150)
  await page.screenshot({ path: shots + 'artifact-versions-autosave.png' })
  await page.locator('.art-version[data-seq="2"]').click()
  await expect(frameOf(page).locator('#ver')).toHaveText('content-b')
  expect(mock.unknown).toEqual([])
})

test('版本：列表、看旧版本（带 ?version= 的票据）、回到最新、恢复成新版本', async ({ page }) => {
  const a = mock.addArtifact('三版', [plainPage('content-1'), plainPage('content-2'), plainPage('content-3')])
  // 直接打开地址（侧栏缓存里还不知道它是作品）
  const tickets: string[] = []
  page.on('request', (r) => r.url().includes('/ticket') && tickets.push(r.url()))
  await boot(page, `/p/${a.page.id}`)
  const f = frameOf(page)
  await expect(f.locator('#ver')).toHaveText('content-3')
  await expect(f.locator('#status')).toHaveText('ready v3 live')
  const badge = page.locator('.art-ver')
  await expect(badge).toContainText('v3')
  await expect(badge).toContainText('Claude')

  await badge.click()
  const items = page.locator('.art-version')
  await expect(items).toHaveCount(3)
  await expect(items.first()).toHaveAttribute('data-seq', '3')
  await expect(items.first().locator('.art-tag')).toHaveText('最新')
  await page.waitForTimeout(200)
  await page.screenshot({ path: shots + 'artifact-versions.png' })
  await page.locator('.art-version[data-seq="1"]').click()
  await expect(page.locator('.art-notice.is-old')).toContainText('正在看旧版本 v1')
  await expect(page.locator('.art-pop')).toHaveCount(0)
  await expect(f.locator('#ver')).toHaveText('content-1')
  await expect(f.locator('#status')).toHaveText('ready v1 old')
  await page.screenshot({ path: shots + 'artifact-old-version.png' })
  expect(tickets.some((u) => /\/ticket\?version=1$/.test(u))).toBe(true)
  await expect(badge).toHaveClass(/is-old/)

  await page.getByRole('button', { name: '回到最新' }).click()
  await expect(page.locator('.art-notice.is-old')).toHaveCount(0)
  await expect(f.locator('#ver')).toHaveText('content-3')

  await badge.click()
  await page.locator('.art-version[data-seq="2"]').click()
  await expect(f.locator('#ver')).toHaveText('content-2')
  page.once('dialog', (d) => d.accept())
  await page.getByRole('button', { name: '恢复这一版' }).click()
  await expect(page.locator('.page-toast')).toHaveText('已恢复，生成了 v4')
  const restore = mock.writes.find((w) => w.path.endsWith('/restore'))!
  expect(restore.path).toBe(`/artifacts/${a.page.id}/versions/2/restore`)
  expect(restore.body).toEqual({ base_version: 3 })
  await expect(page.locator('.art-notice.is-old')).toHaveCount(0)
  await expect(f.locator('#ver')).toHaveText('content-2')
  await expect(f.locator('#status')).toHaveText('ready v4 live')
  await expect(badge).toContainText('v4')
})

test('有新版本时顶上出提示，点“刷新”换成新版本', async ({ page }) => {
  const a = mock.addArtifact('会更新', [plainPage('one')])
  await boot(page, `/p/${a.page.id}`)
  const f = frameOf(page)
  await expect(f.locator('#status')).toHaveText('ready v1 live')

  mock.publish(a.page.id, plainPage('two'))
  await mock.emit('artifact.version', { page_id: a.page.id, seq: 2, author: CLAUDE })
  const bar = page.locator('.art-newer')
  await expect(bar).toContainText('有新版本 v2（Claude）')
  // 不自动换
  await page.waitForTimeout(200)
  await expect(f.locator('#ver')).toHaveText('one')
  await page.screenshot({ path: shots + 'artifact-new-version.png' })
  await bar.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(bar).toHaveCount(0)
  await expect(f.locator('#ver')).toHaveText('two')
  await expect(f.locator('#status')).toHaveText('ready v2 live')
  await expect(page.locator('.art-ver')).toContainText('v2')
  // 别的作品的新版本不提示
  await mock.emit('artifact.version', { page_id: 'other', seq: 9, author: CLAUDE })
  await page.waitForTimeout(200)
  await expect(bar).toHaveCount(0)
})

const commentsPage = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><p id="status">loading</p><p id="n"></p><script>
  oaa.ready.then(async () => {
    const c = await oaa.use('comments')
    c.subscribe((ts) => { document.getElementById('n').textContent = 'threads ' + ts.length })
    window.addAnchored = () => c.create({ body: '页面里发的', anchor: { label: '页面里的按钮', x: 1 } })
    document.getElementById('status').textContent = 'ready'
  })
</script></body></html>`

test('评论栏：锚点摘要、新评论 @agent、回复；页面的 comments 能力跟着更新', async ({ page }) => {
  const a = mock.addArtifact('带评论', [commentsPage], { capabilities: { comments: {} } })
  mock.addThread(a.page.id, '这张卡片颜色太淡', { anchor: { data: { label: '第三张卡片', selector: '#c3' } }, author: CLAUDE })
  await boot(page, `/p/${a.page.id}`)
  const f = frameOf(page)
  await expect(f.locator('#status')).toHaveText('ready')
  await expect(f.locator('#n')).toHaveText('threads 1')

  await page.locator('[data-tool="comments"]').click()
  const panel = page.locator('.oad-comments')
  await expect(panel.locator('.oad-thread-quote.oad-is-anchor')).toHaveText('第三张卡片')

  // 新评论：@ 出候选，选 Claude
  const box = panel.locator('.oad-thread-new textarea')
  await box.click()
  await box.pressSequentially('请改深一点 @Cl')
  await expect(panel.locator('.oad-mention-item')).toContainText('Claude')
  await box.press('Enter')
  await box.pressSequentially('谢谢')
  await panel.locator('.oad-thread-new').getByRole('button', { name: '发送' }).click()
  await expect.poll(() => mock.writes.filter((w) => w.method === 'POST' && w.path === `/pages/${a.page.id}/comments`).length).toBe(1)
  const created = mock.writes.find((w) => w.path === `/pages/${a.page.id}/comments`)!
  expect(created.body).toEqual({ body: '请改深一点 @[Claude](agent:a1) 谢谢' })
  await expect(panel.locator('.oad-thread:not(.oad-thread-new)')).toHaveCount(2)
  // 页面订阅的评论列表也更新了（评论事件 → host.pushComments）
  await expect(f.locator('#n')).toHaveText('threads 2')

  // 回复刚发的那串（发完它是选中的）
  const mine = panel.locator('.oad-thread.oad-is-active')
  await expect(mine).toContainText('谢谢')
  await mine.locator('textarea').fill('补充一句')
  await mine.getByRole('button', { name: '回复' }).click()
  await expect.poll(() => mock.writes.filter((w) => /^\/threads\/[^/]+\/comments$/.test(w.path)).map((w) => w.body)).toEqual([{ body: '补充一句' }])
  await expect(mine).toContainText('补充一句')

  // 页面自己建的带锚点的评论：存在 anchor.data，评论栏显示摘要
  const frame = await artifactFrame(page)
  await frame.evaluate(() => (window as any).addAnchored())
  const fromPage = mock.writes.filter((w) => w.path === `/pages/${a.page.id}/comments`)[1]
  expect(fromPage.body).toEqual({ body: '页面里发的', anchor: { data: { label: '页面里的按钮', x: 1 } } })
  await expect(panel.locator('.oad-thread-quote.oad-is-anchor')).toHaveText(['第三张卡片', '页面里的按钮'])
  await expect(f.locator('#n')).toHaveText('threads 3')
  await page.screenshot({ path: shots + 'artifact-comments.png' })
})

test('页面报错：小提示、列表、复制给 agent', async ({ page }) => {
  const a = mock.addArtifact('坏了', [brokenPage], { capabilities: {} })
  await boot(page, `/p/${a.page.id}`)
  const btn = page.locator('[data-tool="page-errors"]')
  await expect(btn).toBeVisible()
  await expect(btn).toContainText('2')
  await btn.click()
  const pop = page.locator('.art-errors-pop')
  await expect(pop).toContainText('chart is undefined')
  await expect(pop).toContainText('data.json 404')
  await page.screenshot({ path: shots + 'artifact-errors.png' })
  await pop.getByRole('button', { name: '复制给 agent' }).click()
  const copied = await page.evaluate(() => (window as any).__copied as string)
  expect(copied.split('\n')[0]).toBe(`作品“坏了”（${a.page.id}，v1）的页面报错：`)
  expect(copied).toContain('TypeError: chart is undefined')
  expect(copied).toContain('data.json 404')
  // 清空
  await btn.click()
  await page.locator('.art-errors-pop').getByRole('button', { name: '清空' }).click()
  await expect(btn).toHaveCount(0)
})

test('上传 HTML：建作品、打开；别的文件不收', async ({ page }) => {
  mock.addDoc('笔记')
  await boot(page)
  const chooser = page.waitForEvent('filechooser')
  await page.locator('[data-action="upload-artifact"]').click()
  await (await chooser).setFiles({ name: '上传的页面.html', mimeType: 'text/html', buffer: Buffer.from(plainPage('uploaded')) })
  await expect(page).toHaveURL(/\/p\/art/)
  const f = frameOf(page)
  await expect(f.locator('#ver')).toHaveText('uploaded')
  await expect(f.locator('#status')).toHaveText('ready v1 live')
  const imp = mock.writes.find((w) => w.path.startsWith('/workspaces/w1/artifacts/import'))!
  expect(imp.type).toBe('text/html')
  expect(imp.body).toBe(plainPage('uploaded'))
  const id = new URL(page.url()).pathname.split('/')[2]
  await expect(page.locator(`.tree-row[data-page-id="${id}"]`)).toContainText('上传的页面')
  await expect(page.locator('.art-title')).toHaveValue('上传的页面')

  // zip 按 application/zip 发
  const chooser2 = page.waitForEvent('filechooser')
  await page.locator('[data-action="upload-artifact"]').click()
  await (await chooser2).setFiles({ name: 'site.zip', mimeType: 'application/zip', buffer: Buffer.from('PK\u0003\u0004fake') })
  await expect.poll(() => mock.writes.filter((w) => w.path.startsWith('/workspaces/w1/artifacts/import')).map((w) => w.type)).toEqual(['text/html', 'application/zip'])

  // 不是 HTML / zip
  // （alert 开着时页面停住，setFiles 要等它关掉：先挂好关它的处理）
  const chooser3 = page.waitForEvent('filechooser')
  const message = new Promise<string>((resolve) =>
    page.once('dialog', (d) => {
      resolve(d.message())
      d.dismiss()
    }),
  )
  await page.locator('[data-action="upload-artifact"]').click()
  await (await chooser3).setFiles({ name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# hi') })
  expect(await message).toContain('只能上传 .html 或 .zip 文件')
  expect(mock.writes.filter((w) => w.path.startsWith('/workspaces/w1/artifacts/import'))).toHaveLength(2)
})

test('改标题、全屏打开（/p/{id}/full 只有 iframe，桥照样通）、下载 zip、删除进回收站', async ({ page, context }) => {
  const a = mock.addArtifact('全屏看', [votePage('full')])
  await boot(page, `/p/${a.page.id}`)
  await expect(frameOf(page).locator('#status')).toHaveText('ready v1 light')

  // 标题：Esc 不存，回车存
  const title = page.locator('.art-title')
  await title.fill('不要这个')
  await title.press('Escape')
  await expect(title).toHaveValue('全屏看')
  expect(mock.writes.filter((w) => w.method === 'PATCH')).toEqual([])
  await title.fill('全屏看看')
  await title.press('Enter')
  await expect.poll(() => mock.writes.find((w) => w.method === 'PATCH' && w.path === `/pages/${a.page.id}`)?.body).toEqual({ title: '全屏看看' })
  await expect(page.locator(`.tree-row[data-page-id="${a.page.id}"]`)).toContainText('全屏看看')

  // 全屏
  await page.locator('[data-tool="more"]').click()
  const popup = context.waitForEvent('page')
  await page.getByRole('menuitem', { name: /在新标签页全屏打开/ }).click()
  const full = await popup
  await full.waitForLoadState()
  expect(new URL(full.url()).pathname).toBe(`/p/${a.page.id}/full`)
  const ff = full.frameLocator('iframe.art-frame')
  await expect(ff.locator('#status')).toHaveText('ready v1 light')
  await expect(full.locator('.sidebar')).toHaveCount(0)
  await expect(full.locator('.topbar')).toHaveCount(0)
  await ff.locator('#sushi').click()
  await expect(ff.locator('#status')).toHaveText('voted sushi')
  expect(mock.writes.some((w) => w.method === 'PUT' && w.body?.value?.pick === 'sushi')).toBe(true)
  const box = await full.locator('iframe.art-frame').boundingBox()
  expect(box!.width).toBeGreaterThan(1200)
  await full.close()

  // 下载 zip
  await page.locator('[data-tool="more"]').click()
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: '下载 zip' }).click()
  const dl = await download
  expect(dl.url()).toContain(`/api/v1/artifacts/${a.page.id}/archive.zip`)

  // 删除
  await page.locator('[data-tool="more"]').click()
  page.once('dialog', (d) => d.accept())
  await page.getByRole('menuitem', { name: '删除' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect.poll(() => mock.writes.some((w) => w.method === 'DELETE' && w.path === `/pages/${a.page.id}`)).toBe(true)
  await expect(page.locator(`.tree-row[data-page-id="${a.page.id}"]`)).toHaveCount(0)
})

test('分享：用现有的分享弹窗（作品没有“包括子页面”）', async ({ page }) => {
  const a = mock.addArtifact('分享我', [plainPage('s')])
  await boot(page, `/p/${a.page.id}`)
  await page.locator('[data-tool="share"]').click()
  const dlg = page.locator('.share-pop')
  await expect(dlg).toContainText('拿到链接的人不用登录就能打开')
  await expect(dlg).not.toContainText('包括子页面')
  await dlg.getByRole('button', { name: '公开这个作品' }).click()
  await expect(dlg.locator('input[readonly]')).toHaveValue(/\/s\/shr1$/)
  expect(mock.writes.some((w) => w.method === 'POST' && w.path === `/pages/${a.page.id}/share`)).toBe(true)
})

test.describe('手机', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('顶栏收起，评论栏是底部抽屉', async ({ page }) => {
    const a = mock.addArtifact('手机上看', [votePage('m')])
    mock.addThread(a.page.id, '在手机上看看', { author: CLAUDE })
    await boot(page, `/p/${a.page.id}`)
    await expect(frameOf(page).locator('#status')).toHaveText(/^ready v1/)
    await expect(page.locator('[data-tool="share"]')).toBeHidden()
    await expect(page.locator('.art-ver-rest')).toBeHidden()
    await page.locator('[data-tool="more"]').click()
    await expect(page.getByRole('menuitem', { name: '分享' })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.locator('[data-tool="comments"]').click()
    const drawer = page.locator('.oad-comments')
    await expect(drawer).toBeVisible()
    await page.waitForTimeout(300)
    const b = (await drawer.boundingBox())!
    expect(Math.round(b.y + b.height)).toBe(844)
    expect(b.width).toBe(390)
    expect(b.y).toBeGreaterThan(200)
    await page.screenshot({ path: shots + 'artifact-mobile.png' })
  })
})

test.describe('service worker', () => {
  test.use({ serviceWorkers: 'allow' })
  test('sw.js 不拦也不缓存 /c/ 和 /_oaa/', async ({ page, context }) => {
    // 这个测试要真的网络请求（route 拦不到 service worker 发的请求）：作品内容用 server.mjs 的兜底
    await context.unrouteAll({ behavior: 'ignoreErrors' })
    await page.goto('/')
    await page.waitForFunction(async () => {
      const r = await navigator.serviceWorker.getRegistration()
      return !!r?.active && !!navigator.serviceWorker.controller
    }, null, { timeout: 15_000 })
    await page.evaluate(async () => {
      const f = document.createElement('iframe')
      f.setAttribute('sandbox', 'allow-scripts')
      f.src = '/c/SWTEST/index.html'
      document.body.append(f)
      await new Promise((r) => (f.onload = r))
      const g = document.createElement('iframe')
      g.src = '/c/SWTEST2/index.html'
      document.body.append(g)
      await new Promise((r) => (g.onload = r))
      await fetch('/c/SWTEST/__oaa/runtime.js')
      await fetch('/_oaa/runtime.js')
      await fetch('/_oaa/host.js')
    })
    // 给 service worker 一点时间（它存缓存是异步的）
    await page.waitForTimeout(500)
    const cached = await page.evaluate(async () => {
      const out: string[] = []
      for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(k + ' ' + new URL(r.url).pathname)
      const shell = (await caches.keys()).find((k) => k.startsWith('oad-shell-'))
      const home = shell ? await (await caches.open(shell)).match('/') : undefined
      return { out, shell, home: home ? await home.text() : '' }
    })
    expect(cached.shell).toBe('oad-shell-v3')
    expect(cached.out.filter((u) => /\s\/(c|_oaa)\//.test(u))).toEqual([])
    expect(cached.home).not.toContain('ARTIFACT-CONTENT')
    expect(cached.home).toContain('<div id="root">')
  })
})
