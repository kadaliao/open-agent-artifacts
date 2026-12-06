// 编辑器界面的小零件：文案、图标、建 DOM、浮层菜单、版式示意图。
import { t } from './kit.js'

// ---------- 文案 ----------

export const S = {
  newSlide: { zh: '新页', en: 'New slide' },
  newSlideTip: { zh: '在这一页后面加一页', en: 'Add a slide after this one' },
  layout: { zh: '版式', en: 'Layout' },
  theme: { zh: '主题', en: 'Theme' },
  insert: { zh: '插入', en: 'Insert' },
  undo: { zh: '撤销', en: 'Undo' },
  redo: { zh: '重做', en: 'Redo' },
  exportBtn: { zh: '导出', en: 'Export' },
  present: { zh: '演示', en: 'Present' },
  presentTip: { zh: '从这一页开始演示（⌘↩）', en: 'Present from this slide (⌘↩)' },
  presentFromStart: { zh: '从头开始演示', en: 'Present from the start' },
  presentHere: { zh: '从这一页开始演示', en: 'Present from this slide' },
  deckTitle: { zh: '演示文稿标题', en: 'Presentation title' },
  untitled: { zh: '未命名演示', en: 'Untitled presentation' },
  slides: { zh: '幻灯片', en: 'Slides' },
  notes: { zh: '演讲者备注', en: 'Speaker notes' },
  notesPh: { zh: '写下要讲的话，演示时只有你看得到', en: 'What to say on this slide. Only you see it while presenting.' },
  noNotes: { zh: '这一页没有备注', en: 'No notes for this slide' },
  tooMuch: { zh: '这页字太多', en: 'Too much text' },
  readOnly: { zh: '只读', en: 'Read only' },
  tooMuchTip: { zh: '字已经缩到最小还放不下：删掉一些，或者拆成两页', en: 'Text is at its smallest size and still does not fit. Cut some or split the slide.' },
  duplicate: { zh: '复制这一页', en: 'Duplicate' },
  del: { zh: '删除这一页', en: 'Delete slide' },
  moveUp: { zh: '上移', en: 'Move up' },
  moveDown: { zh: '下移', en: 'Move down' },
  changeLayout: { zh: '换版式…', en: 'Change layout…' },
  addAfter: { zh: '在后面加一页', en: 'New slide after' },
  slideMenu: { zh: '这一页的操作', en: 'Slide actions' },
  deleted: { zh: '删掉了一页（⌘Z 撤销）', en: 'Slide deleted (⌘Z to undo)' },
  lastSlide: { zh: '至少要留一页', en: 'A presentation needs at least one slide' },
  palette: { zh: '配色', en: 'Colors' },
  font: { zh: '字体', en: 'Font' },
  accent: { zh: '强调色', en: 'Accent' },
  aspect: { zh: '画面比例', en: 'Slide size' },
  fontSans: { zh: '无衬线', en: 'Sans' },
  fontSerif: { zh: '衬线', en: 'Serif' },
  fontMono: { zh: '等宽', en: 'Mono' },
  accentDefault: { zh: '配色自带', en: 'Theme default' },
  textBox: { zh: '文本框', en: 'Text box' },
  rect: { zh: '矩形', en: 'Rectangle' },
  round: { zh: '圆角矩形', en: 'Rounded rectangle' },
  ellipse: { zh: '椭圆', en: 'Ellipse' },
  line: { zh: '线', en: 'Line' },
  image: { zh: '图片', en: 'Image' },
  pdf: { zh: 'PDF 文档', en: 'PDF document' },
  pptx: { zh: 'PowerPoint（.pptx）', en: 'PowerPoint (.pptx)' },
  pdfHint: { zh: '每页一张，适合发给别人看', en: 'One page per slide, for sharing' },
  pptxHint: { zh: '文字能在 PowerPoint、Keynote 里改', en: 'Text stays editable in PowerPoint and Keynote' },
  exporting: { zh: '正在导出', en: 'Exporting' },
  exported: { zh: '导出好了', en: 'Exported' },
  exportFailed: { zh: '导出没成功：', en: 'Export failed: ' },
  pdfUnsupported: { zh: '这个浏览器画不出 PDF 的页面（Safari 不支持），请导出 PPTX，或换 Chrome / Firefox', en: 'This browser cannot draw the PDF pages (Safari does not support it). Export PPTX instead, or use Chrome or Firefox.' },
  uploading: { zh: '正在上传图片…', en: 'Uploading image…' },
  uploadFailed: { zh: '图片没传上：', en: 'Image upload failed: ' },
  noUpload: { zh: '这里不能上传图片', en: 'Uploading is not available here' },
  replaceImage: { zh: '换一张', en: 'Replace' },
  uploadImage: { zh: '上传图片', en: 'Upload image' },
  removeImage: { zh: '移除图片', en: 'Remove image' },
  fitCover: { zh: '铺满', en: 'Fill' },
  fitContain: { zh: '完整显示', en: 'Fit' },
  alt: { zh: '图片说明（给读屏和导出用）', en: 'Alt text (for screen readers and exports)' },
  addRowAbove: { zh: '上面加一行', en: 'Row above' },
  addRowBelow: { zh: '下面加一行', en: 'Row below' },
  addColLeft: { zh: '左边加一列', en: 'Column left' },
  addColRight: { zh: '右边加一列', en: 'Column right' },
  delRow: { zh: '删这一行', en: 'Delete row' },
  delCol: { zh: '删这一列', en: 'Delete column' },
  smaller: { zh: '字小一点', en: 'Smaller text' },
  bigger: { zh: '字大一点', en: 'Larger text' },
  bold: { zh: '加粗', en: 'Bold' },
  alignL: { zh: '左对齐', en: 'Align left' },
  alignC: { zh: '居中', en: 'Center' },
  alignR: { zh: '右对齐', en: 'Align right' },
  color: { zh: '文字颜色', en: 'Text color' },
  fill: { zh: '填充', en: 'Fill' },
  none: { zh: '无', en: 'None' },
  toFront: { zh: '放到最上面', en: 'Bring to front' },
  toBack: { zh: '放到最下面', en: 'Send to back' },
  delEl: { zh: '删除', en: 'Delete' },
  presenting: { zh: '正在演示', en: 'is presenting' },
  follow: { zh: '跟随', en: 'Follow' },
  following: { zh: '跟随演示中', en: 'Following' },
  stopFollow: { zh: '退出跟随', en: 'Stop following' },
  ended: { zh: '演示结束了', en: 'The presentation has ended' },
  presenter: { zh: '演讲者视图', en: 'Presenter view' },
  presenterTip: { zh: '演讲者视图（S）', en: 'Presenter view (S)' },
  exit: { zh: '退出', en: 'Exit' },
  exitTip: { zh: '退出演示（Esc）', en: 'Exit (Esc)' },
  prev: { zh: '上一页', en: 'Previous' },
  next: { zh: '下一页', en: 'Next' },
  nextUp: { zh: '下一页', en: 'Next' },
  end: { zh: '演示到最后一页了', en: 'End of presentation' },
  reset: { zh: '重新计时', en: 'Reset timer' },
  pause: { zh: '暂停计时', en: 'Pause timer' },
  resume: { zh: '继续计时', en: 'Resume timer' },
  notesBigger: { zh: '备注字大一点', en: 'Larger notes' },
  notesSmaller: { zh: '备注字小一点', en: 'Smaller notes' },
  badFile: { zh: '幻灯片文件有问题', en: 'The slide file has problems' },
  badJson: { zh: '幻灯片文件不是有效的 JSON，打不开。让 agent 按 SKILL.md 修好它，或者恢复到上一个版本。', en: 'The slide file is not valid JSON. Ask the agent to fix it following SKILL.md, or restore an earlier version.' },
  badSchema: { zh: '文件里有 {n} 处不合格式，下面尽量显示出来，先只读。让 agent 修好它，或者恢复到上一个版本。', en: '{n} problems in the file. It is shown as well as possible and read-only until fixed. Ask the agent to fix it, or restore an earlier version.' },
  viewSource: { zh: '查看原文', en: 'View source' },
  hideSource: { zh: '收起原文', en: 'Hide source' },
  close: { zh: '关闭', en: 'Close' },
  oldVersion: { zh: '这是旧版本，只能看', en: 'This is an old version; it is view-only' },
  empty: { zh: '还没有幻灯片', en: 'No slides yet' },
  emptyEdit: { zh: '还没有幻灯片，加第一页吧', en: 'No slides yet. Add the first one.' },
  shortcuts: { zh: '← → 翻页 · S 演讲者视图 · Esc 退出', en: '← → to move · S for presenter view · Esc to exit' },
  slideN: { zh: '第 {n} 页', en: 'Slide {n}' },
  of: { zh: '{n} / {total}', en: '{n} of {total}' },
  ph: {
    title: { zh: '点击添加标题', en: 'Click to add title' },
    subtitle: { zh: '点击添加副标题', en: 'Click to add subtitle' },
    body: { zh: '点击添加正文，用 - 开头写要点', en: 'Click to add text. Start lines with - for bullets' },
    left: { zh: '左栏', en: 'Left column' },
    right: { zh: '右栏', en: 'Right column' },
    caption: { zh: '添加图片说明', en: 'Add a caption' },
    number: { zh: '42%', en: '42%' },
    label: { zh: '这个数字说明什么', en: 'What the number means' },
    quote: { zh: '点击添加引言', en: 'Click to add a quote' },
    by: { zh: '出处', en: 'Source' },
    image: { zh: '点击添加图片', en: 'Click to add an image' },
    cell: { zh: '表头', en: 'Header' },
    text: { zh: '输入文字', en: 'Type something' },
  },
}

