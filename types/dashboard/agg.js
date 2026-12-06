// 数据看板：取值、筛选（作品数据用）、聚合、分组（纯函数；单元测试见 packages/type-kit/test/dashboard-agg.test.js）。
// 两种行：工作区数据库的 DbRow（{ id, title, props, url }，props 按属性 key、选项存 id）和作品数据的 Row（{ id, data, … }）。
// 部件里写的是属性名（也认 key），这里换成取值函数，值统一成：数字、字符串、字符串数组、日期 { start, end? }、布尔。
import { bucketKey, bucketRange, dayKey, ymd } from './format.js'

export const EMPTY = '\u0000empty' // 空值那一组
export const OTHER = '\u0000other' // 折起来的“其他”

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)

/** 选项列表：[{ id, name, color }]（库里可能直接是数组，也可能是 { options: [...] }） */
export function optionsOf(prop) {
  const o = prop?.options
  const list = Array.isArray(o) ? o : Array.isArray(o?.options) ? o.options : []
  return list.filter((x) => x && (typeof x.id === 'string' || typeof x.name === 'string'))
}

/** 按名字（或 key，不分大小写）找库的属性 */
export function findProp(schema, ref) {
  if (!schema || typeof ref !== 'string') return null
  const props = schema.props ?? []
  const r = ref.trim()
  return (
    props.find((p) => p.name === r) ??
    props.find((p) => p.key === r) ??
    props.find((p) => String(p.name).toLowerCase() === r.toLowerCase()) ??
    null
  )
}

const NUMBERISH = new Set(['number', 'unique_id'])
const DATEISH = new Set(['date', 'created_time', 'updated_time'])
const PEOPLE = new Set(['person', 'created_by', 'updated_by'])

/** 人的 id（库里可能带 user: 前缀）→ 名字 */
function personName(id, people) {
  if (typeof id !== 'string') return isObj(id) ? String(id.name ?? id.id ?? '') : String(id ?? '')
  const bare = id.replace(/^(user|agent):/, '')
  return people?.get(id) ?? people?.get(bare) ?? bare
}

/**
 * 取值函数。schema 有值是库（ref 换成属性），否则是作品数据（ref 是 data 里的字段名；created_at / updated_at 是行的时间）。
 * 返回 { get(row), type, prop, name, options? }，type：number | text | option | options | date | bool | people | any。
 * 库里没有这个属性时返回 null。
 */
export function getter(schema, ref, ctx = {}) {
  if (schema) {
    const p = findProp(schema, ref)
    if (!p) return null
    const key = p.key
    const type = p.type
    const base = { prop: p, name: p.name }
    if (type === 'title') return { ...base, type: 'text', get: (r) => r.title ?? r.props?.[key] ?? '' }
    if (type === 'select' || type === 'status') {
      const opts = optionsOf(p)
      const byId = new Map(opts.map((o) => [o.id, o.name]))
      return { ...base, type: 'option', options: opts.map((o) => o.name), get: (r) => { const v = r.props?.[key]; return v == null || v === '' ? null : byId.get(v) ?? String(v) } }
    }
    if (type === 'multi_select') {
      const opts = optionsOf(p)
      const byId = new Map(opts.map((o) => [o.id, o.name]))
      return { ...base, type: 'options', options: opts.map((o) => o.name), get: (r) => { const v = r.props?.[key]; return Array.isArray(v) ? v.map((x) => byId.get(x) ?? String(x)) : v == null ? [] : [byId.get(v) ?? String(v)] } }
    }
    if (NUMBERISH.has(type)) return { ...base, type: 'number', get: (r) => toNum(r.props?.[key]) }
    if (DATEISH.has(type)) return { ...base, type: 'date', get: (r) => toDate(r.props?.[key] ?? (type === 'created_time' ? r.created_at : type === 'updated_time' ? r.updated_at : undefined)) }
    if (type === 'checkbox') return { ...base, type: 'bool', get: (r) => r.props?.[key] === true }
    if (PEOPLE.has(type)) return { ...base, type: 'people', get: (r) => { const v = r.props?.[key]; return (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => personName(x, ctx.people)) } }
    if (type === 'relation') return { ...base, type: 'options', get: (r) => (Array.isArray(r.props?.[key]) ? r.props[key].map(String) : []) }
    // 公式、汇总、文字、网址……：按值本身
    return { ...base, type: type === 'formula' || type === 'rollup' ? 'any' : 'text', get: (r) => plain(r.props?.[key]) }
  }
  if (typeof ref !== 'string' || !ref) return null
  if (ref === 'created_at' || ref === 'updated_at') return { name: ref, type: 'date', get: (r) => toDate(r[ref]) }
  if (ref === 'created_by' || ref === 'updated_by') return { name: ref, type: 'people', get: (r) => (r[ref] ? [String(r[ref].name ?? r[ref].id)] : []) }
  return { name: ref, type: 'any', get: (r) => plain(r.data?.[ref]) }
}

