// 数据看板：画部件（卡片、KPI、图表、表格、文字）、悬停提示、来源说明浮层、部件菜单。
// 用户写的字（标题、属性名、选项名、行的名字）一律 textContent 或转义后放进去。
import { t } from './kit.js'
import * as C from './charts.js'
import * as F from './format.js'
import { EMPTY, OTHER, donutSlices } from './agg.js'
import { CHART_KINDS, describeSource, describeValue, escapeHtml as esc, markdown, widthOf } from './model.js'

// ---------- 小工具 ----------

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag)
  if (attrs)
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue
      if (k === 'class') el.className = v
      else if (k === 'text') el.textContent = v
      else if (k === 'html') el.innerHTML = v
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
      else if (k === 'dataset') Object.assign(el.dataset, v)
      else el.setAttribute(k, v === true ? '' : v)
    }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c)
  return el
}

const svgIcon = (d, extra = '') => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`
export const ICONS = {
  grip: '<svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><circle cx="6" cy="4" r="1.1"/><circle cx="10" cy="4" r="1.1"/><circle cx="6" cy="8" r="1.1"/><circle cx="10" cy="8" r="1.1"/><circle cx="6" cy="12" r="1.1"/><circle cx="10" cy="12" r="1.1"/></svg>',
  more: '<svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="12.5" cy="8" r="1.2"/></svg>',
  database: svgIcon('<ellipse cx="8" cy="3.8" rx="5" ry="1.9"/><path d="M3 3.8v8.4c0 1 2.2 1.9 5 1.9s5-.9 5-1.9V3.8"/><path d="M3 8c0 1 2.2 1.9 5 1.9S13 9 13 8"/>'),
  collection: svgIcon('<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M2.5 6.2h11M2.5 9.8h11M6.3 6.2v7.3"/>'),
  quote: svgIcon('<path d="M3 9.5c0-2.6 1.2-4.3 3.4-5M3 9.5h2.8V13H3zM9.2 9.5c0-2.6 1.2-4.3 3.4-5M9.2 9.5H12V13H9.2z"/>'),
  external: svgIcon('<path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/>'),
  download: svgIcon('<path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10"/>'),
  check: svgIcon('<path d="m3.5 8.5 3 3 6-7"/>', 'stroke-width="1.7"'),
  lock: svgIcon('<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>'),
  alert: svgIcon('<path d="M8 2.5 14 13H2z"/><path d="M8 6.5v3M8 11.3v.2"/>'),
  table: svgIcon('<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M2.5 6.5h11M6 6.5V13"/>'),
  chart: svgIcon('<path d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5"/>'),
  line: svgIcon('<path d="M2.5 13.5h11M2.5 10.5l3.5-4 3 2.5 4.5-5"/>'),
  area: svgIcon('<path d="M2.5 13.5h11M2.5 11.5l3.5-4 3 2.5 4.5-5v8.5h-11z"/>'),
  donut: svgIcon('<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="2.3"/><path d="M8 2.5v3.2M13.3 9.4l-3.1-.8"/>'),
  note: svgIcon('<path d="M3 4h10M3 7.5h10M3 11h6"/>'),
  trash: svgIcon('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.4a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.4"/>'),
  left: svgIcon('<path d="M9.5 3.5 5 8l4.5 4.5"/>'),
  right: svgIcon('<path d="M6.5 3.5 11 8l-4.5 4.5"/>'),
  width: svgIcon('<path d="M2.5 8h11M5 5.5 2.5 8 5 10.5M11 5.5 13.5 8 11 10.5"/>'),
  close: svgIcon('<path d="m4 4 8 8M12 4l-8 8"/>'),
  code: svgIcon('<path d="M6 4 2.5 8 6 12M10 4l3.5 4-3.5 4"/>'),
}
const icon = (name, cls = 'ic') => h('span', { class: cls, html: ICONS[name] })

export const KIND_NAME = {
  kpi: { zh: '指标', en: 'KPI' },
  bar: { zh: '柱状图', en: 'Bar chart' },
  line: { zh: '折线图', en: 'Line chart' },
  area: { zh: '面积图', en: 'Area chart' },
  donut: { zh: '环形图', en: 'Donut chart' },
  table: { zh: '表格', en: 'Table' },
  text: { zh: '文字', en: 'Text' },
}

// ---------- 标签 ----------

/** 分组键 → 显示的字 */
export function keyLabel(model, key, lang, which = 'group') {
  if (key === EMPTY) return t({ zh: '（空）', en: '(Empty)' })
  if (key === OTHER) return t({ zh: '其他', en: 'Other' })
  const type = which === 'group' ? model.keyType : model.seriesType
  const bucket = which === 'group' ? model.bucket : 'month'
  if (type === 'date') {
    const years = new Set(model.groups.map((g) => String(g.key).slice(0, 4)))
    return F.formatBucket(key, bucket ?? 'day', lang, which === 'group' ? years.size > 1 && bucket === 'month' : false)
  }
  if (type === 'bool') return key === 'true' ? t({ zh: '是', en: 'Yes' }) : t({ zh: '否', en: 'No' })
  return String(key)
}

/** 悬停、明细里的完整说明（周显示范围） */
export function keyLong(model, key, lang) {
  if (model.keyType === 'date' && model.bucket === 'week' && key !== EMPTY && key !== OTHER) return F.formatWeek(key, lang)
  if (model.keyType === 'date' && key !== EMPTY && key !== OTHER) return F.formatBucket(key, model.bucket ?? 'day', lang, true)
  return keyLabel(model, key, lang)
}

export const seriesName = (model, i, lang) => {
  const s = model.series[i]
  if (!s) return ''
  if (s.name !== undefined) return s.name
  return s.key === '' ? '' : keyLabel(model, s.key, lang, 'series')
}

const fmtOf = (w) => w.format ?? (w.value?.op === 'share' ? { style: 'percent' } : {})
export const fmtValue = (w, v, lang, compact = false) => F.formatValue(v, fmtOf(w), lang, { compact: compact ? 'auto' : false })

// ---------- 来源 ----------

/** 卡片右上角的来源标记：图标 + 库名 / 集合名 / 出处 */
export function sourceChip(w, r) {
  const info = r?.info
  let kind = w.source?.database ? 'database' : w.source?.collection ? 'collection' : 'quote'
  let label = ''
  if (kind === 'database') label = info?.name || t({ zh: '数据库', en: 'Database' })
  else if (kind === 'collection') label = w.source.collection
  else label = w.cite?.text ?? ''
  if (r?.state === 'locked' || r?.state === 'denied' || r?.state === 'nocap') kind = 'lock'
  const b = h('button', { type: 'button', class: 'src-btn', 'aria-label': t({ zh: '数据来源：', en: 'Data source: ' }) + label, 'aria-haspopup': 'dialog' }, icon(kind === 'lock' ? 'lock' : kind), h('span', { class: 'src-name', text: label }))
  return b
}

/** 来源说明的一段话（用 · 连） */
export function sourceText(w, r, lang) {
  const info = r?.info
  if (!info || info.kind === 'cite') return null
  return describeSource(w, info, lang).join(' · ')
}

// ---------- 浮层（来源说明、明细、菜单） ----------

let popEl = null
let popAnchor = null
let popCleanup = null

export function closePop() {
  if (popCleanup) popCleanup()
  popCleanup = null
  if (popEl) popEl.remove()
  popEl = null
  if (popAnchor) {
    popAnchor.setAttribute('aria-expanded', 'false')
    popAnchor = null
  }
}

export const popOpenFor = (el) => popAnchor === el

/** 在 anchor 下面（或 x, y 处）打开一个浮层；点外面、Esc 关 */
export function openPop(anchor, content, { at, cls = '', role = 'dialog', label } = {}) {
  closePop()
  const el = h('div', { class: 'k-pop dpop ' + cls, role, 'aria-label': label, tabindex: '-1', 'data-noexport': '' }, content)
  document.body.append(el)
  popEl = el
  popAnchor = anchor
  anchor?.setAttribute?.('aria-expanded', 'true')
  const r = at ?? anchor.getBoundingClientRect()
  const pw = el.offsetWidth
  const ph = el.offsetHeight
  const vw = document.documentElement.clientWidth
  const vh = document.documentElement.clientHeight
  let x = at ? at.x : r.right - pw
  let y = at ? at.y + 10 : r.bottom + 6
  if (!at && x < 8) x = Math.min(r.left, vw - pw - 8)
  x = Math.max(8, Math.min(vw - pw - 8, x))
  if (y + ph > vh - 8) y = Math.max(8, (at ? at.y - 10 : r.top - 6) - ph)
  el.style.left = x + 'px'
  el.style.top = y + 'px'
  const onDown = (e) => {
    if (!el.contains(e.target) && !anchor?.contains?.(e.target)) closePop()
  }
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      const a = anchor
      closePop()
      a?.focus?.()
    }
  }
  const onScroll = (e) => {
    if (!el.contains(e.target)) closePop()
  }
  // 马上挂上，不等下一轮：浏览器先处理输入再跑定时器，点开后立刻按 Esc 会漏掉。
  // 打开它的那次 pointerdown / keydown 已经过了 document 的捕获阶段，不会把自己关掉。
  document.addEventListener('pointerdown', onDown, true)
  document.addEventListener('keydown', onKey, true)
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', closePop)
  popCleanup = () => {
    document.removeEventListener('pointerdown', onDown, true)
    document.removeEventListener('keydown', onKey, true)
    window.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', closePop)
  }
  return el
}

/** 菜单：items [{ label, icon, onClick, danger, checked, kbd } | 'sep' | { row: [...] }] */
export function openMenu(anchor, items, label) {
  const list = h('div', { class: 'k-menu', role: 'menu' })
  for (const it of items) {
    if (!it) continue
    if (it === 'sep') list.append(h('hr'))
    else if (it.heading) list.append(h('div', { class: 'menu-h', text: it.heading }))
    else if (it.row)
      list.append(
        h(
          'div',
          { class: 'menu-row', role: 'group', 'aria-label': it.label },
          it.row.map((b) =>
            h('button', {
              type: 'button',
              role: 'menuitemradio',
              'aria-checked': b.checked ? 'true' : 'false',
              class: 'seg' + (b.checked ? ' on' : ''),
              title: b.title,
              'data-action': b.action,
              text: b.label,
              onclick: () => {
                closePop()
                b.onClick()
              },
            }),
          ),
        ),
      )
    else
      list.append(
        h(
          'button',
          {
            type: 'button',
            role: it.checked !== undefined ? 'menuitemradio' : 'menuitem',
            'aria-checked': it.checked !== undefined ? String(!!it.checked) : null,
            class: (it.danger ? 'danger' : '') + (it.checked ? ' on' : ''),
            'data-action': it.action,
            onclick: () => {
              closePop()
              it.onClick()
            },
          },
          it.icon ? icon(it.icon) : h('span', { class: 'ic' }),
          h('span', { class: 'menu-l', text: it.label }),
          it.checked ? icon('check', 'ic ck') : it.kbd ? h('span', { class: 'k-kbd', text: it.kbd }) : null,
        ),
      )
  }
  const el = openPop(anchor, list, { cls: 'menu-pop', role: 'presentation', label })
  // 方向键在菜单里移动
  const buttons = () => [...el.querySelectorAll('button')]
  el.addEventListener('keydown', (e) => {
    const bs = buttons()
    const i = bs.indexOf(document.activeElement)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const n = e.key === 'ArrowDown' ? (i + 1) % bs.length : (i - 1 + bs.length) % bs.length
      bs[n]?.focus()
    }
  })
  buttons()[0]?.focus()
  return el
}

// ---------- 悬停提示 ----------

let tipEl = null
export function showTip(x, y, content) {
  if (!tipEl || !tipEl.isConnected) {
    tipEl = h('div', { class: 'tip', role: 'tooltip', 'data-noexport': '' })
    document.body.append(tipEl)
  }
  tipEl.replaceChildren(content)
  tipEl.hidden = false
  const vw = document.documentElement.clientWidth
  const vh = document.documentElement.clientHeight
  const w = tipEl.offsetWidth
  const hh = tipEl.offsetHeight
  let left = x + 14
  if (left + w > vw - 8) left = x - w - 14
  let top = y - hh - 12
  if (top < 8) top = y + 18
  tipEl.style.left = Math.max(8, Math.min(vw - w - 8, left)) + 'px'
  tipEl.style.top = Math.max(8, Math.min(vh - hh - 8, top)) + 'px'
}
export function hideTip() {
  if (tipEl) tipEl.hidden = true
}

// ---------- 卡片 ----------

/** 结果的状态行（登录后才能看、无权查看、出错……） */
export function stateBox(r, w, ctx) {
  const st = r?.state
  if (st === 'loading' || !r) return h('div', { class: 'skeleton', 'aria-label': t({ zh: '正在加载', en: 'Loading' }) }, h('i'), h('i'), h('i'))
  const msg = {
    locked: [t({ zh: '登录后才能看', en: 'Sign in to see this' }), t({ zh: '这个数来自工作区的数据库，它不在这个公开链接里。', en: "It comes from a workspace database that isn't part of this public link." }), 'lock'],
    denied: [t({ zh: '无权查看', en: 'No access' }), t({ zh: '你没有这份数据的查看权限。', en: "You don't have access to this data." }), 'lock'],
    nocap: [
      t({ zh: '无权查看', en: 'No access' }),
      w.source?.database
        ? t({ zh: '作品没有声明要读的数据库（capabilities.databases）。', en: "The artifact doesn't declare the databases it reads (capabilities.databases)." })
        : t({ zh: '作品没有声明自己的数据（capabilities.db）。', en: "The artifact doesn't declare its data (capabilities.db)." }),
      'lock',
    ],
    error: [t({ zh: '没算出来', en: "Couldn't compute this" }), errorText(r.error), 'alert'],
    invalid: [t({ zh: '这个部件写得不对', en: 'This widget is not valid' }), String(r.error ?? ''), 'alert'],
  }[st]
  if (!msg) return null
  const box = h('div', { class: 'state state-' + st, role: 'status' }, icon(msg[2]), h('div', null, h('b', { text: msg[0] }), h('p', { text: msg[1] })))
  if (st === 'invalid' || (st === 'error' && ctx?.editable)) {
    const raw = h('pre', { class: 'raw', hidden: true, text: JSON.stringify(w, null, 2) })
    const btn = h('button', {
      type: 'button',
      class: 'linkish',
      text: t({ zh: '查看原文', en: 'View source' }),
      onclick: () => {
        raw.hidden = !raw.hidden
        btn.textContent = raw.hidden ? t({ zh: '查看原文', en: 'View source' }) : t({ zh: '收起原文', en: 'Hide source' })
      },
    })
    box.append(h('div', { class: 'state-raw' }, btn, raw))
  }
  return box
}

export function errorText(e) {
  if (!e) return ''
  if (e.code === 'no_prop') return t({ zh: `找不到属性「${e.prop}」`, en: `No property “${e.prop}”` })
  if (e.code === 'bad_filter') return t({ zh: `作品数据的筛选不支持条件 ${e.cond}`, en: `Filters on artifact data don't support ${e.cond}` })
  return String(e.message ?? e)
}

