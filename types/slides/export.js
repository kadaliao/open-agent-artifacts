// 导出（浏览器里做）：
// - PDF：每页在屏幕外画出来、量好字号，克隆一份（图片换成 data URL），塞进 SVG 的 foreignObject，画到 canvas 上转 JPEG，
//   再用 pdf.js 拼成每页一张图的 PDF。沙箱里不能 print()。Safari 画 foreignObject 会污染画布，导不出来时提示改用 PPTX。
// - PPTX：同样在屏幕外画出来，量出每个文字区、图片、表格、装饰的位置和样式（“场景”），交给 pptx.js 写 OOXML。
import { BLOCK_FIELDS, canvasSize, deckAspect, deckTheme, numericColumns, resolveColor, slideColors } from './deck.js'
import { buildPdf, pdfPageSize } from './pdf.js'
import { buildPptx } from './pptx.js'
import { fitSlide, renderSlide } from './render.js'

/** 屏幕外的舞台：能排版（量字号要用），看不见 */
function stage() {
  const s = document.createElement('div')
  s.setAttribute('aria-hidden', 'true')
  s.style.cssText = 'position:fixed;left:-30000px;top:0;visibility:hidden;pointer-events:none;contain:layout'
  document.body.appendChild(s)
  return s
}

/** 画一页（只读样式）并量好字号 */
function layoutSlide(st, deck, slide, i) {
  const el = renderSlide(slide, deck, { index: i, total: deck.slides.length })
  st.replaceChildren(el)
  fitSlide(el)
  return el
}

// ---------- 图片 ----------

const sniff = (b) =>
  b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
    ? 'png'
    : b[0] === 0xff && b[1] === 0xd8
      ? 'jpeg'
      : b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46
        ? 'gif'
        : null

const blobToDataUrl = (blob) =>
  new Promise((res, rej) => {
    const r = new FileReader()
    r.onload = () => res(String(r.result))
    r.onerror = () => rej(r.error)
    r.readAsDataURL(blob)
  })

/** 画布 → 字节。不用 toBlob：Chrome 把它排成空闲任务，页面不在前台时每次要等一秒左右 */
function canvasBytes(canvas, type, quality) {
  const url = canvas.toDataURL(type, quality)
  const bin = atob(url.slice(url.indexOf(',') + 1))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function loadImage(url) {
  const img = new Image()
  img.decoding = 'async'
  img.src = url
  await img.decode()
  return img
}

/** 图片的缓存：路径 → { blob, dataUrl, bytes, ext, w, h }（取不到的是 null） */
export function imageStore(resolve) {
  const cache = new Map()
  return async (src) => {
    if (cache.has(src)) return cache.get(src)
    const p = (async () => {
      try {
        const r = await fetch(resolve(src))
        if (!r.ok) return null
        const blob = await r.blob()
        const url = URL.createObjectURL(blob)
        try {
          const img = await loadImage(url)
          const w = img.naturalWidth || 800
          const h = img.naturalHeight || 600
          let bytes = new Uint8Array(await blob.arrayBuffer())
          let ext = sniff(bytes)
          if (!ext) {
            // webp、svg 之类：PowerPoint 认不全，转成 PNG
            const c = document.createElement('canvas')
            c.width = Math.min(4000, w)
            c.height = Math.round((c.width / w) * h)
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
            bytes = canvasBytes(c, 'image/png')
            ext = 'png'
          }
          return { blob, dataUrl: await blobToDataUrl(blob), bytes, ext, w, h }
        } finally {
          URL.revokeObjectURL(url)
        }
      } catch {
        return null
      }
    })()
    cache.set(src, p)
    return p
  }
}

// ---------- PDF ----------

let cssText = null
async function slideCss() {
  if (cssText == null) cssText = await (await fetch(new URL('slide.css', import.meta.url))).text()
  return cssText
}

/** 一页 → JPEG 字节 */
async function rasterize(el, w, h, scale, images) {
  const clone = el.cloneNode(true)
  for (const img of clone.querySelectorAll('img[data-src]')) {
    const got = await images(img.dataset.src)
    if (got) img.setAttribute('src', got.dataUrl)
    else img.remove()
  }
  // 链接在图片里没用，去掉省得被当成外部资源
  for (const a of clone.querySelectorAll('a')) a.removeAttribute('href')
  const css = (await slideCss()).replace(/[<&]/g, (c) => (c === '<' ? '\\3c ' : '\\26 '))
  const body = new XMLSerializer().serializeToString(clone)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}" viewBox="0 0 ${w} ${h}">` +
    `<foreignObject x="0" y="0" width="${w}" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${w}px;height:${h}px">` +
    `<style>${css}</style>${body}</div></foreignObject></svg>`
  const img = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = getComputedStyle(el).backgroundColor || '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  // Safari：画了 foreignObject 的画布被污染，这里会抛 SecurityError
  return canvasBytes(canvas, 'image/jpeg', 0.9)
}

