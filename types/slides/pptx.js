// 导出 PPTX：自己写 OOXML（一套母版 / 版式 / 主题，每页一个 slideN.xml，备注页，图片放 ppt/media），用 kit.zip 打包。
// 输入是“场景”：export.js 量好每页上每个文字区、图片、表格、装饰的位置、字号、颜色（画布像素），这里只负责写 XML。
// 文字都写成文本框（不是图片），在 PowerPoint / Keynote 里能改。纯函数，单元测试见 packages/type-kit/test/slides-export.test.js。
import { xml, zip } from './kit.js'
import { parseBlocks, parseInline } from './md.js'

const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const NS = `xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"`
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

/** 画布 → EMU 的比例、字号（像素 → 百分之一磅） */
export function units(aspect, canvasW = 1600) {
  const slideW = aspect === '4:3' ? 9144000 : 12192000
  const slideH = 6858000
  const emu = slideW / canvasW
  const ptPerPx = slideW / 12700 / canvasW
  return {
    slideW,
    slideH,
    E: (px) => Math.round(px * emu),
    sz: (px) => Math.max(100, Math.round(px * ptPerPx * 100)),
    pt100: (px) => Math.max(0, Math.round(px * ptPerPx * 100)),
  }
}

const hex = (c) => String(c || '#000000').replace('#', '').toUpperCase()
const fill = (c) => (c ? `<a:solidFill><a:srgbClr val="${hex(c)}"/></a:solidFill>` : '<a:noFill/>')

/** 主题字体（系统里常见的；没有的话 PowerPoint / Keynote 自己换） */
export const FONT_FACES = {
  sans: { latin: 'Helvetica Neue', ea: 'PingFang SC' },
  serif: { latin: 'Georgia', ea: 'Songti SC' },
  mono: { latin: 'Menlo', ea: 'PingFang SC' },
}
const MONO = 'Menlo'

/**
 * Markdown → 段落（给文本框用）。
 * @returns {{ level: number, bullet: null | 'dot' | 'num', start: number, runs: { text: string, b?: boolean, i?: boolean, code?: boolean, href?: string, br?: boolean }[] }[]}
 */
export function mdParagraphs(src, block) {
  const out = []
  const runsOf = (inline) => {
    const runs = []
    const walk = (nodes, f) => {
      for (const n of nodes) {
        if (n.t === 'text') {
          n.v.split('\n').forEach((part, i) => {
            if (i) runs.push({ br: true, text: '' })
            if (part) runs.push({ text: part, ...f })
          })
        } else if (n.t === 'code') runs.push({ text: n.v, ...f, code: true })
        else if (n.t === 'a') walk(n.c, { ...f, href: n.href })
        else walk(n.c, { ...f, [n.t]: true })
      }
    }
    walk(inline, {})
    return runs
  }
  if (!block) return [{ level: 0, bullet: null, start: 1, runs: runsOf(parseInline(String(src ?? ''))) }]
  const list = (l, level) => {
    l.items.forEach((it, i) => {
      out.push({ level, bullet: l.ordered ? 'num' : 'dot', start: l.start + i, runs: runsOf(it.inline) })
      if (it.children) list(it.children, level + 1)
    })
  }
  for (const b of parseBlocks(src)) {
    if (b.type === 'p') out.push({ level: 0, bullet: null, start: 1, runs: runsOf(b.inline) })
    else list(b, 0)
  }
  return out
}

/** 一页的 XML 写手：给形状编号、记关系（图片、链接） */
class SlideWriter {
  constructor(u, fonts, lang) {
    this.u = u
    this.fonts = fonts
    this.lang = lang
    this.id = 1
    this.rels = [] // { id, type, target, external }
    this.parts = []
  }
  rel(type, target, external) {
    const found = this.rels.find((r) => r.type === type && r.target === target)
    if (found) return found.id
    const id = `rId${this.rels.length + 1}`
    this.rels.push({ id, type, target, external })
    return id
  }
  nextId() {
    return ++this.id
  }
  xfrm(x, y, w, h, attrs = '') {
    const { E } = this.u
    return `<a:xfrm${attrs}><a:off x="${E(x)}" y="${E(y)}"/><a:ext cx="${Math.max(0, E(w))}" cy="${Math.max(0, E(h))}"/></a:xfrm>`
  }

