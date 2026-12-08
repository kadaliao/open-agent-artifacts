// 幻灯片类型的页面（docs/m4-contract.md §4）。手写、无依赖、不打包。
//
// - 内容在作品自己的 content/deck.json（content 能力 + kit 的 liveDoc：本地先改、自动保存、冲突时按 slide id 三方合并、
//   别人的新版本合进来、撤销重做只撤自己的）。
// - 左边缩略图（拖动排序、增删、复制、换版式），中间一页（点哪改哪：文字区切成纯文本编辑原文的轻量 Markdown），下面备注。
// - 演示（present.js）、导出 PDF / PPTX（export.js）、room：别人在看哪一页、正在演示时可以跟随。
// - 只读（没有编辑权限、旧版本、公开链接、内容不合格式）：没有任何编辑入口，能看、能演示、能导出。
import { boot, download, liveDoc, onLang, statusBadge, t, toast, uid, fatal, getLang } from './kit.js'
import * as D from './deck.js'
import { fitSlide, over, refit, renderSlide } from './render.js'
import { toggleMark } from './md.js'
import { S, btn, closePop, h, icon, initials, layoutIcon, menu, peerColor, pop, popOpen, tf } from './ui.js'
import { createPresenter } from './present.js'

const INDEX = 'content/deck.json'
const THUMB_W = 176
const app = document.getElementById('app')

// ---------- 状态 ----------

let doc = null // liveDoc，或者只读时的一个假的
let caps = {}
let info = null
let visitor = false // 公开链接的访客（匿名）：不看演讲者备注
let problems = [] // 内容不合格式的地方（有的话只读）
let shown = null // 画在页上的内容：合格式时就是 doc.data，否则是整理过的
let curId = null
let editing = null // { el, kind: 'field' | 'cell' | 'el', slideId, field?, r?, c?, elId? }
let selEl = null // 选中的自由元素
let drag = null // 正在拖的自由元素
let rdrag = null // 正在拖的缩略图
let peers = []
let stageKey = ''
let stageScale = 1
let exporting = false
let presence = { slide: null, present: null }

const editable = () => !!doc?.editable && problems.length === 0
const deck = () => shown
const slides = () => shown?.slides ?? []
const indexOf = (id) => slides().findIndex((s) => s.id === id)
const curIndex = () => Math.max(0, indexOf(curId))
const curSlide = () => slides()[curIndex()] ?? null
const ph = (f) => t(S.ph[f] ?? S.ph.text)
const src = (p) => p

/** 在 data 里找一页（update 的 draft 用） */
const findSlide = (d, id) => d.slides.find((s) => s.id === id)

function update(fn, group) {
  if (!editable()) return
  doc.update(fn, group ? { group } : undefined)
}

// ---------- 启动 ----------

/** 公开链接、预览：只读的“文档” */
function staticDoc(data) {
  return {
    data,
    editable: false,
    status: 'readonly',
    version: 0,
    canUndo: false,
    canRedo: false,
    update() {},
    replace() {},
    undo() {},
    redo() {},
    flush: async () => {},
    onChange: () => () => {},
    onStatus: () => () => {},
  }
}

async function main() {
  let k = null
  try {
    k = await boot(['content', 'room', 'assets', 'downloads', 'user'])
  } catch {
    // 不在应用里（直接打开了内容地址）：只读地显示
  }
  caps = k?.caps ?? {}
  info = k?.info ?? null
  visitor = !caps.content || (await caps.user?.me().catch(() => null))?.kind === 'anonymous'
  try {
    if (caps.content) {
      try {
        doc = await liveDoc(caps.content, { path: INDEX })
      } catch (e) {
        // JSON 都解析不了：显示错误和原文
        const raw = await caps.content.read(INDEX).catch(() => null)
        if (raw == null) throw e
        return broken(raw)
      }
    } else {
      const raw = await (await fetch(INDEX)).text()
      const p = D.parseDeck(raw)
      if (!p.deck) return broken(raw)
      doc = staticDoc(JSON.parse(raw))
    }
  } catch (e) {
    fatal(e, app)
    app.removeAttribute('aria-busy')
    return
  }
  sync()
  curId = slides()[0]?.id ?? null
  doc.onChange((_, cause) => {
    const was = editable()
    sync()
    // 内容从不合格式变成合格（agent 修好了）或者反过来：能不能改变了，界面重搭
    if (editable() !== was) {
      closePop()
      endEdit(true)
      buildChrome()
      renderAll(true)
    }
    if (cause === 'remote') {
      if (curId && indexOf(curId) < 0) curId = slides()[Math.min(lastIndex, slides().length - 1)]?.id ?? null
      presenter.refresh()
    }
    schedule()
  })
  doc.onStatus(() => renderBar())
  buildChrome()
  setupRoom()
  renderAll(true)
  app.removeAttribute('aria-busy')
  app.dataset.ready = '1'
  onLang(() => {
    closePop()
    buildChrome()
    renderAll(true)
  })
}

let lastIndex = 0
/** doc.data → shown（检查格式） */
function sync() {
  problems = D.validateDeck(doc.data)
  shown = problems.length ? D.salvage(doc.data) : doc.data
  lastIndex = Math.max(0, indexOf(curId))
}

/** 内容文件坏了（不是 JSON）：错误说明 + 原文 */
function broken(raw) {
  app.removeAttribute('aria-busy')
  app.dataset.ready = '1'
  app.dataset.broken = '1'
  const pre = h('pre.ed-src', { hidden: true, text: raw })
  const toggle = btn('k-btn', 'source', t(S.viewSource), {
    onclick: () => {
      pre.hidden = !pre.hidden
      toggle.querySelector('.lbl').textContent = t(pre.hidden ? S.viewSource : S.hideSource)
    },
  })
  app.replaceChildren(h('div.ed-broken', {}, [h('div.ed-broken-icon', { html: icon('warn') }), h('h1', { text: t(S.badFile) }), h('p', { text: t(S.badJson) }), toggle, pre]))
  // 有人存了新版本（多半是修好了）：重新打开
  caps.content?.onVersion?.(() => location.reload())
}

// ---------- 界面骨架 ----------

const $ = {} // 界面上的元素

