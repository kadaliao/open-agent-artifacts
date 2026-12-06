// 把一页画成 DOM（编辑区、缩略图、演示、演讲者视图、导出 PDF / PPTX 都用这一份）。
// 一页是 1600×900（4:3 是 1600×1200）的固定画布，外面用 transform 缩放；字号都按画布的像素写在 slide.css 里。
// 字太多时自动缩小（fitSlide）：每个文字区有最小比例，缩到最小还放不下就给整页标上 data-overflow，编辑器提示“这页字太多”。
import { canvasSize, deckAspect, deckTheme, numericColumns, resolveColor, slideColors, BLOCK_FIELDS } from './deck.js'
import { renderInlineMarkdown, renderMarkdown } from './md.js'

/** 每个文字区的最小缩放比例 */
const MIN_FIT = {
  title: 0.6,
  subtitle: 0.7,
  body: 0.56,
  cols: 0.56,
  caption: 0.8,
  number: 0.3,
  label: 0.7,
  quote: 0.55,
  by: 0.8,
  table: 0.55,
}

/** 页码显示在哪些版式上 */
const NUMBERED = new Set(['bullets', 'two-column', 'image', 'image-left', 'big-number', 'quote', 'table'])

const h = (doc, tag, cls, attrs) => {
  const el = doc.createElement(tag)
  if (cls) el.className = cls
  if (attrs) for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v)
  return el
}

/**
 * 画一页。
 * @param {object} slide
 * @param {object} deck
 * @param {{ index?: number, total?: number, editable?: boolean, doc?: Document, src?: (path: string) => string, ph?: (field: string) => string }} o
 */
