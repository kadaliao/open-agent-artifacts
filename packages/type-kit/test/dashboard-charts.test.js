// 数据看板：自己画的 SVG 图表（types/dashboard/charts.js）——形状、间距、标签不挤、转义；导出的 CSV（export.js）。
import { describe, expect, it } from 'vitest'
import { barChart, columnChart, donutChart, hbarPath, labelStep, lineChart, seriesClass, sparkline, vbarPath, xLabels } from '../../../types/dashboard/charts.js'
import { csvCell, dashboardCsv, fileName, toCsv } from '../../../types/dashboard/export.js'
import { textWidth } from '../../../types/dashboard/format.js'

const parse = (svg) => new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
// 路径的外框：认 M L H V Q Z（柱子、条只用到这些）
const box = (d) => {
  const xs = []
  const ys = []
  let x = 0
  let y = 0
  for (const [, cmd, args] of d.matchAll(/([MLHVQZ])([^MLHVQZ]*)/g)) {
    const n = (args.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)
    if (cmd === 'H') x = n[0]
    else if (cmd === 'V') y = n[0]
    else if (cmd === 'M' || cmd === 'L') [x, y] = n
    else if (cmd === 'Q') [x, y] = n.slice(2)
    else continue
    xs.push(x)
    ys.push(y)
  }
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
}
const model = (labels, series, values, stacked = false) => ({ labels, series: series.map((name) => ({ name })), values, stacked })

describe('柱子的路径', () => {
  it('竖柱：数据端圆角、基线端方角；高度 0 不画；圆角不超过柱高', () => {
    const d = vbarPath(10, 100, 40, 20)
    expect(d.startsWith('M10,100V44Q10,40 14,40')).toBe(true)
    expect(box(d)).toEqual({ x0: 10, x1: 30, y0: 40, y1: 100 })
    expect(vbarPath(10, 100, 100, 20)).toBe('')
    expect(vbarPath(0, 100, 98, 20)).toContain('Q0,98 2,98') // 2px 高的柱，圆角 2
    expect(vbarPath(0, 100, 50, 20, 0)).toBe('M0,100V50H20V100Z')
    // 负数往下长：圆角在下面
    expect(box(vbarPath(0, 100, 140, 10))).toEqual({ x0: 0, x1: 10, y0: 100, y1: 140 })
  })
  it('横条', () => {
    expect(box(hbarPath(50, 150, 10, 14))).toEqual({ x0: 50, x1: 150, y0: 10, y1: 24 })
    expect(hbarPath(50, 50, 10, 14)).toBe('')
  })
  it('系列颜色类：前 8 个依次，“其他”灰', () => {
    expect([0, 1, 7, 8].map((i) => seriesClass(i))).toEqual(['s0', 's1', 's7', 's0'])
    expect(seriesClass(3, true)).toBe('so')
  })
})

describe('x 轴标签', () => {
  it('挤的时候隔几个画一个，最后一个总在，互不重叠，不出界', () => {
    const labels = Array.from({ length: 30 }, (_, i) => `11月${i + 1}日`)
    const xs = labels.map((_, i) => 40 + i * 12)
    const step = labelStep(labels, 12)
    expect(step).toBeGreaterThan(1)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg">${xLabels(labels, xs, step, 12 * step - 6, 30, 400, 200)}</svg>`
    const texts = [...parse(svg).querySelectorAll('text')]
    expect(texts[texts.length - 1].textContent).toBe('11月30日')
    const spans = texts.map((t) => {
      const x = Number(t.getAttribute('x'))
      const w = textWidth(t.textContent, 11)
      return [x - w / 2, x + w / 2]
    })
    for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBeGreaterThanOrEqual(spans[i - 1][1])
    expect(spans[0][0]).toBeGreaterThanOrEqual(30)
    expect(spans[spans.length - 1][1]).toBeLessThanOrEqual(400)
  })
  it('宽松时每个都画', () => {
    expect(labelStep(['a', 'b', 'c'], 80)).toBe(1)
  })
})

