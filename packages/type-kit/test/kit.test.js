// 类型工具包：三方合并、内容文件的协同编辑（自动保存、冲突合并、别人的版本、只读、撤销重做）、zip、文案。
import { crc32 } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { equal, fileContent, liveDoc, merge3, t, uid, zip } from '../src/kit.js'

describe('merge3', () => {
  const cases = [
    ['只有我改了', { a: 1 }, { a: 2 }, { a: 1 }, { a: 2 }],
    ['只有他们改了', { a: 1 }, { a: 1 }, { a: 3 }, { a: 3 }],
    ['改成一样', { a: 1 }, { a: 2 }, { a: 2 }, { a: 2 }],
    ['不同的键各改各的', { a: 1, b: 1 }, { a: 2, b: 1 }, { a: 1, b: 3 }, { a: 2, b: 3 }],
    ['同一个键都改了：我赢', { a: 1 }, { a: 2 }, { a: 3 }, { a: 2 }],
    ['我加了键、他们加了别的键', {}, { x: 1 }, { y: 2 }, { y: 2, x: 1 }],
    ['我删了键、他们没动：删掉', { a: 1, b: 2 }, { b: 2 }, { a: 1, b: 2 }, { b: 2 }],
    ['我删了键、他们改了它：留他们改的', { a: 1, b: 2 }, { b: 2 }, { a: 5, b: 2 }, { a: 5, b: 2 }],
    ['他们删了键、我改了它：留我改的', { a: 1 }, { a: 7 }, {}, { a: 7 }],
    ['嵌套对象按键递归', { s: { x: 1, y: 1 } }, { s: { x: 2, y: 1 } }, { s: { x: 1, y: 3 } }, { s: { x: 2, y: 3 } }],
    ['没有 id 的数组：我赢', { a: [1, 2] }, { a: [1, 2, 3] }, { a: [0, 1, 2] }, { a: [1, 2, 3] }],
    ['类型不同：我赢', { a: 1 }, { a: 'x' }, { a: { b: 1 } }, { a: 'x' }],
  ]
  for (const [name, base, mine, theirs, want] of cases)
    it(name, () => {
      expect(merge3(base, mine, theirs)).toEqual(want)
    })

  const el = (id, x = 0, text = id) => ({ id, x, text })
  it('带 id 的数组：各自改不同的元素都留下', () => {
    const base = [el('a'), el('b'), el('c')]
    const mine = [el('a', 10), el('b'), el('c')]
    const theirs = [el('a'), el('b'), el('c', 0, 'C!')]
    expect(merge3(base, mine, theirs)).toEqual([el('a', 10), el('b'), el('c', 0, 'C!')])
  })
  it('带 id 的数组：同一个元素的不同字段各改各的', () => {
    expect(merge3([el('a')], [el('a', 5)], [el('a', 0, 'A')])).toEqual([el('a', 5, 'A')])
  })
  it('带 id 的数组：双方各加一个，都留下，我加的放在我那边的下一个元素前面', () => {
    const base = [el('a'), el('b')]
    const mine = [el('a'), el('m'), el('b')]
    const theirs = [el('a'), el('b'), el('t')]
    expect(merge3(base, mine, theirs).map((x) => x.id)).toEqual(['a', 'm', 'b', 't'])
  })
  it('带 id 的数组：我加在最前面', () => {
    expect(merge3([el('a')], [el('m'), el('a')], [el('a'), el('t')]).map((x) => x.id)).toEqual(['m', 'a', 't'])
  })
  it('带 id 的数组：一边删了没人改过的元素：删掉', () => {
    const base = [el('a'), el('b'), el('c')]
    expect(merge3(base, [el('a'), el('c')], [el('a'), el('b'), el('c', 1)]).map((x) => x.id)).toEqual(['a', 'c'])
    expect(merge3(base, [el('a', 1), el('b'), el('c')], [el('a'), el('c')]).map((x) => x.id)).toEqual(['a', 'c'])
  })
  it('带 id 的数组：一边删了、另一边改了：留改了的', () => {
    const base = [el('a'), el('b')]
    expect(merge3(base, [el('a')], [el('a'), el('b', 9)])).toEqual([el('a'), el('b', 9)])
    expect(merge3(base, [el('a'), el('b', 9)], [el('a')])).toEqual([el('a'), el('b', 9)])
  })
  it('带 id 的数组：只有我调了顺序：按我的顺序，他们的改动也在', () => {
    const base = [el('a'), el('b'), el('c')]
    const mine = [el('c'), el('a'), el('b')]
    const theirs = [el('a'), el('b', 0, 'B!'), el('c'), el('d')]
    expect(merge3(base, mine, theirs).map((x) => x.id + x.text)).toEqual(['cc', 'aa', 'bB!', 'dd'])
  })
  it('带 id 的数组：两边都调了顺序：按他们的', () => {
    const base = [el('a'), el('b'), el('c')]
    expect(merge3(base, [el('b'), el('a'), el('c')], [el('c'), el('b'), el('a')]).map((x) => x.id)).toEqual(['c', 'b', 'a'])
  })
  it('base 里没有这个数组（双方各自新建）：按 id 合，他们的在前、我的接在后面', () => {
    expect(merge3(undefined, [el('a')], [el('b')]).map((x) => x.id)).toEqual(['b', 'a'])
  })
  it('id 重复的数组不按 id 合：我赢', () => {
    expect(merge3([], [el('a'), el('a')], [el('b')])).toEqual([el('a'), el('a')])
  })
  it('格子（对象当表）：不同格子各改各的', () => {
    const base = { cells: { A1: { v: 1 }, B1: { v: 2 } } }
    const mine = { cells: { A1: { v: 10 }, B1: { v: 2 } } }
    const theirs = { cells: { A1: { v: 1 }, B1: { v: 2 }, C1: { f: 'A1+B1' } } }
    expect(merge3(base, mine, theirs)).toEqual({ cells: { A1: { v: 10 }, B1: { v: 2 }, C1: { f: 'A1+B1' } } })
  })
})

