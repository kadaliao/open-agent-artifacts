// 表格类型的工作簿：读文件（坏文件、不合格式的部分）、写文件（一格一行、顺序固定）、改格子和样式、
// 表的增删改名移动复制、插删行列（引用、行高列宽、合并、冻结跟着动）、合并、填充柄、复制粘贴、
// 和 Excel / Google 表格互通的 TSV / HTML、CSV、排序、两个人同时改的合并。
import { describe, expect, it } from 'vitest'
import { merge3 } from '../src/kit.js'
import {
  addSheet,
  BadFile,
  cellAt,
  cellsIn,
  clearRange,
  copyBlock,
  deleteCols,
  deleteRows,
  deleteSheet,
  duplicateSheet,
  expandToMerges,
  fillRange,
  fillSeries,
  insertCols,
  insertRows,
  mergeAt,
  mergeRange,
  moveSheet,
  normalize,
  parseHTML,
  parseTSV,
  pasteBlock,
  renameSheet,
  serialize,
  setCell,
  setStyle,
  sortRange,
  toCSV,
  toHTML,
  toTSV,
  unmergeRange,
  uniqueName,
  usedBounds,
  validSheetName,
} from '../../../types/sheets/workbook.js'
import { Engine } from '../../../types/sheets/engine.js'
import { parseAddr } from '../../../types/sheets/formula.js'

const clone = (x) => JSON.parse(JSON.stringify(x))
const g = (r1, c1, r2 = r1, c2 = c1) => ({ r1, c1, r2, c2 })
const book = (cells = {}, extra = {}) => ({ title: 'T', sheets: [{ id: 's1', name: 'Sheet1', cells, ...extra }] })

describe('读文件', () => {
  it('合格式的文件原样读出来，没有问题', () => {
    const wb = {
      title: '预算',
      locale: 'zh-CN',
      sheets: [
        { id: 'a', name: '总表', cols: { A: { width: 120 } }, rows: { 1: { height: 32 } }, freeze: { rows: 1, cols: 1 }, merges: ['A10:C10'], cells: { A1: { v: '部门', s: { bold: true, bg: '#f1f1ef' } }, B2: { f: 'SUM(明细!B:B)', s: { fmt: 'currency:CNY:0' } } } },
        { id: 'b', name: '明细', cells: { B1: { v: 1 }, B2: { v: true }, A3: { v: '2026-12-07', s: { fmt: 'date' } } } },
      ],
    }
    const { wb: out, problems } = normalize(JSON.stringify(wb))
    expect(problems).toEqual([])
    expect(out).toEqual(wb)
  })
  it('不是 JSON、不是对象、没有 sheets：BadFile（带原文）', () => {
    for (const bad of ['{', '[1]', '"x"', '{"title":"x"}', '{"sheets":{}}']) {
      expect(() => normalize(bad), bad).toThrow(BadFile)
    }
    try {
      normalize('{oops')
    } catch (e) {
      expect(e.raw).toBe('{oops')
      expect(e.message).toMatch(/JSON/)
    }
  })
  it('不合格式的部分跳过、记下问题，其余照常', () => {
    const { wb, problems } = normalize({
      extra: 1,
      locale: 'not a locale!',
      sheets: [
        {
          id: 'bad id!',
          name: 'a/b',
          junk: true,
          cols: { A: { width: 5 }, '1': { width: 10 }, B: { width: 'x' } },
          rows: { 0: { height: 10 }, 2: { height: 5000 } },
          freeze: { rows: 99, cols: -1 },
          merges: ['A1:B2', 'B2:C3', 'Q9', 'A5:A5'],
          cells: {
            a1: { v: 1 },
            A0: { v: 1 },
            B1: { v: 1, f: 'A1' },
            C1: { v: null },
            D1: { v: [1] },
            E1: { f: '' },
            F1: { f: '=SUM(1,2)' },
            G1: { v: 'x', s: { bold: 'yes', color: 'red', bg: '#FFF000', align: 'middle', fmt: 'money', italic: true } },
            H1: 7,
            I1: { v: 2, z: 1 },
          },
        },
        { id: 'bad id!', name: 'Sheet1', cells: {} },
        { id: 'c', name: 'sheet1', cells: [] },
        'nope',
      ],
    })
    expect(problems.length).toBeGreaterThan(10)
    const s = wb.sheets[0]
    expect(s.id).toBe('s1')
    expect(s.name).toBe('a b')
    expect(s.cols).toEqual({ A: { width: 16 } })
    expect(s.rows).toEqual({ 2: { height: 1000 } })
    expect(s.freeze).toEqual({ rows: 20 })
    expect(s.merges).toEqual(['A1:B2'])
    expect(s.cells.B1).toEqual({ f: 'A1' })
    expect(s.cells.F1).toEqual({ f: 'SUM(1,2)' })
    expect(s.cells.G1).toEqual({ v: 'x', s: { bg: '#fff000', italic: true } })
    expect(s.cells.I1).toEqual({ v: 2 })
    expect(s.cells.A1).toEqual({ v: 1 })
    for (const k of ['A0', 'C1', 'D1', 'E1', 'H1']) expect(s.cells[k], k).toBeUndefined()
    expect(wb.sheets.map((x) => x.id)).toEqual(['s1', 's2', 'c'])
    expect(wb.sheets.map((x) => x.name)).toEqual(['a b', 'Sheet1', 'sheet1 (2)'])
    expect(problems.some((p) => p.includes('"sheet1" is taken'))).toBe(true)
    expect(wb.sheets[2].cells).toEqual({})
    expect(wb.locale).toBeUndefined()
  })
  it('一张表都没有：补一张空表', () => {
    expect(normalize('{"sheets":[]}').wb.sheets).toEqual([{ id: 's1', name: 'Sheet1', cells: {} }])
  })
})

