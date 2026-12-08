// 白板类型的页面（docs/m4-contract.md §5）：无限画布上的便签、形状、文字、连线、分组框、图片。
//
// - 内容在作品自己的 content/board.json 里，用 kit 的 liveDoc 读写：本地先改、自动保存、冲突时按元素 id 三方合并，
//   别人的新版本合进来；撤销重做只撤自己的改动。拖动、改大小时只改本地的“覆盖层”（overrides），松手才写进文档，
//   所以一次拖动是一步撤销、一个版本。
// - 画布是一个 SVG：<g id="world"> 带平移缩放，元素各是一个 <g data-id>；只画视口里的（外加一圈余量），
//   缩得很小时不画文字和阴影。选中框、手柄、框选、参考线画在屏幕坐标的 <g id="ui"> 里，粗细不随缩放变。
// - 多人（room）：presence 放光标（画布坐标）、选中的元素、名字和颜色；拖动、改大小时 broadcast 预览，
//   别人那边实时看到过程，松手后由拖的人的自动保存落盘。
// - 几何、数据、排版、导出、消息格式在 geom.js / model.js / text.js / render.js / export.js / room.js，都是纯函数。

import { boot, t, onLang, liveDoc, fileContent, uid, toast, statusBadge, fatal, download } from './kit.js'
import * as G from './geom.js'
import { normalize, newElement, moveSet, applyMove, removeElements, duplicate, reorder, textOf, bound, round, TEXT_SIZES, COLORS, LIMITS } from './model.js'
import { layoutOf, textBox, renderElement, s, FONT, noteMax, shapeMax, shapeTextBox } from './render.js'
import { charMeasurer, fitText, LINE_HEIGHT } from './text.js'
import { paletteCss, screenPal, peerColor } from './palette.js'
import { throttle, presenceOf, readPresence, previewMessage, readPreview, RATE_MS } from './room.js'
import { buildSvg, svgToPng } from './export.js'
import { ICONS } from './icons.js'

const INDEX = 'content/board.json'
const LO_ZOOM = 0.3 // 比这小就不画文字和阴影
const MOD = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl+'
const SHIFT = MOD === '⌘' ? '⇧' : 'Shift+'
const ALT = MOD === '⌘' ? '⌥' : 'Alt+'
const $ = (id) => document.getElementById(id)
const r2 = (v) => Math.round(v * 100) / 100
const pal = screenPal()

// ---------- 文案 ----------

const L = {
  select: { zh: '选择', en: 'Select' },
  hand: { zh: '平移', en: 'Hand' },
  note: { zh: '便签', en: 'Sticky note' },
  rect: { zh: '矩形', en: 'Rectangle' },
  ellipse: { zh: '椭圆', en: 'Ellipse' },
  diamond: { zh: '菱形', en: 'Diamond' },
  text: { zh: '文字', en: 'Text' },
  arrow: { zh: '连线', en: 'Arrow' },
  frame: { zh: '分组框', en: 'Frame' },
  image: { zh: '图片', en: 'Image' },
  undo: { zh: '撤销', en: 'Undo' },
  redo: { zh: '重做', en: 'Redo' },
  zoomIn: { zh: '放大', en: 'Zoom in' },
  zoomOut: { zh: '缩小', en: 'Zoom out' },
  zoomFit: { zh: '适合全部', en: 'Zoom to fit' },
  zoomSel: { zh: '缩放到选中', en: 'Zoom to selection' },
  zoom100: { zh: '缩放到 100%', en: 'Zoom to 100%' },
  zoom: { zh: '缩放', en: 'Zoom' },
  export: { zh: '导出', en: 'Export' },
  png: { zh: 'PNG 图片', en: 'PNG image' },
  svg: { zh: 'SVG 矢量图', en: 'SVG vector' },
  pngSel: { zh: '选中的导出为 PNG', en: 'Selection as PNG' },
  svgSel: { zh: '选中的导出为 SVG', en: 'Selection as SVG' },
  help: { zh: '快捷键', en: 'Keyboard shortcuts' },
  color: { zh: '颜色', en: 'Color' },
  noColor: { zh: '默认', en: 'Default' },
  more: { zh: '更多', en: 'More' },
  align: { zh: '对齐', en: 'Align' },
  duplicate: { zh: '创建副本', en: 'Duplicate' },
  copy: { zh: '复制', en: 'Copy' },
  cut: { zh: '剪切', en: 'Cut' },
  paste: { zh: '粘贴', en: 'Paste' },
  delete: { zh: '删除', en: 'Delete' },
  selectAll: { zh: '全选', en: 'Select all' },
  front: { zh: '移到最上层', en: 'Bring to front' },
  back: { zh: '移到最下层', en: 'Send to back' },
  wrapFrame: { zh: '放进分组框', en: 'Wrap in frame' },
  untitled: { zh: '未命名白板', en: 'Untitled board' },
  frameTitle: { zh: '分组', en: 'Frame' },
  emptyEdit: { zh: '双击空白处写字，或按 N 放一张便签', en: 'Double-click to add text, or press N for a sticky note' },
  emptyRead: { zh: '这块白板还是空的', en: 'This board is empty' },
  viewSource: { zh: '查看原文', en: 'View source' },
  close: { zh: '关闭', en: 'Close' },
  uploadFailed: { zh: '图片没传上', en: 'Could not upload the image' },
  noUpload: { zh: '这里不能上传图片', en: 'Images cannot be uploaded here' },
  exportFailed: { zh: '导出失败', en: 'Export failed' },
  emptyExport: { zh: '白板上还没有东西可导出', en: 'Nothing on the board to export' },
  straight: { zh: '直线', en: 'Straight' },
  elbow: { zh: '折线', en: 'Elbow' },
  solid: { zh: '实线', en: 'Solid' },
  dashed: { zh: '虚线', en: 'Dashed' },
  headEnd: { zh: '单向箭头', en: 'Arrow at end' },
  headBoth: { zh: '双向箭头', en: 'Arrows at both ends' },
  headNone: { zh: '没有箭头', en: 'No arrowheads' },
  alignLeft: { zh: '左对齐', en: 'Align left' },
  alignHcenter: { zh: '水平居中', en: 'Align horizontal centers' },
  alignRight: { zh: '右对齐', en: 'Align right' },
  alignTop: { zh: '顶端对齐', en: 'Align top' },
  alignVcenter: { zh: '垂直居中', en: 'Align vertical centers' },
  alignBottom: { zh: '底端对齐', en: 'Align bottom' },
  distH: { zh: '水平均匀分布', en: 'Distribute horizontally' },
  distV: { zh: '垂直均匀分布', en: 'Distribute vertically' },
  sizeS: { zh: '小', en: 'Small' },
  sizeM: { zh: '中', en: 'Medium' },
  sizeL: { zh: '大', en: 'Large' },
  sizeXL: { zh: '特大', en: 'Extra large' },
  you: { zh: '你', en: 'You' },
  broken: { zh: '白板文件读不出来', en: 'The board file could not be read' },
  brokenHint: {
    zh: '内容文件 content/board.json 不是白板的格式。让 agent 按类型说明修好它，或者在版本列表里恢复到之前的版本。',
    en: 'content/board.json is not in the whiteboard format. Ask the agent to fix it following the type guide, or restore an earlier version.',
  },
  colors: {
    yellow: { zh: '黄', en: 'Yellow' },
    orange: { zh: '橙', en: 'Orange' },
    red: { zh: '红', en: 'Red' },
    pink: { zh: '粉', en: 'Pink' },
    purple: { zh: '紫', en: 'Purple' },
    blue: { zh: '蓝', en: 'Blue' },
    teal: { zh: '青', en: 'Teal' },
    green: { zh: '绿', en: 'Green' },
    gray: { zh: '灰', en: 'Gray' },
  },
}
const problemsText = (n) => t({ zh: `有 ${n} 个元素格式不对，没有显示`, en: `${n} element${n === 1 ? ' is' : 's are'} malformed and not shown` })

// ---------- 量字 ----------

const mctx = document.createElement('canvas').getContext('2d')
let mWeight = -1
const measure = charMeasurer((ch, weight) => {
  if (weight !== mWeight) {
    mctx.font = `${weight} 100px ${FONT}`
    mWeight = weight
  }
  return mctx.measureText(ch).width
})

// ---------- 状态 ----------

const S = {
  view: { tx: 0, ty: 0, z: 1 },
  tool: 'select',
  sel: new Set(),
  hover: null,
  editing: null, // { id, kind, node, isNew }
  drag: null, // 正在进行的手势
  overrides: new Map(), // 本地拖动的预览：id → 部分字段
  remote: new Map(), // 别人拖动的预览：conn → { els: Map(id → 部分字段), until }
  ghosts: [], // 还没写进文档的新元素（正在画的形状、⌥ 拖出来的副本）
  force: new Set(), // 不管在不在视口里都要画的
  peers: [],
  board: { title: '', elements: [], problems: [] },
  byId: new Map(),
  pointers: new Map(),
  pointer: null, // 最后的鼠标位置（画布坐标）
  pointerIn: false,
  space: false,
  clip: null,
}

let env = null
let caps = {}
let content = null // content 能力；公开链接没有它，用只读的替身（直接读内容文件）
let doc = null
let room = null
let me = null
let myColor = '#2f6fe4'
let editable = false
let items = [] // 叠放顺序：分组框在前，其余按文件顺序
let itemById = new Map()
let arrowsOf = new Map()
const nodes = new Map() // id → { g, key, x, y }
const dkeys = new WeakMap()
const layCache = new Map()

// ---------- DOM ----------

const app = $('app')
const stage = $('stage')
const svg = $('svg')
const world = $('world')
const layerFrames = $('layer-frames')
const layerEls = $('layer-els')
const ui = $('ui')
const labelsEl = $('labels')
const cursorsEl = $('cursors')
const editorLayer = $('editor-layer')
const statusEl = $('status')
let stageRect = { left: 0, top: 0, width: 1, height: 1 }

function h(tag, props, ...kids) {
  const el = document.createElement(tag)
  if (props)
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue
      if (k === 'class') el.className = v
      else if (k === 'html') el.innerHTML = v
      else if (k === 'text') el.textContent = v
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v)
      else el.setAttribute(k, v === true ? '' : String(v))
    }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k)
  return el
}

// 跟着语言变的文字：[元素, 文案, 快捷键]
const labelled = []
function label(el, text, kbd) {
  if (labelled.length > 400) labelled.splice(0, labelled.length, ...labelled.filter(([x]) => x.isConnected))
  labelled.push([el, text, kbd])
  applyLabel(el, text, kbd)
  return el
}
function applyLabel(el, text, kbd) {
  const s = t(text)
  el.setAttribute('aria-label', s)
  el.title = kbd ? `${s}  ${kbd}` : s
}
function relabel() {
  for (const [el, text, kbd] of labelled) if (el.isConnected) applyLabel(el, text, kbd)
}

function iconBtn(icon, text, kbd, onClick, attrs = {}) {
  const b = h('button', { type: 'button', class: 'k-icon-btn wb-btn', ...attrs, html: ICONS[icon] })
  if (onClick) b.addEventListener('click', onClick)
  return label(b, text, kbd)
}

// ---------- 启动 ----------

const styleTag = document.createElement('style')
styleTag.textContent = paletteCss()
document.head.appendChild(styleTag)

async function start() {
  env = await boot(['content', 'room', 'assets', 'downloads', 'user'])
  caps = env.caps
  content = caps.content ?? fileContent(env.info?.artifact?.version ?? 0)
  try {
    doc = await liveDoc(content, { path: INDEX })
  } catch (e) {
    // 文件不是 JSON：给看得懂的错误和原文，有了新版本再试
    await showBroken(e)
    content.onVersion(() => location.reload())
    return
  }
  editable = doc.editable
  app.classList.toggle('is-readonly', !editable)
  room = caps.room
  me = await caps.user?.me().catch(() => null)
  myColor = peerColor(me?.id ?? 'me')
  buildChrome()
  onLang(() => {
    relabel()
    renderTitle()
    renderEmpty()
    renderProblems()
    renderSelTools()
  })
  measureStage()
  new ResizeObserver(() => {
    measureStage()
    // 还没动过视口时（页面刚打开、宿主还在排版），保持“适合全部”
    if (!S.touched && S.fitted && doc) fitAll(false)
    invalidate('view')
  }).observe(stage)
  doc.onChange((_, cause) => {
    const first = !S.fitted
    if (rebuild() && first) fitAll(false)
    if (cause === 'remote') pruneRemote()
    // 别人的新版本合进来时状态（已保存）不变，版本号变了
    updateStatus()
    updateUndo()
  })
  doc.onStatus(() => {
    updateStatus()
    updateUndo()
  })
  bindInput()
  if (room) bindRoom()
  if (rebuild()) fitAll(false)
  finishBoot()
}

function finishBoot() {
  app.removeAttribute('aria-busy')
  updateStatus()
  frame()
  // 打开用了多久（从页面开始加载到第一次画完），性能验收读它
  performance.mark('wb-ready')
}

