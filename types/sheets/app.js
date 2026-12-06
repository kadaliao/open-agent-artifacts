// 表格类型的页面：工具栏、编辑栏、网格（grid.js）、工作表标签；编辑、键盘、复制粘贴、填充柄、插删行列、排序、
// 样式、冻结、合并；多人（liveDoc 按格子合并，room 显示别人的选区，别人改的格子闪一下）；导出 CSV / XLSX。
// 公式在 formula.js / engine.js，数字格式在 format.js，工作簿的改动在 workbook.js。docs/m4-contract.md §6。

import { boot, download, fatal, getLang, liveDoc, merge3, onLang, statusBadge, t, toast } from './kit.js'
import { addr, colName, FUNCTION_NAMES, isoOf, lex, MAX_COLS, MAX_ROWS, normalizeFormula, numStr, parseAddr, parseRange, quoteSheet, rangeStr, refsOf } from './formula.js'
import { Engine } from './engine.js'
import { autoText, defaultAlign, display, editText, localeOf, parseFmt, parseInput, themeColor } from './format.js'
import {
  BadFile,
  addSheet,
  cellAt,
  cellsIn,
  clearRange,
  copyBlock,
  DEFAULT_HEIGHT,
  DEFAULT_WIDTH,
  deleteSheet,
  duplicateSheet,
  expandToMerges,
  fillRange,
  LIMITS,
  mergeAt,
  mergeRange,
  mergesOf,
  moveSheet,
  normalize,
  parseHTML,
  parseTSV,
  pasteBlock,
  renameSheet,
  serialize,
  setCell,
  setStyle,
  shiftAxis,
  sheetById,
  sortRange,
  toCSV,
  toHTML,
  toTSV,
  unmergeRange,
  usedBounds,
  validSheetName,
} from './workbook.js'
import { Grid, textWidth } from './grid.js'
import { callAt, SIGS } from './fnhelp.js'
import { writeXlsx } from './xlsx.js'

const INDEX = 'content/workbook.json'
const CLIP_MIME = 'application/x-oaa-sheets'
const $ = (sel, el = document) => el.querySelector(sel)
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'text') el.textContent = v
    else if (k === 'html') el.innerHTML = v
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'dataset') Object.assign(el.dataset, v)
    else el.setAttribute(k, v === true ? '' : v)
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid)
  return el
}
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
const MOD = isMac ? '⌘' : 'Ctrl+'
const SHIFT = isMac ? '⇧' : 'Shift+'

// ---------- 文案 ----------

const S = {
  undo: { zh: '撤销', en: 'Undo' },
  redo: { zh: '重做', en: 'Redo' },
  format: { zh: '数字格式', en: 'Number format' },
  fmtGeneral: { zh: '常规', en: 'Automatic' },
  fmtNumber: { zh: '数字', en: 'Number' },
  fmtPercent: { zh: '百分比', en: 'Percent' },
  fmtCurrency: { zh: '货币', en: 'Currency' },
  fmtDate: { zh: '日期', en: 'Date' },
  fmtDateLong: { zh: '长日期', en: 'Long date' },
  fmtDateIso: { zh: 'ISO 日期', en: 'ISO date' },
  fmtText: { zh: '纯文本', en: 'Plain text' },
  decLess: { zh: '减少小数位', en: 'Fewer decimal places' },
  decMore: { zh: '增加小数位', en: 'More decimal places' },
  bold: { zh: '加粗', en: 'Bold' },
  italic: { zh: '斜体', en: 'Italic' },
  textColor: { zh: '文字颜色', en: 'Text color' },
  fillColor: { zh: '填充颜色', en: 'Fill color' },
  noColor: { zh: '无', en: 'None' },
  alignLeft: { zh: '左对齐', en: 'Align left' },
  alignCenter: { zh: '居中', en: 'Align center' },
  alignRight: { zh: '右对齐', en: 'Align right' },
  wrap: { zh: '自动换行', en: 'Wrap text' },
  merge: { zh: '合并单元格', en: 'Merge cells' },
  unmerge: { zh: '取消合并', en: 'Unmerge' },
  freeze: { zh: '冻结', en: 'Freeze' },
  noRows: { zh: '不冻结行', en: 'No rows' },
  nRows: { zh: (n) => `${n} 行`, en: (n) => `${n} row${n > 1 ? 's' : ''}` },
  upToRow: { zh: (n) => `冻结到第 ${n} 行`, en: (n) => `Up to row ${n}` },
  noCols: { zh: '不冻结列', en: 'No columns' },
  nCols: { zh: (n) => `${n} 列`, en: (n) => `${n} column${n > 1 ? 's' : ''}` },
  upToCol: { zh: (x) => `冻结到 ${x} 列`, en: (x) => `Up to column ${x}` },
  rowsCols: { zh: '行和列', en: 'Rows & columns' },
  insAbove: { zh: (n) => `在上方插入 ${n} 行`, en: (n) => `Insert ${n} row${n > 1 ? 's' : ''} above` },
  insBelow: { zh: (n) => `在下方插入 ${n} 行`, en: (n) => `Insert ${n} row${n > 1 ? 's' : ''} below` },
  insLeft: { zh: (n) => `在左侧插入 ${n} 列`, en: (n) => `Insert ${n} column${n > 1 ? 's' : ''} left` },
  insRight: { zh: (n) => `在右侧插入 ${n} 列`, en: (n) => `Insert ${n} column${n > 1 ? 's' : ''} right` },
  delRows: { zh: (a) => `删除第 ${a} 行`, en: (a) => `Delete row${a.includes('–') ? 's' : ''} ${a}` },
  delCols: { zh: (a) => `删除 ${a} 列`, en: (a) => `Delete column${a.includes('–') ? 's' : ''} ${a}` },
  autoFit: { zh: '按内容调整列宽', en: 'Fit column to data' },
  sort: { zh: '排序', en: 'Sort' },
  sortSheetAsc: { zh: (x) => `按 ${x} 列排序整张表，A → Z`, en: (x) => `Sort sheet by column ${x}, A → Z` },
  sortSheetDesc: { zh: (x) => `按 ${x} 列排序整张表，Z → A`, en: (x) => `Sort sheet by column ${x}, Z → A` },
  sortRangeAsc: { zh: (x) => `排序选中的范围（按 ${x} 列），A → Z`, en: (x) => `Sort range by column ${x}, A → Z` },
  sortRangeDesc: { zh: (x) => `排序选中的范围（按 ${x} 列），Z → A`, en: (x) => `Sort range by column ${x}, Z → A` },
  sortNote: { zh: (n) => `冻结的前 ${n} 行不参与排序`, en: (n) => `The ${n} frozen row${n > 1 ? 's stay' : ' stays'} on top` },
  sortMerged: { zh: '范围里有合并的格子，不能排序', en: 'Can’t sort a range that has merged cells' },
  exportBtn: { zh: '导出', en: 'Export' },
  exportCsv: { zh: '当前工作表（CSV）', en: 'Current sheet (.csv)' },
  exportXlsx: { zh: 'Excel 工作簿（XLSX）', en: 'Excel workbook (.xlsx)' },
  exported: { zh: (f) => `已导出 ${f}`, en: (f) => `Exported ${f}` },
  cut: { zh: '剪切', en: 'Cut' },
  copy: { zh: '复制', en: 'Copy' },
  paste: { zh: '粘贴', en: 'Paste' },
  pasteHint: { zh: `按 ${MOD}V 粘贴`, en: `Press ${MOD}V to paste` },
  clear: { zh: '清除内容', en: 'Clear contents' },
  addSheet: { zh: '添加工作表', en: 'Add sheet' },
  sheetBase: { zh: '工作表', en: 'Sheet' },
  rename: { zh: '重命名', en: 'Rename' },
  duplicate: { zh: '创建副本', en: 'Duplicate' },
  copySuffix: { zh: ' 副本', en: ' copy' },
  moveLeft: { zh: '左移', en: 'Move left' },
  moveRight: { zh: '右移', en: 'Move right' },
  deleteSheet: { zh: '删除', en: 'Delete' },
  lastSheet: { zh: '至少要留一张工作表', en: 'A workbook needs at least one sheet' },
  tooManySheets: { zh: `最多 ${LIMITS.sheets} 张工作表`, en: `At most ${LIMITS.sheets} sheets` },
  nameEmpty: { zh: '表名不能为空', en: 'The name can’t be empty' },
  nameLong: { zh: '表名最多 31 个字', en: 'At most 31 characters' },
  nameChars: { zh: '表名不能含 [ ] * ? / \\ :，也不能以引号开头结尾', en: 'Names can’t contain [ ] * ? / \\ : or start or end with a quote' },
  nameTaken: { zh: '已经有同名的工作表了', en: 'A sheet with this name already exists' },
  readonly: { zh: '只读', en: 'View only' },
  roMember: { zh: '你可以查看、复制和导出这份表格', en: 'You can view, copy and export this workbook' },
  roOld: { zh: '这是旧版本，只能查看', en: 'This is an old version; it is view-only' },
  roPublic: { zh: '公开链接，只能查看', en: 'Public link; view only' },
  problems: { zh: (n) => `文件里有 ${n} 处不合格式的内容，已跳过；保存时会去掉。`, en: (n) => `${n} part${n > 1 ? 's' : ''} of the file didn’t fit the format and ${n > 1 ? 'were' : 'was'} skipped; saving will drop ${n > 1 ? 'them' : 'it'}.` },
  viewRaw: { zh: '查看原文', en: 'View source' },
  hideRaw: { zh: '收起', en: 'Hide' },
  badFile: { zh: '这份表格的文件读不出来', en: 'This workbook file could not be read' },
  badFileHint: { zh: '文件不是表格的格式（可能被手改坏了）。请让 agent 按类型说明修好它，或者恢复一个旧版本。', en: 'The file isn’t in the workbook format (it may have been edited by hand). Ask the agent to fix it following the type’s guide, or restore an older version.' },
  mergeKept: { zh: '合并后只保留了左上角的内容', en: 'Only the top-left value was kept' },
  sum: { zh: '求和', en: 'Sum' },
  avg: { zh: '平均', en: 'Average' },
  count: { zh: '计数', en: 'Count' },
  nameBox: { zh: '名称框（输入 B4 或 A1:C9 跳过去）', en: 'Name box (type B4 or A1:C9 to go there)' },
  formulaBar: { zh: '编辑栏', en: 'Formula bar' },
  editing: { zh: '正在编辑', en: 'editing' },
  you: { zh: '你', en: 'you' },
  more: { zh: '更多', en: 'More' },
  allSheets: { zh: '所有工作表', en: 'All sheets' },
  err: {
    '#DIV/0!': { zh: '除数是 0', en: 'Division by zero' },
    '#REF!': { zh: '引用的格子不存在（被删掉了，或者表名不对）', en: 'The reference doesn’t exist (deleted, or a wrong sheet name)' },
    '#NAME?': { zh: '不认识的函数或名字', en: 'Unknown function or name' },
    '#VALUE!': { zh: '值的类型不对（比如拿文字做加法）', en: 'Wrong type of value (e.g. adding text)' },
    '#N/A': { zh: '没找到', en: 'Value not found' },
    '#NUM!': { zh: '数字不合法或太大', en: 'Invalid or too large a number' },
    '#CYCLE!': { zh: '循环引用：公式直接或间接引用了自己', en: 'Circular reference: the formula refers to itself' },
    '#ERROR!': { zh: '公式写错了', en: 'The formula can’t be read' },
    '#NULL!': { zh: '空的交集', en: 'Empty intersection' },
  },
}
const tt = (key, ...a) => {
  const s = t(S[key])
  return typeof s === 'function' ? s(...a) : s
}

// ---------- 图标（16px，1.5 描边） ----------

