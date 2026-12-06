// 幻灯片导出的纯逻辑：PDF 拼装（types/slides/pdf.js）、PPTX 的 OOXML（types/slides/pptx.js）
import { describe, expect, it } from 'vitest'
import { buildPdf, jpegSize, pdfPageSize, pdfString } from '../../../types/slides/pdf.js'
import { buildPptx, mdParagraphs, units } from '../../../types/slides/pptx.js'

const dec = new TextDecoder()
const latin1 = (b) => Array.from(b, (c) => String.fromCharCode(c)).join('')

/** 只认“存储”（不压缩）的 zip：kit.zip 写出来的就是这种 */
function unzip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = bytes.length - 22
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('no end of central directory')
  const count = v.getUint16(end + 10, true)
  let p = v.getUint32(end + 16, true)
  const files = new Map()
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('bad central header')
    const method = v.getUint16(p + 10, true)
    const size = v.getUint32(p + 20, true)
    const nameLen = v.getUint16(p + 28, true)
    const extra = v.getUint16(p + 30, true)
    const comment = v.getUint16(p + 32, true)
    const off = v.getUint32(p + 42, true)
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen))
    expect(method, name).toBe(0)
    expect(v.getUint32(off, true)).toBe(0x04034b50)
    const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true)
    files.set(name, bytes.subarray(start, start + size))
    p += 46 + nameLen + extra + comment
  }
  return files
}

const parseXml = (name, bytes) => {
  const doc = new DOMParser().parseFromString(dec.decode(bytes), 'application/xml')
  expect(doc.getElementsByTagName('parsererror').length, `${name} 不是合格的 XML`).toBe(0)
  return doc
}

/** 一张假的 JPEG：只有 SOI、APP0、SOF0、EOI，够 jpegSize 读宽高 */
function fakeJpeg(w, h) {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xd9,
  ])
}

describe('pdf', () => {
  it('pdfString：ASCII 转义括号，别的写成 UTF-16BE', () => {
    expect(pdfString('a(b)\\c')).toBe('(a\\(b\\)\\\\c)')
    expect(pdfString('评审')).toBe('<FEFF8BC45BA1>')
    expect(pdfString(undefined)).toBe('()')
  })

  it('jpegSize 读 SOF 里的宽高', () => {
    expect(jpegSize(fakeJpeg(2400, 1350))).toEqual({ w: 2400, h: 1350 })
    expect(() => jpegSize(new Uint8Array([1, 2, 3]))).toThrow()
    expect(() => jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xd9, 0, 0, 0, 0, 0, 0, 0]))).toThrow()
  })

  it('页面大小：16:9 和 PowerPoint 宽屏一样，4:3 是 10×7.5 英寸', () => {
    expect(pdfPageSize('16:9')).toEqual({ w: 960, h: 540 })
    expect(pdfPageSize('4:3')).toEqual({ w: 720, h: 540 })
  })

  it('每页一张图；xref 的偏移都指得准', () => {
    const pages = [fakeJpeg(2400, 1350), fakeJpeg(2400, 1350), fakeJpeg(2400, 1350)]
    const pdf = buildPdf(pages, { w: 960, h: 540 }, { title: '订单服务迁移评审' })
    const s = latin1(pdf)
    expect(s.startsWith('%PDF-1.4\n%')).toBe(true)
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(s.match(/\/Type \/Page\b/g)).toHaveLength(3)
    expect(s).toContain('/Count 3')
    expect(s.match(/\/MediaBox \[0 0 960 540\]/g)).toHaveLength(3)
    expect(s.match(/\/Filter \/DCTDecode/g)).toHaveLength(3)
    expect(s).toContain('/Width 2400 /Height 1350')
    expect(s).toContain(pdfString('订单服务迁移评审'))
    // startxref → xref 表；表里每个偏移处是 “n 0 obj”
    const startxref = +/startxref\n(\d+)/.exec(s)[1]
    expect(s.slice(startxref, startxref + 4)).toBe('xref')
    const table = s.slice(startxref).split('\n')
    const count = +table[1].split(' ')[1]
    expect(count).toBe(4 + 3 * 3)
    for (let n = 1; n < count; n++) {
      const off = +table[2 + n].slice(0, 10)
      expect(s.slice(off, off + `${n} 0 obj`.length)).toBe(`${n} 0 obj`)
    }
    // 流的长度对得上
    for (const m of s.matchAll(/\/Length (\d+) >>\nstream\n/g)) {
      const start = m.index + m[0].length
      expect(s.slice(start + +m[1], start + +m[1] + '\nendstream'.length)).toBe('\nendstream')
    }
  })

  it('0 页也是合格的文件', () => {
    const s = latin1(buildPdf([], { w: 720, h: 540 }))
    expect(s).toContain('/Count 0')
    expect(s).toContain('%%EOF')
  })
})

