// M3 的 content 能力（docs/m3-contract.md §3）：运行时 ↔ 宿主 ↔ 内存里的作品版本（test/fakes.ts 的 memoryContent）。
// 模拟的父窗口和 iframe，端口是真的 MessageChannel。
import { afterEach, describe, expect, it } from 'vitest'
import { createArtifactHost, type ArtifactHost, type HostAdapter, type HostInfo } from '../src/host/host.ts'
import type { ContentVersion, OaaError } from '../src/oaa.d.ts'
import { alice, bob, claude, frames, memoryAdapter, memoryContent, tick } from './fakes.ts'

const INDEX = 'content/board.json'

let hosts: ArtifactHost[] = []
afterEach(() => {
  for (const h of hosts) h.dispose()
  hosts = []
})

type Setup = {
  caps?: string[]
  info?: Partial<HostInfo>
  readonly?: boolean
  files?: Record<string, string>
  /** 一开始有几版（票据给的是 info.artifact.version，默认就是最新的这一版） */
  start?: number
  adapter?: (base: HostAdapter) => HostAdapter
}

function setup(o: Setup = {}) {
  const f = frames()
  const mem = memoryAdapter({ readonly: o.readonly })
  const content = memoryContent(o.files, o.start ?? 1)
  const base: HostAdapter = { ...mem.adapter, ...content.adapter }
  const adapter = o.adapter ? o.adapter(base) : base
  const make = (extra: Partial<HostInfo> = {}) => {
    const h = createArtifactHost({
      iframe: f.iframe,
      channel: 'chan-1',
      info: {
        artifact: { id: 'art1', title: 'Board', version: o.start ?? 1, live: true },
        theme: 'light',
        capabilities: o.caps ?? ['user', 'state', 'content'],
        viewer: alice,
        content: { index: INDEX },
        ...o.info,
        ...extra,
      },
      adapter,
    })
    hosts.push(h)
    return h
  }
  return { ...f, mem, content, adapter, make, host: make() }
}

async function ready(o: Setup = {}) {
  const s = setup(o)
  const oaa = s.runtime()
  await oaa.ready
  const content = await oaa.use('content')
  return { s, oaa, content: content! }
}

const code = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    return { code: (e as OaaError).code, current: (e as OaaError).current, message: (e as Error).message }
  }
  throw new Error('should have rejected')
}

describe('提供 content', () => {
  it('声明了、适配器能读能列 → 给；没声明、适配器没有方法 → null', async () => {
    expect((await ready()).content).toBeTruthy()
    expect((await ready({ caps: ['user'] })).content).toBeNull()
    const f = frames()
    const h = createArtifactHost({
      iframe: f.iframe,
      channel: 'chan-1',
      info: { artifact: { id: 'a', title: '', version: 1, live: true }, theme: 'light', capabilities: ['content'], viewer: alice },
      adapter: memoryAdapter().adapter,
    })
    hosts.push(h)
    const oaa = f.runtime()
    await oaa.ready
    expect(await oaa.use('content')).toBeNull()
  })

  it('version 一开始是正在看的那一版；editable：编辑者看最新版是 true', async () => {
    const { content } = await ready({ start: 3 })
    expect(content.version).toBe(3)
    expect(content.editable).toBe(true)
  })

  it('editable 是 false：只读成员、公开访客（只读适配器）、看旧版本、适配器不能存', async () => {
    expect((await ready({ info: { viewer: bob } })).content.editable).toBe(false)
    expect((await ready({ readonly: true })).content.editable).toBe(false)
    expect((await ready({ start: 3, info: { artifact: { id: 'art1', title: '', version: 2, live: false } } })).content.editable).toBe(false)
    expect((await ready({ adapter: ({ contentSave, ...rest }) => (void contentSave, rest) })).content.editable).toBe(false)
  })
})

