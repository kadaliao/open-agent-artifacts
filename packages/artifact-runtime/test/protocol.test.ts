// 运行时 ↔ 宿主的协议：模拟的父窗口和 iframe（test/fakes.ts），端口是真的 MessageChannel。
import { resolveObjectURL } from 'node:buffer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createArtifactHost, type ArtifactHost, type ArtifactHostOptions, type HostAdapter } from '../src/host/host.ts'
import type { Oaa, OaaError, StateChange, StateCap, Thread } from '../src/oaa.d.ts'
import { alice, frames, memoryAdapter, tick } from './fakes.ts'

const artifact = { id: 'art1', title: 'Votes', version: 3, live: true }
const ALL = ['user', 'state', 'comments', 'assets', 'downloads']

let hosts: ArtifactHost[] = []
afterEach(() => {
  for (const h of hosts) h.dispose()
  hosts = []
  vi.useRealTimers()
})

function setup(o: { caps?: string[]; adapter?: HostAdapter; readonly?: boolean; onPageError?: ArtifactHostOptions['onPageError'] } = {}) {
  const f = frames()
  const mem = memoryAdapter({ readonly: o.readonly })
  const adapter = o.adapter ?? mem.adapter
  const connects: unknown[] = []
  const send = f.child.postMessage
  f.child.postMessage = (d, origin, t) => {
    if ((d as { oaa?: string })?.oaa === 'connect') connects.push(d)
    send(d, origin, t)
  }
  const make = () => {
    const h = createArtifactHost({
      iframe: f.iframe,
      channel: 'chan-1',
      info: { artifact, theme: 'light', capabilities: o.caps ?? ALL, viewer: alice },
      adapter,
      onPageError: o.onPageError,
    })
    hosts.push(h)
    return h
  }
  return { ...f, mem, adapter, connects, make, host: make() }
}

async function until(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}

const code = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    return { code: (e as OaaError).code, current: (e as OaaError).current, name: (e as Error).name }
  }
  throw new Error('should have rejected')
}

/** 不用运行时，自己握手拿端口（模拟不守规矩的页面）。 */
async function rawPort(s: ReturnType<typeof setup>) {
  const got = new Promise<MessagePort>((resolve) =>
    s.child.addEventListener('message', (e) => resolve((e as MessageEvent).ports[0]), { once: true }),
  )
  s.parent.postMessage({ oaa: 'hello', v: 1, channel: 'chan-1', nonce: 'raw' }, '*')
  const port = await got
  let n = 0
  const call = (method: string, params?: unknown) =>
    new Promise<{ result?: unknown; error?: { code: string } }>((resolve) => {
      const id = ++n
      const on = (e: MessageEvent) => {
        if (e.data.id === id) {
          port.removeEventListener('message', on as EventListener)
          resolve(e.data)
        }
      }
      port.addEventListener('message', on as EventListener)
      port.start()
      port.postMessage({ id, method, params })
    })
  return { port, call }
}

