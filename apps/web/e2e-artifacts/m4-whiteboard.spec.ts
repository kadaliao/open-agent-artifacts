// M4 内置类型 whiteboard（白板）的验收（docs/m4-contract.md §5、§7），真服务器 + 真浏览器，录屏：
// 1. agent 先 describe_type，再照 SKILL.md 从零建一块季度规划白板（36 个元素：分组框、便签、形状、连线、文字、
//    用 content_base64 放进 content/media/ 的图片）；网页打开，亮色、暗色、英文各截一张图，没有页面报错。
//    另建 2000 个元素的白板：1 秒内打开（画完能操作）。
// 2. 人在网页上改：加便签写字、双击改字、拖动、从边上拉连线、改颜色、改大小、删除再撤销重做、放一张图；出新版本，
//    agent 读到每一处改动，文件仍合格式。
// 3. 两个人（两个浏览器）同时开着：看到对方的光标（名字）和选中；对方拖动时过程实时可见，松手后落盘；
//    两人同时改不同的元素，两边都留下。
// 4. 只读成员：没有编辑入口（工具、撤销、双击改字、删除、右键里的编辑项都没有），能平移缩放，能导出 PNG / SVG（全部和选中的）。
// 5. 容错：连到不存在的元素的连线跳过、提示是哪一个，能看原文，其余照常。
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type BrowserContext, type Download, type FrameLocator, type Locator, type Page } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ADMIN } from '../playwright.artifacts.config'
import { frame, idOf, invite, login, makeAgent, waitForFrameInput, type Mcp } from './helpers'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = readFileSync(join(here, 'fixtures/m4/whiteboard.json'), 'utf8')
const shots = join(here, '../test-results/m4-whiteboard')
mkdirSync(shots, { recursive: true })