describe('equal', () => {
  it('对象键的顺序不算，数组顺序算', () => {
    expect(equal({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true)
    expect(equal([1, 2], [2, 1])).toBe(false)
    expect(equal({ a: undefined }, {})).toBe(false)
    expect(equal(null, {})).toBe(false)
  })
})

/** 假的 content 能力：一份服务器上的文件和版本号；save 带着页面手里的版本当 base，不是最新就 conflict */
function fakeServer(initial, { editable = true } = {}) {
  const server = { version: 1, text: JSON.stringify(initial), saves: 0 }
  const cbs = new Set()
  const cap = {
    version: 1,
    editable,
    async read() {
      cap.version = server.version
      return server.text
    },
    async save(files) {
      if (!editable) throw Object.assign(new Error('read only'), { code: 'read_only' })
      if (cap.version !== server.version) throw Object.assign(new Error('conflict'), { code: 'conflict', current: server.version })
      server.text = files[0].content
      server.version++
      server.saves++
      cap.version = server.version
      const v = server.version
      setTimeout(() => cbs.forEach((cb) => cb({ version: v, by: null })), 0)
      return { version: v }
    },
    onVersion(cb) {
      cbs.add(cb)
      return () => cbs.delete(cb)
    },
  }
  /** 别人存了一版 */
  const other = (fn) => {
    const d = JSON.parse(server.text)
    fn(d)
    server.text = JSON.stringify(d)
    server.version++
    const v = server.version
    cbs.forEach((cb) => cb({ version: v, by: { id: 'u2', name: '小赵', kind: 'user' } }))
  }
  return { server, cap, other, json: () => JSON.parse(server.text) }
}

const settle = async (ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms)
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

describe('liveDoc', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  const board = () => ({ title: 'B', elements: [{ id: 'a', x: 0 }, { id: 'b', x: 0 }] })

  it('改了以后防抖保存；连着改只存一次', async () => {
    const f = fakeServer(board())
    const doc = await liveDoc(f.cap, { path: 'content/board.json', debounce: 500 })
    const seen = []
    doc.onStatus((s) => seen.push(s))
    doc.update((d) => void (d.elements[0].x = 1))
    doc.update((d) => void (d.elements[0].x = 2))
    expect(doc.status).toBe('dirty')
    await settle(499)
    expect(f.server.saves).toBe(0)
    await settle(10)
    expect(f.server.saves).toBe(1)
    expect(f.json().elements[0].x).toBe(2)
    expect(doc.status).toBe('saved')
    expect(seen).toEqual(['dirty', 'saving', 'saved'])
    await settle(10) // 自己存出来的版本推回来：不重读
    expect(doc.data.elements[0].x).toBe(2)
  })

  it('update 不管回调的返回值（d => d.x = 1 不会把文档换成 1）', async () => {
    const f = fakeServer(board())
    const doc = await liveDoc(f.cap, { path: 'p', debounce: 5000 })
    doc.update((d) => (d.elements[0].x = 4))
    doc.update((d) => d.elements.push({ id: 'z', x: 1 }))
    expect(doc.data.elements.map((e) => e.x)).toEqual([4, 0, 1])
    doc.replace({ ...doc.data, title: 'T' })
    expect(doc.data.title).toBe('T')
  })

  it('update 带 flush：马上存，不等防抖', async () => {
    const f = fakeServer(board())
    const doc = await liveDoc(f.cap, { path: 'p', debounce: 5000 })
    doc.update((d) => void (d.elements[0].x = 9), { flush: true })
    await settle(20)
    expect(f.server.saves).toBe(1)
    expect(f.json().elements[0].x).toBe(9)
    expect(doc.status).toBe('saved')
  })

  it('一直在改：最多 maxWait 存一次', async () => {
    const f = fakeServer(board())
    const doc = await liveDoc(f.cap, { path: 'p', debounce: 500, maxWait: 1200 })
    for (let i = 0; i < 10; i++) {
      doc.update((d) => void (d.elements[0].x = i))
      await settle(300)
    }
    expect(f.server.saves).toBeGreaterThanOrEqual(2)
  })

  it('别人存了新版本：合进来（本地没存的改动留着，之后存上）', async () => {
    const f = fakeServer(board())
    const doc = await liveDoc(f.cap, { path: 'p', debounce: 500 })
    const causes = []
    doc.onChange((_, c) => causes.push(c))
    doc.update((d) => void (d.elements[0].x = 5))
    f.other((d) => (d.elements[1].x = 7))
    await settle(0)
    expect(doc.data.elements.map((e) => e.x)).toEqual([5, 7])
    expect(causes).toEqual(['local', 'remote'])
    await settle(600)
    expect(f.json().elements.map((e) => e.x)).toEqual([5, 7])
    expect(doc.status).toBe('saved')
  })

  it('保存时冲突：读最新版、三方合并、再存', async () => {
    const f = fakeServer(board())
    const doc = await liveDoc(f.cap, { path: 'p', debounce: 100 })
    doc.update((d) => void (d.elements[0].x = 1))
    // 别人在我存之前存了一版，但通知还没到
    const d = f.json()
    d.elements.push({ id: 'c', x: 3 })
    f.server.text = JSON.stringify(d)
    f.server.version++
    await settle(150)
    expect(f.json().elements).toEqual([{ id: 'a', x: 1 }, { id: 'b', x: 0 }, { id: 'c', x: 3 }])
    expect(doc.data).toEqual(f.json())
    expect(doc.status).toBe('saved')
  })

  it('没改东西不存；只读时不存', async () => {
    const f = fakeServer(board(), { editable: false })
    const doc = await liveDoc(f.cap, { path: 'p', debounce: 100 })
    expect(doc.status).toBe('readonly')
    expect(doc.editable).toBe(false)
    doc.update((d) => void (d.title = 'x'))
    await settle(500)
    expect(f.server.saves).toBe(0)
    expect(doc.data.title).toBe('x')
    // 只读的人照样能收到别人的版本
    f.other((d) => (d.title = 'Y'))
    await settle(0)
    expect(doc.data.title).toBe('Y')
  })

  it('保存失败：状态 error，flush 重试', async () => {
    const f = fakeServer(board())
    const doc = await liveDoc(f.cap, { path: 'p', debounce: 100 })
    const save = f.cap.save
    f.cap.save = async () => {
      throw Object.assign(new Error('offline'), { code: 'unavailable' })
    }
    doc.update((d) => void (d.title = 'x'))
    await settle(150)
    expect(doc.status).toBe('error')
    expect(doc.error.message).toBe('offline')
    f.cap.save = save
    await doc.flush()
    expect(doc.status).toBe('saved')
    expect(f.json().title).toBe('x')
  })

  it('撤销重做只管自己的改动，别人的改动不受影响；同组的连续改动算一步', async () => {
    const f = fakeServer(board())
    const doc = await liveDoc(f.cap, { path: 'p', debounce: 100 })
    doc.update((d) => void (d.elements[0].x = 1), { group: 'drag-a' })
    doc.update((d) => void (d.elements[0].x = 2), { group: 'drag-a' })
    doc.update((d) => void (d.title = 'T'))
    await settle(150)
    f.other((d) => (d.elements[1].x = 9))
    await settle(0)
    expect(doc.undo()).toBe(true) // 撤掉改标题
    expect(doc.data.title).toBe('B')
    expect(doc.undo()).toBe(true) // 撤掉拖动（两次算一步）
    expect(doc.data.elements.map((e) => e.x)).toEqual([0, 9])
    expect(doc.canUndo).toBe(false)
    expect(doc.redo()).toBe(true)
    expect(doc.data.elements.map((e) => e.x)).toEqual([2, 9])
    await settle(150)
    expect(f.json().elements.map((e) => e.x)).toEqual([2, 9])
  })
})

describe('公开链接：宿主给只读的 content（页面打开着，作品发了新版本）', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('白板、表格用 caps.content ?? fileContent(…)：有了只读的 content，新版本来了 liveDoc 重读、发 remote，不存', async () => {
    const f = fakeServer({ title: 'B', elements: [{ id: 'a', x: 0 }] }, { editable: false })
    const caps = { content: f.cap }
    const content = caps.content ?? fileContent(1)
    const doc = await liveDoc(content, { path: 'content/board.json', debounce: 50 })
    expect(doc.status).toBe('readonly')
    const seen = []
    doc.onChange((d, cause) => seen.push([cause, d.elements.map((e) => e.x)]))
    // 本地改了也不存（访客改不了，页面本来也不让改）
    doc.update((d) => void (d.title = '本地'))
    await settle(100)
    expect(f.server.saves).toBe(0)
    // owner 发了新版本：onVersion → 重读 → 用新版本（只读的人本地的改动不合）
    f.other((d) => (d.elements[0].x = 5))
    await settle(0)
    expect(doc.version).toBe(2)
    expect(doc.data.elements[0].x).toBe(5)
    expect(doc.data.title).toBe('B')
    expect(seen.at(-1)).toEqual(['remote', [5]])
    expect(doc.status).toBe('readonly')
    expect(f.server.saves).toBe(0)
  })

  it('同一个版本推两次只重读一次；旧的版本号不重读', async () => {
    const f = fakeServer({ n: 1 }, { editable: false })
    let reads = 0
    const read = f.cap.read
    f.cap.read = async () => {
      reads++
      return read()
    }
    const cbs = []
    f.cap.onVersion = (cb) => (cbs.push(cb), () => {})
    const doc = await liveDoc(f.cap, { path: 'p' })
    expect(reads).toBe(1)
    f.server.text = JSON.stringify({ n: 2 })
    f.server.version = 2
    for (const v of [2, 2, 1]) cbs.forEach((cb) => cb({ version: v, by: null }))
    await settle(0)
    expect(reads).toBe(2)
    expect(doc.data.n).toBe(2)
  })
})

