// M2 的五个能力（docs/m2-contract.md）：运行时 ↔ 宿主 ↔ 内存适配器。模拟的父窗口和 iframe（test/fakes.ts），端口是真的 MessageChannel。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdapterError } from '../src/host/errors.ts'
import { capabilityInfo, createArtifactHost, stateReadonlyFor, type ArtifactHost, type HostAdapter, type HostInfo } from '../src/host/host.ts'
import type { DatabaseChange, OaaError, Peer, RoomMessage, RowChange } from '../src/oaa.d.ts'
import type { Person, Row } from '../src/types.ts'
import { alice, bob, claude, dbRow, frames, memoryAdapter, tick } from './fakes.ts'

const artifact = { id: 'art1', title: 'Team', version: 2, live: true }
const ALL = ['user', 'state', 'db', 'room', 'databases', 'agent', 'sample']
const DB_RULES = {
  signups: { read: 'all', write: 'own' },
  secret: { read: 'none', write: 'none' },
  feedback: { read: 'own', write: 'own' },
} as const

let hosts: ArtifactHost[] = []
afterEach(() => {
  for (const h of hosts) h.dispose()
  hosts = []
  vi.useRealTimers()
  vi.restoreAllMocks()
})

type Setup = { caps?: string[]; adapter?: HostAdapter; readonly?: boolean; info?: Partial<HostInfo>; onPageError?: (e: { message: string }) => void }

function setup(o: Setup = {}) {
  const f = frames()
  const mem = memoryAdapter({ readonly: o.readonly, m2: true })
  const adapter = o.adapter ?? mem.adapter
  const make = (extra: Partial<HostInfo> = {}) => {
    const h = createArtifactHost({
      iframe: f.iframe,
      channel: 'chan-1',
      info: {
        artifact,
        theme: 'light',
        capabilities: o.caps ?? ALL,
        viewer: alice,
        agent: claude,
        features: { sample: true },
        databases: { ids: ['db1', 'db2'], write: true },
        db: { ...DB_RULES },
        ...o.info,
        ...extra,
      },
      adapter,
      onPageError: o.onPageError,
    })
    hosts.push(h)
    return h
  }
  return { ...f, mem, adapter, make, host: make() }
}

async function ready(o: Setup = {}) {
  const s = setup(o)
  const oaa = s.runtime()
  await oaa.ready
  return { s, oaa }
}

async function until(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 5))
  }
}

const code = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    return { code: (e as OaaError).code, current: (e as OaaError).current, name: (e as Error).name, message: (e as Error).message }
  }
  throw new Error('should have rejected')
}

describe('提供哪些能力', () => {
  it('都声明、适配器都支持：五个都给', async () => {
    const { s, oaa } = await ready()
    for (const c of ['db', 'databases', 'agent', 'sample'] as const) expect(await oaa.use(c)).toBeTruthy()
    const room = oaa.use('room') // 等第一份 peers
    await tick()
    s.mem.room.emit({ t: 'peers', peers: [] })
    expect(await room).toBeTruthy()
  })

  it('没声明、info 里缺了目标 agent / 模型 / 库列表、适配器没有方法 → null', async () => {
    const a = await ready({ caps: ['user'] })
    for (const c of ['db', 'room', 'databases', 'agent', 'sample']) expect(await a.oaa.use(c)).toBeNull()
    const b = await ready({ info: { agent: null, features: { sample: false }, databases: null } })
    expect(await b.oaa.use('agent')).toBeNull()
    expect(await b.oaa.use('sample')).toBeNull()
    expect(await b.oaa.use('databases')).toBeNull()
    const c = await ready({ adapter: memoryAdapter().adapter })
    for (const n of ['db', 'room', 'databases', 'agent', 'sample']) expect(await c.oaa.use(n)).toBeNull()
  })

  it('只读适配器（公开链接）：room、agent、sample 一律不给；db、databases 照给（只能读）', async () => {
    const { oaa } = await ready({ readonly: true })
    expect(await oaa.use('room')).toBeNull()
    expect(await oaa.use('agent')).toBeNull()
    expect(await oaa.use('sample')).toBeNull()
    expect(await oaa.use('db')).not.toBeNull()
    expect(await oaa.use('databases')).not.toBeNull()
    // 没给 info.databases（服务器说这个分享里没有能读的库）：不给
    const none = await ready({ readonly: true, info: { databases: null } })
    expect(await none.oaa.use('databases')).toBeNull()
  })

  it('只读适配器（公开链接）的 databases：能打开、查；加行、改行 read_only，不问适配器（write: true 也一样）', async () => {
    const { s, oaa } = await ready({ readonly: true })
    const tasks = (await (await oaa.use('databases'))!.open('db1'))!
    expect(tasks).toMatchObject({ id: 'db1', title: 'Tasks' })
    await expect(tasks.schema()).resolves.toMatchObject({ views: [{ id: 'v1' }] })
    await expect(tasks.query({ limit: 10 })).resolves.toMatchObject({ rows: [{ id: 'r1' }], total: 1 })
    expect(await code(tasks.add({ Name: 'x' }))).toMatchObject({ code: 'read_only' })
    expect(await code(tasks.update('r1', { Status: 'done' }))).toMatchObject({ code: 'read_only' })
    expect(s.mem.calls.some((c) => c.startsWith('dbAdd') || c.startsWith('dbRowUpdate'))).toBe(false)
    // 没列出的库照样不问适配器
    expect(await (await oaa.use('databases'))!.open('db9')).toBeNull()
    expect(s.mem.calls).not.toContain('dbOpen db9')
  })

  it('capabilityInfo：声明（对象或数组）→ capabilities、state 的写入规则、db、databases', () => {
    expect(
      capabilityInfo({
        state: {},
        db: { collections: { signups: { read: 'all', write: 'own' } } },
        databases: { ids: ['d1', 7], write: true },
        agent: { name: 'Claude' },
      }),
    ).toEqual({
      capabilities: ['state', 'db', 'databases', 'agent'],
      state: { write: 'editors', rules: {} },
      db: { signups: { read: 'all', write: 'own' } },
      databases: { ids: ['d1', '7'], write: true },
    })
    expect(capabilityInfo(['state', 'room'])).toEqual({ capabilities: ['state', 'room'], state: { write: 'editors', rules: {} }, db: null, databases: null })
    expect(capabilityInfo(null)).toEqual({ capabilities: [], state: null, db: null, databases: null })
    expect(capabilityInfo({ databases: { ids: ['x'] } }).databases).toEqual({ ids: ['x'], write: false })
    // 规则：不认识的按 editors 算
    expect(capabilityInfo({ state: { write: 'all', rules: { 'votes/': 'own', 'x/': 'nope' } } }).state).toEqual({
      write: 'all',
      rules: { 'votes/': 'own', 'x/': 'editors' },
    })
  })
})

