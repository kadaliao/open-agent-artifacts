// 表格的计算引擎：把工作簿里的格子变成值。依赖图（单格引用按格子记，范围引用按列分桶记）、增量重算
// （改了哪些格子 → 顺着依赖找到要重算的公式 → 按拓扑序算；循环里的格子是 #CYCLE!）。纯 JS，不碰 DOM。
// sync(workbook) 和上一次比较，只算变了的；表增删、改名时整个重建。

import { DATE_FUNCS, ERR, evalCell, MAX_COLS, MAX_ROWS, parseAddr, parseDate, tryParse } from './formula.js'

const KEY = (r, c) => r * 1024 + c
/** 范围引用宽度不超过这么多列时按列分桶，再宽的单独放 */
const BUCKET_MAX = 32

const addrCache = new Map()
function rc(a) {
  let p = addrCache.get(a)
  if (p === undefined) {
    p = parseAddr(a)
    if (addrCache.size > 200000) addrCache.clear()
    addrCache.set(a, p)
  }
  return p
}

/** 文件里的值 → 计算用的值：ISO 日期的字符串是日期（序列号），除非格式是 text */
export function literal(v, text) {
  if (v === undefined || v === null || v === '') return null
  if (typeof v === 'string' && !text) {
    const d = parseDate(v)
    if (d !== null && /^\d{4}-\d{2}-\d{2}$/.test(v)) return d
  }
  return v
}

class Sheet {
  constructor(id, name) {
    this.id = id
    this.name = name
    this.cols = [] // cols[c][r] = 节点
    this.all = new Set() // 所有节点
    this.formulas = new Map() // 列 → 这一列里的公式节点
    this.cellDeps = new Map() // 格子 key → 引用了它的公式节点
    this.buckets = new Map() // 列 → 盖住这一列的范围引用
    this.wide = new Set() // 很宽的范围引用
    this.maxRow = -1
    this.maxCol = -1
  }
  node(r, c) {
    return this.cols[c]?.[r]
  }
  get(r, c) {
    const n = this.cols[c]?.[r]
    return n === undefined ? null : n.value
  }
  put(n) {
    ;(this.cols[n.c] ??= [])[n.r] = n
    this.all.add(n)
    if (n.r > this.maxRow) this.maxRow = n.r
    if (n.c > this.maxCol) this.maxCol = n.c
  }
  drop(n) {
    const col = this.cols[n.c]
    if (col) delete col[n.r]
    this.all.delete(n)
  }
  bounds() {
    let mr = -1
    let mc = -1
    for (const n of this.all) {
      if (n.r > mr) mr = n.r
      if (n.c > mc) mc = n.c
    }
    this.maxRow = mr
    this.maxCol = mc
  }
}

export class Engine {
  /** opts.now：固定“现在”（测试用） */
  constructor(opts = {}) {
    this.now = opts.now
    this.sheets = new Map()
    this.byName = new Map()
    this.ids = []
    this.stamp = 0
    this.stats = { full: 0, incremental: 0, evaluated: 0, ms: 0 }
    const self = this
    this.ctx = {
      sheet: null,
      r: 0,
      c: 0,
      now: opts.now,
      resolve: (name) => self.byName.get(String(name).toLowerCase()) ?? null,
    }
  }

  // ---------- 查询 ----------

  sheet(id) {
    return this.sheets.get(id) ?? null
  }
  /** 格子的值（空格子 null） */
  value(sheetId, r, c) {
    return this.sheets.get(sheetId)?.get(r, c) ?? null
  }
  /** 格子的节点：{ f, value, date（默认按日期显示）, perr（公式写错时的说明） } */
  node(sheetId, r, c) {
    return this.sheets.get(sheetId)?.node(r, c) ?? null
  }

  // ---------- 整个重建 ----------

  load(wb) {
    const t0 = now()
    this.sheets = new Map()
    this.byName = new Map()
    this.ids = []
    for (const s of wb.sheets ?? []) {
      const sh = new Sheet(s.id, s.name)
      this.sheets.set(s.id, sh)
      this.byName.set(String(s.name).toLowerCase(), sh)
      this.ids.push(s.id + '\u0000' + s.name)
    }
    const formulas = []
    for (const s of wb.sheets ?? []) {
      const sh = this.sheets.get(s.id)
      for (const a in s.cells ?? {}) {
        const p = rc(a)
        if (!p) continue
        const n = this.make(sh, p.r, p.c, s.cells[a])
        if (n) {
          sh.put(n)
          if (n.f !== null) formulas.push(n)
        }
      }
    }
    for (const n of formulas) this.link(n)
    this.recalc(formulas)
    this.stats.full++
    this.stats.ms = now() - t0
    return { full: true, ms: this.stats.ms }
  }