describe('read / list', () => {
  it('不给路径：类型作品读 content.index，自由作品读 index.html；给了路径读那个文件；没有这个文件 → not_found', async () => {
    const { s, content } = await ready({ files: { [INDEX]: '{"cards":[1]}', 'content/notes.md': '# hi', 'index.html': '<p>free</p>' } })
    expect(await content.read()).toBe('{"cards":[1]}')
    expect(await content.read('content/notes.md')).toBe('# hi')
    expect(await code(content.read('content/missing.json'))).toMatchObject({ code: 'not_found' })
    expect(s.content.calls).toEqual([`read ${INDEX}@1`, 'read content/notes.md@1', 'read content/missing.json@1'])
    const free = await ready({ files: { 'index.html': '<p>free</p>' }, info: { content: null } })
    expect(await free.content.read()).toBe('<p>free</p>')
  })

  it('路径不对 → invalid，不问适配器', async () => {
    const { s, content } = await ready()
    for (const p of ['/content/x.json', '', 'a\\b', 'x'.repeat(513), 7 as unknown as string]) expect(await code(content.read(p))).toMatchObject({ code: 'invalid' })
    expect(s.content.calls).toEqual([])
  })

  it('list：作品自己的文件，按路径排', async () => {
    const { content } = await ready({ files: { 'content/b.json': '{}', [INDEX]: '{"cards":[]}' } })
    expect(await content.list()).toEqual([
      { path: 'content/b.json', size: 2, mime: 'application/json' },
      { path: INDEX, size: 12, mime: 'application/json' },
    ])
  })
})

