// 表格类型的公式：地址、日期序号、数字转文字、词法、语法（优先级）、引用、每个函数、错误值的传递、
// 引用的平移和插删行列后的调整、改表名、TEXT 的格式。函数按 Excel / Google 表格的结果对。
import { describe, expect, it } from 'vitest'
import { Engine } from '../../../types/sheets/engine.js'
import {
  addr,
  adjustFormula,
  colIndex,
  colName,
  compare,
  criterion,
  dropSheetIn,
  ERR,
  errOf,
  FErr,
  FUNCTION_NAMES,
  functionsIn,
  isoOf,
  lex,
  MAX_COLS,
  MAX_ROWS,
  mapRefs,
  normalizeFormula,
  numEq,
  numStr,
  parse,
  parseAddr,
  parseDate,
  parseNumber,
  parseRange,
  quoteSheet,
  rangeStr,
  refsOf,
  refText,
  renameSheetIn,
  serialOf,
  shiftFormula,
  textFormat,
  todaySerial,
  tryParse,
  ymdOf,
} from '../../../types/sheets/formula.js'

// 本地时间 2026-12-07 15:30（TODAY / NOW 按本地时间，和 Excel 一样）
const NOW = new Date(2026, 11, 7, 15, 30)

// 公式测试用的数据（工作表 S）
const DATA = {
  A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 }, A4: { v: 4 }, A5: { v: 5 },
  B1: { v: 'a' }, B2: { v: 'b' }, B3: { v: true }, B5: { v: 10 },
  C1: { v: 'apple' }, C2: { v: 'banana' }, C3: { v: 'cherry' },
  D1: { v: 10 }, D2: { v: 20 }, D3: { v: 30 },
  E1: { f: '1/0' },
  F1: { v: 'east' }, F2: { v: 'west' }, F3: { v: 'east' }, F4: { v: 'north' },
  G1: { v: 100 }, G2: { v: 200 }, G3: { v: 300 }, G4: { v: 400 },
  H1: { v: '2026-12-07' }, H2: { v: '2027-01-31' }, H3: { v: '2026-12-07', s: { fmt: 'text' } },
  I1: { v: 30 }, I2: { v: 20 }, I3: { v: 10 },
  A10: { v: 'x' }, B10: { v: 'y' }, C10: { v: 'z' },
  A11: { v: 1 }, B11: { v: 2 }, C11: { v: 3 },
}

/** 在 S!at 放一个公式，返回算出来的值（错误值返回它的代码，如 '#DIV/0!'） */
function ev(f, at = 'Z99', cells = DATA) {
  const wb = {
    sheets: [
      { id: 's', name: 'S', cells: { ...cells, [at]: { f: f.replace(/^=/, '') } } },
      { id: 'o', name: 'Other sheet', cells: { A1: { v: 5 }, B2: { v: 'x' } } },
      { id: 'q', name: '明细', cells: { A1: { v: 7 } } },
    ],
  }
  const e = new Engine({ now: NOW })
  e.load(wb)
  const p = parseAddr(at)
  const v = e.node('s', p.r, p.c).value
  return v instanceof FErr ? v.code : v
}

/** 表驱动：[公式, 期望]；数字按 1e-9 比较 */
function table(rows) {
  for (const [f, want] of rows) {
    it(`${f} → ${typeof want === 'string' ? JSON.stringify(want) : String(want)}`, () => {
      const got = ev(f)
      if (typeof want === 'number' && typeof got === 'number') expect(got).toBeCloseTo(want, 9)
      else expect(got).toEqual(want)
    })
  }
}

describe('地址', () => {
  it('列名和列号互转', () => {
    expect(colName(0)).toBe('A')
    expect(colName(25)).toBe('Z')
    expect(colName(26)).toBe('AA')
    expect(colName(701)).toBe('ZZ')
    expect(colIndex('A')).toBe(0)
    expect(colIndex('z')).toBe(25)
    expect(colIndex('AA')).toBe(26)
    expect(colIndex('ZZ')).toBe(701)
    for (let c = 0; c < MAX_COLS; c += 37) expect(colIndex(colName(c))).toBe(c)
  })
  it('A1 地址', () => {
    expect(addr(0, 0)).toBe('A1')
    expect(addr(99998, 701)).toBe('ZZ99999')
    expect(parseAddr('B12')).toEqual({ r: 11, c: 1 })
    expect(parseAddr('ZZ99999')).toEqual({ r: MAX_ROWS - 1, c: MAX_COLS - 1 })
    expect(parseAddr('A0')).toBeNull()
    expect(parseAddr('A100000')).toBeNull()
    expect(parseAddr('AAA1')).toBeNull()
    expect(parseAddr('1A')).toBeNull()
    expect(parseAddr('')).toBeNull()
  })
  it('范围', () => {
    expect(parseRange('A1:C3')).toEqual({ r1: 0, c1: 0, r2: 2, c2: 2 })
    expect(parseRange('C3:A1')).toEqual({ r1: 0, c1: 0, r2: 2, c2: 2 })
    expect(parseRange('B2')).toEqual({ r1: 1, c1: 1, r2: 1, c2: 1 })
    expect(parseRange('x')).toBeNull()
    expect(rangeStr({ r1: 0, c1: 0, r2: 0, c2: 0 })).toBe('A1')
    expect(rangeStr({ r1: 1, c1: 1, r2: 4, c2: 3 })).toBe('B2:D5')
  })
})