  // ---------- 增量 ----------

  /** 和上一次的工作簿比较，只重算受影响的公式。表的增删、改名：整个重建。 */
  sync(wb) {
    const ids = (wb.sheets ?? []).map((s) => s.id + '\u0000' + s.name)
    const same = ids.length === this.ids.length && ids.every((x) => this.ids.includes(x))
    if (!same) return this.load(wb)
    const t0 = now()
    const stamp = ++this.stamp
    const changed = [] // [sheet, r, c]
    for (const s of wb.sheets) {
      const sh = this.sheets.get(s.id)
      let removed = false
      for (const a in s.cells ?? {}) {
        const p = rc(a)
        if (!p) continue
        const cell = s.cells[a]
        const old = sh.node(p.r, p.c)
        if (old) old.seen = stamp
        if (old && sameInput(old, cell)) continue
        const n = this.make(sh, p.r, p.c, cell)
        if (!n && !old) continue
        if (old) {
          this.unlink(old)
          sh.drop(old)
          removed = true
        }
        if (n) {
          n.seen = stamp
          sh.put(n)
          if (n.f !== null) this.link(n)
        }
        changed.push([sh, p.r, p.c])
      }
      for (const n of sh.all) {
        if (n.seen === stamp) continue
        this.unlink(n)
        sh.drop(n)
        removed = true
        changed.push([sh, n.r, n.c])
      }
      if (removed) sh.bounds()
    }
    if (!changed.length) return { full: false, evaluated: 0, ms: 0 }
    const dirty = this.dirtyFrom(changed)
    this.recalc(dirty)
    this.stats.incremental++
    this.stats.ms = now() - t0
    return { full: false, evaluated: dirty.length, ms: this.stats.ms }
  }

  /** 改了的格子 → 要重算的公式（顺着依赖传下去） */
  dirtyFrom(changed) {
    const mark = ++this.stamp
    const out = []
    const queue = []
    for (const [sh, r, c] of changed) {
      const n = sh.node(r, c)
      if (n && n.f !== null && n.dirty !== mark) {
        n.dirty = mark
        out.push(n)
      }
      queue.push(sh, r, c)
    }
    for (let q = 0; q < queue.length; q += 3) {
      const sh = queue[q]
      const r = queue[q + 1]
      const c = queue[q + 2]
      const visit = (n) => {
        if (n.dirty === mark) return
        n.dirty = mark
        out.push(n)
        queue.push(n.sheet, n.r, n.c)
      }
      const direct = sh.cellDeps.get(KEY(r, c))
      if (direct) for (const n of direct) visit(n)
      const bucket = sh.buckets.get(c)
      if (bucket) for (const d of bucket) if (r >= d.r1 && r <= d.r2) visit(d.node)
      for (const d of sh.wide) if (r >= d.r1 && r <= d.r2 && c >= d.c1 && c <= d.c2) visit(d.node)
    }
    return out
  }

  // ---------- 节点 ----------

  make(sh, r, c, cell) {
    if (!cell || typeof cell !== 'object') return null
    if (typeof cell.f === 'string' && cell.f.trim()) {
      const src = cell.f.replace(/^=/, '')
      const p = tryParse(src)
      const n = { sheet: sh, r, c, f: cell.f, lit: undefined, text: false, ast: p.ast ?? null, perr: p.error ?? null, value: p.ast ? null : ERR.ERROR }
      n.refs = []
      n.ranges = []
      n.date = !!(p.ast && p.ast.t === 'fn' && DATE_FUNCS.has(p.ast.name))
      return n
    }
    const text = cell.s?.fmt === 'text'
    const value = literal(cell.v, text)
    if (value === null) return null
    return { sheet: sh, r, c, f: null, lit: cell.v, text, ast: null, perr: null, value, date: typeof cell.v === 'string' && typeof value === 'number' }
  }

