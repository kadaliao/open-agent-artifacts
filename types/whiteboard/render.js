// 元素画成 SVG：屏幕和导出共用一份。颜色由 pal(键) 给（屏幕上是 var(--wb-…)，导出是十六进制），
// 文字自己排版（text.js），画成 <text><tspan>，导出的 SVG 在别的软件里也能看。
// 排版和外框（layoutOf / boxOf）只依赖量宽度的函数，单元测试里用假的量法。

import { fitText, wrapText, ellipsize, LINE_HEIGHT } from './text.js'
import { clamp } from './geom.js'
import { TEXT_SIZES } from './model.js'

export const SVG_NS = 'http://www.w3.org/2000/svg'
export const FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans SC', 'Source Han Sans SC', 'Microsoft YaHei', system-ui, sans-serif"
// 基线在行盒中线往下多少（em）：按系统字体的上下伸部估的，和网页里编辑时的 HTML 文字对得上
const BASELINE = 0.36
const NOTE_RADIUS = 4
const FRAME_RADIUS = 12
const LABEL_SIZE = 13
const TITLE_SIZE = 14

export function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG_NS, tag)
  if (attrs) for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== false) el.setAttribute(k, String(attrs[k]))
  for (const k of kids) if (k) el.appendChild(k)
  return el
}

const r2 = (v) => Math.round(v * 100) / 100

/** 便签内边距和作者行 */
const notePad = (w) => (w >= 160 ? 16 : clamp(w * 0.1, 4, 16))
const AUTHOR_H = 22

/** 字号上限：便签、形状按大小放大缩小 */
export const noteMax = (w, h) => clamp(Math.round(Math.sqrt(w * h) / 9), 12, 32)
export const shapeMax = (w, h) => clamp(Math.round(Math.min(w, h) / 5.5), 11, 28)

/** 形状里能放字的框（相对元素左上角） */
export function shapeTextBox(shape, w, h) {
  if (shape === 'ellipse') return { x: w * 0.15 + 4, y: h * 0.15 + 2, w: w * 0.7 - 8, h: h * 0.7 - 4 }
  if (shape === 'diamond') return { x: w * 0.22, y: h * 0.24, w: w * 0.56, h: h * 0.52 }
  return { x: 12, y: 8, w: w - 24, h: h - 16 }
}

export const textWeight = (size) => (size === 'l' || size === 'xl' ? 650 : size === 'm' ? 450 : 400)

/**
 * 元素文字的排版：{ size, weight, lines, box（相对元素左上角）, anchor: 'start' | 'middle', valign: 'top' | 'middle', width }。
 * 没有文字的元素给 null。measure(str, size, weight) 量宽度。opts.titleSize：分组框标题的字号（缩小时页面放大它，屏幕上看着一样大）。
 */
export function layoutOf(el, measure, opts = {}) {
  const lh = LINE_HEIGHT
  switch (el.kind) {
    case 'note': {
      const pad = notePad(el.w)
      const box = { x: pad, y: pad, w: el.w - 2 * pad, h: el.h - 2 * pad - (el.author ? AUTHOR_H - 4 : 0) }
      const m = (str, size) => measure(str, size, 400)
      const f = fitText(el.text ?? '', box, { max: noteMax(el.w, el.h), min: 8, lineHeight: lh }, m)
      return { ...f, weight: 400, box, anchor: 'start', valign: 'top' }
    }
    case 'shape': {
      const box = shapeTextBox(el.shape, el.w, el.h)
      const m = (str, size) => measure(str, size, 500)
      const f = fitText(el.text ?? '', box, { max: shapeMax(el.w, el.h), min: 8, lineHeight: lh, fewerLines: true }, m)
      return { ...f, weight: 500, box, anchor: 'middle', valign: 'middle' }
    }
    case 'text': {
      const size = TEXT_SIZES[el.size ?? 'm'] ?? TEXT_SIZES.m
      const weight = textWeight(el.size ?? 'm')
      const m = (str, sz) => measure(str, sz, weight)
      const lines = wrapText(el.text ?? '', el.w ?? 0, size, m)
      const width = el.w ?? Math.max(size * 0.6, ...lines.map((l) => m(l, size)))
      return { size, weight, lines, box: { x: 0, y: 0, w: width, h: lines.length * size * lh }, anchor: 'start', valign: 'top', width }
    }
    case 'frame': {
      const m = (str, sz) => measure(str, sz, 600)
      const ts = opts.titleSize ?? TITLE_SIZE
      const line = ellipsize(el.title ?? '', Math.max(10, el.w - 32), ts, m)
      return { size: ts, weight: 600, lines: line ? [line] : [], box: { x: 16, y: 12, w: el.w - 32, h: ts * lh }, anchor: 'start', valign: 'top', width: m(line, ts) }
    }
    case 'arrow': {
      if (!el.label) return null
      const m = (str, sz) => measure(str, sz, 500)
      const lines = wrapText(el.label, 220, LABEL_SIZE, m).slice(0, 4)
      const width = Math.max(...lines.map((l) => m(l, LABEL_SIZE)))
      return { size: LABEL_SIZE, weight: 500, lines, box: { x: 0, y: 0, w: width, h: lines.length * LABEL_SIZE * lh }, anchor: 'middle', valign: 'middle', width }
    }
  }
  return null
}