describe('pptx：mdParagraphs', () => {
  it('单行的字段：一段，行内标记变成 run', () => {
    expect(mdParagraphs('订单 **P99**\n下降', false)).toEqual([
      { level: 0, bullet: null, start: 1, runs: [{ text: '订单 ' }, { text: 'P99', b: true }, { br: true, text: '' }, { text: '下降' }] },
    ])
  })

  it('列表：层级、符号、起始号', () => {
    const p = mdParagraphs('引子\n\n- a\n  - b\n3. c', true)
    expect(p.map((x) => [x.level, x.bullet, x.start])).toEqual([
      [0, null, 1],
      [0, 'dot', 1],
      [1, 'dot', 1],
      [0, 'num', 3],
    ])
  })

  it('链接、代码、斜体', () => {
    const p = mdParagraphs('[文档](https://x.y) `cmd` *斜*', false)
    expect(p[0].runs).toEqual([
      { text: '文档', href: 'https://x.y' },
      { text: ' ' },
      { text: 'cmd', code: true },
      { text: ' ' },
      { text: '斜', i: true },
    ])
  })
})

describe('pptx：units', () => {
  it('画布像素 → EMU、字号', () => {
    const u = units('16:9')
    expect(u.slideW).toBe(12192000)
    expect(u.slideH).toBe(6858000)
    expect(u.E(1600)).toBe(12192000)
    expect(u.E(900)).toBe(6858000)
    // 1600 像素宽 = 960 磅：40 像素的字 = 24 磅
    expect(u.sz(40)).toBe(2400)
    const v = units('4:3')
    expect(v.slideW).toBe(9144000)
    expect(v.E(1200)).toBe(6858000)
  })
})