/** KPI */
export function kpiBody(w, r, ctx) {
  const lang = ctx.lang
  const v = r.value
  const valueBtn = h('button', { type: 'button', class: 'kpi-value', 'data-num': '', title: typeof v === 'number' ? fmtValue(w, v, lang) : '' }, fmtValue(w, v, lang, w.format?.compact !== false))
  const box = h('div', { class: 'kpi' }, valueBtn)
  const meta = h('div', { class: 'kpi-meta' })
  if (r.compare && typeof r.compare.value === 'number' && typeof v === 'number') {
    const c = F.compareValues(v, r.compare.value, fmtOf(w))
    if (c) {
      const good = (w.compare.good ?? 'up') === 'up' ? c.dir === 'up' : c.dir === 'down'
      const tone = c.dir === 'flat' ? 'flat' : good ? 'good' : 'bad'
      const arrow = c.dir === 'up' ? '↑' : c.dir === 'down' ? '↓' : '→'
      meta.append(
        h('span', { class: 'delta ' + tone, title: `${r.compare.label ?? ''} ${fmtValue(w, r.compare.value, lang)}`.trim() }, h('span', { class: 'arr', 'aria-hidden': 'true', text: arrow }), F.formatDelta(c.diff, c.kind, fmtOf(w), lang)),
        h('span', { class: 'delta-l', text: r.compare.label ?? t({ zh: '对比', en: 'vs. previous' }) }),
      )
    }
  } else if (r.compare) meta.append(h('span', { class: 'delta-l', text: (r.compare.label ?? t({ zh: '对比', en: 'vs. previous' })) + ' –' }))
  if (meta.childNodes.length) box.append(meta)
  if (w.target && typeof v === 'number' && w.target.value) {
    const pct = v / w.target.value
    const meter = h('div', { class: 'meter', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(w.target.value), 'aria-valuenow': String(v), 'aria-label': w.target.label ?? t({ zh: '目标', en: 'Target' }) }, h('i', { style: `width:${Math.max(0, Math.min(1, pct)) * 100}%` }))
    if (pct >= 1) meter.classList.add('done')
    box.append(
      h(
        'div',
        { class: 'kpi-target' },
        meter,
        h('div', { class: 'meter-l' }, h('span', { text: `${w.target.label ?? t({ zh: '目标', en: 'Target' })} ${fmtValue(w, w.target.value, lang, true)}` }), h('span', { class: 'pct', text: F.formatValue(pct, { style: 'percent' }, lang) })),
      ),
    )
  }
  if (r.trend && r.trend.length > 1) box.append(h('div', { class: 'kpi-spark', html: C.sparkline(r.trend.map((p) => p.value)) }))
  return box
}

