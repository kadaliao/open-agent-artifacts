// 数据看板的页面（docs/m4-contract.md §3）：读 content/dashboard.json，按每个部件的来源取数、算数、画图；
// 有编辑权限的人能改标题、副标题、部件标题、说明文字，拖动调顺序、拖右边改宽度，删部件，换图表种类；
// 每个数点开能看到来源；库、作品数据变了几秒内重算；导出 PNG（整张）、CSV（每个部件的数）。
import { boot, download, fatal, liveDoc, onLang, statusBadge, t, toast } from './kit.js'
import { Cancelled, Sources, computeWidget, dataKey, sourcesOf } from './data.js'
import { CHART_KINDS, MIN_W, checkDoc, describeSource, describeValue, moveWidget, widthOf } from './model.js'
import * as V from './view.js'
import * as X from './export.js'
import * as F from './format.js'
import { OTHER, getter, toNum } from './agg.js'

const PATH = 'content/dashboard.json'
const { h } = V

const ctx = {
  caps: {},
  lang: 'zh',
  doc: null,
  editable: false,
  srcs: null,
  results: new Map(), // 部件 id → 结果
  keys: new Map(), // 部件 id → 算这个结果时的 dataKey
  cards: new Map(), // 部件 id → 卡片
  tableView: new Set(), // 正在看数据表的部件
  seq: 0,
  updatedAt: 0,
}

const app = document.getElementById('app')
const grid = document.getElementById('grid')
const titleEl = document.getElementById('title')
const subEl = document.getElementById('subtitle')
const toolsEl = document.getElementById('tools')
const updatedEl = document.getElementById('updated')

const widgets = () => (Array.isArray(ctx.doc?.data?.widgets) ? ctx.doc.data.widgets : [])
const widgetById = (id) => widgets().find((w) => w?.id === id)
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
const MOD = isMac ? '⌘' : 'Ctrl+'
const ALT = isMac ? '⌥' : 'Alt+'
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// ---------- 启动 ----------

async function main() {
  let b
  try {
    b = await boot(['content', 'databases', 'db', 'user', 'downloads'])
  } catch (e) {
    fatal(e)
    return
  }
  ctx.caps = b.caps
  ctx.lang = b.lang
  let me = null
  try {
    me = (await b.caps.user?.me()) ?? null
  } catch {}
  const people = new Map()
  try {
    for (const p of (await b.caps.user?.members()) ?? []) people.set(p.id, p.name)
  } catch {}
  ctx.srcs = new Sources(b.caps, { anonymous: !me || me.kind === 'anonymous', people, onChange: (kind, name) => sourceChanged(kind, name) })

  // 内容：有 content 能力用 liveDoc（自动保存、合并别人的改动）；公开链接没有，读这一版的文件
  let raw = ''
  try {
    if (b.caps.content) {
      raw = await b.caps.content.read(PATH)
      JSON.parse(raw)
      ctx.doc = await liveDoc(b.caps.content, { path: PATH })
    } else {
      const r = await fetch(PATH)
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      raw = await r.text()
      ctx.doc = staticDoc(JSON.parse(raw))
    }
  } catch (e) {
    broken(String(e?.message ?? e), raw)
    return
  }
  const chk = checkDoc(ctx.doc.data)
  if (!chk.ok) {
    broken(chk.error, raw)
    return
  }
  ctx.editable = !!ctx.doc.editable
  document.documentElement.classList.toggle('can-edit', ctx.editable)

  // 顶栏的工具：保存状态、导出
  const exportBtn = h('button', { type: 'button', class: 'k-btn k-btn-ghost', id: 'export', 'aria-haspopup': 'menu', onclick: (e) => exportMenu(e.currentTarget) }, V.h('span', { class: 'ic', html: V.ICONS.download }), h('span', { class: 'lbl' }))
  const badge = ctx.caps.content ? statusBadge(ctx.doc) : null
  if (badge && !ctx.editable) badge.hidden = true
  toolsEl.replaceChildren(...[badge, exportBtn].filter(Boolean))

  setupHeader()
  setupGrid()
  setupKeys()
  ctx.doc.onChange(() => {
    renderAll()
    refresh()
  })
  onLang((l) => {
    ctx.lang = l
    for (const c of ctx.cards.values()) c._sig = null
    renderAll()
  })
  renderAll()
  performance.mark?.('dash-shell') // 骨架画出来、能编辑了（数还在取）
  await refresh()
  app.removeAttribute('aria-busy')
  document.documentElement.dataset.dash = 'ready'
  performance.mark?.('dash-ready') // 所有部件都算完
}

/** 公开链接：只读的内容 */
function staticDoc(data) {
  return {
    data,
    editable: false,
    status: 'readonly',
    version: 0,
    update() {},
    replace() {},
    undo: () => false,
    redo: () => false,
    flush: async () => {},
    onChange: () => () => {},
    onStatus: () => () => {},
  }
}

/** 内容文件坏了：说清楚，给原文 */
function broken(msg, raw) {
  app.removeAttribute('aria-busy')
  document.documentElement.dataset.dash = 'broken'
  const pre = h('pre', { class: 'raw', hidden: true, text: raw || '' })
  const btn = h('button', {
    type: 'button',
    class: 'k-btn',
    text: t({ zh: '查看原文', en: 'View source' }),
    onclick: () => {
      pre.hidden = !pre.hidden
    },
  })
  app.replaceChildren(
    h(
      'div',
      { class: 'broken' },
      h('h1', { text: t({ zh: '看板的内容文件打不开', en: "The dashboard's content file can't be read" }) }),
      h('p', { text: t({ zh: '文件不是看板能认的格式（可能是手改坏了，或者是老版本）。', en: "The file isn't in a format the dashboard understands (it may have been edited by hand, or be from an older version)." }) }),
      h('p', { class: 'why', text: msg }),
      raw ? btn : null,
      pre,
    ),
  )
}

// ---------- 取数、重算 ----------