function buildChrome() {
  const ed = editable()
  app.className = 'app' + (ed ? ' is-editable' : ' is-readonly')
  app.replaceChildren()

  // 顶栏
  const title = ed
    ? h('input.ed-title', { value: deck().title ?? '', placeholder: t(S.untitled), 'aria-label': t(S.deckTitle), maxlength: String(D.LIMITS.deckTitle), spellcheck: 'false' })
    : h('h1.ed-title.is-static', { text: deck().title || t(S.untitled) })
  if (ed) {
    title.addEventListener('input', () => update((d) => void (d.title = title.value), 'deck-title'))
    title.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault()
        title.blur()
      }
    })
  }
  $.title = title
  const left = h('div.ed-bar-l', {}, [title])
  const mid = h('div.ed-bar-m')
  if (ed) {
    $.add = btn('k-btn.k-btn-ghost.ed-tb', 'plus', t(S.newSlide), { title: t(S.newSlideTip), 'data-tool': 'add', onclick: (e) => openLayoutPicker(e.currentTarget, 'add') })
    $.layout = btn('k-btn.k-btn-ghost.ed-tb', 'layout', t(S.layout), { 'data-tool': 'layout', onclick: (e) => openLayoutPicker(e.currentTarget, 'change') })
    $.theme = btn('k-btn.k-btn-ghost.ed-tb', 'palette', t(S.theme), { 'data-tool': 'theme', onclick: (e) => openTheme(e.currentTarget) })
    $.insert = btn('k-btn.k-btn-ghost.ed-tb', 'insert', t(S.insert), { 'data-tool': 'insert', onclick: (e) => openInsert(e.currentTarget) })
    $.undo = btn('k-icon-btn', 'undo', null, { title: t(S.undo) + ' (⌘Z)', 'aria-label': t(S.undo), 'data-tool': 'undo', onclick: () => doc.undo() })
    $.redo = btn('k-icon-btn', 'redo', null, { title: t(S.redo) + ' (⇧⌘Z)', 'aria-label': t(S.redo), 'data-tool': 'redo', onclick: () => doc.redo() })
    mid.append($.add, $.layout, $.theme, $.insert, h('span.k-sep'), $.undo, $.redo)
  }
  $.follow = h('div.ed-followbox')
  // 内容不合格式时整页只读：状态也写“只读”，不写“已保存”
  $.status = problems.length ? h('button.k-status', { type: 'button', disabled: true, 'data-status': 'readonly', text: t(S.readOnly) }) : statusBadge(doc)
  $.export = btn('k-btn.ed-tb', 'download', t(S.exportBtn), { 'data-tool': 'export', 'aria-haspopup': 'menu', onclick: (e) => openExport(e.currentTarget) })
  const play = btn('k-btn.k-btn-primary.ed-play', 'play', t(S.present), { title: t(S.presentTip), 'data-tool': 'present', onclick: () => present(curIndex()) })
  const playMore = btn('k-btn.k-btn-primary.ed-play-more', 'chevron', null, {
    'aria-label': t(S.presentFromStart),
    'aria-haspopup': 'menu',
    onclick: (e) =>
      pop(
        e.currentTarget,
        menu([
          { icon: 'play', label: t(S.presentHere), kbd: '⌘↩', onClick: () => present(curIndex()) },
          { icon: 'play', label: t(S.presentFromStart), kbd: '⇧⌘↩', onClick: () => present(0) },
        ]),
        { align: 'right' },
      ),
  })
  const right = h('div.ed-bar-r', {}, [$.follow, $.status, $.export, h('div.ed-playgroup', {}, [play, playMore])])
  const bar = h('header.ed-bar', {}, [left, mid, right])

  // 左边缩略图
  $.list = h('ol.ed-thumbs', { role: 'listbox', 'aria-label': t(S.slides) })
  $.drop = h('div.ed-dropline', { hidden: true })
  $.count = h('span.ed-rail-count')
  const railHead = h('div.ed-rail-head', {}, [h('span', { text: t(S.slides) }), $.count])
  $.rail = h('aside.ed-rail', {}, [railHead, h('div.ed-rail-scroll', {}, [$.list, $.drop])])
  if (ed) $.rail.append(btn('k-btn.k-btn-ghost.ed-rail-add', 'plus', t(S.newSlide), { onclick: (e) => openLayoutPicker(e.currentTarget, 'add') }))
  $.railScroll = $.rail.querySelector('.ed-rail-scroll')
  thumbs.clear()
  io?.disconnect()
  io = new IntersectionObserver(onThumbsVisible, { root: $.railScroll, rootMargin: '300px 0px' })

  // 中间
  $.canvas = h('div.ed-canvas')
  $.overlay = h('div.ed-overlay')
  $.chip = h('div.ed-chip', { hidden: true, title: t(S.tooMuchTip) }, [h('span', { html: icon('warn') }), h('span', { text: t(S.tooMuch) })])
  $.wrap = h('div.ed-canvaswrap', {}, [h('div.ed-canvasbox', {}, [$.canvas, $.overlay]), $.chip])
  $.banner = h('div.ed-banner', { hidden: true })
  $.notes = ed
    ? h('textarea.ed-notes-input', { placeholder: t(S.notesPh), 'aria-label': t(S.notes), maxlength: String(D.LIMITS.notes), spellcheck: 'false' })
    : h('div.ed-notes-text')
  if (ed)
    $.notes.addEventListener('input', () => {
      const id = curId
      const v = $.notes.value
      update((d) => {
        const s = findSlide(d, id)
        if (!s) return
        if (v) s.notes = v
        else delete s.notes
      }, 'notes:' + id)
    })
  $.notesBox = h('section.ed-notes', {}, [h('div.ed-notes-label', { text: t(S.notes) }), $.notes])
  $.empty = h('div.ed-empty', { hidden: true })
  const stage = h('main.ed-stage', {}, [$.banner, $.wrap, $.empty, $.notesBox])
  $.stage = stage
  app.append(bar, h('div.ed-main', {}, [$.rail, stage]))

  // 文件选择（上传图片）
  $.file = h('input', { type: 'file', accept: 'image/*', hidden: true })
  app.append($.file)

  wireRail()
  wireCanvas()
  stageRO?.disconnect()
  stageRO = new ResizeObserver(() => {
    scaleStage()
    positionOverlay()
  })
  stageRO.observe($.wrap)
  stageKey = ''
  if (problems.length) showProblems()
}
let io = null
let stageRO = null

function showProblems() {
  const pre = h('pre.ed-src', { hidden: true, text: JSON.stringify(doc.data, null, 2) })
  const list = h('ul.ed-problems', {}, problems.slice(0, 8).map((p) => h('li', {}, [h('code', { text: p.path || '/' }), ' ', p.message])))
  const toggle = btn('k-btn.k-btn-ghost', 'source', t(S.viewSource), {
    onclick: () => {
      pre.hidden = !pre.hidden
      toggle.querySelector('.lbl').textContent = t(pre.hidden ? S.viewSource : S.hideSource)
    },
  })
  $.banner.hidden = false
  $.banner.replaceChildren(h('div.ed-banner-row', {}, [h('span.ed-banner-icon', { html: icon('warn') }), h('span', { text: tf(S.badSchema, { n: problems.length }) }), toggle]), list, pre)
}

// ---------- 画 ----------

let raf = 0
function schedule() {
  if (raf) return
  raf = requestAnimationFrame(() => {
    raf = 0
    renderAll(false)
  })
}

function renderAll(force) {
  if (!doc) return
  if (force) stageKey = ''
  if (!!app.classList.contains('is-editable') !== editable()) {
    // 内容从合格式变成不合（或反过来）：整个重建
    buildChrome()
  }
  renderBar()
  renderRail()
  renderStage(force)
  renderFollow()
  pushPresence()
}

function renderBar() {
  if (!$.title) return
  if (editable()) {
    if (document.activeElement !== $.title && $.title.value !== (deck().title ?? '')) $.title.value = deck().title ?? ''
    $.undo.disabled = !doc.canUndo
    $.redo.disabled = !doc.canRedo
    const s = curSlide()
    $.layout.disabled = !s
    $.layout.querySelector('.lbl').textContent = s ? t(D.LAYOUT_NAMES[s.layout]) : t(S.layout)
  } else $.title.textContent = deck().title || t(S.untitled)
  $.export.disabled = exporting || !slides().length
}

// ----- 缩略图 -----

const thumbs = new Map() // id → { li, box, num, key, painted, visible }

function themeKey() {
  return JSON.stringify(deck().theme ?? {}) + deck().aspect
}
function slideKey(s, i) {
  return JSON.stringify(s) + '|' + i
}

function makeThumb(id) {
  const box = h('div.ed-th-box')
  const num = h('span.ed-th-num')
  const dots = h('div.ed-th-peers')
  const more = editable() ? btn('ed-th-more', 'more', null, { tabindex: '-1', 'aria-label': t(S.slideMenu), title: t(S.slideMenu) }) : null
  const li = h('li.ed-th', { role: 'option', 'data-id': id }, [num, h('div.ed-th-frame', {}, [box, dots]), more])
  const th = { li, box, num, dots, key: '', painted: '', visible: false }
  box.__th = th
  io.observe(box)
  return th
}

function onThumbsVisible(entries) {
  for (const e of entries) {
    const th = e.target.__th
    if (!th) continue
    th.visible = e.isIntersecting
    if (th.visible) paintThumb(th)
  }
}

function paintThumb(th) {
  const id = th.li.dataset.id
  const i = indexOf(id)
  const s = slides()[i]
  if (!s || th.painted === th.key) return
  th.painted = th.key
  const el = renderSlide(s, deck(), { index: i, total: slides().length, src })
  el.style.transform = `scale(${THUMB_W / 1600})`
  el.style.transformOrigin = '0 0'
  th.box.replaceChildren(el)
  fitSlide(el)
  th.li.classList.toggle('is-overflow', el.dataset.overflow === '1')
}

function renderRail() {
  const list = slides()
  const tk = themeKey()
  const seen = new Set()
  const aspect = D.deckAspect(deck())
  $.list.style.setProperty('--th-h', `${Math.round((THUMB_W * D.canvasSize(aspect).h) / 1600)}px`)
  list.forEach((s, i) => {
    let th = thumbs.get(s.id)
    if (!th) {
      th = makeThumb(s.id)
      thumbs.set(s.id, th)
    }
    seen.add(s.id)
    const key = slideKey(s, i) + tk
    if (th.key !== key) {
      th.key = key
      if (th.visible) paintThumb(th)
    }
    th.num.textContent = String(i + 1)
    const sel = s.id === curId
    th.li.setAttribute('aria-selected', String(sel))
    th.li.setAttribute('aria-label', tf(S.slideN, { n: i + 1 }) + (D.slideLabel(s) ? ` · ${D.slideLabel(s)}` : ''))
    th.li.tabIndex = sel ? 0 : -1
    if ($.list.children[i] !== th.li) $.list.insertBefore(th.li, $.list.children[i] ?? null)
  })
  for (const [id, th] of thumbs)
    if (!seen.has(id)) {
      io.unobserve(th.box)
      th.li.remove()
      thumbs.delete(id)
    }
  $.count.textContent = String(list.length)
  renderPeerDots()
}

function scrollThumbIntoView(id) {
  const th = thumbs.get(id)
  if (!th) return
  const r = th.li.getBoundingClientRect()
  const c = $.railScroll.getBoundingClientRect()
  if (r.top < c.top + 8 || r.bottom > c.bottom - 8) th.li.scrollIntoView({ block: 'nearest' })
}

