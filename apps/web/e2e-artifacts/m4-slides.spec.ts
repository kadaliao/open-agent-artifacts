// M4 验收：内置类型 slides（docs/m4-contract.md §4、§7），真服务器 + 真浏览器，录屏。
// 1. agent 先 describe_type，再照 SKILL.md 写的 fixture（12 页、9 种版式、两张图用 content_base64）create_from_type；
//    网页打开没有页面报错，图片都显示，不碰外部地址。
// 2. 网页上改：点标题直接改字、加一页（大图版式，网页上传图片存 __oaa/files/ 路径）、拖缩略图排序、换版式、写备注；
//    出新版本，agent read_artifact 读到全部改动；第二个人（编辑者）开着，看到改动；两人同时改不同的页都留下。
// 3. 跟随演示：管理员演示、翻页，第二个人点“跟随”后跟着翻；演讲者视图；管理员退出，跟随的人也退出。
// 4. 只读成员：没有任何编辑入口，点字不能改；能演示、能导出 PDF 和 PPTX（PDF 查文件头和页数，PPTX 用 zip 读出 XML 查内容）。
//    公开链接的访客：只读、不显示备注、能演示。
// 5. 截图：亮色、暗色、演示、演讲者视图（test-results/m4-slides/）。
// 录屏：Playwright 自带的录屏要它自己的 ffmpeg（不在本机，也不下载），这里用 CDP 截屏流 + 系统的 ffmpeg 写成
// test-results/m4-slides/videos/*.webm；没有 ffmpeg 就不录。
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import { ADMIN } from '../playwright.artifacts.config'
import { frame, idOf, invite, login, makeAgent, waitForFrameInput, type Mcp } from './helpers'

const here = dirname(fileURLToPath(import.meta.url))
const OUT = resolve(here, '../test-results/m4-slides')
mkdirSync(OUT, { recursive: true })
const fixture = readFileSync(join(here, 'fixtures/m4/slides.json'), 'utf8')
const fx = JSON.parse(fixture)

// ---------- 测试用的图（PNG，不画字） ----------