describe('柱状图（竖）', () => {
  const m = model(['李雷', '陈静', '赵强'], ['成交额'], [[1090000], [356000], [149000]])
  const c = columnChart(m, { width: 400, height: 220, fmt: { style: 'currency', currency: 'CNY' }, lang: 'zh', title: '各人<成交>' })
  const svg = parse(c.svg)
  it('一组一根细柱（≤ 24px），从基线长出来，高度和值成比例', () => {
    const bars = [...svg.querySelectorAll('path.mk')].map((p) => box(p.getAttribute('d')))
    expect(bars).toHaveLength(3)
    for (const b of bars) expect(b.x1 - b.x0).toBeLessThanOrEqual(24)
    const base = bars[0].y1
    for (const b of bars) expect(b.y1).toBe(base)
    const h = bars.map((b) => b.y1 - b.y0)
    expect(h[0] / h[1]).toBeCloseTo(1090000 / 356000, 1)
  })
  it('刻度整齐、紧凑写法；每组一块悬停区；标题转义', () => {
    expect([...svg.querySelectorAll('text.tick')].slice(0, 4).map((t) => t.textContent)).toEqual(['¥0', '¥50万', '¥100万', '¥150万'])
    expect(svg.querySelectorAll('rect.hit')).toHaveLength(3)
    expect(svg.getAttribute('aria-label')).toBe('各人<成交>')
    expect(c.svg).not.toContain('<成交>')
    expect([...svg.querySelectorAll('text.tick')].slice(4).map((t) => t.textContent)).toEqual(['李雷', '陈静', '赵强'])
  })
  it('堆叠：同一根柱子里块按系列往上叠，块之间留 2px', () => {
    const s = columnChart(model(['官网', '展会'], ['线索', '洽谈', '成交'], [[5, 3, 4], [2, 0, 1]], true), { width: 300 })
    const segs = [...parse(s.svg).querySelectorAll('path.mk[data-i="0"]')].map((p) => box(p.getAttribute('d')))
    expect(segs).toHaveLength(3)
    for (let k = 1; k < segs.length; k++) expect(segs[k - 1].y0 - segs[k].y1).toBeCloseTo(2, 5)
    // 值是 0 的系列不画
    expect(parse(s.svg).querySelectorAll('path.mk[data-i="1"]')).toHaveLength(2)
  })
  it('分组（不堆叠）：几个系列并排，不重叠', () => {
    const g = columnChart(model(['Q1', 'Q2'], ['今年', '去年'], [[10, 8], [12, 9]]), { width: 300 })
    const [a, b] = [...parse(g.svg).querySelectorAll('path.mk[data-i="0"]')].map((p) => box(p.getAttribute('d')))
    expect(b.x0 - a.x1).toBeGreaterThanOrEqual(2 - 1e-9)
  })
  it('负数往基线下面画', () => {
    const n = columnChart(model(['a', 'b'], ['x'], [[5], [-3]]), { width: 200 })
    const [p, q] = [...parse(n.svg).querySelectorAll('path.mk')].map((e) => box(e.getAttribute('d')))
    expect(q.y0).toBeCloseTo(p.y1, 5)
  })
})

describe('条形图（横）', () => {
  it('高度跟着组数走；长标签截短；条末写数', () => {
    const labels = ['一个特别特别特别特别特别长的客户名字', '短']
    const b = barChart(model(labels, ['x'], [[12345], [500]]), { width: 300, lang: 'zh' })
    expect(b.height).toBe(2 * 30 + 4)
    const svg = parse(b.svg)
    const lbl = [...svg.querySelectorAll('text.lbl')].map((t) => t.textContent)
    expect(lbl[0].endsWith('…')).toBe(true)
    expect(lbl[1]).toBe('短')
    expect([...svg.querySelectorAll('text.val')].map((t) => t.textContent)).toEqual(['1.2万', '500'])
    const bars = [...svg.querySelectorAll('path.mk')].map((p) => box(p.getAttribute('d')))
    expect(bars[0].x1).toBeGreaterThan(bars[1].x1)
    expect(bars[0].x1).toBeLessThanOrEqual(300)
  })
})

describe('折线、面积', () => {
  it('空值把线断开；只有一条线时线尾写数', () => {
    const l = lineChart(model(['a', 'b', 'c', 'd', 'e'], ['x'], [[1], [2], [null], [4], [5]]), { width: 300 })
    const svg = parse(l.svg)
    expect(svg.querySelectorAll('path.ln')).toHaveLength(2)
    expect(svg.querySelector('text.val').textContent).toBe('5')
    expect(svg.querySelectorAll('circle.end')).toHaveLength(1)
    expect(l.points[2][0]).toBeNull()
  })
  it('多条线：没有线尾数字，每条线一个端点', () => {
    const l = lineChart(model(['a', 'b'], ['x', 'y', 'z'], [[1, 2, 3], [2, 3, 4]]), { width: 300 })
    const svg = parse(l.svg)
    expect(svg.querySelector('text.val')).toBeNull()
    expect(svg.querySelectorAll('circle.end')).toHaveLength(3)
  })
  it('折线的数都离 0 很远时不从 0 开始，面积总从 0 开始', () => {
    const m = model(['a', 'b', 'c'], ['x'], [[95], [98], [101]])
    const ticks = (svg) => [...parse(svg).querySelectorAll('text.tick')].map((t) => t.textContent)
    expect(Number(ticks(lineChart(m, { width: 300 }).svg)[0])).toBeGreaterThan(0)
    expect(ticks(lineChart(m, { width: 300, area: true }).svg)[0]).toBe('0')
  })
  it('堆叠面积：后一个系列叠在前一个上面', () => {
    const l = lineChart(model(['a', 'b'], ['x', 'y'], [[1, 2], [3, 4]], true), { width: 300, area: true })
    expect(l.points[0][1].y0).toBeCloseTo(l.points[0][0].y, 5)
    expect(l.points[1][1].y).toBeLessThan(l.points[1][0].y)
    expect(parse(l.svg).querySelectorAll('path.area')).toHaveLength(2)
  })
})

