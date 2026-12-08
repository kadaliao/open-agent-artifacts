// createHttpAdapter 的 content 部分（docs/m3-contract.md §3）：用现有的读文件、文件清单、发新版本接口。假 fetch。
import { describe, expect, it } from 'vitest'
import { AdapterError, toWire } from '../src/host/errors.ts'
import { createHttpAdapter, createShareAdapter, versionChangeFromEvent } from '../src/host/http.ts'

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

describe('content', () => {
  it('contentRead：GET /artifacts/{id}/files/{path}?version=，每一段单独编码，原样给文本（HTML 也是）', async () => {
    const f = fake(() => new Response('{"cards":[]}', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': 'attachment' } }))
    const a = createHttpAdapter({ artifactId: 'art 1', fetch: f.fetch, baseUrl: 'https://docs.example' })
    await expect(a.contentRead!('content/board.json', 3)).resolves.toBe('{"cards":[]}')
    await a.contentRead!('content/a b/中文#?.json', 4)
    expect(f.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://docs.example/api/v1/artifacts/art%201/files/content/board.json?version=3',
      'GET https://docs.example/api/v1/artifacts/art%201/files/content/a%20b/%E4%B8%AD%E6%96%87%23%3F.json?version=4',
    ])
    expect(f.calls.every((c) => c.credentials === 'include')).toBe(true)
  })

  it('contentRead：404 → not_found，403 → not_granted', async () => {
    let res: Response
    const f = fake(() => res)
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    res = json({ error: { code: 'not_found', message: 'no such file' } }, 404)
    const e = await a.contentRead!('content/x.json', 1).catch((x) => x)
    expect(e).toBeInstanceOf(AdapterError)
    expect(toWire(e)).toEqual({ code: 'not_found', message: 'no such file' })
    res = json({ error: { code: 'forbidden', message: 'no' } }, 403)
    expect(toWire(await a.contentRead!('content/x.json', 1).catch((x) => x)).code).toBe('not_granted')
  })

  it('contentList：GET /artifacts/{id}/files?version=，只给 path、size、mime，按路径排', async () => {
    const f = fake(() =>
      json({
        version: 2,
        files: [
          { path: 'content/z.json', size: 3, mime: 'application/json', hash: 'h1' },
          { path: 'content/a.json', size: 10, mime: 'application/json', hash: 'h2' },
        ],
      }),
    )
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    await expect(a.contentList!(2)).resolves.toEqual([
      { path: 'content/a.json', size: 10, mime: 'application/json' },
      { path: 'content/z.json', size: 3, mime: 'application/json' },
    ])
    expect(f.calls[0].url).toBe('/api/v1/artifacts/art1/files?version=2')
  })

  it('contentSave：POST /artifacts/{id}/versions，mode patch、base_version、files、remove、label；回 VersionView 的 seq', async () => {
    const f = fake(() => json({ seq: 5, label: null, created_at: 1, author: { id: 'u1', name: 'Alice', kind: 'user' }, file_count: 2, size: 9 }, 201))
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    await expect(a.contentSave!([{ path: 'content/board.json', content: '{}' }], { base: 4, remove: ['content/old.json'], label: '改了' })).resolves.toEqual({ version: 5 })
    await a.contentSave!([{ path: 'index.html', content: '<p>x</p>' }], { base: 5 })
    expect(f.calls.map((c) => [c.method, c.url, c.body])).toEqual([
      ['POST', '/api/v1/artifacts/art1/versions', { base_version: 4, mode: 'patch', files: [{ path: 'content/board.json', content: '{}' }], remove: ['content/old.json'], label: '改了' }],
      ['POST', '/api/v1/artifacts/art1/versions', { base_version: 5, mode: 'patch', files: [{ path: 'index.html', content: '<p>x</p>' }] }],
    ])
  })

  it('contentSave：409 version_conflict → conflict，current 是 error.live_version；400 path_reserved_by_type / invalid_content → invalid', async () => {
    let res: Response
    const f = fake(() => res)
    const a = createHttpAdapter({ artifactId: 'art1', fetch: f.fetch })
    res = json({ error: { code: 'version_conflict', message: 'not the latest', live_version: 7 } }, 409)
    const e = await a.contentSave!([{ path: 'content/b.json', content: '{}' }], { base: 6 }).catch((x) => x)
    expect(e).toBeInstanceOf(AdapterError)
    expect(toWire(e)).toEqual({ code: 'conflict', message: 'not the latest', current: 7 })
    res = json({ error: { code: 'path_reserved_by_type', message: 'outside content/' } }, 400)
    expect(toWire(await a.contentSave!([{ path: 'index.html', content: '' }], { base: 7 }).catch((x) => x)).code).toBe('invalid')
    res = json({ error: { code: 'invalid_content', message: 'schema', errors: [] } }, 400)
    expect(toWire(await a.contentSave!([{ path: 'content/b.json', content: '1' }], { base: 7 }).catch((x) => x)).code).toBe('invalid')
  })

  it('公开链接的适配器：content 只能读（读最新版、不列文件，见 share-events.test.ts），没有 save', () => {
    const s = createShareAdapter({ shareToken: 't' })
    expect(typeof s.contentRead).toBe('function')
    expect(typeof s.contentList).toBe('function')
    expect(s.contentSave).toBeUndefined()
  })

  it('versionChangeFromEvent：SSE artifact.version → pushVersion 的参数（人不带邮箱）', () => {
    expect(versionChangeFromEvent({ page_id: 'art1', seq: 4, author: { id: 'a1', name: 'Claude', kind: 'agent', email: 'x@y' } })).toEqual({
      version: 4,
      by: { id: 'a1', name: 'Claude', kind: 'agent', avatar: null, role: null },
    })
    expect(versionChangeFromEvent({ page_id: 'art1', seq: 2 })).toEqual({ version: 2, by: null })
  })
})