/** 算有变化的部件（ids 给了就只算这些，而且一定重算） */
function refresh(ids) {
  const jobs = []
  for (const w of widgets()) {
    if (!w || typeof w.id !== 'string') continue
    if (ids && !ids.has(w.id)) continue
    const key = dataKey(w)
    if (!ids && ctx.keys.get(w.id) === key && ctx.results.has(w.id)) continue
    ctx.keys.set(w.id, key)
    const prev = ctx.results.get(w.id)
    if (prev && prev.state !== 'loading' && ids) {
      // 库变了：先留着旧的图（淡一点），算好了再换
      ctx.results.set(w.id, { ...prev, refreshing: true, v: ++ctx.seq })
    } else if (!prev || !ids) ctx.results.set(w.id, { state: 'loading', v: ++ctx.seq })
    renderCard(w)
    jobs.push(
      computeWidget(ctx.srcs, w).then(
        (r) => {
          if (ctx.keys.get(w.id) !== key) return
          ctx.results.set(w.id, { ...r, v: ++ctx.seq })
          const cur = widgetById(w.id)
          if (cur) renderCard(cur)
        },
        (e) => {
          if (e instanceof Cancelled) return
          if (ctx.keys.get(w.id) !== key) return
          ctx.results.set(w.id, { state: 'error', error: e, v: ++ctx.seq })
          const cur = widgetById(w.id)
          if (cur) renderCard(cur)
        },
      ),
    )
  }
  return Promise.all(jobs).then(() => {
    ctx.updatedAt = Date.now()
    renderUpdated()
  })
}

/** 库或集合变了：重算用到它的部件 */
function sourceChanged(kind, name) {
  const ids = new Set()
  for (const w of widgets()) if (sourcesOf(w).some(([k, n]) => k === kind && n === name)) ids.add(w.id)
  if (ids.size) refresh(ids)
}

function renderUpdated() {
  if (!ctx.updatedAt) return
  updatedEl.textContent = t({ zh: '数据更新于 ', en: 'Data updated ' }) + F.formatClock(ctx.updatedAt)
  updatedEl.title = t({ zh: '库和作品数据有变化时自动重算', en: 'Recomputed automatically when the data changes' })
}

// ---------- 顶部 ----------

function setupHeader() {
  editable(titleEl, {
    placeholder: { zh: '无标题看板', en: 'Untitled dashboard' },
    get: () => ctx.doc.data.title ?? '',
    set: (v) =>
      ctx.doc.update((d) => {
        d.title = v
      }),
  })
  editable(subEl, {
    placeholder: { zh: '添加副标题', en: 'Add a subtitle' },
    get: () => ctx.doc.data.subtitle ?? '',
    set: (v) =>
      ctx.doc.update((d) => {
        if (v) d.subtitle = v
        else delete d.subtitle
      }),
  })
}

function renderHeader() {
  const d = ctx.doc.data
  setText(titleEl, d.title ?? '')
  setText(subEl, d.subtitle ?? '')
  subEl.hidden = !ctx.editable && !d.subtitle
  titleEl.dataset.placeholder = t({ zh: '无标题看板', en: 'Untitled dashboard' })
  subEl.dataset.placeholder = t({ zh: '添加副标题', en: 'Add a subtitle' })
  document.title = d.title || t({ zh: '数据看板', en: 'Dashboard' })
  const lbl = document.querySelector('#export .lbl')
  if (lbl) lbl.textContent = t({ zh: '导出', en: 'Export' })
  renderUpdated()
}

/** 不在改这个元素时才换字 */
function setText(el, v) {
  if (document.activeElement === el) return
  if (el.textContent !== v) el.textContent = v
}

/**
 * 能直接改的字（标题、说明……）：Enter 完成（多行的 ⇧Enter 换行）、Esc 放弃，失焦时存。
 */
function editable(el, { get, set, multiline = false, placeholder }) {
  if (!ctx.editable) return
  el.contentEditable = 'plaintext-only'
  if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true'
  el.spellcheck = false
  el.classList.add('editable')
  el.setAttribute('role', 'textbox')
  if (placeholder) el.setAttribute('aria-label', t(placeholder))
  el.addEventListener('focus', () => {
    el._orig = get()
  })
  el.addEventListener('keydown', (e) => {
    if (e.isComposing) return
    if (e.key === 'Enter' && (!multiline || !e.shiftKey)) {
      e.preventDefault()
      el.blur()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      el.textContent = el._orig ?? get()
      el.blur()
    }
  })
  el.addEventListener('paste', (e) => {
    // 只要纯文字
    e.preventDefault()
    const text = e.clipboardData?.getData('text/plain') ?? ''
    document.execCommand('insertText', false, multiline ? text : text.replace(/\s+/g, ' '))
  })
  el.addEventListener('blur', () => {
    let v = el.innerText ?? el.textContent
    v = multiline ? v.replace(/\n{3,}/g, '\n\n').trim() : v.replace(/\s+/g, ' ').trim()
    if (v !== (get() ?? '')) set(v)
    else el.textContent = get() ?? ''
  })
}

// ---------- 卡片 ----------

function setupGrid() {
  // 悬停、点开：交给卡片里的 .plot（图表）、.kpi-value、表格的数
  grid.addEventListener('pointermove', onHover)
  grid.addEventListener('pointerleave', () => {
    V.hideTip()
    clearHover()
  })
  grid.addEventListener('click', onClick)
  grid.addEventListener('keydown', onPlotKey)
  grid.addEventListener('focusout', (e) => {
    if (e.target.classList?.contains('plot')) {
      V.hideTip()
      clearHover()
    }
  })
  const ro = new ResizeObserver((entries) => {
    for (const en of entries) {
      const plot = en.target
      const w = Math.floor(plot.clientWidth)
      if (w && w !== plot._w) {
        plot._w = w
        const card = plot.closest('.card')
        const wd = widgetById(card?.dataset.widget)
        const r = ctx.results.get(wd?.id)
        if (wd && r?.model) V.drawChart(plot, wd, r, ctx)
      }
    }
  })
  ctx.ro = ro
}

function renderAll() {
  renderHeader()
  const list = widgets()
  const seen = new Set()
  const order = []
  list.forEach((w, i) => {
    const id = typeof w?.id === 'string' && !seen.has(w.id) ? w.id : `\u0000bad${i}`
    seen.add(id)
    order.push(id)
    renderCard(w, id)
  })
  // 删掉没有了的，按顺序排
  for (const [id, c] of ctx.cards) {
    if (!seen.has(id)) {
      c.remove()
      ctx.cards.delete(id)
      ctx.results.delete(id)
      ctx.keys.delete(id)
    }
  }
  let prev = null
  for (const id of order) {
    const c = ctx.cards.get(id)
    if (!c) continue
    const want = prev ? prev.nextSibling : grid.firstChild
    if (want !== c) grid.insertBefore(c, want)
    prev = c
  }
  let empty = document.getElementById('empty')
  if (!list.length) {
    if (!empty) {
      empty = h(
        'div',
        { id: 'empty', class: 'empty-board' },
        h('b', { text: t({ zh: '这个看板还没有部件', en: 'This dashboard has no widgets yet' }) }),
        h('p', { text: t({ zh: '让 agent 按类型说明加部件：数据库、作品数据，或者写明出处的数。', en: 'Ask the agent to add widgets from a database, the artifact’s own data, or numbers with a cited source.' }) }),
      )
      grid.after(empty)
    }
  } else empty?.remove()
}

