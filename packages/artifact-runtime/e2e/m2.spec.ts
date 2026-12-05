// 真浏览器里的 M2：db 和 room（docs/m2-contract.md §1、§2）。宿主页面里两个 sandbox="allow-scripts" 的 iframe，
// 分别是 Alice 和 Bob 在看同一个作品（各自一个宿主、一个频道）；“服务器”是宿主页面里的内存对象：
// db 的行和规则（write: own）、写了以后像 SSE 那样给两个宿主 pushDb；房间的中转（presence、peers、广播）。
import { expect, test, type Frame, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))

const CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; default-src 'self' data: blob:; " +
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "connect-src 'self'; form-action 'none'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'"

// 作品页面：两个人打开的是同一份
const artifact = (t: string) => `<!DOCTYPE html><html><head><script src="/c/${t}/__oaa/runtime.js" data-oaa-channel="chan-${t}"></script>
<meta charset="utf-8"><title>Sign-ups</title></head><body><p id="out">loading</p>
<script>
  window.rowChanges = []
  window.peerLists = []
  window.messages = []
  oaa.ready.then(async () => {
    const db = await oaa.use('db')
    window.signups = db.collection('signups')
    signups.subscribe((c) => rowChanges.push(c))
    window.room = await oaa.use('room')
    room.onPeers((p) => peerLists.push(p))
    room.onMessage((m) => messages.push(m))
    document.getElementById('out').textContent = 'ready ' + room.self.person.name
  }, (e) => { document.getElementById('out').textContent = 'failed ' + e.code })
</script></body></html>`

const HOST = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>host</title></head><body>
<iframe id="A" sandbox="allow-scripts" style="width:400px;height:100px"></iframe>
<iframe id="B" sandbox="allow-scripts" style="width:400px;height:100px"></iframe>
<script src="/host.js"></script>
<script>
  const people = {
    A: { id: 'u1', name: 'Alice', kind: 'user', avatar: null, role: 'editor' },
    B: { id: 'u2', name: 'Bob', kind: 'user', avatar: null, role: 'viewer' },
  }
  const declared = { user: {}, room: {}, db: { collections: { signups: { read: 'all', write: 'own' } } } }
  const hosts = {}
  window.hosts = hosts

  // ---- “服务器”：db ----
  const rows = new Map()
  let n = 0
  const E = (code, message, o) => new OaaHost.AdapterError(code, message, o)
  // 写完像工作区 SSE 的 artifact.db 那样推给所有宿主（网页里是 dbChangeFromEvent + pushDb）
  const sse = (e) => setTimeout(() => { for (const h of Object.values(hosts)) h.pushDb(OaaHost.dbChangeFromEvent(e)) }, 5)
  function own(r, me) { if (r.created_by.id !== me.id) throw E('forbidden', 'only your own rows', { status: 403 }) }

  // ---- “服务器”：房间 ----
  const hub = { conns: new Map(), seq: 0 }
  hub.peers = () => {
    const list = [...hub.conns.values()].map(({ conn, person, data }) => ({ conn, person, data }))
    for (const c of hub.conns.values()) for (const cb of c.cbs) cb({ t: 'peers', peers: list })
  }
  hub.join = (person) => {
    const conn = 'c' + ++hub.seq
    const c = { conn, person, data: null, cbs: new Set() }
    hub.conns.set(conn, c)
    setTimeout(() => { for (const cb of c.cbs) cb({ t: 'welcome', conn, person }); hub.peers() }, 5)
    return {
      on(cb) { c.cbs.add(cb); return () => c.cbs.delete(cb) },
      presence(data) { c.data = data; hub.peers() },
      broadcast(data) { for (const o of hub.conns.values()) if (o !== c) for (const cb of o.cbs) cb({ t: 'broadcast', from: { conn, person }, data }) },
      close() { hub.conns.delete(conn); hub.peers() },
    }
  }

  function adapterFor(me) {
    const key = (col, id) => col + '/' + id
    const must = (col, id) => { const r = rows.get(key(col, id)); if (!r) throw E('not_found', 'no such row', { status: 404 }); return r }
    const write = (r, data) => {
      const next = { ...r, data, rev: r.rev + 1, updated_at: Date.now(), updated_by: me }
      rows.set(key(r.collection, r.id), next)
      sse({ page_id: 'art1', collection: r.collection, id: r.id, rev: next.rev, by: me })
      return next
    }
    return {
      async me() { return me },
      async members() { return Object.values(people) },
      async stateGet() { return null },
      async stateSet() { throw E('read_only', 'no') },
      async stateDelete() {},
      async stateList() { return [] },
      async dbList(col, q) {
        let list = [...rows.values()].filter((r) => r.collection === col)
        if (q.where && q.where.$by === 'me') list = list.filter((r) => r.created_by.id === me.id)
        return { rows: list, cursor: null }
      },
      async dbGet(col, id) { return rows.get(key(col, id)) ?? null },
      async dbInsert(col, data, id) {
        id = id || 'r' + ++n
        if (rows.has(key(col, id))) throw E('conflict', 'id taken', { status: 409 })
        const r = { id, collection: col, data, rev: 1, created_at: Date.now(), created_by: me, updated_at: Date.now(), updated_by: me }
        rows.set(key(col, id), r)
        sse({ page_id: 'art1', collection: col, id, rev: 1, by: me })
        return r
      },
      async dbUpdate(col, id, patch, ifRev) {
        const r = must(col, id)
        own(r, me)
        if (ifRev !== undefined && r.rev !== ifRev) throw E('rev_conflict', 'changed meanwhile', { status: 409, current: r })
        return write(r, { ...r.data, ...patch })
      },
      async dbReplace(col, id, data, ifRev) {
        const r = must(col, id)
        own(r, me)
        if (ifRev !== undefined && r.rev !== ifRev) throw E('rev_conflict', 'changed meanwhile', { status: 409, current: r })
        return write(r, data)
      },
      async dbDelete(col, id) {
        const r = must(col, id)
        own(r, me)
        rows.delete(key(col, id))
        sse({ page_id: 'art1', collection: col, id, rev: r.rev + 1, deleted: true, by: me })
      },
      room() { return hub.join(me) },
    }
  }

  window.topbar = []
  for (const who of ['A', 'B']) {
    const iframe = document.getElementById(who)
    hosts[who] = OaaHost.createArtifactHost({
      iframe, channel: 'chan-' + who, adapter: adapterFor(people[who]),
      info: { artifact: { id: 'art1', title: 'Sign-ups', version: 1, live: true }, theme: 'light', viewer: people[who], ...OaaHost.capabilityInfo(declared) },
    })
    iframe.src = '/c/' + who + '/index.html'
  }
  // 应用顶栏：Alice 那边正在看的人（和页面共用一条房间连接）
  hosts.A.onPeers((p) => (window.topbar = p.map((x) => x.person.name).sort()))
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
    const m = /^\/c\/([AB])\/(index\.html|__oaa\/runtime\.js)$/.exec(url.pathname)
    if (url.pathname === '/m2.html') return send(200, 'text/html; charset=utf-8', HOST)
    if (url.pathname === '/host.js') return send(200, 'text/javascript; charset=utf-8', hostJs)
    if (m && m[2] === 'index.html') return send(200, 'text/html; charset=utf-8', artifact(m[1]), content)
    if (m) return send(200, 'text/javascript; charset=utf-8', runtime, content)
    send(404, 'text/plain', 'not found')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