describe('写文件', () => {
  const wb = {
    title: 'T',
    sheets: [
      { id: 'a', name: 'A', cols: { C: { width: 50 }, A: { width: 90 } }, freeze: { rows: 1 }, cells: { B2: { s: { fmt: 'number', bold: true }, v: 3 }, A1: { v: 'x' }, A10: { f: 'SUM(B:B)' }, A2: { v: 1 } } },
      { id: 'b', name: 'B', cells: {} },
    ],
  }
  const text = serialize(wb)
  it('一格一行，按行再按列排；表的设置各一行；键的顺序固定', () => {
    expect(text).toBe(
      [
        '{',
        '  "title": "T",',
        '  "sheets": [',
        '    {',
        '      "id": "a",',
        '      "name": "A",',
        '      "cols": { "A": { "width": 90 }, "C": { "width": 50 } },',
        '      "freeze": { "rows": 1 },',
        '      "cells": {',
        '        "A1": { "v": "x" },',
        '        "A2": { "v": 1 },',
        '        "B2": { "v": 3, "s": { "bold": true, "fmt": "number" } },',
        '        "A10": { "f": "SUM(B:B)" }',
        '      }',
        '    },',
        '    {',
        '      "id": "b",',
        '      "name": "B",',
        '      "cells": {}',
        '    }',
        '  ]',
        '}',
        '',
      ].join('\n'),
    )
  })
  it('读回来一样；再写一遍一字不差', () => {
    const back = normalize(text)
    expect(back.problems).toEqual([])
    expect(serialize(back.wb)).toBe(text)
  })
  it('文字里的引号、换行、中文都转义正确', () => {
    const t = serialize(book({ A1: { v: '他说 "好"\n第二行' } }))
    expect(normalize(t).wb.sheets[0].cells.A1.v).toBe('他说 "好"\n第二行')
  })
})

