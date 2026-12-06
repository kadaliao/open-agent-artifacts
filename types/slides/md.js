// 幻灯片里的轻量 Markdown（docs/m4-contract.md §4）：段落、`-` / `1.` 列表（两层）、**粗**、*斜*、`代码`、[链接](https://…)。
// 解析是纯函数（单元测试见 packages/type-kit/test/slides-md.test.js）；渲染只用 createElement / textContent，不拼 HTML。
//
// 块的写法：
// - 空行分段；段内的单个换行就是换行（幻灯片上的字常常要手动断行）。
// - `- `、`* `、`1. `、`1) ` 开头的行是列表项；缩进 ≥ 2 个空格（或一个 tab）是第二层，更深的也算第二层。
// - 列表项下一行缩进了、又不是新列表项：接在这一项后面（换行）。不缩进的普通行结束列表，另起一段。

/** @typedef {{ t: 'text', v: string } | { t: 'b' | 'i', c: Inline[] } | { t: 'code', v: string } | { t: 'a', href: string, c: Inline[] }} Inline */
/** @typedef {{ inline: Inline[], children?: List }} Item */
/** @typedef {{ type: 'list', ordered: boolean, start: number, items: Item[] }} List */
/** @typedef {{ type: 'p', inline: Inline[] } | List} Block */

const LIST_RE = /^([ \t]*)([-*]|\d{1,3}[.)])[ \t]+(.*)$/

/** 链接只认 http(s) 和 mailto；别的（javascript: 之类）只留文字 */
export function safeHref(url) {
  const u = String(url || '').trim()
  return /^(https?:\/\/|mailto:)/i.test(u) ? u : null
}

const indentOf = (s) => {
  let n = 0
  for (const ch of s) n += ch === '\t' ? 4 : 1
  return n
}

/**
 * 解析成块。
 * @param {string} src
 * @returns {Block[]}
 */