const svg = (d, extra = '') => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${d}</svg>`
const I = {
  undo: svg('<path d="M5.5 4 2.5 7l3 3"/><path d="M3 7h6.5a3.5 3.5 0 0 1 0 7H8"/>'),
  redo: svg('<path d="M10.5 4l3 3-3 3"/><path d="M13 7H6.5a3.5 3.5 0 0 0 0 7H8"/>'),
  bold: svg('<path d="M4.5 3h4.25a2.75 2.75 0 0 1 0 5.5H4.5zM4.5 8.5h5a2.75 2.75 0 0 1 0 5.5h-5z" stroke-width="1.7"/>'),
  italic: svg('<path d="M10 3H6.5M9.5 13H6M9 3 7 13"/>'),
  color: svg('<path d="M4.5 11 8 2.5 11.5 11M5.7 8h4.6"/>'),
  fill: svg('<path d="m3 7.5 4.5-4.5 5 5-4.5 4.5a1 1 0 0 1-1.4 0L3 8.9a1 1 0 0 1 0-1.4z"/><path d="M3.5 8h9"/><path d="M13.5 10.5s1 1.3 1 2a1 1 0 0 1-2 0c0-.7 1-2 1-2z" fill="currentColor" stroke="none"/>'),
  left: svg('<path d="M2.5 3.5h11M2.5 6.5h7M2.5 9.5h11M2.5 12.5h7"/>'),
  center: svg('<path d="M2.5 3.5h11M4.5 6.5h7M2.5 9.5h11M4.5 12.5h7"/>'),
  right: svg('<path d="M2.5 3.5h11M6.5 6.5h7M2.5 9.5h11M6.5 12.5h7"/>'),
  wrap: svg('<path d="M2.5 3.5h11M2.5 8h9a2 2 0 0 1 0 4H8.5"/><path d="m10 10.5-1.5 1.5 1.5 1.5"/><path d="M2.5 12.5h3"/>'),
  merge: svg('<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M5 8h6M9.5 6.5 11 8l-1.5 1.5M6.5 6.5 5 8l1.5 1.5"/>'),
  freeze: svg('<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M2 6h12M6 2.5v11" stroke-width="1.8"/>'),
  rows: svg('<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M2 8h12"/><path d="M8 5v6M5 8h0" stroke-width="0"/>'),
  sort: svg('<path d="M5 3v10M2.5 10.5 5 13l2.5-2.5"/><path d="M9.5 4.5h4M9.5 8h3M9.5 11.5h2"/>'),
  download: svg('<path d="M8 2.5v8M4.5 7 8 10.5 11.5 7"/><path d="M3 13.5h10"/>'),
  caret: svg('<path d="m4.5 6.5 3.5 3.5 3.5-3.5"/>', ' class="caret"'),
  plus: svg('<path d="M8 3.5v9M3.5 8h9"/>'),
  menu: svg('<path d="M3 4.5h10M3 8h10M3 11.5h10"/>'),
  check: svg('<path d="m3.5 8.5 3 3 6-7"/>'),
  decLess: `<svg viewBox="0 0 20 16" aria-hidden="true"><text x="1" y="11.5" font-size="10" font-weight="600" fill="currentColor">.0</text><path d="M18 13h-7m0 0 2-2m-2 2 2 2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  decMore: `<svg viewBox="0 0 20 16" aria-hidden="true"><text x="0" y="11.5" font-size="10" font-weight="600" fill="currentColor">.00</text><path d="M12 13h7m0 0-2-2m2 2-2 2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  lock: svg('<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>'),
}

// 文字颜色（Notion 的一套）和填充色（浅、深两排）：暗色主题下 themeColor 会换算
const TEXT_COLORS = ['#37352f', '#787774', '#9f6b53', '#d9730d', '#cb912f', '#448361', '#337ea9', '#9065b0', '#c14c8a', '#d44c47']
const FILL_COLORS = [
  '#f1f1ef', '#f4eeee', '#fbecdd', '#fbf3db', '#edf3ec', '#e7f3f8', '#f6f3f9', '#faf1f5', '#fdebec',
  '#e3e2e0', '#eee0da', '#fadec9', '#fdecc8', '#dbeddb', '#d3e5ef', '#e8deee', '#f5e0e9', '#ffe2dd',
  '#37352f', '#64473a', '#8a4f16', '#7f6417', '#2b593f', '#28456c', '#492f64', '#69314c', '#6e3630',
]
const PEER_COLORS = ['#e5484d', '#0b9e6b', '#8e4ec6', '#f76b15', '#0090ff', '#d6409f', '#12a594', '#ab6400']
const REF_COLORS = ['#2f6fe4', '#e5484d', '#8e4ec6', '#0b9e6b', '#f76b15', '#d6409f', '#12a594', '#ab6400']
const CURRENCIES = ['CNY', 'USD', 'EUR', 'JPY', 'GBP', 'HKD']

const colorOf = (id) => {
  let x = 0
  for (const ch of String(id)) x = (x * 31 + ch.charCodeAt(0)) >>> 0
  return PEER_COLORS[x % PEER_COLORS.length]
}

// ---------- 启动 ----------

const appEl = $('#app')
let caps, oaa, info
let doc = null
let engine = null
let problems = []
let rawText = ''

async function start() {
  try {
    ;({ oaa, info, caps } = await boot(['content', 'room', 'downloads', 'user']))
  } catch (e) {
    appEl.removeAttribute('aria-busy')
    fatal(e, appEl)
    return
  }
  if (!caps.content) {
    appEl.removeAttribute('aria-busy')
    fatal(Object.assign(new Error('content capability is missing'), { code: 'unavailable' }), appEl)
    return
  }
  const parse = (text) => {
    rawText = text
    const r = normalize(text)
    problems = r.problems
    return r.wb
  }
  try {
    doc = await liveDoc(caps.content, {
      path: INDEX,
      parse,
      serialize,
      merge: (b, m, th) => normalize(merge3(b, m, th)).wb,
    })
  } catch (e) {
    appEl.removeAttribute('aria-busy')
    if (e instanceof BadFile || e?.code === 'bad_file') return showBadFile(e)
    fatal(e, appEl)
    return
  }
  oaa.on('theme', (th) => {
    theme = th
    grid.invalidate()
  })
  theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
  engine = new Engine()
  const t0 = performance.now()
  engine.load(doc.data)
  const t1 = performance.now()
  build()
  openSheet(doc.data.sheets[0].id)
  const t2 = performance.now()
  doc.onChange(onData)
  doc.onStatus(() => paintToolbarState())
  onLang(() => {
    buildToolbar()
    buildFx()
    renderTabs()
    grid.invalidate()
    paintSide()
  })
  setupRoom()
  caps.content.onVersion?.(({ by }) => {
    lastBy = by
  })
  appEl.removeAttribute('aria-busy')
  appEl.dataset.state = 'ready'
  appEl.dataset.version = String(doc.version)
  // 打开用了多久（e2e 和报告用）：open 从 iframe 开始加载算起，calc 是全部公式算一遍，render 是搭界面 + 画第一屏
  let cells = 0
  let formulas = 0
  for (const sh of doc.data.sheets)
    for (const k in sh.cells) {
      cells++
      if (sh.cells[k].f !== undefined) formulas++
    }
  window.__sheets = { perf: { open: Math.round(performance.now()), calc: Math.round(t1 - t0), render: Math.round(t2 - t1), cells, formulas } }
}

function showBadFile(e) {
  appEl.replaceChildren(
    h(
      'div',
      { class: 'bad' },
      h('h1', { text: tt('badFile') }),
      h('p', { text: tt('badFileHint') }),
      h('p', { class: 'bad-msg', text: String(e.message ?? e) }),
      h('details', {}, h('summary', { text: tt('viewRaw') }), h('pre', { class: 'raw', text: e.raw ?? rawText })),
    ),
  )
  appEl.dataset.state = 'bad'
}

// ---------- 状态 ----------

let theme = 'light'
let grid = null
let sid = null // 正在看的表
const views = new Map() // 表 id → { sel, sx, sy }
let sel = { r: 0, c: 0, r1: 0, c1: 0, r2: 0, c2: 0, ar: 0, ac: 0, fr: 0, fc: 0, full: null }
let edit = null // { r, c, mode: 'enter' | 'edit', orig, point, sheet }
let drag = null // { kind: 'select' | 'col' | 'row' | 'fill' | 'ref', … }
let fillTo = null
let copied = null // { sheet, g, cut }
let peers = []
let flashes = new Map() // 格子 key → { until, color }
let lastBy = null
let tabStart = null
let layoutSig = ''
let dimsCache = null
let ac = null // 函数名的候选：{ items, i, start, end }

const sheet = () => sheetById(doc.data, sid) ?? doc.data.sheets[0]
const editable = () => !!doc?.editable
const locale = () => localeOf(doc.data.locale, getLang())

// ---------- 搭界面 ----------

let tbEl, fxEl, gridEl, tabsEl, bannerEl, sideEl, editorEl, editorTa, editorHl, fxTa, fxHl, nameBox, hintEl, acEl

function build() {
  appEl.replaceChildren()
  tbEl = h('div', { class: 'k-toolbar tb', role: 'toolbar' })
  fxEl = h('div', { class: 'fx' })
  bannerEl = h('div', { class: 'banner', hidden: true })
  gridEl = h('div', { class: 'grid' })
  tabsEl = h('div', { class: 'tabs' })
  tabsEl.addEventListener('pointerdown', () => {
    tabPress = true
    const release = () => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      // click 在 pointerup 之后同一轮里发：等它发完再补画
      setTimeout(() => {
        tabPress = false
        if (tabsDirty && !tabDrag && !tabRenaming) renderTabs()
      }, 0)
    }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
  })
  appEl.append(tbEl, fxEl, bannerEl, gridEl, tabsEl)
  if (!editable()) appEl.classList.add('ro')
  buildToolbar()
  buildFx()
  grid = new Grid(gridEl, gridApi)
  // 编辑框：一直在（没在编辑时透明地停在选中的格子上，接住键盘和输入法）
  editorEl = h('div', { class: 'g-edit idle' })
  editorHl = h('div', { class: 'g-edit-hl', 'aria-hidden': 'true' })
  editorTa = h('textarea', { class: 'g-edit-ta', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', rows: '1', 'aria-label': '' })
  editorEl.append(editorHl, editorTa)
  grid.view.appendChild(editorEl)
  // 点网格、工具栏不抢走键盘焦点（焦点一直在编辑框上，打字直接进格子）
  grid.view.addEventListener('mousedown', (e) => {
    if (!e.target.closest('.g-edit')) e.preventDefault()
  })
  tbEl.addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) {
      e.preventDefault()
      if (edit) commitEdit(null)
    }
  })
  hintEl = h('div', { class: 'fn-hint', hidden: true })
  acEl = h('div', { class: 'k-pop ac', hidden: true, role: 'listbox' })
  document.body.append(hintEl, acEl)
  bindEditor(editorTa, 'cell')
  bindEditor(fxTa, 'bar')
  document.addEventListener('copy', (e) => onClipboard(e, 'copy'))
  document.addEventListener('cut', (e) => onClipboard(e, 'cut'))
  document.addEventListener('paste', onPaste)
  window.addEventListener('blur', () => closeMenus())
  paintBanner()
  focusGrid()
}

function iconBtn(icon, label, onClick, extra = {}) {
  return h('button', { class: 'k-icon-btn', type: 'button', title: label, 'aria-label': label, html: icon, onclick: onClick, ...extra })
}

