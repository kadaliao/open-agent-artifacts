// 表格的公式：地址、词法、语法、引用改写（复制、插删行列、改表名）、值和类型转换、日期、函数库、求值。
// 纯 JS，不碰 DOM，不依赖任何包；依赖图和增量重算在 engine.js。docs/m4-contract.md §6。
//
// 值的表示：数字、字符串、布尔、null（空格子）、FErr（错误值，用 ERR 里的单例）、Range（函数参数里的引用）。
// 日期是序列号（1899-12-30 起的天数，和 Excel 1900 年 3 月以后、Google 表格一致）。

// ---------- 地址 ----------

/** 最多 99999 行、702 列（A–ZZ）；内部行列从 0 数 */
export const MAX_ROWS = 99999
export const MAX_COLS = 702

/** 0 → A，25 → Z，26 → AA */
export function colName(c) {
  let s = ''
  let n = c + 1
  while (n > 0) {
    const m = (n - 1) % 26
    s = String.fromCharCode(65 + m) + s
    n = (n - 1 - m) / 26
  }
  return s
}

/** A → 0；不是列名时 -1 */
export function colIndex(name) {
  let n = 0
  for (const ch of String(name).toUpperCase()) {
    const x = ch.charCodeAt(0) - 64
    if (x < 1 || x > 26) return -1
    n = n * 26 + x
  }
  return n - 1
}

export const addr = (r, c) => colName(c) + (r + 1)

/** 'B4' → { r: 3, c: 1 }；不合法、越界时 null */
export function parseAddr(a) {
  const m = /^([A-Za-z]{1,3})([1-9][0-9]{0,5})$/.exec(String(a).trim())
  if (!m) return null
  const c = colIndex(m[1])
  const r = +m[2] - 1
  if (c < 0 || c >= MAX_COLS || r >= MAX_ROWS) return null
  return { r, c }
}

/** 'A1:B9' 或 'B4' → { r1, c1, r2, c2 }（左上到右下）；不合法时 null */
export function parseRange(s) {
  const [a, b, x] = String(s).split(':')
  if (x !== undefined) return null
  const p = parseAddr(a)
  const q = b === undefined ? p : parseAddr(b)
  if (!p || !q) return null
  return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) }
}

export const rangeStr = (g) => (g.r1 === g.r2 && g.c1 === g.c2 ? addr(g.r1, g.c1) : addr(g.r1, g.c1) + ':' + addr(g.r2, g.c2))

// ---------- 错误值 ----------

export class FErr {
  constructor(code) {
    this.code = code
  }
  toString() {
    return this.code
  }
}

export const ERR = {
  DIV0: new FErr('#DIV/0!'),
  REF: new FErr('#REF!'),
  NAME: new FErr('#NAME?'),
  VALUE: new FErr('#VALUE!'),
  NA: new FErr('#N/A'),
  NUM: new FErr('#NUM!'),
  NULL: new FErr('#NULL!'),
  CYCLE: new FErr('#CYCLE!'),
  ERROR: new FErr('#ERROR!'),
}
const ERR_BY_CODE = new Map(Object.values(ERR).map((e) => [e.code, e]))
export const errOf = (code) => ERR_BY_CODE.get(String(code).toUpperCase()) ?? ERR.ERROR
export const isErr = (x) => x instanceof FErr

/** 省略的参数（IF(A1,,1) 里的空位） */
export const MISSING = Symbol('missing')

// ---------- 日期 ----------

const DAY = 86400000
const EPOCH = Date.UTC(1899, 11, 30)

/** 年月日 → 序列号（月、日可以溢出：DATE(2026,13,1) = 2027-01-01） */
export function serialOf(y, m, d) {
  const t = new Date(0)
  t.setUTCFullYear(y, m - 1, d)
  t.setUTCHours(0, 0, 0, 0)
  return Math.round((t.getTime() - EPOCH) / DAY)
}

/** 序列号 → { y, m, d }（小数部分是时间，丢掉） */
export function ymdOf(serial) {
  const t = new Date(EPOCH + Math.floor(serial) * DAY)
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
}

const pad2 = (n) => String(n).padStart(2, '0')
export function isoOf(serial) {
  const { y, m, d } = ymdOf(serial)
  return `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`
}

/** '2026-12-07'、'2026/12/7' → 序列号；不是日期时 null */
export function parseDate(s) {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(String(s).trim())
  if (!m) return null
  const y = +m[1]
  const mo = +m[2]
  const d = +m[3]
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  const n = serialOf(y, mo, d)
  const back = ymdOf(n)
  return back.m === mo && back.d === d ? n : null
}

/** 今天（看的人的本地日期）的序列号 */
export function todaySerial(now = new Date()) {
  return serialOf(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

// ---------- 数字和文字 ----------

const trimZeros = (s) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s)

/** 数字的常规写法（最多 15 位有效数字，和 Excel 一样 0.1+0.2 显示 0.3） */
export function numStr(n) {
  if (!Number.isFinite(n)) return '#NUM!'
  if (Object.is(n, -0)) return '0'
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n)
  const s = n.toPrecision(15)
  if (s.includes('e')) {
    const [mant, exp] = s.split('e')
    const e = +exp
    return trimZeros(mant) + 'E' + (e < 0 ? '-' : '+') + String(Math.abs(e)).padStart(2, '0')
  }
  return trimZeros(s)
}

/** 15 位有效数字以内相等（0.1+0.2 = 0.3） */
export function numEq(a, b) {
  if (a === b) return true
  return +a.toPrecision(15) === +b.toPrecision(15)
}

/**
 * 文字 → 数字：'1,234.5'、'-3'、'1e3'、'50%'、'¥1,200'、'$12'、ISO 日期（变成序列号）。不是数字时 null。
 */
export function parseNumber(s) {
  let t = String(s).trim()
  if (!t) return null
  const d = parseDate(t)
  if (d !== null) return d
  let sign = 1
  if (t[0] === '-' || t[0] === '+') {
    if (t[0] === '-') sign = -1
    t = t.slice(1).trim()
  }
  t = t.replace(/^[¥$€£]\s*/, '')
  if (t[0] === '-' && sign === 1) {
    sign = -1
    t = t.slice(1)
  }
  let pct = false
  if (t.endsWith('%')) {
    pct = true
    t = t.slice(0, -1).trim()
  }
  if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(t)) t = t.replace(/,/g, '')
  if (!/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return null
  const n = sign * Number(t)
  if (!Number.isFinite(n)) return null
  return pct ? n / 100 : n
}

// ---------- 词法 ----------

