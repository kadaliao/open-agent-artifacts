// 多人：presence（光标、选中、名字颜色）和拖动预览的消息格式、限流（纯函数，单元测试见 whiteboard-room.test.js）。
// 约定（docs/m4-contract.md §5）：presence ≤ 20 次 / 秒、≤ 4 KB；预览 broadcast ≤ 20 次 / 秒、每条 ≤ 16 KB。

export const PRESENCE_MAX = 4096
export const MESSAGE_MAX = 16384
export const RATE_MS = 50

const bytes = (x) => new TextEncoder().encode(JSON.stringify(x)).length
const r1 = (v) => Math.round(v * 10) / 10

/**
 * 限流：最多每 ms 毫秒调一次 fn；中间来的只留最后一次，到点补发（松手前的最后位置不会丢）。
 * 返回的函数带 flush()（马上发掉排着的）和 cancel()。
 */
export function throttle(fn, ms, now = () => Date.now()) {
  let last = -Infinity
  let timer = null
  let pending = null
  const run = () => {
    timer = null
    if (!pending) return
    last = now()
    const a = pending
    pending = null
    fn(...a)
  }
  const t = (...args) => {
    pending = args
    if (timer) return
    const wait = last + ms - now()
    if (wait <= 0) run()
    else timer = setTimeout(run, wait)
  }
  t.flush = () => {
    if (timer) clearTimeout(timer)
    run()
  }
  t.cancel = () => {
    if (timer) clearTimeout(timer)
    timer = null
    pending = null
  }
  return t
}

/**
 * 自己的 presence：{ c: [x, y] | null（画布坐标）, sel: [id…], name, color }。
 * 选中太多时只放前面的，保证 ≤ 4 KB。
 */
export function presenceOf(cursor, selection, name, color) {
  const p = { c: cursor ? [r1(cursor[0]), r1(cursor[1])] : null, sel: [...selection], name: String(name ?? '').slice(0, 80), color }
  while (p.sel.length && bytes(p) > PRESENCE_MAX - 64) p.sel = p.sel.slice(0, Math.floor(p.sel.length / 2))
  return p
}

/** 别人的 presence：不认识的形状给 null 字段，不抛错 */
export function readPresence(d) {
  const o = d && typeof d === 'object' ? d : {}
  const c = Array.isArray(o.c) && o.c.length === 2 && o.c.every((v) => Number.isFinite(v)) ? [o.c[0], o.c[1]] : null
  const sel = Array.isArray(o.sel) ? o.sel.filter((x) => typeof x === 'string').slice(0, 500) : []
  return { c, sel, name: typeof o.name === 'string' ? o.name : '', color: typeof o.color === 'string' && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : null }
}

/**
 * 拖动、改大小的预览：{ t: 'pv', r: { id: [x, y, w, h] } }。元素太多、一条装不下时退成
 * { t: 'pv', ids: [...], d: [dx, dy] }（只平移），再装不下就只带前面的。
 */
export function previewMessage(rects, delta) {
  const r = {}
  for (const [id, b] of rects) r[id] = [r1(b.x), r1(b.y), r1(b.w), r1(b.h)]
  let m = { t: 'pv', r }
  if (bytes(m) <= MESSAGE_MAX - 64) return m
  let ids = [...rects.keys()]
  m = { t: 'pv', ids, d: [r1(delta?.[0] ?? 0), r1(delta?.[1] ?? 0)] }
  while (ids.length && bytes(m) > MESSAGE_MAX - 64) {
    ids = ids.slice(0, Math.floor(ids.length * 0.8))
    m.ids = ids
  }
  return m
}

/**
 * 收到的预览变成 Map(id → { x, y, w?, h? })。base(id) 给出本地的外框（平移格式要用）。不认识的消息给 null。
 */
export function readPreview(data, base) {
  if (!data || data.t !== 'pv') return null
  const out = new Map()
  if (data.r && typeof data.r === 'object') {
    for (const [id, v] of Object.entries(data.r))
      if (Array.isArray(v) && v.length === 4 && v.every(Number.isFinite)) out.set(id, { x: v[0], y: v[1], w: v[2], h: v[3] })
    return out
  }
  if (Array.isArray(data.ids) && Array.isArray(data.d) && data.d.length === 2 && data.d.every(Number.isFinite)) {
    for (const id of data.ids) {
      const b = typeof id === 'string' ? base(id) : null
      if (b) out.set(id, { x: b.x + data.d[0], y: b.y + data.d[1] })
    }
    return out
  }
  return null
}
