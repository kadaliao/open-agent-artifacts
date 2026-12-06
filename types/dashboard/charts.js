// 数据看板：图表都自己用 SVG 画（柱状、条形、折线、面积、环形、小折线）。只出 SVG 文本和几何信息，不碰 DOM、不挂事件；
// 悬停、点开由 app.js 按 data-i（第几组）、data-s（第几个系列）处理。颜色走 CSS 类（s0…s7、so），亮暗由 dashboard.css 定。
// 做法照 dataviz 的规矩：细柱（≤ 24px）、数据端 4px 圆角、基线端方角；相邻的块之间 2px 空隙；线 2px；端点 8px 带 2px 底色圈；
// 网格线是细实线、颜色很淡；刻度取整（1 / 2 / 2.5 / 5 × 10^n），≥ 1 万用紧凑写法；文字只用文字色，不用系列色。
// 单元测试见 packages/type-kit/test/dashboard-charts.test.js。
import { ellipsize, formatTicks, formatValue, niceTicks, textWidth } from './format.js'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const n2 = (v) => Math.round(v * 100) / 100
const TICK = 11 // 刻度、标签的字号
const BAR_MAX = 24
const RADIUS = 4
const GAP = 2

/** 系列的颜色类：前 8 个按顺序，“其他”是灰的 */
export const seriesClass = (s, isOther) => (isOther ? 'so' : `s${s % 8}`)

/** 竖柱（data end 在上或下）：基线端方角，数据端圆角 */
export function vbarPath(x, y0, y1, w, r = RADIUS) {
  const h = Math.abs(y1 - y0)
  r = Math.max(0, Math.min(r, h, w / 2))
  if (h <= 0) return ''
  if (r === 0) return `M${n2(x)},${n2(y0)}V${n2(y1)}H${n2(x + w)}V${n2(y0)}Z`
  const up = y1 < y0
  const yr = up ? y1 + r : y1 - r
  return `M${n2(x)},${n2(y0)}V${n2(yr)}Q${n2(x)},${n2(y1)} ${n2(x + r)},${n2(y1)}H${n2(x + w - r)}Q${n2(x + w)},${n2(y1)} ${n2(x + w)},${n2(yr)}V${n2(y0)}Z`
}

/** 横条（数据端在右或左） */
export function hbarPath(x0, x1, y, h, r = RADIUS) {
  const w = Math.abs(x1 - x0)
  r = Math.max(0, Math.min(r, w, h / 2))
  if (w <= 0) return ''
  if (r === 0) return `M${n2(x0)},${n2(y)}H${n2(x1)}V${n2(y + h)}H${n2(x0)}Z`
  const right = x1 > x0
  const xr = right ? x1 - r : x1 + r
  return `M${n2(x0)},${n2(y)}H${n2(xr)}Q${n2(x1)},${n2(y)} ${n2(x1)},${n2(y + r)}V${n2(y + h - r)}Q${n2(x1)},${n2(y + h)} ${n2(xr)},${n2(y + h)}H${n2(x0)}Z`
}

/** 值的范围（堆叠时按正负分别累加） */
function extent(values, stacked) {
  let lo = 0
  let hi = 0
  for (const row of values) {
    if (stacked) {
      let p = 0
      let q = 0
      for (const v of row) if (typeof v === 'number') v >= 0 ? (p += v) : (q += v)
      hi = Math.max(hi, p)
      lo = Math.min(lo, q)
    } else for (const v of row) if (typeof v === 'number') (hi = Math.max(hi, v)), (lo = Math.min(lo, v))
  }
  return [lo, hi]
}

/** x 轴标签隔几个显示一个才不挤 */
export function labelStep(labels, band, size = TICK) {
  const widest = Math.max(0, ...labels.map((l) => textWidth(l, size)))
  return Math.max(1, Math.ceil((widest + 10) / Math.max(1, band)))
}