/** 图表的模型 → charts.js 要的 { labels, series, values } */
export function chartModel(w, model, lang) {
  return {
    labels: model.groups.map((g) => keyLabel(model, g.key, lang)),
    series: model.series.map((s, i) => ({ name: seriesName(model, i, lang), other: s.key === OTHER })),
    values: model.groups.map((g) => g.values.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null))),
    stacked: !!w.stack,
  }
}

/** 竖着画还是横着画 */
export function barOrient(w, cm, model) {
  if (w.orient === 'horizontal' || w.orient === 'vertical') return w.orient
  if (model.keyType === 'date') return 'vertical'
  const widest = Math.max(0, ...cm.labels.map((l) => F.textWidth(l, 11)))
  return cm.labels.length > 12 || widest > 64 ? 'horizontal' : 'vertical'
}

/** 图例（≥ 2 个系列才有） */
export function legend(cm, kind) {
  if (cm.series.length < 2) return null
  return h(
    'div',
    { class: 'legend' },
    cm.series.map((s, i) => h('span', { class: 'lg' }, h('i', { class: `key ${kind === 'line' ? 'k-line' : 'k-box'} ${C.seriesClass(i, s.other)}` }), h('span', { text: s.name || '–' }))),
  )
}

/** 画一张图到 plot 里（宽度变了重画） */
export function drawChart(plot, w, r, ctx) {
  const lang = ctx.lang
  const width = Math.floor(plot.clientWidth)
  if (width < 20) return
  const kind = w.kind
  const model = r.model
  const cm = chartModel(w, model, lang)
  const fmt = fmtOf(w)
  const narrow = width < 360
  const height = narrow ? 190 : 220
  if (!model.groups.length) {
    plot.replaceChildren(h('div', { class: 'empty', text: t({ zh: '没有数据', en: 'No data' }) }))
    return
  }
  let out
  if (kind === 'donut') {
    const { slices, dropped } = donutSlices(model.groups.map((g) => ({ ...g, total: g.total })))
    const total = slices.reduce((a, s) => a + s.total, 0)
    const size = Math.max(110, Math.min(168, Math.floor((narrow ? width : width * 0.46) - 8)))
    const d = C.donutChart(
      slices.map((s) => ({ value: s.total, other: s.key === OTHER })),
      { size, total: fmtValue(w, total, lang, true), caption: t({ zh: '合计', en: 'Total' }), title: w.title },
    )
    const leg = h(
      'ul',
      { class: 'dn-legend' },
      slices.map((s, i) =>
        h(
          'li',
          { 'data-i': String(i) },
          h('i', { class: `key k-box ${C.seriesClass(i, s.key === OTHER)}` }),
          h('span', { class: 'dn-name', text: keyLabel(model, s.key, lang) + (s.folded ? ` (${s.folded})` : '') }),
          h('span', { class: 'dn-val', text: fmtValue(w, s.total, lang, true) }),
          h('span', { class: 'dn-pct', text: F.formatValue(total ? s.total / total : 0, { style: 'percent', decimals: 0 }, lang) }),
        ),
      ),
    )
    const wrap = h('div', { class: 'donut' + (narrow ? ' narrow' : '') }, h('div', { class: 'dn-ring', html: d.svg }), leg)
    plot.replaceChildren(wrap)
    plot._hit = { kind: 'donut', slices, total }
    if (dropped) plot.append(h('p', { class: 'foot', text: t({ zh: `${dropped} 组是 0 或负数，没画`, en: `${dropped} groups are zero or negative and not shown` }) }))
    return
  }
  if (kind === 'bar') {
    const orient = barOrient(w, cm, model)
    out = orient === 'horizontal' ? C.barChart(cm, { width, fmt, lang, title: w.title }) : C.columnChart(cm, { width, height, fmt, lang, title: w.title })
    plot._hit = { kind: orient === 'horizontal' ? 'hbar' : 'column', out }
  } else {
    out = C.lineChart(cm, { width, height, fmt, lang, area: kind === 'area', title: w.title })
    plot._hit = { kind: 'line', out }
  }
  plot.innerHTML = out.svg
}

