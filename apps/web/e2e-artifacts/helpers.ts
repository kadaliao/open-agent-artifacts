// 作品验收测试共用：最小的 MCP 客户端、登录、邀请成员、建 agent、打开作品、录屏。
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

// ---------- 最小的 MCP 客户端（Streamable HTTP） ----------

export class Mcp {
  private session = ''
  private id = 0
  constructor(
    private api: APIRequestContext,
    private token: string,
  ) {}

  private async rpc(method: string, params: unknown, notify = false): Promise<any> {
    const body: any = { jsonrpc: '2.0', method, params }
    if (!notify) body.id = ++this.id
    const r = await this.api.post('/mcp', {
      headers: {
        authorization: `Bearer ${this.token}`,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        ...(this.session ? { 'mcp-session-id': this.session } : {}),
      },
      data: body,
    })
    expect(r.status(), await r.text()).toBeLessThan(300)
    const sid = r.headers()['mcp-session-id']
    if (sid) this.session = sid
    if (notify) return null
    const text = await r.text()
    // SSE（data: 行）或者直接 JSON
    const msgs = text.trim().startsWith('{')
      ? [JSON.parse(text)]
      : text
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .filter(Boolean)
          .map((l) => JSON.parse(l))
    const m = msgs.find((x) => x.id === body.id)
    expect(m, text).toBeTruthy()
    if (m.error) throw new Error(JSON.stringify(m.error))
    return m.result
  }

  async init() {
    await this.rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'e2e', version: '1' },
    })
    await this.rpc('notifications/initialized', {}, true)
  }

  /** 调工具，返回 { text, isError }。 */
  async call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    const r = await this.rpc('tools/call', { name, arguments: args })
    const text = (r.content ?? []).map((c: any) => c.text ?? '').join('\n')
    return { text, isError: r.isError === true }
  }
}

export const idOf = (text: string) => {
  const m = /artifact_id\W+([A-Za-z0-9]{12})/.exec(text)
  expect(m, text).toBeTruthy()
  return m![1]
}

export async function login(api: APIRequestContext, email: string, password: string) {
  const r = await api.post('/api/v1/auth/login', { data: { email, password } })
  expect(r.ok(), await r.text()).toBeTruthy()
}

export async function contextFor(browser: Browser, api: APIRequestContext) {
  return browser.newContext({ storageState: await api.storageState() })
}

export const frame = (page: Page) => page.frameLocator('iframe.art-frame')

export async function openArtifact(ctx: BrowserContext, id: string) {
  const page = await ctx.newPage()
  await page.goto(`/p/${id}`)
  await expect(frame(page).locator('#status')).toHaveText(/^ready v\d+/, { timeout: 20_000 })
  await waitForFrameInput(page)
  return page
}

/**
 * 等 iframe 真能收到鼠标事件再操作。沙箱 iframe（不透明源）在 Chrome 里是单独的进程：刚画出来时浏览器的命中测试
 * 数据还没更新，这时的点击会派给外层页面而丢掉（机器忙时能有几百毫秒；人点不了这么快）。固定等一会儿不够稳，
 * 这里把鼠标在 iframe 左上角附近来回挪，直到 iframe 里收到 pointermove。
 *
 * `bottom`：再看左下角（往里一点，避开滚动条）。M5 整合时查到：有时左上角收得到，下半截的鼠标事件却一直
 * （十几秒以上）派给外层页面的 iframe 元素，页面不重新打开就不好（外层页面在那一点上只有 iframe，没有遮挡；
 * 用 M4 的网页也出现过，是浏览器跨进程派发鼠标事件的问题）。这时返回 false，由调用的地方重新打开页面。
 */
export async function waitForFrameInput(page: Page, sel = 'iframe.art-frame', o: { bottom?: number } = {}): Promise<boolean> {
  const box = await page.locator(sel).boundingBox()
  if (!box) return true
  const html = page.frameLocator(sel).locator('html')
  const probe = async (x: number, y: number, d: number, timeout: number) => {
    await html.evaluate(() => {
      ;(window as any).__oadHit = false
      // 捕获阶段：页面里的元素可能自己拦下 pointermove
      addEventListener('pointermove', () => ((window as any).__oadHit = true), { once: true, capture: true })
    })
    let n = 0
    await expect(async () => {
      n++
      await page.mouse.move(x + (n % 2) * d, y + (n % 2) * d)
      expect(await html.evaluate(() => (window as any).__oadHit)).toBe(true)
    }).toPass({ timeout, intervals: [50] })
  }
  await probe(box.x + 4, box.y + 4, 3, 10_000)
  if (!o.bottom) return true
  try {
    await probe(box.x + 40, box.y + box.height - 20, 3, o.bottom)
    return true
  } catch {
    return false
  }
}

/** 管理员发邀请，新用户凭邀请注册（注册完就是登录状态）。
 *  几个 spec 一起跑时共用一个服务器：邮箱的本地部分加上 `+<spec 文件名>`，各 spec 的同名成员不会撞（显示的名字不变）。 */
export async function invite(admin: APIRequestContext, baseURL: string | undefined, ws: string, email: string, name: string, role = 'viewer') {
  const spec = (() => {
    try {
      return basename(test.info().file).replace(/\.spec\.ts$/, '')
    } catch {
      return ''
    }
  })()
  if (spec) email = email.replace('@', `+${spec}@`)
  const inv = await (await admin.post(`/api/v1/workspaces/${ws}/invites`, { data: { role } })).json()
  const api = await pwRequest.newContext({ baseURL })
  const r = await api.post('/api/v1/auth/signup', { data: { email, password: 'member-password-1', name, invite: inv.token } })
  expect(r.status(), await r.text()).toBe(201)
  return api
}