  /** 一段一段的文字 → <a:p>… */
  paragraphs(t) {
    const { E, sz } = this.u
    const paras = mdParagraphs(t.md, t.block)
    const lnSpc = Math.round(((t.lineHeight || 1.3) / 1.2) * 100000)
    const algn = t.align === 'center' ? 'ctr' : t.align === 'right' ? 'r' : 'l'
    const out = []
    paras.forEach((p, pi) => {
      const px = p.level > 0 ? t.px * 0.84 : t.px
      const color = p.level > 0 && t.muted ? t.muted : t.color
      const after = pi < paras.length - 1 ? this.u.pt100(px * (p.bullet ? 0.38 : 0.55)) : 0
      let ppr = `<a:pPr algn="${algn}"`
      if (p.bullet) {
        const indent = px * 1.15
        const marL = (p.level + 1) * indent
        ppr += ` marL="${E(marL)}" indent="${-E(indent)}" lvl="${Math.min(p.level, 8)}">`
      } else ppr += ' marL="0" indent="0">'
      ppr += `<a:lnSpc><a:spcPct val="${lnSpc}"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="${after}"/></a:spcAft>`
      if (p.bullet === 'dot')
        ppr += `<a:buClr><a:srgbClr val="${hex(p.level > 0 ? t.muted || t.accent : t.accent)}"/></a:buClr><a:buSzPct val="${p.level > 0 ? 80000 : 90000}"/><a:buFont typeface="Arial"/><a:buChar char="${p.level > 0 ? '◦' : '•'}"/>`
      else if (p.bullet === 'num')
        ppr += `<a:buClr><a:srgbClr val="${hex(t.accent)}"/></a:buClr><a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"${p.start !== 1 ? ` startAt="${p.start}"` : ''}/>`
      else ppr += '<a:buNone/>'
      ppr += '</a:pPr>'
      const runs = []
      if (pi === 0 && t.prefix) runs.push(this.run({ text: t.prefix }, t, px, color))
      for (const r of p.runs) runs.push(r.br ? '<a:br/>' : this.run(r, t, px, color))
      out.push(`<a:p>${ppr}${runs.join('')}<a:endParaRPr lang="${this.lang}" sz="${sz(px)}"/></a:p>`)
    })
    if (!out.length) out.push(`<a:p><a:endParaRPr lang="${this.lang}" sz="${sz(t.px)}"/></a:p>`)
    return out.join('')
  }

  run(r, t, px, color) {
    const { sz } = this.u
    let attrs = ` lang="${this.lang}" sz="${sz(r.code ? px * 0.86 : px)}"`
    if (t.bold || r.b) attrs += ' b="1"'
    if (t.italic || r.i) attrs += ' i="1"'
    if (r.href) attrs += ' u="sng"'
    const c = r.href ? t.accent : color
    const face = r.code ? { latin: MONO, ea: this.fonts.ea } : t.font === 'quote' ? { latin: 'Georgia', ea: this.fonts.ea } : this.fonts
    let inner = `${fill(c)}<a:latin typeface="${xml(face.latin)}"/><a:ea typeface="${xml(face.ea)}"/><a:cs typeface="${xml(face.latin)}"/>`
    if (r.href) inner += `<a:hlinkClick r:id="${this.rel(`${REL}/hyperlink`, r.href, true)}"/>`
    return `<a:r><a:rPr${attrs}>${inner}</a:rPr><a:t>${xml(r.text)}</a:t></a:r>`
  }

