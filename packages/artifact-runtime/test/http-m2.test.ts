// createHttpAdapter / createShareAdapter 的 M2 部分（docs/m2-contract.md）：db、room（假 WebSocket）、databases、agent、sample（假 fetch 的 SSE）。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdapterError, toWire } from '../src/host/errors.ts'
import type { RoomEvent } from '../src/host/host.ts'
import { createHttpAdapter, createShareAdapter, dbChangeFromEvent, roomBackoff, roomClosedFor, type RoomClosed } from '../src/host/http.ts'

interface Call {
  url: string
  method: string
  headers: Record<string, string>
  credentials?: RequestCredentials
  body?: unknown
}

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })

function fake(handler: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = []
  const fetch: typeof globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers: Record<string, string> = {}
    new Headers(init.headers).forEach((v, k) => (headers[k] = v))
    let body: unknown = init.body
    if (typeof body === 'string') body = JSON.parse(body)
    const c: Call = { url: String(input), method: init.method ?? 'GET', headers, credentials: init.credentials, body }
    calls.push(c)
    return handler(c)
  }) as typeof globalThis.fetch
  return { fetch, calls }
}

const author = { kind: 'user', id: 'u1', name: 'Alice', email: 'a@x' }
const person = { id: 'u1', name: 'Alice', kind: 'user', avatar: null, role: null }
const serverRow = { id: 'r1', collection: 'signups', data: { name: 'Ann' }, rev: 2, created_at: 1, created_by: author, updated_at: 2, updated_by: author }
const row = { id: 'r1', collection: 'signups', data: { name: 'Ann' }, rev: 2, created_at: 1, created_by: person, updated_at: 2, updated_by: person }

afterEach(() => {
  vi.useRealTimers()
})

