// 表格类型导出 XLSX：zip 里的各个部分、公式和缓存的值、各种值的类型、日期、共享字符串的转义、样式（数字格式、
// 字体、填充、对齐）、冻结窗格、列宽行高、合并；新函数加 _xlfn. 前缀。
import { crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { Engine } from '../../../types/sheets/engine.js'
import { colWidthChars, excelFormula, numFmt, rowHeightPt, writeXlsx } from '../../../types/sheets/xlsx.js'

/** 读只存储的 zip，顺便核对 CRC */
function unzip(bytes) {
  const buf = Buffer.from(bytes)
  let eocd = buf.length - 22
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--
  const n = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out = {}
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10)
    const crc = buf.readUInt32LE(p + 16)
    const size = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8')
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const data = buf.subarray(start, start + size)
    expect(method, name).toBe(0)
    expect(crc32(data) >>> 0, name).toBe(crc)
    out[name] = data.toString('utf8')
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32)
  }
  return out
}

const wb = {
  title: 'Budget <2027> & more',
  sheets: [
    {
      id: 'a',
      name: 'Summary',
      cols: { A: { width: 140 }, C: { width: 75 } },
      rows: { 1: { height: 32 }, 9: { height: 40 } },
      freeze: { rows: 1, cols: 1 },
      merges: ['A7:C7'],
      cells: {
        A1: { v: 'Team', s: { bold: true, bg: '#f1f1ef' } },
        B1: { v: 'Amount', s: { bold: true, bg: '#f1f1ef', align: 'right' } },
        A2: { v: 'R&D <core>' },
        B2: { v: 1200.5, s: { fmt: 'currency:USD' } },
        C2: { f: 'B2/B4', s: { fmt: 'percent:1' } },
        A3: { v: ' padded ' },
        B3: { v: 800, s: { fmt: 'number:0', italic: true, color: '#d44c47' } },
        A4: { v: 'Total', s: { bold: true } },
        B4: { f: 'SUM(B2:B3)', s: { fmt: 'number' } },
        C4: { f: 'B4>1000' },
        D4: { f: 'IF(B4>0,"ok","no")' },
        E4: { f: '1/0' },
        F4: { f: 'Z1' },
        G4: { f: 'SUM(1,' },
        H4: { f: 'G9' },
        G9: { f: 'H4' },
        A5: { v: '2026-12-07', s: { fmt: 'date:iso' } },
        B5: { v: '2026-12-07' },
        C5: { v: '2026-12-07', s: { fmt: 'text' } },
        D5: { f: 'DATE(2027,1,1)' },
        E5: { v: true },
        F5: { v: '00123', s: { fmt: 'text', wrap: true } },
        A6: { f: 'XLOOKUP("R&D <core>",A2:A3,B2:B3)' },
        B6: { f: 'CONCAT(A2,"!")&TEXTJOIN(",",TRUE,A2:A3)' },
        C6: { f: "Detail!A1*2" },
        A7: { v: 'merged title', s: { align: 'center' } },
      },
    },
    { id: 'b', name: 'Detail', cells: { A1: { v: 21 } } },
    { id: 'c', name: 'Q&A', cells: {} },
  ],
}

const engine = new Engine({ now: new Date(2026, 11, 7) })
engine.load(wb)
const files = unzip(writeXlsx(wb, engine, { locale: 'en-US' }))
const s1 = files['xl/worksheets/sheet1.xml']
const cellXml = (ref) => new RegExp(`<c r="${ref}"[^>]*?(/>|>.*?</c>)`).exec(s1)?.[0]