function select(id, { focusRail = false } = {}) {
  if (!id || id === curId) {
    if (focusRail) thumbs.get(id)?.li.focus({ preventScroll: true })
    return
  }
  endEdit()
  selEl = null
  curId = id
  renderAll(false)
  scrollThumbIntoView(id)
  if (focusRail) thumbs.get(id)?.li.focus({ preventScroll: true })
}

function wireRail() {
  const list = $.list
  list.addEventListener('pointerdown', (e) => {
    const li = e.target.closest('.ed-th')
    if (!li || e.button !== 0) return
    if (e.target.closest('.ed-th-more')) return
    select(li.dataset.id, { focusRail: true })
    if (!editable()) return
    rdrag = { id: li.dataset.id, y0: e.clientY, on: false, at: null }
    try {
      li.setPointerCapture(e.pointerId)
    } catch {}
  })
  list.addEventListener('pointermove', (e) => {
    if (!rdrag) return
    if (!rdrag.on && Math.abs(e.clientY - rdrag.y0) < 6) return
    if (!rdrag.on) {
      rdrag.on = true
      thumbs.get(rdrag.id)?.li.classList.add('is-dragging')
      $.rail.classList.add('is-sorting')
    }
    const items = [...list.children]
    let at = items.length
    for (let i = 0; i < items.length; i++) {
      const r = items[i].getBoundingClientRect()
      if (e.clientY < r.top + r.height / 2) {
        at = i
        break
      }
    }
    rdrag.at = at
    const ref = items[at] ?? items[items.length - 1]
    const rr = ref.getBoundingClientRect()
    const cr = list.getBoundingClientRect()
    $.drop.hidden = false
    $.drop.style.top = `${(items[at] ? rr.top - 6 : rr.bottom + 4) - cr.top + list.offsetTop}px`
    // 靠近边缘时自动滚
    const sr = $.railScroll.getBoundingClientRect()
    if (e.clientY < sr.top + 40) $.railScroll.scrollTop -= 12
    else if (e.clientY > sr.bottom - 40) $.railScroll.scrollTop += 12
  })
  const finish = () => {
    if (!rdrag) return
    const d = rdrag
    rdrag = null
    thumbs.get(d.id)?.li.classList.remove('is-dragging')
    $.rail.classList.remove('is-sorting')
    $.drop.hidden = true
    if (!d.on || d.at == null) return
    const from = indexOf(d.id)
    const to = d.at > from ? d.at - 1 : d.at
    if (from >= 0 && to !== from) update((x) => void (x.slides = D.moveItem(x.slides, from, to)))
  }
  list.addEventListener('pointerup', finish)
  list.addEventListener('pointercancel', finish)
  list.addEventListener('click', (e) => {
    const more = e.target.closest('.ed-th-more')
    if (more) openSlideMenu(more, more.closest('.ed-th').dataset.id)
  })
  list.addEventListener('contextmenu', (e) => {
    const li = e.target.closest('.ed-th')
    if (!li || !editable()) return
    e.preventDefault()
    select(li.dataset.id)
    openSlideMenu({ x: e.clientX, y: e.clientY }, li.dataset.id)
  })
  list.addEventListener('keydown', (e) => {
    const li = e.target.closest('.ed-th')
    if (!li) return
    const i = indexOf(li.dataset.id)
    const mod = e.metaKey || e.ctrlKey
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.altKey && editable()) {
      e.preventDefault()
      moveSlide(li.dataset.id, e.key === 'ArrowDown' ? 1 : -1)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault()
      select(slides()[Math.min(slides().length - 1, i + 1)]?.id, { focusRail: true })
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault()
      select(slides()[Math.max(0, i - 1)]?.id, { focusRail: true })
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      select(slides()[e.key === 'Home' ? 0 : slides().length - 1]?.id, { focusRail: true })
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && editable() && !mod) {
      e.preventDefault()
      deleteSlide(li.dataset.id, true)
    } else if (e.key === 'Enter' && editable() && !mod) {
      e.preventDefault()
      addSlide(smartLayout(slides()[i]), li.dataset.id, true)
    }
  })
}

/** 回车加的新页用什么版式：标题页、章节页后面是要点页，其他跟着这一页 */
function smartLayout(s) {
  if (!s || s.layout === 'title' || s.layout === 'section' || s.layout === 'quote' || s.layout === 'big-number') return 'bullets'
  return s.layout
}

// ----- 页上的操作 -----

function addSlide(layout, afterId = curId, focusRail = false) {
  const id = uid('s')
  update((d) => {
    const at = afterId ? d.slides.findIndex((s) => s.id === afterId) + 1 : d.slides.length
    d.slides.splice(at > 0 ? at : d.slides.length, 0, D.newSlide(layout, id))
  })
  curId = id
  selEl = null
  renderAll(false)
  scrollThumbIntoView(id)
  if (focusRail) thumbs.get(id)?.li.focus({ preventScroll: true })
}

function duplicate(id = curId) {
  const s = slides()[indexOf(id)]
  if (!s) return
  const nid = uid('s')
  update((d) => {
    const at = d.slides.findIndex((x) => x.id === id)
    d.slides.splice(at + 1, 0, D.duplicateSlide(d.slides[at], nid, () => uid('e')))
  })
  curId = nid
  renderAll(false)
  scrollThumbIntoView(nid)
}

function deleteSlide(id, focusRail = false) {
  const i = indexOf(id)
  if (i < 0) return
  endEdit()
  update((d) => void (d.slides = d.slides.filter((s) => s.id !== id)))
  const next = slides()[Math.min(i, slides().length - 1)]
  curId = next?.id ?? null
  selEl = null
  renderAll(false)
  toast(t(S.deleted))
  if (focusRail && next) thumbs.get(next.id)?.li.focus({ preventScroll: true })
}

function moveSlide(id, delta) {
  const i = indexOf(id)
  const to = i + delta
  if (i < 0 || to < 0 || to >= slides().length) return
  update((d) => void (d.slides = D.moveItem(d.slides, i, to)))
  renderAll(false)
  scrollThumbIntoView(id)
  thumbs.get(id)?.li.focus({ preventScroll: true })
}

function setLayout(id, layout) {
  endEdit()
  update((d) => {
    const i = d.slides.findIndex((s) => s.id === id)
    if (i >= 0) d.slides[i] = D.changeLayout(d.slides[i], layout)
  })
}

function openSlideMenu(anchor, id) {
  const i = indexOf(id)
  pop(
    anchor,
    menu([
      { icon: 'plus', label: t(S.addAfter), kbd: '↩', onClick: () => addSlide(smartLayout(slides()[i]), id) },
      { icon: 'copy', label: t(S.duplicate), kbd: '⌘D', onClick: () => duplicate(id) },
      { icon: 'layout', label: t(S.changeLayout), onClick: () => openLayoutPicker(thumbs.get(id)?.li ?? anchor, 'change', id) },
      'sep',
      { icon: 'up', label: t(S.moveUp), kbd: '⌥↑', disabled: i <= 0, onClick: () => moveSlide(id, -1) },
      { icon: 'down', label: t(S.moveDown), kbd: '⌥↓', disabled: i >= slides().length - 1, onClick: () => moveSlide(id, 1) },
      'sep',
      { icon: 'trash', label: t(S.del), kbd: '⌫', danger: true, action: 'delete-slide', onClick: () => deleteSlide(id) },
    ]),
    { className: 'ed-slidemenu' },
  )
}

function openLayoutPicker(anchor, mode, id = curId) {
  const cur = mode === 'change' ? slides()[indexOf(id)]?.layout : null
  const grid = h('div.ed-layouts', { role: 'menu' })
  for (const l of D.LAYOUTS) {
    const b = h('button.ed-layout', { type: 'button', role: 'menuitem', 'data-layout': l, 'aria-pressed': String(l === cur), html: layoutIcon(l) })
    b.append(h('span', { text: t(D.LAYOUT_NAMES[l]) }))
    b.addEventListener('click', () => {
      closePop()
      if (mode === 'add') addSlide(l, id)
      else setLayout(id, l)
    })
    grid.append(b)
  }
  const box = h('div.ed-layoutpop', {}, [h('div.ed-pop-title', { text: t(mode === 'add' ? S.newSlide : S.layout) }), grid])
  const p = pop(anchor, box, { className: 'ed-pop-wide' })
  p?.querySelector(cur ? `[data-layout="${cur}"]` : '.ed-layout')?.focus()
  // 方向键在格子里走
  grid.addEventListener('keydown', (e) => {
    const items = [...grid.children]
    const i = items.indexOf(document.activeElement)
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 4, ArrowUp: -4 }[e.key]
    if (step && i >= 0) {
      e.preventDefault()
      e.stopPropagation()
      items[Math.max(0, Math.min(items.length - 1, i + step))].focus()
    }
  })
}

