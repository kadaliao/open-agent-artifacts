// 数据看板：内容文件的检查（不合格式时说清楚哪里不对，不白屏）、部件的默认值、来源说明的文字、轻量 Markdown
// （纯函数；单元测试见 packages/type-kit/test/dashboard-model.test.js）。
// 服务器发布时按 schema.json 严格校验；这里是页面自己的宽松检查：能画的照画，坏了的部件单独显示错误。

export const KINDS = ['kpi', 'bar', 'line', 'area', 'donut', 'table', 'text']
export const CHART_KINDS = ['bar', 'line', 'area', 'donut']
export const OPS = ['count', 'sum', 'avg', 'min', 'max', 'distinct', 'share']
export const BUCKETS = ['day', 'week', 'month']
const ID = /^[A-Za-z0-9_-]{1,64}$/

/** 默认宽度（12 栏里占几栏） */
export const DEFAULT_W = { kpi: 3, bar: 6, line: 6, area: 6, donut: 4, table: 6, text: 12 }
/** 最小宽度：图表太窄画不下 */
export const MIN_W = { kpi: 2, bar: 3, line: 3, area: 3, donut: 3, table: 3, text: 2 }

export const widthOf = (w) => {
  const n = Number.isInteger(w?.w) ? w.w : DEFAULT_W[w?.kind] ?? 6
  return Math.max(1, Math.min(12, n))
}

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
const str = (x) => typeof x === 'string'

/** 一个部件的问题（没有问题是 null）。说明用英文写给 agent 看，页面上原样显示 */
export function widgetProblem(w) {
  if (!isObj(w)) return 'a widget must be an object'
  if (!str(w.id) || !ID.test(w.id)) return 'id must be 1–64 characters of A-Z a-z 0-9 _ -'
  if (!KINDS.includes(w.kind)) return `kind must be one of ${KINDS.join(', ')}`
  if (w.w !== undefined && !(Number.isInteger(w.w) && w.w >= 1 && w.w <= 12)) return 'w must be an integer from 1 to 12'
  if (w.kind === 'text') {
    if (!str(w.text)) return 'a text widget needs "text"'
    return null
  }
  const hasSource = isObj(w.source)
  const hasData = w.data !== undefined
  if (hasSource && hasData) return 'give either "source" or "data", not both'
  if (!hasSource && !hasData) return 'every widget needs a source: "source" (database or collection) or "data" with "cite"'
  if (hasSource) {
    const s = w.source
    const db = str(s.database) && s.database.trim()
    const col = str(s.collection) && s.collection.trim()
    if (!db && !col) return 'source needs "database" (a database page id) or "collection" (a collection of this artifact)'
    if (db && col) return 'source has both "database" and "collection"; pick one'
    if (s.filter !== undefined && !isFilter(s.filter)) return 'source.filter must look like { "op": "and", "items": [{ "prop": "…", "cond": "eq", "value": "…" }] }'
    if (w.kind !== 'table' || w.groupBy) {
      const v = w.value ?? { op: 'count' }
      if (!isObj(v) || !OPS.includes(v.op)) return `value.op must be one of ${OPS.join(', ')}`
      if (['sum', 'avg', 'min', 'max'].includes(v.op) && !str(v.prop)) return `value.op "${v.op}" needs value.prop`
      if (v.op === 'share' && !isFilter(v.where)) return 'value.op "share" needs value.where (a filter)'
    }
    if (w.bucket !== undefined && !BUCKETS.includes(w.bucket)) return `bucket must be one of ${BUCKETS.join(', ')}`
    if (CHART_KINDS.includes(w.kind) && !str(w.groupBy)) return `a ${w.kind} chart needs "groupBy"`
  } else {
    if (!isObj(w.cite) || !str(w.cite.text) || !w.cite.text.trim()) return 'a widget with "data" needs "cite": { "text": where the numbers come from }'
    const d = w.data
    if (!isObj(d)) return '"data" must be an object'
    if (w.kind === 'kpi' && !(typeof d.value === 'number' || d.value === null)) return 'a kpi with data needs data.value (a number)'
    if (CHART_KINDS.includes(w.kind)) {
      if (!Array.isArray(d.labels) || !Array.isArray(d.series) || !d.series.length) return `a ${w.kind} chart with data needs data.labels and data.series: [{ "name", "values" }]`
      for (const s of d.series) if (!isObj(s) || !Array.isArray(s.values)) return 'every data.series item needs "values" (an array of numbers)'
    }
    if (w.kind === 'table' && (!Array.isArray(d.columns) || !Array.isArray(d.rows))) return 'a table with data needs data.columns and data.rows'
  }
  if (w.compare !== undefined) {
    const c = w.compare
    if (!isObj(c)) return '"compare" must be an object'
    if (!isObj(c.source) && !isObj(c.data)) return 'compare needs "source" (same shape as the widget\'s) or "data": { "value" }'
    if (isObj(c.data) && typeof c.data.value !== 'number') return 'compare.data.value must be a number'
  }
  if (w.target !== undefined && !(isObj(w.target) && typeof w.target.value === 'number')) return 'target must be { "value": number, "label"?: "…" }'
  return null
}

