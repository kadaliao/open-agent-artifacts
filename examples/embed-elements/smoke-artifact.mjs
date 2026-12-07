// 冒烟测试：<oaa-artifact>（docs/m5-contract.md §6）。起一个 JWT 登录的 Open Agent Artifacts 和宿主的 server.mjs，用浏览器打开 /artifact：
//   1. 显示：oaa-ready，iframe 里的作品画出来了（sandbox、票据地址在服务器上）；
//   2. 共享状态投票：Alice 投、Bob 打开看到，Bob 投、Alice 那边实时变；
//   3. 自动高度：作品里展开一段，iframe 跟着变高，不出滚动条；
//   4. token 续上：开头给一个 62 秒的 JWT，元素过期前 60 秒自己换；再换成一个服务器不认的，投票时 401 → getToken → 重发成功；
//   5. 没权限：不在任何工作区的 guest 看同一个作品，oaa-error，界面上写一行；
// 另外：主题、语言马上传给页面；downloads → oaa-download 和浏览器下载；follow="live" 时后端发新版本，元素自动换上。
//   OAA_BINARY=/path/to/open-agent-artifacts node smoke-artifact.mjs
// 服务器的作品运行时（/c/…/__oaa/runtime.js）来自网页的构建产物：OAA_WEB_DIR 不给时用仓库里的 apps/web/dist（要有 resize 的新运行时）。
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const here = new URL('.', import.meta.url).pathname
const root = join(here, '../..')
const bin =
  process.env.OAA_BINARY ?? process.env.OAD_BIN ?? [join(root, 'target/release/open-agent-artifacts'), join(root, 'target/debug/open-agent-artifacts')].find(existsSync) ?? 'open-agent-artifacts'
const webDir = process.env.OAA_WEB_DIR ?? join(root, 'apps/web/dist')
const shots = process.env.SHOTS ?? tmpdir()
// 空闲的端口（同一台机器上可能还有别的服务在跑）
const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
    srv.on('error', reject)
  })
const OAA_PORT = Number(process.env.OAA_PORT) || (await freePort())
const PORT = Number(process.env.PORT) || (await freePort())
const OAD = `http://127.0.0.1:${OAA_PORT}`
const SECRET = 'demo-jwt-secret-' + Math.random().toString(36).slice(2)
const kids = []
const stop = () => kids.forEach((k) => k.kill())
process.on('exit', stop)

const wait = async (url, ms = 30_000) => {
  const t0 = Date.now()
  for (;;) {
    try {
      if ((await fetch(url)).status < 500) return
    } catch {
      /* 还没起来 */
    }
    if (Date.now() - t0 > ms) throw new Error('等不到 ' + url)
    await new Promise((r) => setTimeout(r, 200))
  }
}
const fail = (msg) => {
  throw new Error(msg)
}

// 0. 要用到的包先打好（client 的 node 入口要有作品的方法，elements 要有 <oaa-artifact>）
for (const [pkg, file, needle] of [
  ['@open-agent-artifacts/client', 'packages/client/dist/node.js', 'publishDir'],
  ['@open-agent-artifacts/elements', 'packages/elements/dist/elements.js', 'oaa-artifact'],
]) {
  const f = join(root, file)
  if (!existsSync(f) || process.env.REBUILD || !readFileSync(f, 'utf8').includes(needle)) {
    const r = spawnSync('pnpm', ['--filter', pkg, 'build'], { cwd: root, stdio: 'inherit' })
    if (r.status) fail(pkg + ' 打包失败')
  }
}
if (!existsSync(join(webDir, '_oaa/runtime.js'))) fail(`${webDir}/_oaa/runtime.js 不存在：先 pnpm --filter @open-agent-artifacts/web build，或者设 OAA_WEB_DIR`)
if (!readFileSync(join(webDir, '_oaa/runtime.js'), 'utf8').includes('resize')) fail(`${webDir}/_oaa/runtime.js 是旧的（没有 resize）：重新 build 网页`)

