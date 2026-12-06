// 幻灯片的内容模型（docs/m4-contract.md §4）：版式、配色、检查内容文件、页面上的改动（加页、复制、换版式、挪位置）。
// 纯函数，不碰 DOM（单元测试见 packages/type-kit/test/slides-deck.test.js）。和 schema.json 保持一致。

export const LAYOUTS = [
  'title',
  'section',
  'bullets',
  'two-column',
  'image',
  'image-left',
  'image-right',
  'big-number',
  'quote',
  'table',
  'blank',
]

/** 每种版式用到的字段（按在页上的顺序）。换版式时只留新版式用得上的。 */
export const FIELDS = {
  title: ['title', 'subtitle'],
  section: ['title', 'subtitle'],
  bullets: ['title', 'body'],
  'two-column': ['title', 'left', 'right'],
  image: ['title', 'image', 'caption'],
  'image-left': ['title', 'body', 'image'],
  'image-right': ['title', 'body', 'image'],
  'big-number': ['title', 'number', 'label', 'body'],
  quote: ['quote', 'by'],
  table: ['title', 'rows'],
  blank: [],
}

/** 版式的名字 */
export const LAYOUT_NAMES = {
  title: { zh: '标题页', en: 'Title' },
  section: { zh: '章节页', en: 'Section' },
  bullets: { zh: '标题和要点', en: 'Bullets' },
  'two-column': { zh: '两栏', en: 'Two columns' },
  image: { zh: '大图', en: 'Image' },
  'image-left': { zh: '左图右文', en: 'Image left' },
  'image-right': { zh: '左文右图', en: 'Image right' },
  'big-number': { zh: '大数字', en: 'Big number' },
  quote: { zh: '引言', en: 'Quote' },
  table: { zh: '表格', en: 'Table' },
  blank: { zh: '空白', en: 'Blank' },
}

// 文字字段（轻量 Markdown）。title / subtitle / number / label / by / caption 只认行内标记。
export const TEXT_FIELDS = ['title', 'subtitle', 'body', 'left', 'right', 'caption', 'number', 'label', 'quote', 'by']
export const BLOCK_FIELDS = new Set(['body', 'left', 'right', 'quote'])

export const LIMITS = {
  title: 300,
  subtitle: 500,
  body: 6000,
  left: 4000,
  right: 4000,
  caption: 500,
  number: 40,
  label: 300,
  quote: 1200,
  by: 200,
  notes: 20000,
  deckTitle: 200,
  slides: 500,
  rows: 30,
  cols: 10,
  cell: 400,
  elements: 60,
  elText: 2000,
  alt: 500,
}

// ---------- 配色 ----------
// 每套：页面底色、字、次要的字、线、浅底（表头、代码），强调色；emph 是标题页、章节页用的那一组（深色底的配色在这里换成深底）。

