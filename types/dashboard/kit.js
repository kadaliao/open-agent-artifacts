// 内置类型共用的工具（docs/m4-contract.md §1.2）：连上宿主、两种语言、内容文件的协同编辑（自动保存、冲突时三方合并、
// 别人的新版本合进来、撤销重做）、三方合并、编号、只存不压的 zip、下载、提示条、保存状态。
// 源文件在 packages/type-kit/src/，`node scripts/type-kit.mjs` 复制成 types/<id>/kit.js：不要在类型里改这份拷贝。
// 不依赖任何包；在沙箱页面里跑（不透明源），只通过 window.oaa 和宿主说话。

// ---------- 语言 ----------

let LANG = /^zh/i.test((typeof navigator !== 'undefined' && navigator.language) || '') ? 'zh' : 'en'
const langCbs = new Set()

function setLang(l) {
  if ((l !== 'zh' && l !== 'en') || l === LANG) return
  LANG = l
  for (const cb of langCbs) cb(l)
}

/** 当前界面语言：'zh' | 'en' */
export const getLang = () => LANG

/** 文案：t({ zh: '保存', en: 'Save' })。只给一种时两种语言都用它；字符串原样返回。 */
export function t(text) {
  if (text == null) return ''
  if (typeof text === 'string') return text
  return text[LANG] ?? text.en ?? text.zh ?? ''
}

/** 宿主切换语言时回调（boot 之后才会有）。返回取消函数。 */
export function onLang(cb) {
  langCbs.add(cb)
  return () => void langCbs.delete(cb)
}

// ---------- 启动 ----------

/**
 * 连上宿主、拿能力。caps 里的能力都会 oaa.use()；拿不到的是 null。
 * 不在宿主里（直接打开了内容地址）时 reject（OaaError 'unavailable'）。
 */
export async function boot(caps = []) {
  const oaa = typeof window !== 'undefined' ? window.oaa : undefined
  if (!oaa) throw Object.assign(new Error('window.oaa is missing'), { code: 'unavailable' })
  const info = await oaa.ready
  setLang(info.lang)
  oaa.on('lang', setLang)
  const got = {}
  await Promise.all(caps.map(async (n) => (got[n] = await oaa.use(n))))
  return { oaa, info, lang: LANG, caps: got }
}

// ---------- 比较、复制 ----------

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)

/** 深比较（JSON 能表示的值；对象键的顺序不算） */
export function equal(a, b) {
  if (a === b) return true
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!equal(a[i], b[i])) return false
    return true
  }
  if (Array.isArray(b)) return false
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  for (const k of ka) if (!Object.prototype.hasOwnProperty.call(b, k) || !equal(a[k], b[k])) return false
  return true
}

const clone = (x) => (x === undefined ? undefined : typeof structuredClone === 'function' ? structuredClone(x) : JSON.parse(JSON.stringify(x)))

// ---------- 三方合并 ----------

const idOf = (x) => (isObj(x) && (typeof x.id === 'string' || typeof x.id === 'number') ? String(x.id) : null)

/** 数组里都是带 id 的对象、id 不重复 */
function idArray(a) {
  if (!Array.isArray(a)) return false
  const seen = new Set()
  for (const x of a) {
    const id = idOf(x)
    if (id === null || seen.has(id)) return false
    seen.add(id)
  }
  return true
}

const byId = (a) => new Map((Array.isArray(a) ? a : []).map((x) => [idOf(x), x]))

/** x 里同时在 base 里的那些 id，相对顺序和 base 不一样 */
function reordered(base, x) {
  const inX = new Set(x.map(idOf))
  const b = base.map(idOf).filter((id) => inX.has(id))
  const inB = new Set(b)
  const xs = x.map(idOf).filter((id) => inB.has(id))
  return b.some((id, i) => id !== xs[i])
}