describe('包的结构', () => {
  it('该有的部分都有，内容类型、关系对得上', () => {
    expect(Object.keys(files).sort()).toEqual(
      ['[Content_Types].xml', '_rels/.rels', 'docProps/app.xml', 'docProps/core.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml'].sort(),
    )
    const ct = files['[Content_Types].xml']
    for (const i of [1, 2, 3]) expect(ct).toContain(`<Override PartName="/xl/worksheets/sheet${i}.xml"`)
    expect(ct).toContain('/xl/sharedStrings.xml')
    const rels = files['xl/_rels/workbook.xml.rels']
    expect(rels).toContain('Target="worksheets/sheet3.xml"')
    expect(rels).toContain('Target="styles.xml"')
    expect(rels).toContain('Target="sharedStrings.xml"')
    for (const x of Object.values(files)) expect(x.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>')).toBe(true)
  })
  it('工作簿：表名转义、打开时重算；标题进文档属性', () => {
    const w = files['xl/workbook.xml']
    expect(w).toContain('<sheet name="Summary" sheetId="1" r:id="rId1"/>')
    expect(w).toContain('<sheet name="Q&amp;A" sheetId="3" r:id="rId3"/>')
    expect(w).toContain('fullCalcOnLoad="1"')
    expect(files['docProps/core.xml']).toContain('<dc:title>Budget &lt;2027&gt; &amp; more</dc:title>')
  })
})

describe('格子', () => {
  it('数字、文字（共享字符串）、布尔', () => {
    expect(cellXml('B2')).toMatch(/^<c r="B2" s="\d+"><v>1200.5<\/v><\/c>$/)
    expect(cellXml('A2')).toMatch(/^<c r="A2" s="0" t="s"><v>\d+<\/v><\/c>$/)
    expect(cellXml('E5')).toMatch(/^<c r="E5" s="0" t="b"><v>1<\/v><\/c>$/)
  })
  it('公式带缓存的值：数字、布尔、文字、错误；空结果不写值', () => {
    expect(cellXml('B4')).toMatch(/<f>SUM\(B2:B3\)<\/f><v>2000.5<\/v>/)
    expect(cellXml('C2')).toMatch(/<f>B2\/B4<\/f><v>0.6000\d*<\/v>/)
    expect(cellXml('C4')).toMatch(/t="b"><f>B4&gt;1000<\/f><v>1<\/v>/)
    expect(cellXml('D4')).toMatch(/t="str"><f>IF\(B4&gt;0,&quot;ok&quot;,&quot;no&quot;\)<\/f><v>ok<\/v>/)
    expect(cellXml('E4')).toMatch(/t="e"><f>1\/0<\/f><v>#DIV\/0!<\/v>/)
    expect(cellXml('F4')).toMatch(/^<c r="F4" s="0"><f>Z1<\/f><\/c>$/)
    expect(cellXml('C6')).toMatch(/<f>Detail!A1\*2<\/f><v>42<\/v>/)
  })
  it('循环引用缓存成 Excel 认得的 #REF!；写错的公式当文字写（不然 Excel 打不开）', () => {
    expect(cellXml('H4')).toMatch(/t="e"><f>G9<\/f><v>#REF!<\/v>/)
    expect(cellXml('G4')).toMatch(/^<c r="G4" s="0" t="s"><v>\d+<\/v><\/c>$/)
    expect(files['xl/sharedStrings.xml']).toContain('<t>=SUM(1,</t>')
  })
  it('日期：ISO 字符串写成序号 + 日期格式；text 格式的照旧是文字；DATE() 的结果也带日期格式', () => {
    expect(cellXml('A5')).toMatch(/^<c r="A5" s="(\d+)"><v>46363<\/v><\/c>$/)
    expect(cellXml('B5')).toMatch(/^<c r="B5" s="[1-9]\d*"><v>46363<\/v><\/c>$/)
    expect(cellXml('C5')).toMatch(/t="s"/)
    expect(cellXml('D5')).toMatch(/s="[1-9]\d*"><f>DATE\(2027,1,1\)<\/f><v>46388<\/v>/)
  })
  it('新函数加 _xlfn. 前缀，老函数不加', () => {
    expect(cellXml('A6')).toMatch(/<f>_xlfn.XLOOKUP\(&quot;R&amp;D &lt;core&gt;&quot;,A2:A3,B2:B3\)<\/f><v>1200.5<\/v>/)
    expect(cellXml('B6')).toContain('<f>_xlfn.CONCAT(A2,&quot;!&quot;)&amp;_xlfn.TEXTJOIN(')
    expect(excelFormula('SUM(A1)+IFS(TRUE,1)+ifna(1,2)')).toBe('SUM(A1)+_xlfn.IFS(TRUE,1)+_xlfn.IFNA(1,2)')
    expect(excelFormula('"XLOOKUP(" & A1')).toBe('"XLOOKUP(" & A1')
    expect(excelFormula("xlookup(1,'明细'!a:a,b:b)")).toBe('_xlfn.XLOOKUP(1,明细!A:A,B:B)')
  })
  it('共享字符串：转义、前后有空格的保留空格、计数', () => {
    const sst = files['xl/sharedStrings.xml']
    expect(sst).toContain('<si><t>R&amp;D &lt;core&gt;</t></si>')
    expect(sst).toContain('<si><t xml:space="preserve"> padded </t></si>')
    expect(sst).toContain('<si><t>00123</t></si>')
    expect(sst).toMatch(/count="\d+" uniqueCount="\d+"/)
  })
})

describe('表的设置', () => {
  it('冻结窗格、列宽、行高、合并、范围', () => {
    expect(s1).toContain('<pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/>')
    expect(s1).toContain(`<col min="1" max="1" width="${colWidthChars(140)}" customWidth="1"/>`)
    expect(s1).toContain(`<col min="3" max="3" width="${colWidthChars(75)}" customWidth="1"/>`)
    expect(s1).toContain(`<row r="1" ht="${rowHeightPt(32)}" customHeight="1">`)
    expect(s1).toMatch(/<row r="9" ht="30" customHeight="1">/)
    expect(s1).toContain('<mergeCells count="1"><mergeCell ref="A7:C7"/></mergeCells>')
    expect(s1).toContain('<dimension ref="A1:H9"/>')
    expect(s1).toContain('tabSelected="1"')
    const s2 = files['xl/worksheets/sheet2.xml']
    expect(s2).not.toContain('<pane')
    expect(s2).not.toContain('tabSelected')
    expect(files['xl/worksheets/sheet3.xml']).toContain('<sheetData></sheetData>')
  })
  it('只冻结行：pane 在左下', () => {
    const one = { sheets: [{ id: 'x', name: 'X', freeze: { rows: 2 }, cells: { A1: { v: 1 } } }] }
    const e = new Engine()
    e.load(one)
    expect(unzip(writeXlsx(one, e))['xl/worksheets/sheet1.xml']).toContain('<pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/>')
  })
  it('像素 → Excel 的列宽（字符）和行高（磅）', () => {
    expect(colWidthChars(100)).toBeCloseTo(13.57, 2)
    expect(rowHeightPt(25)).toBe(18.75)
  })
})

describe('样式', () => {
  const styles = files['xl/styles.xml']
  it('自定义数字格式从 164 编号；内置的用内置编号', () => {
    expect(styles).toMatch(/<numFmt numFmtId="164" formatCode="[^"]+"\/>/)
    expect(numFmt('number:0')).toBe(3)
    expect(numFmt('number')).toBe(4)
    expect(numFmt('number:3')).toBe('#,##0.000')
    expect(numFmt('percent')).toBe(9)
    expect(numFmt('percent:2')).toBe(10)
    expect(numFmt('percent:1')).toBe('0.0%')
    expect(numFmt('text')).toBe(49)
    expect(numFmt('date:iso')).toBe('yyyy-mm-dd')
    expect(numFmt('date', 'en-US')).toBe('m"/"d"/"yyyy')
    expect(numFmt('date', 'zh-CN')).toBe('yyyy"/"m"/"d')
    expect(numFmt('date:long', 'zh-CN')).toBe('yyyy"年"m"月"d"日"')
    expect(numFmt('date:long', 'en-US')).toBe('mmmm d", "yyyy')
    expect(numFmt('currency:USD', 'en-US')).toBe('"$"#,##0.00')
    expect(numFmt('currency:CNY:0', 'zh-CN')).toBe('"¥"#,##0')
    expect(numFmt('currency:JPY', 'en-US')).toBe('"¥"#,##0')
    expect(numFmt(undefined)).toBe(0)
  })
  it('字体（加粗、斜体、颜色）、填充、对齐、换行', () => {
    expect(styles).toContain('<font><b/><sz val="11"/>')
    expect(styles).toContain('<font><i/><sz val="11"/><color rgb="FFD44C47"/>')
    expect(styles).toContain('<fgColor rgb="FFF1F1EF"/>')
    expect(styles).toContain('<alignment horizontal="right" vertical="center"/>')
    expect(styles).toContain('<alignment horizontal="center" vertical="center"/>')
    expect(styles).toContain('wrapText="1"')
    // 头两个填充是 Excel 规定的 none 和 gray125
    expect(styles).toMatch(/<fills count="\d+"><fill><patternFill patternType="none"\/><\/fill><fill><patternFill patternType="gray125"\/><\/fill>/)
    const xfCount = +/<cellXfs count="(\d+)">/.exec(styles)[1]
    expect((styles.match(/<xf numFmtId=/g) ?? []).length).toBe(xfCount + 1)
  })
  it('每个格子的样式编号都在 cellXfs 里', () => {
    const xfCount = +/<cellXfs count="(\d+)">/.exec(styles)[1]
    for (const m of s1.matchAll(/ s="(\d+)"/g)) expect(+m[1]).toBeLessThan(xfCount)
  })
})
