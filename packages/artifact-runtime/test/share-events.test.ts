// 公开链接的实时更新（0.6）：connectShareEvents 读 `/s/{token}/_/events` 的 SSE，推给宿主；只读的 content；
// 宿主的 pushResync。假的 fetch 给一条能一段段写的 SSE 流；宿主、页面是真的（test/fakes.ts 的假窗口 + MessageChannel）。
import { afterEach, describe, expect, it } from 'vitest'
import { createArtifactHost, type ArtifactHost, type HostAdapter } from '../src/host/host.ts'
import { connectShareEvents, createShareAdapter, type ShareEvents } from '../src/host/http.ts'
import type { ContentVersion, DatabaseChange, RowChange, StateChange } from '../src/oaa.d.ts'
import type { Row, StateEntry } from '../src/types.ts'
import { frames, memoryAdapter, tick } from './fakes.ts'

const anon = { id: 'anonymous', name: '访客', kind: 'anonymous' as const, avatar: null, role: null }

/** 一条 SSE：send 写一个事件，end 结束（服务器关掉流）。 */
function sseStream() {
  let ctl!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (ctl = c) })
  const te = new TextEncoder()
  return {
    body,
    send(event: string, data: unknown) {
      ctl.enqueue(te.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
    },
    raw(text: string) {
      ctl.enqueue(te.encode(text))
    },
    end() {
      ctl.close()
    },
  }
}

type Reply = { status: number; headers?: Record<string, string>; stream?: ReturnType<typeof sseStream> }

/** 假的 fetch：按顺序回 replies（用完了就一直挂着）；记下请求。 */
function fakeEvents(replies: Reply[]) {
  const calls: { url: string; accept: string | null; signal?: AbortSignal | null }[] = []
  const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), accept: new Headers(init.headers).get('accept'), signal: init.signal })
    const r = replies.shift()
    if (!r) return new Promise<Response>(() => {})
    const body = r.stream?.body ?? null
    return new Response(body, { status: r.status, headers: { 'content-type': r.stream ? 'text/event-stream' : 'application/json', ...r.headers } })
  }) as typeof globalThis.fetch
  return { fetch, calls }
}

/** 记下宿主被推了什么的假宿主。 */
function recorder() {
  const got: unknown[][] = []
  const host = {
    pushState: (c: unknown) => void got.push(['state', c]),
    pushDb: (c: unknown) => void got.push(['db', c]),
    pushDatabase: (id: string, seq: number) => void got.push(['database', id, seq]),
    pushVersion: (c: unknown) => void got.push(['version', c]),
    pushResync: () => void got.push(['resync']),
  } as unknown as ArtifactHost
  return { host, got }
}

async function until(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 5))
  }
}

let open: (ShareEvents | ArtifactHost)[] = []
afterEach(() => {
  for (const o of open) 'close' in o ? o.close() : o.dispose()
  open = []
})