function updateStatus() {
  if (!doc) return
  statusEl.textContent = `ready v${doc.version}${doc.editable ? ' editable' : ''}`
  app.dataset.save = doc.status
}

/** 文档变了：重新检查、建索引、重画。整体格式不对时显示错误页，返回 false。 */
function rebuild() {
  try {
    S.board = normalize(doc.data)
  } catch (e) {
    showBroken(e)
    return false
  }
  hideBroken()
  S.byId = new Map(S.board.elements.map((e) => [e.id, e]))
  for (const id of [...S.sel]) if (!S.byId.has(id)) S.sel.delete(id)
  if (S.editing && !S.byId.has(S.editing.id)) cancelEdit()
  renderTitle()
  renderEmpty()
  renderProblems()
  updateUndo()
  invalidate('items')
  renderSelTools()
  return true
}

// ---------- 坏文件 ----------

let brokenBox = null
async function showBroken(err) {
  let raw = ''
  try {
    raw = await content.read(INDEX)
  } catch {
    /* 读不到原文就不给 */
  }
  if (brokenBox) brokenBox.remove()
  const pre = h('pre', { class: 'wb-source', hidden: true, text: raw })
  brokenBox = h(
    'div',
    { class: 'wb-broken', role: 'alert' },
    h('h1', { text: t(L.broken) }),
    h('p', { class: 'wb-broken-msg', text: String(err?.message ?? err) }),
    h('p', { text: t(L.brokenHint) }),
    raw && h('button', { type: 'button', class: 'k-btn', text: t(L.viewSource), onclick: () => (pre.hidden = !pre.hidden) }),
    pre,
  )
  app.appendChild(brokenBox)
  app.classList.add('is-broken')
  statusEl.textContent = `ready v${content.version} broken`
  app.removeAttribute('aria-busy')
}
function hideBroken() {
  if (!brokenBox) return
  brokenBox.remove()
  brokenBox = null
  app.classList.remove('is-broken')
}

// ---------- 界面骨架 ----------

let toolBtns = {}
let undoBtn
let redoBtn
let zoomLabel
let titleEl
let peersEl
let selTools
let emptyEl
let problemsEl
let fileInput

const TOOLS = [
  ['select', 'select', 'V'],
  ['hand', 'hand', 'H'],
  null,
  ['note', 'note', 'N'],
  ['rect', 'rect', 'R'],
  ['ellipse', 'ellipse', 'O'],
  ['diamond', 'diamond', 'D'],
  ['text', 'text', 'T'],
  ['arrow', 'arrow', 'A'],
  ['frame', 'frame', 'F'],
]

function buildChrome() {
  // 左上：标题和保存状态
  titleEl = h('button', { type: 'button', class: 'wb-title', disabled: !editable })
  titleEl.addEventListener('click', editTitle)
  const top = h('div', { class: 'wb-panel wb-top-left' }, titleEl, statusBadge(doc))
  // 右上：在看的人、导出
  peersEl = h('div', { class: 'wb-peers' })
  const exp = h('button', { type: 'button', class: 'k-btn wb-export', 'data-action': 'export', html: ICONS.download }, h('span', { class: 'wb-export-text' }))
  const expText = exp.querySelector('.wb-export-text')
  label(exp, L.export)
  onLang(() => (expText.textContent = t(L.export)))
  expText.textContent = t(L.export)
  exp.addEventListener('click', () => openExportMenu(exp))
  const right = h('div', { class: 'wb-top-right' }, peersEl, h('div', { class: 'wb-panel wb-panel-tight' }, exp))
  // 下面中间：工具
  const tools = h('div', { class: 'wb-panel wb-tools', role: 'toolbar', 'aria-orientation': 'horizontal' })
  for (const tl of TOOLS) {
    if (!tl) {
      if (editable) tools.append(h('span', { class: 'wb-sep' }))
      continue
    }
    const [id, icon, key] = tl
    if (!editable && id !== 'select' && id !== 'hand') continue
    const b = iconBtn(icon, L[id], key, () => setTool(id), { 'data-tool': id, 'aria-pressed': 'false' })
    toolBtns[id] = b
    tools.append(b)
  }
  if (editable) {
    fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true })
    fileInput.addEventListener('change', () => {
      const files = [...fileInput.files]
      fileInput.value = ''
      addImages(files, centerWorld())
    })
    tools.append(iconBtn('image', L.image, null, () => (caps.assets ? fileInput.click() : toast(t(L.noUpload), 'error')), { 'data-tool': 'image' }), fileInput)
  }
  // 左下：撤销重做
  undoBtn = iconBtn('undo', L.undo, MOD + 'Z', () => doUndo(), { 'data-action': 'undo' })
  redoBtn = iconBtn('redo', L.redo, SHIFT + MOD + 'Z', () => doRedo(), { 'data-action': 'redo' })
  const bl = h('div', { class: 'wb-panel wb-bottom-left' }, undoBtn, redoBtn)
  if (!editable) bl.hidden = true
  // 右下：缩放
  zoomLabel = h('button', { type: 'button', class: 'wb-zoom', 'data-action': 'zoom-menu' })
  label(zoomLabel, L.zoom)
  zoomLabel.addEventListener('click', () => openZoomMenu(zoomLabel))
  const br = h(
    'div',
    { class: 'wb-panel wb-bottom-right' },
    iconBtn('minus', L.zoomOut, MOD + '−', () => zoomBy(1 / 1.25), { 'data-action': 'zoom-out' }),
    zoomLabel,
    iconBtn('plus', L.zoomIn, MOD + '+', () => zoomBy(1.25), { 'data-action': 'zoom-in' }),
    h('span', { class: 'wb-sep' }),
    iconBtn('fit', L.zoomFit, SHIFT + '1', () => fitAll(true), { 'data-action': 'fit' }),
    iconBtn('help', L.help, '?', (e) => openHelp(e.currentTarget), { 'data-action': 'help' }),
  )
  selTools = h('div', { class: 'wb-panel wb-seltools', role: 'toolbar', hidden: true })
  emptyEl = h('div', { class: 'wb-empty', hidden: true })
  problemsEl = h('div', { class: 'wb-problems', role: 'status', hidden: true })
  app.append(top, right, tools, bl, br, selTools, emptyEl, problemsEl)
  setTool('select')
}

function renderTitle() {
  if (!titleEl) return
  const title = S.board.title.trim()
  titleEl.textContent = title || t(L.untitled)
  titleEl.classList.toggle('is-placeholder', !title)
}

function editTitle() {
  if (!editable) return
  const input = h('input', { class: 'k-input wb-title-input', value: S.board.title, maxlength: LIMITS.title })
  titleEl.replaceWith(input)
  input.focus()
  input.select()
  let done = false
  const finish = (save) => {
    if (done) return
    done = true
    input.replaceWith(titleEl)
    if (save && input.value !== S.board.title) doc.update((d) => void (d.title = input.value.trim()))
    renderTitle()
  }
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true)
    if (e.key === 'Escape') finish(false)
    e.stopPropagation()
  })
  input.addEventListener('blur', () => finish(true))
}

function renderEmpty() {
  if (!emptyEl) return
  emptyEl.hidden = S.board.elements.length > 0 || S.ghosts.length > 0
  emptyEl.textContent = t(editable ? L.emptyEdit : L.emptyRead)
}

function renderProblems() {
  if (!problemsEl) return
  const n = S.board.problems.length
  problemsEl.hidden = n === 0
  if (!n) return
  const btn = h('button', { type: 'button', class: 'k-btn k-btn-ghost', text: t(L.viewSource) })
  btn.addEventListener('click', openSource)
  const detail = S.board.problems
    .slice(0, 5)
    .map((p) => (p.id ? `${p.id}: ${p.field}` : p.field))
    .join(' · ')
  problemsEl.replaceChildren(h('span', { class: 'wb-problems-text', text: problemsText(n), title: detail }), btn)
}

async function openSource() {
  let raw = ''
  try {
    raw = await content.read(INDEX)
  } catch (e) {
    raw = String(e?.message ?? e)
  }
  // 能解析就排好版（agent 写的常常是一整行）
  try {
    raw = JSON.stringify(JSON.parse(raw), null, 2)
  } catch {}
  const list = S.board.problems.slice(0, 20).map((p) => h('li', { text: p.id ? `${p.id}: ${p.field}` : p.field }))
  const close = h('button', { type: 'button', class: 'k-btn', text: t(L.close) })
  const box = h(
    'div',
    { class: 'wb-modal', role: 'dialog', 'aria-label': INDEX },
    h(
      'div',
      { class: 'wb-modal-card' },
      h('div', { class: 'wb-modal-head', text: INDEX }),
      list.length ? h('ul', { class: 'wb-modal-problems' }, list) : null,
      h('pre', { class: 'wb-source', text: raw }),
      close,
    ),
  )
  close.addEventListener('click', () => box.remove())
  box.addEventListener('keydown', (e) => e.key === 'Escape' && box.remove())
  app.append(box)
  close.focus()
}

function updateUndo() {
  if (!undoBtn) return
  undoBtn.disabled = !doc.canUndo
  redoBtn.disabled = !doc.canRedo
}

function setTool(id) {
  if (!editable && id !== 'select' && id !== 'hand') return
  S.tool = id
  for (const [k, b] of Object.entries(toolBtns)) b.setAttribute('aria-pressed', String(k === id))
  stage.dataset.tool = id
  if (id !== 'select') S.hover = null
  invalidate('ui')
}

// ---------- 几何：每个元素的外框、连线的路径 ----------

/** 分组框标题的字号（画布单位）：缩小时放大，屏幕上至少 12px，直到画布上 40px 为止 */
const titleSizeNow = () => Math.round(G.clamp(12 / S.view.z, 14, 40) * 10) / 10
const frameHeader = () => Math.max(G.FRAME_HEADER, titleSizeNow() * LINE_HEIGHT + 22)

function layout(e, titleSize) {
  if (e.kind === 'image') return null
  const ts = e.kind === 'frame' ? titleSize ?? 14 : 0
  const key = `${e.kind}\u0001${e.text ?? e.title ?? e.label ?? ''}\u0001${e.w}\u0001${e.h}\u0001${e.size ?? ''}\u0001${e.author ? 1 : 0}\u0001${e.shape ?? ''}\u0001${ts}`
  const c = layCache.get(e.id)
  if (c && c.key === key) return c.lay
  const lay = layoutOf(e, measure, ts ? { titleSize: ts } : {})
  layCache.set(e.id, { key, lay })
  return lay
}

/** 加上别人和自己的拖动预览之后的元素 */
function eff(el) {
  let e = el
  if (S.remote.size)
    for (const r of S.remote.values()) {
      const o = r.els.get(el.id)
      if (o) e = { ...e, ...(e.kind === 'text' ? { x: o.x, y: o.y } : o) }
    }
  const o = S.overrides.get(el.id)
  if (o) e = { ...e, ...o }
  return e
}

function computeItems() {
  const all = S.ghosts.length ? [...S.board.elements, ...S.ghosts] : S.board.elements
  const frames = []
  const others = []
  const arrows = []
  itemById = new Map()
  arrowsOf = new Map()
  for (const raw of all) {
    const e = eff(raw)
    const it = { id: e.id, kind: e.kind, el: e, shape: e.kind === 'shape' ? e.shape : 'rect', rect: null, route: null }
    if (e.kind === 'arrow') arrows.push(it)
    else it.rect = e.kind === 'text' ? textBox(e, layout(e)) : { x: e.x, y: e.y, w: e.w, h: e.h }
    ;(e.kind === 'frame' ? frames : others).push(it)
    itemById.set(e.id, it)
  }
  for (const it of arrows) {
    const e = it.el
    const end = (x) => {
      if (!bound(x)) return { point: [x.x, x.y] }
      const tg = itemById.get(x.id)
      return tg && tg.rect && tg.kind !== 'arrow' ? { rect: tg.rect, shape: tg.shape } : null
    }
    const a = end(e.from)
    const b = end(e.to)
    if (!a || !b) continue
    it.route = G.routeArrow(a, b, e.route ?? 'straight', 5)
    let r = G.rectFromPoints(it.route.pts)
    if (e.label) {
      const lay = layout(e)
      const w = lay.width + 14
      const hh = lay.box.h + 6
      it.labelRect = { x: it.route.mid[0] - w / 2, y: it.route.mid[1] - hh / 2, w, h: hh }
      r = G.union([r, it.labelRect])
    }
    it.rect = r
    for (const x of [e.from, e.to])
      if (bound(x)) {
        let l = arrowsOf.get(x.id)
        if (!l) arrowsOf.set(x.id, (l = []))
        l.push(it.id)
      }
  }
  items = [...frames, ...others]
}

/** 箭头某一端现在的位置 */
function endpointOf(arrow, which) {
  const it = itemById.get(arrow.id)
  if (it?.route) return which === 'from' ? it.route.pts[0] : it.route.pts[it.route.pts.length - 1]
  const end = arrow[which]
  if (!bound(end)) return [end.x, end.y]
  const tg = itemById.get(end.id)
  return tg?.rect ? G.center(tg.rect) : [0, 0]
}

