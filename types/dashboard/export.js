// 数据看板：导出。CSV（每个部件的数，纯函数，单元测试见 packages/type-kit/test/dashboard-export.test.js）和整张看板的 PNG
// （DOM 克隆进 SVG foreignObject → <img> → canvas；Chrome、Firefox 不会污染画布，Safari 画不出来时提示换浏览器）。

/** 一格 CSV：有逗号、引号、换行的加引号；以 = + - @ 开头的文字前加 '，免得表格软件当公式 */
export function csvCell(v) {
  if (v === null || v === undefined) return ''
  let s = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : String(v)
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = "'" + s
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** 二维数组 → CSV 文本（带 BOM，Excel 打开中文不乱码；行尾 CRLF） */
export function toCsv(rows) {
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

/**
 * 整张看板一个 CSV（长表）：部件、分组、系列、值 —— 每个数一行，什么部件都能放进去。
 * tables: [{ title, columns, rows }]（app.js 的 tableOf 给的：首列是分组，其余列是各系列）
 */
export function dashboardCsv(tables, lang = 'zh') {
  const head = lang === 'zh' ? ['部件', '分组', '系列', '值'] : ['Widget', 'Group', 'Series', 'Value']
  const out = [head]
  for (const t of tables) {
    if (!t || !t.rows?.length) continue
    if (t.long) {
      for (const r of t.rows) out.push([t.title, r[0] ?? '', '', r[1] ?? ''])
      continue
    }
    const series = t.columns.slice(1)
    for (const r of t.rows)
      series.forEach((s, i) => {
        out.push([t.title, r[0] ?? '', series.length > 1 ? s : '', r[i + 1] ?? ''])
      })
  }
  return toCsv(out)
}

/** 文件名里不能有的字换掉 */
export function fileName(title, ext) {
  const base = String(title || 'dashboard').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'dashboard'
  return `${base}.${ext}`
}

// ---------- PNG ----------

/**
 * 把 root 画成 PNG：克隆 DOM（去掉 [data-noexport]），连同样式放进 SVG 的 foreignObject，画到 2 倍的 canvas 上。
 * opts: { css（样式文本）, theme, bg（底色）, scale }
 */
export async function snapshotPng(root, opts = {}) {
  const scale = opts.scale ?? 2
  const rect = root.getBoundingClientRect()
  const width = Math.ceil(rect.width)
  const height = Math.ceil(root.scrollHeight)
  const clone = root.cloneNode(true)
  for (const el of clone.querySelectorAll('[data-noexport]')) el.remove()
  for (const el of clone.querySelectorAll('[contenteditable]')) el.removeAttribute('contenteditable')
  clone.style.width = width + 'px'
  clone.style.margin = '0'
  const html = new XMLSerializer().serializeToString(clone)
  const theme = opts.theme === 'dark' ? 'dark' : 'light'
  const lang = document.documentElement.lang || 'zh'
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" data-theme="${theme}" lang="${lang}">` +
    // 样式里有 < 和 & 时 SVG（XML）就解析不了：包进 CDATA
    `<style><![CDATA[${String(opts.css ?? '').replaceAll(']]>', ']]]]><![CDATA[>')}]]></style>` +
    `<foreignObject x="0" y="0" width="100%" height="100%">` +
    `<div xmlns="http://www.w3.org/1999/xhtml" class="export-root" style="width:${width}px;min-height:${height}px;background:${opts.bg ?? '#fff'}">${html}</div>` +
    `</foreignObject></svg>`
  const img = new Image()
  img.decoding = 'sync'
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await new Promise((resolve, reject) => {
    img.onload = resolve
    img.onerror = () => reject(Object.assign(new Error('the browser could not draw the dashboard'), { code: 'unsupported' }))
    img.src = url
  })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = opts.bg ?? '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.scale(scale, scale)
  ctx.drawImage(img, 0, 0, width, height)
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((b) => (b ? resolve(b) : reject(Object.assign(new Error('the canvas is empty'), { code: 'unsupported' }))), 'image/png')
    } catch (e) {
      // Safari：画了 foreignObject 的画布被当成污染了
      reject(Object.assign(new Error(String(e?.message ?? e)), { code: 'unsupported' }))
    }
  })
}