export const PALETTES = {
  paper: {
    name: { zh: '白纸', en: 'Paper' },
    bg: '#ffffff', fg: '#1d1d1f', muted: '#6e6e73', line: '#e3e3e8', surface: '#f4f4f6', accent: '#2563eb',
    emph: null,
  },
  ink: {
    name: { zh: '墨蓝', en: 'Ink' },
    bg: '#ffffff', fg: '#162033', muted: '#5a6478', line: '#e1e5ec', surface: '#f2f4f8', accent: '#2f6bff',
    emph: { bg: '#162033', fg: '#ffffff', muted: '#a9b3c7', line: '#2c3850', surface: '#1f2b42' },
  },
  night: {
    name: { zh: '夜间', en: 'Night' },
    bg: '#15171c', fg: '#eceef2', muted: '#9aa1ad', line: '#2a2e36', surface: '#1e2128', accent: '#7aa2ff',
    emph: { bg: '#0e1013', fg: '#f4f5f7', muted: '#9aa1ad', line: '#262a31', surface: '#1a1d23' },
  },
  mist: {
    name: { zh: '雾灰', en: 'Mist' },
    bg: '#eef2f5', fg: '#1b2a35', muted: '#5b6b77', line: '#d3dbe2', surface: '#e2e8ed', accent: '#0f766e',
    emph: { bg: '#1b2a35', fg: '#f1f5f8', muted: '#9fb0bd', line: '#2d3e4b', surface: '#243541' },
  },
  forest: {
    name: { zh: '松绿', en: 'Forest' },
    bg: '#ffffff', fg: '#17261d', muted: '#5b6b61', line: '#e0e7e2', surface: '#f1f5f2', accent: '#1f7a4d',
    emph: { bg: '#123524', fg: '#f1f6f2', muted: '#a3bcae', line: '#21493a', surface: '#1a4030' },
  },
  plum: {
    name: { zh: '梅紫', en: 'Plum' },
    bg: '#ffffff', fg: '#241b2f', muted: '#675c73', line: '#e7e2ec', surface: '#f5f2f8', accent: '#7c3aed',
    emph: { bg: '#261640', fg: '#f7f3fc', muted: '#b9a9cf', line: '#3a2a57', surface: '#30204d' },
  },
}
export const PALETTE_IDS = Object.keys(PALETTES)
export const FONTS = ['sans', 'serif', 'mono']
export const ASPECTS = ['16:9', '4:3']
/** 页面上给的几个强调色 */
export const ACCENTS = ['#2563eb', '#0f766e', '#1f7a4d', '#7c3aed', '#db2777', '#dc2626', '#ea580c', '#ca8a04']

export const HEX_RE = /^#[0-9a-fA-F]{6}$/
export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/
export const SRC_RE = /^(content\/[^\s]+|__oaa\/files\/[^\s]+)$/

/** 画布大小（坐标都按它） */
export function canvasSize(aspect) {
  return aspect === '4:3' ? { w: 1600, h: 1200 } : { w: 1600, h: 900 }
}