describe('fileContent（宿主给不了 content 时的替身：旧的服务器、不在应用里打开）', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('用相对路径读内容文件，交给 liveDoc 是只读文档：改了不存', async () => {
    const urls = []
    vi.stubGlobal('fetch', async (u) => {
      urls.push(u)
      return { ok: true, status: 200, text: async () => JSON.stringify({ title: 'B', elements: [] }) }
    })
    const content = fileContent(7)
    expect(content.editable).toBe(false)
    expect(content.version).toBe(7)
    const doc = await liveDoc(content, { path: 'content/board.json' })
    expect(urls).toEqual(['content/board.json'])
    expect(doc.editable).toBe(false)
    expect(doc.status).toBe('readonly')
    expect(doc.version).toBe(7)
    expect(doc.data.title).toBe('B')
    await expect(content.save([{ path: 'content/board.json', content: '{}' }])).rejects.toMatchObject({ code: 'read_only' })
    // 它不知道有没有新版本（内容地址绑着打开时的那一版）：onVersion 只给一个取消函数，从来不调
    const cb = vi.fn()
    const off = content.onVersion(cb)
    expect(typeof off).toBe('function')
    off()
    expect(cb).not.toHaveBeenCalled()
    expect(urls).toEqual(['content/board.json'])
  })

  it('路径前面的 / 去掉（还是相对作品地址）；读不到给 not_found', async () => {
    const urls = []
    vi.stubGlobal('fetch', async (u) => {
      urls.push(u)
      return { ok: false, status: 404, text: async () => '' }
    })
    await expect(fileContent().read('/content/x.json')).rejects.toMatchObject({ code: 'not_found' })
    expect(urls).toEqual(['content/x.json'])
  })
})

