// 表格类型的显示：数字格式（Intl，中英两种 locale）、日期、格子显示的文字和种类、编辑时的文字、
// 输入的文字 → 值和建议的格式、暗色主题下的颜色换算。
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { autoText, defaultAlign, display, editText, FMT_RE, formatDate, formatNumber, general, localeOf, luminance, parseFmt, parseInput, themeColor } from '../../../types/sheets/format.js'
import { ERR } from '../../../types/sheets/formula.js'

const schema = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../types/sheets/schema.json'), 'utf8'))

describe('格式字符串', () => {
  it('认得的写法', () => {
    for (const f of ['general', 'text', 'number', 'number:0', 'number:10', 'percent', 'percent:2', 'currency:USD', 'currency:CNY:0', 'date', 'date:iso', 'date:long']) expect(FMT_RE.test(f), f).toBe(true)
    for (const f of ['number:11', 'currency', 'currency:usd', 'currency:USD:x', 'date:short', 'percent:-1', 'Number', '']) expect(FMT_RE.test(f), f).toBe(false)
  })
  it('和 schema.json 里的一致', () => {
    const pat = new RegExp(schema.$defs?.fmt?.pattern ?? findFmtPattern(schema))
    for (const f of ['general', 'number:3', 'currency:EUR:2', 'date:long', 'number:11', 'currency']) expect(pat.test(f), f).toBe(FMT_RE.test(f))
  })
  it('parseFmt：默认位数', () => {
    expect(parseFmt('number')).toEqual({ kind: 'number', digits: 2 })
    expect(parseFmt('number:0')).toEqual({ kind: 'number', digits: 0 })
    expect(parseFmt('percent')).toEqual({ kind: 'percent', digits: 0 })
    expect(parseFmt('currency:JPY')).toEqual({ kind: 'currency', currency: 'JPY', digits: null })
    expect(parseFmt('currency:CNY:1')).toEqual({ kind: 'currency', currency: 'CNY', digits: 1 })
    expect(parseFmt('date')).toEqual({ kind: 'date', style: 'short' })
    expect(parseFmt('date:iso')).toEqual({ kind: 'date', style: 'iso' })
    expect(parseFmt(undefined)).toEqual({ kind: 'general' })
    expect(parseFmt('bogus')).toEqual({ kind: 'general' })
  })
  it('localeOf：文件里写了就用，没写跟界面语言', () => {
    expect(localeOf('zh-cn', 'en')).toBe('zh-CN')
    expect(localeOf(undefined, 'zh')).toBe('zh-CN')
    expect(localeOf(undefined, 'en')).toBe('en-US')
    expect(localeOf('not a locale!!', 'en')).toBe('en-US')
  })
})

/** schema.json 里 fmt 的 pattern（藏在 style 定义里） */
function findFmtPattern(node) {
  if (!node || typeof node !== 'object') return null
  if (node.properties?.fmt?.pattern) return node.properties.fmt.pattern
  for (const v of Object.values(node)) {
    const p = findFmtPattern(v)
    if (p) return p
  }
  return null
}