// ---------- 颜色 ----------

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''))
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
export function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('')
}
/** a、b 按 t 混合（t=0 是 a） */
export function mix(a, b, t) {
  const x = hexToRgb(a)
  const y = hexToRgb(b)
  if (!x || !y) return a
  return rgbToHex(x.map((v, i) => v + (y[i] - v) * t))
}
/** 相对亮度（WCAG） */
export function luminance(hex) {
  const c = hexToRgb(hex)
  if (!c) return 0
  const [r, g, b] = c.map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrast(a, b) {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
/** 在 bg 上看得清的强调色：不够清楚就往字的颜色那边调 */
export function readableAccent(accent, bg, fg) {
  let a = accent
  for (let i = 0; i < 6 && contrast(a, bg) < 3; i++) a = mix(a, fg, 0.2)
  return a
}

/**
 * 一页的颜色（具体的 #rrggbb）：普通页用配色本身，标题页、章节页用 emph 那一组。
 * accent 换成 theme.accent（给了的话），并保证在底色上看得清。
 */
export function slideColors(theme, layout) {
  const p = PALETTES[theme?.palette] ?? PALETTES.paper
  const emph = (layout === 'title' || layout === 'section') && p.emph
  const base = emph ? { ...p, ...p.emph } : p
  const want = HEX_RE.test(theme?.accent ?? '') ? theme.accent.toLowerCase() : p.accent
  const accent = readableAccent(want, base.bg, base.fg)
  // 强调色上的字：黑或白，哪个清楚用哪个
  const onAccent = contrast('#ffffff', accent) >= contrast('#111111', accent) ? '#ffffff' : '#111111'
  return {
    bg: base.bg,
    fg: base.fg,
    muted: base.muted,
    line: base.line,
    surface: base.surface,
    accent,
    onAccent,
    accentSoft: mix(base.bg, accent, 0.14),
    dark: luminance(base.bg) < 0.2,
  }
}

/** 元素的颜色写法：主题里的名字（fg / muted / accent / bg / surface / line）或 #rrggbb */
export function resolveColor(c, colors, fallback) {
  if (c == null || c === '') return fallback
  if (c === 'none') return null
  if (HEX_RE.test(c)) return c.toLowerCase()
  if (c === 'fg' || c === 'muted' || c === 'accent' || c === 'bg' || c === 'surface' || c === 'line') return colors[c]
  return fallback
}

// ---------- 检查和整理 ----------

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)

const SLIDE_KEYS = new Set(['id', 'layout', 'notes', 'elements', ...TEXT_FIELDS, 'image', 'rows'])
const DECK_KEYS = new Set(['title', 'aspect', 'theme', 'slides'])
const THEME_KEYS = new Set(['palette', 'font', 'accent'])
const IMAGE_KEYS = new Set(['src', 'alt', 'fit'])
const EL_KEYS = new Set(['id', 'kind', 'x', 'y', 'w', 'h', 'text', 'size', 'align', 'valign', 'bold', 'color', 'fill', 'shape', 'src', 'alt', 'fit'])
const COLOR_NAMES = new Set(['fg', 'muted', 'accent', 'bg', 'surface', 'line'])
const isColor = (c, allowNone) => HEX_RE.test(c) || COLOR_NAMES.has(c) || (allowNone && c === 'none')

/**
 * 按 schema.json 的规则检查内容（服务器存的时候也查一遍；这里给页面显示能看懂的错误，并多查 id 不重复）。
 * @returns {{ path: string, message: string }[]} 空数组 = 没问题
 */
export function validateDeck(d) {
  const errs = []
  const err = (path, message) => errs.length < 50 && errs.push({ path, message })
  if (!isObj(d)) {
    err('', 'not an object')
    return errs
  }
  for (const k of Object.keys(d)) if (!DECK_KEYS.has(k)) err('/' + k, 'unknown field')
  if (typeof d.title !== 'string') err('/title', 'missing or not a string')
  else if (d.title.length > LIMITS.deckTitle) err('/title', 'too long')
  if (d.aspect !== undefined && !ASPECTS.includes(d.aspect)) err('/aspect', 'must be "16:9" or "4:3"')
  if (d.theme !== undefined) {
    if (!isObj(d.theme)) err('/theme', 'not an object')
    else {
      for (const k of Object.keys(d.theme)) if (!THEME_KEYS.has(k)) err('/theme/' + k, 'unknown field')
      if (d.theme.palette !== undefined && !PALETTE_IDS.includes(d.theme.palette)) err('/theme/palette', 'unknown palette')
      if (d.theme.font !== undefined && !FONTS.includes(d.theme.font)) err('/theme/font', 'must be sans, serif or mono')
      if (d.theme.accent !== undefined && !HEX_RE.test(d.theme.accent)) err('/theme/accent', 'must be #rrggbb')
    }
  }
  if (!Array.isArray(d.slides)) {
    err('/slides', 'missing or not an array')
    return errs
  }
  if (d.slides.length > LIMITS.slides) err('/slides', 'too many slides')
  const ids = new Set()
  d.slides.forEach((s, i) => {
    const at = `/slides/${i}`
    if (!isObj(s)) return err(at, 'not an object')
    for (const k of Object.keys(s)) if (!SLIDE_KEYS.has(k)) err(`${at}/${k}`, 'unknown field')
    if (typeof s.id !== 'string' || !ID_RE.test(s.id)) err(`${at}/id`, 'missing or invalid id')
    else if (ids.has(s.id)) err(`${at}/id`, 'duplicate id')
    else ids.add(s.id)
    if (!LAYOUTS.includes(s.layout)) err(`${at}/layout`, 'unknown layout')
    for (const f of TEXT_FIELDS)
      if (s[f] !== undefined) {
        if (typeof s[f] !== 'string') err(`${at}/${f}`, 'not a string')
        else if (s[f].length > LIMITS[f]) err(`${at}/${f}`, 'too long')
      }
    if (s.notes !== undefined && (typeof s.notes !== 'string' || s.notes.length > LIMITS.notes)) err(`${at}/notes`, 'not a string or too long')
    if (s.image !== undefined) checkImage(s.image, `${at}/image`, err)
    if (s.rows !== undefined) {
      if (!Array.isArray(s.rows) || s.rows.length > LIMITS.rows) err(`${at}/rows`, 'not an array or too many rows')
      else
        s.rows.forEach((r, ri) => {
          if (!Array.isArray(r) || r.length > LIMITS.cols) err(`${at}/rows/${ri}`, 'not an array or too many cells')
          else r.forEach((c, ci) => (typeof c !== 'string' || c.length > LIMITS.cell) && err(`${at}/rows/${ri}/${ci}`, 'not a string or too long'))
        })
    }
    if (s.elements !== undefined) {
      if (!Array.isArray(s.elements) || s.elements.length > LIMITS.elements) err(`${at}/elements`, 'not an array or too many')
      else {
        const eids = new Set()
        s.elements.forEach((e, ei) => {
          const ea = `${at}/elements/${ei}`
          if (!isObj(e)) return err(ea, 'not an object')
          for (const k of Object.keys(e)) if (!EL_KEYS.has(k)) err(`${ea}/${k}`, 'unknown field')
          if (typeof e.id !== 'string' || !ID_RE.test(e.id)) err(`${ea}/id`, 'missing or invalid id')
          else if (eids.has(e.id)) err(`${ea}/id`, 'duplicate id')
          else eids.add(e.id)
          if (!['text', 'shape', 'image'].includes(e.kind)) err(`${ea}/kind`, 'must be text, shape or image')
          for (const k of ['x', 'y', 'w', 'h'])
            if (typeof e[k] !== 'number' || !Number.isFinite(e[k]) || e[k] < -2000 || e[k] > 4000) err(`${ea}/${k}`, 'missing or out of range')
          if (e.text !== undefined && (typeof e.text !== 'string' || e.text.length > LIMITS.elText)) err(`${ea}/text`, 'not a string or too long')
          if (e.size !== undefined && (typeof e.size !== 'number' || e.size < 8 || e.size > 400)) err(`${ea}/size`, 'must be 8–400')
          if (e.align !== undefined && !['left', 'center', 'right'].includes(e.align)) err(`${ea}/align`, 'must be left, center or right')
          if (e.valign !== undefined && !['top', 'middle', 'bottom'].includes(e.valign)) err(`${ea}/valign`, 'must be top, middle or bottom')
          if (e.bold !== undefined && typeof e.bold !== 'boolean') err(`${ea}/bold`, 'not a boolean')
          if (e.color !== undefined && !isColor(e.color, false)) err(`${ea}/color`, 'not a theme color or #rrggbb')
          if (e.fill !== undefined && !isColor(e.fill, true)) err(`${ea}/fill`, 'not a theme color, none or #rrggbb')
          if (e.shape !== undefined && !['rect', 'round', 'ellipse', 'line'].includes(e.shape)) err(`${ea}/shape`, 'must be rect, round, ellipse or line')
          if (e.kind === 'image') {
            if (typeof e.src !== 'string' || !SRC_RE.test(e.src)) err(`${ea}/src`, 'must be a path under content/ or __oaa/files/')
          } else if (e.src !== undefined) err(`${ea}/src`, 'only images have src')
          if (e.alt !== undefined && (typeof e.alt !== 'string' || e.alt.length > LIMITS.alt)) err(`${ea}/alt`, 'not a string or too long')
          if (e.fit !== undefined && !['cover', 'contain'].includes(e.fit)) err(`${ea}/fit`, 'must be cover or contain')
        })
      }
    }
  })
  return errs
}

function checkImage(img, at, err) {
  if (!isObj(img)) return err(at, 'not an object')
  for (const k of Object.keys(img)) if (!IMAGE_KEYS.has(k)) err(`${at}/${k}`, 'unknown field')
  if (typeof img.src !== 'string' || !SRC_RE.test(img.src)) err(`${at}/src`, 'must be a path under content/ or __oaa/files/')
  if (img.alt !== undefined && (typeof img.alt !== 'string' || img.alt.length > LIMITS.alt)) err(`${at}/alt`, 'not a string or too long')
  if (img.fit !== undefined && !['cover', 'contain'].includes(img.fit)) err(`${at}/fit`, 'must be cover or contain')
}

/**
 * 内容文件的文字 → { deck, errors, raw }。JSON 都解析不了时 deck 是 null。
 * 有错时 deck 是尽量整理出来能显示的样子（不认识的版式按“标题和要点”显示、坏的页跳过），页面只读显示并提示。
 */
export function parseDeck(text) {
  let raw
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return { deck: null, errors: [{ path: '', message: String(e?.message ?? e) }], raw: text }
  }
  const errors = validateDeck(raw)
  return { deck: errors.length ? salvage(raw) : raw, errors, raw: text }
}

