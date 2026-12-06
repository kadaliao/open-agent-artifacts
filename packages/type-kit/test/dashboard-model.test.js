// 数据看板：内容检查、来源说明的文字、轻量 Markdown、排序和网格（types/dashboard/model.js）。
// 另外用内置模板和验收用的 fixture 走一遍检查：它们必须一个问题都没有。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkDoc, describeFilter, describeSource, describeValue, layoutRows, markdown, moveWidget, widgetProblem, widthOf } from '../../../types/dashboard/model.js'

// 测试从 packages/type-kit 跑（jsdom 环境里 import.meta.url 不是 file:）
const repo = join(process.cwd(), '../..')

const db = (extra = {}) => ({ id: 'a', kind: 'bar', source: { database: 'db1' }, groupBy: '负责人', ...extra })

describe('widgetProblem', () => {
  it('合格的部件', () => {
    expect(widgetProblem(db())).toBeNull()
    expect(widgetProblem({ id: 'k', kind: 'kpi', source: { collection: 'calls' }, value: { op: 'sum', prop: 'calls' } })).toBeNull()
    expect(widgetProblem({ id: 'n', kind: 'kpi', data: { value: 42 }, cite: { text: 'Q4 调研' } })).toBeNull()
    expect(widgetProblem({ id: 't', kind: 'text', text: 'hi' })).toBeNull()
    expect(widgetProblem({ id: 'tb', kind: 'table', source: { database: 'x' }, columns: ['名称'] })).toBeNull()
    expect(widgetProblem({ id: 'c', kind: 'line', data: { labels: ['a'], series: [{ name: 's', values: [1] }] }, cite: { text: 'x' } })).toBeNull()
  })
  it.each([
    ['不是对象', 1, /must be an object/],
    ['id 不对', { id: 'a b', kind: 'kpi' }, /id must be/],
    ['kind 不对', { id: 'a', kind: 'pie' }, /kind must be one of/],
    ['w 越界', db({ w: 13 }), /w must be an integer/],
    ['文字部件没有 text', { id: 'a', kind: 'text' }, /needs "text"/],
    ['没有来源', { id: 'a', kind: 'kpi' }, /every widget needs a source/],
    ['两种来源', { id: 'a', kind: 'kpi', source: { database: 'x' }, data: { value: 1 }, cite: { text: 'x' } }, /either "source" or "data"/],
    ['库和集合都写了', db({ source: { database: 'x', collection: 'y' } }), /pick one/],
    ['筛选写成了对象', db({ source: { database: 'x', filter: { 阶段: '成交' } } }), /source.filter must look like/],
    ['图表没有 groupBy', { id: 'a', kind: 'line', source: { database: 'x' } }, /needs "groupBy"/],
    ['求和没有属性', db({ value: { op: 'sum' } }), /needs value.prop/],
    ['占比没有 where', db({ value: { op: 'share' } }), /needs value.where/],
    ['不认识的聚合', db({ value: { op: 'median', prop: 'x' } }), /value.op must be one of/],
    ['bucket 不对', db({ bucket: 'year' }), /bucket must be one of/],
    ['直接写的数没有出处', { id: 'a', kind: 'kpi', data: { value: 1 } }, /needs "cite"/],
    ['出处是空的', { id: 'a', kind: 'kpi', data: { value: 1 }, cite: { text: ' ' } }, /needs "cite"/],
    ['KPI 的 data 没有 value', { id: 'a', kind: 'kpi', data: {}, cite: { text: 'x' } }, /needs data.value/],
    ['图表的 data 没有系列', { id: 'a', kind: 'bar', data: { labels: [] }, cite: { text: 'x' } }, /needs data.labels and data.series/],
    ['表格的 data 没有列', { id: 'a', kind: 'table', data: { rows: [] }, cite: { text: 'x' } }, /needs data.columns and data.rows/],
    ['对比没有来源', db({ compare: { label: 'x' } }), /compare needs/],
    ['目标不是数', db({ target: { value: '100' } }), /target must be/],
  ])('%s', (_, w, re) => {
    expect(widgetProblem(w)).toMatch(re)
  })
})