// ---------- 画 ----------

let rafId = 0
const dirty = { items: true, view: true, ui: true }
function invalidate(what) {
  dirty[what] = true
  if (what === 'items') dirty.ui = true
  if (what === 'view') dirty.ui = true
  if (!rafId) rafId = requestAnimationFrame(frame)
}

function frame() {
  rafId = 0
  if (!doc || brokenBox) return
  if (dirty.items) computeItems()
  if (dirty.items || dirty.view) {
    applyView()
    syncLayers()
  }
  if (dirty.ui) {
    renderUI()
    renderLabels()
    renderCursors()
    placeEditor()
    placeSelTools()
  }
  dirty.items = dirty.view = dirty.ui = false
}

function applyView() {
  const v = S.view
  world.setAttribute('transform', `translate(${r2(v.tx)} ${r2(v.ty)}) scale(${v.z})`)
  let g = 24 * v.z
  while (g < 14) g *= 2
  while (g > 56) g /= 2
  stage.style.backgroundSize = `${g}px ${g}px`
  stage.style.backgroundPosition = `${r2(v.tx % g)}px ${r2(v.ty % g)}px`
  stage.classList.toggle('is-far', v.z < 0.12)
  if (zoomLabel) zoomLabel.textContent = Math.round(v.z * 100) + '%'
}

const lodNow = () => (S.view.z < LO_ZOOM ? 'lo' : 'hi')

function dkeyOf(e) {
  let k = dkeys.get(e)
  if (k === undefined) {
    k = JSON.stringify(e.kind === 'arrow' ? e : { ...e, x: 0, y: 0 })
    dkeys.set(e, k)
  }
  return k
}

function nodeOf(it, lod) {
  const e = it.el
  const isArrow = e.kind === 'arrow'
  if (isArrow && !it.route) return null
  const hide = S.editing?.id === e.id
  const tiny = e.kind === 'text' && lod === 'lo' && S.view.z * TEXT_SIZES[e.size ?? 'm'] < 2.5
  const ts = e.kind === 'frame' && lod === 'hi' ? titleSizeNow() : 0
  const key = lod + (hide ? 'h' : '') + (tiny ? 't' : '') + ts + dkeyOf(e) + (isArrow ? it.route.pts.join(';') : '')
  const n = nodes.get(e.id)
  if (n && n.key === key) {
    if (!isArrow && (n.x !== it.rect.x || n.y !== it.rect.y)) {
      n.g.setAttribute('transform', `translate(${r2(it.rect.x)} ${r2(it.rect.y)})`)
      n.x = it.rect.x
      n.y = it.rect.y
    }
    return n.g
  }
  const needText = lod === 'hi' || e.kind === 'text'
  const g = renderElement(
    e,
    { rect: it.rect, layout: needText ? layout(e, ts || undefined) : null, route: it.route, href: e.kind === 'image' ? e.src : null, hideText: hide, lod, zoom: S.view.z },
    pal,
  )
  replaced = n?.g ?? null
  nodes.set(e.id, { g, key, x: it.rect?.x, y: it.rect?.y })
  return g
}

function viewRectNow() {
  return G.viewRect(S.view, stageRect.width, stageRect.height)
}

function syncLayers() {
  const lod = lodNow()
  const vr = G.inflate(viewRectNow(), 160 / S.view.z)
  const fr = []
  const ot = []
  for (const it of items) {
    if (!it.rect) continue
    if (!G.intersects(vr, it.rect) && !S.force.has(it.id)) continue
    ;(it.kind === 'frame' ? fr : ot).push(it)
  }
  sync(layerFrames, fr, lod)
  sync(layerEls, ot, lod)
  if (nodes.size > itemById.size + 256) for (const id of [...nodes.keys()]) if (!itemById.has(id)) nodes.delete(id)
}

let replaced = null // nodeOf 新画了节点时，被换掉的旧节点（还在 DOM 里的话由 sync 换下来）

/** 让 layer 的子节点正好是 list 的这些、按这个顺序；只动需要动的 */
function sync(layer, list, lod) {
  let cur = layer.firstChild
  for (const it of list) {
    replaced = null
    const g = nodeOf(it, lod)
    if (!g) continue
    const old = replaced
    if (old?.parentNode) {
      if (old === cur) {
        layer.replaceChild(g, old)
        cur = g.nextSibling
        continue
      }
      old.remove()
    }
    if (g === cur) cur = cur.nextSibling
    else layer.insertBefore(g, cur)
  }
  while (cur) {
    const next = cur.nextSibling
    cur.remove()
    cur = next
  }
}

// ---------- 屏幕坐标的叠加层：选中、手柄、框选、参考线、别人的选中 ----------

const sr = (r) => ({ x: r.x * S.view.z + S.view.tx, y: r.y * S.view.z + S.view.ty, w: r.w * S.view.z, h: r.h * S.view.z })
const sp = (p) => G.toScreen(S.view, p)

function outlineOf(it, color, width, extra = {}) {
  if (it.kind === 'arrow') {
    if (!it.route) return null
    return s('polyline', { points: it.route.pts.map((p) => sp(p).map(r2).join(',')).join(' '), class: 'wb-outline', style: `stroke:${color};stroke-width:${width}`, ...extra })
  }
  const r = sr(it.rect)
  if (it.kind === 'shape' && it.shape === 'ellipse')
    return s('ellipse', { cx: r2(r.x + r.w / 2), cy: r2(r.y + r.h / 2), rx: r2(r.w / 2), ry: r2(r.h / 2), class: 'wb-outline', style: `stroke:${color};stroke-width:${width}`, ...extra })
  if (it.kind === 'shape' && it.shape === 'diamond')
    return s('path', {
      d: `M${r2(r.x + r.w / 2)} ${r2(r.y)} L${r2(r.x + r.w)} ${r2(r.y + r.h / 2)} L${r2(r.x + r.w / 2)} ${r2(r.y + r.h)} L${r2(r.x)} ${r2(r.y + r.h / 2)} Z`,
      class: 'wb-outline',
      style: `stroke:${color};stroke-width:${width}`,
      ...extra,
    })
  return s('rect', { x: r2(r.x), y: r2(r.y), width: r2(r.w), height: r2(r.h), rx: it.kind === 'frame' ? 12 : it.kind === 'note' ? 4 : 2, class: 'wb-outline', style: `stroke:${color};stroke-width:${width}`, ...extra })
}

const resizable = (it) => it && it.kind !== 'arrow'

function renderUI() {
  const kids = []
  const d = S.drag
  const moving = d && (d.type === 'move' || d.type === 'pan' || d.type === 'pinch')
  // 别人的选中：对方的颜色
  for (const p of S.peers) {
    let n = 0
    for (const id of p.pr.sel) {
      const it = itemById.get(id)
      if (!it?.rect || n++ > 300) continue
      const o = outlineOf(it, p.color, 2, { 'data-peer-sel': id })
      if (o) kids.push(o)
    }
  }
  // 悬停
  if (S.hover && !S.sel.has(S.hover) && !d && S.tool === 'select') {
    const it = itemById.get(S.hover)
    if (it?.rect) kids.push(outlineOf(it, 'var(--accent)', 1.5))
  }
  // 连线时要连到的元素
  if (d?.target) {
    const it = itemById.get(d.target)
    if (it?.rect) kids.push(outlineOf(it, 'var(--accent)', 2.5))
  }
  // 选中
  const sel = [...S.sel].map((id) => itemById.get(id)).filter((it) => it?.rect)
  if (sel.length && !(S.editing && S.editing.kind !== 'arrow' && S.editing.kind !== 'frame')) {
    if (sel.length <= 300) for (const it of sel) kids.push(outlineOf(it, 'var(--accent)', sel.length > 1 ? 1 : 1.5))
    const boxes = sel.filter(resizable)
    const box = G.union(boxes.map((it) => it.rect))
    if (box && (sel.length > 1 || boxes.length === 0)) {
      const r = sr(box)
      kids.push(s('rect', { x: r2(r.x), y: r2(r.y), width: r2(r.w), height: r2(r.h), class: 'wb-outline wb-selbox' }))
    }
    if (editable && box && !moving && !S.editing) {
      const r = sr(box)
      const textOnly = boxes.length === 1 && boxes[0].kind === 'text'
      const small = r.w < 28 || r.h < 28
      for (const dir of G.HANDLES) {
        if (textOnly && dir !== 'e' && dir !== 'w') continue
        if (small && dir.length === 1 && !textOnly) continue
        const [x, y] = G.handlePoint(r, dir)
        kids.push(s('rect', { x: r2(x - 4.5), y: r2(y - 4.5), width: 9, height: 9, rx: 2, class: 'wb-handle', 'data-handle': 'resize', 'data-dir': dir }))
      }
      // 从边上拉连线的四个点（只选中一个、不是分组框和箭头时）
      if (sel.length === 1 && boxes.length === 1 && boxes[0].kind !== 'frame' && !d) {
        const c = [r.x + r.w / 2, r.y + r.h / 2]
        const off = 18
        const dots = { top: [c[0], r.y - off], right: [r.x + r.w + off, c[1]], bottom: [c[0], r.y + r.h + off], left: [r.x - off, c[1]] }
        for (const [side, [x, y]] of Object.entries(dots))
          kids.push(
            s(
              'g',
              { class: 'wb-connect', 'data-handle': 'connect', 'data-side': side, transform: `translate(${r2(x)} ${r2(y)})` },
              s('circle', { r: 9, class: 'wb-connect-hit' }),
              s('circle', { r: 4.5, class: 'wb-connect-dot' }),
            ),
          )
      }
    }
    // 箭头的两端
    if (editable && sel.length === 1 && sel[0].kind === 'arrow' && sel[0].route && !moving) {
      const pts = sel[0].route.pts
      for (const [which, p] of [
        ['from', pts[0]],
        ['to', pts[pts.length - 1]],
      ]) {
        const [x, y] = sp(p)
        kids.push(s('circle', { cx: r2(x), cy: r2(y), r: 5.5, class: 'wb-handle wb-end', 'data-handle': 'end', 'data-end': which }))
      }
    }
  }
  // 框选
  if (d?.type === 'marquee' && d.rect) {
    const r = sr(d.rect)
    kids.push(s('rect', { x: r2(r.x), y: r2(r.y), width: r2(r.w), height: r2(r.h), class: 'wb-marquee' }))
  }
  // 吸附参考线
  if (d?.guides)
    for (const gd of d.guides) {
      const [x1, y1] = sp([gd.x1, gd.y1])
      const [x2, y2] = sp([gd.x2, gd.y2])
      kids.push(s('line', { x1: r2(x1), y1: r2(y1), x2: r2(x2), y2: r2(y2), class: 'wb-guide' }))
    }
  ui.replaceChildren(...kids.filter(Boolean))
}

/** 缩得很小时分组框的标题画在屏幕坐标里（固定大小，像 Figma） */
function renderLabels() {
  if (lodNow() !== 'lo') {
    if (labelsEl.firstChild) labelsEl.replaceChildren()
    return
  }
  const kids = []
  const vr = viewRectNow()
  for (const it of items) {
    if (it.kind !== 'frame' || !it.el.title || !G.intersects(vr, it.rect)) continue
    const r = sr(it.rect)
    if (r.w < 40) continue
    const el = h('div', { class: 'wb-flabel', 'data-frame-label': '', 'data-id': it.id, text: it.el.title })
    el.style.transform = `translate(${r2(r.x)}px, ${r2(r.y - 22)}px)`
    el.style.maxWidth = r2(r.w) + 'px'
    if (it.el.color) el.style.color = pal('ink-' + it.el.color)
    kids.push(el)
  }
  labelsEl.replaceChildren(...kids)
}

// ---------- 别人：光标、头像 ----------

function renderCursors() {
  const have = new Map([...cursorsEl.children].map((c) => [c.dataset.conn, c]))
  for (const p of S.peers) {
    const c = p.pr.c
    let el = have.get(p.conn)
    have.delete(p.conn)
    if (!c) {
      el?.remove()
      continue
    }
    if (!el) {
      el = h(
        'div',
        { class: 'wb-cursor', 'data-conn': p.conn },
        h('span', {
          class: 'wb-cursor-arrow',
          html: '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M2.5 1.8l11 5.1-4.6 1.3-1.9 4.6z" fill="currentColor" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/></svg>',
        }),
        h('span', { class: 'wb-cursor-name' }),
      )
      cursorsEl.appendChild(el)
    }
    el.style.setProperty('--c', p.color)
    el.querySelector('.wb-cursor-name').textContent = p.pr.name || p.person.name || '?'
    const [x, y] = sp(c)
    el.style.transform = `translate(${r2(x)}px, ${r2(y)}px)`
  }
  for (const el of have.values()) el.remove()
}

