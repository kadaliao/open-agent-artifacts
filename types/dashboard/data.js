// 数据看板：取数。工作区数据库（databases 能力，看的人自己的权限，服务器筛选；公开链接里只读同一个分享里的库）、
// 作品数据（db 能力，页面里筛选）、直接写的数（data + cite）。同一个库、同样的查询只查一次；库或集合变了（subscribe）
// 就作废缓存，重算用到它的部件。
// 每个部件算出一个结果 Result：{ state, … }，state 是 ready | locked（公开链接里读不到，登录后才能看）| denied（无权查看）|
// nocap（作品没声明能力）| error（查询出错、属性不存在）。
import * as A from './agg.js'
import { widgetProblem } from './model.js'

const PAGE = 500 // 一次取几行（库、集合都是最多 500）
const MAX_ROWS = 20000 // 一个查询最多取这么多行，再多的不算（结果上标出来）

export class Sources {
  /** caps：boot 给的能力；anonymous：公开链接的访客；onChange(kind, name)：库或集合变了 */
  constructor(caps, { anonymous = false, people = new Map(), onChange = () => {} } = {}) {
    this.caps = caps
    this.anonymous = anonymous
    this.people = people
    this.onChange = onChange
    this.dbs = new Map()
    this.cols = new Map()
    this.appBase = null // 网页的地址前缀（从 DbRow.url 里取），拼“打开数据库”的链接
  }

  db(id) {
    let s = this.dbs.get(id)
    if (!s) this.dbs.set(id, (s = new DbSource(this, id)))
    return s
  }

  col(name) {
    let s = this.cols.get(name)
    if (!s) this.cols.set(name, (s = new ColSource(this, name)))
    return s
  }

  /** 记下网页的地址前缀：https://x/p/<行> → https://x */
  sawRow(row) {
    if (this.appBase || typeof row?.url !== 'string') return
    const m = /^(.*)\/p\/[^/?#]+\/?$/.exec(row.url)
    if (m) this.appBase = m[1]
  }

  pageUrl(id) {
    return this.appBase !== null ? `${this.appBase}/p/${encodeURIComponent(id)}` : null
  }

  /** 拿到一个库的地址：还不知道前缀时查一行试试 */
  async dbUrl(id) {
    if (this.appBase === null) {
      const s = this.db(id)
      try {
        await s.open()
        if (s.handle) {
          const r = await s.handle.query({ limit: 1 })
          for (const row of r.rows) this.sawRow(row)
        }
      } catch {}
    }
    return this.pageUrl(id)
  }
}

/** 库在取数的时候变了：这次的结果作废（变了以后会再算一次） */
export class Cancelled extends Error {}

/** 一个工作区数据库：打开一次、表结构一份、查询按条件缓存 */
class DbSource {
  constructor(srcs, id) {
    this.srcs = srcs
    this.id = id
    this.handle = null
    this.state = 'idle'
    this.title = ''
    this.schema = null
    this.cache = new Map()
    this.gen = 0
    this.opening = null
    this.unsub = null
    this.timer = null
  }

  open() {
    if (!this.opening) this.opening = this._open()
    return this.opening
  }

  async _open() {
    const dbs = this.srcs.caps.databases
    if (!dbs) {
      this.state = this.srcs.anonymous ? 'locked' : 'nocap'
      return
    }
    try {
      const h = await dbs.open(this.id)
      if (!h) {
        // 公开链接：只有作品声明了、又在分享范围里的库读得到，别的“登录后才能看”
        this.state = this.srcs.anonymous ? 'locked' : 'denied'
        return
      }
      this.handle = h
      this.title = h.title || this.id
      this.schema = await h.schema()
      this.state = 'ready'
      this.unsub = h.subscribe(() => this.changed())
    } catch (e) {
      this.state = e?.code === 'not_granted' ? 'denied' : 'error'
      this.error = e
    }
  }

