// createHttpAdapter / createShareAdapter 对服务器接口（docs/m1-contract.md §3、§4）的调用和形状转换；错误码的转换；文件名清洗。
import { describe, expect, it } from 'vitest'
import { AdapterError, oaaCode, toWire } from '../src/host/errors.ts'
import { sanitizeFilename } from '../src/host/host.ts'
import { createHttpAdapter, createShareAdapter, stateChangeFromEvent } from '../src/host/http.ts'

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

const author = { kind: 'user', id: 'u1', name: 'Alice' }
const serverEntry = { key: 'votes/u1', value: 'pizza', rev: 2, created_by: author, updated_at: 5, updated_by: author }
const alicePerson = { id: 'u1', name: 'Alice', kind: 'user', avatar: null, role: null }
const entry = { key: 'votes/u1', value: 'pizza', rev: 2, created_by: alicePerson, updated_at: 5, updated_by: alicePerson }
const threadView = {
  id: 't1',
  page_id: 'art1',
  anchor: { block_id: null, start: null, end: null, quote: null, data: { row: 3 } },
  created_by: author,
  created_at: 1,
  resolved_at: null,
  resolved_by: null,
  comments: [
    { id: 'c1', thread_id: 't1', author, body: 'hi', created_at: 1, edited_at: null, deleted_at: null },
    { id: 'c2', thread_id: 't1', author: { kind: 'agent', id: 'a1', name: 'Claude' }, body: '', created_at: 2, edited_at: null, deleted_at: 3 },
    { id: 'c3', thread_id: 't1', author: { kind: 'agent', id: 'a1', name: 'Claude' }, body: 'done', created_at: 4, edited_at: null, deleted_at: null },
  ],
}