function renderPeers() {
  if (!peersEl) return
  const seen = new Set()
  const list = []
  for (const p of S.peers) {
    if (seen.has(p.person.id)) continue
    seen.add(p.person.id)
    list.push(p)
  }
  const kids = list.slice(0, 5).map((p) => {
    const name = p.pr.name || p.person.name || '?'
    const b = h('button', { type: 'button', class: 'wb-avatar', 'data-peer': p.person.id, title: name, 'aria-label': name, text: initial(name) })
    b.style.setProperty('--c', p.color)
    b.addEventListener('click', () => {
      // 跳到对方光标那里
      const c = p.pr.c
      if (c) animateTo({ tx: stageRect.width / 2 - c[0] * S.view.z, ty: stageRect.height / 2 - c[1] * S.view.z, z: S.view.z })
    })
    return b
  })
  if (list.length > 5) kids.push(h('span', { class: 'wb-avatar wb-avatar-more', text: '+' + (list.length - 5) }))
  peersEl.replaceChildren(...kids)
}

function initial(name) {
  const s = String(name).trim()
  if (!s) return '?'
  const first = [...s][0]
  if (/[㐀-鿿]/.test(first)) return first
  const parts = s.split(/\s+/)
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase()
}

// ---------- 视口 ----------

function measureStage() {
  const r = stage.getBoundingClientRect()
  stageRect = { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height) }
}

function contentBounds(ids) {
  const list = ids ? [...ids].map((id) => itemById.get(id)) : items
  return G.union(list.filter((it) => it?.rect).map((it) => it.rect))
}

function fitAll(animate) {
  S.fitted = true
  computeItems()
  const b = contentBounds()
  const v = b ? G.fitView(b, stageRect.width, stageRect.height, 72, 1) : { tx: stageRect.width / 2, ty: stageRect.height / 2, z: 1 }
  animate ? animateTo(v) : setView(v)
}

function fitSelection() {
  if (!S.sel.size) return fitAll(true)
  const b = contentBounds(S.sel)
  if (b) animateTo(G.fitView(b, stageRect.width, stageRect.height, 96, 2))
}

function setView(v) {
  S.view = { tx: v.tx, ty: v.ty, z: G.clamp(v.z, G.MIN_ZOOM, G.MAX_ZOOM) }
  invalidate('view')
}

let anim = 0
function animateTo(target) {
  cancelAnimationFrame(anim)
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setView(target)
  const from = { ...S.view }
  const t0 = performance.now()
  const dur = 260
  const step = (now) => {
    const k = Math.min(1, (now - t0) / dur)
    const e = 1 - Math.pow(1 - k, 3)
    // 缩放按对数插值，看起来匀
    const z = Math.exp(Math.log(from.z) + (Math.log(target.z) - Math.log(from.z)) * e)
    // 让画面中心沿直线走
    const cw = stageRect.width / 2
    const ch = stageRect.height / 2
    const c0 = G.toWorld(from, [cw, ch])
    const c1 = G.toWorld(target, [cw, ch])
    const cx = c0[0] + (c1[0] - c0[0]) * e
    const cy = c0[1] + (c1[1] - c0[1]) * e
    setView({ tx: cw - cx * z, ty: ch - cy * z, z })
    if (k < 1) anim = requestAnimationFrame(step)
  }
  anim = requestAnimationFrame(step)
}

function zoomBy(f, at) {
  S.touched = true
  const [x, y] = at ?? [stageRect.width / 2, stageRect.height / 2]
  setView(G.zoomAt(S.view, x, y, f))
}

const centerWorld = () => G.toWorld(S.view, [stageRect.width / 2, stageRect.height / 2])

/** 让元素进到视口里（键盘选中时） */
function reveal(id) {
  const it = itemById.get(id)
  if (!it?.rect) return
  const vr = viewRectNow()
  if (G.containsRect(vr, it.rect)) return
  const c = G.center(it.rect)
  animateTo({ tx: stageRect.width / 2 - c[0] * S.view.z, ty: stageRect.height / 2 - c[1] * S.view.z, z: S.view.z })
}

// ---------- 改文档 ----------

/** 在草稿里按 id 找元素 */
const findIn = (d, id) => d.elements.find((e) => e && e.id === id)

function edit(fn, opts) {
  if (!editable) return
  doc.update(fn, opts)
}

/** 松手（拖完、改完大小）马上存，不等防抖：别人那边的预览能早点换成真的 */
function saveNow() {
  if (editable && doc.status === 'dirty') void doc.flush()
}

function selectOnly(ids) {
  S.sel = new Set(ids)
  selectionChanged()
}

function selectionChanged() {
  invalidate('ui')
  renderSelTools()
  sendPresence()
}

/** 选中的加上分组框里框住的（复制、导出时一起带上） */
function withFrameContents(ids) {
  const out = new Set(ids)
  for (const id of ids) {
    const it = itemById.get(id)
    if (it?.kind === 'frame') for (const c of G.frameContents(it, items)) out.add(c)
  }
  // 两端都在里面的箭头也带上
  for (const it of items)
    if (it.kind === 'arrow' && bound(it.el.from) && bound(it.el.to) && out.has(it.el.from.id) && out.has(it.el.to.id)) out.add(it.id)
  return out
}

function elementsIn(ids) {
  return S.board.elements.filter((e) => ids.has(e.id))
}

function deleteSelection() {
  if (!S.sel.size) return
  const ids = [...S.sel]
  edit((d) => {
    d.elements = removeElements(d.elements, ids)
  })
  S.sel.clear()
  selectionChanged()
}

function insertElements(els, select = true) {
  edit((d) => {
    for (const e of els) {
      // 分组框放在最下面，别的放最上面
      if (e.kind === 'frame') d.elements.unshift(e)
      else d.elements.push(e)
    }
  })
  if (select) selectOnly(els.map((e) => e.id))
}

const idPrefix = { note: 'n', shape: 's', text: 't', arrow: 'a', frame: 'f', image: 'i' }
const newId = (kind) => uid(idPrefix[kind] ?? 'e')

function duplicateSelection(dx = 24, dy = 24) {
  if (!S.sel.size) return
  const ids = withFrameContents(S.sel)
  const copies = duplicate(elementsIn(ids), dx, dy, newId, endpointOf)
  edit((d) => void d.elements.push(...copies))
  // 选中复制出来的、原来选中的那些
  const order = elementsIn(ids).map((e) => e.id)
  const map = new Map(order.map((id, i) => [id, copies[i].id]))
  selectOnly([...S.sel].map((id) => map.get(id)).filter(Boolean))
}

function setProp(fn) {
  if (!S.sel.size) return
  const ids = new Set(S.sel)
  edit((d) => {
    for (const e of d.elements) if (e && ids.has(e.id)) fn(e)
  })
}

function alignSelection(mode) {
  const list = [...S.sel].map((id) => itemById.get(id)).filter((it) => it && it.kind !== 'arrow')
  const pos = mode === 'distH' ? G.distribute(list, 'h') : mode === 'distV' ? G.distribute(list, 'v') : G.align(list, mode)
  if (!pos.size) return
  edit((d) => {
    for (const e of d.elements) {
      const p = e && pos.get(e.id)
      if (!p) continue
      const it = itemById.get(e.id)
      const dx = p[0] - it.rect.x
      const dy = p[1] - it.rect.y
      e.x = round(e.x + dx)
      e.y = round(e.y + dy)
    }
  })
}

function reorderSelection(where) {
  const ids = [...S.sel]
  edit((d) => {
    d.elements = reorder(d.elements, ids, where)
  })
}

function wrapInFrame() {
  const list = [...S.sel].map((id) => itemById.get(id)).filter((it) => it?.rect)
  const b = G.union(list.map((it) => it.rect))
  if (!b) return
  const pad = 40
  const f = newElement('frame', newId('frame'), [round(b.x - pad), round(b.y - pad - 32)], { w: round(b.w + pad * 2), h: round(b.h + pad * 2 + 32), title: t(L.frameTitle) })
  insertElements([f])
  startEdit(f.id, true)
}

function doUndo() {
  if (!editable) return
  cancelEdit()
  doc.undo()
  updateUndo()
}
function doRedo() {
  if (!editable) return
  cancelEdit()
  doc.redo()
  updateUndo()
}

// ---------- 改文字 ----------

const TEXT_KINDS = new Set(['note', 'shape', 'text', 'frame', 'arrow'])

function startEdit(id, isNew = false) {
  if (!editable) return
  const it = itemById.get(id)
  if (!it || !TEXT_KINDS.has(it.kind)) return
  if (S.editing) commitEdit()
  S.sel = new Set([id])
  const node = h('div', { class: `wb-editor wb-editor-${it.kind}${it.el.shape ? ' wb-editor-' + it.el.shape : ''}`, spellcheck: 'false', 'data-editing': id })
  try {
    node.contentEditable = 'plaintext-only'
  } catch {
    node.contentEditable = 'true'
  }
  node.textContent = textOf(it.el)
  S.editing = { id, kind: it.kind, node, isNew }
  editorLayer.replaceChildren(node)
  styleEditor()
  node.addEventListener('input', styleEditor)
  node.addEventListener('blur', () => commitEdit())
  node.addEventListener('paste', (e) => {
    // 只粘纯文字
    e.preventDefault()
    e.stopPropagation()
    const text = e.clipboardData?.getData('text/plain') ?? ''
    document.execCommand('insertText', false, text)
  })
  node.addEventListener('keydown', (e) => {
    e.stopPropagation()
    const single = it.kind === 'frame' || it.kind === 'arrow'
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey || single))) {
      e.preventDefault()
      commitEdit()
      stage.focus({ preventScroll: true })
    }
  })
  node.focus()
  const range = document.createRange()
  range.selectNodeContents(node)
  if (!(it.kind === 'frame' || it.kind === 'arrow')) range.collapse(false)
  const sel = getSelection()
  sel.removeAllRanges()
  sel.addRange(range)
  invalidate('items')
  renderSelTools()
  sendPresence()
}

/** 编辑框的字号、位置跟元素一样（便签和形状随着字数缩小） */
function styleEditor() {
  const ed = S.editing
  if (!ed) return
  const it = itemById.get(ed.id)
  if (!it) return
  const e = it.el
  const n = ed.node
  const text = n.innerText ?? n.textContent
  let size = 16
  let weight = 400
  if (e.kind === 'note') {
    const lay = layoutOf({ ...e, text }, measure)
    size = lay.size
  } else if (e.kind === 'shape') {
    const box = shapeTextBox(e.shape, e.w, e.h)
    const f = fitText(text || ' ', box, { max: shapeMax(e.w, e.h), min: 8, fewerLines: true }, (s2, z) => measure(s2, z, 500))
    size = f.size
    weight = 500
    // 竖直居中：上面空出一半
    n.style.paddingTop = r2(Math.max(0, (box.h - Math.max(1, f.lines.length) * size * LINE_HEIGHT) / 2)) + 'px'
  } else if (e.kind === 'text') {
    size = TEXT_SIZES[e.size ?? 'm']
    weight = e.size === 'l' || e.size === 'xl' ? 650 : e.size === 'm' ? 450 : 400
  } else if (e.kind === 'frame') {
    size = titleSizeNow()
    weight = 600
  } else if (e.kind === 'arrow') {
    size = 13
    weight = 500
  }
  n.style.fontSize = size + 'px'
  n.style.fontWeight = weight
  n.style.lineHeight = String(LINE_HEIGHT)
  if (e.color && (e.kind === 'text' || e.kind === 'frame')) n.style.color = pal('ink-' + e.color)
  placeEditor()
}

function placeEditor() {
  const ed = S.editing
  if (!ed) return
  const it = itemById.get(ed.id)
  if (!it?.rect) return
  const e = it.el
  const z = S.view.z
  const n = ed.node
  let x
  let y
  let w = null
  let hh = null
  let center = false
  if (e.kind === 'note') {
    const pad = e.w >= 160 ? 16 : G.clamp(e.w * 0.1, 4, 16)
    x = e.x + pad
    y = e.y + pad
    w = e.w - pad * 2
    hh = e.h - pad * 2 - (e.author ? 18 : 0)
  } else if (e.kind === 'shape') {
    const b = shapeTextBox(e.shape, e.w, e.h)
    x = e.x + b.x
    y = e.y + b.y
    w = b.w
    hh = b.h
  } else if (e.kind === 'text') {
    x = e.x
    y = e.y
    w = e.w ?? null
  } else if (e.kind === 'frame') {
    x = e.x + 16
    y = e.y + 9
    w = Math.max(60, e.w - 32)
  } else if (e.kind === 'arrow') {
    if (!it.route) return
    ;[x, y] = it.route.mid
    center = true
  }
  const [sx, sy] = sp([x, y])
  n.style.transform = `translate(${r2(sx)}px, ${r2(sy)}px) scale(${z})${center ? ' translate(-50%, -50%)' : ''}`
  n.style.width = w != null ? r2(w) + 'px' : ''
  n.style.height = hh != null ? r2(hh) + 'px' : ''
  n.classList.toggle('is-auto', w == null)
}