/**
 * x 轴标签：每 step 个取一个，从最后一个往前排（最近的日期总在）；
 * 贴边的往里挪，挪完和右边那个挤了就不画。
 */
export function xLabels(labels, xs, step, room, minX, maxX, y) {
  let s = ''
  let prev = Infinity
  for (let i = labels.length - 1; i >= 0; i--) {
    if ((labels.length - 1 - i) % step !== 0) continue
    const text = ellipsize(labels[i], room, TICK)
    const w = Math.min(textWidth(text, TICK), room)
    const x = Math.max(minX + w / 2, Math.min(maxX - w / 2, xs[i]))
    if (x + w / 2 > prev - 8) continue
    prev = x - w / 2
    s = `<text class="tick" x="${n2(x)}" y="${n2(y)}" text-anchor="middle">${esc(text)}</text>` + s
  }
  return s
}

function svgOpen(width, height, label) {
  return `<svg class="chart" width="${n2(width)}" height="${n2(height)}" viewBox="0 0 ${n2(width)} ${n2(height)}" role="img" aria-label="${esc(label ?? '')}" xmlns="http://www.w3.org/2000/svg">`
}

function yAxis(t, labels, y, left, right, width) {
  let s = ''
  t.ticks.forEach((v, i) => {
    const yy = n2(y(v))
    s += `<line class="${v === 0 ? 'base' : 'gl'}" x1="${left}" x2="${n2(width - right)}" y1="${yy}" y2="${yy}"/>`
    s += `<text class="tick" x="${left - 8}" y="${n2(yy + 3.5)}" text-anchor="end">${esc(labels[i])}</text>`
  })
  return s
}

/**
 * 柱状图（竖的）。m: { labels, series: [{ name, other? }], values: [组][系列], stacked }
 * o: { width, height, fmt, lang, title }
 * 返回 { svg, height, band, xs（每组中心的 x）, plot }
 */
export function columnChart(m, o) {
  const { width, height = 220, fmt = {}, lang = 'zh' } = o
  const n = m.labels.length
  const S = m.series.length
  const [lo, hi] = extent(m.values, m.stacked)
  const t = niceTicks(lo, hi, height < 180 ? 3 : 4)
  const tl = formatTicks(t.ticks, fmt, lang)
  const left = Math.ceil(Math.max(...tl.map((s) => textWidth(s, TICK)))) + 12
  const right = 6
  const top = 8
  const bottom = 24
  const pw = Math.max(10, width - left - right)
  const ph = Math.max(10, height - top - bottom)
  const y = (v) => top + ph - ((v - t.min) / (t.max - t.min || 1)) * ph
  const band = pw / Math.max(1, n)
  const xs = m.labels.map((_, i) => left + band * i + band / 2)
  let s = svgOpen(width, height, o.title) + yAxis(t, tl, y, left, right, width)
  const y0 = y(0)
  let marks = ''
  const grouped = !m.stacked && S > 1
  const inner = grouped ? Math.min(band * 0.8, S * 16 + (S - 1) * GAP) : 0
  const each = grouped ? Math.max(1, (inner - (S - 1) * GAP) / S) : 0
  const bw = Math.max(1, Math.min(BAR_MAX, band * 0.62))
  m.values.forEach((row, i) => {
    if (m.stacked) {
      // 正的往上叠、负的往下叠；最外面那块圆角，块之间 2px 空隙
      let p = 0
      let q = 0
      const segs = []
      row.forEach((v, si) => {
        if (typeof v !== 'number' || v === 0) return
        const from = v > 0 ? p : q
        const to = from + v
        if (v > 0) p = to
        else q = to
        segs.push({ si, from, to, pos: v > 0 })
      })
      const lastPos = segs.filter((g) => g.pos).pop()
      const lastNeg = segs.filter((g) => !g.pos).pop()
      const x = xs[i] - bw / 2
      for (const g of segs) {
        // 不在基线上的块，靠基线那头让出 2px
        const a = y(g.from) + (g.from !== 0 ? (g.pos ? -GAP : GAP) : 0)
        const b = y(g.to)
        if (g.pos ? a <= b : a >= b) continue
        const d = vbarPath(x, a, b, bw, g === lastPos || g === lastNeg ? RADIUS : 0)
        if (d) marks += `<path class="mk ${seriesClass(g.si, m.series[g.si].other)}" data-i="${i}" data-s="${g.si}" d="${d}"/>`
      }
    } else {
      row.forEach((v, si) => {
        if (typeof v !== 'number' || v === 0) return
        const x = grouped ? xs[i] - inner / 2 + si * (each + GAP) : xs[i] - bw / 2
        const d = vbarPath(x, y0, y(v), grouped ? each : bw)
        if (d) marks += `<path class="mk ${seriesClass(si, m.series[si].other)}" data-i="${i}" data-s="${si}" d="${d}"/>`
      })
    }
  })
  s += marks
  // x 轴标签：挤的时候隔几个显示一个（日期从最后一个往前数，最近的总在）
  const step = labelStep(m.labels, band)
  s += xLabels(m.labels, xs, step, band * step - 6, left, width - right, top + ph + 16)
  // 悬停区：整列
  m.labels.forEach((_, i) => {
    s += `<rect class="hit" data-i="${i}" x="${n2(left + band * i)}" y="${top}" width="${n2(band)}" height="${n2(ph)}"/>`
  })
  return { svg: s + '</svg>', height, band, xs, plot: { left, top, width: pw, height: ph } }
}