describe('createHttpAdapter', () => {
  it('me：带上在作品所在工作区的角色；工作区不给时查一次作品', async () => {
    const f = fake((c) =>
      c.url.endsWith('/api/v1/me')
        ? json({ user: { id: 'u1', name: 'Alice', email: 'a@x', kind: 'user', avatar: '/a.png', locale: null, timezone: null }, workspaces: [{ id: 'w0', role: 'owner' }, { id: 'w1', role: 'viewer' }] })
        : json({ id: 'art1', workspace_id: 'w1' }),
    )
    const a = createHttpAdapter({ baseUrl: 'https://docs.example/', artifactId: 'art1', fetch: f.fetch })
    await expect(a.me()).resolves.toEqual({ id: 'u1', name: 'Alice', kind: 'user', avatar: '/a.png', role: 'viewer' })
    await a.me()
    expect(f.calls.map((c) => c.url)).toEqual([
      'https://docs.example/api/v1/me',
      'https://docs.example/api/v1/artifacts/art1',
      'https://docs.example/api/v1/me',
    ])
    expect(f.calls.every((c) => c.credentials === 'include')).toBe(true)
  })

  it('members：人带角色、不带邮箱；撤销了的 agent 不给', async () => {
    const f = fake(() =>
      json({
        members: [{ user: { id: 'u1', name: 'Alice', email: 'a@x', avatar: null }, role: 'owner' }],
        agents: [
          { id: 'a1', name: 'Claude', revoked_at: null, scope: 'write' },
          { id: 'a2', name: 'Old', revoked_at: 9, scope: 'read' },
        ],
      }),
    )
    const a = createHttpAdapter({ artifactId: 'art1', workspaceId: 'w 1', fetch: f.fetch })
    await expect(a.members()).resolves.toEqual([
      { id: 'u1', name: 'Alice', kind: 'user', avatar: null, role: 'owner' },
      { id: 'a1', name: 'Claude', kind: 'agent', avatar: null, role: null },
    ])
    expect(f.calls[0].url).toBe('/api/v1/workspaces/w%201/members')
  })

  it('状态：get（404 → null）、set（if_rev）、delete、list（前缀编码）', async () => {
    const f = fake((c) => {
      if (c.method === 'GET' && c.url.includes('/state/missing')) return json({ error: { code: 'not_found', message: 'no' } }, 404)
      if (c.method === 'GET' && c.url.includes('/state?')) return json({ entries: [serverEntry] })
      if (c.method === 'DELETE') return new Response(null, { status: 204 })
      return json(serverEntry)
    })
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    await expect(a.stateGet('votes/u1')).resolves.toEqual(entry)
    await expect(a.stateGet('missing')).resolves.toBeNull()
    await expect(a.stateSet('votes/u1', 'pizza')).resolves.toEqual(entry)
    await a.stateSet('votes/u1', 'pizza', 0)
    await expect(a.stateDelete('votes/u1', 2)).resolves.toBeUndefined()
    await a.stateDelete('votes/u1')
    await expect(a.stateList('votes/ä')).resolves.toEqual([entry])
    expect(f.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET /api/v1/artifacts/art1/state/votes%2Fu1',
      'GET /api/v1/artifacts/art1/state/missing',
      'PUT /api/v1/artifacts/art1/state/votes%2Fu1',
      'PUT /api/v1/artifacts/art1/state/votes%2Fu1',
      'DELETE /api/v1/artifacts/art1/state/votes%2Fu1?if_rev=2',
      'DELETE /api/v1/artifacts/art1/state/votes%2Fu1',
      'GET /api/v1/artifacts/art1/state?prefix=votes%2F%C3%A4',
    ])
    expect(f.calls[2].body).toEqual({ value: 'pizza' })
    expect(f.calls[3].body).toEqual({ value: 'pizza', if_rev: 0 })
    expect(f.calls[2].headers['content-type']).toBe('application/json')
  })

  it('409 rev_conflict → AdapterError 带 current（转换过的），宿主再换成 conflict', async () => {
    const f = fake(() => json({ error: { code: 'rev_conflict', message: '版本对不上', current: serverEntry } }, 409))
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    const err = await a.stateSet('votes/u1', 'x', 1).catch((e) => e)
    expect(err).toBeInstanceOf(AdapterError)
    expect(err).toMatchObject({ code: 'rev_conflict', status: 409, current: entry, message: '版本对不上' })
    expect(toWire(err)).toEqual({ code: 'conflict', message: '版本对不上', current: entry })
    // 键已经被删了：current 是 null
    const g = fake(() => json({ error: { code: 'rev_conflict', message: 'gone', current: null } }, 409))
    const e2 = await createHttpAdapter({ artifactId: 'art1', fetch: g.fetch }).stateDelete('k', 3).catch((e) => e)
    expect(toWire(e2)).toEqual({ code: 'conflict', message: 'gone', current: null })
  })

  it('写入规则不让写：403 forbidden → not_granted，带上服务器说的是哪条规则', async () => {
    const msg = '状态 votes/u2 是别人建的，只有建它的人能改、删（声明里 state.rules 的前缀 "votes/" 是 own）'
    const f = fake(() => json({ error: { code: 'forbidden', message: msg } }, 403))
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    expect(toWire(await a.stateSet('votes/u2', 'x').catch((e) => e))).toEqual({ code: 'not_granted', message: msg })
    expect(toWire(await a.stateDelete('votes/u2').catch((e) => e))).toEqual({ code: 'not_granted', message: msg })
  })

  it('没声明 state：403 capability_not_declared → not_granted（get 也不当成 null）', async () => {
    const f = fake(() => json({ error: { code: 'capability_not_declared', message: 'no' } }, 403))
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    expect(toWire(await a.stateGet('k').catch((e) => e)).code).toBe('not_granted')
    // 不是 JSON 的错误页
    const g = fake(() => new Response('<html>bad gateway</html>', { status: 502 }))
    const e = await createHttpAdapter({ artifactId: 'art1', fetch: g.fetch }).stateList('').catch((x) => x)
    expect(toWire(e)).toEqual({ code: 'failed', message: 'HTTP 502' })
    const h = createHttpAdapter({ artifactId: 'art1', fetch: (async () => { throw new TypeError('offline') }) as typeof fetch })
    expect(toWire(await h.me().catch((x) => x))).toMatchObject({ code: 'failed', message: 'network error: offline' })
  })

  it('评论：列出（全部）、新建（锚点放进 anchor.data）、回复（再取整串）、解决', async () => {
    const f = fake((c) => {
      if (c.method === 'GET') return json({ threads: [threadView] })
      if (c.url.endsWith('/threads/t1/comments')) return json(threadView.comments[2], 201)
      return json(threadView, c.method === 'POST' ? 201 : 200)
    })
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    const thread = {
      id: 't1',
      anchor: { row: 3 },
      resolved: false,
      comments: [
        { id: 'c1', author: { id: 'u1', name: 'Alice', kind: 'user', avatar: null, role: null }, body: 'hi', created_at: 1 },
        { id: 'c3', author: { id: 'a1', name: 'Claude', kind: 'agent', avatar: null, role: null }, body: 'done', created_at: 4 },
      ],
    }
    await expect(a.commentsList!()).resolves.toEqual([thread])
    await expect(a.commentCreate!('hi', { row: 3 })).resolves.toEqual(thread)
    await a.commentCreate!('whole page')
    await expect(a.commentReply!('t1', 'done')).resolves.toEqual(thread)
    await expect(a.commentResolve!('t1', true)).resolves.toEqual(thread)
    await expect(a.commentReply!('t9', 'x')).rejects.toMatchObject({ code: 'not_found' })
    expect(f.calls.map((c) => `${c.method} ${c.url}`).slice(0, 7)).toEqual([
      'GET /api/v1/pages/art1/comments?resolved=all',
      'POST /api/v1/pages/art1/comments',
      'POST /api/v1/pages/art1/comments',
      'POST /api/v1/threads/t1/comments',
      'GET /api/v1/pages/art1/comments?resolved=all',
      'PATCH /api/v1/threads/t1',
      'POST /api/v1/threads/t9/comments',
    ])
    expect(f.calls[1].body).toEqual({ body: 'hi', anchor: { data: { row: 3 } } })
    expect(f.calls[2].body).toEqual({ body: 'whole page' })
    expect(f.calls[5].body).toEqual({ resolved: true })
    // 没有锚点的评论串
    const g = fake(() => json({ threads: [{ ...threadView, anchor: null, resolved_at: 7 }] }))
    expect((await createHttpAdapter({ artifactId: 'art1', fetch: g.fetch }).commentsList!())[0]).toMatchObject({ anchor: null, resolved: true })
  })

  it('上传：请求体是文件本身，Content-Type 是它的类型', async () => {
    const f = fake(() => json({ id: 'f1', name: 'a b.png', size: 3, mime: 'image/png', url: '__oaa/files/f1/a%20b.png' }, 201))
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    const blob = new Blob(['png'], { type: 'image/png' })
    await expect(a.upload!(blob, 'a b.png')).resolves.toEqual({ id: 'f1', name: 'a b.png', size: 3, mime: 'image/png', url: '__oaa/files/f1/a%20b.png' })
    expect(f.calls[0]).toMatchObject({ method: 'POST', url: '/api/v1/artifacts/art1/assets?name=a%20b.png', credentials: 'include', body: blob })
    expect(f.calls[0].headers['content-type']).toBe('image/png')
    await a.upload!(new Blob(['x']))
    expect(f.calls[1].url).toBe('/api/v1/artifacts/art1/assets?name=file')
    expect(f.calls[1].headers['content-type']).toBe('application/octet-stream')
  })
})