describe('改格子、样式', () => {
  it('setCell：值和公式互换，样式合并，null 清内容留样式', () => {
    const sh = book().sheets[0]
    setCell(sh, 0, 0, { v: 5 })
    expect(sh.cells.A1).toEqual({ v: 5 })
    setCell(sh, 0, 0, { f: 'B1*2' })
    expect(sh.cells.A1).toEqual({ f: 'B1*2' })
    setCell(sh, 0, 0, { s: { bold: true } })
    expect(sh.cells.A1).toEqual({ f: 'B1*2', s: { bold: true } })
    setCell(sh, 0, 0, { s: { bold: undefined, italic: true } })
    expect(sh.cells.A1).toEqual({ f: 'B1*2', s: { italic: true } })
    setCell(sh, 0, 0, null)
    expect(sh.cells.A1).toEqual({ s: { italic: true } })
    setCell(sh, 0, 0, { s: { italic: false } })
    expect(sh.cells.A1).toBeUndefined()
    setCell(sh, 1, 1, { v: '' })
    expect(sh.cells.B2).toBeUndefined()
  })
  it('setStyle 一片；整列这种大范围只改已有的格子', () => {
    const sh = book({ A1: { v: 1 }, A500: { v: 2 } }).sheets[0]
    setStyle(sh, g(0, 0, 1, 1), { bg: '#fbf3db' })
    expect(Object.keys(sh.cells).sort()).toEqual(['A1', 'A2', 'A500', 'B1', 'B2'])
    setStyle(sh, g(0, 0, 99998, 0), { bold: true })
    expect(sh.cells.A500).toEqual({ v: 2, s: { bold: true } })
    expect(sh.cells.A3).toBeUndefined()
  })
  it('clearRange：清内容 / 全清', () => {
    const sh = book({ A1: { v: 1, s: { bold: true } }, A2: { f: 'A1' }, B1: { v: 'x' } }).sheets[0]
    clearRange(sh, g(0, 0, 1, 0), 'contents')
    expect(sh.cells).toEqual({ A1: { s: { bold: true } }, B1: { v: 'x' } })
    clearRange(sh, g(0, 0, 0, 1), 'all')
    expect(sh.cells).toEqual({})
  })
  it('usedBounds、cellsIn、cellAt', () => {
    const sh = book({ B3: { v: 1 }, D2: { v: 2 } }).sheets[0]
    expect(usedBounds(sh)).toEqual({ maxRow: 2, maxCol: 3 })
    expect(usedBounds(book().sheets[0])).toEqual({ maxRow: -1, maxCol: -1 })
    expect(cellsIn(sh, g(0, 0, 2, 2)).map((x) => x[2])).toEqual(['B3'])
    expect(cellAt(sh, 1, 3)).toEqual({ v: 2 })
  })
})

