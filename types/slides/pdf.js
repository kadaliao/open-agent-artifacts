// 最小的 PDF：每页一张 JPEG，铺满整页。沙箱里不能 print()，导出 PDF 时先把每页画成图片（export.js），再在这里拼成文件。
// 纯函数（单元测试见 packages/type-kit/test/slides-export.test.js）。

const enc = new TextEncoder()

/** PDF 的文字串：ASCII 用 (…)，别的用 UTF-16BE 的 <FEFF…> */
export function pdfString(s) {
  const str = String(s ?? '')
  if (/^[\x20-\x7e]*$/.test(str)) return '(' + str.replace(/[\\()]/g, (c) => '\\' + c) + ')'
  let hex = 'FEFF'
  for (let i = 0; i < str.length; i++) hex += str.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase()
  return '<' + hex + '>'
}

/** JPEG 的宽高（读 SOF 段） */
export function jpegSize(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error('not a JPEG')
  let i = 2
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++
      continue
    }
    const m = b[i + 1]
    const len = (b[i + 2] << 8) | b[i + 3]
    if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf))
      return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] }
    i += 2 + len
  }
  throw new Error('JPEG size not found')
}

/**
 * pages: 每页一张 JPEG（Uint8Array）。size：页面大小（点，1/72 英寸）。
 * @param {Uint8Array[]} pages
 * @param {{ w: number, h: number }} size
 * @param {{ title?: string }} [meta]
 * @returns {Uint8Array}
 */
export function buildPdf(pages, size, meta = {}) {
  const chunks = []
  let len = 0
  const offsets = [0]
  const put = (x) => {
    const b = typeof x === 'string' ? enc.encode(x) : x
    chunks.push(b)
    len += b.length
  }
  const obj = (n, body) => {
    offsets[n] = len
    put(`${n} 0 obj\n`)
    for (const b of body) put(b)
    put('\nendobj\n')
  }
  put('%PDF-1.4\n')
  // 第二行放几个高位字节：告诉传输工具这是二进制文件
  put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))

  const W = +size.w.toFixed(2)
  const H = +size.h.toFixed(2)
  // 对象号：1 目录、2 页面树、3 信息，之后每页三个（页、图、内容）
  const pageNo = (i) => 4 + i * 3
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>'])
  obj(2, [`<< /Type /Pages /Kids [${pages.map((_, i) => `${pageNo(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`])
  obj(3, [`<< /Title ${pdfString(meta.title ?? '')} /Producer (Open Agent Artifacts slides) >>`])
  pages.forEach((jpeg, i) => {
    const p = pageNo(i)
    const { w, h } = jpegSize(jpeg)
    const draw = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`
    obj(p, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${p + 1} 0 R >> >> /Contents ${p + 2} 0 R >>`])
    obj(p + 1, [
      `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      jpeg,
      '\nendstream',
    ])
    obj(p + 2, [`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`])
  })
  const count = 4 + pages.length * 3
  const xref = len
  let x = `xref\n0 ${count}\n0000000000 65535 f \n`
  for (let n = 1; n < count; n++) x += String(offsets[n]).padStart(10, '0') + ' 00000 n \n'
  put(x)
  put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(len)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

/** 页面大小（点）：16:9 是 13.333×7.5 英寸（和 PowerPoint 的宽屏一样），4:3 是 10×7.5 英寸 */
export const pdfPageSize = (aspect) => (aspect === '4:3' ? { w: 720, h: 540 } : { w: 960, h: 540 })