describe('数字格式', () => {
  it('常规：整数原样，小数最多 10 位有效数字', () => {
    expect(general(1234567)).toBe('1234567')
    expect(general(0.1 + 0.2)).toBe('0.3')
    expect(general(1 / 3)).toBe('0.3333333333')
    expect(general(-2.5)).toBe('-2.5')
    expect(general(1e20)).toBe('1E+20')
    expect(general(Infinity)).toBe('#NUM!')
  })
  const cases = [
    ['number', 1234.5, '1,234.50', '1,234.50'],
    ['number:0', 1234.5, '1,235', '1,235'],
    ['number:3', -0.5, '-0.500', '-0.500'],
    ['percent', 0.125, '13%', '13%'],
    ['percent:1', 0.125, '12.5%', '12.5%'],
    ['percent:2', -0.5, '-50.00%', '-50.00%'],
    ['currency:USD', 1234.5, '$1,234.50', 'US$1,234.50'],
    ['currency:CNY:0', 1234.5, 'CN¥1,235', '¥1,235'],
    ['currency:JPY', 1234.5, '¥1,235', 'JP¥1,235'],
    ['currency:EUR:1', 9.99, '€10.0', '€10.0'],
    ['date', 46363, '12/7/2026', '2026/12/7'],
    ['date:iso', 46363, '2026-12-07', '2026-12-07'],
    ['date:long', 46363, 'December 7, 2026', '2026年12月7日'],
    ['general', 46363.5, '46363.5', '46363.5'],
  ]
  for (const [fmt, n, en, zh] of cases) {
    it(`${fmt}: ${n} → ${en} / ${zh}`, () => {
      expect(formatNumber(n, fmt, 'en-US')).toBe(en)
      expect(formatNumber(n, fmt, 'zh-CN')).toBe(zh)
    })
  }
  it('别的 locale 的千分位、小数点', () => {
    expect(formatNumber(1234.5, 'number', 'de-DE')).toBe('1.234,50')
    expect(formatNumber(0.5, 'percent', 'fr-FR')).toMatch(/^50\s?%$/)
  })
  it('日期：超出范围 #NUM!，带时间的只显示日期', () => {
    expect(formatDate(46363.75, 'iso', 'en-US')).toBe('2026-12-07')
    expect(formatDate(1e9, 'short', 'en-US')).toBe('#NUM!')
    expect(formatDate(61, 'iso')).toBe('1900-03-01')
  })
})

describe('格子显示', () => {
  it('各种值的文字和种类', () => {
    expect(display(null)).toEqual({ text: '', kind: 'empty' })
    expect(display('')).toEqual({ text: '', kind: 'empty' })
    expect(display('abc', 'number')).toEqual({ text: 'abc', kind: 'text' })
    expect(display(true)).toEqual({ text: 'TRUE', kind: 'bool' })
    expect(display(ERR.DIV0)).toEqual({ text: '#DIV/0!', kind: 'err' })
    expect(display(0.25, 'percent', 'en-US')).toEqual({ text: '25%', kind: 'num' })
    expect(display(1234, undefined, 'en-US')).toEqual({ text: '1234', kind: 'num' })
  })
  it('日期值没写格式：按 ISO 日期显示；text 格式显示原样', () => {
    expect(display(46363, undefined, 'en-US', true).text).toBe('2026-12-07')
    expect(display(46363, 'date', 'en-US', true).text).toBe('12/7/2026')
    expect(display(46363, 'text', 'en-US', true).text).toBe('2026-12-07')
    expect(display(1.5, 'text', 'en-US').text).toBe('1.5')
  })
  it('默认对齐：数字靠右，文字靠左，布尔和错误居中', () => {
    expect(defaultAlign('num')).toBe('right')
    expect(defaultAlign('text')).toBe('left')
    expect(defaultAlign('bool')).toBe('center')
    expect(defaultAlign('err')).toBe('center')
    expect(defaultAlign('empty')).toBe('left')
  })
})

describe('编辑时的文字', () => {
  it('公式、数字、布尔、百分比、日期', () => {
    expect(editText(null)).toBe('')
    expect(editText({ f: 'SUM(A1:A3)' })).toBe('=SUM(A1:A3)')
    expect(editText({ v: 1234.5 })).toBe('1234.5')
    expect(editText({ v: 1234.5, s: { fmt: 'currency:USD' } })).toBe('1234.5')
    expect(editText({ v: false })).toBe('FALSE')
    expect(editText({ v: 0.125, s: { fmt: 'percent:1' } })).toBe('12.5%')
    expect(editText({ v: 0.07, s: { fmt: 'percent' } })).toBe('7%')
    expect(editText({ v: 46363, s: { fmt: 'date' } })).toBe('2026-12-07')
    expect(editText({ v: '2026-12-07' }, 46363)).toBe('2026-12-07')
    expect(editText({ s: { bold: true } })).toBe('')
  })
  it('会被当成数字、布尔、公式的文字前面加 \'（再提交时还是文字）', () => {
    expect(editText({ v: '007' })).toBe("'007")
    expect(editText({ v: 'TRUE' })).toBe("'TRUE")
    expect(editText({ v: '=1+1' })).toBe("'=1+1")
    expect(editText({ v: 'hello' })).toBe('hello')
    expect(editText({ v: '007', s: { fmt: 'text' } })).toBe('007')
    for (const v of ['007', 'TRUE', '=1+1', '12%', '2026-12-07x']) {
      const back = parseInput(editText({ v }), undefined)
      expect(back.cell, v).toEqual({ v })
    }
  })
})