describe('握手', () => {
  it('连上后 ready 给作品和主题，data-theme 跟宿主', async () => {
    const s = setup()
    const oaa = s.runtime({ dark: { matches: true } })
    expect(s.theme['data-theme']).toBe('dark') // 连上之前跟系统
    await expect(oaa.ready).resolves.toEqual({ artifact, theme: 'light', lang: 'en' }) // 宿主没给 lang、测试里没有 navigator.language：en
    expect(s.theme['data-theme']).toBe('light')
    expect(oaa.version).toBe('1')
    expect(s.connects).toHaveLength(1)
  })

  it('只认 iframe.contentWindow 发来、频道对得上的 hello', async () => {
    const s = setup()
    s.stranger({ oaa: 'hello', v: 1, channel: 'chan-1', nonce: 'x' })
    s.parent.postMessage({ oaa: 'hello', v: 1, channel: 'wrong', nonce: 'y' }, '*')
    s.parent.postMessage({ oaa: 'hello', v: 2, channel: 'chan-1', nonce: 'z' }, '*')
    s.parent.postMessage('hello', '*')
    await tick()
    expect(s.connects).toHaveLength(0)
  })

  it('频道不对：重试 20 次后 ready reject unavailable，use() 给 null', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const s = setup()
    let hellos = 0
    s.hostWin.addEventListener('message', (e) => (e as MessageEvent).data?.oaa === 'hello' && hellos++)
    const oaa = s.runtime({ channel: 'other' })
    let settled = false
    oaa.ready.catch(() => (settled = true))
    await vi.advanceTimersByTimeAsync(4900)
    expect(settled).toBe(false)
    expect(hellos).toBe(20)
    await vi.advanceTimersByTimeAsync(200)
    expect(settled).toBe(true)
    expect(await code(oaa.ready)).toMatchObject({ code: 'unavailable', name: 'OaaError' })
    expect(hellos).toBe(20)
    await expect(oaa.use('state')).resolves.toBeNull()
    expect(s.connects).toHaveLength(0)
  })

  it('宿主晚到：重发的 hello 接上；重发不会建第二个连接', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const s = setup()
    s.host.dispose()
    const oaa = s.runtime()
    await vi.advanceTimersByTimeAsync(600)
    s.make()
    await vi.advanceTimersByTimeAsync(300)
    vi.useRealTimers()
    await expect(oaa.ready).resolves.toMatchObject({ artifact })
    // connect 在路上时又重发了一次 hello：宿主不理
    s.parent.postMessage({ oaa: 'hello', v: 1, channel: 'chan-1', nonce: (s.connects[0] as { nonce: string }).nonce }, '*')
    await tick()
    expect(s.connects).toHaveLength(1)
  })

  it('不在 iframe 里、没有频道：马上 unavailable', async () => {
    const s = setup()
    expect(await code(s.runtime({ parent: null }).ready)).toMatchObject({ code: 'unavailable' })
    expect(await code(s.runtime({ channel: null }).ready)).toMatchObject({ code: 'unavailable' })
  })

  it('use：没声明、不认识的给 null；同一个能力每次给同一个对象', async () => {
    const s = setup({ caps: ['state', 'db'] })
    const oaa = s.runtime()
    expect(await oaa.use('state')).not.toBeNull()
    expect(await oaa.use('state')).toBe(await oaa.use('state'))
    expect(await oaa.use('user')).toBeNull()
    expect(await oaa.use('db')).toBeNull()
    expect(await oaa.use('constructor')).toBeNull()
  })

  it('适配器不支持的能力（没有评论、上传）即使声明了也给 null', async () => {
    const mem = memoryAdapter({ comments: false, upload: false })
    const s = setup({ adapter: mem.adapter })
    const oaa = s.runtime()
    expect(await oaa.use('comments')).toBeNull()
    expect(await oaa.use('assets')).toBeNull()
    expect(await oaa.use('downloads')).not.toBeNull()
  })
})