describe('db', () => {
  it('list / get / insert / update / replace / delete 的地址、方法和请求体；行里的人不带邮箱', async () => {
    const f = fake((c) => {
      if (c.method === 'GET' && c.url.includes('/db/signups?')) return json({ rows: [serverRow], cursor: 'next1' })
      if (c.method === 'GET' && c.url.endsWith('/db/signups')) return json({ rows: [], cursor: null })
      if (c.method === 'GET' && c.url.endsWith('/missing')) return json({ error: { code: 'not_found', message: 'no' } }, 404)
      if (c.method === 'DELETE') return new Response(null, { status: 204 })
      return json(serverRow, c.method === 'POST' ? 201 : 200)
    })
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    await expect(a.dbList!('signups', { where: { $by: 'me', n: 1 }, order: '-created_at', limit: 10, cursor: 'c 1' })).resolves.toEqual({ rows: [row], cursor: 'next1' })
    await expect(a.dbList!('signups', {})).resolves.toEqual({ rows: [], cursor: null })
    await expect(a.dbGet!('signups', 'r1')).resolves.toEqual(row)
    await expect(a.dbGet!('signups', 'missing')).resolves.toBeNull()
    await expect(a.dbInsert!('signups', { name: 'Ann' })).resolves.toEqual(row)
    await a.dbInsert!('signups', { name: 'Ann' }, 'r1')
    await a.dbUpdate!('signups', 'r1', { name: null })
    await a.dbUpdate!('signups', 'r1', { n: 2 }, 2)
    await a.dbReplace!('signups', 'r1', { n: 3 }, 0)
    await a.dbDelete!('signups', 'r1', 3)
    await a.dbDelete!('signups', 'r1')
    expect(f.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET /api/v1/artifacts/art1/db/signups?where=%7B%22%24by%22%3A%22me%22%2C%22n%22%3A1%7D&order=-created_at&limit=10&cursor=c+1',
      'GET /api/v1/artifacts/art1/db/signups',
      'GET /api/v1/artifacts/art1/db/signups/r1',
      'GET /api/v1/artifacts/art1/db/signups/missing',
      'POST /api/v1/artifacts/art1/db/signups',
      'POST /api/v1/artifacts/art1/db/signups',
      'PATCH /api/v1/artifacts/art1/db/signups/r1',
      'PATCH /api/v1/artifacts/art1/db/signups/r1',
      'PUT /api/v1/artifacts/art1/db/signups/r1',
      'DELETE /api/v1/artifacts/art1/db/signups/r1?if_rev=3',
      'DELETE /api/v1/artifacts/art1/db/signups/r1',
    ])
    expect(new URL('http://x' + f.calls[0].url).searchParams.get('where')).toBe('{"$by":"me","n":1}')
    expect(f.calls.slice(4).map((c) => c.body)).toEqual([
      { data: { name: 'Ann' } },
      { data: { name: 'Ann' }, id: 'r1' },
      { data: { name: null } },
      { data: { n: 2 }, if_rev: 2 },
      { data: { n: 3 }, if_rev: 0 },
      undefined,
      undefined,
    ])
    expect(f.calls.every((c) => c.credentials === 'include')).toBe(true)
  })

  it('409 rev_conflict 的 current 换成 Row（读不到时 null）；403、413、409 limit_reached 按约定换码', async () => {
    let res: Response
    const f = fake(() => res)
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    res = json({ error: { code: 'rev_conflict', message: 'changed', current: serverRow } }, 409)
    const e1 = await a.dbUpdate!('signups', 'r1', {}, 1).catch((e) => e)
    expect(e1).toBeInstanceOf(AdapterError)
    expect(toWire(e1)).toEqual({ code: 'conflict', message: 'changed', current: row })
    res = json({ error: { code: 'rev_conflict', message: 'gone', current: null } }, 409)
    expect(toWire(await a.dbDelete!('signups', 'r1', 1).catch((e) => e))).toEqual({ code: 'conflict', message: 'gone', current: null })
    res = json({ error: { code: 'forbidden', message: 'not yours' } }, 403)
    expect(toWire(await a.dbUpdate!('signups', 'r1', {}).catch((e) => e)).code).toBe('not_granted')
    res = json({ error: { code: 'capability_not_declared', message: 'no', capability: 'db:x' } }, 403)
    expect(toWire(await a.dbGet!('x', 'r1').catch((e) => e)).code).toBe('not_granted') // 不当成没有这一行
    res = json({ error: { code: 'too_large', message: 'big' } }, 413)
    expect(toWire(await a.dbInsert!('signups', {}).catch((e) => e)).code).toBe('too_large')
    res = json({ error: { code: 'limit_reached', message: 'full' } }, 409)
    expect(toWire(await a.dbInsert!('signups', {}).catch((e) => e)).code).toBe('too_large')
  })

  it('dbChangeFromEvent：事件里带了整行就直接用', () => {
    const row = { id: 'r1', data: { name: 'Ann' }, rev: 2, created_at: 1, created_by: author, updated_at: 2, updated_by: author }
    expect(dbChangeFromEvent({ page_id: 'art1', collection: 'signups', id: 'r1', rev: 2, by: author, row })).toEqual({
      collection: 'signups',
      id: 'r1',
      rev: 2,
      by: person,
      row: { id: 'r1', collection: 'signups', data: { name: 'Ann' }, rev: 2, created_at: 1, created_by: person, updated_at: 2, updated_by: person },
    })
  })

  it('dbChangeFromEvent：SSE artifact.db → pushDb 的参数（删了 row: null，不然不带 row）', () => {
    expect(dbChangeFromEvent({ page_id: 'art1', collection: 'signups', id: 'r1', rev: 3, by: author })).toEqual({ collection: 'signups', id: 'r1', rev: 3, by: person })
    expect(dbChangeFromEvent({ page_id: 'art1', collection: 'signups', id: 'r1', rev: 4, deleted: true, by: null })).toEqual({
      collection: 'signups',
      id: 'r1',
      rev: 4,
      row: null,
      by: null,
    })
  })

  it('公开链接：只读的 dbList / dbGet 走 /s/{token}/_/db/…（带子页面时加 page）；没有写的方法', async () => {
    const f = fake((c) => (c.url.includes('/db/signups/') ? json(serverRow) : json({ rows: [serverRow], cursor: null })))
    const a = createShareAdapter({ shareToken: 'tok', baseUrl: 'https://docs.example', fetch: f.fetch })
    await expect(a.dbList!('signups', { limit: 5 })).resolves.toEqual({ rows: [row], cursor: null })
    await expect(a.dbGet!('signups', 'r1')).resolves.toEqual(row)
    expect(a.dbInsert).toBeUndefined()
    expect(a.room).toBeUndefined()
    expect(a.dbAdd).toBeUndefined()
    expect(a.dbRowUpdate).toBeUndefined()
    expect(a.agentSend).toBeUndefined()
    expect(a.sample).toBeUndefined()
    const b = createShareAdapter({ shareToken: 'tok', page: 'art 2', fetch: f.fetch })
    await b.dbList!('signups', {})
    await b.dbGet!('signups', 'r1')
    await b.stateList('votes/')
    expect(f.calls.map((c) => c.url)).toEqual([
      'https://docs.example/s/tok/_/db/signups?limit=5',
      'https://docs.example/s/tok/_/db/signups/r1',
      '/s/tok/_/db/signups?page=art+2',
      '/s/tok/_/db/signups/r1?page=art+2',
      '/s/tok/_/state?prefix=votes%2F&page=art%202',
    ])
  })
})

