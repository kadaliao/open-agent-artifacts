// M5（docs/m5-contract.md §6）：运行时报高度（autoHeight → resize），宿主的 onResize；下载交给宿主（onDownload）；
// 网页和 <oaa-artifact> 共用的 hostInfoFromArtifact、pushWorkspaceEvent。
// 模拟的父窗口和 iframe 见 test/fakes.ts，端口是真的 MessageChannel。
import { afterEach, describe, expect, it } from 'vitest'
import { hostInfoFromArtifact, pushWorkspaceEvent } from '../src/host/embed.ts'
import { createArtifactHost, type ArtifactHost, type ArtifactHostOptions } from '../src/host/host.ts'
import { alice, frames, memoryAdapter, tick } from './fakes.ts'

const artifact = { id: 'art1', title: 'Votes', version: 3, live: true }
const ALL = ['user', 'state', 'comments', 'assets', 'downloads']

let hosts: ArtifactHost[] = []
afterEach(() => {
  for (const h of hosts) h.dispose()
  hosts = []
})

async function until(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 假的文档大小：observe 记下回调，change(h) 改高度并触发 */
function fakeSize(start = 300) {
  let cb: (() => void) | null = null
  let h = start
  let observed = 0
  return {
    env: {
      observe(f: () => void) {
        observed++
        cb = f
      },
      height: () => h,
    },
    change(next: number) {
      h = next
      cb?.()
    },
    get observed() {
      return observed
    },
  }
}

function setup(o: Pick<ArtifactHostOptions, 'onResize' | 'onDownload'> = {}) {
  const f = frames()
  const mem = memoryAdapter()
  const connects: { info: { autoHeight?: boolean } }[] = []
  const send = f.child.postMessage
  f.child.postMessage = (d, origin, t) => {
    if ((d as { oaa?: string })?.oaa === 'connect') connects.push(d as never)
    send(d, origin, t)
  }
  const host = createArtifactHost({
    iframe: f.iframe,
    channel: 'chan-1',
    info: { artifact, theme: 'light', capabilities: ALL, viewer: alice },
    adapter: mem.adapter,
    ...o,
  })
  hosts.push(host)
  return { ...f, host, connects, mem }
}

describe('自动高度（resize）', () => {
  it('宿主给了 onResize：connect 里有 autoHeight，连上就报一次高度，变了再报，没变不报', async () => {
    const heights: number[] = []
    const s = setup({ onResize: (h) => heights.push(h) })
    const size = fakeSize(321.4)
    await s.runtime({ size: size.env }).ready
    await until(() => heights.length === 1)
    expect(s.connects[0].info.autoHeight).toBe(true)
    expect(heights).toEqual([322]) // 向上取整
    expect(size.observed).toBe(1)
    await sleep(120)
    size.change(500)
    await until(() => heights.length === 2)
    expect(heights).toEqual([322, 500])
    await sleep(120)
    size.change(500)
    await sleep(150)
    expect(heights).toEqual([322, 500])
  })

  it('节流 100ms：一连串变化只报第一次和最后一次', async () => {
    const heights: number[] = []
    const s = setup({ onResize: (h) => heights.push(h) })
    const size = fakeSize(100)
    await s.runtime({ size: size.env }).ready
    await until(() => heights.length === 1)
    const t0 = Date.now()
    for (let i = 1; i <= 10; i++) size.change(100 + i * 10)
    await until(() => heights.length === 2)
    expect(heights).toEqual([100, 200])
    expect(Date.now() - t0).toBeGreaterThanOrEqual(80)
    await sleep(150)
    expect(heights).toEqual([100, 200])
  })

  it('宿主没要 autoHeight（网页的作品页）：connect 里没有，运行时不看、不报', async () => {
    const s = setup()
    const size = fakeSize(400)
    await s.runtime({ size: size.env }).ready
    await tick()
    expect(s.connects[0].info.autoHeight).toBeUndefined()
    expect(size.observed).toBe(0)
  })

  it('宿主不认不对的高度、不是当前连接的；页面重新加载后新连接再报一次', async () => {
    const heights: number[] = []
    const s = setup({ onResize: (h) => heights.push(h) })
    // 不守规矩的页面：自己握手、直接发
    const got = new Promise<MessagePort>((resolve) =>
      s.child.addEventListener('message', (e) => resolve((e as MessageEvent).ports[0]), { once: true }),
    )
    s.parent.postMessage({ oaa: 'hello', v: 1, channel: 'chan-1', nonce: 'raw' }, '*')
    const port = await got
    for (const data of [{ height: -5 }, { height: 'x' }, { height: Infinity }, null, { height: 2e9 }]) port.postMessage({ event: 'resize', data })
    port.postMessage({ event: 'other', data: { height: 10 } })
    await tick()
    expect(heights).toEqual([1_000_000]) // 太高的按上限
    // 页面重新加载（新 nonce）：旧端口作废，新连接报一次
    const size = fakeSize(250)
    await s.runtime({ size: size.env }).ready
    await until(() => heights.length === 2)
    port.postMessage({ event: 'resize', data: { height: 99 } })
    await tick()
    expect(heights).toEqual([1_000_000, 250])
  })

  it('换了宿主（dispose 后新建）：重新握手后再报一次，观察者不重复登记', async () => {
    const heights: number[] = []
    const s = setup({ onResize: (h) => heights.push(h) })
    const size = fakeSize(180)
    await s.runtime({ size: size.env }).ready
    await until(() => heights.length === 1)
    s.host.dispose()
    const h2 = createArtifactHost({
      iframe: s.iframe,
      channel: 'chan-1',
      info: { artifact, theme: 'light', capabilities: ALL, viewer: alice },
      adapter: s.mem.adapter,
      onResize: (h) => heights.push(-h),
    })
    hosts.push(h2)
    await until(() => heights.length === 2)
    expect(heights).toEqual([180, -180])
    expect(size.observed).toBe(1)
  })

  it('没有 ResizeObserver 的环境（size 是 null）：不报，别的照常', async () => {
    const heights: number[] = []
    const s = setup({ onResize: (h) => heights.push(h) })
    const oaa = s.runtime({ size: null })
    await oaa.ready
    const state = (await oaa.use('state'))!
    await state.set('k', 1)
    await tick()
    expect(heights).toEqual([])
    expect(oaa.version).toBe('1')
  })
})

describe('下载交给宿主（onDownload）', () => {
  it('onDownload 返回 false：不在宿主页面里下载；拿到的是清洗过的文件名和原来的类型', async () => {
    const seen: { filename: string; mime: string; size: number }[] = []
    const s = setup({
      onDownload: ({ blob, filename, mime }) => {
        seen.push({ filename, mime, size: blob.size })
        return filename !== 'keep.html'
      },
    })
    const dl = (await s.runtime().use('downloads'))!
    await dl.save('<b>x</b>', '../keep.html', 'text/html')
    await dl.save('a,b', 'data.csv', 'text/csv')
    expect(seen).toEqual([
      { filename: 'keep.html', mime: 'text/html', size: 8 },
      { filename: 'data.csv', mime: 'text/csv', size: 3 },
    ])
    // 第一个宿主拦下了，第二个照常下载
    expect(s.anchors.map((a) => a.download)).toEqual(['data.csv'])
  })
})

// ---------- 宿主共用的：ArtifactView → HostInfo、工作区 SSE → 宿主（host/embed.ts） ----------

describe('hostInfoFromArtifact / pushWorkspaceEvent', () => {
  const viewer = { id: 'u1', name: 'Alice', kind: 'user' as const, avatar: null, role: 'editor' }

  it('能力、agent、features、类型作品的主内容文件；看旧版本时 live 是 false', () => {
    const a = {
      id: 'a1',
      title: 'Board',
      live_version: 3,
      capabilities: { state: { write: 'own' }, content: {}, db: { collections: { votes: { read: 'all', write: 'own' } } } },
      agent: { id: 'ag', name: 'Bot', kind: 'agent', email: 'x@example.com' },
      features: { sample: true },
      type: { content: { index: 'content/board.json' } },
    }
    const info = hostInfoFromArtifact(a, { version: 2, viewer, theme: 'dark', lang: 'en' })
    expect(info.artifact).toEqual({ id: 'a1', title: 'Board', version: 2, live: false })
    expect([...info.capabilities].sort()).toEqual(['content', 'db', 'state'])
    expect(info.state?.write).toBe('own')
    expect(info.db?.votes).toEqual({ read: 'all', write: 'own' })
    expect(info.agent).toEqual({ id: 'ag', name: 'Bot', kind: 'agent', avatar: null, role: null })
    expect(info.features).toEqual({ sample: true })
    expect(info.content).toEqual({ index: 'content/board.json' })
    expect([info.theme, info.lang]).toEqual(['dark', 'en'])
    const free = hostInfoFromArtifact({ id: 'a2', live_version: 1, capabilities: {} }, { version: 1, viewer, theme: 'light' })
    expect([free.artifact.live, free.content, free.agent, 'lang' in free]).toEqual([true, null, null, false])
  })

  it('只推这个作品的事件；评论没有 page_id 的也推（让页面自己拉）', () => {
    const got: string[] = []
    const h = {
      pushState: (c: { key: string }) => got.push('state ' + c.key),
      pushDb: (c: { collection: string; id: string }) => got.push(`db ${c.collection}/${c.id}`),
      pushVersion: (v: { version: number }) => got.push('version ' + v.version),
      pushDatabase: (id: string, seq: number) => got.push(`database ${id}@${seq}`),
      pushComments: () => got.push('comments'),
    } as unknown as ArtifactHost
    const r = [
      pushWorkspaceEvent(h, 'a1', 'artifact.state', { page_id: 'a1', key: 'votes/u1' }),
      pushWorkspaceEvent(h, 'a1', 'artifact.state', { page_id: 'zz', key: 'x' }),
      pushWorkspaceEvent(h, 'a1', 'artifact.db', { page_id: 'a1', collection: 'c', id: 'r1', rev: 2 }),
      pushWorkspaceEvent(h, 'a1', 'artifact.version', { page_id: 'a1', seq: 4 }),
      pushWorkspaceEvent(h, 'a1', 'db.changed', { db_id: 'd1', seq: 7 }),
      pushWorkspaceEvent(h, 'a1', 'comment.created', { page_id: 'a1' }),
      pushWorkspaceEvent(h, 'a1', 'comment.created', { page_id: 'zz' }),
      pushWorkspaceEvent(h, 'a1', 'thread.updated', { thread: {} }),
      pushWorkspaceEvent(h, 'a1', 'resync', null),
      pushWorkspaceEvent(h, 'a1', 'page.updated', { id: 'a1' }),
    ]
    expect(r).toEqual([true, false, true, true, true, true, false, true, true, false])
    expect(got).toEqual(['state votes/u1', 'db c/r1', 'version 4', 'database d1@7', 'comments', 'comments', 'comments'])
  })
})