describe('createShareAdapter', () => {
  it('只读、匿名；状态走 /s/{token}/_/state', async () => {
    const f = fake(() => json({ entries: [serverEntry, { ...serverEntry, key: 'votes/u10' }] }))
    const a = createShareAdapter({ shareToken: 'tok/1', baseUrl: 'https://docs.example', fetch: f.fetch })
    expect(a.readonly).toBe(true)
    await expect(a.me()).resolves.toEqual({ id: 'anonymous', name: 'Anonymous', kind: 'anonymous', avatar: null, role: null })
    await expect(a.members()).resolves.toEqual([])
    await expect(a.stateList('votes/')).resolves.toHaveLength(2)
    await expect(a.stateGet('votes/u1')).resolves.toEqual(entry)
    await expect(a.stateSet('k', 1)).rejects.toMatchObject({ code: 'read_only' })
    await expect(a.stateDelete('k')).rejects.toMatchObject({ code: 'read_only' })
    expect(a.commentsList).toBeUndefined()
    expect(a.upload).toBeUndefined()
    expect(f.calls.map((c) => c.url)).toEqual([
      'https://docs.example/s/tok%2F1/_/state?prefix=votes%2F',
      'https://docs.example/s/tok%2F1/_/state?prefix=votes%2Fu1',
    ])
  })
})

