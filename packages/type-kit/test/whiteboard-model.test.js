// 白板的数据：读文件时的检查、新元素、移动（分组框带着里面的、箭头自由端）、删除、复制、叠放顺序；
// 再加两个人同时改不同元素时 merge3 按 id 合并（两边的改动都留下）。
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { merge3 } from '../src/kit.js'
import { applyMove, duplicate, moveSet, newElement, normalize, problemOf, removeElements, reorder, textOf } from '../../../types/whiteboard/model.js'

// jsdom 环境里 import.meta.url 不是 file:，按 vitest 的工作目录（packages/type-kit）找仓库根
const root = resolve(process.cwd(), '../..')
const fixture = JSON.parse(readFileSync(resolve(root, 'apps/web/e2e-artifacts/fixtures/m4/whiteboard.json'), 'utf8'))
const template = JSON.parse(readFileSync(resolve(root, 'types/whiteboard/template/content/board.json'), 'utf8'))

describe('读文件时的检查', () => {
  it('验收用的白板和空模板都没有问题', () => {
    const n = normalize(fixture)
    expect(n.problems).toEqual([])
    expect(n.elements).toHaveLength(fixture.elements.length)
    expect(n.elements.length).toBeGreaterThanOrEqual(25)
    expect(normalize(template)).toEqual({ title: '', elements: [], problems: [] })
  })

  it('整体不对时抛错（页面显示“打不开”和原文）', () => {
    expect(() => normalize([])).toThrow(/not a JSON object/)
    expect(() => normalize({ title: 'x' })).toThrow(/elements/)
  })

  it('单个元素不对：跳过、说明是哪个字段，其他照常', () => {
    const n = normalize({
      title: 't',
      elements: [
        { id: 'ok', kind: 'note', x: 0, y: 0, w: 100, h: 100, text: 'hi' },
        { id: 'bad x', kind: 'note', x: 0, y: 0, w: 100, h: 100 },
        { id: 'c', kind: 'note', x: 0, y: 0, w: 100, h: 100, color: 'magenta' },
        { id: 'd', kind: 'shape', x: 0, y: 0, w: 100, h: 100, shape: 'star' },
        { id: 'e', kind: 'note', x: 0, y: 0, w: 0, h: 100 },
        { id: 'ok', kind: 'text', x: 0, y: 0, text: 'dup' },
        { id: 'f', kind: 'blob' },
        'nope',
      ],
    })
    expect(n.elements.map((e) => e.id)).toEqual(['ok'])
    expect(n.problems).toEqual([
      { id: 'bad x', field: 'id' },
      { id: 'c', field: 'color' },
      { id: 'd', field: 'shape' },
      { id: 'e', field: 'w' },
      { id: 'ok', field: 'duplicate id' },
      { id: 'f', field: 'kind' },
      { id: null, field: 'not an object' },
    ])
  })

  it('连到不存在的元素、或者连到箭头的箭头跳过', () => {
    const n = normalize({
      elements: [
        { id: 'a', kind: 'note', x: 0, y: 0, w: 10, h: 10 },
        { id: 'x1', kind: 'arrow', from: { id: 'a' }, to: { id: 'missing' } },
        { id: 'x2', kind: 'arrow', from: { id: 'a' }, to: { x: 5, y: 5 } },
        { id: 'x3', kind: 'arrow', from: { id: 'x2' }, to: { id: 'a' } },
      ],
    })
    expect(n.elements.map((e) => e.id)).toEqual(['a', 'x2'])
    expect(n.problems.map((p) => p.id)).toEqual(['x1', 'x3'])
  })

  it('各种元素的字段', () => {
    expect(problemOf({ id: 't', kind: 'text', x: 0, y: 0 })).toBe('text')
    expect(problemOf({ id: 't', kind: 'text', x: 0, y: 0, text: 'a', size: 'xxl' })).toBe('size')
    expect(problemOf({ id: 't', kind: 'text', x: 0, y: 0, text: 'a', size: 'xl', w: 300 })).toBeNull()
    expect(problemOf({ id: 'i', kind: 'image', x: 0, y: 0, w: 10, h: 10, src: 'https://x/y.png' })).toBe('src')
    expect(problemOf({ id: 'i', kind: 'image', x: 0, y: 0, w: 10, h: 10, src: 'content/../secret' })).toBe('src')
    expect(problemOf({ id: 'i', kind: 'image', x: 0, y: 0, w: 10, h: 10, src: 'content/media/a.png' })).toBeNull()
    expect(problemOf({ id: 'i', kind: 'image', x: 0, y: 0, w: 10, h: 10, src: '__oaa/files/ab12' })).toBeNull()
    expect(problemOf({ id: 'a', kind: 'arrow', from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, route: 'curvy' })).toBe('route')
    expect(problemOf({ id: 'a', kind: 'arrow', from: { x: 0 }, to: { x: 1, y: 1 } })).toBe('from')
    expect(problemOf({ id: 'f', kind: 'frame', x: 0, y: 0, w: 10, h: 10, title: 'x'.repeat(201) })).toBe('title')
    expect(problemOf({ id: 'n', kind: 'note', x: 2e6, y: 0, w: 10, h: 10 })).toBe('x')
  })
})

