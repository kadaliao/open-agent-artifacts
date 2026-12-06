// 白板的数据（纯函数，单元测试见 packages/type-kit/test/whiteboard-model.test.js）：
// 读文件时的检查（坏了的元素跳过并说明，不白屏）、新元素的默认值、移动（分组框带着框住的东西、箭头的自由端跟着）、
// 删除（连着的箭头一起删）、复制（连线重新绑到复制出来的元素上）、叠放顺序。
// 文件格式见 SKILL.md 和 schema.json。

import { COLORS } from './palette.js'
import { containsPoint, frameContents } from './geom.js'

export { COLORS }
export const KINDS = ['frame', 'note', 'shape', 'text', 'arrow', 'image']
export const SHAPES = ['rect', 'ellipse', 'diamond']
export const TEXT_SIZES = { s: 14, m: 20, l: 30, xl: 44 }
export const ROUTES = ['straight', 'elbow']
export const HEADS = ['end', 'both', 'none']
export const LIMITS = { elements: 5000, text: 5000, title: 200, label: 200, author: 80, alt: 500, coord: 1e6, size: 1e5 }
const ID = /^[A-Za-z0-9_-]{1,64}$/
const SRC = /^(content\/|__oaa\/files\/)[^\s?#]+$/

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
const num = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= LIMITS.coord
const size = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= LIMITS.size
const str = (v, max) => typeof v === 'string' && v.length <= max
const optStr = (v, max) => v === undefined || str(v, max)
const optColor = (v) => v === undefined || COLORS.includes(v)

function checkEnd(e) {
  if (!isObj(e)) return false
  if ('id' in e) return typeof e.id === 'string' && ID.test(e.id)
  return num(e.x) && num(e.y)
}

/** 一个元素的问题（中英文的简短说明里只给字段名，显示时拼上元素 id），没问题给 null */
export function problemOf(el) {
  if (!isObj(el)) return 'not an object'
  if (typeof el.id !== 'string' || !ID.test(el.id)) return 'id'
  if (!KINDS.includes(el.kind)) return 'kind'
  if (el.kind === 'arrow') {
    if (!checkEnd(el.from)) return 'from'
    if (!checkEnd(el.to)) return 'to'
    if (!optStr(el.label, LIMITS.label)) return 'label'
    if (!optColor(el.color)) return 'color'
    if (el.route !== undefined && !ROUTES.includes(el.route)) return 'route'
    if (el.heads !== undefined && !HEADS.includes(el.heads)) return 'heads'
    if (el.line !== undefined && el.line !== 'solid' && el.line !== 'dashed') return 'line'
    return null
  }
  if (!num(el.x)) return 'x'
  if (!num(el.y)) return 'y'
  if (el.kind === 'text') {
    if (el.w !== undefined && !size(el.w)) return 'w'
    if (!str(el.text, LIMITS.text)) return 'text'
    if (el.size !== undefined && !(el.size in TEXT_SIZES)) return 'size'
    if (!optColor(el.color)) return 'color'
    return null
  }
  if (!size(el.w)) return 'w'
  if (!size(el.h)) return 'h'
  switch (el.kind) {
    case 'frame':
      if (!optStr(el.title, LIMITS.title)) return 'title'
      if (!optColor(el.color)) return 'color'
      return null
    case 'note':
      if (!optStr(el.text, LIMITS.text)) return 'text'
      if (!optStr(el.author, LIMITS.author)) return 'author'
      if (!optColor(el.color)) return 'color'
      return null
    case 'shape':
      if (!SHAPES.includes(el.shape)) return 'shape'
      if (!optStr(el.text, LIMITS.text)) return 'text'
      if (!optColor(el.color)) return 'color'
      return null
    case 'image':
      if (typeof el.src !== 'string' || !SRC.test(el.src) || el.src.includes('..')) return 'src'
      if (!optStr(el.alt, LIMITS.alt)) return 'alt'
      return null
  }
  return null
}

/**
 * 读文件后检查：整体不对（不是对象、没有 elements 数组）时抛错；单个元素不对就跳过，记进 problems。
 * 连到不存在（或者是箭头）的元素的箭头也跳过。返回 { title, elements, problems: [{ id, field }] }。
 */
export function normalize(raw) {
  if (!isObj(raw)) throw new Error('board.json is not a JSON object')
  if (!Array.isArray(raw.elements)) throw new Error('board.json has no "elements" array')
  const problems = []
  const seen = new Set()
  const ok = []
  for (const el of raw.elements.slice(0, LIMITS.elements)) {
    const p = problemOf(el)
    const id = isObj(el) && typeof el.id === 'string' ? el.id : null
    if (p) problems.push({ id, field: p })
    else if (seen.has(el.id)) problems.push({ id, field: 'duplicate id' })
    else {
      seen.add(el.id)
      ok.push(el)
    }
  }
  if (raw.elements.length > LIMITS.elements) problems.push({ id: null, field: `more than ${LIMITS.elements} elements` })
  const kinds = new Map(ok.map((e) => [e.id, e.kind]))
  const bindable = (end) => !('id' in end) || (kinds.has(end.id) && kinds.get(end.id) !== 'arrow')
  const elements = ok.filter((e) => {
    if (e.kind !== 'arrow') return true
    const good = bindable(e.from) && bindable(e.to)
    if (!good) problems.push({ id: e.id, field: 'from/to: no such element' })
    return good
  })
  return { title: typeof raw.title === 'string' ? raw.title : '', elements, problems }
}

/** 新元素（网页上加的）：默认的大小、颜色 */
export function newElement(kind, id, at, extra = {}) {
  const [x, y] = at
  switch (kind) {
    case 'note':
      return { id, kind, x, y, w: 200, h: 200, text: '', color: 'yellow', ...extra }
    case 'shape': {
      const shape = extra.shape ?? 'rect'
      const [w, h] = shape === 'ellipse' ? [160, 110] : shape === 'diamond' ? [170, 120] : [180, 100]
      return { id, kind, shape, x, y, w, h, text: '', ...extra }
    }
    case 'text':
      return { id, kind, x, y, text: '', size: 'm', ...extra }
    case 'frame':
      return { id, kind, x, y, w: 640, h: 420, title: '', ...extra }
    case 'image':
      return { id, kind, x, y, w: 320, h: 240, src: '', ...extra }
    case 'arrow':
      return { id, kind, from: { x, y }, to: { x, y }, ...extra }
  }
  throw new Error('unknown kind ' + kind)
}

/** 元素上显示的文字 */
export function textOf(el) {
  if (!el) return ''
  if (el.kind === 'frame') return el.title ?? ''
  if (el.kind === 'arrow') return el.label ?? ''
  if (el.kind === 'image') return el.alt ?? ''
  return el.text ?? ''
}

export const bound = (end) => end && typeof end.id === 'string'

/**
 * 移动哪些：选中的（箭头除外）+ 选中的分组框框住的（按拖动开始时的位置算，框里的框也一样）；
 * 箭头的自由端（不绑元素的那头）在选中的箭头上、或者落在移动的分组框里时也跟着动。
 * items 是 [{ id, kind, rect }]（rect 是当前位置）；elements 是元素本身（箭头要看两端）。
 * 返回 { ids: Set（平移 x、y 的元素）, ends: Map(箭头 id → { from: bool, to: bool }) }。
 */
export function moveSet(elements, items, selected) {
  const byId = new Map(items.map((i) => [i.id, i]))
  const ids = new Set()
  const frames = []
  for (const id of selected) {
    const it = byId.get(id)
    if (!it || it.kind === 'arrow') continue
    ids.add(id)
    if (it.kind === 'frame') frames.push(it)
  }
  for (const f of frames) for (const c of frameContents(f, items)) ids.add(c)
  const sel = new Set(selected)
  const ends = new Map()
  const inFrame = (p) => frames.some((f) => containsPoint(f.rect, p))
  for (const el of elements) {
    if (el.kind !== 'arrow') continue
    const free = (end) => !bound(end) && (sel.has(el.id) || inFrame([end.x, end.y]))
    const f = free(el.from)
    const t = free(el.to)
    if (f || t) ends.set(el.id, { from: f, to: t })
  }
  return { ids, ends }
}

/** 在草稿（文件里的 elements）上平移 moveSet 给出的元素 */
export function applyMove(elements, set, dx, dy) {
  for (const el of elements) {
    if (set.ids.has(el.id)) {
      el.x = round(el.x + dx)
      el.y = round(el.y + dy)
    }
    const e = set.ends.get(el.id)
    if (e && el.kind === 'arrow') {
      if (e.from) el.from = { x: round(el.from.x + dx), y: round(el.from.y + dy) }
      if (e.to) el.to = { x: round(el.to.x + dx), y: round(el.to.y + dy) }
    }
  }
}

/** 坐标存两位小数以内（拖动、缩放出来的小数不要太长） */
export const round = (v) => Math.round(v * 100) / 100

/** 删掉这些元素，连着它们的箭头一起删。返回新的数组。 */
export function removeElements(elements, ids) {
  const gone = new Set(ids)
  return elements.filter((el) => {
    if (gone.has(el.id)) return false
    if (el.kind === 'arrow' && ((bound(el.from) && gone.has(el.from.id)) || (bound(el.to) && gone.has(el.to.id)))) return false
    return true
  })
}

/**
 * 复制一组元素（复制、粘贴、⌘D）：新 id、平移 (dx, dy)；箭头两端绑的元素也在这组里就绑到复制出来的那个，
 * 不在的改成那一端现在的位置（endpoint(arrow, 'from' | 'to') 给出 [x, y]），复制出来的东西自成一体。
 * newId(kind) 给新 id。返回复制出来的元素（按原来的叠放顺序）。
 */
export function duplicate(list, dx, dy, newId, endpoint) {
  const map = new Map()
  for (const el of list) map.set(el.id, newId(el.kind))
  return list.map((el) => {
    const c = structuredClone(el)
    c.id = map.get(el.id)
    if (el.kind === 'arrow') {
      for (const k of ['from', 'to']) {
        const end = el[k]
        if (bound(end) && map.has(end.id)) c[k] = { id: map.get(end.id) }
        else {
          const p = bound(end) ? endpoint(el, k) : [end.x, end.y]
          c[k] = { x: round(p[0] + dx), y: round(p[1] + dy) }
        }
      }
    } else {
      c.x = round(c.x + dx)
      c.y = round(c.y + dy)
    }
    return c
  })
}

/** 叠放顺序：把 ids 移到最上面（front）或最下面（back），它们之间的相对顺序不变 */
export function reorder(elements, ids, where) {
  const set = new Set(ids)
  const picked = elements.filter((e) => set.has(e.id))
  const rest = elements.filter((e) => !set.has(e.id))
  return where === 'front' ? [...rest, ...picked] : [...picked, ...rest]
}