/** 文字元素的外框（它没有 h，宽度可以不给） */
export function textBox(el, layout) {
  return { x: el.x, y: el.y, w: Math.max(24, layout.box.w), h: Math.max(layout.size * LINE_HEIGHT, layout.box.h) }
}

/** 一块文字：lines 从 box 顶上（或按 valign 居中）排下来 */
function textBlock(lay, fill, extra = {}) {
  const lh = lay.size * LINE_HEIGHT
  const total = lay.lines.length * lh
  const top = lay.valign === 'middle' ? lay.box.y + (lay.box.h - total) / 2 : lay.box.y
  const x = lay.anchor === 'middle' ? lay.box.x + lay.box.w / 2 : lay.box.x
  const t = s('text', {
    'font-size': r2(lay.size),
    'font-weight': lay.weight,
    'text-anchor': lay.anchor === 'middle' ? 'middle' : undefined,
    style: `fill:${fill}`,
    ...extra,
  })
  lay.lines.forEach((line, i) => {
    const sp = s('tspan', { x: r2(x), y: r2(top + i * lh + lh / 2 + lay.size * BASELINE) })
    sp.textContent = line || ' '
    t.appendChild(sp)
  })
  return t
}

/** 折线拐角处画成小圆角 */
export function pathD(pts, radius = 10) {
  if (pts.length < 2) return ''
  let d = `M${r2(pts[0][0])} ${r2(pts[0][1])}`
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1]
    const [cx, cy] = pts[i]
    const [nx, ny] = pts[i + 1]
    const l1 = Math.hypot(cx - px, cy - py)
    const l2 = Math.hypot(nx - cx, ny - cy)
    const r = Math.min(radius, l1 / 2, l2 / 2)
    if (r < 0.5) {
      d += ` L${r2(cx)} ${r2(cy)}`
      continue
    }
    const ax = cx - ((cx - px) / l1) * r
    const ay = cy - ((cy - py) / l1) * r
    const bx = cx + ((nx - cx) / l2) * r
    const by = cy + ((ny - cy) / l2) * r
    d += ` L${r2(ax)} ${r2(ay)} Q${r2(cx)} ${r2(cy)} ${r2(bx)} ${r2(by)}`
  }
  const [lx, ly] = pts[pts.length - 1]
  return d + ` L${r2(lx)} ${r2(ly)}`
}

const HEAD_LEN = 12
const HEAD_W = 10

/** 箭头尖：tip 处、从 from 指过来 */
function headPath(tip, from) {
  const dx = tip[0] - from[0]
  const dy = tip[1] - from[1]
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const bx = tip[0] - ux * HEAD_LEN
  const by = tip[1] - uy * HEAD_LEN
  const px = -uy * (HEAD_W / 2)
  const py = ux * (HEAD_W / 2)
  return `M${r2(tip[0])} ${r2(tip[1])} L${r2(bx + px)} ${r2(by + py)} Q${r2(bx + ux * 2.5)} ${r2(by + uy * 2.5)} ${r2(bx - px)} ${r2(by - py)} Z`
}

/** 线缩短一点，免得圆头从箭头尖里露出来 */
function trimEnd(pts, atStart, by) {
  const p = pts.map((x) => [...x])
  const [i, j] = atStart ? [0, 1] : [p.length - 1, p.length - 2]
  const dx = p[j][0] - p[i][0]
  const dy = p[j][1] - p[i][1]
  const len = Math.hypot(dx, dy)
  if (len > by * 1.5) {
    p[i][0] += (dx / len) * by
    p[i][1] += (dy / len) * by
  }
  return p
}

/**
 * 画一个元素。info：{ rect（画布坐标的外框）, layout, route（箭头的 { pts, mid }）, href（图片地址）, hideText, lod }。
 * lod 'lo'（缩得很小）时不画文字和阴影，两千个元素也轻。返回 <g data-id>。
 */