/** 建或更新一张卡片（内容没变就不重画） */
function renderCard(w, id = w?.id) {
  let card = ctx.cards.get(id)
  if (!card) {
    card = buildCard(id)
    ctx.cards.set(id, card)
    if (!card.isConnected) grid.append(card)
  }
  const r = ctx.results.get(id)
  const kind = w?.kind
  card.dataset.kind = kind ?? ''
  card.dataset.state = r?.state ?? 'loading'
  card.style.gridColumn = `span ${widthOf(w)}`
  card.classList.toggle('refreshing', !!r?.refreshing)
  // 标题
  const titleH = card.querySelector('.card-title')
  setText(titleH, typeof w?.title === 'string' ? w.title : '')
  titleH.hidden = !ctx.editable && !w?.title
  // KPI 的标题只占一行，放不下时是省略号：完整的字放在悬停提示里
  if (kind === 'kpi' && typeof w?.title === 'string' && w.title) titleH.title = w.title
  else titleH.removeAttribute('title')
  titleH.dataset.placeholder = t({ zh: '添加标题', en: 'Add a title' })
  // 来源标记
  const srcSlot = card.querySelector('.src-slot')
  const srcSig = JSON.stringify([w?.source, w?.cite, r?.info?.name, r?.state, ctx.lang])
  if (srcSlot._sig !== srcSig) {
    srcSlot._sig = srcSig
    srcSlot.replaceChildren(kind && kind !== 'text' && (w.source || w.cite) ? V.sourceChip(w, r) : '')
  }
  // 内容
  const body = card.querySelector('.card-body')
  const sig = JSON.stringify([dataKey(w), r?.v ?? 0, ctx.lang, ctx.tableView.has(id), ctx.editable])
  if (card._sig !== sig) {
    card._sig = sig
    renderBody(body, w, r)
  }
  // 说明文字
  const note = card.querySelector('.card-note')
  setText(note, typeof w?.note === 'string' ? w.note : '')
  note.hidden = !w?.note && document.activeElement !== note
  note.dataset.placeholder = t({ zh: '添加说明', en: 'Add a note' })
  card.querySelector('.menu-btn')?.setAttribute('aria-label', t({ zh: '部件菜单', en: 'Widget menu' }))
  card.querySelector('.grip')?.setAttribute('aria-label', t({ zh: `拖动调整顺序（${ALT}← / ${ALT}→）`, en: `Drag to reorder (${ALT}← / ${ALT}→)` }))
  card.querySelector('.rs')?.setAttribute('aria-label', t({ zh: '拖动改宽度', en: 'Drag to resize' }))
  return card
}

function buildCard(id) {
  const titleH = h('h3', { class: 'card-title' })
  const card = h(
    'article',
    { class: 'card', 'data-widget': id },
    h(
      'header',
      { class: 'card-head' },
      ctx.editable ? h('button', { type: 'button', class: 'grip', 'data-noexport': '', html: V.ICONS.grip, onpointerdown: (e) => startDrag(e, card) }) : null,
      titleH,
      h('span', { class: 'src-slot' }),
      h('button', { type: 'button', class: 'menu-btn k-icon-btn', 'data-noexport': '', 'aria-haspopup': 'menu', html: V.ICONS.more, onclick: (e) => cardMenu(e.currentTarget, card.dataset.widget) }),
    ),
    h('div', { class: 'card-body' }),
    h('p', { class: 'card-note' }),
    ctx.editable ? h('div', { class: 'rs', 'data-noexport': '', role: 'separator', 'aria-orientation': 'vertical', onpointerdown: (e) => startResize(e, card) }) : null,
  )
  editable(titleH, {
    placeholder: { zh: '部件标题', en: 'Widget title' },
    get: () => widgetById(card.dataset.widget)?.title ?? '',
    set: (v) =>
      updateWidget(card.dataset.widget, (w) => {
        if (v) w.title = v
        else delete w.title
      }),
  })
  const note = card.querySelector('.card-note')
  editable(note, {
    multiline: true,
    placeholder: { zh: '说明文字', en: 'Note' },
    get: () => widgetById(card.dataset.widget)?.note ?? '',
    set: (v) =>
      updateWidget(card.dataset.widget, (w) => {
        if (v) w.note = v
        else delete w.note
      }),
  })
  // 没有说明时藏起来（从菜单“添加说明”打开），写完是空的就再藏起来
  note.addEventListener('focusout', () =>
    setTimeout(() => {
      if (document.activeElement !== note && !widgetById(card.dataset.widget)?.note) note.hidden = true
    }),
  )
  return card
}

function updateWidget(id, fn) {
  ctx.doc.update((d) => {
    const w = d.widgets.find((x) => x.id === id)
    if (w) fn(w, d)
  })
}

function renderBody(body, w, r) {
  ctx.ro?.unobserve?.(body.querySelector('.plot') ?? body)
  if (!w || typeof w !== 'object' || !w.kind) {
    body.replaceChildren(V.stateBox({ state: 'invalid', error: 'a widget must be an object with id and kind' }, w, ctx))
    return
  }
  if (w.kind === 'text') {
    body.replaceChildren(r?.state === 'invalid' ? V.stateBox(r, w, ctx) : textWidget(w))
    return
  }
  if (!r || r.state !== 'ready') {
    body.replaceChildren(V.stateBox(r, w, ctx) ?? '')
    return
  }
  const lang = ctx.lang
  if (ctx.tableView.has(w.id)) {
    const tbl = V.tableOf(w, r, lang)
    body.replaceChildren(tbl ? V.dataTableView(tbl) : '')
    return
  }
  const parts = []
  if (w.kind === 'kpi') parts.push(V.kpiBody(w, r, ctx))
  else if (w.kind === 'table') parts.push(V.tableBody(w, r, ctx))
  else {
    const cm = V.chartModel(w, r.model, lang)
    if (w.kind !== 'donut') {
      const lg = V.legend(cm, w.kind === 'bar' ? 'bar' : 'line')
      if (lg) parts.push(lg)
    }
    const plot = h('div', { class: 'plot', tabindex: '0', role: 'group', 'aria-label': (w.title || t(V.KIND_NAME[w.kind])) + t({ zh: '：用 ← → 看每个数，Enter 看来源', en: ': use ← → to read each value, Enter for its source' }) })
    parts.push(plot)
  }
  const foot = footText(w, r)
  if (foot) parts.push(h('p', { class: 'foot', text: foot }))
  body.replaceChildren(...parts)
  const plot = body.querySelector('.plot')
  if (plot) {
    plot._w = 0
    ctx.ro.observe(plot)
    if (plot.clientWidth) {
      plot._w = Math.floor(plot.clientWidth)
      V.drawChart(plot, w, r, ctx)
    }
  }
}