/**
 * 条形图（横的）：标签在左，条末写数。每行高 rowH；高度跟着组数走。
 * 返回 { svg, height }
 */
export function barChart(m, o) {
  const { width, fmt = {}, lang = 'zh' } = o
  const n = m.labels.length
  const S = m.series.length
  const grouped = !m.stacked && S > 1
  const thick = grouped ? 10 : 14
  const rowH = grouped ? S * (thick + GAP) + 14 : 30
  const height = Math.max(rowH, n * rowH) + 4
  const totals = m.values.map((row) => (m.stacked ? row.reduce((a, v) => a + (typeof v === 'number' && v > 0 ? v : 0), 0) : Math.max(0, ...row.filter((v) => typeof v === 'number'))))
  const [lo, hi] = extent(m.values, m.stacked)
  const vlabels = m.values.map((row, i) => (m.stacked || S === 1 ? formatValue(m.stacked ? totals[i] : row[0], fmt, lang, { compact: 'auto' }) : ''))
  const groupedLabels = grouped ? m.values.map((row) => row.map((v) => (typeof v === 'number' ? formatValue(v, fmt, lang, { compact: 'auto' }) : ''))) : null
  const valueW = Math.ceil(Math.max(0, ...vlabels.map((l) => textWidth(l, TICK)), ...(groupedLabels ?? []).flat().map((l) => textWidth(l, TICK)))) + 10
  const labelW = Math.min(Math.ceil(Math.max(0, ...m.labels.map((l) => textWidth(l, 12.5)))) + 12, Math.max(60, width * 0.36))
  const pw = Math.max(10, width - labelW - valueW)
  const min = Math.min(0, lo)
  const max = Math.max(hi, min + 1e-9)
  const x = (v) => labelW + ((v - min) / (max - min || 1)) * pw
  const x0 = x(0)
  let s = svgOpen(width, height, o.title)
  if (min < 0) s += `<line class="base" x1="${n2(x0)}" x2="${n2(x0)}" y1="0" y2="${n2(height - 4)}"/>`
  m.values.forEach((row, i) => {
    const top = i * rowH
    const cy = top + rowH / 2
    s += `<text class="lbl" x="0" y="${n2(cy + 4)}">${esc(ellipsize(m.labels[i], labelW - 12, 12.5))}</text>`
    if (m.stacked) {
      let p = 0
      const segs = row.map((v, si) => ({ v, si })).filter((g) => typeof g.v === 'number' && g.v > 0)
      segs.forEach((g, k) => {
        const a = x(p) + (k > 0 ? GAP : 0)
        p += g.v
        const last = k === segs.length - 1
        const b = x(p)
        if (b <= a) return
        const d = hbarPath(a, b, cy - thick / 2, thick, last ? RADIUS : 0)
        if (d) s += `<path class="mk ${seriesClass(g.si, m.series[g.si].other)}" data-i="${i}" data-s="${g.si}" d="${d}"/>`
      })
      if (segs.length) s += `<text class="val" x="${n2(x(p) + 6)}" y="${n2(cy + 4)}">${esc(vlabels[i])}</text>`
    } else {
      row.forEach((v, si) => {
        if (typeof v !== 'number') return
        const yy = grouped ? top + 7 + si * (thick + GAP) : cy - thick / 2
        const d = hbarPath(x0, x(v), yy, thick)
        if (d) s += `<path class="mk ${seriesClass(si, m.series[si].other)}" data-i="${i}" data-s="${si}" d="${d}"/>`
        const lbl = grouped ? groupedLabels[i][si] : vlabels[i]
        const tx = v >= 0 ? x(Math.max(v, 0)) + 6 : x0 + 6
        s += `<text class="val" x="${n2(tx)}" y="${n2(yy + thick / 2 + 4)}">${esc(lbl)}</text>`
      })
    }
    s += `<rect class="hit" data-i="${i}" x="0" y="${n2(top)}" width="${n2(width)}" height="${n2(rowH)}"/>`
  })
  return { svg: s + '</svg>', height }
}

