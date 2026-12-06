// 数据看板：取值、作品数据的筛选和排序、聚合、分组（types/dashboard/agg.js）。
import { describe, expect, it } from 'vitest'
import {
  EMPTY,
  OTHER,
  aggregate,
  buildGroups,
  donutSlices,
  findProp,
  getter,
  groupsFromData,
  limitGroups,
  matchFilter,
  sortRows,
  toNum,
  trendValues,
} from '../../../types/dashboard/agg.js'

// 库的表结构和行（Database.schema() / query() 给的样子：选项存 id，日期是 { start }）
const schema = {
  props: [
    { key: 'title', name: '名称', type: 'title' },
    { key: 'stage', name: '阶段', type: 'select', options: [{ id: 'o1', name: '线索' }, { id: 'o2', name: '洽谈' }, { id: 'o3', name: '成交' }] },
    { key: 'amt', name: '金额', type: 'number' },
    { key: 'tags', name: '标签', type: 'multi_select', options: { options: [{ id: 't1', name: '急' }, { id: 't2', name: '大客户' }] } },
    { key: 'date', name: '签约日期', type: 'date' },
    { key: 'owner', name: '负责人', type: 'person' },
    { key: 'paid', name: '已付款', type: 'checkbox' },
    { key: 'ct', name: '创建时间', type: 'created_time' },
    { key: 'region', name: 'Region', type: 'text' },
  ],
}
const rows = [
  { id: 'r1', title: 'A', props: { stage: 'o3', amt: 100, tags: ['t1'], date: { start: '2026-11-02' }, owner: ['user:u1'], paid: true, region: 'North' } },
  { id: 'r2', title: 'B', props: { stage: 'o3', amt: 300, tags: ['t1', 't2'], date: { start: '2026-11-04' }, owner: ['user:u2'], paid: false, region: 'South' } },
  { id: 'r3', title: 'C', props: { stage: 'o1', amt: 50, tags: [], date: null, owner: [], region: 'North' } },
  { id: 'r4', title: 'D', props: { stage: 'o2', amt: '1,200', tags: ['t2'], date: { start: '2026-11-17' }, region: 'East' } },
  { id: 'r5', title: 'E', props: { stage: null, amt: null, region: ' North ' } },
]
const people = new Map([
  ['u1', '王芳'],
  ['u2', '李雷'],
])
const gdb = (ref) => getter(schema, ref, { people })
const keys = (m) => m.groups.map((g) => g.key)

// 作品数据的行（{ id, data, created_at }）
const calls = [
  { id: 'c1', data: { week: '2026-11-02', rep: 'Ana', calls: 40, done: true }, created_at: 1 },
  { id: 'c2', data: { week: '2026-11-02', rep: 'Bo', calls: 25, done: false }, created_at: 2 },
  { id: 'c3', data: { week: '2026-11-09', rep: 'Ana', calls: 55, tags: ['vip', 'new'] }, created_at: 3 },
  { id: 'c4', data: { week: '2026-11-16', rep: 'bo', calls: 30, note: '' }, created_at: 4 },
  { id: 'c5', data: { week: '2026-11-16', rep: 'Cy', calls: '12' }, created_at: 5 },
]
const gcol = (ref) => getter(null, ref)