describe('能力', () => {
  async function ready(o: Parameters<typeof setup>[0] = {}) {
    const s = setup(o)
    const oaa = s.runtime()
    await oaa.ready
    return { s, oaa }
  }

  it('user.me / members', async () => {
    const { oaa } = await ready()
    const user = (await oaa.use('user'))!
    await expect(user.me()).resolves.toEqual(alice)
    await expect(user.members()).resolves.toHaveLength(2)
  })

  it('state.get / set / delete / list', async () => {
    const { s, oaa } = await ready()
    const state = (await oaa.use('state'))!
    expect(state.readonly).toBe(false)
    await expect(state.get('votes/a')).resolves.toBeNull()
    const e = await state.set('votes/a', { pick: 'pizza' })
    expect(e).toMatchObject({ key: 'votes/a', value: { pick: 'pizza' }, rev: 1, created_by: alice, updated_by: alice })
    await state.set('votes/b', 2)
    await state.set('other', 3)
    expect((await state.list('votes/')).map((x) => x.key)).toEqual(['votes/a', 'votes/b'])
    expect(await state.list()).toHaveLength(3)
    await expect(state.delete('votes/a')).resolves.toBeUndefined()
    expect(s.mem.data.has('votes/a')).toBe(false)
  })

  it('ifRev 对不上 → conflict，带上 current', async () => {
    const { oaa } = await ready()
    const state = (await oaa.use('state'))!
    await state.set('k', 1)
    await state.set('k', 2)
    const err = await code(state.set('k', 3, { ifRev: 1 }))
    expect(err.code).toBe('conflict')
    expect(err.current).toMatchObject({ key: 'k', value: 2, rev: 2 })
    expect(await code(state.set('new', 1, { ifRev: 3 }))).toMatchObject({ code: 'conflict', current: null })
    await expect(state.set('new', 1, { ifRev: 0 })).resolves.toMatchObject({ rev: 1 })
    expect(await code(state.delete('k', { ifRev: 1 }))).toMatchObject({ code: 'conflict' })
  })

  it('参数不对 → invalid；适配器的其他错误按码换', async () => {
    const bad: HostAdapter = {
      ...memoryAdapter().adapter,
      stateGet: async () => {
        throw Object.assign(new Error('slow down'), { status: 429 })
      },
      stateList: async () => {
        throw new Error('boom')
      },
      members: async () => {
        throw { code: 'too_large', message: 'too big' }
      },
    }
    const { oaa } = await ready({ adapter: bad })
    const state = (await oaa.use('state'))!
    expect(await code(state.set('', 1))).toMatchObject({ code: 'invalid' })
    expect(await code(state.set('a\nb', 1))).toMatchObject({ code: 'invalid' })
    expect(await code(state.set('k', undefined))).toMatchObject({ code: 'invalid' })
    expect(await code(state.set('k', () => 1))).toMatchObject({ code: 'invalid' }) // 克隆不了
    expect(await code(state.set('k', 10n))).toMatchObject({ code: 'invalid' }) // 克隆得了，但不是 JSON
    expect(await code(state.get('k'))).toMatchObject({ code: 'rate_limited' })
    expect(await code(state.list())).toMatchObject({ code: 'failed' })
    expect(await code((await oaa.use('user'))!.members())).toMatchObject({ code: 'too_large' })
  })

  it('没声明的能力：宿主回 not_granted（页面绕过 use() 直接发也一样）', async () => {
    const s = setup({ caps: ['state'] })
    const { call } = await rawPort(s)
    expect((await call('comments.list')).error).toMatchObject({ code: 'not_granted' })
    expect((await call('user.me')).error).toMatchObject({ code: 'not_granted' })
    expect((await call('nope.x')).error).toMatchObject({ code: 'invalid' })
    expect((await call('state.list', { prefix: '' })).result).toEqual([])
  })

  it('只读适配器：写一律 read_only，读照常', async () => {
    const { s, oaa } = await ready({ readonly: true })
    s.mem.data.set('k', { key: 'k', value: 1, rev: 1, created_by: null, updated_at: 0, updated_by: null })
    const state = (await oaa.use('state'))!
    expect(state.readonly).toBe(true)
    await expect(state.get('k')).resolves.toMatchObject({ value: 1 })
    expect(await code(state.set('k', 2))).toMatchObject({ code: 'read_only' })
    expect(await code(state.delete('k'))).toMatchObject({ code: 'read_only' })
    expect(await code((await oaa.use('comments'))!.create({ body: 'hi' }))).toMatchObject({ code: 'read_only' })
    expect(await code((await oaa.use('assets'))!.upload(new Blob(['x'])))).toMatchObject({ code: 'read_only' })
    expect(s.mem.calls.filter((c) => c.startsWith('set'))).toEqual([])
  })

  it('assets.upload：地址补成绝对的，path 留相对的', async () => {
    const { s, oaa } = await ready()
    const a = await (await oaa.use('assets'))!.upload(new Blob(['png'], { type: 'image/png' }), { name: 'a.png' })
    expect(a).toEqual({ id: 'f1', name: 'a.png', size: 3, mime: 'image/png', path: '__oaa/files/f1/a.png', url: 'https://content.example/c/T/__oaa/files/f1/a.png' })
    expect(s.mem.calls).toContain('upload a.png')
    // File 的名字
    await (await oaa.use('assets'))!.upload(new File(['x'], 'photo.jpg', { type: 'image/jpeg' }))
    expect(s.mem.calls).toContain('upload photo.jpg')
  })

  it('downloads.save：在宿主里用 object URL 下载，文件名清洗过；能渲染的类型改成 octet-stream', async () => {
    const { s, oaa } = await ready()
    const dl = (await oaa.use('downloads'))!
    await dl.save('a,b\n1,2\n', '../../etc/report.csv', 'text/csv')
    const [a] = s.anchors
    expect(a).toMatchObject({ download: 'report.csv', clicked: true })
    expect(a.href).toMatch(/^blob:/)
    const blob = resolveObjectURL(a.href)!
    expect(blob.type).toBe('text/csv')
    expect(await blob.text()).toBe('a,b\n1,2\n')
    await dl.save(new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'x.html')
    expect(resolveObjectURL(s.anchors[1].href)!.type).toBe('application/octet-stream')
    expect(s.anchors[1].download).toBe('x.html')
    await dl.save('plain', '')
    expect(s.anchors[2].download).toBe('download')
    expect(resolveObjectURL(s.anchors[2].href)!.type).toBe('text/plain;charset=utf-8')
    expect(await code(dl.save(42 as unknown as string, 'x'))).toMatchObject({ code: 'invalid' })
  })

  it('comments：建、回、解决；订阅马上给一次，之后每次变化（和 pushComments）都给', async () => {
    const { s, oaa } = await ready()
    const comments = (await oaa.use('comments'))!
    const seen: Thread[][] = []
    const stop = comments.subscribe((t) => seen.push(t))
    await tick()
    expect(seen).toEqual([[]])
    const t = await comments.create({ body: 'Row 3 looks wrong', anchor: { row: 3 } })
    expect(t).toMatchObject({ anchor: { row: 3 }, resolved: false, comments: [{ body: 'Row 3 looks wrong', author: alice }] })
    await tick()
    expect(seen.at(-1)).toHaveLength(1)
    expect((await comments.reply(t.id, 'fixed')).comments).toHaveLength(2)
    expect((await comments.resolve(t.id)).resolved).toBe(true)
    expect((await comments.resolve(t.id, false)).resolved).toBe(false)
    await tick()
    expect(seen.at(-1)![0].comments).toHaveLength(2)
    // 别人（网页 SSE）改了
    s.mem.threads[0].comments.push({ id: 'cx', author: alice, body: 'from the app', created_at: 9 })
    const before = seen.length
    s.host.pushComments()
    await tick()
    expect(seen.length).toBe(before + 1)
    expect(seen.at(-1)![0].comments.at(-1)!.body).toBe('from the app')
    expect(await comments.list()).toHaveLength(1)
    stop()
    await tick()
    const calls = s.mem.calls.length
    s.host.pushComments()
    await tick()
    expect(s.mem.calls.length).toBe(calls) // 没人订阅就不再去取
    expect(await code(comments.reply('nope', 'x'))).toMatchObject({ code: 'not_found' })
    expect(await code(comments.create({ body: '' }))).toMatchObject({ code: 'invalid' })
  })
})