  text(t) {
    const { E } = this.u
    const id = this.nextId()
    const anchor = t.valign === 'middle' ? 'ctr' : t.valign === 'bottom' ? 'b' : 't'
    const [pt, pr, pb, pl] = t.pad ?? [0, 0, 0, 0]
    const geom = t.shape === 'ellipse' ? 'ellipse' : t.shape === 'round' ? 'roundRect' : 'rect'
    const av = t.shape === 'round' ? `<a:gd name="adj" fmla="val ${Math.round(Math.min(50000, (28 / Math.max(1, Math.min(t.w, t.h))) * 100000))}"/>` : ''
    this.parts.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xml(t.name || 'Text ' + id)}"/><p:cNvSpPr${t.fill ? '' : ' txBox="1"'}/><p:nvPr/></p:nvSpPr>` +
        `<p:spPr>${this.xfrm(t.x, t.y, t.w, t.h)}<a:prstGeom prst="${geom}"><a:avLst>${av}</a:avLst></a:prstGeom>${fill(t.fill)}<a:ln><a:noFill/></a:ln></p:spPr>` +
        `<p:txBody><a:bodyPr wrap="square" lIns="${E(pl)}" tIns="${E(pt)}" rIns="${E(pr)}" bIns="${E(pb)}" anchor="${anchor}" rtlCol="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>` +
        this.paragraphs(t) +
        '</p:txBody></p:sp>',
    )
  }

  rect(r) {
    const id = this.nextId()
    const geom = r.shape === 'ellipse' ? 'ellipse' : r.radius ? 'roundRect' : 'rect'
    const av = r.radius ? `<a:gd name="adj" fmla="val ${Math.round(Math.min(50000, (r.radius / Math.max(1, Math.min(r.w, r.h))) * 100000))}"/>` : ''
    this.parts.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xml(r.name || 'Shape ' + id)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
        `<p:spPr>${this.xfrm(r.x, r.y, r.w, r.h)}<a:prstGeom prst="${geom}"><a:avLst>${av}</a:avLst></a:prstGeom>${fill(r.fill)}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`,
    )
  }

  line(l) {
    const { E } = this.u
    const id = this.nextId()
    const x = Math.min(l.x1, l.x2)
    const y = Math.min(l.y1, l.y2)
    const flip = (l.x2 < l.x1 ? ' flipH="1"' : '') + (l.y2 < l.y1 ? ' flipV="1"' : '')
    this.parts.push(
      `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="Line ${id}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>` +
        `<p:spPr>${this.xfrm(x, y, Math.abs(l.x2 - l.x1), Math.abs(l.y2 - l.y1), flip)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>` +
        `<a:ln w="${E(l.width || 4)}" cap="rnd">${fill(l.color)}</a:ln></p:spPr></p:cxnSp>`,
    )
  }

  image(im, target) {
    const id = this.nextId()
    const rid = this.rel(`${REL}/image`, target)
    let { x, y, w, h } = im
    let crop = ''
    const nw = im.natural?.w || w
    const nh = im.natural?.h || h
    if (im.fit === 'contain') {
      const s = Math.min(w / nw, h / nh)
      const cw = nw * s
      const ch = nh * s
      x += (w - cw) / 2
      y += (h - ch) / 2
      w = cw
      h = ch
    } else {
      // cover：裁掉多出来的（srcRect 是千分之一个百分点）
      const boxR = w / h
      const imgR = nw / nh
      if (imgR > boxR) {
        const keep = boxR / imgR
        const side = Math.round(((1 - keep) / 2) * 100000)
        crop = `<a:srcRect l="${side}" r="${side}"/>`
      } else if (imgR < boxR) {
        const keep = imgR / boxR
        const side = Math.round(((1 - keep) / 2) * 100000)
        crop = `<a:srcRect t="${side}" b="${side}"/>`
      }
    }
    this.parts.push(
      `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Picture ${id}" descr="${xml(im.alt ?? '')}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
        `<p:blipFill><a:blip r:embed="${rid}"/>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
        `<p:spPr>${this.xfrm(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
    )
  }

  table(tb) {
    const { E } = this.u
    const id = this.nextId()
    const cols = Math.max(1, ...tb.rows.map((r) => r.length))
    const colW = tb.colW?.length === cols ? tb.colW : new Array(cols).fill(tb.w / cols)
    const rowH = tb.rows.map((_, i) => tb.rowH?.[i] ?? tb.px * 2)
    // 单元格的一条边：有宽度和颜色就画，否则不画
    const edge = (name, w, c) => (w && c ? `<a:${name} w="${E(w)}">${fill(c)}</a:${name}>` : `<a:${name} w="0"><a:noFill/></a:${name}>`)
    const trs = tb.rows
      .map((r, ri) => {
        const head = ri === 0
        const tcs = []
        for (let ci = 0; ci < cols; ci++) {
          const cellText = {
            md: r[ci] ?? '',
            block: false,
            px: tb.px,
            color: tb.fg,
            accent: tb.accent,
            bold: head,
            align: tb.numeric?.[ci] ? 'right' : 'left',
            lineHeight: 1.35,
          }
          const last = ri === tb.rows.length - 1
          const bottom = head ? edge('lnB', tb.headBorder, tb.fg) : last ? edge('lnB', 0) : edge('lnB', tb.border, tb.line)
          const padR = ci === cols - 1 ? 0 : tb.px * 0.9
          tcs.push(
            `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${this.paragraphs(cellText)}</a:txBody>` +
              `<a:tcPr marL="0" marR="${E(padR)}" marT="${E(tb.px * 0.5)}" marB="${E(tb.px * 0.5)}" anchor="${head ? 'b' : 't'}">` +
              edge('lnL', 0) +
              edge('lnR', 0) +
              edge('lnT', 0) +
              bottom +
              '<a:noFill/></a:tcPr></a:tc>',
          )
        }
        return `<a:tr h="${E(rowH[ri])}">${tcs.join('')}</a:tr>`
      })
      .join('')
    const h = rowH.reduce((a, b) => a + b, 0)
    this.parts.push(
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>` +
        `<p:xfrm><a:off x="${E(tb.x)}" y="${E(tb.y)}"/><a:ext cx="${E(tb.w)}" cy="${E(h)}"/></p:xfrm>` +
        `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="0"/>` +
        `<a:tblGrid>${colW.map((w) => `<a:gridCol w="${E(w)}"/>`).join('')}</a:tblGrid>${trs}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
    )
  }
}

const spTreeHead =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'

const relsXml = (rels) =>
  HEAD +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${xml(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('') +
  '</Relationships>'

function themeXml(name, fonts, colors) {
  const c = (n, v) => `<a:${n}><a:srgbClr val="${hex(v)}"/></a:${n}>`
  const font = (f) => `<a:latin typeface="${xml(f.latin)}"/><a:ea typeface="${xml(f.ea)}"/><a:cs typeface=""/>`
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  return (
    HEAD +
    `<a:theme xmlns:a="${NS_A}" name="${xml(name)}"><a:themeElements>` +
    `<a:clrScheme name="${xml(name)}"><a:dk1><a:srgbClr val="${hex(colors.fg)}"/></a:dk1><a:lt1><a:srgbClr val="${hex(colors.bg)}"/></a:lt1>` +
    c('dk2', colors.fg) +
    c('lt2', colors.surface) +
    c('accent1', colors.accent) +
    c('accent2', colors.muted) +
    c('accent3', colors.line) +
    c('accent4', colors.accent) +
    c('accent5', colors.muted) +
    c('accent6', colors.fg) +
    c('hlink', colors.accent) +
    c('folHlink', colors.muted) +
    '</a:clrScheme>' +
    `<a:fontScheme name="${xml(name)}"><a:majorFont>${font(fonts)}</a:majorFont><a:minorFont>${font(fonts)}</a:minorFont></a:fontScheme>` +
    '<a:fmtScheme name="Office"><a:fillStyleLst>' +
    solid +
    solid +
    solid +
    '</a:fillStyleLst><a:lnStyleLst>' +
    `<a:ln w="9525">${solid}</a:ln><a:ln w="12700">${solid}</a:ln><a:ln w="19050">${solid}</a:ln>` +
    '</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
    '<a:bgFillStyleLst>' +
    solid +
    solid +
    solid +
    '</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>'
  )
}

const clrMap =
  'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"'

/**
 * 场景 → PPTX 文件的字节。
 * scene: { title, author?, aspect, canvas: { w, h }, font: 'sans'|'serif'|'mono', lang?, colors (第一页的配色，写进主题),
 *          slides: [{ bg, notes, items: [...] }], media: Map<key, { bytes: Uint8Array, ext: 'png'|'jpeg'|'gif' }> }
 * item：{ type: 'text', x, y, w, h, md, block, px, color, accent, muted, bold?, italic?, align?, valign?, lineHeight?, fill?, shape?, pad?, prefix?, font?, name? }
 *       { type: 'rect', x, y, w, h, fill, radius?, shape? } · { type: 'line', x1, y1, x2, y2, color, width }
 *       { type: 'image', x, y, w, h, media, fit, natural: { w, h }, alt }
 *       { type: 'table', x, y, w, colW, rowH, rows, px, fg, line, accent, border, headBorder, numeric }
 * @returns {Uint8Array}
 */
export function buildPptx(scene) {
  const u = units(scene.aspect, scene.canvas?.w ?? 1600)
  const fonts = FONT_FACES[scene.font] ?? FONT_FACES.sans
  const lang = scene.lang === 'en' ? 'en-US' : 'zh-CN'
  const files = []
  const media = scene.media ?? new Map()
  const mediaName = new Map()
  let mi = 0
  for (const [key, m] of media) mediaName.set(key, `image${++mi}.${m.ext === 'jpeg' ? 'jpeg' : m.ext}`)

  const n = scene.slides.length
  const colors = scene.colors ?? { fg: '#1d1d1f', bg: '#ffffff', surface: '#f4f4f6', accent: '#2563eb', muted: '#6e6e73', line: '#e3e3e8' }

  // [Content_Types].xml
  const over = (part, type) => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}"/>`
  let ct =
    HEAD +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/>' +
    over('/ppt/presentation.xml', 'presentationml.presentation.main+xml') +
    over('/ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster+xml') +
    over('/ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout+xml') +
    over('/ppt/notesMasters/notesMaster1.xml', 'presentationml.notesMaster+xml') +
    over('/ppt/theme/theme1.xml', 'theme+xml') +
    over('/ppt/theme/theme2.xml', 'theme+xml') +
    over('/ppt/presProps.xml', 'presentationml.presProps+xml') +
    over('/ppt/viewProps.xml', 'presentationml.viewProps+xml') +
    over('/ppt/tableStyles.xml', 'presentationml.tableStyles+xml') +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    over('/docProps/app.xml', 'extended-properties+xml')
  for (let i = 1; i <= n; i++)
    ct += over(`/ppt/slides/slide${i}.xml`, 'presentationml.slide+xml') + over(`/ppt/notesSlides/notesSlide${i}.xml`, 'presentationml.notesSlide+xml')
  ct += '</Types>'
  files.push({ name: '[Content_Types].xml', data: ct })

  files.push({
    name: '_rels/.rels',
    data: relsXml([
      { id: 'rId1', type: `${REL}/officeDocument`, target: 'ppt/presentation.xml' },
      { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' },
      { id: 'rId3', type: `${REL}/extended-properties`, target: 'docProps/app.xml' },
    ]),
  })
  const now = new Date(scene.date ?? Date.now()).toISOString().replace(/\.\d+Z$/, 'Z')
  files.push({
    name: 'docProps/core.xml',
    data:
      HEAD +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${xml(scene.title ?? '')}</dc:title><dc:creator>${xml(scene.author ?? '')}</dc:creator>` +
      `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`,
  })
  files.push({
    name: 'docProps/app.xml',
    data:
      HEAD +
      '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
      `<Application>Open Agent Artifacts</Application><PresentationFormat>${scene.aspect === '4:3' ? 'On-screen Show (4:3)' : 'Widescreen'}</PresentationFormat><Slides>${n}</Slides><Notes>${n}</Notes></Properties>`,
  })

  // presentation.xml
  const presRels = [
    { id: 'rId1', type: `${REL}/slideMaster`, target: 'slideMasters/slideMaster1.xml' },
    { id: 'rId2', type: `${REL}/notesMaster`, target: 'notesMasters/notesMaster1.xml' },
    { id: 'rId3', type: `${REL}/presProps`, target: 'presProps.xml' },
    { id: 'rId4', type: `${REL}/viewProps`, target: 'viewProps.xml' },
    { id: 'rId5', type: `${REL}/theme`, target: 'theme/theme1.xml' },
    { id: 'rId6', type: `${REL}/tableStyles`, target: 'tableStyles.xml' },
  ]
  for (let i = 1; i <= n; i++) presRels.push({ id: `rId${100 + i}`, type: `${REL}/slide`, target: `slides/slide${i}.xml` })
  files.push({
    name: 'ppt/presentation.xml',
    data:
      HEAD +
      `<p:presentation ${NS} saveSubsetFonts="1">` +
      '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
      '<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>' +
      (n ? `<p:sldIdLst>${scene.slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${101 + i}"/>`).join('')}</p:sldIdLst>` : '') +
      `<p:sldSz cx="${u.slideW}" cy="${u.slideH}"${scene.aspect === '4:3' ? ' type="screen4x3"' : ''}/><p:notesSz cx="6858000" cy="9144000"/>` +
      '<p:defaultTextStyle><a:defPPr><a:defRPr lang="zh-CN"/></a:defPPr></p:defaultTextStyle></p:presentation>',
  })
  files.push({ name: 'ppt/_rels/presentation.xml.rels', data: relsXml(presRels) })
  files.push({ name: 'ppt/presProps.xml', data: HEAD + `<p:presentationPr ${NS}/>` })
  files.push({
    name: 'ppt/viewProps.xml',
    data: HEAD + `<p:viewPr ${NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`,
  })
  files.push({ name: 'ppt/tableStyles.xml', data: HEAD + `<a:tblStyleLst xmlns:a="${NS_A}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>` })
  files.push({ name: 'ppt/theme/theme1.xml', data: themeXml(scene.title || 'Slides', fonts, colors) })
  files.push({ name: 'ppt/theme/theme2.xml', data: themeXml('Notes', fonts, colors) })

  // 母版、版式（一套空白的；每页的东西都直接放在页上）
  files.push({
    name: 'ppt/slideMasters/slideMaster1.xml',
    data:
      HEAD +
      `<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${spTreeHead}</p:spTree></p:cSld>` +
      `<p:clrMap ${clrMap}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>` +
      '<p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2400"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>',
  })
  files.push({
    name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    data: relsXml([
      { id: 'rId1', type: `${REL}/slideLayout`, target: '../slideLayouts/slideLayout1.xml' },
      { id: 'rId2', type: `${REL}/theme`, target: '../theme/theme1.xml' },
    ]),
  })
  files.push({
    name: 'ppt/slideLayouts/slideLayout1.xml',
    data: HEAD + `<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${spTreeHead}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  })
  files.push({
    name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    data: relsXml([{ id: 'rId1', type: `${REL}/slideMaster`, target: '../slideMasters/slideMaster1.xml' }]),
  })
  // 备注母版：缩略图在上、备注在下
  const ph = (id, name, type, idx, x, y, w, h) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"${idx ? ` idx="${idx}"` : ''}/></p:nvPr></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
    (type === 'body' ? '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="zh-CN"/></a:p></p:txBody>' : '') +
    '</p:sp>'
  const imgH = Math.round((5943600 * u.slideH) / u.slideW)
  files.push({
    name: 'ppt/notesMasters/notesMaster1.xml',
    data:
      HEAD +
      `<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${spTreeHead}` +
      ph(2, 'Slide Image Placeholder 1', 'sldImg', 2, 457200, 685800, 5943600, imgH) +
      ph(3, 'Notes Placeholder 2', 'body', 3, 685800, 685800 + imgH + 457200, 5486400, 9144000 - 685800 - imgH - 457200 - 685800) +
      `</p:spTree></p:cSld><p:clrMap ${clrMap}/><p:notesStyle><a:lvl1pPr><a:defRPr sz="1200"/></a:lvl1pPr></p:notesStyle></p:notesMaster>`,
  })
  files.push({ name: 'ppt/notesMasters/_rels/notesMaster1.xml.rels', data: relsXml([{ id: 'rId1', type: `${REL}/theme`, target: '../theme/theme2.xml' }]) })

  // 每一页
  scene.slides.forEach((s, i) => {
    const w = new SlideWriter(u, fonts, lang)
    w.rel(`${REL}/slideLayout`, '../slideLayouts/slideLayout1.xml')
    w.rel(`${REL}/notesSlide`, `../notesSlides/notesSlide${i + 1}.xml`)
    for (const it of s.items) {
      if (it.type === 'text') w.text(it)
      else if (it.type === 'rect') w.rect(it)
      else if (it.type === 'line') w.line(it)
      else if (it.type === 'table') w.table(it)
      else if (it.type === 'image' && mediaName.has(it.media)) w.image(it, `../media/${mediaName.get(it.media)}`)
    }
    files.push({
      name: `ppt/slides/slide${i + 1}.xml`,
      data:
        HEAD +
        `<p:sld ${NS}><p:cSld><p:bg><p:bgPr>${fill(s.bg)}<a:effectLst/></p:bgPr></p:bg><p:spTree>${spTreeHead}${w.parts.join('')}</p:spTree></p:cSld>` +
        '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>',
    })
    files.push({ name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: relsXml(w.rels) })
    // 备注
    const notes = String(s.notes ?? '')
      .split(/\r?\n/)
      .map((line) => `<a:p><a:r><a:rPr lang="${lang}" dirty="0"/><a:t>${xml(line)}</a:t></a:r></a:p>`)
      .join('')
    files.push({
      name: `ppt/notesSlides/notesSlide${i + 1}.xml`,
      data:
        HEAD +
        `<p:notes ${NS}><p:cSld><p:spTree>${spTreeHead}` +
        '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>' +
        `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${notes || '<a:p><a:endParaRPr lang="zh-CN"/></a:p>'}</p:txBody></p:sp>` +
        '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>',
    })
    files.push({
      name: `ppt/notesSlides/_rels/notesSlide${i + 1}.xml.rels`,
      data: relsXml([
        { id: 'rId1', type: `${REL}/notesMaster`, target: '../notesMasters/notesMaster1.xml' },
        { id: 'rId2', type: `${REL}/slide`, target: `../slides/slide${i + 1}.xml` },
      ]),
    })
  })
  for (const [key, m] of media) files.push({ name: `ppt/media/${mediaName.get(key)}`, data: m.bytes })
  return zip(files)
}