describe('表', () => {
  const two = () => ({
    sheets: [
      { id: 'a', name: '总表', cells: { A1: { f: '明细!A1*2' }, A2: { f: "'明细'!B:B" }, A3: { f: 'A1' } } },
      { id: 'b', name: '明细', cells: { A1: { v: 1 }, A2: { f: '明细!A1+A1' } } },
    ],
  })
  it('表名校验', () => {
    const wb = two()
    expect(validSheetName(wb, '')).toBe('empty')
    expect(validSheetName(wb, 'x'.repeat(32))).toBe('long')
    expect(validSheetName(wb, 'a/b')).toBe('chars')
    expect(validSheetName(wb, "'q")).toBe('chars')
    expect(validSheetName(wb, '明细')).toBe('taken')
    expect(validSheetName(wb, '明细', 'b')).toBeNull()
    expect(validSheetName(wb, 'New')).toBeNull()
    expect(uniqueName(wb, '明细')).toBe('明细 (2)')
  })
  it('加表：名字不重复，放在指定的表后面', () => {
    const wb = two()
    const s = addSheet(wb, '总表', 'a')
    expect(s.name).toBe('总表 (2)')
    expect(wb.sheets.map((x) => x.id)).toEqual(['a', s.id, 'b'])
    expect(s.id).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
  })
  it('改表名：所有公式里的表名跟着改（需要时加引号）', () => {
    const wb = two()
    expect(renameSheet(wb, 'b', 'Q1 data')).toBe(true)
    expect(wb.sheets[0].cells.A1.f).toBe("'Q1 data'!A1*2")
    expect(wb.sheets[0].cells.A2.f).toBe("'Q1 data'!B:B")
    expect(wb.sheets[1].cells.A2.f).toBe("'Q1 data'!A1+A1")
    expect(renameSheet(wb, 'b', '总表')).toBe(false)
  })
  it('删表：指向它的引用变 #REF!；最后一张删不掉', () => {
    const wb = two()
    expect(deleteSheet(wb, 'b')).toBe(true)
    expect(wb.sheets[0].cells.A1.f).toBe('#REF!*2')
    expect(wb.sheets[0].cells.A3.f).toBe('A1')
    expect(deleteSheet(wb, 'a')).toBe(false)
  })
  it('移动、复制（复制的表里写了自己表名的引用指向副本）', () => {
    const wb = two()
    moveSheet(wb, 'b', 0)
    expect(wb.sheets.map((x) => x.id)).toEqual(['b', 'a'])
    const copy = duplicateSheet(wb, 'b', ' 副本')
    expect(copy.name).toBe('明细 副本')
    expect(copy.cells.A2.f).toBe('明细 副本!A1+A1'.replace('明细 副本', "'明细 副本'"))
    expect(wb.sheets.map((x) => x.name)).toEqual(['明细', '明细 副本', '总表'])
  })
})

describe('插删行列', () => {
  const wb0 = () => ({
    sheets: [
      {
        id: 'a',
        name: 'A',
        cols: { B: { width: 150 }, D: { width: 60 } },
        rows: { 3: { height: 40 } },
        freeze: { rows: 2, cols: 1 },
        merges: ['A5:B6', 'D1:D3'],
        cells: { A1: { v: 'h' }, A2: { v: 1 }, A3: { v: 2 }, A4: { f: 'SUM(A2:A3)' }, B4: { f: 'A3*2' }, C1: { f: 'SUM(A:A)' } },
      },
      { id: 'b', name: 'B', cells: { A1: { f: 'A!A3+A!A4' }, A2: { f: 'A3' } } },
    ],
  })
  it('插入行：格子、公式（本表和别的表）、行高、合并、冻结都跟着挪', () => {
    const wb = wb0()
    insertRows(wb, 'a', 2, 2) // 在第 3 行上方插 2 行
    const s = wb.sheets[0]
    expect(s.cells.A3).toBeUndefined()
    expect(s.cells.A5).toEqual({ v: 2 })
    expect(s.cells.A6).toEqual({ f: 'SUM(A2:A5)' })
    expect(s.cells.B6).toEqual({ f: 'A5*2' })
    expect(s.cells.C1).toEqual({ f: 'SUM(A:A)' })
    expect(wb.sheets[1].cells.A1.f).toBe('A!A5+A!A6')
    expect(wb.sheets[1].cells.A2.f).toBe('A3')
    expect(s.rows).toEqual({ 5: { height: 40 } })
    expect(s.merges).toEqual(['A7:B8', 'D1:D5'])
    expect(s.freeze).toEqual({ rows: 2, cols: 1 })
    insertRows(wb, 'a', 0, 1)
    expect(s.freeze).toEqual({ rows: 3, cols: 1 })
  })
  it('删除行：删掉的格子没了，指向它们的引用 #REF!，范围缩小，合并变小或消失', () => {
    const wb = wb0()
    deleteRows(wb, 'a', 2, 1) // 删第 3 行
    const s = wb.sheets[0]
    expect(s.cells.A3).toEqual({ f: 'SUM(A2:A2)' })
    expect(s.cells.B3).toEqual({ f: '#REF!*2' })
    expect(wb.sheets[1].cells.A1.f).toBe('#REF!+A!A3')
    expect(s.rows).toBeUndefined()
    expect(s.merges).toEqual(['A4:B5', 'D1:D2'])
    deleteRows(wb, 'a', 3, 1)
    expect(s.merges).toEqual(['A4:B4', 'D1:D2'])
    deleteCols(wb, 'a', 1, 1)
    expect(s.merges).toEqual(['C1:C2'])
    deleteRows(wb, 'a', 0, 1)
    expect(s.freeze).toEqual({ rows: 1, cols: 1 })
  })
  it('插入、删除列：列宽、引用、冻结', () => {
    const wb = wb0()
    insertCols(wb, 'a', 1, 1) // 在 B 左边插一列
    const s = wb.sheets[0]
    expect(s.cols).toEqual({ C: { width: 150 }, E: { width: 60 } })
    expect(s.cells.C4).toEqual({ f: 'A3*2' })
    expect(s.cells.D1).toEqual({ f: 'SUM(A:A)' })
    expect(s.merges).toEqual(['A5:C6', 'E1:E3'])
    deleteCols(wb, 'a', 0, 1) // 删 A 列
    expect(s.cells.B4).toEqual({ f: '#REF!*2' })
    expect(s.cells.C1).toEqual({ f: 'SUM(#REF!)' })
    expect(s.freeze).toEqual({ rows: 2 })
    expect(wb.sheets[1].cells.A1.f).toBe('#REF!+#REF!')
  })
  it('插行后引擎算出来的和插行前一样', () => {
    const wb = wb0()
    const e1 = new Engine()
    e1.load(wb)
    const before = e1.value('b', 0, 0)
    insertRows(wb, 'a', 1, 3)
    const e2 = new Engine()
    e2.load(wb)
    expect(e2.value('b', 0, 0)).toBe(before)
  })
})