function mergeById(base, mine, theirs) {
  const B = byId(base)
  const M = byId(mine)
  const T = byId(theirs)
  // 留下哪些、各自合并成什么：改了的赢过删了的（不丢东西）
  const kept = new Map()
  for (const id of new Set([...T.keys(), ...M.keys()])) {
    const inB = B.has(id)
    const inM = M.has(id)
    const inT = T.has(id)
    if (inM && inT) kept.set(id, merge3(B.get(id), M.get(id), T.get(id)))
    else if (inT) {
      // 我这边没有：我删的（他们没改就删掉）或者是他们新加的
      if (!inB || !equal(T.get(id), B.get(id))) kept.set(id, T.get(id))
    } else {
      // 他们那边没有：他们删的（我没改就删掉）或者是我新加的
      if (!inB || !equal(M.get(id), B.get(id))) kept.set(id, M.get(id))
    }
  }
  // 顺序：只有我调过顺序就按我的，否则按他们的；另一边多出来的插在它在自己那边的下一个元素前面（后面没有了就放最后）
  const baseArr = Array.isArray(base) ? base : []
  const mineFirst = baseArr.length > 0 && reordered(baseArr, mine) && !reordered(baseArr, theirs)
  const [primary, secondary] = mineFirst ? [mine, theirs] : [theirs, mine]
  const out = []
  const placed = new Set()
  for (const x of primary) {
    const id = idOf(x)
    if (kept.has(id) && !placed.has(id)) {
      out.push(id)
      placed.add(id)
    }
  }
  const ids = secondary.map(idOf)
  ids.forEach((id, i) => {
    if (!kept.has(id) || placed.has(id)) return
    const next = ids.slice(i + 1).find((n) => placed.has(n))
    out.splice(next === undefined ? out.length : out.indexOf(next), 0, id)
    placed.add(id)
  })
  return out.map((id) => kept.get(id))
}

/**
 * 三方合并（base 是双方共同的起点）：
 * - 只有一边改了：用改了的那边；两边改成一样：用它。
 * - 都是对象：按键递归（一边删了键、另一边改了它的值：留改了的）；键的顺序以 theirs 为准，mine 新加的跟在后面。
 * - 都是元素带 id 的数组：按 id 合（双方各自的增、删、改都留，改了的赢过删了的）；顺序见 mergeById。
 * - 其余（数字、字符串、没有 id 的数组……）两边都改了：mine 赢。
 * undefined 表示“没有这个键 / 元素”。
 */
export function merge3(base, mine, theirs) {
  if (equal(mine, theirs)) return theirs
  if (equal(mine, base)) return theirs
  if (equal(theirs, base)) return mine
  if (mine === undefined) return theirs // 我删了、他们改了：留他们改的
  if (theirs === undefined) return mine
  if (isObj(mine) && isObj(theirs)) {
    const b = isObj(base) ? base : {}
    const out = {}
    for (const k of [...Object.keys(theirs), ...Object.keys(mine).filter((k) => !(k in theirs))]) {
      const v = merge3(b[k], mine[k], theirs[k])
      if (v !== undefined) out[k] = v
    }
    return out
  }
  if (idArray(mine) && idArray(theirs) && (base === undefined || idArray(base))) return mergeById(base, mine, theirs)
  return mine
}

// ---------- 内容文件的协同编辑 ----------

/**
 * 宿主给不了 content 能力时（0.6 以前的服务器上的公开链接、不在应用里打开）的替身：和 content 能力同样的形状，只读。
 * 内容文件和类型的页面在同一个作品地址下，用相对路径直接取（docs/m3-contract.md：页面退回用相对路径 fetch 内容文件）。
 * 交给 liveDoc 就得到一份只读文档（status 是 'readonly'，改了也不存）。version 给宿主说的版本号（info.artifact.version）。
 * 内容地址绑着打开时的那一版，它不知道有没有新版本：onVersion 从来不调。0.6 起公开链接有只读的 content 能力
 * （宿主经 `/s/{token}/_/content/…` 读最新版，发了新版本 onVersion 会来），页面用 `caps.content ?? fileContent(…)` 就都对。
 */