/** 卡片底下的小字：只显示了前几组、前几行，取数被截断 */
function footText(w, r) {
  const out = []
  if (r.model?.hidden) out.push(t({ zh: `只显示前 ${r.model.groups.length} 组，还有 ${r.model.hidden} 组`, en: `Top ${r.model.groups.length} shown; ${r.model.hidden} more groups` }))
  if (r.table && r.table.total > r.table.rows.length) out.push(t({ zh: `共 ${r.table.total} 行，显示前 ${r.table.rows.length} 行`, en: `${r.table.rows.length} of ${r.table.total} rows` }))
  if (r.model?.undated) out.push(t({ zh: `${r.model.undated} 行没有日期，没算进来`, en: `${r.model.undated} rows without a date are left out` }))
  if (r.info?.truncated) out.push(t({ zh: '数据太多，只算了前 2 万行', en: 'Only the first 20,000 rows were used' }))
  return out.join(' · ')
}

/** 文字部件：能改的人点一下就是编辑框（Markdown） */
function textWidget(w) {
  const view = V.textBody(w)
  if (!ctx.editable) return view
  view.classList.add('md-edit')
  view.tabIndex = 0
  view.title = t({ zh: '点一下改文字', en: 'Click to edit' })
  const open = (e) => {
    if (e?.target?.closest?.('a')) return
    const ta = h('textarea', { class: 'md-area', spellcheck: 'false', 'aria-label': t({ zh: '文字（Markdown）', en: 'Text (Markdown)' }) })
    ta.value = w.text ?? ''
    const hint = h('p', { class: 'md-hint', text: t({ zh: 'Markdown：**粗体**、*斜体*、- 列表、[链接](https://…)。⌘Enter 完成，Esc 放弃', en: 'Markdown: **bold**, *italic*, - lists, [links](https://…). ⌘Enter to finish, Esc to cancel' }) })
    const box = h('div', { class: 'md-editor' }, ta, hint)
    view.replaceWith(box)
    const fit = () => {
      ta.style.height = 'auto'
      ta.style.height = ta.scrollHeight + 2 + 'px'
    }
    fit()
    ta.focus()
    let done = false
    const finish = (save) => {
      if (done) return
      done = true
      const v = ta.value.replace(/\s+$/, '')
      if (save && v !== (w.text ?? '') && v.trim()) updateWidget(w.id, (x) => (x.text = v))
      else {
        const card = ctx.cards.get(w.id)
        if (card) card._sig = null
        const cur = widgetById(w.id)
        if (cur) renderCard(cur)
      }
    }
    ta.addEventListener('input', fit)
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        finish(false)
      } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        finish(true)
      }
    })
    ta.addEventListener('blur', () => finish(true))
  }
  view.addEventListener('click', open)
  view.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      open()
    }
  })
  return view
}

// ---------- 悬停、点开 ----------

function hitIndex(plot, e) {
  const hit = plot._hit
  if (!hit) return null
  if (hit.kind === 'line') {
    const svg = plot.querySelector('svg')
    const rect = svg.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const p = hit.out.plot
    if (x < p.left - 4 || x > p.left + p.width + 4 || y < p.top - 6 || y > p.top + p.height + 6) return null
    let best = 0
    hit.out.xs.forEach((xx, i) => {
      if (Math.abs(xx - x) < Math.abs(hit.out.xs[best] - x)) best = i
    })
    return best
  }
  const m = e.target.closest?.('[data-i]')
  return m && plot.contains(m) ? Number(m.dataset.i) : null
}

function onHover(e) {
  if (dragging) return
  const plot = e.target.closest?.('.plot')
  if (!plot) {
    V.hideTip()
    clearHover()
    return
  }
  const i = hitIndex(plot, e)
  if (i === null) {
    V.hideTip()
    clearHover(plot)
    return
  }
  const card = plot.closest('.card')
  const w = widgetById(card.dataset.widget)
  const r = ctx.results.get(w?.id)
  if (!w || !r) return
  highlight(plot, i)
  V.showTip(e.clientX, e.clientY, tipContent(w, r, plot, i))
}

let hovered = null
function clearHover(except) {
  if (hovered && hovered !== except) {
    hovered.removeAttribute('data-hover')
    for (const el of hovered.querySelectorAll('.hl')) el.classList.remove('hl')
    const xh = hovered.querySelector('.xh')
    if (xh) xh.setAttribute('visibility', 'hidden')
    hovered.querySelector('.hd')?.replaceChildren()
    hovered = null
  }
}

function highlight(plot, i) {
  if (hovered && hovered !== plot) clearHover()
  if (plot.dataset.hover === String(i)) return
  hovered = plot
  plot.dataset.hover = String(i)
  for (const el of plot.querySelectorAll('.hl')) el.classList.remove('hl')
  for (const el of plot.querySelectorAll(`[data-i="${i}"]`)) el.classList.add('hl')
  const hit = plot._hit
  if (hit?.kind === 'line') {
    const xh = plot.querySelector('.xh')
    const x = hit.out.xs[i]
    xh.setAttribute('x1', x)
    xh.setAttribute('x2', x)
    xh.setAttribute('visibility', 'visible')
    const hd = plot.querySelector('.hd')
    const ns = 'http://www.w3.org/2000/svg'
    hd.replaceChildren(
      ...hit.out.points[i]
        .map((p, si) => {
          if (!p) return null
          const c = document.createElementNS(ns, 'circle')
          c.setAttribute('cx', p.x)
          c.setAttribute('cy', p.y)
          c.setAttribute('r', '4')
          const w = widgetById(plot.closest('.card').dataset.widget)
          const other = ctx.results.get(w?.id)?.model?.series?.[si]?.key === OTHER
          c.setAttribute('class', 'end ' + (other ? 'so' : `s${si % 8}`))
          return c
        })
        .filter(Boolean),
    )
  }
}

/** 一组（或一块）的数据：分组键、各系列的值、行 */
function groupAt(w, r, plot, i) {
  if (plot?._hit?.kind === 'donut') {
    const s = plot._hit.slices[i]
    return s ? { key: s.key, values: [s.total], rows: s.all ? [s.all] : s.rows, total: s.total, folded: s.folded } : null
  }
  return r.model?.groups[i] ?? null
}