/** t() 加上 {n} 这种占位 */
export function tf(text, vars = {}) {
  return t(text).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''))
}

// ---------- 图标（16px，描边） ----------

const P = {
  plus: '<path d="M8 3.5v9M3.5 8h9"/>',
  layout: '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M2.5 6.5h11M7 6.5V13"/>',
  palette: '<path d="M8 2.5a5.5 5.5 0 1 0 0 11c.8 0 1.2-.5 1.2-1.1 0-.7-.6-1-.6-1.6 0-.6.5-1 1.1-1h1.4c1.6 0 2.4-1 2.4-2.4C13.5 4.6 11 2.5 8 2.5z"/><circle cx="5.3" cy="7" r=".7" fill="currentColor" stroke="none"/><circle cx="7.4" cy="4.9" r=".7" fill="currentColor" stroke="none"/><circle cx="10.3" cy="5.4" r=".7" fill="currentColor" stroke="none"/>',
  insert: '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M8 5.5v5M5.5 8h5"/>',
  undo: '<path d="M5.5 4 2.75 6.75 5.5 9.5"/><path d="M3 6.75h6.25a3.5 3.5 0 0 1 0 7H7"/>',
  redo: '<path d="M10.5 4l2.75 2.75L10.5 9.5"/><path d="M13 6.75H6.75a3.5 3.5 0 0 0 0 7H9"/>',
  play: '<path d="M5 3.4v9.2a.5.5 0 0 0 .76.43l7.3-4.6a.5.5 0 0 0 0-.86l-7.3-4.6A.5.5 0 0 0 5 3.4z" fill="currentColor" stroke="none"/>',
  download: '<path d="M8 2.5v7.5M4.75 7 8 10.25 11.25 7M3 13h10"/>',
  more: '<circle cx="3.5" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.1" fill="currentColor" stroke="none"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"/>',
  trash: '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.1a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.1"/>',
  up: '<path d="M8 13V3M4 7l4-4 4 4"/>',
  down: '<path d="M8 3v10M4 9l4 4 4-4"/>',
  image: '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><circle cx="6" cy="6.5" r="1.2"/><path d="m2.75 11.5 3.25-3 2.5 2.25L10.5 9l2.75 2.5"/>',
  text: '<path d="M3.5 4V3h9v1M8 3v10M6 13h4"/>',
  rect: '<rect x="2.5" y="4" width="11" height="8" rx=".5"/>',
  round: '<rect x="2.5" y="4" width="11" height="8" rx="3"/>',
  ellipse: '<ellipse cx="8" cy="8" rx="5.5" ry="4"/>',
  line: '<path d="M3 13 13 3"/>',
  left: '<path d="M10 3.5 5.5 8l4.5 4.5"/>',
  right: '<path d="M6 3.5 10.5 8 6 12.5"/>',
  x: '<path d="M4 4l8 8M12 4l-8 8"/>',
  presenter: '<rect x="1.5" y="3" width="8.5" height="7" rx="1"/><rect x="11.5" y="3" width="3" height="3" rx=".6"/><path d="M11.5 8.5h3M11.5 10.5h3M1.5 13h8.5"/>',
  chevron: '<path d="m4.5 6.5 3.5 3.5 3.5-3.5"/>',
  alignL: '<path d="M2.5 4h11M2.5 7h7M2.5 10h11M2.5 13h7"/>',
  alignC: '<path d="M2.5 4h11M4.5 7h7M2.5 10h11M4.5 13h7"/>',
  alignR: '<path d="M2.5 4h11M6.5 7h7M2.5 10h11M6.5 13h7"/>',
  front: '<rect x="5" y="5" width="8.5" height="8.5" rx="1" fill="currentColor" fill-opacity=".25"/><path d="M2.5 10.5v-7a1 1 0 0 1 1-1h7"/>',
  back: '<rect x="2.5" y="2.5" width="8.5" height="8.5" rx="1"/><path d="M13.5 5.5v7a1 1 0 0 1-1 1h-7"/>',
  minus: '<path d="M3.5 8h9"/>',
  reset: '<path d="M3 8a5 5 0 1 0 1.5-3.6M3 2.5v2.5h2.5"/>',
  pause: '<path d="M6 4v8M10 4v8"/>',
  follow: '<circle cx="8" cy="8" r="2.5" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="5.5"/>',
  warn: '<path d="M8 2.5 14 13H2L8 2.5z"/><path d="M8 6.5v3M8 11.2v.1"/>',
  source: '<path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5"/>',
}

