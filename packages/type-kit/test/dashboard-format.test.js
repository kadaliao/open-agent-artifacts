// 数据看板：数字、日期的格式化，坐标轴刻度，文字宽度（types/dashboard/format.js）。
import { describe, expect, it } from 'vitest'
import {
  bucketKey,
  bucketRange,
  compact,
  compareValues,
  ellipsize,
  formatBucket,
  formatDate,
  formatDelta,
  formatTicks,
  formatValue,
  formatWeek,
  group3,
  niceTicks,
  round,
  textWidth,
  ymd,
} from '../../../types/dashboard/format.js'

describe('group3 / round', () => {
  it.each([
    [1234567.5, 1, false, '1,234,567.5'],
    [1234567.5, 0, false, '1,234,568'],
    [-1234.5, 2, false, '-1,234.50'],
    [999, 0, false, '999'],
    [1000, 0, false, '1,000'],
    [0.5, 2, true, '0.5'],
    [100, 2, true, '100'],
    [1.005, 2, false, '1.01'],
    [-0.001, 2, false, '0.00'],
    [0, 0, false, '0'],
  ])('%s (%s 位, trim %s) → %s', (v, d, trim, want) => {
    expect(group3(v, d, trim)).toBe(want)
  })
  it('不是有限数 → –', () => {
    expect(group3(NaN)).toBe('–')
    expect(group3(Infinity)).toBe('–')
  })
  it('十进制四舍五入', () => {
    expect(round(1.005, 2)).toBe(1.01)
    expect(round(2.675, 2)).toBe(2.68)
    expect(round(-1.5, 0)).toBe(-2)
    expect(round(123.456, 1)).toBe(123.5)
  })
})

describe('compact（1.2万 / 12.3K）', () => {
  it.each([
    [12345, 'zh', '1.2万'],
    [12345, 'en', '12.3K'],
    [150000, 'zh', '15万'],
    [1234567, 'zh', '123万'],
    [123456789, 'zh', '1.2亿'],
    [1.5e8, 'zh', '1.5亿'],
    [2.5e12, 'zh', '2.5万亿'],
    [1234567, 'en', '1.2M'],
    [2.5e9, 'en', '2.5B'],
    [-25000, 'zh', '-2.5万'],
    [-12345, 'en', '-12.3K'],
    [950, 'zh', '950'],
    [9.876, 'en', '9.88'],
    [0, 'zh', '0'],
  ])('%s (%s) → %s', (v, lang, want) => {
    expect(compact(v, lang)).toBe(want)
  })
  it('进位到下一个单位就换单位', () => {
    expect(compact(999999, 'en')).toBe('1M')
    expect(compact(99995000, 'zh')).toBe('1亿')
    expect(compact(999950, 'en')).toBe('1M')
  })
})

describe('formatValue', () => {
  it('货币：整数不带小数，小额带两位，大额四舍五入到整数', () => {
    expect(formatValue(1234567, { style: 'currency', currency: 'CNY' })).toBe('¥1,234,567')
    expect(formatValue(12.5, { style: 'currency', currency: 'USD' }, 'en')).toBe('$12.50')
    expect(formatValue(12, { style: 'currency', currency: 'USD' }, 'en')).toBe('$12')
    expect(formatValue(1234.5, { style: 'currency', currency: 'USD' }, 'en')).toBe('$1,235')
    expect(formatValue(5, { style: 'currency', currency: 'CHF' }, 'en')).toBe('CHF 5')
    expect(formatValue(5, { style: 'currency' })).toBe('¥5')
  })
  it('百分比的值是比例', () => {
    expect(formatValue(0.184, { style: 'percent' })).toBe('18.4%')
    expect(formatValue(0.5, { style: 'percent' })).toBe('50%')
    expect(formatValue(1.25, { style: 'percent' })).toBe('125%')
    expect(formatValue(0.66666, { style: 'percent' })).toBe('66.7%')
    expect(formatValue(0.66666, { style: 'percent', decimals: 2 })).toBe('66.67%')
  })
  it('紧凑写法：auto 时 ≥ 1 万才紧凑；format.compact 优先', () => {
    expect(formatValue(437000, { style: 'currency', currency: 'CNY' }, 'zh', { compact: 'auto' })).toBe('¥43.7万')
    expect(formatValue(437000, { style: 'currency', currency: 'CNY' }, 'en', { compact: 'auto' })).toBe('¥437K')
    expect(formatValue(9999, {}, 'zh', { compact: 'auto' })).toBe('9,999')
    expect(formatValue(123456, { compact: false }, 'zh', { compact: true })).toBe('123,456')
    expect(formatValue(123456, { compact: true }, 'zh')).toBe('12.3万')
    expect(formatValue(-1500, {}, 'zh', { compact: true })).toBe('-1,500')
  })
  it('负号在货币符号前面', () => {
    expect(formatValue(-12345, { style: 'currency', currency: 'USD' }, 'en', { compact: true })).toBe('-$12.3K')
    expect(formatValue(-12.5, { style: 'currency', currency: 'EUR' }, 'en')).toBe('-€12.50')
  })
  it('小数位、前后缀', () => {
    expect(formatValue(3.6, { decimals: 1, suffix: ' / 5' })).toBe('3.6 / 5')
    expect(formatValue(3, { decimals: 1 })).toBe('3.0')
    expect(formatValue(42, { prefix: '≈' })).toBe('≈42')
    expect(formatValue(3.14159)).toBe('3.14')
    expect(formatValue(0.1234)).toBe('0.123')
    expect(formatValue(1234.56)).toBe('1,235')
  })
  it('没有值、不是数', () => {
    expect(formatValue(null)).toBe('–')
    expect(formatValue(undefined)).toBe('–')
    expect(formatValue(NaN)).toBe('–')
    expect(formatValue('abc')).toBe('abc')
  })
})