function buildToolbar() {
  tbEl.replaceChildren()
  const badge = statusBadge(doc)
  if (!editable()) {
    const reason = info.artifact.live === false ? tt('roOld') : caps.room ? tt('roMember') : tt('roPublic')
    tbEl.append(
      h('span', { class: 'ro-chip', html: I.lock + `<span>${escapeHtml(tt('readonly'))}</span>` }),
      h('span', { class: 'ro-why', text: reason }),
      h('div', { class: 'k-grow' }),
      exportBtn(),
    )
    return
  }
  const sep = () => h('div', { class: 'k-sep' })
  tbEl.append(
    iconBtn(I.undo, `${tt('undo')} (${MOD}Z)`, () => undo(), { 'data-cmd': 'undo' }),
    iconBtn(I.redo, `${tt('redo')} (${SHIFT}${MOD}Z)`, () => redo(), { 'data-cmd': 'redo' }),
    sep(),
    h('button', { class: 'k-btn k-btn-ghost tb-fmt', type: 'button', title: tt('format'), 'data-cmd': 'format', onclick: (e) => formatMenu(e.currentTarget) }, h('span', { class: 'tb-fmt-label' }), h('span', { html: I.caret })),
    iconBtn(I.decLess, tt('decLess'), () => bumpDecimals(-1), { 'data-cmd': 'dec-less', class: 'k-icon-btn wide' }),
    iconBtn(I.decMore, tt('decMore'), () => bumpDecimals(1), { 'data-cmd': 'dec-more', class: 'k-icon-btn wide' }),
    sep(),
    iconBtn(I.bold, `${tt('bold')} (${MOD}B)`, () => toggleStyle('bold'), { 'data-cmd': 'bold', 'aria-pressed': 'false' }),
    iconBtn(I.italic, `${tt('italic')} (${MOD}I)`, () => toggleStyle('italic'), { 'data-cmd': 'italic', 'aria-pressed': 'false' }),
    h('button', { class: 'k-icon-btn swatch-btn', type: 'button', title: tt('textColor'), 'aria-label': tt('textColor'), 'data-cmd': 'color', html: I.color + '<i class="swatch-bar"></i>', onclick: (e) => colorMenu(e.currentTarget, 'color') }),
    h('button', { class: 'k-icon-btn swatch-btn', type: 'button', title: tt('fillColor'), 'aria-label': tt('fillColor'), 'data-cmd': 'bg', html: I.fill + '<i class="swatch-bar"></i>', onclick: (e) => colorMenu(e.currentTarget, 'bg') }),
    sep(),
    iconBtn(I.left, tt('alignLeft'), () => setAlign('left'), { 'data-cmd': 'align-left', 'aria-pressed': 'false' }),
    iconBtn(I.center, tt('alignCenter'), () => setAlign('center'), { 'data-cmd': 'align-center', 'aria-pressed': 'false' }),
    iconBtn(I.right, tt('alignRight'), () => setAlign('right'), { 'data-cmd': 'align-right', 'aria-pressed': 'false' }),
    iconBtn(I.wrap, tt('wrap'), () => toggleStyle('wrap'), { 'data-cmd': 'wrap', 'aria-pressed': 'false' }),
    iconBtn(I.merge, tt('merge'), () => toggleMerge(), { 'data-cmd': 'merge', 'aria-pressed': 'false' }),
    sep(),
    h('button', { class: 'k-btn k-btn-ghost', type: 'button', 'data-cmd': 'freeze', onclick: (e) => freezeMenu(e.currentTarget), html: I.freeze + `<span class="lbl">${escapeHtml(tt('freeze'))}</span>` + I.caret }),
    h('button', { class: 'k-btn k-btn-ghost', type: 'button', 'data-cmd': 'rows', onclick: (e) => rowsMenu(e.currentTarget), html: I.rows + `<span class="lbl">${escapeHtml(tt('rowsCols'))}</span>` + I.caret }),
    h('button', { class: 'k-btn k-btn-ghost', type: 'button', 'data-cmd': 'sort', onclick: (e) => sortMenu(e.currentTarget), html: I.sort + `<span class="lbl">${escapeHtml(tt('sort'))}</span>` + I.caret }),
    h('div', { class: 'k-grow' }),
    badge,
    exportBtn(),
  )
  paintToolbarState()
}

function exportBtn() {
  return h('button', { class: 'k-btn tb-export', type: 'button', 'data-cmd': 'export', onclick: (e) => exportMenu(e.currentTarget), html: I.download + `<span class="lbl">${escapeHtml(tt('exportBtn'))}</span>` + I.caret })
}

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function buildFx() {
  fxEl.replaceChildren()
  nameBox = h('input', { class: 'fx-name', spellcheck: 'false', autocomplete: 'off', 'aria-label': tt('nameBox'), title: tt('nameBox') })
  fxHl = h('div', { class: 'fx-hl', 'aria-hidden': 'true' })
  fxTa = h('textarea', { class: 'fx-ta', rows: '1', spellcheck: 'false', autocomplete: 'off', 'aria-label': tt('formulaBar'), readonly: !editable() })
  fxEl.append(nameBox, h('div', { class: 'fx-sep' }), h('span', { class: 'fx-icon', text: 'fx', 'aria-hidden': 'true' }), h('div', { class: 'fx-box' }, fxHl, fxTa))
  nameBox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      goTo(nameBox.value)
      focusGrid()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      paintFx()
      focusGrid()
    }
  })
  nameBox.addEventListener('focus', () => nameBox.select())
  if (editorTa) bindEditor(fxTa, 'bar')
  paintFx()
}

function paintBanner() {
  if (!problems.length) {
    bannerEl.hidden = true
    return
  }
  bannerEl.hidden = false
  const pre = h('pre', { class: 'raw', hidden: true, text: problems.slice(0, 50).join('\n') + '\n\n' + rawText })
  const btn = h('button', {
    class: 'k-btn k-btn-ghost',
    type: 'button',
    text: tt('viewRaw'),
    onclick: () => {
      pre.hidden = !pre.hidden
      btn.textContent = pre.hidden ? tt('viewRaw') : tt('hideRaw')
    },
  })
  bannerEl.replaceChildren(h('div', { class: 'banner-row' }, h('span', { text: tt('problems', problems.length) }), btn), pre)
}

// ---------- 数据变了 ----------

function onData(data, cause) {
  const before = engineSnapshot
  engine.sync(data)
  if (!sheetById(data, sid)) openSheet(data.sheets[0].id, true)
  if (cause === 'remote') {
    flashChanges(before, data)
    if (edit && !sheetById(data, edit.sheet)) cancelEdit()
  }
  engineSnapshot = snapshotCells(data)
  appEl.dataset.version = String(doc.version)
  relayout()
  renderTabs()
  paintFx()
  paintToolbarState()
  paintSide()
  paintBanner()
}

let engineSnapshot = null
/** 当前表各格子的输入（比较别人改了哪些格子用） */
function snapshotCells(data) {
  const sh = sheetById(data, sid)
  return sh ? { sid, cells: sh.cells } : null
}

function flashChanges(before, data) {
  if (!before || before.sid !== sid) return
  const sh = sheetById(data, sid)
  if (!sh) return
  const a = before.cells
  const b = sh.cells
  const color = lastBy ? colorOf(lastBy.id) : '#f5a524'
  const until = performance.now() + 1700
  let n = 0
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue
    flashes.set(k, { until, color })
    if (++n > 500) break
  }
  if (n) setTimeout(() => {
    const now = performance.now()
    for (const [k, f] of flashes) if (f.until <= now) flashes.delete(k)
    grid.paintOverlays()
  }, 1800)
}

// ---------- 网格用到的数据 ----------

const colNames = []
const cn = (c) => colNames[c] ?? (colNames[c] = colName(c))

function computeDims() {
  const sh = sheet()
  const { maxRow, maxCol } = usedBounds(sh)
  const nrows = Math.min(MAX_ROWS, Math.max(1000, maxRow + 1 + 200, sel.r2 + 50, sel.r + 50))
  const ncols = Math.min(MAX_COLS, Math.max(26, maxCol + 1 + 6, Math.min(sel.c2, MAX_COLS - 1) + 4))
  // 换行的格子撑高这一行（没手动设行高时）
  const auto = new Map()
  for (const k in sh.cells) {
    const cell = sh.cells[k]
    if (!cell.s?.wrap) continue
    const p = parseAddr(k)
    if (!p || sh.rows?.[p.r + 1]) continue
    const v = engine.value(sid, p.r, p.c)
    if (v === null) continue
    const text = display(v, cell.s.fmt, locale(), engine.node(sid, p.r, p.c)?.date).text
    const w = (sh.cols?.[cn(p.c)]?.width ?? DEFAULT_WIDTH) - 12
    let lines = 0
    for (const line of text.split('\n')) lines += Math.max(1, Math.ceil(textWidth(line, cell.s.bold) / Math.max(20, w)))
    const hgt = Math.min(400, lines * 18 + 7)
    if (hgt > (auto.get(p.r) ?? DEFAULT_HEIGHT)) auto.set(p.r, hgt)
  }
  return {
    nrows,
    ncols,
    fr: sh.freeze?.rows ?? 0,
    fc: sh.freeze?.cols ?? 0,
    colWidth: (c) => sh.cols?.[cn(c)]?.width ?? DEFAULT_WIDTH,
    rowHeight: (r) => sh.rows?.[r + 1]?.height ?? auto.get(r) ?? DEFAULT_HEIGHT,
    sig: JSON.stringify([sid, nrows, ncols, sh.cols, sh.rows, sh.freeze, [...auto]]),
  }
}

let mergeList = []
function relayout() {
  dimsCache = computeDims()
  mergeList = mergesOf(sheet())
  if (dimsCache.sig !== layoutSig) {
    layoutSig = dimsCache.sig
    grid.layout()
  } else grid.invalidate()
  placeEditor()
}

const gridApi = {
  dims: () => dimsCache,
  merges: () => mergeList,
  canResize: () => editable(),
  cell(r, c) {
    const sh = sheet()
    const cell = sh.cells[cn(c) + (r + 1)]
    const node = engine.node(sid, r, c)
    if (!cell && !node) return null
    const s = cell?.s ?? {}
    const v = node ? node.value : null
    const d = display(v, s.fmt, locale(), node?.date)
    const align = s.align ?? defaultAlign(d.kind)
    let css = ''
    if (s.bold) css += 'font-weight:600;'
    if (s.italic) css += 'font-style:italic;'
    const bg = s.bg ? themeColor(s.bg, theme, 'bg') : null
    if (bg) css += `background:${bg};`
    const fg = s.color ? themeColor(s.color, theme, 'fg') : bg ? autoText(bg) : null
    if (fg) css += `color:${fg};`
    const cls = `a-${align} k-${d.kind}` + (s.wrap ? ' g-wrap' : '')
    return { text: d.text, kind: d.kind, cls, css, align, wrap: !!s.wrap, bg: !!bg, bold: !!s.bold }
  },
  blocks(r, c) {
    const cell = sheet().cells[cn(c) + (r + 1)]
    return !!(engine.node(sid, r, c) || cell?.s?.bg)
  },
  headerState(axis, i) {
    if (axis === 'col') {
      if (i < sel.c1 || i > sel.c2) return ''
      return sel.full === 'col' || sel.full === 'all' ? 'all' : 'sel'
    }
    if (i < sel.r1 || i > sel.r2) return ''
    return sel.full === 'row' || sel.full === 'all' ? 'all' : 'sel'
  },
  overlays() {
    const out = []
    const now = performance.now()
    for (const [k, f] of flashes) {
      if (f.until < now) continue
      const p = parseAddr(k)
      if (p) out.push({ r1: p.r, c1: p.c, r2: p.r, c2: p.c, cls: 'ov-flash', color: f.color })
    }
    for (const p of peers) {
      const d = p.data
      if (!d || d.sheet !== sid) continue
      const g = parseRange(d.sel ?? d.act ?? '')
      if (!g) continue
      out.push({ ...g, cls: 'ov-peer' + (g.r1 === 0 ? ' ov-peer-below' : ''), color: colorOf(p.person.id), label: p.person.name + (d.edit ? ' · ' + tt('editing') : '') })
    }
    if (edit && edit.sheet === sid) {
      const text = editorTa.value
      if (text.startsWith('=')) {
        refsOf(text.slice(1)).forEach((ref, i) => {
          if (ref.sheet != null && ref.sheet.toLowerCase() !== sheet().name.toLowerCase()) return
          out.push({ r1: ref.r1, c1: ref.c1, r2: Math.min(ref.r2, dimsCache.nrows - 1), c2: Math.min(ref.c2, dimsCache.ncols - 1), cls: 'ov-ref', color: REF_COLORS[i % REF_COLORS.length] })
        })
      }
    }
    if (copied && copied.sheet === sid) out.push({ ...copied.g, cls: 'ov-copy' })
    const multi = sel.r1 !== sel.r2 || sel.c1 !== sel.c2
    const m = mergeAt(sheet(), sel.r, sel.c)
    const act = m ?? { r1: sel.r, c1: sel.c, r2: sel.r, c2: sel.c }
    if (multi && !(m && m.r1 === sel.r1 && m.c1 === sel.c1 && m.r2 === sel.r2 && m.c2 === sel.c2)) out.push({ r1: sel.r1, c1: sel.c1, r2: sel.r2, c2: sel.c2, cls: 'ov-sel ov-range', handle: editable() && !edit && !sel.full })
    out.push({ ...act, cls: 'ov-sel ov-active' + (edit ? ' ov-editing' : ''), handle: editable() && !edit && !sel.full && (!multi || (m && m.r1 === sel.r1 && m.c1 === sel.c1 && m.r2 === sel.r2 && m.c2 === sel.c2)) })
    if (fillTo) out.push({ ...fillTo, cls: 'ov-fill' })
    return out
  },
  pointer: onPointer,
  resized(axis, i, size) {
    update((wb) => {
      const sh = sheetById(wb, sid)
      if (axis === 'col') {
        sh.cols = { ...(sh.cols ?? {}), [cn(i)]: { width: size } }
      } else sh.rows = { ...(sh.rows ?? {}), [String(i + 1)]: { height: size } }
    })
  },
}

// ---------- 选择 ----------