function commitEdit() {
  const ed = S.editing
  if (!ed) return
  S.editing = null
  const text = (ed.node.innerText ?? ed.node.textContent ?? '').replace(/ /g, ' ').replace(/\n$/, '').slice(0, LIMITS.text)
  ed.node.remove()
  const it = itemById.get(ed.id)
  if (it) {
    edit((d) => {
      const el = findIn(d, ed.id)
      if (!el) return
      if (el.kind === 'text') {
        if (!text.trim()) {
          d.elements = removeElements(d.elements, [el.id])
          return
        }
        el.text = text
      } else if (el.kind === 'frame') el.title = text.replace(/\n/g, ' ').slice(0, LIMITS.title)
      else if (el.kind === 'arrow') {
        const l = text.replace(/\n/g, ' ').trim().slice(0, LIMITS.label)
        if (l) el.label = l
        else delete el.label
      } else el.text = text
    })
  }
  invalidate('items')
  renderSelTools()
}

function cancelEdit() {
  const ed = S.editing
  if (!ed) return
  S.editing = null
  ed.node.remove()
  invalidate('items')
}

// ---------- 选中工具条（颜色、形状、字号、连线样式、对齐） ----------

function selItems() {
  return [...S.sel].map((id) => itemById.get(id) ?? (S.byId.get(id) && { id, kind: S.byId.get(id).kind, el: S.byId.get(id) })).filter(Boolean)
}

function segBtn(icon, text, pressed, onClick, attrs) {
  const b = iconBtn(icon, text, null, onClick, attrs)
  b.setAttribute('aria-pressed', String(!!pressed))
  return b
}

function renderSelTools() {
  if (!selTools) return
  const list = selItems()
  if (!editable || !list.length || S.editing) {
    selTools.hidden = true
    return
  }
  const kinds = new Set(list.map((i) => i.kind))
  const only = (k) => kinds.size === 1 && kinds.has(k)
  const kids = []
  // 颜色
  const colorable = list.filter((i) => i.kind !== 'image')
  if (colorable.length) {
    const cur = colorable[0].el.color ?? (colorable[0].kind === 'note' ? 'yellow' : null)
    const b = h('button', { type: 'button', class: 'k-icon-btn wb-btn wb-color-btn', 'data-action': 'color' }, h('span', { class: 'wb-swatch' + (cur ? '' : ' is-none') }))
    if (cur) b.firstChild.style.background = pal((only('note') ? 'note-' : 'ink-') + cur)
    else paintDefault(b.firstChild, colorable[0].kind)
    label(b, L.color)
    b.addEventListener('click', () => openColorMenu(b, only('note')))
    kids.push(b)
  }
  if (only('shape')) {
    const cur = list[0].el.shape
    kids.push(h('span', { class: 'wb-sep' }))
    for (const sh of ['rect', 'ellipse', 'diamond'])
      kids.push(segBtn(sh, L[sh], cur === sh, () => setProp((e) => e.kind === 'shape' && (e.shape = sh)), { 'data-shape': sh }))
  }
  if (only('text')) {
    const cur = list[0].el.size ?? 'm'
    kids.push(h('span', { class: 'wb-sep' }))
    for (const [k, name] of [
      ['s', L.sizeS],
      ['m', L.sizeM],
      ['l', L.sizeL],
      ['xl', L.sizeXL],
    ]) {
      const b = h('button', { type: 'button', class: 'k-icon-btn wb-btn wb-size', 'data-size': k, 'aria-pressed': String(cur === k), text: k.toUpperCase() })
      label(b, name)
      b.addEventListener('click', () => setProp((e) => e.kind === 'text' && (e.size = k)))
      kids.push(b)
    }
  }
  if (only('arrow')) {
    const a = list[0].el
    kids.push(h('span', { class: 'wb-sep' }))
    kids.push(
      segBtn('straight', L.straight, (a.route ?? 'straight') === 'straight', () => setProp((e) => e.kind === 'arrow' && delete e.route), { 'data-route': 'straight' }),
      segBtn('elbow', L.elbow, a.route === 'elbow', () => setProp((e) => e.kind === 'arrow' && (e.route = 'elbow')), { 'data-route': 'elbow' }),
      h('span', { class: 'wb-sep' }),
      segBtn(a.line === 'dashed' ? 'dashed' : 'solid', a.line === 'dashed' ? L.dashed : L.solid, false, () => setProp((e) => e.kind === 'arrow' && (e.line === 'dashed' ? delete e.line : (e.line = 'dashed'))), {
        'data-action': 'line',
      }),
    )
    const heads = a.heads ?? 'end'
    const next = { end: 'both', both: 'none', none: 'end' }[heads]
    kids.push(
      segBtn({ end: 'headEnd', both: 'headBoth', none: 'headNone' }[heads], { end: L.headEnd, both: L.headBoth, none: L.headNone }[heads], false, () =>
        setProp((e) => {
          if (e.kind !== 'arrow') return
          if (next === 'end') delete e.heads
          else e.heads = next
        }),
        { 'data-action': 'heads' },
      ),
    )
  }
  const boxes = list.filter((i) => i.kind !== 'arrow')
  if (boxes.length >= 2) {
    kids.push(h('span', { class: 'wb-sep' }))
    const b = iconBtn('alignLeft', L.align, null, null, { 'data-action': 'align' })
    b.addEventListener('click', () => openAlignMenu(b, boxes.length))
    kids.push(b)
  }
  kids.push(h('span', { class: 'wb-sep' }))
  const more = iconBtn('more', L.more, null, null, { 'data-action': 'more' })
  more.addEventListener('click', () => openMenu(more, contextItems()))
  kids.push(more)
  selTools.replaceChildren(...kids)
  selTools.hidden = false
  placeSelTools()
}

function placeSelTools() {
  if (!selTools || selTools.hidden) return
  const d = S.drag
  const busy = d && d.type !== 'press'
  selTools.classList.toggle('is-busy', !!busy)
  const b = contentBounds(S.sel)
  if (!b) {
    selTools.hidden = true
    return
  }
  const r = sr(b)
  const w = selTools.offsetWidth
  const hgt = selTools.offsetHeight
  let x = r.x + r.w / 2 - w / 2
  let y = r.y - hgt - 18
  if (y < 64) y = r.y + r.h + 18
  if (y + hgt > stageRect.height - 64) y = Math.max(64, Math.min(stageRect.height - hgt - 64, r.y - hgt - 18))
  x = G.clamp(x, 8, stageRect.width - w - 8)
  selTools.style.transform = `translate(${r2(x)}px, ${r2(y)}px)`
}

// ---------- 菜单 ----------

let pop = null
function closeMenus() {
  if (pop) {
    pop.remove()
    pop = null
  }
}

function openPop(anchor, content, cls = '') {
  closeMenus()
  pop = h('div', { class: 'k-pop wb-pop ' + cls }, content)
  app.appendChild(pop)
  const pr = pop.getBoundingClientRect()
  let x
  let y
  if (Array.isArray(anchor)) [x, y] = anchor
  else {
    const r = anchor.getBoundingClientRect()
    x = r.left + r.width / 2 - pr.width / 2
    y = r.bottom + 8
    if (y + pr.height > innerHeight - 8) y = r.top - pr.height - 8
  }
  x = G.clamp(x, 8, innerWidth - pr.width - 8)
  y = G.clamp(y, 8, innerHeight - pr.height - 8)
  pop.style.left = x + 'px'
  pop.style.top = y + 'px'
  const first = pop.querySelector('button')
  first?.focus({ preventScroll: true })
  return pop
}

/** items：[{ text, kbd?, icon?, action, danger?, disabled? } | '-'] */
function openMenu(anchor, list) {
  const menu = h('div', { class: 'k-menu', role: 'menu' })
  for (const it of list) {
    if (it === '-') {
      if (menu.lastChild && menu.lastChild.tagName !== 'HR') menu.append(h('hr'))
      continue
    }
    const b = h(
      'button',
      { type: 'button', role: 'menuitem', class: it.danger ? 'is-danger' : '', disabled: it.disabled, 'data-menu': it.id },
      h('span', { text: t(it.text) }),
      it.kbd ? h('span', { class: 'k-kbd', text: it.kbd }) : null,
    )
    b.addEventListener('click', () => {
      closeMenus()
      it.action()
    })
    menu.append(b)
  }
  if (menu.lastChild?.tagName === 'HR') menu.lastChild.remove()
  menu.addEventListener('keydown', menuKeys)
  return openPop(anchor, menu)
}

function menuKeys(e) {
  const btns = [...e.currentTarget.querySelectorAll('button:not(:disabled)')]
  const i = btns.indexOf(document.activeElement)
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const n = btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]
    n?.focus()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    closeMenus()
    stage.focus({ preventScroll: true })
  }
  e.stopPropagation()
}

function contextItems() {
  const has = S.sel.size > 0
  // 只读的人也能复制（贴到自己的白板里）
  const out = [{ id: 'copy', text: L.copy, kbd: MOD + 'C', action: copyToSystem, disabled: !has }]
  if (!editable) out.push('-')
  else {
    out.push(
      { id: 'cut', text: L.cut, kbd: MOD + 'X', action: () => copyToSystem() && deleteSelection(), disabled: !has },
      { id: 'paste', text: L.paste, kbd: MOD + 'V', action: () => S.clip && pasteElements(S.clip, S.pointer), disabled: !S.clip },
      { id: 'duplicate', text: L.duplicate, kbd: MOD + 'D', action: () => duplicateSelection(), disabled: !has },
      '-',
      { id: 'front', text: L.front, kbd: MOD + ']', action: () => reorderSelection('front'), disabled: !has },
      { id: 'back', text: L.back, kbd: MOD + '[', action: () => reorderSelection('back'), disabled: !has },
      { id: 'wrap', text: L.wrapFrame, kbd: ALT + MOD + 'G', action: wrapInFrame, disabled: !has },
      '-',
    )
  }
  out.push(
    { id: 'select-all', text: L.selectAll, kbd: MOD + 'A', action: () => selectOnly(S.board.elements.map((e) => e.id)) },
    { id: 'zoom-sel', text: L.zoomSel, kbd: SHIFT + '2', action: fitSelection, disabled: !has },
    '-',
    { id: 'png-sel', text: L.pngSel, action: () => exportAs('png', true), disabled: !has },
    { id: 'svg-sel', text: L.svgSel, action: () => exportAs('svg', true), disabled: !has },
  )
  if (editable) out.push('-', { id: 'delete', text: L.delete, kbd: '⌫', danger: true, action: deleteSelection, disabled: !has })
  return out
}

function openExportMenu(anchor) {
  const has = S.sel.size > 0
  openMenu(anchor, [
    { id: 'png', text: L.png, action: () => exportAs('png', false) },
    { id: 'svg', text: L.svg, action: () => exportAs('svg', false) },
    ...(has ? ['-', { id: 'png-sel', text: L.pngSel, action: () => exportAs('png', true) }, { id: 'svg-sel', text: L.svgSel, action: () => exportAs('svg', true) }] : []),
  ])
}

function openZoomMenu(anchor) {
  openMenu(anchor, [
    { id: 'zoom-in', text: L.zoomIn, kbd: MOD + '+', action: () => zoomBy(1.25) },
    { id: 'zoom-out', text: L.zoomOut, kbd: MOD + '−', action: () => zoomBy(0.8) },
    '-',
    { id: 'zoom-fit', text: L.zoomFit, kbd: SHIFT + '1', action: () => fitAll(true) },
    { id: 'zoom-sel', text: L.zoomSel, kbd: SHIFT + '2', action: fitSelection, disabled: !S.sel.size },
    { id: 'zoom-100', text: L.zoom100, kbd: MOD + '0', action: () => animateTo(G.zoomAt(S.view, stageRect.width / 2, stageRect.height / 2, 1 / S.view.z)) },
  ])
}

/** “默认颜色”的色块：连线、文字画成默认的墨色，形状、分组框是白底灰边 */
function paintDefault(el, kind) {
  if (kind === 'arrow') el.style.background = pal('arrow')
  else if (kind === 'text') el.style.background = pal('text')
}

function openColorMenu(anchor, forNotes) {
  const grid = h('div', { class: 'wb-colors', role: 'menu' })
  const cur = selItems()[0]?.el.color
  if (!forNotes) {
    const b = h('button', { type: 'button', class: 'wb-color is-none', 'data-color': 'none', 'aria-pressed': String(!cur) })
    paintDefault(b, selItems().find((i) => i.kind !== 'image')?.kind)
    label(b, L.noColor)
    b.addEventListener('click', () => {
      closeMenus()
      setProp((e) => e.kind !== 'note' && e.kind !== 'image' && delete e.color)
    })
    grid.append(b)
  }
  for (const c of COLORS) {
    const b = h('button', { type: 'button', class: 'wb-color', 'data-color': c, 'aria-pressed': String(cur === c) })
    b.style.background = pal((forNotes ? 'note-' : 'ink-') + c)
    label(b, L.colors[c])
    b.addEventListener('click', () => {
      closeMenus()
      setProp((e) => e.kind !== 'image' && (e.color = c))
    })
    grid.append(b)
  }
  grid.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenus()
    e.stopPropagation()
  })
  openPop(anchor, grid, 'wb-pop-colors')
}

