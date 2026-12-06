// 幻灯片的轻量 Markdown：解析和渲染（types/slides/md.js）
import { describe, expect, it } from 'vitest'
import {
  hasMarkup,
  inlineText,
  parseBlocks,
  parseInline,
  plainText,
  renderInlineMarkdown,
  renderMarkdown,
  safeHref,
  toggleMark,
} from '../../../types/slides/md.js'

const html = (src) => {
  const div = document.createElement('div')
  div.append(renderMarkdown(document, src))
  return div.innerHTML
}

describe('parseInline', () => {
  it('纯文字原样', () => {
    expect(parseInline('订单服务 P99 延迟')).toEqual([{ t: 'text', v: '订单服务 P99 延迟' }])
  })

  it('粗体、斜体、代码、链接', () => {
    expect(parseInline('**粗** *斜* `x = 1` [文档](https://example.com/a)')).toEqual([
      { t: 'b', c: [{ t: 'text', v: '粗' }] },
      { t: 'text', v: ' ' },
      { t: 'i', c: [{ t: 'text', v: '斜' }] },
      { t: 'text', v: ' ' },
      { t: 'code', v: 'x = 1' },
      { t: 'text', v: ' ' },
      { t: 'a', href: 'https://example.com/a', c: [{ t: 'text', v: '文档' }] },
    ])
  })

  it('中文紧挨着标记也认', () => {
    expect(parseInline('先切**读接口**再切写接口')).toEqual([
      { t: 'text', v: '先切' },
      { t: 'b', c: [{ t: 'text', v: '读接口' }] },
      { t: 'text', v: '再切写接口' },
    ])
  })

  it('粗体里套斜体', () => {
    expect(parseInline('**很*重要*的事**')).toEqual([
      { t: 'b', c: [{ t: 'text', v: '很' }, { t: 'i', c: [{ t: 'text', v: '重要' }] }, { t: 'text', v: '的事' }] },
    ])
  })

  it('斜体里的粗体不会把斜体提前收尾', () => {
    expect(parseInline('*a **b** c*')).toEqual([
      { t: 'i', c: [{ t: 'text', v: 'a ' }, { t: 'b', c: [{ t: 'text', v: 'b' }] }, { t: 'text', v: ' c' }] },
    ])
  })

  it('配不上对的标记当文字', () => {
    expect(parseInline('3 * 4 = 12')).toEqual([{ t: 'text', v: '3 * 4 = 12' }])
    expect(parseInline('**没收尾')).toEqual([{ t: 'text', v: '**没收尾' }])
    expect(parseInline('`')).toEqual([{ t: 'text', v: '`' }])
    expect(parseInline('a ** b')).toEqual([{ t: 'text', v: 'a ** b' }])
  })

  it('收尾标记前是空白不算', () => {
    expect(parseInline('*a *')).toEqual([{ t: 'text', v: '*a *' }])
  })

  it('反斜杠转义', () => {
    expect(parseInline('\\*不是斜体\\*')).toEqual([{ t: 'text', v: '*不是斜体*' }])
    expect(parseInline('C:\\路径')).toEqual([{ t: 'text', v: 'C:\\路径' }])
  })

  it('代码里的标记不解析', () => {
    expect(parseInline('`**x**`')).toEqual([{ t: 'code', v: '**x**' }])
  })

  it('不安全的链接只留文字', () => {
    // 链接地址里不能有右括号：多出来的 `)` 当文字
    expect(parseInline('[点我](javascript:alert(1))')).toEqual([{ t: 'text', v: '点我)' }])
    expect(inlineText(parseInline('[点我](javascript:void)'))).toBe('点我')
    expect(parseInline('[点我](javascript:void)').some((n) => n.t === 'a')).toBe(false)
    expect(parseInline('[信](mailto:a@b.c)')[0]).toEqual({ t: 'a', href: 'mailto:a@b.c', c: [{ t: 'text', v: '信' }] })
  })

  it('链接文字里可以有粗体', () => {
    expect(parseInline('[**看**这里](https://x.y)')).toEqual([
      { t: 'a', href: 'https://x.y', c: [{ t: 'b', c: [{ t: 'text', v: '看' }] }, { t: 'text', v: '这里' }] },
    ])
  })
})