describe('日期序号（1899-12-30 起算，和 Excel / Google 表格一样）', () => {
  it('年月日 ↔ 序号', () => {
    expect(serialOf(1899, 12, 30)).toBe(0)
    expect(serialOf(1900, 3, 1)).toBe(61)
    expect(serialOf(1970, 1, 1)).toBe(25569)
    expect(serialOf(2026, 12, 7)).toBe(46363)
    expect(serialOf(2026, 13, 1)).toBe(serialOf(2027, 1, 1))
    expect(serialOf(2026, 3, 0)).toBe(serialOf(2026, 2, 28))
    expect(ymdOf(46363)).toEqual({ y: 2026, m: 12, d: 7 })
    expect(ymdOf(46363.75)).toEqual({ y: 2026, m: 12, d: 7 })
    expect(isoOf(46388)).toBe('2027-01-01')
    expect(isoOf(serialOf(2024, 2, 29))).toBe('2024-02-29')
  })
  it('认日期文字', () => {
    expect(parseDate('2026-12-07')).toBe(46363)
    expect(parseDate('2026/12/7')).toBe(46363)
    expect(parseDate('2026-02-30')).toBeNull()
    expect(parseDate('12/7/2026')).toBeNull()
    expect(parseDate('hello')).toBeNull()
  })
  it('今天按本地日期', () => {
    expect(todaySerial(NOW)).toBe(46363)
    expect(todaySerial(new Date(2026, 0, 1, 23, 59))).toBe(serialOf(2026, 1, 1))
  })
})

describe('数字 ↔ 文字', () => {
  it('最多 15 位有效数字，太大太小用科学计数法', () => {
    expect(numStr(0.1 + 0.2)).toBe('0.3')
    expect(numStr(1 / 3)).toBe('0.333333333333333')
    expect(numStr(-12.5)).toBe('-12.5')
    expect(numStr(100)).toBe('100')
    expect(numStr(1e21)).toBe('1E+21')
    expect(numStr(123456789012345678)).toBe('1.23456789012346E+17')
    expect(numStr(0.000000001)).toBe('1E-09')
    expect(numStr(-0)).toBe('0')
  })
  it('近似相等', () => {
    expect(numEq(0.1 + 0.2, 0.3)).toBe(true)
    expect(numEq(1, 1.0001)).toBe(false)
  })
  it('认数字文字：千分位、百分号、货币符号、日期', () => {
    expect(parseNumber('1,234.5')).toBe(1234.5)
    expect(parseNumber(' 42 ')).toBe(42)
    expect(parseNumber('-3e2')).toBe(-300)
    expect(parseNumber('50%')).toBe(0.5)
    expect(parseNumber('¥1,200')).toBe(1200)
    expect(parseNumber('$-5')).toBe(-5)
    expect(parseNumber('2026-12-07')).toBe(46363)
    expect(parseNumber('1,23')).toBeNull()
    expect(parseNumber('abc')).toBeNull()
    expect(parseNumber('')).toBeNull()
  })
})

describe('词法', () => {
  const kinds = (s) => lex(s).filter((x) => x.t !== 'ws').map((x) => x.t)
  it('各种记号', () => {
    expect(kinds('SUM(A1:B2, 3.5e2, "x""y", TRUE, #N/A) & -B$4%')).toEqual(['fn', '(', 'ref', ',', 'num', ',', 'str', ',', 'bool', ',', 'err', ')', 'op', 'op', 'ref', 'op'])
    expect(lex('"a""b"')[0]).toMatchObject({ t: 'str', v: 'a"b' })
    expect(lex('#DIV/0!')[0].v.code).toBe('#DIV/0!')
  })
  it('引用：单格、范围、整列、整行、绝对、跨表（带引号、中文表名）', () => {
    const ref = (s) => lex(s).find((x) => x.t === 'ref')
    expect(ref('B3')).toMatchObject({ kind: 'cell', r1: 2, c1: 1, ar1: false, ac1: false, sheet: null })
    expect(ref('$B$3')).toMatchObject({ kind: 'cell', ar1: true, ac1: true })
    expect(ref('A1:C9')).toMatchObject({ kind: 'range', r1: 0, c1: 0, r2: 8, c2: 2 })
    expect(ref('B:D')).toMatchObject({ kind: 'cols', c1: 1, c2: 3 })
    expect(ref('2:5')).toMatchObject({ kind: 'rows', r1: 1, r2: 4 })
    expect(ref('Data!A1')).toMatchObject({ sheet: 'Data', r1: 0, c1: 0 })
    expect(ref("'My sheet'!A1:B2")).toMatchObject({ sheet: 'My sheet', kind: 'range' })
    expect(ref("'It''s'!A1")).toMatchObject({ sheet: "It's" })
    expect(ref('明细!$G:$G')).toMatchObject({ sheet: '明细', kind: 'cols', c1: 6, ac1: true })
  })
  it('函数名和名字分开：带括号的是函数，不认识的名字也收下（算的时候 #NAME?）', () => {
    expect(lex('ROUND(1)')[0]).toMatchObject({ t: 'fn', name: 'ROUND' })
    expect(lex('rank.eq(1)')[0]).toMatchObject({ t: 'fn', name: 'RANK.EQ' })
    expect(lex('foo')[0].t).toBe('name')
  })
})

