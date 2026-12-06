// 导出 XLSX：自己写 OOXML（workbook、每张表、sharedStrings、styles、docProps），用 kit.zip 打包（只存不压）。
// 值、公式（<f> 带算好的缓存值 <v>，打开时 Excel 会重算）、加粗斜体颜色底色对齐换行、数字格式、列宽行高、冻结、合并。

import { xml, zip } from './kit.js'
import { colIndex, colName, ERR, FErr, isErr, lex, parseAddr, parseDate, refText, XLFN } from './formula.js'
import { parseFmt } from './format.js'
import { DEFAULT_HEIGHT, DEFAULT_WIDTH, sortedKeys } from './workbook.js'

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

/** 像素 → Excel 的列宽（字符数，Calibri 11 的数字宽 7px，两边共 5px 留白） */
export const colWidthChars = (px) => Math.round(((Math.max(px, 5) - 5) / 7) * 100) / 100
/** 像素 → 磅 */
export const rowHeightPt = (px) => Math.round(px * 0.75 * 100) / 100

/** 公式写进文件：新函数加 _xlfn. 前缀（Excel 要这样才认） */
export function excelFormula(f) {
  return lex(f)
    .map((x) => {
      if (x.t === 'fn') return (XLFN.has(x.name) ? '_xlfn.' : '') + x.name
      if (x.t === 'ref') return refText(x)
      if (x.t === 'bool') return x.v ? 'TRUE' : 'FALSE'
      return x.s
    })
    .join('')
}