function tipContent(w, r, plot, i) {
  const lang = ctx.lang
  const g = groupAt(w, r, plot, i)
  const box = h('div', { class: 'tip-in' })
  if (!g) return box
  const m = r.model
  box.append(h('div', { class: 'tip-h', text: V.keyLong(m, g.key, lang) + (g.folded ? t({ zh: `（${g.folded} 组）`, en: ` (${g.folded} groups)` }) : '') }))
  const multi = m.series.length > 1 && plot?._hit?.kind !== 'donut'
  if (multi) {
    g.values.forEach((v, si) => {
      if (v === null || v === undefined) return
      box.append(h('div', { class: 'tip-row' }, h('i', { class: `key k-line ${m.series[si].key === OTHER ? 'so' : 's' + (si % 8)}` }), h('span', { class: 'tip-n', text: V.seriesName(m, si, lang) }), h('b', { text: V.fmtValue(w, v, lang) })))
    })
  } else {
    const v = plot?._hit?.kind === 'donut' ? g.total : g.values[0]
    const row = h('div', { class: 'tip-big' }, h('b', { text: V.fmtValue(w, v, lang) }))
    if (plot?._hit?.kind === 'donut' && plot._hit.total) row.append(h('span', { class: 'tip-pct', text: F.formatValue(v / plot._hit.total, { style: 'percent' }, lang) }))
    box.append(row)
  }
  const foot = []
  const n = g.rows ? new Set(g.rows.flat()).size : null
  if (r.info?.kind === 'cite') foot.push(t({ zh: '出处：', en: 'Source: ' }) + (w.cite?.text ?? ''))
  else {
    if (n !== null) foot.push(t({ zh: `${n} 行`, en: `${n} ${n === 1 ? 'row' : 'rows'}` }))
    foot.push(describeValue(w.value, lang))
    if (r.info?.name) foot.push(r.info.name)
  }
  box.append(h('div', { class: 'tip-f', text: foot.join(' · ') }))
  box.append(h('div', { class: 'tip-hint', text: t({ zh: '点一下看来源', en: 'Click for the source' }) }))
  return box
}

function onClick(e) {
  if (e.target.closest?.('.src-btn')) {
    const card = e.target.closest('.card')
    return sourcePop(e.target.closest('.src-btn'), card.dataset.widget)
  }
  const num = e.target.closest?.('.kpi-value')
  if (num) return sourcePop(num, num.closest('.card').dataset.widget)
  const cell = e.target.closest?.('.cell-num')
  if (cell) return detailPop(cell, cell.closest('.card').dataset.widget, Number(cell.dataset.i))
  const leg = e.target.closest?.('.dn-legend li')
  if (leg) return detailPop(leg, leg.closest('.card').dataset.widget, Number(leg.dataset.i))
  const plot = e.target.closest?.('.plot')
  if (plot) {
    const i = hitIndex(plot, e)
    if (i !== null) {
      V.hideTip()
      detailPop(null, plot.closest('.card').dataset.widget, i, { x: e.clientX, y: e.clientY }, plot)
    }
  }
}

/** 图表的键盘：← → 一个个看，Enter 看来源 */
function onPlotKey(e) {
  const plot = e.target.classList?.contains('plot') ? e.target : null
  if (!plot || !plot._hit) return
  const card = plot.closest('.card')
  const w = widgetById(card.dataset.widget)
  const r = ctx.results.get(w?.id)
  const n = plot._hit.kind === 'donut' ? plot._hit.slices.length : r?.model?.groups.length ?? 0
  if (!n) return
  let i = plot.dataset.hover === undefined ? -1 : Number(plot.dataset.hover)
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') i = Math.min(n - 1, i + 1)
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') i = Math.max(0, i < 0 ? 0 : i - 1)
  else if (e.key === 'Home') i = 0
  else if (e.key === 'End') i = n - 1
  else if (e.key === 'Enter' || e.key === ' ') {
    if (i < 0) return
    e.preventDefault()
    const m = plot.querySelector(`[data-i="${i}"]`) ?? plot
    const rc = m.getBoundingClientRect()
    V.hideTip()
    detailPop(null, w.id, i, { x: rc.left + rc.width / 2, y: rc.top + rc.height / 2 }, plot)
    return
  } else if (e.key === 'Escape') {
    V.hideTip()
    clearHover()
    return
  } else return
  e.preventDefault()
  highlight(plot, i)
  const mark = plot.querySelector(`.mk[data-i="${i}"], .hit[data-i="${i}"]`)
  let x
  let y
  if (plot._hit.kind === 'line') {
    const rc = plot.querySelector('svg').getBoundingClientRect()
    const p = plot._hit.out.points[i].find(Boolean)
    x = rc.left + plot._hit.out.xs[i]
    y = rc.top + (p ? p.y : plot._hit.out.plot.top)
  } else {
    const rc = (mark ?? plot).getBoundingClientRect()
    x = rc.left + rc.width / 2
    y = rc.top
  }
  V.showTip(x, y, tipContent(w, r, plot, i))
}