/** 值整理成能比较的样子：日期对象留着，其余对象变字符串 */
function plain(v) {
  if (v === undefined) return null
  if (isObj(v) && typeof v.start === 'string') return v
  if (isObj(v)) return JSON.stringify(v)
  return v
}

export function toNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v.replace(/,/g, '')))) return Number(v.replace(/,/g, ''))
  if (typeof v === 'boolean') return v ? 1 : 0
  return null
}

function toDate(v) {
  if (v === null || v === undefined || v === '') return null
  if (isObj(v) && v.start) return v
  if (typeof v === 'number') return { start: new Date(v).toISOString(), ms: v }
  if (typeof v === 'string' && ymd(v)) return { start: v }
  return null
}

export const isEmpty = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0) || v === false

/** 值的类型（作品数据的字段没有表结构：看值） */
function kindOf(g, v) {
  if (g.type !== 'any') return g.type
  if (typeof v === 'number') return 'number'
  if (typeof v === 'boolean') return 'bool'
  if (Array.isArray(v)) return 'options'
  if (isObj(v) && v.start) return 'date'
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return 'date'
  return 'text'
}

// ---------- 筛选（作品数据的行；库的行由服务器筛） ----------

const lower = (s) => String(s ?? '').trim().toLowerCase()

function dayOf(v) {
  if (typeof v === 'number' || typeof v === 'boolean') return null
  const x = ymd(isObj(v) ? v.start : v)
  return x ? dayKey(x) : null
}

function cmp(cell, want) {
  // 数字和数字比；日期和日期比（按天）；其余按字符串
  const a = typeof cell === 'boolean' ? null : toNum(cell)
  const b = typeof want === 'boolean' ? null : toNum(want)
  if (a !== null && b !== null) return a - b
  const da = dayOf(cell)
  const db = dayOf(want)
  if (da && db) return da < db ? -1 : da > db ? 1 : 0
  return lower(cell).localeCompare(lower(want))
}

function eq(cell, want) {
  if (Array.isArray(want)) return want.some((w) => eq(cell, w))
  if (Array.isArray(cell)) return cell.some((c) => eq(c, want))
  if (typeof cell === 'boolean' || typeof want === 'boolean') return (cell === true) === (want === true || want === 'true')
  if (cell === null || cell === undefined) return want === null || want === ''
  return cmp(cell, want) === 0
}