/** 表格 */
export function tableBody(w, r, ctx) {
  const lang = ctx.lang
  if (r.model) {
    // 分组的表：分组、值、占比（带一条细的数据条）
    const m = r.model
    const max = Math.max(0, ...m.groups.map((g) => (typeof g.total === 'number' ? Math.abs(g.total) : 0)))
    const sum = m.groups.reduce((a, g) => a + (typeof g.total === 'number' ? g.total : 0), 0)
    const showShare = ['count', 'sum', undefined].includes(w.value?.op)
    const head = h('tr', null, h('th', { text: w.groupBy ?? '' }), h('th', { class: 'num', text: describeValue(w.value, lang) }), showShare ? h('th', { class: 'num share-h', text: t({ zh: '占比', en: 'Share' }) }) : null)
    const rows = m.groups.map((g, i) =>
      h(
        'tr',
        { 'data-i': String(i) },
        h('td', { text: keyLabel(m, g.key, lang) }),
        h('td', { class: 'num' }, h('button', { type: 'button', class: 'cell-num', 'data-i': String(i), text: fmtValue(w, g.total, lang) })),
        showShare
          ? h('td', { class: 'num share' }, h('span', { class: 'bar-mini' }, h('i', { style: `width:${max ? (Math.abs(g.total ?? 0) / max) * 100 : 0}%` })), h('span', { text: F.formatValue(sum ? (g.total ?? 0) / sum : 0, { style: 'percent' }, lang) }))
          : null,
      ),
    )
    return h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, h('thead', null, head), h('tbody', null, rows)))
  }
  const tb = r.table
  const cols = tb.cols
  const numCol = cols.map((c) => (tb.plain ? tb.rows.some((row) => typeof row[c.idx] === 'number') : c.g?.type === 'number'))
  const head = h('tr', null, cols.map((c, i) => h('th', { class: numCol[i] ? 'num' : null, text: c.g?.name ?? c.ref })))
  const body = tb.rows.map((row, ri) =>
    h(
      'tr',
      { 'data-row': String(ri) },
      cols.map((c, i) => {
        const v = tb.plain ? row[c.idx] : c.g.get(row)
        const td = h('td', { class: numCol[i] ? 'num' : null })
        td.append(cellContent(v, c, w, lang, ctx))
        if (i === 0 && !tb.plain && row.url) {
          const a = h('a', { href: row.url, target: '_blank', rel: 'noopener', class: 'row-link', title: t({ zh: '打开这一行', en: 'Open this row' }) })
          a.append(...td.childNodes)
          td.replaceChildren(a)
        }
        return td
      }),
    ),
  )
  const wrap = h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' }, h('thead', null, head), h('tbody', null, body)))
  if (!tb.rows.length) wrap.append(h('div', { class: 'empty', text: t({ zh: '没有数据', en: 'No data' }) }))
  return wrap
}