describe('checkDoc', () => {
  it('整份坏了：说清楚', () => {
    expect(checkDoc(null)).toMatchObject({ ok: false, error: expect.stringMatching(/JSON object/) })
    expect(checkDoc({ title: 'x' })).toMatchObject({ ok: false, error: '"widgets" must be an array' })
  })
  it('坏的部件单独记下来（下标 → 说明），id 重复也算', () => {
    const r = checkDoc({ title: 'x', widgets: [db(), { id: 'b', kind: 'kpi' }, db()] })
    expect(r.ok).toBe(true)
    expect([...r.problems.keys()]).toEqual([1, 2])
    expect(r.problems.get(2)).toBe('id "a" is used twice')
  })
  it('内置模板和验收的 fixture 没有问题', () => {
    const tpl = JSON.parse(readFileSync(join(repo, 'types/dashboard/template/content/dashboard.json'), 'utf8'))
    expect(checkDoc(tpl)).toEqual({ ok: true, problems: new Map() })
    const fx = JSON.parse(readFileSync(join(repo, 'apps/web/e2e-artifacts/fixtures/m4/dashboard.json'), 'utf8'))
    const r = checkDoc(fx.artifact.content)
    expect([...r.problems.entries()]).toEqual([])
    const kinds = new Set(fx.artifact.content.widgets.map((w) => w.kind))
    expect(fx.artifact.content.widgets.length).toBeGreaterThanOrEqual(6)
    expect(kinds).toEqual(new Set(['kpi', 'bar', 'line', 'area', 'donut', 'table', 'text']))
    const src = fx.artifact.content.widgets.map((w) => (w.source?.database ? 'database' : w.source?.collection ? 'collection' : w.cite ? 'cite' : 'text'))
    expect(new Set(src)).toEqual(new Set(['database', 'collection', 'cite', 'text']))
  })
  it('widthOf：没写用默认，越界夹住', () => {
    expect(widthOf({ kind: 'kpi' })).toBe(3)
    expect(widthOf({ kind: 'text' })).toBe(12)
    expect(widthOf({ kind: 'bar', w: 8 })).toBe(8)
    expect(widthOf({ kind: 'bar', w: 40 })).toBe(12)
    expect(widthOf({})).toBe(6)
  })
})

describe('来源说明', () => {
  it('筛选写成一句话（嵌套加括号，相对日期翻成词）', () => {
    const f = { op: 'and', items: [{ prop: '阶段', cond: 'eq', value: '成交' }, { op: 'or', items: [{ prop: '金额', cond: 'gt', value: 1000 }, { prop: '标签', cond: 'contains', value: '急' }] }] }
    expect(describeFilter(f, 'zh')).toBe('阶段 = 成交 且 (金额 > 1000 或 标签 包含 急)')
    expect(describeFilter(f, 'en')).toBe('阶段 = 成交 and (金额 > 1000 or 标签 contains 急)')
    expect(describeFilter({ prop: '签约日期', cond: 'is_within', value: 'past_6_days' }, 'zh')).toBe('签约日期 在过去 6 天内')
    expect(describeFilter({ prop: 'Close', cond: 'is_within', value: 'this_month' }, 'en')).toBe('Close within this month')
    expect(describeFilter({ prop: 'Close', cond: 'is_within', value: 'next_30_days' }, 'en')).toBe('Close within the next 30 days')
    expect(describeFilter({ prop: '签约日期', cond: 'lte', value: 'one_week_ago' }, 'zh')).toBe('签约日期 ≤ 一周前')
    expect(describeFilter({ prop: '负责人', cond: 'empty' }, 'zh')).toBe('负责人 为空')
    expect(describeFilter({ prop: '已付款', cond: 'checked' }, 'en')).toBe('已付款 is checked')
    expect(describeFilter({ prop: '阶段', cond: 'eq', value: ['成交', '洽谈'] }, 'zh')).toBe('阶段 = 成交、洽谈')
    expect(describeFilter({ prop: 'd', cond: 'gte', value: { start: '2026-12-01' } }, 'zh')).toBe('d ≥ 2026-12-01')
    expect(describeFilter(undefined)).toBe('')
  })
  it('聚合写成词', () => {
    expect(describeValue({ op: 'sum', prop: '金额' }, 'zh')).toBe('求和 金额')
    expect(describeValue(undefined, 'en')).toBe('Count of rows')
    expect(describeValue({ op: 'avg', prop: 'Score' }, 'en')).toBe('Average of Score')
    expect(describeValue({ op: 'share', where: { op: 'and', items: [{ prop: '阶段', cond: 'eq', value: '成交' }] } }, 'zh')).toBe('占比（阶段 = 成交 的行）')
  })
  it('整句：库名、视图、筛选、聚合、分组、行数', () => {
    const w = { kind: 'bar', source: { database: 'x', view: 'v1', filter: { op: 'and', items: [{ prop: '阶段', cond: 'eq', value: '成交' }] } }, value: { op: 'sum', prop: '金额' }, groupBy: '负责人' }
    expect(describeSource(w, { kind: 'database', name: '销售线索', viewName: '本季度', rows: 37 }, 'zh').join(' · ')).toBe('来自数据库「销售线索」 · 视图「本季度」 · 筛选 阶段 = 成交 · 求和 金额 · 按 负责人 分组 · 37 行')
    const c = { kind: 'line', source: { collection: 'calls' }, value: { op: 'count' }, groupBy: 'week', bucket: 'week', series: 'rep' }
    expect(describeSource(c, { kind: 'collection', name: 'calls', rows: 1 }, 'en').join(' · ')).toBe('From this artifact\'s data “calls” · Count of rows · Grouped by week (by week) · Split by rep · 1 row')
    const t = { kind: 'table', source: { database: 'x' } }
    expect(describeSource(t, { kind: 'database', name: '客户反馈' }, 'zh')).toEqual(['来自数据库「客户反馈」'])
  })
})