describe('环形图、小折线', () => {
  it('每块一段弧，块之间有空隙；合计写在中间', () => {
    const d = donutChart([{ value: 7 }, { value: 6 }, { value: 0 }, { value: 4, other: true }], { size: 160, total: '17', caption: '合计' })
    const svg = parse(d.svg)
    const arcs = [...svg.querySelectorAll('path.mk')]
    expect(arcs.map((a) => a.getAttribute('class'))).toEqual(['mk s0', 'mk s1', 'mk so'])
    expect(svg.querySelector('.dn-total').textContent).toBe('17')
    expect(svg.querySelector('.dn-cap').textContent).toBe('合计')
  })
  it('只有一块：整圈；全是 0：只画底环', () => {
    expect(parse(donutChart([{ value: 3 }], { size: 100 }).svg).querySelectorAll('path.mk')).toHaveLength(1)
    const z = parse(donutChart([{ value: 0 }], { size: 100 }).svg)
    expect(z.querySelectorAll('path.mk')).toHaveLength(0)
    expect(z.querySelectorAll('circle.track')).toHaveLength(1)
  })
  it('sparkline：不到两个数不画；最后一个点按位置放（最高在顶上）', () => {
    expect(sparkline([1])).toBe('')
    expect(sparkline([null, 2])).toBe('')
    const s = sparkline([1, 3, 2, 5])
    expect(s).toContain('left:100%;top:0%')
    expect(s).toContain('preserveAspectRatio="none"')
    expect(sparkline([2, 2, 2])).toContain('top:50%')
  })
})

describe('CSV', () => {
  it('引号、逗号、换行；公式前加 \'；数字原样', () => {
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('说 "好"')).toBe('"说 ""好"""')
    expect(csvCell('一\n二')).toBe('"一\n二"')
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)")
    expect(csvCell('@cmd')).toBe("'@cmd")
    expect(csvCell('-3.5')).toBe('-3.5')
    expect(csvCell(-3.5)).toBe('-3.5')
    expect(csvCell(0.6666666666666666)).toBe('0.6666666666666666')
    expect(csvCell(null)).toBe('')
    expect(csvCell(NaN)).toBe('')
  })
  it('toCsv：带 BOM，CRLF', () => {
    expect(toCsv([['a', 'b'], [1, 2]])).toBe('﻿a,b\r\n1,2\r\n')
  })
  it('整张看板：长表（部件、分组、系列、值），KPI 一行一个数', () => {
    const csv = dashboardCsv(
      [
        { title: '近 7 天成交额', columns: ['项', '值'], rows: [['近 7 天成交额', 437000], ['比前 7 天', 426000]], long: true },
        { title: '各渠道', columns: ['渠道', '线索', '成交'], rows: [['官网', 5, 4]] },
        { title: '各人', columns: ['负责人', '求和 金额'], rows: [['李雷', 1090000]] },
        null,
        { title: '空的', columns: ['x'], rows: [] },
      ],
      'zh',
    )
    expect(csv.split('\r\n')).toEqual(['﻿部件,分组,系列,值', '近 7 天成交额,近 7 天成交额,,437000', '近 7 天成交额,比前 7 天,,426000', '各渠道,官网,线索,5', '各渠道,官网,成交,4', '各人,李雷,,1090000', ''])
    expect(dashboardCsv([], 'en').startsWith('﻿Widget,Group,Series,Value')).toBe(true)
  })
  it('文件名去掉不能用的字', () => {
    expect(fileName('销售/周报: 第 49 周?', 'png')).toBe('销售 周报 第 49 周.png')
    expect(fileName('', 'csv')).toBe('dashboard.csv')
  })
})