describe('safeHref', () => {
  it('只认 http(s) 和 mailto', () => {
    expect(safeHref('https://a.b')).toBe('https://a.b')
    expect(safeHref(' HTTP://a.b ')).toBe('HTTP://a.b')
    expect(safeHref('mailto:x@y.z')).toBe('mailto:x@y.z')
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('data:text/html,x')).toBeNull()
    expect(safeHref('/relative')).toBeNull()
    expect(safeHref('')).toBeNull()
    expect(safeHref(undefined)).toBeNull()
  })
})

describe('parseBlocks', () => {
  it('空行分段，段内换行留着', () => {
    const b = parseBlocks('第一段\n还是第一段\n\n第二段')
    expect(b).toEqual([
      { type: 'p', inline: [{ t: 'text', v: '第一段\n还是第一段' }] },
      { type: 'p', inline: [{ t: 'text', v: '第二段' }] },
    ])
  })

  it('无序列表，两层', () => {
    const b = parseBlocks('- 一\n  - 一点一\n  - 一点二\n- 二')
    expect(b).toHaveLength(1)
    expect(b[0].type).toBe('list')
    expect(b[0].ordered).toBe(false)
    expect(b[0].items.map((i) => inlineText(i.inline))).toEqual(['一', '二'])
    expect(b[0].items[0].children.items.map((i) => inlineText(i.inline))).toEqual(['一点一', '一点二'])
    expect(b[0].items[1].children).toBeUndefined()
  })

  it('`*` 也是列表标记；tab 缩进是第二层', () => {
    const b = parseBlocks('* a\n\t* b')
    expect(b[0].items[0].children.items[0].inline).toEqual([{ t: 'text', v: 'b' }])
  })

  it('有序列表记住起始号', () => {
    const b = parseBlocks('3. 三\n4. 四')
    expect(b[0]).toMatchObject({ type: 'list', ordered: true, start: 3 })
    expect(b[0].items).toHaveLength(2)
    expect(parseBlocks('1) 一')[0]).toMatchObject({ ordered: true, start: 1 })
  })

  it('更深的缩进也算第二层', () => {
    const b = parseBlocks('- a\n      - b')
    expect(b[0].items[0].children.items).toHaveLength(1)
  })

  it('第一行就缩进的列表项算第一层', () => {
    const b = parseBlocks('  - a\n  - b')
    expect(b[0].items).toHaveLength(2)
  })

  it('有序和无序换着来，分成两个列表', () => {
    const b = parseBlocks('- a\n1. b')
    expect(b.map((x) => x.ordered)).toEqual([false, true])
  })

  it('第二层的有序、无序换着来，换一个子列表', () => {
    const b = parseBlocks('- a\n  - x\n  1. y')
    expect(b[0].items[0].children).toMatchObject({ ordered: true })
    expect(b[0].items[0].children.items).toHaveLength(1)
  })

  it('缩进的续行接在列表项后面', () => {
    const b = parseBlocks('- 很长的一项\n  接着写\n- 下一项')
    expect(b[0].items[0].inline).toEqual([{ t: 'text', v: '很长的一项\n接着写' }])
    expect(b[0].items).toHaveLength(2)
  })

  it('续行里的粗体能跨行配对', () => {
    const b = parseBlocks('- **开始\n  结束**')
    expect(b[0].items[0].inline[0].t).toBe('b')
  })

  it('不缩进的行结束列表，另起一段', () => {
    const b = parseBlocks('- a\n- b\n结论')
    expect(b.map((x) => x.type)).toEqual(['list', 'p'])
  })

  it('段落后面直接跟列表', () => {
    const b = parseBlocks('要点：\n- a\n- b')
    expect(b.map((x) => x.type)).toEqual(['p', 'list'])
  })

  it('空行结束列表', () => {
    const b = parseBlocks('- a\n\n- b')
    expect(b).toHaveLength(2)
  })

  it('CRLF、空串、null', () => {
    expect(parseBlocks('a\r\nb')).toEqual([{ type: 'p', inline: [{ t: 'text', v: 'a\nb' }] }])
    expect(parseBlocks('')).toEqual([])
    expect(parseBlocks(null)).toEqual([])
    expect(parseBlocks('   \n\n  ')).toEqual([])
  })

  it('“-” 后面没有空格不是列表', () => {
    expect(parseBlocks('-38%')[0].type).toBe('p')
    expect(parseBlocks('2026.12')[0].type).toBe('p')
  })

  it('结果里不留解析用的中间字段', () => {
    const b = parseBlocks('- a\n  - b')
    expect(JSON.stringify(b)).not.toContain('"src"')
  })
})