/**
 * 整份导出成 PDF。onProgress(i, n) 每画完一页调一次。
 * @returns {Promise<Uint8Array>}
 */
export async function exportPdf(deck, { resolve = (p) => p, onProgress, scale = 1.5 } = {}) {
  const st = stage()
  const images = imageStore(resolve)
  const { w, h } = canvasSize(deckAspect(deck))
  try {
    const pages = []
    for (let i = 0; i < deck.slides.length; i++) {
      const el = layoutSlide(st, deck, deck.slides[i], i)
      pages.push(await rasterize(el, w, h, scale, images))
      onProgress?.(i + 1, deck.slides.length)
    }
    return buildPdf(pages, pdfPageSize(deckAspect(deck)), { title: deck.title })
  } finally {
    st.remove()
  }
}

/** 单独一页画成 PNG（测试和以后的“复制成图片”用） */
export async function slideImage(deck, i, { resolve = (p) => p, scale = 1 } = {}) {
  const st = stage()
  try {
    const { w, h } = canvasSize(deckAspect(deck))
    return await rasterize(layoutSlide(st, deck, deck.slides[i], i), w, h, scale, imageStore(resolve))
  } finally {
    st.remove()
  }
}

// ---------- PPTX ----------

/** rgb(…) / rgba(…) → #rrggbb */
export function cssHex(c) {
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(String(c))
  if (!m) return /^#[0-9a-f]{6}$/i.test(c) ? c : null
  return '#' + [m[1], m[2], m[3]].map((x) => (+x).toString(16).padStart(2, '0')).join('')
}

