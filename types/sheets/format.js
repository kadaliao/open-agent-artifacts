// 表格的显示：数字格式（number、percent、currency、date、text，用 Intl）、编辑时的文字、输入的文字 → 值、
// 亮暗两种主题下的颜色。纯函数，不碰 DOM。

import { FErr, isoOf, numStr, parseDate, parseNumber } from './formula.js'

const DAY = 86400000
const EPOCH = Date.UTC(1899, 11, 30)

/** 格式字符串的写法（schema.json 里同一个） */
export const FMT_RE = /^(general|text|number(:(10|[0-9]))?|percent(:(10|[0-9]))?|currency:[A-Z]{3}(:(10|[0-9]))?|date(:(iso|long))?)$/

/** 'number:2' → { kind: 'number', digits: 2 }；不认识的当 general */
export function parseFmt(fmt) {
  if (!fmt || !FMT_RE.test(fmt)) return { kind: 'general' }
  const [kind, a, b] = fmt.split(':')
  if (kind === 'number') return { kind, digits: a === undefined ? 2 : +a }
  if (kind === 'percent') return { kind, digits: a === undefined ? 0 : +a }
  if (kind === 'currency') return { kind, currency: a, digits: b === undefined ? null : +b }
  if (kind === 'date') return { kind, style: a ?? 'short' }
  return { kind }
}

/** 工作簿的 locale（没写时按界面语言） */
export function localeOf(wbLocale, lang) {
  if (wbLocale) {
    try {
      return Intl.getCanonicalLocales(wbLocale)[0]
    } catch {
      /* 不认识的 locale：按界面语言 */
    }
  }
  return lang === 'zh' ? 'zh-CN' : 'en-US'
}

const cache = new Map()
function fmtter(locale, kind, opts) {
  const key = locale + '|' + kind + '|' + JSON.stringify(opts)
  let f = cache.get(key)
  if (!f) {
    try {
      f = kind === 'date' ? new Intl.DateTimeFormat(locale, opts) : new Intl.NumberFormat(locale, opts)
    } catch {
      f = kind === 'date' ? new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' }) : new Intl.NumberFormat('en-US', { maximumFractionDigits: 10 })
    }
    if (cache.size > 300) cache.clear()
    cache.set(key, f)
  }
  return f
}

/** 常规：整数原样（不加千分位），小数最多 10 位有效数字 */
export function general(n) {
  if (!Number.isFinite(n)) return '#NUM!'
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n)
  if (Math.abs(n) >= 1e15 || (Math.abs(n) < 1e-9 && n !== 0)) return numStr(n)
  return numStr(+n.toPrecision(10))
}

/** 数字按格式显示 */
export function formatNumber(n, fmt, locale) {
  if (!Number.isFinite(n)) return '#NUM!'
  const f = typeof fmt === 'string' || !fmt ? parseFmt(fmt) : fmt
  switch (f.kind) {
    case 'number':
      return fmtter(locale, 'n', { minimumFractionDigits: f.digits, maximumFractionDigits: f.digits }).format(n)
    case 'percent':
      return fmtter(locale, 'n', { style: 'percent', minimumFractionDigits: f.digits, maximumFractionDigits: f.digits }).format(n)
    case 'currency': {
      const o = { style: 'currency', currency: f.currency }
      if (f.digits !== null) {
        o.minimumFractionDigits = f.digits
        o.maximumFractionDigits = f.digits
      }
      return fmtter(locale, 'n', o).format(n)
    }
    case 'date':
      return formatDate(n, f.style, locale)
    default:
      return general(n)
  }
}

