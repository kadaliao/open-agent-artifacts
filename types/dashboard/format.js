// 数据看板：数字、日期的格式化和坐标轴刻度（纯函数，不碰 DOM；单元测试见 packages/type-kit/test/dashboard-format.test.js）。
// 不用 Intl：各环境的输出不一样（空格、符号位置），看板要在哪都一样，而且要能测。

const SYMBOL = { CNY: '¥', USD: '$', EUR: '€', GBP: '£', JPY: '¥', HKD: 'HK$', TWD: 'NT$', KRW: '₩', INR: '₹', AUD: 'A$', CAD: 'C$', SGD: 'S$' }

/** 千分位：1234567.5 → "1,234,567.5"；decimals 位小数（四舍五入），trim 时去掉末尾的 0 */
export function group3(v, decimals = 0, trim = false) {
  if (!Number.isFinite(v)) return '–'
  const neg = v < 0 || Object.is(v, -0)
  let s = round(Math.abs(v), decimals).toFixed(decimals)
  if (trim && s.includes('.')) s = s.replace(/\.?0+$/, '')
  let [int, frac] = s.split('.')
  int = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const out = frac ? `${int}.${frac}` : int
  // 舍入以后是 0 的（-0.001 → 0.00）不带负号
  return neg && /[1-9]/.test(out) ? '-' + out : out
}

/** 按十进制四舍五入（避开 1.005 → 1.00 这类二进制误差） */
export function round(v, decimals = 0) {
  if (!Number.isFinite(v)) return v
  const m = Math.pow(10, decimals)
  return Math.round((v + Math.sign(v) * Number.EPSILON * Math.abs(v)) * m) / m
}

/** 紧凑写法的单位（从小到大）：中文 万 / 亿 / 万亿，英文 K / M / B / T */
const UNITS = {
  zh: [
    [1e4, '万'],
    [1e8, '亿'],
    [1e12, '万亿'],
  ],
  en: [
    [1e3, 'K'],
    [1e6, 'M'],
    [1e9, 'B'],
    [1e12, 'T'],
  ],
}
const unitsOf = (lang) => (lang === 'zh' ? UNITS.zh : UNITS.en)
const hasUnit = (abs, lang) => abs >= unitsOf(lang)[0][0]

/** 紧凑写法：12345 → 1.2万 / 12.3K；单位前的数不到 100 保留 1 位小数，再大取整；进位到了下一个单位就换单位 */
export function compact(v, lang = 'zh') {
  if (!Number.isFinite(v)) return '–'
  const abs = Math.abs(v)
  const units = unitsOf(lang)
  let i = -1
  for (let k = 0; k < units.length; k++) if (abs >= units[k][0]) i = k
  if (i < 0) return group3(v, Number.isInteger(v) ? 0 : abs < 10 ? 2 : 1, true)
  let x = abs / units[i][0]
  let d = x < 100 ? 1 : 0
  // 9999.96 万 → 10000 万：换成 1 亿
  if (i + 1 < units.length && round(x, d) * units[i][0] >= units[i + 1][0]) {
    i++
    x = abs / units[i][0]
    d = x < 100 ? 1 : 0
  }
  return (v < 0 ? '-' : '') + group3(x, d, true) + units[i][1]
}

/** 默认小数位：整数 0；小数按大小 */
function autoDecimals(v, style) {
  const abs = Math.abs(v)
  if (style === 'percent') return abs * 100 < 100 ? 1 : 0
  if (Number.isInteger(v)) return 0
  if (style === 'currency') return abs >= 1000 ? 0 : 2
  if (abs >= 1000) return 0
  if (abs >= 1) return 2
  return 3
}

/**
 * 按部件的 format 写一个数。
 * fmt: { style: 'number' | 'currency' | 'percent', currency, decimals, compact, prefix, suffix }
 * opts.compact：没写 fmt.compact 时是否用紧凑写法（KPI、坐标轴、条末标签用 'auto'：≥ 1 万才紧凑）
 * percent 的值是比例：0.324 → 32.4%
 */
export function formatValue(v, fmt = {}, lang = 'zh', opts = {}) {
  if (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v))) return '–'
  if (typeof v !== 'number') return String(v)
  const style = fmt.style ?? 'number'
  let want = fmt.compact ?? opts.compact ?? false
  const x = style === 'percent' ? v * 100 : v
  if (want === 'auto') want = Math.abs(x) >= 1e4
  const trim = fmt.decimals === undefined
  let body
  if (want && hasUnit(Math.abs(x), lang)) body = compact(x, lang)
  else {
    const d = fmt.decimals ?? autoDecimals(v, style)
    body = group3(x, d, trim && style !== 'currency')
    if (style === 'currency' && trim && /\.00$/.test(body)) body = body.slice(0, -3)
  }
  let neg = false
  if (body.startsWith('-')) {
    neg = true
    body = body.slice(1)
  }
  if (style === 'currency') {
    const code = (fmt.currency ?? 'CNY').toUpperCase()
    const sym = SYMBOL[code]
    body = sym ? sym + body : `${code} ${body}`
  } else if (style === 'percent') body += '%'
  const out = (fmt.prefix ?? '') + body + (fmt.suffix ?? '')
  return neg ? '-' + out : out
}