type Rgb = [number, number, number]
function png(w: number, h: number, draw: (g: { rect: (x: number, y: number, rw: number, rh: number, c: Rgb, rad?: number, a?: number) => void; line: (x1: number, y1: number, x2: number, y2: number, r: number, c: Rgb) => void }) => void) {
  const px = Buffer.alloc(w * h * 3, 255)
  const set = (x: number, y: number, [r, g, b]: Rgb, a = 1) => {
    x = Math.round(x)
    y = Math.round(y)
    if (x < 0 || y < 0 || x >= w || y >= h) return
    const i = (y * w + x) * 3
    px[i] = px[i] * (1 - a) + r * a
    px[i + 1] = px[i + 1] * (1 - a) + g * a
    px[i + 2] = px[i + 2] * (1 - a) + b * a
  }
  const rect = (x: number, y: number, rw: number, rh: number, c: Rgb, rad = 0, a = 1) => {
    for (let j = 0; j < rh; j++)
      for (let i = 0; i < rw; i++) {
        if (rad) {
          const cx = i < rad ? rad - i : i >= rw - rad ? i - (rw - rad - 1) : 0
          const cy = j < rad ? rad - j : j >= rh - rad ? j - (rh - rad - 1) : 0
          if (cx * cx + cy * cy > rad * rad) continue
        }
        set(x + i, y + j, c, a)
      }
  }
  const dot = (x: number, y: number, r: number, c: Rgb) => {
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (i * i + j * j <= r * r) set(x + i, y + j, c)
  }
  const line = (x1: number, y1: number, x2: number, y2: number, r: number, c: Rgb) => {
    const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1))
    for (let k = 0; k <= n; k++) dot(x1 + ((x2 - x1) * k) / n, y1 + ((y2 - y1) * k) / n, r, c)
  }
  draw({ rect, line })
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3)
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc32(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** 演练时的延迟曲线（竖一点，放在图文各半的半边） */
const latencyPng = () =>
  png(880, 990, ({ rect, line }) => {
    const w = 880
    const h = 990
    rect(0, 0, w, h, [246, 248, 251])
    for (let i = 0; i < 6; i++) rect(80, 160 + i * 140, w - 140, 2, [226, 231, 238])
    for (let x = 80; x < w - 60; x += 24) rect(x, 300, 12, 3, [230, 120, 110])
    const pts = [412, 405, 418, 401, 520, 610, 470, 300, 262, 255, 258, 252, 256, 250]
    const xs = pts.map((_, i) => 80 + (i * (w - 140)) / (pts.length - 1))
    const ys = pts.map((v) => h - 80 - ((v - 150) / 520) * (h - 260))
    for (let i = 0; i < pts.length - 1; i++) {
      for (let x = Math.round(xs[i]); x < xs[i + 1]; x++) {
        const y = ys[i] + ((ys[i + 1] - ys[i]) * (x - xs[i])) / (xs[i + 1] - xs[i])
        rect(x, y, 1, h - 80 - y, [47, 107, 255], 0, 0.1)
      }
      line(xs[i], ys[i], xs[i + 1], ys[i + 1], 4, [47, 107, 255])
    }
    rect(80, h - 80, w - 140, 3, [180, 188, 200])
  })

/** 部署示意：一个网关，两个可用区各三个节点 */
const archPng = () =>
  png(1600, 760, ({ rect, line }) => {
    rect(620, 40, 360, 110, [22, 32, 51], 18)
    line(800, 150, 420, 300, 3, [150, 160, 178])
    line(800, 150, 1180, 300, 3, [150, 160, 178])
    for (const zx of [120, 880]) {
      rect(zx, 300, 600, 400, [236, 241, 250], 24)
      for (let i = 0; i < 3; i++) rect(zx + 50 + i * 180, 420, 140, 180, [47, 107, 255], 16, i === 2 ? 0.35 : 1)
    }
  })

/** 网页上传的那张：监控大盘的样子 */
const dashboardPng = () =>
  png(1280, 720, ({ rect }) => {
    rect(0, 0, 1280, 720, [244, 246, 250])
    for (let i = 0; i < 3; i++) rect(40 + i * 410, 40, 380, 180, [255, 255, 255], 14)
    rect(40, 250, 1200, 430, [255, 255, 255], 14)
    for (let i = 0; i < 24; i++) rect(80 + i * 48, 640 - (i % 7) * 40 - 60, 30, (i % 7) * 40 + 60, [47, 107, 255], 4, 0.85)
  })

// ---------- 只存储（不压缩）的 zip 读取：PPTX 是 kit.zip 写的 ----------

function unzip(buf: Buffer) {
  let end = buf.length - 22
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--
  expect(end, '找不到 zip 的目录结尾').toBeGreaterThanOrEqual(0)
  const count = buf.readUInt16LE(end + 10)
  let p = buf.readUInt32LE(end + 16)
  const files = new Map<string, Buffer>()
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50)
    const method = buf.readUInt16LE(p + 10)
    const size = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extra = buf.readUInt16LE(p + 30)
    const comment = buf.readUInt16LE(p + 32)
    const off = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8')
    expect(method, name).toBe(0)
    expect(buf.readUInt32LE(off)).toBe(0x04034b50)
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28)
    files.set(name, buf.subarray(start, start + size))
    p += 46 + nameLen + extra + comment
  }
  return files
}

// ---------- 公共 ----------

let admin: APIRequestContext
let editor: APIRequestContext
let viewer: APIRequestContext
let ws = ''
let mcp: Mcp
let id = ''
const contexts: BrowserContext[] = []
const outside: string[] = []
const errors: string[] = []

async function ctxFor(browser: Browser, api: APIRequestContext | null, opts: Parameters<Browser['newContext']>[0] = {}) {
  const ctx = await browser.newContext({ storageState: api ? await api.storageState() : undefined, acceptDownloads: true, ...opts })
  contexts.push(ctx)
  return ctx
}

// ---------- 录屏 ----------

const FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0 ? 'ffmpeg' : null
const recorders: (() => Promise<void>)[] = []

/** 录下这个页面（包括里面的 iframe），测试结束时按真实时间写成 10 帧每秒的 webm */
async function record(page: Page, name: string) {
  if (!FFMPEG) return
  const cdp = await page.context().newCDPSession(page)
  const frames: { buf: Buffer; t: number }[] = []
  cdp.on('Page.screencastFrame', (f) => {
    frames.push({ buf: Buffer.from(f.data, 'base64'), t: f.metadata.timestamp ?? Date.now() / 1000 })
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
  })
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: 1320, maxHeight: 900 })
  recorders.push(async () => {
    await cdp.send('Page.stopScreencast').catch(() => {})
    if (!frames.length) return
    mkdirSync(join(OUT, 'videos'), { recursive: true })
    const fps = 10
    const ff = spawn(FFMPEG, ['-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', String(fps), '-i', 'pipe:0', '-y', '-an', '-c:v', 'vp8', '-b:v', '1M', '-deadline', 'realtime', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', join(OUT, 'videos', `${name}.webm`)])
    ff.on('error', () => {})
    const done = new Promise((res) => ff.on('close', res))
    frames.forEach((f, i) => {
      const next = frames[i + 1]?.t ?? f.t + 1
      // 画面没变时浏览器不发帧：按时间差重复这一帧（最多 20 秒）
      const n = Math.min(fps * 20, Math.max(1, Math.round((next - f.t) * fps)))
      for (let k = 0; k < n; k++) ff.stdin.write(f.buf)
    })
    ff.stdin.end()
    await done
  })
}

function watch(page: Page, who: string) {
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (/^(https?|wss?):$/.test(u.protocol) && !['127.0.0.1', 'localhost'].includes(u.hostname)) outside.push(r.url())
  })
  page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`))
}

/** 打开作品，等幻灯片页面画好 */
async function openDeck(ctx: BrowserContext, who: string, url = `/p/${id}`, frameSel = 'iframe.art-frame') {
  const page = await ctx.newPage()
  watch(page, who)
  await record(page, `${recorders.length + 1}-${who}`)
  await page.goto(url)
  const f = page.frameLocator(frameSel)
  await expect(f.locator('#app[data-ready]')).toBeVisible({ timeout: 20_000 })
  // 沙箱 iframe 刚画出来时浏览器的命中测试还没更新：等它真能收到鼠标事件（helpers.waitForFrameInput）
  await waitForFrameInput(page, frameSel)
  return { page, f }
}

/** 等本地改动都存好 */
async function saved(f: ReturnType<typeof frame>) {
  await expect(f.locator('.k-status')).toHaveAttribute('data-status', 'saved', { timeout: 15_000 })
}

/** agent 读主内容文件，解析成 JSON */
async function agentDeck() {
  const r = await mcp.call('read_artifact', { artifact_id: id })
  expect(r.isError, r.text).toBeFalsy()
  const at = r.text.indexOf('## content/deck.json')
  expect(at, r.text).toBeGreaterThanOrEqual(0)
  const body = r.text.slice(r.text.indexOf('\n', at) + 1)
  return JSON.parse(body)
}

const ids = (f: ReturnType<typeof frame>) => f.locator('.ed-th').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.id))

const EDIT_UI = '[data-tool="add"], [data-tool="layout"], [data-tool="theme"], [data-tool="insert"], [data-tool="undo"], [data-tool="redo"], .ed-rail-add, .ed-th-more, textarea.ed-notes-input, [data-field][data-ph]'

test.describe.serial('M4 slides 验收', () => {
  test.beforeAll(async ({ baseURL }) => {
    admin = await pwRequest.newContext({ baseURL })
    await login(admin, ADMIN.email, ADMIN.password)
    ws = (await (await admin.get('/api/v1/me')).json()).workspaces[0].id
    editor = await invite(admin, baseURL, ws, 'qian@example.com', '小钱', 'editor')
    viewer = await invite(admin, baseURL, ws, 'zhao@example.com', '小赵', 'viewer')
    mcp = (await makeAgent(admin, baseURL, ws, 'Writer')).mcp
  })

  test.afterAll(async () => {
    for (const r of recorders) await r().catch(() => {})
    for (const c of contexts) await c.close().catch(() => {})
  })

  let A: { page: Page; f: ReturnType<typeof frame> }
  let B: { page: Page; f: ReturnType<typeof frame> }

  test('1. agent 照 SKILL.md 建一份评审稿：12 页、9 种版式、两张图；网页打开没有报错，图都在', async ({ browser }) => {
    const desc = await mcp.call('describe_type', { type: 'slides' })
    expect(desc.isError, desc.text).toBeFalsy()
    for (const s of ['content/deck.json', 'big-number', 'image-right', 'content_base64', 'Common mistakes']) expect(desc.text).toContain(s)

    expect(fx.slides.length).toBeGreaterThanOrEqual(8)
    expect(new Set(fx.slides.map((s: any) => s.layout)).size).toBeGreaterThanOrEqual(5)
    const made = await mcp.call('create_from_type', {
      type: 'slides',
      title: '订单服务迁移评审',
      files: [
        { path: 'content/deck.json', content: fixture },
        { path: 'content/media/latency.png', content_base64: latencyPng().toString('base64') },
        { path: 'content/media/arch.png', content_base64: archPng().toString('base64') },
      ],
    })
    expect(made.isError, made.text).toBeFalsy()
    id = idOf(made.text)

    A = await openDeck(await ctxFor(browser, admin), '管理员')
    await expect(A.page.locator('.type-badge')).toHaveText('幻灯片')
    await expect(A.f.locator('.ed-th')).toHaveCount(fx.slides.length)
    expect(await ids(A.f)).toEqual(fx.slides.map((s: any) => s.id))
    await expect(A.f.locator('.ed-canvas .sl[data-layout="title"]')).toBeVisible()
    await expect(A.f.locator('.ed-chip')).toBeHidden()

    // 两张图：翻到那两页，图片解出来了
    for (const sid of ['dashboard', 'arch']) {
      await A.f.locator(`.ed-th[data-id="${sid}"]`).click()
      const img = A.f.locator('.ed-canvas img.sl-img')
      await expect(img).toHaveCount(1)
      await expect.poll(() => img.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
      // 这份稿子的字都放得下
      await expect(A.f.locator('.ed-chip')).toBeHidden()
    }
    await A.f.locator('.ed-th[data-id="cover"]').click()
    await A.page.screenshot({ path: join(OUT, 'editor-light.png') })
    await expect(A.page.locator('[data-tool="page-errors"]')).toHaveCount(0)
    expect(errors).toEqual([])
    expect(outside).toEqual([])
  })

  test('2. 网页上改字、加页（上传图片）、拖动排序、换版式、写备注 → 新版本，agent 读到；第二个人看到；两人同时改不同的页都留下', async ({ browser }) => {
    B = await openDeck(await ctxFor(browser, editor), '小钱')
    const v0 = (await (await admin.get(`/api/v1/artifacts/${id}`)).json()).live_version

    // 改字：点标题，全选，打字
    await A.f.locator('.ed-th[data-id="decide"]').click()
    const title = A.f.locator('.ed-canvas [data-field="title"]')
    await title.click()
    await expect(title).toHaveAttribute('contenteditable', /.+/)
    await A.page.keyboard.press('ControlOrMeta+A')
    await A.page.keyboard.type('今天要拍板的两件事')
    await A.page.keyboard.press('Escape')
    await expect(title).not.toHaveAttribute('contenteditable', /.*/)
    await expect(title).toHaveText('今天要拍板的两件事')
    await saved(A.f)

    // 加一页：大图版式，网页上传图片，写标题
    await A.f.locator('.ed-th[data-id="dashboard"]').click()
    await A.f.locator('[data-tool="add"]').click()
    await A.f.locator('.ed-layout[data-layout="image"]').click()
    await expect(A.f.locator('.ed-th')).toHaveCount(fx.slides.length + 1)
    await expect(A.f.locator('.ed-canvas .sl')).toHaveAttribute('data-layout', 'image')
    const chooser = A.page.waitForEvent('filechooser')
    await A.f.locator('.ed-canvas [data-field="image"]').click()
    await (await chooser).setFiles({ name: 'dashboard.png', mimeType: 'image/png', buffer: dashboardPng() })
    const up = A.f.locator('.ed-canvas img.sl-img')
    await expect(up).toHaveAttribute('data-src', /^__oaa\/files\//, { timeout: 15_000 })
    await expect.poll(() => up.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    await A.f.locator('.ed-canvas [data-field="title"]').click()
    await A.page.keyboard.type('新集群的监控大盘')
    await A.page.keyboard.press('Escape')
    await saved(A.f)
    const newId = (await ids(A.f))[fx.slides.findIndex((s: any) => s.id === 'dashboard') + 1]

    // 拖动排序：把“压测结果”拖到“今天要拍板的两件事”前面
    const src = await A.f.locator('.ed-th[data-id="result"]').boundingBox()
    const dst = await A.f.locator('.ed-th[data-id="decide"]').boundingBox()
    await A.page.mouse.move(src!.x + src!.width / 2, src!.y + src!.height / 2)
    await A.page.mouse.down()
    await A.page.mouse.move(src!.x + src!.width / 2, src!.y + src!.height / 2 - 12, { steps: 3 })
    await A.page.mouse.move(dst!.x + dst!.width / 2, dst!.y + 12, { steps: 10 })
    await A.page.mouse.up()
    await expect.poll(async () => (await ids(A.f)).slice(0, 3)).toEqual(['cover', 'result', 'decide'])
    await saved(A.f)

    // 换版式：两栏 → 标题和要点，两栏的内容搬进正文
    await A.f.locator('.ed-th[data-id="compare"]').click()
    await A.f.locator('[data-tool="layout"]').click()
    await A.f.locator('.ed-layout[data-layout="bullets"]').click()
    await expect(A.f.locator('.ed-canvas .sl')).toHaveAttribute('data-layout', 'bullets')
    await expect(A.f.locator('.ed-canvas [data-field="body"]')).toContainText('48 台物理机')
    // 撤销、重做（键盘）
    await A.page.keyboard.press('ControlOrMeta+z')
    await expect(A.f.locator('.ed-canvas .sl')).toHaveAttribute('data-layout', 'two-column')
    await A.page.keyboard.press('ControlOrMeta+Shift+z')
    await expect(A.f.locator('.ed-canvas .sl')).toHaveAttribute('data-layout', 'bullets')

    // 备注
    await A.f.locator('textarea.ed-notes-input').fill('左右合成一页后，先讲新集群。')
    await saved(A.f)

    // 出了新版本
    const v1 = (await (await admin.get(`/api/v1/artifacts/${id}`)).json()).live_version
    expect(v1).toBeGreaterThan(v0)
    await expect(A.page.locator('.art-ver-seq')).toHaveText(`v${v1}`)

    // 第二个人看到这些改动
    await expect(B.f.locator('.ed-th')).toHaveCount(fx.slides.length + 1)
    await expect.poll(() => ids(B.f)).toEqual(await ids(A.f))
    await B.f.locator('.ed-th[data-id="decide"]').click()
    await expect(B.f.locator('.ed-canvas [data-field="title"]')).toHaveText('今天要拍板的两件事')
    await B.f.locator('.ed-th[data-id="compare"]').click()
    await expect(B.f.locator('.ed-canvas .sl')).toHaveAttribute('data-layout', 'bullets')
    await expect(B.f.locator('textarea.ed-notes-input')).toHaveValue('左右合成一页后，先讲新集群。')

    // 两人同时改不同的页：管理员改引言，小钱改“主要风险”的标题
    await A.f.locator('.ed-th[data-id="voice"]').click()
    await B.f.locator('.ed-th[data-id="risks"]').click()
    await A.f.locator('.ed-canvas [data-field="quote"]').click()
    await B.f.locator('.ed-canvas [data-field="title"]').click()
    await A.page.keyboard.press('ControlOrMeta+A')
    await B.page.keyboard.press('ControlOrMeta+A')
    await A.page.keyboard.type('第二次演练只用了 4 分钟。')
    await B.page.keyboard.type('三个主要风险')
    await A.page.keyboard.press('Escape')
    await B.page.keyboard.press('Escape')
    await saved(A.f)
    await saved(B.f)
    await A.f.locator('.ed-th[data-id="risks"]').click()
    await expect(A.f.locator('.ed-canvas [data-field="title"]')).toHaveText('三个主要风险')
    await B.f.locator('.ed-th[data-id="voice"]').click()
    await expect(B.f.locator('.ed-canvas [data-field="quote"]')).toHaveText('第二次演练只用了 4 分钟。')

    // agent 读到全部改动
    await expect
      .poll(async () => {
        const d = await agentDeck()
        const by = Object.fromEntries(d.slides.map((s: any) => [s.id, s]))
        return [by.risks?.title, by.voice?.quote]
      })
      .toEqual(['三个主要风险', '第二次演练只用了 4 分钟。'])
    const d = await agentDeck()
    const by = Object.fromEntries(d.slides.map((s: any) => [s.id, s]))
    expect(d.slides).toHaveLength(fx.slides.length + 1)
    expect(new Set(d.slides.map((s: any) => s.id)).size).toBe(d.slides.length)
    expect(d.slides.slice(0, 3).map((s: any) => s.id)).toEqual(['cover', 'result', 'decide'])
    expect(by.decide.title).toBe('今天要拍板的两件事')
    expect(by.compare.layout).toBe('bullets')
    expect(by.compare.body).toContain('48 台物理机')
    expect(by.compare.body).toContain('Kubernetes')
    expect(by.compare.left).toBeUndefined()
    expect(by.compare.notes).toBe('左右合成一页后，先讲新集群。')
    expect(by[newId]).toMatchObject({ layout: 'image', title: '新集群的监控大盘' })
    expect(by[newId].image.src).toMatch(/^__oaa\/files\//)
    expect(d.slides.findIndex((s: any) => s.id === newId)).toBe(d.slides.findIndex((s: any) => s.id === 'dashboard') + 1)
    // 没动的页原样
    expect(by.rollout.rows).toEqual(fx.slides.find((s: any) => s.id === 'rollout').rows)
    expect(by.timeline.elements).toEqual(fx.slides.find((s: any) => s.id === 'timeline').elements)
    expect(errors).toEqual([])
  })

  test('3. 跟随演示：管理员演示翻页，第二个人跟着翻；演讲者视图；管理员退出，跟随也结束', async () => {
    const n = fx.slides.length + 1
    await A.f.locator('.ed-th[data-id="result"]').click()
    await A.f.locator('[data-tool="present"]').click()
    await expect(A.f.locator('.pv')).toBeVisible()
    await expect(A.f.locator('.pv-count')).toHaveText(`2 / ${n}`)

    // 第二个人看到“正在演示”，点跟随
    await expect(B.f.locator('.ed-presenting')).toBeVisible()
    await B.f.locator('[data-tool="follow"]').click()
    await expect(B.f.locator('.pv')).toBeVisible()
    await expect(B.f.locator('.pv-follow')).toBeVisible()
    await expect(B.f.locator('.pv-count')).toHaveText(`2 / ${n}`)

    // 管理员翻两页（方向键、空格），跟随的人跟着翻
    await A.page.keyboard.press('ArrowRight')
    await A.page.keyboard.press(' ')
    await expect(A.f.locator('.pv-count')).toHaveText(`4 / ${n}`)
    await expect(B.f.locator('.pv-count')).toHaveText(`4 / ${n}`)
    await expect(B.f.locator('.pv-slot .sl')).toHaveAttribute('data-id', 'compare')
    // 跟随的人自己按键不翻页
    await B.page.keyboard.press('ArrowRight')
    await expect(B.f.locator('.pv-count')).toHaveText(`4 / ${n}`)
    // 点一下也能翻
    await A.page.mouse.click(660, 450)
    await expect(B.f.locator('.pv-count')).toHaveText(`5 / ${n}`)
    await A.page.mouse.move(660, 300)
    await A.page.mouse.move(670, 320)
    await A.page.screenshot({ path: join(OUT, 'present.png') })
    await B.page.screenshot({ path: join(OUT, 'follow.png') })

    // 演讲者视图：当前页、下一页、备注、计时
    await A.page.keyboard.press('s')
    await expect(A.f.locator('.pp')).toBeVisible()
    await expect(A.f.locator('.pp-count')).toHaveText(`5 / ${n}`)
    await expect(A.f.locator('.pp-notes')).toHaveText(fx.slides.find((s: any) => s.id === 'dashboard').notes)
    await expect(A.f.locator('.pp-next .sl')).toHaveCount(1)
    await expect(A.f.locator('.pp-timer')).toHaveText(/^\d\d:\d\d$/)
    await A.page.screenshot({ path: join(OUT, 'presenter.png') })
    await A.page.keyboard.press('s')
    await expect(A.f.locator('.pp')).toBeHidden()

    // 管理员退出：跟随的人也退出，回到编辑界面
    await A.page.keyboard.press('Escape')
    await expect(A.f.locator('.pv')).toHaveCount(0)
    await expect(B.f.locator('.pv')).toHaveCount(0)
    await expect(B.f.locator('.ed-presenting')).toHaveCount(0)
    // 演示不改文件
    expect(errors).toEqual([])
  })

  test('4. 只读成员没有编辑入口，能演示、能导出 PDF 和 PPTX；公开链接的访客只读、看不到备注', async ({ browser }) => {
    const n = fx.slides.length + 1
    const V = await openDeck(await ctxFor(browser, viewer), '小赵')
    await expect(V.f.locator('.ed-th')).toHaveCount(n)
    await expect(V.f.locator(EDIT_UI)).toHaveCount(0)
    await expect(V.f.locator('#app')).toHaveClass(/is-readonly/)
    await V.f.locator('.ed-th[data-id="decide"]').click()
    await V.f.locator('.ed-canvas [data-field="title"]').click()
    await expect(V.f.locator('[contenteditable]')).toHaveCount(0)
    await expect(V.f.locator('.ed-notes-text')).toHaveText(fx.slides.find((s: any) => s.id === 'decide').notes)
    // 键盘删页也不行
    await V.f.locator('.ed-th[data-id="decide"]').focus()
    await V.page.keyboard.press('Delete')
    await expect(V.f.locator('.ed-th')).toHaveCount(n)
    await V.page.screenshot({ path: join(OUT, 'viewer.png') })

    // 演示
    await V.f.locator('[data-tool="present"]').click()
    await expect(V.f.locator('.pv')).toBeVisible()
    await V.page.keyboard.press('ArrowRight')
    await expect(V.f.locator('.pv-count')).toHaveText(`4 / ${n}`)
    await V.page.keyboard.press('Escape')
    await expect(V.f.locator('.pv')).toHaveCount(0)

    // 导出 PDF
    await V.f.locator('[data-tool="export"]').click()
    let dl = V.page.waitForEvent('download', { timeout: 60_000 })
    await V.f.locator('[data-action="export-pdf"]').click()
    const pdfDl = await dl
    expect(pdfDl.suggestedFilename()).toBe('订单服务迁移评审.pdf')
    const pdf = readFileSync((await pdfDl.path())!)
    const s = pdf.toString('latin1')
    expect(s.startsWith('%PDF-1.4')).toBe(true)
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(s.match(/\/Type \/Page\b(?!s)/g)).toHaveLength(n)
    expect(s.match(/\/MediaBox \[0 0 960 540\]/g)).toHaveLength(n)
    expect(pdf.length).toBeGreaterThan(n * 20_000)

    // 导出 PPTX：读 XML 查内容
    await V.f.locator('[data-tool="export"]').click()
    dl = V.page.waitForEvent('download', { timeout: 60_000 })
    await V.f.locator('[data-action="export-pptx"]').click()
    const pptxDl = await dl
    expect(pptxDl.suggestedFilename()).toBe('订单服务迁移评审.pptx')
    const files = unzip(readFileSync((await pptxDl.path())!))
    const text = (name: string) => files.get(name)?.toString('utf8') ?? ''
    for (const p of ['[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/theme/theme1.xml'])
      expect(files.has(p), p).toBe(true)
    expect(text('ppt/presentation.xml').match(/<p:sldId /g)).toHaveLength(n)
    expect(text('ppt/presentation.xml')).toContain('<p:sldSz cx="12192000" cy="6858000"/>')
    const slideXml = (i: number) => text(`ppt/slides/slide${i}.xml`)
    for (let i = 1; i <= n; i++) expect(slideXml(i), `slide${i}`).toMatch(/^<\?xml[\s\S]*<\/p:sld>$/)
    // 第 3 页是改过标题的那页（排序之后）；文字是文本框，不是图
    expect(slideXml(3)).toContain('<a:t>今天要拍板的两件事</a:t>')
    expect(slideXml(3)).toContain('txBox="1"')
    expect(slideXml(3)).toContain('<a:buChar char="•"/>')
    expect(slideXml(1)).toContain('<a:t>订单服务迁移到新集群</a:t>')
    // 表格页是真表格
    const tableIdx = (await ids(V.f)).indexOf('rollout') + 1
    expect(slideXml(tableIdx)).toContain('<a:tbl>')
    expect(slideXml(tableIdx)).toContain('<a:t>回滚条件</a:t>')
    // 图片：三张（agent 加的两张、网页上传的一张）
    const media = [...files.keys()].filter((k) => k.startsWith('ppt/media/'))
    expect(media).toHaveLength(3)
    for (const m of media) expect(files.get(m)!.subarray(0, 4).toString('latin1')).toBe('\x89PNG')
    const picSlides = [...Array(n).keys()].filter((i) => slideXml(i + 1).includes('<p:pic>'))
    expect(picSlides).toHaveLength(3)
    // 备注
    expect(text('ppt/notesSlides/notesSlide1.xml')).toContain('开场 30 秒')
    await expect(V.page.locator('[data-tool="page-errors"]')).toHaveCount(0)

    // 公开链接：不登录，只读，不显示备注，能演示
    const sh = await admin.post(`/api/v1/pages/${id}/share`, { data: {} })
    expect(sh.ok(), await sh.text()).toBeTruthy()
    const { url } = await sh.json()
    const P = await openDeck(await ctxFor(browser, null), '访客', url, '#oaa-frame')
    await expect(P.f.locator('.ed-th')).toHaveCount(n)
    await expect(P.f.locator(EDIT_UI)).toHaveCount(0)
    await expect(P.f.locator('.ed-notes')).toBeHidden()
    await P.f.locator('[data-tool="present"]').click()
    await expect(P.f.locator('.pv-count')).toHaveText(`1 / ${n}`)
    await P.page.keyboard.press('Escape')
    expect(errors).toEqual([])
    expect(outside).toEqual([])
  })

  test('5. 暗色界面截图', async ({ browser }) => {
    const D = await openDeck(await ctxFor(browser, admin, { colorScheme: 'dark' }), '管理员（暗色）')
    await D.f.locator('.ed-th[data-id="dashboard"]').click()
    await expect(D.f.locator('.ed-canvas .sl')).toHaveAttribute('data-layout', 'image-right')
    await D.page.screenshot({ path: join(OUT, 'editor-dark.png') })
    await D.f.locator('[data-tool="theme"]').click()
    await expect(D.f.locator('.ed-palette')).toHaveCount(6)
    await D.page.screenshot({ path: join(OUT, 'theme-dark.png') })
    await D.page.keyboard.press('Escape')
    expect(errors).toEqual([])
  })
})