describe('db', () => {
  it('insert / get / list / update / replace / delete', async () => {
    const { s, oaa } = await ready()
    const signups = (await oaa.use('db'))!.collection('signups')
    expect((await oaa.use('db'))!.collection('signups')).toBe(signups) // 同一个集合同一个对象
    const a = await signups.insert({ name: 'Ann', session: 'am' })
    expect(a).toMatchObject({ collection: 'signups', data: { name: 'Ann', session: 'am' }, rev: 1, created_by: alice })
    const b = await signups.insert({ name: 'Ben' }, { id: 'ben_1' })
    expect(b.id).toBe('ben_1')
    await expect(signups.get(a.id)).resolves.toMatchObject({ id: a.id, rev: 1 })
    await expect(signups.get('missing')).resolves.toBeNull()
    expect((await signups.list()).rows.map((r) => r.id)).toEqual([a.id, 'ben_1'])
    expect((await signups.list({ where: { name: 'Ben' } })).rows.map((r) => r.id)).toEqual(['ben_1'])
    expect(await signups.list({ order: '-created_at', limit: 1 })).toMatchObject({ rows: [{ id: 'ben_1' }], cursor: '1' })
    expect(await signups.list({ order: '-created_at', limit: 1, cursor: '1' })).toMatchObject({ rows: [{ id: a.id }], cursor: null })
    const u = await signups.update(a.id, { session: 'pm', name: null })
    expect(u).toMatchObject({ rev: 2, data: { session: 'pm' } })
    expect(u.data).not.toHaveProperty('name')
    await expect(signups.replace(a.id, { name: 'Ann B' }, { ifRev: 2 })).resolves.toMatchObject({ rev: 3, data: { name: 'Ann B' } })
    await expect(signups.delete('ben_1')).resolves.toBeUndefined()
    expect(s.mem.rows.has('signups/ben_1')).toBe(false)
  })

  it('ifRev 对不上 → conflict，current 是现在那一行；id 重了也是 conflict', async () => {
    const { oaa } = await ready()
    const signups = (await oaa.use('db'))!.collection('signups')
    const r = await signups.insert({ n: 1 }, { id: 'x' })
    await signups.update('x', { n: 2 })
    const err = await code(signups.update('x', { n: 3 }, { ifRev: r.rev }))
    expect(err.code).toBe('conflict')
    expect(err.current).toMatchObject({ id: 'x', rev: 2, data: { n: 2 } })
    expect(await code(signups.delete('x', { ifRev: 1 }))).toMatchObject({ code: 'conflict' })
    expect(await code(signups.insert({ n: 9 }, { id: 'x' }))).toMatchObject({ code: 'conflict' })
  })

  it('宿主先挡：没声明的集合、read/write 是 none 的 → not_granted，不调适配器', async () => {
    const { s, oaa } = await ready()
    const db = (await oaa.use('db'))!
    const before = s.mem.calls.length
    expect(await code(db.collection('other').list())).toMatchObject({ code: 'not_granted' })
    expect(await code(db.collection('constructor').get('a'))).toMatchObject({ code: 'not_granted' })
    expect(await code(db.collection('secret').list())).toMatchObject({ code: 'not_granted' })
    expect(await code(db.collection('secret').insert({ a: 1 }))).toMatchObject({ code: 'not_granted' })
    expect(s.mem.calls.length).toBe(before)
    // own 的集合照常转给服务器（规则由服务器判）
    await expect(db.collection('feedback').insert({ a: 1 })).resolves.toMatchObject({ rev: 1 })
  })

  it('info.db 没给：不预先检查集合（服务器挡）', async () => {
    const { oaa } = await ready({ info: { db: null } })
    await expect((await oaa.use('db'))!.collection('anything').list()).resolves.toEqual({ rows: [], cursor: null })
  })

  it('参数不对 → invalid', async () => {
    const { oaa } = await ready()
    const db = (await oaa.use('db'))!
    const c = db.collection('signups')
    expect(await code(db.collection('bad name').list())).toMatchObject({ code: 'invalid' })
    expect(await code(db.collection('x'.repeat(65)).list())).toMatchObject({ code: 'invalid' })
    expect(await code(c.insert([1, 2] as unknown as object))).toMatchObject({ code: 'invalid' })
    expect(await code(c.insert(null as unknown as object))).toMatchObject({ code: 'invalid' })
    expect(await code(c.insert({ a: 1 }, { id: 'no/slash' }))).toMatchObject({ code: 'invalid' })
    expect(await code(c.insert({ big: 10n } as object))).toMatchObject({ code: 'invalid' })
    expect(await code(c.get(''))).toMatchObject({ code: 'invalid' })
    expect(await code(c.update('a', 'x' as unknown as object))).toMatchObject({ code: 'invalid' })
    expect(await code(c.list({ limit: 0 }))).toMatchObject({ code: 'invalid' })
    expect(await code(c.list({ limit: 501 }))).toMatchObject({ code: 'invalid' })
    expect(await code(c.list({ where: 'name=1' as unknown as Record<string, unknown> }))).toMatchObject({ code: 'invalid' })
    expect(await code(c.update('a', {}, { ifRev: -1 }))).toMatchObject({ code: 'invalid' })
  })

  it('服务器的错误按约定换：403 forbidden / capability_not_declared → not_granted，413 → too_large，limit_reached → too_large，429 → rate_limited', async () => {
    const mem = memoryAdapter({ m2: true })
    const errs: Record<string, unknown> = {
      a: new AdapterError('forbidden', 'not yours', { status: 403 }),
      b: new AdapterError('capability_not_declared', 'no', { status: 403 }),
      c: new AdapterError('too_large', 'big', { status: 413 }),
      d: new AdapterError('limit_reached', 'full', { status: 409 }),
      e: { status: 429, message: 'slow down' },
      f: new AdapterError('read_only', 'public', { status: 403 }),
    }
    const adapter: HostAdapter = {
      ...mem.adapter,
      dbUpdate: async (_c, id) => {
        throw errs[id]
      },
    }
    const { oaa } = await ready({ adapter })
    const c = (await oaa.use('db'))!.collection('signups')
    expect(await code(c.update('a', {}))).toMatchObject({ code: 'not_granted', message: 'not yours' })
    expect(await code(c.update('b', {}))).toMatchObject({ code: 'not_granted' })
    expect(await code(c.update('c', {}))).toMatchObject({ code: 'too_large' })
    expect(await code(c.update('d', {}))).toMatchObject({ code: 'too_large' })
    expect(await code(c.update('e', {}))).toMatchObject({ code: 'rate_limited' })
    expect(await code(c.update('f', {}))).toMatchObject({ code: 'read_only' })
  })

  describe('订阅', () => {
    async function sub() {
      const r = await ready()
      const db = (await r.oaa.use('db'))!
      const seen: RowChange[] = []
      const other: RowChange[] = []
      const stop = db.collection('signups').subscribe((c) => seen.push(c))
      db.collection('feedback').subscribe((c) => other.push(c))
      await tick()
      return { ...r, db, seen, other, stop }
    }
    const row = (id: string, rev: number, data: Record<string, unknown> = {}): Row => ({
      id,
      collection: 'signups',
      data,
      rev,
      created_at: 1,
      created_by: bob,
      updated_at: 1,
      updated_by: bob,
    })

    it('自己写的马上收到；SSE 回来的同一个 rev 不重复', async () => {
      const { s, db, seen, other } = await sub()
      const r = await db.collection('signups').insert({ a: 1 }, { id: 'me' })
      await tick()
      expect(seen).toEqual([{ id: 'me', row: r, by: alice }])
      s.host.pushDb({ collection: 'signups', id: 'me', rev: 1, by: alice })
      s.host.pushDb({ collection: 'signups', id: 'me', row: r, by: alice })
      await tick()
      expect(seen).toHaveLength(1)
      expect(s.mem.calls.filter((c) => c.startsWith('dbGet'))).toEqual([]) // rev 不新，不去取
      await db.collection('signups').update('me', { a: 2 })
      await db.collection('signups').delete('me')
      await tick()
      expect(seen.map((c) => c.row?.rev ?? 0)).toEqual([1, 2, 0])
      expect(other).toEqual([])
    })

    it('别人改的：事件里没有行 → 宿主 dbGet 再推；删了 → row null；别的集合不推', async () => {
      const { s, seen, other } = await sub()
      s.mem.rows.set('signups/b1', row('b1', 3, { name: 'Bob' }))
      s.host.pushDb({ collection: 'signups', id: 'b1', rev: 3, by: bob })
      await tick()
      expect(seen).toEqual([{ id: 'b1', row: row('b1', 3, { name: 'Bob' }), by: bob }])
      s.host.pushDb({ collection: 'signups', id: 'b1', rev: 2, by: bob }) // 晚到的旧事件
      await tick()
      expect(seen).toHaveLength(1)
      s.host.pushDb({ collection: 'signups', id: 'b1', rev: 4, deleted: true, by: bob })
      await tick()
      expect(seen.at(-1)).toEqual({ id: 'b1', row: null, by: bob })
      s.host.pushDb({ collection: 'nobody', id: 'x', rev: 1 })
      s.host.pushDb({ collection: 'feedback', id: 'f1', row: { ...row('f1', 1), collection: 'feedback' }, by: bob })
      await tick()
      expect(other).toHaveLength(1)
      expect(s.mem.calls.filter((c) => c.startsWith('dbGet'))).toEqual(['dbGet signups/b1'])
    })

    it('取消订阅后不再收到，也不再去取', async () => {
      const { s, seen, stop } = await sub()
      stop()
      await tick()
      s.mem.rows.set('signups/b1', row('b1', 1))
      s.host.pushDb({ collection: 'signups', id: 'b1', rev: 1 })
      await tick()
      expect(seen).toEqual([])
      expect(s.mem.calls.some((c) => c.startsWith('dbGet'))).toBe(false)
    })

    it('订阅没声明的集合：宿主不登记', async () => {
      const { s, db } = await sub()
      const seen: RowChange[] = []
      db.collection('nope').subscribe((c) => seen.push(c))
      await tick()
      s.host.pushDb({ collection: 'nope', id: 'x', row: null })
      await tick()
      expect(seen).toEqual([])
    })
  })

  it('公开链接（只读）：read: all 的能读；写 read_only；read 不是 all 的 not_granted', async () => {
    const { s, oaa } = await ready({ readonly: true })
    s.mem.rows.set('signups/a', { id: 'a', collection: 'signups', data: { n: 1 }, rev: 1, created_at: 1, created_by: null, updated_at: 1, updated_by: null })
    const db = (await oaa.use('db'))!
    await expect(db.collection('signups').get('a')).resolves.toMatchObject({ data: { n: 1 } })
    expect((await db.collection('signups').list()).rows).toHaveLength(1)
    expect(await code(db.collection('signups').insert({ n: 2 }))).toMatchObject({ code: 'read_only' })
    expect(await code(db.collection('signups').update('a', { n: 2 }))).toMatchObject({ code: 'read_only' })
    expect(await code(db.collection('signups').delete('a'))).toMatchObject({ code: 'read_only' })
    expect(await code(db.collection('feedback').list())).toMatchObject({ code: 'not_granted' })
    expect(s.mem.calls.filter((c) => /dbInsert|dbUpdate|dbDelete/.test(c))).toEqual([])
  })
})

