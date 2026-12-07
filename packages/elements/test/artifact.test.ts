// <oaa-artifact>（jsdom）：拿作品、看的人、票据 → iframe；oaa-ready / oaa-version / oaa-error；follow="live"；resync 后没权限；
// 固定高度；token 续上。服务器用假的 fetch（SSE 用一个能往里写的流）。和页面的握手、resize 在 artifact-runtime 的测试里。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../src/index.ts'
import { OaaArtifactElement } from '../src/index.ts'
import type { OaaDownloadDetail, OaaErrorDetail, OaaReadyDetail, OaaVersionDetail } from '../src/types.ts'
import type { HttpAdapterOptions } from '@open-agent-artifacts/artifact-runtime/host'

// 记下元素建适配器时给的选项（测试里替服务器调 onRoomClosed：jsdom 里页面不跑，room 连不起来）
const adapterOpts = vi.hoisted(() => [] as HttpAdapterOptions[])
vi.mock('@open-agent-artifacts/artifact-runtime/host', async (importOriginal) => {
  const m = await importOriginal<typeof import('@open-agent-artifacts/artifact-runtime/host')>()
  return {
    ...m,
    createHttpAdapter: (o: HttpAdapterOptions) => {
      adapterOpts.push(o)
      return m.createHttpAdapter(o)
    },
  }
})