export function fileContent(version = 0) {
  return {
    version,
    editable: false,
    async read(path) {
      const r = await fetch(String(path).replace(/^\/+/, ''))
      if (!r.ok) throw Object.assign(new Error(`${path}: HTTP ${r.status}`), { code: 'not_found' })
      return r.text()
    },
    async list() {
      return []
    },
    async save() {
      throw Object.assign(new Error('read only'), { code: 'read_only' })
    },
    onVersion() {
      return () => {}
    },
  }
}

/**
 * 打开一个内容文件：本地先改、自动保存；冲突时读最新版、三方合并、再存；别人存了新版本时合进来；撤销重做只管自己的改动。
 * opts.path 必填（类型的主内容文件，如 'content/board.json'）。
 */
export async function liveDoc(content, opts) {
  if (!content) throw new Error('liveDoc needs the content capability')
  const path = opts?.path
  if (!path) throw new Error('liveDoc needs opts.path')
  const parse = opts.parse ?? JSON.parse
  const serialize = opts.serialize ?? ((d) => JSON.stringify(d, null, 2) + '\n')
  const merge = opts.merge ?? merge3
  const debounce = opts.debounce ?? 800
  const maxWait = opts.maxWait ?? 3000
  const maxUndo = opts.maxUndo ?? 200
  const groupMs = opts.groupMs ?? 600

  let base = parse(await content.read(path)) // 和服务器上 version 这一版一样的内容
  let version = content.version
  let data = base
  let status = content.editable ? 'saved' : 'readonly'
  let lastError = null
  let timer = null
  let firstDirtyAt = 0
  let chain = Promise.resolve() // 保存和合并别人的版本排队做，不交错
  const own = new Set() // 自己存出来的版本号：onVersion 来了不重读
  const changeCbs = new Set()
  const statusCbs = new Set()
  // 撤销：每一步记 [改之前, 改之后]；撤销 = 把“改之后 → 改之前”这一步合进当前内容（别人的改动不受影响）
  const undos = []
  const redos = []
  let lastGroup = null
  let lastGroupAt = 0

  const emit = (cause) => {
    for (const cb of changeCbs) cb(data, cause)
  }
  const setStatus = (s, err) => {
    lastError = err ?? null
    if (s === status && !err) return
    status = s
    for (const cb of statusCbs) cb(s, err)
  }
  const dirty = () => serialize(data) !== serialize(base)
  const queue = (fn) => (chain = chain.then(fn, fn))

  function schedule() {
    if (!content.editable) return
    if (timer) clearTimeout(timer)
    const now = Date.now()
    if (!firstDirtyAt) firstDirtyAt = now
    const wait = Math.max(0, Math.min(debounce, firstDirtyAt + maxWait - now))
    timer = setTimeout(() => {
      timer = null
      queue(saveNow)
    }, wait)
  }

  async function saveNow() {
    if (!content.editable) return
    firstDirtyAt = 0
    if (!dirty()) {
      if (status !== 'error') setStatus('saved')
      return
    }
    setStatus('saving')
    for (let attempt = 0; attempt < 5; attempt++) {
      const sent = data
      try {
        const r = await content.save([{ path, content: serialize(sent) }])
        own.add(r.version)
        version = r.version
        base = sent
        if (data !== sent && dirty()) {
          setStatus('dirty')
          schedule()
        } else setStatus('saved')
        return
      } catch (e) {
        if (e?.code !== 'conflict') {
          setStatus('error', e)
          return
        }
        await pull() // 读最新版、合进来，再存
      }
    }
    setStatus('error', Object.assign(new Error('too many conflicting saves'), { code: 'conflict' }))
  }

  /** 读服务器上最新的版本，和本地没存的改动合并 */
  async function pull() {
    const theirs = parse(await content.read(path))
    const v = content.version
    if (v <= version && equal(theirs, base)) return
    const before = data
    // 只读的人本地的改动存不上，直接用新版本
    data = content.editable && dirty() ? merge(base, data, theirs) : theirs
    base = theirs
    version = Math.max(version, v)
    if (!equal(before, data)) emit('remote')
  }

  content.onVersion?.(({ version: v }) => {
    if (own.has(v) || v <= version) return
    queue(async () => {
      if (v <= version) return
      try {
        await pull()
      } catch (e) {
        setStatus('error', e)
        return
      }
      if (dirty()) {
        setStatus('dirty')
        schedule()
      }
    })
  })

  const flush = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    return queue(saveNow)
  }
  if (typeof window !== 'undefined' && content.editable) {
    window.addEventListener('pagehide', () => void flush())
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void flush())
  }

  function commit(next, record) {
    const prev = data
    if (equal(prev, next)) return
    data = next
    if (record) {
      const now = Date.now()
      const g = record.group
      if (g && g === lastGroup && now - lastGroupAt < groupMs && undos.length) undos[undos.length - 1][1] = next
      else {
        undos.push([prev, next])
        if (undos.length > maxUndo) undos.shift()
      }
      lastGroup = g ?? null
      lastGroupAt = now
      redos.length = 0
    }
    emit('local')
    if (content.editable) {
      setStatus('dirty')
      schedule()
    }
  }

  return {
    get data() {
      return data
    },
    get editable() {
      return !!content.editable
    },
    get version() {
      return version
    },
    get status() {
      return status
    },
    get error() {
      return lastError
    },
    get canUndo() {
      return undos.length > 0
    },
    get canRedo() {
      return redos.length > 0
    },
    /** 在 data 的副本上改：fn 直接改 draft，返回值不管（箭头函数顺手返回了什么也不会把文档换掉；整个换掉用 replace）。
     *  opts.group：同一组连续的改动（打字、拖动）撤销时算一步；opts.flush：马上存，不等防抖（拖完、松手这类别人该尽快看到的改动） */
    update(fn, o) {
      const draft = clone(data)
      fn(draft)
      commit(draft, { group: o?.group })
      if (o?.flush && content.editable) void flush()
    },
    replace(next, o) {
      commit(clone(next), { group: o?.group })
      if (o?.flush && content.editable) void flush()
    },
    undo() {
      const step = undos.pop()
      if (!step) return false
      redos.push(step)
      lastGroup = null
      commit(merge3(step[1], step[0], data), null)
      return true
    },
    redo() {
      const step = redos.pop()
      if (!step) return false
      undos.push(step)
      lastGroup = null
      commit(merge3(step[0], step[1], data), null)
      return true
    },
    flush,
    onChange(cb) {
      changeCbs.add(cb)
      return () => void changeCbs.delete(cb)
    },
    onStatus(cb) {
      statusCbs.add(cb)
      return () => void statusCbs.delete(cb)
    },
  }
}