const TAG_COLORS = new Set(['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'])

function cellContent(v, c, w, lang) {
  const g = c.g
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return h('span', { class: 'nil', text: '' })
  if (g?.type === 'option' || g?.type === 'options') {
    const opts = g.prop?.options
    const list = Array.isArray(opts) ? opts : Array.isArray(opts?.options) ? opts.options : []
    return h(
      'span',
      { class: 'tags' },
      (Array.isArray(v) ? v : [v]).map((x) => {
        const color = list.find((o) => o.name === x)?.color
        return h('span', { class: 'tag' + (TAG_COLORS.has(color) ? ' tag-' + color : ''), text: x })
      }),
    )
  }
  if (typeof v === 'number') return document.createTextNode(numberCell(v, g, w, lang))
  if (typeof v === 'boolean') return h('span', { class: v ? 'yes' : 'nil', text: v ? '✓' : '' })
  if (typeof v === 'object' && !Array.isArray(v) && v.start) return document.createTextNode(F.formatDate(v, lang))
  if (Array.isArray(v)) return document.createTextNode(v.join(lang === 'zh' ? '、' : ', '))
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T|$)/.test(v)) return document.createTextNode(F.formatDate(v, lang))
  return document.createTextNode(String(v))
}

/**
 * 表格里的数：部件写了 format 就用它（明细表里所有数字列都用）；
 * 否则按库里给属性设的格式（人民币、美元、百分比……，运行时给了才有）。
 */