describe('输入的文字 → 值', () => {
  const cases = [
    ['', null, undefined],
    ['   ', null, undefined],
    ['=SUM(A1:A3)', { f: 'SUM(A1:A3)' }, undefined],
    ['= A1 + 1 ', { f: 'A1 + 1' }, undefined],
    ['=', { v: '=' }, undefined],
    ['42', { v: 42 }, undefined],
    ['-3.5', { v: -3.5 }, undefined],
    ['1,234', { v: 1234 }, 'number:0'],
    ['1,234.50', { v: 1234.5 }, 'number:2'],
    ['15%', { v: 0.15 }, 'percent:0'],
    ['12.5%', { v: 0.125 }, 'percent:1'],
    ['¥1,200', { v: 1200 }, 'currency:CNY'],
    ['$9.99', { v: 9.99 }, 'currency:USD'],
    ['€5', { v: 5 }, 'currency:EUR'],
    ['true', { v: true }, undefined],
    ['FALSE', { v: false }, undefined],
    ['2026-12-07', { v: '2026-12-07' }, undefined],
    ['2026/1/5', { v: '2026-01-05' }, undefined],
    ['hello', { v: 'hello' }, undefined],
    ["'123", { v: '123' }, undefined],
    ['  padded  ', { v: '  padded  ' }, undefined],
  ]
  for (const [text, cell, fmt] of cases) {
    it(`${JSON.stringify(text)} → ${JSON.stringify(cell)}${fmt ? ' ' + fmt : ''}`, () => {
      const r = parseInput(text, undefined)
      expect(r.cell).toEqual(cell)
      expect(r.fmt).toBe(fmt)
    })
  }
  it('格子是 text 格式：一律当文字', () => {
    expect(parseInput('=1+1', 'text').cell).toEqual({ v: '=1+1' })
    expect(parseInput('007', 'text').cell).toEqual({ v: '007' })
  })
  it('格子是百分比格式：输入 15 当 15%', () => {
    expect(parseInput('15', 'percent').cell).toEqual({ v: 0.15 })
    expect(parseInput('15%', 'percent').cell).toEqual({ v: 0.15 })
  })
})

describe('颜色', () => {
  it('亮色原样', () => {
    expect(themeColor('#FBF3DB', 'light', 'bg')).toBe('#fbf3db')
    expect(themeColor('#bad', 'light', 'bg')).toBeNull()
  })
  it('暗色：浅底色压暗（色相不变），深底色原样；深文字提亮，浅文字原样', () => {
    for (const hex of ['#f1f1ef', '#fbf3db', '#e7f3f8', '#fdebec']) {
      const dark = themeColor(hex, 'dark', 'bg')
      expect(luminance(dark), hex).toBeLessThan(0.08)
    }
    expect(themeColor('#37352f', 'dark', 'bg')).toBe('#37352f')
    for (const hex of ['#37352f', '#9f6b53', '#337ea9', '#d44c47']) {
      const light = themeColor(hex, 'dark', 'fg')
      expect(luminance(light), hex).toBeGreaterThan(luminance(hex))
      expect(luminance(light), hex).toBeGreaterThan(0.2)
    }
    expect(themeColor('#eeeeee', 'dark', 'fg')).toBe('#eeeeee')
  })
  it('暗色下压暗的底色保留色相（黄还是偏黄）', () => {
    const [r, g, b] = themeColor('#fbf3db', 'dark', 'bg').match(/\w\w/g).map((x) => parseInt(x, 16))
    expect(r).toBeGreaterThan(b)
    expect(g).toBeGreaterThan(b)
  })
  it('深底色自动配白字', () => {
    expect(autoText('#37352f')).toBe('#ffffff')
    expect(autoText('#fbf3db')).toBeNull()
    expect(luminance('#ffffff')).toBeCloseTo(1)
    expect(luminance('#000000')).toBe(0)
  })
})