/**
 * 折线 / 面积。m: { labels, series, values, stacked（面积才堆） }，o.area 画面积。
 * 返回 { svg, height, xs, points: [组][系列] → { x, y } | null, plot }
 */
export function lineChart(m, o) {
  const { width, height = 220, fmt = {}, lang = 'zh', area = false } = o
  const n = m.labels.length
  const S = m.series.length
  const stacked = area && m.stacked && S > 1
  let [lo, hi] = extent(m.values, stacked)
  // 折线：数都离 0 很远时不从 0 开始（面积总是从 0 开始）
  if (!area) {
    const nums = m.values.flat().filter((v) => typeof v === 'number')
    if (nums.length) {
      const mn = Math.min(...nums)
      const mx = Math.max(...nums)
      if (mn > 0 && mn > mx * 0.6) lo = mn - (mx - mn) * 0.2
      else lo = Math.min(0, mn)
      hi = mx
    }
  }
  const t = niceTicks(lo, hi, height < 180 ? 3 : 4)
  const tl = formatTicks(t.ticks, fmt, lang)
  const left = Math.ceil(Math.max(...tl.map((s) => textWidth(s, TICK)))) + 12
  // 只有一条线时线尾写数，留出位置
  const lastIdx = (si) => {
    for (let i = n - 1; i >= 0; i--) if (typeof m.values[i]?.[si] === 'number') return i
    return -1
  }
  const endLabel = S === 1 && lastIdx(0) >= 0 ? formatValue(m.values[lastIdx(0)][0], fmt, lang, { compact: 'auto' }) : ''
  const right = endLabel ? Math.ceil(textWidth(endLabel, TICK)) + 14 : 8
  const top = 10
  const bottom = 24
  const pad = 6
  const pw = Math.max(10, width - left - right - pad * 2)
  const ph = Math.max(10, height - top - bottom)
  const y = (v) => top + ph - ((v - t.min) / (t.max - t.min || 1)) * ph
  const xs = m.labels.map((_, i) => left + pad + (n === 1 ? pw / 2 : (pw * i) / (n - 1)))
  let s = svgOpen(width, height, o.title) + yAxis(t, tl, y, left, right, width)
  // 每个点的位置（堆叠时累加）
  const acc = new Array(n).fill(0)
  const points = m.values.map(() => new Array(S).fill(null))
  for (let si = 0; si < S; si++)
    for (let i = 0; i < n; i++) {
      const v = m.values[i][si]
      if (typeof v !== 'number') continue
      const base = stacked ? acc[i] : 0
      const top2 = base + v
      if (stacked) acc[i] = top2
      points[i][si] = { x: xs[i], y: y(top2), y0: y(base), v }
    }
  const y0 = y(Math.max(t.min, Math.min(t.max, 0)))
  // 面积（底下的系列先画）
  if (area)
    for (let si = 0; si < S; si++) {
      const runs = splitRuns(points.map((p) => p[si]))
      for (const run of runs) {
        if (run.length < 2 && n > 1) continue
        const topPath = run.map((p, k) => `${k ? 'L' : 'M'}${n2(p.x)},${n2(p.y)}`).join('')
        const back = [...run].reverse().map((p) => `L${n2(p.x)},${n2(stacked ? p.y0 : y0)}`).join('')
        s += `<path class="area ${seriesClass(si, m.series[si].other)}" d="${topPath}${back}Z"/>`
      }
    }
  for (let si = 0; si < S; si++) {
    const cls = seriesClass(si, m.series[si].other)
    for (const run of splitRuns(points.map((p) => p[si]))) {
      if (run.length === 1) s += `<circle class="dot ${cls}" cx="${n2(run[0].x)}" cy="${n2(run[0].y)}" r="3"/>`
      else s += `<path class="ln ${cls}" d="${run.map((p, k) => `${k ? 'L' : 'M'}${n2(p.x)},${n2(p.y)}`).join('')}"/>`
    }
    // 线尾的点
    const li = lastIdx(si)
    if (li >= 0 && points[li][si]) s += `<circle class="end ${cls}" cx="${n2(points[li][si].x)}" cy="${n2(points[li][si].y)}" r="4"/>`
  }
  if (endLabel) {
    const p = points[lastIdx(0)][0]
    s += `<text class="val" x="${n2(p.x + 9)}" y="${n2(p.y + 4)}">${esc(endLabel)}</text>`
  }
  const gap = n > 1 ? pw / (n - 1) : pw
  const step = labelStep(m.labels, gap)
  s += xLabels(m.labels, xs, step, Math.max(gap * step - 6, 40), Math.max(0, left - 10), width - 4, top + ph + 16)
  // 悬停：竖线（找最近的 x）
  s += `<line class="xh" x1="0" x2="0" y1="${top}" y2="${n2(top + ph)}" visibility="hidden"/>`
  s += `<g class="hd"></g>`
  s += `<rect class="hit-x" x="${left}" y="${top}" width="${n2(pw + pad * 2)}" height="${n2(ph)}"/>`
  return { svg: s + '</svg>', height, xs, points, plot: { left, top, width: pw + pad * 2, height: ph } }
}