describe('connectShareEvents', () => {
  it('连 /s/{token}/_/events?page=，事件按名字推给宿主：只有键、行、库、版本，人都是 null', async () => {
    const s = sseStream()
    const f = fakeEvents([{ status: 200, stream: s }])
    const r = recorder()
    const versions: number[] = []
    open.push(connectShareEvents({ shareToken: 'tok/1', page: 'art 2', baseUrl: 'https://docs.example/', host: r.host, version: 3, onVersion: (v) => versions.push(v), fetch: f.fetch }))
    await until(() => f.calls.length === 1)
    expect(f.calls[0].url).toBe('https://docs.example/s/tok%2F1/_/events?page=art+2')
    expect(f.calls[0].accept).toBe('text/event-stream')
    s.raw(': ok\n\n')
    s.send('version', { version: 3 })
    s.send('state', { key: 'votes/u1' })
    s.send('db', { collection: 'signups', id: 'r1', rev: 4 })
    s.send('db', { collection: 'signups', id: 'r2', deleted: true })
    s.send('database', { id: 'db1' })
    s.send('database', { id: 'db2' })
    s.send('database', { id: 'db1' })
    s.send('version', { version: 4 })
    s.send('resync', {})
    // 不认识的、缺字段的不管
    s.send('weird', { x: 1 })
    s.send('state', { nokey: true })
    s.send('state', { key: 'after' })
    await until(() => r.got.length === 10)
    expect(r.got).toEqual([
      ['version', { version: 3, by: null }],
      ['state', { key: 'votes/u1', by: null }],
      ['db', { collection: 'signups', id: 'r1', rev: 4, by: null }],
      ['db', { collection: 'signups', id: 'r2', row: null, by: null }],
      // seq 是自己数的，只增不减（宿主按它去掉重复）
      ['database', 'db1', 1],
      ['database', 'db2', 2],
      ['database', 'db1', 3],
      ['version', { version: 4, by: null }],
      ['resync'],
      ['state', { key: 'after', by: null }],
    ])
    // 连上时的第一个 version 不比页面的新：onVersion 只为 4 调了一次
    expect(versions).toEqual([4])
  })

  it('断了重连；重连上了让宿主全部重读（pushResync），第一次连上不用', async () => {
    const a = sseStream()
    const b = sseStream()
    const f = fakeEvents([{ status: 200, stream: a }, { status: 503 }, { status: 200, stream: b }])
    const r = recorder()
    open.push(connectShareEvents({ shareToken: 't', host: r.host, fetch: f.fetch, backoff: () => 5 }))
    await until(() => f.calls.length === 1)
    a.send('state', { key: 'k' })
    await until(() => r.got.length === 1)
    a.end()
    await until(() => f.calls.length === 3)
    await until(() => r.got.length === 2)
    expect(r.got).toEqual([['state', { key: 'k', by: null }], ['resync']])
    b.send('state', { key: 'k2' })
    await until(() => r.got.length === 3)
    expect(f.calls.map((c) => c.url)).toEqual(['/s/t/_/events', '/s/t/_/events', '/s/t/_/events'])
  })

  it('404（分享撤了、作品不在分享里了）就不连了；流结束以后再连一次也是 404 就停', async () => {
    const a = sseStream()
    const f = fakeEvents([{ status: 200, stream: a }, { status: 404 }])
    const r = recorder()
    open.push(connectShareEvents({ shareToken: 't', host: r.host, fetch: f.fetch, backoff: () => 5 }))
    await until(() => f.calls.length === 1)
    a.end()
    await until(() => f.calls.length === 2)
    await new Promise((res) => setTimeout(res, 60))
    expect(f.calls).toHaveLength(2)
    expect(r.got).toEqual([])
  })

  it('429：按 Retry-After 再来', async () => {
    const f = fakeEvents([{ status: 429, headers: { 'retry-after': '1' } }])
    const r = recorder()
    const t0 = Date.now()
    open.push(connectShareEvents({ shareToken: 't', host: r.host, fetch: f.fetch, backoff: () => 5 }))
    await until(() => f.calls.length === 2, 3000)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(900)
  })

  it('close：断开、不再重连', async () => {
    const a = sseStream()
    const f = fakeEvents([{ status: 200, stream: a }])
    const r = recorder()
    const c = connectShareEvents({ shareToken: 't', host: r.host, fetch: f.fetch, backoff: () => 5 })
    await until(() => f.calls.length === 1)
    c.close()
    expect(f.calls[0].signal?.aborted).toBe(true)
    await new Promise((res) => setTimeout(res, 40))
    expect(f.calls).toHaveLength(1)
  })
})