describe('合并', () => {
  it('合并只留左上角的内容，返回清掉了几个；和已有的合并重叠时替换', () => {
    const sh = book({ A1: { v: 'title' }, B1: { v: 'x' }, A2: { v: 'y' }, B2: { s: { bold: true } } }).sheets[0]
    expect(mergeRange(sh, g(0, 0, 1, 1))).toBe(2)
    expect(sh.cells).toEqual({ A1: { v: 'title' }, B2: { s: { bold: true } } })
    expect(sh.merges).toEqual(['A1:B2'])
    mergeRange(sh, g(1, 1, 2, 2))
    expect(sh.merges).toEqual(['B2:C3'])
    expect(mergeAt(sh, 2, 2)).toEqual(g(1, 1, 2, 2))
    expect(mergeAt(sh, 0, 0)).toBeNull()
    unmergeRange(sh, g(2, 2))
    expect(sh.merges).toBeUndefined()
  })
  it('选区扩到不切开合并', () => {
    const sh = book({}, { merges: ['B2:C3', 'C4:D4'] }).sheets[0]
    expect(expandToMerges(sh, g(0, 0, 1, 1))).toEqual(g(0, 0, 2, 2))
    expect(expandToMerges(sh, g(2, 2, 3, 2))).toEqual(g(1, 1, 3, 3))
  })
})

