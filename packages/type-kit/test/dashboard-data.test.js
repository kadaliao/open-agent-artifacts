// 数据看板：取数（types/dashboard/data.js）——拿不到时的几种状态、同样的查询只查一次、按数字和日期排序在页面里排、库变了攒一下再重算。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Sources, computeWidget } from '../../../types/dashboard/data.js'

const schema = {
  props: [
    { key: 'title', name: '名称', type: 'title' },
    { key: 'p1', name: '阶段', type: 'select', options: [{ id: 'a', name: '线索' }, { id: 'b', name: '成交' }] },
    { key: 'p2', name: '金额', type: 'number' },
    { key: 'p3', name: '日期', type: 'date' },
  ],
  views: [],
}
const rows = Array.from({ length: 1234 }, (_, i) => ({ id: 'r' + i, title: '客户' + i, url: `https://oad.example/p/r${i}`, props: { p1: i % 3 ? 'a' : 'b', p2: (i * 7919) % 1000, p3: { start: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}` } } }))

/** 假的库：记下每次查询，分页给行 */
function fakeDb({ data = rows, max = 500 } = {}) {
  const queries = []
  let notify = null
  const handle = {
    title: '销售线索',
    schema: async () => schema,
    subscribe: (fn) => {
      notify = fn
      return () => {}
    },
    query: async (q) => {
      queries.push(q)
      let list = data
      if (q.filter) list = list.filter((r) => r.props.p1 === 'b')
      if (q.sort) list = [...list].sort((x, y) => String(x.props.p1).localeCompare(String(y.props.p1)))
      const at = Number(q.cursor ?? 0)
      const lim = Math.min(q.limit ?? 100, max)
      return { rows: list.slice(at, at + lim), cursor: at + lim < list.length ? String(at + lim) : null }
    },
  }
  return { handle, queries, change: () => notify?.() }
}
const srcsWith = (handle, opts) => new Sources({ databases: { open: async () => handle } }, opts)
const won = { op: 'and', items: [{ prop: '阶段', cond: 'eq', value: '成交' }] }

afterEach(() => vi.useRealTimers())

describe('拿不到数的时候', () => {
  it('公开链接（没有 databases 能力）是 locked，登录了但作品没声明是 nocap', async () => {
    const w = { id: 'k', kind: 'kpi', source: { database: 'x' }, value: { op: 'count' } }
    expect((await computeWidget(new Sources({}, { anonymous: true }), w)).state).toBe('locked')
    expect((await computeWidget(new Sources({}), w)).state).toBe('nocap')
  })
  it('看的人没有这个库的权限：denied（打开返回空，或者报 not_granted）', async () => {
    const w = { id: 'k', kind: 'kpi', source: { database: 'x' }, value: { op: 'count' } }
    expect((await computeWidget(new Sources({ databases: { open: async () => null } }), w)).state).toBe('denied')
    const err = Object.assign(new Error('no'), { code: 'not_granted' })
    expect((await computeWidget(new Sources({ databases: { open: async () => Promise.reject(err) } }), w)).state).toBe('denied')
  })
  it('作品数据：公开链接没开放读是 locked', async () => {
    const w = { id: 'c', kind: 'kpi', source: { collection: 'calls' }, value: { op: 'count' } }
    expect((await computeWidget(new Sources({}, { anonymous: true }), w)).state).toBe('locked')
  })
})

describe('查询', () => {
  it('翻页取完；同样的筛选只查一次，几个部件共用', async () => {
    const db = fakeDb()
    const srcs = srcsWith(db.handle)
    const ws = [
      { id: 'a', kind: 'kpi', source: { database: 'x' }, value: { op: 'count' } },
      { id: 'b', kind: 'bar', source: { database: 'x' }, groupBy: '阶段', value: { op: 'sum', prop: '金额' } },
      { id: 'c', kind: 'kpi', source: { database: 'x', filter: won }, value: { op: 'count' } },
    ]
    const [a, b, c] = await Promise.all(ws.map((w) => computeWidget(srcs, w)))
    expect(a.value).toBe(1234)
    expect(b.model.groups.map((g) => g.key)).toEqual(['线索', '成交']) // 选项按库里的顺序
    expect(c.value).toBe(rows.filter((r) => r.props.p1 === 'b').length)
    // 不筛选的 3 页 + 筛选的 1 页
    expect(db.queries.filter((q) => !q.filter)).toHaveLength(3)
    expect(db.queries.filter((q) => q.filter)).toHaveLength(1)
    expect(db.queries.every((q) => q.limit === 500)).toBe(true)
  })
  it('按数字、日期排序的表格在页面里排，和别的部件共用查询；按选项排的交给服务器', async () => {
    const db = fakeDb()
    const srcs = srcsWith(db.handle)
    await computeWidget(srcs, { id: 'a', kind: 'kpi', source: { database: 'x' }, value: { op: 'count' } })
    const n = db.queries.length
    const t = await computeWidget(srcs, { id: 't', kind: 'table', source: { database: 'x', sort: [{ prop: '金额', dir: 'desc' }] }, limit: 5 })
    expect(db.queries.length).toBe(n)
    const amounts = rows.map((r) => r.props.p2).sort((x, y) => y - x)
    expect(t.table.rows.map((r) => r.props.p2)).toEqual(amounts.slice(0, 5))
    expect(t.table.total).toBe(1234)
    const d = await computeWidget(srcs, { id: 'd', kind: 'table', source: { database: 'x', sort: [{ prop: '日期', dir: 'asc' }] }, limit: 3 })
    expect(d.table.rows.map((r) => r.props.p3.start)).toEqual(['2026-11-01', '2026-11-01', '2026-11-01'])
    expect(db.queries.length).toBe(n)
    await computeWidget(srcs, { id: 's', kind: 'table', source: { database: 'x', sort: [{ prop: '阶段', dir: 'asc' }] }, limit: 3 })
    expect(db.queries.slice(n).every((q) => q.sort)).toBe(true)
    expect(db.queries.length).toBeGreaterThan(n)
  })
  it('库变了：攒 250ms 一起通知一次，缓存作废、下次重新查', async () => {
    vi.useFakeTimers()
    const db = fakeDb()
    const onChange = vi.fn()
    const srcs = srcsWith(db.handle, { onChange })
    await computeWidget(srcs, { id: 'a', kind: 'kpi', source: { database: 'x' }, value: { op: 'count' } })
    const n = db.queries.length
    db.change()
    db.change()
    db.change()
    await vi.advanceTimersByTimeAsync(300)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('database', 'x')
    await computeWidget(srcs, { id: 'a', kind: 'kpi', source: { database: 'x' }, value: { op: 'count' } })
    expect(db.queries.length).toBe(n * 2)
  })
  it('从行的 url 认出网页地址，拼“打开数据库”的链接', async () => {
    const srcs = srcsWith(fakeDb().handle)
    expect(await srcs.dbUrl('db 1')).toBe('https://oad.example/p/db%201')
  })
})
