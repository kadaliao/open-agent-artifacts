// 幻灯片的数据：检查、整理、颜色、换版式、复制、挪动、表格（types/slides/deck.js）
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ACCENTS,
  FIELDS,
  FONTS,
  LAYOUTS,
  PALETTES,
  PALETTE_IDS,
  canvasSize,
  changeLayout,
  contrast,
  deckTheme,
  duplicateSlide,
  isEmptySlide,
  mix,
  moveItem,
  newSlide,
  numericColumns,
  parseDeck,
  resolveColor,
  salvage,
  slideColors,
  slideLabel,
  tableOp,
  validateDeck,
} from '../../../types/slides/deck.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const readJson = (p) => JSON.parse(readFileSync(resolve(root, p), 'utf8'))
const schema = readJson('types/slides/schema.json')

const deck = (slides, extra = {}) => ({ title: 't', slides, ...extra })

describe('schema.json 和 deck.js 说的是一回事', () => {
  it('版式、配色、字体、比例的取值一致', () => {
    expect(schema.$defs.slide.properties.layout.enum).toEqual(LAYOUTS)
    expect(schema.properties.theme.properties.palette.enum).toEqual(PALETTE_IDS)
    expect(schema.properties.theme.properties.font.enum).toEqual(FONTS)
    expect(Object.keys(FIELDS)).toEqual(LAYOUTS)
  })

  it('每个版式用到的字段 schema 里都有', () => {
    const props = Object.keys(schema.$defs.slide.properties)
    for (const fs of Object.values(FIELDS)) for (const f of fs) expect(props).toContain(f)
  })

  it('模板和测试用的那份都合格', () => {
    expect(validateDeck(readJson('types/slides/template/content/deck.json'))).toEqual([])
    expect(validateDeck(readJson('apps/web/e2e-artifacts/fixtures/m4/slides.json'))).toEqual([])
  })

  it('SKILL.md 里的例子都合格', () => {
    const md = readFileSync(resolve(root, 'types/slides/SKILL.md'), 'utf8')
    const blocks = [...md.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]))
    expect(blocks.length).toBeGreaterThanOrEqual(2)
    const [full, element] = blocks
    expect(validateDeck(full)).toEqual([])
    expect(new Set(full.slides.map((s) => s.layout)).size).toBeGreaterThanOrEqual(5)
    expect(validateDeck(deck([{ id: 'x', layout: 'blank', elements: [element] }]))).toEqual([])
  })

  it('测试用的那份用到了至少 5 种版式、8 页', () => {
    const f = readJson('apps/web/e2e-artifacts/fixtures/m4/slides.json')
    expect(f.slides.length).toBeGreaterThanOrEqual(8)
    expect(new Set(f.slides.map((s) => s.layout)).size).toBeGreaterThanOrEqual(5)
  })
})

