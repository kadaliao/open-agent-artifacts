// 工作簿（content/workbook.json）的纯逻辑：读进来时检查和清理、写出去（一格一行，方便 agent 读和改）、
// 插删行列（公式跟着调整）、表的增删改名和排序、填充柄、复制粘贴（TSV / HTML 表格）、排序、样式、合并、CSV。
// 改动函数都直接改传进来的工作簿（liveDoc.update 给的草稿）。纯 JS，不碰 DOM（parseHTML 用 DOMParser，测试里是 jsdom）。

import {
  addr,
  adjustFormula,
  colIndex,
  colName,
  dropSheetIn,
  isoOf,
  MAX_COLS,
  MAX_ROWS,
  parseAddr,
  parseDate,
  parseRange,
  rangeStr,
  renameSheetIn,
  shiftFormula,
} from './formula.js'
import { FMT_RE } from './format.js'

export const LIMITS = { sheets: 50, cells: 100000, name: 31, title: 200, merges: 1000, text: 32767, formula: 8192, width: [16, 2000], height: [12, 1000], freezeRows: 20, freezeCols: 10 }
export const DEFAULT_WIDTH = 100
export const DEFAULT_HEIGHT = 25

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const HEX_RE = /^#[0-9a-fA-F]{6}$/
const BAD_NAME = /[[\]*?/\\:]/g
const STYLE_KEYS = ['bold', 'italic', 'color', 'bg', 'align', 'wrap', 'fmt']

/** 内容文件解析不了（不是 JSON、结构不对）：整页提示，带原文 */
export class BadFile extends Error {
  constructor(message, raw) {
    super(message)
    this.raw = raw
    this.code = 'bad_file'
  }
}

export function newId(prefix = 's') {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const b = new Uint8Array(8)
  crypto.getRandomValues(b)
  let s = prefix
  for (const x of b) s += A[x % 62]
  return s
}

// ---------- 读：检查和清理 ----------

/** 表名：Excel 的规矩（不超过 31 个字，不含 [ ] * ? / \ :，不以 ' 开头结尾） */
export function cleanName(name) {
  let s = String(name ?? '')
    .replace(BAD_NAME, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^'+|'+$/g, '')
  if ([...s].length > LIMITS.name) s = [...s].slice(0, LIMITS.name).join('').trim()
  return s
}

function cleanStyle(s, problem) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) {
    if (s !== undefined) problem('s is not an object')
    return undefined
  }
  const out = {}
  for (const k of Object.keys(s)) {
    const v = s[k]
    if (!STYLE_KEYS.includes(k)) problem(`unknown style "${k}"`)
    else if (k === 'bold' || k === 'italic' || k === 'wrap') {
      if (v === true) out[k] = true
      else if (v !== false) problem(`${k} must be true or false`)
    } else if (k === 'color' || k === 'bg') {
      if (typeof v === 'string' && HEX_RE.test(v)) out[k] = v.toLowerCase()
      else problem(`${k} must be a #rrggbb color`)
    } else if (k === 'align') {
      if (v === 'left' || v === 'center' || v === 'right') out[k] = v
      else problem('align must be left, center or right')
    } else if (k === 'fmt') {
      if (typeof v === 'string' && FMT_RE.test(v)) {
        if (v !== 'general') out[k] = v
      } else problem(`unknown fmt "${v}"`)
    }
  }
  return Object.keys(out).length ? out : undefined
}

function cleanCell(c, problem) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) {
    problem('cell is not an object')
    return null
  }
  const out = {}
  for (const k of Object.keys(c)) if (!['v', 'f', 's'].includes(k)) problem(`unknown cell field "${k}"`)
  if (typeof c.f === 'string' && c.f.replace(/^=/, '').trim()) {
    out.f = c.f.replace(/^=/, '').slice(0, LIMITS.formula)
  } else if (c.f !== undefined) problem('f must be a non-empty string')
  if (out.f === undefined && c.v !== undefined && c.v !== null) {
    if (typeof c.v === 'number' && Number.isFinite(c.v)) out.v = c.v
    else if (typeof c.v === 'boolean') out.v = c.v
    else if (typeof c.v === 'string') {
      if (c.v !== '') out.v = c.v.slice(0, LIMITS.text)
    } else problem('v must be a number, string or boolean')
  }
  const s = cleanStyle(c.s, problem)
  if (s) out.s = s
  return Object.keys(out).length ? out : null
}

function cleanMerges(list, problem) {
  if (list === undefined) return undefined
  if (!Array.isArray(list)) {
    problem('merges must be an array')
    return undefined
  }
  const out = []
  for (const m of list.slice(0, LIMITS.merges)) {
    const g = typeof m === 'string' && /:/.test(m) ? parseRange(m.toUpperCase()) : null
    if (!g || (g.r1 === g.r2 && g.c1 === g.c2)) {
      problem(`bad merge "${m}"`)
      continue
    }
    if (out.some((o) => overlaps(o, g))) {
      problem(`merge ${m} overlaps another one`)
      continue
    }
    out.push(g)
  }
  return out.length ? out.map(rangeStr) : undefined
}