/** 一条条件（cond 同库的筛选：eq neq contains not_contains starts_with ends_with gt gte lt lte empty not_empty checked unchecked） */
export function matchItem(item, row, get) {
  const v = get(row)
  const w = item.value
  switch (item.cond) {
    case 'eq':
    case 'is':
      return eq(v, w)
    case 'neq':
    case 'is_not':
      return !eq(v, w)
    case 'contains':
      return Array.isArray(v) ? v.some((x) => lower(x).includes(lower(w))) : lower(isObj(v) ? v.start : v).includes(lower(w))
    case 'not_contains':
      return !(Array.isArray(v) ? v.some((x) => lower(x).includes(lower(w))) : lower(isObj(v) ? v.start : v).includes(lower(w)))
    case 'starts_with':
      return lower(v).startsWith(lower(w))
    case 'ends_with':
      return lower(v).endsWith(lower(w))
    case 'gt':
    case 'after':
      return !isEmpty(v) && cmp(v, w) > 0
    case 'gte':
    case 'on_or_after':
      return !isEmpty(v) && cmp(v, w) >= 0
    case 'lt':
    case 'before':
      return !isEmpty(v) && cmp(v, w) < 0
    case 'lte':
    case 'on_or_before':
      return !isEmpty(v) && cmp(v, w) <= 0
    case 'empty':
    case 'is_empty':
      return isEmpty(v)
    case 'not_empty':
    case 'is_not_empty':
      return !isEmpty(v)
    case 'checked':
      return v === true
    case 'unchecked':
      return v !== true
    default:
      throw Object.assign(new Error(`unsupported condition "${item.cond}"`), { code: 'bad_filter', cond: item.cond })
  }
}

/** 筛选：{ op: 'and' | 'or', items: [条件或嵌套的组] }；没有筛选都算对上 */
export function matchFilter(filter, row, getterOf) {
  if (!filter) return true
  if (Array.isArray(filter)) return filter.every((f) => matchFilter(f, row, getterOf))
  if (Array.isArray(filter.items)) {
    const or = filter.op === 'or'
    if (!filter.items.length) return true
    for (const it of filter.items) {
      const ok = matchFilter(it, row, getterOf)
      if (or && ok) return true
      if (!or && !ok) return false
    }
    return !or
  }
  if (typeof filter.prop === 'string') {
    const g = getterOf(filter.prop)
    if (!g) throw Object.assign(new Error(`no field "${filter.prop}"`), { code: 'no_prop', prop: filter.prop })
    return matchItem(filter, row, g.get)
  }
  return true
}

/** 排序（作品数据的行）：[{ prop, dir }] 或一个 */
export function sortRows(rows, sort, getterOf) {
  const list = (Array.isArray(sort) ? sort : sort ? [sort] : []).filter((s) => s && typeof s.prop === 'string')
  if (!list.length) return rows
  const gs = list.map((s) => ({ g: getterOf(s.prop), dir: s.dir === 'desc' ? -1 : 1 }))
  return [...rows].sort((a, b) => {
    for (const { g, dir } of gs) {
      if (!g) continue
      const x = g.get(a)
      const y = g.get(b)
      if (isEmpty(x) && isEmpty(y)) continue
      if (isEmpty(x)) return 1
      if (isEmpty(y)) return -1
      const c = cmp(Array.isArray(x) ? x[0] : x, Array.isArray(y) ? y[0] : y)
      if (c) return c * dir
    }
    return 0
  })
}

// ---------- 聚合 ----------

/**
 * 一组行的值。spec: { op: count | sum | avg | min | max | distinct | share, prop? }。
 * share：rows 里在 match（行 id 的集合）中的比例。没有能算的数时 sum 是 0，其余是 null。
 */
export function aggregate(rows, spec, g, match) {
  const op = spec?.op ?? 'count'
  if (op === 'count') {
    if (!g) return rows.length
    let n = 0
    for (const r of rows) if (!isEmpty(g.get(r))) n++
    return n
  }
  if (op === 'share') {
    if (!rows.length) return null
    let n = 0
    for (const r of rows) if (match?.has(r.id)) n++
    return n / rows.length
  }
  if (op === 'distinct') {
    const s = new Set()
    for (const r of rows) {
      const v = g ? g.get(r) : r.id
      for (const x of Array.isArray(v) ? v : [v]) if (!isEmpty(x)) s.add(isObj(x) ? String(x.start) : typeof x === 'string' ? x.trim() : x)
    }
    return s.size
  }
  let sum = 0
  let n = 0
  let min = Infinity
  let max = -Infinity
  for (const r of rows) {
    const v = toNum(g ? g.get(r) : null)
    if (v === null) continue
    sum += v
    n++
    if (v < min) min = v
    if (v > max) max = v
  }
  if (op === 'sum') return sum
  if (!n) return null
  if (op === 'avg') return sum / n
  if (op === 'min') return min
  if (op === 'max') return max
  throw Object.assign(new Error(`unknown aggregation "${op}"`), { code: 'bad_op' })
}