export function renderElement(el, info, pal) {
  const lo = info.lod === 'lo'
  const color = el.color
  if (el.kind === 'arrow') {
    const g = s('g', { 'data-id': el.id, 'data-kind': 'arrow' })
    const route = info.route
    if (!route) return g
    const stroke = color ? pal('ink-' + color) : pal('arrow')
    const heads = el.heads ?? 'end'
    let pts = route.pts
    if (heads !== 'none') pts = trimEnd(pts, false, HEAD_LEN * 0.6)
    if (heads === 'both') pts = trimEnd(pts, true, HEAD_LEN * 0.6)
    g.appendChild(
      s('path', {
        d: pathD(pts),
        style: `fill:none;stroke:${stroke};stroke-width:2;stroke-linecap:round;stroke-linejoin:round${el.line === 'dashed' ? ';stroke-dasharray:7 6' : ''}`,
      }),
    )
    const rp = route.pts
    if (heads !== 'none') g.appendChild(s('path', { d: headPath(rp[rp.length - 1], rp[rp.length - 2]), style: `fill:${stroke}` }))
    if (heads === 'both') g.appendChild(s('path', { d: headPath(rp[0], rp[1]), style: `fill:${stroke}` }))
    const lay = info.layout
    if (lay && !lo && !info.hideText) {
      const [mx, my] = route.mid
      const w = lay.width + 14
      const h = lay.box.h + 6
      g.appendChild(s('rect', { x: r2(mx - w / 2), y: r2(my - h / 2), width: r2(w), height: r2(h), rx: 6, style: `fill:${pal('labelBg')}` }))
      g.appendChild(textBlock({ ...lay, box: { x: mx - w / 2, y: my - h / 2, w, h } }, pal('text')))
    }
    return g
  }

  const r = info.rect
  const g = s('g', { 'data-id': el.id, 'data-kind': el.kind, transform: `translate(${r2(r.x)} ${r2(r.y)})` })
  const w = r.w
  const h = r.h
  switch (el.kind) {
    case 'frame': {
      const fill = color ? pal('frame-' + color) : pal('frameFill')
      const line = color ? pal('frameline-' + color) : pal('frameLine')
      g.appendChild(s('rect', { width: r2(w), height: r2(h), rx: FRAME_RADIUS, style: `fill:${fill};stroke:${line};stroke-width:1` }))
      // 缩得很小时标题由页面画在屏幕坐标里（固定大小，像 Figma），这里不画
      if (info.layout && !info.hideText && !lo) g.appendChild(textBlock(info.layout, color ? pal('ink-' + color) : pal('frameTitle')))
      break
    }
    case 'note': {
      const c = color ?? 'yellow'
      if (!lo) {
        g.appendChild(s('rect', { y: 3, width: r2(w), height: r2(h), rx: NOTE_RADIUS + 1, style: `fill:${pal('shadow2')}` }))
        g.appendChild(s('rect', { y: 1, width: r2(w), height: r2(h), rx: NOTE_RADIUS, style: `fill:${pal('shadow')}` }))
      }
      g.appendChild(s('rect', { width: r2(w), height: r2(h), rx: NOTE_RADIUS, style: `fill:${pal('note-' + c)}` }))
      if (!lo && info.layout && !info.hideText) {
        g.appendChild(textBlock(info.layout, pal('noteText')))
        if (el.author) {
          const pad = notePad(w)
          const t = s('text', { x: r2(pad), y: r2(h - pad + 2), 'font-size': 11, 'font-weight': 500, style: `fill:${pal('noteMeta')}` })
          t.textContent = el.author
          g.appendChild(t)
        }
      }
      break
    }
    case 'shape': {
      const fill = color ? pal('fill-' + color) : pal('plainFill')
      const line = color ? pal('line-' + color) : pal('plainLine')
      const st = `fill:${fill};stroke:${line};stroke-width:1.5`
      if (el.shape === 'ellipse') g.appendChild(s('ellipse', { cx: r2(w / 2), cy: r2(h / 2), rx: r2(w / 2), ry: r2(h / 2), style: st }))
      else if (el.shape === 'diamond')
        g.appendChild(s('path', { d: `M${r2(w / 2)} 0 L${r2(w)} ${r2(h / 2)} L${r2(w / 2)} ${r2(h)} L0 ${r2(h / 2)} Z`, style: st + ';stroke-linejoin:round' }))
      else g.appendChild(s('rect', { width: r2(w), height: r2(h), rx: r2(Math.min(10, w / 4, h / 4)), style: st }))
      if (!lo && info.layout && !info.hideText) g.appendChild(textBlock(info.layout, pal('shapeText')))
      break
    }
    case 'text': {
      if (info.layout && !info.hideText) {
        if (lo && info.zoom * info.layout.size < 2.5) {
          // 太小了看不清：画成几条灰线，位置大致对
          for (let i = 0; i < Math.min(info.layout.lines.length, 20); i++)
            g.appendChild(s('rect', { y: r2(i * info.layout.size * LINE_HEIGHT + info.layout.size * 0.3), width: r2(w * 0.9), height: r2(info.layout.size * 0.6), style: `fill:${pal('text')};opacity:0.25` }))
        } else g.appendChild(textBlock(info.layout, color ? pal('ink-' + color) : pal('text')))
      }
      break
    }
    case 'image': {
      const clip = 'wbclip-' + el.id
      g.appendChild(s('rect', { width: r2(w), height: r2(h), rx: 8, style: `fill:${pal('imageBg')}` }))
      if (info.href) {
        const cp = s('clipPath', { id: clip }, s('rect', { width: r2(w), height: r2(h), rx: 8 }))
        g.appendChild(cp)
        g.appendChild(s('image', { href: info.href, width: r2(w), height: r2(h), preserveAspectRatio: 'xMidYMid slice', 'clip-path': `url(#${clip})` }))
      }
      g.appendChild(s('rect', { width: r2(w), height: r2(h), rx: 8, style: `fill:none;stroke:${pal('imageLine')};stroke-width:1` }))
      break
    }
  }
  return g
}