// 1. Open Agent Artifacts（JWT 登录，允许宿主的源：CORS、内容的 frame-ancestors）
kids.push(
  spawn(bin, ['serve', '--port', String(OAA_PORT)], {
    env: {
      ...process.env,
      OAA_AUTH: 'jwt',
      OAA_JWT_SECRET: SECRET,
      OAA_ALLOWED_ORIGINS: `http://localhost:${PORT}`,
      OAA_DATA_DIR: mkdtempSync(join(process.env.TMPDIR_OAD ?? tmpdir(), 'oad-embed-artifact-')),
      OAA_WEB_DIR: webDir,
      RUST_LOG: 'warn',
    },
    stdio: 'inherit',
  }),
)
await wait(`${OAD}/api/v1/auth/config`)

// 2. 宿主
kids.push(spawn(process.execPath, ['server.mjs'], { cwd: here, env: { ...process.env, PORT: String(PORT), OAA_URL: OAD, OAA_JWT_SECRET: SECRET }, stdio: 'inherit' }))
await wait(`http://127.0.0.1:${PORT}/`)

// 没装 Playwright 自带的 Chromium 时用本机的 Chrome（不下载浏览器）；OAA_E2E_CHANNEL 可以指定
const bundled = (() => {
  try {
    return existsSync(chromium.executablePath())
  } catch {
    return false
  }
})()
const channel = process.env.OAA_E2E_CHANNEL || (bundled ? undefined : 'chrome')
const browser = await chromium.launch(channel ? { channel } : {})
const errors = []
async function open(who, query = '') {
  const ctx = await browser.newContext({ baseURL: `http://localhost:${PORT}`, viewport: { width: 1200, height: 900 }, acceptDownloads: true })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`))
  // 401（故意给的坏 token）、403 / 404（guest 没权限）是测试里预期的
  page.on('console', (m) => m.type() === 'error' && !/status of 40[134]/.test(m.text()) && errors.push(`${who} 控制台：${m.text()}`))
  await page.goto(`/login?as=${who}&next=${encodeURIComponent('/artifact' + query)}`)
  const logHas = (s, timeout = 20_000) => page.waitForFunction((s) => document.getElementById('log').textContent.includes(s), s, { timeout })
  const frame = page.locator('#vote iframe').contentFrame()
  return { page, logHas, frame }
}
const count = (frame, opt) => frame.locator(`button[data-opt=${opt}] .n`).textContent()
const until = async (f, what, ms = 10_000) => {
  const t0 = Date.now()
  while (!(await f())) {
    if (Date.now() - t0 > ms) fail('等不到：' + what)
    await new Promise((r) => setTimeout(r, 100))
  }
}

// ---- 1. 显示 ----
const A = await open('alice', '?ttl=62')
await A.logHas('vote oaa-ready')
await A.frame.locator('h1').getByText('今天中午吃什么').waitFor({ timeout: 15_000 })
const meta = await A.page.locator('#vote iframe').evaluate((f) => ({ sandbox: f.getAttribute('sandbox'), src: f.src }))
if (meta.sandbox !== 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox') fail('sandbox 不对：' + meta.sandbox)
if (!meta.src.startsWith(OAD + '/c/')) fail('iframe 不是票据地址：' + meta.src)
await A.frame.locator('button[data-opt=noodles]:not([disabled])').waitFor({ timeout: 10_000 })

// ---- 4a. JWT 快过期（62 秒）：元素过期前 60 秒自己换 ----
await A.logHas('getToken 1', 15_000)

// ---- 2. 投票：Alice 投牛肉面，Bob 打开看到；Bob 投饺子，Alice 实时看到 ----
await A.frame.locator('button[data-opt=noodles]').click()
await A.frame.locator('button[data-opt=noodles][aria-pressed=true]').waitFor({ timeout: 10_000 })
const B = await open('bob')
await B.logHas('vote oaa-ready')
await until(async () => (await count(B.frame, 'noodles')) === '1', 'Bob 看到 Alice 的票')
await B.frame.locator('button[data-opt=dumplings]:not([disabled])').click()
await until(async () => (await count(A.frame, 'dumplings')) === '1', 'Alice 实时看到 Bob 的票')

// ---- 3. 自动高度：展开“谁投了什么”，iframe 跟着变高，内容不出滚动条 ----
const frameH = () => A.page.locator('#vote iframe').evaluate((f) => f.getBoundingClientRect().height)
const docH = () => A.frame.locator('html').evaluate((h) => h.scrollHeight)
await until(async () => Math.abs((await frameH()) - (await docH())) <= 1, 'iframe 的高度对上页面内容')
const h0 = await frameH()
await A.frame.locator('#more').click()
await A.frame.locator('#who').getByText('Bob').waitFor()
await until(async () => (await frameH()) > h0 + 20, 'iframe 变高')
await until(async () => Math.abs((await frameH()) - (await docH())) <= 1, '展开后高度对上')
const scroll = await A.frame.locator('html').evaluate((h) => h.scrollHeight > h.clientHeight + 1)
if (scroll) fail('作品里出了滚动条')
const h1 = await frameH()
await A.page.locator('#vote').screenshot({ path: join(shots, 'oaa-artifact-light-zh.png') })

// ---- 4b. token 被服务器拒了（401）：投票时元素调 getToken 换一个，重发成功 ----
await A.page.evaluate(() => (document.getElementById('vote').token = 'not.a.valid-token'))
await A.frame.locator('button[data-opt=salad]').click()
await A.frame.locator('button[data-opt=salad][aria-pressed=true]').waitFor({ timeout: 10_000 })
await A.logHas('getToken 2')
await until(async () => (await count(B.frame, 'salad')) === '1', 'Bob 看到 Alice 改投沙拉')
if ((await A.frame.locator('#status').textContent()).trim()) fail('投票出错：' + (await A.frame.locator('#status').textContent()))

// ---- 5. 没权限：guest 不在任何工作区 ----
await A.logHas('guest oaa-error')
const guestText = await A.page.locator('#guest .oad-el-error').textContent()
if (!/没有权限/.test(guestText)) fail('guest 那里显示的不对：' + guestText)
if (await A.page.locator('#guest iframe').count()) fail('guest 那里还有 iframe')

// ---- 下载：页面 downloads.save → oaa-download → 浏览器下载 ----
const dl = A.page.waitForEvent('download', { timeout: 10_000 })
await A.frame.locator('#csv').click()
const file = await dl
if (file.suggestedFilename() !== 'lunch-votes.csv') fail('下载的文件名：' + file.suggestedFilename())
await A.logHas('vote oaa-download lunch-votes.csv text/csv')

// ---- 主题、语言：马上传给页面 ----
await A.page.locator('#theme').click()
await until(async () => (await A.frame.locator('html').getAttribute('data-theme')) === 'dark', '页面换成深色')
await A.page.locator('#lang').click()
await A.frame.locator('button[data-opt=noodles]').getByText('Beef noodles').waitFor({ timeout: 5000 })
await A.page.waitForTimeout(300)
await A.page.screenshot({ path: join(shots, 'oaa-artifact-dark-en.png'), fullPage: true })
// 换语言、换主题不重新加载
if ((await A.page.locator('#vote iframe').count()) !== 1) fail('换主题、语言时 iframe 被换掉了')

// ---- follow="live"：后端发新版本，元素换上（票数还在：共享状态跟着作品走） ----
await A.page.locator('#publish').click()
await A.logHas('vote oaa-version 2 followed')
await A.logHas('"version":2')
await A.frame.locator('h1').getByText('第 2 版').waitFor({ timeout: 15_000 })
await until(async () => (await count(A.frame, 'salad')) === '1', '新版本里票数还在')
await until(async () => Math.abs((await frameH()) - (await docH())) <= 1, '新版本的高度对上')
await B.logHas('vote oaa-version 2 followed')
await B.page.locator('#vote').screenshot({ path: join(shots, 'oaa-artifact-bob-v2.png') })

if (errors.length) fail('页面出错：\n' + errors.join('\n'))
await browser.close()
console.log(`oaa-artifact 冒烟测试通过（自动高度 ${Math.round(h0)} → ${Math.round(h1)} px；截图在 ${shots}/oaa-artifact-*.png）`)
stop()
process.exit(0)
