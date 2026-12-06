// 导出：SVG（独立文件：颜色写死成亮色的十六进制、图片内联成 data URL、字体用系统字体栈），
// PNG（同一份 SVG → <img> → canvas，两倍清晰度，太大时按画布上限缩）。

import { FONT, renderElement, s, SVG_NS } from './render.js'
import { hexPal } from './palette.js'

const PAD = 40

/** 读一个文件成 data URL（同源的内容地址；拿不到给 null，导出时那张图留空） */
async function dataUrl(href) {
  try {
    const r = await fetch(href)
    if (!r.ok) return null
    const blob = await r.blob()
    return await new Promise((res) => {
      const fr = new FileReader()
      fr.onload = () => res(String(fr.result))
      fr.onerror = () => res(null)
      fr.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

/**
 * 拼出一份独立的 SVG 文本。items：[{ el, info }]，按画的顺序（分组框在前）；info 同 renderElement，
 * 另带 bounds（这个元素占的画布矩形）。返回 { svg, width, height }。
 */
export async function buildSvg(items, bounds, opts = {}) {
  const pal = hexPal('light')
  const hrefs = new Map()
  await Promise.all(
    items
      .filter((i) => i.el.kind === 'image' && i.info.href)
      .map(async (i) => hrefs.set(i.el.id, await dataUrl(i.info.href))),
  )
  const W = Math.ceil(bounds.w + PAD * 2)
  const H = Math.ceil(bounds.h + PAD * 2)
  const root = s('svg', {
    xmlns: SVG_NS,
    width: W,
    height: H,
    viewBox: `0 0 ${W} ${H}`,
    'font-family': FONT,
  })
  if (opts.title) root.appendChild(s('title')).textContent = opts.title
  root.appendChild(s('rect', { width: W, height: H, style: `fill:${pal('canvas')}` }))
  const g = s('g', { transform: `translate(${PAD - bounds.x} ${PAD - bounds.y})` })
  for (const { el, info } of items) g.appendChild(renderElement(el, { ...info, lod: 'hi', hideText: false, href: hrefs.get(el.id) ?? null }, pal))
  root.appendChild(g)
  const svg = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(root)
  return { svg, width: W, height: H }
}

/** SVG 文本画成 PNG（Blob）。scale 默认 2，超过浏览器画布上限时自动缩小。 */
export async function svgToPng(svg, width, height, scale = 2) {
  const k = Math.max(0.1, Math.min(scale, 16000 / width, 16000 / height, Math.sqrt(120e6 / (width * height))))
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    const c = document.createElement('canvas')
    c.width = Math.round(width * k)
    c.height = Math.round(height * k)
    const ctx = c.getContext('2d')
    ctx.drawImage(img, 0, 0, c.width, c.height)
    return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'))
  } finally {
    URL.revokeObjectURL(url)
  }
}
