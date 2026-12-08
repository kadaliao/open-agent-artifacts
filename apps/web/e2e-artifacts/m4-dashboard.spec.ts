// M4 验收（docs/m4-contract.md §3、§7）：数据看板 dashboard，真服务器 + 真浏览器，录屏。
// 1. 测试先用 MCP 建两个库（销售线索、客户反馈）写进几十行；agent describe_type，再 create_from_type（带 capabilities 列出库和作品数据），
//    用 artifact_db 写外呼量；网页打开：12 个部件都算出来，数对得上，没有页面报错，亮色、暗色各截一张。
// 2. 每个数都有来源：点 KPI 的数看到库名、筛选、聚合、行数和“打开数据库”；直接写的数看到出处；悬停柱子看到值和来源。
// 3. 实时：改库里的一行、往作品数据里加一行，几秒内数字和图跟上。
// 4. 网页上改：标题、部件标题、说明、换图表类型、改宽度、拖动排序、删部件 → 出新版本；agent 读到；另一个浏览器里的只读成员同时看到。
// 5. 只读成员：没有编辑入口；能看数据表、能导出 PNG 和 CSV。
// 6. 公开链接：库来源的部件显示“登录后才能看”，直接写的数和公开可读的作品数据照常显示。
// 7. 公开链接带子页面、库也在分享里：销售线索的部件照常算出来（只读），不在分享里的客户反馈还是“登录后才能看”；能导出；
//    页面只发查询，不写东西。
// 8. 公开链接实时更新（0.6）：访客开着页面，管理员改了库里的一行、往作品数据里加了一行、发了新版本，访客的看板
//    几秒内跟上，不用刷新（页面没有重新加载）；事件流里没有值、没有是谁。
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type BrowserContext, type BrowserContextOptions, type FrameLocator, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ADMIN } from '../playwright.artifacts.config'
import { frame, idOf, invite, login, makeAgent, recordContext, stopRecordings, waitForFrameInput, type Mcp } from './helpers'

// 录屏：每个浏览器上下文（管理员、只读成员、访客）打开的页面都录下来，存在 test-results/m4-dashboard-video/
// （helpers.recordContext，用系统的 ffmpeg；没有就不录）。
const SIZE = { width: 1320, height: 900 }
const videos = () => join(test.info().project.outputDir, 'm4-dashboard-video')
async function newContext(browser: Browser, who: string, opts: BrowserContextOptions = {}) {
  const ctx = await browser.newContext({ viewport: SIZE, locale: 'zh-CN', ...opts })
  recordContext(ctx, videos(), who)
  return ctx
}

type Row = Record<string, string | number>
const fx = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/m4/dashboard.json', import.meta.url)), 'utf8'))
const leads: Row[] = fx.databases.leads.rows
const feedback: Row[] = fx.databases.feedback.rows

/** 相对今天的天数 → YYYY-MM-DD（本地日期，和服务器、页面一致） */
const day = (off: number) => {
  const d = new Date()
  d.setDate(d.getDate() + off)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const withDates = (rows: Row[], dates: string[]) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, dates.includes(k) ? day(v as number) : v])))
const yuan = (n: number) => '¥' + n.toLocaleString('en-US')
const sum = (rows: Row[], k: string) => rows.reduce((a, r) => a + (r[k] as number), 0)

// 从 fixture 算出应有的数（独立于页面的算法）
const won = leads.filter((r) => r['阶段'] === '成交')
const won7 = won.filter((r) => (r['签约日期'] as number) >= -6)
const byOwner = new Map<string, number>()
for (const r of won) byOwner.set(r['负责人'] as string, (byOwner.get(r['负责人'] as string) ?? 0) + (r['金额'] as number))
const topOwner = [...byOwner.entries()].sort((a, b) => b[1] - a[1])[0]

let admin: APIRequestContext
let member: APIRequestContext
let mcp: Mcp
let ws = ''
let id = ''
let leadsId = ''
let feedbackId = ''
let leadRowIds: string[] = []
let adminCtx: BrowserContext
let memberCtx: BrowserContext
let sharedUrl = ''

let apage: Page
let mpage: Page

const card = (f: FrameLocator, w: string) => f.locator(`.card[data-widget="${w}"]`)