describe('validateDeck', () => {
  it('最小的一份', () => {
    expect(validateDeck(deck([]))).toEqual([])
    expect(validateDeck(deck([{ id: 'a', layout: 'blank' }]))).toEqual([])
  })

  it('不是对象、少字段', () => {
    expect(validateDeck(null)[0].path).toBe('')
    expect(validateDeck([])[0].path).toBe('')
    expect(validateDeck({ slides: [] }).map((e) => e.path)).toEqual(['/title'])
    expect(validateDeck({ title: 'x' }).map((e) => e.path)).toEqual(['/slides'])
  })

  it('不认识的字段', () => {
    expect(validateDeck({ ...deck([]), foo: 1 }).map((e) => e.path)).toEqual(['/foo'])
    expect(validateDeck(deck([{ id: 'a', layout: 'bullets', bodyy: 'x' }])).map((e) => e.path)).toEqual(['/slides/0/bodyy'])
  })

  it('版式、配色、字体、比例、强调色', () => {
    const paths = (d) => validateDeck(d).map((e) => e.path)
    expect(paths(deck([{ id: 'a', layout: 'hero' }]))).toEqual(['/slides/0/layout'])
    expect(paths(deck([], { theme: { palette: 'neon' } }))).toEqual(['/theme/palette'])
    expect(paths(deck([], { theme: { font: 'comic' } }))).toEqual(['/theme/font'])
    expect(paths(deck([], { theme: { accent: 'blue' } }))).toEqual(['/theme/accent'])
    expect(paths(deck([], { aspect: '21:9' }))).toEqual(['/aspect'])
  })

  it('id：要有、格式对、不重复', () => {
    const paths = (slides) => validateDeck(deck(slides)).map((e) => e.path + ' ' + e.message)
    expect(paths([{ layout: 'blank' }])).toEqual(['/slides/0/id missing or invalid id'])
    expect(paths([{ id: 'a b', layout: 'blank' }])).toEqual(['/slides/0/id missing or invalid id'])
    expect(paths([{ id: 'a', layout: 'blank' }, { id: 'a', layout: 'blank' }])).toEqual(['/slides/1/id duplicate id'])
  })

  it('文字字段的类型和长度', () => {
    const e = validateDeck(deck([{ id: 'a', layout: 'bullets', title: 5, body: 'x'.repeat(6001) }]))
    expect(e.map((x) => x.path)).toEqual(['/slides/0/title', '/slides/0/body'])
  })

  it('图片：路径只能在 content/ 或 __oaa/files/ 下', () => {
    const p = (src) => validateDeck(deck([{ id: 'a', layout: 'image', image: { src } }])).map((e) => e.path)
    expect(p('content/media/a.png')).toEqual([])
    expect(p('__oaa/files/abc/a.png')).toEqual([])
    expect(p('https://x.y/a.png')).toEqual(['/slides/0/image/src'])
    expect(p('content/a b.png')).toEqual(['/slides/0/image/src'])
    expect(validateDeck(deck([{ id: 'a', layout: 'image', image: { src: 'content/a.png', fit: 'fill' } }]))[0].path).toBe('/slides/0/image/fit')
  })

  it('表格：行、列、格子', () => {
    const p = (rows) => validateDeck(deck([{ id: 'a', layout: 'table', rows }])).map((e) => e.path)
    expect(p([['a', 'b'], ['1', '2']])).toEqual([])
    expect(p('x')).toEqual(['/slides/0/rows'])
    expect(p([['a', 3]])).toEqual(['/slides/0/rows/0/1'])
    expect(p([new Array(11).fill('')])).toEqual(['/slides/0/rows/0'])
  })

  it('自由元素', () => {
    const el = (e) => validateDeck(deck([{ id: 'a', layout: 'blank', elements: [{ id: 'e', kind: 'text', x: 0, y: 0, w: 100, h: 50, ...e }] }])).map((x) => x.path)
    expect(el({})).toEqual([])
    expect(el({ kind: 'video' })).toEqual(['/slides/0/elements/0/kind'])
    expect(el({ x: 5000 })).toEqual(['/slides/0/elements/0/x'])
    expect(el({ x: '5' })).toEqual(['/slides/0/elements/0/x'])
    expect(el({ color: 'red' })).toEqual(['/slides/0/elements/0/color'])
    expect(el({ color: 'accent', fill: 'none' })).toEqual([])
    expect(el({ color: 'none' })).toEqual(['/slides/0/elements/0/color'])
    expect(el({ src: 'content/a.png' })).toEqual(['/slides/0/elements/0/src'])
    expect(el({ kind: 'image' })).toEqual(['/slides/0/elements/0/src'])
    expect(el({ kind: 'image', src: 'content/media/a.png' })).toEqual([])
    expect(el({ size: 4 })).toEqual(['/slides/0/elements/0/size'])
    expect(el({ shape: 'star' })).toEqual(['/slides/0/elements/0/shape'])
  })

  it('元素 id 在一页里不能重复', () => {
    const e = { kind: 'shape', x: 0, y: 0, w: 1, h: 1 }
    const errs = validateDeck(deck([{ id: 'a', layout: 'blank', elements: [{ id: 'x', ...e }, { id: 'x', ...e }] }]))
    expect(errs.map((x) => x.message)).toEqual(['duplicate id'])
  })

  it('错误最多报 50 条', () => {
    const slides = Array.from({ length: 80 }, () => ({ layout: 'nope' }))
    expect(validateDeck(deck(slides))).toHaveLength(50)
  })
})