function setSel(r, c, opts = {}) {
  const sh = sheet()
  r = Math.max(0, Math.min(MAX_ROWS - 1, r))
  c = Math.max(0, Math.min(MAX_COLS - 1, c))
  if (opts.extend) {
    sel.fr = r
    sel.fc = c
    let g = { r1: Math.min(sel.ar, r), c1: Math.min(sel.ac, c), r2: Math.max(sel.ar, r), c2: Math.max(sel.ac, c) }
    g = expandToMerges(sh, g)
    Object.assign(sel, g)
    if (sel.full === 'col') {
      sel.r1 = 0
      sel.r2 = MAX_ROWS - 1
    } else if (sel.full === 'row') {
      sel.c1 = 0
      sel.c2 = MAX_COLS - 1
    } else sel.full = null
  } else {
    const m = mergeAt(sh, r, c)
    if (m) {
      r = m.r1
      c = m.c1
    }
    sel = { r, c, ar: r, ac: c, fr: r, fc: c, r1: r, c1: c, r2: m ? m.r2 : r, c2: m ? m.c2 : c, full: null }
  }
  if (!opts.noReveal) grid.reveal(opts.extend ? sel.fr : sel.r, opts.extend ? sel.fc : sel.c)
  afterSel()
}

function selectAll() {
  sel = { r: 0, c: 0, ar: 0, ac: 0, fr: MAX_ROWS - 1, fc: MAX_COLS - 1, r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1, full: 'all' }
  afterSel()
}

function selectCols(c1, c2, keepActive) {
  const a = keepActive ? sel.ac : c1
  sel = { r: keepActive ? sel.r : 0, c: keepActive ? sel.c : c1, ar: 0, ac: a, fr: MAX_ROWS - 1, fc: c2, r1: 0, c1: Math.min(a, c2), r2: MAX_ROWS - 1, c2: Math.max(a, c2), full: 'col' }
  if (!keepActive) sel.r = Math.max(0, Math.min(sel.r, MAX_ROWS - 1))
  afterSel()
}

function selectRows(r1, r2, keepActive) {
  const a = keepActive ? sel.ar : r1
  sel = { r: keepActive ? sel.r : r1, c: keepActive ? sel.c : 0, ar: a, ac: 0, fr: r2, fc: MAX_COLS - 1, r1: Math.min(a, r2), c1: 0, r2: Math.max(a, r2), c2: MAX_COLS - 1, full: 'row' }
  afterSel()
}

let presenceTimer = 0
function afterSel() {
  if ((sel.r2 > dimsCache.nrows - 30 && !sel.full) || (sel.c2 > dimsCache.ncols - 3 && !sel.full)) relayout()
  else grid.paint()
  placeEditor()
  paintFx()
  paintToolbarState()
  paintSide()
  clearTimeout(presenceTimer)
  presenceTimer = setTimeout(sendPresence, 60)
}

/** 选中范围截到用到的部分（整列、全选时） */
function selRange(trim = true) {
  const g = { r1: sel.r1, c1: sel.c1, r2: sel.r2, c2: sel.c2 }
  if (!trim || !sel.full) return g
  const { maxRow, maxCol } = usedBounds(sheet())
  return { r1: g.r1, c1: g.c1, r2: Math.max(g.r1, Math.min(g.r2, maxRow)), c2: Math.max(g.c1, Math.min(g.c2, maxCol)) }
}

function goTo(text) {
  const s = String(text).trim()
  let target = s
  let sheetName = null
  const bang = s.lastIndexOf('!')
  if (bang > 0) {
    sheetName = s.slice(0, bang).replace(/^'|'$/g, '').replace(/''/g, "'")
    target = s.slice(bang + 1)
  }
  if (sheetName) {
    const other = doc.data.sheets.find((x) => x.name.toLowerCase() === sheetName.toLowerCase())
    if (!other) return paintFx()
    if (other.id !== sid) openSheet(other.id)
  }
  const g = parseRange(target.toUpperCase())
  if (!g) return paintFx()
  setSel(g.r1, g.c1)
  if (g.r2 !== g.r1 || g.c2 !== g.c1) setSel(g.r2, g.c2, { extend: true })
}

// ---------- 表 ----------

function openSheet(id, keep = false) {
  if (sid && !keep) views.set(sid, { sel: { ...sel }, sx: grid.sx, sy: grid.sy })
  if (edit) commitEdit(null)
  sid = id
  const v = views.get(id)
  sel = v ? v.sel : { r: 0, c: 0, ar: 0, ac: 0, fr: 0, fc: 0, r1: 0, c1: 0, r2: 0, c2: 0, full: null }
  fillTo = null
  engineSnapshot = snapshotCells(doc.data)
  layoutSig = ''
  relayout()
  grid.scroller.scrollLeft = v?.sx ?? 0
  grid.scroller.scrollTop = v?.sy ?? 0
  grid.sx = grid.scroller.scrollLeft
  grid.sy = grid.scroller.scrollTop
  grid.paint()
  renderTabs()
  afterSel()
}

// ---------- 改数据 ----------

/** 改当前工作簿（只读时不动）。fn 原地改草稿；它的返回值不要（liveDoc 会把返回值当成新内容） */
function update(fn, opts) {
  if (!editable()) return
  doc.update((draft) => {
    fn(draft)
  }, opts)
}

function undo() {
  if (edit) return
  doc.undo()
}
function redo() {
  if (edit) return
  doc.redo()
}

function curStyle() {
  return cellAt(sheet(), sel.r, sel.c)?.s ?? {}
}

function toggleStyle(key) {
  const on = !curStyle()[key]
  update((wb) => setStyle(sheetById(wb, sid), selRange(), { [key]: on ? true : undefined }))
}

function setAlign(a) {
  const cur = curStyle().align
  update((wb) => setStyle(sheetById(wb, sid), selRange(), { align: cur === a ? undefined : a }))
}

function setFmt(fmt) {
  update((wb) => setStyle(sheetById(wb, sid), selRange(), { fmt: fmt === 'general' ? undefined : fmt }))
}

function setColor(key, hex) {
  update((wb) => setStyle(sheetById(wb, sid), selRange(), { [key]: hex ?? undefined }))
}

/** 小数位 ±1：没有格式的数字先变成 number:位数 */
function bumpDecimals(d) {
  const s = curStyle()
  const f = parseFmt(s.fmt)
  const v = engine.value(sid, sel.r, sel.c)
  let next
  if (f.kind === 'number' || f.kind === 'percent') next = `${f.kind}:${clamp(f.digits + d, 0, 10)}`
  else if (f.kind === 'currency') {
    let cur = f.digits
    if (cur === null) {
      try {
        cur = new Intl.NumberFormat('en', { style: 'currency', currency: f.currency }).resolvedOptions().maximumFractionDigits
      } catch {
        cur = 2
      }
    }
    next = `currency:${f.currency}:${clamp(cur + d, 0, 10)}`
  } else {
    const cur = typeof v === 'number' ? Math.min(10, (numStr(v).split('.')[1] ?? '').length) : 0
    next = `number:${clamp(cur + d, 0, 10)}`
  }
  setFmt(next)
}
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))

function toggleMerge() {
  const g = selRange()
  const m = mergeAt(sheet(), sel.r, sel.c)
  if (m && m.r1 === g.r1 && m.c1 === g.c1 && m.r2 === g.r2 && m.c2 === g.c2) {
    update((wb) => unmergeRange(sheetById(wb, sid), g))
    return
  }
  if (g.r1 === g.r2 && g.c1 === g.c2) return
  if ((g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1) > 10000) return
  let cleared = 0
  update((wb) => {
    cleared = mergeRange(sheetById(wb, sid), g)
  })
  if (cleared) toast(tt('mergeKept'))
  setSel(g.r1, g.c1, { noReveal: true })
  setSel(g.r2, g.c2, { extend: true, noReveal: true })
}

function setFreeze(rows, cols) {
  update((wb) => {
    const sh = sheetById(wb, sid)
    const f = { ...(sh.freeze ?? {}) }
    if (rows !== undefined) rows ? (f.rows = clamp(rows, 0, LIMITS.freezeRows)) : delete f.rows
    if (cols !== undefined) cols ? (f.cols = clamp(cols, 0, LIMITS.freezeCols)) : delete f.cols
    if (Object.keys(f).length) sh.freeze = f
    else delete sh.freeze
  })
}

function insertAxis(axis, before) {
  const isRow = axis === 'row'
  const n = isRow ? sel.r2 - sel.r1 + 1 : sel.c2 - sel.c1 + 1
  if ((isRow && sel.full === 'col') || (!isRow && sel.full === 'row') || n > 1000) return
  const at = isRow ? (before ? sel.r1 : sel.r2 + 1) : before ? sel.c1 : sel.c2 + 1
  update((wb) => shiftAxis(wb, sid, axis, at, n))
  if (isRow) {
    const r = before ? sel.r1 + n : sel.r1
    sel.r += before ? n : 0
    sel.r1 = r
    sel.r2 = r + n - 1
    sel.ar += before ? n : 0
  } else {
    const c = before ? sel.c1 + n : sel.c1
    sel.c += before ? n : 0
    sel.c1 = c
    sel.c2 = c + n - 1
    sel.ac += before ? n : 0
  }
  afterSel()
}

function deleteAxis(axis) {
  const isRow = axis === 'row'
  if ((isRow && sel.full === 'col') || (!isRow && sel.full === 'row')) return
  const at = isRow ? sel.r1 : sel.c1
  const n = isRow ? sel.r2 - sel.r1 + 1 : sel.c2 - sel.c1 + 1
  update((wb) => shiftAxis(wb, sid, axis, at, -n))
  setSel(isRow ? sel.r1 : sel.r, isRow ? sel.c : sel.c1)
}

function sortBy(dir, range) {
  const sh = sheet()
  const col = sel.c
  let g
  if (range) g = selRange()
  else {
    const { maxRow, maxCol } = usedBounds(sh)
    const fr = sh.freeze?.rows ?? 0
    g = { r1: fr, c1: 0, r2: maxRow, c2: maxCol }
  }
  if (g.r2 <= g.r1) return
  const coll = new Intl.Collator(locale(), { numeric: true, sensitivity: 'base' })
  let ok = true
  update((wb) => {
    ok = sortRange(sheetById(wb, sid), g, col, dir, (r, c) => engine.value(sid, r, c), coll)
  })
  if (!ok) toast(tt('sortMerged'), 'error')
}

function clearSel() {
  update((wb) => clearRange(sheetById(wb, sid), selRange(), 'contents'))
}

function autoFit(c) {
  const sh = sheet()
  let w = 40
  for (const [r, cc, k] of cellsIn(sh, { r1: 0, c1: c, r2: MAX_ROWS - 1, c2: c })) {
    const v = engine.value(sid, r, cc)
    const s = sh.cells[k].s ?? {}
    const text = display(v, s.fmt, locale(), engine.node(sid, r, cc)?.date).text
    if (mergeAt(sh, r, cc)) continue
    w = Math.max(w, ...text.split('\n').map((x) => textWidth(x, s.bold)))
  }
  update((wb) => {
    const s2 = sheetById(wb, sid)
    s2.cols = { ...(s2.cols ?? {}), [cn(c)]: { width: clamp(Math.ceil(w + 16), LIMITS.width[0], 600) } }
  })
}

// ---------- 编辑 ----------

function focusGrid() {
  if (edit) return
  armSink()
  editorTa.focus({ preventScroll: true })
}

/** 没在编辑时编辑框里放一个选中的空格：复制、剪切总有选区（浏览器才会发 copy 事件），打的字直接换掉它 */
function armSink() {
  if (edit || !editorTa) return
  editorTa.value = ' '
  editorTa.setSelectionRange(0, 1)
}

/** 编辑框放到选中的格子上 */
function placeEditor() {
  if (!editorEl || !grid?.d) return
  const r = edit && edit.sheet === sid ? edit.r : sel.r
  const c = edit && edit.sheet === sid ? edit.c : sel.c
  const m = mergeAt(sheet(), r, c)
  const rc = grid.cellRect(r, c, m)
  editorEl.style.left = rc.x + 'px'
  editorEl.style.top = rc.y + 'px'
  editorEl.style.minWidth = rc.w + 1 + 'px'
  editorEl.style.minHeight = rc.h + 1 + 'px'
  editorEl.dataset.w = rc.w
  editorEl.hidden = !!(edit && edit.sheet !== sid)
  if (edit) sizeEditor()
  else {
    editorEl.style.width = rc.w + 1 + 'px'
    editorEl.style.height = rc.h + 1 + 'px'
    const v = engine.value(sid, sel.r, sel.c)
    editorTa.setAttribute('aria-label', `${addr(sel.r, sel.c)} ${v === null ? '' : display(v, curStyle().fmt, locale()).text}`)
  }
}