/** 建一个 agent，连上 MCP。几个 spec 一起跑、名字被前面的 spec 用过时，名字后面加编号（Analyst2；名字里不能有空白）。 */
export async function makeAgent(admin: APIRequestContext, baseURL: string | undefined, ws: string, name: string) {
  let ag: any
  for (let n = 1; ; n++) {
    const r = await admin.post(`/api/v1/workspaces/${ws}/agents`, { data: { name: n === 1 ? name : `${name}${n}`, scope: 'write' } })
    ag = await r.json()
    if (r.status() !== 409 || n >= 9) break
  }
  expect(ag.token, JSON.stringify(ag)).toBeTruthy()
  const api = await pwRequest.newContext({ baseURL })
  const mcp = new Mcp(api, ag.token)
  await mcp.init()
  return { api, mcp, token: ag.token as string, id: (ag.agent?.id ?? ag.id) as string }
}

// ---------- 只存储、不压缩的 zip（测试里现场打类型包用） ----------

const crcTable = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

const crc32 = (b: Buffer) => {
  let c = 0xffffffff
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** 文件名 → 内容，打成一个 zip（方法 0，文件名按 UTF-8，时间固定 1980-01-01）。 */
export function zipStore(files: Record<string, string | Buffer>): Buffer {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let off = 0
  for (const [name, v] of Object.entries(files)) {
    const data = Buffer.isBuffer(v) ? v : Buffer.from(v, 'utf8')
    const nm = Buffer.from(name, 'utf8')
    const crc = crc32(data)
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0x0800, 6)
    lh.writeUInt16LE(0x21, 12)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(data.length, 18)
    lh.writeUInt32LE(data.length, 22)
    lh.writeUInt16LE(nm.length, 26)
    parts.push(lh, nm, data)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0x0800, 8)
    ch.writeUInt16LE(0x21, 14)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(data.length, 20)
    ch.writeUInt32LE(data.length, 24)
    ch.writeUInt16LE(nm.length, 28)
    ch.writeUInt32LE(off, 42)
    central.push(ch, nm)
    off += 30 + nm.length + data.length
  }
  const cd = Buffer.concat(central)
  const n = Object.keys(files).length
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(n, 8)
  end.writeUInt16LE(n, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(off, 16)
  return Buffer.concat([...parts, cd, end])
}

// ---------- 录屏 ----------
//
// Playwright 自己的录屏（video: 'on'、recordVideo）要它那份 ffmpeg，本机不装也不下载。这里用 Chrome 的截屏流
// （CDP Page.startScreencast，包括里面的 iframe）把画面变化的每一帧存下来，停的时候用系统的 ffmpeg 按真实时间
// 拼成 mp4。没有系统 ffmpeg 就不录（不影响测试）。

const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0
const pending = new Set<() => Promise<void>>()

/** 录下这个页面，存成 `dir/name.mp4`。返回停止录制、写出视频的函数（页面关了也要调）。 */
export async function record(page: Page, dir: string, name: string): Promise<() => Promise<void>> {
  if (!HAS_FFMPEG) return async () => {}
  const tmp = join(dir, `.frames-${name}`)
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(tmp, { recursive: true })
  const frames: { file: string; t: number }[] = []
  let cdp: Awaited<ReturnType<BrowserContext['newCDPSession']>>
  try {
    cdp = await page.context().newCDPSession(page)
    cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      const file = join(tmp, `${String(frames.length).padStart(5, '0')}.jpg`)
      writeFileSync(file, Buffer.from(data, 'base64'))
      frames.push({ file, t: metadata.timestamp ?? Date.now() / 1000 })
      cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    })
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: 1320, maxHeight: 900 })
  } catch {
    // 页面已经关了（下载、一闪而过的页面）：不录
    rmSync(tmp, { recursive: true, force: true })
    return async () => {}
  }
  let done: Promise<void> | null = null
  const stop = () =>
    (done ??= (async () => {
      pending.delete(stop)
      await cdp.send('Page.stopScreencast').catch(() => {})
      await cdp.detach().catch(() => {})
      if (frames.length >= 2) {
        // 画面没变时浏览器不发帧：每一帧按到下一帧的真实时间显示
        const list = frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.02, (frames[i + 1]?.t ?? f.t + 1) - f.t).toFixed(3)}`)
        writeFileSync(join(tmp, 'frames.txt'), list.join('\n') + `\nfile '${frames[frames.length - 1].file}'\n`)
        spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(tmp, 'frames.txt'), '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-pix_fmt', 'yuv420p', '-fps_mode', 'vfr', join(dir, `${name}.mp4`)])
      }
      rmSync(tmp, { recursive: true, force: true })
    })())
  pending.add(stop)
  return stop
}

/** 这个上下文里之后打开的每个页面都录下来（`dir/<prefix>-<序号>.mp4`），页面关掉时写出。 */
export function recordContext(ctx: BrowserContext, dir: string, prefix: string) {
  let n = 0
  ctx.on('page', (page) => {
    const name = `${prefix}-${++n}`
    void record(page, dir, name)
      .then((stop) => page.once('close', () => void stop()))
      .catch(() => {})
  })
}

/** 写出还没停的录像（放在 afterAll 里，关上下文之前）。 */
export async function stopRecordings() {
  await Promise.all([...pending].map((s) => s()))
}