/** 来源说明的浮层（角上的标记、KPI 的数） */
function sourcePop(anchor, id) {
  if (V.popOpenFor(anchor)) return V.closePop()
  const w = widgetById(id)
  const r = ctx.results.get(id)
  if (!w) return
  const lang = ctx.lang
  const box = h('div', { class: 'src-pop' })
  box.append(h('div', { class: 'sp-h' }, h('span', { class: 'ic', html: V.ICONS[w.source?.database ? 'database' : w.source?.collection ? 'collection' : 'quote'] }), h('span', { text: t({ zh: '数据来源', en: 'Data source' }) })))
  if (w.data !== undefined) {
    box.append(h('p', { class: 'src-desc', text: t({ zh: '直接写的数', en: 'Numbers written into the dashboard' }) }))
    box.append(h('p', { class: 'src-cite' }, h('span', { class: 'muted', text: t({ zh: '出处：', en: 'Source: ' }) }), h('span', { text: w.cite?.text ?? '' })))
    if (w.kind === 'kpi' && typeof r?.value === 'number') box.append(valueLine(w, r.value))
    if (w.cite?.url && /^https?:\/\//.test(w.cite.url)) box.append(h('div', { class: 'sp-foot' }, h('a', { href: w.cite.url, target: '_blank', rel: 'noopener noreferrer', class: 'open-link' }, h('span', { text: t({ zh: '打开出处', en: 'Open source' }) }), h('span', { class: 'ic', html: V.ICONS.external }))))
  } else {
    const info = r?.info ?? (w.source?.database ? { kind: 'database', name: '' } : { kind: 'collection', name: w.source?.collection })
    const desc = describeSource(w, { ...info, name: info.name || w.source?.database || w.source?.collection }, lang).join(' · ')
    box.append(h('p', { class: 'src-desc', text: desc }))
    if (r?.state === 'locked' || r?.state === 'denied' || r?.state === 'nocap' || r?.state === 'error') box.append(V.stateBox(r, w, ctx))
    if (w.kind === 'kpi' && r?.state === 'ready') box.append(valueLine(w, r.value))
    if (w.kind === 'kpi' && r?.compare) {
      const c = r.compare
      const lbl = c.label ?? t({ zh: '对比', en: 'Compare' })
      const cdesc = c.info?.kind === 'cite' ? t({ zh: '出处：', en: 'Source: ' }) + (c.info.cite?.text ?? '') : c.info ? describeSource({ ...w, source: c.source ?? w.compare.source, value: c.value_spec ?? w.value, groupBy: undefined, series: undefined }, c.info, lang).join(' · ') : ''
      box.append(h('div', { class: 'sp-cmp' }, h('div', { class: 'sp-cmp-h', text: lbl }), h('p', { class: 'src-desc', text: cdesc }), typeof c.value === 'number' ? valueLine(w, c.value) : null))
    }
    if (w.source?.database && ctx.srcs) {
      const link = h('a', { class: 'open-link', target: '_blank', rel: 'noopener', hidden: true }, h('span', { text: t({ zh: '打开数据库', en: 'Open database' }) }), h('span', { class: 'ic', html: V.ICONS.external }))
      box.append(h('div', { class: 'sp-foot' }, link))
      ctx.srcs.dbUrl(w.source.database).then((u) => {
        if (u) {
          link.href = u
          link.hidden = false
        }
      })
    }
  }
  V.openPop(anchor, box, { cls: 'src-pop-wrap', label: t({ zh: '数据来源', en: 'Data source' }) })
}

function valueLine(w, v) {
  const full = V.fmtValue(w, v, ctx.lang)
  const short = V.fmtValue(w, v, ctx.lang, true)
  return h('p', { class: 'sp-val' }, h('span', { class: 'muted', text: '= ' }), h('b', { text: short }), short !== full ? h('span', { class: 'muted', text: `（${full}）` }) : null)
}

/** 点了图上的一组：这组的值、多少行、前几行（能打开）、来源 */
function detailPop(anchor, id, i, at, plot) {
  const w = widgetById(id)
  const r = ctx.results.get(id)
  if (!w || !r?.model) return
  const lang = ctx.lang
  const plotEl = plot ?? ctx.cards.get(id)?.querySelector('.plot')
  const g = groupAt(w, r, plotEl, i)
  if (!g) return
  const m = r.model
  const label = V.keyLong(m, g.key, lang)
  const box = h('div', { class: 'src-pop detail' })
  box.append(h('div', { class: 'sp-h' }, h('span', { text: w.groupBy ? `${w.groupBy} = ${label}` : label })))
  const multi = m.series.length > 1 && plotEl?._hit?.kind !== 'donut'
  if (multi)
    g.values.forEach((v, si) => {
      if (v === null || v === undefined) return
      box.append(h('div', { class: 'tip-row' }, h('i', { class: `key k-line ${m.series[si].key === OTHER ? 'so' : 's' + (si % 8)}` }), h('span', { class: 'tip-n', text: V.seriesName(m, si, lang) }), h('b', { text: V.fmtValue(w, v, lang) })))
    })
  else box.append(valueLine(w, plotEl?._hit?.kind === 'donut' ? g.total : g.values[0]))
  if (r.info?.kind === 'cite') {
    box.append(h('p', { class: 'src-cite' }, h('span', { class: 'muted', text: t({ zh: '出处：', en: 'Source: ' }) }), h('span', { text: w.cite?.text ?? '' })))
    if (w.cite?.url && /^https?:\/\//.test(w.cite.url)) box.append(h('div', { class: 'sp-foot' }, h('a', { href: w.cite.url, target: '_blank', rel: 'noopener noreferrer', class: 'open-link' }, h('span', { text: t({ zh: '打开出处', en: 'Open source' }) }), h('span', { class: 'ic', html: V.ICONS.external }))))
  } else {
    const rows = g.rows ? [...new Set(g.rows.flat())] : []
    box.append(h('p', { class: 'src-desc', text: describeSource(w, { ...r.info, rows: rows.length }, lang).join(' · ') }))
    if (rows.length) {
      const getterOf = w.source?.database ? (ref) => getter(ctx.srcs.db(w.source.database).schema, ref, { people: ctx.srcs.people }) : (ref) => getter(null, ref)
      const vg = w.value?.prop ? getterOf(w.value.prop) : null
      const list = h('ul', { class: 'rows' })
      // 按值从大到小，先看到贡献最多的几行
      if (vg) rows.sort((a, b) => (toNum(vg.get(b)) ?? -Infinity) - (toNum(vg.get(a)) ?? -Infinity))
      for (const row of rows.slice(0, 8)) {
        const name = row.title ?? rowName(row)
        const val = vg ? vg.get(row) : null
        const li = h('li', null, row.url ? h('a', { href: row.url, target: '_blank', rel: 'noopener', text: name || t({ zh: '未命名', en: 'Untitled' }) }) : h('span', { text: name || row.id }), typeof val === 'number' ? h('span', { class: 'rv', text: V.fmtValue(w, val, lang) }) : null)
        list.append(li)
      }
      box.append(list)
      if (rows.length > 8) box.append(h('p', { class: 'muted more', text: t({ zh: `还有 ${rows.length - 8} 行`, en: `${rows.length - 8} more rows` }) }))
    }
    if (w.source?.database) {
      const link = h('a', { class: 'open-link', target: '_blank', rel: 'noopener', hidden: true }, h('span', { text: t({ zh: '打开数据库', en: 'Open database' }) }), h('span', { class: 'ic', html: V.ICONS.external }))
      box.append(h('div', { class: 'sp-foot' }, link))
      ctx.srcs.dbUrl(w.source.database).then((u) => {
        if (u) {
          link.href = u
          link.hidden = false
        }
      })
    }
  }
  if (anchor) V.openPop(anchor, box, { cls: 'src-pop-wrap', label })
  else V.openPop(plotEl, box, { at, cls: 'src-pop-wrap', label })
}

/** 作品数据的一行叫什么：name / title / 第一个字符串字段 */
function rowName(row) {
  const d = row.data ?? {}
  for (const k of ['name', 'title', '名称', '标题']) if (typeof d[k] === 'string' && d[k]) return d[k]
  const s = Object.values(d).find((v) => typeof v === 'string' && v)
  return s ?? row.id
}

// ---------- 菜单 ----------

function cardMenu(anchor, id) {
  if (V.popOpenFor(anchor)) return V.closePop()
  const w = widgetById(id)
  if (!w) return
  const r = ctx.results.get(id)
  const items = []
  const lang = ctx.lang
  if (ctx.editable && CHART_KINDS.includes(w.kind)) {
    items.push({ heading: t({ zh: '图表类型', en: 'Chart type' }) })
    const ic = { bar: 'chart', line: 'line', area: 'area', donut: 'donut' }
    for (const k of CHART_KINDS) items.push({ label: t(V.KIND_NAME[k]), icon: ic[k] ?? 'chart', checked: w.kind === k, action: 'kind-' + k, onClick: () => updateWidget(id, (x) => (x.kind = k)) })
    items.push('sep')
  }
  if (ctx.editable) {
    const cur = widthOf(w)
    const min = MIN_W[w.kind] ?? 2
    const opts = [
      [3, '¼'],
      [4, '⅓'],
      [6, '½'],
      [8, '⅔'],
      [12, t({ zh: '全', en: 'Full' })],
    ].filter(([n]) => n >= min)
    items.push({ heading: t({ zh: '宽度', en: 'Width' }) })
    items.push({ row: opts.map(([n, l]) => ({ label: l, title: `${n}/12`, action: 'width-' + n, checked: cur === n, onClick: () => updateWidget(id, (x) => (x.w = n)) })), label: t({ zh: '宽度', en: 'Width' }) })
    items.push('sep')
    if (w.kind !== 'text')
      items.push({
        label: w.note ? t({ zh: '改说明', en: 'Edit note' }) : t({ zh: '添加说明', en: 'Add a note' }),
        icon: 'note',
        action: 'note',
        onClick: () => editNote(id),
      })
    const i = widgets().findIndex((x) => x.id === id)
    items.push({ label: t({ zh: '往前挪', en: 'Move earlier' }), icon: 'left', kbd: `${ALT}←`, action: 'move-left', onClick: () => move(id, i - 1) })
    items.push({ label: t({ zh: '往后挪', en: 'Move later' }), icon: 'right', kbd: `${ALT}→`, action: 'move-right', onClick: () => move(id, i + 1) })
    items.push('sep')
  }
  if (w.kind !== 'text' && r?.state === 'ready') {
    const showing = ctx.tableView.has(id)
    items.push({
      label: showing ? t({ zh: '看图表', en: 'Show chart' }) : t({ zh: '看数据表', en: 'Show data table' }),
      icon: showing ? 'chart' : 'table',
      action: 'table-view',
      onClick: () => {
        if (showing) ctx.tableView.delete(id)
        else ctx.tableView.add(id)
        renderCard(widgetById(id))
      },
    })
    items.push({ label: t({ zh: '导出这个部件的 CSV', en: 'Export CSV of this widget' }), icon: 'download', action: 'csv-one', onClick: () => exportWidgetCsv(id) })
  }
  if (ctx.editable) {
    items.push('sep')
    items.push({ label: t({ zh: '删除部件', en: 'Delete widget' }), icon: 'trash', danger: true, action: 'delete', onClick: () => removeWidget(id) })
  }
  if (!items.length) items.push({ label: t({ zh: '没有可做的操作', en: 'Nothing to do here' }), onClick: () => {} })
  V.openMenu(anchor, items, t({ zh: '部件菜单', en: 'Widget menu' }))
}

/** 显示说明框并把光标放进去（没有说明时平常是藏着的） */
function editNote(id) {
  const note = ctx.cards.get(id)?.querySelector('.card-note')
  if (!note) return
  note.hidden = false
  requestAnimationFrame(() => {
    note.focus()
    const sel = getSelection()
    sel?.selectAllChildren(note)
    sel?.collapseToEnd()
  })
}

function move(id, to) {
  const list = widgets()
  if (to < 0 || to >= list.length) return
  ctx.doc.update((d) => {
    d.widgets = moveWidget(d.widgets, id, to)
  })
  requestAnimationFrame(() => ctx.cards.get(id)?.querySelector('.menu-btn')?.focus())
}

function removeWidget(id) {
  const w = widgetById(id)
  ctx.doc.update((d) => {
    d.widgets = d.widgets.filter((x) => x.id !== id)
  })
  toast(t({ zh: `已删除“${w?.title || t(V.KIND_NAME[w?.kind] ?? V.KIND_NAME.text)}”，${MOD}Z 撤销`, en: `Deleted “${w?.title || t(V.KIND_NAME[w?.kind] ?? V.KIND_NAME.text)}”. ${MOD}Z to undo` }))
}

// ---------- 拖动排序、改宽度 ----------

let dragging = false

function flip(mutate) {
  const els = [...grid.children]
  const before = new Map(els.map((el) => [el, el.getBoundingClientRect()]))
  mutate()
  if (reduceMotion()) return
  for (const el of els) {
    if (el.classList.contains('drag-src')) continue
    const a = before.get(el)
    const b = el.getBoundingClientRect()
    const dx = a.left - b.left
    const dy = a.top - b.top
    if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.2,.7,.3,1)' })
  }
}

/** 指针在别的卡片里的位置 → 应该插在第几个（按阅读顺序：上面的行、同一行左边的算“在前面”） */
function dropIndex(card, x, y) {
  const others = [...grid.children].filter((c) => c !== card && c.classList.contains('card'))
  let idx = 0
  for (const o of others) {
    const r = o.getBoundingClientRect()
    if (r.bottom < y) idx++
    else if (r.top <= y && r.bottom >= y && r.left + r.width / 2 < x) idx++
  }
  return idx
}

function startDrag(e, card) {
  if (!ctx.editable || e.button !== 0) return
  e.preventDefault()
  const id = card.dataset.widget
  const rect = card.getBoundingClientRect()
  const sx = e.clientX
  const sy = e.clientY
  let ghost = null
  let started = false
  const startOrder = [...grid.children]
  const onMove = (ev) => {
    if (!started) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return
      started = true
      dragging = true
      V.closePop()
      V.hideTip()
      ghost = card.cloneNode(true)
      ghost.classList.add('drag-ghost')
      ghost.setAttribute('aria-hidden', 'true')
      Object.assign(ghost.style, { width: rect.width + 'px', height: rect.height + 'px', left: rect.left + 'px', top: rect.top + 'px' })
      document.body.append(ghost)
      card.classList.add('drag-src')
      document.documentElement.classList.add('is-dragging')
    }
    ghost.style.transform = `translate(${ev.clientX - sx}px, ${ev.clientY - sy}px) rotate(0.6deg)`
    const idx = dropIndex(card, ev.clientX, ev.clientY)
    const others = [...grid.children].filter((c) => c !== card && c.classList.contains('card'))
    const cur = others.indexOf(card.nextElementSibling)
    const now = cur < 0 ? others.length : cur
    if (idx !== now) flip(() => grid.insertBefore(card, others[idx] ?? null))
    // 靠近上下边时滚动
    const vh = window.innerHeight
    if (ev.clientY < 40) window.scrollBy(0, -12)
    else if (ev.clientY > vh - 40) window.scrollBy(0, 12)
  }
  const finish = (commit) => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('keydown', onKey, true)
    if (!started) return
    dragging = false
    document.documentElement.classList.remove('is-dragging')
    card.classList.remove('drag-src')
    ghost?.remove()
    if (!commit) {
      flip(() => startOrder.forEach((c) => grid.append(c)))
      return
    }
    const order = [...grid.children].filter((c) => c.classList.contains('card')).map((c) => c.dataset.widget)
    const old = widgets().map((w) => w.id)
    if (order.join('\u0000') !== old.join('\u0000')) {
      const to = order.indexOf(id)
      ctx.doc.update((d) => {
        d.widgets = moveWidget(d.widgets, id, to)
      })
    }
  }
  const onUp = () => finish(true)
  const onKey = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault()
      ev.stopPropagation()
      finish(false)
    }
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('keydown', onKey, true)
}

