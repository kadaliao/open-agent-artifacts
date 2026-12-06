// 白板的文字排版：切片、换行（中日韩逐字、西文按词、标点不放行首）、截断、在框里放不下时缩小、量宽度的缓存。
import { describe, expect, it, vi } from 'vitest'
import { charMeasurer, ellipsize, fitText, tokenize, wrapText } from '../../../types/whiteboard/text.js'

// 等宽的量法：每个字 size 宽，中日韩字 2 × size（好算）
const cjk = /[⺀-鿿＀-￯　-〿]/
const measure = (s, size) => {
  let w = 0
  for (const ch of String(s)) w += cjk.test(ch) ? size : size / 2
  return w
}

describe('切片', () => {
  it('西文按词（带后面的空格），中日韩每个字一片，标点粘在前面', () => {
    expect(tokenize('hello big world')).toEqual(['hello ', 'big ', 'world'])
    expect(tokenize('白板，好')).toEqual(['白', '板，', '好'])
    expect(tokenize('P95 打开')).toEqual(['P95 ', '打', '开'])
    expect(tokenize('（注')).toEqual(['（', '注'])
  })
})

describe('换行', () => {
  it('按宽度换行，不在行尾留空格', () => {
    // size 10：每个西文字 5 宽
    expect(wrapText('hello big world', 50, 10, measure)).toEqual(['hello big', 'world'])
  })

  it('中日韩逐字可断、标点不放行首', () => {
    // 每个字 10 宽，一行 3 个
    expect(wrapText('一二三四五', 30, 10, measure)).toEqual(['一二三', '四五'])
    expect(wrapText('一二三，四', 30, 10, measure)).toEqual(['一二', '三，四'])
  })

  it('超长的词按字断；手动换行保留；宽度不给时只按换行', () => {
    expect(wrapText('abcdefghij', 25, 10, measure)).toEqual(['abcde', 'fghij'])
    expect(wrapText('a\n\nb', 100, 10, measure)).toEqual(['a', '', 'b'])
    expect(wrapText('long line here', 0, 10, measure)).toEqual(['long line here'])
  })
})

describe('截断', () => {
  it('放得下不动，放不下截掉加 …', () => {
    expect(ellipsize('abc', 100, 10, measure)).toBe('abc')
    expect(ellipsize('abcdefghij', 30, 10, measure)).toBe('abcde…')
    expect(ellipsize('一二三四五', 30, 10, measure)).toBe('一二…')
  })
})

describe('在框里放下', () => {
  it('放得下就用最大字号', () => {
    expect(fitText('短', { w: 200, h: 200 }, { max: 24, min: 10 }, measure)).toMatchObject({ size: 24, lines: ['短'], overflow: false })
  })

  it('放不下就缩小，找能放下的最大字号', () => {
    const text = '一二三四五六七八九十'.repeat(4)
    const f = fitText(text, { w: 100, h: 100 }, { max: 30, min: 8, lineHeight: 1 }, measure)
    expect(f.overflow).toBe(false)
    expect(f.lines.length * f.size).toBeLessThanOrEqual(100)
    // 再大一号就放不下
    const n = Math.ceil(40 / Math.floor(100 / (f.size + 1)))
    expect(n * (f.size + 1)).toBeGreaterThan(100)
  })

  it('最小字号也放不下：截掉多的行，最后一行加 …', () => {
    const f = fitText('一'.repeat(200), { w: 50, h: 30 }, { max: 20, min: 10, lineHeight: 1 }, measure)
    expect(f.overflow).toBe(true)
    expect(f.size).toBe(10)
    expect(f.lines).toHaveLength(3)
    expect(f.lines[2].endsWith('…')).toBe(true)
  })

  it('fewerLines：小一点就能少一行时用小一点的（形状里的短标签）', () => {
    // 宽 80：字号 18 时一行 4 个字（72）→ 两行；字号 16 时一行 5 个字（80）→ 一行（只小了 11%）
    const box = { w: 80, h: 100 }
    expect(fitText('正式版评审', box, { max: 18, min: 8 }, measure).lines).toEqual(['正式版评', '审'])
    const f = fitText('正式版评审', box, { max: 18, min: 8, fewerLines: true }, measure)
    expect(f.lines).toEqual(['正式版评审'])
    expect(f.size).toBe(16)
    // 要小 20% 以上才能少一行时不缩
    expect(fitText('正式版评审', { w: 70, h: 100 }, { max: 18, min: 8, fewerLines: true }, measure).lines).toHaveLength(2)
  })

  it('空文字', () => {
    expect(fitText('', { w: 10, h: 10 }, { max: 20 }, measure)).toEqual({ size: 20, lines: [], overflow: false })
  })
})

describe('量宽度', () => {
  it('每个字只量一次，按字号缩放，按粗细分开缓存', () => {
    const one = vi.fn((ch, weight) => (weight === 700 ? 60 : 50))
    const m = charMeasurer(one)
    expect(m('aba', 20)).toBe(30)
    expect(m('ab', 10, 700)).toBe(12)
    expect(m('ba', 100)).toBe(100)
    expect(one).toHaveBeenCalledTimes(4)
  })
})