describe('语法和运算', () => {
  table([
    ['=1+2*3', 7],
    ['=(1+2)*3', 9],
    ['=2^3^2', 64],
    ['=-2^2', 4],
    ['=2*-3', -6],
    ['=--3', 3],
    ['=+5', 5],
    ['=10-2-3', 5],
    ['=12/2/3', 2],
    ['=50%', 0.5],
    ['=200%*3', 6],
    ['=A1%', 0.01],
    ['="a"&1+1', 'a2'],
    ['=1&2', '12'],
    ['=1<2', true],
    ['=1<2=TRUE', true],
    ['=2>=2', true],
    ['=2<>2', false],
    ['=1+1=2', true],
    ['=  1 +   2 ', 3],
    ['=(((4)))', 4],
    ['=0.1+0.2', 0.3],
    ['=1e3', 1000],
    ['=.5*2', 1],
  ])
  it('写错了：#ERROR!，带说明', () => {
    for (const bad of ['=1+', '=SUM(1,', '=(1+2', '=1+2)', '=1 2', '=*3', '=SUM(1;2)', '="abc', '=A1:', '=,']) {
      expect(ev(bad), bad).toBe('#ERROR!')
      expect(tryParse(bad.slice(1)).error, bad).toBeTruthy()
    }
    expect(tryParse('1+2').ast).toBeTruthy()
    expect(() => parse('1+')).toThrow()
  })
  it('不认识的函数和名字：#NAME?', () => {
    expect(ev('=FOO(1)')).toBe('#NAME?')
    expect(ev('=INDIRECT("A1")')).toBe('#NAME?')
    expect(ev('=OFFSET(A1,1,1)')).toBe('#NAME?')
    expect(ev('=foo')).toBe('#NAME?')
  })
  it('参数个数不对：#ERROR!', () => {
    expect(ev('=SUM()')).toBe('#ERROR!')
    expect(ev('=ROUND()')).toBe('#ERROR!')
    expect(ev('=MID("a",1)')).toBe('#ERROR!')
    expect(ev('=IF(1,2,3,4)')).toBe('#ERROR!')
    // 和 Google 表格一样，ROUND 的位数可以不写
    expect(ev('=ROUND(1.6)')).toBe(2)
    expect(ev('=ABS(1,2)')).toBe('#ERROR!')
    expect(ev('=IF()')).toBe('#ERROR!')
    expect(ev('=PI(1)')).toBe('#ERROR!')
  })
})

describe('值的转换和比较', () => {
  table([
    ['="3"+4', 7],
    ['="1,000"*2', 2000],
    ['="2026-12-07"+1', 46364],
    ['="a"+1', '#VALUE!'],
    ['=TRUE+1', 2],
    ['=FALSE*5', 0],
    ['="x"&TRUE', 'xTRUE'],
    ['="x"&1.50', 'x1.5'],
    ['="a"="A"', true],
    ['="abc"<"abd"', true],
    ['=1<"a"', true],
    ['=FALSE>"z"', true],
    ['=TRUE>FALSE', true],
    ['=B4=0', true],
    ['=B4=""', true],
    ['=B4+1', 1],
    ['=B4&"x"', 'x'],
    ['=A1=1', true],
    ['=H1=DATE(2026,12,7)', true],
    ['=H1+1', 46364],
    ['=H2-H1', 55],
    ['=H3&""', '2026-12-07'],
  ])
  it('compare：数字 < 文字 < 布尔，文字不分大小写', () => {
    expect(compare(1, 2)).toBeLessThan(0)
    expect(compare('B', 'a')).toBeGreaterThan(0)
    expect(compare('a', 'A')).toBe(0)
    expect(compare(100, 'a')).toBeLessThan(0)
    expect(compare('z', false)).toBeLessThan(0)
    expect(compare(false, true)).toBeLessThan(0)
  })
  it('引用空格子：单独引用显示为空，参与运算当 0 或空文字', () => {
    expect(ev('=B4')).toBeNull()
    expect(ev('=B4*2')).toBe(0)
  })
})

describe('引用', () => {
  table([
    ['=A1+A2', 3],
    ['=$A$1+A$2+$A3', 6],
    ['=SUM(A1:A5)', 15],
    ['=SUM(A5:A1)', 15],
    ['=SUM(A:A)', 16],
    ['=SUM(11:11)', 6],
    ['=SUM(A1:A2,A4:A5)', 12],
    ["='Other sheet'!A1*2", 10],
    ['=明细!A1', 7],
    ["='明细'!A1+1", 8],
    ['=other SHEET!A1', '#ERROR!'],
    ['=Nope!A1', '#REF!'],
    ["='Other sheet'!B2", 'x'],
    ['=SUM(S!A1:A2)', 3],
  ])
  it('隐式交集：单格公式里引用一列，取同一行的那格；对不上 #VALUE!', () => {
    expect(ev('=D1:D3', 'Z2')).toBe(20)
    expect(ev('=D1:D3*2', 'Z3')).toBe(60)
    expect(ev('=D1:D3', 'Z9')).toBe('#VALUE!')
  })
  it('引用自己：#CYCLE!', () => {
    expect(ev('=Z99+1')).toBe('#CYCLE!')
    expect(ev('=SUM(Z1:Z200)')).toBe('#CYCLE!')
  })
})