test.afterAll(() => new Promise<void>((r) => server.close(() => r())))

async function open(page: Page): Promise<{ A: Frame; B: Frame }> {
  await page.goto(base + '/m2.html')
  await expect(page.frameLocator('#A').locator('#out')).toHaveText('ready Alice')
  await expect(page.frameLocator('#B').locator('#out')).toHaveText('ready Bob')
  const frame = (t: string) => page.frames().find((f) => f.url().endsWith(`/c/${t}/index.html`))!
  return { A: frame('A'), B: frame('B') }
}

test('db: rows written by one viewer reach the other; own-only rules and conflicts come back as OaaError', async ({ page }) => {
  const { A, B } = await open(page)
  const mine = await A.evaluate(() => (window as any).signups.insert({ name: 'Ann', session: 'am' }))
  expect(mine).toMatchObject({ data: { name: 'Ann', session: 'am' }, rev: 1, created_by: { name: 'Alice' } })
  await B.evaluate(() => (window as any).signups.insert({ name: 'Ben' }, { id: 'ben' }))
  // 两边的订阅都收到两行（自己写的马上到，别人的随“SSE”到）
  for (const f of [A, B])
    await expect.poll(() => f.evaluate(() => (window as any).rowChanges.map((c: any) => c.id).sort())).toEqual(['ben', mine.id])
  expect(await B.evaluate(() => (window as any).signups.list().then((p: any) => p.rows.length))).toBe(2)
  expect(await B.evaluate(() => (window as any).signups.list({ where: { $by: 'me' } }).then((p: any) => p.rows.map((r: any) => r.id)))).toEqual(['ben'])
  // Bob 改 Alice 的行：not_granted
  const err = (f: Frame, src: string) =>
    f.evaluate(async (s) => {
      try {
        await (0, eval)(s)
        return null
      } catch (e: any) {
        return { isOaa: e instanceof oaa.OaaError, code: e.code, message: e.message, current: e.current }
      }
    }, src)
  expect(await err(B, `signups.update(${JSON.stringify(mine.id)}, { session: 'pm' })`)).toMatchObject({ isOaa: true, code: 'not_granted', message: 'only your own rows' })
  // Alice 用旧的 rev 改：conflict，current 是现在那一行
  await A.evaluate((id) => (window as any).signups.update(id, { session: 'pm' }), mine.id)
  expect(await err(A, `signups.replace(${JSON.stringify(mine.id)}, { name: 'Ann B' }, { ifRev: 1 })`)).toMatchObject({
    isOaa: true,
    code: 'conflict',
    current: { id: mine.id, rev: 2, data: { session: 'pm' } },
  })
  // 没声明的集合：宿主直接挡掉
  expect(await err(A, `oaa.use('db').then((db) => db.collection('secret').list())`)).toMatchObject({ code: 'not_granted' })
  // 删除：Bob 那边收到 row: null
  await A.evaluate((id) => (window as any).signups.delete(id), mine.id)
  // 订阅保证最终状态，不保证每个中间版本：改和删挨得很近时，宿主去取 rev 2 时那一行已经删了，直接推删除
  const revs = () => B.evaluate((id) => (window as any).rowChanges.filter((c: any) => c.id === id).map((c: any) => c.row?.rev ?? 0), mine.id)
  await expect.poll(async () => (await revs()).at(-1)).toBe(0)
  const seen = await revs()
  expect(seen[0]).toBe(1)
  expect(seen.slice(0, -1)).toEqual([...seen.slice(0, -1)].sort((a: number, b: number) => a - b))
  expect(seen.filter((r: number) => r === 0)).toHaveLength(1)
})