/** 不合格式的内容尽量显示出来 */
export function salvage(raw) {
  const d = isObj(raw) ? raw : {}
  const theme = isObj(d.theme) ? d.theme : {}
  const seen = new Set()
  const slides = (Array.isArray(d.slides) ? d.slides : []).filter(isObj).map((s, i) => {
    let id = typeof s.id === 'string' && ID_RE.test(s.id) && !seen.has(s.id) ? s.id : `slide-${i + 1}`
    while (seen.has(id)) id += '_'
    seen.add(id)
    const out = { id, layout: LAYOUTS.includes(s.layout) ? s.layout : 'bullets' }
    for (const f of [...TEXT_FIELDS, 'notes']) if (s[f] != null) out[f] = String(typeof s[f] === 'object' ? JSON.stringify(s[f]) : s[f])
    if (isObj(s.image) && typeof s.image.src === 'string') out.image = { src: s.image.src, alt: String(s.image.alt ?? ''), fit: s.image.fit === 'contain' ? 'contain' : s.image.fit === 'cover' ? 'cover' : undefined }
    if (Array.isArray(s.rows)) out.rows = s.rows.filter(Array.isArray).map((r) => r.map((c) => String(c ?? '')))
    if (Array.isArray(s.elements))
      out.elements = s.elements.filter((e) => isObj(e) && ['text', 'shape', 'image'].includes(e.kind)).map((e, j) => ({
        ...e,
        id: typeof e.id === 'string' ? e.id : `e${j}`,
        x: +e.x || 0,
        y: +e.y || 0,
        w: +e.w || 100,
        h: +e.h || 100,
      }))
    return out
  })
  return {
    title: typeof d.title === 'string' ? d.title : '',
    aspect: ASPECTS.includes(d.aspect) ? d.aspect : '16:9',
    theme: {
      palette: PALETTE_IDS.includes(theme.palette) ? theme.palette : 'paper',
      font: FONTS.includes(theme.font) ? theme.font : 'sans',
      ...(HEX_RE.test(theme.accent ?? '') ? { accent: theme.accent } : {}),
    },
    slides,
  }
}