const RE = {
  ws: /\s+/y,
  num: /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y,
  str: /"((?:[^"]|"")*)"/y,
  err: /#(?:DIV\/0!|REF!|NAME\?|VALUE!|N\/A|NUM!|NULL!|CYCLE!|ERROR!)/iy,
  sheetQ: /'((?:[^']|'')+)'!/y,
  sheetU: /([\p{L}\p{N}_.]+)!/uy,
  cell: /(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,6})(?::(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,6}))?(?![\p{L}\p{N}_.(!$:])/uy,
  cols: /(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![\p{L}\p{N}_.(!$:])/uy,
  rows: /(\$?)([0-9]{1,6}):(\$?)([0-9]{1,6})(?![\p{L}\p{N}_.(!$:])/uy,
  id: /[\p{L}_][\p{L}\p{N}_.]*/uy,
  op: /<=|>=|<>|[-+*/^&=<>%]/y,
}

function match(re, src, i) {
  re.lastIndex = i
  return re.exec(src)
}

const cellOk = (r, c) => r >= 0 && r < MAX_ROWS && c >= 0 && c < MAX_COLS

/** 从正则的结果拼一个引用（不合法时 null） */
function refFrom(m, kind) {
  let r1, c1, r2, c2
  let ar1 = false
  let ac1 = false
  let ar2 = false
  let ac2 = false
  if (kind === 'cell') {
    ac1 = m[1] === '$'
    c1 = colIndex(m[2])
    ar1 = m[3] === '$'
    r1 = +m[4] - 1
    if (m[6] !== undefined) {
      kind = 'range'
      ac2 = m[5] === '$'
      c2 = colIndex(m[6])
      ar2 = m[7] === '$'
      r2 = +m[8] - 1
    } else {
      r2 = r1
      c2 = c1
      ar2 = ar1
      ac2 = ac1
    }
    if (!cellOk(r1, c1) || !cellOk(r2, c2)) return null
  } else if (kind === 'cols') {
    ac1 = m[1] === '$'
    c1 = colIndex(m[2])
    ac2 = m[3] === '$'
    c2 = colIndex(m[4])
    r1 = 0
    r2 = MAX_ROWS - 1
    if (!cellOk(0, c1) || !cellOk(0, c2)) return null
  } else {
    ar1 = m[1] === '$'
    r1 = +m[2] - 1
    ar2 = m[3] === '$'
    r2 = +m[4] - 1
    c1 = 0
    c2 = MAX_COLS - 1
    if (!cellOk(r1, 0) || !cellOk(r2, 0)) return null
  }
  // 左上到右下
  if (r1 > r2) [r1, r2, ar1, ar2] = [r2, r1, ar2, ar1]
  if (c1 > c2) [c1, c2, ac1, ac2] = [c2, c1, ac2, ac1]
  return { kind, r1, c1, r2, c2, ar1, ac1, ar2, ac2 }
}

/**
 * 公式文字（不带开头的 =）→ 词：{ t, s, i, … }。t：ws num str bool err ref fn name op ( ) , bad。
 * 每个词带原文 s 和位置 i，拼回去就是原文（改写引用时只换 ref 词）。
 */
export function lex(src) {
  const out = []
  let i = 0
  const push = (tok) => {
    tok.i = i
    out.push(tok)
    i += tok.s.length
  }
  // sheet 是 null（没写表名）或表名
  const refAt = (sheet, prefix) => {
    const j = i + prefix.length
    let m
    if ((m = match(RE.cell, src, j))) {
      const ref = refFrom(m, 'cell')
      if (ref) return push({ t: 'ref', s: prefix + m[0], sheet, ...ref })
    }
    if ((m = match(RE.cols, src, j))) {
      const ref = refFrom(m, 'cols')
      if (ref) return push({ t: 'ref', s: prefix + m[0], sheet, ...ref })
    }
    if ((m = match(RE.rows, src, j))) {
      const ref = refFrom(m, 'rows')
      if (ref) return push({ t: 'ref', s: prefix + m[0], sheet, ...ref })
    }
    if (sheet !== null && (m = match(RE.err, src, j)) && m[0].toUpperCase() === '#REF!') return push({ t: 'err', s: prefix + m[0], v: ERR.REF })
    return false
  }
  while (i < src.length) {
    const ch = src[i]
    let m
    if ((m = match(RE.ws, src, i))) push({ t: 'ws', s: m[0] })
    else if (ch === '"') {
      if ((m = match(RE.str, src, i))) push({ t: 'str', s: m[0], v: m[1].replace(/""/g, '"') })
      else push({ t: 'bad', s: src.slice(i) })
    } else if (ch === '#') {
      if ((m = match(RE.err, src, i))) push({ t: 'err', s: m[0], v: errOf(m[0]) })
      else push({ t: 'bad', s: ch })
    } else if (ch === "'") {
      if ((m = match(RE.sheetQ, src, i)) && refAt(m[1].replace(/''/g, "'"), m[0]) !== false) continue
      push({ t: 'bad', s: ch })
    } else if ((ch >= '0' && ch <= '9') || ch === '.') {
      if ((m = match(RE.rows, src, i))) {
        const ref = refFrom(m, 'rows')
        if (ref) {
          push({ t: 'ref', s: m[0], sheet: null, ...ref })
          continue
        }
      }
      if ((m = match(RE.num, src, i))) push({ t: 'num', s: m[0], v: Number(m[0]) })
      else push({ t: 'bad', s: ch })
    } else if (ch === '$' || /[\p{L}_]/u.test(ch)) {
      if ((m = match(RE.sheetU, src, i)) && refAt(m[1], m[0]) !== false) continue
      if (refAt(null, '') !== false) continue
      if (ch !== '$' && (m = match(RE.id, src, i))) {
        const name = m[0]
        const up = name.toUpperCase()
        if (src[i + name.length] === '(') push({ t: 'fn', s: name, name: up })
        else if (up === 'TRUE' || up === 'FALSE') push({ t: 'bool', s: name, v: up === 'TRUE' })
        else push({ t: 'name', s: name })
      } else push({ t: 'bad', s: ch })
    } else if ((m = match(RE.op, src, i))) push({ t: 'op', s: m[0] })
    else if (ch === '(' || ch === ')' || ch === ',') push({ t: ch, s: ch })
    else push({ t: 'bad', s: ch })
  }
  return out
}

// ---------- 语法 ----------

// 二元运算的优先级（Excel）：比较 < & < 加减 < 乘除 < 乘方；一元负号比乘方高（-2^2 = 4），百分号最高
const BP = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 }
const PREFIX_BP = 6
const PCT_BP = 7

class ParseError extends Error {}

/**
 * 公式文字（不带 =）→ 语法树。不合法时抛 ParseError（message 说哪里不对）。
 * 节点：num str bool err ref name missing neg pos pct bin fn。
 */
export function parse(src) {
  const toks = lex(src).filter((x) => x.t !== 'ws')
  let k = 0
  const peek = () => toks[k]
  const fail = (msg) => {
    throw new ParseError(msg)
  }
  const expect = (t) => {
    const x = toks[k]
    if (!x || x.t !== t) fail(`expected ${t}` + (x ? ` at ${x.i + 1}` : ' at the end'))
    k++
    return x
  }

  function prefix() {
    const x = toks[k++]
    if (!x) fail('unexpected end')
    switch (x.t) {
      case 'num':
      case 'str':
      case 'bool':
        return { t: x.t, v: x.v }
      case 'err':
        return { t: 'err', v: x.v }
      case 'ref':
        return { t: 'ref', sheet: x.sheet, kind: x.kind, r1: x.r1, c1: x.c1, r2: x.r2, c2: x.c2 }
      case 'name':
        return { t: 'name', v: x.s }
      case '(': {
        const e = expr(0)
        expect(')')
        return e
      }
      case 'fn': {
        expect('(')
        const args = []
        if (peek()?.t === ')') {
          k++
          return { t: 'fn', name: x.name, args }
        }
        for (;;) {
          const p = peek()
          if (p && (p.t === ',' || p.t === ')')) args.push({ t: 'missing' })
          else args.push(expr(0))
          const sep = toks[k++]
          if (!sep) fail('missing )')
          if (sep.t === ')') break
          if (sep.t !== ',') fail(`unexpected ${sep.s} at ${sep.i + 1}`)
        }
        return { t: 'fn', name: x.name, args }
      }
      case 'op':
        if (x.s === '-') return { t: 'neg', a: expr(PREFIX_BP) }
        if (x.s === '+') return { t: 'pos', a: expr(PREFIX_BP) }
        break
    }
    fail(`unexpected ${x.s} at ${x.i + 1}`)
  }

  function expr(min) {
    let left = prefix()
    for (;;) {
      const x = peek()
      if (!x || x.t !== 'op') break
      if (x.s === '%') {
        if (PCT_BP <= min) break
        k++
        left = { t: 'pct', a: left }
        continue
      }
      const bp = BP[x.s]
      if (!bp || bp <= min) break
      k++
      left = { t: 'bin', op: x.s, a: left, b: expr(bp) }
    }
    return left
  }

  if (!toks.length) fail('empty formula')
  const bad = toks.find((x) => x.t === 'bad')
  if (bad) fail(`unexpected ${bad.s} at ${bad.i + 1}`)
  const ast = expr(0)
  if (k < toks.length) fail(`unexpected ${toks[k].s} at ${toks[k].i + 1}`)
  return ast
}

/** 解析，不抛：{ ast } 或 { error } */
export function tryParse(src) {
  try {
    return { ast: parse(src) }
  } catch (e) {
    if (e instanceof ParseError) return { error: e.message }
    throw e
  }
}

// ---------- 引用改写 ----------

/** 表名要不要加引号 */
export function quoteSheet(name) {
  if (/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name) && !/^[A-Za-z]{1,3}[0-9]+$/.test(name) && !/^(TRUE|FALSE)$/i.test(name) && !/^R\d*C\d*$/i.test(name))
    return name
  return "'" + name.replace(/'/g, "''") + "'"
}

/** 引用 → 文字（表名按需加引号；左上角在前） */
export function refText(ref) {
  if (ref.r1 > ref.r2) ref = { ...ref, r1: ref.r2, r2: ref.r1, ar1: ref.ar2, ar2: ref.ar1 }
  if (ref.c1 > ref.c2) ref = { ...ref, c1: ref.c2, c2: ref.c1, ac1: ref.ac2, ac2: ref.ac1 }
  const pre = ref.sheet != null ? quoteSheet(ref.sheet) + '!' : ''
  const col = (c, abs) => (abs ? '$' : '') + colName(c)
  const row = (r, abs) => (abs ? '$' : '') + (r + 1)
  if (ref.kind === 'cols') return pre + col(ref.c1, ref.ac1) + ':' + col(ref.c2, ref.ac2)
  if (ref.kind === 'rows') return pre + row(ref.r1, ref.ar1) + ':' + row(ref.r2, ref.ar2)
  const a = col(ref.c1, ref.ac1) + row(ref.r1, ref.ar1)
  if (ref.kind === 'cell') return pre + a
  return pre + a + ':' + col(ref.c2, ref.ac2) + row(ref.r2, ref.ar2)
}

/** 把公式里的每个引用交给 fn：返回新的引用、'#REF!'（删掉了）或 undefined（不变）。其余原样保留。 */
export function mapRefs(src, fn) {
  let changed = false
  const out = lex(src).map((x) => {
    if (x.t !== 'ref') return x.s
    const r = fn(x)
    if (r === undefined) return x.s
    changed = true
    return r === '#REF!' ? '#REF!' : refText(r)
  })
  return changed ? out.join('') : src
}

/**
 * 复制、填充：相对引用移 dr 行 dc 列（$ 的不动）。移出表格的变 #REF!。
 */
export function shiftFormula(src, dr, dc) {
  if (!dr && !dc) return src
  return mapRefs(src, (x) => {
    const r = { ...x }
    if (x.kind !== 'cols') {
      if (!x.ar1) r.r1 += dr
      if (!x.ar2) r.r2 += dr
    }
    if (x.kind !== 'rows') {
      if (!x.ac1) r.c1 += dc
      if (!x.ac2) r.c2 += dc
    }
    if (r.r1 < 0 || r.c1 < 0 || r.r2 >= MAX_ROWS || r.c2 >= MAX_COLS || r.r2 < 0 || r.c2 < 0) return '#REF!'
    if (r.r1 === x.r1 && r.r2 === x.r2 && r.c1 === x.c1 && r.c2 === x.c2) return undefined
    return r
  })
}

/** 一段 [lo, hi] 在 at 处插入 n 个之后 */
function insertSpan(lo, hi, at, n) {
  return [lo >= at ? lo + n : lo, hi >= at ? hi + n : hi]
}
/** 一段 [lo, hi] 删掉 [at, at+n) 之后；整段都删了时 null */
function deleteSpan(lo, hi, at, n) {
  const end = at + n
  const a = lo < at ? lo : lo >= end ? lo - n : at
  const b = hi < at ? hi : hi >= end ? hi - n : at - 1
  return b < a ? null : [a, b]
}

/**
 * 插入 / 删除行列时调整公式里的引用（$ 的也调，和 Excel 一样）。
 * op：{ sheet: 被改的表名, axis: 'row' | 'col', at: 从 0 数的位置, n: 正数插入、负数删除 }；
 * home：公式所在的表名（不写表名的引用指它）。删掉的引用变 #REF!。
 */
export function adjustFormula(src, op, home) {
  const target = op.sheet.toLowerCase()
  const homeHit = home.toLowerCase() === target
  return mapRefs(src, (x) => {
    if (x.sheet != null ? x.sheet.toLowerCase() !== target : !homeHit) return undefined
    const r = { ...x }
    const rowAxis = op.axis === 'row'
    if (rowAxis ? x.kind === 'cols' : x.kind === 'rows') return undefined
    const [lo, hi] = rowAxis ? [x.r1, x.r2] : [x.c1, x.c2]
    let span
    if (op.n > 0) {
      span = insertSpan(lo, hi, op.at, op.n)
      if (span[1] >= (rowAxis ? MAX_ROWS : MAX_COLS)) return '#REF!'
    } else {
      span = deleteSpan(lo, hi, op.at, -op.n)
      if (!span) return '#REF!'
    }
    if (span[0] === lo && span[1] === hi) return undefined
    if (rowAxis) [r.r1, r.r2] = span
    else [r.c1, r.c2] = span
    return r
  })
}

/** 改表名：引用旧名字的改成新名字 */
export function renameSheetIn(src, oldName, newName) {
  const o = oldName.toLowerCase()
  return mapRefs(src, (x) => (x.sheet != null && x.sheet.toLowerCase() === o ? { ...x, sheet: newName } : undefined))
}

/** 删表：引用它的变 #REF! */
export function dropSheetIn(src, name) {
  const o = name.toLowerCase()
  return mapRefs(src, (x) => (x.sheet != null && x.sheet.toLowerCase() === o ? '#REF!' : undefined))
}

/** 统一写法：函数名、引用、TRUE / FALSE 大写（=sum(a1:b2) → SUM(A1:B2)），其余原样 */
export function normalizeFormula(src) {
  return lex(src)
    .map((x) => {
      if (x.t === 'fn') return x.name
      if (x.t === 'ref') return refText(x)
      if (x.t === 'bool') return x.v ? 'TRUE' : 'FALSE'
      if (x.t === 'err') return x.v.code
      return x.s
    })
    .join('')
}

/** 公式里的引用（给编辑时高亮用）：[{ sheet, r1, c1, r2, c2, i, s }] */
export function refsOf(src) {
  return lex(src)
    .filter((x) => x.t === 'ref')
    .map((x) => ({ sheet: x.sheet, kind: x.kind, r1: x.r1, c1: x.c1, r2: x.r2, c2: x.c2, i: x.i, s: x.s }))
}

// ---------- 引用的值 ----------

/**
 * 一块格子（函数参数里的引用）。sheet 要有：get(r, c) → 值、maxRow / maxCol（用到的最后一行 / 列，没有时 -1）。
 * 整列、整行引用的范围很大，遍历时截到 sheet 用到的部分。
 */
export class Range {
  constructor(sheet, r1, c1, r2, c2) {
    this.sheet = sheet
    this.r1 = r1
    this.c1 = c1
    this.r2 = r2
    this.c2 = c2
  }
  get height() {
    return this.r2 - this.r1 + 1
  }
  get width() {
    return this.c2 - this.c1 + 1
  }
  /** 截到用到的部分之后的行数、列数 */
  get usedHeight() {
    return Math.max(0, Math.min(this.r2, this.sheet.maxRow) - this.r1 + 1)
  }
  get usedWidth() {
    return Math.max(0, Math.min(this.c2, this.sheet.maxCol) - this.c1 + 1)
  }
  /** 相对位置的值（从 0 数） */
  at(i, j = 0) {
    return this.sheet.get(this.r1 + i, this.c1 + j)
  }
  /** 按行遍历不空的值：cb(v, i, j) */
  each(cb) {
    const h = this.usedHeight
    const w = this.usedWidth
    for (let i = 0; i < h; i++)
      for (let j = 0; j < w; j++) {
        const v = this.sheet.get(this.r1 + i, this.c1 + j)
        if (v !== null && v !== undefined) cb(v, i, j)
      }
  }
}

const isRange = (x) => x instanceof Range

// ---------- 类型转换（不行时抛 FErr） ----------

function num(v) {
  if (typeof v === 'number') return v
  if (v === null || v === undefined || v === MISSING) return 0
  if (typeof v === 'boolean') return v ? 1 : 0
  if (v instanceof FErr) throw v
  if (typeof v === 'string') {
    const n = parseNumber(v)
    if (n === null) throw ERR.VALUE
    return n
  }
  throw ERR.VALUE
}

function str(v) {
  if (typeof v === 'string') return v
  if (typeof v === 'number') return numStr(v)
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  if (v === null || v === undefined || v === MISSING) return ''
  if (v instanceof FErr) throw v
  throw ERR.VALUE
}

function bool(v) {
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  if (v === null || v === undefined || v === MISSING) return false
  if (v instanceof FErr) throw v
  if (typeof v === 'string') {
    const u = v.toUpperCase()
    if (u === 'TRUE') return true
    if (u === 'FALSE') return false
  }
  throw ERR.VALUE
}

const int = (v) => Math.trunc(num(v))

/** 文字值：给外面用（显示、拼接） */
export const toText = (v) => (v instanceof FErr ? v.code : str(v))

// ---------- 比较 ----------

const typeRank = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : typeof v === 'boolean' ? 2 : 3)