/** 燃尽图（agent 自己画的 SVG，用 content_base64 放进 content/media/） */
function burndownSvg() {
  const actual = [60, 59, 54, 49, 40, 32, 21, 10, 0]
  const x = (i: number) => 48 + i * 46
  const y = (v: number) => 220 - v * 2.5
  const pts = actual.map((v, i) => `${x(i)},${y(v)}`).join(' ')
  const grid = [60, 40, 20, 0].map((v) => `<line x1="48" y1="${y(v)}" x2="416" y2="${y(v)}" stroke="#ecebe8"/><text x="40" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')
  const weeks = [0, 2, 4, 6, 8].map((i) => `<text x="${x(i)}" y="244" text-anchor="middle">W${i + 1}</text>`).join('')
  const dots = actual.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="3"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="280" viewBox="0 0 440 280" font-family="-apple-system, 'PingFang SC', 'Segoe UI', sans-serif">
<rect width="440" height="280" fill="#ffffff"/>
<text x="24" y="34" font-size="15" font-weight="600" fill="#1f1e1c">M3 燃尽（剩余故事点）</text>
<g font-size="11" fill="#9b9a97">${grid}${weeks}</g>
<line x1="48" y1="70" x2="416" y2="220" stroke="#b9b8b4" stroke-width="1.5" stroke-dasharray="5 5"/>
<polyline points="${pts}" fill="none" stroke="#2f6fe4" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
<g fill="#2f6fe4">${dots}</g>
<g font-size="11"><rect x="292" y="22" width="10" height="3" fill="#2f6fe4"/><text x="308" y="28" fill="#5f5e5b">实际</text><rect x="352" y="22" width="10" height="3" fill="#b9b8b4"/><text x="368" y="28" fill="#5f5e5b">理想</text></g>
</svg>`
}

/** 2000 个元素的白板：25 个分组框，每个里 60 张便签、20 条连线、一行字 */
function bigBoard(n = 2000) {
  const colors = ['yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'teal', 'green', 'gray']
  const els: any[] = []
  for (let f = 0; els.length < n; f++) {
    const fx = (f % 5) * 1500
    const fy = Math.floor(f / 5) * 1400
    els.push({ id: `f${f}`, kind: 'frame', x: fx, y: fy, w: 1400, h: 1300, title: `Sprint ${f + 1}`, color: colors[f % 9] })
    for (let i = 0; i < 60 && els.length < n; i++)
      els.push({ id: `n${f}-${i}`, kind: 'note', x: fx + 40 + (i % 6) * 220, y: fy + 80 + Math.floor(i / 6) * 120, w: 200, h: 100, text: `任务 ${i + 1}：第 ${f + 1} 组，写清楚验收标准`, color: colors[(i + f) % 9] })
    for (let i = 0; i < 20 && els.length < n; i++) els.push({ id: `a${f}-${i}`, kind: 'arrow', from: { id: `n${f}-${i}` }, to: { id: `n${f}-${i + 7}` } })
    if (els.length < n) els.push({ id: `t${f}`, kind: 'text', x: fx, y: fy - 60, text: `区域 ${f + 1}`, size: 'l' })
  }
  return { title: `${n} 个元素`, elements: els }
}

let admin: APIRequestContext
let member: APIRequestContext
let editor2: APIRequestContext
let ws = ''
let adminName = ''
let mcp: Mcp
let adminCtx: BrowserContext
let memberCtx: BrowserContext
let editor2Ctx: BrowserContext
let id = ''
let newNote = ''

/** 浏览器上下文（录屏见 record） */
async function ctxFor(browser: Browser, api: APIRequestContext, extra: Parameters<Browser['newContext']>[0] = {}) {
  return browser.newContext({
    storageState: await api.storageState(),
    viewport: { width: 1320, height: 900 },
    ...extra,
  })
}

/**
 * 录屏。Playwright 自己的录屏（video: 'on'）要它那份 ffmpeg，本机没装、也不下载；这里用 Chrome 的截屏流（CDP
 * Page.startScreencast）把画面变化的每一帧存下来，结束时用系统的 ffmpeg 按时间戳拼成 test-results/m4-whiteboard/videos/<name>.mp4；
 * 没有 ffmpeg 就留下帧图片。返回停止录制的函数。
 */
async function record(page: Page, name: string) {
  const dir = join(shots, 'videos', name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const cdp = await page.context().newCDPSession(page)
  const frames: { file: string; t: number }[] = []
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const file = join(dir, `${String(frames.length).padStart(5, '0')}.jpg`)
    writeFileSync(file, Buffer.from(data, 'base64'))
    frames.push({ file, t: metadata.timestamp ?? Date.now() / 1000 })
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
  })
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: 1320, maxHeight: 900 })
  return async () => {
    await cdp.send('Page.stopScreencast').catch(() => {})
    await cdp.detach().catch(() => {})
    if (frames.length < 2) return
    const list = frames.map((fr, i) => `file '${fr.file}'\nduration ${Math.max(0.02, (frames[i + 1]?.t ?? fr.t + 1) - fr.t).toFixed(3)}`)
    writeFileSync(join(dir, 'frames.txt'), list.join('\n') + `\nfile '${frames[frames.length - 1].file}'\n`)
    const out = join(shots, 'videos', `${name}.mp4`)
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'frames.txt'), '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-pix_fmt', 'yuv420p', '-fps_mode', 'vfr', out])
    if (r.status === 0) rmSync(dir, { recursive: true, force: true })
  }
}

/** 打开作品页，等白板画好；给了 rec 就录屏。close() 停止录屏、关掉页面。 */
async function openBoard(ctx: BrowserContext, artifact: string, errors?: string[], rec?: string) {
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors?.push(String(e)))
  const stop = rec ? await record(page, rec) : null
  await page.goto(`/p/${artifact}`)
  const f = frame(page)
  await expect(f.locator('#status')).toHaveText(/^ready v\d+/, { timeout: 20_000 })
  // 沙箱 iframe 刚画出来时浏览器的命中测试还没更新：等它真能收到鼠标事件（helpers.waitForFrameInput）
  await waitForFrameInput(page)
  const close = async () => {
    await stop?.()
    await page.close()
  }
  return { page, f, close }
}

/** 画布上的元素（不是缩小时的分组框标签） */
const el = (f: FrameLocator, eid: string) => f.locator(`#world g[data-id="${eid}"]`)