function sizeEditor() {
  const rc = { w: +editorEl.dataset.w }
  const maxW = Math.max(rc.w, grid.W - parseFloat(editorEl.style.left) - 8)
  const lines = editorTa.value.split('\n')
  const want = Math.max(...lines.map((l) => textWidth(l || ' '))) + 20
  const w = Math.min(maxW, Math.max(rc.w + 1, want))
  editorEl.style.width = w + 'px'
  editorEl.style.height = 'auto'
  editorTa.style.height = 'auto'
  const hgt = Math.max(parseFloat(editorEl.style.minHeight), editorTa.scrollHeight)
  editorEl.style.height = hgt + 'px'
  editorTa.style.height = '100%'
}

function startEdit(mode, text, opts = {}) {
  if (!editable() || edit) return
  const sh = sheet()
  const cell = cellAt(sh, sel.r, sel.c)
  const orig = editText(cell, engine.value(sid, sel.r, sel.c))
  edit = { r: sel.r, c: sel.c, sheet: sid, mode, orig, point: null }
  copied = null
  editorEl.classList.remove('idle')
  if (!opts.keep) editorTa.value = text ?? orig
  syncEditors(opts.from === 'bar' && opts.keep ? fxTa : editorTa)
  placeEditor()
  if (opts.from === 'bar') {
    fxTa.focus()
  } else {
    editorTa.focus({ preventScroll: true })
    const end = editorTa.value.length
    if (!opts.keep) editorTa.setSelectionRange(end, end)
  }
  grid.paintOverlays()
  sendPresence()
}

function cancelEdit() {
  if (!edit) return
  edit = null
  closeAc()
  hintEl.hidden = true
  editorEl.classList.add('idle')
  placeEditor()
  paintFx()
  grid.paintOverlays()
  focusGrid()
  sendPresence()
}

/** 提交编辑；move：'down' | 'up' | 'right' | 'left' | null */
function commitEdit(move) {
  if (!edit) return
  const e = edit
  const text = editorTa.value
  edit = null
  closeAc()
  hintEl.hidden = true
  if (text !== e.orig) {
    update((wb) => {
      const sh = sheetById(wb, e.sheet)
      if (!sh) return
      const cur = cellAt(sh, e.r, e.c)
      const res = parseInput(text, cur?.s?.fmt)
      if (!res.cell) return setCell(sh, e.r, e.c, null)
      const patch = { ...res.cell }
      if (patch.f !== undefined) patch.f = normalizeFormula(patch.f)
      if (res.fmt && !cur?.s?.fmt) patch.s = { fmt: res.fmt }
      setCell(sh, e.r, e.c, patch)
    })
  }
  editorEl.classList.add('idle')
  if (e.sheet !== sid) openSheet(e.sheet)
  if (move) moveAfterCommit(move, e)
  else {
    placeEditor()
    paintFx()
    grid.paintOverlays()
  }
  focusGrid()
  sendPresence()
}

function moveAfterCommit(move, e) {
  const m = mergeAt(sheet(), e.r, e.c)
  if (move === 'down') {
    const c = tabStart ?? e.c
    tabStart = null
    setSel((m ? m.r2 : e.r) + 1, c)
  } else if (move === 'up') {
    tabStart = null
    setSel(e.r - 1, e.c)
  } else if (move === 'right') {
    if (tabStart === null) tabStart = e.c
    setSel(e.r, (m ? m.c2 : e.c) + 1)
  } else if (move === 'left') {
    setSel(e.r, e.c - 1)
  }
}

/** 编辑框和编辑栏同步，画出公式里的引用颜色 */
function syncEditors(from) {
  const text = from.value
  if (from !== editorTa) editorTa.value = text
  if (from !== fxTa) fxTa.value = text
  const html = highlight(text)
  editorHl.innerHTML = html + '​'
  fxHl.innerHTML = html + '​'
  if (edit) sizeEditor()
}

function highlight(text) {
  if (!text.startsWith('=')) return escapeHtml(text)
  let i = 0
  let out = '<span class="hl-eq">=</span>'
  for (const x of lex(text.slice(1))) {
    const s = escapeHtml(x.s)
    if (x.t === 'ref') out += `<span class="hl-ref" style="color:${REF_COLORS[i++ % REF_COLORS.length]}">${s}</span>`
    else if (x.t === 'fn') out += `<span class="hl-fn">${s}</span>`
    else if (x.t === 'str') out += `<span class="hl-str">${s}</span>`
    else if (x.t === 'num') out += `<span class="hl-num">${s}</span>`
    else if (x.t === 'err' || x.t === 'bad') out += `<span class="hl-err">${s}</span>`
    else out += s
  }
  return out
}

