// M4 内置类型 sheets（表格）的验收（docs/m4-contract.md §6、§7）：
// 1. agent 先 describe_type，再照 SKILL.md 从零建一份部门预算（三张表、近百个公式、跨表引用）；网页打开，亮色、暗色各截一张图，没有页面报错。
//    另建一份 1 万个数 + 2000 个公式的大表：打开（算完 + 画出来）不超过 1 秒，滚到底也画得出来。
// 2. 人在网页上改：改数（别的表里的公式跟着变）、插入一行（引用跟着挪）、输新公式、拖填充柄、改样式（含撤销重做）、
//    从 Excel / Google 表格粘贴（TSV + HTML 表格）、复制出 TSV；出新版本，agent 读到改动，文件仍合格式。
// 3. 两个人（两个浏览器）同时改不同的格子：两边都留下；对方的选区带名字显示出来，对方改的格子闪一下。
// 4. 只读成员：没有编辑入口，能看、能导出 CSV / XLSX；导出的 XLSX 用 zip 读出 XML 检查公式、缓存值、样式、冻结、列宽。
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type BrowserContext, type Download, type FrameLocator, type Locator, type Page } from '@playwright/test'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ADMIN } from '../playwright.artifacts.config'
import { frame, idOf, invite, login, makeAgent, type Mcp } from './helpers'

test.use({ video: 'on' })

const here = dirname(fileURLToPath(import.meta.url))
const fixture = readFileSync(join(here, 'fixtures/m4/sheets.json'), 'utf8')
const shots = join(here, '../test-results/m4-sheets')
mkdirSync(shots, { recursive: true })

let admin: APIRequestContext
let member: APIRequestContext
let editor2: APIRequestContext
let ws = ''
let mcp: Mcp
let adminCtx: BrowserContext
let memberCtx: BrowserContext
let editor2Ctx: BrowserContext
let id = ''

// 录屏要 Playwright 自带的 ffmpeg（`npx playwright install ffmpeg`）；没装就不录，别让测试因此失败
const canRecord = [process.env.PLAYWRIGHT_BROWSERS_PATH, join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')].some((d) => {
  try {
    return !!d && readdirSync(d).some((n) => n.startsWith('ffmpeg'))
  } catch {
    return false
  }
})

/** 登录状态的浏览器上下文；自己建的上下文 test.use({ video }) 管不到，录屏要自己开 */
const contextFor = async (browser: Browser, api: APIRequestContext) =>
  browser.newContext({
    storageState: await api.storageState(),
    ...(canRecord ? { recordVideo: { dir: join(shots, 'videos'), size: { width: 1320, height: 900 } } } : {}),
  })

/** 打开作品页，等表格画好 */
async function openSheets(ctx: BrowserContext, artifact: string, errors?: string[]) {
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors?.push(String(e)))
  await page.goto(`/p/${artifact}`)
  const f = frame(page)
  await expect(f.locator('#app[data-state="ready"]')).toBeVisible({ timeout: 20_000 })
  // 沙箱 iframe 刚画出来时浏览器的命中测试还没更新（见 helpers.openArtifact），等一下再操作
  await page.waitForTimeout(250)
  return { page, f }
}

/** 网格里某个格子（A1 写法） */
const cell = (f: FrameLocator, a: string) => f.locator(`.g-c[data-a="${a}"]`).first()

/** 用名称框选中格子或范围（和人在名称框里输入 B4 回车一样） */
async function pick(f: FrameLocator, a: string) {
  await f.locator('.fx-name').fill(a)
  await f.locator('.fx-name').press('Enter')
}

/** 选中格子，直接打字，回车 */
async function typeInto(page: Page, f: FrameLocator, a: string, text: string) {
  await pick(f, a)
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}

const tab = (f: FrameLocator, name: string) => f.locator('.tab', { hasText: name })

/** agent 读内容文件，取出 JSON */
async function readWorkbook(artifact: string) {
  const r = await mcp.call('read_artifact', { artifact_id: artifact, path: 'content/workbook.json' })
  expect(r.isError, r.text).toBeFalsy()
  const text = r.text.slice(r.text.indexOf('{'), r.text.lastIndexOf('}') + 1)
  return { text: r.text, wb: JSON.parse(text) }
}

const sheetOf = (wb: any, name: string) => wb.sheets.find((s: any) => s.name === name)
const liveVersion = async (artifact: string) => (await (await admin.get(`/api/v1/artifacts/${artifact}`)).json()).live_version as number