function openTheme(anchor) {
  const th = D.deckTheme(deck())
  const set = (patch) =>
    update((d) => {
      d.theme = { ...D.deckTheme(d), ...patch }
      if (!d.theme.accent) delete d.theme.accent
    })
  const pal = h('div.ed-palettes')
  for (const id of D.PALETTE_IDS) {
    const p = D.PALETTES[id]
    const c = D.slideColors({ palette: id }, 'bullets')
    const e = D.slideColors({ palette: id }, 'title')
    const b = h('button.ed-palette', { type: 'button', 'data-palette': id, 'aria-pressed': String(th.palette === id), title: t(p.name) })
    b.append(
      h('span.ed-palette-art', { style: { background: c.bg, color: c.fg } }, [
        h('span.ed-pa-emph', { style: { background: e.bg } }, [h('i', { style: { background: e.accent } }), h('b', { style: { background: e.fg } })]),
        h('span.ed-pa-body', {}, [h('b', { style: { background: c.fg } }), h('i', { style: { background: c.accent } }), h('s', { style: { background: c.muted } })]),
      ]),
      h('span.ed-palette-name', { text: t(p.name) }),
    )
    b.addEventListener('click', () => {
      set({ palette: id })
      refresh()
    })
    pal.append(b)
  }
  const fonts = h('div.ed-seg', { role: 'group', 'aria-label': t(S.font) })
  for (const [f, label] of [['sans', S.fontSans], ['serif', S.fontSerif], ['mono', S.fontMono]]) {
    const b = h('button.ed-seg-btn', { type: 'button', 'data-font': f, 'aria-pressed': String(th.font === f) }, [h('span.ed-seg-aa', { text: 'Aa' }), h('span', { text: t(label) })])
    b.addEventListener('click', () => {
      set({ font: f })
      refresh()
    })
    fonts.append(b)
  }
  const accents = h('div.ed-accents', { role: 'group', 'aria-label': t(S.accent) })
  const def = D.PALETTES[th.palette].accent
  for (const a of [null, ...D.ACCENTS]) {
    const on = (a ?? null) === (th.accent?.toLowerCase() ?? null)
    const b = h('button.ed-accent', { type: 'button', 'aria-pressed': String(on), title: a ?? t(S.accentDefault), 'aria-label': a ?? t(S.accentDefault), style: { '--c': a ?? def } })
    if (!a) b.classList.add('is-default')
    b.addEventListener('click', () => {
      set({ accent: a ?? undefined })
      refresh()
    })
    accents.append(b)
  }
  const aspects = h('div.ed-seg', { role: 'group', 'aria-label': t(S.aspect) })
  for (const a of D.ASPECTS) {
    const b = h('button.ed-seg-btn', { type: 'button', 'data-aspect': a, 'aria-pressed': String(D.deckAspect(deck()) === a) }, [h('span.ed-seg-ratio', { 'data-r': a }), h('span', { text: a })])
    b.addEventListener('click', () => {
      update((d) => void (d.aspect = a))
      refresh()
    })
    aspects.append(b)
  }
  const body = h('div.ed-themepop', {}, [
    h('div.ed-pop-title', { text: t(S.palette) }),
    pal,
    h('div.ed-pop-title', { text: t(S.font) }),
    fonts,
    h('div.ed-pop-title', { text: t(S.accent) }),
    accents,
    h('div.ed-pop-title', { text: t(S.aspect) }),
    aspects,
  ])
  function refresh() {
    const th2 = D.deckTheme(deck())
    for (const b of pal.children) b.setAttribute('aria-pressed', String(b.dataset.palette === th2.palette))
    for (const b of fonts.children) b.setAttribute('aria-pressed', String(b.dataset.font === th2.font))
    ;[...accents.children].forEach((b, i) => {
      const a = i === 0 ? null : D.ACCENTS[i - 1]
      b.setAttribute('aria-pressed', String((a ?? null) === (th2.accent?.toLowerCase() ?? null)))
      if (i === 0) b.style.setProperty('--c', D.PALETTES[th2.palette].accent)
    })
    for (const b of aspects.children) b.setAttribute('aria-pressed', String(b.dataset.aspect === D.deckAspect(deck())))
  }
  pop(anchor, body, { className: 'ed-pop-wide' })
}

function openInsert(anchor) {
  const s = curSlide()
  if (!s) return
  const add = (el) => {
    const id = uid('e')
    update((d) => {
      const x = findSlide(d, s.id)
      if (!x) return
      x.elements = [...(x.elements ?? []), { id, ...el }]
    })
    selEl = id
    renderStage(true)
    return id
  }
  const { w, h: H } = D.canvasSize(D.deckAspect(deck()))
  pop(
    anchor,
    menu([
      {
        icon: 'text',
        label: t(S.textBox),
        action: 'insert-text',
        onClick: () => {
          const id = add({ kind: 'text', x: w / 2 - 400, y: H / 2 - 60, w: 800, h: 120, size: 40 })
          requestAnimationFrame(() => beginElText(id))
        },
      },
      { icon: 'rect', label: t(S.rect), onClick: () => add({ kind: 'shape', shape: 'rect', x: w / 2 - 200, y: H / 2 - 120, w: 400, h: 240, fill: 'surface' }) },
      { icon: 'round', label: t(S.round), onClick: () => add({ kind: 'shape', shape: 'round', x: w / 2 - 200, y: H / 2 - 120, w: 400, h: 240, fill: 'accent', color: 'bg' }) },
      { icon: 'ellipse', label: t(S.ellipse), onClick: () => add({ kind: 'shape', shape: 'ellipse', x: w / 2 - 150, y: H / 2 - 150, w: 300, h: 300, fill: 'surface' }) },
      { icon: 'line', label: t(S.line), onClick: () => add({ kind: 'shape', shape: 'line', x: w / 2 - 300, y: H / 2, w: 600, h: 0, color: 'muted' }) },
      'sep',
      {
        icon: 'image',
        label: t(S.image),
        onClick: () =>
          pickImage(async (img, nat) => {
            const iw = Math.min(900, w * 0.6)
            const ih = Math.min(H * 0.7, nat ? (iw * nat.h) / nat.w : iw * 0.6)
            const ww = nat ? (ih * nat.w) / nat.h : iw
            add({ kind: 'image', x: Math.round((w - ww) / 2), y: Math.round((H - ih) / 2), w: Math.round(ww), h: Math.round(ih), src: img.src, alt: img.alt })
          }),
      },
    ]),
  )
}

// ----- 导出 -----

function openExport(anchor) {
  pop(
    anchor,
    menu([
      { icon: 'download', label: t(S.pdf), hint: t(S.pdfHint), action: 'export-pdf', onClick: () => runExport('pdf') },
      { icon: 'download', label: t(S.pptx), hint: t(S.pptxHint), action: 'export-pptx', onClick: () => runExport('pptx') },
    ]),
    { align: 'right', className: 'ed-exportmenu' },
  )
}

async function runExport(kind) {
  if (exporting) return
  exporting = true
  renderBar()
  endEdit()
  const label = kind === 'pdf' ? 'PDF' : 'PPTX'
  const progress = h('div.ed-progress', { role: 'status' }, [h('span.ed-spinner'), h('span', { text: `${t(S.exporting)} ${label}…` })])
  document.body.append(progress)
  try {
    const ex = await import('./export.js')
    const onProgress = (i, n) => (progress.lastChild.textContent = `${t(S.exporting)} ${label} · ${i} / ${n}`)
    const me = await caps.user?.me().catch(() => null)
    const d = deck()
    let bytes
    if (kind === 'pdf') {
      try {
        bytes = await ex.exportPdf(d, { resolve: src, onProgress })
      } catch (e) {
        if (e?.name === 'SecurityError') throw Object.assign(new Error(t(S.pdfUnsupported)), { friendly: true })
        throw e
      }
    } else bytes = await ex.exportPptx(d, { resolve: src, onProgress, author: me?.name ?? '', lang: getLang() })
    const mime = kind === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    await download(caps, new Blob([bytes], { type: mime }), ex.fileName(d.title || t(S.untitled), kind), mime)
    app.dataset.exported = kind
    toast(`${t(S.exported)} · ${label}`)
  } catch (e) {
    if (e?.code !== 'not_granted') toast(e?.friendly ? e.message : t(S.exportFailed) + (e?.message ?? e), 'error')
  } finally {
    progress.remove()
    exporting = false
    renderBar()
  }
}

// ---------- 中间这一页 ----------

function scaleStage() {
  const el = $.canvas.firstElementChild
  if (!el || !$.wrap) return
  const { w, h: H } = D.canvasSize(D.deckAspect(deck()))
  const pad = innerWidth < 760 ? 16 : 40
  const aw = Math.max(80, $.wrap.clientWidth - pad * 2)
  const ah = Math.max(60, $.wrap.clientHeight - pad * 2)
  stageScale = Math.min(aw / w, ah / H)
  // 页上的描边按屏幕像素算（页本身缩放了）
  $.canvas.style.setProperty('--px', `${1 / stageScale}px`)
  const box = $.canvas.parentElement
  box.style.width = `${Math.round(w * stageScale)}px`
  box.style.height = `${Math.round(H * stageScale)}px`
  el.style.transform = `scale(${stageScale})`
  el.style.transformOrigin = '0 0'
}