describe('save', () => {
  it('在手里的那一版上发新版本：回 { version }，content.version 跟着变；patch、remove、label 原样交给适配器', async () => {
    const { s, content } = await ready({ files: { [INDEX]: '{"cards":[]}', 'content/old.json': '1' } })
    await content.read()
    const r = await content.save([{ path: INDEX, content: '{"cards":["a"]}' }], { remove: ['content/old.json'], label: '加了一张' })
    expect(r).toEqual({ version: 2 })
    expect(content.version).toBe(2)
    expect(s.content.saves).toEqual([{ base: 1, paths: [INDEX], remove: ['content/old.json'], label: '加了一张' }])
    expect(await content.read()).toBe('{"cards":["a"]}')
    expect((await content.list()).map((f) => f.path)).toEqual([INDEX])
    // 接着存：base 是 2
    await content.save([{ path: INDEX, content: '{"cards":["a","b"]}' }])
    expect(s.content.saves[1].base).toBe(2)
    expect(content.version).toBe(3)
  })

  it('自己存的也回调 onVersion 一次（在 save resolve 之后，by 是自己）；SSE 再来同一版不重复', async () => {
    const { s, content } = await ready()
    const seen: (ContentVersion & { mine: number })[] = []
    content.onVersion((v) => seen.push({ ...v, mine: content.version }))
    await tick()
    const r = await content.save([{ path: INDEX, content: '{}' }])
    expect(seen).toEqual([]) // 回答先到
    await tick()
    expect(seen).toEqual([{ version: r.version, by: alice, mine: r.version }])
    s.host.pushVersion({ version: r.version, by: alice })
    s.host.pushVersion({ version: 1, by: claude })
    await tick()
    expect(seen).toHaveLength(1)
  })

  it('别人发了新版本（pushVersion）：onVersion 带上是谁，重读拿到新内容；取消订阅后不再收到', async () => {
    const { s, content } = await ready()
    const seen: ContentVersion[] = []
    const stop = content.onVersion((v) => seen.push(v))
    await tick()
    const v = s.content.publish({ [INDEX]: '{"cards":["agent"]}' })
    s.host.pushVersion({ version: v, by: claude })
    await tick()
    expect(seen).toEqual([{ version: 2, by: claude }])
    expect(content.version).toBe(1) // 还没重读
    expect(await content.read()).toBe('{"cards":["agent"]}')
    expect(content.version).toBe(2)
    stop()
    await tick()
    s.host.pushVersion({ version: s.content.publish({}), by: claude })
    await tick()
    expect(seen).toHaveLength(1)
  })

  it('有人先发了新版本、宿主还不知道：conflict，current 是最新版本号；重读读到它，再存就成；SSE 来了照样推 onVersion', async () => {
    const { s, content } = await ready()
    const seen: ContentVersion[] = []
    content.onVersion((v) => seen.push(v))
    await content.read()
    s.content.publish({ [INDEX]: '{"cards":["other"]}' }) // v2，SSE 还没到
    const err = await code(content.save([{ path: INDEX, content: '{"cards":["mine"]}' }]))
    expect(err).toMatchObject({ code: 'conflict', current: 2 })
    expect(await content.read()).toBe('{"cards":["other"]}')
    expect(content.version).toBe(2)
    await expect(content.save([{ path: INDEX, content: '{"cards":["other","mine"]}' }])).resolves.toEqual({ version: 3 })
    s.host.pushVersion({ version: 2, by: bob })
    await tick()
    expect(seen).toEqual([{ version: 2, by: bob }, { version: 3, by: alice }])
  })

  it('页面没重读就存（手里是旧版本）：conflict，不会盖掉别人的版本', async () => {
    const { s, content } = await ready()
    await content.read()
    s.host.pushVersion({ version: s.content.publish({ [INDEX]: '{"cards":["x"]}' }), by: claude })
    await tick()
    expect(await code(content.save([{ path: INDEX, content: '{}' }]))).toMatchObject({ code: 'conflict', current: 2 })
    expect(s.content.versions.get(2)!.get(INDEX)).toBe('{"cards":["x"]}')
  })

  it('只读成员 → not_granted、公开访客 → read_only，都不问适配器；看旧版本：读那一版，存交给服务器（冲突）', async () => {
    const viewer = await ready({ info: { viewer: bob } })
    expect(await code(viewer.content.save([{ path: INDEX, content: '{}' }]))).toMatchObject({ code: 'not_granted' })
    expect(viewer.s.content.calls).toEqual([])
    const anon = await ready({ readonly: true })
    expect(await code(anon.content.save([{ path: INDEX, content: '{}' }]))).toMatchObject({ code: 'read_only' })
    expect(await anon.content.read()).toBe('{"cards":[]}') // 读照样能读
    const old = await ready({ start: 2, info: { artifact: { id: 'art1', title: '', version: 1, live: false } } })
    old.s.content.versions.get(2)!.set(INDEX, '{"v":2}')
    old.s.host.pushVersion({ version: old.s.content.publish({ [INDEX]: '{"v":3}' }), by: claude })
    await tick()
    expect(await old.content.read()).toBe('{"cards":[]}')
    expect(old.content.version).toBe(1)
    expect(await code(old.content.save([{ path: INDEX, content: '{}' }]))).toMatchObject({ code: 'conflict', current: 3 })
  })

  it('参数不对 → invalid', async () => {
    const { s, content } = await ready()
    const bad = [
      () => content.save('x' as unknown as []),
      () => content.save([]),
      () => content.save([{ path: '/abs', content: '' }]),
      () => content.save([{ path: INDEX, content: 1 as unknown as string }]),
      () => content.save([{ path: INDEX, content: '' }], { remove: 'x' as unknown as string[] }),
      () => content.save([{ path: INDEX, content: '' }], { remove: ['../x', ''] }),
      () => content.save([{ path: INDEX, content: '' }], { label: 5 as unknown as string }),
    ]
    for (const f of bad) expect(await code(f())).toMatchObject({ code: 'invalid' })
    expect(s.content.calls).toEqual([])
    // 只删文件也行
    await expect(content.save([], { remove: [INDEX] })).resolves.toEqual({ version: 2 })
  })

  it('服务器的错误：path_reserved_by_type、invalid_content → invalid；403 → not_granted；413 → too_large', async () => {
    const errs = [
      { code: 'path_reserved_by_type', status: 400, want: 'invalid' },
      { code: 'invalid_content', status: 400, want: 'invalid' },
      { code: 'forbidden', status: 403, want: 'not_granted' },
      { code: 'too_large', status: 413, want: 'too_large' },
    ]
    let i = 0
    const { content } = await ready({
      adapter: (b) => ({
        ...b,
        contentSave: async () => {
          const e = errs[i++]
          throw Object.assign(new Error(e.code), { code: e.code, status: e.status })
        },
      }),
    })
    for (const e of errs) expect(await code(content.save([{ path: 'index.html', content: '' }]))).toMatchObject({ code: e.want })
  })
})

describe('换了宿主', () => {
  it('dispose 后新建：页面重新登记 onVersion，version 用新宿主给的', async () => {
    const { s, content } = await ready()
    const seen: ContentVersion[] = []
    content.onVersion((v) => seen.push(v))
    await tick()
    s.host.dispose()
    s.content.publish({ [INDEX]: '{"v":2}' })
    const h2 = s.make({ artifact: { id: 'art1', title: 'Board', version: 2, live: true } })
    await new Promise((r) => setTimeout(r, 300)) // 页面重新发 hello（250ms 一次）
    expect(content.version).toBe(2)
    h2.pushVersion({ version: s.content.publish({ [INDEX]: '{"v":3}' }), by: claude })
    await tick()
    expect(seen).toEqual([{ version: 3, by: claude }])
    expect(await content.read()).toBe('{"v":3}')
  })

  it('dispose 后 pushVersion 什么都不做', async () => {
    const { s, content } = await ready()
    const seen: ContentVersion[] = []
    content.onVersion((v) => seen.push(v))
    await tick()
    s.host.dispose()
    s.host.pushVersion({ version: 5, by: claude })
    await tick()
    expect(seen).toEqual([])
  })
})