/** 光标处可以插入引用（点格子、方向键选格子） */
function pointable(ta) {
  const text = ta.value
  if (!text.startsWith('=')) return false
  const caret = ta.selectionStart
  if (ta.selectionEnd !== caret) return false
  if (edit?.point && caret === edit.point.end) return true
  const before = text.slice(0, caret).trimEnd()
  return /[=(,+\-*/^&<>:]$/.test(before)
}

/** 在光标处插入（或换掉刚插入的）引用 */
function pointTo(g, ta = editorTa) {
  const text = ta.value
  const ref = rangeStr(g)
  const full = edit.sheet !== sid ? quoteSheet(sheet().name) + '!' + ref : ref
  let start = ta.selectionStart
  let end = start
  if (edit.point && ta.selectionStart === edit.point.end) {
    start = edit.point.start
    end = edit.point.end
  }
  ta.value = text.slice(0, start) + full + text.slice(end)
  edit.point = { start, end: start + full.length, g }
  ta.setSelectionRange(edit.point.end, edit.point.end)
  syncEditors(ta)
  grid.paintOverlays()
}

function bindEditor(ta, where) {
  if (ta._bound) return
  ta._bound = true
  ta.addEventListener('input', () => {
    if (!edit) {
      if (where === 'cell') {
        if (!editable() || ta.value === '') {
          armSink()
          return
        }
        const v = ta.value
        startEdit('enter', v, { keep: true })
      } else {
        startEdit('edit', ta.value, { keep: true, from: 'bar' })
      }
    }
    if (edit) edit.point = null
    syncEditors(ta)
    grid.paintOverlays()
    updateAc(ta)
  })
  ta.addEventListener('compositionstart', () => {
    if (!edit && where === 'cell' && editable()) startEdit('enter', '', { keep: true })
  })
  ta.addEventListener('scroll', () => {
    ;(where === 'cell' ? editorHl : fxHl).scrollTop = ta.scrollTop
  })
  ta.addEventListener('focus', () => {
    if (where === 'bar' && !edit && editable()) startEdit('edit', undefined, { from: 'bar' })
  })
  ta.addEventListener('keydown', (e) => onKey(e, ta, where))
  ta.addEventListener('blur', () => {
    setTimeout(() => {
      // 焦点离开了表格（点了工具栏以外的地方）：提交
      const a = document.activeElement
      if (edit && a !== editorTa && a !== fxTa && !a?.closest?.('.ac, .k-pop')) commitEdit(null)
    }, 0)
  })
  ta.addEventListener('click', () => updateAc(ta))
}

// ---------- 函数名候选、参数提示 ----------

function updateAc(ta) {
  if (!edit || !ta.value.startsWith('=')) {
    closeAc()
    hintEl.hidden = true
    return
  }
  const caret = ta.selectionStart
  const before = ta.value.slice(0, caret)
  const m = /(^|[=(,+\-*/^&<>:\s])([A-Za-z][A-Za-z0-9.]*)$/.exec(before)
  const pos = (ta === editorTa ? editorEl : ta).getBoundingClientRect()
  if (m && !/^[A-Za-z]{1,2}\d/.test(m[2]) && !insideString(before)) {
    const word = m[2].toUpperCase()
    const items = FUNCTION_NAMES.filter((n) => n.startsWith(word)).slice(0, 8)
    if (items.length && !(items.length === 1 && items[0] === word)) {
      ac = { items, i: 0, start: caret - m[2].length, end: caret, ta }
      acEl.replaceChildren(
        ...items.map((n, i) =>
          h('button', {
            type: 'button',
            role: 'option',
            class: i === 0 ? 'on' : '',
            onmousedown: (ev) => {
              ev.preventDefault()
              ac.i = i
              acceptAc()
            },
            html: `<b>${escapeHtml(n.slice(0, word.length))}</b>${escapeHtml(n.slice(word.length))}<span class="ac-args">${escapeHtml((SIGS.get(n) ?? []).join(', '))}</span>`,
          }),
        ),
      )
      acEl.hidden = false
      acEl.style.left = pos.left + 'px'
      acEl.style.top = pos.bottom + 4 + 'px'
      hintEl.hidden = true
      return
    }
  }
  closeAc()
  const call = callAt(before.slice(1))
  if (call) {
    const args = SIGS.get(call.name) ?? []
    const k = Math.min(call.arg, args.length - 1)
    hintEl.innerHTML = `<b>${call.name}</b>(${args.map((a, i) => (i === k || (i === args.length - 1 && call.arg >= args.length && /…/.test(a)) ? `<u>${escapeHtml(a)}</u>` : escapeHtml(a))).join(', ')})`
    hintEl.hidden = false
    hintEl.style.left = pos.left + 'px'
    hintEl.style.top = pos.bottom + 4 + 'px'
  } else hintEl.hidden = true
}

const insideString = (s) => (s.match(/"/g)?.length ?? 0) % 2 === 1

function closeAc() {
  ac = null
  if (acEl) acEl.hidden = true
}

function acceptAc() {
  if (!ac) return
  const { ta, start, end } = ac
  const name = ac.items[ac.i]
  ta.value = ta.value.slice(0, start) + name + '(' + ta.value.slice(end)
  const p = start + name.length + 1
  ta.setSelectionRange(p, p)
  closeAc()
  syncEditors(ta)
  grid.paintOverlays()
  updateAc(ta)
}

// ---------- 键盘 ----------

function onKey(e, ta, where) {
  if (e.isComposing || e.keyCode === 229) return
  const mod = e.metaKey || e.ctrlKey
  const k = e.key
  if (edit) {
    if (ac) {
      if (k === 'ArrowDown' || k === 'ArrowUp') {
        e.preventDefault()
        ac.i = (ac.i + (k === 'ArrowDown' ? 1 : -1) + ac.items.length) % ac.items.length
        ;[...acEl.children].forEach((b, i) => b.classList.toggle('on', i === ac.i))
        return
      }
      if (k === 'Tab' || k === 'Enter') {
        e.preventDefault()
        acceptAc()
        return
      }
      if (k === 'Escape') {
        e.preventDefault()
        closeAc()
        return
      }
    }
    if (k === 'Enter' && (e.altKey || mod)) {
      e.preventDefault()
      const p = ta.selectionStart
      ta.setRangeText('\n', p, ta.selectionEnd, 'end')
      syncEditors(ta)
      return
    }
    if (k === 'Enter') {
      e.preventDefault()
      commitEdit(e.shiftKey ? 'up' : 'down')
      return
    }
    if (k === 'Tab') {
      e.preventDefault()
      commitEdit(e.shiftKey ? 'left' : 'right')
      return
    }
    if (k === 'Escape') {
      e.preventDefault()
      cancelEdit()
      return
    }
    if (k.startsWith('Arrow') && edit.mode === 'enter' && where === 'cell') {
      const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[k]
      if (pointable(ta)) {
        e.preventDefault()
        const base = edit.point?.g ? { r: e.shiftKey ? edit.point.fr : edit.point.g.r1, c: e.shiftKey ? edit.point.fc : edit.point.g.c1 } : { r: edit.r, c: edit.c }
        const anchor = edit.point?.anchor ?? (edit.point?.g ? { r: edit.point.g.r1, c: edit.point.g.c1 } : null)
        const r = clamp(base.r + d[0], 0, MAX_ROWS - 1)
        const c = clamp(base.c + d[1], 0, MAX_COLS - 1)
        if (e.shiftKey && anchor) {
          pointTo({ r1: Math.min(anchor.r, r), c1: Math.min(anchor.c, c), r2: Math.max(anchor.r, r), c2: Math.max(anchor.c, c) }, ta)
          edit.point.anchor = anchor
          edit.point.fr = r
          edit.point.fc = c
        } else {
          pointTo({ r1: r, c1: c, r2: r, c2: c }, ta)
          edit.point.anchor = { r, c }
          edit.point.fr = r
          edit.point.fc = c
        }
        grid.reveal(r, c)
        return
      }
      e.preventDefault()
      commitEdit(null)
      navKey(k, e)
      return
    }
    return
  }
  // ---- 没在编辑 ----
  if (where === 'bar') return
  if (mod && !e.altKey) {
    const kk = k.toLowerCase()
    if (kk === 'z') {
      e.preventDefault()
      e.shiftKey ? redo() : undo()
      return
    }
    if (kk === 'y') {
      e.preventDefault()
      redo()
      return
    }
    if (kk === 'b' && editable()) {
      e.preventDefault()
      toggleStyle('bold')
      return
    }
    if (kk === 'i' && editable()) {
      e.preventDefault()
      toggleStyle('italic')
      return
    }
    if (kk === 'a') {
      e.preventDefault()
      selectAll()
      return
    }
    if (kk === 'd' && editable()) {
      e.preventDefault()
      fillDown()
      return
    }
    if (kk === 'c' || kk === 'x' || kk === 'v') return // 交给 copy / cut / paste 事件
  }
  if (k.startsWith('Arrow') || k === 'Tab' || k === 'PageDown' || k === 'PageUp' || k === 'Home' || k === 'End') {
    e.preventDefault()
    navKey(k, e)
    return
  }
  if (k === 'Enter' || k === 'F2') {
    e.preventDefault()
    if (k === 'Enter' && e.shiftKey) return moveBy(-1, 0, false)
    if (editable()) startEdit('edit')
    else if (k === 'Enter') moveBy(1, 0, false)
    return
  }
  if (k === 'Delete' || k === 'Backspace') {
    e.preventDefault()
    clearSel()
    return
  }
  if (k === 'Escape') {
    copied = null
    grid.paintOverlays()
    return
  }
  if (k === ' ' && e.shiftKey && !mod) {
    e.preventDefault()
    selectRows(sel.r1, sel.r2)
    return
  }
  if (k === ' ' && e.ctrlKey) {
    e.preventDefault()
    selectCols(sel.c1, sel.c2)
    return
  }
}

function navKey(k, e) {
  const mod = e.metaKey || e.ctrlKey
  if (k === 'Tab') {
    if (tabStart === null) tabStart = sel.c
    return moveBy(0, e.shiftKey ? -1 : 1, false)
  }
  tabStart = null
  if (k === 'PageDown' || k === 'PageUp') return moveBy((k === 'PageDown' ? 1 : -1) * grid.pageRows(), 0, e.shiftKey)
  if (k === 'Home') return mod ? setSel(0, 0) : setSel(sel.r, 0, { extend: e.shiftKey })
  if (k === 'End') {
    const { maxRow, maxCol } = usedBounds(sheet())
    return mod ? setSel(Math.max(0, maxRow), Math.max(0, maxCol)) : setSel(sel.r, Math.max(0, maxCol), { extend: e.shiftKey })
  }
  const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[k]
  if (!d) return
  if (mod) return jump(d[0], d[1], e.shiftKey)
  moveBy(d[0], d[1], e.shiftKey)
}

function moveBy(dr, dc, extend) {
  if (extend) {
    if (sel.full === 'col' && dr) return
    if (sel.full === 'row' && dc) return
    return setSel(sel.fr + dr, sel.fc + dc, { extend: true })
  }
  // 从合并的格子里出去：跳过整块
  const m = mergeAt(sheet(), sel.r, sel.c)
  let r = sel.r + dr
  let c = sel.c + dc
  if (m) {
    if (dr > 0) r = m.r2 + 1
    if (dc > 0) c = m.c2 + 1
  }
  setSel(clamp(r, 0, MAX_ROWS - 1), clamp(c, 0, MAX_COLS - 1))
}

/** ⌘ + 方向键：跳到数据的边上（这格和下一格都有值：跳到连续数据的最后一格；否则跳到下一个有值的格子，没有就到边上） */
function jump(dr, dc, extend) {
  const { maxRow, maxCol } = usedBounds(sheet())
  let r = extend ? sel.fr : sel.r
  let c = extend ? sel.fc : sel.c
  const limR = Math.max(maxRow, r)
  const limC = Math.max(maxCol, c)
  const has = (rr, cc) => rr >= 0 && cc >= 0 && engine.node(sid, rr, cc) !== null
  const inside = (rr, cc) => rr >= 0 && cc >= 0 && rr <= limR && cc <= limC
  if (has(r, c) && has(r + dr, c + dc)) {
    while (has(r + dr, c + dc)) {
      r += dr
      c += dc
    }
  } else {
    let rr = r + dr
    let cc = c + dc
    while (inside(rr, cc) && !has(rr, cc)) {
      rr += dr
      cc += dc
    }
    if (inside(rr, cc)) {
      r = rr
      c = cc
    } else {
      if (dr) r = dr < 0 ? 0 : limR
      if (dc) c = dc < 0 ? 0 : limC
    }
  }
  setSel(clamp(r, 0, MAX_ROWS - 1), clamp(c, 0, MAX_COLS - 1), { extend })
}

function fillDown() {
  const g = selRange()
  if (g.r2 <= g.r1) return
  update((wb) => fillRange(sheetById(wb, sid), { r1: g.r1, c1: g.c1, r2: g.r1, c2: g.c2 }, g))
}

// ---------- 鼠标 ----------

function onPointer(kind, hit, ev) {
  if (kind === 'down') {
    closeMenus()
    if (ev.button === 2) return
    if (edit && hit.area === 'cell' && edit.sheet === sid && pointable(document.activeElement === fxTa ? fxTa : editorTa)) {
      ev.preventDefault?.()
      const ta = document.activeElement === fxTa ? fxTa : editorTa
      if (!(edit.point && ta.selectionStart === edit.point.end)) edit.point = null
      pointTo({ r1: hit.r, c1: hit.c, r2: hit.r, c2: hit.c }, ta)
      edit.point.anchor = { r: hit.r, c: hit.c }
      drag = { kind: 'ref', ta }
      return
    }
    if (edit) commitEdit(null)
    ev.preventDefault?.()
    focusGrid()
    if (hit.area === 'all') return selectAll()
    if (hit.area === 'col') {
      drag = { kind: 'col' }
      return selectCols(ev.shiftKey ? sel.ac : hit.c, hit.c, ev.shiftKey)
    }
    if (hit.area === 'row') {
      drag = { kind: 'row' }
      return selectRows(ev.shiftKey ? sel.ar : hit.r, hit.r, ev.shiftKey)
    }
    if (hit.fill && editable()) {
      drag = { kind: 'fill', src: selRange(false) }
      fillTo = { ...drag.src }
      return
    }
    drag = { kind: 'select' }
    if (ev.shiftKey) setSel(hit.r, hit.c, { extend: true, noReveal: true })
    else setSel(hit.r, hit.c, { noReveal: true })
    return
  }
  if (kind === 'move' && drag) {
    if (drag.kind === 'select') setSel(hit.r, hit.c, { extend: true, noReveal: true })
    else if (drag.kind === 'col') selectCols(sel.ac, hit.c, true)
    else if (drag.kind === 'row') selectRows(sel.ar, hit.r, true)
    else if (drag.kind === 'ref') {
      const a = edit?.point?.anchor
      if (a) {
        pointTo({ r1: Math.min(a.r, hit.r), c1: Math.min(a.c, hit.c), r2: Math.max(a.r, hit.r), c2: Math.max(a.c, hit.c) }, drag.ta)
        edit.point.anchor = a
      }
    } else if (drag.kind === 'fill') {
      const s = drag.src
      const dDown = hit.r - s.r2
      const dUp = s.r1 - hit.r
      const dRight = hit.c - s.c2
      const dLeft = s.c1 - hit.c
      const best = Math.max(dDown, dUp, dRight, dLeft)
      if (best <= 0) fillTo = { ...s }
      else if (best === dDown) fillTo = { ...s, r2: hit.r }
      else if (best === dUp) fillTo = { ...s, r1: hit.r }
      else if (best === dRight) fillTo = { ...s, c2: hit.c }
      else fillTo = { ...s, c1: hit.c }
      grid.paintOverlays()
    }
    return
  }
  if (kind === 'up') {
    const d = drag
    drag = null
    if (d?.kind === 'fill') {
      const to = fillTo
      fillTo = null
      const s = d.src
      if (to && (to.r1 !== s.r1 || to.r2 !== s.r2 || to.c1 !== s.c1 || to.c2 !== s.c2)) {
        update((wb) => fillRange(sheetById(wb, sid), s, to))
        sel = { ...sel, r1: to.r1, c1: to.c1, r2: to.r2, c2: to.c2, fr: to.r1 === s.r1 ? to.r2 : to.r1, fc: to.c1 === s.c1 ? to.c2 : to.c1 }
      }
      afterSel()
    } else if (d?.kind === 'ref') d.ta.focus({ preventScroll: true })
    return
  }
  if (kind === 'dbl') {
    if (hit.resize?.axis === 'col' && editable()) return autoFit(hit.resize.i)
    if (hit.area === 'cell' && editable()) {
      setSel(hit.r, hit.c, { noReveal: true })
      startEdit('edit')
    }
    return
  }
  if (kind === 'context') {
    ev.preventDefault()
    if (edit) commitEdit(null)
    if (hit.area === 'cell' && (hit.r < sel.r1 || hit.r > sel.r2 || hit.c < sel.c1 || hit.c > sel.c2)) setSel(hit.r, hit.c, { noReveal: true })
    if (hit.area === 'col' && (hit.c < sel.c1 || hit.c > sel.c2 || sel.full !== 'col')) selectCols(hit.c, hit.c)
    if (hit.area === 'row' && (hit.r < sel.r1 || hit.r > sel.r2 || sel.full !== 'row')) selectRows(hit.r, hit.r)
    contextMenu({ x: ev.clientX, y: ev.clientY }, hit.area)
  }
}

// ---------- 复制粘贴 ----------

function busyElsewhere(e) {
  const a = document.activeElement
  if (edit) return true
  return a && a !== editorTa && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && a !== document.body
}

function clipData() {
  const g = selRange()
  if ((g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1) > 200000) return null
  const sh = sheet()
  const rows = []
  for (let r = g.r1; r <= g.r2; r++) {
    const row = []
    for (let c = g.c1; c <= g.c2; c++) {
      const cell = cellAt(sh, r, c)
      const v = engine.value(sid, r, c)
      row.push({ text: display(v, cell?.s?.fmt, locale(), engine.node(sid, r, c)?.date).text, s: cell?.s })
    }
    rows.push(row)
  }
  return { g, rows, block: copyBlock(sh, g) }
}

function onClipboard(e, kind) {
  if (busyElsewhere(e)) return
  const d = clipData()
  if (!d) return
  e.preventDefault()
  e.clipboardData.setData('text/plain', toTSV(d.rows.map((r) => r.map((x) => x.text))))
  e.clipboardData.setData('text/html', toHTML(d.rows))
  try {
    e.clipboardData.setData(CLIP_MIME, JSON.stringify({ ...d.block, sid }))
  } catch {
    /* 有的浏览器不让写自定义类型 */
  }
  copied = { sheet: sid, g: d.g, cut: kind === 'cut' && editable() }
  grid.paintOverlays()
}

async function copyViaMenu(cut) {
  const d = clipData()
  if (!d) return
  try {
    const text = toTSV(d.rows.map((r) => r.map((x) => x.text)))
    if (window.ClipboardItem) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([toHTML(d.rows)], { type: 'text/html' }) })])
    } else await navigator.clipboard.writeText(text)
    copied = { sheet: sid, g: d.g, cut: cut && editable(), block: d.block }
    grid.paintOverlays()
  } catch {
    toast(`${MOD}C`)
  }
}

function onPaste(e) {
  if (busyElsewhere(e)) return
  e.preventDefault()
  if (!editable()) return
  const dt = e.clipboardData
  let block = null
  const own = dt.getData(CLIP_MIME)
  if (own) {
    try {
      block = JSON.parse(own)
    } catch {
      block = null
    }
  }
  if (!block) {
    const html = dt.getData('text/html')
    const fromHtml = html ? parseHTML(html) : null
    const rows = fromHtml ?? parseTSV(dt.getData('text/plain')).map((r) => r.map((text) => ({ text, s: {} })))
    if (!rows.length) return
    const w = Math.max(...rows.map((r) => r.length))
    block = {
      h: rows.length,
      w,
      cells: rows.map((r) =>
        Array.from({ length: w }, (_, j) => {
          const x = r[j]
          if (!x) return null
          const res = parseInput(x.text, undefined)
          const cell = res.cell ? { ...res.cell } : {}
          if (cell.f !== undefined) cell.f = normalizeFormula(cell.f)
          const s = { ...(x.s ?? {}) }
          if (res.fmt) s.fmt = res.fmt
          if (Object.keys(s).length) cell.s = s
          return Object.keys(cell).length ? cell : null
        }),
      ),
    }
  }
  const g = selRange()
  const cut = copied?.cut && own ? copied : null
  let out = null
  update((wb) => {
    const sh = sheetById(wb, sid)
    if (cut) {
      const src = sheetById(wb, cut.sheet)
      if (src) clearRange(src, cut.g, 'all')
    }
    out = pasteBlock(sh, { r: g.r1, c: g.c1 }, block, g)
  })
  if (cut) copied = null
  if (out) {
    setSel(out.r1, out.c1, { noReveal: true })
    setSel(out.r2, out.c2, { extend: true, noReveal: true })
  }
}