async function centerOf(l: Locator): Promise<[number, number]> {
  const b = await l.boundingBox()
  expect(b, 'element on screen').toBeTruthy()
  return [b!.x + b!.width / 2, b!.y + b!.height / 2]
}

/** 等页面画完下一帧（选中框、手柄在 requestAnimationFrame 里重画，不等的话可能拿到上一个选中的手柄） */
const settle = (f: FrameLocator) => f.locator('#app').evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))

/** 点选一个元素，等手柄画好 */
async function pick(page: Page, f: FrameLocator, eid: string) {
  await page.mouse.click(...(await centerOf(el(f, eid))))
  await settle(f)
}

/** 点一下画布的空白处（拿到焦点、清掉选中）：左下角工具栏上面 */
async function clickBlank(page: Page) {
  const b = (await page.locator('iframe.art-frame').boundingBox())!
  await page.mouse.click(b.x + 40, b.y + b.height - 150)
}

/** 按住拖过去（中间分几步，像人拖） */
async function dragBy(page: Page, from: [number, number], dx: number, dy: number, steps = 8, pause = 0) {
  await page.mouse.move(from[0], from[1])
  await page.mouse.down()
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(from[0] + (dx * i) / steps, from[1] + (dy * i) / steps)
    if (pause) await page.waitForTimeout(pause)
  }
  await page.mouse.up()
}

/** 等自动保存落盘 */
async function saved(f: FrameLocator) {
  await expect(f.locator('#app')).toHaveAttribute('data-save', 'saved', { timeout: 10_000 })
}

/** agent 读内容文件，取出 JSON */
async function readBoard(artifact: string) {
  const r = await mcp.call('read_artifact', { artifact_id: artifact, path: 'content/board.json' })
  expect(r.isError, r.text).toBeFalsy()
  return JSON.parse(r.text.slice(r.text.indexOf('{'), r.text.lastIndexOf('}') + 1))
}

const byId = (board: any, eid: string) => board.elements.find((e: any) => e.id === eid)
const liveVersion = async (artifact: string) => (await (await admin.get(`/api/v1/artifacts/${artifact}`)).json()).live_version as number

async function bytesOf(d: Download) {
  const chunks: Buffer[] = []
  for await (const c of (await d.createReadStream())!) chunks.push(c as Buffer)
  return Buffer.concat(chunks)
}