export const overlaps = (a, b) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2

/**
 * 内容文件 → { wb, problems }。结构不对（不是 JSON、没有 sheets）抛 BadFile；
 * 小问题（未知字段、不合法的格子、重名的表）去掉或改好，记在 problems 里（保存时就是干净的了）。
 */
export function normalize(input) {
  let raw = input
  const text = typeof input === 'string' ? input : null
  if (text !== null) {
    try {
      raw = JSON.parse(text)
    } catch (e) {
      throw new BadFile('not JSON: ' + e.message, text)
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new BadFile('the file is not a JSON object', text)
  if (!Array.isArray(raw.sheets)) throw new BadFile('"sheets" is missing or not an array', text)
  const problems = []
  const wb = {}
  for (const k of Object.keys(raw)) if (!['title', 'locale', 'sheets'].includes(k)) problems.push(`unknown field "${k}"`)
  if (typeof raw.title === 'string') wb.title = raw.title.slice(0, LIMITS.title)
  if (typeof raw.locale === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(raw.locale)) wb.locale = raw.locale
  else if (raw.locale !== undefined) problems.push('bad locale')
  wb.sheets = []
  const ids = new Set()
  const names = new Set()
  raw.sheets.slice(0, LIMITS.sheets).forEach((s, i) => {
    const where = `sheets[${i}]`
    const problem = (msg) => problems.length < 200 && problems.push(`${where}: ${msg}`)
    if (!s || typeof s !== 'object' || Array.isArray(s)) return problem('not an object')
    for (const k of Object.keys(s)) if (!['id', 'name', 'cols', 'rows', 'freeze', 'merges', 'cells'].includes(k)) problem(`unknown field "${k}"`)
    let id = typeof s.id === 'string' && ID_RE.test(s.id) ? s.id : null
    if (!id || ids.has(id)) {
      problem('bad or repeated id')
      id = 's' + (i + 1)
      while (ids.has(id)) id += '_'
    }
    ids.add(id)
    let name = cleanName(s.name)
    if (name !== s.name) problem('bad sheet name')
    if (!name) name = 'Sheet' + (i + 1)
    if (names.has(name.toLowerCase())) problem(`sheet name "${name}" is taken (names ignore case)`)
    name = uniqueIn(names, name)
    names.add(name.toLowerCase())
    const sh = { id, name }
    if (s.cols !== undefined) {
      const cols = {}
      if (s.cols && typeof s.cols === 'object')
        for (const k of Object.keys(s.cols)) {
          const c = colIndex(k)
          const w = s.cols[k]?.width
          if (c < 0 || c >= MAX_COLS || !/^[A-Za-z]{1,2}$/.test(k) || typeof w !== 'number' || !Number.isFinite(w)) problem(`bad column "${k}"`)
          else cols[k.toUpperCase()] = { width: clamp(Math.round(w), ...LIMITS.width) }
        }
      if (Object.keys(cols).length) sh.cols = cols
    }
    if (s.rows !== undefined) {
      const rows = {}
      if (s.rows && typeof s.rows === 'object')
        for (const k of Object.keys(s.rows)) {
          const h = s.rows[k]?.height
          if (!/^[1-9][0-9]{0,4}$/.test(k) || typeof h !== 'number' || !Number.isFinite(h)) problem(`bad row "${k}"`)
          else rows[k] = { height: clamp(Math.round(h), ...LIMITS.height) }
        }
      if (Object.keys(rows).length) sh.rows = rows
    }
    if (s.freeze !== undefined) {
      const fr = s.freeze && typeof s.freeze === 'object' ? s.freeze : {}
      const f = {}
      if (Number.isInteger(fr.rows) && fr.rows > 0) f.rows = Math.min(fr.rows, LIMITS.freezeRows)
      if (Number.isInteger(fr.cols) && fr.cols > 0) f.cols = Math.min(fr.cols, LIMITS.freezeCols)
      if (Object.keys(f).length) sh.freeze = f
    }
    const merges = cleanMerges(s.merges, problem)
    if (merges) sh.merges = merges
    sh.cells = {}
    if (s.cells && typeof s.cells === 'object' && !Array.isArray(s.cells)) {
      let n = 0
      for (const k of Object.keys(s.cells)) {
        const p = parseAddr(k)
        if (!p || !/^[A-Za-z]{1,2}[1-9][0-9]{0,4}$/.test(k)) {
          problem(`bad cell address "${k}"`)
          continue
        }
        if (++n > LIMITS.cells) {
          problem('too many cells')
          break
        }
        const c = cleanCell(s.cells[k], (m) => problem(`${k}: ${m}`))
        if (c) sh.cells[addr(p.r, p.c)] = c
      }
    } else problem('cells is missing or not an object')
    wb.sheets.push(sh)
  })
  if (raw.sheets.length > LIMITS.sheets) problems.push('too many sheets')
  if (!wb.sheets.length) wb.sheets.push({ id: 's1', name: 'Sheet1', cells: {} })
  return { wb, problems }
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

function uniqueIn(names, name) {
  if (!names.has(name.toLowerCase())) return name
  for (let i = 2; ; i++) {
    const suffix = ` (${i})`
    const base = [...name].slice(0, LIMITS.name - suffix.length).join('')
    const n = base + suffix
    if (!names.has(n.toLowerCase())) return n
  }
}

// ---------- 写：一格一行 ----------

/** 紧凑的一行 JSON：{ "a": 1, "b": [1, 2] } */
export function inline(x) {
  if (Array.isArray(x)) return '[' + x.map(inline).join(', ') + ']'
  if (x && typeof x === 'object') {
    const ks = Object.keys(x)
    return ks.length ? '{ ' + ks.map((k) => JSON.stringify(k) + ': ' + inline(x[k])).join(', ') + ' }' : '{}'
  }
  return JSON.stringify(x)
}

/** 格子按行、再按列排 */
export function sortedKeys(cells) {
  return Object.keys(cells)
    .map((k) => [k, parseAddr(k)])
    .filter(([, p]) => p)
    .sort((a, b) => a[1].r - b[1].r || a[1].c - b[1].c)
    .map(([k]) => k)
}

const CELL_ORDER = ['v', 'f', 's']
const STYLE_ORDER = ['bold', 'italic', 'color', 'bg', 'align', 'wrap', 'fmt']
const ordered = (o, keys) => {
  const out = {}
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k]
  return out
}

/** 工作簿 → 文件文字。表的设置各占一行，每个格子一行（按行列排），agent 用 edit_artifact 改一格很方便 */
export function serialize(wb) {
  const L = ['{']
  if (wb.title !== undefined) L.push(`  "title": ${JSON.stringify(wb.title)},`)
  if (wb.locale !== undefined) L.push(`  "locale": ${JSON.stringify(wb.locale)},`)
  L.push('  "sheets": [')
  wb.sheets.forEach((s, i) => {
    L.push('    {')
    L.push(`      "id": ${JSON.stringify(s.id)},`)
    L.push(`      "name": ${JSON.stringify(s.name)},`)
    if (s.cols && Object.keys(s.cols).length) {
      const cols = {}
      for (const k of Object.keys(s.cols).sort((a, b) => colIndex(a) - colIndex(b))) cols[k] = s.cols[k]
      L.push(`      "cols": ${inline(cols)},`)
    }
    if (s.rows && Object.keys(s.rows).length) {
      const rows = {}
      for (const k of Object.keys(s.rows).sort((a, b) => a - b)) rows[k] = s.rows[k]
      L.push(`      "rows": ${inline(rows)},`)
    }
    if (s.freeze && (s.freeze.rows || s.freeze.cols)) L.push(`      "freeze": ${inline(ordered(s.freeze, ['rows', 'cols']))},`)
    if (s.merges?.length) L.push(`      "merges": ${inline(s.merges)},`)
    const keys = sortedKeys(s.cells ?? {})
    if (!keys.length) L.push('      "cells": {}')
    else {
      L.push('      "cells": {')
      keys.forEach((k, j) => {
        const c = s.cells[k]
        const o = ordered(c, CELL_ORDER)
        if (o.s) o.s = ordered(o.s, STYLE_ORDER)
        L.push(`        ${JSON.stringify(k)}: ${inline(o)}${j < keys.length - 1 ? ',' : ''}`)
      })
      L.push('      }')
    }
    L.push('    }' + (i < wb.sheets.length - 1 ? ',' : ''))
  })
  L.push('  ]')
  L.push('}')
  return L.join('\n') + '\n'
}

// ---------- 找表、取格子 ----------

export const sheetById = (wb, id) => wb.sheets.find((s) => s.id === id) ?? null
export const sheetByName = (wb, name) => wb.sheets.find((s) => s.name.toLowerCase() === String(name).toLowerCase()) ?? null
export const cellAt = (sh, r, c) => sh.cells[addr(r, c)] ?? null

/** 用到的最后一行、最后一列（没有格子时 -1） */
export function usedBounds(sh) {
  let mr = -1
  let mc = -1
  for (const k in sh.cells) {
    const p = parseAddr(k)
    if (!p) continue
    if (p.r > mr) mr = p.r
    if (p.c > mc) mc = p.c
  }
  for (const m of sh.merges ?? []) {
    const g = parseRange(m)
    if (g) {
      mr = Math.max(mr, g.r2)
      mc = Math.max(mc, g.c2)
    }
  }
  return { maxRow: mr, maxCol: mc }
}

/** 改一格：patch 里 v / f 二选一（给了就替换内容），s 合并进样式（值是 undefined 的键删掉）；cell 是 null 时清空内容留样式 */
export function setCell(sh, r, c, patch) {
  const k = addr(r, c)
  const old = sh.cells[k] ?? {}
  const next = {}
  if (patch && ('v' in patch || 'f' in patch)) {
    if (patch.f !== undefined && patch.f !== null && patch.f !== '') next.f = patch.f
    else if (patch.v !== undefined && patch.v !== null && patch.v !== '') next.v = patch.v
  } else if (patch !== null) {
    if (old.f !== undefined) next.f = old.f
    else if (old.v !== undefined) next.v = old.v
  }
  const s = { ...(old.s ?? {}) }
  if (patch?.s) for (const [sk, sv] of Object.entries(patch.s)) sv === undefined || sv === false || sv === null ? delete s[sk] : (s[sk] = sv)
  if (Object.keys(s).length) next.s = s
  if (Object.keys(next).length) sh.cells[k] = next
  else delete sh.cells[k]
}

/** 每一格 */
export function eachIn(g, cb) {
  for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) cb(r, c)
}

/** 范围里已有的格子（稀疏地遍历，适合整列这种大范围） */
export function cellsIn(sh, g) {
  const out = []
  for (const k in sh.cells) {
    const p = parseAddr(k)
    if (p && p.r >= g.r1 && p.r <= g.r2 && p.c >= g.c1 && p.c <= g.c2) out.push([p.r, p.c, k])
  }
  return out
}

/** 清掉内容（what = 'contents'）或内容和样式（'all'） */
export function clearRange(sh, g, what = 'contents') {
  for (const [r, c, k] of cellsIn(sh, g)) {
    if (what === 'all') delete sh.cells[k]
    else setCell(sh, r, c, null)
  }
}

/** 设样式：patch 里 undefined / false 的键去掉 */
export function setStyle(sh, g, patch) {
  const area = (g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1)
  // 很大的范围（整列、全选）：只改已有的格子，加样式时也只给已有的格子加
  if (area > 20000) {
    for (const [r, c] of cellsIn(sh, g)) setCell(sh, r, c, { s: patch })
    return
  }
  eachIn(g, (r, c) => setCell(sh, r, c, { s: patch }))
}

// ---------- 表 ----------

export function validSheetName(wb, name, exceptId) {
  const n = String(name ?? '').trim()
  if (!n) return 'empty'
  if ([...n].length > LIMITS.name) return 'long'
  if (/[[\]*?/\\:]/.test(n) || /^'|'$/.test(n)) return 'chars'
  if (wb.sheets.some((s) => s.id !== exceptId && s.name.toLowerCase() === n.toLowerCase())) return 'taken'
  return null
}

export function uniqueName(wb, base) {
  return uniqueIn(new Set(wb.sheets.map((s) => s.name.toLowerCase())), cleanName(base) || 'Sheet')
}

/** 加一张表（放在 after 后面，默认最后），返回新表 */
export function addSheet(wb, name, after) {
  if (wb.sheets.length >= LIMITS.sheets) return null
  const sh = { id: newId('s'), name: uniqueName(wb, name), cells: {} }
  const i = after ? wb.sheets.findIndex((s) => s.id === after) : -1
  if (i < 0) wb.sheets.push(sh)
  else wb.sheets.splice(i + 1, 0, sh)
  return sh
}

/** 每个公式过一遍 fn(公式, 所在的表) */
function eachFormula(wb, fn) {
  for (const s of wb.sheets)
    for (const k in s.cells) {
      const c = s.cells[k]
      if (typeof c.f === 'string') {
        const f = fn(c.f, s)
        if (f !== c.f) s.cells[k] = { ...c, f }
      }
    }
}

export function renameSheet(wb, id, name) {
  const sh = sheetById(wb, id)
  const n = String(name).trim()
  if (!sh || validSheetName(wb, n, id)) return false
  const old = sh.name
  if (old === n) return true
  eachFormula(wb, (f) => renameSheetIn(f, old, n))
  sh.name = n
  return true
}

export function deleteSheet(wb, id) {
  if (wb.sheets.length <= 1) return false
  const sh = sheetById(wb, id)
  if (!sh) return false
  wb.sheets = wb.sheets.filter((s) => s.id !== id)
  eachFormula(wb, (f) => dropSheetIn(f, sh.name))
  return true
}

export function moveSheet(wb, id, to) {
  const i = wb.sheets.findIndex((s) => s.id === id)
  if (i < 0) return false
  const [sh] = wb.sheets.splice(i, 1)
  wb.sheets.splice(clamp(to, 0, wb.sheets.length), 0, sh)
  return true
}

/** 复制一张表（公式里写了自己表名的引用改成指新表） */
export function duplicateSheet(wb, id, suffix = ' copy') {
  const src = sheetById(wb, id)
  if (!src || wb.sheets.length >= LIMITS.sheets) return null
  const copy = JSON.parse(JSON.stringify(src))
  copy.id = newId('s')
  copy.name = uniqueName(wb, [...src.name].slice(0, LIMITS.name - suffix.length).join('') + suffix)
  for (const k in copy.cells) if (copy.cells[k].f) copy.cells[k].f = renameSheetIn(copy.cells[k].f, src.name, copy.name)
  wb.sheets.splice(wb.sheets.indexOf(src) + 1, 0, copy)
  return copy
}

// ---------- 插删行列 ----------

function spanInsert(lo, hi, at, n) {
  return [lo >= at ? lo + n : lo, hi >= at ? hi + n : hi]
}
function spanDelete(lo, hi, at, n) {
  const end = at + n
  const a = lo < at ? lo : lo >= end ? lo - n : at
  const b = hi < at ? hi : hi >= end ? hi - n : at - 1
  return b < a ? null : [a, b]
}

/**
 * 插入（n > 0）或删除（n < 0）行列。axis：'row' | 'col'；at 从 0 数。
 * 格子、行高列宽、合并、冻结跟着动；所有表里指向这张表的公式引用跟着调整（删掉的变 #REF!）。
 */
export function shiftAxis(wb, sheetId, axis, at, n) {
  const sh = sheetById(wb, sheetId)
  if (!sh || !n) return false
  const isRow = axis === 'row'
  const limit = isRow ? MAX_ROWS : MAX_COLS
  const del = n < 0
  const cnt = Math.abs(n)
  // 1. 公式（先改，用的还是旧表名）
  eachFormula(wb, (f, home) => adjustFormula(f, { sheet: sh.name, axis, at, n }, home.name))
  // 2. 格子
  const cells = {}
  for (const k of Object.keys(sh.cells)) {
    const p = parseAddr(k)
    if (!p) continue
    let x = isRow ? p.r : p.c
    if (del) {
      if (x >= at && x < at + cnt) continue
      if (x >= at + cnt) x -= cnt
    } else if (x >= at) {
      x += cnt
      if (x >= limit) continue
    }
    cells[isRow ? addr(x, p.c) : addr(p.r, x)] = sh.cells[k]
  }
  sh.cells = cells
  // 3. 行高、列宽
  const dims = isRow ? sh.rows : sh.cols
  if (dims) {
    const out = {}
    for (const k of Object.keys(dims)) {
      let x = isRow ? +k - 1 : colIndex(k)
      if (del) {
        if (x >= at && x < at + cnt) continue
        if (x >= at + cnt) x -= cnt
      } else if (x >= at) x += cnt
      if (x < 0 || x >= limit) continue
      out[isRow ? String(x + 1) : colName(x)] = dims[k]
    }
    if (Object.keys(out).length) sh[isRow ? 'rows' : 'cols'] = out
    else delete sh[isRow ? 'rows' : 'cols']
  }
  // 4. 合并
  if (sh.merges) {
    const out = []
    for (const m of sh.merges) {
      const g = parseRange(m)
      if (!g) continue
      const [lo, hi] = isRow ? [g.r1, g.r2] : [g.c1, g.c2]
      const span = del ? spanDelete(lo, hi, at, cnt) : spanInsert(lo, hi, at, cnt)
      if (!span || span[1] >= limit) continue
      if (isRow) [g.r1, g.r2] = span
      else [g.c1, g.c2] = span
      if (g.r1 === g.r2 && g.c1 === g.c2) continue
      out.push(rangeStr(g))
    }
    if (out.length) sh.merges = out
    else delete sh.merges
  }
  // 5. 冻结
  const fk = isRow ? 'rows' : 'cols'
  const fz = sh.freeze?.[fk]
  if (fz) {
    let v = fz
    if (del) v -= Math.max(0, Math.min(fz, at + cnt) - at)
    else if (at < fz) v += cnt
    v = Math.min(v, isRow ? LIMITS.freezeRows : LIMITS.freezeCols)
    if (v > 0) sh.freeze[fk] = v
    else {
      delete sh.freeze[fk]
      if (!Object.keys(sh.freeze).length) delete sh.freeze
    }
  }
  return true
}

export const insertRows = (wb, id, at, n = 1) => shiftAxis(wb, id, 'row', at, n)
export const deleteRows = (wb, id, at, n = 1) => shiftAxis(wb, id, 'row', at, -n)
export const insertCols = (wb, id, at, n = 1) => shiftAxis(wb, id, 'col', at, n)
export const deleteCols = (wb, id, at, n = 1) => shiftAxis(wb, id, 'col', at, -n)

// ---------- 合并 ----------

export const mergesOf = (sh) => (sh.merges ?? []).map(parseRange).filter(Boolean)

/** 盖住 (r, c) 的合并，没有时 null */
export function mergeAt(sh, r, c) {
  for (const g of mergesOf(sh)) if (r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2) return g
  return null
}

/** 把范围扩到不切开任何合并 */
export function expandToMerges(sh, g) {
  const ms = mergesOf(sh)
  if (!ms.length) return g
  let out = { ...g }
  for (let changed = true; changed; ) {
    changed = false
    for (const m of ms)
      if (overlaps(out, m) && (m.r1 < out.r1 || m.c1 < out.c1 || m.r2 > out.r2 || m.c2 > out.c2)) {
        out = { r1: Math.min(out.r1, m.r1), c1: Math.min(out.c1, m.c1), r2: Math.max(out.r2, m.r2), c2: Math.max(out.c2, m.c2) }
        changed = true
      }
  }
  return out
}

/** 合并：只留左上角的内容，返回清掉了几个有内容的格子 */
export function mergeRange(sh, g) {
  if (g.r1 === g.r2 && g.c1 === g.c2) return 0
  const rest = mergesOf(sh).filter((m) => !overlaps(m, g))
  let cleared = 0
  for (const [r, c] of cellsIn(sh, g)) {
    if (r === g.r1 && c === g.c1) continue
    const cell = cellAt(sh, r, c)
    if (cell && (cell.v !== undefined || cell.f !== undefined)) cleared++
    setCell(sh, r, c, null)
  }
  sh.merges = [...rest.map(rangeStr), rangeStr(g)]
  return cleared
}

export function unmergeRange(sh, g) {
  const rest = mergesOf(sh).filter((m) => !overlaps(m, g))
  if (rest.length) sh.merges = rest.map(rangeStr)
  else delete sh.merges
}

// ---------- 填充柄 ----------

const TAIL_NUM = /^(.*?)(\d+)(\D*)$/

/** 最小二乘的直线：xs 是位置，ys 是值 → 位置 → 值 */
function trend(ys) {
  const n = ys.length
  const mx = (n - 1) / 2
  const my = ys.reduce((a, b) => a + b, 0) / n
  let num = 0
  let den = 0
  ys.forEach((y, x) => {
    num += (x - mx) * (y - my)
    den += (x - mx) * (x - mx)
  })
  const k = den ? num / den : 0
  return (x) => my + k * (x - mx)
}

const clean = (x) => +x.toPrecision(15)

/**
 * 一行（列）源格子往外填 count 个：数字两个以上按等差（最小二乘）递增，一个就复制；日期一个也按天递增；
 * “第 1 周”这种结尾带数字的文字递增；公式里的相对引用跟着移；其余循环复制。backward：往上 / 往左填。
 * 返回 count 个格子（null 表示空），第 k 个是离源最近的第 k 个。
 * dr / dc：每往外一格，公式移动的方向（往下填是 (1, 0)）。
 */
export function fillSeries(src, count, backward, dr, dc) {
  const len = src.length
  const plain = src.every((c) => !c || c.f === undefined)
  const vals = src.map((c) => c?.v)
  const out = []
  const posOf = (k) => (backward ? -1 - k : len + k) // 相对源第一格的位置
  let gen = null
  if (plain && vals.every((v) => typeof v === 'number') && len >= 2) {
    const t = trend(vals)
    gen = (k) => ({ v: clean(t(posOf(k))) })
  } else if (plain && vals.every((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && parseDate(v) !== null)) {
    const ds = vals.map(parseDate)
    const t = len >= 2 ? trend(ds) : (x) => ds[0] + x
    gen = (k) => ({ v: isoOf(Math.round(t(posOf(k)))) })
  } else if (plain && vals.every((v) => typeof v === 'string' && TAIL_NUM.test(v))) {
    const ms = vals.map((v) => TAIL_NUM.exec(v))
    if (ms.every((m) => m[1] === ms[0][1] && m[3] === ms[0][3])) {
      const ns = ms.map((m) => +m[2])
      const t = len >= 2 ? trend(ns) : (x) => ns[0] + x
      const width = ms[0][2].length
      const lead = ms[0][2].length > 1 && ms[0][2][0] === '0'
      gen = (k) => {
        const n = Math.max(0, Math.round(t(posOf(k))))
        return { v: ms[0][1] + (lead ? String(n).padStart(width, '0') : n) + ms[0][3] }
      }
    }
  }
  for (let k = 0; k < count; k++) {
    // 循环取源格子：往下填第 k 个对应 src[k % len]；往上填第 k 个对应 src[len - 1 - (k % len)]
    const i = backward ? len - 1 - (k % len) : k % len
    const s = src[i]
    let cell
    if (gen && s) cell = { ...gen(k) }
    else if (s && s.f !== undefined) {
      // 目标离它的源格子几格（往下 / 往右为正）
      const steps = (backward ? -1 : 1) * (len + k - (k % len))
      cell = { f: shiftFormula(s.f, dr * steps, dc * steps) }
    } else if (s && s.v !== undefined) cell = { v: s.v }
    else cell = {}
    if (s?.s) cell.s = { ...s.s }
    out.push(Object.keys(cell).length ? cell : null)
  }
  return out
}

/** 填充：src 是选中的范围，to 是拖到的范围（包含 src，只往一个方向伸出去） */
export function fillRange(sh, src, to) {
  const down = to.r2 > src.r2
  const up = to.r1 < src.r1
  const right = to.c2 > src.c2
  const left = to.c1 < src.c1
  if (down || up) {
    const count = down ? to.r2 - src.r2 : src.r1 - to.r1
    for (let c = src.c1; c <= src.c2; c++) {
      const line = []
      for (let r = src.r1; r <= src.r2; r++) line.push(cellAt(sh, r, c))
      const cells = fillSeries(line, count, up, 1, 0)
      cells.forEach((cell, k) => put(sh, down ? src.r2 + 1 + k : src.r1 - 1 - k, c, cell))
    }
  } else if (right || left) {
    const count = right ? to.c2 - src.c2 : src.c1 - to.c1
    for (let r = src.r1; r <= src.r2; r++) {
      const line = []
      for (let c = src.c1; c <= src.c2; c++) line.push(cellAt(sh, r, c))
      const cells = fillSeries(line, count, left, 0, 1)
      cells.forEach((cell, k) => put(sh, r, right ? src.c2 + 1 + k : src.c1 - 1 - k, cell))
    }
  }
}

function put(sh, r, c, cell) {
  const k = addr(r, c)
  if (cell) sh.cells[k] = cell
  else delete sh.cells[k]
}

// ---------- 复制、粘贴 ----------

/** 复制一块：{ h, w, cells: (cell | null)[][], r, c（原来的左上角）, sheet } */
export function copyBlock(sh, g) {
  const cells = []
  for (let r = g.r1; r <= g.r2; r++) {
    const row = []
    for (let c = g.c1; c <= g.c2; c++) {
      const x = cellAt(sh, r, c)
      row.push(x ? JSON.parse(JSON.stringify(x)) : null)
    }
    cells.push(row)
  }
  return { h: g.r2 - g.r1 + 1, w: g.c2 - g.c1 + 1, cells, r: g.r1, c: g.c1, sheet: sh.name }
}

/**
 * 粘贴到 at（左上角）。选中的范围 sel 正好是块的整数倍时铺满（和 Excel 一样）。
 * 公式里的相对引用按挪动的距离移。返回粘贴到的范围。
 */
export function pasteBlock(sh, at, block, sel) {
  let rep = [1, 1]
  if (sel) {
    const sh_ = sel.r2 - sel.r1 + 1
    const sw = sel.c2 - sel.c1 + 1
    if (sh_ % block.h === 0 && sw % block.w === 0) rep = [sh_ / block.h, sw / block.w]
  }
  const h = Math.min(block.h * rep[0], MAX_ROWS - at.r)
  const w = Math.min(block.w * rep[1], MAX_COLS - at.c)
  for (let i = 0; i < h; i++)
    for (let j = 0; j < w; j++) {
      const src = block.cells[i % block.h][j % block.w]
      const r = at.r + i
      const c = at.c + j
      if (!src) {
        delete sh.cells[addr(r, c)]
        continue
      }
      const cell = JSON.parse(JSON.stringify(src))
      if (cell.f !== undefined && block.r !== undefined) cell.f = shiftFormula(cell.f, r - (block.r + (i % block.h)), c - (block.c + (j % block.w)))
      sh.cells[addr(r, c)] = cell
    }
  return { r1: at.r, c1: at.c, r2: at.r + h - 1, c2: at.c + w - 1 }
}

/** 文字表格（每格一个字符串）→ TSV（含制表符、换行、引号的格子加引号，和 Excel 一样） */
export function toTSV(rows) {
  return rows.map((row) => row.map((t) => (/[\t\n\r"]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t)).join('\t')).join('\n')
}

/** TSV → 文字表格（认引号里的换行；去掉末尾的空行） */
export function parseTSV(text) {
  const rows = []
  let row = []
  let cur = ''
  let i = 0
  const s = String(text).replace(/\r\n?/g, '\n')
  let quoted = false
  let atStart = true
  while (i < s.length) {
    const ch = s[i]
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cur += '"'
          i += 2
          continue
        }
        quoted = false
        i++
        continue
      }
      cur += ch
      i++
      continue
    }
    if (ch === '"' && atStart) {
      quoted = true
      atStart = false
      i++
      continue
    }
    if (ch === '\t') {
      row.push(cur)
      cur = ''
      atStart = true
    } else if (ch === '\n') {
      row.push(cur)
      rows.push(row)
      row = []
      cur = ''
      atStart = true
    } else {
      cur += ch
      atStart = false
    }
    i++
  }
  if (cur !== '' || row.length) {
    row.push(cur)
    rows.push(row)
  }
  while (rows.length && rows[rows.length - 1].every((x) => x === '')) rows.pop()
  return rows
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** 简单的 HTML 表格（Excel、Google 表格、Word 都认）：每格 { text, s } */
export function toHTML(rows) {
  const tds = (row) =>
    row
      .map((x) => {
        const css = []
        const s = x.s ?? {}
        if (s.bold) css.push('font-weight:bold')
        if (s.italic) css.push('font-style:italic')
        if (s.color) css.push('color:' + s.color)
        if (s.bg) css.push('background-color:' + s.bg)
        if (s.align) css.push('text-align:' + s.align)
        return `<td${css.length ? ` style="${css.join(';')}"` : ''}>${esc(x.text).replace(/\n/g, '<br>')}</td>`
      })
      .join('')
  return `<meta charset="utf-8"><table><tbody>${rows.map((r) => `<tr>${tds(r)}</tr>`).join('')}</tbody></table>`
}

const cssColor = (v) => {
  if (!v) return undefined
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim())
  if (m) return '#' + (m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1]).toLowerCase()
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+))?\s*\)$/i.exec(v.trim())
  if (rgb) {
    if (rgb[4] !== undefined && +rgb[4] === 0) return undefined
    return '#' + [rgb[1], rgb[2], rgb[3]].map((x) => (+x).toString(16).padStart(2, '0')).join('')
  }
  return undefined
}