function openAlignMenu(anchor, n) {
  const grid = h('div', { class: 'wb-align-grid', role: 'menu' })
  for (const m of ['alignLeft', 'alignHcenter', 'alignRight', 'distH', 'alignTop', 'alignVcenter', 'alignBottom', 'distV']) {
    const mode = { alignLeft: 'left', alignHcenter: 'hcenter', alignRight: 'right', alignTop: 'top', alignVcenter: 'vcenter', alignBottom: 'bottom', distH: 'distH', distV: 'distV' }[m]
    const b = iconBtn(m, L[m], null, () => {
      closeMenus()
      alignSelection(mode)
    }, { 'data-align': mode, disabled: m.startsWith('dist') && n < 3 })
    grid.append(b)
  }
  grid.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenus()
    e.stopPropagation()
  })
  openPop(anchor, grid)
}

function openHelp(anchor) {
  const rows = [
    ['V', L.select],
    ['H / Space', L.hand],
    ['N', L.note],
    ['R · O · D', { zh: '矩形 · 椭圆 · 菱形', en: 'Rectangle · Ellipse · Diamond' }],
    ['T', L.text],
    ['A', L.arrow],
    ['F', L.frame],
    [MOD + 'Z · ' + SHIFT + MOD + 'Z', { zh: '撤销 · 重做', en: 'Undo · Redo' }],
    [MOD + 'C · ' + MOD + 'V · ' + MOD + 'D', { zh: '复制 · 粘贴 · 创建副本', en: 'Copy · Paste · Duplicate' }],
    ['⌫', L.delete],
    ['Enter', { zh: '改选中元素的文字', en: 'Edit the selected text' }],
    ['Tab', { zh: '选下一个元素', en: 'Select the next element' }],
    ['← ↑ → ↓', { zh: '微调位置（' + SHIFT + ' 一次 10）', en: 'Nudge (' + SHIFT + ' for 10)' }],
    [SHIFT + '1 · ' + SHIFT + '2', { zh: '适合全部 · 缩放到选中', en: 'Zoom to fit · to selection' }],
    [MOD + '+ · ' + MOD + '−', { zh: '放大 · 缩小（' + MOD + ' 滚轮、捏合也行）', en: 'Zoom in · out (also ' + MOD + ' scroll, pinch)' }],
    [ALT + ' + ' + t({ zh: '拖动', en: 'drag' }), { zh: '拖出副本', en: 'Drag a copy' }],
    [SHIFT + ' + ' + t({ zh: '拖动', en: 'drag' }), { zh: '锁定方向 · 保持比例', en: 'Lock axis · keep ratio' }],
  ]
  const list = h(
    'div',
    { class: 'wb-help' },
    h('h2', { text: t(L.help) }),
    h('dl', {}, ...rows.flatMap(([k, v]) => [h('dt', { text: t(v) }), h('dd', {}, h('kbd', { text: k }))])),
  )
  list.tabIndex = -1
  list.addEventListener('keydown', (e) => e.key === 'Escape' && closeMenus())
  openPop(anchor, list, 'wb-pop-help')
  list.focus()
}

// ---------- 复制粘贴 ----------

const CLIP_ATTR = 'data-oad-whiteboard'

/** 菜单里的复制：走系统剪贴板（触发 copy 事件），不行就只放进页面里的剪贴板 */
function copyToSystem() {
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {}
  return ok || copySelection(false)
}

function copySelection(cut, e) {
  if (!S.sel.size) return false
  const ids = withFrameContents(S.sel)
  const els = elementsIn(ids).map((el) => {
    if (el.kind !== 'arrow') return el
    // 连到复制范围外的箭头：那一端改成现在的位置
    const c = structuredClone(el)
    for (const k of ['from', 'to']) if (bound(el[k]) && !ids.has(el[k].id)) c[k] = { x: round(endpointOf(el, k)[0]), y: round(endpointOf(el, k)[1]) }
    return c
  })
  S.clip = els
  const plain = els.map(textOf).filter(Boolean).join('\n')
  if (e?.clipboardData) {
    const json = JSON.stringify({ v: 1, elements: els })
    const esc = json.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
    e.clipboardData.setData('text/plain', plain)
    e.clipboardData.setData('text/html', `<meta charset="utf-8"><div ${CLIP_ATTR}="${esc}">${plain.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</div>`)
    e.preventDefault()
  }
  if (cut) deleteSelection()
  return true
}

/** 贴一组元素：中心放在 at（画布坐标），没有时在原来的位置往右下错开一点 */
function pasteElements(els, at) {
  if (!els?.length) return
  const ids = new Set(els.map((e) => e.id))
  // 外框：不是箭头的元素；箭头的自由端也算
  const pts = []
  for (const e of els) {
    if (e.kind === 'arrow') {
      for (const k of ['from', 'to']) if (!bound(e[k])) pts.push([e[k].x, e[k].y])
    } else {
      const lay = e.kind === 'text' ? layoutOf(e, measure) : null
      const r = lay ? textBox(e, lay) : { x: e.x, y: e.y, w: e.w, h: e.h }
      pts.push([r.x, r.y], [r.x + r.w, r.y + r.h])
    }
  }
  const b = G.rectFromPoints(pts) ?? { x: 0, y: 0, w: 0, h: 0 }
  let dx = 24
  let dy = 24
  if (at) {
    dx = at[0] - (b.x + b.w / 2)
    dy = at[1] - (b.y + b.h / 2)
  }
  const list = els.filter((e) => e.kind !== 'arrow' || [e.from, e.to].every((x) => !bound(x) || ids.has(x.id)))
  const copies = duplicate(list, dx, dy, newId, (a, k) => [a[k].x ?? 0, a[k].y ?? 0])
  edit((d) => {
    for (const c of copies) c.kind === 'frame' ? d.elements.unshift(c) : d.elements.push(c)
  })
  selectOnly(copies.filter((c) => c.kind !== 'arrow' || list.length === 1).map((c) => c.id))
}

function pasteText(text, at) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (!lines.length) return
  const [cx, cy] = at ?? centerWorld()
  if (lines.length > 1 && lines.length <= 24 && lines.every((l) => l.length <= 300)) {
    // 一行一张便签，排成网格（像 Miro）
    const cols = Math.min(lines.length, Math.ceil(Math.sqrt(lines.length * 1.5)))
    const rows = Math.ceil(lines.length / cols)
    const x0 = cx - (cols * 220 - 20) / 2
    const y0 = cy - (rows * 220 - 20) / 2
    const els = lines.map((l, i) => newElement('note', newId('note'), [round(x0 + (i % cols) * 220), round(y0 + Math.floor(i / cols) * 220)], { text: l, ...(me?.name ? { author: me.name.slice(0, LIMITS.author) } : {}) }))
    insertElements(els)
    return
  }
  const one = text.slice(0, LIMITS.text)
  if (one.length <= 300) insertElements([newElement('note', newId('note'), [round(cx - 100), round(cy - 100)], { text: one, ...(me?.name ? { author: me.name.slice(0, LIMITS.author) } : {}) })])
  else insertElements([newElement('text', newId('text'), [round(cx - 240), round(cy)], { text: one, w: 480, size: 's' })])
}

// ---------- 图片 ----------

async function addImages(files, at) {
  files = files.filter((f) => /^image\//.test(f.type))
  if (!files.length) return
  if (!caps.assets) return toast(t(L.noUpload), 'error')
  let [x, y] = at ?? centerWorld()
  const made = []
  for (const f of files) {
    try {
      const [nw, nh] = await naturalSize(f)
      const k = Math.min(1, 480 / Math.max(nw, nh))
      const w = Math.max(16, Math.round(nw * k))
      const hh = Math.max(16, Math.round(nh * k))
      const asset = await caps.assets.upload(f, { name: f.name })
      made.push(newElement('image', newId('image'), [round(x - w / 2), round(y - hh / 2)], { w, h: hh, src: asset.path, ...(f.name ? { alt: f.name.slice(0, LIMITS.alt) } : {}) }))
      x += w + 24
    } catch (e) {
      console.warn(e)
      toast(t(L.uploadFailed) + (e?.message ? '：' + e.message : ''), 'error')
    }
  }
  if (made.length) insertElements(made)
}

function naturalSize(file) {
  return new Promise((res) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      res([img.naturalWidth || 320, img.naturalHeight || 240])
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      res([320, 240])
    }
    img.src = url
  })
}

// ---------- 导出 ----------

async function exportAs(fmt, onlySel) {
  try {
    computeItems()
    const ids = onlySel && S.sel.size ? withFrameContents(S.sel) : null
    const list = items.filter((it) => it.rect && (!ids || ids.has(it.id)) && !(it.kind === 'arrow' && !it.route))
    if (!list.length) return toast(t(L.emptyExport))
    const bounds = G.union(list.map((it) => it.rect))
    const data = list.map((it) => ({ el: it.el, info: { rect: it.rect, layout: layout(it.el), route: it.route, href: it.el.kind === 'image' ? it.el.src : null } }))
    const title = S.board.title.trim() || t(L.untitled)
    const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 80) || 'whiteboard'
    const { svg: text, width, height } = await buildSvg(data, bounds, { title })
    if (fmt === 'svg') await download(caps, new Blob([text], { type: 'image/svg+xml' }), name + '.svg', 'image/svg+xml')
    else await download(caps, await svgToPng(text, width, height, 2), name + '.png', 'image/png')
  } catch (e) {
    console.error(e)
    toast(t(L.exportFailed) + (e?.message ? '：' + e.message : ''), 'error')
  }
}

// ---------- 鼠标、触控 ----------

const screenOf = (e) => [e.clientX - stageRect.left, e.clientY - stageRect.top]

function hitAt(p, filter) {
  const list = filter ? items.filter(filter) : items
  return G.hitTest(list, p, 4 / S.view.z, frameHeader())
}

/** 可以连线的元素（不是箭头），优先在上面的 */
function connectTarget(p, exclude) {
  return G.hitTest(
    items.filter((it) => it.kind !== 'arrow' && it.id !== exclude && !S.ghosts.some((g) => g.id === it.id)),
    p,
    6 / S.view.z,
  )
}

const CREATE = { note: 'note', rect: 'shape', ellipse: 'shape', diamond: 'shape', text: 'text', frame: 'frame' }

function bindInput() {
  svg.addEventListener('pointerdown', onDown)
  labelsEl.addEventListener('pointerdown', onDown)
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
  stage.addEventListener('pointerleave', () => {
    S.pointerIn = false
    sendPresence()
    if (S.hover) {
      S.hover = null
      invalidate('ui')
    }
  })
  stage.addEventListener('wheel', onWheel, { passive: false })
  // Safari 的触控板捏合
  let gz = 1
  stage.addEventListener('gesturestart', (e) => {
    e.preventDefault()
    gz = 1
  })
  stage.addEventListener('gesturechange', (e) => {
    e.preventDefault()
    const [x, y] = screenOf(e)
    zoomBy(e.scale / gz, [x, y])
    gz = e.scale
  })
  svg.addEventListener('dblclick', onDblClick)
  labelsEl.addEventListener('dblclick', onDblClick)
  svg.addEventListener('contextmenu', onContext)
  window.addEventListener('keydown', onKey)
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      S.space = false
      stage.classList.remove('is-space')
    }
  })
  window.addEventListener('blur', () => {
    S.space = false
    stage.classList.remove('is-space')
  })
  document.addEventListener('pointerdown', (e) => {
    if (pop && !pop.contains(e.target)) closeMenus()
  })
  document.addEventListener('copy', (e) => {
    if (isTyping(e.target)) return
    copySelection(false, e)
  })
  document.addEventListener('cut', (e) => {
    if (isTyping(e.target) || !editable) return
    copySelection(true, e)
  })
  document.addEventListener('paste', onPaste)
  stage.addEventListener('dragover', (e) => {
    if (!editable || ![...(e.dataTransfer?.items ?? [])].some((i) => i.kind === 'file')) return
    e.preventDefault()
    stage.classList.add('is-drop')
  })
  stage.addEventListener('dragleave', () => stage.classList.remove('is-drop'))
  stage.addEventListener('drop', (e) => {
    stage.classList.remove('is-drop')
    if (!editable) return
    e.preventDefault()
    addImages([...(e.dataTransfer?.files ?? [])], G.toWorld(S.view, screenOf(e)))
  })
}

function isTyping(target) {
  const el = target instanceof Element ? target : document.activeElement
  return !!el?.closest?.('input, textarea, [contenteditable="true"], [contenteditable="plaintext-only"]')
}