/** 量一页 → 场景里的一页 */
function sceneOf(el, slide, colors) {
  const base = el.getBoundingClientRect()
  const box = (n) => {
    const r = n.getBoundingClientRect()
    return { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height }
  }
  const items = []
  const textStyle = (n) => {
    const cs = getComputedStyle(n)
    const px = parseFloat(cs.fontSize) || 32
    const lh = parseFloat(cs.lineHeight)
    return {
      px,
      color: cssHex(cs.color) ?? colors.fg,
      bold: (parseInt(cs.fontWeight, 10) || 400) >= 600,
      align: cs.textAlign === 'center' ? 'center' : cs.textAlign === 'right' || cs.textAlign === 'end' ? 'right' : 'left',
      lineHeight: Number.isFinite(lh) ? lh / px : 1.3,
      accent: colors.accent,
      muted: colors.muted,
    }
  }
  // 装饰：色块、引号、页码
  for (const n of el.querySelectorAll('[data-pptx]')) {
    const b = box(n)
    if (n.dataset.pptx === 'rect') items.push({ type: 'rect', ...b, fill: cssHex(getComputedStyle(n).backgroundColor) ?? colors.accent, radius: parseFloat(getComputedStyle(n).borderTopLeftRadius) || 0 })
    else {
      const s = textStyle(n)
      items.push({ type: 'text', ...b, w: b.w + s.px, md: n.textContent, block: false, ...s, font: n.classList.contains('sl-qmark') ? 'quote' : 'face', name: n.className })
    }
  }
  // 版式里的图
  for (const n of el.querySelectorAll('.sl-c .sl-media img[data-src]')) {
    const m = n.closest('.sl-media')
    items.push({ type: 'image', ...box(m), media: n.dataset.src, fit: m.dataset.fit === 'contain' ? 'contain' : 'cover', alt: n.getAttribute('alt') ?? '' })
  }
  // 版式里的文字
  for (const n of el.querySelectorAll('.sl-c [data-field]')) {
    const f = n.dataset.field
    if (f === 'image') continue
    const src = slide[f]
    if (typeof src !== 'string' || !src.trim()) continue
    items.push({ type: 'text', ...box(n), md: src, block: BLOCK_FIELDS.has(f), ...textStyle(n), prefix: f === 'by' ? '— ' : '', name: f })
  }
  // 表格
  const table = el.querySelector('.sl-c .sl-table')
  if (table && Array.isArray(slide.rows) && slide.rows.length) {
    const trs = [...table.rows]
    const first = trs[0] ? [...trs[0].cells] : []
    const cs = getComputedStyle(table)
    const th = table.querySelector('th')
    const td = table.querySelector('td')
    items.push({
      type: 'table',
      ...box(table),
      rows: slide.rows,
      colW: first.map((c) => c.getBoundingClientRect().width),
      rowH: trs.map((r) => r.getBoundingClientRect().height),
      px: parseFloat(cs.fontSize) || 28,
      fg: colors.fg,
      line: colors.line,
      accent: colors.accent,
      headBorder: th ? parseFloat(getComputedStyle(th).borderBottomWidth) || 4 : 4,
      border: td ? parseFloat(getComputedStyle(td).borderBottomWidth) || 2 : 2,
      numeric: numericColumns(slide.rows),
    })
  }
  // 自由元素（按叠放顺序）
  for (const e of slide.elements ?? []) {
    const n = el.querySelector(`.sl-el[data-el="${CSS.escape(e.id)}"]`)
    if (e.kind === 'image') {
      items.push({ type: 'image', x: e.x, y: e.y, w: e.w, h: e.h, media: e.src, fit: e.fit ?? 'cover', alt: e.alt ?? '' })
      continue
    }
    if (e.kind === 'shape' && e.shape === 'line') {
      items.push({ type: 'line', x1: e.x, y1: e.y, x2: e.x + e.w, y2: e.y + e.h, color: resolveColor(e.color, colors, colors.muted), width: 4 })
      continue
    }
    const shape = e.kind === 'shape' ? e.shape ?? 'rect' : null
    const fill = resolveColor(e.fill, colors, shape ? colors.surface : null)
    const px = e.size ?? 32
    const pad = shape ? [px * 0.5, px * 0.7, px * 0.5, px * 0.7] : [0, 0, 0, 0]
    items.push({
      type: 'text',
      x: e.x,
      y: e.y,
      w: e.w,
      h: e.h,
      md: e.text ?? '',
      block: true,
      px,
      color: resolveColor(e.color, colors, colors.fg),
      accent: colors.accent,
      muted: colors.muted,
      bold: !!e.bold,
      align: e.align ?? (shape ? 'center' : 'left'),
      valign: e.valign ?? (shape ? 'middle' : 'top'),
      lineHeight: n ? parseFloat(getComputedStyle(n).lineHeight) / px || 1.3 : 1.3,
      fill,
      shape: shape === 'line' ? null : shape,
      pad,
      name: `Element ${e.id}`,
    })
  }
  return { bg: colors.bg, notes: slide.notes ?? '', items }
}

/**
 * 整份导出成 PPTX。
 * @returns {Promise<Uint8Array>}
 */
export async function exportPptx(deck, { resolve = (p) => p, onProgress, author = '', lang = 'zh' } = {}) {
  const st = stage()
  const images = imageStore(resolve)
  const theme = deckTheme(deck)
  const aspect = deckAspect(deck)
  try {
    const slides = []
    const media = new Map()
    for (let i = 0; i < deck.slides.length; i++) {
      const s = deck.slides[i]
      const el = layoutSlide(st, deck, s, i)
      const sc = sceneOf(el, s, slideColors(theme, s.layout))
      for (const it of sc.items) {
        if (it.type !== 'image') continue
        const got = await images(it.media)
        if (!got) continue
        it.natural = { w: got.w, h: got.h }
        media.set(it.media, { bytes: got.bytes, ext: got.ext })
      }
      sc.items = sc.items.filter((it) => it.type !== 'image' || media.has(it.media))
      slides.push(sc)
      onProgress?.(i + 1, deck.slides.length)
    }
    return buildPptx({
      title: deck.title,
      author,
      aspect,
      canvas: canvasSize(aspect),
      font: theme.font,
      lang,
      colors: slideColors(theme, 'bullets'),
      slides,
      media,
    })
  } finally {
    st.remove()
  }
}

/** 文件名：去掉不能用的字符 */
export function fileName(title, ext) {
  const base = String(title || 'slides').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'slides'
  return `${base}.${ext}`
}