/** Excel 的比较：数字 < 文字 < 布尔；文字不分大小写；空格子按对面的类型当 0 / "" / FALSE */
export function compare(a, b) {
  if (a === null || a === undefined || a === MISSING) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0
  if (b === null || b === undefined || b === MISSING) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0
  const ta = typeRank(a)
  const tb = typeRank(b)
  if (ta !== tb) return ta < tb ? -1 : 1
  if (ta === 0) return numEq(a, b) ? 0 : a < b ? -1 : 1
  if (ta === 1) {
    const x = a.toLowerCase()
    const y = b.toLowerCase()
    return x === y ? 0 : x < y ? -1 : 1
  }
  return a === b ? 0 : a ? 1 : -1
}

// ---------- 条件（COUNTIF 这一类）和通配符 ----------

function wildcard(pattern) {
  let re = ''
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (ch === '~' && i + 1 < pattern.length && '*?~'.includes(pattern[i + 1])) re += '\\' + pattern[++i]
    else if (ch === '*') re += '[\\s\\S]*'
    else if (ch === '?') re += '[\\s\\S]'
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp('^' + re + '$', 'i')
}

const hasWild = (s) => /[*?]/.test(s)

/** 文字相等（不分大小写，可带 * ? 通配符） */
function textMatcher(s) {
  if (hasWild(s)) {
    const re = wildcard(s)
    return (v) => typeof v === 'string' && re.test(v)
  }
  const low = s.toLowerCase()
  return (v) => typeof v === 'string' && v.toLowerCase() === low
}