function renderStage(force) {
  const s = curSlide()
  const i = curIndex()
  const has = !!s
  $.wrap.hidden = !has
  // 公开链接的访客不看演讲者备注：那是讲的人自己的话
  $.notesBox.hidden = !has || (!editable() && !s?.notes) || visitor
  $.empty.hidden = has
  if (!has) {
    $.canvas.replaceChildren()
    $.overlay.replaceChildren()
    $.empty.replaceChildren(
      h('p', { text: t(editable() ? S.emptyEdit : S.empty) }),
      editable() ? btn('k-btn.k-btn-primary', 'plus', t(S.newSlide), { onclick: (e) => openLayoutPicker(e.currentTarget, 'add') }) : '',
    )
    stageKey = ''
    return
  }
  // 备注
  if (editable()) {
    if (document.activeElement !== $.notes && $.notes.value !== (s.notes ?? '')) $.notes.value = s.notes ?? ''
    $.notes.dataset.slide = s.id
  } else $.notes.textContent = s.notes ?? ''
  // 正在改这一页的字、拖元素：先不重画（打完、松手再画）
  if (!force && ((editing && editing.slideId === s.id) || drag)) {
    positionOverlay()
    return
  }
  const key = slideKey(s, i) + themeKey() + editable()
  if (!force && key === stageKey) {
    positionOverlay()
    return
  }
  if (editing) endEdit(true)
  stageKey = key
  const el = renderSlide(s, deck(), { index: i, total: slides().length, editable: editable(), src, ph })
  $.canvas.replaceChildren(el)
  scaleStage()
  fitSlide(el)
  $.chip.hidden = el.dataset.overflow !== '1'
  if (selEl && !s.elements?.some((e) => e.id === selEl)) selEl = null
  positionOverlay()
}

// ----- 点哪改哪 -----

/** 编辑中的文字：<br>、块元素都当换行 */
function readText(el) {
  let out = ''
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) out += c.data
      else if (c.nodeName === 'BR') out += '\n'
      else if (c.nodeType === 1) {
        const block = /^(DIV|P|LI)$/.test(c.nodeName)
        if (block && out && !out.endsWith('\n')) out += '\n'
        walk(c)
      }
    }
  }
  walk(el)
  return out.replace(/\n$/, '').replace(/ /g, ' ')
}

function placeCaret(el, x, y) {
  el.focus({ preventScroll: true })
  const sel = getSelection()
  let r = null
  if (x != null && document.caretRangeFromPoint) r = document.caretRangeFromPoint(x, y)
  else if (x != null && document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y)
    if (p) {
      r = document.createRange()
      r.setStart(p.offsetNode, p.offset)
    }
  }
  if (!r || !el.contains(r.startContainer)) {
    r = document.createRange()
    r.selectNodeContents(el)
    r.collapse(false)
  }
  sel.removeAllRanges()
  sel.addRange(r)
}

function makeEditable(el) {
  el.setAttribute('contenteditable', 'plaintext-only')
  // 老浏览器不认 plaintext-only：退回 true，粘贴时自己只取纯文本
  if (el.contentEditable !== 'plaintext-only') el.setAttribute('contenteditable', 'true')
  el.spellcheck = false
  el.classList.add('is-editing')
  el.addEventListener('input', onEditInput)
  el.addEventListener('paste', onPaste)
  el.addEventListener('focusout', onEditBlur)
  el.addEventListener('keydown', onEditKey)
}

function beginField(region, x, y) {
  const s = curSlide()
  const field = region.dataset.field
  endEdit(true)
  selEl = null
  positionOverlay()
  region.textContent = s[field] ?? ''
  makeEditable(region)
  editing = { el: region, kind: 'field', slideId: s.id, field }
  placeCaret(region, x, y)
}

function beginCell(cell, x, y) {
  const s = curSlide()
  const [r, c] = cell.dataset.cell.split(':').map(Number)
  endEdit(true)
  selEl = null
  cell.textContent = s.rows?.[r]?.[c] ?? ''
  makeEditable(cell)
  editing = { el: cell, kind: 'cell', slideId: s.id, r, c }
  placeCaret(cell, x, y)
  positionOverlay()
}

function beginElText(id, x, y) {
  const s = curSlide()
  const e = s?.elements?.find((v) => v.id === id)
  if (!e || e.kind === 'image' || e.shape === 'line') return
  const node = $.canvas.querySelector(`.sl-el[data-el="${CSS.escape(id)}"] .sl-el-text`)
  if (!node) return
  endEdit(true)
  selEl = id
  node.textContent = e.text ?? ''
  node.removeAttribute('data-ph')
  makeEditable(node)
  editing = { el: node, kind: 'el', slideId: s.id, elId: id }
  placeCaret(node, x, y)
  positionOverlay()
}

function onEditInput() {
  if (!editing) return
  const ed = editing
  let v = readText(ed.el)
  if (ed.kind === 'cell') v = v.replace(/\n+/g, ' ')
  update((d) => {
    const s = findSlide(d, ed.slideId)
    if (!s) return
    if (ed.kind === 'field') {
      if (v.trim()) s[ed.field] = v.slice(0, D.LIMITS[ed.field] ?? 4000)
      else delete s[ed.field]
    } else if (ed.kind === 'cell') {
      s.rows = D.tableOp(s.rows, 'noop')
      if (s.rows[ed.r]) s.rows[ed.r][ed.c] = v.slice(0, D.LIMITS.cell)
    } else {
      const e = s.elements?.find((x) => x.id === ed.elId)
      if (e) {
        if (v) e.text = v.slice(0, D.LIMITS.elText)
        else delete e.text
      }
    }
  }, `type:${ed.slideId}:${ed.field ?? ed.elId ?? ed.r + ':' + ed.c}`)
  // 一边打字一边量字号
  const region = ed.el.closest('[data-fit]')
  if (region) refit(region)
  const slideEl = $.canvas.firstElementChild
  if (slideEl) {
    $.chip.hidden = ![...slideEl.querySelectorAll('[data-fit]')].some(over)
  }
  positionOverlay()
}

function onPaste(e) {
  const text = e.clipboardData?.getData('text/plain')
  e.preventDefault()
  if (text) document.execCommand('insertText', false, text.replace(/\r\n?/g, '\n'))
}

function onEditBlur(e) {
  if (!editing || e.target !== editing.el) return
  if (e.relatedTarget && editing.el.contains(e.relatedTarget)) return
  // 点了浮层里的按钮（它们不抢焦点）也会到这里：等一下再决定
  setTimeout(() => {
    if (editing && document.activeElement !== editing.el) endEdit()
  })
}

function onEditKey(e) {
  if (!editing) return
  const mod = e.metaKey || e.ctrlKey
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    const kind = editing.kind
    const elId = editing.elId
    endEdit()
    if (kind === 'el') {
      selEl = elId
      positionOverlay()
    }
    $.canvas.focus?.()
    return
  }
  if (mod && (e.key === 'b' || e.key === 'i')) {
    e.preventDefault()
    const sel = getSelection()
    document.execCommand('insertText', false, toggleMark(sel.toString(), e.key === 'b' ? '**' : '*'))
    return
  }
  if (editing.kind === 'cell' && (e.key === 'Tab' || e.key === 'Enter')) {
    e.preventDefault()
    const s = curSlide()
    const rows = s.rows ?? []
    const cols = Math.max(1, ...rows.map((r) => r.length))
    let { r, c } = editing
    if (e.key === 'Tab') {
      c += e.shiftKey ? -1 : 1
      if (c >= cols) {
        c = 0
        r++
      } else if (c < 0) {
        c = cols - 1
        r--
      }
    } else r++
    if (r >= rows.length && e.key === 'Tab' && rows.length < D.LIMITS.rows) {
      update((d) => {
        const x = findSlide(d, s.id)
        x.rows = D.tableOp(x.rows, 'addRow', x.rows.length)
      })
    }
    endEdit()
    if (r < 0 || r >= curSlide().rows.length) return
    const next = $.canvas.querySelector(`[data-cell="${r}:${c}"]`)
    if (next) beginCell(next)
    return
  }
  if (e.key === 'Enter' && !e.shiftKey && editing.kind === 'field' && !D.BLOCK_FIELDS.has(editing.field) && editing.field !== 'title') {
    // 单行的字段（副标题、数字、说明……）：回车结束
    e.preventDefault()
    endEdit()
  }
}

/** 结束编辑：换回渲染好的 Markdown。quiet：马上要重画，不用再画 */
function endEdit(quiet = false) {
  if (!editing) return
  const ed = editing
  editing = null
  ed.el.removeEventListener('input', onEditInput)
  ed.el.removeEventListener('paste', onPaste)
  ed.el.removeEventListener('focusout', onEditBlur)
  ed.el.removeEventListener('keydown', onEditKey)
  ed.el.removeAttribute('contenteditable')
  ed.el.classList.remove('is-editing')
  if (!quiet) {
    renderStage(true)
    renderRail()
  }
}

