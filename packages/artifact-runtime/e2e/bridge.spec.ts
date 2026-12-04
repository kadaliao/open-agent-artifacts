// 真浏览器：宿主页面里一个 sandbox="allow-scripts"（没有 allow-same-origin → 不透明源，和线上一样）的 iframe，
// 作品页面像服务器注入的那样引 runtime.js；宿主用 dist/host.iife.js（window.OaaHost）和内存里的适配器。
// 内容地址 /c/T1/… 带和线上一样的 CSP sandbox 头。
import { expect, test, type Frame, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const CHANNEL = 'chan-e2e-0123456789abcdef'

const CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; default-src 'self' data: blob:; " +
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "connect-src 'self'; form-action 'none'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'"

// 作品页面（服务器在 <head> 后面注入运行时）
const ARTIFACT = `<!DOCTYPE html><html><head><script src="/c/T1/__oaa/runtime.js" data-oaa-channel="${CHANNEL}"></script>
<meta charset="utf-8"><title>Votes</title></head><body><p id="out">loading</p>
<script>
  window.changes = []
  oaa.ready.then(async (r) => {
    const state = await oaa.use('state')
    state.subscribe('votes/', (c) => window.changes.push(c))
    document.getElementById('out').textContent = 'ready ' + r.artifact.title + ' ' + r.theme
  }, (e) => { document.getElementById('out').textContent = 'failed ' + e.code })
</script></body></html>`

const HOST = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>host</title></head><body>
<iframe id="f" sandbox="allow-scripts" style="width:600px;height:200px"></iframe>
<script src="/host.js"></script>
<script>
  const viewer = { id: 'u1', name: 'Alice', kind: 'user', avatar: null, role: 'editor' }
  const data = new Map()
  const log = { set: [], errors: [] }
  const adapter = {
    async me() { return viewer },
    async members() { return [viewer] },
    async stateGet(k) { return data.get(k) ?? null },
    async stateSet(k, v, ifRev) {
      const cur = data.get(k) ?? null
      if (ifRev !== undefined && (cur ? cur.rev : 0) !== ifRev) throw new OaaHost.AdapterError('rev_conflict', 'conflict', { status: 409, current: cur })
      const e = { key: k, value: v, rev: (cur ? cur.rev : 0) + 1, updated_at: Date.now(), updated_by: viewer }
      data.set(k, e)
      log.set.push([k, v])
      return e
    },
    async stateDelete(k) { data.delete(k) },
    async stateList(p) { return [...data.values()].filter((e) => e.key.startsWith(p)) },
  }
  const iframe = document.getElementById('f')
  window.host = OaaHost.createArtifactHost({
    iframe, channel: '${CHANNEL}', adapter,
    info: { artifact: { id: 'art1', title: 'Votes', version: 3, live: true }, theme: 'light', capabilities: ['user', 'state', 'downloads'], viewer },
    onPageError: (e) => log.errors.push(e),
  })
  window.log = log
  iframe.src = '/c/T1/index.html'
</script></body></html>`

let server: Server
let base = ''

test.beforeAll(async () => {
  const runtime = readFileSync(dist + 'runtime.js')
  const hostJs = readFileSync(dist + 'host.iife.js')
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    const send = (status: number, type: string, body: string | Buffer, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...headers })
      res.end(body)
    }
    const content = { 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*' }
    if (url.pathname === '/host.html') return send(200, 'text/html; charset=utf-8', HOST)
    if (url.pathname === '/host.js') return send(200, 'text/javascript; charset=utf-8', hostJs)
    if (url.pathname === '/c/T1/index.html') return send(200, 'text/html; charset=utf-8', ARTIFACT, content)
    if (url.pathname === '/c/T1/__oaa/runtime.js') return send(200, 'text/javascript; charset=utf-8', runtime, content)
    send(404, 'text/plain', 'not found')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

test.afterAll(() => new Promise<void>((r) => server.close(() => r())))

async function open(page: Page): Promise<Frame> {
  await page.goto(base + '/host.html')
  const frame = page.frameLocator('#f')
  await expect(frame.locator('#out')).toHaveText('ready Votes light')
  return page.frames().find((f) => f.url().endsWith('/c/T1/index.html'))!
}

test('oaa.ready resolves inside the sandboxed iframe, which has an opaque origin', async ({ page }) => {
  const frame = await open(page)
  expect(await frame.evaluate(() => oaa.ready)).toEqual({ artifact: { id: 'art1', title: 'Votes', version: 3, live: true }, theme: 'light' })
  expect(await frame.evaluate(() => origin)).toBe('null')
  expect(await frame.evaluate(() => document.documentElement.dataset.theme)).toBe('light')
  // 没声明的能力
  expect(await frame.evaluate(() => oaa.use('comments'))).toBeNull()
})

test('the page cannot read parent.document or cookies', async ({ page }) => {
  const frame = await open(page)
  const tryRead = (expr: string) =>
    frame.evaluate((src) => {
      try {
        ;(0, eval)(src)
        return 'read'
      } catch (e) {
        return (e as Error).name
      }
    }, expr)
  expect(await tryRead('parent.document.title')).toBe('SecurityError')
  expect(await tryRead('top.document.body')).toBe('SecurityError')
  expect(await tryRead('document.cookie')).toBe('SecurityError')
  expect(await tryRead('localStorage.length')).toBe('SecurityError')
})

test('state.set from the page reaches the adapter; conflicts come back with current', async ({ page }) => {
  const frame = await open(page)
  const entry = await frame.evaluate(async () => (await oaa.use('state'))!.set('votes/u1', { pick: 'pizza' }))
  expect(entry).toMatchObject({ key: 'votes/u1', value: { pick: 'pizza' }, rev: 1, updated_by: { id: 'u1' } })
  expect(await page.evaluate(() => (window as any).log.set)).toEqual([['votes/u1', { pick: 'pizza' }]])
  const err = await frame.evaluate(async () => {
    try {
      await (await oaa.use('state'))!.set('votes/u1', 'x', { ifRev: 0 })
    } catch (e) {
      const x = e as InstanceType<typeof oaa.OaaError>
      return { isOaa: x instanceof oaa.OaaError, code: x.code, current: x.current }
    }
  })
  expect(err).toMatchObject({ isOaa: true, code: 'conflict', current: { rev: 1, value: { pick: 'pizza' } } })
  // 自己写的也通过订阅收到
  await expect.poll(() => frame.evaluate(() => (window as any).changes.map((c: any) => c.key))).toEqual(['votes/u1'])
})

test('pushState from the host reaches the page subscriber', async ({ page }) => {
  const frame = await open(page)
  await page.evaluate(() =>
    (window as any).host.pushState({
      key: 'votes/bob',
      entry: { key: 'votes/bob', value: 'tacos', rev: 4, updated_at: 1, updated_by: null },
      by: { id: 'u2', name: 'Bob', kind: 'user' },
    }),
  )
  await page.evaluate(() => (window as any).host.pushState({ key: 'other/x', entry: null, by: null }))
  await expect
    .poll(() => frame.evaluate(() => (window as any).changes))
    .toEqual([{ key: 'votes/bob', entry: { key: 'votes/bob', value: 'tacos', rev: 4, updated_at: 1, updated_by: null }, by: { id: 'u2', name: 'Bob', kind: 'user' } }])
})

test('downloads.save downloads through the host, with a cleaned file name', async ({ page }) => {
  const frame = await open(page)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    frame.evaluate(async () => (await oaa.use('downloads'))!.save('a,b\n1,2\n', '../../report.csv', 'text/csv')),
  ])
  expect(download.suggestedFilename()).toBe('report.csv')
  expect(download.url().startsWith(`blob:${base}/`)).toBe(true) // object URL 在宿主的源里
  expect(readFileSync(await download.path())).toEqual(Buffer.from('a,b\n1,2\n'))
})

test('setTheme and uncaught page errors', async ({ page }) => {
  const frame = await open(page)
  await frame.evaluate(() => {
    ;(window as any).themes = []
    oaa.on('theme', (t) => (window as any).themes.push(t))
  })
  await page.evaluate(() => (window as any).host.setTheme('dark'))
  await expect.poll(() => frame.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
  expect(await frame.evaluate(() => (window as any).themes)).toEqual(['dark'])
  await frame.evaluate(() => {
    setTimeout(() => {
      throw new Error('boom from the page')
    })
    Promise.reject(new TypeError('async boom'))
  })
  await expect.poll(() => page.evaluate(() => (window as any).log.errors.map((e: any) => e.message))).toEqual([
    expect.stringContaining('boom from the page'),
    'TypeError: async boom',
  ])
})

test('after the iframe reloads, the page handshakes again and keeps working', async ({ page }) => {
  const frame = await open(page)
  await frame.evaluate(() => location.reload())
  await expect(page.frameLocator('#f').locator('#out')).toHaveText('ready Votes light')
  // load 事件之后连接还在
  await page.waitForTimeout(300)
  await frame.evaluate(async () => (await oaa.use('state'))!.set('votes/after', 1))
  await page.evaluate(() => (window as any).host.pushState({ key: 'votes/pushed', entry: null, by: null }))
  await expect.poll(() => frame.evaluate(() => (window as any).changes.map((c: any) => c.key))).toEqual(['votes/after', 'votes/pushed'])
  expect(await page.evaluate(() => (window as any).log.set.map((s: any) => s[0]))).toEqual(['votes/after'])
})

test('opened directly (not in the app), oaa.ready rejects with unavailable', async ({ page }) => {
  await page.goto(base + '/c/T1/index.html')
  await expect(page.locator('#out')).toHaveText('failed unavailable')
  expect(await page.evaluate(() => oaa.use('state'))).toBeNull()
})