describe('pptx：buildPptx', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
  const scene = (extra = {}) => ({
    title: '评审 <草稿> & 计划',
    author: 'Kada',
    aspect: '16:9',
    canvas: { w: 1600, h: 900 },
    font: 'sans',
    lang: 'zh',
    date: '2026-12-07T00:00:00Z',
    colors: { fg: '#162033', bg: '#ffffff', surface: '#f2f4f8', accent: '#2f6bff', muted: '#5a6478', line: '#e1e5ec' },
    media: new Map([['content/media/a.png', { bytes: png, ext: 'png' }]]),
    slides: [
      {
        bg: '#162033',
        notes: '开场 30 秒\n第二行',
        items: [
          { type: 'rect', x: 120, y: 300, w: 88, h: 10, fill: '#2f6bff', radius: 5 },
          { type: 'text', name: 'title', x: 120, y: 360, w: 1300, h: 120, md: '订单服务迁移', block: false, px: 100, color: '#ffffff', accent: '#2f6bff', bold: true },
        ],
      },
      {
        bg: '#ffffff',
        notes: '',
        items: [
          { type: 'text', name: 'body', x: 120, y: 250, w: 1360, h: 500, md: '- **能不能**灰度\n  - 压测做完了\n- 见 [文档](https://example.com/a?b=1&c=2)', block: true, px: 40, color: '#162033', accent: '#2f6bff', muted: '#5a6478', lineHeight: 1.42 },
          { type: 'image', x: 800, y: 0, w: 800, h: 900, media: 'content/media/a.png', fit: 'cover', natural: { w: 880, h: 1100 }, alt: '延迟曲线' },
          { type: 'image', x: 0, y: 0, w: 10, h: 10, media: 'content/media/missing.png', fit: 'cover' },
          { type: 'line', x1: 160, y1: 470, x2: 1440, y2: 470, color: '#e1e5ec', width: 4 },
          {
            type: 'table',
            x: 120,
            y: 250,
            w: 1360,
            colW: [400, 300, 660],
            rowH: [60, 60],
            rows: [['阶段', '流量', '条件'], ['一', '5%', '错误率 > 0.1%']],
            px: 30,
            fg: '#162033',
            line: '#e1e5ec',
            accent: '#2f6bff',
            border: 2,
            headBorder: 4,
            numeric: [false, true, false],
          },
          { type: 'text', x: 400, y: 400, w: 280, h: 140, md: '**12-22**\n灰度 5%', block: true, px: 30, color: '#ffffff', accent: '#2f6bff', fill: '#2f6bff', shape: 'round', align: 'center', valign: 'middle', pad: [15, 21, 15, 21] },
        ],
      },
    ],
    ...extra,
  })

  it('包里有该有的部件，每个 XML 都合格，关系都指得到', () => {
    const files = unzip(buildPptx(scene()))
    for (const name of [
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/core.xml',
      'docProps/app.xml',
      'ppt/presentation.xml',
      'ppt/_rels/presentation.xml.rels',
      'ppt/slideMasters/slideMaster1.xml',
      'ppt/slideLayouts/slideLayout1.xml',
      'ppt/notesMasters/notesMaster1.xml',
      'ppt/theme/theme1.xml',
      'ppt/theme/theme2.xml',
      'ppt/slides/slide1.xml',
      'ppt/slides/slide2.xml',
      'ppt/notesSlides/notesSlide1.xml',
      'ppt/media/image1.png',
    ])
      expect(files.has(name), name).toBe(true)
    expect(files.get('ppt/media/image1.png')).toEqual(png)

    const docs = new Map()
    for (const [name, bytes] of files) if (/\.(xml|rels)$/.test(name)) docs.set(name, parseXml(name, bytes))

    // 每个关系文件里的内部目标都在包里
    for (const [name, doc] of docs) {
      if (!name.endsWith('.rels')) continue
      const dir = name.replace(/_rels\/[^/]*\.rels$/, '')
      for (const r of doc.getElementsByTagName('Relationship')) {
        if (r.getAttribute('TargetMode') === 'External') continue
        const parts = (dir + r.getAttribute('Target')).split('/')
        const out = []
        for (const p of parts) p === '..' ? out.pop() : p && out.push(p)
        expect(files.has(out.join('/')), `${name} → ${r.getAttribute('Target')}`).toBe(true)
      }
    }
    // [Content_Types] 里登记的部件都在
    for (const o of docs.get('[Content_Types].xml').getElementsByTagName('Override')) expect(files.has(o.getAttribute('PartName').slice(1)), o.getAttribute('PartName')).toBe(true)
  })

  it('页数、页面大小、标题', () => {
    const files = unzip(buildPptx(scene()))
    const pres = parseXml('p', files.get('ppt/presentation.xml'))
    expect(pres.getElementsByTagName('p:sldId')).toHaveLength(2)
    const sz = pres.getElementsByTagName('p:sldSz')[0]
    expect(sz.getAttribute('cx')).toBe('12192000')
    expect(sz.getAttribute('cy')).toBe('6858000')
    expect(dec.decode(files.get('docProps/core.xml'))).toContain('<dc:title>评审 &lt;草稿&gt; &amp; 计划</dc:title>')
  })

  it('4:3', () => {
    const files = unzip(buildPptx(scene({ aspect: '4:3', canvas: { w: 1600, h: 1200 } })))
    const sz = parseXml('p', files.get('ppt/presentation.xml')).getElementsByTagName('p:sldSz')[0]
    expect(sz.getAttribute('cx')).toBe('9144000')
    expect(sz.getAttribute('type')).toBe('screen4x3')
  })

  it('文字是能改的文本框：列表符号、粗体、链接', () => {
    const files = unzip(buildPptx(scene()))
    const s1 = parseXml('s1', files.get('ppt/slides/slide1.xml'))
    expect(s1.getElementsByTagName('a:t')[0].textContent).toBe('订单服务迁移')
    expect(s1.getElementsByTagName('p:bg')).toHaveLength(1)
    expect(s1.getElementsByTagName('a:roundRect').length + [...s1.getElementsByTagName('a:prstGeom')].filter((g) => g.getAttribute('prst') === 'roundRect').length).toBeGreaterThan(0)

    const s2 = parseXml('s2', files.get('ppt/slides/slide2.xml'))
    const texts = [...s2.getElementsByTagName('a:t')].map((t) => t.textContent)
    expect(texts).toContain('能不能')
    expect(texts).toContain('压测做完了')
    expect(texts).toContain('文档')
    const bullets = [...s2.getElementsByTagName('a:buChar')].map((b) => b.getAttribute('char'))
    expect(bullets).toEqual(['•', '◦', '•'])
    const bold = [...s2.getElementsByTagName('a:rPr')].find((r) => r.parentNode.getElementsByTagName('a:t')[0]?.textContent === '能不能')
    expect(bold.getAttribute('b')).toBe('1')
    // 链接：外部关系，& 转义了
    const rels = parseXml('r', files.get('ppt/slides/_rels/slide2.xml.rels'))
    const link = [...rels.getElementsByTagName('Relationship')].find((r) => r.getAttribute('TargetMode') === 'External')
    expect(link.getAttribute('Target')).toBe('https://example.com/a?b=1&c=2')
    const click = s2.getElementsByTagName('a:hlinkClick')[0]
    expect(click.getAttribute('r:id')).toBe(link.getAttribute('Id'))
  })

  it('图片：cover 按比例裁，找不到的图跳过', () => {
    const files = unzip(buildPptx(scene()))
    const s2 = parseXml('s2', files.get('ppt/slides/slide2.xml'))
    const pics = s2.getElementsByTagName('p:pic')
    expect(pics).toHaveLength(1)
    expect(pics[0].getElementsByTagName('p:cNvPr')[0].getAttribute('descr')).toBe('延迟曲线')
    // 880×1100 的图放进 800×900 的框：比框瘦，裁掉上下各一点
    const crop = pics[0].getElementsByTagName('a:srcRect')[0]
    expect(crop.getAttribute('t')).toBe(crop.getAttribute('b'))
    const rels = parseXml('r', files.get('ppt/slides/_rels/slide2.xml.rels'))
    const img = [...rels.getElementsByTagName('Relationship')].filter((r) => r.getAttribute('Type').endsWith('/image'))
    expect(img.map((r) => r.getAttribute('Target'))).toEqual(['../media/image1.png'])
  })

  it('表格：每格是文字，数字列右对齐', () => {
    const files = unzip(buildPptx(scene()))
    const s2 = parseXml('s2', files.get('ppt/slides/slide2.xml'))
    const tbl = s2.getElementsByTagName('a:tbl')[0]
    expect(tbl.getElementsByTagName('a:gridCol')).toHaveLength(3)
    const rows = tbl.getElementsByTagName('a:tr')
    expect(rows).toHaveLength(2)
    const cells = rows[1].getElementsByTagName('a:tc')
    expect(cells[1].textContent).toBe('5%')
    expect(cells[1].getElementsByTagName('a:pPr')[0].getAttribute('algn')).toBe('r')
    expect(cells[2].textContent).toBe('错误率 > 0.1%')
  })

  it('备注页：每行一段；没有备注也有备注页', () => {
    const files = unzip(buildPptx(scene()))
    const n1 = parseXml('n1', files.get('ppt/notesSlides/notesSlide1.xml'))
    expect([...n1.getElementsByTagName('a:p')].map((p) => p.textContent).filter(Boolean)).toEqual(['开场 30 秒', '第二行'])
    expect(files.has('ppt/notesSlides/notesSlide2.xml')).toBe(true)
  })

  it('控制字符不会弄坏 XML', () => {
    const sc = scene()
    sc.slides[1].notes = 'a\u0007b'
    sc.slides[1].items[0].md = 'x\u0001y'
    const files = unzip(buildPptx(sc))
    parseXml('s2', files.get('ppt/slides/slide2.xml'))
    parseXml('n2', files.get('ppt/notesSlides/notesSlide2.xml'))
  })

  it('0 页也能打开', () => {
    const files = unzip(buildPptx(scene({ slides: [] })))
    const pres = parseXml('p', files.get('ppt/presentation.xml'))
    expect(pres.getElementsByTagName('p:sldId')).toHaveLength(0)
  })
})