function onDown(e) {
  S.touched = true
  closeMenus()
  if (S.editing) {
    if (S.editing.node.contains(e.target)) return
    commitEdit()
  }
  stage.focus({ preventScroll: true })
  const spt = screenOf(e)
  const p = G.toWorld(S.view, spt)
  S.pointer = p
  if (e.pointerType === 'touch') {
    S.pointers.set(e.pointerId, spt)
    if (S.pointers.size === 2) {
      const [a, b] = [...S.pointers.values()]
      S.drag = { type: 'pinch', d0: Math.hypot(a[0] - b[0], a[1] - b[1]), m0: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], v0: { ...S.view } }
      S.overrides.clear()
      S.ghosts = []
      invalidate('items')
      return
    }
  }
  if (e.button === 2) return
  try {
    svg.setPointerCapture(e.pointerId)
  } catch {
    /* 有的元素不支持，忽略 */
  }
  const handle = e.target.closest?.('[data-handle]')
  const labelEl = e.target.closest?.('[data-frame-label]')
  const pan = () => (S.drag = { type: 'pan', s0: spt, v0: { ...S.view } })
  if (e.button === 1 || S.space || S.tool === 'hand') return pan()

  if (handle && editable) {
    const kind = handle.dataset.handle
    if (kind === 'resize') return beginResize(handle.dataset.dir, p)
    if (kind === 'connect') {
      const id = [...S.sel][0]
      S.drag = { type: 'arrow', from: { id }, start: p, s0: spt, id: newId('arrow'), side: handle.dataset.side, origin: id }
      return
    }
    if (kind === 'end') {
      const id = [...S.sel][0]
      S.drag = { type: 'end', id, which: handle.dataset.end, s0: spt }
      return
    }
  }

  if (editable && CREATE[S.tool]) {
    S.drag = { type: 'create', tool: S.tool, start: p, s0: spt, id: newId(CREATE[S.tool]) }
    return
  }
  if (editable && S.tool === 'arrow') {
    const from = connectTarget(p)
    S.drag = { type: 'arrow', from: from ? { id: from } : { x: round(p[0]), y: round(p[1]) }, start: p, s0: spt, id: newId('arrow') }
    return
  }

  const id = labelEl?.dataset.id ?? hitAt(p)
  if (id) {
    const was = S.sel.has(id)
    if (e.shiftKey) {
      if (was) S.sel.delete(id)
      else S.sel.add(id)
    } else if (!was) S.sel = new Set([id])
    selectionChanged()
    S.drag = { type: 'press', id, start: p, s0: spt, was, shift: e.shiftKey }
    return
  }
  if (e.pointerType === 'touch') return pan()
  if (!e.shiftKey && S.sel.size) {
    S.sel.clear()
    selectionChanged()
  }
  S.drag = { type: 'marquee', start: p, s0: spt, base: new Set(S.sel), rect: null }
}

function onMove(e) {
  const spt = screenOf(e)
  const p = G.toWorld(S.view, spt)
  S.pointer = p
  S.pointerIn = true
  if (S.pointers.has(e.pointerId)) S.pointers.set(e.pointerId, spt)
  sendPresence()
  const d = S.drag
  if (!d) return hoverAt(p, e)
  const far = (k = 3) => Math.hypot(spt[0] - d.s0[0], spt[1] - d.s0[1]) > k
  switch (d.type) {
    case 'pan':
      setView({ tx: d.v0.tx + spt[0] - d.s0[0], ty: d.v0.ty + spt[1] - d.s0[1], z: d.v0.z })
      return
    case 'pinch': {
      if (S.pointers.size < 2) return
      const [a, b] = [...S.pointers.values()]
      const dist = Math.hypot(a[0] - b[0], a[1] - b[1])
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      const v = G.zoomAt(d.v0, d.m0[0], d.m0[1], dist / Math.max(1, d.d0))
      setView({ tx: v.tx + m[0] - d.m0[0], ty: v.ty + m[1] - d.m0[1], z: v.z })
      return
    }
    case 'press':
      if (!editable || !far()) return
      beginMove(d, e.altKey)
    // 接着按 move 处理
    // falls through
    case 'move':
      return updateMove(p, e)
    case 'resize':
      return updateResize(p, e)
    case 'marquee': {
      if (!far()) return
      d.rect = G.rectFromPoints([d.start, p])
      const hits = G.marqueeSelect(items, d.rect)
      S.sel = new Set([...d.base, ...hits])
      invalidate('ui')
      sendPresence()
      return
    }
    case 'create': {
      if (!far(4)) return
      let r = G.rectFromPoints([d.start, p])
      if (e.shiftKey) {
        const m = Math.max(r.w, r.h)
        r = { x: p[0] < d.start[0] ? d.start[0] - m : d.start[0], y: p[1] < d.start[1] ? d.start[1] - m : d.start[1], w: m, h: m }
      }
      const kind = CREATE[d.tool]
      if (kind === 'text' || kind === 'note') return
      const extra = { w: Math.max(8, round(r.w)), h: Math.max(8, round(r.h)) }
      if (kind === 'shape') extra.shape = d.tool
      if (kind === 'frame') extra.title = t(L.frameTitle)
      S.ghosts = [newElement(kind, d.id, [round(r.x), round(r.y)], extra)]
      d.made = true
      invalidate('items')
      return
    }
    case 'arrow': {
      if (!far(4)) return
      const target = connectTarget(p, d.from.id)
      d.target = target
      const to = target ? { id: target } : { x: round(p[0]), y: round(p[1]) }
      S.ghosts = [{ id: d.id, kind: 'arrow', from: d.from, to }]
      d.made = true
      invalidate('items')
      return
    }
    case 'end': {
      if (!far()) return
      const arrow = S.byId.get(d.id)
      if (!arrow) return
      const target = connectTarget(p)
      d.target = target
      d.value = target ? { id: target } : { x: round(p[0]), y: round(p[1]) }
      S.overrides.set(d.id, { [d.which]: d.value })
      d.made = true
      invalidate('items')
    }
  }
}

function hoverAt(p, e) {
  if (S.tool !== 'select' || e.buttons) return
  const t2 = e.target
  // 指针在手柄上，或在浮层（工具条、菜单）上：不高亮画布上的元素
  const onCanvas = t2 === svg || svg.contains(t2) || labelsEl.contains(t2)
  if (!onCanvas || t2?.closest?.('[data-handle]')) {
    if (S.hover) {
      S.hover = null
      invalidate('ui')
    }
    return
  }
  const id = hitAt(p)
  if (id !== S.hover) {
    S.hover = id
    invalidate('ui')
  }
}

function beginMove(d, alt) {
  let sel = [...S.sel]
  const all = [...S.board.elements]
  if (alt) {
    // ⌥ 拖：拖的是副本，原来的不动
    const ids = withFrameContents(S.sel)
    const src = elementsIn(ids)
    const copies = duplicate(src, 0, 0, newId, endpointOf)
    const map = new Map(src.map((e, i) => [e.id, copies[i].id]))
    S.ghosts = copies
    sel = sel.map((id) => map.get(id)).filter(Boolean)
    S.sel = new Set(sel)
    computeItems()
    all.push(...copies)
  }
  const set = moveSet(alt ? S.ghosts : all, items, sel)
  const rects = new Map()
  for (const id of set.ids) {
    const it = itemById.get(id)
    if (it?.rect) rects.set(id, { ...it.rect })
  }
  const ends = new Map()
  for (const [id, w] of set.ends) {
    const el = (alt ? S.ghosts.find((g) => g.id === id) : null) ?? S.byId.get(id)
    if (el) ends.set(id, { from: w.from ? { ...el.from } : null, to: w.to ? { ...el.to } : null })
  }
  const vr = viewRectNow()
  const others = []
  for (const it of items) {
    if (it.kind === 'arrow' || set.ids.has(it.id) || !it.rect || !G.intersects(vr, it.rect)) continue
    others.push(it.rect)
    if (others.length > 400) break
  }
  const box = G.union(sel.map((id) => rects.get(id)).filter(Boolean))
  S.force = new Set([...set.ids, ...set.ends.keys()])
  for (const id of set.ids) for (const a of arrowsOf.get(id) ?? []) S.force.add(a)
  Object.assign(d, { type: 'move', set, rects, ends, others, box, alt, dx: 0, dy: 0 })
  S.hover = null
}

function updateMove(p, e) {
  const d = S.drag
  let dx = p[0] - d.start[0]
  let dy = p[1] - d.start[1]
  if (e.shiftKey) {
    if (Math.abs(dx) > Math.abs(dy)) dy = 0
    else dx = 0
  }
  d.guides = null
  if (d.box && !(e.metaKey || e.ctrlKey)) {
    const m = { x: d.box.x + dx, y: d.box.y + dy, w: d.box.w, h: d.box.h }
    const snap = G.snapMove(m, d.others, 5 / S.view.z)
    dx += e.shiftKey && dx === 0 ? 0 : snap.dx
    dy += e.shiftKey && dy === 0 ? 0 : snap.dy
    d.guides = snap.guides.length ? snap.guides : null
  }
  d.dx = dx
  d.dy = dy
  for (const [id, r] of d.rects) S.overrides.set(id, { x: round(r.x + dx), y: round(r.y + dy) })
  for (const [id, en] of d.ends) {
    const o = {}
    if (en.from) o.from = { x: round(en.from.x + dx), y: round(en.from.y + dy) }
    if (en.to) o.to = { x: round(en.to.x + dx), y: round(en.to.y + dy) }
    S.overrides.set(id, o)
  }
  invalidate('items')
  if (!d.alt) sendPreview(d.rects, dx, dy)
}

const MIN_SIZE = { note: 40, shape: 16, frame: 80, image: 16, text: 24 }

function beginResize(dir, p) {
  const targets = [...S.sel].map((id) => itemById.get(id)).filter((it) => it?.rect && it.kind !== 'arrow')
  if (!targets.length) return
  const box = G.union(targets.map((t2) => t2.rect))
  S.drag = { type: 'resize', dir, start: p, s0: G.toScreen(S.view, p), box, targets: targets.map((t2) => ({ id: t2.id, kind: t2.kind, rect: { ...t2.rect } })) }
  S.force = new Set(targets.map((t2) => t2.id))
  S.hover = null
}

function updateResize(p, e) {
  const d = S.drag
  const dx = p[0] - d.start[0]
  const dy = p[1] - d.start[1]
  const single = d.targets.length === 1 ? d.targets[0] : null
  const keep = e.shiftKey || (single?.kind === 'image' && !e.altKey)
  const min = single ? MIN_SIZE[single.kind] ?? 8 : 8
  const nb = G.resizeRect(d.box, d.dir, dx, dy, { keepRatio: keep, min })
  const rects = new Map()
  for (const tg of d.targets) {
    const r = single ? nb : G.scaleRect(tg.rect, d.box, nb)
    const mn = MIN_SIZE[tg.kind] ?? 8
    const o = tg.kind === 'text' ? { x: round(r.x), y: round(r.y), w: round(Math.max(mn, r.w)) } : { x: round(r.x), y: round(r.y), w: round(Math.max(mn, r.w)), h: round(Math.max(mn, r.h)) }
    S.overrides.set(tg.id, o)
    rects.set(tg.id, { x: o.x, y: o.y, w: o.w, h: o.h ?? tg.rect.h })
  }
  d.moved = true
  invalidate('items')
  sendPreview(rects, 0, 0)
}