/** 带符号的变化：+12.4% / -3.1% / +2.0 pt；kind 'pct' 是相对变化（比例），'pt' 是百分点，'abs' 是绝对值 */
export function formatDelta(d, kind, fmt = {}, lang = 'zh') {
  if (!Number.isFinite(d)) return '–'
  const sign = d > 0 ? '+' : d < 0 ? '-' : ''
  const a = Math.abs(d)
  if (kind === 'pct') return sign + group3(a * 100, a * 100 < 10 ? 1 : 0, true) + '%'
  if (kind === 'pt') return sign + group3(a * 100, 1, false) + (lang === 'zh' ? ' 个百分点' : ' pts')
  return sign + formatValue(a, fmt, lang, { compact: 'auto' })
}

/**
 * 和上一期比：比例变化（上一期是 0 时用绝对差）；百分比格式的值用百分点。
 * 返回 { diff, kind, dir: 'up' | 'down' | 'flat' }
 */
export function compareValues(cur, prev, fmt = {}) {
  if (!Number.isFinite(cur) || !Number.isFinite(prev)) return null
  const dir = cur > prev ? 'up' : cur < prev ? 'down' : 'flat'
  if (fmt.style === 'percent') return { diff: cur - prev, kind: 'pt', dir }
  if (prev === 0) return { diff: cur - prev, kind: 'abs', dir }
  return { diff: (cur - prev) / Math.abs(prev), kind: 'pct', dir }
}

// ---------- 日期 ----------

const pad = (n) => String(n).padStart(2, '0')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 'YYYY-MM-DD…' / 毫秒数 / Date → { y, m, d }（本地日期）；认不出来是 null */
export function ymd(v) {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'object' && !(v instanceof Date) && v.start !== undefined) return ymd(v.start)
  if (typeof v === 'string') {
    // 带时区的时刻（2026-12-06T18:26:00Z，创建时间之类）：换成本地的日期
    if (/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(v.trim())) {
      const t = Date.parse(v)
      if (!Number.isNaN(t)) return ymd(new Date(t))
    }
    const m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(v.trim())
    if (m) {
      const r = { y: +m[1], m: +m[2], d: m[3] ? +m[3] : 1 }
      return r.m >= 1 && r.m <= 12 && r.d >= 1 && r.d <= 31 ? r : null
    }
    const t = Date.parse(v)
    return Number.isNaN(t) ? null : ymd(new Date(t))
  }
  const dt = typeof v === 'number' ? new Date(v) : v instanceof Date ? v : null
  if (!dt || Number.isNaN(dt.getTime())) return null
  return { y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate() }
}

/** 第几天（1970-01-01 起，按日历算，不受时区影响） */
export const dayNo = ({ y, m, d }) => Math.floor(Date.UTC(y, m - 1, d) / 86400000)
export function fromDayNo(n) {
  const dt = new Date(n * 86400000)
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() }
}
export const dayKey = (x) => `${x.y}-${pad(x.m)}-${pad(x.d)}`

/** 日期分桶的键：day 'YYYY-MM-DD'，week 那周的周一 'YYYY-MM-DD'，month 'YYYY-MM' */
export function bucketKey(v, bucket = 'day') {
  const x = ymd(v)
  if (!x) return null
  if (bucket === 'month') return `${x.y}-${pad(x.m)}`
  if (bucket === 'week') {
    const n = dayNo(x)
    const wd = (((n + 3) % 7) + 7) % 7 // 1970-01-01 是周四；周一 = 0
    return dayKey(fromDayNo(n - wd))
  }
  return dayKey(x)
}

/** 从 a 到 b（都含）的连续桶的键；超过 max 个返回 null */
export function bucketRange(a, b, bucket = 'day', max = 400) {
  const out = []
  if (bucket === 'month') {
    let [y, m] = a.split('-').map(Number)
    const [y2, m2] = b.split('-').map(Number)
    while (y < y2 || (y === y2 && m <= m2)) {
      out.push(`${y}-${pad(m)}`)
      if (out.length > max) return null
      m++
      if (m > 12) {
        m = 1
        y++
      }
    }
    return out
  }
  const step = bucket === 'week' ? 7 : 1
  const end = dayNo(ymd(b))
  for (let n = dayNo(ymd(a)); n <= end; n += step) {
    out.push(dayKey(fromDayNo(n)))
    if (out.length > max) return null
  }
  return out
}

/**
 * 桶的显示：day 11月20日 / Nov 20；week 同上（那周的周一）；month 11月 / Nov。
 * withYear：几个桶跨年时带年份（月：2025年11月 / Nov 2025；日：2025年11月20日 / Nov 20, 2025）
 */