function startResize(e, card) {
  if (!ctx.editable || e.button !== 0) return
  e.preventDefault()
  e.stopPropagation()
  const id = card.dataset.widget
  const w = widgetById(id)
  if (!w) return
  const gs = getComputedStyle(grid)
  const cols = gs.gridTemplateColumns.split(' ').length
  if (cols < 12) return // 窄屏一栏一个，不能改宽度
  const gap = parseFloat(gs.columnGap) || 0
  const gw = grid.getBoundingClientRect().width
  const col = (gw - gap * 11) / 12
  const left = card.getBoundingClientRect().left
  const min = MIN_W[w.kind] ?? 2
  const start = widthOf(w)
  let cur = start
  const badge = h('div', { class: 'w-badge', 'data-noexport': '', text: `${cur} / 12` })
  card.append(badge)
  card.classList.add('resizing')
  dragging = true
  V.hideTip()
  const onMove = (ev) => {
    const n = Math.max(min, Math.min(12, Math.round((ev.clientX - left + gap) / (col + gap))))
    if (n !== cur) {
      cur = n
      card.style.gridColumn = `span ${n}`
      badge.textContent = `${n} / 12`
    }
  }
  const onUp = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    badge.remove()
    card.classList.remove('resizing')
    dragging = false
    if (cur !== start) updateWidget(id, (x) => (x.w = cur))
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
}