describe('填充柄', () => {
  const vals = (cells) => cells.map((c) => c?.v ?? c?.f ?? null)
  it('两个以上的数字：等差', () => {
    expect(vals(fillSeries([{ v: 1 }, { v: 3 }], 3, false, 1, 0))).toEqual([5, 7, 9])
    expect(vals(fillSeries([{ v: 1 }, { v: 3 }], 2, true, 1, 0))).toEqual([-1, -3])
    expect(vals(fillSeries([{ v: 0.1 }, { v: 0.2 }], 2, false, 1, 0))).toEqual([0.3, 0.4])
    expect(fillSeries([{ v: 1 }, { v: 2 }, { v: 4 }], 1, false, 1, 0)[0].v).toBeCloseTo(16 / 3, 12)
  })
  it('一个数字：复制；一个日期：按天递增', () => {
    expect(vals(fillSeries([{ v: 7 }], 3, false, 1, 0))).toEqual([7, 7, 7])
    expect(vals(fillSeries([{ v: '2026-12-30' }], 3, false, 1, 0))).toEqual(['2026-12-31', '2027-01-01', '2027-01-02'])
    expect(vals(fillSeries([{ v: '2026-01-01' }, { v: '2026-01-08' }], 2, false, 1, 0))).toEqual(['2026-01-15', '2026-01-22'])
  })
  it('结尾带数字的文字递增（保留前导 0）；其余文字循环复制', () => {
    expect(vals(fillSeries([{ v: '第 1 周' }], 2, false, 1, 0))).toEqual(['第 2 周', '第 3 周'])
    expect(vals(fillSeries([{ v: 'Q1' }, { v: 'Q2' }], 2, false, 1, 0))).toEqual(['Q3', 'Q4'])
    expect(vals(fillSeries([{ v: 'A-009' }], 2, false, 1, 0))).toEqual(['A-010', 'A-011'])
    expect(vals(fillSeries([{ v: 'a' }, { v: 'b' }], 3, false, 1, 0))).toEqual(['a', 'b', 'a'])
    expect(vals(fillSeries([{ v: 'a' }, { v: 'b' }], 3, true, 1, 0))).toEqual(['b', 'a', 'b'])
  })
  it('公式：相对引用跟着挪，样式跟着复制，空格子填空', () => {
    expect(vals(fillSeries([{ f: 'A1*2' }], 3, false, 1, 0))).toEqual(['A2*2', 'A3*2', 'A4*2'])
    expect(vals(fillSeries([{ f: 'A1+$B$1' }, { f: 'A2' }], 3, false, 1, 0))).toEqual(['A3+$B$1', 'A4', 'A5+$B$1'])
    expect(vals(fillSeries([{ f: 'B5' }], 2, true, 1, 0))).toEqual(['B4', 'B3'])
    expect(vals(fillSeries([{ f: 'A1' }], 2, false, 0, 1))).toEqual(['B1', 'C1'])
    expect(fillSeries([{ v: 1, s: { bold: true } }, null], 2, false, 1, 0)).toEqual([{ v: 1, s: { bold: true } }, null])
  })
  it('fillRange：往下、往右、往上填一片', () => {
    const sh = book({ A1: { v: 1 }, A2: { v: 2 }, B1: { f: 'A1*10' }, B2: { f: 'A2*10' } }).sheets[0]
    fillRange(sh, g(0, 0, 1, 1), g(0, 0, 4, 1))
    expect([sh.cells.A3.v, sh.cells.A5.v, sh.cells.B5.f]).toEqual([3, 5, 'A5*10'])
    fillRange(sh, g(0, 1), g(0, 1, 0, 3))
    expect(sh.cells.D1.f).toBe('C1*10')
    const sh2 = book({ A5: { v: 10 }, A6: { v: 20 } }).sheets[0]
    fillRange(sh2, g(4, 0, 5, 0), g(2, 0, 5, 0))
    expect([sh2.cells.A4.v, sh2.cells.A3.v]).toEqual([0, -10])
  })
})