export function isFilter(f) {
  if (!isObj(f)) return false
  if (Array.isArray(f.items)) return (f.op === undefined || f.op === 'and' || f.op === 'or') && f.items.every(isFilter)
  return str(f.prop) && str(f.cond)
}

/**
 * 整份内容：{ title, subtitle?, widgets: [...] }。
 * 返回 { ok, error?（整份坏了）, problems: Map<部件下标, 说明> }
 */
export function checkDoc(doc) {
  if (!isObj(doc)) return { ok: false, error: 'the file must be a JSON object { "title", "widgets": [...] }', problems: new Map() }
  if (!Array.isArray(doc.widgets)) return { ok: false, error: '"widgets" must be an array', problems: new Map() }
  const problems = new Map()
  const seen = new Set()
  doc.widgets.forEach((w, i) => {
    let p = widgetProblem(w)
    if (!p && seen.has(w.id)) p = `id "${w.id}" is used twice`
    if (isObj(w) && str(w.id)) seen.add(w.id)
    if (p) problems.set(i, p)
  })
  return { ok: true, problems }
}

// ---------- 来源的说明文字 ----------

const COND = {
  eq: ['=', '='],
  is: ['=', '='],
  neq: ['≠', '≠'],
  is_not: ['≠', '≠'],
  gt: ['>', '>'],
  gte: ['≥', '≥'],
  lt: ['<', '<'],
  lte: ['≤', '≤'],
  after: ['晚于', 'after'],
  before: ['早于', 'before'],
  on_or_after: ['不早于', 'on or after'],
  on_or_before: ['不晚于', 'on or before'],
  contains: ['包含', 'contains'],
  not_contains: ['不包含', "doesn't contain"],
  starts_with: ['开头是', 'starts with'],
  ends_with: ['结尾是', 'ends with'],
  empty: ['为空', 'is empty'],
  is_empty: ['为空', 'is empty'],
  not_empty: ['不为空', 'is not empty'],
  is_not_empty: ['不为空', 'is not empty'],
  checked: ['已勾选', 'is checked'],
  unchecked: ['未勾选', 'is unchecked'],
  is_within: ['在', 'within'],
}
const WITHIN = {
  today: ['今天', 'today'],
  past_week: ['过去一周', 'the past week'],
  past_month: ['过去一个月', 'the past month'],
  past_year: ['过去一年', 'the past year'],
  next_week: ['未来一周', 'the next week'],
  next_month: ['未来一个月', 'the next month'],
  next_year: ['未来一年', 'the next year'],
  this_week: ['本周', 'this week'],
  this_month: ['本月', 'this month'],
  this_year: ['今年', 'this year'],
}
const DATE_WORD = {
  today: ['今天', 'today'],
  one_week_ago: ['一周前', 'one week ago'],
  one_week_from_now: ['一周后', 'one week from now'],
  one_month_ago: ['一个月前', 'one month ago'],
  one_month_from_now: ['一个月后', 'one month from now'],
}