/** 连续的非空点分成几段（空值断开） */
function splitRuns(pts) {
  const runs = []
  let cur = []
  for (const p of pts) {
    if (p) cur.push(p)
    else if (cur.length) {
      runs.push(cur)
      cur = []
    }
  }
  if (cur.length) runs.push(cur)
  return runs
}

/** 环的一块（从 a0 到 a1，弧度，0 在正上方顺时针） */
export function arcPath(cx, cy, r, inner, a0, a1) {
  const pt = (rr, a) => [cx + rr * Math.sin(a), cy - rr * Math.cos(a)]
  if (a1 - a0 >= Math.PI * 2 - 1e-6) {
    // 整圈：两个半圆
    const [x1, y1] = pt(r, 0)
    const [x2, y2] = pt(r, Math.PI)
    const [x3, y3] = pt(inner, 0)
    const [x4, y4] = pt(inner, Math.PI)
    return `M${n2(x1)},${n2(y1)}A${r},${r} 0 1 1 ${n2(x2)},${n2(y2)}A${r},${r} 0 1 1 ${n2(x1)},${n2(y1)}ZM${n2(x3)},${n2(y3)}A${inner},${inner} 0 1 0 ${n2(x4)},${n2(y4)}A${inner},${inner} 0 1 0 ${n2(x3)},${n2(y3)}Z`
  }
  const large = a1 - a0 > Math.PI ? 1 : 0
  const [ox0, oy0] = pt(r, a0)
  const [ox1, oy1] = pt(r, a1)
  const [ix1, iy1] = pt(inner, a1)
  const [ix0, iy0] = pt(inner, a0)
  return `M${n2(ox0)},${n2(oy0)}A${r},${r} 0 ${large} 1 ${n2(ox1)},${n2(oy1)}L${n2(ix1)},${n2(iy1)}A${inner},${inner} 0 ${large} 0 ${n2(ix0)},${n2(iy0)}Z`
}