function numberCell(v, g, w, lang) {
  if (w.format) return F.formatValue(v, w.format, lang, { compact: false })
  const f = String(g?.prop?.format ?? '').toLowerCase()
  const cur = { cny: 'CNY', usd: 'USD', eur: 'EUR' }[f]
  if (cur) return F.formatValue(v, { style: 'currency', currency: cur }, lang, { compact: false })
  if (f === 'percent') return F.formatValue(v, { style: 'percent' }, lang)
  return F.formatValue(v, {}, lang, { compact: false })
}

/** 卡片里的“数据表”视图（图表、KPI 的数，可读、可导出） */
export function dataTableView(tbl) {
  return h(
    'div',
    { class: 'tbl-wrap data-view' },
    h('table', { class: 'tbl' }, h('thead', null, h('tr', null, tbl.columns.map((c, i) => h('th', { class: i ? 'num' : null, text: c })))), h('tbody', null, tbl.display.map((row) => h('tr', null, row.map((c, i) => h('td', { class: i ? 'num' : null, text: c })))))),
  )
}

/**
 * 部件的数：{ title, columns, rows（原始值，导出 CSV）, display（格式化好的字） }
 */
export function tableOf(w, r, lang) {
  const title = w.title || t(KIND_NAME[w.kind])
  if (!r || r.state !== 'ready') return null
  if (w.kind === 'kpi') {
    const rows = [[w.title ?? '', r.value]]
    const display = [[w.title ?? '', fmtValue(w, r.value, lang)]]
    if (r.compare) {
      rows.push([r.compare.label ?? t({ zh: '对比', en: 'Compare' }), r.compare.value])
      display.push([r.compare.label ?? t({ zh: '对比', en: 'Compare' }), fmtValue(w, r.compare.value, lang)])
    }
    if (w.target) {
      rows.push([w.target.label ?? t({ zh: '目标', en: 'Target' }), w.target.value])
      display.push([w.target.label ?? t({ zh: '目标', en: 'Target' }), fmtValue(w, w.target.value, lang)])
    }
    return { title, columns: [t({ zh: '项', en: 'Item' }), t({ zh: '值', en: 'Value' })], rows, display, long: true }
  }
  if (r.model) {
    const m = r.model
    const names = m.series.map((_, i) => seriesName(m, i, lang) || describeValue(w.value, lang) || t({ zh: '值', en: 'Value' }))
    const label = w.groupBy ?? t({ zh: '分组', en: 'Group' })
    const keyText = (g) => (m.keyType === 'date' && g.key !== EMPTY && g.key !== OTHER ? g.key : keyLabel(m, g.key, lang))
    return {
      title,
      columns: [label, ...names],
      rows: m.groups.map((g) => [keyText(g), ...g.values]),
      display: m.groups.map((g) => [keyLong(m, g.key, lang), ...g.values.map((v) => fmtValue(w, v, lang))]),
    }
  }
  if (r.table) {
    const tb = r.table
    const columns = tb.cols.map((c) => c.g?.name ?? c.ref)
    const raw = (row) =>
      tb.cols.map((c) => {
        const v = tb.plain ? row[c.idx] : c.g.get(row)
        if (v && typeof v === 'object' && !Array.isArray(v)) return v.start ?? JSON.stringify(v)
        if (Array.isArray(v)) return v.join('; ')
        return v
      })
    const rows = tb.rows.map(raw)
    return { title, columns, rows, display: rows.map((r2) => r2.map((v) => (v === null || v === undefined ? '' : String(v)))) }
  }
  return null
}

/** 文字部件 */
export function textBody(w) {
  return h('div', { class: 'md', html: markdown(w.text) })
}

export { CHART_KINDS, widthOf, esc }