describe('databases', () => {
  const info = {
    page: { id: 'db1', title: 'Tasks', kind: 'database' },
    schema: {
      props: [
        { key: 'k_title', name: 'Name', type: 'title' },
        { key: 'k_status', name: 'Status', type: 'status', options: [{ id: 'o1', name: 'Done', color: 'green', group: 'done' }] },
        { key: 'k_n', name: 'Points', type: 'number', format: 'number' },
      ],
    },
    views: [{ id: 'v1', name: 'Board', type: 'board', group_by: 'k_status', filter: {} }],
    seq: 5,
  }
  const qrow = (id: string, title: string) => ({ id, seq: 3, props: { k_title: title, k_status: 'o1' }, computed: { k_f: 2 }, updated_at: 9, created_at: 1 })

  it('dbOpen：GET /databases/{id}；没权限、没有 → null；dbSchema 给 key、name、type、options 和显示格式', async () => {
    const f = fake((c) =>
      c.url.endsWith('/databases/db1') ? json(info) : c.url.endsWith('/databases/no') ? json({ error: { code: 'forbidden', message: 'x' } }, 403) : json({ error: { code: 'not_found', message: 'x' } }, 404),
    )
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    await expect(a.dbOpen!('db1')).resolves.toEqual({ id: 'db1', title: 'Tasks' })
    await expect(a.dbOpen!('no')).resolves.toBeNull()
    await expect(a.dbOpen!('gone')).resolves.toBeNull()
    await expect(a.dbSchema!('db1')).resolves.toEqual({
      props: [
        { key: 'k_title', name: 'Name', type: 'title' },
        { key: 'k_status', name: 'Status', type: 'status', options: [{ id: 'o1', name: 'Done', color: 'green', group: 'done' }] },
        { key: 'k_n', name: 'Points', type: 'number', format: 'number' },
      ],
      views: [{ id: 'v1', name: 'Board', type: 'board' }],
    })
  })

  it('dbQuery：POST /databases/{id}/query（view → view_id，sort → sorts，cursor 是 offset）；行带标题、算出来的值、地址', async () => {
    const f = fake((c) => {
      if (c.url.endsWith('/query')) return json({ total: 3, ids: ['r1', 'r2'], rows: [qrow('r1', 'One'), qrow('r2', 'Two')], seq: 5 })
      return json(info)
    })
    const a = createHttpAdapter({ artifactId: 'art1', baseUrl: 'https://docs.example', fetch: f.fetch })
    const out = await a.dbQuery!('db1', { view: 'v1', filter: { op: 'and', items: [] }, sort: { prop: 'Name', dir: 'desc' }, limit: 2 })
    expect(out).toEqual({
      rows: [
        { id: 'r1', title: 'One', props: { k_title: 'One', k_status: 'o1', k_f: 2 }, url: 'https://docs.example/p/r1', updated_at: 9 },
        { id: 'r2', title: 'Two', props: { k_title: 'Two', k_status: 'o1', k_f: 2 }, url: 'https://docs.example/p/r2', updated_at: 9 },
      ],
      cursor: '2',
      total: 3,
    })
    const q = f.calls.find((c) => c.url.endsWith('/query'))!
    expect(q).toMatchObject({ method: 'POST', url: 'https://docs.example/api/v1/databases/db1/query' })
    expect(q.body).toEqual({ view_id: 'v1', filter: { op: 'and', items: [] }, sorts: [{ prop: 'Name', dir: 'desc' }], limit: 2, offset: 0 })
    // 第二页：最后一页 cursor 是 null；标题属性的 key 记着，不再取库的信息
    const n = f.calls.length
    const last = await a.dbQuery!('db1', { cursor: '2' })
    expect(f.calls.length).toBe(n + 1)
    expect(f.calls.at(-1)!.body).toEqual({ limit: 100, offset: 2 })
    expect(last.cursor).toBeNull()
    // appUrl 优先
    const b = createHttpAdapter({ artifactId: 'art1', baseUrl: 'https://api.example', appUrl: 'https://app.example/', fetch: f.fetch })
    expect((await b.dbQuery!('db1', {})).rows[0].url).toBe('https://app.example/p/r1')
  })

  it('公开链接：dbOpen / dbSchema / dbQuery 走 /s/{token}/_/databases/…（带子页面时加 page）；404 → null；行的地址是分享里的页面', async () => {
    const pub = { page: { id: 'db1', title: 'Tasks' }, schema: info.schema, views: [{ id: 'v1', name: 'Board', type: 'board' }] }
    const f = fake((c) => {
      if (c.url.includes('/databases/db1/query')) return json({ total: 3, rows: [{ id: 'r1', props: { k_title: 'One' }, computed: { k_f: 2 } }], hidden: ['k_owner'] })
      if (c.url.includes('/databases/db1')) return json(pub)
      return json({ error: { code: 'not_found', message: 'Database x not found' } }, 404)
    })
    const a = createShareAdapter({ shareToken: 'tok', baseUrl: 'https://docs.example', fetch: f.fetch })
    await expect(a.dbOpen!('db1')).resolves.toEqual({ id: 'db1', title: 'Tasks' })
    await expect(a.dbOpen!('other')).resolves.toBeNull()
    await expect(a.dbSchema!('db1')).resolves.toEqual({ props: info.schema.props, views: [{ id: 'v1', name: 'Board', type: 'board' }] })
    const out = await a.dbQuery!('db1', { view: 'v1', filter: { op: 'and', items: [] }, sort: { prop: 'Name', dir: 'desc' }, limit: 2 })
    expect(out).toEqual({
      rows: [{ id: 'r1', title: 'One', props: { k_title: 'One', k_f: 2 }, url: 'https://docs.example/s/tok/r1', updated_at: 0 }],
      cursor: '1',
      total: 3,
    })
    const q = f.calls.find((c) => c.url.includes('/query'))!
    expect(q).toMatchObject({ method: 'POST', url: 'https://docs.example/s/tok/_/databases/db1/query' })
    expect(q.body).toEqual({ view_id: 'v1', filter: { op: 'and', items: [] }, sorts: [{ prop: 'Name', dir: 'desc' }], limit: 2, offset: 0 })
    // 带子页面的分享里的作品：接口都带 page；不同源的页面用当前页面的源拼行的地址
    vi.stubGlobal('location', { origin: 'https://share.example', href: 'https://share.example/s/tok/art%202' })
    try {
      const b = createShareAdapter({ shareToken: 'tok', page: 'art 2', fetch: f.fetch })
      await b.dbOpen!('db1')
      const r = await b.dbQuery!('db1', { cursor: '1' })
      expect(r.rows[0].url).toBe('https://share.example/s/tok/r1')
      expect(f.calls.slice(-2).map((c) => [c.method, c.url, c.body])).toEqual([
        ['GET', '/s/tok/_/databases/db1?page=art+2', undefined],
        ['POST', '/s/tok/_/databases/db1/query?page=art+2', { limit: 100, offset: 1 }],
      ])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('dbAdd / dbRowUpdate：写完按 seq 取这一行；取不到时取全部', async () => {
    const f = fake((c) => {
      if (c.method === 'POST' && c.url.endsWith('/rows')) return json({ ids: ['r7'], seq: 12 }, 201)
      if (c.method === 'PATCH') return json({ seq: 12, changes: [] })
      if (c.url.endsWith('/rows?since=11')) return json({ seq: 12, rows: [{ id: 'r7', db_id: 'db1', seq: 12, props: { k_title: 'New' }, updated_at: 4 }], deleted: [] })
      if (c.url.endsWith('/rows')) return json({ seq: 12, rows: [{ id: 'r8', db_id: 'db1', seq: 2, props: { k_title: 'Old' }, updated_at: 3 }], deleted: [] })
      return json(info)
    })
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch, appUrl: 'https://app' })
    await expect(a.dbAdd!('db1', { Name: 'New', Status: 'Done' })).resolves.toEqual({ id: 'r7', title: 'New', props: { k_title: 'New' }, url: 'https://app/p/r7', updated_at: 4 })
    expect(f.calls[0]).toMatchObject({ method: 'POST', url: '/api/v1/databases/db1/rows', body: { rows: [{ props: { Name: 'New', Status: 'Done' } }] } })
    await expect(a.dbRowUpdate!('db1', 'r8', { Name: 'Old' })).resolves.toMatchObject({ id: 'r8', title: 'Old' })
    const patch = f.calls.find((c) => c.method === 'PATCH')!
    expect(patch).toMatchObject({ url: '/api/v1/databases/db1/rows', body: { ops: [{ row_id: 'r8', set: { Name: 'Old' } }] } })
    await expect(a.dbRowUpdate!('db1', 'nope', {})).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('agent', () => {
  const thread = (id: string, at: number, kind: string | null, resolved: number | null, comments: unknown[]) => ({
    id,
    page_id: 'art1',
    anchor: kind ? { data: { kind, data: { row: 1 } } } : null,
    created_by: author,
    created_at: at,
    resolved_at: resolved,
    resolved_by: null,
    comments,
  })
  const c = (id: string, body: string, who: object = author, deleted: number | null = null) => ({ id, thread_id: 't', author: who, body, created_at: 1, edited_at: null, deleted_at: deleted })
  const agent = { kind: 'agent', id: 'a1', name: 'Claude' }

  it('agentSend：在作品上发评论，锚点是 { kind: "request", data }', async () => {
    const f = fake(() => json(thread('t1', 1, 'request', null, [c('c1', 'Make it blue')]), 201))
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    await expect(a.agentSend!('Make it blue', { row: 1 })).resolves.toEqual({ id: 't1' })
    await a.agentSend!('Plain')
    expect(f.calls.map((x) => [x.method, x.url, x.body])).toEqual([
      ['POST', '/api/v1/pages/art1/comments', { body: 'Make it blue', anchor: { data: { kind: 'request', data: { row: 1 } } } }],
      ['POST', '/api/v1/pages/art1/comments', { body: 'Plain', anchor: { data: { kind: 'request', data: null } } }],
    ])
  })

  it('agentRequests：只要锚点 kind 是 request 的串，新的在前，最多 50 个；已解决 → done；回复不带第一条、不带删掉的', async () => {
    const many = Array.from({ length: 55 }, (_, i) => thread(`m${i}`, 100 + i, 'request', null, [c(`x${i}`, `req ${i}`)]))
    const f = fake(() =>
      json({
        threads: [
          thread('t1', 1000, 'request', 5, [c('c1', 'Make it blue'), c('c2', 'Done, v3', agent), c('c3', 'oops', agent, 9)]),
          thread('t2', 999, null, null, [c('c4', 'normal comment')]),
          thread('t3', 1001, 'other', null, [c('c5', 'not a request')]),
          ...many,
        ],
      }),
    )
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    const list = await a.agentRequests!()
    expect(f.calls[0].url).toBe('/api/v1/pages/art1/comments?resolved=all')
    expect(list).toHaveLength(50)
    expect(list[0]).toEqual({
      id: 't1',
      message: 'Make it blue',
      status: 'done',
      replies: [{ author: { id: 'a1', name: 'Claude', kind: 'agent', avatar: null, role: null }, body: 'Done, v3', created_at: 1 }],
    })
    expect(list[1]).toMatchObject({ id: 'm54', message: 'req 54', status: 'open', replies: [] })
    expect(list.some((r) => r.id === 't2' || r.id === 't3')).toBe(false)
  })
})

describe('sample', () => {
  /** 按给的块（字节边界随便切）回 SSE */
  const sse = (chunks: string[], status = 200) => {
    const enc = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(ctl) {
        for (const ch of chunks) ctl.enqueue(enc.encode(ch))
        ctl.close()
      },
    })
    return new Response(body, { status, headers: { 'content-type': 'text/event-stream' } })
  }

  it('不流式：POST /artifacts/{id}/sample → { text }；字段换成服务器的名字', async () => {
    const f = fake(() => json({ text: 'Hi there' }))
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    await expect(a.sample!({ prompt: 'Say hi', maxTokens: 10 })).resolves.toBe('Hi there')
    await a.sample!({ messages: [{ role: 'user', content: 'x' }], system: 'brief', images: ['data:image/png;base64,AA'] })
    expect(f.calls.map((c) => [c.method, c.url, c.body])).toEqual([
      ['POST', '/api/v1/artifacts/art1/sample', { prompt: 'Say hi', max_tokens: 10 }],
      ['POST', '/api/v1/artifacts/art1/sample', { messages: [{ role: 'user', content: 'x' }], system: 'brief', images: ['data:image/png;base64,AA'] }],
    ])
  })

  it('流式：stream: true，SSE 的 delta 一段段给 onToken（跨块、CRLF 也行），done 的全文是结果', async () => {
    const f = fake(() =>
      sse([
        ': keep-alive\n\n',
        'event: delta\ndata: {"text":"Hel"}\n\nevent: del',
        'ta\r\ndata: {"text":"lo, wor',
        'ld"}\r\n\r\n',
        'event: delta\ndata: {"text":"！"}\n\n',
        'event: done\ndata: {"text":"Hello, world！"}\n\n',
        'event: delta\ndata: {"text":"after done is ignored"}\n\n',
      ]),
    )
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    const parts: string[] = []
    await expect(a.sample!({ prompt: 'x' }, (t) => parts.push(t))).resolves.toBe('Hello, world！')
    expect(parts).toEqual(['Hel', 'lo, world', '！'])
    expect(f.calls[0].body).toEqual({ prompt: 'x', stream: true })
    expect(f.calls[0].headers.accept).toBe('text/event-stream')
  })

  it('流式出错：event: error → AdapterError(code)；流断了 → failed；HTTP 错误按码；服务器没按流式回也行', async () => {
    let res: () => Response
    const f = fake(() => res())
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    const parts: string[] = []
    res = () => sse(['event: delta\ndata: {"text":"a"}\n\n', 'event: error\ndata: {"code":"upstream_error","message":"model failed"}\n\n'])
    const e1 = await a.sample!({ prompt: 'x' }, (t) => parts.push(t)).catch((e) => e)
    expect(toWire(e1)).toEqual({ code: 'failed', message: 'model failed' })
    expect(parts).toEqual(['a'])
    res = () => sse(['event: delta\ndata: {"text":"b"}\n\n'])
    expect(toWire(await a.sample!({ prompt: 'x' }, () => {}).catch((e) => e)).code).toBe('failed')
    res = () => json({ error: { code: 'rate_limited', message: 'slow down' } }, 429)
    expect(toWire(await a.sample!({ prompt: 'x' }, () => {}).catch((e) => e))).toEqual({ code: 'rate_limited', message: 'slow down' })
    expect(toWire(await a.sample!({ prompt: 'x' }).catch((e) => e)).code).toBe('rate_limited')
    res = () => json({ error: { code: 'not_configured', message: 'no model' } }, 503)
    expect(toWire(await a.sample!({ prompt: 'x' }).catch((e) => e)).code).toBe('unavailable')
    res = () => json({ text: 'whole' })
    const got: string[] = []
    await expect(a.sample!({ prompt: 'x' }, (t) => got.push(t))).resolves.toBe('whole')
    expect(got).toEqual(['whole'])
  })
})

describe('room（假 WebSocket）', () => {
  class FakeWS {
    static all: FakeWS[] = []
    readyState = 0
    sent: unknown[] = []
    onopen: (() => void) | null = null
    onmessage: ((e: { data: string }) => void) | null = null
    onclose: ((e?: { code: number; reason: string }) => void) | null = null
    onerror: (() => void) | null = null
    closedByClient = false
    constructor(public url: string) {
      FakeWS.all.push(this)
    }
    send(s: string) {
      this.sent.push(JSON.parse(s))
    }
    close() {
      this.closedByClient = true
      this.readyState = 3
      this.onclose?.()
    }
    // 测试用：服务器那边
    accept() {
      this.readyState = 1
      this.onopen?.()
    }
    recv(m: unknown) {
      this.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) })
    }
    drop() {
      this.readyState = 3
      this.onerror?.()
      this.onclose?.()
    }
    // 服务器带关闭码关掉（权限收回时是 4404 not_found）
    shut(code: number, reason = '') {
      this.readyState = 3
      this.onclose?.({ code, reason })
    }
  }
  const latest = () => FakeWS.all.at(-1)!

  function open(o: { baseUrl?: string; token?: () => string | null; onRoomClosed?: (e: RoomClosed) => void } = {}) {
    FakeWS.all = []
    const a = createHttpAdapter({
      artifactId: 'art 1',
      baseUrl: o.baseUrl ?? 'https://docs.example',
      WebSocket: FakeWS as unknown as typeof WebSocket,
      token: o.token,
      onRoomClosed: o.onRoomClosed,
    })
    const room = a.room!()
    const events: RoomEvent[] = []
    room.on((e) => events.push(e))
    return { room, events }
  }

  it('地址：http(s) → ws(s)，跨域嵌入时带 ?token=', () => {
    open()
    expect(latest().url).toBe('wss://docs.example/api/v1/artifacts/art%201/room')
    open({ baseUrl: 'http://localhost:3000', token: () => 'jwt.x' })
    expect(latest().url).toBe('ws://localhost:3000/api/v1/artifacts/art%201/room?token=jwt.x')
  })

  it('服务器的消息整理成 RoomEvent：welcome / peers 里的 self 给出自己的连接；人不带邮箱；坏消息忽略', () => {
    const { events } = open()
    const ws = latest()
    ws.accept()
    ws.recv({ t: 'welcome', conn: 'c1', person: author })
    ws.recv({ t: 'peers', peers: [{ conn: 'c1', person: author, data: { x: 1 } }, { conn: 'c2', person: { id: 'a1', name: 'Claude', kind: 'agent' } }] })
    ws.recv({ t: 'broadcast', from: { conn: 'c2', person: author }, data: 'hi' })
    ws.recv({ t: 'error', code: 'rate_limited' })
    ws.recv('not json')
    ws.recv({ t: 'mystery' })
    expect(events).toEqual([
      { t: 'welcome', conn: 'c1', person },
      {
        t: 'peers',
        peers: [
          { conn: 'c1', person, data: { x: 1 } },
          { conn: 'c2', person: { id: 'a1', name: 'Claude', kind: 'agent', avatar: null, role: null }, data: null },
        ],
      },
      { t: 'broadcast', from: { conn: 'c2', person }, data: 'hi' },
      { t: 'error', code: 'rate_limited' },
    ])
    // peers 里带 self（另一种握手）：只在变了时给一次 welcome
    const b = open()
    latest().accept()
    latest().recv({ t: 'peers', self: 'c7', peers: [] })
    latest().recv({ t: 'peers', self: 'c7', peers: [] })
    expect(b.events.map((e) => e.t)).toEqual(['welcome', 'peers', 'peers'])
    expect(b.events[0]).toEqual({ t: 'welcome', conn: 'c7', person: null })
  })

  it('presence：连上之前记着、连上后发；broadcast 没连上时丢掉', () => {
    const { room } = open()
    const ws = latest()
    room.presence({ x: 1 })
    room.broadcast('lost')
    expect(ws.sent).toEqual([])
    ws.accept()
    expect(ws.sent).toEqual([{ t: 'presence', data: { x: 1 } }])
    room.presence({ x: 2 })
    room.broadcast({ hi: true })
    expect(ws.sent).toEqual([
      { t: 'presence', data: { x: 1 } },
      { t: 'presence', data: { x: 2 } },
      { t: 'broadcast', data: { hi: true } },
    ])
  })

  it('断线按 1、2、4…30 秒退避重连；收到 peers 才算连好，退避从头算；重连后重发 presence、带新 token', async () => {
    vi.useFakeTimers()
    let tk = 't1'
    const { room, events } = open({ token: () => tk })
    expect(FakeWS.all).toHaveLength(1)
    latest().accept()
    room.presence({ cursor: 5 })
    // 连不上：一直断
    const waits: number[] = []
    for (let i = 0; i < 7; i++) {
      const n = FakeWS.all.length
      latest().drop()
      let waited = 0
      while (FakeWS.all.length === n) {
        await vi.advanceTimersByTimeAsync(500)
        waited += 500
      }
      waits.push(waited)
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000])
    expect([0, 1, 2, 5, 6, 10].map(roomBackoff)).toEqual([1000, 2000, 4000, 30000, 30000, 30000])
    // 连上了（收到 peers）：退避从 1 秒算；presence 重发，token 是新的
    tk = 't2'
    latest().drop()
    await vi.advanceTimersByTimeAsync(30000)
    const ws = latest()
    expect(ws.url).toContain('token=t2')
    ws.accept()
    expect(ws.sent).toEqual([{ t: 'presence', data: { cursor: 5 } }])
    ws.recv({ t: 'peers', peers: [] })
    expect(events.at(-1)).toEqual({ t: 'peers', peers: [] })
    const n = FakeWS.all.length
    ws.drop()
    await vi.advanceTimersByTimeAsync(999)
    expect(FakeWS.all.length).toBe(n)
    await vi.advanceTimersByTimeAsync(1)
    expect(FakeWS.all.length).toBe(n + 1)
  })

  it('close：关掉连接，不再重连；旧连接晚到的消息、close 不理', async () => {
    vi.useFakeTimers()
    const { room, events } = open()
    const first = latest()
    first.accept()
    first.drop()
    await vi.advanceTimersByTimeAsync(1000)
    const second = latest()
    first.recv({ t: 'peers', peers: [] }) // 旧的
    expect(events).toEqual([])
    room.close()
    expect(second.closedByClient).toBe(true)
    await vi.advanceTimersByTimeAsync(60000)
    expect(FakeWS.all).toHaveLength(2)
  })

  it('服务器用 4404 关掉（权限收回）：不重连，页面收到 error not_found，宿主的 onRoomClosed 知道原因', async () => {
    vi.useFakeTimers()
    const closed: RoomClosed[] = []
    const { room, events } = open({ onRoomClosed: (e) => closed.push(e) })
    const ws = latest()
    ws.accept()
    ws.recv({ t: 'peers', peers: [] })
    room.presence({ x: 1 })
    ws.shut(4404, 'not_found')
    expect(events.at(-1)).toEqual({ t: 'error', code: 'not_found', message: 'not_found' })
    expect(closed).toEqual([{ code: 'not_found', closeCode: 4404, reason: 'not_found' }])
    await vi.advanceTimersByTimeAsync(120_000)
    expect(FakeWS.all).toHaveLength(1)
    // 之后的 presence、broadcast 不发，close 也没事
    room.presence({ x: 2 })
    room.broadcast('hi')
    room.close()
    expect(ws.sent).toEqual([{ t: 'presence', data: { x: 1 } }])
    expect(closed).toHaveLength(1)
  })

  it('4400–4499 都不重连（和 y-websocket 一样）；4000、1006、1011 照旧退避重连', async () => {
    vi.useFakeTimers()
    for (const [code, want] of [
      [4400, 'bad_request'],
      [4401, 'unauthorized'],
      [4403, 'forbidden'],
      [4499, 'closed'],
    ] as const) {
      const closed: RoomClosed[] = []
      open({ onRoomClosed: (e) => closed.push(e) })
      latest().accept()
      latest().shut(code)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(FakeWS.all).toHaveLength(1)
      expect(closed).toEqual([{ code: want, closeCode: code, reason: '' }])
    }
    for (const code of [4000, 1006, 1011, 4500]) {
      const closed: RoomClosed[] = []
      const { events } = open({ onRoomClosed: (e) => closed.push(e) })
      latest().accept()
      latest().shut(code, 'x')
      await vi.advanceTimersByTimeAsync(1000)
      expect(FakeWS.all).toHaveLength(2)
      expect(closed).toEqual([])
      expect(events).toEqual([])
    }
    // 没列出的 44xx：reason 像个错误码就用它
    expect(roomClosedFor(4410, 'gone')).toEqual({ code: 'gone', closeCode: 4410, reason: 'gone' })
    expect(roomClosedFor(4410, 'Some text')).toEqual({ code: 'closed', closeCode: 4410, reason: 'Some text' })
    expect(roomClosedFor(1000)).toBeNull()
    expect(roomClosedFor(NaN)).toBeNull()
  })

  it('没有 WebSocket：room() 抛 unavailable', () => {
    const a = createHttpAdapter({ artifactId: 'art1', WebSocket: undefined })
    const g = globalThis as { WebSocket?: unknown }
    const saved = g.WebSocket
    g.WebSocket = undefined
    try {
      expect(() => a.room!()).toThrow(AdapterError)
    } finally {
      g.WebSocket = saved
    }
  })
})