/** is_within 的范围写成词：past_6_days → 过去 6 天 */
function withinText(v, lang) {
  const k = String(v ?? '').toLowerCase().replace(/ /g, '_')
  if (WITHIN[k]) return L(WITHIN[k], lang)
  const m = /^(past|next)_(\d+)_days$/.exec(k)
  if (m) return lang === 'zh' ? `${m[1] === 'past' ? '过去' : '未来'} ${m[2]} 天` : `the ${m[1]} ${m[2]} days`
  return valueText(v, lang)
}

const NOVALUE = new Set(['empty', 'is_empty', 'not_empty', 'is_not_empty', 'checked', 'unchecked'])
const L = (pair, lang) => pair[lang === 'zh' ? 0 : 1]

function valueText(v, lang) {
  if (Array.isArray(v)) return v.map((x) => valueText(x, lang)).join(lang === 'zh' ? '、' : ', ')
  if (isObj(v)) return v.start ? String(v.start) + (v.end ? '–' + v.end : '') : JSON.stringify(v)
  if (typeof v === 'boolean') return lang === 'zh' ? (v ? '是' : '否') : v ? 'yes' : 'no'
  if (typeof v === 'string' && DATE_WORD[v.toLowerCase()]) return L(DATE_WORD[v.toLowerCase()], lang)
  return String(v ?? '')
}

/** 筛选写成一句话：阶段 = 成交 且 金额 > 1000（嵌套的组加括号） */
export function describeFilter(f, lang = 'zh', nested = false) {
  if (!f) return ''
  if (Array.isArray(f.items)) {
    const parts = f.items.map((x) => describeFilter(x, lang, true)).filter(Boolean)
    const s = parts.join(f.op === 'or' ? (lang === 'zh' ? ' 或 ' : ' or ') : lang === 'zh' ? ' 且 ' : ' and ')
    return nested && parts.length > 1 ? `(${s})` : s
  }
  if (!str(f.prop)) return ''
  const c = COND[f.cond]
  if (!c) return `${f.prop} ${f.cond} ${valueText(f.value, lang)}`.trim()
  if (NOVALUE.has(f.cond)) return `${f.prop} ${L(c, lang)}`
  if (f.cond === 'is_within') return lang === 'zh' ? `${f.prop} 在${withinText(f.value, lang)}内` : `${f.prop} within ${withinText(f.value, lang)}`
  return `${f.prop} ${L(c, lang)} ${valueText(f.value, lang)}`
}

/** 聚合写成词：求和 金额 / Sum of Amount */
export function describeValue(v, lang = 'zh') {
  const op = v?.op ?? 'count'
  const p = v?.prop
  const zh = lang === 'zh'
  switch (op) {
    case 'count':
      return p ? (zh ? `计数 ${p}（非空）` : `Count of ${p} (non-empty)`) : zh ? '计数' : 'Count of rows'
    case 'sum':
      return zh ? `求和 ${p}` : `Sum of ${p}`
    case 'avg':
      return zh ? `平均 ${p}` : `Average of ${p}`
    case 'min':
      return zh ? `最小 ${p}` : `Minimum of ${p}`
    case 'max':
      return zh ? `最大 ${p}` : `Maximum of ${p}`
    case 'distinct':
      return zh ? `去重计数 ${p ?? '行'}` : `Distinct ${p ?? 'rows'}`
    case 'share':
      return zh ? `占比（${describeFilter(v.where, lang)} 的行）` : `Share of rows where ${describeFilter(v.where, lang)}`
    default:
      return String(op)
  }
}

const BUCKET_WORD = { day: ['按天', 'by day'], week: ['按周', 'by week'], month: ['按月', 'by month'] }

/**
 * 来源说明的几段（用 · 连起来显示）：
 * 来自数据库「销售线索」 · 视图「本周」 · 筛选 阶段 = 成交 · 求和 金额 · 按 负责人 分组 · 37 行
 * info: { kind: 'database' | 'collection', name, viewName?, rows?, groupBy?, bucket?, series? }
 */