describe('取值', () => {
  it('findProp：按名字、key、不分大小写', () => {
    expect(findProp(schema, '金额').key).toBe('amt')
    expect(findProp(schema, 'amt').name).toBe('金额')
    expect(findProp(schema, ' region ').key).toBe('region')
    expect(findProp(schema, '没有')).toBeNull()
    expect(findProp(null, '金额')).toBeNull()
  })
  it('库：选项 id 换成名字，多选、人、勾选、数字、日期、标题', () => {
    expect(gdb('阶段').type).toBe('option')
    expect(gdb('阶段').options).toEqual(['线索', '洽谈', '成交'])
    expect(rows.map(gdb('阶段').get)).toEqual(['成交', '成交', '线索', '洽谈', null])
    expect(gdb('标签').get(rows[1])).toEqual(['急', '大客户'])
    expect(gdb('标签').get(rows[4])).toEqual([])
    expect(gdb('负责人').get(rows[0])).toEqual(['王芳'])
    expect(gdb('已付款').get(rows[0])).toBe(true)
    expect(gdb('已付款').get(rows[2])).toBe(false)
    expect(gdb('金额').get(rows[3])).toBe(1200)
    expect(gdb('金额').get(rows[4])).toBeNull()
    expect(gdb('签约日期').get(rows[0])).toEqual({ start: '2026-11-02' })
    expect(gdb('名称').get(rows[1])).toBe('B')
    expect(gdb('不存在')).toBeNull()
  })
  it('库：认不出的选项 id 原样给出', () => {
    expect(gdb('阶段').get({ props: { stage: 'zzz' } })).toBe('zzz')
  })
  it('作品数据：data 里的字段；created_at 是行的时间', () => {
    expect(gcol('calls').get(calls[0])).toBe(40)
    expect(gcol('nope').get(calls[0])).toBeNull()
    expect(gcol('created_at').type).toBe('date')
    expect(gcol('created_at').get({ created_at: Date.UTC(2026, 10, 2, 12) }).start).toMatch(/^2026-11-02/)
  })
  it('toNum', () => {
    expect(toNum('1,234.5')).toBe(1234.5)
    expect(toNum('')).toBeNull()
    expect(toNum('abc')).toBeNull()
    expect(toNum(true)).toBe(1)
    expect(toNum(Infinity)).toBeNull()
  })
})

describe('作品数据的筛选（和库的筛选同一种写法）', () => {
  const ids = (f) => calls.filter((r) => matchFilter(f, r, gcol)).map((r) => r.id)
  it('eq 不分大小写；neq；and / or 嵌套', () => {
    expect(ids({ op: 'and', items: [{ prop: 'rep', cond: 'eq', value: 'bo' }] })).toEqual(['c2', 'c4'])
    expect(ids({ op: 'and', items: [{ prop: 'rep', cond: 'neq', value: 'Ana' }] })).toEqual(['c2', 'c4', 'c5'])
    expect(
      ids({
        op: 'or',
        items: [
          { prop: 'rep', cond: 'eq', value: 'Cy' },
          { op: 'and', items: [{ prop: 'rep', cond: 'eq', value: 'Ana' }, { prop: 'calls', cond: 'gt', value: 50 }] },
        ],
      }),
    ).toEqual(['c3', 'c5'])
  })
  it('数字、日期的大小；字符串数字也按数字比', () => {
    expect(ids({ op: 'and', items: [{ prop: 'calls', cond: 'gte', value: 30 }] })).toEqual(['c1', 'c3', 'c4'])
    expect(ids({ op: 'and', items: [{ prop: 'calls', cond: 'lt', value: 20 }] })).toEqual(['c5'])
    expect(ids({ op: 'and', items: [{ prop: 'week', cond: 'gte', value: '2026-11-09' }] })).toEqual(['c3', 'c4', 'c5'])
    expect(ids({ op: 'and', items: [{ prop: 'week', cond: 'lt', value: { start: '2026-11-09' } }] })).toEqual(['c1', 'c2'])
  })
  it('包含、开头是、为空、勾选、数组', () => {
    expect(ids({ op: 'and', items: [{ prop: 'rep', cond: 'contains', value: 'O' }] })).toEqual(['c2', 'c4'])
    expect(ids({ op: 'and', items: [{ prop: 'rep', cond: 'starts_with', value: 'a' }] })).toEqual(['c1', 'c3'])
    expect(ids({ op: 'and', items: [{ prop: 'tags', cond: 'contains', value: 'vip' }] })).toEqual(['c3'])
    expect(ids({ op: 'and', items: [{ prop: 'tags', cond: 'eq', value: 'new' }] })).toEqual(['c3'])
    expect(ids({ op: 'and', items: [{ prop: 'note', cond: 'empty' }] })).toEqual(['c1', 'c2', 'c3', 'c4', 'c5'])
    expect(ids({ op: 'and', items: [{ prop: 'tags', cond: 'not_empty' }] })).toEqual(['c3'])
    expect(ids({ op: 'and', items: [{ prop: 'done', cond: 'checked' }] })).toEqual(['c1'])
    expect(ids({ op: 'and', items: [{ prop: 'done', cond: 'unchecked' }] })).toEqual(['c2', 'c3', 'c4', 'c5'])
    expect(ids({ op: 'and', items: [{ prop: 'done', cond: 'eq', value: false }] })).toEqual(['c2', 'c3', 'c4', 'c5'])
  })
  it('没有筛选、空的组：都算对上', () => {
    expect(ids(undefined)).toHaveLength(5)
    expect(ids({ op: 'and', items: [] })).toHaveLength(5)
  })
  it('不认识的条件、库里没有的属性：报错（部件上显示）', () => {
    expect(() => ids({ op: 'and', items: [{ prop: 'rep', cond: 'is_within', value: 'past_week' }] })).toThrow(expect.objectContaining({ code: 'bad_filter' }))
    expect(() => rows.filter((r) => matchFilter({ op: 'and', items: [{ prop: '没有', cond: 'eq', value: 1 }] }, r, gdb))).toThrow(expect.objectContaining({ code: 'no_prop', prop: '没有' }))
  })
  it('排序：数字倒序，空的在最后；多个键', () => {
    expect(sortRows(calls, [{ prop: 'calls', dir: 'desc' }], gcol).map((r) => r.id)).toEqual(['c3', 'c1', 'c4', 'c2', 'c5'])
    expect(sortRows(rows, { prop: '金额' }, gdb).map((r) => r.id)).toEqual(['r3', 'r1', 'r2', 'r4', 'r5'])
    expect(sortRows(calls, [{ prop: 'week', dir: 'desc' }, { prop: 'calls' }], gcol).map((r) => r.id)).toEqual(['c5', 'c4', 'c3', 'c2', 'c1'])
  })
})