describe('状态订阅', () => {
  async function sub() {
    const s = setup()
    const oaa = s.runtime()
    await oaa.ready
    const state = (await oaa.use('state'))! as StateCap
    const votes: StateChange[] = []
    const other: StateChange[] = []
    const all: StateChange[] = []
    const stops = [state.subscribe('votes/', (c) => votes.push(c)), state.subscribe('other/', (c) => other.push(c)), state.subscribe('', (c) => all.push(c))]
    await tick()
    return { s, oaa, state, votes, other, all, stops }
  }
  const entry = (key: string, value: unknown, rev: number) => ({ key, value, rev, created_by: alice, updated_at: 1, updated_by: alice })

  it('按前缀分发 pushState', async () => {
    const { s, votes, other, all } = await sub()
    s.host.pushState({ key: 'votes/bob', entry: entry('votes/bob', 'tacos', 1), by: alice })
    await tick()
    expect(votes).toEqual([{ key: 'votes/bob', entry: entry('votes/bob', 'tacos', 1), by: alice }])
    expect(other).toEqual([])
    expect(all).toHaveLength(1)
    s.host.pushState({ key: 'votes/bob', entry: null, by: null })
    await tick()
    expect(votes.at(-1)).toEqual({ key: 'votes/bob', entry: null, by: null })
  })

  it('没带值时宿主自己 stateGet', async () => {
    const { s, votes } = await sub()
    s.mem.data.set('votes/big', entry('votes/big', 'x'.repeat(10_000), 4))
    s.host.pushState({ key: 'votes/big', by: alice })
    await tick()
    expect(votes.at(-1)!.entry).toMatchObject({ rev: 4, value: 'x'.repeat(10_000) })
    s.mem.data.set('votes/big', entry('votes/big', 'y', 5))
    s.host.pushState({ key: 'votes/big', entry: { key: 'votes/big', rev: 5, created_by: alice, updated_at: 1, updated_by: alice } })
    await tick()
    expect(votes.at(-1)!.entry).toMatchObject({ rev: 5, value: 'y' })
    expect(s.mem.calls.filter((c) => c === 'get votes/big')).toHaveLength(2)
  })

  it('没有订阅对得上的前缀就不推、不去取', async () => {
    const { s, votes, all, stops } = await sub()
    stops[2]()
    await tick()
    s.host.pushState({ key: 'misc/x' })
    await tick()
    expect(votes).toEqual([])
    expect(all).toEqual([])
    expect(s.mem.calls.some((c) => c.startsWith('get'))).toBe(false)
  })

  it('自己写的也收到，SSE 回来的同一个 rev 不重复，旧的 rev 不倒退', async () => {
    const { s, state, votes } = await sub()
    const e = await state.set('votes/me', 'pizza')
    await tick()
    expect(votes).toEqual([{ key: 'votes/me', entry: e, by: alice }])
    s.host.pushState({ key: 'votes/me', entry: e, by: alice }) // 自己那次写的 SSE
    await tick()
    expect(votes).toHaveLength(1)
    await state.set('votes/me', 'sushi')
    s.host.pushState({ key: 'votes/me', entry: e, by: alice }) // 晚到的 rev 1
    await tick()
    expect(votes.map((v) => v.entry?.value)).toEqual(['pizza', 'sushi'])
    await state.delete('votes/me')
    s.host.pushState({ key: 'votes/me', entry: null, by: alice })
    await tick()
    expect(votes.map((v) => v.entry?.rev ?? 0)).toEqual([1, 2, 0])
  })

  it('取消订阅后不再收到', async () => {
    const { s, votes, stops } = await sub()
    stops[0]()
    await tick()
    s.host.pushState({ key: 'votes/x', entry: entry('votes/x', 1, 1) })
    await tick()
    expect(votes).toEqual([])
  })

  it('订阅回调抛错不影响别的回调，错误报给宿主', async () => {
    const errors: { message: string }[] = []
    const s = setup({ onPageError: (e) => errors.push(e) })
    const oaa = s.runtime()
    await oaa.ready
    const state = (await oaa.use('state'))!
    const votes: StateChange[] = []
    state.subscribe('votes/', () => {
      throw new Error('page bug')
    })
    state.subscribe('votes/', (c) => votes.push(c))
    await tick()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    s.host.pushState({ key: 'votes/x', entry: entry('votes/x', 1, 1) })
    await tick()
    expect(log).toHaveBeenCalledOnce()
    log.mockRestore()
    expect(votes).toHaveLength(1)
    expect(errors).toEqual([expect.objectContaining({ message: 'Error: page bug' })])
  })
})