export function renderSlide(slide, deck, o = {}) {
  const doc = o.doc ?? document
  const aspect = deckAspect(deck)
  const theme = deckTheme(deck)
  const colors = slideColors(theme, slide.layout)
  const size = canvasSize(aspect)
  const editable = !!o.editable
  const src = o.src ?? ((p) => p)
  const ph = o.ph ?? (() => '')

  const root = h(doc, 'div', 'sl', {
    'data-layout': slide.layout,
    'data-aspect': aspect,
    'data-font': theme.font,
    'data-id': slide.id,
    'data-dark': colors.dark ? '1' : null,
    'data-edit': editable ? '1' : null,
  })
  root.style.cssText =
    `width:${size.w}px;height:${size.h}px;` +
    `--bg:${colors.bg};--fg:${colors.fg};--muted:${colors.muted};--line:${colors.line};--surface:${colors.surface};` +
    `--accent:${colors.accent};--on-accent:${colors.onAccent};--accent-soft:${colors.accentSoft}`

  const has = (f) => typeof slide[f] === 'string' && slide[f].trim() !== ''
  // 文字区：只读时没内容就不画；能改时画个空的（带占位文字）
  const text = (field, cls, fitMin) => {
    if (!has(field) && !editable) return null
    const el = h(doc, 'div', `sl-f sl-${cls} md`, { 'data-field': field })
    if (fitMin) el.setAttribute('data-fit', String(fitMin))
    if (has(field)) el.appendChild(BLOCK_FIELDS.has(field) ? renderMarkdown(doc, slide[field]) : renderInlineMarkdown(doc, slide[field]))
    else el.setAttribute('data-ph', ph(field))
    return el
  }
  const add = (parent, ...kids) => {
    for (const k of kids) if (k) parent.appendChild(k)
    return parent
  }
  const rule = () => h(doc, 'div', 'sl-rule', { 'data-pptx': 'rect' })
  const image = (cls, defFit) => {
    const img = slide.image
    const box = h(doc, 'div', `sl-media ${cls}`, { 'data-field': 'image' })
    if (img?.src) {
      const fit = img.fit ?? defFit
      box.dataset.fit = fit
      const el = h(doc, 'img', 'sl-img', { alt: img.alt ?? '', draggable: 'false', 'data-src': img.src, decoding: 'async' })
      el.src = src(img.src)
      box.appendChild(el)
    } else if (editable) {
      box.classList.add('is-empty')
      box.setAttribute('data-ph', ph('image'))
    } else return null
    return box
  }

  const c = h(doc, 'div', 'sl-c')
  switch (slide.layout) {
    case 'title':
      add(c, rule(), text('title', 'title', MIN_FIT.title), text('subtitle', 'subtitle', MIN_FIT.subtitle))
      break
    case 'section':
      add(c, rule(), text('title', 'title', MIN_FIT.title), text('subtitle', 'subtitle', MIN_FIT.subtitle))
      break
    case 'bullets':
      add(c, text('title', 'title', MIN_FIT.title), text('body', 'body', MIN_FIT.body))
      break
    case 'two-column': {
      const cols = h(doc, 'div', 'sl-cols', { 'data-fit': String(MIN_FIT.cols) })
      add(cols, text('left', 'col', 0), text('right', 'col', 0))
      // 只读时一栏都没有：不画这块
      add(c, text('title', 'title', MIN_FIT.title), cols.childNodes.length ? cols : null)
      break
    }
    case 'image':
      add(c, text('title', 'title', MIN_FIT.title), image('sl-figure', 'contain'), text('caption', 'caption', MIN_FIT.caption))
      break
    case 'image-left':
    case 'image-right': {
      const side = h(doc, 'div', 'sl-side')
      add(side, text('title', 'title', MIN_FIT.title), text('body', 'body', MIN_FIT.body))
      add(c, image('sl-half', 'cover') ?? h(doc, 'div', 'sl-half sl-media is-none'), side)
      break
    }
    case 'big-number':
      add(c, text('title', 'kicker', MIN_FIT.title), text('number', 'number', MIN_FIT.number), text('label', 'label', MIN_FIT.label), text('body', 'note', MIN_FIT.body))
      break
    case 'quote': {
      const mark = h(doc, 'div', 'sl-qmark', { 'data-pptx': 'text', 'aria-hidden': 'true' })
      mark.textContent = '“'
      add(c, mark, text('quote', 'quote', MIN_FIT.quote), text('by', 'by', MIN_FIT.by))
      break
    }
    case 'table': {
      add(c, text('title', 'title', MIN_FIT.title))
      const rows = Array.isArray(slide.rows) ? slide.rows : []
      if (rows.length || editable) {
        const wrap = h(doc, 'div', 'sl-tablewrap', { 'data-fit': String(MIN_FIT.table) })
        wrap.appendChild(renderTable(doc, rows, editable, ph))
        c.appendChild(wrap)
      }
      break
    }
    default:
      break
  }
  root.appendChild(c)

  if (slide.elements?.length) {
    const layer = h(doc, 'div', 'sl-els')
    for (const e of slide.elements) layer.appendChild(renderElement(doc, e, colors, src, editable, ph))
    root.appendChild(layer)
  }
  if (NUMBERED.has(slide.layout) && o.index != null) {
    const n = h(doc, 'div', 'sl-num', { 'data-pptx': 'text' })
    n.textContent = String(o.index + 1)
    root.appendChild(n)
  }
  return root
}

function renderTable(doc, rows, editable, ph) {
  const table = h(doc, 'table', 'sl-table')
  const cols = Math.max(1, ...rows.map((r) => r.length))
  const num = numericColumns(rows)
  rows.forEach((r, ri) => {
    const tr = doc.createElement('tr')
    for (let ci = 0; ci < cols; ci++) {
      const cell = h(doc, ri === 0 ? 'th' : 'td', num[ci] ? 'is-num' : '', { 'data-cell': `${ri}:${ci}` })
      const v = r[ci] ?? ''
      if (v) cell.appendChild(renderInlineMarkdown(doc, v))
      else if (editable && ri === 0) cell.setAttribute('data-ph', ph('cell'))
      tr.appendChild(cell)
    }
    table.appendChild(tr)
  })
  return table
}