// ---------- 分组 ----------

/** 一行的分组键（数组：多选一行算进几组）。日期按桶；空值是 EMPTY */
export function groupKeys(row, g, bucket) {
  const v = g.get(row)
  const kind = kindOf(g, v)
  if (kind === 'date') {
    const k = bucketKey(isObj(v) ? (v.ms ?? v.start) : v, bucket ?? 'day')
    return [k ?? EMPTY]
  }
  if (kind === 'options' || kind === 'people') return Array.isArray(v) && v.length ? [...new Set(v.map(String))] : [EMPTY]
  if (kind === 'bool') return [v === true ? 'true' : 'false']
  if (isEmpty(v)) return [EMPTY]
  return [typeof v === 'number' ? String(v) : String(v).trim()]
}

const collator = typeof Intl !== 'undefined' ? new Intl.Collator(['zh', 'en'], { numeric: true }) : null
const byLabel = (a, b) => (collator ? collator.compare(a, b) : a < b ? -1 : a > b ? 1 : 0)

/**
 * 分组、聚合成图表用的模型。
 * spec: { value, groupBy, bucket, series, sort, limit, other, fill, keep: 'first' | 'last' }
 * getterOf(ref) → 取值函数；match：share 用的行 id 集合。
 * 返回 {
 *   keyType: 'date' | 'option' | 'bool' | 'text' | 'number' | null, bucket,
 *   groups: [{ key, values: [每个系列的值], rows: [每个系列的行] , total }],
 *   series: [{ key, name? }], rowCount, hidden（limit 去掉的组数）
 * }
 */