/** 版式、配色的默认值 */
export function deckTheme(deck) {
  const t = deck?.theme ?? {}
  return {
    palette: PALETTE_IDS.includes(t.palette) ? t.palette : 'paper',
    font: FONTS.includes(t.font) ? t.font : 'sans',
    accent: HEX_RE.test(t.accent ?? '') ? t.accent : undefined,
  }
}
export const deckAspect = (deck) => (deck?.aspect === '4:3' ? '4:3' : '16:9')

// ---------- 页面上的改动（都返回新对象，不改参数） ----------

/** 新的一页：标题页之外都给个空标题，表格给 3×3 */
export function newSlide(layout, id) {
  const s = { id, layout }
  if (layout === 'table')
    s.rows = [
      ['', '', ''],
      ['', '', ''],
      ['', '', ''],
    ]
  return s
}

/**
 * 换版式：内容尽量搬过去（要点 ↔ 左栏、两栏合成正文、副标题 ↔ 说明 ↔ 署名……），新版式用不上的字段去掉（撤销能找回来）。
 * 备注、自由元素原样留着。
 */
export function changeLayout(slide, layout) {
  if (slide.layout === layout || !LAYOUTS.includes(layout)) return slide
  const s = slide
  const has = (v) => typeof v === 'string' && v.trim() !== ''
  const two = [s.left, s.right].filter(has).join('\n\n')
  const main = [s.body, two, s.quote].find(has)
  const second = [s.subtitle, s.label, s.caption, s.by].find(has)
  const out = { id: s.id, layout }
  const set = (k, v) => {
    if ((has(v) || (k === 'image' && v) || (k === 'rows' && v)) && FIELDS[layout].includes(k)) out[k] = v
  }
  switch (layout) {
    case 'title':
    case 'section':
      set('title', has(s.title) ? s.title : main?.split('\n')[0])
      set('subtitle', second ?? (has(s.title) && main && !main.includes('\n') ? main : undefined))
      break
    case 'bullets':
    case 'image-left':
    case 'image-right':
      set('title', s.title)
      set('body', main)
      set('image', s.image)
      break
    case 'two-column':
      set('title', s.title)
      if (has(s.left) || has(s.right)) {
        set('left', s.left)
        set('right', s.right)
      } else set('left', main)
      break
    case 'image':
      set('title', s.title)
      set('image', s.image)
      set('caption', second)
      break
    case 'big-number':
      set('title', s.title)
      set('number', s.number)
      set('label', second)
      set('body', s.body)
      break
    case 'quote':
      set('quote', main ?? s.title)
      set('by', s.by ?? s.subtitle)
      break
    case 'table':
      set('title', s.title)
      set('rows', s.rows ?? newSlide('table', '').rows)
      break
  }
  if (has(s.notes)) out.notes = s.notes
  if (s.elements?.length) out.elements = s.elements
  return out
}