describe('parseDeck / salvage', () => {
  it('合格的原样返回', () => {
    const d = deck([{ id: 'a', layout: 'title', title: 'x' }])
    const r = parseDeck(JSON.stringify(d))
    expect(r.errors).toEqual([])
    expect(r.deck).toEqual(d)
  })

  it('JSON 坏了：deck 是 null，错误里有说明', () => {
    const r = parseDeck('{"title": ')
    expect(r.deck).toBeNull()
    expect(r.errors).toHaveLength(1)
    expect(r.raw).toBe('{"title": ')
  })

  it('格式不对：整理出能显示的样子', () => {
    const r = parseDeck(
      JSON.stringify({
        title: 3,
        theme: { palette: 'neon', accent: '#ff0000' },
        slides: [
          { id: 'a', layout: 'hero', title: '标题', body: ['x'] },
          'garbage',
          { id: 'a', layout: 'image', image: { src: 'content/a.png', alt: 5 } },
          { layout: 'table', rows: [['a', 1], 'bad'] },
          { id: 'b', layout: 'blank', elements: [{ kind: 'text', x: '10', text: 'hi' }, { kind: 'video' }] },
        ],
      }),
    )
    expect(r.errors.length).toBeGreaterThan(0)
    const d = r.deck
    expect(validateDeck(d)).toEqual([])
    expect(d.title).toBe('')
    expect(d.theme).toEqual({ palette: 'paper', font: 'sans', accent: '#ff0000' })
    expect(d.slides.map((s) => s.layout)).toEqual(['bullets', 'image', 'table', 'blank'])
    // id 不重复
    expect(new Set(d.slides.map((s) => s.id)).size).toBe(4)
    expect(d.slides[0].body).toBe('["x"]')
    expect(d.slides[1].image).toMatchObject({ src: 'content/a.png', alt: '5' })
    expect(d.slides[2].rows).toEqual([['a', '1']])
    expect(d.slides[3].elements).toEqual([{ kind: 'text', id: 'e0', x: 10, y: 0, w: 100, h: 100, text: 'hi' }])
  })

  it('什么都不是也能整理', () => {
    expect(salvage(null)).toEqual({ title: '', aspect: '16:9', theme: { palette: 'paper', font: 'sans' }, slides: [] })
  })
})

describe('颜色', () => {
  it('每套配色的字和底色对比度够（WCAG AA 正文 4.5）', () => {
    for (const id of PALETTE_IDS) {
      for (const layout of ['bullets', 'title']) {
        const c = slideColors({ palette: id }, layout)
        expect(contrast(c.fg, c.bg), `${id} ${layout} fg`).toBeGreaterThanOrEqual(7)
        expect(contrast(c.muted, c.bg), `${id} ${layout} muted`).toBeGreaterThanOrEqual(4.5)
        expect(contrast(c.accent, c.bg), `${id} ${layout} accent`).toBeGreaterThanOrEqual(3)
        expect(contrast(c.onAccent, c.accent), `${id} ${layout} onAccent`).toBeGreaterThanOrEqual(3)
      }
    }
  })

  it('页面上给的强调色在每套配色上都看得清', () => {
    for (const id of PALETTE_IDS)
      for (const accent of ACCENTS)
        for (const layout of ['bullets', 'section']) {
          const c = slideColors({ palette: id, accent }, layout)
          expect(contrast(c.accent, c.bg), `${id} ${accent} ${layout}`).toBeGreaterThanOrEqual(3)
        }
  })

  it('标题页、章节页用深色那一组，普通页不用', () => {
    expect(slideColors({ palette: 'ink' }, 'title').bg).toBe(PALETTES.ink.emph.bg)
    expect(slideColors({ palette: 'ink' }, 'section').dark).toBe(true)
    expect(slideColors({ palette: 'ink' }, 'bullets').bg).toBe('#ffffff')
    expect(slideColors({ palette: 'paper' }, 'title').bg).toBe('#ffffff')
    expect(slideColors({ palette: 'night' }, 'bullets').dark).toBe(true)
  })

  it('不认识的配色按白纸', () => {
    expect(slideColors({ palette: 'x' }, 'bullets').bg).toBe(PALETTES.paper.bg)
    expect(slideColors(undefined, 'bullets').fg).toBe(PALETTES.paper.fg)
  })

  it('mix、resolveColor', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080')
    expect(mix('bad', '#ffffff', 0.5)).toBe('bad')
    const c = slideColors({ palette: 'paper' }, 'bullets')
    expect(resolveColor('accent', c, null)).toBe(c.accent)
    expect(resolveColor('#ABCDEF', c, null)).toBe('#abcdef')
    expect(resolveColor('none', c, '#000000')).toBeNull()
    expect(resolveColor(undefined, c, 'fb')).toBe('fb')
    expect(resolveColor('chartreuse', c, 'fb')).toBe('fb')
  })

  it('deckTheme 补默认值', () => {
    expect(deckTheme({})).toEqual({ palette: 'paper', font: 'sans', accent: undefined })
    expect(deckTheme({ theme: { palette: 'plum', font: 'serif', accent: '#123456' } })).toEqual({ palette: 'plum', font: 'serif', accent: '#123456' })
  })

  it('画布大小', () => {
    expect(canvasSize('16:9')).toEqual({ w: 1600, h: 900 })
    expect(canvasSize('4:3')).toEqual({ w: 1600, h: 1200 })
    expect(canvasSize(undefined)).toEqual({ w: 1600, h: 900 })
  })
})