describe('markdown', () => {
  it('段落、标题、列表、粗体、斜体、代码、链接', () => {
    expect(markdown('第一段\n接着\n\n第二段')).toBe('<p>第一段<br>接着</p><p>第二段</p>')
    expect(markdown('### 口径\n- **成交额**按签约日\n- *含*未回款')).toBe('<h4>口径</h4><ul><li><strong>成交额</strong>按签约日</li><li><em>含</em>未回款</li></ul>')
    expect(markdown('1. 一\n2. 二')).toBe('<ol><li>一</li><li>二</li></ol>')
    expect(markdown('看 `a*b*c` 和 [文档](https://example.com/a?b=1)')).toBe('<p>看 <code>a*b*c</code> 和 <a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer">文档</a></p>')
  })
  it('不认 HTML，不认 javascript: 链接', () => {
    expect(markdown('<img src=x onerror=alert(1)>')).toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p>')
    expect(markdown('[x](javascript:alert(1))')).not.toContain('href')
    expect(markdown('[x](https://a.com/"onmouseover="alert(1))')).not.toContain('" onmouseover')
  })
})

describe('排序和网格', () => {
  const ws = ['a', 'b', 'c', 'd'].map((id) => ({ id, kind: 'kpi' }))
  it('moveWidget', () => {
    expect(moveWidget(ws, 'a', 2).map((w) => w.id)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveWidget(ws, 'd', 0).map((w) => w.id)).toEqual(['d', 'a', 'b', 'c'])
    expect(moveWidget(ws, 'b', 99).map((w) => w.id)).toEqual(['a', 'c', 'd', 'b'])
    expect(moveWidget(ws, 'zz', 0)).toBe(ws)
  })
  it('layoutRows：放不下就换行；手机上一行一个', () => {
    const l = layoutRows([{ id: 'a', kind: 'kpi' }, { id: 'b', kind: 'bar', w: 8 }, { id: 'c', kind: 'bar', w: 5 }, { id: 'd', kind: 'text' }])
    expect(l.map((x) => [x.id, x.row, x.col])).toEqual([
      ['a', 0, 0],
      ['b', 0, 3],
      ['c', 1, 0],
      ['d', 2, 0],
    ])
    expect(layoutRows(ws, 1).map((x) => x.row)).toEqual([0, 1, 2, 3])
  })
})