export function buildGroups(rows, spec, getterOf, match) {
  const vg = spec.value?.prop ? getterOf(spec.value.prop) : null
  if (spec.value?.prop && !vg) throw Object.assign(new Error(`no field "${spec.value.prop}"`), { code: 'no_prop', prop: spec.value.prop })
  const agg = (rs) => aggregate(rs, spec.value ?? { op: 'count' }, vg, match)
  const gg = spec.groupBy ? getterOf(spec.groupBy) : null
  if (spec.groupBy && !gg) throw Object.assign(new Error(`no field "${spec.groupBy}"`), { code: 'no_prop', prop: spec.groupBy })
  const sg = spec.series ? getterOf(spec.series) : null
  if (spec.series && !sg) throw Object.assign(new Error(`no field "${spec.series}"`), { code: 'no_prop', prop: spec.series })

  // 键的类型：看第一个非空的值
  const typeOf = (g) => {
    if (!g) return null
    if (spec.bucket && g === gg) return 'date'
    if (g.type !== 'any') return g.type === 'options' || g.type === 'people' ? 'option' : g.type
    for (const r of rows) {
      const v = g.get(r)
      if (!isEmpty(v)) return kindOf(g, v) === 'options' ? 'option' : kindOf(g, v)
    }
    return 'text'
  }
  const keyType = typeOf(gg)
  const bucket = keyType === 'date' ? spec.bucket ?? 'day' : null
  const seriesType = typeOf(sg)
  const seriesBucket = seriesType === 'date' ? 'month' : null

  // 分组
  const map = new Map()
  const seriesKeys = new Map() // key → 行数（排系列用）
  for (const r of rows) {
    const ks = gg ? groupKeys(r, gg, bucket) : ['']
    const ss = sg ? groupKeys(r, sg, seriesBucket) : ['']
    for (const k of ks) {
      let m = map.get(k)
      if (!m) map.set(k, (m = new Map()))
      for (const s of ss) {
        let list = m.get(s)
        if (!list) m.set(s, (list = []))
        list.push(r)
        seriesKeys.set(s, (seriesKeys.get(s) ?? 0) + 1)
      }
    }
  }

  // 系列：选项按库里的顺序，日期按先后，其余按名字（颜色跟着系列走，不跟着大小排名变）；
  // 最多 8 个，多的并成“其他”（选项、日期留前 7 个，其余留行数最多的 7 个）
  let series = [...seriesKeys.keys()]
  let foldSeries = null
  if (sg) {
    const order = sg.options
    const natural = (a, b) => (a === EMPTY ? 1 : b === EMPTY ? -1 : 0) || (order && seriesType === 'option' ? rank(order, a) - rank(order, b) : 0) || (seriesType === 'date' ? (a < b ? -1 : a > b ? 1 : 0) : byLabel(a, b))
    let keep = series
    if (series.length > 8) {
      keep = (order && seriesType === 'option') || seriesType === 'date' ? [...series].sort(natural).slice(0, 7) : [...series].sort((a, b) => seriesKeys.get(b) - seriesKeys.get(a) || natural(a, b)).slice(0, 7)
      foldSeries = new Set(series.filter((x) => !keep.includes(x)))
    }
    series = [...keep].sort(natural)
    if (foldSeries) series.push(OTHER)
  }
  if (!series.length) series = ['']

  const groupOf = (k, m) => {
    const lists = series.map((s) => {
      if (s === OTHER) return [...m.entries()].filter(([x]) => foldSeries.has(x)).flatMap(([, l]) => l)
      return m.get(s) ?? []
    })
    const all = sg ? [...new Set(lists.flat())] : lists[0]
    return { key: k, values: lists.map(agg), rows: lists, total: sg ? agg(all) : null, all }
  }
  let groups = [...map.entries()].map(([k, m]) => groupOf(k, m))
  for (const g of groups) if (g.total === null) g.total = g.values[0]

  // 日期轴上不放“没有日期”那一组（单独数出来，页面上说一句）
  let undated = 0
  if (keyType === 'date') {
    const e = groups.find((g) => g.key === EMPTY)
    if (e) {
      undated = (e.all ?? e.rows.flat()).length
      groups = groups.filter((g) => g !== e)
    }
  }
  // 日期：补上中间没有数据的桶（count / sum 是 0，其余是空）
  if (keyType === 'date' && spec.fill !== false && groups.length) {
    const keys = groups.map((g) => g.key).filter((k) => k !== EMPTY).sort()
    if (keys.length) {
      const range = bucketRange(keys[0], keys[keys.length - 1], bucket)
      if (range) {
        const have = new Map(groups.map((g) => [g.key, g]))
        const zero = ['count', 'sum', 'distinct', undefined].includes(spec.value?.op) ? 0 : null
        const fill = (k) => have.get(k) ?? { key: k, values: series.map(() => zero), rows: series.map(() => []), total: zero, all: [] }
        groups = range.map(fill)
      }
    }
  }

  // 排序
  const sort = spec.sort ?? (keyType === 'date' || keyType === 'option' || keyType === 'bool' || keyType === 'number' ? 'natural' : 'value-desc')
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : -Infinity)
  const natural = (a, b) => {
    if (a.key === EMPTY) return 1
    if (b.key === EMPTY) return -1
    if (keyType === 'date') return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
    if (keyType === 'option' && gg?.options) return rank(gg.options, a.key) - rank(gg.options, b.key) || byLabel(a.key, b.key)
    if (keyType === 'bool') return a.key === 'true' ? -1 : 1
    if (keyType === 'number') return Number(a.key) - Number(b.key)
    return byLabel(a.key, b.key)
  }
  if (sort === 'value-desc') groups.sort((a, b) => num(b.total) - num(a.total) || natural(a, b))
  else if (sort === 'value-asc') groups.sort((a, b) => num(a.total) - num(b.total) || natural(a, b))
  else if (sort === 'label-asc') groups.sort((a, b) => (keyType === 'date' || keyType === 'option' ? natural(a, b) : byLabel(a.key, b.key)))
  else if (sort === 'label-desc') groups.sort((a, b) => -(keyType === 'date' || keyType === 'option' ? natural(a, b) : byLabel(a.key, b.key)))
  else groups.sort(natural)

  // 只留前 N 组（日期默认留最近的 N 个）；other 时剩下的并成“其他”
  let hidden = 0
  if (spec.limit && groups.length > spec.limit) {
    const n = spec.limit
    const keepLast = spec.keep ? spec.keep === 'last' : keyType === 'date' && (sort === 'natural' || sort === 'label-asc')
    const kept = keepLast ? groups.slice(-n) : groups.slice(0, spec.other ? n - 1 : n)
    const rest = groups.filter((g) => !kept.includes(g))
    hidden = rest.length
    groups = kept
    if (spec.other && !keepLast && rest.length) {
      const lists = series.map((_, i) => [...new Set(rest.flatMap((g) => g.rows[i]))])
      const all = [...new Set(rest.flatMap((g) => g.all))]
      groups.push({ key: OTHER, values: lists.map(agg), rows: lists, total: agg(all), all, folded: rest.length })
      hidden = 0
    }
  }
  return {
    keyType,
    bucket,
    seriesType,
    groups,
    series: series.map((k) => ({ key: k })),
    rowCount: rows.length,
    hidden,
    undated,
  }
}