describe('错误值', () => {
  it('每种都认得', () => {
    for (const code of ['#DIV/0!', '#REF!', '#NAME?', '#VALUE!', '#N/A', '#NUM!', '#NULL!', '#CYCLE!', '#ERROR!']) {
      expect(errOf(code).code).toBe(code)
      expect(ev('=' + code)).toBe(code)
    }
    expect(errOf('#nope')).toBe(ERR.ERROR)
  })
  table([
    ['=E1', '#DIV/0!'],
    ['=E1+1', '#DIV/0!'],
    ['=1+E1', '#DIV/0!'],
    ['=-E1', '#DIV/0!'],
    ['="x"&E1', '#DIV/0!'],
    ['=SUM(A1:A5,E1)', '#DIV/0!'],
    ['=SUM(D1:E1)', '#DIV/0!'],
    ['=MAX(A1:A5,E1)', '#DIV/0!'],
    ['=COUNT(E1:E1,A1)', 1],
    ['=COUNTA(E1:E1)', 1],
    ['=IF(E1,1,2)', '#DIV/0!'],
    ['=IF(TRUE,1,E1)', 1],
    ['=IFERROR(E1,"ok")', 'ok'],
    ['=ISERROR(E1+1)', true],
    ['=AND(E1)', '#DIV/0!'],
    ['=E1=E1', '#DIV/0!'],
    ['=SUM(1/0,NA())', '#DIV/0!'],
    ['=SUM(NA(),1/0)', '#N/A'],
    ['=VLOOKUP(E1,C1:D3,2,FALSE)', '#DIV/0!'],
    ['=LEN(E1)', '#DIV/0!'],
  ])
})

describe('数学函数', () => {
  table([
    ['=SUM(A1:A5)', 15],
    ['=SUM(A1:A5,10)', 25],
    ['=SUM(B1:B5)', 10],
    ['=SUM("3",2)', 5],
    ['=SUM(TRUE,1)', 2],
    ['=SUM("x")', '#VALUE!'],
    ['=SUM(B4)', 0],
    ['=AVERAGE(A1:A5)', 3],
    ['=AVERAGE(B1:B5)', 10],
    ['=AVERAGE(B4)', '#DIV/0!'],
    ['=AVERAGE(1,2,"3")', 2],
    ['=MIN(A1:A5)', 1],
    ['=MAX(A1:A5)', 5],
    ['=MAX(A1:A5,7)', 7],
    ['=MIN(B4)', 0],
    ['=MAX(C1:C3)', 0],
    ['=MEDIAN(A1:A4)', 2.5],
    ['=MEDIAN(A1:A5)', 3],
    ['=MEDIAN(5,1,3)', 3],
    ['=PRODUCT(A1:A4)', 24],
    ['=PRODUCT(2,"3")', 6],
    ['=COUNT(A1:B5)', 6],
    ['=COUNT(1,"2","x",TRUE)', 3],
    ['=COUNTA(B1:B5)', 4],
    ['=COUNTA(1,"",FALSE)', 3],
    ['=COUNTBLANK(B1:B5)', 1],
    ['=SUMPRODUCT(A1:A3,D1:D3)', 140],
    ['=SUMPRODUCT(A1:A3)', 6],
    ['=SUMPRODUCT(A1:A3,D1:D2)', '#VALUE!'],
    ['=SUMPRODUCT(A1:A3,C1:C3)', 0],
    ['=LARGE(A1:A5,2)', 4],
    ['=LARGE(A1:A5,6)', '#NUM!'],
    ['=SMALL(A1:A5,2)', 2],
    ['=SMALL(G1:G4,1)', 100],
    ['=RANK(3,A1:A5)', 3],
    ['=RANK(5,A1:A5)', 1],
    ['=RANK(5,A1:A5,1)', 5],
    ['=RANK(6,A1:A5)', '#N/A'],
    ['=RANK.EQ(2,A1:A5)', 4],
    ['=ROUND(2.345,2)', 2.35],
    ['=ROUND(1.005,2)', 1.01],
    ['=ROUND(2.5,0)', 3],
    ['=ROUND(-2.5,0)', -3],
    ['=ROUND(1234.567,-2)', 1200],
    ['=ROUNDUP(1.21,1)', 1.3],
    ['=ROUNDUP(-1.21,1)', -1.3],
    ['=ROUNDUP(5,0)', 5],
    ['=ROUNDDOWN(1.29,1)', 1.2],
    ['=ROUNDDOWN(-1.29,1)', -1.2],
    ['=ROUNDDOWN(1999,-3)', 1000],
    ['=ABS(-3)', 3],
    ['=INT(2.7)', 2],
    ['=INT(-2.1)', -3],
    ['=SIGN(-2)', -1],
    ['=SIGN(0)', 0],
    ['=MOD(10,3)', 1],
    ['=MOD(-10,3)', 2],
    ['=MOD(10,-3)', -2],
    ['=MOD(1,0)', '#DIV/0!'],
    ['=MOD(5.5,2)', 1.5],
    ['=POWER(2,10)', 1024],
    ['=POWER(0,-1)', '#DIV/0!'],
    ['=POWER(-8,1/3)', '#NUM!'],
    ['=SQRT(16)', 4],
    ['=SQRT(-1)', '#NUM!'],
    ['=EXP(0)', 1],
    ['=LN(1)', 0],
    ['=LN(0)', '#NUM!'],
    ['=LOG10(1000)', 3],
    ['=LOG(8,2)', 3],
    ['=LOG(100)', 2],
    ['=LOG(8,1)', '#DIV/0!'],
    ['=PI()', Math.PI],
    ['=CEILING(4.3,1)', 5],
    ['=CEILING(4.3,2)', 6],
    ['=CEILING(-4.3,2)', -4],
    ['=CEILING(-4.3,-2)', -6],
    ['=CEILING(4.3,0)', 0],
    ['=CEILING(1.234,0.01)', 1.24],
    ['=FLOOR(4.3,2)', 4],
    ['=FLOOR(-4.3,2)', -6],
    ['=FLOOR(4.3,0)', '#DIV/0!'],
    ['=FLOOR(4.37,0.1)', 4.3],
  ])
})