// ---------- 菜单 ----------

let openPop = null
function closeMenus() {
  if (openPop) {
    openPop.remove()
    openPop = null
  }
}

/** 弹出菜单：items = [{ label, kbd, onClick, disabled, checked, sep, html }] */
function menu(at, items, cls = '') {
  closeMenus()
  const pop = h('div', { class: 'k-pop k-menu ' + cls, role: 'menu' })
  for (const it of items) {
    if (it.sep) {
      pop.append(h('hr'))
      continue
    }
    if (it.head) {
      pop.append(h('div', { class: 'menu-head', text: it.head }))
      continue
    }
    const b = h(
      'button',
      {
        type: 'button',
        role: 'menuitem',
        disabled: it.disabled,
        'data-item': it.id,
        onclick: () => {
          closeMenus()
          it.onClick?.()
          if (!edit) focusGrid()
        },
      },
      h('span', { class: 'menu-check', html: it.checked ? I.check : '' }),
      h('span', { class: 'menu-label', text: it.label }),
      it.hint ? h('span', { class: 'menu-hint', text: it.hint }) : null,
      it.kbd ? h('span', { class: 'k-kbd', text: it.kbd }) : null,
    )
    pop.append(b)
  }
  showPop(pop, at)
  pop.addEventListener('keydown', (e) => {
    const bs = [...pop.querySelectorAll('button:not(:disabled)')]
    const i = bs.indexOf(document.activeElement)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length]?.focus()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      closeMenus()
      focusGrid()
    }
  })
  pop.querySelector('button:not(:disabled)')?.focus({ preventScroll: true })
  return pop
}

function showPop(pop, at) {
  document.body.append(pop)
  openPop = pop
  const r = at instanceof Element ? at.getBoundingClientRect() : { left: at.x, bottom: at.y, top: at.y }
  const pw = pop.offsetWidth
  const ph = pop.offsetHeight
  let x = r.left
  let y = r.bottom + 4
  if (x + pw > innerWidth - 8) x = Math.max(8, innerWidth - pw - 8)
  if (y + ph > innerHeight - 8) y = Math.max(8, (r.top ?? y) - ph - 4)
  pop.style.left = x + 'px'
  pop.style.top = y + 'px'
  setTimeout(() => {
    const off = (e) => {
      if (!pop.isConnected) return document.removeEventListener('pointerdown', off, true)
      if (!pop.contains(e.target) && !(at instanceof Element && at.contains(e.target))) {
        closeMenus()
        document.removeEventListener('pointerdown', off, true)
      }
    }
    document.addEventListener('pointerdown', off, true)
  })
}

function fmtSample(fmt) {
  const sample = fmt.startsWith('date') ? 46363 : fmt.startsWith('percent') ? 0.1234 : 1234.56
  if (fmt === 'text') return 'abc'
  return display(sample, fmt, locale()).text
}

function formatMenu(btn) {
  const cur = curStyle().fmt ?? 'general'
  const item = (fmt, label) => ({ label, hint: fmt === 'general' ? '' : fmtSample(fmt), checked: cur === fmt, onClick: () => setFmt(fmt), id: fmt })
  menu(
    btn,
    [
      item('general', tt('fmtGeneral')),
      item('text', tt('fmtText')),
      { sep: true },
      item('number', tt('fmtNumber')),
      item('percent:1', tt('fmtPercent')),
      { sep: true },
      { head: tt('fmtCurrency') },
      ...CURRENCIES.map((c) => item('currency:' + c, c)),
      { sep: true },
      item('date', tt('fmtDate')),
      item('date:long', tt('fmtDateLong')),
      item('date:iso', tt('fmtDateIso')),
    ],
    'menu-fmt',
  )
}

function colorMenu(btn, key) {
  closeMenus()
  const cur = curStyle()[key]
  const list = key === 'color' ? TEXT_COLORS : FILL_COLORS
  const pop = h('div', { class: 'k-pop palette', role: 'menu' })
  pop.append(
    h('button', {
      type: 'button',
      class: 'pal-none',
      text: tt('noColor'),
      onclick: () => {
        closeMenus()
        setColor(key, null)
        focusGrid()
      },
    }),
  )
  const gridEl2 = h('div', { class: 'pal-grid' + (key === 'color' ? ' pal-text' : '') })
  for (const hex of list) {
    const shown = themeColor(hex, theme, key === 'color' ? 'fg' : 'bg')
    gridEl2.append(
      h('button', {
        type: 'button',
        class: 'pal-sw' + (cur === hex ? ' on' : ''),
        title: hex,
        'aria-label': hex,
        'data-color': hex,
        style: key === 'color' ? `color:${shown}` : `background:${shown}`,
        html: key === 'color' ? '<span>A</span>' : '',
        onclick: () => {
          closeMenus()
          setColor(key, hex)
          focusGrid()
        },
      }),
    )
  }
  pop.append(gridEl2)
  showPop(pop, btn)
}

function freezeMenu(btn) {
  const sh = sheet()
  const fr = sh.freeze?.rows ?? 0
  const fc = sh.freeze?.cols ?? 0
  const r = Math.min(sel.r + 1, LIMITS.freezeRows)
  const c = Math.min(sel.c + 1, LIMITS.freezeCols)
  menu(btn, [
    { label: tt('noRows'), checked: !fr, onClick: () => setFreeze(0, undefined), id: 'rows-0' },
    { label: tt('nRows', 1), checked: fr === 1, onClick: () => setFreeze(1, undefined), id: 'rows-1' },
    { label: tt('nRows', 2), checked: fr === 2, onClick: () => setFreeze(2, undefined), id: 'rows-2' },
    r > 2 ? { label: tt('upToRow', r), checked: fr === r, onClick: () => setFreeze(r, undefined), id: 'rows-n' } : null,
    { sep: true },
    { label: tt('noCols'), checked: !fc, onClick: () => setFreeze(undefined, 0), id: 'cols-0' },
    { label: tt('nCols', 1), checked: fc === 1, onClick: () => setFreeze(undefined, 1), id: 'cols-1' },
    { label: tt('nCols', 2), checked: fc === 2, onClick: () => setFreeze(undefined, 2), id: 'cols-2' },
    c > 2 ? { label: tt('upToCol', cn(c - 1)), checked: fc === c, onClick: () => setFreeze(undefined, c), id: 'cols-n' } : null,
  ].filter(Boolean))
}

function rowColItems() {
  const nr = sel.r2 - sel.r1 + 1
  const nc = sel.c2 - sel.c1 + 1
  const rowsLabel = sel.r1 === sel.r2 ? String(sel.r1 + 1) : `${sel.r1 + 1}–${sel.r2 + 1}`
  const colsLabel = sel.c1 === sel.c2 ? cn(sel.c1) : `${cn(sel.c1)}–${cn(Math.min(sel.c2, MAX_COLS - 1))}`
  const rowsOk = sel.full !== 'col' && sel.full !== 'all' && nr <= 1000
  const colsOk = sel.full !== 'row' && sel.full !== 'all' && nc <= 100
  return [
    { label: tt('insAbove', nr), onClick: () => insertAxis('row', true), disabled: !rowsOk, id: 'ins-above' },
    { label: tt('insBelow', nr), onClick: () => insertAxis('row', false), disabled: !rowsOk, id: 'ins-below' },
    { label: tt('insLeft', nc), onClick: () => insertAxis('col', true), disabled: !colsOk, id: 'ins-left' },
    { label: tt('insRight', nc), onClick: () => insertAxis('col', false), disabled: !colsOk, id: 'ins-right' },
    { sep: true },
    { label: tt('delRows', rowsLabel), onClick: () => deleteAxis('row'), disabled: !rowsOk, id: 'del-rows' },
    { label: tt('delCols', colsLabel), onClick: () => deleteAxis('col'), disabled: !colsOk, id: 'del-cols' },
  ]
}

function rowsMenu(btn) {
  menu(btn, rowColItems())
}

function sortItems() {
  const x = cn(sel.c)
  const fr = sheet().freeze?.rows ?? 0
  const multi = sel.r2 > sel.r1 && !sel.full
  return [
    { label: tt('sortSheetAsc', x), onClick: () => sortBy('asc', false), id: 'sort-asc', hint: fr ? tt('sortNote', fr) : '' },
    { label: tt('sortSheetDesc', x), onClick: () => sortBy('desc', false), id: 'sort-desc' },
    multi ? { sep: true } : null,
    multi ? { label: tt('sortRangeAsc', x), onClick: () => sortBy('asc', true), id: 'sort-range-asc' } : null,
    multi ? { label: tt('sortRangeDesc', x), onClick: () => sortBy('desc', true), id: 'sort-range-desc' } : null,
  ].filter(Boolean)
}

function sortMenu(btn) {
  menu(btn, sortItems())
}

function exportMenu(btn) {
  menu(btn, [
    { label: tt('exportXlsx'), onClick: () => exportXlsx(), id: 'xlsx' },
    { label: tt('exportCsv'), onClick: () => exportCsv(), id: 'csv' },
  ])
}

function contextMenu(at, area) {
  const ro = !editable()
  const items = [
    !ro ? { label: tt('cut'), kbd: `${MOD}X`, onClick: () => copyViaMenu(true), id: 'cut' } : null,
    { label: tt('copy'), kbd: `${MOD}C`, onClick: () => copyViaMenu(false), id: 'copy' },
    !ro ? { label: tt('paste'), kbd: `${MOD}V`, onClick: () => toast(tt('pasteHint')), id: 'paste' } : null,
  ].filter(Boolean)
  if (!ro) {
    items.push({ sep: true }, ...rowColItems())
    if (area === 'col') items.push({ label: tt('autoFit'), onClick: () => autoFit(sel.c), id: 'autofit' })
    items.push({ sep: true }, ...sortItems().slice(0, 2), { sep: true }, { label: tt('clear'), kbd: isMac ? '⌫' : 'Del', onClick: clearSel, id: 'clear' })
  }
  menu(at, items, 'menu-ctx')
}

// ---------- 工具栏状态、编辑栏、旁边的统计 ----------

function paintToolbarState() {
  if (!tbEl || !editable() || !doc) return
  const s = curStyle()
  const set = (cmd, on) => {
    const b = tbEl.querySelector(`[data-cmd="${cmd}"]`)
    if (b) b.setAttribute('aria-pressed', on ? 'true' : 'false')
  }
  set('bold', s.bold)
  set('italic', s.italic)
  set('wrap', s.wrap)
  const kind = engine.node(sid, sel.r, sel.c)
  const d = display(kind?.value ?? null, s.fmt, locale(), kind?.date)
  const al = s.align ?? defaultAlign(d.kind)
  set('align-left', s.align === 'left' || (!s.align && al === 'left'))
  set('align-center', al === 'center')
  set('align-right', al === 'right')
  const m = mergeAt(sheet(), sel.r, sel.c)
  set('merge', !!m)
  const u = tbEl.querySelector('[data-cmd="undo"]')
  const r = tbEl.querySelector('[data-cmd="redo"]')
  if (u) u.disabled = !doc.canUndo
  if (r) r.disabled = !doc.canRedo
  const f = parseFmt(s.fmt)
  const lbl = tbEl.querySelector('.tb-fmt-label')
  if (lbl)
    lbl.textContent =
      f.kind === 'general'
        ? '123'
        : f.kind === 'number'
          ? '0.' + '0'.repeat(f.digits || 0)
          : f.kind === 'percent'
            ? '%'
            : f.kind === 'currency'
              ? f.currency
              : f.kind === 'date'
                ? tt('fmtDate')
                : 'Tt'
  for (const k of ['color', 'bg']) {
    const bar = tbEl.querySelector(`[data-cmd="${k}"] .swatch-bar`)
    if (bar) bar.style.background = s[k] ? themeColor(s[k], theme, k === 'color' ? 'fg' : 'bg') : 'transparent'
  }
}