describe('主题、报错', () => {
  it('setTheme 推给页面：data-theme 和 on("theme")', async () => {
    const s = setup()
    const oaa = s.runtime()
    await oaa.ready
    const seen: string[] = []
    const off = oaa.on('theme', (t) => seen.push(t))
    s.host.setTheme('dark')
    await tick()
    expect(s.theme['data-theme']).toBe('dark')
    expect(seen).toEqual(['dark'])
    off()
    s.host.setTheme('light')
    await tick()
    expect(seen).toEqual(['dark'])
    expect(s.theme['data-theme']).toBe('light')
  })

  it('界面语言：没连上时按 navigator.language 猜；ready 带宿主给的 lang；setLang 推给页面：<html lang> 和 on("lang")', async () => {
    const s = setup()
    s.host.dispose()
    const h = createArtifactHost({
      iframe: s.iframe,
      channel: 'chan-1',
      info: { artifact, theme: 'light', lang: 'zh', capabilities: ALL, viewer: alice },
      adapter: s.adapter,
    })
    hosts.push(h)
    const oaa = s.runtime({ language: 'en-US' })
    expect(s.theme.lang).toBe('en')
    expect((await oaa.ready).lang).toBe('zh')
    expect(s.theme.lang).toBe('zh')
    const seen: string[] = []
    const off = oaa.on('lang', (l) => seen.push(l))
    h.setLang('en')
    h.setLang('en') // 没变：不再推
    await tick()
    expect(seen).toEqual(['en'])
    expect(s.theme.lang).toBe('en')
    off()
    h.setLang('zh')
    await tick()
    expect(seen).toEqual(['en'])
    expect(s.theme.lang).toBe('zh')
  })

  it('宿主不给 lang（旧宿主）：ready 的 lang 是按 navigator.language 猜的', async () => {
    const s = setup()
    const oaa = s.runtime({ language: 'zh-CN' })
    expect((await oaa.ready).lang).toBe('zh')
    const s2 = setup()
    expect((await s2.runtime({ language: 'fr' }).ready).lang).toBe('en')
  })

  it('页面没处理的错误、rejection、被 CSP 挡下的加载转给宿主（连上之前的先攒着）', async () => {
    const errors: { message: string; stack?: string }[] = []
    const s = setup({ onPageError: (e) => errors.push(e) })
    s.host.dispose()
    const oaa = s.runtime()
    const fire = (type: string, props: object) => s.child.dispatchEvent(Object.assign(new Event(type), props))
    fire('error', { message: 'Uncaught TypeError: x is undefined', error: { stack: 'TypeError: x\n  at index.html:3' } })
    s.make()
    await oaa.ready
    fire('unhandledrejection', { reason: new RangeError('bad range') })
    fire('unhandledrejection', { reason: 'plain' })
    fire('securitypolicyviolation', { effectiveDirective: 'script-src', blockedURI: 'https://evil.example/x.js' })
    await tick()
    expect(errors[0]).toEqual({ message: 'Uncaught TypeError: x is undefined', stack: 'TypeError: x\n  at index.html:3' })
    expect(errors[1].message).toBe('RangeError: bad range')
    expect(errors[1].stack).toContain('RangeError')
    expect(errors[2]).toEqual({ message: 'Unhandled rejection: plain' })
    expect(errors[3].message).toContain('https://evil.example/x.js')
  })

  it('ResizeObserver 的无害提示不算页面错误：运行时不报，旧运行时报上来宿主也不记；别的照报', async () => {
    const errors: { message: string; stack?: string }[] = []
    const s = setup({ onPageError: (e) => errors.push(e) })
    const oaa = s.runtime()
    await oaa.ready
    const fire = (type: string, props: object) => s.child.dispatchEvent(Object.assign(new Event(type), props))
    fire('error', { message: 'ResizeObserver loop completed with undelivered notifications.', error: null })
    fire('error', { message: 'ResizeObserver loop limit exceeded', error: null })
    // 页面自己抛的、只是开头一样的：照报
    fire('error', { message: 'Uncaught Error: ResizeObserver loop completed with undelivered notifications.', error: { stack: 'Error: x' } })
    fire('error', { message: 'ResizeObserver loop completed with undelivered notifications. And more', error: null })
    await tick()
    expect(errors.map((e) => e.message)).toEqual([
      'Uncaught Error: ResizeObserver loop completed with undelivered notifications.',
      'ResizeObserver loop completed with undelivered notifications. And more',
    ])
    // 旧运行时直接发 page.error（通知，不带 id）：宿主不记，别的照记
    const old: { message: string }[] = []
    const s2 = setup({ onPageError: (e) => old.push(e) })
    const { port } = await rawPort(s2)
    port.postMessage({ method: 'page.error', params: { message: 'ResizeObserver loop completed with undelivered notifications.', stack: 'index.html:0:0' } })
    port.postMessage({ method: 'page.error', params: { message: 'TypeError: boom' } })
    await until(() => old.length > 0)
    await tick()
    expect(old).toEqual([{ message: 'TypeError: boom' }])
  })
})