describe('条件统计', () => {
  table([
    ['=COUNTIF(A1:A5,">2")', 3],
    ['=COUNTIF(A1:A5,"<=2")', 2],
    ['=COUNTIF(A1:A5,3)', 1],
    ['=COUNTIF(A1:A5,"3")', 1],
    ['=COUNTIF(A1:A5,"<>3")', 4],
    ['=COUNTIF(C1:C3,"b*")', 1],
    ['=COUNTIF(C1:C3,"?pple")', 1],
    ['=COUNTIF(C1:C3,"*e*")', 2],
    ['=COUNTIF(C1:C3,"APPLE")', 1],
    ['=COUNTIF(F1:F4,"east")', 2],
    ['=COUNTIF(F1:F4,"<>east")', 2],
    ['=COUNTIF(F1:F4,F1)', 2],
    ['=COUNTIF(B1:B5,"")', 1],
    ['=COUNTIF(B1:B5,TRUE)', 1],
    ['=COUNTIF(H1:H2,">"&DATE(2026,12,31))', 1],
    ['=COUNTIFS(F1:F4,"east",G1:G4,">100")', 1],
    ['=COUNTIFS(F1:F4,"east",G1:G3,">100")', '#VALUE!'],
    ['=SUMIF(F1:F4,"east",G1:G4)', 400],
    ['=SUMIF(A1:A5,">=3")', 12],
    ['=SUMIF(F:F,"west",G:G)', 200],
    ['=SUMIFS(G1:G4,F1:F4,"east",G1:G4,">150")', 300],
    ['=SUMIFS(G1:G4,F1:F4,"south")', 0],
    ['=AVERAGEIF(F1:F4,"east",G1:G4)', 200],
    ['=AVERAGEIF(F1:F4,"south",G1:G4)', '#DIV/0!'],
    ['=AVERAGEIF(A1:A5,">3")', 4.5],
    ['=AVERAGEIFS(G1:G4,F1:F4,"<>north")', 200],
    ['=MAXIFS(G1:G4,F1:F4,"east")', 300],
    ['=MINIFS(G1:G4,F1:F4,"east")', 100],
    ['=MAXIFS(G1:G4,F1:F4,"south")', 0],
  ])
  it('条件的写法', () => {
    expect(criterion('>5')(6)).toBe(true)
    expect(criterion('>5')('7')).toBe(false)
    expect(criterion('=abc')('ABC')).toBe(true)
    expect(criterion('<>')('')).toBe(false)
    expect(criterion('<>')('x')).toBe(true)
    expect(criterion('a~*')('a*')).toBe(true)
    expect(criterion('a~*')('ab')).toBe(false)
    expect(criterion(10)(10)).toBe(true)
    expect(criterion('10')(10)).toBe(true)
  })
})

describe('逻辑', () => {
  table([
    ['=IF(1>2,"y","n")', 'n'],
    ['=IF(TRUE,1)', 1],
    ['=IF(FALSE,1)', false],
    ['=IF(FALSE,1/0,2)', 2],
    ['=IF(0,1,2)', 2],
    ['=IF("x",1,2)', '#VALUE!'],
    ['=IF(B4,1,2)', 2],
    ['=IFS(A1>1,"a",A2>1,"b")', 'b'],
    ['=IFS(FALSE,1)', '#N/A'],
    ['=IFS(TRUE,1,1/0,2)', 1],
    ['=IFERROR(1/0,"z")', 'z'],
    ['=IFERROR(5,"z")', 5],
    ['=IFERROR(NA(),0)', 0],
    ['=IFNA(NA(),"n")', 'n'],
    ['=IFNA(1/0,"n")', '#DIV/0!'],
    ['=IFNA(3,"n")', 3],
    ['=SWITCH(2,1,"one",2,"two","other")', 'two'],
    ['=SWITCH(9,1,"one","other")', 'other'],
    ['=SWITCH(9,1,"one")', '#N/A'],
    ['=SWITCH("b","a",1,"B",2)', 2],
    ['=CHOOSE(2,"a","b","c")', 'b'],
    ['=CHOOSE(4,"a","b")', '#VALUE!'],
    ['=CHOOSE(1,"a",1/0)', 'a'],
    ['=AND(TRUE,1)', true],
    ['=AND(TRUE,0)', false],
    ['=AND(A1:A5)', true],
    ['=AND(C1:C3)', '#VALUE!'],
    ['=OR(FALSE,0)', false],
    ['=OR(FALSE,A1)', true],
    ['=XOR(TRUE,TRUE)', false],
    ['=XOR(TRUE,FALSE,TRUE,TRUE)', true],
    ['=NOT(0)', true],
    ['=NOT(A1)', false],
    ['=TRUE()', true],
    ['=FALSE()', false],
    ['=ISBLANK(B4)', true],
    ['=ISBLANK(B1)', false],
    ['=ISNUMBER(A1)', true],
    ['=ISNUMBER("1")', false],
    ['=ISNUMBER(H1)', true],
    ['=ISTEXT(C1)', true],
    ['=ISTEXT(A1)', false],
    ['=ISLOGICAL(B3)', true],
    ['=ISERROR(E1)', true],
    ['=ISERROR(A1)', false],
    ['=ISNA(NA())', true],
    ['=ISNA(E1)', false],
    ['=NA()', '#N/A'],
  ])
})