// ---------- 编号 ----------

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

/** 8 位 [A-Za-z0-9]，可加前缀 */
export function uid(prefix = '') {
  const b = new Uint8Array(8)
  crypto.getRandomValues(b)
  let s = ''
  for (const x of b) s += ALPHA[x % 62]
  return prefix + s
}

// ---------- zip（只存不压：PPTX、XLSX 这类 Office 文件够用） ----------

let CRC = null
function crc32(d) {
  if (!CRC) {
    CRC = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      CRC[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** files: [{ name, data: Uint8Array | string }] → zip 文件的字节（方法 0、UTF-8 文件名） */
export function zip(files) {
  const enc = new TextEncoder()
  const parts = []
  const central = []
  let offset = 0
  for (const f of files) {
    const name = enc.encode(f.name)
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data
    const crc = crc32(data)
    const local = new Uint8Array(30 + name.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0x0800, true)
    lv.setUint16(8, 0, true)
    lv.setUint16(10, 0, true)
    lv.setUint16(12, 0x21, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, data.length, true)
    lv.setUint32(22, data.length, true)
    lv.setUint16(26, name.length, true)
    lv.setUint16(28, 0, true)
    local.set(name, 30)
    const head = new Uint8Array(46 + name.length)
    const cv = new DataView(head.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, 0, true)
    cv.setUint16(14, 0x21, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, data.length, true)
    cv.setUint32(24, data.length, true)
    cv.setUint16(28, name.length, true)
    cv.setUint32(42, offset, true)
    head.set(name, 46)
    parts.push(local, data)
    central.push(head)
    offset += local.length + data.length
  }
  const size = central.reduce((n, c) => n + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, size, true)
  ev.setUint32(16, offset, true)
  const out = new Uint8Array(offset + size + 22)
  let at = 0
  for (const p of [...parts, ...central, end]) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** XML 文本转义（写 Office 文件用） */
export const xml = (s) =>
  String(s ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

// ---------- 下载、提示条、保存状态 ----------

/**
 * 存一个文件到看的人的电脑：用 downloads 能力（沙箱里不能直接 <a download>）。
 * caps 是 boot() 给的 caps；没有 downloads 时提示并 reject。
 */
export async function download(caps, data, filename, mime) {
  const d = caps?.downloads
  if (!d) {
    toast(t({ zh: '这里不能下载文件', en: 'Downloads are not available here' }), 'error')
    throw Object.assign(new Error('downloads not available'), { code: 'not_granted' })
  }
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' })
  await d.save(blob, filename, mime)
}

let toastBox = null
/** 页面底部的提示条，3 秒后消失 */
export function toast(text, kind = 'info') {
  if (typeof document === 'undefined') return
  if (!toastBox || !toastBox.isConnected) {
    toastBox = document.createElement('div')
    toastBox.className = 'k-toasts'
    toastBox.setAttribute('role', 'status')
    toastBox.setAttribute('aria-live', 'polite')
    document.body.appendChild(toastBox)
  }
  const el = document.createElement('div')
  el.className = 'k-toast' + (kind === 'error' ? ' k-toast-error' : '')
  el.textContent = text
  toastBox.appendChild(el)
  setTimeout(() => el.remove(), kind === 'error' ? 6000 : 3000)
}

const STATUS = {
  saved: { zh: '已保存', en: 'Saved' },
  dirty: { zh: '有改动', en: 'Edited' },
  saving: { zh: '保存中…', en: 'Saving…' },
  error: { zh: '没存上', en: 'Not saved' },
  readonly: { zh: '只读', en: 'Read only' },
}

/** “已保存 / 保存中… / 只读”小标签，跟着 doc 的状态和语言变。没存上时悬停看原因、点一下重试。 */
export function statusBadge(doc) {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = 'k-status'
  const draw = () => {
    const s = doc.status
    el.dataset.status = s
    el.textContent = t(STATUS[s] ?? STATUS.saved)
    el.title = s === 'error' ? String(doc.error?.message ?? doc.error ?? '') : ''
    el.disabled = s !== 'error'
  }
  el.addEventListener('click', () => doc.status === 'error' && doc.flush())
  doc.onStatus(draw)
  onLang(draw)
  draw()
  return el
}

/** 不在宿主里、内容读不出来时整页的提示（给类型的 index.html 用） */
export function fatal(err, root = document.body) {
  const code = err?.code
  const box = document.createElement('div')
  box.className = 'k-fatal'
  const h = document.createElement('h1')
  h.textContent =
    code === 'unavailable'
      ? t({ zh: '请在应用里打开这个作品', en: 'Open this artifact from the app' })
      : t({ zh: '这个作品打不开', en: 'This artifact could not be opened' })
  const p = document.createElement('p')
  p.textContent = String(err?.message ?? err ?? '')
  box.append(h, p)
  root.replaceChildren(box)
}