/** 读只存储（方法 0）的 zip：文件名 → 文本 */
function unzipStore(buf: Buffer): Record<string, string> {
  let eocd = buf.length - 22
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--
  expect(eocd, 'zip 末尾目录').toBeGreaterThanOrEqual(0)
  const n = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out: Record<string, string> = {}
  for (let i = 0; i < n; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50)
    const method = buf.readUInt16LE(p + 10)
    const size = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8')
    expect(method, name).toBe(0)
    expect(buf.readUInt32LE(local)).toBe(0x04034b50)
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    out[name] = buf.subarray(start, start + size).toString('utf8')
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

const bytesOf = async (d: Download) => readFileSync((await d.path())!)

/** 1 万个数 + 2000 个公式 */
/** 元素的位置；页面刚好重画（元素被换掉）时 boundingBox 会是 null，等它稳定下来 */
async function box(loc: Locator) {
  let b: Awaited<ReturnType<Locator['boundingBox']>> = null
  await expect.poll(async () => (b = await loc.boundingBox())).not.toBeNull()
  return b!
}

function bigWorkbook() {
  const cells: Record<string, any> = {}
  cells.A1 = { v: 'id', s: { bold: true } }
  cells.B1 = { v: 'qty', s: { bold: true } }
  cells.C1 = { v: 'price', s: { bold: true } }
  cells.D1 = { v: 'group', s: { bold: true } }
  cells.E1 = { v: 'day', s: { bold: true } }
  cells.F1 = { v: 'amount', s: { bold: true } }
  for (let r = 2; r <= 2001; r++) {
    cells['A' + r] = { v: r - 1 }
    cells['B' + r] = { v: (r * 7) % 13 }
    cells['C' + r] = { v: Math.round(((r * 37) % 1000) * 1.5) / 10 }
    cells['D' + r] = { v: 'g' + (r % 20) }
    cells['E' + r] = { v: `2027-${String((r % 12) + 1).padStart(2, '0')}-${String((r % 28) + 1).padStart(2, '0')}` }
    cells['F' + r] = { f: r % 10 === 0 ? `SUMIF(D:D,D${r},B:B)*C${r}` : `B${r}*C${r}`, s: { fmt: 'number' } }
  }
  const sum: Record<string, any> = { A1: { v: 'group', s: { bold: true } }, B1: { v: 'total', s: { bold: true } } }
  return {
    title: 'Big',
    sheets: [
      { id: 'data', name: 'Data', freeze: { rows: 1 }, cells },
      { id: 'sum', name: 'Sum', cells: sum },
    ],
  }
}

test.describe.serial('M4 表格验收', () => {
  test.beforeAll(async ({ browser, baseURL }) => {
    admin = await pwRequest.newContext({ baseURL })
    await login(admin, ADMIN.email, ADMIN.password)
    ws = (await (await admin.get('/api/v1/me')).json()).workspaces[0].id
    member = await invite(admin, baseURL, ws, 'qian@example.com', '小钱')
    editor2 = await invite(admin, baseURL, ws, 'sun@example.com', '小孙', 'editor')
    const agent = await makeAgent(admin, baseURL, ws, 'Analyst')
    mcp = agent.mcp
    adminCtx = await contextFor(browser, admin)
    memberCtx = await contextFor(browser, member)
    editor2Ctx = await contextFor(browser, editor2)
  })

  test.afterAll(async () => {
    await adminCtx?.close()
    await memberCtx?.close()
    await editor2Ctx?.close()
  })

  test('1. agent 看说明、从类型建一份部门预算；网页打开，亮色、暗色截图，没有页面报错；大表 1 秒内打开', async () => {
    const desc = await mcp.call('describe_type', { type: 'sheets' })
    expect(desc.isError, desc.text).toBeFalsy()
    expect(desc.text).toContain('content/workbook.json')
    expect(desc.text).toContain('Supported functions')
    const wb = JSON.parse(fixture)
    expect(wb.sheets.length).toBeGreaterThanOrEqual(2)
    expect(wb.sheets.flatMap((s: any) => Object.values(s.cells)).filter((c: any) => c.f).length).toBeGreaterThanOrEqual(30)
    const made = await mcp.call('create_from_type', { type: 'sheets', title: '2027 年度部门预算', files: [{ path: 'content/workbook.json', content: fixture }] })
    expect(made.isError, made.text).toBeFalsy()
    id = idOf(made.text)

    const errors: string[] = []
    const { page, f } = await openSheets(adminCtx, id, errors)
    await expect(page.locator('.type-badge')).toHaveAttribute('data-type', 'sheets')
    await expect(f.locator('.tab')).toHaveText(['预算总表', '明细', '人员'])
    // 跨表的 SUMIFS、XLOOKUP、INDEX/MATCH、COUNTIF、TEXT 都算出来了，按格式显示
    await expect(cell(f, 'A2')).toHaveText('研发')
    await expect(cell(f, 'B2')).toHaveText('¥6,240,000')
    await expect(cell(f, 'F8')).toHaveText('¥15,917,096')
    await expect(cell(f, 'G2')).toHaveText('44.8%')
    await expect(cell(f, 'J2')).toHaveText('24')
    await expect(cell(f, 'C11')).toHaveText('研发')
    await expect(cell(f, 'C14')).toHaveText('5 个')
    await expect(cell(f, 'C15')).toHaveText('2027-09-01')
    await expect(cell(f, 'B2')).toHaveClass(/a-right/)
    await page.screenshot({ path: join(shots, 'sheets-light.png') })

    // 暗色（网页跟系统）：表头、填充色跟着换
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(f.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(shots, 'sheets-dark.png') })
    await tab(f, '明细').click()
    await expect(cell(f, 'D2')).toHaveText('工程师薪酬与社保')
    await expect(cell(f, 'A2')).toHaveText('2027/1/1')
    await expect(cell(f, 'G28')).toHaveText('¥15,917,096')
    await page.screenshot({ path: join(shots, 'sheets-dark-items.png') })
    await page.emulateMedia({ colorScheme: 'light' })
    await tab(f, '预算总表').click()

    expect(errors).toEqual([])
    await expect(page.locator('[data-tool="page-errors"]')).toHaveCount(0)
    await page.close()

    // 大表：1 万个数 + 2000 个公式（其中 200 个是整列 SUMIF）
    const big = await mcp.call('create_from_type', { type: 'sheets', title: 'Big', files: [{ path: 'content/workbook.json', content: JSON.stringify(bigWorkbook()) }] })
    expect(big.isError, big.text).toBeFalsy()
    const bigId = idOf(big.text)
    const b = await openSheets(adminCtx, bigId, errors)
    const perf = await b.f.locator('body').evaluate(() => (window as any).__sheets.perf)
    console.log('大表：', JSON.stringify(perf))
    expect(perf.formulas).toBe(2000)
    expect(perf.cells).toBeGreaterThanOrEqual(12000)
    expect(perf.open).toBeLessThan(1000)
    // 只画看得见的格子
    expect(await b.f.locator('.g-c').count()).toBeLessThan(800)
    await expect(cell(b.f, 'F2')).toHaveText('11.10')
    // 滚到中间：那里的格子画出来了；⌘↓ 跳到数据的最后一行
    await b.f.locator('.g-scroll').evaluate((el) => (el.scrollTop = 25 * 1000))
    await expect(cell(b.f, 'A1003')).toHaveText('1002')
    await pick(b.f, 'A2')
    await b.page.keyboard.press('ControlOrMeta+ArrowDown')
    await expect(b.f.locator('.fx-name')).toHaveValue('A2001')
    await expect(cell(b.f, 'A2001')).toHaveText('2000')
    await pick(b.f, 'F2000')
    await expect(b.f.locator('.fx-ta')).toHaveValue('=SUMIF(D:D,D2000,B:B)*C2000')
    expect(errors).toEqual([])
    await b.page.close()
  })

  test('2. 人在网页上改：改数、插入行、新公式、填充柄、样式、撤销重做、粘贴；出新版本，agent 读到', async () => {
    const errors: string[] = []
    const { page, f } = await openSheets(adminCtx, id, errors)
    await expect(cell(f, 'F8')).toHaveText('¥15,917,096')

    // 改数：明细里研发人力的单价，总表里的 SUMIFS 跟着变
    await tab(f, '明细').click()
    await typeInto(page, f, 'F2', '600000')
    await expect(cell(f, 'G2')).toHaveText('¥7,200,000')
    await expect(f.locator('.fx-name')).toHaveValue('F3')
    await tab(f, '预算总表').click()
    await expect(cell(f, 'B2')).toHaveText('¥7,200,000')
    await expect(cell(f, 'F8')).toHaveText('¥16,877,096')

    // 插入一行：在“设计”上方插一行，下面的格子和所有引用都往下挪
    await pick(f, 'A4')
    await f.locator('[data-cmd="rows"]').click()
    await f.locator('[data-item="ins-above"]').click()
    await expect(cell(f, 'A5')).toHaveText('设计')
    await expect(cell(f, 'A9')).toHaveText('合计')
    await expect(cell(f, 'F9')).toHaveText('¥16,877,096')
    await pick(f, 'G5')
    await expect(f.locator('.fx-ta')).toHaveValue('=F5/$F$9')
    await typeInto(page, f, 'A4', '运营')

    // 新公式：边打边出函数提示；结果按需显示
    await pick(f, 'A17')
    await page.keyboard.type('人均最高')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await page.keyboard.type('=MA')
    await expect(f.locator('.ac')).toBeVisible()
    await expect(f.locator('.ac button').first()).toContainText('MATCH')
    await page.keyboard.type('X(')
    await expect(f.locator('.fn-hint')).toContainText('MAX')
    // 引用的格子按颜色框出来
    await page.keyboard.type('K2:K8')
    await expect(f.locator('.g-o.ov-ref')).toHaveCount(1)
    await page.screenshot({ path: join(shots, 'sheets-formula.png') })
    await page.keyboard.type(')')
    await page.keyboard.press('Enter')
    await expect(cell(f, 'C17')).toHaveText('360520')
    await expect(cell(f, 'A17')).toHaveText('人均最高')

    // 改样式：B2:E8 填浅蓝；A17 加粗，撤销、重做
    await pick(f, 'B2:E8')
    await f.locator('[data-cmd="bg"]').click()
    await f.locator('.pal-sw[data-color="#e7f3f8"]').click()
    await expect(cell(f, 'C3')).toHaveCSS('background-color', 'rgb(231, 243, 248)')
    await pick(f, 'A17')
    await page.keyboard.press('ControlOrMeta+B')
    await expect(cell(f, 'A17')).toHaveCSS('font-weight', '600')
    await expect(f.locator('[data-cmd="bold"]')).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('ControlOrMeta+Z')
    await expect(cell(f, 'A17')).not.toHaveCSS('font-weight', '600')
    await page.keyboard.press('ControlOrMeta+Shift+Z')
    await expect(cell(f, 'A17')).toHaveCSS('font-weight', '600')

    // 人员表：从 Excel 粘贴（HTML 表格 + TSV）；输入公式后拖填充柄往下填，相对引用跟着挪
    await tab(f, '人员').click()
    await pick(f, 'F1')
    await f.locator('body').evaluate(() => {
      const dt = new DataTransfer()
      dt.setData('text/plain', '设备\t单价\t数量\r\n打印机\t3,200\t2\r\n投影仪\t5600\t1\r\n')
      dt.setData('text/html', '<html><body><!--StartFragment--><table><tr><td style="font-weight:700">设备</td><td style="font-weight:700">单价</td><td style="font-weight:700">数量</td></tr><tr><td>打印机</td><td>3,200</td><td>2</td></tr><tr><td>投影仪</td><td>5600</td><td>1</td></tr></table><!--EndFragment--></body></html>')
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    })
    await expect(cell(f, 'F2')).toHaveText('打印机')
    await expect(cell(f, 'G2')).toHaveText('3,200')
    await expect(cell(f, 'G2')).toHaveClass(/k-num/)
    await expect(cell(f, 'F1')).toHaveCSS('font-weight', '600')
    await typeInto(page, f, 'E2', '=B2*12')
    await expect(cell(f, 'E2')).toHaveText('288')
    await pick(f, 'E2')
    const handle = f.locator('.ov-active .g-o-handle, .ov-active.g-o-handle').first()
    const hb = await box(handle)
    const target = await box(cell(f, 'A7'))
    await page.mouse.move(hb.x + hb.width - 2, hb.y + hb.height - 2)
    await page.mouse.down()
    await page.mouse.move(hb.x + hb.width - 2, target.y + target.height / 2, { steps: 6 })
    await page.mouse.up()
    await expect(cell(f, 'E7')).toHaveText('36')
    await pick(f, 'E5')
    await expect(f.locator('.fx-ta')).toHaveValue('=B5*12')

    // 复制：给 Excel / Google 表格的是 TSV（按显示的文字）和 HTML 表格
    await tab(f, '预算总表').click()
    await pick(f, 'A1:B3')
    const copied = await f.locator('body').evaluate(() => {
      const dt = new DataTransfer()
      document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }))
      return { text: dt.getData('text/plain'), html: dt.getData('text/html') }
    })
    expect(copied.text).toBe('部门\t人力\n研发\t¥7,200,000\n产品\t¥1,800,000')
    expect(copied.html).toContain('<table')
    expect(copied.html).toContain('font-weight')

    // 自动保存出了新版本；agent 读到的文件里都有，格式没坏
    await expect(page.locator('.art-ver-seq')).not.toHaveText('v1', { timeout: 10_000 })
    await expect(f.locator('.k-status')).toHaveText(/已保存/, { timeout: 10_000 })
    expect(await liveVersion(id)).toBeGreaterThan(1)
    const { text, wb } = await readWorkbook(id)
    expect(text).toContain('"C17": { "f": "MAX(K2:K8)" }')
    const sum = sheetOf(wb, '预算总表')
    expect(sum.cells.A4).toEqual({ v: '运营' })
    expect(sum.cells.A5).toEqual({ v: '设计' })
    expect(sum.cells.F9.f).toBe('SUM(F2:F8)')
    expect(sum.cells.G5.f).toBe('F5/$F$9')
    expect(sum.cells.J5.f).toBe('XLOOKUP($A5,人员!$A:$A,人员!$B:$B,0)')
    expect(sum.cells.C12.f).toBe('INDEX(A2:A8,MATCH(MAX(F2:F8),F2:F8,0))')
    expect(sum.cells.C13.f).toBe('B9/F9')
    expect(sum.cells.C3.s.bg).toBe('#e7f3f8')
    expect(sum.cells.A17.s.bold).toBe(true)
    expect(sheetOf(wb, '明细').cells.F2.v).toBe(600000)
    const ppl = sheetOf(wb, '人员')
    expect(ppl.cells.G2).toEqual({ v: 3200, s: { fmt: 'number:0' } })
    expect(ppl.cells.F1.s.bold).toBe(true)
    expect(ppl.cells.E7.f).toBe('B7*12')
    // 文件合格式：agent 原样写回去，服务器按 schema 校验通过
    const back = await mcp.call('edit_artifact', {
      artifact_id: id,
      base_version: await liveVersion(id),
      path: 'content/workbook.json',
      edits: [{ old_text: '"A17": { "v": "人均最高"', new_text: '"A17": { "v": "人均预算最高"' }],
    })
    expect(back.isError, back.text).toBeFalsy()
    await expect(cell(f, 'A17')).toHaveText('人均预算最高')

    expect(errors).toEqual([])
    await expect(page.locator('[data-tool="page-errors"]')).toHaveCount(0)
    await page.close()
  })

  test('3. 两个人同时改不同的格子：两边都留下，看得到对方选中的格子', async () => {
    const a = await openSheets(adminCtx, id)
    const b = await openSheets(editor2Ctx, id)
    // 对方的选区：带名字的彩色框
    await pick(b.f, 'D12')
    await expect(a.f.locator('.g-o.ov-peer')).toHaveAttribute('data-label', /小孙/)
    await pick(a.f, 'D13')
    await expect(b.f.locator('.g-o.ov-peer')).toHaveAttribute('data-label', /管理员|admin/)
    // 同时改：两边各打一个格子，几乎同时回车
    await pick(a.f, 'E11')
    await pick(b.f, 'E12')
    await a.page.keyboard.type('甲的备注')
    await b.page.keyboard.type('乙的备注')
    await Promise.all([a.page.keyboard.press('Enter'), b.page.keyboard.press('Enter')])
    for (const p of [a, b]) {
      await expect(cell(p.f, 'E11')).toHaveText('甲的备注', { timeout: 10_000 })
      await expect(cell(p.f, 'E12')).toHaveText('乙的备注', { timeout: 10_000 })
    }
    // 对方改的格子闪一下
    await typeInto(b.page, b.f, 'E13', '再改一个')
    await expect(a.f.locator('.g-o.ov-flash')).toHaveCount(1, { timeout: 5_000 })
    await expect(cell(a.f, 'E13')).toHaveText('再改一个')
    await a.page.screenshot({ path: join(shots, 'sheets-peers.png') })
    // 都存下来了
    await expect(a.f.locator('.k-status')).toHaveText(/已保存/, { timeout: 10_000 })
    await expect(b.f.locator('.k-status')).toHaveText(/已保存/, { timeout: 10_000 })
    await expect
      .poll(async () => {
        const c = sheetOf((await readWorkbook(id)).wb, '预算总表').cells
        return [c.E11?.v, c.E12?.v, c.E13?.v]
      })
      .toEqual(['甲的备注', '乙的备注', '再改一个'])
    await a.page.close()
    await b.page.close()
  })

  test('4. 只读成员：没有编辑入口；能看、能复制、能导出 CSV 和 XLSX', async () => {
    const errors: string[] = []
    const before = await liveVersion(id)
    const { page, f } = await openSheets(memberCtx, id, errors)
    await expect(f.locator('.ro-chip')).toBeVisible()
    await expect(f.locator('[data-cmd="bold"]')).toHaveCount(0)
    await expect(f.locator('[data-cmd="add-sheet"]')).toHaveCount(0)
    await expect(f.locator('.tab-caret')).toHaveCount(0)
    await expect(f.locator('.fx-ta')).toHaveAttribute('readonly', '')
    // 打字、双击、Delete 都不改东西
    await pick(f, 'A2')
    await page.keyboard.type('乱打')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Delete')
    await cell(f, 'A3').dblclick()
    await expect(f.locator('.g-edit')).toHaveClass(/idle/)
    await expect(cell(f, 'A2')).toHaveText('研发')
    await expect(cell(f, 'A3')).toHaveText('产品')
    // 右键菜单只有复制
    await cell(f, 'B3').click({ button: 'right' })
    await expect(f.locator('.menu-ctx [data-item]')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await page.screenshot({ path: join(shots, 'sheets-readonly.png') })

    // CSV：当前表，按值（不带千分位和货币符号），UTF-8 带 BOM
    const csvDl = page.waitForEvent('download')
    await f.locator('[data-cmd="export"]').click()
    await f.locator('[data-item="csv"]').click()
    const csv = await csvDl
    expect(csv.suggestedFilename()).toBe('2027 年度部门预算 - 预算总表.csv')
    const csvText = (await bytesOf(csv)).toString('utf8')
    expect(csvText.charCodeAt(0)).toBe(0xfeff)
    const lines = csvText.slice(1).split('\r\n')
    expect(lines[0]).toBe('部门,人力,差旅,软件订阅,设备,合计,占比,2026 实际,同比,人数,人均')
    expect(lines[1].startsWith('研发,7200000,72000,604800,211992,8088792,')).toBeTruthy()
    expect(lines[8].startsWith('合计,')).toBeTruthy()

    // XLSX：zip 里的 XML 有表名、公式和缓存值、共享字符串、数字格式、冻结窗格、列宽、合并（无）
    const xlDl = page.waitForEvent('download')
    await f.locator('[data-cmd="export"]').click()
    await f.locator('[data-item="xlsx"]').click()
    const xl = await xlDl
    expect(xl.suggestedFilename()).toBe('2027 年度部门预算.xlsx')
    const files = unzipStore(await bytesOf(xl))
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/styles.xml', 'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml']))
    expect(files['xl/workbook.xml']).toMatch(/<sheet name="预算总表" sheetId="1"[^>]*\/><sheet name="明细" sheetId="2"[^>]*\/><sheet name="人员" sheetId="3"/)
    const s1 = files['xl/worksheets/sheet1.xml']
    expect(s1).toContain('<f>SUMIFS(明细!$G:$G,明细!$B:$B,$A2,明细!$C:$C,B$1)</f><v>7200000</v>')
    expect(s1).toContain('<f>SUM(F2:F8)</f><v>16877096</v>')
    expect(s1).toContain('<f>_xlfn.XLOOKUP($A2,人员!$A:$A,人员!$B:$B,0)</f><v>24</v>')
    expect(s1).toMatch(/<c r="C12" s="\d+" t="str"><f>INDEX\(A2:A8,MATCH\(MAX\(F2:F8\),F2:F8,0\)\)<\/f><v>研发<\/v><\/c>/)
    expect(s1).toMatch(/<pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"\/>/)
    expect(s1).toMatch(/<col min="1" max="1" width="[\d.]+" customWidth="1"\/>/)
    expect(files['xl/sharedStrings.xml']).toContain('<si><t>研发</t></si>')
    expect(files['xl/styles.xml']).toContain('formatCode="&quot;¥&quot;#,##0"')
    expect(files['xl/styles.xml']).toContain('<b/>')
    expect(files['xl/worksheets/sheet2.xml']).toMatch(/<c r="A2" s="\d+"><v>46388<\/v><\/c>/)

    // 只读成员什么都没存
    expect(await liveVersion(id)).toBe(before)
    expect(errors).toEqual([])
    await page.close()
  })

  test('5. 英文界面（跟宿主的语言）、暗色；数字格式菜单、右键菜单', async ({ browser }) => {
    const ctx = await browser.newContext({
      storageState: await admin.storageState(),
      locale: 'en-US',
      colorScheme: 'dark',
      ...(canRecord ? { recordVideo: { dir: join(shots, 'videos'), size: { width: 1320, height: 900 } } } : {}),
    })
    const errors: string[] = []
    const { page, f } = await openSheets(ctx, id, errors)
    await expect(f.locator('html')).toHaveAttribute('lang', 'en')
    await expect(f.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(f.locator('[data-cmd="freeze"]')).toContainText('Freeze')
    await expect(f.locator('[data-cmd="export"]')).toContainText('Export')
    // 数字按工作簿的 locale（zh-CN）显示，界面文字跟宿主
    await expect(cell(f, 'B2')).toHaveText('¥7,200,000')
    await pick(f, 'B2:E8')
    await expect(f.locator('.tab-side')).toContainText('Sum')
    await f.locator('[data-cmd="format"]').click()
    await expect(f.locator('.menu-fmt')).toContainText('Currency')
    await expect(f.locator('.menu-fmt [data-item="currency:CNY"] .menu-hint')).toHaveText('¥1,234.56')
    await page.screenshot({ path: join(shots, 'sheets-en-dark-format.png') })
    await page.keyboard.press('Escape')
    await cell(f, 'A5').click({ button: 'right' })
    await expect(f.locator('.menu-ctx [data-item="ins-above"]')).toHaveText(/Insert 1 row above/)
    await page.screenshot({ path: join(shots, 'sheets-en-dark-menu.png') })
    await page.keyboard.press('Escape')
    await expect(f.locator('.menu-ctx')).toHaveCount(0)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(f.locator('html')).toHaveAttribute('data-theme', 'light')
    await page.screenshot({ path: join(shots, 'sheets-en-light.png') })
    expect(errors).toEqual([])
    await expect(page.locator('[data-tool="page-errors"]')).toHaveCount(0)
    await ctx.close()
  })

  test('6. SKILL.md 里的例子能直接用；工作表标签（加、改名、拖动排序、删）、排序、冻结、合并、拖列宽', async () => {
    // SKILL.md 的第一个 JSON 例子原样建出来（例子本身得合格式）
    const skill = readFileSync(join(here, '../../../types/sheets/SKILL.md'), 'utf8')
    const example = /```json\n([\s\S]*?)\n```/.exec(skill)![1]
    const made = await mcp.call('create_from_type', { type: 'sheets', title: 'Q1 budget', files: [{ path: 'content/workbook.json', content: example }] })
    expect(made.isError, made.text).toBeFalsy()
    const ex = idOf(made.text)
    const errors: string[] = []
    const { page, f } = await openSheets(adminCtx, ex, errors)
    await expect(f.locator('.tab')).toHaveText(['Summary', 'Items'])
    await expect(cell(f, 'B2')).toHaveText('$12,000')
    await expect(cell(f, 'C2')).toHaveText('58.5%')
    await expect(cell(f, 'B4')).toHaveText('$20,500')

    // 加一张表、双击改名、拖到最前、再从标签菜单删掉
    await f.locator('[data-cmd="add-sheet"]').click()
    await expect(f.locator('.tab')).toHaveCount(3)
    await expect(f.locator('.tab.on')).toHaveText(/工作表3/)
    await f.locator('.tab.on').dblclick()
    await f.locator('.tab-input').fill('计划')
    await f.locator('.tab-input').press('Enter')
    // 新表加在当前表后面（和 Excel 一样）
    await expect(f.locator('.tab')).toHaveText(['Summary', '计划', 'Items'])
    await expect(f.locator('.k-status')).toHaveText(/已保存/, { timeout: 10_000 })
    const from = await box(f.locator('.tab', { hasText: '计划' }))
    const to = await box(f.locator('.tab', { hasText: 'Summary' }))
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + 4, to.y + to.height / 2, { steps: 8 })
    await page.mouse.up()
    await expect(f.locator('.tab')).toHaveText(['计划', 'Summary', 'Items'])
    await f.locator('.tab', { hasText: '计划' }).click()
    await f.locator('.tab.on .tab-caret').click()
    await f.locator('[data-item="delete"]').click()
    await expect(f.locator('.tab')).toHaveText(['Summary', 'Items'])

    // Items：按金额升序排整张表（冻结的表头不动），总表的 SUMIF 结果不变；冻结第一列
    await tab(f, 'Items').click()
    await pick(f, 'D2')
    await f.locator('[data-cmd="sort"]').click()
    await f.locator('[data-item="sort-asc"]').click()
    await expect(cell(f, 'C2')).toHaveText('Trade show')
    await expect(cell(f, 'C3')).toHaveText('Laptops')
    await expect(cell(f, 'A1')).toHaveText('Date')
    await f.locator('[data-cmd="freeze"]').click()
    await f.locator('[data-item="cols-1"]').click()
    await expect(f.locator('.g-fz')).toHaveCount(2)

    // Summary：A6 写标题，A6:C6 合并居中；拖宽 A 列
    await tab(f, 'Summary').click()
    await expect(cell(f, 'B2')).toHaveText('$12,000')
    await typeInto(page, f, 'A6', 'Notes')
    await pick(f, 'A6:C6')
    await f.locator('[data-cmd="merge"]').click()
    await expect(cell(f, 'A6')).toHaveClass(/g-merged/)
    await expect(f.locator('[data-cmd="merge"]')).toHaveAttribute('aria-pressed', 'true')
    const a1 = await box(cell(f, 'A1'))
    await page.mouse.move(a1.x + a1.width, a1.y - 13)
    await page.mouse.down()
    await page.mouse.move(a1.x + a1.width + 60, a1.y - 13, { steps: 5 })
    await page.mouse.up()
    await expect.poll(async () => Math.round((await cell(f, 'A1').boundingBox())?.width ?? 0)).toBeGreaterThan(Math.round(a1.width) + 50)

    await expect(f.locator('.k-status')).toHaveText(/已保存/, { timeout: 10_000 })
    const { wb } = await readWorkbook(ex)
    expect(wb.sheets.map((x: any) => x.name)).toEqual(['Summary', 'Items'])
    const items = sheetOf(wb, 'Items')
    expect(items.freeze).toEqual({ rows: 1, cols: 1 })
    expect(items.cells.C2).toEqual({ v: 'Trade show' })
    expect(items.cells.D2).toEqual({ v: 8500, s: { fmt: 'currency:USD:0' } })
    const sum = sheetOf(wb, 'Summary')
    expect(sum.merges).toEqual(['A6:C6'])
    expect(sum.cols.A.width).toBeGreaterThan(190)
    expect(errors).toEqual([])
    await page.close()
  })

  test('7. 坏文件不白屏：合 schema 但有问题的部分跳过并提示、能看原文；读不出来的文件给出说明和原文', async () => {
    // 表名只差大小写、合并区域重叠：schema 管不到，页面跳过这些部分并提示
    const odd = { sheets: [{ id: 'a', name: 'Data', merges: ['A1:B2', 'B2:C3'], cells: { A1: { v: 'ok' } } }, { id: 'b', name: 'data', cells: { A1: { f: 'Data!A1' } } }] }
    const made = await mcp.call('create_from_type', { type: 'sheets', title: 'Odd', files: [{ path: 'content/workbook.json', content: JSON.stringify(odd) }] })
    expect(made.isError, made.text).toBeFalsy()
    const oddId = idOf(made.text)
    const { page, f } = await openSheets(adminCtx, oddId)
    await expect(f.locator('.banner')).toContainText('2 处不合格式')
    await expect(f.locator('.tab')).toHaveText(['Data', 'data (2)'])
    await expect(cell(f, 'A1')).toHaveText('ok')
    await f.locator('.banner button').click()
    await expect(f.locator('.banner .raw')).toContainText('"B2:C3"')
    await page.close()

    // 内容文件读出来不是 JSON（比如中途被改坏）：说明 + 查看原文，不白屏
    const bad = await adminCtx.newPage()
    await bad.route(/workbook\.json/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"sheets": [ oops' }))
    await bad.goto(`/p/${oddId}`)
    const bf = frame(bad)
    await expect(bf.locator('#app[data-state="bad"]')).toBeVisible({ timeout: 20_000 })
    await expect(bf.locator('.bad h1')).toHaveText('这份表格的文件读不出来')
    await bf.locator('.bad summary').click()
    await expect(bf.locator('.bad .raw')).toHaveText('{"sheets": [ oops')
    await bad.screenshot({ path: join(shots, 'sheets-bad-file.png') })
    await bad.close()
  })
})