interface Call {
  url: URL
  method: string
  auth: string | null
  credentials?: RequestCredentials
  signal?: AbortSignal | null
}
let calls: Call[] = []
let route: (u: URL, c: Call) => Response | undefined
let live = 1
let sse: ReadableStreamDefaultController<Uint8Array> | null = null
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
const artifact = () => ({
  id: 'a1',
  title: '午饭投票',
  workspace_id: 'w1',
  live_version: live,
  kind: 'artifact',
  capabilities: { state: {}, user: {} },
  features: { sample: false },
  agent: null,
  type: null,
})
const defaultRoute = (u: URL): Response => {
  const p = u.pathname
  if (p === '/api/v1/me') return json({ user: { id: 'u1', name: '王小明', kind: 'user' }, workspaces: [{ id: 'w1', name: 'W', role: 'editor' }] })
  if (p === '/api/v1/artifacts/a1') return json(artifact())
  if (p === '/api/v1/artifacts/a1/ticket') {
    const v = Number(u.searchParams.get('version') || live)
    return json({ url: `https://content.test/c/tk${v}/index.html`, channel: 'ch' + v, version: v, expires_at: 9e9 })
  }
  if (p === '/api/v1/workspaces/w1/events')
    return new Response(new ReadableStream<Uint8Array>({ start: (c) => void (sse = c) }), { headers: { 'content-type': 'text/event-stream' } })
  return json({ error: { code: 'not_found', message: '不存在' } }, 404)
}
const push = (name: string, data: unknown) => sse!.enqueue(new TextEncoder().encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`))

beforeEach(() => {
  calls = []
  live = 1
  sse = null
  route = () => undefined
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const u = new URL(String(input), 'http://host.test')
    const c: Call = { url: u, method: init.method ?? 'GET', auth: new Headers(init.headers).get('authorization'), credentials: init.credentials, signal: init.signal }
    calls.push(c)
    return route(u, c) ?? defaultRoute(u)
  })
})
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const once = <T = unknown>(el: EventTarget, name: string, ms = 5000) =>
  new Promise<CustomEvent<T>>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('等不到 ' + name)), ms)
    el.addEventListener(name, (e) => (clearTimeout(t), resolve(e as CustomEvent<T>)), { once: true })
  })
const until = async (f: () => boolean, ms = 5000) => {
  const t0 = Date.now()
  while (!f()) {
    if (Date.now() - t0 > ms) throw new Error('等超时了')
    await new Promise((r) => setTimeout(r, 10))
  }
}
const frames = (el: HTMLElement) => [...el.shadowRoot!.querySelectorAll('iframe')]
const make = (attrs: Record<string, string> = {}) => {
  const el = document.createElement('oaa-artifact')
  el.setAttribute('artifact', 'a1')
  el.setAttribute('server', 'https://docs.test/')
  el.setAttribute('token', 'tok')
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  return el
}
/** 等 iframe 出来，替它发 load（jsdom 不去加载跨域的地址） */
const loaded = async (el: HTMLElement, n = 1) => {
  await until(() => frames(el).length === 1 && frames(el)[0].dataset.version === String(n))
  const f = frames(el)[0]
  f.dispatchEvent(new Event('load'))
  return f
}

describe('<oaa-artifact>', () => {
  it('注册了；属性和 JS 属性对得上（server 也认 base-url，height 默认 auto）', () => {
    expect(customElements.get('oaa-artifact')).toBe(OaaArtifactElement)
    const el = document.createElement('oaa-artifact')
    expect(el.height).toBe('auto')
    expect(el.version).toBeNull()
    el.setAttribute('base-url', 'https://a.test/')
    expect(el.baseUrl).toBe('https://a.test')
    el.server = 'https://b.test'
    expect(el.baseUrl).toBe('https://b.test')
    el.version = 3
    expect(el.getAttribute('version')).toBe('3')
    el.height = '480'
    expect((el as unknown as OaaArtifactElement).fixedHeight).toBe('480px')
  })

  it('拿作品、看的人、票据（带 token、不带 cookie），建 sandbox iframe；加载完发 oaa-ready', async () => {
    const el = make()
    const ready = once<OaaReadyDetail>(el, 'oaa-ready')
    document.body.append(el)
    const f = await loaded(el)
    expect((await ready).detail).toEqual({ artifact: 'a1', version: 1, title: '午饭投票' })
    expect(f.getAttribute('sandbox')).toBe('allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox')
    expect(f.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(f.src).toBe('https://content.test/c/tk1/index.html')
    expect(f.title).toBe('午饭投票')
    expect(f.style.height).toBe('160px')
    const api = calls.filter((c) => c.url.pathname !== '/api/v1/workspaces/w1/events')
    expect(api.map((c) => c.url.origin + c.url.pathname).sort()).toEqual(
      ['https://docs.test/api/v1/artifacts/a1', 'https://docs.test/api/v1/artifacts/a1/ticket', 'https://docs.test/api/v1/me'].sort(),
    )
    expect(calls.every((c) => c.auth === 'Bearer tok' && c.credentials === 'omit')).toBe(true)
    // 工作区 SSE 连上了
    await until(() => sse !== null)
  })

  it('给了 version：票据要那一版；follow="live" 也不换', async () => {
    live = 3
    const el = make({ version: '2', follow: 'live' })
    document.body.append(el)
    await loaded(el, 2)
    expect(calls.find((c) => c.url.pathname.endsWith('/ticket'))!.url.searchParams.get('version')).toBe('2')
    await until(() => sse !== null)
    const v = once<OaaVersionDetail>(el, 'oaa-version')
    push('artifact.version', { page_id: 'a1', seq: 4, author: { id: 'u2', name: '李雷', kind: 'user' } })
    expect((await v).detail).toEqual({ artifact: 'a1', version: 4, by: { id: 'u2', name: '李雷', kind: 'user' }, followed: false })
    await new Promise((r) => setTimeout(r, 30))
    expect(calls.filter((c) => c.url.pathname.endsWith('/ticket')).length).toBe(1)
  })

  it('follow="live"：来了新版本换一张票据、一个新的 iframe；别的作品的事件不管', async () => {
    const el = make({ follow: 'live' })
    document.body.append(el)
    const first = await loaded(el, 1)
    first.style.height = '300px'
    await until(() => sse !== null)
    push('artifact.version', { page_id: 'other', seq: 9 })
    live = 2
    const v = once<OaaVersionDetail>(el, 'oaa-version')
    push('artifact.version', { page_id: 'a1', seq: 2, author: null })
    expect((await v).detail.followed).toBe(true)
    const second = await loaded(el, 2)
    expect(second).not.toBe(first)
    expect(first.isConnected).toBe(false)
    expect(second.src).toBe('https://content.test/c/tk2/index.html')
  })

  it('没有 follow：新版本只发 oaa-version，不换 iframe', async () => {
    const el = make()
    document.body.append(el)
    const f = await loaded(el)
    await until(() => sse !== null)
    const v = once<OaaVersionDetail>(el, 'oaa-version')
    push('artifact.version', { page_id: 'a1', seq: 2 })
    expect((await v).detail.followed).toBe(false)
    expect(frames(el)).toEqual([f])
  })

  it('没权限（404）：oaa-error { code, message, status }，界面上写一行（按 lang），没有 iframe', async () => {
    route = (u) => (u.pathname === '/api/v1/artifacts/a1' ? json({ error: { code: 'not_found', message: '不存在' } }, 404) : undefined)
    const el = make({ lang: 'en' })
    const err = once<OaaErrorDetail>(el, 'oaa-error')
    document.body.append(el)
    const d = (await err).detail
    expect([d.code, d.status, d.message]).toEqual(['not_found', 404, '不存在'])
    expect(frames(el)).toEqual([])
    const box = el.shadowRoot!.querySelector('.oad-el-error') as HTMLElement
    expect(box.hidden).toBe(false)
    expect(box.textContent).toBe("This artifact doesn't exist, or you don't have access")
    // 换语言：那一行跟着换
    el.setAttribute('lang', 'zh')
    expect(box.textContent).toBe('作品不存在，或者你没有权限')
  })

  it('resync 以后看不到了：拆掉 iframe，发 oaa-error', async () => {
    const el = make({ lang: 'zh' })
    document.body.append(el)
    await loaded(el)
    await until(() => sse !== null)
    route = (u) => (u.pathname === '/api/v1/artifacts/a1' ? json({ error: { code: 'not_found', message: '不存在' } }, 404) : undefined)
    const err = once<OaaErrorDetail>(el, 'oaa-error')
    push('resync', {})
    expect((await err).detail.code).toBe('not_found')
    expect(frames(el)).toEqual([])
    expect(el.shadowRoot!.querySelector('.oad-el-error')!.textContent).toBe('作品不存在，或者你没有权限')
  })

  it('room 被服务器用 4404 关掉（权限收回）：拆掉 iframe，发 oaa-error not_found；随后的 resync 不再报一次', async () => {
    adapterOpts.length = 0
    const el = make({ lang: 'zh' })
    document.body.append(el)
    await loaded(el)
    await until(() => sse !== null)
    expect(adapterOpts).toHaveLength(1)
    const errors: OaaErrorDetail[] = []
    el.addEventListener('oaa-error', (e) => errors.push((e as CustomEvent<OaaErrorDetail>).detail))
    adapterOpts[0].onRoomClosed!({ code: 'not_found', closeCode: 4404, reason: 'not_found' })
    expect(errors.map((d) => [d.code, d.status])).toEqual([['not_found', 404]])
    expect(frames(el)).toEqual([])
    expect(el.shadowRoot!.querySelector('.oad-el-error')!.textContent).toBe('作品不存在，或者你没有权限')
    // 已经拆掉了：resync、旧适配器晚到的回调都不再报
    route = (u) => (u.pathname === '/api/v1/artifacts/a1' ? json({ error: { code: 'not_found', message: '不存在' } }, 404) : undefined)
    adapterOpts[0].onRoomClosed!({ code: 'not_found', closeCode: 4404, reason: 'not_found' })
    await new Promise((r) => setTimeout(r, 50))
    expect(errors).toHaveLength(1)
  })

  it('token 被拒（401）：调 getToken 换一个，用新的重发', async () => {
    let n = 0
    route = (u, c) => (c.auth === 'Bearer tok' && u.pathname.startsWith('/api/v1/artifacts') ? json({ error: { code: 'unauthorized', message: '' } }, 401) : undefined)
    const el = make()
    el.getToken = async () => 'fresh' + ++n
    document.body.append(el)
    await loaded(el)
    expect(n).toBe(1)
    expect(el.token).toBe('fresh1')
    expect(calls.filter((c) => c.url.pathname.endsWith('/ticket')).map((c) => c.auth)).toEqual(['Bearer tok', 'Bearer fresh1'])
  })

  it('固定高度：盒子按它的高度，iframe 不跟页面；改成别的像素不用重连', async () => {
    const el = make({ height: '480' })
    document.body.append(el)
    const f = await loaded(el)
    const box = el.shadowRoot!.querySelector('.oaa-box') as HTMLElement
    expect(box.classList.contains('is-fixed')).toBe(true)
    expect(box.style.getPropertyValue('--oaa-height')).toBe('480px')
    expect(f.style.height).toBe('')
    el.height = '50vh'
    await new Promise((r) => setTimeout(r, 10))
    expect(box.style.getPropertyValue('--oaa-height')).toBe('50vh')
    expect(frames(el)).toEqual([f])
  })

  it('换作品：重新拿；移除时拆掉 iframe、断开 SSE', async () => {
    const el = make()
    document.body.append(el)
    await loaded(el)
    await until(() => sse !== null)
    el.setAttribute('artifact', 'a2')
    await until(() => calls.some((c) => c.url.pathname === '/api/v1/artifacts/a2'))
    el.remove()
    await new Promise((r) => setTimeout(r, 10))
    expect(frames(el)).toEqual([])
    const es = calls.filter((c) => c.url.pathname.endsWith('/events'))
    expect(es.length).toBeGreaterThan(0)
    expect(es.every((c) => c.signal?.aborted)).toBe(true)
  })

  it('oaa-download 的 detail 有文件名、类型、大小、blob', () => {
    // 宿主桥的 onDownload 在 artifact-runtime 的测试里；这里只看类型对得上
    const d: OaaDownloadDetail = { artifact: 'a1', filename: 'x.csv', mime: 'text/csv', size: 1, blob: new Blob(['x']) }
    expect(d.size).toBe(1)
  })
})