describe('changeLayout', () => {
  const bullets = { id: 's1', layout: 'bullets', title: '风险', body: '- a\n- b', notes: '备注' }

  it('同一个版式不变', () => {
    expect(changeLayout(bullets, 'bullets')).toBe(bullets)
  })

  it('不认识的版式不变', () => {
    expect(changeLayout(bullets, 'hero')).toBe(bullets)
  })

  it('要点 → 两栏：正文放左栏', () => {
    expect(changeLayout(bullets, 'two-column')).toEqual({ id: 's1', layout: 'two-column', title: '风险', left: '- a\n- b', notes: '备注' })
  })

  it('两栏 → 要点：两栏合成正文', () => {
    const s = { id: 's', layout: 'two-column', title: 'T', left: 'L', right: 'R' }
    expect(changeLayout(s, 'bullets')).toEqual({ id: 's', layout: 'bullets', title: 'T', body: 'L\n\nR' })
  })

  it('要点 → 图文各半：正文留着，没有图', () => {
    expect(changeLayout(bullets, 'image-left')).toEqual({ id: 's1', layout: 'image-left', title: '风险', body: '- a\n- b', notes: '备注' })
  })

  it('标题页 → 引言：没有正文时标题当引文、副标题当署名', () => {
    const s = { id: 's', layout: 'title', title: '一句话', subtitle: '某人' }
    expect(changeLayout(s, 'quote')).toEqual({ id: 's', layout: 'quote', quote: '一句话', by: '某人' })
  })

  it('引言 → 章节页：没有标题时用引文第一行', () => {
    const s = { id: 's', layout: 'quote', quote: '第一行\n第二行', by: '某人' }
    expect(changeLayout(s, 'section')).toEqual({ id: 's', layout: 'section', title: '第一行', subtitle: '某人' })
  })

  it('大数字 ↔ 大图：说明在 label 和 caption 之间搬', () => {
    const s = { id: 's', layout: 'big-number', title: 'T', number: '42%', label: '增长' }
    const img = changeLayout(s, 'image')
    expect(img).toEqual({ id: 's', layout: 'image', title: 'T', caption: '增长' })
    expect(changeLayout(img, 'big-number')).toEqual({ id: 's', layout: 'big-number', title: 'T', label: '增长' })
  })

  it('换成表格：没有行时给一个 3×3 的空表', () => {
    const t = changeLayout(bullets, 'table')
    expect(t.rows).toEqual([
      ['', '', ''],
      ['', '', ''],
      ['', '', ''],
    ])
    expect(t.body).toBeUndefined()
  })

  it('换成空白页：只留备注和自由元素', () => {
    const s = { ...bullets, elements: [{ id: 'e', kind: 'shape', x: 0, y: 0, w: 1, h: 1 }] }
    expect(changeLayout(s, 'blank')).toEqual({ id: 's1', layout: 'blank', notes: '备注', elements: s.elements })
  })

  it('不改原来的对象；结果都合格', () => {
    const before = JSON.stringify(bullets)
    for (const l of LAYOUTS) {
      const out = changeLayout(bullets, l)
      expect(validateDeck(deck([out])), l).toEqual([])
      for (const k of Object.keys(out)) if (!['id', 'layout', 'notes', 'elements'].includes(k)) expect(FIELDS[l], `${l} ${k}`).toContain(k)
    }
    expect(JSON.stringify(bullets)).toBe(before)
  })
})