const critCache = new Map()

/** 条件 → 判断函数：5、">5"、"<>x"、"苹果*"、""（空）、"<>"（不空）、TRUE */
export function criterion(c) {
  if (c instanceof FErr) throw c
  if (typeof c === 'number') return (v) => typeof v === 'number' && numEq(v, c)
  if (typeof c === 'boolean') return (v) => v === c
  if (c === null || c === undefined || c === MISSING) return (v) => v === null || v === undefined || v === ''
  const key = String(c)
  const hit = critCache.get(key)
  if (hit) return hit
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(key)
  const op = m[1] || '='
  const rhs = m[2]
  let f
  const n = rhs.trim() === '' ? null : parseNumber(rhs)
  const up = rhs.toUpperCase()
  if (n !== null) {
    const cmpN = { '=': (x) => numEq(x, n), '<>': (x) => !numEq(x, n), '<': (x) => x < n, '>': (x) => x > n, '<=': (x) => x < n || numEq(x, n), '>=': (x) => x > n || numEq(x, n) }[op]
    f = op === '<>' ? (v) => typeof v !== 'number' || cmpN(v) : (v) => typeof v === 'number' && cmpN(v)
  } else if (up === 'TRUE' || up === 'FALSE') {
    const b = up === 'TRUE'
    const ok = { '=': (c) => c === 0, '<>': (c) => c !== 0, '<': (c) => c < 0, '>': (c) => c > 0, '<=': (c) => c <= 0, '>=': (c) => c >= 0 }[op]
    f = op === '<>' ? (v) => v !== b : (v) => typeof v === 'boolean' && ok(compare(v, b))
  } else if (op === '=' || op === '<>') {
    const eq = rhs === '' ? (v) => v === null || v === undefined || v === '' : textMatcher(rhs)
    f = op === '=' ? eq : (v) => !eq(v)
  } else {
    const low = rhs.toLowerCase()
    const test = { '<': (x) => x < low, '>': (x) => x > low, '<=': (x) => x <= low, '>=': (x) => x >= low }[op]
    f = (v) => typeof v === 'string' && test(v.toLowerCase())
  }
  if (critCache.size > 500) critCache.clear()
  critCache.set(key, f)
  return f
}

// ---------- 求值 ----------

/**
 * 求一棵语法树的值。ctx：{ sheet（公式所在的表）, r, c, resolve(name) → sheet | null, now?: Date }。
 * 结果可能是 Range（函数参数里）；格子的最终值用 evalCell。
 */
export function evaluate(node, ctx) {
  switch (node.t) {
    case 'num':
    case 'str':
    case 'bool':
      return node.v
    case 'err':
      return node.v
    case 'missing':
      return MISSING
    case 'name':
      return ERR.NAME
    case 'ref': {
      const sh = node.sheet == null ? ctx.sheet : ctx.resolve(node.sheet)
      if (!sh) return ERR.REF
      return new Range(sh, node.r1, node.c1, node.r2, node.c2)
    }
    case 'neg':
    case 'pos':
    case 'pct': {
      const a = scalar(evaluate(node.a, ctx), ctx)
      if (a instanceof FErr) return a
      try {
        const x = num(a)
        return node.t === 'neg' ? -x : node.t === 'pct' ? x / 100 : x
      } catch (e) {
        return asErr(e)
      }
    }
    case 'bin':
      return binary(node.op, scalar(evaluate(node.a, ctx), ctx), scalar(evaluate(node.b, ctx), ctx))
    case 'fn':
      return call(node, ctx)
  }
  return ERR.ERROR
}

function asErr(e) {
  if (e instanceof FErr) return e
  if (e instanceof RangeError) return ERR.NUM
  throw e
}

/** 引用当一个值用：一格就是它；一列（一行）里和公式同一行（列）的那格（隐式交集）；否则 #VALUE! */
export function scalar(v, ctx) {
  if (!(v instanceof Range)) return v
  if (v.r1 === v.r2 && v.c1 === v.c2) return norm(v.sheet.get(v.r1, v.c1))
  if (ctx && v.c1 === v.c2 && ctx.r >= v.r1 && ctx.r <= v.r2) return norm(v.sheet.get(ctx.r, v.c1))
  if (ctx && v.r1 === v.r2 && ctx.c >= v.c1 && ctx.c <= v.c2) return norm(v.sheet.get(v.r1, ctx.c))
  return ERR.VALUE
}

const norm = (v) => (v === undefined ? null : v)

function fin(x) {
  return Number.isFinite(x) ? x : ERR.NUM
}

function binary(op, a, b) {
  if (a instanceof FErr) return a
  if (b instanceof FErr) return b
  try {
    switch (op) {
      case '+':
        return fin(num(a) + num(b))
      case '-':
        return fin(num(a) - num(b))
      case '*':
        return fin(num(a) * num(b))
      case '/': {
        const d = num(b)
        const n = num(a)
        return d === 0 ? ERR.DIV0 : fin(n / d)
      }
      case '^': {
        const x = num(a)
        const y = num(b)
        if (x === 0 && y === 0) return ERR.NUM
        if (x === 0 && y < 0) return ERR.DIV0
        return fin(Math.pow(x, y))
      }
      case '&':
        return str(a) + str(b)
      case '=':
        return compare(a, b) === 0
      case '<>':
        return compare(a, b) !== 0
      case '<':
        return compare(a, b) < 0
      case '>':
        return compare(a, b) > 0
      case '<=':
        return compare(a, b) <= 0
      case '>=':
        return compare(a, b) >= 0
    }
  } catch (e) {
    return asErr(e)
  }
  return ERR.ERROR
}

/** 格子的最终值：引用取隐式交集；MISSING 当空 */
export function evalCell(ast, ctx) {
  let v
  try {
    v = scalar(evaluate(ast, ctx), ctx)
  } catch (e) {
    v = asErr(e)
  }
  if (v === MISSING || v === undefined) return null
  if (typeof v === 'number' && !Number.isFinite(v)) return ERR.NUM
  return v
}