describe('新元素、文字', () => {
  it('默认大小和颜色', () => {
    expect(newElement('note', 'n1', [10, 20])).toEqual({ id: 'n1', kind: 'note', x: 10, y: 20, w: 200, h: 200, text: '', color: 'yellow' })
    expect(newElement('shape', 's1', [0, 0], { shape: 'diamond' })).toMatchObject({ shape: 'diamond', w: 170, h: 120 })
    expect(newElement('text', 't1', [0, 0])).toMatchObject({ size: 'm', text: '' })
    expect(() => newElement('blob', 'b', [0, 0])).toThrow()
  })

  it('显示的文字', () => {
    expect(textOf({ kind: 'frame', title: 'T' })).toBe('T')
    expect(textOf({ kind: 'arrow', label: 'L' })).toBe('L')
    expect(textOf({ kind: 'note' })).toBe('')
  })
})

describe('移动', () => {
  const elements = [
    { id: 'f', kind: 'frame', x: 0, y: 0, w: 500, h: 400 },
    { id: 'n', kind: 'note', x: 50, y: 50, w: 100, h: 100 },
    { id: 'm', kind: 'note', x: 450, y: 350, w: 100, h: 100 },
    { id: 'a1', kind: 'arrow', from: { id: 'n' }, to: { x: 300, y: 300 } },
    { id: 'a2', kind: 'arrow', from: { x: 600, y: 600 }, to: { x: 700, y: 700 } },
  ]
  const items = elements.filter((e) => e.kind !== 'arrow').map((e) => ({ id: e.id, kind: e.kind, rect: { x: e.x, y: e.y, w: e.w, h: e.h } }))

  it('分组框带着整个在里面的东西和落在里面的箭头自由端', () => {
    const set = moveSet(elements, items, ['f'])
    expect([...set.ids].sort()).toEqual(['f', 'n'])
    expect(Object.fromEntries(set.ends)).toEqual({ a1: { from: false, to: true } })
    const draft = structuredClone(elements)
    applyMove(draft, set, 10.004, -20)
    expect(draft[0]).toMatchObject({ x: 10, y: -20 })
    expect(draft[1]).toMatchObject({ x: 60, y: 30 })
    expect(draft[2]).toMatchObject({ x: 450, y: 350 })
    expect(draft[3].to).toEqual({ x: 310, y: 280 })
    expect(draft[3].from).toEqual({ id: 'n' })
  })

  it('选中的箭头：两头没绑的都跟着动；箭头本身不进 ids', () => {
    const set = moveSet(elements, items, ['a2', 'm'])
    expect([...set.ids]).toEqual(['m'])
    expect(set.ends.get('a2')).toEqual({ from: true, to: true })
  })
})

