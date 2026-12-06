// 白板的多人消息：presence、拖动预览的格式和大小上限、限流（≤ 20 次 / 秒，最后一次不丢）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MESSAGE_MAX, PRESENCE_MAX, RATE_MS, presenceOf, previewMessage, readPresence, readPreview, throttle } from '../../../types/whiteboard/room.js'

const bytes = (x) => new TextEncoder().encode(JSON.stringify(x)).length

describe('presence', () => {
  it('光标是画布坐标（一位小数）、选中、名字、颜色', () => {
    expect(presenceOf([10.04, -3.26], new Set(['a', 'b']), '小赵', '#2563eb')).toEqual({ c: [10, -3.3], sel: ['a', 'b'], name: '小赵', color: '#2563eb' })
    expect(presenceOf(null, [], 'x', '#000000').c).toBeNull()
  })

  it('选中很多时只放前面的，不超过 4 KB', () => {
    const many = Array.from({ length: 2000 }, (_, i) => 'element-' + i)
    const p = presenceOf([0, 0], many, 'n', '#000000')
    expect(bytes(p)).toBeLessThanOrEqual(PRESENCE_MAX)
    expect(p.sel.length).toBeGreaterThan(50)
    expect(p.sel[0]).toBe('element-0')
  })

  it('读别人的：不认识的字段给空值，不抛错', () => {
    expect(readPresence(null)).toEqual({ c: null, sel: [], name: '', color: null })
    expect(readPresence({ c: [1, 'x'], sel: ['a', 3], name: 5, color: 'red' })).toEqual({ c: null, sel: ['a'], name: '', color: null })
    expect(readPresence({ c: [1, 2], sel: [], name: 'Li', color: '#AbCdEf' })).toEqual({ c: [1, 2], sel: [], name: 'Li', color: '#AbCdEf' })
  })
})

describe('拖动预览', () => {
  it('一般情况：每个元素的外框', () => {
    const m = previewMessage(new Map([['a', { x: 1.04, y: 2, w: 3, h: 4 }]]), [5, 5])
    expect(m).toEqual({ t: 'pv', r: { a: [1, 2, 3, 4] } })
    expect(readPreview(m, () => null)).toEqual(new Map([['a', { x: 1, y: 2, w: 3, h: 4 }]]))
  })

  it('元素太多时退成“这些 id 平移多少”，还装不下就只带前面的，不超过 16 KB', () => {
    const rects = new Map(Array.from({ length: 3000 }, (_, i) => ['n' + String(i).padStart(30, '0'), { x: i, y: i, w: 100, h: 100 }]))
    const m = previewMessage(rects, [12.34, -5])
    expect(bytes(m)).toBeLessThanOrEqual(MESSAGE_MAX)
    expect(m.r).toBeUndefined()
    expect(m.d).toEqual([12.3, -5])
    expect(m.ids.length).toBeGreaterThan(100)
    const base = (id) => rects.get(id)
    const got = readPreview(m, base)
    const first = m.ids[0]
    expect(got.get(first)).toEqual({ x: rects.get(first).x + 12.3, y: rects.get(first).y - 5 })
  })

  it('不认识的消息给 null；坏的条目跳过', () => {
    expect(readPreview({ t: 'other' }, () => null)).toBeNull()
    expect(readPreview(null, () => null)).toBeNull()
    expect(readPreview({ t: 'pv', r: { a: [1, 2], b: [1, 2, 3, 4] } }, () => null)).toEqual(new Map([['b', { x: 1, y: 2, w: 3, h: 4 }]]))
    expect(readPreview({ t: 'pv', ids: ['gone'], d: [1, 1] }, () => null)).toEqual(new Map())
  })
})

describe('限流', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('每 50ms 最多一次；中间来的只留最后一次，到点补发', () => {
    const fn = vi.fn()
    const t = throttle(fn, RATE_MS)
    t(1)
    t(2)
    t(3)
    expect(fn.mock.calls).toEqual([[1]])
    vi.advanceTimersByTime(49)
    expect(fn).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(fn.mock.calls).toEqual([[1], [3]])
    vi.advanceTimersByTime(500)
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('一秒里连续调 1000 次，最多发 21 次', () => {
    const fn = vi.fn()
    const t = throttle(fn, RATE_MS)
    for (let i = 0; i < 1000; i++) {
      t(i)
      vi.advanceTimersByTime(1)
    }
    expect(fn.mock.calls.length).toBeLessThanOrEqual(21)
    vi.advanceTimersByTime(100)
    expect(fn.mock.calls.at(-1)).toEqual([999])
  })

  it('flush 马上发掉排着的；cancel 丢掉', () => {
    const fn = vi.fn()
    const t = throttle(fn, RATE_MS)
    t('a')
    t('b')
    t.flush()
    expect(fn.mock.calls).toEqual([['a'], ['b']])
    t('c')
    t.cancel()
    vi.advanceTimersByTime(100)
    expect(fn).toHaveBeenCalledTimes(2)
  })
})
