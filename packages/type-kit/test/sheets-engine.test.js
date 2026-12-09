// 表格类型的计算引擎：整本加载、改动后只重算受影响的格子（依赖图）、范围和整列的依赖、跨表、循环引用、
// 算的顺序、很深的链不爆栈、大表的速度。
import { describe, expect, it } from 'vitest'
import { Engine } from '../../../types/sheets/engine.js'
import { FErr, parseAddr } from '../../../types/sheets/formula.js'

const clone = (x) => JSON.parse(JSON.stringify(x))
const val = (e, sheet, a) => {
  const p = parseAddr(a)
  const v = e.value(sheet, p.r, p.c)
  return v instanceof FErr ? v.code : v
}
const wb1 = (cells, more = []) => ({ sheets: [{ id: 's', name: 'S', cells }, ...more] })

describe('加载和查询', () => {
  it('值、公式、空格子', () => {
    const e = new Engine()
    const r = e.load(wb1({ A1: { v: 2 }, A2: { f: 'A1*3' }, A3: { v: 'x' }, A4: { s: { bold: true } } }))
    expect(r.full).toBe(true)
    expect(val(e, 's', 'A1')).toBe(2)
    expect(val(e, 's', 'A2')).toBe(6)
    expect(val(e, 's', 'A3')).toBe('x')
    expect(val(e, 's', 'A4')).toBeNull()
    expect(val(e, 's', 'Z9')).toBeNull()
    expect(e.value('nope', 0, 0)).toBeNull()
    expect(e.node('s', 1, 0).f).toBe('A1*3')
  })
  it('ISO 日期字符串是日期（序号），fmt 为 text 时还是文字；DATE() 的结果默认按日期显示', () => {
    const e = new Engine()
    e.load(wb1({ A1: { v: '2026-12-07' }, A2: { v: '2026-12-07', s: { fmt: 'text' } }, A3: { f: 'DATE(2027,1,1)' }, A4: { f: 'A1+1' }, A5: { f: 'A1*1' } }))
    expect(val(e, 's', 'A1')).toBe(46363)
    expect(e.node('s', 0, 0).date).toBe(true)
    expect(val(e, 's', 'A2')).toBe('2026-12-07')
    expect(val(e, 's', 'A3')).toBe(46388)
    expect(e.node('s', 2, 0).date).toBe(true)
    expect(val(e, 's', 'A4')).toBe(46364)
  })
  it('公式写错：#ERROR!，带说明', () => {
    const e = new Engine()
    e.load(wb1({ A1: { f: 'SUM(1,' } }))
    expect(val(e, 's', 'A1')).toBe('#ERROR!')
    expect(e.node('s', 0, 0).perr).toBeTruthy()
  })
})