// ---------- 键盘 ----------

function setupKeys() {
  document.addEventListener('keydown', (e) => {
    const t2 = e.target
    const typing = t2?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t2?.tagName ?? '')
    const mod = isMac ? e.metaKey : e.ctrlKey
    if (mod && !e.altKey && (e.key === 'z' || e.key === 'Z') && !typing && ctx.editable) {
      e.preventDefault()
      if (e.shiftKey) ctx.doc.redo()
      else ctx.doc.undo()
      return
    }
    if (mod && !e.altKey && e.key === 'y' && !isMac && !typing && ctx.editable) {
      e.preventDefault()
      ctx.doc.redo()
      return
    }
    // ⌥← / ⌥→：挪焦点所在的部件
    if (e.altKey && !mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !typing && ctx.editable) {
      const card = t2?.closest?.('.card')
      if (!card) return
      e.preventDefault()
      const id = card.dataset.widget
      const i = widgets().findIndex((x) => x.id === id)
      move(id, i + (e.key === 'ArrowLeft' ? -1 : 1))
    }
  })
}

// ---------- 导出 ----------

function exportMenu(anchor) {
  if (V.popOpenFor(anchor)) return V.closePop()
  V.openMenu(
    anchor,
    [
      { label: t({ zh: 'PNG 图片（整张看板）', en: 'PNG image (whole dashboard)' }), icon: 'download', action: 'export-png', onClick: exportPng },
      { label: t({ zh: 'CSV 数据（每个部件的数）', en: 'CSV data (every widget’s numbers)' }), icon: 'table', action: 'export-csv', onClick: exportCsv },
    ],
    t({ zh: '导出', en: 'Export' }),
  )
}

let cssText = null
async function loadCss() {
  if (cssText) return cssText
  const parts = await Promise.all(['kit.css', 'dashboard.css'].map((f) => fetch(f).then((r) => (r.ok ? r.text() : ''))))
  cssText = parts.join('\n')
  return cssText
}

async function exportPng() {
  V.closePop()
  V.hideTip()
  clearHover()
  try {
    const css = await loadCss()
    const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
    const bg = getComputedStyle(document.body).backgroundColor
    app.classList.add('exporting')
    const blob = await X.snapshotPng(app, { css, theme, bg })
    await download(ctx.caps, blob, X.fileName(ctx.doc.data.title, 'png'), 'image/png')
    toast(t({ zh: '已导出 PNG', en: 'PNG exported' }))
  } catch (e) {
    if (e?.code === 'not_granted') return
    toast(e?.code === 'unsupported' ? t({ zh: '这个浏览器画不出图片，请用 Chrome 或 Firefox 导出', en: "This browser can't draw the image; export from Chrome or Firefox" }) : String(e?.message ?? e), 'error')
  } finally {
    app.classList.remove('exporting')
  }
}

async function exportCsv() {
  const tables = widgets()
    .map((w) => V.tableOf(w, ctx.results.get(w.id), ctx.lang))
    .filter(Boolean)
  try {
    await download(ctx.caps, X.dashboardCsv(tables, ctx.lang), X.fileName(ctx.doc.data.title, 'csv'), 'text/csv;charset=utf-8')
    toast(t({ zh: '已导出 CSV', en: 'CSV exported' }))
  } catch (e) {
    if (e?.code !== 'not_granted') toast(String(e?.message ?? e), 'error')
  }
}

async function exportWidgetCsv(id) {
  const w = widgetById(id)
  const tbl = V.tableOf(w, ctx.results.get(id), ctx.lang)
  if (!tbl) return
  try {
    await download(ctx.caps, X.toCsv([tbl.columns, ...tbl.rows]), X.fileName(`${ctx.doc.data.title || 'dashboard'} - ${tbl.title}`, 'csv'), 'text/csv;charset=utf-8')
    toast(t({ zh: '已导出 CSV', en: 'CSV exported' }))
  } catch (e) {
    if (e?.code !== 'not_granted') toast(String(e?.message ?? e), 'error')
  }
}

main().catch((e) => {
  console.error(e)
  fatal(e)
})