describe('公开链接的适配器：只读的 content', () => {
  it('contentRead 读 /s/{token}/_/content/{路径}?page=（最新版，version 不看）；list 是空的；没有 save', async () => {
    const urls: string[] = []
    const fetch = (async (u: RequestInfo | URL) => {
      urls.push(String(u))
      return String(u).includes('missing')
        ? new Response(JSON.stringify({ error: { code: 'not_found', message: 'no file' } }), { status: 404, headers: { 'content-type': 'application/json' } })
        : new Response('{"title":"B"}', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    }) as typeof globalThis.fetch
    const a = createShareAdapter({ shareToken: 'tok', page: 'art2', baseUrl: 'https://docs.example', fetch })
    await expect(a.contentRead!('content/board.json', 3)).resolves.toBe('{"title":"B"}')
    await expect(a.contentRead!('content/a b#.json', 3)).resolves.toBe('{"title":"B"}')
    await expect(a.contentRead!('content/missing.json', 3)).rejects.toMatchObject({ code: 'not_found', status: 404 })
    await expect(a.contentList!(3)).resolves.toEqual([])
    expect(a.contentSave).toBeUndefined()
    expect(urls).toEqual([
      'https://docs.example/s/tok/_/content/content/board.json?page=art2',
      'https://docs.example/s/tok/_/content/content/a%20b%23.json?page=art2',
      'https://docs.example/s/tok/_/content/content/missing.json?page=art2',
    ])
  })
})

/** 只读宿主 + 内存适配器（加上只读的 content），页面订阅了 state、db、databases、content.onVersion。 */
async function visitor() {
  const f = frames()
  const mem = memoryAdapter({ readonly: true, m2: true })
  let text = '{"v":1}'
  const reads: number[] = []
  const adapter: HostAdapter = {
    ...mem.adapter,
    async contentRead(_path, version) {
      reads.push(version)
      return text
    },
    async contentList() {
      return []
    },
  }
  const host = createArtifactHost({
    iframe: f.iframe,
    channel: 'chan-1',
    info: {
      artifact: { id: 'art1', title: 'T', version: 3, live: true },
      theme: 'light',
      capabilities: ['user', 'state', 'db', 'databases', 'content'],
      viewer: anon,
      databases: { ids: ['db1'], write: false },
      db: { signups: { read: 'all', write: 'own' } },
      content: { index: 'content/x.json' },
      readonly: true,
    } as never,
    adapter,
  })
  open.push(host)
  const oaa = f.runtime()
  await oaa.ready
  const [state, db, dbs, content] = await Promise.all([oaa.use('state'), oaa.use('db'), oaa.use('databases'), oaa.use('content')])
  const seen = { state: [] as StateChange[], rows: [] as RowChange[], dbs: [] as DatabaseChange[], versions: [] as ContentVersion[] }
  state!.subscribe('votes/', (c) => seen.state.push(c))
  db!.collection('signups').subscribe((c) => seen.rows.push(c))
  ;(await dbs!.open('db1'))!.subscribe((c) => seen.dbs.push(c))
  content!.onVersion((v) => seen.versions.push(v))
  await tick()
  return { host, mem, seen, content: content!, reads, setText: (t: string) => void (text = t) }
}

const entry = (key: string, rev: number, value: unknown): StateEntry => ({ key, value, rev, created_by: null, updated_at: 1, updated_by: null })
const row = (id: string, rev: number, data: Record<string, unknown>): Row => ({ id, collection: 'signups', data, rev, created_at: 1, created_by: null, updated_at: rev, updated_by: null })

describe('公开链接：事件流 → 宿主 → 页面的订阅', () => {
  it('state、db、databases 的订阅和 content.onVersion 都收到；值是宿主经适配器重读的，人是 null', async () => {
    const v = await visitor()
    expect(v.content.editable).toBe(false)
    await expect(v.content.save([{ path: 'content/x.json', content: '{}' }])).rejects.toMatchObject({ code: expect.stringMatching(/read_only|not_granted/) })
    v.mem.data.set('votes/u1', entry('votes/u1', 2, 'pizza'))
    v.mem.rows.set('signups/r1', row('r1', 4, { n: 1 }))
    const s = sseStream()
    const f = fakeEvents([{ status: 200, stream: s }])
    open.push(connectShareEvents({ shareToken: 't', host: v.host, version: 3, fetch: f.fetch }))
    await until(() => f.calls.length === 1)
    s.send('version', { version: 3 })
    s.send('state', { key: 'votes/u1' })
    s.send('state', { key: 'other/x' })
    s.send('db', { collection: 'signups', id: 'r1', rev: 4 })
    s.send('database', { id: 'db1' })
    s.send('version', { version: 5 })
    await until(() => v.seen.state.length === 1 && v.seen.rows.length === 1 && v.seen.dbs.length === 1 && v.seen.versions.length === 1)
    expect(v.seen.state).toEqual([{ key: 'votes/u1', entry: entry('votes/u1', 2, 'pizza'), by: null }])
    expect(v.seen.rows).toEqual([{ id: 'r1', row: row('r1', 4, { n: 1 }), by: null }])
    expect(v.seen.dbs).toEqual([{ seq: 1 }])
    expect(v.seen.versions).toEqual([{ version: 5, by: null }])
    // 页面收到新版本后读：读的是最新版
    v.setText('{"v":5}')
    await expect(v.content.read()).resolves.toBe('{"v":5}')
    expect(v.reads.at(-1)).toBe(5)
    // 同一行同一个 rev 再来：不取、不推；删了：row null，不取
    s.send('db', { collection: 'signups', id: 'r1', rev: 4 })
    s.send('db', { collection: 'signups', id: 'r1', deleted: true })
    await until(() => v.seen.rows.length === 2)
    expect(v.seen.rows[1]).toEqual({ id: 'r1', row: null, by: null })
    expect(v.mem.calls.filter((c) => c.startsWith('dbGet'))).toEqual(['dbGet signups/r1'])
  })

  it('pushResync：订阅的前缀整个重读（变了的、删了的推）；集合读最近改过的行；库各推一次', async () => {
    const v = await visitor()
    v.mem.data.set('votes/a', entry('votes/a', 1, 1))
    v.mem.data.set('votes/b', entry('votes/b', 1, 1))
    v.host.pushState({ key: 'votes/a', entry: entry('votes/a', 1, 1) })
    v.host.pushState({ key: 'votes/b', entry: entry('votes/b', 1, 1) })
    await until(() => v.seen.state.length === 2)
    // 断开的时候：a 改了、b 删了、c 新加的
    v.mem.data.set('votes/a', entry('votes/a', 2, 2))
    v.mem.data.delete('votes/b')
    v.mem.data.set('votes/c', entry('votes/c', 1, 3))
    v.mem.rows.set('signups/r9', row('r9', 1, { n: 9 }))
    v.host.pushResync()
    await until(() => v.seen.state.length === 5 && v.seen.rows.length === 1 && v.seen.dbs.length === 1)
    expect(v.seen.state.slice(2).map((c) => [c.key, c.entry?.rev ?? 0]).sort()).toEqual([
      ['votes/a', 2],
      ['votes/b', 0],
      ['votes/c', 1],
    ])
    expect(v.seen.rows).toEqual([{ id: 'r9', row: row('r9', 1, { n: 9 }), by: null }])
    expect(v.seen.dbs).toEqual([{ seq: 1 }])
    expect(v.mem.calls).toContain('dbList signups')
    // 再来一次：没变的不再推（库照样推，页面自己重查）
    v.host.pushResync()
    await until(() => v.seen.dbs.length === 2)
    await tick()
    expect(v.seen.state).toHaveLength(5)
    expect(v.seen.rows).toHaveLength(1)
  })
})