describe('room', () => {
  const peers: Peer[] = [
    { conn: 'c1', person: alice, data: null },
    { conn: 'c2', person: bob, data: { x: 1 } },
  ]

  it('use("room") 进房间：等到第一份 peers；self 来自服务器；之后的 peers、广播推给页面', async () => {
    const { s, oaa } = await ready()
    const p = oaa.use('room')
    await tick()
    expect(s.mem.room.opened).toBe(1)
    s.mem.room.emit({ t: 'welcome', conn: 'c1', person: alice })
    s.mem.room.emit({ t: 'peers', peers })
    const room = (await p)!
    expect(room.self).toEqual({ conn: 'c1', person: alice })
    expect(room.peers()).toEqual(peers)
    expect(await oaa.use('room')).toBe(room)
    const seen: Peer[][] = []
    const msgs: RoomMessage[] = []
    const off = room.onPeers((x) => seen.push(x))
    room.onMessage((m) => msgs.push(m))
    s.mem.room.emit({ t: 'peers', peers: [peers[0]] })
    s.mem.room.emit({ t: 'broadcast', from: { conn: 'c2', person: bob }, data: { type: 'wave' } })
    await tick()
    expect(seen).toEqual([[peers[0]]])
    expect(room.peers()).toEqual([peers[0]])
    expect(msgs).toEqual([{ from: { conn: 'c2', person: bob }, data: { type: 'wave' } }])
    off()
    s.mem.room.emit({ t: 'peers', peers })
    await tick()
    expect(seen).toHaveLength(1)
    expect(s.mem.room.opened).toBe(1)
  })

  it('setPresence / broadcast 转给房间连接；太大的不发，在控制台警告；服务器回的错也警告', async () => {
    const { s, oaa } = await ready()
    const p = oaa.use('room')
    await tick()
    s.mem.room.emit({ t: 'peers', peers })
    const room = (await p)!
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    room.setPresence({ x: 10, y: 20 })
    room.broadcast({ type: 'confetti' })
    room.setPresence('x'.repeat(5000))
    room.broadcast('y'.repeat(17 * 1024))
    room.broadcast(() => 1)
    await tick()
    expect(s.mem.room.sent).toEqual([
      { t: 'presence', data: { x: 10, y: 20 } },
      { t: 'broadcast', data: { type: 'confetti' } },
    ])
    expect(warn).toHaveBeenCalledTimes(3)
    s.mem.room.emit({ t: 'error', code: 'rate_limited' })
    await tick()
    expect(warn).toHaveBeenCalledTimes(4)
    expect(String(warn.mock.calls[3][1])).toContain('rate_limited')
  })

  it('服务器没说自己是哪个连接、也一直没有 peers：等 3 秒后照样给，self 是 { conn: "", person: 看的人 }', async () => {
    const { oaa } = await ready()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let room: unknown
    oaa.use('room').then((r) => (room = r))
    // 端口上的消息不走定时器：让 room.join 先到宿主
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r))
    await vi.advanceTimersByTimeAsync(2900)
    expect(room).toBeUndefined()
    await vi.advanceTimersByTimeAsync(200)
    expect(room).toBeTruthy()
    expect((room as { self: unknown }).self).toEqual({ conn: '', person: alice })
  })

  it('应用的 onPeers 和页面共用一条连接；已经有 peers 时马上给一次；没声明 room 时什么都不做', async () => {
    const { s, oaa } = await ready()
    const app: Peer[][] = []
    const off = s.host.onPeers((x) => app.push(x))
    expect(s.mem.room.opened).toBe(1)
    s.mem.room.emit({ t: 'peers', peers })
    expect(app).toEqual([peers])
    const room = (await oaa.use('room'))!
    expect(room.peers()).toEqual(peers) // 已经有了，不用等
    expect(s.mem.room.opened).toBe(1)
    const late: Peer[][] = []
    s.host.onPeers((x) => late.push(x))
    expect(late).toEqual([peers])
    off()
    s.mem.room.emit({ t: 'peers', peers: [] })
    expect(app).toHaveLength(1)
    expect(late).toHaveLength(2)

    const n = setup({ caps: ['state'] })
    const cb = vi.fn()
    n.host.onPeers(cb)()
    expect(n.mem.room.opened).toBe(0)
    expect(cb).not.toHaveBeenCalled()
  })

  it('房间连接重连：服务器给新的连接号和 peers，页面的 self 跟着变，onPeers 收到', async () => {
    const { s, oaa } = await ready()
    const p = oaa.use('room')
    await tick()
    s.mem.room.emit({ t: 'welcome', conn: 'c1', person: alice })
    s.mem.room.emit({ t: 'peers', peers })
    const room = (await p)!
    const seen: Peer[][] = []
    room.onPeers((x) => seen.push(x))
    s.mem.room.emit({ t: 'welcome', conn: 'c9', person: alice })
    s.mem.room.emit({ t: 'peers', peers: [{ conn: 'c9', person: alice, data: null }] })
    await tick()
    expect(room.self.conn).toBe('c9')
    expect(seen).toEqual([[{ conn: 'c9', person: alice, data: null }]])
  })

  it('页面重新加载：清掉它设过的 presence，房间连接不断；dispose 时关掉', async () => {
    const { s, oaa } = await ready()
    const p = oaa.use('room')
    await tick()
    s.mem.room.emit({ t: 'peers', peers })
    ;(await p)!.setPresence({ typing: true })
    await tick()
    s.load()
    const fresh = s.runtime()
    await fresh.ready
    expect(s.mem.room.sent.at(-1)).toEqual({ t: 'presence', data: null })
    expect(s.mem.room.closed).toBe(false)
    // 新页面再进房间：不用再连
    expect((await fresh.use('room'))!.peers()).toEqual(peers)
    expect(s.mem.room.opened).toBe(1)
    s.host.dispose()
    expect(s.mem.room.closed).toBe(true)
  })

  it('换了宿主（dispose 后新建）：页面重新进房间，把自己的 presence 设回去', async () => {
    const { s, oaa } = await ready()
    const p = oaa.use('room')
    await tick()
    s.mem.room.emit({ t: 'peers', peers })
    const room = (await p)!
    room.setPresence({ x: 1 })
    await tick()
    const seen: Peer[][] = []
    room.onPeers((x) => seen.push(x))
    s.host.dispose()
    await tick()
    const mem2 = memoryAdapter({ m2: true })
    hosts.push(
      createArtifactHost({
        iframe: s.iframe,
        channel: 'chan-1',
        info: { artifact, theme: 'light', capabilities: ALL, viewer: alice },
        adapter: mem2.adapter,
      }),
    )
    await until(() => mem2.room.opened === 1)
    mem2.room.emit({ t: 'welcome', conn: 'c5', person: alice })
    mem2.room.emit({ t: 'peers', peers: [{ conn: 'c5', person: alice, data: null }] })
    await until(() => mem2.room.sent.length > 0)
    expect(mem2.room.sent).toEqual([{ t: 'presence', data: { x: 1 } }])
    expect(room.self.conn).toBe('c5')
    expect(seen.at(-1)).toEqual([{ conn: 'c5', person: alice, data: null }])
  })
})