function call(node, ctx) {
  const def = FUNCS[node.name]
  if (!def) return ERR.NAME
  const n = node.args.length
  if (n < def.min || (def.max >= 0 && n > def.max)) return ERR.ERROR
  try {
    if (def.lazy) return def.f(node.args, ctx)
    const args = new Array(n)
    for (let i = 0; i < n; i++) args[i] = evaluate(node.args[i], ctx)
    return def.f(args, ctx)
  } catch (e) {
    return asErr(e)
  }
}

// ---------- 函数库 ----------

/** 参数里所有的值：引用里不空的（fromRef = true）和直接写的 */
function eachVal(args, cb) {
  for (const a of args) {
    if (a instanceof Range) a.each((v) => cb(v, true))
    else if (a !== MISSING) cb(a, false)
  }
}

/** 数字参数（SUM 这一类）：引用里只要数字（错误照传），直接写的转成数字 */
function nums(args) {
  const out = []
  eachVal(args, (v, ref) => {
    if (v instanceof FErr) throw v
    if (typeof v === 'number') out.push(v)
    else if (!ref) out.push(num(v))
  })
  return out
}

/** 单个值参数：引用取隐式交集，错误抛出 */
function one(v, ctx) {
  const x = scalar(v, ctx)
  if (x instanceof FErr) throw x
  return x
}
const oneNum = (v, ctx) => num(one(v, ctx))
const oneStr = (v, ctx) => str(one(v, ctx))
const oneBool = (v, ctx) => bool(one(v, ctx))
const opt = (v, d) => (v === undefined || v === MISSING ? d : v)

/** 参数当一块：引用原样；单个值当 1×1 */
function asRange(v) {
  if (v instanceof Range) return v
  if (v instanceof FErr) throw v
  const val = v === MISSING ? null : v
  return new Range({ get: () => val, maxRow: 0, maxCol: 0 }, 0, 0, 0, 0)
}

function roundTo(x, d, mode) {
  const p = Math.pow(10, d)
  const y = Math.abs(x) * p
  const fixed = +y.toPrecision(15)
  const r = mode === 'up' ? Math.ceil(fixed) : mode === 'down' ? Math.floor(fixed) : Math.round(fixed)
  return (Math.sign(x) * r) / p
}

/** 条件区域对齐：COUNTIFS 等。返回满足全部条件的相对位置 */
function matchAll(pairs) {
  const first = pairs[0][0]
  for (const [rg] of pairs) if (rg.height !== first.height || rg.width !== first.width) throw ERR.VALUE
  let h = 0
  let w = 0
  for (const [rg] of pairs) {
    h = Math.max(h, rg.usedHeight)
    w = Math.max(w, rg.usedWidth)
  }
  const tests = pairs.map(([rg, c]) => [rg, criterion(c)])
  const out = []
  // 空格子也可能满足条件（""、"<>x"）：在用到的范围里逐格看
  for (let i = 0; i < h; i++)
    for (let j = 0; j < w; j++) {
      let ok = true
      for (const [rg, test] of tests) {
        if (!test(norm(rg.at(i, j)))) {
          ok = false
          break
        }
      }
      if (ok) out.push([i, j])
    }
  return out
}

/** SUMIF 的求和区域：从 sum 的左上角起、和条件区域一样大 */
const resize = (rg, like) => new Range(rg.sheet, rg.r1, rg.c1, rg.r1 + like.height - 1, rg.c1 + like.width - 1)

function critArgs(args, start) {
  const pairs = []
  for (let i = start; i < args.length; i += 2) {
    const rg = args[i]
    if (!(rg instanceof Range)) throw rg instanceof FErr ? rg : ERR.VALUE
    pairs.push([rg, scalarCrit(args[i + 1])])
  }
  return pairs
}
const scalarCrit = (c) => {
  const v = c instanceof Range ? scalar(c, null) : c
  if (v instanceof FErr) throw v
  return v === MISSING ? '' : v
}

function sumAt(rg, hits) {
  let s = 0
  for (const [i, j] of hits) {
    const v = rg.at(i, j)
    if (v instanceof FErr) throw v
    if (typeof v === 'number') s += v
  }
  return s
}
function numsAt(rg, hits) {
  const out = []
  for (const [i, j] of hits) {
    const v = rg.at(i, j)
    if (v instanceof FErr) throw v
    if (typeof v === 'number') out.push(v)
  }
  return out
}

/** 一维的值（查找用）：一行或一列 */
function vector(rg) {
  if (!(rg instanceof Range)) throw rg instanceof FErr ? rg : ERR.VALUE
  if (rg.width === 1) {
    const n = rg.usedHeight
    return { len: n, at: (k) => norm(rg.at(k, 0)) }
  }
  if (rg.height === 1) {
    const n = rg.usedWidth
    return { len: n, at: (k) => norm(rg.at(0, k)) }
  }
  throw ERR.NA
}

const sameType = (a, b) => typeRank(a) === typeRank(b)

/** 精确查找（文字可带通配符） */
function findExact(key, len, at, reverse = false, wild = true) {
  const test = typeof key === 'string' && wild && hasWild(key) ? textMatcher(key) : (v) => v !== null && sameType(v, key) && compare(v, key) === 0
  if (reverse) {
    for (let k = len - 1; k >= 0; k--) if (test(at(k))) return k
  } else for (let k = 0; k < len; k++) if (test(at(k))) return k
  return -1
}

/** 近似查找：同类型里不大于 key 的最大值（dir = 1），或不小于 key 的最小值（dir = -1） */
function findNear(key, len, at, dir) {
  let best = -1
  let bestV
  for (let k = 0; k < len; k++) {
    const v = at(k)
    if (v === null || !sameType(v, key)) continue
    const c = compare(v, key)
    if (c === 0) return k
    if (dir > 0 ? c < 0 : c > 0) {
      if (best < 0 || (dir > 0 ? compare(v, bestV) >= 0 : compare(v, bestV) <= 0)) {
        best = k
        bestV = v
      }
    }
  }
  return best
}

const dateArg = (v, ctx) => {
  const n = oneNum(v, ctx)
  if (n < 0) throw ERR.NUM
  return n
}