describe('stateChangeFromEvent', () => {
  it('SSE artifact.state → pushState 的参数：有值（带建的人）、删了、值太大没带', () => {
    const by = { id: 'a1', name: 'Claude', kind: 'agent', avatar: null, role: null }
    expect(
      stateChangeFromEvent({ page_id: 'art1', key: 'k', rev: 3, value: { n: 1 }, created_by: author, by: { id: 'a1', name: 'Claude', kind: 'agent' } }),
    ).toEqual({
      key: 'k',
      entry: { key: 'k', value: { n: 1 }, rev: 3, created_by: alicePerson, updated_at: expect.any(Number), updated_by: by },
      by,
    })
    // 旧服务器的事件没有 created_by：null
    expect(stateChangeFromEvent({ page_id: 'art1', key: 'k', rev: 3, value: 1, by: null }).entry).toMatchObject({ created_by: null })
    expect(stateChangeFromEvent({ page_id: 'art1', key: 'k', rev: 4, deleted: true, by: null })).toEqual({ key: 'k', entry: null, by: null })
    expect(stateChangeFromEvent({ page_id: 'art1', key: 'k', rev: 5, by: null })).toEqual({ key: 'k', by: null })
    // null 也是值
    expect(stateChangeFromEvent({ page_id: 'art1', key: 'k', rev: 6, value: null, by: null }).entry).toMatchObject({ value: null, rev: 6 })
  })
})

describe('错误码', () => {
  it('OaaError 的码原样；服务器的码、HTTP 状态换过去；其他 failed', () => {
    expect(oaaCode('conflict')).toBe('conflict')
    expect(oaaCode('rev_conflict')).toBe('conflict')
    expect(oaaCode('version_conflict')).toBe('conflict')
    expect(oaaCode('too_many_requests')).toBe('rate_limited')
    expect(oaaCode('bad_request')).toBe('invalid')
    expect(oaaCode('forbidden_origin')).toBe('not_granted')
    expect(oaaCode('toString')).toBe('failed')
    expect(oaaCode(undefined, 413)).toBe('too_large')
    expect(oaaCode('weird', 404)).toBe('not_found')
    expect(oaaCode(undefined, 500)).toBe('failed')
    expect(toWire('plain')).toEqual({ code: 'failed', message: 'plain' })
    expect(toWire(null)).toEqual({ code: 'failed', message: 'failed' })
    expect(toWire({ code: 'conflict', current: undefined })).toEqual({ code: 'conflict', message: 'failed' })
  })
})

describe('sanitizeFilename', () => {
  it.each([
    ['report.csv', 'report.csv'],
    ['../../etc/passwd', 'passwd'],
    ['C:\\Users\\x\\evil.exe', 'evil.exe'],
    ['a<b>c:d"e|f?g*h.txt', 'a_b_c_d_e_f_g_h.txt'],
    ['.hidden', 'hidden'],
    ['name. . ', 'name'],
    ['line\nbreak\u0000.txt', 'line_break_.txt'],
    ['invoice\u202Etxt.exe', 'invoice_txt.exe'],
    ['CON', '_CON'],
    ['lpt1.txt', '_lpt1.txt'],
    ['', 'download'],
    ['...', 'download'],
    [undefined, 'download'],
    ['数据 导出.xlsx', '数据 导出.xlsx'],
  ])('%j → %j', (input, want) => expect(sanitizeFilename(input)).toBe(want))

  it('太长的截到 200 个字符，保留扩展名', () => {
    const s = sanitizeFilename('é'.repeat(300) + '.json')
    expect(Array.from(s)).toHaveLength(200)
    expect(s.endsWith('.json')).toBe(true)
  })
})