describe('databases', () => {
  it('open：列出的库给 Database；没列出的不问适配器直接 null；看的人没权限（适配器给 null）也是 null', async () => {
    const { s, oaa } = await ready()
    const dbs = (await oaa.use('databases'))!
    const tasks = (await dbs.open('db1'))!
    expect(tasks).toMatchObject({ id: 'db1', title: 'Tasks' })
    expect(await dbs.open('db9')).toBeNull()
    expect(s.mem.calls).not.toContain('dbOpen db9')
    expect(await dbs.open('db2')).toBeNull() // 列出了，但适配器说没权限
    expect(s.mem.calls).toContain('dbOpen db2')
  })

  it('schema / query / add / update', async () => {
    const { s, oaa } = await ready()
    const tasks = (await (await oaa.use('databases'))!.open('db1'))!
    const schema = await tasks.schema()
    expect(schema.props.map((p) => p.key)).toEqual(['k_title', 'k_status'])
    expect(schema.views).toEqual([{ id: 'v1', name: 'Board', type: 'board' }])
    const q = { view: 'v1', filter: { op: 'and', items: [{ prop: 'Status', cond: 'eq', value: 'To do' }] }, sort: [{ prop: 'Name', dir: 'desc' }], limit: 50, cursor: '50' }
    expect(await tasks.query(q)).toEqual({ rows: [dbRow('r1', 'Write report', 'todo')], cursor: null, total: 1 })
    expect(s.mem.calls).toContain(`dbQuery db1 ${JSON.stringify(q)}`)
    await tasks.query()
    expect(s.mem.calls.at(-1)).toBe('dbQuery db1 {}')
    const added = await tasks.add({ Name: 'Ship it', Status: 'todo' })
    expect(added).toMatchObject({ title: 'Ship it' })
    await expect(tasks.update(added.id, { Status: 'done' })).resolves.toMatchObject({ props: { k_status: 'done' } })
    expect(await code(tasks.update('nope', { Status: 'done' }))).toMatchObject({ code: 'not_found' })
    expect(await code(tasks.query({ limit: 1000 }))).toMatchObject({ code: 'invalid' })
    expect(await code(tasks.add('x' as unknown as Record<string, unknown>))).toMatchObject({ code: 'invalid' })
  })

  it('write: false 时加行、改行 not_granted；没列出的库绕过 open 直接调也 not_granted', async () => {
    const { s, oaa } = await ready({ info: { databases: { ids: ['db1'], write: false } } })
    const tasks = (await (await oaa.use('databases'))!.open('db1'))!
    await expect(tasks.query()).resolves.toMatchObject({ rows: [{ id: 'r1' }] })
    expect(await code(tasks.add({ Name: 'x' }))).toMatchObject({ code: 'not_granted' })
    expect(await code(tasks.update('r1', { Status: 'done' }))).toMatchObject({ code: 'not_granted' })
    expect(s.mem.calls.some((c) => c.startsWith('dbAdd') || c.startsWith('dbRowUpdate'))).toBe(false)
    // 页面不守规矩：不经过 open，自己发请求查没列出的库
    const port = await new Promise<MessagePort>((resolve) => {
      s.child.addEventListener('message', (e) => resolve((e as MessageEvent).ports[0]), { once: true })
      s.parent.postMessage({ oaa: 'hello', v: 1, channel: 'chan-1', nonce: 'raw' }, '*')
    })
    const reply = await new Promise<{ error?: { code: string } }>((resolve) => {
      port.onmessage = (e) => resolve(e.data)
      port.postMessage({ id: 1, method: 'databases.query', params: { id: 'db9' } })
    })
    expect(reply.error).toMatchObject({ code: 'not_granted' })
    expect(s.mem.calls.some((c) => c.startsWith('dbQuery db9'))).toBe(false)
  })

  it('subscribe：pushDatabase 推给订阅了这个库的；旧的 seq 不推；取消后不推', async () => {
    const { s, oaa } = await ready()
    const tasks = (await (await oaa.use('databases'))!.open('db1'))!
    const seen: DatabaseChange[] = []
    const stop = tasks.subscribe((c) => seen.push(c))
    await tick()
    s.host.pushDatabase('db1', 7)
    s.host.pushDatabase('db1', 7)
    s.host.pushDatabase('db1', 6)
    s.host.pushDatabase('db2', 8)
    s.host.pushDatabase('db1', 9)
    await tick()
    expect(seen).toEqual([{ seq: 7 }, { seq: 9 }])
    stop()
    await tick()
    s.host.pushDatabase('db1', 10)
    await tick()
    expect(seen).toHaveLength(2)
  })
})