// ----- 图片 -----

let pickCb = null
function pickImage(cb) {
  if (!caps.assets) {
    toast(t(S.noUpload), 'error')
    return
  }
  pickCb = cb
  $.file.value = ''
  $.file.onchange = async () => {
    const f = $.file.files?.[0]
    const done = pickCb
    pickCb = null
    if (f && done) {
      const got = await uploadImage(f)
      if (got) done(got.img, got.natural)
    }
  }
  $.file.click()
}

async function uploadImage(file) {
  if (!caps.assets) {
    toast(t(S.noUpload), 'error')
    return null
  }
  toast(t(S.uploading))
  let natural = null
  try {
    const url = URL.createObjectURL(file)
    const im = new Image()
    im.src = url
    await im.decode()
    natural = { w: im.naturalWidth, h: im.naturalHeight }
    URL.revokeObjectURL(url)
  } catch {}
  try {
    const a = await caps.assets.upload(file, { name: file.name })
    return { img: { src: a.path, alt: file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 200) }, natural }
  } catch (e) {
    toast(t(S.uploadFailed) + (e?.message ?? e?.code ?? e), 'error')
    return null
  }
}

function setSlideImage(id, img) {
  update((d) => {
    const s = findSlide(d, id)
    if (!s) return
    if (img) s.image = { ...(s.image?.fit ? { fit: s.image.fit } : {}), ...img }
    else delete s.image
  })
}

function openImagePop(anchor, id) {
  const s = slides()[indexOf(id)]
  const img = s?.image
  const fitDefault = s?.layout === 'image' ? 'contain' : 'cover'
  const fit = img?.fit ?? fitDefault
  const alt = h('input.k-input.ed-alt', { value: img?.alt ?? '', placeholder: t(S.alt), 'aria-label': t(S.alt), maxlength: String(D.LIMITS.alt) })
  alt.addEventListener('input', () =>
    update((d) => {
      const x = findSlide(d, id)
      if (x?.image) x.image.alt = alt.value
    }, 'alt:' + id),
  )
  const seg = h('div.ed-seg')
  for (const [f, label] of [['cover', S.fitCover], ['contain', S.fitContain]]) {
    const b = h('button.ed-seg-btn', { type: 'button', 'aria-pressed': String(fit === f), text: t(label) })
    b.addEventListener('click', () => {
      update((d) => {
        const x = findSlide(d, id)
        if (x?.image) x.image.fit = f
      })
      for (const o of seg.children) o.setAttribute('aria-pressed', String(o === b))
    })
    seg.append(b)
  }
  const body = h('div.ed-imgpop', {}, [
    h('div.ed-imgpop-row', {}, [
      btn('k-btn', 'image', t(img ? S.replaceImage : S.uploadImage), {
        'data-act': 'upload',
        onclick: () => {
          closePop()
          pickImage((got) => setSlideImage(id, got))
        },
      }),
      img ? btn('k-btn.k-btn-ghost.k-btn-danger', 'trash', t(S.removeImage), { onclick: () => (closePop(), setSlideImage(id, null)) }) : '',
    ]),
    img ? seg : '',
    img ? alt : '',
  ])
  pop(anchor, body, { className: 'ed-imgpop-wrap' })
}

// ----- 自由元素：选中、拖动、改大小、工具条 -----

function elData(id) {
  return curSlide()?.elements?.find((e) => e.id === id) ?? null
}

function updateEl(id, fn, group) {
  const sid = curSlide()?.id
  update((d) => {
    const e = findSlide(d, sid)?.elements?.find((x) => x.id === id)
    if (e) fn(e)
  }, group)
}

function deleteEl(id) {
  const sid = curSlide()?.id
  endEdit(true)
  update((d) => {
    const s = findSlide(d, sid)
    if (!s?.elements) return
    s.elements = s.elements.filter((e) => e.id !== id)
    if (!s.elements.length) delete s.elements
  })
  selEl = null
  renderStage(true)
}

function reorderEl(id, front) {
  const sid = curSlide()?.id
  update((d) => {
    const s = findSlide(d, sid)
    const i = s?.elements?.findIndex((e) => e.id === id) ?? -1
    if (i < 0) return
    const [e] = s.elements.splice(i, 1)
    if (front) s.elements.push(e)
    else s.elements.unshift(e)
  })
}