describe('查找', () => {
  table([
    ['=ROWS(A1:B5)', 5],
    ['=COLUMNS(A1:C5)', 3],
    ['=ROWS(A:A)', MAX_ROWS],
    ['=ROW()', 99],
    ['=ROW(B3)', 3],
    ['=COLUMN()', 26],
    ['=COLUMN(C1)', 3],
    ['=VLOOKUP("banana",C1:D3,2,FALSE)', 20],
    ['=VLOOKUP("BANANA",C1:D3,2,0)', 20],
    ['=VLOOKUP("b*",C1:D3,2,FALSE)', 20],
    ['=VLOOKUP("x",C1:D3,2,FALSE)', '#N/A'],
    ['=VLOOKUP(25,D1:D3,1,TRUE)', 20],
    ['=VLOOKUP(25,D1:D3,1)', 20],
    ['=VLOOKUP(99,D1:D3,1)', 30],
    ['=VLOOKUP(5,D1:D3,1,TRUE)', '#N/A'],
    ['=VLOOKUP("banana",C1:D3,3,FALSE)', '#REF!'],
    ['=VLOOKUP("banana",C1:D3,0,FALSE)', '#VALUE!'],
    ['=HLOOKUP("y",A10:C11,2,FALSE)', 2],
    ['=HLOOKUP("q",A10:C11,2,FALSE)', '#N/A'],
    ['=XLOOKUP("cherry",C1:C3,D1:D3)', 30],
    ['=XLOOKUP("no",C1:C3,D1:D3,"none")', 'none'],
    ['=XLOOKUP("no",C1:C3,D1:D3)', '#N/A'],
    ['=XLOOKUP(25,D1:D3,C1:C3,"",-1)', 'banana'],
    ['=XLOOKUP(25,D1:D3,C1:C3,"",1)', 'cherry'],
    ['=XLOOKUP("b*",C1:C3,D1:D3,"",2)', 20],
    ['=XLOOKUP("east",F1:F4,G1:G4,"",0,-1)', 300],
    ['=XLOOKUP("east",F1:F4,G1:G4)', 100],
    ['=XLOOKUP("y",A10:C10,A11:C11)', 2],
    ['=XLOOKUP("y",A10:C10,A11:B11)', '#VALUE!'],
    // 返回多行时不溢出，只取第一个
    ['=XLOOKUP("y",A10:C10,A11:C12)', 2],
    ['=MATCH("banana",C1:C3,0)', 2],
    ['=MATCH("b?nana",C1:C3,0)', 2],
    ['=MATCH("x",C1:C3,0)', '#N/A'],
    ['=MATCH(25,D1:D3,1)', 2],
    ['=MATCH(25,D1:D3)', 2],
    ['=MATCH(30,D1:D3)', 3],
    ['=MATCH(25,I1:I3,-1)', 1],
    ['=MATCH("z",A10:C10,0)', 3],
    ['=INDEX(D1:D3,2)', 20],
    ['=INDEX(C1:D3,3,2)', 30],
    ['=INDEX(C1:D3,4,1)', '#REF!'],
    ['=INDEX(A10:C10,2)', 'y'],
    ['=INDEX(A10:C10,1,3)', 'z'],
    ['=SUM(INDEX(C1:D3,0,2))', 60],
    ['=SUM(INDEX(A1:D5,2,0))', 22],
    ['=INDEX(C1:C3,MATCH(MAX(D1:D3),D1:D3,0))', 'cherry'],
  ])
})