async function openDash(ctx: BrowserContext, artifact: string) {
  const page = await ctx.newPage()
  await page.goto(`/p/${artifact}`)
  await expect(frame(page).locator('html[data-dash="ready"]')).toBeAttached({ timeout: 20_000 })
  // 沙箱 iframe 刚画出来时浏览器的命中测试还没更新：等它真能收到鼠标事件（helpers.waitForFrameInput）
  await waitForFrameInput(page)
  return page
}

/** 元素的位置（卡片重画的一瞬间可能拿不到，等一下） */
async function boxOf(l: Locator) {
  let b: Awaited<ReturnType<Locator['boundingBox']>> = null
  await expect.poll(async () => (b = await l.boundingBox())).not.toBeNull()
  return b!
}

/** 把整张看板截下来：视口撑到 iframe 内容的高度 */
async function fullShot(page: Page, f: FrameLocator, iframe: string, name: string) {
  const h = await f.locator('body').evaluate((b) => b.scrollHeight)
  const top = (await page.locator(iframe).boundingBox())!.y
  await page.setViewportSize({ width: 1320, height: Math.ceil(Math.min(5000, h + top + 8)) })
  await page.waitForTimeout(400)
  const path = test.info().outputPath(name)
  await page.screenshot({ path })
  await test.info().attach(name, { path, contentType: 'image/png' })
  await page.setViewportSize({ width: 1320, height: 900 })
}

/** agent 读到的内容文件 */
async function readContent() {
  const r = await mcp.call('read_artifact', { artifact_id: id })
  expect(r.isError, r.text).toBeFalsy()
  const at = r.text.indexOf('## content/dashboard.json')
  expect(at, r.text).toBeGreaterThanOrEqual(0)
  return JSON.parse(r.text.slice(r.text.indexOf('\n', at) + 1))
}

/** 打开卡片菜单，点一项 */
async function menu(f: FrameLocator, w: string, action: string) {
  await card(f, w).hover()
  await card(f, w).locator('.menu-btn').click()
  await f.locator(`.menu-pop [data-action="${action}"]`).click()
}