describe('agent', () => {
  it('agent 是目标 agent；send 带 data；requests；订阅：自己发了、评论有变化（pushComments）都通知', async () => {
    const { s, oaa } = await ready()
    const agent = (await oaa.use('agent'))!
    expect(agent.agent).toEqual(claude)
    let n = 0
    const stop = agent.subscribe(() => n++)
    await tick()
    await expect(agent.send('Make the title blue', { data: { row: 3 } })).resolves.toEqual({ id: expect.any(String) })
    await tick()
    expect(n).toBe(1)
    expect(s.mem.calls).toContain('agentSend {"row":3}')
    await agent.send('Plain')
    expect(s.mem.calls).toContain('agentSend null')
    const list = await agent.requests()
    expect(list.map((r) => r.message)).toEqual(['Plain', 'Make the title blue'])
    expect(list[0]).toMatchObject({ status: 'open', replies: [] })
    s.host.pushComments()
    await tick()
    expect(n).toBe(3)
    stop()
    await tick()
    s.host.pushComments()
    await tick()
    expect(n).toBe(3)
    expect(await code(agent.send(''))).toMatchObject({ code: 'invalid' })
    expect(await code(agent.send('x', { data: () => 1 }))).toMatchObject({ code: 'invalid' })
  })

  it('找不到 agent（409 no_agent）→ not_found；没声明 → not_granted', async () => {
    const mem = memoryAdapter({ m2: true })
    const adapter: HostAdapter = {
      ...mem.adapter,
      agentSend: async () => {
        throw new AdapterError('no_agent', 'nobody to ask', { status: 409 })
      },
    }
    const { oaa } = await ready({ adapter })
    expect(await code((await oaa.use('agent'))!.send('hi'))).toMatchObject({ code: 'not_found', message: 'nobody to ask' })
  })
})