/** 序列号 → 日期文字：short（Intl 的数字日期）、iso（2026-12-07）、long（2026年12月7日 / December 7, 2026） */
export function formatDate(serial, style, locale) {
  if (!Number.isFinite(serial) || serial < -657434 || serial > 2958465) return '#NUM!'
  if (style === 'iso') return isoOf(serial)
  const d = new Date(EPOCH + Math.floor(serial) * DAY)
  const o = style === 'long' ? { dateStyle: 'long', timeZone: 'UTC' } : { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC' }
  return fmtter(locale, 'date', o).format(d)
}

/**
 * 格子显示的文字和种类：{ text, kind: 'empty' | 'num' | 'text' | 'bool' | 'err' }。
 * isDate：没写格式时按日期显示（ISO 日期的值、DATE() 之类的结果）。
 */
export function display(value, fmt, locale, isDate = false) {
  if (value === null || value === undefined || value === '') return { text: '', kind: 'empty' }
  if (value instanceof FErr) return { text: value.code, kind: 'err' }
  if (typeof value === 'boolean') return { text: value ? 'TRUE' : 'FALSE', kind: 'bool' }
  if (typeof value === 'string') return { text: value, kind: 'text' }
  const f = parseFmt(fmt)
  if (f.kind === 'general' && isDate) return { text: isoOf(value), kind: 'num' }
  if (f.kind === 'text') return { text: isDate ? isoOf(value) : numStr(value), kind: 'num' }
  return { text: formatNumber(value, f, locale), kind: 'num' }
}

/** 没写对齐时的默认：数字靠右，布尔和错误居中，文字靠左 */
export const defaultAlign = (kind) => (kind === 'num' ? 'right' : kind === 'bool' || kind === 'err' ? 'center' : 'left')

/**
 * 开始编辑时编辑框里的文字：公式带 =；百分比格式的数字写成 15%；会被当成数字、日期、布尔的文字前面加 '。
 */
export function editText(cell, value) {
  if (!cell) return ''
  if (typeof cell.f === 'string' && cell.f) return '=' + cell.f
  const v = cell.v
  if (v === undefined || v === null) return ''
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  const f = parseFmt(cell.s?.fmt)
  if (typeof v === 'number') {
    if (f.kind === 'percent') return numStr(+(v * 100).toPrecision(15)) + '%'
    if (f.kind === 'date') return isoOf(v)
    return numStr(v)
  }
  if (f.kind === 'text') return v
  if (typeof value === 'number' && parseDate(v) !== null) return v
  if (parseNumber(v) !== null || /^(true|false)$/i.test(v) || /^=/.test(v)) return "'" + v
  return v
}

const CURRENCY = { '¥': 'CNY', '￥': 'CNY', $: 'USD', '€': 'EUR', '£': 'GBP' }

/**
 * 人在格子里输入的文字 → 改动：{ f } 公式、{ v } 值、null（清空）；fmt：建议的格式（格子还没有格式时用）。
 * curFmt：格子现在的格式（text 时一律当文字；percent 时输入 15 当 15%）。
 */
export function parseInput(text, curFmt) {
  const s = String(text ?? '')
  if (s.trim() === '') return { cell: null }
  const f = parseFmt(curFmt)
  if (f.kind === 'text') return { cell: { v: s } }
  if (s[0] === '=' && s.length > 1) return { cell: { f: s.slice(1).trim() } }
  if (s[0] === "'") return { cell: { v: s.slice(1) } }
  const t = s.trim()
  if (/^(true|false)$/i.test(t)) return { cell: { v: t.toUpperCase() === 'TRUE' } }
  const d = parseDate(t)
  if (d !== null) return { cell: { v: isoOf(d) } }
  const n = parseNumber(t)
  if (n === null) return { cell: { v: s } }
  const decimals = (t.replace(/%$/, '').split('.')[1] ?? '').replace(/\D.*$/, '').length
  const cur = /^[-+]?\s*([¥￥$€£])/.exec(t)
  if (t.endsWith('%')) return { cell: { v: n }, fmt: `percent:${Math.min(decimals, 10)}` }
  if (cur) return { cell: { v: n }, fmt: `currency:${CURRENCY[cur[1]]}` }
  if (f.kind === 'percent') return { cell: { v: n / 100 } }
  if (/\d,\d{3}/.test(t)) return { cell: { v: n }, fmt: `number:${Math.min(decimals, 10)}` }
  return { cell: { v: n } }
}

// ---------- 颜色 ----------

function hexRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '')
  if (!m) return null
  const x = parseInt(m[1], 16)
  return [(x >> 16) & 255, (x >> 8) & 255, x & 255]
}
const rgbHex = (r, g, b) => '#' + [r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('')

function rgbHsl([r, g, b]) {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h / 6, s, l]
}
function hslRgb([h, s, l]) {
  if (s === 0) return [l * 255, l * 255, l * 255]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const f = (t) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255]
}

/** 相对亮度（0 黑 – 1 白） */
export function luminance(hex) {
  const c = hexRgb(hex)
  if (!c) return null
  const lin = c.map((x) => {
    x /= 255
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

/**
 * 文件里的颜色在当前主题下画成什么：亮色原样；暗色下浅底色压暗（保留色相）、深文字色提亮。
 * role：'bg' | 'fg'。颜色不合法时 null。
 */
export function themeColor(hex, theme, role) {
  const c = hexRgb(hex)
  if (!c) return null
  if (theme !== 'dark') return rgbHex(...c)
  const [h, s, l] = rgbHsl(c)
  if (role === 'bg') {
    if (l <= 0.4) return rgbHex(...c)
    return rgbHex(...hslRgb([h, s * 0.55, 0.11 + (1 - l) * 0.45]))
  }
  if (l >= 0.6) return rgbHex(...c)
  return rgbHex(...hslRgb([h, Math.min(1, s * 0.9), 0.62 + (0.6 - l) * 0.4]))
}

/** 底色很深、没写文字颜色时用白字 */
export function autoText(bgHex) {
  const L = luminance(bgHex)
  return L !== null && L < 0.18 ? '#ffffff' : null
}