describe('删除、复制、叠放', () => {
  const elements = [
    { id: 'a', kind: 'note', x: 0, y: 0, w: 10, h: 10 },
    { id: 'b', kind: 'note', x: 100, y: 0, w: 10, h: 10 },
    { id: 'c', kind: 'note', x: 200, y: 0, w: 10, h: 10 },
    { id: 'ab', kind: 'arrow', from: { id: 'a' }, to: { id: 'b' } },
    { id: 'bc', kind: 'arrow', from: { id: 'b' }, to: { id: 'c' } },
  ]

  it('删掉元素，连着它的箭头一起删', () => {
    expect(removeElements(elements, ['c']).map((e) => e.id)).toEqual(['a', 'b', 'ab'])
    expect(removeElements(elements, ['ab']).map((e) => e.id)).toEqual(['a', 'b', 'c', 'bc'])
  })

  it('复制：箭头绑到复制出来的元素上；另一头不在这组里的变成那一端的点', () => {
    let n = 0
    const out = duplicate(
      [elements[0], elements[1], elements[3], elements[4]],
      20,
      20,
      (k) => `${k}${++n}`,
      (arrow, end) => (end === 'to' ? [200, 5] : [0, 0]),
    )
    expect(out.map((e) => e.id)).toEqual(['note1', 'note2', 'arrow3', 'arrow4'])
    expect(out[0]).toMatchObject({ x: 20, y: 20 })
    expect(out[2]).toMatchObject({ from: { id: 'note1' }, to: { id: 'note2' } })
    expect(out[3]).toMatchObject({ from: { id: 'note2' }, to: { x: 220, y: 25 } })
    // 原来的不动
    expect(elements[3].from).toEqual({ id: 'a' })
  })

  it('移到最上 / 最下，选中的之间顺序不变', () => {
    expect(reorder(elements, ['c', 'a'], 'front').map((e) => e.id)).toEqual(['b', 'ab', 'bc', 'a', 'c'])
    expect(reorder(elements, ['bc', 'b'], 'back').map((e) => e.id)).toEqual(['b', 'bc', 'a', 'c', 'ab'])
  })
})

describe('两个人同时改（merge3 按 id 合并元素数组）', () => {
  const base = { title: 'B', elements: fixture.elements.slice(0, 8) }

  it('改不同的元素：两边都留下', () => {
    const mine = structuredClone(base)
    const theirs = structuredClone(base)
    mine.elements[2].x += 100
    theirs.elements[5].text = '他们改的'
    theirs.elements.push({ id: 'new-1', kind: 'note', x: 0, y: 0, w: 100, h: 100, text: '新' })
    const m = merge3(base, mine, theirs)
    expect(m.elements.find((e) => e.id === base.elements[2].id).x).toBe(base.elements[2].x + 100)
    expect(m.elements.find((e) => e.id === base.elements[5].id).text).toBe('他们改的')
    expect(m.elements.some((e) => e.id === 'new-1')).toBe(true)
    expect(normalize(m).problems).toEqual([])
  })

  it('同一个元素的不同字段：按键合并；同一个字段：我赢', () => {
    const mine = structuredClone(base)
    const theirs = structuredClone(base)
    const i = base.elements.findIndex((e) => e.kind === 'note')
    mine.elements[i].x = 999
    theirs.elements[i].color = 'blue'
    theirs.elements[i].x = 111
    const m = merge3(base, mine, theirs)
    expect(m.elements[i]).toMatchObject({ x: 999, color: 'blue' })
  })

  it('一边删了、另一边改了它：留下改的那个', () => {
    const mine = structuredClone(base)
    const theirs = structuredClone(base)
    const id = base.elements[3].id
    mine.elements = mine.elements.filter((e) => e.id !== id)
    theirs.elements[3].text = 'changed'
    const m = merge3(base, mine, theirs)
    expect(m.elements.find((e) => e.id === id)?.text).toBe('changed')
  })
})