describe('newSlide / duplicateSlide / moveItem', () => {
  it('新的一页', () => {
    expect(newSlide('bullets', 'x')).toEqual({ id: 'x', layout: 'bullets' })
    expect(newSlide('table', 'y').rows).toHaveLength(3)
  })

  it('复制：新 id，元素换新 id，深拷贝', () => {
    const s = { id: 'a', layout: 'blank', elements: [{ id: 'e1', kind: 'text', x: 0, y: 0, w: 1, h: 1, text: 'x' }] }
    const c = duplicateSlide(s, 'b')
    expect(c.id).toBe('b')
    expect(c.elements[0].id).toBe('be0')
    c.elements[0].text = 'changed'
    expect(s.elements[0].text).toBe('x')
  })

  it('挪动：to 是挪完以后的位置', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
    expect(moveItem(['a', 'b', 'c'], 1, 99)).toEqual(['a', 'c', 'b'])
    expect(moveItem(['a', 'b', 'c'], 1, -5)).toEqual(['b', 'a', 'c'])
    expect(moveItem(['a', 'b'], 5, 0)).toEqual(['a', 'b'])
    const arr = ['a', 'b']
    moveItem(arr, 0, 1)
    expect(arr).toEqual(['a', 'b'])
  })
})

describe('tableOp / numericColumns', () => {
  const rows = [
    ['a', 'b'],
    ['1', '2'],
  ]

  it('加行、加列', () => {
    expect(tableOp(rows, 'addRow', 1)).toEqual([['a', 'b'], ['', ''], ['1', '2']])
    expect(tableOp(rows, 'addCol', 2)).toEqual([['a', 'b', ''], ['1', '2', '']])
  })

  it('删行、删列；至少留一格', () => {
    expect(tableOp(rows, 'delRow', 0)).toEqual([['1', '2']])
    expect(tableOp(rows, 'delCol', 0)).toEqual([['b'], ['2']])
    expect(tableOp([['x']], 'delRow', 0)).toEqual([['x']])
    expect(tableOp([['x']], 'delCol', 0)).toEqual([['x']])
  })

  it('补齐参差不齐的行；空表给一格', () => {
    expect(tableOp([['a', 'b', 'c'], ['1']], 'normalize')).toEqual([['a', 'b', 'c'], ['1', '', '']])
    expect(tableOp([], 'normalize')).toEqual([['']])
    expect(tableOp(undefined, 'normalize')).toEqual([['']])
  })

  it('不超过 30 行、10 列', () => {
    const big = Array.from({ length: 30 }, () => ['x'])
    expect(tableOp(big, 'addRow', 0)).toHaveLength(30)
    const wide = [new Array(10).fill('x')]
    expect(tableOp(wide, 'addCol', 0)[0]).toHaveLength(10)
  })

  it('不改原来的表', () => {
    tableOp(rows, 'addRow', 0)
    expect(rows).toEqual([['a', 'b'], ['1', '2']])
  })

  it('数字列（表头除外，空格子不算）', () => {
    expect(
      numericColumns([
        ['阶段', '流量', '耗时', '金额', '备注'],
        ['一', '5%', '412 ms', '¥1,200', '先切读'],
        ['二', '30%', '', '−3.5', '后切写'],
      ]),
    ).toEqual([false, true, true, true, false])
    expect(numericColumns([['只有表头']])).toEqual([false])
    expect(numericColumns([])).toEqual([])
  })
})

describe('slideLabel / isEmptySlide', () => {
  it('缩略图的名字', () => {
    expect(slideLabel({ title: '**风险**和应对\n第二行' })).toBe('风险和应对')
    expect(slideLabel({ number: '42%' })).toBe('42%')
    expect(slideLabel({ layout: 'blank' })).toBe('')
  })

  it('空页', () => {
    expect(isEmptySlide({ layout: 'bullets' })).toBe(true)
    expect(isEmptySlide({ layout: 'bullets', title: '  ' })).toBe(true)
    expect(isEmptySlide({ layout: 'bullets', body: 'x' })).toBe(false)
    expect(isEmptySlide({ layout: 'table', rows: [['', '']] })).toBe(true)
    expect(isEmptySlide({ layout: 'table', rows: [['', 'x']] })).toBe(false)
    expect(isEmptySlide({ layout: 'image', image: { src: 'content/a.png' } })).toBe(false)
    expect(isEmptySlide({ layout: 'blank' })).toBe(true)
    expect(isEmptySlide({ layout: 'blank', elements: [{}] })).toBe(false)
  })
})