  /** 库变了：攒 250ms 一起作废、通知 */
  changed() {
    clearTimeout(this.timer)
    this.timer = setTimeout(async () => {
      this.gen++
      this.cache.clear()
      try {
        this.schema = await this.handle.schema()
      } catch {}
      this.srcs.onChange('database', this.id)
    }, 250)
  }

  /** 全部对得上的行（翻页取完，最多 MAX_ROWS） */
  rows(q) {
    const key = JSON.stringify([q.view ?? null, q.filter ?? null, q.sort ?? null])
    let c = this.cache.get(key)
    if (!c) {
      const gen = this.gen
      c = (async () => {
        const out = []
        let cursor
        let truncated = false
        for (;;) {
          const r = await this.handle.query({ ...(q.view ? { view: q.view } : {}), ...(q.filter ? { filter: q.filter } : {}), ...(q.sort ? { sort: q.sort } : {}), limit: PAGE, ...(cursor ? { cursor } : {}) })
          if (gen !== this.gen) throw new Cancelled()
          for (const row of r.rows) out.push(row)
          if (out.length && !this.srcs.appBase) this.srcs.sawRow(out[0])
          if (!r.cursor) break
          if (out.length >= MAX_ROWS) {
            truncated = true
            break
          }
          cursor = r.cursor
        }
        return { rows: out, truncated }
      })()
      this.cache.set(key, c)
      c.catch(() => this.cache.get(key) === c && this.cache.delete(key))
    }
    return c
  }

  viewName(id) {
    return this.schema?.views?.find((v) => v.id === id || v.name === id)?.name ?? id
  }
}

/** 作品自己的一个集合：全取下来，页面里筛 */
class ColSource {
  constructor(srcs, name) {
    this.srcs = srcs
    this.name = name
    this.loading = null
    this.gen = 0
    this.timer = null
    this.unsub = null
  }

  rows() {
    if (!this.loading) {
      const gen = this.gen
      this.loading = (async () => {
        const db = this.srcs.caps.db
        if (!db) throw Object.assign(new Error('no db'), { code: this.srcs.anonymous ? 'locked' : 'nocap' })
        const col = db.collection(this.name)
        const out = []
        let cursor
        let truncated = false
        for (;;) {
          const r = await col.list({ limit: PAGE, ...(cursor ? { cursor } : {}) })
          if (gen !== this.gen) throw new Cancelled()
          out.push(...r.rows)
          if (!r.cursor) break
          if (out.length >= MAX_ROWS) {
            truncated = true
            break
          }
          cursor = r.cursor
        }
        if (!this.unsub) this.unsub = col.subscribe(() => this.changed())
        return { rows: out, truncated }
      })()
      this.loading.catch(() => {
        this.loading = null
      })
    }
    return this.loading
  }

  changed() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.gen++
      this.loading = null
      this.srcs.onChange('collection', this.name)
    }, 250)
  }
}

const and = (a, b) => (a && b ? { op: 'and', items: [a, b] } : a || b || undefined)

/**
 * 按来源取行：{ rows, getterOf, info, matchOf(where) } 或 { state, … }（拿不到）。
 * info: { kind, id/name, name, viewName, rows, truncated }
 */