/** 粘贴来的 HTML 里的第一张表 → [[{ text, s }]]；没有表时 null。认加粗、斜体、颜色、底色、对齐 */
export function parseHTML(html) {
  if (typeof DOMParser === 'undefined' || !/<table/i.test(html)) return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const table = doc.querySelector('table')
  if (!table) return null
  const rows = []
  for (const tr of table.querySelectorAll('tr')) {
    const row = []
    for (const td of tr.querySelectorAll('td, th')) {
      td.querySelectorAll('br').forEach((br) => br.replaceWith('\n'))
      const st = td.getAttribute('style') ?? ''
      const get = (prop) => new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*([^;]+)', 'i').exec(st)?.[1]?.trim()
      const s = {}
      const fw = get('font-weight')
      if (td.tagName === 'TH' || (fw && (fw === 'bold' || +fw >= 600)) || td.querySelector('b, strong')) s.bold = true
      if (get('font-style') === 'italic' || td.querySelector('i, em')) s.italic = true
      const color = cssColor(get('color'))
      if (color && color !== '#000000') s.color = color
      const bg = cssColor(get('background-color') ?? get('background'))
      if (bg && bg !== '#ffffff') s.bg = bg
      const al = get('text-align')
      if (al === 'center' || al === 'right' || al === 'left') s.align = al
      row.push({ text: td.textContent.replace(/ /g, ' ').replace(/^\n+|\n+$/g, ''), s })
      const span = Math.min(+(td.getAttribute('colspan') ?? 1) || 1, 50)
      for (let k = 1; k < span; k++) row.push({ text: '', s: {} })
    }
    rows.push(row)
  }
  return rows.length ? rows : null
}