describe('增量重算', () => {
  const base = () =>
    wb1({
      A1: { v: 1 },
      A2: { v: 2 },
      A3: { f: 'A1+A2' },
      A4: { f: 'A3*10' },
      B1: { v: 100 },
      B2: { f: 'B1+1' },
      C1: { f: 'SUM(A1:A2)' },
    })

  it('改一个值：只重算依赖它的格子', () => {
    const e = new Engine()
    const wb = base()
    e.load(wb)
    expect(val(e, 's', 'A4')).toBe(30)
    const next = clone(wb)
    next.sheets[0].cells.A1 = { v: 5 }
    const r = e.sync(next)
    expect(r.full).toBe(false)
    expect(val(e, 's', 'A3')).toBe(7)
    expect(val(e, 's', 'A4')).toBe(70)
    expect(val(e, 's', 'C1')).toBe(7)
    expect(val(e, 's', 'B2')).toBe(101)
    // A3、A4、C1 重算了，B2 没动
    expect(r.evaluated).toBe(3)
  })
  it('没改动：什么都不算', () => {
    const e = new Engine()
    const wb = base()
    e.load(wb)
    expect(e.sync(clone(wb)).evaluated).toBe(0)
  })
  it('改公式、删格子、加格子', () => {
    const e = new Engine()
    const wb = base()
    e.load(wb)
    const n1 = clone(wb)
    n1.sheets[0].cells.A3 = { f: 'A1-A2' }
    e.sync(n1)
    expect(val(e, 's', 'A4')).toBe(-10)
    const n2 = clone(n1)
    delete n2.sheets[0].cells.A2
    e.sync(n2)
    expect(val(e, 's', 'A3')).toBe(1)
    expect(val(e, 's', 'C1')).toBe(1)
    const n3 = clone(n2)
    n3.sheets[0].cells.A2 = { v: 40 }
    n3.sheets[0].cells.D1 = { f: 'A2/2' }
    e.sync(n3)
    expect(val(e, 's', 'D1')).toBe(20)
    expect(val(e, 's', 'A4')).toBe(-390)
  })
  it('公式引用的空格子后来有了值', () => {
    const e = new Engine()
    const wb = wb1({ A1: { f: 'Z50*2' }, A2: { f: 'SUM(Z1:Z100)' }, A3: { f: 'COUNTA(Z:Z)' } })
    e.load(wb)
    expect(val(e, 's', 'A1')).toBe(0)
    const n = clone(wb)
    n.sheets[0].cells.Z50 = { v: 21 }
    e.sync(n)
    expect(val(e, 's', 'A1')).toBe(42)
    expect(val(e, 's', 'A2')).toBe(21)
    expect(val(e, 's', 'A3')).toBe(1)
  })
  it('只改样式不重算', () => {
    const e = new Engine()
    const wb = base()
    e.load(wb)
    const n = clone(wb)
    n.sheets[0].cells.A1.s = { bold: true }
    expect(e.sync(n).evaluated).toBe(0)
    // 但改成 text 格式会把日期字符串变回文字
    const w2 = wb1({ A1: { v: '2026-12-07' }, A2: { f: 'A1+1' } })
    e.load(w2)
    const n2 = clone(w2)
    n2.sheets[0].cells.A1.s = { fmt: 'text' }
    e.sync(n2)
    expect(val(e, 's', 'A1')).toBe('2026-12-07')
    expect(val(e, 's', 'A2')).toBe(46364)
  })
  it('宽范围（≥ 32 列）和整列、整行的依赖', () => {
    const e = new Engine()
    const wb = wb1({ A1: { f: 'SUM(B2:AZ2)' }, A2: { f: 'SUM(C:C)' }, A3: { f: 'SUM(5:5)' } })
    e.load(wb)
    const n = clone(wb)
    Object.assign(n.sheets[0].cells, { AX2: { v: 3 }, C900: { v: 4 }, Q5: { v: 5 } })
    e.sync(n)
    expect(val(e, 's', 'A1')).toBe(3)
    expect(val(e, 's', 'A2')).toBe(4)
    expect(val(e, 's', 'A3')).toBe(5)
  })
})

describe('跨表', () => {
  const two = () => ({
    sheets: [
      { id: 'a', name: '总表', cells: { A1: { f: '明细!A1+明细!A2' }, A2: { f: "SUM('明细'!B:B)" } } },
      { id: 'b', name: '明细', cells: { A1: { v: 1 }, A2: { v: 2 }, B5: { v: 10 } } },
    ],
  })
  it('引用别的表；那边改了这边跟着变', () => {
    const e = new Engine()
    const wb = two()
    e.load(wb)
    expect(val(e, 'a', 'A1')).toBe(3)
    expect(val(e, 'a', 'A2')).toBe(10)
    const n = clone(wb)
    n.sheets[1].cells.A1 = { v: 10 }
    n.sheets[1].cells.B6 = { v: 5 }
    const r = e.sync(n)
    expect(r.full).toBe(false)
    expect(val(e, 'a', 'A1')).toBe(12)
    expect(val(e, 'a', 'A2')).toBe(15)
  })
  it('改表名、加表、删表：整本重算，表名对不上的引用 #REF!', () => {
    const e = new Engine()
    const wb = two()
    e.load(wb)
    const n = clone(wb)
    n.sheets[1].name = '数据'
    expect(e.sync(n).full).toBe(true)
    expect(val(e, 'a', 'A1')).toBe('#REF!')
    const n2 = clone(n)
    n2.sheets[0].cells.A1 = { f: '数据!A1*2' }
    e.sync(n2)
    expect(val(e, 'a', 'A1')).toBe(2)
    const n3 = clone(n2)
    n3.sheets.pop()
    e.sync(n3)
    expect(val(e, 'a', 'A1')).toBe('#REF!')
  })
  it('表名不分大小写', () => {
    const e = new Engine()
    e.load({ sheets: [{ id: 'a', name: 'A', cells: { A1: { f: 'data!A1' } } }, { id: 'b', name: 'Data', cells: { A1: { v: 3 } } }] })
    expect(val(e, 'a', 'A1')).toBe(3)
  })
})