describe('对比', () => {
  it('compareValues：比例变化；百分比用百分点；上一期是 0 用绝对差', () => {
    expect(compareValues(110, 100)).toEqual({ diff: 0.1, kind: 'pct', dir: 'up' })
    expect(compareValues(90, 100)).toEqual({ diff: -0.1, kind: 'pct', dir: 'down' })
    expect(compareValues(-50, -100)).toEqual({ diff: 0.5, kind: 'pct', dir: 'up' })
    const p = compareValues(0.5, 0.45, { style: 'percent' })
    expect(p.kind).toBe('pt')
    expect(p.diff).toBeCloseTo(0.05)
    expect(compareValues(5, 0)).toEqual({ diff: 5, kind: 'abs', dir: 'up' })
    expect(compareValues(3, 3).dir).toBe('flat')
    expect(compareValues(NaN, 1)).toBeNull()
    expect(compareValues(1, null)).toBeNull()
  })
  it('formatDelta', () => {
    expect(formatDelta(0.026, 'pct')).toBe('+2.6%')
    expect(formatDelta(-0.031, 'pct')).toBe('-3.1%')
    expect(formatDelta(0.12, 'pct')).toBe('+12%')
    expect(formatDelta(0, 'pct')).toBe('0%')
    expect(formatDelta(0.021, 'pt', {}, 'zh')).toBe('+2.1 个百分点')
    expect(formatDelta(-0.021, 'pt', {}, 'en')).toBe('-2.1 pts')
    expect(formatDelta(-5000, 'abs', { style: 'currency', currency: 'CNY' }, 'zh')).toBe('-¥5,000')
    expect(formatDelta(25000, 'abs', {}, 'en')).toBe('+25K')
    expect(formatDelta(NaN, 'pct')).toBe('–')
  })
})