describe('文字', () => {
  table([
    ['=LEN("abc")', 3],
    ['=LEN(12.5)', 4],
    ['=LEN("中文")', 2],
    ['=LEN(B4)', 0],
    ['=LEFT("hello",2)', 'he'],
    ['=LEFT("hello")', 'h'],
    ['=LEFT("hi",10)', 'hi'],
    ['=LEFT("hi",-1)', '#VALUE!'],
    ['=RIGHT("hello",3)', 'llo'],
    ['=RIGHT(12345,2)', '45'],
    ['=MID("hello",2,3)', 'ell'],
    ['=MID("hello",9,3)', ''],
    ['=MID("hello",0,1)', '#VALUE!'],
    ['=UPPER("aB")', 'AB'],
    ['=LOWER("aB")', 'ab'],
    ['=PROPER("hello wORLD")', 'Hello World'],
    ['=TRIM("  a   b  ")', 'a b'],
    ['=CONCAT(C1:C2,"!")', 'applebanana!'],
    ['=CONCATENATE("a",1,TRUE)', 'a1TRUE'],
    ['=TEXTJOIN(", ",TRUE,C1:C3,B4)', 'apple, banana, cherry'],
    ['=TEXTJOIN("-",FALSE,"a","","b")', 'a--b'],
    ['=SUBSTITUTE("a-b-c","-","+")', 'a+b+c'],
    ['=SUBSTITUTE("a-b-c","-","+",2)', 'a-b+c'],
    ['=SUBSTITUTE("aaa","a","")', ''],
    ['=REPT("ab",3)', 'ababab'],
    ['=REPT("x",0)', ''],
    ['=EXACT("a","A")', false],
    ['=EXACT("a","a")', true],
    ['=FIND("b","abcb")', 2],
    ['=FIND("b","abcb",3)', 4],
    ['=FIND("B","abc")', '#VALUE!'],
    ['=SEARCH("B","abc")', 2],
    ['=SEARCH("b?","abcb")', 2],
    ['=SEARCH("z","abc")', '#VALUE!'],
    ['=VALUE("12%")', 0.12],
    ['=VALUE("1,234.5")', 1234.5],
    ['=VALUE("abc")', '#VALUE!'],
    ['=TEXT(1234.567,"0.0")', '1234.6'],
    ['=TEXT(1234.5,"#,##0.00")', '1,234.50'],
    ['=TEXT(1234567,"#,##0")', '1,234,567'],
    ['=TEXT(0.5,"0%")', '50%'],
    ['=TEXT(0.256,"0.0%")', '25.6%'],
    ['=TEXT(7,"000")', '007'],
    ['=TEXT(-3.14159,"0.00")', '-3.14'],
    ['=TEXT(46363,"yyyy-mm-dd")', '2026-12-07'],
    ['=TEXT(46363,"m/d")', '12/7'],
    ['=TEXT(46363,"yyyy年m月d日")', '2026年12月7日'],
    ['=TEXT("abc","0.00")', 'abc'],
    ['=N(5)', 5],
    ['=N("x")', 0],
    ['=N(TRUE)', 1],
    ['=T("x")', 'x'],
    ['=T(5)', ''],
  ])
  it('TEXT 的格式（直接调用）', () => {
    expect(textFormat(0, '0.00')).toBe('0.00')
    expect(textFormat(1234.5, '$#,##0')).toBe('$1,235')
    expect(textFormat(46363, 'dd/mm/yyyy')).toBe('07/12/2026')
    expect(textFormat(46363, 'yy-m-d')).toBe('26-12-7')
  })
})

describe('日期', () => {
  table([
    ['=DATE(2026,12,7)', 46363],
    ['=DATE(2026,13,1)', 46388],
    ['=DATE(2026,1,0)', 46022],
    ['=DATE(26,1,1)', serialOf(1926, 1, 1)],
    ['=YEAR(46363)', 2026],
    ['=MONTH(46363)', 12],
    ['=DAY(46363)', 7],
    ['=YEAR(H1)', 2026],
    ['=MONTH(H2)', 1],
    ['=DAY("2026-03-05")', 5],
    ['=YEAR("x")', '#VALUE!'],
    ['=WEEKDAY(46363)', 2],
    ['=WEEKDAY(46363,2)', 1],
    ['=WEEKDAY(46363,3)', 0],
    ['=WEEKDAY(46363,9)', '#NUM!'],
    ['=EDATE(DATE(2026,1,31),1)', serialOf(2026, 2, 28)],
    ['=EDATE(46363,-1)', serialOf(2026, 11, 7)],
    ['=EOMONTH(DATE(2026,2,10),0)', serialOf(2026, 2, 28)],
    ['=EOMONTH(46363,1)', serialOf(2027, 1, 31)],
    ['=DAYS("2026-12-07","2026-12-01")', 6],
    ['=DAYS(H2,H1)', 55],
    ['=DATEVALUE("2026/1/5")', serialOf(2026, 1, 5)],
    ['=DATEVALUE("x")', '#VALUE!'],
    ['=TODAY()', 46363],
    ['=NOW()', 46363 + 15.5 / 24],
    ['=TODAY()-H1', 0],
  ])
})

describe('每个函数都有用例', () => {
  it('FUNCTION_NAMES 里的函数都在上面出现过', async () => {
    const src = (await import('node:fs')).readFileSync(new URL(import.meta.url), 'utf8')
    const missing = FUNCTION_NAMES.filter((n) => !src.includes(`${n}(`))
    expect(missing).toEqual([])
  })
  it('functionsIn 列出公式里用到的函数', () => {
    expect([...functionsIn('SUM(A1, xlookup(1,A:A,B:B)) + IF(1,2,3)')].sort()).toEqual(['IF', 'SUM', 'XLOOKUP'])
  })
})