describe('plainText / hasMarkup', () => {
  it('去掉标记，列表项一行一个', () => {
    expect(plainText('**能不能**开始\n\n- a\n  - *b*\n1. `c`')).toBe('能不能开始\na\nb\nc')
  })

  it('有没有标记', () => {
    expect(hasMarkup('普通的字')).toBe(false)
    expect(hasMarkup('3 * 4')).toBe(false)
    expect(hasMarkup('- a')).toBe(true)
    expect(hasMarkup('**a**')).toBe(true)
    expect(hasMarkup('`a`')).toBe(true)
    expect(hasMarkup('[a](https://b)')).toBe(true)
    expect(hasMarkup('2. 第二')).toBe(true)
  })
})

describe('toggleMark', () => {
  it('加上标记', () => {
    expect(toggleMark('重点', '**')).toBe('**重点**')
    expect(toggleMark('x', '*')).toBe('*x*')
    expect(toggleMark('cmd', '`')).toBe('`cmd`')
  })

  it('首尾空白留在外面', () => {
    expect(toggleMark(' 重点 ', '**')).toBe(' **重点** ')
  })

  it('已经包着的去掉', () => {
    expect(toggleMark('**重点**', '**')).toBe('重点')
    expect(toggleMark(' *x* ', '*')).toBe(' x ')
  })

  it('斜体不把粗体当成自己的', () => {
    expect(toggleMark('**粗**', '*')).toBe('***粗***')
    expect(toggleMark('***粗斜***', '*')).toBe('**粗斜**')
  })

  it('什么都没选：放一对标记', () => {
    expect(toggleMark('', '**')).toBe('****')
  })

  it('来回切两次回到原样', () => {
    for (const s of ['a', '中文 字', '**x**', 'a*b']) {
      for (const m of ['**', '*', '`']) {
        const once = toggleMark(s, m)
        expect(toggleMark(once, m)).toBe(s)
      }
    }
  })
})

describe('renderMarkdown', () => {
  it('段落和换行', () => {
    expect(html('一\n二\n\n三')).toBe('<p>一<br>二</p><p>三</p>')
  })

  it('列表、子列表、起始号', () => {
    expect(html('- a\n  - b')).toBe('<ul><li>a<ul><li>b</li></ul></li></ul>')
    expect(html('2. x')).toBe('<ol start="2"><li>x</li></ol>')
    expect(html('1. x')).toBe('<ol><li>x</li></ol>')
  })

  it('行内标记', () => {
    expect(html('**b** *i* `c`')).toBe('<p><strong>b</strong> <em>i</em> <code>c</code></p>')
  })

  it('链接新窗口打开，不带 opener', () => {
    const div = document.createElement('div')
    div.append(renderMarkdown(document, '[文档](https://example.com)'))
    const a = div.querySelector('a')
    expect(a.getAttribute('href')).toBe('https://example.com')
    expect(a.target).toBe('_blank')
    expect(a.rel).toBe('noopener noreferrer')
  })

  it('HTML 原样当文字，不会变成标签', () => {
    expect(html('<img src=x onerror=alert(1)>')).toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p>')
    const div = document.createElement('div')
    div.append(renderMarkdown(document, '**<b>x</b>**'))
    expect(div.querySelectorAll('b')).toHaveLength(0)
    expect(div.textContent).toBe('<b>x</b>')
  })

  it('只有行内的一行', () => {
    const span = document.createElement('span')
    span.append(renderInlineMarkdown(document, '订单 **P99**\n下降'))
    expect(span.innerHTML).toBe('订单 <strong>P99</strong><br>下降')
  })
})