export function describeSource(w, info, lang = 'zh') {
  const zh = lang === 'zh'
  const s = w.source ?? {}
  const out = []
  if (info.kind === 'database') out.push(zh ? `来自数据库「${info.name}」` : `From database “${info.name}”`)
  else out.push(zh ? `来自作品数据「${info.name}」` : `From this artifact's data “${info.name}”`)
  if (s.view) out.push(zh ? `视图「${info.viewName ?? s.view}」` : `View “${info.viewName ?? s.view}”`)
  const f = describeFilter(s.filter, lang)
  if (f) out.push(zh ? `筛选 ${f}` : `Filter: ${f}`)
  if (w.kind !== 'table' || w.groupBy) out.push(describeValue(w.value, lang))
  if (w.groupBy) {
    const b = w.bucket ? (zh ? `（${L(BUCKET_WORD[w.bucket], lang)}）` : ` (${L(BUCKET_WORD[w.bucket], lang)})`) : ''
    out.push(zh ? `按 ${w.groupBy}${b} 分组` : `Grouped by ${w.groupBy}${b}`)
  }
  if (w.series) out.push(zh ? `按 ${w.series} 分系列` : `Split by ${w.series}`)
  if (typeof info.rows === 'number') out.push(zh ? `${info.rows} 行` : `${info.rows} ${info.rows === 1 ? 'row' : 'rows'}`)
  return out
}

// ---------- 轻量 Markdown（说明文字、文字部件） ----------

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
export const escapeHtml = esc

function inline(s) {
  let out = esc(s)
  // 代码先换成占位，里面的 * 不当强调
  const codes = []
  out = out.replace(/`([^`]+)`/g, (_, c) => `\u0001${codes.push(c) - 1}\u0001`)
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, (_, text, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`)
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
  out = out.replace(/\u0001(\d+)\u0001/g, (_, i) => `<code>${codes[+i]}</code>`)
  return out
}

/** 段落、### 标题、- / 1. 列表、**粗**、*斜*、`代码`、[链接](https://…)。先转义，不认 HTML */
export function markdown(src) {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out = []
  let para = []
  let list = null
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`)
    para = []
  }
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`)
    list = null
  }
  for (const raw of lines) {
    const line = raw.trimEnd()
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line)
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    const h = /^(#{1,4})\s+(.*)$/.exec(line)
    if (!line.trim()) {
      flushPara()
      flushList()
    } else if (h) {
      flushPara()
      flushList()
      out.push(`<h4>${inline(h[2])}</h4>`)
    } else if (ul || ol) {
      flushPara()
      const tag = ul ? 'ul' : 'ol'
      if (!list || list.tag !== tag) {
        flushList()
        list = { tag, items: [] }
      }
      list.items.push((ul ?? ol)[1])
    } else {
      flushList()
      para.push(line.trim())
    }
  }
  flushPara()
  flushList()
  return out.join('')
}

// ---------- 排序部件（拖动）----------

/** 把 id 为 from 的部件挪到下标 to（按挪完以后的位置算） */
export function moveWidget(widgets, from, to) {
  const i = widgets.findIndex((w) => w.id === from)
  if (i < 0) return widgets
  const out = [...widgets]
  const [w] = out.splice(i, 1)
  out.splice(Math.max(0, Math.min(out.length, to)), 0, w)
  return out
}

/**
 * 按行排的网格：每个部件占 w 栏，一行放不下就换行。返回每个部件的 { row, col }（拖动时找落点、键盘上下移用）。
 * cols：一行几栏（手机上 1，所有部件都占满一行）
 */
export function layoutRows(widgets, cols = 12) {
  const out = []
  let row = 0
  let col = 0
  for (const w of widgets) {
    const span = cols === 1 ? 1 : widthOf(w)
    if (col + span > cols) {
      row++
      col = 0
    }
    out.push({ id: w.id, row, col, span })
    col += span
  }
  return out
}