test('room: presence and broadcasts travel between viewers; the app sees who is here; reloading keeps the room', async ({ page }) => {
  const { A, B } = await open(page)
  const names = (f: Frame) => f.evaluate(() => (window as any).room.peers().map((p: any) => p.person.name).sort())
  await expect.poll(() => names(A)).toEqual(['Alice', 'Bob'])
  await expect.poll(() => names(B)).toEqual(['Alice', 'Bob'])
  await expect.poll(() => page.evaluate(() => (window as any).topbar)).toEqual(['Alice', 'Bob'])
  const self = await A.evaluate(() => (window as any).room.self)
  expect(self).toMatchObject({ conn: expect.stringMatching(/^c\d+$/), person: { name: 'Alice' } })
  // presence：Alice 动了光标，Bob 的 onPeers 看到
  const t0 = Date.now()
  await A.evaluate(() => (window as any).room.setPresence({ x: 120, y: 40 }))
  await expect
    .poll(() => B.evaluate((conn) => (window as any).peerLists.at(-1)?.find((p: any) => p.conn === conn)?.data, self.conn), { intervals: [10] })
    .toEqual({ x: 120, y: 40 })
  expect(Date.now() - t0).toBeLessThan(1000)
  // 广播：Bob 收到，Alice 自己收不到
  await A.evaluate(() => (window as any).room.broadcast({ type: 'confetti' }))
  await expect.poll(() => B.evaluate(() => (window as any).messages)).toEqual([{ from: { conn: self.conn, person: expect.objectContaining({ name: 'Alice' }) }, data: { type: 'confetti' } }])
  expect(await A.evaluate(() => (window as any).messages)).toEqual([])
  // 太大的 presence：不发，页面不报错
  await A.evaluate(() => (window as any).room.setPresence('x'.repeat(5000)))
  // Bob 设了 presence 再重新加载：房间连接不断（还是两个人），他的 presence 清掉
  await B.evaluate(() => (window as any).room.setPresence({ typing: true }))
  await expect.poll(() => A.evaluate(() => (window as any).room.peers().find((p: any) => p.person.name === 'Bob')?.data)).toEqual({ typing: true })
  await B.evaluate(() => location.reload())
  await expect(page.frameLocator('#B').locator('#out')).toHaveText('ready Bob')
  await expect.poll(() => A.evaluate(() => (window as any).room.peers().find((p: any) => p.person.name === 'Bob')?.data)).toBeNull()
  expect(await names(A)).toEqual(['Alice', 'Bob'])
  expect(await page.evaluate(() => (window as any).topbar)).toEqual(['Alice', 'Bob'])
})