describe('循环引用', () => {
  it('自己引用自己、两格互相引用、三格成环：#CYCLE!；依赖环的格子也是 #CYCLE!', () => {
    const e = new Engine()
    const wb = wb1({
      A1: { f: 'A1+1' },
      B1: { f: 'B2' },
      B2: { f: 'B1' },
      C1: { f: 'C2+1' },
      C2: { f: 'C3+1' },
      C3: { f: 'C1+1' },
      D1: { f: 'C1*2' },
      E1: { f: 'SUM(E1:E5)' },
      F1: { v: 1 },
      F2: { f: 'F1+1' },
    })
    e.load(wb)
    for (const a of ['A1', 'B1', 'B2', 'C1', 'C2', 'C3', 'D1', 'E1']) expect(val(e, 's', a), a).toBe('#CYCLE!')
    expect(val(e, 's', 'F2')).toBe(2)
    // IFERROR 接得住
    const n = clone(wb)
    n.sheets[0].cells.G1 = { f: 'IFERROR(D1,"cycle")' }
    e.sync(n)
    expect(val(e, 's', 'G1')).toBe('cycle')
  })
  it('拆掉环以后恢复正常', () => {
    const e = new Engine()
    const wb = wb1({ A1: { f: 'A2+1' }, A2: { f: 'A1+1' }, A3: { f: 'A1*10' } })
    e.load(wb)
    expect(val(e, 's', 'A3')).toBe('#CYCLE!')
    const n = clone(wb)
    n.sheets[0].cells.A2 = { v: 5 }
    e.sync(n)
    expect(val(e, 's', 'A1')).toBe(6)
    expect(val(e, 's', 'A3')).toBe(60)
  })
  it('改动造出新的环', () => {
    const e = new Engine()
    const wb = wb1({ A1: { v: 1 }, A2: { f: 'A1+1' } })
    e.load(wb)
    const n = clone(wb)
    n.sheets[0].cells.A1 = { f: 'A2+1' }
    e.sync(n)
    expect(val(e, 's', 'A1')).toBe('#CYCLE!')
    expect(val(e, 's', 'A2')).toBe('#CYCLE!')
  })
  it('跨表成环', () => {
    const e = new Engine()
    e.load({ sheets: [{ id: 'a', name: 'A', cells: { A1: { f: 'B!A1' } } }, { id: 'b', name: 'B', cells: { A1: { f: 'A!A1' } } }] })
    expect(val(e, 'a', 'A1')).toBe('#CYCLE!')
    expect(val(e, 'b', 'A1')).toBe('#CYCLE!')
  })
  it('IF 没走到的分支里的“环”：照样按依赖算环（和 Google 表格一样，保守）', () => {
    const e = new Engine()
    e.load(wb1({ A1: { f: 'IF(FALSE,A2,1)' }, A2: { f: 'A1' } }))
    expect(val(e, 's', 'A1')).toBe('#CYCLE!')
  })
})