/**
 * 环形图：只画环和中间的合计，图例由页面用 HTML 画。
 * slices: [{ value, other? }]；o: { size, total（中间的字）, caption }
 */
export function donutChart(slices, o) {
  const size = o.size ?? 160
  const r = size / 2
  const inner = r * 0.66
  const cx = r
  const cy = r
  const sum = slices.reduce((a, x) => a + (x.value > 0 ? x.value : 0), 0)
  let s = svgOpen(size, size, o.title)
  if (sum <= 0) s += `<circle class="track" cx="${cx}" cy="${cy}" r="${n2((r + inner) / 2)}" fill="none" stroke-width="${n2(r - inner)}"/>`
  else {
    const gap = slices.length > 1 ? GAP / ((r + inner) / 2) : 0
    let a = 0
    slices.forEach((x, i) => {
      if (!(x.value > 0)) return
      const span = (x.value / sum) * Math.PI * 2
      const a0 = a + gap / 2
      const a1 = a + span - gap / 2
      a += span
      if (a1 <= a0) return
      s += `<path class="mk ${seriesClass(i, x.other)}" data-i="${i}" d="${arcPath(cx, cy, r, inner, a0, a1)}"/>`
    })
  }
  if (o.total !== undefined) {
    const big = Math.min(22, inner * 0.42)
    s += `<text class="dn-total" x="${cx}" y="${n2(cy + big * 0.12)}" text-anchor="middle" style="font-size:${n2(big)}px">${esc(o.total)}</text>`
    if (o.caption) s += `<text class="dn-cap" x="${cx}" y="${n2(cy + big * 0.12 + 16)}" text-anchor="middle">${esc(o.caption)}</text>`
  }
  return { svg: s + '</svg>', size }
}

/**
 * KPI 的小折线：拉伸填满容器（坐标是 0–100 的百分比，线宽不跟着拉），
 * 最后一个点用 HTML 圆点画，免得被拉成椭圆。
 */
export function sparkline(values) {
  const nums = values.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null))
  const ok = nums.filter((v) => v !== null)
  if (ok.length < 2) return ''
  const mn = Math.min(...ok)
  const mx = Math.max(...ok)
  const x = (i) => (i * 100) / (nums.length - 1)
  const y = (v) => 100 * (1 - (mx === mn ? 0.5 : (v - mn) / (mx - mn)))
  const d = nums.map((v, i) => (v === null ? '' : `${i && nums[i - 1] !== null ? 'L' : 'M'}${n2(x(i))},${n2(y(v))}`)).join('')
  const li = nums.length - 1 - [...nums].reverse().findIndex((v) => v !== null)
  return `<div class="sp-box"><svg class="spark" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path class="sp-ln" d="${d}"/></svg><i class="sp-end" style="left:${n2(x(li))}%;top:${n2(y(nums[li]))}%"></i></div>`
}