describe('zip', () => {
  it('只存不压：本地文件头、中央目录、结尾记录，文件名 UTF-8', () => {
    const z = zip([
      { name: '[Content_Types].xml', data: '<Types/>' },
      { name: '文件.txt', data: new Uint8Array([1, 2, 3]) },
    ])
    const dv = new DataView(z.buffer)
    expect(dv.getUint32(0, true)).toBe(0x04034b50)
    const end = z.length - 22
    expect(dv.getUint32(end, true)).toBe(0x06054b50)
    expect(dv.getUint16(end + 10, true)).toBe(2)
    const cdOffset = dv.getUint32(end + 16, true)
    expect(dv.getUint32(cdOffset, true)).toBe(0x02014b50)
    // 第一个文件的 CRC 和 node 算的一样
    expect(dv.getUint32(14, true)).toBe(crc32('<Types/>'))
    expect(new TextDecoder().decode(z.subarray(30, 30 + 19))).toBe('[Content_Types].xml')
  })
})

describe('t、uid', () => {
  it('t 按语言取，只给一种时用它', () => {
    expect(t('x')).toBe('x')
    expect(['保存', 'Save']).toContain(t({ zh: '保存', en: 'Save' }))
    expect(t({ zh: '只有中文' })).toBe('只有中文')
  })
  it('uid：8 位字母数字加前缀', () => {
    expect(uid()).toMatch(/^[A-Za-z0-9]{8}$/)
    expect(uid('s')).toMatch(/^s[A-Za-z0-9]{8}$/)
  })
})