/** 复制一页（新 id；元素也换新 id） */
export function duplicateSlide(slide, id, elId = (i) => `${id}e${i}`) {
  const c = JSON.parse(JSON.stringify(slide))
  c.id = id
  if (c.elements) c.elements = c.elements.map((e, i) => ({ ...e, id: elId(i) }))
  return c
}

/** 把 from 位置的页挪到 to（to 是挪完以后它的位置） */
export function moveItem(arr, from, to) {
  const a = arr.slice()
  if (from < 0 || from >= a.length) return a
  const t = Math.max(0, Math.min(a.length - 1, to))
  const [x] = a.splice(from, 1)
  a.splice(t, 0, x)
  return a
}

/** 表格：在 at 前加一行 / 一列，删一行 / 一列（至少留 1×1） */
export function tableOp(rows, op, at) {
  const r = (rows?.length ? rows : [['']]).map((x) => x.slice())
  const cols = Math.max(1, ...r.map((x) => x.length))
  for (const x of r) while (x.length < cols) x.push('')
  if (op === 'addRow' && r.length < LIMITS.rows) r.splice(at, 0, new Array(cols).fill(''))
  else if (op === 'addCol' && cols < LIMITS.cols) for (const x of r) x.splice(at, 0, '')
  else if (op === 'delRow' && r.length > 1) r.splice(at, 1)
  else if (op === 'delCol' && cols > 1) for (const x of r) x.splice(at, 1)
  return r
}

/** 表格里一列都是数（表头除外）：右对齐 */
export function numericColumns(rows) {
  if (!rows?.length) return []
  const cols = Math.max(...rows.map((r) => r.length))
  const out = []
  for (let c = 0; c < cols; c++) {
    const vals = rows.slice(1).map((r) => (r[c] ?? '').trim()).filter(Boolean)
    out.push(vals.length > 0 && vals.every((v) => /^[-+−]?[$¥€£]?\s?[\d.,]+\s?(%|[kKmMbB万亿]|ms|s|x|×)?$/.test(v)))
  }
  return out
}

/** 一页在缩略图、大纲里用的名字 */
export function slideLabel(slide) {
  const pick = slide.title || slide.number || slide.quote || slide.label || slide.caption || ''
  return String(pick).replace(/[*`_[\]()]/g, '').split('\n')[0].trim()
}

/** 这页有没有能演示的内容（空白页也算有） */
export function isEmptySlide(slide) {
  if (slide.layout === 'blank') return !(slide.elements?.length > 0)
  return !FIELDS[slide.layout].some((f) => (f === 'rows' ? slide.rows?.some((r) => r.some((c) => c.trim())) : f === 'image' ? slide.image?.src : String(slide[f] ?? '').trim()))
}