function renderElement(doc, e, colors, src, editable, ph) {
  const el = h(doc, 'div', `sl-el sl-el-${e.kind}`, { 'data-el': e.id })
  el.style.cssText = `left:${e.x}px;top:${e.y}px;width:${Math.max(1, e.w)}px;height:${Math.max(1, e.h)}px`
  if (e.kind === 'image') {
    el.dataset.fit = e.fit ?? 'cover'
    const img = h(doc, 'img', 'sl-img', { alt: e.alt ?? '', draggable: 'false', 'data-src': e.src, decoding: 'async' })
    img.src = src(e.src)
    el.appendChild(img)
    return el
  }
  const shape = e.kind === 'shape' ? e.shape ?? 'rect' : null
  const fill = resolveColor(e.fill, colors, e.kind === 'shape' && shape !== 'line' ? colors.surface : null)
  const color = resolveColor(e.color, colors, shape === 'line' ? colors.muted : colors.fg)
  if (shape) el.dataset.shape = shape
  if (shape === 'line') {
    // 线：从 (x, y) 到 (x+w, y+h)
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('width', String(Math.max(1, Math.abs(e.w))))
    svg.setAttribute('height', String(Math.max(1, Math.abs(e.h))))
    svg.setAttribute('overflow', 'visible')
    const ln = doc.createElementNS('http://www.w3.org/2000/svg', 'line')
    ln.setAttribute('x1', '0')
    ln.setAttribute('y1', '0')
    ln.setAttribute('x2', String(e.w))
    ln.setAttribute('y2', String(e.h))
    ln.setAttribute('stroke', color)
    ln.setAttribute('stroke-width', '4')
    ln.setAttribute('stroke-linecap', 'round')
    svg.appendChild(ln)
    el.appendChild(svg)
    return el
  }
  if (fill) el.style.background = fill
  el.style.color = color
  el.style.fontSize = `${e.size ?? 32}px`
  if (e.bold) el.style.fontWeight = '700'
  el.dataset.align = e.align ?? (e.kind === 'shape' ? 'center' : 'left')
  el.dataset.valign = e.valign ?? (e.kind === 'shape' ? 'middle' : 'top')
  const t = h(doc, 'div', 'sl-el-text md')
  if (e.text) t.appendChild(renderMarkdown(doc, e.text))
  else if (editable && e.kind === 'text') t.setAttribute('data-ph', ph('text'))
  el.appendChild(t)
  return el
}

// ---------- 字太多时自动缩小 ----------

const fitCache = new Map()

// 行高紧的大字，字形本身会比行框高出一点（scrollHeight 会多几像素）：按字号留一点余量，不算放不下
const overflows = (el) => {
  const fs = parseFloat(getComputedStyle(el).fontSize) || 16
  return el.scrollHeight > el.clientHeight + Math.max(2, fs * 0.2) || el.scrollWidth > el.clientWidth + 2
}

/** 一个区要不要缩：看它自己，两栏看每一栏 */
export function over(el) {
  if (el.classList.contains('sl-cols')) return [...el.children].some(overflows)
  return overflows(el)
}

/**
 * 量一页（要已经在文档里、能排版：缩略图里也行，transform 不影响排版尺寸）：每个 data-fit 区从 1 往下试，
 * 直到放得下或到了最小比例。结果按内容记下来，同样的内容不再量。返回这页是不是还放不下。
 */
export function fitSlide(root) {
  let bad = false
  const regions = root.querySelectorAll('[data-fit]')
  // 一个区能用多大地方取决于同一页别的区（标题几行），所以按整页的字记
  const base = [root.dataset.layout, root.dataset.aspect, root.dataset.font, root.dataset.edit ?? '', root.textContent].join('|')
  for (const el of regions) {
    const key = el.className + '|' + base
    const min = parseFloat(el.dataset.fit) || 0.5
    let f = fitCache.get(key)
    if (f === undefined) {
      f = fitOne(el, min)
      if (fitCache.size > 4000) fitCache.clear()
      fitCache.set(key, f)
    } else el.style.setProperty('--fit', String(f))
    if (f <= min + 1e-6) {
      // 到了最小：再看一次是不是真的放下了
      if (over(el)) bad = true
    }
  }
  if (bad) root.dataset.overflow = '1'
  else delete root.dataset.overflow
  return bad
}

function fitOne(el, min) {
  el.style.setProperty('--fit', '1')
  if (!over(el)) return 1
  el.style.setProperty('--fit', String(min))
  if (over(el)) return min
  let lo = min
  let hi = 1
  for (let i = 0; i < 6; i++) {
    const mid = (lo + hi) / 2
    el.style.setProperty('--fit', String(mid))
    if (over(el)) hi = mid
    else lo = mid
  }
  const f = Math.floor(lo * 100) / 100
  el.style.setProperty('--fit', String(f))
  return f
}

/** 编辑时内容变了：这个区重新量（不用缓存） */
export function refit(el) {
  const min = parseFloat(el.dataset.fit) || 0.5
  return fitOne(el, min)
}