export function formatBucket(key, bucket, lang = 'zh', withYear = false) {
  if (key === null || key === undefined) return ''
  const x = ymd(key)
  if (!x) return String(key)
  if (bucket === 'month') {
    if (lang === 'zh') return withYear ? `${x.y}年${x.m}月` : `${x.m}月`
    return withYear ? `${MONTHS[x.m - 1]} ${x.y}` : MONTHS[x.m - 1]
  }
  if (lang === 'zh') return (withYear ? `${x.y}年` : '') + `${x.m}月${x.d}日`
  return `${MONTHS[x.m - 1]} ${x.d}` + (withYear ? `, ${x.y}` : '')
}

/** 一周的范围（悬停说明用）：11月16日–22日 / Nov 16–22 */
export function formatWeek(key, lang = 'zh') {
  const x = ymd(key)
  if (!x) return String(key)
  const e = fromDayNo(dayNo(x) + 6)
  if (lang === 'zh') return `${x.m}月${x.d}日–${e.m === x.m ? '' : e.m + '月'}${e.d}日`
  return `${MONTHS[x.m - 1]} ${x.d}–${e.m === x.m ? '' : MONTHS[e.m - 1] + ' '}${e.d}`
}

/** 日期值的显示（表格里）：2026-11-20 → 2026年11月20日 / Nov 20, 2026；带时间的加 HH:MM */
export function formatDate(v, lang = 'zh') {
  const x = ymd(v)
  if (!x) return v === null || v === undefined ? '' : String(v?.start ?? v)
  const s = typeof v === 'object' && v ? v.start : v
  const time = typeof s === 'string' ? /T(\d{2}:\d{2})/.exec(s)?.[1] : null
  const end = typeof v === 'object' && v && v.end ? ymd(v.end) : null
  const one = (d) => (lang === 'zh' ? `${d.y}年${d.m}月${d.d}日` : `${MONTHS[d.m - 1]} ${d.d}, ${d.y}`)
  return one(x) + (time ? ' ' + time : '') + (end ? ' – ' + one(end) : '')
}

/** 时间（“更新于”）：HH:MM:SS */
export function formatClock(ms) {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

// ---------- 刻度 ----------

/**
 * 好看的刻度：步长取 1 / 2 / 2.5 / 5 × 10^n，大约 count 个间隔，覆盖 [min, max]。
 * 返回 { min, max, step, ticks }。min = max 时往外扩。
 */
export function niceTicks(min, max, count = 4) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, step: 1, ticks: [0, 1] }
  if (min > max) [min, max] = [max, min]
  if (min === max) {
    if (min === 0) return { min: 0, max: 1, step: 0.25, ticks: [0, 0.25, 0.5, 0.75, 1] }
    const pad = Math.abs(min) * 0.5
    if (min > 0) min = 0
    else max = 0
    if (min === max) {
      min -= pad
      max += pad
    }
  }
  const raw = (max - min) / Math.max(1, count)
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw * 0.999) ?? 10 * mag
  const lo = Math.floor(min / step + 1e-9) * step
  const hi = Math.ceil(max / step - 1e-9) * step
  const ticks = []
  const dec = Math.max(0, -Math.floor(Math.log10(step)) + (step / mag === 2.5 ? 1 : 0))
  for (let v = lo; v <= hi + step * 1e-6; v += step) ticks.push(round(v, dec + 2))
  return { min: ticks[0], max: ticks[ticks.length - 1], step, ticks }
}

/** 刻度的写法：一根轴一种写法，最大的刻度 ≥ 1 万就都用紧凑写法 */
export function formatTicks(ticks, fmt = {}, lang = 'zh') {
  const top = Math.max(...ticks.map((v) => Math.abs(fmt.style === 'percent' ? v * 100 : v)))
  const c = top >= 1e4
  const step = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) : 1
  const f = { ...fmt, compact: c }
  if (!c) {
    // 小数位跟着步长走（0.25 → 2 位，2.5 → 1 位），一根轴上位数一样
    const s = round(fmt.style === 'percent' ? step * 100 : step, 6)
    f.decimals = Math.min(4, (String(s).split('.')[1] ?? '').length)
  }
  return ticks.map((v) => formatValue(v, f, lang))
}

// ---------- 文字宽度（估算，排坐标轴标签用；页面里能量就用量的） ----------

/** 估算文字宽度（像素）：中日韩全角 1em，其余按字符大约 0.6em */
export function textWidth(s, size = 12) {
  let w = 0
  for (const ch of String(s)) {
    const c = ch.codePointAt(0)
    if (c >= 0x2e80 && c <= 0xffef) w += 1
    else if (/[ilj.,:;'|!]/.test(ch)) w += 0.3
    else if (/[mwMW@%]/.test(ch)) w += 0.85
    else if (/[A-Z0-9]/.test(ch)) w += 0.64
    else w += 0.56
  }
  return w * size
}

/** 截短到 maxW 像素内（加 …） */
export function ellipsize(s, maxW, size = 12) {
  s = String(s)
  if (textWidth(s, size) <= maxW) return s
  const chars = [...s]
  while (chars.length > 1 && textWidth(chars.join('') + '…', size) > maxW) chars.pop()
  return chars.join('') + '…'
}