/** 选中框、手柄、元素工具条、表格工具条（屏幕坐标，不跟着页缩放） */
function positionOverlay() {
  if (!$.overlay) return
  const ov = $.overlay
  const ed = editable()
  ov.replaceChildren()
  if (!ed) return
  const slideEl = $.canvas.firstElementChild
  if (!slideEl) return
  const s = curSlide()
  const k = stageScale
  if (selEl) {
    const e = elData(selEl)
    if (!e) {
      selEl = null
      return
    }
    const x = Math.min(e.x, e.x + e.w) * k
    const y = Math.min(e.y, e.y + e.h) * k
    const w = Math.max(2, Math.abs(e.w) * k)
    const hh = Math.max(2, Math.abs(e.h) * k)
    const box = h('div.ed-sel', { style: { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` } })
    if (!editing || editing.elId !== selEl) {
      for (const c of e.shape === 'line' ? ['start', 'end'] : ['nw', 'ne', 'sw', 'se']) box.append(h('span.ed-h', { 'data-h': c }))
    }
    if (e.shape === 'line') {
      // 线的两个端点
      const ends = box.querySelectorAll('.ed-h')
      if (ends.length) {
        const px = (v) => `${v}px`
        Object.assign(ends[0].style, { left: px((e.x - Math.min(e.x, e.x + e.w)) * k - 5), top: px((e.y - Math.min(e.y, e.y + e.h)) * k - 5) })
        Object.assign(ends[1].style, { left: px((e.x + e.w - Math.min(e.x, e.x + e.w)) * k - 5), top: px((e.y + e.h - Math.min(e.y, e.y + e.h)) * k - 5) })
      }
    }
    ov.append(box)
    if (!drag) ov.append(elToolbar(e, x, y, w, hh))
  }
  if (editing?.kind === 'cell' && s?.layout === 'table') {
    const table = slideEl.querySelector('.sl-table')
    if (table) {
      const base = $.canvas.getBoundingClientRect()
      const r = table.getBoundingClientRect()
      // 放在表格下面（上面是标题）；下面放不下才放上面
      const below = r.bottom - base.top + 10
      ov.append(tableToolbar(r.left - base.left, below + 36 < base.height ? below : r.top - base.top - 44, r.width))
    }
  }
}

/** 浮层上的按钮不抢焦点（不然正在改的字会先结束编辑） */
function keepFocus(el) {
  el.addEventListener('mousedown', (e) => e.preventDefault())
  return el
}

function tbBtn(iconName, label, onClick, attrs = {}) {
  return keepFocus(btn('ed-ftb-btn', iconName, null, { title: label, 'aria-label': label, onclick: onClick, ...attrs }))
}

function swatches(colors, cur, onPick, allowNone) {
  const row = h('div.ed-swatches')
  const c = D.slideColors(D.deckTheme(deck()), curSlide()?.layout)
  const opts = [...(allowNone ? ['none'] : []), 'fg', 'muted', 'accent', 'surface', 'bg']
  for (const o of opts) {
    const v = o === 'none' ? 'transparent' : c[o]
    const b = keepFocus(h('button.ed-sw', { type: 'button', 'aria-pressed': String((cur ?? '') === o), title: o === 'none' ? t(S.none) : o, 'aria-label': o === 'none' ? t(S.none) : o, style: { '--c': v } }))
    if (o === 'none') b.classList.add('is-none')
    b.addEventListener('click', () => onPick(o))
    row.append(b)
  }
  return row
}

function elToolbar(e, x, y, w, hh) {
  const bar = h('div.ed-ftb', { role: 'toolbar', 'aria-label': t(S.insert) })
  const id = e.id
  const redraw = () => renderStage(true)
  if (e.kind !== 'image' && e.shape !== 'line') {
    bar.append(
      tbBtn('minus', t(S.smaller), () => (updateEl(id, (x) => void (x.size = Math.max(12, Math.round((x.size ?? 32) / 1.15)))), redraw())),
      h('span.ed-ftb-size', { text: String(e.size ?? 32) }),
      tbBtn('plus', t(S.bigger), () => (updateEl(id, (x) => void (x.size = Math.min(300, Math.round((x.size ?? 32) * 1.15)))), redraw())),
      h('span.ed-ftb-sep'),
      tbBtn(null, t(S.bold), () => (updateEl(id, (x) => (x.bold ? delete x.bold : (x.bold = true))), redraw()), { 'aria-pressed': String(!!e.bold), html: '<b>B</b>' }),
      tbBtn(e.align === 'center' || (!e.align && e.kind === 'shape') ? 'alignC' : e.align === 'right' ? 'alignR' : 'alignL', t(S.alignL), () => {
        const order = ['left', 'center', 'right']
        const cur = e.align ?? (e.kind === 'shape' ? 'center' : 'left')
        updateEl(id, (x) => void (x.align = order[(order.indexOf(cur) + 1) % 3]))
        redraw()
      }),
      h('span.ed-ftb-sep'),
    )
    const colorBtn = tbBtn(null, t(S.color), (ev) => {
      pop(ev.currentTarget, h('div.ed-colorpop', {}, [
        h('div.ed-pop-title', { text: t(S.color) }),
        swatches(null, e.color ?? 'fg', (o) => (updateEl(id, (x) => void (x.color = o)), closePop(), redraw()), false),
        h('div.ed-pop-title', { text: t(S.fill) }),
        swatches(null, e.fill ?? (e.kind === 'shape' ? 'surface' : 'none'), (o) => (updateEl(id, (x) => (o === 'none' && e.kind === 'text' ? delete x.fill : (x.fill = o))), closePop(), redraw()), true),
      ]), { focus: false })
    }, { html: '<span class="ed-ftb-color"></span>' })
    const c = D.slideColors(D.deckTheme(deck()), curSlide()?.layout)
    colorBtn.querySelector('.ed-ftb-color').style.setProperty('--c', D.resolveColor(e.color, c, c.fg))
    colorBtn.querySelector('.ed-ftb-color').style.setProperty('--f', D.resolveColor(e.fill, c, e.kind === 'shape' ? c.surface : null) ?? 'transparent')
    bar.append(colorBtn)
  } else if (e.kind === 'image') {
    bar.append(
      tbBtn('image', t(S.replaceImage), () => pickImage((img) => (updateEl(id, (x) => Object.assign(x, { src: img.src, alt: img.alt })), redraw()))),
      tbBtn(null, t(e.fit === 'contain' ? S.fitCover : S.fitContain), () => (updateEl(id, (x) => void (x.fit = x.fit === 'contain' ? 'cover' : 'contain')), redraw()), { html: `<span class="ed-ftb-txt">${t(e.fit === 'contain' ? S.fitCover : S.fitContain)}</span>` }),
    )
  } else {
    bar.append(swatches(null, e.color ?? 'muted', (o) => (updateEl(id, (x) => void (x.color = o)), redraw()), false))
  }
  bar.append(
    h('span.ed-ftb-sep'),
    tbBtn('front', t(S.toFront), () => (reorderEl(id, true), redraw())),
    tbBtn('back', t(S.toBack), () => (reorderEl(id, false), redraw())),
    tbBtn('trash', t(S.delEl), () => deleteEl(id), { 'data-act': 'delete-el' }),
  )
  bar.style.left = `${Math.max(0, x)}px`
  bar.style.top = `${y > 48 ? y - 44 : y + hh + 8}px`
  return bar
}

function tableToolbar(x, y, w) {
  const ed = editing
  const op = (name, at) => {
    const sid = ed.slideId
    update((d) => {
      const s = findSlide(d, sid)
      if (s) s.rows = D.tableOp(s.rows, name, at)
    })
    endEdit(true)
    renderStage(true)
  }
  const bar = h('div.ed-ftb.ed-tabletb', { role: 'toolbar' }, [
    keepFocus(btn('ed-ftb-btn.is-text', null, t(S.addRowAbove), { onclick: () => op('addRow', ed.r) })),
    keepFocus(btn('ed-ftb-btn.is-text', null, t(S.addRowBelow), { 'data-act': 'add-row', onclick: () => op('addRow', ed.r + 1) })),
    h('span.ed-ftb-sep'),
    keepFocus(btn('ed-ftb-btn.is-text', null, t(S.addColLeft), { onclick: () => op('addCol', ed.c) })),
    keepFocus(btn('ed-ftb-btn.is-text', null, t(S.addColRight), { 'data-act': 'add-col', onclick: () => op('addCol', ed.c + 1) })),
    h('span.ed-ftb-sep'),
    keepFocus(btn('ed-ftb-btn.is-text.is-danger', null, t(S.delRow), { onclick: () => op('delRow', ed.r) })),
    keepFocus(btn('ed-ftb-btn.is-text.is-danger', null, t(S.delCol), { onclick: () => op('delCol', ed.c) })),
  ])
  bar.style.left = `${x}px`
  bar.style.top = `${Math.max(-40, y)}px`
  return bar
}

function startElDrag(e, id, handle) {
  const d0 = elData(id)
  if (!d0) return
  drag = { id, handle, sx: e.clientX, sy: e.clientY, orig: { ...d0 }, cur: { ...d0 }, moved: false }
  const node = $.canvas.querySelector(`.sl-el[data-el="${CSS.escape(id)}"]`)
  const move = (ev) => {
    const dx = (ev.clientX - drag.sx) / stageScale
    const dy = (ev.clientY - drag.sy) / stageScale
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3 / stageScale) return
    drag.moved = true
    const o = drag.orig
    const c = { ...o }
    const H = drag.handle
    const r = (v) => Math.round(v)
    if (!H) {
      c.x = r(o.x + dx)
      c.y = r(o.y + dy)
    } else if (H === 'start') {
      c.x = r(o.x + dx)
      c.y = r(o.y + dy)
      c.w = r(o.w - dx)
      c.h = r(o.h - dy)
    } else if (H === 'end') {
      c.w = r(o.w + dx)
      c.h = r(o.h + dy)
    } else {
      if (H.includes('e')) c.w = r(Math.max(24, o.w + dx))
      if (H.includes('s')) c.h = r(Math.max(16, o.h + dy))
      if (H.includes('w')) {
        c.w = r(Math.max(24, o.w - dx))
        c.x = r(o.x + o.w - c.w)
      }
      if (H.includes('n')) {
        c.h = r(Math.max(16, o.h - dy))
        c.y = r(o.y + o.h - c.h)
      }
      // ⇧：按比例（图片默认按比例）
      if ((ev.shiftKey || o.kind === 'image') && o.w && o.h) {
        const ratio = o.w / o.h
        if (Math.abs(c.w - o.w) > Math.abs(c.h - o.h) * ratio) c.h = r(c.w / ratio)
        else c.w = r(c.h * ratio)
        if (H.includes('w')) c.x = r(o.x + o.w - c.w)
        if (H.includes('n')) c.y = r(o.y + o.h - c.h)
      }
    }
    drag.cur = c
    if (node) {
      if (c.shape === 'line') {
        renderLiveLine(node, c)
      } else {
        node.style.left = `${c.x}px`
        node.style.top = `${c.y}px`
        node.style.width = `${c.w}px`
        node.style.height = `${c.h}px`
      }
    }
    // 选中框跟着动
    const k = stageScale
    const sel = $.overlay.querySelector('.ed-sel')
    if (sel) {
      sel.style.left = `${Math.min(c.x, c.x + c.w) * k}px`
      sel.style.top = `${Math.min(c.y, c.y + c.h) * k}px`
      sel.style.width = `${Math.max(2, Math.abs(c.w) * k)}px`
      sel.style.height = `${Math.max(2, Math.abs(c.h) * k)}px`
    }
    $.overlay.querySelector('.ed-ftb')?.remove()
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    const d = drag
    drag = null
    if (d.moved) {
      const { x, y, w, h: hh } = d.cur
      updateEl(d.id, (e) => Object.assign(e, { x, y, w, h: hh }))
    }
    renderStage(true)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

function renderLiveLine(node, c) {
  node.style.left = `${Math.min(c.x, c.x + c.w)}px`
  node.style.top = `${Math.min(c.y, c.y + c.h)}px`
  node.style.width = `${Math.max(1, Math.abs(c.w))}px`
  node.style.height = `${Math.max(1, Math.abs(c.h))}px`
  const svg = node.querySelector('svg')
  const ln = node.querySelector('line')
  if (!svg || !ln) return
  svg.setAttribute('width', String(Math.max(1, Math.abs(c.w))))
  svg.setAttribute('height', String(Math.max(1, Math.abs(c.h))))
  ln.setAttribute('x1', String(c.w < 0 ? -c.w : 0))
  ln.setAttribute('y1', String(c.h < 0 ? -c.h : 0))
  ln.setAttribute('x2', String(c.w < 0 ? 0 : c.w))
  ln.setAttribute('y2', String(c.h < 0 ? 0 : c.h))
}

function wireCanvas() {
  const cv = $.canvas
  cv.tabIndex = -1
  cv.addEventListener('mousedown', (e) => {
    if (!editable() || e.button !== 0) return
    if (editing && editing.el.contains(e.target)) return
    const elNode = e.target.closest('.sl-el')
    if (elNode) {
      e.preventDefault()
      const id = elNode.dataset.el
      const was = selEl === id
      endEdit(true)
      selEl = id
      positionOverlay()
      const t0 = Date.now()
      startElDrag(e, id, null)
      // 已经选中的文字框再点一下：开始改字
      const up = () => {
        window.removeEventListener('mouseup', up)
        if (was && Date.now() - t0 < 400 && !elData(id)?.src) {
          const moved = Math.abs(e.clientX - lastMouse.x) + Math.abs(e.clientY - lastMouse.y) > 3
          if (!moved) beginElText(id, lastMouse.x, lastMouse.y)
        }
      }
      window.addEventListener('mouseup', up)
      return
    }
    const cell = e.target.closest('[data-cell]')
    if (cell) {
      e.preventDefault()
      beginCell(cell, e.clientX, e.clientY)
      return
    }
    const region = e.target.closest('[data-field]')
    if (region) {
      e.preventDefault()
      if (region.dataset.field === 'image') {
        const s = curSlide()
        endEdit()
        if (!s.image?.src) pickImage((img) => setSlideImage(s.id, img))
        else openImagePop({ x: e.clientX, y: e.clientY }, s.id)
        return
      }
      beginField(region, e.clientX, e.clientY)
      return
    }
    // 点在空白处：结束编辑、取消选中
    if (editing || selEl) {
      e.preventDefault()
      endEdit()
      selEl = null
      positionOverlay()
    }
  })
  cv.addEventListener('dblclick', (e) => {
    const elNode = e.target.closest('.sl-el')
    if (elNode && editable() && !(editing && editing.el.contains(e.target))) beginElText(elNode.dataset.el, e.clientX, e.clientY)
  })
  $.overlay.addEventListener('pointerdown', (e) => {
    const hd = e.target.closest('.ed-h')
    if (hd && selEl) {
      e.preventDefault()
      e.stopPropagation()
      startElDrag(e, selEl, hd.dataset.h)
    }
  })
  // 拖图片文件进来：有图片位的版式放进图片位，否则加成元素
  $.wrap.addEventListener('dragover', (e) => {
    if (!editable() || !e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    $.wrap.classList.add('is-drop')
  })
  $.wrap.addEventListener('dragleave', () => $.wrap.classList.remove('is-drop'))
  $.wrap.addEventListener('drop', async (e) => {
    $.wrap.classList.remove('is-drop')
    const f = [...(e.dataTransfer?.files ?? [])].find((x) => x.type.startsWith('image/'))
    if (!f || !editable()) return
    e.preventDefault()
    const s = curSlide()
    const got = await uploadImage(f)
    if (!got || !s) return
    if (D.FIELDS[s.layout].includes('image')) setSlideImage(s.id, got.img)
    else {
      const { w, h: H } = D.canvasSize(D.deckAspect(deck()))
      const ih = Math.min(H * 0.6, 500)
      const iw = got.natural ? (ih * got.natural.w) / got.natural.h : ih * 1.5
      const id = uid('e')
      update((d) => {
        const x = findSlide(d, s.id)
        x.elements = [...(x.elements ?? []), { id, kind: 'image', x: Math.round((w - iw) / 2), y: Math.round((H - ih) / 2), w: Math.round(iw), h: Math.round(ih), src: got.img.src, alt: got.img.alt }]
      })
      selEl = id
    }
  })
}
const lastMouse = { x: 0, y: 0 }
window.addEventListener('mouseup', (e) => {
  lastMouse.x = e.clientX
  lastMouse.y = e.clientY
}, true)

// ---------- 全局键盘 ----------

document.addEventListener('keydown', (e) => {
  if (!doc || presenter.active) return
  const mod = e.metaKey || e.ctrlKey
  if (mod && e.key === 'Enter') {
    e.preventDefault()
    present(e.shiftKey ? 0 : curIndex())
    return
  }
  const t0 = e.target
  const inText = editing || (t0 instanceof HTMLElement && (t0.closest('input, textarea, select') || t0.isContentEditable))
  if (inText || popOpen()) return
  const ed = editable()
  if (mod && (e.key === 'z' || e.key === 'Z' || e.key === 'y')) {
    if (!ed) return
    e.preventDefault()
    if (e.key === 'y' || e.shiftKey) doc.redo()
    else doc.undo()
    return
  }
  if (mod && e.key === 'd' && ed) {
    e.preventDefault()
    if (selEl) {
      const src0 = elData(selEl)
      if (!src0) return
      const id = uid('e')
      const sid = curSlide().id
      update((d) => {
        const s = findSlide(d, sid)
        s.elements.push({ ...src0, id, x: src0.x + 24, y: src0.y + 24 })
      })
      selEl = id
      renderStage(true)
    } else duplicate()
    return
  }
  if (selEl && ed) {
    const step = e.shiftKey ? 10 : 1
    const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
    if (mv) {
      e.preventDefault()
      updateEl(selEl, (x) => {
        x.x += mv[0]
        x.y += mv[1]
      }, 'nudge:' + selEl)
      renderStage(true)
      return
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      deleteEl(selEl)
      return
    }
    if (e.key === 'Escape') {
      selEl = null
      positionOverlay()
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      beginElText(selEl)
      return
    }
  }
  if (t0 instanceof HTMLElement && t0.closest('.ed-thumbs')) return // 缩略图自己处理
  const nav = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1 }[e.key]
  if (nav && !(t0 instanceof HTMLElement && t0.closest('button'))) {
    e.preventDefault()
    select(slides()[Math.max(0, Math.min(slides().length - 1, curIndex() + nav))]?.id)
  }
})

// ---------- 演示和房间 ----------

const presenter = createPresenter({
  deck: () => deck(),
  src,
  onMove: (idx) => {
    const s = slides()[idx]
    if (!s) return
    presence = { slide: s.id, present: { slide: s.id, idx } }
    pushPresence(true)
    caps.room?.broadcast({ t: 'present', on: true, slide: s.id, idx })
  },
  onEnd: (idx, wasFollow) => {
    const s = slides()[idx]
    if (!wasFollow) {
      if (s) curId = s.id
      presence = { slide: curId, present: null }
      pushPresence(true)
      caps.room?.broadcast({ t: 'present', on: false })
    }
    renderAll(true)
  },
})

function present(idx) {
  if (!slides().length) return
  closePop()
  endEdit()
  selEl = null
  presenter.start(Math.max(0, Math.min(idx, slides().length - 1)))
}

let presenceTimer = 0
function pushPresence(now = false) {
  const room = caps.room
  if (!room) return
  if (!presenter.active || presenter.following) presence = { slide: curId, present: null }
  const send = () => {
    presenceTimer = 0
    try {
      room.setPresence(presence)
    } catch {}
  }
  if (now) {
    clearTimeout(presenceTimer)
    send()
  } else if (!presenceTimer) presenceTimer = setTimeout(send, 120)
}

function setupRoom() {
  const room = caps.room
  if (!room) return
  room.onPeers((p) => {
    peers = p
    renderPeerDots()
    renderFollow()
    // 跟着的人走了或者不演示了
    const f = presenter.following
    if (f) {
      const pr = p.find((x) => x.conn === f.conn)
      if (!pr || !pr.data?.present) {
        presenter.stop()
        toast(t(S.ended))
      }
    }
  })
  room.onMessage((m) => {
    const d = m.data
    if (!d || d.t !== 'present') return
    const f = presenter.following
    if (f && f.conn === m.from.conn) {
      if (!d.on) {
        presenter.stop()
        toast(t(S.ended))
      } else presenter.remoteGo(targetIndex(d))
    }
    renderFollow()
  })
  pushPresence(true)
}

const targetIndex = (d) => {
  const i = indexOf(d.slide)
  return i >= 0 ? i : Math.max(0, Math.min(slides().length - 1, d.idx ?? 0))
}

function others() {
  const self = caps.room?.self?.conn
  return peers.filter((p) => p.conn !== self)
}

function renderPeerDots() {
  if (!caps.room) return
  const by = new Map()
  for (const p of others()) {
    const sid = p.data?.present?.slide ?? p.data?.slide
    if (!sid) continue
    if (!by.has(sid)) by.set(sid, [])
    by.get(sid).push(p)
  }
  for (const [id, th] of thumbs) {
    const list = by.get(id) ?? []
    th.dots.replaceChildren(
      ...list.slice(0, 3).map((p) => h('span.ed-peer', { title: p.person.name, text: initials(p.person.name), style: { '--c': peerColor(p.person.id) } })),
      ...(list.length > 3 ? [h('span.ed-peer.is-more', { text: `+${list.length - 3}` })] : []),
    )
  }
}

function renderFollow() {
  if (!$.follow) return
  const who = others().find((p) => p.data?.present)
  if (!who || presenter.active) {
    $.follow.replaceChildren()
    return
  }
  const b = btn('k-btn.ed-followbtn', 'follow', t(S.follow), {
    'data-tool': 'follow',
    onclick: () => {
      const pr = others().find((p) => p.conn === who.conn)
      if (!pr?.data?.present) return
      presenter.start(targetIndex(pr.data.present), { follow: { conn: pr.conn, name: pr.person.name } })
    },
  })
  $.follow.replaceChildren(
    h('span.ed-presenting', {}, [h('span.ed-live'), h('span', { text: `${who.person.name} ${t(S.presenting)}` })]),
    b,
  )
}

main()