describe('引用的改写', () => {
  it('refText：写回引用（带 $、表名按需加引号、范围的角对齐）', () => {
    const r = (s) => refText(lex(s).find((x) => x.t === 'ref'))
    expect(r('b3')).toBe('B3')
    expect(r('$a$1:b$2')).toBe('$A$1:B$2')
    expect(r('B3:A1')).toBe('A1:B3')
    expect(r('$B3:A$1')).toBe('A$1:$B3')
    expect(r("'Data'!A1")).toBe('Data!A1')
    expect(r("'My sheet'!A1")).toBe("'My sheet'!A1")
    expect(r('明细!b:b')).toBe('明细!B:B')
    expect(quoteSheet('Q1')).toBe("'Q1'")
    expect(quoteSheet('Sheet1')).toBe('Sheet1')
    expect(quoteSheet("It's")).toBe("'It''s'")
    expect(quoteSheet('预算总表')).toBe('预算总表')
  })
  it('shiftFormula：复制、填充时相对引用跟着挪，$ 的不动', () => {
    expect(shiftFormula('A1+$B$2+C$3+$D4', 2, 1)).toBe('B3+$B$2+D$3+$D6')
    expect(shiftFormula('SUM(A1:A3)', 1, 0)).toBe('SUM(A2:A4)')
    expect(shiftFormula('SUM(B:B)', 5, 1)).toBe('SUM(C:C)')
    expect(shiftFormula('Data!A1&"A1"', 1, 0)).toBe('Data!A2&"A1"')
    expect(shiftFormula('A1', -1, 0)).toBe('#REF!')
    expect(shiftFormula('SUM(A1:A3)', -1, 0)).toBe('SUM(#REF!)')
    // 范围的角按行、列分别对齐（$ 跟着各自的行、列走），意思不变
    expect(shiftFormula('B2:$B$2', 1, 0)).toBe('B$2:$B3')
  })
  it('adjustFormula：插入行列，后面的引用往后挪；范围跨过插入点就变大', () => {
    const ins = (f, at, n = 1, axis = 'row', sheet = 'S') => adjustFormula(f, { sheet, axis, at, n }, 'S')
    expect(ins('A5', 2)).toBe('A6')
    expect(ins('A2', 2)).toBe('A2')
    expect(ins('A3', 2)).toBe('A4')
    expect(ins('$A$5', 2)).toBe('$A$6')
    expect(ins('SUM(A1:A10)', 4, 3)).toBe('SUM(A1:A13)')
    expect(ins('SUM(A5:A10)', 0)).toBe('SUM(A6:A11)')
    expect(ins('SUM(A:A)', 2)).toBe('SUM(A:A)')
    expect(ins('C1+D1', 3, 1, 'col')).toBe('C1+E1')
    expect(ins('SUM(B2:F2)', 3, 2, 'col')).toBe('SUM(B2:H2)')
    // 别的表上插的行，只改指向那张表的引用
    expect(ins('A5+Data!A5', 2, 1, 'row', 'Data')).toBe('A5+Data!A6')
  })
  it('adjustFormula：删除行列，指向被删格子的引用变成 #REF!，范围缩小', () => {
    const del = (f, at, n = 1, axis = 'row') => adjustFormula(f, { sheet: 'S', axis, at, n: -n }, 'S')
    expect(del('A5', 2)).toBe('A4')
    expect(del('A3', 2)).toBe('#REF!')
    expect(del('A3+1', 2)).toBe('#REF!+1')
    expect(del('SUM(A1:A10)', 2, 3)).toBe('SUM(A1:A7)')
    expect(del('SUM(A3:A4)', 2, 2)).toBe('SUM(#REF!)')
    expect(del('SUM(A3:A6)', 1, 3)).toBe('SUM(A2:A3)')
    expect(del('E1', 1, 2, 'col')).toBe('C1')
    expect(del('B1', 1, 2, 'col')).toBe('#REF!')
    expect(ev('=#REF!+1')).toBe('#REF!')
  })
  it('改表名、删表', () => {
    expect(renameSheetIn("Data!A1+'Data'!B2+data!C3+Other!A1", 'Data', 'My data')).toBe("'My data'!A1+'My data'!B2+'My data'!C3+Other!A1")
    expect(renameSheetIn('Q!A1', 'Q', '明细')).toBe('明细!A1')
    expect(dropSheetIn('Data!A1+A1+SUM(Data!B:B)', 'Data')).toBe('#REF!+A1+SUM(#REF!)')
  })
  it('mapRefs 能改每个引用；refsOf 列出所有引用', () => {
    expect(mapRefs('A1+B2', (r) => ({ ...r, c1: r.c1 + 1, c2: r.c2 + 1 }))).toBe('B1+C2')
    expect(refsOf('SUM(A1:B2)+Data!C3').map((r) => [r.sheet, r.r1, r.c1, r.r2, r.c2])).toEqual([
      [null, 0, 0, 1, 1],
      ['Data', 2, 2, 2, 2],
    ])
  })
  it('normalizeFormula：函数名大写、引用规范，字符串原样', () => {
    expect(normalizeFormula('sum(a1:b2)+if(true,"abc",#n/a)')).toBe('SUM(A1:B2)+IF(TRUE,"abc",#N/A)')
    expect(normalizeFormula("'明细'!b2 * 2")).toBe('明细!B2 * 2')
    expect(normalizeFormula('x + "sum(a1)"')).toBe('x + "sum(a1)"')
  })
})