/** TEXT(值, 格式) 的格式：数字（0、#,##0.00、0%、¥#,##0）和日期（yyyy-mm-dd、yyyy年m月d日、mm/dd） */
export function textFormat(v, fmt) {
  const bare = fmt.replace(/"[^"]*"/g, '')
  if (/[yd]/i.test(bare) || (/m/i.test(bare) && !/[0#]/.test(bare))) {
    const { y, m, d } = ymdOf(v)
    return fmt.replace(/"([^"]*)"|yyyy|yy|mm|m|dd|d/gi, (tok, lit) => {
      if (lit !== undefined) return lit
      switch (tok.toLowerCase()) {
        case 'yyyy':
          return String(y)
        case 'yy':
          return pad2(y % 100)
        case 'mm':
          return pad2(m)
        case 'm':
          return String(m)
        case 'dd':
          return pad2(d)
        case 'd':
          return String(d)
      }
      return tok
    })
  }
  const m = /^([^0#]*?)([#0,]*[0#])(?:\.([0#]+))?([^0#]*)$/.exec(fmt)
  if (!m) return numStr(v)
  const [, pre, intPart, dec = '', post] = m
  const pct = (pre + post).includes('%')
  const x = pct ? v * 100 : v
  const digits = dec.length
  const s = roundTo(Math.abs(x), digits).toFixed(digits)
  let [ip, fp] = s.split('.')
  const minInt = (intPart.replace(/[#,]/g, '').length) || 0
  ip = ip.padStart(minInt, '0')
  if (minInt === 0 && ip === '0' && digits) ip = ''
  if (intPart.includes(',')) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return (x < 0 && Number(s) !== 0 ? '-' : '') + pre.replace(/"/g, '') + ip + (digits ? '.' + fp : '') + post.replace(/"/g, '')
}

const F = {}
/** 定义函数：min / max 参数个数（max -1 不限），lazy 时拿到的是语法树 */
function def(names, min, max, f, lazy = false) {
  for (const n of names.split(' ')) F[n] = { min, max, f, lazy }
}

// 数学、统计
def('SUM', 1, -1, (a) => {
  let s = 0
  eachVal(a, (v, ref) => {
    if (v instanceof FErr) throw v
    if (typeof v === 'number') s += v
    else if (!ref) s += num(v)
  })
  return fin(s)
})
def('AVERAGE', 1, -1, (a) => {
  const xs = nums(a)
  if (!xs.length) return ERR.DIV0
  return xs.reduce((s, x) => s + x, 0) / xs.length
})
def('MIN', 1, -1, (a) => {
  const xs = nums(a)
  return xs.length ? xs.reduce((m, x) => (x < m ? x : m), Infinity) : 0
})
def('MAX', 1, -1, (a) => {
  const xs = nums(a)
  return xs.length ? xs.reduce((m, x) => (x > m ? x : m), -Infinity) : 0
})
def('MEDIAN', 1, -1, (a) => {
  const xs = nums(a).sort((x, y) => x - y)
  if (!xs.length) return ERR.NUM
  const h = xs.length >> 1
  return xs.length % 2 ? xs[h] : (xs[h - 1] + xs[h]) / 2
})
def('PRODUCT', 1, -1, (a) => {
  const xs = nums(a)
  return xs.length ? fin(xs.reduce((s, x) => s * x, 1)) : 0
})
def('COUNT', 1, -1, (a) => {
  let n = 0
  eachVal(a, (v, ref) => {
    if (typeof v === 'number') n++
    else if (!ref && (typeof v === 'boolean' || (typeof v === 'string' && parseNumber(v) !== null))) n++
  })
  return n
})
def('COUNTA', 1, -1, (a) => {
  let n = 0
  eachVal(a, (v) => {
    if (v !== null && v !== undefined) n++
  })
  return n
})
def('COUNTBLANK', 1, 1, ([rg]) => {
  rg = asRange(rg)
  let filled = 0
  rg.each((v) => {
    if (v !== '') filled++
  })
  return rg.height * rg.width - filled
})
def('COUNTIF', 2, 2, (a) => matchAll(critArgs(a, 0)).length)
def('COUNTIFS', 2, -1, (a) => {
  if (a.length % 2) throw ERR.VALUE
  return matchAll(critArgs(a, 0)).length
})
def('SUMIF', 2, 3, ([rg, c, sum]) => {
  const pairs = critArgs([rg, c], 0)
  const target = sum === undefined || sum === MISSING ? pairs[0][0] : resize(asRange(sum), pairs[0][0])
  return fin(sumAt(target, matchAll(pairs)))
})
def('SUMIFS', 3, -1, (a) => {
  if (a.length % 2 === 0) throw ERR.VALUE
  const pairs = critArgs(a, 1)
  const target = asRange(a[0])
  if (target.height !== pairs[0][0].height || target.width !== pairs[0][0].width) throw ERR.VALUE
  return fin(sumAt(target, matchAll(pairs)))
})
def('AVERAGEIF', 2, 3, ([rg, c, avg]) => {
  const pairs = critArgs([rg, c], 0)
  const target = avg === undefined || avg === MISSING ? pairs[0][0] : resize(asRange(avg), pairs[0][0])
  const xs = numsAt(target, matchAll(pairs))
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : ERR.DIV0
})
const ifsAgg = (agg) => (a) => {
  if (a.length % 2 === 0) throw ERR.VALUE
  const pairs = critArgs(a, 1)
  const target = asRange(a[0])
  if (target.height !== pairs[0][0].height || target.width !== pairs[0][0].width) throw ERR.VALUE
  return agg(numsAt(target, matchAll(pairs)))
}
def('AVERAGEIFS', 3, -1, ifsAgg((xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : ERR.DIV0)))
def('MAXIFS', 3, -1, ifsAgg((xs) => (xs.length ? Math.max(...xs) : 0)))
def('MINIFS', 3, -1, ifsAgg((xs) => (xs.length ? Math.min(...xs) : 0)))
def('SUMPRODUCT', 1, -1, (a) => {
  const rs = a.map(asRange)
  const h = rs[0].height
  const w = rs[0].width
  for (const r of rs) if (r.height !== h || r.width !== w) throw ERR.VALUE
  const uh = Math.max(...rs.map((r) => r.usedHeight))
  const uw = Math.max(...rs.map((r) => r.usedWidth))
  let s = 0
  for (let i = 0; i < uh; i++)
    for (let j = 0; j < uw; j++) {
      let p = 1
      for (const r of rs) {
        const v = r.at(i, j)
        if (v instanceof FErr) throw v
        p *= typeof v === 'number' ? v : 0
      }
      s += p
    }
  return fin(s)
})
F.LARGE = {
  min: 2,
  max: 2,
  f: ([rg, k], ctx) => {
    const xs = nums([rg]).sort((x, y) => y - x)
    const n = Math.trunc(oneNum(k, ctx))
    return n >= 1 && n <= xs.length ? xs[n - 1] : ERR.NUM
  },
}
F.SMALL = {
  min: 2,
  max: 2,
  f: ([rg, k], ctx) => {
    const xs = nums([rg]).sort((x, y) => x - y)
    const n = Math.trunc(oneNum(k, ctx))
    return n >= 1 && n <= xs.length ? xs[n - 1] : ERR.NUM
  },
}
def('RANK RANK.EQ', 2, 3, ([x, rg, order], ctx) => {
  const v = oneNum(x, ctx)
  const xs = nums([asRange(rg)])
  if (!xs.some((y) => numEq(y, v))) return ERR.NA
  const asc = oneNum(opt(order, 0), ctx) !== 0
  return 1 + xs.filter((y) => (asc ? y < v : y > v) && !numEq(y, v)).length
})
def('ROUND', 1, 2, ([x, d], ctx) => roundTo(oneNum(x, ctx), Math.trunc(oneNum(opt(d, 0), ctx))))
def('ROUNDUP', 1, 2, ([x, d], ctx) => roundTo(oneNum(x, ctx), Math.trunc(oneNum(opt(d, 0), ctx)), 'up'))
def('ROUNDDOWN', 1, 2, ([x, d], ctx) => roundTo(oneNum(x, ctx), Math.trunc(oneNum(opt(d, 0), ctx)), 'down'))
def('ABS', 1, 1, ([x], ctx) => Math.abs(oneNum(x, ctx)))
def('INT', 1, 1, ([x], ctx) => Math.floor(oneNum(x, ctx)))
def('SIGN', 1, 1, ([x], ctx) => Math.sign(oneNum(x, ctx)))
def('MOD', 2, 2, ([x, y], ctx) => {
  const a = oneNum(x, ctx)
  const b = oneNum(y, ctx)
  if (b === 0) return ERR.DIV0
  const r = a - b * Math.floor(a / b)
  return Math.abs(r) < 1e-12 * Math.abs(b) ? 0 : r
})
def('POWER', 2, 2, ([x, y], ctx) => binary('^', one(x, ctx), one(y, ctx)))
def('SQRT', 1, 1, ([x], ctx) => {
  const a = oneNum(x, ctx)
  return a < 0 ? ERR.NUM : Math.sqrt(a)
})
def('EXP', 1, 1, ([x], ctx) => fin(Math.exp(oneNum(x, ctx))))
def('LN', 1, 1, ([x], ctx) => {
  const a = oneNum(x, ctx)
  return a <= 0 ? ERR.NUM : Math.log(a)
})
def('LOG10', 1, 1, ([x], ctx) => {
  const a = oneNum(x, ctx)
  return a <= 0 ? ERR.NUM : Math.log10(a)
})
def('LOG', 1, 2, ([x, b], ctx) => {
  const a = oneNum(x, ctx)
  const base = oneNum(opt(b, 10), ctx)
  if (a <= 0 || base <= 0) return ERR.NUM
  if (base === 1) return ERR.DIV0
  return Math.log(a) / Math.log(base)
})
def('PI', 0, 0, () => Math.PI)
def('CEILING', 1, 2, ([x, s], ctx) => {
  const a = oneNum(x, ctx)
  const sig = oneNum(opt(s, 1), ctx)
  if (sig === 0) return 0
  if (a > 0 && sig < 0) return ERR.NUM
  return Math.ceil(+(a / sig).toPrecision(15)) * sig
})
def('FLOOR', 1, 2, ([x, s], ctx) => {
  const a = oneNum(x, ctx)
  const sig = oneNum(opt(s, 1), ctx)
  if (sig === 0) return ERR.DIV0
  if (a > 0 && sig < 0) return ERR.NUM
  return Math.floor(+(a / sig).toPrecision(15)) * sig
})

// 逻辑
def(
  'IF',
  1,
  3,
  ([c, a, b], ctx) => {
    const cond = one(evaluate(c, ctx), ctx)
    const yes = bool(cond === MISSING ? false : cond)
    const pick = yes ? a : b
    if (pick === undefined) return yes ? true : false
    const v = evaluate(pick, ctx)
    return v === MISSING ? 0 : v
  },
  true,
)
def(
  'IFS',
  2,
  -1,
  (args, ctx) => {
    if (args.length % 2) throw ERR.VALUE
    for (let i = 0; i < args.length; i += 2) if (bool(one(evaluate(args[i], ctx), ctx))) return evaluate(args[i + 1], ctx)
    return ERR.NA
  },
  true,
)
def(
  'IFERROR',
  2,
  2,
  ([v, alt], ctx) => {
    const x = scalar(evaluate(v, ctx), ctx)
    return x instanceof FErr ? evaluate(alt, ctx) : x
  },
  true,
)
def(
  'IFNA',
  2,
  2,
  ([v, alt], ctx) => {
    const x = scalar(evaluate(v, ctx), ctx)
    return x === ERR.NA ? evaluate(alt, ctx) : x
  },
  true,
)
def(
  'SWITCH',
  3,
  -1,
  (args, ctx) => {
    const x = one(evaluate(args[0], ctx), ctx)
    let i = 1
    for (; i + 1 < args.length; i += 2) {
      const c = one(evaluate(args[i], ctx), ctx)
      if (sameType(x, c) && compare(x, c) === 0) return evaluate(args[i + 1], ctx)
    }
    return i < args.length ? evaluate(args[i], ctx) : ERR.NA
  },
  true,
)
def(
  'CHOOSE',
  2,
  -1,
  (args, ctx) => {
    const k = Math.trunc(num(one(evaluate(args[0], ctx), ctx)))
    if (k < 1 || k >= args.length) return ERR.VALUE
    return evaluate(args[k], ctx)
  },
  true,
)
function logic(a, combine, start) {
  let acc = start
  let seen = false
  eachVal(a, (v, ref) => {
    if (v instanceof FErr) throw v
    if (ref && typeof v === 'string') return
    acc = combine(acc, bool(v))
    seen = true
  })
  if (!seen) throw ERR.VALUE
  return acc
}
def('AND', 1, -1, (a) => logic(a, (x, y) => x && y, true))
def('OR', 1, -1, (a) => logic(a, (x, y) => x || y, false))
def('XOR', 1, -1, (a) => logic(a, (x, y) => x !== y, false))
def('NOT', 1, 1, ([x], ctx) => !oneBool(x, ctx))
def('TRUE', 0, 0, () => true)
def('FALSE', 0, 0, () => false)

// 信息
def('ISBLANK', 1, 1, ([x], ctx) => {
  const v = scalar(x, ctx)
  return v === null || v === undefined
})
def('ISNUMBER', 1, 1, ([x], ctx) => typeof scalar(x, ctx) === 'number')
def('ISTEXT', 1, 1, ([x], ctx) => typeof scalar(x, ctx) === 'string')
def('ISLOGICAL', 1, 1, ([x], ctx) => typeof scalar(x, ctx) === 'boolean')
def('ISERROR', 1, 1, ([x], ctx) => scalar(x, ctx) instanceof FErr)
def('ISNA', 1, 1, ([x], ctx) => scalar(x, ctx) === ERR.NA)
def('NA', 0, 0, () => ERR.NA)
def('ROWS', 1, 1, ([x]) => asRange(x).height)
def('COLUMNS', 1, 1, ([x]) => asRange(x).width)
def('ROW', 0, 1, ([x], ctx) => (x === undefined || x === MISSING ? ctx.r + 1 : asRange(x).r1 + 1))
def('COLUMN', 0, 1, ([x], ctx) => (x === undefined || x === MISSING ? ctx.c + 1 : asRange(x).c1 + 1))

// 文字
def('LEN', 1, 1, ([s], ctx) => [...oneStr(s, ctx)].length)
def('LEFT', 1, 2, ([s, n], ctx) => {
  const k = int(one(opt(n, 1), ctx))
  if (k < 0) return ERR.VALUE
  return [...oneStr(s, ctx)].slice(0, k).join('')
})
def('RIGHT', 1, 2, ([s, n], ctx) => {
  const k = int(one(opt(n, 1), ctx))
  if (k < 0) return ERR.VALUE
  const cs = [...oneStr(s, ctx)]
  return k === 0 ? '' : cs.slice(Math.max(0, cs.length - k)).join('')
})
def('MID', 3, 3, ([s, a, n], ctx) => {
  const st = int(one(a, ctx))
  const k = int(one(n, ctx))
  if (st < 1 || k < 0) return ERR.VALUE
  return [...oneStr(s, ctx)].slice(st - 1, st - 1 + k).join('')
})
def('UPPER', 1, 1, ([s], ctx) => oneStr(s, ctx).toUpperCase())
def('LOWER', 1, 1, ([s], ctx) => oneStr(s, ctx).toLowerCase())
def('PROPER', 1, 1, ([s], ctx) => oneStr(s, ctx).toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()))
def('TRIM', 1, 1, ([s], ctx) => oneStr(s, ctx).replace(/ +/g, ' ').trim())
def('CONCAT', 1, -1, (a) => {
  let s = ''
  eachVal(a, (v) => {
    s += str(v)
  })
  return s
})
def('CONCATENATE', 1, -1, (a, ctx) => a.map((v) => str(one(v, ctx))).join(''))
def('TEXTJOIN', 3, -1, ([d, skip, ...rest], ctx) => {
  const delim = oneStr(d, ctx)
  const ignore = oneBool(skip, ctx)
  const parts = []
  for (const a of rest) {
    if (a instanceof Range) {
      const h = a.usedHeight
      const w = a.usedWidth
      for (let i = 0; i < h; i++)
        for (let j = 0; j < w; j++) {
          const v = norm(a.at(i, j))
          if (v instanceof FErr) throw v
          const t = str(v)
          if (!(ignore && t === '')) parts.push(t)
        }
    } else {
      const t = str(a)
      if (!(ignore && t === '')) parts.push(t)
    }
  }
  return parts.join(delim)
})
def('SUBSTITUTE', 3, 4, ([s, o, n, k], ctx) => {
  const text = oneStr(s, ctx)
  const old = oneStr(o, ctx)
  const rep = oneStr(n, ctx)
  if (!old) return text
  if (k === undefined || k === MISSING) return text.split(old).join(rep)
  const which = int(one(k, ctx))
  if (which < 1) return ERR.VALUE
  let at = -1
  for (let i = 0; i < which; i++) {
    at = text.indexOf(old, at + 1)
    if (at < 0) return text
  }
  return text.slice(0, at) + rep + text.slice(at + old.length)
})
def('REPT', 2, 2, ([s, n], ctx) => {
  const k = int(one(n, ctx))
  if (k < 0) return ERR.VALUE
  const t = oneStr(s, ctx)
  if (t.length * k > 32767) return ERR.VALUE
  return t.repeat(k)
})
def('EXACT', 2, 2, ([a, b], ctx) => oneStr(a, ctx) === oneStr(b, ctx))
def('FIND', 2, 3, ([f, s, st], ctx) => {
  const start = int(one(opt(st, 1), ctx))
  const text = oneStr(s, ctx)
  if (start < 1 || start > text.length + 1) return ERR.VALUE
  const at = text.indexOf(oneStr(f, ctx), start - 1)
  return at < 0 ? ERR.VALUE : at + 1
})
def('SEARCH', 2, 3, ([f, s, st], ctx) => {
  const start = int(one(opt(st, 1), ctx))
  const text = oneStr(s, ctx)
  if (start < 1 || start > text.length + 1) return ERR.VALUE
  const pat = oneStr(f, ctx)
  const re = new RegExp(wildcard(pat).source.slice(1, -1), 'i')
  const m = re.exec(text.slice(start - 1))
  return m ? m.index + start : ERR.VALUE
})
def('VALUE', 1, 1, ([s], ctx) => {
  const v = one(s, ctx)
  if (typeof v === 'number') return v
  const n = parseNumber(str(v))
  return n === null ? ERR.VALUE : n
})
def('TEXT', 2, 2, ([v, f], ctx) => {
  const x = one(v, ctx)
  const fmt = oneStr(f, ctx)
  if (typeof x === 'string') {
    const n = parseNumber(x)
    if (n === null) return x
    return textFormat(n, fmt)
  }
  return textFormat(num(x), fmt)
})
def('N', 1, 1, ([v], ctx) => {
  const x = one(v, ctx)
  return typeof x === 'number' ? x : typeof x === 'boolean' ? (x ? 1 : 0) : 0
})
def('T', 1, 1, ([v], ctx) => {
  const x = one(v, ctx)
  return typeof x === 'string' ? x : ''
})

// 查找
function lookup(horizontal) {
  return ([key, table, idx, approx], ctx) => {
    const k = one(key, ctx)
    if (!(table instanceof Range)) throw table instanceof FErr ? table : ERR.VALUE
    const n = Math.trunc(oneNum(idx, ctx))
    if (n < 1) return ERR.VALUE
    if (n > (horizontal ? table.height : table.width)) return ERR.REF
    const near = approx === undefined || approx === MISSING ? true : oneBool(approx, ctx)
    const len = horizontal ? table.usedWidth : table.usedHeight
    const at = horizontal ? (j) => norm(table.at(0, j)) : (i) => norm(table.at(i, 0))
    const hit = near ? findNear(k, len, at, 1) : findExact(k, len, at)
    if (hit < 0) return ERR.NA
    return norm(horizontal ? table.at(n - 1, hit) : table.at(hit, n - 1))
  }
}
F.VLOOKUP = { min: 3, max: 4, f: lookup(false) }
F.HLOOKUP = { min: 3, max: 4, f: lookup(true) }
def('XLOOKUP', 3, 6, ([key, look, ret, notFound, mode, search], ctx) => {
  const k = one(key, ctx)
  const vec = vector(look)
  if (!(ret instanceof Range)) throw ret instanceof FErr ? ret : ERR.VALUE
  const vertical = look.width === 1
  if ((vertical ? ret.height : ret.width) !== (vertical ? look.height : look.width)) return ERR.VALUE
  const m = Math.trunc(oneNum(opt(mode, 0), ctx))
  const sm = Math.trunc(oneNum(opt(search, 1), ctx))
  const rev = sm < 0
  let hit
  if (m === 0) hit = findExact(k, vec.len, vec.at, rev, false)
  else if (m === 2) hit = findExact(k, vec.len, vec.at, rev, true)
  else if (m === -1 || m === 1) {
    hit = findExact(k, vec.len, vec.at, rev, false)
    if (hit < 0) hit = findNear(k, vec.len, vec.at, m === -1 ? 1 : -1)
  } else return ERR.VALUE
  if (hit < 0) return notFound === undefined || notFound === MISSING ? ERR.NA : one(notFound, ctx)
  // 返回区域是多列（多行）时只取第一个：不支持溢出
  return norm(vertical ? ret.at(hit, 0) : ret.at(0, hit))
})
def('MATCH', 2, 3, ([key, rg, type], ctx) => {
  const k = one(key, ctx)
  const vec = vector(rg)
  const t = Math.trunc(oneNum(opt(type, 1), ctx))
  const hit = t === 0 ? findExact(k, vec.len, vec.at) : findNear(k, vec.len, vec.at, t > 0 ? 1 : -1)
  return hit < 0 ? ERR.NA : hit + 1
})
def('INDEX', 2, 3, ([rg, row, col], ctx) => {
  const t = asRange(rg)
  let r = Math.trunc(oneNum(row, ctx))
  let c = col === undefined || col === MISSING ? null : Math.trunc(oneNum(col, ctx))
  if (c === null) {
    // 一维时一个序号就够
    if (t.height === 1) {
      c = r
      r = 1
    } else c = t.width === 1 ? 1 : 0
  }
  if (r < 0 || c < 0 || r > t.height || c > t.width) return ERR.REF
  if (r === 0 && c === 0) return t
  if (r === 0) return new Range(t.sheet, t.r1, t.c1 + c - 1, t.r2, t.c1 + c - 1)
  if (c === 0) return new Range(t.sheet, t.r1 + r - 1, t.c1, t.r1 + r - 1, t.c2)
  return new Range(t.sheet, t.r1 + r - 1, t.c1 + c - 1, t.r1 + r - 1, t.c1 + c - 1)
})

// 日期
def('TODAY', 0, 0, (a, ctx) => todaySerial(ctx.now))
def('NOW', 0, 0, (a, ctx) => {
  const d = ctx.now ?? new Date()
  return todaySerial(d) + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400
})
def('DATE', 3, 3, ([y, m, d], ctx) => {
  let yy = Math.trunc(oneNum(y, ctx))
  if (yy >= 0 && yy < 1900) yy += 1900
  if (yy < 0 || yy > 9999) return ERR.NUM
  const n = serialOf(yy, Math.trunc(oneNum(m, ctx)), Math.trunc(oneNum(d, ctx)))
  return n < 0 ? ERR.NUM : n
})
def('YEAR', 1, 1, ([v], ctx) => ymdOf(dateArg(v, ctx)).y)
def('MONTH', 1, 1, ([v], ctx) => ymdOf(dateArg(v, ctx)).m)
def('DAY', 1, 1, ([v], ctx) => ymdOf(dateArg(v, ctx)).d)
def('WEEKDAY', 1, 2, ([v, t], ctx) => {
  const n = Math.floor(dateArg(v, ctx))
  const type = Math.trunc(oneNum(opt(t, 1), ctx))
  const dow = (((n - 1) % 7) + 7) % 7 // 0 = 周日（1899-12-31 是周日）
  if (type === 1) return dow + 1
  if (type === 2) return ((dow + 6) % 7) + 1
  if (type === 3) return (dow + 6) % 7
  return ERR.NUM
})
def('EDATE', 2, 2, ([v, n], ctx) => {
  const { y, m, d } = ymdOf(dateArg(v, ctx))
  const k = Math.trunc(oneNum(n, ctx))
  const last = ymdOf(serialOf(y, m + k + 1, 0)).d
  return serialOf(y, m + k, Math.min(d, last))
})
def('EOMONTH', 2, 2, ([v, n], ctx) => {
  const { y, m } = ymdOf(dateArg(v, ctx))
  return serialOf(y, m + Math.trunc(oneNum(n, ctx)) + 1, 0)
})
def('DAYS', 2, 2, ([a, b], ctx) => Math.floor(dateArg(a, ctx)) - Math.floor(dateArg(b, ctx)))
def('DATEVALUE', 1, 1, ([s], ctx) => {
  const d = parseDate(oneStr(s, ctx))
  return d === null ? ERR.VALUE : d
})

export const FUNCS = F

/** 支持的函数名（按字母排） */
export const FUNCTION_NAMES = Object.keys(F).sort()

/** 返回日期的函数：结果默认按日期显示 */
export const DATE_FUNCS = new Set(['TODAY', 'DATE', 'EDATE', 'EOMONTH', 'DATEVALUE'])

/** Excel 里要加 _xlfn. 前缀的新函数（写 XLSX 用） */
export const XLFN = new Set(['CONCAT', 'TEXTJOIN', 'IFS', 'XLOOKUP', 'MAXIFS', 'MINIFS', 'SWITCH', 'XOR', 'DAYS', 'IFNA', 'RANK.EQ'])

/** 公式里用到的函数名（大写，去重） */
export function functionsIn(src) {
  return [...new Set(lex(src).filter((x) => x.t === 'fn').map((x) => x.name))]
}

// 给测试和引擎用的内部工具
export const _internal = { num, str, bool, wildcard, roundTo }