export function icon(name) {
  return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] ?? ''}</svg>`
}

// ---------- DOM ----------

/** h('button.k-btn', { onclick, title }, [kids]) */
export function h(spec, attrs = {}, kids = []) {
  const [tag, ...cls] = spec.split('.')
  const el = document.createElement(tag || 'div')
  if (cls.length) el.className = cls.join(' ')
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'html') el.innerHTML = v
    else if (k === 'text') el.textContent = v
    else if (k === 'style' && typeof v === 'object') {
      // 自定义属性（--x）只能用 setProperty
      for (const [sk, sv] of Object.entries(v)) if (sv != null) sk.startsWith('--') ? el.style.setProperty(sk, sv) : (el.style[sk] = sv)
    }
    else if (k === 'dataset') Object.assign(el.dataset, v)
    else el.setAttribute(k, v === true ? '' : v)
  }
  for (const k of [].concat(kids)) if (k != null && k !== false) el.append(k)
  return el
}

/** 带图标和文字的按钮 */
export function btn(cls, iconName, label, attrs = {}) {
  const b = h(`button.${cls}`, { type: 'button', ...attrs })
  if (iconName || label) b.innerHTML = (iconName ? icon(iconName) : '') + (label ? `<span class="lbl"></span>` : '')
  if (label) b.querySelector('.lbl').textContent = label
  return b
}

// ---------- 浮层 ----------

let openPop = null

export function closePop() {
  if (!openPop) return
  const p = openPop
  openPop = null
  p.el.remove()
  document.removeEventListener('pointerdown', p.outside, true)
  document.removeEventListener('keydown', p.key, true)
  p.anchor?.setAttribute('aria-expanded', 'false')
  p.onClose?.()
  if (p.restore && document.activeElement === document.body) p.anchor?.focus()
}

export const popOpen = () => !!openPop

/**
 * 在 anchor 下面（或给定位置）打开浮层，点外面、按 Esc 关掉。返回浮层元素。
 * @param {HTMLElement | { x: number, y: number }} anchor
 * @param {HTMLElement} content
 */
export function pop(anchor, content, { align = 'left', className = '', onClose, focus = true } = {}) {
  const same = openPop && openPop.anchor === anchor && anchor instanceof HTMLElement
  closePop()
  if (same) return null
  const el = h(`div.k-pop.ed-pop${className ? '.' + className : ''}`, { role: 'dialog' }, content)
  document.body.appendChild(el)
  const isEl = anchor instanceof HTMLElement
  const r = isEl ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y }
  const pw = el.offsetWidth
  const ph = el.offsetHeight
  let x = align === 'right' ? r.right - pw : r.left
  let y = r.bottom + 6
  x = Math.max(8, Math.min(x, innerWidth - pw - 8))
  if (y + ph > innerHeight - 8) y = Math.max(8, r.top - ph - 6)
  el.style.left = `${x}px`
  el.style.top = `${y}px`
  const outside = (e) => {
    if (!el.contains(e.target) && !(isEl && anchor.contains(e.target))) closePop()
  }
  const key = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      e.preventDefault()
      closePop()
      if (isEl) anchor.focus()
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && el.querySelector('.k-menu')) {
      const items = [...el.querySelectorAll('.k-menu > button:not(:disabled)')]
      if (!items.length) return
      e.preventDefault()
      const i = items.indexOf(document.activeElement)
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus()
    }
  }
  setTimeout(() => document.addEventListener('pointerdown', outside, true))
  document.addEventListener('keydown', key, true)
  if (isEl) anchor.setAttribute('aria-expanded', 'true')
  openPop = { el, anchor: isEl ? anchor : null, outside, key, onClose, restore: true }
  if (focus) (el.querySelector('[data-autofocus]') ?? el.querySelector('button, input, [tabindex]'))?.focus({ preventScroll: true })
  return el
}

/** 菜单：[{ icon, label, kbd, onClick, danger, disabled } | 'sep'] */
export function menu(items) {
  const m = h('div.k-menu', { role: 'menu' })
  for (const it of items) {
    if (it === 'sep') {
      m.append(h('hr'))
      continue
    }
    const b = btn(it.danger ? 'ed-mi.is-danger' : 'ed-mi', it.icon, it.label, { role: 'menuitem', disabled: it.disabled, 'data-action': it.action })
    if (it.hint) b.append(h('span.ed-mi-hint', { text: it.hint }))
    if (it.kbd) b.append(h('span.k-kbd', { text: it.kbd }))
    b.addEventListener('click', () => {
      closePop()
      it.onClick?.()
    })
    m.append(b)
  }
  return m
}

// ---------- 版式示意图（64×36） ----------

const L = (x, y, w, hh = 2.4, o = 1) => `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="1.2" fill="currentColor" opacity="${o}"/>`
const SCHEMA = {
  title: L(8, 13, 34, 4) + L(8, 21, 22, 2.4, 0.45) + `<rect x="8" y="8" width="7" height="1.6" rx=".8" fill="var(--accent)"/>`,
  section: `<rect x="0" y="0" width="64" height="36" fill="currentColor" opacity=".1"/>` + L(8, 15, 30, 4) + L(8, 22.5, 18, 2.2, 0.45),
  bullets: L(7, 6, 30, 3.2) + [13, 18.5, 24].map((y) => `<circle cx="9" cy="${y + 1}" r="1" fill="var(--accent)"/>` + L(12, y, 32, 2, 0.45)).join(''),
  'two-column': L(7, 6, 26, 3.2) + [14, 19, 24].map((y) => L(7, y, 22, 2, 0.45) + L(35, y, 22, 2, 0.45)).join(''),
  image: L(7, 5, 22, 3) + `<rect x="7" y="11" width="50" height="17" rx="1.5" fill="currentColor" opacity=".22"/>` + L(22, 30.5, 20, 1.8, 0.4),
  'image-left': `<rect x="0" y="0" width="31" height="36" fill="currentColor" opacity=".22"/>` + L(37, 11, 20, 3) + L(37, 17, 20, 2, 0.45) + L(37, 21.5, 16, 2, 0.45),
  'image-right': `<rect x="33" y="0" width="31" height="36" fill="currentColor" opacity=".22"/>` + L(7, 11, 20, 3) + L(7, 17, 20, 2, 0.45) + L(7, 21.5, 16, 2, 0.45),
  'big-number': `<rect x="7" y="9" width="26" height="11" rx="1.5" fill="var(--accent)"/>` + L(7, 23.5, 30, 2.6) + L(7, 28, 20, 1.8, 0.45),
  quote: `<text x="6" y="17" font-size="15" font-family="Georgia,serif" font-weight="700" fill="var(--accent)">“</text>` + L(15, 12, 38, 2.6) + L(15, 17, 32, 2.6) + L(15, 24, 14, 1.8, 0.45),
  table: L(7, 5, 22, 3) + [11.5, 17, 22, 27].map((y, i) => L(7, y, 50, i ? 0.7 : 1, i ? 0.35 : 1) + (i ? '' : '')).join('') + [13.5, 18.5, 23.5].map((y) => L(7, y, 12, 1.6, 0.5) + L(27, y, 12, 1.6, 0.5) + L(45, y, 12, 1.6, 0.5)).join(''),
  blank: '',
}
export function layoutIcon(layout) {
  return `<svg class="ed-schema" viewBox="0 0 64 36" aria-hidden="true">${SCHEMA[layout] ?? ''}</svg>`
}

/** 头像的颜色：按 id 取 */
const PEER_COLORS = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#6e56cf', '#d6409f']
export function peerColor(id) {
  let x = 0
  for (const ch of String(id)) x = (x * 31 + ch.charCodeAt(0)) >>> 0
  return PEER_COLORS[x % PEER_COLORS.length]
}
export const initials = (name) => (String(name || '?').trim().match(/^[A-Za-z]/) ? String(name).trim().slice(0, 1).toUpperCase() : String(name || '?').trim().slice(-1)) || '?'