test.describe.serial('M4 白板验收', () => {
  test.beforeAll(async ({ browser, baseURL }) => {
    admin = await pwRequest.newContext({ baseURL })
    await login(admin, ADMIN.email, ADMIN.password)
    const me = await (await admin.get('/api/v1/me')).json()
    ws = me.workspaces[0].id
    adminName = me.user.name
    member = await invite(admin, baseURL, ws, 'qian@example.com', '小钱')
    editor2 = await invite(admin, baseURL, ws, 'sun@example.com', '小孙', 'editor')
    const agent = await makeAgent(admin, baseURL, ws, 'Planner')
    mcp = agent.mcp
    adminCtx = await ctxFor(browser, admin)
    memberCtx = await ctxFor(browser, member)
    editor2Ctx = await ctxFor(browser, editor2)
  })

  test.afterAll(async () => {
    // 关掉上下文才会把录屏写完
    await adminCtx?.close()
    await memberCtx?.close()
    await editor2Ctx?.close()
  })

  test('1. agent 看说明、照 SKILL.md 建一块季度规划白板；网页打开，亮色、暗色、英文截图，没有页面报错；2000 个元素 1 秒内打开', async ({ browser }) => {
    const desc = await mcp.call('describe_type', { type: 'whiteboard' })
    expect(desc.isError, desc.text).toBeFalsy()
    expect(desc.text).toContain('content/board.json')
    expect(desc.text).toContain('Making a good board')
    const board = JSON.parse(fixture)
    expect(board.elements.length).toBeGreaterThanOrEqual(25)
    const kinds = new Set(board.elements.map((e: any) => e.kind))
    for (const k of ['frame', 'note', 'shape', 'text', 'arrow', 'image']) expect(kinds.has(k), k).toBeTruthy()
    expect(new Set(board.elements.map((e: any) => e.color).filter(Boolean)).size).toBeGreaterThanOrEqual(5)

    const made = await mcp.call('create_from_type', {
      type: 'whiteboard',
      title: 'Q1 规划',
      files: [
        { path: 'content/board.json', content: fixture },
        { path: 'content/media/burndown.svg', content_base64: Buffer.from(burndownSvg()).toString('base64') },
      ],
    })
    expect(made.isError, made.text).toBeFalsy()
    id = idOf(made.text)

    const errors: string[] = []
    const { page, f, close } = await openBoard(adminCtx, id, errors, '1-open')
    await expect(page.locator('.type-badge')).toHaveAttribute('data-type', 'whiteboard')
    await expect(f.locator('#status')).toHaveText('ready v1 editable')
    // 一开始“适合全部”：36 个元素都画出来了，分组框标题、便签文字、连线标签、图片都在
    await expect(f.locator('#world g[data-id]')).toHaveCount(board.elements.length)
    await expect(el(f, 'f-risks')).toContainText('风险和未知')
    await expect(el(f, 's3')).toContainText('正式版评审')
    await expect(el(f, 'e3')).toContainText('通过')
    await expect(el(f, 'img-burndown').locator('image')).toHaveAttribute('href', /burndown\.svg$/)
    await page.screenshot({ path: join(shots, 'whiteboard-light.png') })
    // 放大到 100% 看细节
    await clickBlank(page)
    await page.keyboard.press('Meta+0')
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(shots, 'whiteboard-light-100.png') })
    await page.keyboard.press('Shift+Digit1')

    // 暗色（网页跟系统）
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(f.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(shots, 'whiteboard-dark.png') })
    await page.emulateMedia({ colorScheme: 'light' })

    expect(errors).toEqual([])
    await expect(page.locator('[data-tool="page-errors"]')).toHaveCount(0)
    await close()

    // 英文界面（内容还是中文）
    const enCtx = await ctxFor(browser, admin, { locale: 'en-US', colorScheme: 'dark' })
    // 也会在沙箱 iframe 里跑（那里读不了 localStorage）
    await enCtx.addInitScript(() => {
      try {
        localStorage.setItem('oad:locale', 'en')
      } catch {}
    })
    const en = await openBoard(enCtx, id, errors)
    await expect(en.f.locator('html')).toHaveAttribute('lang', 'en')
    await expect(en.f.locator('[data-action="export"]')).toContainText('Export')
    await en.page.screenshot({ path: join(shots, 'whiteboard-dark-en.png') })
    await enCtx.close()
    expect(errors).toEqual([])

    // 2000 个元素：从 iframe 开始加载到第一次画完（能操作）≤ 1 秒
    const big = await mcp.call('create_from_type', { type: 'whiteboard', title: '2000 个元素', files: [{ path: 'content/board.json', content: JSON.stringify(bigBoard(2000)) }] })
    expect(big.isError, big.text).toBeFalsy()
    const bigId = idOf(big.text)
    const times: number[] = []
    for (let i = 0; i < 2; i++) {
      const b = await openBoard(adminCtx, bigId, errors)
      times.push(await b.f.locator('#app').evaluate(() => performance.getEntriesByName('wb-ready')[0].startTime))
      await expect(b.f.locator('#world g[data-id]')).toHaveCount(2000)
      if (i === 1) {
        // 平移、缩放都跟得上：一串滚轮之后画面还是全的
        const c = await centerOf(b.page.locator('iframe.art-frame'))
        await b.page.mouse.move(...c)
        await b.page.keyboard.down('Meta')
        for (let k = 0; k < 10; k++) await b.page.mouse.wheel(0, -60)
        await b.page.keyboard.up('Meta')
        for (let k = 0; k < 10; k++) await b.page.mouse.wheel(40, 30)
        await b.page.waitForTimeout(200)
        await b.page.screenshot({ path: join(shots, 'whiteboard-2000.png') })
      }
      await b.page.close()
    }
    console.log(`2000 个元素打开（iframe 开始加载 → 画完）：${times.map((t) => Math.round(t) + 'ms').join('、')}`)
    expect(Math.min(...times)).toBeLessThan(1000)
    expect(errors).toEqual([])
  })

  test('2. 人在网页上改：加便签写字、双击改字、拖动、拉连线、改颜色、改大小、删除再撤销重做、放一张图；出新版本，agent 读到', async () => {
    const errors: string[] = []
    const { page, f, close } = await openBoard(adminCtx, id, errors, '2-edit')
    const before = await readBoard(id)
    const v0 = await liveVersion(id)
    await clickBlank(page)

    // 加便签：按 N，在“发布 1.0”下面点一下，直接打字
    await page.keyboard.press('n')
    const s4 = (await el(f, 's4').boundingBox())!
    await page.mouse.click(s4.x + s4.width / 2, s4.y + s4.height + 130)
    await expect(f.locator('.wb-editor')).toBeVisible()
    await page.keyboard.type('上线前再压测一轮')
    await page.keyboard.press('Escape')
    await expect(f.locator('.wb-editor')).toHaveCount(0)
    // 写完才真正加进文件（下一帧画出来），排在最后
    const notes = f.locator('#world g[data-kind="note"]')
    await expect(notes).toHaveCount(before.elements.filter((e: any) => e.kind === 'note').length + 1)
    newNote = (await notes.last().getAttribute('data-id'))!
    await expect(el(f, newNote)).toContainText('上线前再压测一轮')

    // 双击改形状里的字
    await page.mouse.dblclick(...(await centerOf(el(f, 's2'))))
    await expect(f.locator('.wb-editor')).toBeVisible()
    await page.keyboard.press('Meta+a')
    await page.keyboard.type('2 月\n多人压测 + 修 bug')
    await page.keyboard.press('Escape')
    await expect(el(f, 's2')).toContainText('多人压测')

    // 拖动“用户访谈”往右：连着它的虚线跟着走
    const e5before = await el(f, 'e5').locator('path').first().getAttribute('d')
    await dragBy(page, await centerOf(el(f, 's5')), 60, 0)
    await expect.poll(() => el(f, 'e5').locator('path').first().getAttribute('d')).not.toBe(e5before)

    // 从“发布说明”下边拉一条连线到新便签
    await pick(page, f, 's6')
    const dot = f.locator('[data-handle="connect"][data-side="bottom"]')
    await expect(dot).toBeVisible()
    const target = await centerOf(el(f, newNote))
    const d0 = await centerOf(dot)
    await dragBy(page, d0, target[0] - d0[0], target[1] - d0[1], 10)
    const arrows = f.locator('#world g[data-kind="arrow"]')
    await expect(arrows).toHaveCount(before.elements.filter((e: any) => e.kind === 'arrow').length + 1)

    // 改颜色：选中 g6（黄色便签），颜色换成粉色
    await pick(page, f, 'g6')
    await f.locator('[data-action="color"]').click()
    await f.locator('.wb-color[data-color="pink"]').click()

    // 改大小：拖“发布说明”右下角的手柄
    await pick(page, f, 's6')
    const se = f.locator('[data-handle="resize"][data-dir="se"]')
    await dragBy(page, await centerOf(se), 40, 24)

    // 删除再撤销、重做（只撤自己的）
    await pick(page, f, 'r3')
    await page.keyboard.press('Delete')
    await expect(el(f, 'r3')).toHaveCount(0)
    await page.keyboard.press('Meta+z')
    await expect(el(f, 'r3')).toHaveCount(1)
    await page.keyboard.press('Meta+Shift+z')
    await expect(el(f, 'r3')).toHaveCount(0)

    // 放一张图：工具条“图片”背后的文件框（拖进来、粘贴走同一条路）——传到 assets，文件里存返回的 path
    await clickBlank(page)
    const shot = await page.screenshot({ clip: { x: 300, y: 120, width: 360, height: 220 } })
    await f.locator('.wb-tools input[type="file"]').setInputFiles({ name: 'board-shot.png', mimeType: 'image/png', buffer: shot })
    const images = f.locator('#world g[data-kind="image"]')
    await expect(images).toHaveCount(before.elements.filter((e: any) => e.kind === 'image').length + 1)

    await saved(f)
    await expect.poll(() => liveVersion(id)).toBeGreaterThan(v0)
    await expect(page.locator('.art-ver-seq')).toHaveText(`v${await liveVersion(id)}`)
    await page.screenshot({ path: join(shots, 'whiteboard-edited.png') })

    // agent 读到每一处改动；文件仍合格式（服务器存每个版本前按 schema 检查过）
    const after = await readBoard(id)
    const note = byId(after, newNote)
    expect(note).toMatchObject({ kind: 'note', text: '上线前再压测一轮', color: 'yellow', author: adminName })
    expect(byId(after, 's2').text).toBe('2 月\n多人压测 + 修 bug')
    expect(byId(after, 's5').x).toBeGreaterThan(byId(before, 's5').x + 100)
    expect(byId(after, 'g6').color).toBe('pink')
    expect(byId(after, 's6').w).toBeGreaterThan(byId(before, 's6').w + 40)
    expect(byId(after, 's6').h).toBeGreaterThan(byId(before, 's6').h + 20)
    expect(byId(after, 'r3')).toBeUndefined()
    const link = after.elements.find((e: any) => e.kind === 'arrow' && e.from?.id === 's6')
    expect(link, JSON.stringify(after.elements.slice(-3))).toMatchObject({ to: { id: newNote } })
    // 其他的没动
    expect(byId(after, 'f-goals')).toEqual(byId(before, 'f-goals'))
    const pic = after.elements.find((e: any) => e.kind === 'image' && !byId(before, e.id))
    expect(pic, JSON.stringify(after.elements.slice(-3))).toMatchObject({ alt: 'board-shot.png' })
    expect(pic.src).toMatch(/^__oaa\/files\/[^/]+\/[^/]+$/)
    expect(after.elements.length).toBe(before.elements.length + 2)
    expect(errors).toEqual([])
    await expect(page.locator('[data-tool="page-errors"]')).toHaveCount(0)
    await close()
  })

  test('3. 两个人同时开着：对方的光标和选中、拖动过程实时可见；同时改不同元素两边都留下', async () => {
    const errors: string[] = []
    const a = await openBoard(adminCtx, id, errors, '3-admin')
    const b = await openBoard(editor2Ctx, id, errors, '3-editor2')
    await expect(b.f.locator('#status')).toHaveText(/ editable$/)
    // 头像：两边都看到对方
    await expect(a.f.locator('.wb-avatar[data-peer]')).toHaveCount(1)
    await expect(b.f.locator('.wb-avatar[data-peer]')).toHaveCount(1)

    // 管理员选中 g1：小孙看到他的光标（带名字）和选中框
    await a.page.mouse.click(...(await centerOf(el(a.f, 'g1'))))
    await expect(b.f.locator('.wb-cursor .wb-cursor-name')).toHaveText(adminName)
    await expect(b.f.locator('[data-peer-sel="g1"]')).toHaveCount(1)
    // 小孙选中 s4：管理员也看到
    await b.page.mouse.click(...(await centerOf(el(b.f, 's4'))))
    await expect(a.f.locator('.wb-cursor .wb-cursor-name')).toHaveText('小孙')
    await expect(a.f.locator('[data-peer-sel="s4"]')).toHaveCount(1)
    await a.page.mouse.move(...(await centerOf(el(a.f, 'g3'))))
    await b.page.waitForTimeout(300)
    await b.page.screenshot({ path: join(shots, 'whiteboard-cursors.png') })

    // 管理员拖 s1，还没松手：小孙那边 s1 已经跟着动了（预览），版本没变
    const v0 = await liveVersion(id)
    const was = (await el(b.f, 's1').boundingBox())!
    const start = await centerOf(el(a.f, 's1'))
    await a.page.mouse.move(...start)
    await a.page.mouse.down()
    for (let i = 1; i <= 12; i++) {
      await a.page.mouse.move(start[0] + i * 8, start[1] + i * 6)
      await a.page.waitForTimeout(30)
    }
    await expect.poll(async () => (await el(b.f, 's1').boundingBox())!.y - was.y).toBeGreaterThan(30)
    await b.page.screenshot({ path: join(shots, 'whiteboard-drag-preview.png') })
    expect(await liveVersion(id)).toBe(v0)
    await a.page.mouse.up()
    // 松手马上存；小孙那边停在新位置
    await expect.poll(() => liveVersion(id)).toBeGreaterThan(v0)
    await saved(a.f)
    const s1 = byId(await readBoard(id), 's1')
    await expect.poll(async () => Math.abs((await el(b.f, 's1').boundingBox())!.y - was.y)).toBeGreaterThan(30)

    // 两人同时拖不同的元素（几乎同时松手，存的时候撞版本，按元素 id 合并）：两边都留下
    const v1 = await liveVersion(id)
    const g2 = byId(await readBoard(id), 'g2')
    const a4 = byId(await readBoard(id), 'a4')
    await Promise.all([dragBy(a.page, await centerOf(el(a.f, 'g2')), 0, 50, 6), dragBy(b.page, await centerOf(el(b.f, 'a4')), 60, 0, 6)])
    await saved(a.f)
    await saved(b.f)
    await expect
      .poll(async () => {
        const now = await readBoard(id)
        return [byId(now, 'g2').y > g2.y + 40, byId(now, 'a4').x > a4.x + 40]
      })
      .toEqual([true, true])
    expect(await liveVersion(id)).toBeGreaterThan(v1)
    // 两个页面最后显示的一样
    const final = await readBoard(id)
    for (const p of [a, b]) {
      await expect(p.f.locator('#status')).toHaveText(new RegExp(`^ready v${await liveVersion(id)}`))
    }
    expect(byId(final, 's1')).toEqual(s1)
    expect(errors).toEqual([])
    await a.close()
    await b.close()
  })

  test('4. 只读成员：没有编辑入口，能平移缩放，能导出 PNG / SVG（全部和选中的）', async () => {
    const errors: string[] = []
    const { page, f, close } = await openBoard(memberCtx, id, errors, '4-readonly')
    const v0 = await liveVersion(id)
    await expect(f.locator('#status')).toHaveText(`ready v${v0}`)
    // 工具只有“选择”和“抓手”，没有撤销重做
    await expect(f.locator('.wb-tools [data-tool]')).toHaveCount(2)
    await expect(f.locator('[data-tool="note"]')).toHaveCount(0)
    await expect(f.locator('[data-action="undo"]')).toBeHidden()
    // 双击不改字，Delete 不删，N 不加便签
    await page.mouse.dblclick(...(await centerOf(el(f, 'g1'))))
    await expect(f.locator('.wb-editor')).toHaveCount(0)
    await page.keyboard.press('Delete')
    await page.keyboard.press('n')
    await expect(el(f, 'g1')).toHaveCount(1)
    await expect(f.locator('[data-action="color"]')).toHaveCount(0)
    // 选中了也没有改大小的手柄、拉连线的点
    await expect(f.locator('[data-handle]')).toHaveCount(0)
    // 拖不动
    const g1 = (await el(f, 'g1').boundingBox())!
    await dragBy(page, await centerOf(el(f, 'g1')), 80, 0)
    expect((await el(f, 'g1').boundingBox())!.x).toBeCloseTo(g1.x, 0)
    // 右键：能复制、能导出，没有编辑项
    await page.mouse.click(...(await centerOf(el(f, 'g1'))), { button: 'right' })
    await expect(f.locator('[data-menu="copy"]')).toBeVisible()
    await expect(f.locator('[data-menu="svg-sel"]')).toBeVisible()
    await expect(f.locator('[data-menu="delete"], [data-menu="cut"], [data-menu="paste"], [data-menu="duplicate"], [data-menu="wrap"]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    // 缩放、适合全部
    await f.locator('[data-action="zoom-in"]').click()
    await f.locator('[data-action="zoom-in"]').click()
    await f.locator('[data-action="fit"]').click()
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(shots, 'whiteboard-readonly.png') })

    // 导出全部：PNG（文件头对、两倍像素），SVG（文字、图片内联）
    const pngDl = page.waitForEvent('download')
    await f.locator('[data-action="export"]').click()
    await f.locator('[data-menu="png"]').click()
    const png = await pngDl
    expect(png.suggestedFilename()).toBe('Q1 规划 · 协作平台组.png')
    const pngBytes = await bytesOf(png)
    expect(pngBytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    expect(pngBytes.readUInt32BE(16)).toBeGreaterThan(4000)
    expect(pngBytes.length).toBeGreaterThan(100_000)

    const svgDl = page.waitForEvent('download')
    await f.locator('[data-action="export"]').click()
    await f.locator('[data-menu="svg"]').click()
    const svg = (await bytesOf(await svgDl)).toString('utf8')
    expect(svg).toMatch(/^(<\?xml[^>]*>\s*)?<svg /)
    // 文字按行拆成 tspan，只查不会折行的短词
    for (const text of ['风险和未知', '正式版', '上线前', '通过', '用户访谈']) expect(svg).toContain(text)
    expect(svg).toMatch(/href="data:image\/svg\+xml[^",]*;base64,/)
    expect(svg).not.toContain('content/media/')
    // 网页传的那张图也内联了（地址不带访问凭据，导出后别人打不开）
    expect(svg).toContain('data:image/png;base64,')
    expect(svg).not.toContain('__oaa/')

    // 只导出选中的：点“风险和未知”的标题选中分组框，右键导出选中的 SVG
    const risks = (await el(f, 'f-risks').boundingBox())!
    await page.mouse.click(risks.x + 30, risks.y + 6)
    await page.mouse.click(risks.x + 30, risks.y + 6, { button: 'right' })
    const selDl = page.waitForEvent('download')
    await f.locator('[data-menu="svg-sel"]').click()
    const sel = (await bytesOf(await selDl)).toString('utf8')
    expect(sel).toContain('风险和未知')
    expect(sel).toContain('二进制')
    expect(sel).not.toContain('正式版')
    expect(sel.length).toBeLessThan(svg.length)

    // 什么都没存
    expect(await liveVersion(id)).toBe(v0)
    expect(errors).toEqual([])
    await expect(page.locator('[data-tool="page-errors"]')).toHaveCount(0)
    await close()
  })

  test('5. 容错：连到不存在的元素的连线跳过并提示，能看原文，其余照常', async () => {
    const board = {
      title: '有问题的白板',
      elements: [
        { id: 'a', kind: 'note', x: 0, y: 0, w: 200, h: 200, text: '好的便签', color: 'green' },
        { id: 'b', kind: 'shape', shape: 'rect', x: 300, y: 50, w: 180, h: 100, text: '好的形状' },
        { id: 'x', kind: 'arrow', from: { id: 'a' }, to: { id: 'gone' } },
      ],
    }
    const made = await mcp.call('create_from_type', { type: 'whiteboard', title: '有问题的白板', files: [{ path: 'content/board.json', content: JSON.stringify(board) }] })
    expect(made.isError, made.text).toBeFalsy()
    const bad = idOf(made.text)
    const errors: string[] = []
    const { page, f, close } = await openBoard(adminCtx, bad, errors, '5-problems')
    await expect(el(f, 'a')).toContainText('好的便签')
    await expect(el(f, 'b')).toContainText('好的形状')
    await expect(el(f, 'x')).toHaveCount(0)
    await expect(f.locator('.wb-problems')).toBeVisible()
    await expect(f.locator('.wb-problems-text')).toHaveAttribute('title', 'x: from/to: no such element')
    await f.locator('.wb-problems button').first().click()
    await expect(f.locator('.wb-source')).toContainText('"gone"')
    await page.screenshot({ path: join(shots, 'whiteboard-problems.png') })
    expect(errors).toEqual([])
    await close()
  })
})