function onUp(e) {
  S.pointers.delete(e.pointerId)
  const d = S.drag
  if (!d) return
  if (d.type === 'pinch') {
    if (S.pointers.size < 2) S.drag = null
    return
  }
  S.drag = null
  const p = G.toWorld(S.view, screenOf(e))
  switch (d.type) {
    case 'press':
      // 点了已经选中的（没拖）：只留它
      if (d.was && !d.shift && S.sel.size > 1) selectOnly([d.id])
      break
    case 'move': {
      const { set, dx, dy } = d
      S.overrides.clear()
      S.force.clear()
      if (d.alt) {
        const copies = S.ghosts
        S.ghosts = []
        applyMove(copies, set, dx, dy)
        edit((dd) => {
          for (const c of copies) c.kind === 'frame' ? dd.elements.unshift(c) : dd.elements.push(c)
        })
      } else if (dx || dy) edit((dd) => applyMove(dd.elements, set, dx, dy))
      broadcastEnd()
      saveNow()
      break
    }
    case 'resize': {
      const ov = new Map(d.targets.map((tg) => [tg.id, S.overrides.get(tg.id)]))
      S.overrides.clear()
      S.force.clear()
      if (d.moved)
        edit((dd) => {
          for (const el of dd.elements) {
            const o = el && ov.get(el.id)
            if (o) Object.assign(el, o)
          }
        })
      broadcastEnd()
      saveNow()
      break
    }
    case 'marquee':
      if (!d.rect && !d.base.size) S.sel.clear()
      selectionChanged()
      break
    case 'create': {
      const kind = CREATE[d.tool]
      let el
      if (d.made && S.ghosts[0]) {
        el = S.ghosts[0]
        const mn = MIN_SIZE[kind] ?? 8
        el.w = Math.max(mn, el.w)
        el.h = Math.max(mn, el.h)
      } else {
        const extra = {}
        if (kind === 'shape') extra.shape = d.tool
        if (kind === 'frame') extra.title = t(L.frameTitle)
        if (kind === 'note' && me?.name) extra.author = me.name.slice(0, LIMITS.author)
        el = newElement(kind, d.id, [0, 0], extra)
        if (kind === 'text') {
          el.x = round(d.start[0])
          el.y = round(d.start[1] - TEXT_SIZES.m * LINE_HEIGHT * 0.5)
        } else {
          el.x = round(d.start[0] - el.w / 2)
          el.y = round(d.start[1] - el.h / 2)
        }
      }
      S.ghosts = []
      if (kind === 'text') {
        // 文字先放进去再编辑；什么都没写就在提交时删掉
        insertElements([el])
        computeItems()
        startEdit(el.id, true)
      } else {
        insertElements([el])
        if (kind === 'note' || kind === 'shape') {
          computeItems()
          startEdit(el.id, true)
        }
      }
      setTool('select')
      break
    }
    case 'arrow': {
      const ghost = S.ghosts[0]
      S.ghosts = []
      if (!d.made || !ghost) {
        // 点了边上的点：在那边放一个一样的元素，连上
        if (d.side && d.origin) addConnected(d.origin, d.side)
        invalidate('items')
        break
      }
      const a = ghost.from
      const b = ghost.to
      const tiny = !bound(a) && !bound(b) && Math.hypot(a.x - b.x, a.y - b.y) < 8
      if (!tiny && !(bound(a) && bound(b) && a.id === b.id)) {
        insertElements([{ ...ghost }])
      }
      setTool('select')
      invalidate('items')
      break
    }
    case 'end': {
      S.overrides.delete(d.id)
      if (d.made && d.value) {
        edit((dd) => {
          const el = findIn(dd, d.id)
          if (el) el[d.which] = d.value
        })
      }
      invalidate('items')
      break
    }
  }
  void p
  invalidate('ui')
  renderSelTools()
}

function onCancel(e) {
  S.pointers.delete(e.pointerId)
  if (!S.drag) return
  S.drag = null
  S.overrides.clear()
  S.force.clear()
  S.ghosts = []
  broadcastEnd()
  invalidate('items')
}

/** 点了选中元素边上的小圆点：在那个方向放一个同样大小、同样颜色的空元素，用箭头连上，接着改它的字 */
function addConnected(id, side) {
  const src = S.byId.get(id)
  const it = itemById.get(id)
  if (!src || !it?.rect) return
  const gap = 96
  const r = it.rect
  const dx = side === 'right' ? r.w + gap : side === 'left' ? -(r.w + gap) : 0
  const dy = side === 'bottom' ? r.h + gap : side === 'top' ? -(r.h + gap) : 0
  const copy = structuredClone(src)
  copy.id = newId(src.kind)
  copy.x = round(src.x + dx)
  copy.y = round(src.y + dy)
  if ('text' in copy) copy.text = ''
  if (src.kind === 'note' && me?.name) copy.author = me.name.slice(0, LIMITS.author)
  const arrow = { id: newId('arrow'), kind: 'arrow', from: { id }, to: { id: copy.id } }
  edit((d) => void d.elements.push(copy, arrow))
  computeItems()
  if (TEXT_KINDS.has(copy.kind)) startEdit(copy.id, true)
  else selectOnly([copy.id])
  reveal(copy.id)
}

function onWheel(e) {
  S.touched = true
  e.preventDefault()
  const spt = screenOf(e)
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stageRect.height : 1
  if (e.ctrlKey || e.metaKey) {
    // 捏合（ctrlKey）或 ⌘ 滚轮：缩放
    const k = e.ctrlKey && !e.metaKey ? 0.012 : 0.0025
    zoomBy(Math.exp(-e.deltaY * unit * k), spt)
    return
  }
  let dx = e.deltaX * unit
  let dy = e.deltaY * unit
  if (e.shiftKey && !dx) [dx, dy] = [dy, 0]
  setView({ tx: S.view.tx - dx, ty: S.view.ty - dy, z: S.view.z })
}

function onDblClick(e) {
  if (!editable) return
  const p = G.toWorld(S.view, screenOf(e))
  const labelEl = e.target.closest?.('[data-frame-label]')
  const id = labelEl?.dataset.id ?? hitAt(p)
  if (id) {
    const it = itemById.get(id)
    if (it && TEXT_KINDS.has(it.kind)) startEdit(id)
    return
  }
  // 空白处：写一段文字
  const el = newElement('text', newId('text'), [round(p[0]), round(p[1] - TEXT_SIZES.m * LINE_HEIGHT * 0.5)])
  insertElements([el])
  computeItems()
  startEdit(el.id, true)
}

function onContext(e) {
  e.preventDefault()
  const p = G.toWorld(S.view, screenOf(e))
  const id = hitAt(p)
  if (id && !S.sel.has(id)) selectOnly([id])
  S.pointer = p
  openMenu([e.clientX, e.clientY], contextItems())
}

async function onPaste(e) {
  if (isTyping(e.target) || !editable) return
  const cd = e.clipboardData
  if (!cd) return
  const at = S.pointerIn ? S.pointer : null
  const files = [...(cd.files ?? [])].filter((f) => /^image\//.test(f.type))
  if (files.length) {
    e.preventDefault()
    return addImages(files, at ?? centerWorld())
  }
  const html = cd.getData('text/html')
  if (html && html.includes(CLIP_ATTR)) {
    try {
      const dom = new DOMParser().parseFromString(html, 'text/html')
      const raw = dom.querySelector(`[${CLIP_ATTR}]`)?.getAttribute(CLIP_ATTR)
      const data = raw && JSON.parse(raw)
      const els = (data?.elements ?? []).filter((x) => x && typeof x === 'object')
      const ok = normalize({ elements: els }).elements
      if (ok.length) {
        e.preventDefault()
        return pasteElements(ok, at)
      }
    } catch {
      /* 不是我们的格式：当文字贴 */
    }
  }
  const text = cd.getData('text/plain')
  if (text) {
    e.preventDefault()
    pasteText(text, at)
  }
}

// ---------- 键盘 ----------

const TOOL_KEYS = { v: 'select', h: 'hand', n: 'note', r: 'rect', o: 'ellipse', d: 'diamond', t: 'text', a: 'arrow', f: 'frame' }

function onKey(e) {
  if (S.editing || isTyping(e.target)) return
  if (e.target.closest?.('.k-pop')) return
  const mod = e.metaKey || e.ctrlKey
  const k = e.key.toLowerCase()
  if (e.code === 'Space' && !mod) {
    if (!S.space) {
      S.space = true
      stage.classList.add('is-space')
    }
    if (e.target === document.body || e.target === stage) e.preventDefault()
    return
  }
  // 缩放（不用 Shift：⌘+ 在很多键盘上要按 ⇧）
  if (mod && (k === '=' || k === '+')) return void (e.preventDefault(), zoomBy(1.25))
  if (mod && (k === '-' || k === '_')) return void (e.preventDefault(), zoomBy(0.8))
  if (mod && k === '0') return void (e.preventDefault(), animateTo(G.zoomAt(S.view, stageRect.width / 2, stageRect.height / 2, 1 / S.view.z)))
  if (e.shiftKey && !mod && (e.code === 'Digit1' || k === '!')) return void (e.preventDefault(), fitAll(true))
  if (e.shiftKey && !mod && (e.code === 'Digit2' || k === '@')) return void (e.preventDefault(), fitSelection())
  if (mod && k === 'a') {
    e.preventDefault()
    return selectOnly(S.board.elements.map((x) => x.id))
  }
  if (e.key === 'Escape') {
    if (S.drag) {
      onCancel({ pointerId: -1 })
      return
    }
    if (S.tool !== 'select') setTool('select')
    else if (S.sel.size) selectOnly([])
    return
  }
  if (e.key === 'Tab' && S.board.elements.length) {
    e.preventDefault()
    const list = items.filter((it) => it.rect)
    const cur = list.findIndex((it) => S.sel.has(it.id))
    const next = list[(cur + (e.shiftKey ? -1 : 1) + list.length) % list.length] ?? list[0]
    if (next) {
      selectOnly([next.id])
      reveal(next.id)
    }
    return
  }
  if (!editable) {
    if (!mod && !e.altKey && (k === 'v' || k === 'h')) setTool(TOOL_KEYS[k])
    return
  }
  if (mod && k === 'z') {
    e.preventDefault()
    return e.shiftKey ? doRedo() : doUndo()
  }
  if (mod && k === 'y') {
    e.preventDefault()
    return doRedo()
  }
  if (mod && k === 'd') {
    e.preventDefault()
    return duplicateSelection()
  }
  if (mod && e.altKey && (k === 'g' || e.code === 'KeyG')) {
    e.preventDefault()
    return wrapInFrame()
  }
  if (mod && (e.key === ']' || e.code === 'BracketRight')) {
    e.preventDefault()
    return reorderSelection('front')
  }
  if (mod && (e.key === '[' || e.code === 'BracketLeft')) {
    e.preventDefault()
    return reorderSelection('back')
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault()
    return deleteSelection()
  }
  if (e.key === 'Enter' && S.sel.size === 1) {
    e.preventDefault()
    return startEdit([...S.sel][0])
  }
  if (e.key.startsWith('Arrow') && S.sel.size) {
    e.preventDefault()
    const step = e.shiftKey ? 10 : 1
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
    const set = moveSet(S.board.elements, items, [...S.sel])
    edit((d) => applyMove(d.elements, set, dx, dy), { group: 'nudge' })
    return
  }
  if (!mod && !e.altKey && TOOL_KEYS[k]) {
    e.preventDefault()
    setTool(TOOL_KEYS[k])
  }
}

// ---------- 多人 ----------

let sendPresence = () => {}
let sendPreview = () => {}
let broadcastEnd = () => {}

function bindRoom() {
  const push = throttle(() => {
    room.setPresence(presenceOf(S.pointerIn ? S.pointer : null, S.sel, me?.name ?? '', myColor))
  }, RATE_MS)
  sendPresence = push
  const pv = throttle((rects, dx, dy) => room.broadcast(previewMessage(rects, [dx, dy])), RATE_MS)
  sendPreview = (rects, dx, dy) => {
    const cur = new Map()
    for (const [id, r] of rects) cur.set(id, { x: r.x + dx, y: r.y + dy, w: r.w, h: r.h })
    pv(cur, dx, dy)
  }
  broadcastEnd = () => {
    pv.flush()
    room.broadcast({ t: 'end' })
  }
  const self = room.self.conn
  room.onPeers((peers) => {
    S.peers = peers
      .filter((p) => p.conn !== self)
      .map((p) => {
        const pr = readPresence(p.data)
        return { conn: p.conn, person: p.person, pr, color: pr.color ?? peerColor(p.person.id) }
      })
    const live = new Set(S.peers.map((p) => p.conn))
    let changed = false
    for (const c of [...S.remote.keys()])
      if (!live.has(c)) {
        S.remote.delete(c)
        changed = true
      }
    renderPeers()
    invalidate(changed ? 'items' : 'ui')
  })
  room.onMessage(({ from, data }) => {
    if (data?.t === 'pv') {
      const m = readPreview(data, (id) => {
        const el = S.byId.get(id)
        if (!el) return null
        const it = itemById.get(id)
        return it?.rect ?? null
      })
      if (m) {
        S.remote.set(from.conn, { els: m, until: 0 })
        invalidate('items')
      }
    } else if (data?.t === 'end') {
      const r = S.remote.get(from.conn)
      // 对方松手了：等他的新版本到了再撤掉预览（最多等 8 秒），免得元素先跳回去再跳过来
      if (r) r.until = Date.now() + 8000
      pruneRemote(false)
    }
  })
  setInterval(() => S.remote.size && pruneRemote(false), 1000)
  push()
}

/** 别人的预览：新版本里已经是那个位置了、或者等太久了，就撤掉 */
function pruneRemote() {
  if (!S.remote.size) return
  const now = Date.now()
  let changed = false
  for (const [conn, r] of [...S.remote]) {
    if (!r.until) continue
    if (now > r.until) {
      S.remote.delete(conn)
      changed = true
      continue
    }
    for (const [id, o] of [...r.els]) {
      const b = S.byId.get(id)
      const same = (a, c) => c === undefined || a === undefined || Math.abs(a - c) < 0.6
      if (!b || (same(b.x, o.x) && same(b.y, o.y) && (b.kind === 'text' || (same(b.w, o.w) && same(b.h, o.h))))) {
        r.els.delete(id)
        changed = true
      }
    }
    if (!r.els.size) S.remote.delete(conn)
  }
  if (changed) invalidate('items')
}

// ---------- 开始 ----------

start().catch((e) => {
  console.error(e)
  statusEl.textContent = 'error ' + (e?.code ?? e?.message ?? e)
  app.removeAttribute('aria-busy')
  fatal(e, app)
})