describe('复制粘贴', () => {
  it('表内复制：公式按挪动的距离改；选区是块的整数倍时铺满；空格子覆盖成空', () => {
    const sh = book({ A1: { v: 1 }, B1: { f: 'A1*2' }, A2: { v: 2 }, D5: { v: 'old' } }).sheets[0]
    const block = copyBlock(sh, g(0, 0, 1, 1))
    expect(block.h).toBe(2)
    expect(block.w).toBe(2)
    const out = pasteBlock(sh, { r: 4, c: 2 }, block, g(4, 2))
    expect(out).toEqual(g(4, 2, 5, 3))
    expect(sh.cells.C5).toEqual({ v: 1 })
    expect(sh.cells.D5).toEqual({ f: 'C5*2' })
    expect(sh.cells.D6).toBeUndefined()
    const tiled = pasteBlock(sh, { r: 9, c: 0 }, copyBlock(sh, g(0, 1)), g(9, 0, 11, 1))
    expect(tiled).toEqual(g(9, 0, 11, 1))
    expect([sh.cells.A10.f, sh.cells.B12.f]).toEqual(['#REF!*2', 'A12*2'])
  })
  it('TSV：给 Excel / Google 表格；读回来认引号和换行', () => {
    const tsv = toTSV([
      ['a', 'b c'],
      ['x\ty', 'he said "hi"\nok'],
    ])
    expect(tsv).toBe('a\tb c\n"x\ty"\t"he said ""hi""\nok"')
    expect(parseTSV(tsv)).toEqual([
      ['a', 'b c'],
      ['x\ty', 'he said "hi"\nok'],
    ])
    expect(parseTSV('1\t2\r\n3\t4\r\n')).toEqual([
      ['1', '2'],
      ['3', '4'],
    ])
    expect(parseTSV('')).toEqual([])
  })
  it('HTML 表格：写出去带样式；读进来认 Excel / Google 表格的加粗、颜色、底色、对齐、合并的格子', () => {
    const html = toHTML([[{ text: 'A&B', s: { bold: true, bg: '#fbf3db', align: 'right' } }, { text: '1\n2', s: {} }]])
    expect(html).toContain('<td style="font-weight:bold;background-color:#fbf3db;text-align:right">A&amp;B</td>')
    expect(html).toContain('1<br>2')
    expect(parseHTML(html)).toEqual([
      [
        { text: 'A&B', s: { bold: true, bg: '#fbf3db', align: 'right' } },
        { text: '1\n2', s: {} },
      ],
    ])
    const fromSheets =
      '<google-sheets-html-origin><table><tbody><tr><td style="font-weight:700;color:rgb(255,0,0);">x</td><td colspan="2" style="background-color:#FFF;">y</td><td>z</td></tr><tr><th>h</th><td><i>it</i></td></tr></tbody></table>'
    expect(parseHTML(fromSheets)).toEqual([
      [
        { text: 'x', s: { bold: true, color: '#ff0000' } },
        { text: 'y', s: {} },
        { text: '', s: {} },
        { text: 'z', s: {} },
      ],
      [
        { text: 'h', s: { bold: true } },
        { text: 'it', s: { italic: true } },
      ],
    ])
    expect(parseHTML('<p>no table</p>')).toBeNull()
  })
  it('CSV：BOM、CRLF、需要时加引号', () => {
    expect(toCSV([['a', 'b,c'], ['"q"', 'x\ny']])).toBe('﻿a,"b,c"\r\n"""q""","x\ny"\r\n')
  })
})