/** Intl 的日期各段 → Excel 的日期格式代码 */
function dateCode(locale, long) {
  try {
    const parts = new Intl.DateTimeFormat(locale, long ? { dateStyle: 'long', timeZone: 'UTC' } : { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC' }).formatToParts(new Date(Date.UTC(2026, 0, 5)))
    return parts
      .map((p) => {
        if (p.type === 'year') return 'yyyy'
        if (p.type === 'month') return /^\d+$/.test(p.value) ? (p.value.length === 2 ? 'mm' : 'm') : 'mmmm'
        if (p.type === 'day') return p.value.length === 2 ? 'dd' : 'd'
        if (p.type === 'literal') return p.value.trim() === '' && p.value.length ? ' ' : '"' + p.value.replace(/"/g, '') + '"'
        return ''
      })
      .join('')
  } catch {
    return 'yyyy-mm-dd'
  }
}

function currencyCode(code, digits, locale) {
  let sym = code
  let dec = 2
  try {
    const nf = new Intl.NumberFormat(locale, { style: 'currency', currency: code })
    sym = nf.formatToParts(1).find((p) => p.type === 'currency')?.value ?? code
    dec = nf.resolvedOptions().maximumFractionDigits
  } catch {
    /* 不认识的币种：用代码 */
  }
  if (digits !== null && digits !== undefined) dec = digits
  const lit = /^[A-Za-z]+$/.test(sym) ? sym + ' ' : sym
  return '"' + lit.replace(/"/g, '') + '"#,##0' + (dec ? '.' + '0'.repeat(dec) : '')
}

/** 我们的 fmt → Excel 的数字格式（内置编号或格式代码） */
export function numFmt(fmt, locale, isDate) {
  const f = parseFmt(fmt)
  switch (f.kind) {
    case 'number':
      return f.digits === 0 ? 3 : f.digits === 2 ? 4 : '#,##0.' + '0'.repeat(f.digits)
    case 'percent':
      return f.digits === 0 ? 9 : f.digits === 2 ? 10 : '0.' + '0'.repeat(f.digits) + '%'
    case 'currency':
      return currencyCode(f.currency, f.digits, locale)
    case 'date':
      return f.style === 'iso' ? 'yyyy-mm-dd' : dateCode(locale, f.style === 'long')
    case 'text':
      return 49
    default:
      return isDate ? 'yyyy-mm-dd' : 0
  }
}

const XL_ERRORS = new Set(['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A'])
const xlErr = (e) => (XL_ERRORS.has(e.code) ? e.code : e === ERR.CYCLE ? '#REF!' : '#NAME?')
const argb = (hex) => 'FF' + hex.slice(1).toUpperCase()

/**
 * 工作簿 → .xlsx 的字节。engine：算好的值（公式的缓存值）；locale：日期、币种格式按它。
 */
export function writeXlsx(wb, engine, { locale = 'en-US' } = {}) {
  // ---- 样式表 ----
  const fmts = new Map() // 代码 → id
  const fonts = ['<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>']
  const fontIdx = new Map([['', 0]])
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']
  const fillIdx = new Map()
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>']
  const xfIdx = new Map([['', 0]])
  const fmtId = (code) => {
    if (typeof code === 'number') return code
    let id = fmts.get(code)
    if (id === undefined) fmts.set(code, (id = 164 + fmts.size))
    return id
  }
  const styleOf = (s, isDate) => {
    s = s ?? {}
    const code = numFmt(s.fmt, locale, isDate)
    const fk = (s.bold ? 'b' : '') + (s.italic ? 'i' : '') + (s.color ?? '')
    const key = JSON.stringify([code, fk, s.bg ?? '', s.align ?? '', !!s.wrap])
    if (key === JSON.stringify([0, '', '', '', false])) return 0
    let x = xfIdx.get(key)
    if (x !== undefined) return x
    let font = fontIdx.get(fk)
    if (font === undefined) {
      fonts.push(`<font>${s.bold ? '<b/>' : ''}${s.italic ? '<i/>' : ''}<sz val="11"/>${s.color ? `<color rgb="${argb(s.color)}"/>` : ''}<name val="Calibri"/><family val="2"/></font>`)
      fontIdx.set(fk, (font = fonts.length - 1))
    }
    let fill = 0
    if (s.bg) {
      fill = fillIdx.get(s.bg)
      if (fill === undefined) {
        fills.push(`<fill><patternFill patternType="solid"><fgColor rgb="${argb(s.bg)}"/><bgColor indexed="64"/></patternFill></fill>`)
        fillIdx.set(s.bg, (fill = fills.length - 1))
      }
    }
    const nf = fmtId(code)
    const align = s.align || s.wrap ? `<alignment${s.align ? ` horizontal="${s.align}"` : ''}${s.wrap ? ' wrapText="1"' : ''} vertical="center"/>` : ''
    xfs.push(
      `<xf numFmtId="${nf}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0"${nf ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${fill ? ' applyFill="1"' : ''}${align ? ' applyAlignment="1">' + align + '</xf>' : '/>'}`,
    )
    xfIdx.set(key, (x = xfs.length - 1))
    return x
  }

  // ---- 共享字符串 ----
  const strings = []
  const strIdx = new Map()
  const sst = (s) => {
    let i = strIdx.get(s)
    if (i === undefined) {
      strIdx.set(s, (i = strings.length))
      strings.push(s)
    }
    return i
  }
  let sstCount = 0

  // ---- 每张表 ----
  const sheetXml = wb.sheets.map((sh, si) => {
    const keys = sortedKeys(sh.cells)
    const rows = new Map()
    let maxR = 0
    let maxC = 0
    for (const k of keys) {
      const p = parseAddr(k)
      const cell = sh.cells[k]
      const node = engine?.node(sh.id, p.r, p.c)
      maxR = Math.max(maxR, p.r)
      maxC = Math.max(maxC, p.c)
      let x = ''
      const isText = cell.s?.fmt === 'text'
      if (cell.f !== undefined) {
        const v = node ? node.value : null
        if (node && node.perr) {
          // 写错的公式 Excel 打不开：当文字写
          x = `<c r="${k}" s="${styleOf(cell.s, false)}" t="s"><v>${sst('=' + cell.f)}</v></c>`
          sstCount++
        } else {
          const s = styleOf(cell.s, !!node?.date)
          const f = `<f>${xml(excelFormula(cell.f))}</f>`
          if (v === null || v === undefined) x = `<c r="${k}" s="${s}">${f}</c>`
          else if (typeof v === 'number') x = `<c r="${k}" s="${s}">${f}<v>${v}</v></c>`
          else if (typeof v === 'boolean') x = `<c r="${k}" s="${s}" t="b">${f}<v>${v ? 1 : 0}</v></c>`
          else if (v instanceof FErr || isErr(v)) x = `<c r="${k}" s="${s}" t="e">${f}<v>${xlErr(v)}</v></c>`
          else x = `<c r="${k}" s="${s}" t="str">${f}<v>${xml(String(v))}</v></c>`
        }
      } else if (cell.v !== undefined) {
        const v = cell.v
        if (typeof v === 'number') x = `<c r="${k}" s="${styleOf(cell.s, false)}"><v>${v}</v></c>`
        else if (typeof v === 'boolean') x = `<c r="${k}" s="${styleOf(cell.s, false)}" t="b"><v>${v ? 1 : 0}</v></c>`
        else {
          const d = !isText && /^\d{4}-\d{2}-\d{2}$/.test(v) ? parseDate(v) : null
          if (d !== null) x = `<c r="${k}" s="${styleOf(cell.s, true)}"><v>${d}</v></c>`
          else {
            x = `<c r="${k}" s="${styleOf(cell.s, false)}" t="s"><v>${sst(v)}</v></c>`
            sstCount++
          }
        }
      } else x = `<c r="${k}" s="${styleOf(cell.s, false)}"/>`
      if (!rows.has(p.r)) rows.set(p.r, [])
      rows.get(p.r).push(x)
    }
    // 只设了行高的行也要写
    for (const k of Object.keys(sh.rows ?? {})) {
      const r = +k - 1
      if (!rows.has(r)) rows.set(r, [])
    }
    const rowXml = [...rows.keys()]
      .sort((a, b) => a - b)
      .map((r) => {
        const h = sh.rows?.[String(r + 1)]?.height
        return `<row r="${r + 1}"${h ? ` ht="${rowHeightPt(h)}" customHeight="1"` : ''}>${rows.get(r).join('')}</row>`
      })
      .join('')
    const fr = sh.freeze?.rows ?? 0
    const fc = sh.freeze?.cols ?? 0
    let pane = ''
    if (fr || fc) {
      const active = fr && fc ? 'bottomRight' : fr ? 'bottomLeft' : 'topRight'
      pane = `<pane${fc ? ` xSplit="${fc}"` : ''}${fr ? ` ySplit="${fr}"` : ''} topLeftCell="${colName(fc)}${fr + 1}" activePane="${active}" state="frozen"/><selection pane="${active}"/>`
    }
    const cols = Object.keys(sh.cols ?? {})
      .map((k) => [colIndex(k), sh.cols[k].width])
      .sort((a, b) => a[0] - b[0])
      .map(([c, w]) => `<col min="${c + 1}" max="${c + 1}" width="${colWidthChars(w)}" customWidth="1"/>`)
      .join('')
    const merges = (sh.merges ?? []).map((m) => `<mergeCell ref="${m}"/>`).join('')
    const dim = keys.length ? `A1:${colName(maxC)}${maxR + 1}` : 'A1'
    return (
      HEAD +
      `<worksheet xmlns="${NS}" xmlns:r="${NS_R}">` +
      `<dimension ref="${dim}"/>` +
      `<sheetViews><sheetView workbookViewId="0"${si === 0 ? ' tabSelected="1"' : ''}>${pane}</sheetView></sheetViews>` +
      `<sheetFormatPr defaultColWidth="${colWidthChars(DEFAULT_WIDTH)}" defaultRowHeight="${rowHeightPt(DEFAULT_HEIGHT)}" customHeight="1"/>` +
      (cols ? `<cols>${cols}</cols>` : '') +
      `<sheetData>${rowXml}</sheetData>` +
      (merges ? `<mergeCells count="${sh.merges.length}">${merges}</mergeCells>` : '') +
      `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>` +
      `</worksheet>`
    )
  })

  const n = wb.sheets.length
  const files = []
  files.push({
    name: '[Content_Types].xml',
    data:
      HEAD +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      wb.sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
      '</Types>',
  })
  files.push({
    name: '_rels/.rels',
    data:
      HEAD +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
      '</Relationships>',
  })
  files.push({
    name: 'docProps/core.xml',
    data:
      HEAD +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${xml(wb.title ?? '')}</dc:title>` +
      '</cp:coreProperties>',
  })
  files.push({
    name: 'docProps/app.xml',
    data: HEAD + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Open Agent Artifacts</Application></Properties>',
  })
  files.push({
    name: 'xl/workbook.xml',
    data:
      HEAD +
      `<workbook xmlns="${NS}" xmlns:r="${NS_R}">` +
      '<bookViews><workbookView activeTab="0"/></bookViews>' +
      `<sheets>${wb.sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>` +
      '<calcPr calcId="191029" fullCalcOnLoad="1"/>' +
      '</workbook>',
  })
  files.push({
    name: 'xl/_rels/workbook.xml.rels',
    data:
      HEAD +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      wb.sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `<Relationship Id="rId${n + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
      '</Relationships>',
  })
  sheetXml.forEach((data, i) => files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data }))
  const numFmts = [...fmts].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${xml(code)}"/>`).join('')
  files.push({
    name: 'xl/styles.xml',
    data:
      HEAD +
      `<styleSheet xmlns="${NS}">` +
      (numFmts ? `<numFmts count="${fmts.size}">${numFmts}</numFmts>` : '') +
      `<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
      `<fills count="${fills.length}">${fills.join('')}</fills>` +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>',
  })
  files.push({
    name: 'xl/sharedStrings.xml',
    data:
      HEAD +
      `<sst xmlns="${NS}" count="${sstCount}" uniqueCount="${strings.length}">` +
      strings.map((s) => `<si><t${/^\s|\s$|\n/.test(s) ? ' xml:space="preserve"' : ''}>${xml(s)}</t></si>`).join('') +
      '</sst>',
  })
  return zip(files)
}