describe('算的顺序', () => {
  it('不管格子在文件里的先后，先算被引用的', () => {
    const cells = {}
    // 反着排：Z1 依赖 Y1 … 依赖 A1
    for (let c = 25; c >= 1; c--) cells[String.fromCharCode(65 + c) + '1'] = { f: String.fromCharCode(64 + c) + '1+1' }
    cells.A1 = { v: 0 }
    const e = new Engine()
    e.load(wb1(cells))
    expect(val(e, 's', 'Z1')).toBe(25)
  })
  it('菱形依赖：每个格子算一次，结果对', () => {
    const e = new Engine()
    const wb = wb1({ A1: { v: 1 }, B1: { f: 'A1*2' }, C1: { f: 'A1*3' }, D1: { f: 'B1+C1' }, E1: { f: 'D1+B1' } })
    e.load(wb)
    expect(val(e, 's', 'E1')).toBe(7)
    const n = clone(wb)
    n.sheets[0].cells.A1 = { v: 2 }
    const r = e.sync(n)
    expect(val(e, 's', 'E1')).toBe(14)
    expect(r.evaluated).toBe(4)
  })
  it('很深的链（1 万层）不爆栈', () => {
    const cells = { A1: { v: 1 } }
    for (let r = 2; r <= 10000; r++) cells['A' + r] = { f: `A${r - 1}+1` }
    const e = new Engine()
    e.load(wb1(cells))
    expect(val(e, 's', 'A10000')).toBe(10000)
    const n = wb1({ ...cells, A1: { v: 101 } })
    const r = e.sync(n)
    expect(val(e, 's', 'A10000')).toBe(10100)
    expect(r.evaluated).toBe(9999)
  })
  it('很长的环（5000 格）也不爆栈', () => {
    const cells = { A1: { f: 'A5000+1' } }
    for (let r = 2; r <= 5000; r++) cells['A' + r] = { f: `A${r - 1}+1` }
    const e = new Engine()
    e.load(wb1(cells))
    expect(val(e, 's', 'A2500')).toBe('#CYCLE!')
  })
})

describe('TODAY / NOW', () => {
  it('用给定的“现在”', () => {
    const e = new Engine({ now: new Date(2026, 11, 7, 12, 0) })
    e.load(wb1({ A1: { f: 'TODAY()' }, A2: { f: 'NOW()-TODAY()' } }))
    expect(val(e, 's', 'A1')).toBe(46363)
    expect(val(e, 's', 'A2')).toBeCloseTo(0.5, 9)
  })
})

describe('速度', () => {
  /** rows 行 × 5 列的数，加 F 列的公式（每 10 行一个整列 SUMIF） */
  const big = (rows) => {
    const cells = {}
    for (let r = 2; r <= rows + 1; r++) {
      cells['A' + r] = { v: r }
      cells['B' + r] = { v: (r * 7) % 13 }
      cells['C' + r] = { v: ((r * 37) % 1000) / 10 }
      cells['D' + r] = { v: 'g' + (r % 20) }
      cells['E' + r] = { v: `2027-0${(r % 9) + 1}-1${r % 9}` }
      cells['F' + r] = { f: r % 10 === 0 ? `SUMIF(D:D,D${r},B:B)*C${r}` : `B${r}*C${r}` }
    }
    return { sheets: [{ id: 'd', name: 'Data', cells }, { id: 's', name: 'Sum', cells: { A1: { f: 'SUM(Data!F:F)' }, A2: { f: 'AVERAGE(Data!C:C)' } } }] }
  }
  it('1 万个数 + 2000 个公式：加载算完 < 1 秒，改一个数增量重算 < 100 毫秒', () => {
    const wb = big(2000)
    const e = new Engine()
    const t0 = performance.now()
    e.load(wb)
    const load = performance.now() - t0
    expect(load).toBeLessThan(1000)
    expect(typeof val(e, 's', 'A1')).toBe('number')
    // 改五次取最快的一次：CI 的共享机器偶尔一次 GC 或没热起来就超过 100 毫秒（平时 40–70）
    let inc = Infinity
    let r
    for (let i = 0; i < 5; i++) {
      const n = clone(wb)
      n.sheets[0].cells.B500 = { v: 90 + i }
      const t1 = performance.now()
      r = e.sync(n)
      inc = Math.min(inc, performance.now() - t1)
      // B500 → F500、所有 SUMIF(…,B:B) 的格子、总和
      expect(r.evaluated).toBeLessThan(250)
    }
    expect(inc).toBeLessThan(100)
    console.log(`加载 ${load.toFixed(1)} ms，改一格 ${inc.toFixed(1)} ms（重算 ${r.evaluated} 格）`)
  })
  it('5 万个数 + 1 万个公式：加载算完 < 2 秒', () => {
    const e = new Engine()
    const t0 = performance.now()
    e.load(big(10000))
    expect(performance.now() - t0).toBeLessThan(2000)
  })
})
