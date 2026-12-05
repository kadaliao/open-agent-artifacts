// M2 的网页部分（docs/m2-contract.md §6、§7）的端到端测试，不要 Rust 服务器：接口用 route 模拟、room 的 WebSocket 用
// routeWebSocket 接到内存里的房间（artifact-mock.ts），作品页面里是真的 runtime.js。事件流由 e2e-mock/server.mjs 推。
//   - 顶栏正在看的人：两个人（两个浏览器上下文）进同一个房间，同一个人两个标签页只算一次、自己不显示，多了 +N，换版本不闪；
//   - 评论栏里页面发来的请求：“来自页面”、请求内容，agent 解决后“已完成”；
//   - 更多 → 能力；
//   - SSE 的 artifact.db、db.changed 推到页面。
// 截图放在 apps/web/e2e-results/。
import { expect, test, type Frame, type FrameLocator, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { agentPage, ArtifactMock, BOB, CLAUDE, dbPage, plainPage, roomPage } from './artifact-mock'

const shots = fileURLToPath(new URL('../e2e-results/', import.meta.url))
mkdirSync(shots, { recursive: true })

let mock: ArtifactMock

test.beforeEach(async ({ context, baseURL }) => {
  mock = new ArtifactMock(baseURL!)
  await mock.install(context)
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

/** 盯着顶栏上某个人的头像：它不见了（哪怕一下）就记一次 */
async function watchFace(page: Page, personId: string) {
  await page.evaluate((id) => {
    const w = window as any
    w.__gone = 0
    const sel = `[data-tool="viewers"] [data-person="${id}"]`
    new MutationObserver(() => {
      if (!document.querySelector(sel)) w.__gone++
    }).observe(document.body, { childList: true, subtree: true })
  }, personId)
}
const goneCount = (page: Page) => page.evaluate(() => (window as any).__gone as number)

test('顶栏显示正在看的人：两个人进同一个房间；同一个人两个标签页只算一次、自己不显示；多了 +N；换版本不闪；没声明 room 不显示', async ({ page, context, browser, baseURL }) => {
  const a = mock.addArtifact('一起看', [roomPage('room-v1')], { capabilities: { user: {}, room: {} } })
  const plain = mock.addArtifact('不开房间', [plainPage('plain')])

  // 我：两个标签页
  await boot(page, `/p/${a.page.id}`)
  await expect(frameOf(page).locator('#status')).toHaveText('in room as 测试用户')
  const tab2 = await context.newPage()
  await boot(tab2, `/p/${a.page.id}`)
  await expect(frameOf(tab2).locator('#status')).toHaveText('in room as 测试用户')

  // Bob：另一个浏览器（另一个人）
  const ctxB = await browser.newContext({ baseURL, locale: 'zh-CN', viewport: { width: 1320, height: 860 }, serviceWorkers: 'block' })
  await mock.install(ctxB, { me: BOB })
  const bob = await ctxB.newPage()
  await boot(bob, `/p/${a.page.id}`)
  await expect(frameOf(bob).locator('#status')).toHaveText('in room as Bob')

  // 房间里三条连接：顶栏和页面共用宿主的那一条（每个标签页一条）
  expect(mock.room.count(a.page.id)).toBe(3)
  await expect(frameOf(bob).locator('#peers li')).toHaveText(['测试用户', '测试用户', 'Bob (me)'])

  // Bob 那边：我开了两个标签页，只显示一次；不显示他自己；人数算上自己
  const bv = bob.locator('[data-tool="viewers"]')
  await expect(bv.locator('.avatar')).toHaveCount(1)
  await expect(bv.locator('.avatar')).toHaveAttribute('title', '测试用户')
  await expect(bv).toHaveAttribute('aria-label', '2 人正在看')
  // 我这边：只有 Bob
  const mv = page.locator('[data-tool="viewers"]')
  await expect(mv.locator('.avatar')).toHaveCount(1)
  await expect(mv.locator('.avatar')).toHaveAttribute('title', 'Bob')
  await expect(mv.locator('.avatar')).toHaveText('B')

  // 人多了：最多 5 个头像，多的 +N（悬停看名字）；agent 是 ✦
  for (const [id, name] of [['u3', 'Cat'], ['u4', 'Dan'], ['u5', 'Eve'], ['u6', 'Fay'], ['u7', 'Gus']]) mock.room.ghost(a.page.id, { id, name, kind: 'user' })
  mock.room.ghost(a.page.id, CLAUDE)
  await expect(mv.locator('.avatar:not(.is-more)')).toHaveCount(5)
  await expect(mv.locator('.avatar.is-more')).toHaveText('+2')
  await expect(mv.locator('.avatar.is-more')).toHaveAttribute('title', '还有 Gus和Claude')
  await expect(mv).toHaveAttribute('aria-label', '8 人正在看')
  await expect(mv.locator('.avatar').first()).toHaveAttribute('title', 'Bob')
  await page.waitForTimeout(250)
  await page.screenshot({ path: shots + 'artifact-viewers.png' })
  await page.locator('.art-topbar').screenshot({ path: shots + 'artifact-viewers-topbar.png' })
  // 手机宽度（我的第三个标签页）：头像只留两个（和文档页一样），顶栏不撑破
  const phone = await context.newPage()
  await phone.setViewportSize({ width: 390, height: 844 })
  await boot(phone, `/p/${a.page.id}`)
  const pv = phone.locator('[data-tool="viewers"]')
  await expect(pv.locator('.avatar')).toHaveCount(6)
  await expect(pv.locator('.avatar:visible')).toHaveCount(2)
  expect(await phone.locator('.art-topbar').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expect(phone.locator('.art-title')).toBeVisible()
  await phone.waitForTimeout(250)
  await phone.locator('.art-topbar').screenshot({ path: shots + 'artifact-viewers-mobile.png' })
  await phone.close()
  mock.room.clearGhosts(a.page.id)
  await expect(mv.locator('.avatar')).toHaveCount(1)

  // 换版本不闪：我只留一个标签页，换到新版本（旧宿主的房间连接断开、新宿主重新连）。
  // Bob 那边我“走了又回来”，头像一直在；我这边 Bob 一直在
  // （在应用里点到别的页面：作品页卸载、宿主关掉房间连接）
  await tab2.locator(`.tree-row[data-page-id="${plain.page.id}"]`).click()
  await expect.poll(() => mock.room.count(a.page.id)).toBe(2)
  await watchFace(bob, 'u1')
  await watchFace(page, 'u2')
  mock.publish(a.page.id, roomPage('room-v2'))
  await mock.emit('artifact.version', { page_id: a.page.id, seq: 2, author: CLAUDE })
  await page.locator('.art-newer').getByRole('button', { name: '刷新', exact: true }).click()
  await expect(frameOf(page).locator('#ver')).toHaveText('room-v2')
  await expect(frameOf(page).locator('#status')).toHaveText('in room as 测试用户')
  // 房间里还是两条（旧的那条关掉了）
  await expect.poll(() => mock.room.count(a.page.id)).toBe(2)
  await page.waitForTimeout(2000)
  expect(await goneCount(bob)).toBe(0)
  expect(await goneCount(page)).toBe(0)
  await expect(bv.locator('.avatar')).toHaveCount(1)
  await expect(mv.locator('.avatar')).toHaveCount(1)

  // Bob 走了：我这边过一会儿去掉（整个头像组都没了）
  await bob.locator(`.tree-row[data-page-id="${plain.page.id}"]`).click()
  await expect.poll(() => mock.room.count(a.page.id)).toBe(1)
  await expect(mv).toHaveCount(0)
  await ctxB.close()

  // 没声明 room：顶栏没有头像，也不开房间连接
  await page.goto(`/p/${plain.page.id}`)
  await expect(frameOf(page).locator('#status')).toHaveText('ready v1 live')
  await page.waitForTimeout(300)
  await expect(page.locator('[data-tool="viewers"]')).toHaveCount(0)
  expect(mock.room.opened.filter((id) => id === plain.page.id)).toEqual([])
  expect(mock.unknown).toEqual([])
})

test('页面发来的请求出现在评论栏里：“来自页面”、请求内容；agent 回复并解决后显示“已完成”，页面的 requests() 跟着变', async ({ page }) => {
  const a = mock.addArtifact('叫 agent', [agentPage], { capabilities: { agent: {}, comments: {} } })
  mock.addThread(a.page.id, '这张卡片颜色太淡', { anchor: { data: { label: '第三张卡片' } }, author: CLAUDE })
  await boot(page, `/p/${a.page.id}`)
  const f = frameOf(page)
  // ArtifactView.agent 交给了宿主：页面拿到 agent，知道交给谁
  await expect(f.locator('#status')).toHaveText('ready Claude')

  await f.locator('#send').click()
  await expect(f.locator('.req')).toHaveText(['把标题改成蓝色 · open'])
  const sent = mock.writes.find((w) => w.method === 'POST' && w.path === `/pages/${a.page.id}/comments`)!
  expect(sent.body).toEqual({ body: '把标题改成蓝色', anchor: { data: { kind: 'request', data: { color: 'blue' } } } })

  await page.locator('[data-tool="comments"]').click()
  const panel = page.locator('.oad-comments')
  const threads = panel.locator('.oad-thread:not(.oad-thread-new)')
  await expect(threads).toHaveCount(2)
  const req = panel.locator(`.oad-thread[data-thread-id="${mock.threads.get(a.page.id)![1].id}"]`)
  // “来自页面”和锚点摘要放在同一行；摘要是请求带的 data；请求内容是第一条评论（看页面的人发的）
  await expect(req.locator('.oad-thread-tag')).toHaveText('来自页面')
  await expect(req.locator('.oad-thread-quote.oad-is-anchor')).toHaveText('{"color":"blue"}')
  await expect(req.locator('.oad-comment-body').first()).toHaveText('把标题改成蓝色')
  await expect(req.locator('.oad-comment-author').first()).toHaveText('测试用户')
  // 普通评论照旧：没有标记，摘要是页面存的 label
  const plain = threads.filter({ hasText: '这张卡片颜色太淡' })
  await expect(plain.locator('.oad-thread-tag')).toHaveCount(0)
  await expect(plain.locator('.oad-thread-quote.oad-is-anchor')).toHaveText('第三张卡片')
  await page.waitForTimeout(200)
  await page.screenshot({ path: shots + 'artifact-request.png' })

  // agent 回复、标成已解决（工作区事件推过来）：页面里的状态变成 done，评论栏里挪到“已解决”，标“已完成”
  await mock.reply(mock.threads.get(a.page.id)![1].id, '已经改成蓝色了，发了 v2。', { author: CLAUDE, resolve: true })
  await expect(f.locator('.req')).toHaveText(['把标题改成蓝色 · done · Claude：已经改成蓝色了，发了 v2。'])
  await expect(threads).toHaveCount(1)
  await panel.getByRole('tab', { name: /已解决/ }).click()
  const done = panel.locator('.oad-thread.oad-is-resolved')
  await expect(done).toHaveCount(1)
  await expect(done.locator('.oad-thread-tag')).toHaveText('来自页面 · 已完成')
  await expect(done).toContainText('已经改成蓝色了')
  await page.waitForTimeout(200)
  await page.screenshot({ path: shots + 'artifact-request-done.png' })
  expect(mock.unknown).toEqual([])
})

test('更多 → 能力：只读列表，每个能力一句说明（集合和规则、库名、agent、模型能不能用）', async ({ page }) => {
  const board = mock.addDatabase('任务库')
  const a = mock.addArtifact('能力很多', [plainPage('caps')], {
    capabilities: {
      user: {},
      state: {},
      db: { collections: { signups: { read: 'all', write: 'own' }, feedback: { read: 'own', write: 'own' } } },
      room: {},
      databases: { ids: [board.page.id, 'db-gone'], write: false },
      agent: { name: 'Claude' },
      sample: {},
      telepathy: {},
    },
  })
  await boot(page, `/p/${a.page.id}`)
  await expect(frameOf(page).locator('#status')).toHaveText('ready v1 live')
  await page.locator('[data-tool="more"]').click()
  await page.getByRole('menuitem', { name: '能力' }).click()
  const pop = page.locator('.art-caps')
  await expect(pop).toBeVisible()
  await expect(page.locator('.art-menu')).toHaveCount(0)
  await expect(pop.locator('.art-cap')).toHaveCount(8)
  expect(await pop.locator('.art-cap').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.cap))).toEqual(['user', 'state', 'db', 'room', 'databases', 'agent', 'sample', 'telepathy'])
  const cap = (n: string) => pop.locator(`.art-cap[data-cap="${n}"]`)
  await expect(cap('user').locator('.art-cap-title')).toHaveText('看的人')
  await expect(cap('db').locator('.art-cap-lines li')).toHaveText([
    'signups能看作品的人都能读；谁都能新建，只能改、删自己建的',
    'feedback只能读自己建的（有编辑权限的人能读全部）；谁都能新建，只能改、删自己建的',
  ])
  await expect(cap('databases').locator('.art-cap-text')).toContainText('只读')
  await expect(cap('databases').locator('.art-cap-lines li')).toHaveText([`任务库${board.page.id}`, 'db-gone'])
  await expect(cap('agent').locator('.art-cap-text')).toContainText('交给 Claude')
  await expect(cap('agent').locator('.art-cap-note')).toHaveCount(0)
  await expect(cap('sample').locator('.art-cap-note')).toHaveText('服务器没配置模型，现在用不了。')
  await expect(cap('telepathy').locator('.art-cap-text')).toHaveText('这个版本的网页不认识这个能力。')
  await page.waitForTimeout(200)
  await page.screenshot({ path: shots + 'artifact-capabilities.png' })
  await cap('telepathy').scrollIntoViewIfNeeded()
  await pop.screenshot({ path: shots + 'artifact-capabilities-end.png' })
  // 只读：没有能改的东西；Esc 收起
  await expect(pop.locator('input, textarea, select, button')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)

  // 没声明能力的作品
  const bare = mock.addArtifact('什么都没有', [plainPage('bare')], { capabilities: {} })
  await page.goto(`/p/${bare.page.id}`)
  await page.locator('[data-tool="more"]').click()
  await page.getByRole('menuitem', { name: '能力' }).click()
  await expect(page.locator('.art-caps')).toContainText('这个作品没有声明能力')
  await expect(page.locator('.art-caps .art-cap')).toHaveCount(0)
})

test('SSE 的 artifact.db 推到页面的集合订阅（宿主自己取行）；db.changed 推到订阅了那个库的页面', async ({ page }) => {
  const board = mock.addDatabase('任务库')
  const a = mock.addArtifact('报名', [dbPage(board.page.id)], {
    capabilities: { db: { collections: { signups: { read: 'all', write: 'own' } } }, databases: { ids: [board.page.id] } },
  })
  mock.putRow(a.page.id, 'signups', 'r1', { name: 'Bob', size: 'M' }, BOB)
  await boot(page, `/p/${a.page.id}`)
  const f = frameOf(page)
  await expect(f.locator('#status')).toHaveText('ready 任务库')
  const frame = await artifactFrame(page)

  // 别人报了名：事件里只有行号，宿主 GET 那一行再推给页面
  await mock.emit('artifact.db', { page_id: a.page.id, collection: 'signups', id: 'r1', rev: 1, by: BOB })
  await expect(f.locator('.change')).toHaveText(['row r1 {"name":"Bob","size":"M"} rev 1 by Bob'])
  expect(mock.reads).toContain(`/artifacts/${a.page.id}/db/signups/r1`)
  // 同一个 rev 再来一次：不再取、不再推；别的作品的、没订阅的集合不推
  await mock.emit('artifact.db', { page_id: a.page.id, collection: 'signups', id: 'r1', rev: 1, by: BOB })
  await mock.emit('artifact.db', { page_id: 'other', collection: 'signups', id: 'r9', rev: 1, by: BOB })
  await mock.emit('artifact.db', { page_id: a.page.id, collection: 'secret', id: 'x', rev: 1, by: BOB })
  // 改了：新的 rev
  mock.putRow(a.page.id, 'signups', 'r1', { name: 'Bob', size: 'L' }, BOB)
  await mock.emit('artifact.db', { page_id: a.page.id, collection: 'signups', id: 'r1', rev: 2, by: BOB })
  await expect(f.locator('.change').nth(1)).toHaveText('row r1 {"name":"Bob","size":"L"} rev 2 by Bob')
  // 删了
  await mock.emit('artifact.db', { page_id: a.page.id, collection: 'signups', id: 'r1', rev: 3, deleted: true, by: BOB })
  await expect(f.locator('.change').nth(2)).toHaveText('row r1 deleted by Bob')
  expect(mock.reads.filter((p) => p === `/artifacts/${a.page.id}/db/signups/r1`)).toHaveLength(2)
  expect(mock.reads.some((p) => p.includes('/db/secret') || p.includes('/db/signups/r9'))).toBe(false)

  // 工作区数据库变了：订阅了这个库的页面收到 { seq }；别的库、旧的 seq 不推
  await mock.emit('db.changed', { db_id: board.page.id, seq: 7 })
  await expect(f.locator('.change').nth(3)).toHaveText('database seq 7')
  await mock.emit('db.changed', { db_id: 'other-db', seq: 8 })
  await mock.emit('db.changed', { db_id: board.page.id, seq: 7 })
  await mock.emit('db.changed', { db_id: board.page.id, seq: 9 })
  await expect(f.locator('.change').nth(4)).toHaveText('database seq 9')
  await page.waitForTimeout(200)
  expect(await frame.evaluate(() => (window as any).dbChanges.map((c: any) => c.seq))).toEqual([7, 9])
  expect(await frame.evaluate(() => (window as any).rowChanges.length)).toBe(3)
  await page.screenshot({ path: shots + 'artifact-db-events.png' })
  expect(mock.unknown).toEqual([])
})