function rank(order, key) {
  const i = order.indexOf(key)
  return i < 0 ? order.length + (key === EMPTY ? 1 : 0) : i
}

/**
 * 直接写的数（data）→ 和 buildGroups 一样的模型：{ labels, series: [{ name, values }] }
 */
export function groupsFromData(data) {
  const labels = Array.isArray(data?.labels) ? data.labels.map((l) => String(l)) : []
  const ser = Array.isArray(data?.series) ? data.series : []
  const series = ser.map((s, i) => ({ key: String(s?.name ?? `#${i + 1}`), name: String(s?.name ?? '') }))
  const groups = labels.map((l, i) => {
    const values = ser.map((s) => toNum(s?.values?.[i]))
    const nums = values.filter((v) => v !== null)
    return { key: l, values, rows: null, total: nums.length ? nums.reduce((a, b) => a + b, 0) : null }
  })
  const dates = labels.length > 0 && labels.every((l) => /^\d{4}-\d{2}(-\d{2})?$/.test(l))
  return {
    keyType: dates ? 'date' : 'text',
    bucket: dates ? (labels.every((l) => /^\d{4}-\d{2}$/.test(l)) ? 'month' : 'day') : null,
    groups,
    series: series.length ? series : [{ key: '' }],
    rowCount: null,
    hidden: 0,
  }
}

/** 按 limit 截（直接写的数） */
export function limitGroups(model, limit) {
  if (!limit || model.groups.length <= limit) return model
  return { ...model, groups: model.groups.slice(0, limit), hidden: model.groups.length - limit }
}

/** 环形图：去掉 ≤ 0 的，最多 maxSlices 块，多的并成“其他” */
export function donutSlices(groups, maxSlices = 6) {
  const pos = groups.filter((g) => typeof g.total === 'number' && g.total > 0)
  const dropped = groups.length - pos.length
  if (pos.length <= maxSlices) return { slices: pos, dropped }
  const sorted = [...pos].sort((a, b) => b.total - a.total)
  const keep = new Set(sorted.slice(0, maxSlices - 1))
  const rest = pos.filter((g) => !keep.has(g))
  const other = { key: OTHER, total: rest.reduce((a, g) => a + g.total, 0), values: [rest.reduce((a, g) => a + g.total, 0)], rows: null, folded: rest.length, all: rest.flatMap((g) => g.all ?? []) }
  return { slices: [...pos.filter((g) => keep.has(g)), other], dropped }
}

/** 趋势（KPI 的小折线）：按日期分桶，留最近 n 个 */
export function trendValues(rows, spec, getterOf, match, n = 12) {
  const m = buildGroups(rows, { value: spec.value, groupBy: spec.groupBy, bucket: spec.bucket ?? 'week', limit: n, keep: 'last' }, getterOf, match)
  return m.groups.filter((g) => g.key !== EMPTY).map((g) => ({ key: g.key, value: g.total }))
}