export async function loadSource(srcs, source) {
  if (source.database) {
    const s = srcs.db(source.database)
    await s.open()
    if (s.state !== 'ready') return { state: s.state, info: { kind: 'database', id: s.id, name: s.title || '' }, error: s.error }
    const getterOf = (ref) => A.getter(s.schema, ref, { people: srcs.people })
    // 按数字、日期排序的（表格“最大的 10 单”“最近成交”）在页面里排：和不排序的部件共用一次查询，
    // 大库少翻一遍页。按文字、选项排的交给服务器（选项顺序、文字排序规则以服务器为准）。
    const sorts = (Array.isArray(source.sort) ? source.sort : source.sort ? [source.sort] : []).filter(Boolean)
    const local = sorts.length > 0 && sorts.every((x) => ['number', 'date'].includes(getterOf(x.prop)?.type))
    const q = { view: source.view, filter: source.filter, sort: local ? undefined : source.sort }
    let { rows, truncated } = await s.rows(q)
    if (local && truncated) ({ rows, truncated } = await s.rows({ ...q, sort: source.sort })) // 没取全：排在前面的可能不在里面，还是让服务器排
    else if (local) rows = A.sortRows(rows, sorts, getterOf)
    return {
      state: 'ready',
      rows,
      getterOf,
      info: { kind: 'database', id: s.id, name: s.title, viewName: source.view ? s.viewName(source.view) : null, rows: rows.length, truncated },
      // share：再查一次（加上 where），拿对得上的行 id
      matchOf: async (where) => new Set((await s.rows({ ...q, filter: and(source.filter, where) })).rows.map((r) => r.id)),
    }
  }
  const c = srcs.col(source.collection)
  let got
  try {
    got = await c.rows()
  } catch (e) {
    if (e instanceof Cancelled) throw e
    const code = e?.code
    return { state: code === 'locked' || code === 'nocap' ? code : code === 'not_granted' ? 'denied' : 'error', info: { kind: 'collection', name: source.collection }, error: e }
  }
  const getterOf = (ref) => A.getter(null, ref)
  let rows = got.rows.filter((r) => A.matchFilter(source.filter, r, getterOf))
  rows = A.sortRows(rows, source.sort, getterOf)
  return {
    state: 'ready',
    rows,
    getterOf,
    info: { kind: 'collection', name: source.collection, rows: rows.length, truncated: got.truncated },
    matchOf: async (where) => new Set(rows.filter((r) => A.matchFilter(where, r, getterOf)).map((r) => r.id)),
  }
}

/** 部件用到的来源（库 id、集合名），库或集合变了时找要重算的部件 */
export function sourcesOf(w) {
  const out = []
  for (const s of [w?.source, w?.compare?.source]) {
    if (!s) continue
    if (s.database) out.push(['database', s.database])
    if (s.collection) out.push(['collection', s.collection])
  }
  return out
}

/** 部件里影响取数、算数的部分（这些没变就不重算） */
export function dataKey(w) {
  const { id, title, note, w: _w, text, ...rest } = w ?? {}
  return JSON.stringify(rest)
}

/** 值要不要 share 的行集合 */
async function matchFor(loaded, value) {
  return value?.op === 'share' ? loaded.matchOf(value.where) : null
}

/**
 * 算一个部件。返回 Result：
 * kpi：{ value, compare?: { value, label, info }, trend?: [{ key, value }] }
 * 图表、分组表格：{ model }（agg.buildGroups 的结果）
 * 表格（行）：{ table: { props: [列的取值函数], rows, total } }
 * 都带 info（来源说明用）和 rows（行，点开看明细用）
 */