describe('aggregate', () => {
  const amt = gdb('金额')
  it('count：行数；带属性时只数非空的', () => {
    expect(aggregate(rows, { op: 'count' })).toBe(5)
    expect(aggregate(rows, { op: 'count', prop: '金额' }, amt)).toBe(4)
    expect(aggregate([], { op: 'count' })).toBe(0)
  })
  it('sum / avg / min / max：跳过空值；没有数时 sum 是 0，其余是空', () => {
    expect(aggregate(rows, { op: 'sum' }, amt)).toBe(1650)
    expect(aggregate(rows, { op: 'avg' }, amt)).toBe(412.5)
    expect(aggregate(rows, { op: 'min' }, amt)).toBe(50)
    expect(aggregate(rows, { op: 'max' }, amt)).toBe(1200)
    expect(aggregate([rows[4]], { op: 'sum' }, amt)).toBe(0)
    expect(aggregate([rows[4]], { op: 'avg' }, amt)).toBeNull()
    expect(aggregate([], { op: 'max' }, amt)).toBeNull()
  })
  it('distinct：多选拆开数，去掉空白', () => {
    expect(aggregate(rows, { op: 'distinct' }, gdb('Region'))).toBe(3)
    expect(aggregate(rows, { op: 'distinct' }, gdb('标签'))).toBe(2)
    expect(aggregate(rows, { op: 'distinct' })).toBe(5)
  })
  it('share：在 match 里的行占多少', () => {
    expect(aggregate(rows, { op: 'share' }, null, new Set(['r1', 'r2']))).toBe(0.4)
    expect(aggregate([], { op: 'share' }, null, new Set())).toBeNull()
  })
  it('不认识的聚合报错', () => {
    expect(() => aggregate(rows, { op: 'median' }, amt)).toThrow(expect.objectContaining({ code: 'bad_op' }))
  })
})