describe('日期', () => {
  it('ymd 认 YYYY-MM-DD、带时间的、{ start }、年月、Date', () => {
    expect(ymd('2026-11-20')).toEqual({ y: 2026, m: 11, d: 20 })
    expect(ymd({ start: '2026-11-25T10:30', time: true })).toEqual({ y: 2026, m: 11, d: 25 })
    expect(ymd('2026-11')).toEqual({ y: 2026, m: 11, d: 1 })
    expect(ymd(new Date(2026, 0, 5))).toEqual({ y: 2026, m: 1, d: 5 })
    expect(ymd('2026-13-01')).toBeNull()
    expect(ymd('')).toBeNull()
    expect(ymd('不是日期')).toBeNull()
    expect(ymd(null)).toBeNull()
  })
  it('分桶：周从周一开始，跨年也对', () => {
    expect(bucketKey('2026-12-07', 'week')).toBe('2026-12-07') // 周一
    expect(bucketKey('2026-12-06', 'week')).toBe('2026-11-30') // 周日
    expect(bucketKey('2026-12-09T23:59', 'week')).toBe('2026-12-07')
    expect(bucketKey('2026-01-01', 'week')).toBe('2025-12-29')
    expect(bucketKey('2026-12-07', 'month')).toBe('2026-12')
    expect(bucketKey({ start: '2026-12-07' }, 'day')).toBe('2026-12-07')
    expect(bucketKey('x', 'day')).toBeNull()
  })
  it('bucketRange：连续的桶（补空档），太多给 null', () => {
    expect(bucketRange('2026-11-28', '2026-12-02')).toEqual(['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'])
    expect(bucketRange('2025-11', '2026-02', 'month')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02'])
    expect(bucketRange('2026-11-16', '2026-12-07', 'week')).toEqual(['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07'])
    expect(bucketRange('2024-02-27', '2024-03-01')).toEqual(['2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01'])
    expect(bucketRange('2020-01-01', '2026-01-01', 'day', 400)).toBeNull()
  })
  it('桶的显示', () => {
    expect(formatBucket('2026-11-20', 'day', 'zh')).toBe('11月20日')
    expect(formatBucket('2026-11-20', 'day', 'en')).toBe('Nov 20')
    expect(formatBucket('2026-11-20', 'week', 'zh', true)).toBe('2026年11月20日')
    expect(formatBucket('2026-11-20', 'day', 'en', true)).toBe('Nov 20, 2026')
    expect(formatBucket('2026-11', 'month', 'zh')).toBe('11月')
    expect(formatBucket('2026-11', 'month', 'en', true)).toBe('Nov 2026')
    expect(formatBucket('Q3', 'month', 'zh')).toBe('Q3')
    expect(formatWeek('2026-11-16', 'zh')).toBe('11月16日–22日')
    expect(formatWeek('2026-11-30', 'zh')).toBe('11月30日–12月6日')
    expect(formatWeek('2026-11-30', 'en')).toBe('Nov 30–Dec 6')
  })
  it('表格里的日期', () => {
    expect(formatDate('2026-11-20', 'zh')).toBe('2026年11月20日')
    expect(formatDate({ start: '2026-11-25T10:30', time: true }, 'en')).toBe('Nov 25, 2026 10:30')
    expect(formatDate({ start: '2026-11-20', end: '2026-11-22' }, 'zh')).toBe('2026年11月20日 – 2026年11月22日')
    expect(formatDate(null)).toBe('')
  })
})

describe('niceTicks', () => {
  it.each([
    [0, 1090000, [0, 500000, 1000000, 1500000]],
    [0, 7, [0, 2, 4, 6, 8]],
    [0, 94, [0, 25, 50, 75, 100]],
    [-30, 70, [-50, -25, 0, 25, 50, 75]],
    [0, 0.37, [0, 0.1, 0.2, 0.3, 0.4]],
    [0, 0, [0, 0.25, 0.5, 0.75, 1]],
    [5, 5, [0, 2, 4, 6]],
    [-5, -5, [-6, -4, -2, 0]],
  ])('[%s, %s] → %j', (lo, hi, want) => {
    expect(niceTicks(lo, hi).ticks).toEqual(want)
  })
  it('反着给也行；不是有限数给 0–1', () => {
    expect(niceTicks(10, 0).ticks).toEqual(niceTicks(0, 10).ticks)
    expect(niceTicks(NaN, 3).ticks).toEqual([0, 1])
  })
  it('随便的范围：盖住数据、等间隔、步长是 1 / 2 / 2.5 / 5 × 10^n、刻度 3–9 个', () => {
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (let i = 0; i < 500; i++) {
      const a = (rnd() - 0.3) * Math.pow(10, Math.floor(rnd() * 8) - 2)
      const b = a + rnd() * Math.pow(10, Math.floor(rnd() * 8) - 2)
      const t = niceTicks(a, b)
      expect(t.ticks[0]).toBeLessThanOrEqual(a + 1e-9 * Math.abs(a))
      expect(t.ticks[t.ticks.length - 1]).toBeGreaterThanOrEqual(b - 1e-9 * Math.abs(b))
      expect(t.ticks.length).toBeGreaterThanOrEqual(2)
      expect(t.ticks.length).toBeLessThanOrEqual(9)
      const f = t.step / Math.pow(10, Math.floor(Math.log10(t.step) + 1e-9))
      expect([1, 2, 2.5, 5].some((x) => Math.abs(x - f) < 1e-6)).toBe(true)
      for (let k = 1; k < t.ticks.length; k++) expect(t.ticks[k] - t.ticks[k - 1]).toBeCloseTo(t.step, 6)
    }
  })
})

describe('formatTicks：一根轴一种写法', () => {
  it('大数都紧凑', () => {
    const fmt = { style: 'currency', currency: 'CNY' }
    expect(formatTicks([0, 500000, 1000000, 1500000], fmt, 'zh')).toEqual(['¥0', '¥50万', '¥100万', '¥150万'])
    expect(formatTicks([0, 500000, 1000000, 1500000], fmt, 'en')).toEqual(['¥0', '¥500K', '¥1M', '¥1.5M'])
  })
  it('小数位跟着步长', () => {
    expect(formatTicks([0, 0.25, 0.5, 0.75, 1])).toEqual(['0.00', '0.25', '0.50', '0.75', '1.00'])
    expect(formatTicks([0, 2.5, 5, 7.5])).toEqual(['0.0', '2.5', '5.0', '7.5'])
    expect(formatTicks([0, 25, 50])).toEqual(['0', '25', '50'])
    expect(formatTicks([0, 0.1, 0.2], { style: 'percent' })).toEqual(['0%', '10%', '20%'])
    expect(formatTicks([0, 0.025, 0.05], { style: 'percent' })).toEqual(['0.0%', '2.5%', '5.0%'])
  })
})

describe('文字宽度', () => {
  it('中日韩全角 1em，拉丁字母窄', () => {
    expect(textWidth('中文', 10)).toBe(20)
    expect(textWidth('AB', 10)).toBeCloseTo(12.8)
    expect(textWidth('ii', 10)).toBeCloseTo(6)
  })
  it('截短加 …', () => {
    expect(ellipsize('销售线索管理', 40, 10)).toBe('销售线…')
    expect(ellipsize('短', 40, 10)).toBe('短')
    expect(textWidth(ellipsize('A very long label that does not fit', 80, 11), 11)).toBeLessThanOrEqual(80)
  })
})