export function parseBlocks(src) {
  const lines = String(src ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
  /** @type {Block[]} */
  const out = []
  let para = null // 正在写的段落的行
  let list = null // 正在写的第一层列表
  let last = null // 最后一个列表项（续行接到它后面）
  let base = 0 // 第一层列表项的缩进

  const endPara = () => {
    if (para) out.push({ type: 'p', inline: parseInline(para.join('\n')) })
    para = null
  }
  const endList = () => {
    list = null
    last = null
  }

  for (const line of lines) {
    if (!line.trim()) {
      endPara()
      endList()
      continue
    }
    const m = LIST_RE.exec(line)
    if (m) {
      endPara()
      const ind = indentOf(m[1])
      // 比这个列表第一项多缩进 2 格以上的是第二层
      const deep = list !== null && ind >= base + 2
      const ordered = /\d/.test(m[2])
      const start = ordered ? parseInt(m[2], 10) : 1
      const item = { inline: parseInline(m[3]), src: m[3] }
      if (deep) {
        const parent = list.items[list.items.length - 1]
        if (!parent.children || parent.children.ordered !== ordered)
          parent.children = { type: 'list', ordered, start, items: [] }
        parent.children.items.push(item)
      } else {
        if (!list || list.ordered !== ordered) {
          list = { type: 'list', ordered, start, items: [] }
          out.push(list)
          base = ind
        }
        list.items.push(item)
      }
      last = item
      continue
    }
    if (last && /^[ \t]+\S/.test(line)) {
      // 列表项的续行
      last.src += '\n' + line.trim()
      last.inline = parseInline(last.src)
      continue
    }
    endList()
    if (!para) para = []
    para.push(line.replace(/^[ \t]+/, ''))
  }
  endPara()
  // 去掉解析时留的 src
  const strip = (l) => {
    for (const it of l.items) {
      delete it.src
      if (it.children) strip(it.children)
    }
  }
  for (const b of out) if (b.type === 'list') strip(b)
  return out
}

const PUNCT = /[!-/:-@[-`{-~]/

/**
 * 解析行内标记。配不上对的标记按原样当文字。
 * @param {string} s
 * @returns {Inline[]}
 */
export function parseInline(s) {
  const out = []
  let text = ''
  const push = (node) => {
    if (text) out.push({ t: 'text', v: text })
    text = ''
    out.push(node)
  }
  let i = 0
  while (i < s.length) {
    const ch = s[i]
    if (ch === '\\' && i + 1 < s.length && PUNCT.test(s[i + 1])) {
      text += s[i + 1]
      i += 2
      continue
    }
    if (ch === '`') {
      const end = s.indexOf('`', i + 1)
      if (end > i + 1) {
        push({ t: 'code', v: s.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }
    if (ch === '*' && s[i + 1] === '*') {
      const end = findClose(s, i + 2, '**')
      if (end > i + 2) {
        push({ t: 'b', c: parseInline(s.slice(i + 2, end)) })
        i = end + 2
        continue
      }
    }
    if (ch === '*' && s[i + 1] !== '*' && s[i + 1] !== undefined && !/\s/.test(s[i + 1])) {
      const end = findClose(s, i + 1, '*')
      if (end > i + 1) {
        push({ t: 'i', c: parseInline(s.slice(i + 1, end)) })
        i = end + 1
        continue
      }
    }
    if (ch === '[') {
      const m = /^\[([^\]\n]+)\]\(([^)\s]+)\)/.exec(s.slice(i))
      if (m) {
        const href = safeHref(m[2])
        const c = parseInline(m[1])
        if (href) push({ t: 'a', href, c })
        else {
          // 不安全的链接只留文字
          if (text) out.push({ t: 'text', v: text })
          text = ''
          out.push(...c)
        }
        i += m[0].length
        continue
      }
    }
    text += ch
    i++
  }
  if (text) out.push({ t: 'text', v: text })
  return mergeText(out)
}

/** 找收尾的标记：前面不是空白；`*` 不能是 `**` 的一半 */
function findClose(s, from, mark) {
  let i = from
  while (i < s.length) {
    if (s[i] === '\\') {
      i += 2
      continue
    }
    if (s[i] === '`') {
      const end = s.indexOf('`', i + 1)
      if (end > i) {
        i = end + 1
        continue
      }
    }
    if (mark === '*' && s.startsWith('**', i)) {
      // 找 `*` 时碰到 `**`：是一段粗体就整段跳过；不然这两个星号都不算
      const e = findClose(s, i + 2, '**')
      i = e > i + 2 ? e + 2 : i + 2
      continue
    }
    if (s.startsWith(mark, i) && !/\s/.test(s[i - 1])) return i
    i++
  }
  return -1
}

function mergeText(nodes) {
  const out = []
  for (const n of nodes) {
    const prev = out[out.length - 1]
    if (n.t === 'text' && prev?.t === 'text') prev.v += n.v
    else out.push(n)
  }
  return out
}

/** 行内节点的纯文字 */
export function inlineText(nodes) {
  let s = ''
  for (const n of nodes) s += n.t === 'text' || n.t === 'code' ? n.v : inlineText(n.c)
  return s
}

/** 整段 Markdown 的纯文字（列表项一行一个，去掉标记） */
export function plainText(src) {
  const lines = []
  const list = (l) => {
    for (const it of l.items) {
      lines.push(inlineText(it.inline))
      if (it.children) list(it.children)
    }
  }
  for (const b of parseBlocks(src)) {
    if (b.type === 'p') lines.push(inlineText(b.inline))
    else list(b)
  }
  return lines.join('\n')
}

/** 文字里有没有 Markdown 标记（没有时编辑原文和看到的一样） */
export function hasMarkup(src) {
  const s = String(src ?? '')
  return /(^|\n)[ \t]*([-*]|\d{1,3}[.)])[ \t]/.test(s) || /\*\*|`|\[[^\]]+\]\(|\*\S/.test(s)
}

/**
 * ⌘B / ⌘I：给选中的字加上或去掉标记。selected 已经被标记包着时去掉，否则加上（首尾的空白留在外面）。
 * @param {string} selected
 * @param {'**' | '*' | '`'} mark
 */
export function toggleMark(selected, mark) {
  const s = String(selected ?? '')
  const lead = /^\s*/.exec(s)[0]
  const trail = /\s*$/.exec(s.slice(lead.length))[0]
  const core = s.slice(lead.length, s.length - trail.length)
  const n = mark.length
  const wrapped =
    core.length > 2 * n &&
    core.startsWith(mark) &&
    core.endsWith(mark) &&
    // `*` 不能把 `**粗**` 误当成斜体
    !(mark === '*' && core.startsWith('**') && core.endsWith('**') && !core.startsWith('***'))
  if (wrapped) return lead + core.slice(n, core.length - n) + trail
  if (!core) return s + mark + mark
  return lead + mark + core + mark + trail
}

// ---------- 渲染成 DOM ----------

function renderInline(doc, nodes, parent) {
  for (const n of nodes) {
    if (n.t === 'text') {
      // 段内换行 → <br>
      const parts = n.v.split('\n')
      parts.forEach((p, i) => {
        if (i) parent.appendChild(doc.createElement('br'))
        if (p) parent.appendChild(doc.createTextNode(p))
      })
    } else if (n.t === 'code') {
      const el = doc.createElement('code')
      el.textContent = n.v
      parent.appendChild(el)
    } else if (n.t === 'a') {
      const el = doc.createElement('a')
      el.href = n.href
      el.target = '_blank'
      el.rel = 'noopener noreferrer'
      renderInline(doc, n.c, el)
      parent.appendChild(el)
    } else {
      const el = doc.createElement(n.t === 'b' ? 'strong' : 'em')
      renderInline(doc, n.c, el)
      parent.appendChild(el)
    }
  }
}

function renderList(doc, l) {
  const el = doc.createElement(l.ordered ? 'ol' : 'ul')
  if (l.ordered && l.start !== 1) el.setAttribute('start', String(l.start))
  for (const it of l.items) {
    const li = doc.createElement('li')
    renderInline(doc, it.inline, li)
    if (it.children) li.appendChild(renderList(doc, it.children))
    el.appendChild(li)
  }
  return el
}

/**
 * Markdown → DocumentFragment
 * @param {Document} doc
 * @param {string} src
 */
export function renderMarkdown(doc, src) {
  const frag = doc.createDocumentFragment()
  for (const b of parseBlocks(src)) {
    if (b.type === 'p') {
      const p = doc.createElement('p')
      renderInline(doc, b.inline, p)
      frag.appendChild(p)
    } else frag.appendChild(renderList(doc, b))
  }
  return frag
}

/** 只有行内标记的一行（标题、数字、署名这种）→ DocumentFragment */
export function renderInlineMarkdown(doc, src) {
  const frag = doc.createDocumentFragment()
  renderInline(doc, parseInline(String(src ?? '')), frag)
  return frag
}