describe('buildGroups', () => {
  it('选项按库里的顺序，空值那组在最后', () => {
    const m = buildGroups(rows, { groupBy: '阶段' }, gdb)
    expect(m.keyType).toBe('option')
    expect(keys(m)).toEqual(['线索', '洽谈', '成交', EMPTY])
    expect(m.groups.map((g) => g.total)).toEqual([1, 1, 2, 1])
    expect(m.groups[2].rows[0].map((r) => r.id)).toEqual(['r1', 'r2'])
  })
  it('文字默认按值从大到小；去掉首尾空白再分', () => {
    const m = buildGroups(rows, { groupBy: 'Region', value: { op: 'sum', prop: '金额' } }, gdb)
    expect(keys(m)).toEqual(['East', 'South', 'North'])
    expect(m.groups.map((g) => g.total)).toEqual([1200, 300, 150])
  })
  it('sort：value-asc、label-asc、label-desc', () => {
    const spec = { groupBy: 'Region', value: { op: 'sum', prop: '金额' } }
    expect(keys(buildGroups(rows, { ...spec, sort: 'value-asc' }, gdb))).toEqual(['North', 'South', 'East'])
    expect(keys(buildGroups(rows, { ...spec, sort: 'label-asc' }, gdb))).toEqual(['East', 'North', 'South'])
    expect(keys(buildGroups(rows, { ...spec, sort: 'label-desc' }, gdb))).toEqual(['South', 'North', 'East'])
    expect(keys(buildGroups(rows, { groupBy: '阶段', sort: 'label-desc' }, gdb))[0]).toBe(EMPTY)
  })
  it('多选：一行算进它的每个选项', () => {
    const m = buildGroups(rows, { groupBy: '标签' }, gdb)
    expect(keys(m)).toEqual(['急', '大客户', EMPTY])
    expect(m.groups.map((g) => g.total)).toEqual([2, 2, 2])
  })
  it('日期按周分桶，补上中间空的周（计数补 0、平均补空），没有日期的行单独数', () => {
    const m = buildGroups(rows, { groupBy: '签约日期', bucket: 'week' }, gdb)
    expect(m.keyType).toBe('date')
    expect(m.bucket).toBe('week')
    expect(keys(m)).toEqual(['2026-11-02', '2026-11-09', '2026-11-16'])
    expect(m.groups.map((g) => g.total)).toEqual([2, 0, 1])
    expect(m.undated).toBe(2)
    const a = buildGroups(rows, { groupBy: '签约日期', bucket: 'week', value: { op: 'avg', prop: '金额' } }, gdb)
    expect(a.groups.map((g) => g.total)).toEqual([200, null, 1200])
    const f = buildGroups(rows, { groupBy: '签约日期', bucket: 'week', fill: false }, gdb)
    expect(keys(f)).toEqual(['2026-11-02', '2026-11-16'])
  })
  it('作品数据：日期字符串也能按月分桶', () => {
    const m = buildGroups(calls, { groupBy: 'week', bucket: 'month', value: { op: 'sum', prop: 'calls' } }, gcol)
    expect(keys(m)).toEqual(['2026-11'])
    expect(m.groups[0].total).toBe(162)
  })
  it('系列：每组每个系列一个值，系列按名字排（颜色不跟着排名变），总数是整组的', () => {
    const m = buildGroups(rows, { groupBy: '阶段', series: 'Region', value: { op: 'sum', prop: '金额' } }, gdb)
    expect(m.series.map((s) => s.key)).toEqual(['East', 'North', 'South'])
    const won = m.groups.find((g) => g.key === '成交')
    expect(won.values).toEqual([0, 100, 300])
    expect(won.total).toBe(400)
    const c = buildGroups(calls, { groupBy: 'week', bucket: 'week', series: 'rep', value: { op: 'sum', prop: 'calls' } }, gcol)
    expect(c.series.map((s) => s.key)).toEqual(['Ana', 'bo', 'Bo', 'Cy'])
  })
  it('系列最多 8 个，多的并成“其他”', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: 'x' + i, data: { g: 'a', s: 'S' + String(i).padStart(2, '0'), v: i < 3 ? 10 : 1 } }))
    many.push({ id: 'y', data: { g: 'a', s: 'S00', v: 5 } })
    const m = buildGroups(many, { groupBy: 'g', series: 's', value: { op: 'sum', prop: 'v' } }, gcol)
    expect(m.series).toHaveLength(8)
    expect(m.series[7].key).toBe(OTHER)
    expect(m.series[0].key).toBe('S00') // 行数最多的留下，按名字排
    const g = m.groups[0]
    expect(g.values.reduce((a, b) => a + b, 0)).toBe(g.total)
    expect(g.total).toBe(10 * 3 + 9 + 5)
  })
  it('limit：前 N 组；other 把剩下的并成“其他”；日期留最近的 N 个', () => {
    const spec = { groupBy: 'Region', value: { op: 'sum', prop: '金额' } }
    const a = buildGroups(rows, { ...spec, limit: 2 }, gdb)
    expect(keys(a)).toEqual(['East', 'South'])
    expect(a.hidden).toBe(1)
    const b = buildGroups(rows, { ...spec, limit: 2, other: true }, gdb)
    expect(keys(b)).toEqual(['East', OTHER])
    expect(b.groups[1].total).toBe(450)
    expect(b.groups[1].folded).toBe(2)
    expect(b.hidden).toBe(0)
    const d = buildGroups(rows, { groupBy: '签约日期', bucket: 'week', limit: 2 }, gdb)
    expect(keys(d)).toEqual(['2026-11-09', '2026-11-16'])
  })
  it('share：每组里在 match 里的比例', () => {
    const m = buildGroups(rows, { groupBy: 'Region', value: { op: 'share' }, sort: 'label-asc' }, gdb, new Set(['r1', 'r4']))
    expect(m.groups.map((g) => [g.key, g.total])).toEqual([
      ['East', 1],
      ['North', 1 / 3],
      ['South', 0],
    ])
  })
  it('属性不存在：报错，带上属性名', () => {
    expect(() => buildGroups(rows, { groupBy: '负责' }, gdb)).toThrow(expect.objectContaining({ code: 'no_prop', prop: '负责' }))
    expect(() => buildGroups(rows, { groupBy: '阶段', value: { op: 'sum', prop: '金' } }, gdb)).toThrow(expect.objectContaining({ code: 'no_prop' }))
  })
  it('人：按名字分组', () => {
    expect(keys(buildGroups(rows, { groupBy: '负责人', sort: 'label-asc' }, gdb))).toEqual(['李雷', '王芳', EMPTY])
  })
  it('勾选：是在前', () => {
    const m = buildGroups(rows, { groupBy: '已付款' }, gdb)
    expect(keys(m)).toEqual(['true', 'false'])
    expect(m.groups.map((g) => g.total)).toEqual([1, 4])
  })
})