  /** 登记公式的依赖 */
  link(n) {
    if (!n.ast) return
    const walk = (x) => {
      if (x.t === 'ref') {
        const sh = x.sheet == null ? n.sheet : this.byName.get(x.sheet.toLowerCase())
        if (!sh) return
        if (x.kind === 'cell') {
          const k = KEY(x.r1, x.c1)
          let set = sh.cellDeps.get(k)
          if (!set) sh.cellDeps.set(k, (set = new Set()))
          set.add(n)
          n.refs.push([sh, x.r1, x.c1])
        } else {
          const d = { sheet: sh, r1: x.r1, c1: x.c1, r2: x.r2, c2: x.c2, node: n }
          if (x.c2 - x.c1 < BUCKET_MAX) {
            for (let c = x.c1; c <= x.c2; c++) {
              let set = sh.buckets.get(c)
              if (!set) sh.buckets.set(c, (set = new Set()))
              set.add(d)
            }
          } else sh.wide.add(d)
          n.ranges.push(d)
        }
      } else if (x.t === 'fn') x.args.forEach(walk)
      else if (x.a) {
        walk(x.a)
        if (x.b) walk(x.b)
      }
    }
    walk(n.ast)
    let set = n.sheet.formulas.get(n.c)
    if (!set) n.sheet.formulas.set(n.c, (set = new Set()))
    set.add(n)
  }

  unlink(n) {
    if (n.f === null) return
    for (const [sh, r, c] of n.refs ?? []) {
      const set = sh.cellDeps.get(KEY(r, c))
      if (set) {
        set.delete(n)
        if (!set.size) sh.cellDeps.delete(KEY(r, c))
      }
    }
    for (const d of n.ranges ?? []) {
      if (d.c2 - d.c1 < BUCKET_MAX) {
        for (let c = d.c1; c <= d.c2; c++) {
          const set = d.sheet.buckets.get(c)
          if (set) {
            set.delete(d)
            if (!set.size) d.sheet.buckets.delete(c)
          }
        }
      } else d.sheet.wide.delete(d)
    }
    n.sheet.formulas.get(n.c)?.delete(n)
    n.refs = []
    n.ranges = []
  }

  /** 公式 n 直接用到的、也在这次要算的公式 */
  precedents(n, mark) {
    const out = []
    for (const [sh, r, c] of n.refs) {
      const p = sh.node(r, c)
      if (p && p.f !== null && p.dirty === mark) out.push(p)
    }
    for (const d of n.ranges) {
      const sh = d.sheet
      const c2 = Math.min(d.c2, sh.maxCol)
      for (let c = d.c1; c <= c2; c++) {
        const set = sh.formulas.get(c)
        if (!set) continue
        for (const p of set) if (p.r >= d.r1 && p.r <= d.r2 && p.dirty === mark) out.push(p)
      }
    }
    return out
  }

  /** 按拓扑序算一批公式（Tarjan 求强连通分量：前面的先算；环里的、引用自己的是 #CYCLE!） */
  recalc(list) {
    const mark = ++this.stamp
    for (const n of list) n.dirty = mark
    const visit = ++this.stamp
    let index = 0
    const stack = []
    const ctx = this.ctx
    let evaluated = 0
    const run = (comp) => {
      if (comp.length > 1 || comp[0].self) {
        for (const n of comp) n.value = ERR.CYCLE
        return
      }
      const n = comp[0]
      if (!n.ast) {
        n.value = ERR.ERROR
        return
      }
      ctx.sheet = n.sheet
      ctx.r = n.r
      ctx.c = n.c
      n.value = evalCell(n.ast, ctx)
      evaluated++
    }
    for (const v0 of list) {
      if (v0.vs === visit) continue
      const work = []
      const open = (v) => {
        v.vs = visit
        v.idx = v.low = index++
        v.on = true
        stack.push(v)
        const ps = this.precedents(v, mark)
        v.self = ps.includes(v)
        work.push(v, ps, 0)
      }
      open(v0)
      while (work.length) {
        const top = work.length - 3
        const v = work[top]
        const ps = work[top + 1]
        const k = work[top + 2]
        if (k < ps.length) {
          work[top + 2] = k + 1
          const w = ps[k]
          if (w.vs !== visit) open(w)
          else if (w.on && w.idx < v.low) v.low = w.idx
        } else {
          work.length = top
          if (work.length) {
            const u = work[work.length - 3]
            if (v.low < u.low) u.low = v.low
          }
          if (v.low === v.idx) {
            const comp = []
            let w
            do {
              w = stack.pop()
              w.on = false
              comp.push(w)
            } while (w !== v)
            run(comp)
          }
        }
      }
    }
    this.stats.evaluated += evaluated
    return evaluated
  }
}

function sameInput(n, cell) {
  if (!cell || typeof cell !== 'object') return false
  const f = typeof cell.f === 'string' && cell.f.trim() ? cell.f : null
  if (f !== n.f) return false
  if (f !== null) return true
  return cell.v === n.lit && (cell.s?.fmt === 'text') === n.text
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export { MAX_ROWS, MAX_COLS }