describe('sample', () => {
  it('一句话：拿到全文，maxTokens 带上，不流式', async () => {
    const { s, oaa } = await ready()
    const llm = (await oaa.use('sample'))!
    await expect(llm.sample('Say hello', { maxTokens: 20 })).resolves.toBe('Hello!')
    expect(s.mem.samples).toEqual([{ prompt: 'Say hello', maxTokens: 20 }])
  })

  it('onToken：一段段按顺序先到，再 resolve 全文；多轮、system、images 原样带上', async () => {
    const { s, oaa } = await ready()
    const llm = (await oaa.use('sample'))!
    const parts: string[] = []
    let doneWith = ''
    const p = llm
      .sample(
        { system: 'Be brief', messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Yes?' }, { role: 'user', content: 'Look' }], images: ['data:image/png;base64,AAAA'] },
        { onToken: (t) => parts.push(t) },
      )
      .then((t) => {
        doneWith = parts.join('|')
        return t
      })
    await expect(p).resolves.toBe('Hello!')
    expect(doneWith).toBe('Hel|lo|!')
    expect(s.mem.samples[0]).toEqual({
      system: 'Be brief',
      messages: [
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Yes?' },
        { role: 'user', content: 'Look' },
      ],
      images: ['data:image/png;base64,AAAA'],
    })
  })

  it('onToken 里抛错：不影响结果，报给宿主', async () => {
    const errors: { message: string }[] = []
    const { oaa } = await ready({ onPageError: (e) => errors.push(e) })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(
      (await oaa.use('sample'))!.sample('x', {
        onToken: () => {
          throw new Error('page bug')
        },
      }),
    ).resolves.toBe('Hello!')
    await tick()
    expect(log).toHaveBeenCalled()
    expect(errors[0].message).toBe('Error: page bug')
  })

  it('参数不对 → invalid；限流、上游出错、没配置按约定换', async () => {
    const mem = memoryAdapter({ m2: true })
    let next: unknown
    const adapter: HostAdapter = {
      ...mem.adapter,
      sample: async () => {
        throw next
      },
    }
    const { oaa } = await ready({ adapter })
    const llm = (await oaa.use('sample'))!
    expect(await code(llm.sample(''))).toMatchObject({ code: 'invalid' })
    expect(await code(llm.sample({ messages: [] }))).toMatchObject({ code: 'invalid' })
    expect(await code(llm.sample({ messages: [{ role: 'system' as 'user', content: 'x' }] }))).toMatchObject({ code: 'invalid' })
    expect(await code(llm.sample({ messages: [{ role: 'user', content: 'x' }], images: ['https://x/a.png'] }))).toMatchObject({ code: 'invalid' })
    expect(await code(llm.sample('x', { maxTokens: 0 }))).toMatchObject({ code: 'invalid' })
    expect(await code(llm.sample(42 as unknown as string))).toMatchObject({ code: 'invalid' })
    next = new AdapterError('rate_limited', 'slow down', { status: 429 })
    expect(await code(llm.sample('x'))).toMatchObject({ code: 'rate_limited' })
    next = new AdapterError('upstream_error', 'model failed', { status: 502 })
    expect(await code(llm.sample('x'))).toMatchObject({ code: 'failed', message: 'model failed' })
    next = new AdapterError('not_configured', 'no model', { status: 503 })
    expect(await code(llm.sample('x'))).toMatchObject({ code: 'unavailable' })
  })
})

describe('共享状态的写入规则（state.write / state.rules）', () => {
  const stateFor = async (viewer: Person, state: HostInfo['state']) => {
    const { oaa } = await ready({ caps: ['state'], info: { viewer, state } })
    return (await oaa.use('state'))!
  }

  it('readonly：只读成员 + 声明里没有 own / all → true；有 own / all、编辑者、不知道规则或角色 → false', async () => {
    expect((await stateFor(bob, capabilityInfo({ state: {} }).state)).readonly).toBe(true)
    expect((await stateFor(bob, { write: 'editors', rules: { 'config/': 'editors' } })).readonly).toBe(true)
    expect((await stateFor(bob, capabilityInfo({ state: { rules: { 'votes/': 'own' } } }).state)).readonly).toBe(false)
    expect((await stateFor(bob, { write: 'all', rules: {} })).readonly).toBe(false)
    expect((await stateFor(alice, { write: 'editors', rules: {} })).readonly).toBe(false)
    expect((await stateFor(bob, undefined)).readonly).toBe(false)
    expect((await stateFor({ ...bob, role: null }, { write: 'editors', rules: {} })).readonly).toBe(false)
    expect(stateReadonlyFor(bob, { write: 'editors', rules: { '': 'own' } })).toBe(false)
    expect(stateReadonlyFor(bob, null)).toBe(false)
  })

  it('公开访客照旧只读：写 read_only', async () => {
    const { oaa } = await ready({ caps: ['state'], readonly: true, info: { state: { write: 'all', rules: {} } } })
    const state = (await oaa.use('state'))!
    expect(state.readonly).toBe(true)
    expect(await code(state.set('k', 1))).toMatchObject({ code: 'read_only' })
  })

  it('宿主不预先挡：写照样交给适配器，服务器的 403 forbidden → not_granted（带上是哪条规则）', async () => {
    const mem = memoryAdapter()
    const msg = '只有对作品有编辑权限的人能写状态 tally（声明里 state.write 是 editors）'
    const adapter: HostAdapter = {
      ...mem.adapter,
      stateSet: async (k) => {
        mem.calls.push(`set ${k}`)
        throw new AdapterError('forbidden', msg, { status: 403 })
      },
      stateDelete: async () => {
        throw new AdapterError('forbidden', msg, { status: 403 })
      },
    }
    const { oaa } = await ready({ caps: ['state'], adapter, info: { viewer: bob, state: { write: 'editors', rules: {} } } })
    const state = (await oaa.use('state'))!
    expect(state.readonly).toBe(true)
    expect(await code(state.set('tally', 1))).toMatchObject({ code: 'not_granted', message: msg })
    expect(await code(state.delete('tally'))).toMatchObject({ code: 'not_granted', message: msg })
    expect(mem.calls).toContain('set tally')
  })
})

describe('拆掉', () => {
  it('dispose 后 pushDb / pushDatabase / onPeers 什么都不做', async () => {
    const { s } = await ready()
    s.host.dispose()
    s.host.pushDb({ collection: 'signups', id: 'x', rev: 1 })
    s.host.pushDatabase('db1', 1)
    const cb = vi.fn()
    s.host.onPeers(cb)
    await tick()
    expect(s.mem.calls).toEqual([])
    expect(s.mem.room.opened).toBe(0)
  })
})