describe('直接写的数、环形图、趋势', () => {
  it('groupsFromData：标签和系列；YYYY-MM 当月份', () => {
    const m = groupsFromData({ labels: ['2026-01', '2026-02'], series: [{ name: '新用户', values: [10, 12] }, { name: '回流', values: [3, null] }] })
    expect(m.keyType).toBe('date')
    expect(m.bucket).toBe('month')
    expect(m.groups.map((g) => g.total)).toEqual([13, 12])
    expect(m.groups[1].values).toEqual([12, null])
    expect(m.series.map((s) => s.name)).toEqual(['新用户', '回流'])
    const t = groupsFromData({ labels: ['华东', '华南'], series: [{ name: 'x', values: [1, 2] }] })
    expect(t.keyType).toBe('text')
    expect(limitGroups(t, 1).groups).toHaveLength(1)
    expect(limitGroups(t, 1).hidden).toBe(1)
    expect(groupsFromData({}).groups).toEqual([])
  })
  it('donutSlices：去掉 ≤ 0 的，最多 6 块，多的并成“其他”', () => {
    const g = (key, total) => ({ key, total, values: [total], rows: [[]], all: [] })
    const r = donutSlices([g('a', 5), g('b', 0), g('c', -1), g('d', 3)])
    expect(r.slices.map((s) => s.key)).toEqual(['a', 'd'])
    expect(r.dropped).toBe(2)
    const many = donutSlices(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((k, i) => g(k, 10 - i)))
    expect(many.slices).toHaveLength(6)
    expect(many.slices[5].key).toBe(OTHER)
    expect(many.slices[5].total).toBe(5 + 4 + 3)
    expect(many.slices[5].folded).toBe(3)
  })
  it('trendValues：按周，留最近 n 个，不要空日期', () => {
    const t = trendValues(rows, { value: { op: 'sum', prop: '金额' }, groupBy: '签约日期', bucket: 'week' }, gdb, undefined, 2)
    expect(t).toEqual([
      { key: '2026-11-09', value: 0 },
      { key: '2026-11-16', value: 1200 },
    ])
  })
})