export async function computeWidget(srcs, w) {
  const problem = widgetProblem(w)
  if (problem) return { state: 'invalid', error: problem }
  if (w.kind === 'text') return { state: 'ready' }
  try {
    if (w.data !== undefined) return fromData(w)
    const loaded = await loadSource(srcs, w.source)
    if (loaded.state !== 'ready') return { state: loaded.state, info: loaded.info, error: loaded.error }
    const { rows, getterOf, info } = loaded
    const value = w.value ?? { op: 'count' }
    const match = await matchFor(loaded, value)
    if (w.kind === 'kpi') {
      const vg = value.prop ? getterOf(value.prop) : null
      if (value.prop && !vg) return noProp(value.prop, info)
      const v = A.aggregate(rows, value, vg, match)
      const out = { state: 'ready', info, value: v, rows }
      if (w.compare) out.compare = await compareOf(srcs, w, value)
      if (w.trend?.groupBy) {
        try {
          out.trend = A.trendValues(rows, { value, groupBy: w.trend.groupBy, bucket: w.trend.bucket ?? 'week' }, getterOf, match, w.trend.points ?? 12)
        } catch (e) {
          if (e?.code !== 'no_prop') throw e
        }
      }
      return out
    }
    if (w.kind === 'table' && !w.groupBy) {
      const refs = Array.isArray(w.columns) && w.columns.length ? w.columns : defaultColumns(srcs, w, rows)
      const cols = refs.map((r) => ({ ref: r, g: getterOf(r) }))
      const missing = cols.find((c) => !c.g)
      if (missing) return noProp(missing.ref, info)
      return { state: 'ready', info, table: { cols, rows: rows.slice(0, w.limit ?? 10), total: rows.length }, rows }
    }
    const model = A.buildGroups(
      rows,
      { value, groupBy: w.groupBy, bucket: w.bucket, series: w.kind === 'donut' ? undefined : w.series, sort: w.sort, limit: w.limit, other: w.other ?? false },
      getterOf,
      match,
    )
    return { state: 'ready', info, model, rows }
  } catch (e) {
    if (e instanceof Cancelled) throw e
    if (e?.code === 'no_prop') return noProp(e.prop, null)
    return { state: 'error', error: e }
  }
}

function noProp(prop, info) {
  return { state: 'error', info, error: Object.assign(new Error(`no field "${prop}"`), { code: 'no_prop', prop }) }
}

/** 没写 columns 的表格：库的前 5 个属性（标题在前），作品数据取第一行的前 5 个字段 */
function defaultColumns(srcs, w, rows) {
  if (w.source?.database) {
    const s = srcs.db(w.source.database)
    return (s.schema?.props ?? []).slice(0, 5).map((p) => p.name)
  }
  return Object.keys(rows[0]?.data ?? {}).slice(0, 5)
}

async function compareOf(srcs, w, value) {
  const c = w.compare
  if (c.data) return { value: typeof c.data.value === 'number' ? c.data.value : null, label: c.label ?? null, info: { kind: 'cite', cite: c.cite ?? w.cite ?? null } }
  const loaded = await loadSource(srcs, c.source)
  if (loaded.state !== 'ready') return { value: null, label: c.label ?? null, state: loaded.state, info: loaded.info }
  const v = c.value ?? value
  const vg = v.prop ? loaded.getterOf(v.prop) : null
  if (v.prop && !vg) return { value: null, label: c.label ?? null, state: 'error', info: loaded.info, error: `no field "${v.prop}"` }
  const match = await matchFor(loaded, v)
  return { value: A.aggregate(loaded.rows, v, vg, match), label: c.label ?? null, info: loaded.info, value_spec: v, source: c.source }
}

function fromData(w) {
  const d = w.data
  const info = { kind: 'cite', cite: w.cite }
  if (w.kind === 'kpi') {
    const out = { state: 'ready', info, value: typeof d.value === 'number' ? d.value : null }
    if (w.compare?.data) out.compare = { value: w.compare.data.value, label: w.compare.label ?? null, info: { kind: 'cite', cite: w.compare.cite ?? w.cite } }
    if (Array.isArray(d.trend)) out.trend = d.trend.map((v, i) => ({ key: String(i), value: A.toNum(v) }))
    return out
  }
  if (w.kind === 'table') {
    const cols = (d.columns ?? []).map((c) => String(c))
    return { state: 'ready', info, table: { cols: cols.map((c, i) => ({ ref: c, idx: i })), rows: (d.rows ?? []).slice(0, w.limit ?? 50), total: (d.rows ?? []).length, plain: true } }
  }
  let model = A.groupsFromData(d)
  if (w.sort === 'value-desc' || w.sort === 'value-asc') {
    const dir = w.sort === 'value-desc' ? -1 : 1
    model = { ...model, groups: [...model.groups].sort((a, b) => dir * ((a.total ?? -Infinity) - (b.total ?? -Infinity))) }
  }
  model = A.limitGroups(model, w.limit)
  return { state: 'ready', info, model }
}