test.describe.serial('M4 数据看板验收', () => {
  test.beforeAll(async ({ browser, baseURL }) => {
    admin = await pwRequest.newContext({ baseURL })
    await login(admin, ADMIN.email, ADMIN.password)
    ws = (await (await admin.get('/api/v1/me')).json()).workspaces[0].id
    member = await invite(admin, baseURL, ws, 'qian@example.com', '小钱')
    mcp = (await makeAgent(admin, baseURL, ws, 'Analyst')).mcp
    adminCtx = await newContext(browser, '1-管理员', { storageState: await admin.storageState() })
    memberCtx = await newContext(browser, '2-只读成员', { storageState: await member.storageState() })
  })

  test.afterAll(async () => {
    await stopRecordings()
    await adminCtx?.close()
    await memberCtx?.close()
  })

  test('1. 建库写数据；agent 看说明、带 capabilities 建看板、写作品数据；网页打开都算出来，亮暗各截一张', async () => {
    // 库：测试先建好并写入数据（agent 平时也是这么做的）
    const ids: Record<string, string> = {}
    for (const [key, db] of Object.entries<any>(fx.databases)) {
      const made = await mcp.call('db_create', { title: db.title, props: db.props })
      expect(made.isError, made.text).toBeFalsy()
      ids[key] = /db_id: (\S+)/.exec(made.text)![1]
      const added = await mcp.call('db_add', { db_id: ids[key], rows: withDates(db.rows, db.dates) })
      expect(added.isError, added.text).toBeFalsy()
      const rowIds = [...added.text.matchAll(/^- (\S+)$/gm)].map((m) => m[1])
      expect(rowIds).toHaveLength(db.rows.length)
      if (key === 'leads') leadRowIds = rowIds
    }
    leadsId = ids.leads
    feedbackId = ids.feedback

    // agent：先看说明，再按说明写内容、列出要读的库和作品数据
    const desc = await mcp.call('describe_type', { type: 'dashboard' })
    expect(desc.isError, desc.text).toBeFalsy()
    expect(desc.text).toContain('content/dashboard.json')
    expect(desc.text).toContain('"databases": { "ids"')
    expect(desc.text).toContain('artifact_db')
    let content = JSON.stringify(fx.artifact.content)
    for (const [k, v] of Object.entries(ids)) content = content.replaceAll(`{{${k}}}`, v)
    const made = await mcp.call('create_from_type', {
      type: 'dashboard',
      title: fx.artifact.title,
      files: [{ path: 'content/dashboard.json', content }],
      capabilities: {
        databases: { ids: [leadsId, feedbackId] },
        db: { collections: Object.fromEntries(Object.entries<any>(fx.collections).map(([k, c]) => [k, c.rules])) },
      },
    })
    expect(made.isError, made.text).toBeFalsy()
    id = idOf(made.text)
    for (const [name, col] of Object.entries<any>(fx.collections))
      for (const row of withDates(col.rows, col.dates)) {
        const r = await mcp.call('artifact_db', { artifact_id: id, action: 'insert', collection: name, data: row })
        expect(r.isError, r.text).toBeFalsy()
      }

    // 网页：12 个部件都算出来
    apage = await openDash(adminCtx, id)
    const f = frame(apage)
    await expect(f.locator('.card')).toHaveCount(fx.artifact.content.widgets.length)
    await expect(f.locator('.card[data-state="error"], .card[data-state="invalid"], .card[data-state="denied"], .card[data-state="nocap"], .card[data-state="locked"]')).toHaveCount(0)
    await expect(f.locator('#title')).toHaveText('销售周报')
    // 数对得上（KPI 的 title 是不缩写的值）
    await expect(card(f, 'won-7d').locator('.kpi-value')).toHaveAttribute('title', yuan(sum(won7, '金额')))
    await expect(card(f, 'won-7d').locator('.kpi-value')).toHaveText(`¥${(sum(won7, '金额') / 1e4).toFixed(1)}万`)
    await expect(card(f, 'win-rate').locator('.kpi-value')).toHaveText(`${((won.length / leads.filter((r) => ['成交', '流失'].includes(r['阶段'] as string)).length) * 100).toFixed(1)}%`)
    await expect(card(f, 'nps').locator('.kpi-value')).toHaveText('42')
    await expect(card(f, 'fb-score').locator('.kpi-value')).toHaveText(`${(sum(feedback, '评分') / feedback.length).toFixed(1)} / 5`)
    await expect(card(f, 'by-owner').locator('path.mk')).toHaveCount(byOwner.size)
    await expect(card(f, 'calls').locator('path.ln')).toHaveCount(5)
    await expect(card(f, 'fb-cat').locator('.dn-total')).toHaveText(String(feedback.length))
    await expect(card(f, 'recent-won').locator('tbody tr')).toHaveCount(6)
    await expect(card(f, 'recent-won').locator('tbody tr').first().locator('td').first()).toHaveText(won.find((r) => r['签约日期'] === 0)!['名称'] as string)
    await expect(card(f, 'notes').locator('.md li')).toHaveCount(3)
    // 作品页的“页面报错”是空的
    await expect(apage.locator('.art-errors-btn')).toHaveCount(0)

    await fullShot(apage, f, 'iframe.art-frame', 'dashboard-light.png')
    await apage.emulateMedia({ colorScheme: 'dark' })
    await expect(f.locator('html[data-theme="dark"]')).toBeAttached()
    await fullShot(apage, f, 'iframe.art-frame', 'dashboard-dark.png')
    await apage.emulateMedia({ colorScheme: 'light' })
    await expect(f.locator('html[data-theme="light"]')).toBeAttached()
  })

  test('2. 每个数都有来源：库名、筛选、聚合、行数、打开数据库；直接写的数有出处；悬停看到值', async () => {
    const f = frame(apage)
    await card(f, 'won-7d').locator('.kpi-value').click()
    const pop = f.locator('.src-pop')
    await expect(pop).toContainText('来自数据库「销售线索」 · 筛选 阶段 = 成交 且 签约日期 在过去 6 天内 · 求和 金额 · ' + won7.length + ' 行')
    await expect(pop).toContainText(yuan(sum(won7, '金额')))
    await expect(pop).toContainText('比前 7 天')
    await expect(pop.locator('.open-link')).toHaveAttribute('href', new RegExp(`/p/${leadsId}$`))
    await apage.keyboard.press('Escape')
    await expect(pop).toHaveCount(0)

    // 来源标记：作品数据、直接写的数
    await card(f, 'calls').locator('.src-btn').click()
    await expect(pop).toContainText('来自作品数据「calls」')
    await apage.keyboard.press('Escape')
    await card(f, 'nps').locator('.src-btn').click()
    await expect(pop).toContainText('2026 Q4 客户调研（n = 186）')
    await expect(pop.locator('a.open-link')).toHaveAttribute('href', 'https://example.com/research/q4-survey')
    await apage.keyboard.press('Escape')

    // 悬停柱子：值和来源；点开：是哪些行
    await card(f, 'by-owner').locator('.hit').first().hover()
    await expect(f.locator('.tip')).toContainText(topOwner[0])
    await expect(f.locator('.tip')).toContainText(yuan(topOwner[1]))
    await expect(f.locator('.tip')).toContainText('销售线索')
    await card(f, 'by-owner').locator('.hit').first().click()
    await expect(pop).toContainText(`负责人 = ${topOwner[0]}`)
    await expect(pop.locator('.rows li')).toHaveCount(Math.min(8, won.filter((r) => r['负责人'] === topOwner[0]).length))
    await apage.keyboard.press('Escape')
  })

  test('3. 实时：改库里的一行、往作品数据里加一行，几秒内跟上', async () => {
    const f = frame(apage)
    const i = leads.findIndex((r) => r['阶段'] === '线索')
    const lead = leads[i]
    const t0 = Date.now()
    const r = await mcp.call('db_update', { rows: [{ row_id: leadRowIds[i], set: { 阶段: '成交', 签约日期: day(0) } }] })
    expect(r.isError, r.text).toBeFalsy()
    await expect(card(f, 'won-7d').locator('.kpi-value')).toHaveAttribute('title', yuan(sum(won7, '金额') + (lead['金额'] as number)), { timeout: 10_000 })
    console.log(`库改了一行 → 看板跟上：${Date.now() - t0} ms`)
    await expect(card(f, 'recent-won').locator('.foot')).toContainText(`共 ${won.length + 1} 行`)
    await expect(f.locator('#updated')).toContainText('数据更新于')

    // 作品数据：王芳最近一周补录了一批外呼，那一周的和跟着变（悬停最后一个点看到新的和）
    const calls: Row[] = fx.collections.calls.rows
    const lastWeek = Math.max(...calls.map((r) => r.week as number))
    const was = sum(calls.filter((r) => r.week === lastWeek && r.rep === '王芳'), 'calls')
    const t1 = Date.now()
    const ins = await mcp.call('artifact_db', { artifact_id: id, action: 'insert', collection: 'calls', data: { week: day(lastWeek), rep: '王芳', calls: 30, connected: 12 } })
    expect(ins.isError, ins.text).toBeFalsy()
    const hitX = card(f, 'calls').locator('rect.hit-x')
    await hitX.scrollIntoViewIfNeeded()
    await expect
      .poll(
        async () => {
          const b = await hitX.boundingBox() // 图正在重画时可能一瞬间拿不到，下一轮再试
          if (!b) return ''
          await apage.mouse.move(b.x + b.width - 2, b.y + b.height / 2)
          return (await f.locator('.tip').textContent()) ?? ''
        },
        { timeout: 10_000, intervals: [100] },
      )
      .toMatch(new RegExp(`王芳\\s*${was + 30}\\b`))
    console.log(`作品数据加了一行 → 看板跟上：${Date.now() - t1} ms`)
    await expect(f.locator('.tip')).toContainText(/\d+ 行 · 求和 calls · calls/)
    await expect(card(f, 'calls').locator('path.ln')).toHaveCount(5)
    await apage.mouse.move(5, 5)
  })

  test('4. 网页上改：标题、部件标题、说明、换图表、改宽度、拖动排序、删部件；agent 读到，另一个浏览器同时看到', async () => {
    mpage = await openDash(memberCtx, id)
    const m = frame(mpage)
    const f = frame(apage)
    const before = (await (await admin.get(`/api/v1/artifacts/${id}`)).json()).live_version

    // 标题
    await f.locator('#title').click()
    await apage.keyboard.press('ControlOrMeta+a')
    await apage.keyboard.type('销售周报（第 49 周）')
    await apage.keyboard.press('Enter')
    // 部件标题
    await card(f, 'by-owner').locator('.card-title').click()
    await apage.keyboard.press('ControlOrMeta+a')
    await apage.keyboard.type('各负责人成交额（全部）')
    await apage.keyboard.press('Enter')
    // 说明（菜单里加）
    await menu(f, 'pipeline', 'note')
    await expect(card(f, 'pipeline').locator('.card-note')).toBeFocused()
    await apage.keyboard.type('按线索现在所处的阶段统计')
    await apage.keyboard.press('Enter')
    // 换图表类型、改宽度
    await menu(f, 'by-owner', 'kind-line')
    await expect(card(f, 'by-owner')).toHaveAttribute('data-kind', 'line')
    await expect(card(f, 'by-owner').locator('path.ln')).toHaveCount(1)
    await menu(f, 'fb-cat', 'width-6')
    await expect(card(f, 'fb-cat')).toHaveCSS('grid-column-start', 'span 6')
    // 拖动：NPS 拖到最前面
    await card(f, 'nps').hover()
    const grip = await boxOf(card(f, 'nps').locator('.grip'))
    const target = await boxOf(card(f, 'won-7d'))
    await apage.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await apage.mouse.down()
    await apage.mouse.move(grip.x - 40, grip.y + 10, { steps: 4 })
    await apage.mouse.move(target.x + 12, target.y + target.height / 2, { steps: 12 })
    await apage.mouse.up()
    await expect(f.locator('.card').first()).toHaveAttribute('data-widget', 'nps')
    // 删部件（有撤销提示）
    await menu(f, 'fb-score', 'delete')
    await expect(card(f, 'fb-score')).toHaveCount(0)
    await expect(f.locator('.k-toast').last()).toContainText(/已删除“客户反馈平均分”，(⌘|Ctrl\+)Z 撤销/)

    // 存下来：出了新版本，agent 读到的文件里都有（服务器按 schema.json 校验过才收）
    await expect
      .poll(
        async () => {
          const c = await readContent()
          const w = (x: string) => c.widgets.find((y: any) => y.id === x)
          return [c.title, w('by-owner')?.title, w('by-owner')?.kind, w('pipeline')?.note, w('fb-cat')?.w, c.widgets[0].id, !!w('fb-score'), c.widgets.length]
        },
        { timeout: 15_000 },
      )
      .toEqual(['销售周报（第 49 周）', '各负责人成交额（全部）', 'line', '按线索现在所处的阶段统计', 6, 'nps', false, fx.artifact.content.widgets.length - 1])
    const after = (await (await admin.get(`/api/v1/artifacts/${id}`)).json()).live_version
    expect(after).toBeGreaterThan(before)

    // 另一个浏览器（只读成员）同时开着：都看到了
    await expect(m.locator('#title')).toHaveText('销售周报（第 49 周）')
    await expect(card(m, 'by-owner')).toHaveAttribute('data-kind', 'line')
    await expect(card(m, 'by-owner').locator('.card-title')).toHaveText('各负责人成交额（全部）')
    await expect(card(m, 'pipeline').locator('.card-note')).toHaveText('按线索现在所处的阶段统计')
    await expect(card(m, 'fb-score')).toHaveCount(0)
    await expect(m.locator('.card').first()).toHaveAttribute('data-widget', 'nps')
  })

  test('5. 只读成员：没有编辑入口；能看数据表，能导出 PNG 和 CSV', async () => {
    const m = frame(mpage)
    await expect(m.locator('#title')).not.toHaveAttribute('contenteditable', /.*/)
    await expect(m.locator('.card-title[contenteditable]')).toHaveCount(0)
    await expect(m.locator('.grip')).toHaveCount(0)
    await expect(m.locator('.rs')).toHaveCount(0)
    await card(m, 'pipeline').hover()
    await card(m, 'pipeline').locator('.menu-btn').click()
    const pop = m.locator('.menu-pop')
    await expect(pop.locator('[data-action="table-view"]')).toBeVisible()
    await expect(pop.locator('[data-action^="kind-"], [data-action^="width-"], [data-action="delete"], [data-action="note"], [data-action^="move-"]')).toHaveCount(0)
    await pop.locator('[data-action="table-view"]').click()
    await expect(card(m, 'pipeline').locator('.data-view tbody tr')).toHaveCount(4)

    // 导出 PNG：整张看板
    await m.locator('#export').click()
    const png = mpage.waitForEvent('download')
    await m.locator('[data-action="export-png"]').click()
    const pngFile = await (await png).path()
    const buf = readFileSync(pngFile)
    expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    expect(buf.length).toBeGreaterThan(80_000)
    // 导出 CSV：每个部件的数
    await m.locator('#export').click()
    const csv = mpage.waitForEvent('download')
    await m.locator('[data-action="export-csv"]').click()
    const dl = await csv
    expect(dl.suggestedFilename()).toBe('销售周报（第 49 周）.csv')
    const text = readFileSync(await dl.path(), 'utf8')
    expect(text.startsWith('﻿部件,分组,系列,值\r\n')).toBe(true)
    expect(text).toContain(`近 7 天成交额,近 7 天成交额,,`)
    expect(text).toContain(`NPS,NPS,,42`)
    expect(text).toContain(`各渠道的线索阶段,官网,成交,`)
  })

  test('6. 公开链接：库来源的部件“登录后才能看”，直接写的数和公开的作品数据照常显示', async ({ browser }) => {
    const share = await (await admin.post(`/api/v1/pages/${id}/share`, { data: {} })).json()
    expect(share.url, JSON.stringify(share)).toBeTruthy()
    const anon = await newContext(browser, '3-公开链接访客')
    const page = await anon.newPage()
    await page.goto(share.url)
    const f = page.frameLocator('#oaa-frame')
    await expect(f.locator('html[data-dash="ready"]')).toBeAttached({ timeout: 20_000 })
    for (const w of ['won-7d', 'by-owner', 'new-leads', 'fb-cat', 'recent-won']) {
      await expect(card(f, w)).toHaveAttribute('data-state', 'locked')
      await expect(card(f, w)).toContainText('登录后才能看')
      await expect(card(f, w).locator('.kpi-value, path.mk, .tbl')).toHaveCount(0)
    }
    await expect(card(f, 'nps').locator('.kpi-value')).toHaveText('42')
    await expect(card(f, 'calls').locator('path.ln')).toHaveCount(5)
    await expect(card(f, 'notes')).toContainText('赢单率')
    await expect(f.locator('.grip, .rs, [contenteditable]')).toHaveCount(0)
    await fullShot(page, f, '#oaa-frame', 'dashboard-public.png')
    await stopRecordings()
    await anon.close()
  })

  test('7. 公开链接带子页面、库也在分享里：线索的部件照常显示，反馈库不在分享里还是锁着；能导出，不写东西', async ({ browser }) => {
    // 看板和销售线索库挪到一个页面下面，带子页面分享这个页面；客户反馈库留在外面
    const area = await (await admin.post(`/api/v1/workspaces/${ws}/pages`, { data: { title: '周报区' } })).json()
    for (const p of [id, leadsId]) {
      const r = await admin.patch(`/api/v1/pages/${p}`, { data: { parent_id: area.id } })
      expect(r.ok(), await r.text()).toBeTruthy()
    }
    const share = await (await admin.post(`/api/v1/pages/${area.id}/share`, { data: { include_children: true } })).json()
    expect(share.url, JSON.stringify(share)).toBeTruthy()
    sharedUrl = share.url
    const anon = await newContext(browser, '4-公开链接访客（库也分享了）')
    const page = await anon.newPage()
    const writes: string[] = []
    page.on('request', (r) => {
      if (r.method() !== 'GET' && !/\/s\/[^/]+\/_\/databases\/[^/]+\/query/.test(r.url())) writes.push(`${r.method()} ${r.url()}`)
    })
    await page.goto(`${share.url}/${id}`)
    const f = page.frameLocator('#oaa-frame')
    await expect(f.locator('html[data-dash="ready"]')).toBeAttached({ timeout: 20_000 })
    // 销售线索：和管理员在网页上看到的一样（第 3 步改过库里的数，以网页上的为准）
    for (const w of ['won-7d', 'win-rate', 'by-owner', 'new-leads', 'pipeline', 'recent-won']) await expect(card(f, w)).toHaveAttribute('data-state', 'ready')
    const a = frame(apage)
    await expect(card(f, 'won-7d').locator('.kpi-value')).toHaveAttribute('title', (await card(a, 'won-7d').locator('.kpi-value').getAttribute('title'))!)
    await expect(card(f, 'win-rate').locator('.kpi-value')).toHaveText((await card(a, 'win-rate').locator('.kpi-value').textContent())!)
    await expect(card(f, 'by-owner').locator('path.mk')).toHaveCount(await card(a, 'by-owner').locator('path.mk').count())
    await expect(card(f, 'recent-won').locator('tbody tr')).toHaveCount(await card(a, 'recent-won').locator('tbody tr').count())
    await expect(card(f, 'recent-won').locator('tbody tr').first()).toHaveText((await card(a, 'recent-won').locator('tbody tr').first().textContent())!)
    // 客户反馈库不在分享里（第 4 步删掉了 fb-score，剩 fb-cat）
    await expect(card(f, 'fb-cat')).toHaveAttribute('data-state', 'locked')
    await expect(card(f, 'fb-cat')).toContainText('登录后才能看')
    await expect(card(f, 'fb-cat').locator('.dn-total')).toHaveCount(0)
    await expect(card(f, 'nps').locator('.kpi-value')).toHaveText('42')
    await expect(card(f, 'calls').locator('path.ln')).toHaveCount(5)
    await expect(f.locator('.grip, .rs, [contenteditable]')).toHaveCount(0)
    // 导出 CSV：线索的数在里面
    await f.locator('#export').click()
    const csv = page.waitForEvent('download')
    await f.locator('[data-action="export-csv"]').click()
    const text = readFileSync(await (await csv).path(), 'utf8')
    expect(text).toContain(`近 7 天成交额,近 7 天成交额,,`)
    expect(text).toContain(`各渠道的线索阶段,官网,成交,`)
    expect(text).toContain(`NPS,NPS,,42`)
    await fullShot(page, f, '#oaa-frame', 'dashboard-public-shared-db.png')
    expect(writes).toEqual([])
    await stopRecordings()
    await anon.close()
  })

  test('8. 公开链接实时更新：改库、加作品数据、发新版本，访客的看板跟上，不用刷新', async ({ browser }) => {
    expect(sharedUrl).toBeTruthy()
    const anon = await newContext(browser, '5-公开链接访客（实时）')
    const page = await anon.newPage()
    // 记下事件流的原文：宿主页（同源）的 fetch 包一层，把 /_/events 的响应分一份出来
    await page.addInitScript(() => {
      const w = window as unknown as { __sse: string[] }
      w.__sse = []
      const orig = window.fetch
      window.fetch = async (input, init) => {
        const r = await orig(input, init)
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (!/\/_\/events/.test(url) || !r.body) return r
        const [a, b] = r.body.tee()
        void (async () => {
          const rd = b.getReader()
          const dec = new TextDecoder()
          for (;;) {
            const { value, done } = await rd.read()
            if (done) break
            w.__sse.push(dec.decode(value, { stream: true }))
          }
        })()
        return new Response(a, { status: r.status, statusText: r.statusText, headers: r.headers })
      }
    })
    const events = async () =>
      ((await page.evaluate(() => (window as unknown as { __sse: string[] }).__sse.join(''))) as string)
        .split(/\n\n/)
        .map((b) => [/^event: ?(.*)$/m.exec(b)?.[1], /^data: ?(.*)$/m.exec(b)?.[1]])
        .filter(([e]) => e)
        .map(([e, d]) => `${e} ${d}`)
    await page.goto(`${sharedUrl}/${id}`)
    const f = page.frameLocator('#oaa-frame')
    await expect(f.locator('html[data-dash="ready"]')).toBeAttached({ timeout: 20_000 })
    // 页面里做个记号：要是重新加载了，记号就没了
    const iframe = (await (await page.locator('#oaa-frame').elementHandle())!.contentFrame())!
    await iframe.evaluate(() => ((window as unknown as { __mark: number }).__mark = 1))
    const marked = () => iframe.evaluate(() => (window as unknown as { __mark?: number }).__mark ?? 0)

    // 1) 库里改一行：一条还是线索的单子成交了
    const a = frame(apage)
    const before = await card(f, 'won-7d').locator('.kpi-value').getAttribute('title')
    // 第 3 步已经把第一条线索改成成交了：用第二条
    const i = leads.findIndex((r, k) => r['阶段'] === '线索' && k !== leads.findIndex((x) => x['阶段'] === '线索'))
    expect(i).toBeGreaterThan(-1)
    const t0 = Date.now()
    const r = await mcp.call('db_update', { rows: [{ row_id: leadRowIds[i], set: { 阶段: '成交', 签约日期: day(0) } }] })
    expect(r.isError, r.text).toBeFalsy()
    await expect(card(f, 'won-7d').locator('.kpi-value')).not.toHaveAttribute('title', before!, { timeout: 10_000 })
    // 和管理员在网页上看到的一样
    await expect(card(f, 'won-7d').locator('.kpi-value')).toHaveAttribute('title', (await card(a, 'won-7d').locator('.kpi-value').getAttribute('title'))!, { timeout: 10_000 })
    console.log(`公开链接：库改了一行 → 访客的看板跟上：${Date.now() - t0} ms`)

    // 2) 作品数据（calls 是 read: all）：加一行，外呼图的点跟着变
    const calls: Row[] = fx.collections.calls.rows
    const lastWeek = Math.max(...calls.map((r) => r.week as number))
    const tipOf = async () => {
      const hitX = card(f, 'calls').locator('rect.hit-x')
      await hitX.scrollIntoViewIfNeeded()
      const b = await hitX.boundingBox()
      if (!b) return ''
      await page.mouse.move(b.x + b.width - 2, b.y + b.height / 2)
      return (await f.locator('.tip').textContent()) ?? ''
    }
    let was = 0
    await expect.poll(async () => (was = Number(/王芳\s*(\d+)/.exec(await tipOf())?.[1] ?? 0)), { timeout: 10_000 }).toBeGreaterThan(0)
    const t1 = Date.now()
    const ins = await mcp.call('artifact_db', { artifact_id: id, action: 'insert', collection: 'calls', data: { week: day(lastWeek), rep: '王芳', calls: 11, connected: 3 } })
    expect(ins.isError, ins.text).toBeFalsy()
    await expect.poll(tipOf, { timeout: 10_000, intervals: [100] }).toMatch(new RegExp(`王芳\\s*${was + 11}\\b`))
    console.log(`公开链接：作品数据加了一行 → 访客的看板跟上：${Date.now() - t1} ms`)
    await page.mouse.move(5, 5)

    // 3) 发新版本（改标题）：访客的看板换成新的内容，标题栏不提示刷新（类型作品自己读新版本）
    const art = await (await admin.get(`/api/v1/artifacts/${id}`)).json()
    const content = await readContent()
    content.title = '销售周报（实时）'
    const t2 = Date.now()
    const pub = await admin.post(`/api/v1/artifacts/${id}/versions`, {
      data: { base_version: art.live_version, files: [{ path: 'content/dashboard.json', content: JSON.stringify(content, null, 2) }] },
    })
    expect(pub.ok(), await pub.text()).toBeTruthy()
    await expect(f.locator('#title')).toHaveText('销售周报（实时）', { timeout: 10_000 })
    console.log(`公开链接：发了新版本 → 访客的看板换成新内容：${Date.now() - t2} ms`)
    await expect(page.locator('#oaa-new')).toBeHidden()
    expect(await marked()).toBe(1)
    await expect(f.locator('.grip, .rs, [contenteditable]')).toHaveCount(0)

    // 事件里只有键、行、库、版本号：没有值、没有人
    const got = await events()
    console.log(`事件流：\n${got.join('\n')}`)
    const names = new Set(got.map((e) => e.split(' ')[0]))
    expect([...names].every((n) => ['version', 'db', 'database', 'state', 'resync'].includes(n)), got.join('\n')).toBeTruthy()
    expect(names.has('database') && names.has('db') && names.has('version'), got.join('\n')).toBeTruthy()
    for (const e of got) expect(e).not.toMatch(/王芳|成交|name|email|"by"|"row"|"value"/)
    await fullShot(page, f, '#oaa-frame', 'dashboard-public-live.png')
    await stopRecordings()
    await anon.close()
  })
})