function paintFx() {
  if (!nameBox || !doc) return
  const multi = sel.r1 !== sel.r2 || sel.c1 !== sel.c2
  if (document.activeElement !== nameBox) {
    if (sel.full === 'all') nameBox.value = sheet().name
    else if (sel.full === 'col') nameBox.value = `${cn(sel.c1)}:${cn(sel.c2)}`
    else if (sel.full === 'row') nameBox.value = `${sel.r1 + 1}:${sel.r2 + 1}`
    else nameBox.value = multi && !drag ? rangeStr(sel) : addr(sel.r, sel.c)
  }
  if (edit) return
  const cell = cellAt(sheet(), sel.r, sel.c)
  fxTa.value = editText(cell, engine.value(sid, sel.r, sel.c))
  fxHl.innerHTML = highlight(fxTa.value) + '​'
  const node = engine.node(sid, sel.r, sel.c)
  const v = node?.value
  const err = v && typeof v === 'object' && v.code
  fxEl.dataset.err = err ? t(S.err[v.code] ?? { zh: v.code, en: v.code }) + (node.perr ? ` (${node.perr})` : '') : ''
  fxEl.title = fxEl.dataset.err
}

function paintSide() {
  if (!sideEl) return
  const g = selRange()
  if (g.r1 === g.r2 && g.c1 === g.c2) {
    sideEl.textContent = ''
    return
  }
  let sum = 0
  let nums = 0
  let count = 0
  for (const [r, c] of cellsIn(sheet(), g)) {
    const v = engine.value(sid, r, c)
    if (v === null || v === '') continue
    count++
    if (typeof v === 'number') {
      sum += v
      nums++
    }
  }
  // 公式格子不一定在 cells 里有值以外的东西：cellsIn 已经包含了公式格子
  const fmt = (x) => display(x, curStyle().fmt && !curStyle().fmt.startsWith('date') && curStyle().fmt !== 'text' ? curStyle().fmt : 'number', locale()).text
  sideEl.textContent = nums ? `${tt('sum')} ${fmt(sum)} · ${tt('avg')} ${fmt(sum / nums)} · ${tt('count')} ${count}` : count ? `${tt('count')} ${count}` : ''
}

// ---------- 工作表标签 ----------

let tabDrag = null
let tabRenaming = false
let tabsDirty = false
/** 鼠标正按在标签栏上：这时重画会把按下的那个元素换掉，松手时浏览器就不发 click 了（别人的在线状态、新版本随时会让标签栏重画） */
let tabPress = false
function renderTabs() {
  if (!tabsEl) return
  // 正在拖标签、正在改表名：先不重画（不然拖着的元素、输入框被换掉），完了再补画
  if (tabDrag?.moved || tabRenaming || tabPress) {
    tabsDirty = true
    return
  }
  tabsDirty = false
  const ro = !editable()
  const list = h('div', { class: 'tab-list', role: 'tablist' })
  const peerBy = new Map()
  for (const p of peers) if (p.data?.sheet) (peerBy.get(p.data.sheet) ?? peerBy.set(p.data.sheet, []).get(p.data.sheet)).push(p)
  for (const s of doc.data.sheets) {
    const on = s.id === sid
    const dots = (peerBy.get(s.id) ?? []).slice(0, 4).map((p) => h('i', { class: 'tab-dot', style: `background:${colorOf(p.person.id)}`, title: p.person.name }))
    const tab = h(
      'button',
      {
        class: 'tab' + (on ? ' on' : ''),
        type: 'button',
        role: 'tab',
        'aria-selected': on ? 'true' : 'false',
        'data-id': s.id,
        title: s.name,
      },
      h('span', { class: 'tab-name', text: s.name }),
      dots.length ? h('span', { class: 'tab-dots' }, dots) : null,
      on && !ro ? h('span', { class: 'tab-caret', html: I.caret, 'data-act': 'menu' }) : null,
    )
    tab.addEventListener('click', (e) => {
      if (tabDrag?.moved) return
      if (e.target.closest('[data-act="menu"]')) return tabMenu(tab, s.id)
      if (!on) openSheet(s.id)
      focusGrid()
    })
    tab.addEventListener('dblclick', () => !ro && renameTab(tab, s.id))
    tab.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      if (ro) return
      if (!on) openSheet(s.id)
      tabMenu({ x: e.clientX, y: e.clientY }, s.id)
    })
    if (!ro) tab.addEventListener('pointerdown', (e) => startTabDrag(e, tab, s.id, list))
    list.append(tab)
  }
  sideEl = h('div', { class: 'tab-side' })
  tabsEl.replaceChildren(
    ...[
      !ro && h('button', { class: 'k-icon-btn tab-add', type: 'button', title: tt('addSheet'), 'aria-label': tt('addSheet'), 'data-cmd': 'add-sheet', html: I.plus, onclick: () => newSheet() }),
      h('button', { class: 'k-icon-btn tab-all', type: 'button', title: tt('allSheets'), 'aria-label': tt('allSheets'), html: I.menu, onclick: (e) => allSheetsMenu(e.currentTarget) }),
      list,
      sideEl,
    ].filter(Boolean),
  )
  paintSide()
  list.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function allSheetsMenu(btn) {
  menu(
    btn,
    doc.data.sheets.map((s) => ({ label: s.name, checked: s.id === sid, onClick: () => openSheet(s.id) })),
  )
}

function newSheet() {
  if (doc.data.sheets.length >= LIMITS.sheets) return toast(tt('tooManySheets'), 'error')
  let id = null
  update((wb) => {
    const n = wb.sheets.length + 1
    let name = tt('sheetBase') + n
    for (let i = n; wb.sheets.some((s) => s.name.toLowerCase() === name.toLowerCase()); i++) name = tt('sheetBase') + (i + 1)
    id = addSheet(wb, name, sid)?.id
  })
  if (id) openSheet(id)
}

function tabMenu(at, id) {
  const i = doc.data.sheets.findIndex((s) => s.id === id)
  const n = doc.data.sheets.length
  menu(at, [
    { label: tt('rename'), onClick: () => renameTab(tabsEl.querySelector(`.tab[data-id="${id}"]`), id), id: 'rename' },
    {
      label: tt('duplicate'),
      onClick: () => {
        let nid = null
        update((wb) => {
          nid = duplicateSheet(wb, id, tt('copySuffix'))?.id
        })
        if (nid) openSheet(nid)
      },
      id: 'duplicate',
      disabled: n >= LIMITS.sheets,
    },
    { sep: true },
    { label: tt('moveLeft'), onClick: () => update((wb) => moveSheet(wb, id, i - 1)), disabled: i === 0, id: 'left' },
    { label: tt('moveRight'), onClick: () => update((wb) => moveSheet(wb, id, i + 1)), disabled: i === n - 1, id: 'right' },
    { sep: true },
    {
      label: tt('deleteSheet'),
      onClick: () => {
        if (n <= 1) return toast(tt('lastSheet'), 'error')
        update((wb) => deleteSheet(wb, id))
      },
      disabled: n <= 1,
      id: 'delete',
    },
  ])
}

function renameTab(tab, id) {
  if (!tab) return
  const sh = sheetById(doc.data, id)
  if (!sh || tabRenaming) return
  const input = h('input', { class: 'tab-input', value: sh.name, maxlength: '31', spellcheck: 'false', 'aria-label': tt('rename') })
  const nameEl = tab.querySelector('.tab-name')
  nameEl.replaceWith(input)
  input.style.width = Math.max(60, textWidth(sh.name) + 24) + 'px'
  input.focus()
  input.select()
  let done = false
  tabRenaming = true
  const finish = (save) => {
    if (done) return
    done = true
    tabRenaming = false
    const v = input.value.trim()
    if (save && v !== sh.name) {
      const bad = validSheetName(doc.data, v, id)
      if (bad) toast(tt({ empty: 'nameEmpty', long: 'nameLong', chars: 'nameChars', taken: 'nameTaken' }[bad]), 'error')
      else update((wb) => renameSheet(wb, id, v))
    }
    renderTabs()
    focusGrid()
  }
  input.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') finish(true)
    else if (e.key === 'Escape') finish(false)
  })
  input.addEventListener('input', () => (input.style.width = Math.max(60, textWidth(input.value) + 24) + 'px'))
  input.addEventListener('blur', () => finish(true))
  input.addEventListener('pointerdown', (e) => e.stopPropagation())
  input.addEventListener('click', (e) => e.stopPropagation())
}

function startTabDrag(e, tab, id, list) {
  if (e.button !== 0 || e.target.closest('input, [data-act]')) return
  const x0 = e.clientX
  tabDrag = { id, moved: false }
  let mark = null
  let to = -1
  const move = (ev) => {
    if (!tabDrag) return
    if (!tabDrag.moved && Math.abs(ev.clientX - x0) < 5) return
    tabDrag.moved = true
    tab.classList.add('dragging')
    list = tabsEl.querySelector('.tab-list') ?? list
    const tabs = [...list.querySelectorAll('.tab')]
    to = tabs.length
    for (let i = 0; i < tabs.length; i++) {
      const r = tabs[i].getBoundingClientRect()
      if (ev.clientX < r.left + r.width / 2) {
        to = i
        break
      }
    }
    if (!mark || mark.parentNode !== list) {
      mark?.remove()
      mark = list.appendChild(h('i', { class: 'tab-mark' }))
    }
    const ref = tabs[to] ?? tabs[tabs.length - 1]
    const rr = ref.getBoundingClientRect()
    const lr = list.getBoundingClientRect()
    mark.style.left = (to < tabs.length ? rr.left : rr.right) - lr.left + list.scrollLeft - 1 + 'px'
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    const d = tabDrag
    mark?.remove()
    tab.classList.remove('dragging')
    if (d?.moved && to >= 0) {
      const from = doc.data.sheets.findIndex((s) => s.id === id)
      const dest = to > from ? to - 1 : to
      if (dest !== from) update((wb) => moveSheet(wb, id, dest))
    }
    setTimeout(() => {
      tabDrag = null
      if (tabsDirty) {
        tabsDirty = false
        renderTabs()
      }
    }, 0)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

// ---------- 多人 ----------

function setupRoom() {
  const room = caps.room
  if (!room) return
  room.onPeers((list) => {
    peers = list.filter((p) => p.conn !== room.self.conn)
    grid.paintOverlays()
    renderTabs()
  })
  sendPresence()
}

function sendPresence() {
  const room = caps?.room
  if (!room) return
  try {
    room.setPresence({ sheet: sid, act: addr(sel.r, sel.c), sel: sel.full ? addr(sel.r, sel.c) : rangeStr(sel), edit: !!edit })
  } catch {
    /* 掉线时忽略 */
  }
}

// ---------- 导出 ----------

function fileBase() {
  const name = (doc.data.title || info.artifact.title || 'workbook').trim()
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 100) || 'workbook'
}

async function exportCsv() {
  await doc.flush().catch(() => {})
  const sh = sheet()
  const { maxRow, maxCol } = usedBounds(sh)
  const rows = []
  for (let r = 0; r <= maxRow; r++) {
    const row = []
    for (let c = 0; c <= maxCol; c++) {
      const node = engine.node(sid, r, c)
      const v = node ? node.value : null
      const cell = sh.cells[addr(r, c)]
      const f = parseFmt(cell?.s?.fmt)
      if (v === null) row.push('')
      else if (typeof v === 'number') row.push(f.kind === 'date' || (node.date && f.kind === 'general') ? isoOf(v) : numStr(v))
      else if (typeof v === 'boolean') row.push(v ? 'TRUE' : 'FALSE')
      else if (typeof v === 'object') row.push(v.code)
      else row.push(String(v))
    }
    rows.push(row)
  }
  const name = `${fileBase()} - ${sh.name}.csv`
  try {
    await download(caps, new Blob([toCSV(rows)], { type: 'text/csv;charset=utf-8' }), name, 'text/csv')
    toast(tt('exported', name))
  } catch (e) {
    if (e?.code !== 'not_granted') toast(String(e?.message ?? e), 'error')
  }
}

async function exportXlsx() {
  await doc.flush().catch(() => {})
  const bytes = writeXlsx(doc.data, engine, { locale: locale() })
  const name = `${fileBase()}.xlsx`
  try {
    await download(caps, new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    toast(tt('exported', name))
  } catch (e) {
    if (e?.code !== 'not_granted') toast(String(e?.message ?? e), 'error')
  }
}

start()