/** CSV（RFC 4180：含逗号、引号、换行的加引号），前面带 BOM，Excel 打开中文不乱码 */
export function toCSV(rows) {
  return '﻿' + rows.map((row) => row.map((t) => (/[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t)).join(',')).join('\r\n') + '\r\n'
}

// ---------- 排序 ----------

const kindRank = (v) => (v === null || v === undefined || v === '' ? 4 : typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : typeof v === 'boolean' ? 2 : 3)

/**
 * 按一列排序 g 范围里的行（整行搬：样式、公式都跟着走；公式里的相对行号按挪动的距离移，和 Excel 一样）。
 * valueAt(r, c) 取算好的值；dir 'asc' | 'desc'；空的总在最后。范围里有合并时不排，返回 false。
 */
export function sortRange(sh, g, col, dir, valueAt, collator) {
  if (mergesOf(sh).some((m) => overlaps(m, g))) return false
  const cmpText = collator ? collator.compare : (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  const rows = []
  for (let r = g.r1; r <= g.r2; r++) rows.push(r)
  const key = new Map(rows.map((r) => [r, valueAt(r, col)]))
  const sign = dir === 'desc' ? -1 : 1
  rows.sort((a, b) => {
    const x = key.get(a)
    const y = key.get(b)
    const kx = kindRank(x)
    const ky = kindRank(y)
    if (kx === 4 || ky === 4) return kx === ky ? a - b : kx === 4 ? 1 : -1
    if (kx !== ky) return sign * (kx - ky)
    let c = 0
    if (kx === 0) c = x - y
    else if (kx === 1) c = cmpText(x, y)
    else if (kx === 2) c = (x ? 1 : 0) - (y ? 1 : 0)
    return c ? sign * c : a - b
  })
  const old = {}
  for (const [r, c, k] of cellsIn(sh, g)) old[k] = sh.cells[k]
  for (const k in old) delete sh.cells[k]
  rows.forEach((from, i) => {
    const to = g.r1 + i
    for (let c = g.c1; c <= g.c2; c++) {
      const cell = old[addr(from, c)]
      if (!cell) continue
      const copy = { ...cell }
      if (copy.f !== undefined && to !== from) copy.f = shiftFormula(copy.f, to - from, 0)
      sh.cells[addr(to, c)] = copy
    }
  })
  return true
}