describe('排序', () => {
  const setup = () =>
    book({
      A1: { v: 'name' },
      A2: { v: 'b' },
      B2: { v: 2 },
      C2: { f: 'B2*10' },
      A3: { v: 'A' },
      B3: { v: 10 },
      C3: { f: 'B3*10' },
      A4: { v: 'c' },
      C4: { f: 'B4*10' },
      A5: { v: 'a2', s: { bold: true } },
      B5: { v: 'x' },
      C5: { f: 'B5*10' },
    }).sheets[0]
  const valueAt = (sh) => {
    const e = new Engine()
    e.load({ sheets: [sh] })
    return (r, c) => e.value(sh.id, r, c)
  }
  it('按数字升序：数字在前、文字在后、空的最后；整行搬，公式跟着改行号', () => {
    const sh = setup()
    expect(sortRange(sh, g(1, 0, 4, 2), 1, 'asc', valueAt(sh))).toBe(true)
    expect([2, 3, 4, 5].map((r) => sh.cells['A' + r].v)).toEqual(['b', 'A', 'a2', 'c'])
    expect([2, 3, 4, 5].map((r) => sh.cells['C' + r].f)).toEqual(['B2*10', 'B3*10', 'B4*10', 'B5*10'])
    expect(sh.cells.A4.s).toEqual({ bold: true })
    expect(sh.cells.A1.v).toBe('name')
  })
  it('按文字降序，用 Intl.Collator（数字感知、不分大小写）', () => {
    const sh = setup()
    const coll = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
    sortRange(sh, g(1, 0, 4, 2), 0, 'desc', valueAt(sh), coll)
    expect([2, 3, 4, 5].map((r) => sh.cells['A' + r].v)).toEqual(['c', 'b', 'a2', 'A'])
  })
  it('范围里有合并的格子：不排', () => {
    const sh = setup()
    sh.merges = ['A2:A3']
    expect(sortRange(sh, g(1, 0, 4, 2), 0, 'asc', valueAt(sh))).toBe(false)
    expect(sh.cells.A2.v).toBe('b')
  })
})

describe('两个人同时改', () => {
  const base = () => normalize(serialize({ sheets: [{ id: 'a', name: 'A', cells: { A1: { v: 1 }, B1: { v: 2 } } }] })).wb
  const merge = (b, m, t) => normalize(merge3(b, m, t)).wb
  it('改不同的格子：都留下', () => {
    const b = base()
    const mine = clone(b)
    const theirs = clone(b)
    mine.sheets[0].cells.A1 = { v: 10 }
    theirs.sheets[0].cells.C3 = { v: 'new' }
    theirs.sheets[0].cells.B1 = { v: 2, s: { bold: true } }
    const m = merge(b, mine, theirs)
    expect(m.sheets[0].cells).toEqual({ A1: { v: 10 }, B1: { v: 2, s: { bold: true } }, C3: { v: 'new' } })
  })
  it('同一格：一个改值一个改样式，都留下；都改值，我的赢', () => {
    const b = base()
    const mine = clone(b)
    const theirs = clone(b)
    mine.sheets[0].cells.A1 = { v: 5 }
    theirs.sheets[0].cells.A1 = { v: 1, s: { bg: '#fbf3db' } }
    expect(merge(b, mine, theirs).sheets[0].cells.A1).toEqual({ v: 5, s: { bg: '#fbf3db' } })
    theirs.sheets[0].cells.A1 = { v: 7 }
    expect(merge(b, mine, theirs).sheets[0].cells.A1).toEqual({ v: 5 })
  })
  it('一个把值改成公式、另一个改了值：合出来的格子仍然合格式（只留公式）', () => {
    const b = base()
    const mine = clone(b)
    const theirs = clone(b)
    mine.sheets[0].cells.A1 = { f: 'B1*2' }
    theirs.sheets[0].cells.A1 = { v: 9 }
    const m = merge(b, mine, theirs)
    expect(m.sheets[0].cells.A1).toEqual({ f: 'B1*2' })
  })
  it('一个加了表、一个改了格子', () => {
    const b = base()
    const mine = clone(b)
    const theirs = clone(b)
    addSheet(mine, 'New')
    theirs.sheets[0].cells.A1 = { v: 3 }
    const m = merge(b, mine, theirs)
    expect(m.sheets.map((s) => s.name)).toEqual(['A', 'New'])
    expect(m.sheets[0].cells.A1).toEqual({ v: 3 })
  })
})

it('parseAddr 认 serialize 写出来的每个键', () => {
  const sh = book({ A1: { v: 1 }, ZZ99999: { v: 2 } }).sheets[0]
  for (const k of Object.keys(sh.cells)) expect(parseAddr(k)).toBeTruthy()
})