describe('重新加载、拆掉', () => {
  it('页面重新加载：新的 hello（新 nonce）重新握手，旧连接作废', async () => {
    const s = setup()
    const old = s.runtime()
    await old.ready
    s.load()
    const fresh = s.runtime()
    await fresh.ready
    s.load()
    expect(s.connects).toHaveLength(2)
    const seen: StateChange[] = []
    ;(await fresh.use('state'))!.subscribe('', (c) => seen.push(c))
    const oldSeen: StateChange[] = []
    ;(await old.use('state'))!.subscribe('', (c) => oldSeen.push(c))
    await tick()
    s.host.pushState({ key: 'k', entry: null })
    await tick()
    expect(seen).toHaveLength(1)
    expect(oldSeen).toHaveLength(0)
  })

  it('load 先于新页面的 hello 到：旧连接关掉，hello 到了再接上', async () => {
    const s = setup()
    const old = s.runtime()
    await old.ready
    s.load() // 第一页的 load（hello 之后）：留着
    const oldSeen: StateChange[] = []
    ;(await old.use('state'))!.subscribe('', (c) => oldSeen.push(c))
    await tick()
    s.load() // 换成了没有运行时的页面：关掉
    s.host.pushState({ key: 'k', entry: null })
    await tick()
    expect(oldSeen).toEqual([])
    const fresh = s.runtime()
    await fresh.ready
    expect(s.connects).toHaveLength(2)
  })

  it('dispose：页面的调用 reject unavailable，换个新宿主后页面自己重新握手，订阅也接上', async () => {
    const s = setup()
    const oaa = s.runtime()
    await oaa.ready
    const state = (await oaa.use('state'))!
    const seen: StateChange[] = []
    state.subscribe('votes/', (c) => seen.push(c))
    await tick()
    const slow = new Promise<never>(() => {})
    const stuck: HostAdapter = { ...s.adapter, stateList: () => slow }
    s.host.dispose()
    s.host.dispose() // 两次也没事
    await tick()
    // 拆掉后不再理 hello
    expect(await code(state.list())).toMatchObject({ code: 'unavailable' })
    const h2 = createArtifactHost({
      iframe: s.iframe,
      channel: 'chan-1',
      info: { artifact, theme: 'dark', capabilities: ALL, viewer: alice },
      adapter: stuck,
    })
    hosts.push(h2)
    const themes: string[] = []
    oaa.on('theme', (t) => themes.push(t))
    await until(() => themes.length > 0) // 重新连上（新宿主的主题不一样，会通知）
    await tick()
    expect(s.connects).toHaveLength(2)
    expect(themes).toEqual(['dark'])
    h2.pushState({ key: 'votes/x', entry: { key: 'votes/x', value: 1, rev: 1, created_by: null, updated_at: 0, updated_by: null } })
    await tick()
    expect(seen).toHaveLength(1)
    // 调用进行中宿主被拆掉
    const pending = state.list()
    await tick()
    h2.dispose()
    expect(await code(pending)).toMatchObject({ code: 'unavailable' })
  })

  it('拆掉后 pushState / setTheme / pushComments 什么都不做', async () => {
    const s = setup()
    const oaa: Oaa = s.runtime()
    await oaa.ready
    s.host.dispose()
    s.host.pushState({ key: 'k' })
    s.host.setTheme('dark')
    s.host.pushComments()
    await tick()
    expect(s.mem.calls).toEqual([])
  })
})
