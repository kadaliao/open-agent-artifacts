// 模拟的父窗口 / iframe：hello、connect 走假的 window.postMessage（数据结构化克隆、端口直接交过去），
// 之后走 Node 真的 MessageChannel。
import type { HostAdapter, RoomConnection, RoomEvent, SampleRequest } from '../src/host/host.ts'
import { AdapterError } from '../src/host/errors.ts'
import { createOaa, type RuntimeEnv } from '../src/runtime/oaa.ts'
import type { AgentRequest, ContentFile, DbRow, Person, Row, StateEntry, Thread } from '../src/types.ts'

type Win = EventTarget & { postMessage(data: unknown, origin: string, transfer?: unknown[]): void }

function dispatch(target: EventTarget, data: unknown, source: unknown, transfer: unknown[] = []) {
  const copy = structuredClone(data)
  const ports = transfer.filter((t) => t instanceof MessagePort)
  setTimeout(() => {
    const ev = new Event('message')
    Object.assign(ev, { data: copy, source, ports, origin: 'null' })
    target.dispatchEvent(ev)
  }, 0)
}

export interface Anchor {
  href: string
  download: string
  rel: string
  style: Record<string, string>
  clicked: boolean
  click(): void
  remove(): void
}

/** 宿主的窗口、iframe（contentWindow 是页面的窗口）、页面看到的 parent。 */
export function frames() {
  const hostWin = new EventTarget()
  const child = new EventTarget() as Win & { parent: { postMessage: Win['postMessage'] } }
  const parent = { postMessage: (d: unknown, _o: string, t?: unknown[]) => dispatch(hostWin, d, child, t) }
  child.postMessage = (d, _o, t) => dispatch(child, d, parent, t)
  child.parent = parent
  const anchors: Anchor[] = []
  const iframe = Object.assign(new EventTarget(), {
    contentWindow: child as unknown,
    ownerDocument: {
      defaultView: hostWin,
      body: { appendChild() {} },
      createElement() {
        const a: Anchor = {
          href: '',
          download: '',
          rel: '',
          style: {},
          clicked: false,
          click() {
            a.clicked = true
          },
          remove() {},
        }
        anchors.push(a)
        return a
      },
    },
  }) as unknown as HTMLIFrameElement & { contentWindow: unknown }
  /** 别的窗口（不是这个 iframe）发消息给宿主 */
  const stranger = (d: unknown) => dispatch(hostWin, d, new EventTarget())
  /** 页面（重新）加载：新的运行时 */
  const theme: Record<string, string> = {}
  const runtime = (extra: Partial<RuntimeEnv> = {}) =>
    createOaa({
      win: child,
      parent,
      channel: 'chan-1',
      root: { setAttribute: (n, v) => (theme[n] = v) },
      base: 'https://content.example/c/T/',
      ...extra,
    })
  const load = () => iframe.dispatchEvent(new Event('load'))
  return { hostWin, child, parent, iframe, anchors, stranger, runtime, load, theme }
}

/** 等消息都送到（假 postMessage 用 setTimeout 0，端口是真的 MessageChannel） */
export const tick = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0))
}

export const alice: Person = { id: 'u1', name: 'Alice', kind: 'user', avatar: null, role: 'editor' }
export const bob: Person = { id: 'u2', name: 'Bob', kind: 'user', avatar: null, role: 'viewer' }
export const claude: Person = { id: 'a1', name: 'Claude', kind: 'agent', avatar: null, role: null }

/** 假的房间连接：sent 记下发给服务器的，emit 假装服务器发来消息。 */
export function fakeRoom() {
  const cbs = new Set<(e: RoomEvent) => void>()
  const r = {
    opened: 0,
    closed: false,
    sent: [] as { t: 'presence' | 'broadcast'; data: unknown }[],
    emit(e: RoomEvent) {
      for (const cb of cbs) cb(e)
    },
    conn: {
      on(cb) {
        cbs.add(cb)
        return () => void cbs.delete(cb)
      },
      presence(data) {
        r.sent.push({ t: 'presence', data })
      },
      broadcast(data) {
        r.sent.push({ t: 'broadcast', data })
      },
      close() {
        r.closed = true
      },
    } as RoomConnection,
  }
  return r
}

export const dbRow = (id: string, title: string, status: string, updated_at = 1): DbRow => ({
  id,
  title,
  props: { k_title: title, k_status: status },
  url: `https://docs.example/p/${id}`,
  updated_at,
})

/** 内存里的适配器，记下每次调用。`m2: true` 时带上 db、room、databases、agent、sample 的方法。 */
export function memoryAdapter(opts: { readonly?: boolean; comments?: boolean; upload?: boolean; m2?: boolean } = {}) {
  const data = new Map<string, StateEntry>()
  const threads: Thread[] = []
  const calls: string[] = []
  let n = 0
  const thread = (id: string) => {
    const t = threads.find((x) => x.id === id)
    if (!t) throw new AdapterError('not_found', 'no such thread', { status: 404 })
    return t
  }
  const adapter: HostAdapter = {
    readonly: opts.readonly,
    async me() {
      calls.push('me')
      return alice
    },
    async members() {
      calls.push('members')
      return [alice, claude]
    },
    async stateGet(key) {
      calls.push(`get ${key}`)
      return data.get(key) ?? null
    },
    async stateSet(key, value, ifRev) {
      calls.push(`set ${key}`)
      const cur = data.get(key) ?? null
      if (ifRev !== undefined && (cur?.rev ?? 0) !== ifRev)
        throw new AdapterError('rev_conflict', 'revision changed', { status: 409, current: cur })
      const e: StateEntry = {
        key,
        value,
        rev: (cur?.rev ?? 0) + 1,
        created_by: cur ? cur.created_by : alice,
        updated_at: 1000 + ++n,
        updated_by: alice,
      }
      data.set(key, e)
      return e
    },
    async stateDelete(key, ifRev) {
      calls.push(`delete ${key}`)
      const cur = data.get(key) ?? null
      if (ifRev !== undefined && (cur?.rev ?? 0) !== ifRev)
        throw new AdapterError('rev_conflict', 'revision changed', { status: 409, current: cur })
      data.delete(key)
    },
    async stateList(prefix) {
      calls.push(`list ${prefix}`)
      return [...data.values()].filter((e) => e.key.startsWith(prefix)).sort((a, b) => (a.key < b.key ? -1 : 1))
    },
  }
  if (opts.comments !== false) {
    Object.assign(adapter, {
      async commentsList() {
        calls.push('comments')
        return structuredClone(threads)
      },
      async commentCreate(body: string, anchor?: unknown) {
        const t: Thread = { id: `t${++n}`, anchor: anchor ?? null, resolved: false, comments: [{ id: `c${++n}`, author: alice, body, created_at: n }] }
        threads.push(t)
        return structuredClone(t)
      },
      async commentReply(id: string, body: string) {
        const t = thread(id)
        t.comments.push({ id: `c${++n}`, author: alice, body, created_at: n })
        return structuredClone(t)
      },
      async commentResolve(id: string, resolved: boolean) {
        const t = thread(id)
        t.resolved = resolved
        return structuredClone(t)
      },
    } satisfies Partial<HostAdapter>)
  }
  if (opts.upload !== false) {
    adapter.upload = async (file, name) => {
      calls.push(`upload ${name}`)
      return { id: 'f1', url: `__oaa/files/f1/${name}`, name: name ?? 'file', size: file.size, mime: file.type }
    }
  }

  // ---- M2 ----
  const rows = new Map<string, Row>()
  const room = fakeRoom()
  const dbs = new Map<string, { title: string; rows: DbRow[] }>([['db1', { title: 'Tasks', rows: [dbRow('r1', 'Write report', 'todo')] }]])
  const requests: AgentRequest[] = []
  const samples: SampleRequest[] = []
  const rowKey = (col: string, id: string) => `${col}/${id}`
  const mustRow = (col: string, id: string) => {
    const r = rows.get(rowKey(col, id))
    if (!r) throw new AdapterError('not_found', 'no such row', { status: 404 })
    return r
  }
  const checkRev = (r: Row | null, ifRev?: number) => {
    if (ifRev !== undefined && (r?.rev ?? 0) !== ifRev) throw new AdapterError('rev_conflict', 'revision changed', { status: 409, current: r })
  }
  const put = (r: Row, data: Record<string, unknown>) => {
    const next: Row = { ...r, data, rev: r.rev + 1, updated_at: ++n, updated_by: alice }
    rows.set(rowKey(r.collection, r.id), next)
    return structuredClone(next)
  }
  if (opts.m2) {
    Object.assign(adapter, {
      async dbList(col, q) {
        calls.push(`dbList ${col}`)
        let list = [...rows.values()].filter((r) => r.collection === col)
        for (const [k, v] of Object.entries(q.where ?? {}))
          list = list.filter((r) => (k === '$by' ? v === 'me' && r.created_by?.id === alice.id : r.data[k] === v))
        if (q.order) {
          const f = q.order.replace(/^-/, '')
          const val = (r: Row) => Number((r as unknown as Record<string, unknown>)[f] ?? r.data[f] ?? 0)
          list.sort((a, b) => val(a) - val(b))
          if (q.order.startsWith('-')) list.reverse()
        }
        const start = Number(q.cursor ?? 0)
        const limit = q.limit ?? 100
        return { rows: structuredClone(list.slice(start, start + limit)), cursor: start + limit < list.length ? String(start + limit) : null }
      },
      async dbGet(col, id) {
        calls.push(`dbGet ${col}/${id}`)
        return structuredClone(rows.get(rowKey(col, id)) ?? null)
      },
      async dbInsert(col, data, id) {
        calls.push(`dbInsert ${col}`)
        const rid = id ?? `r${++n}`
        if (rows.has(rowKey(col, rid))) throw new AdapterError('conflict', 'id taken', { status: 409, current: rows.get(rowKey(col, rid)) })
        const r: Row = { id: rid, collection: col, data, rev: 1, created_at: ++n, created_by: alice, updated_at: n, updated_by: alice }
        rows.set(rowKey(col, rid), r)
        return structuredClone(r)
      },
      async dbUpdate(col, id, patch, ifRev) {
        calls.push(`dbUpdate ${col}/${id}`)
        const r = mustRow(col, id)
        checkRev(r, ifRev)
        const data = { ...r.data }
        for (const [k, v] of Object.entries(patch)) if (v === null) delete data[k]
        else data[k] = v
        return put(r, data)
      },
      async dbReplace(col, id, data, ifRev) {
        calls.push(`dbReplace ${col}/${id}`)
        const r = rows.get(rowKey(col, id)) ?? null
        checkRev(r, ifRev)
        return put(mustRow(col, id), data)
      },
      async dbDelete(col, id, ifRev) {
        calls.push(`dbDelete ${col}/${id}`)
        checkRev(rows.get(rowKey(col, id)) ?? null, ifRev)
        rows.delete(rowKey(col, id))
      },
      room() {
        calls.push('room')
        room.opened++
        return room.conn
      },
      async dbOpen(id) {
        calls.push(`dbOpen ${id}`)
        const d = dbs.get(id)
        return d ? { id, title: d.title } : null
      },
      async dbSchema(id) {
        calls.push(`dbSchema ${id}`)
        return {
          props: [
            { key: 'k_title', name: 'Name', type: 'title' },
            { key: 'k_status', name: 'Status', type: 'status', options: [{ id: 'todo', name: 'To do' }, { id: 'done', name: 'Done' }] },
          ],
          views: [{ id: 'v1', name: 'Board', type: 'board' }],
        }
      },
      async dbQuery(id, q) {
        calls.push(`dbQuery ${id} ${JSON.stringify(q)}`)
        const rows = structuredClone(dbs.get(id)!.rows)
        return { rows, cursor: null, total: rows.length }
      },
      async dbAdd(id, props) {
        calls.push(`dbAdd ${id}`)
        const r = dbRow(`r${++n}`, String(props.Name ?? ''), String(props.Status ?? 'todo'))
        dbs.get(id)!.rows.push(r)
        return structuredClone(r)
      },
      async dbRowUpdate(id, rowId, props) {
        calls.push(`dbRowUpdate ${id}/${rowId}`)
        const r = dbs.get(id)!.rows.find((x) => x.id === rowId)
        if (!r) throw new AdapterError('not_found', 'no such row', { status: 404 })
        if (props.Status) r.props.k_status = props.Status
        return structuredClone(r)
      },
      async agentSend(message, data) {
        calls.push(`agentSend ${JSON.stringify(data ?? null)}`)
        const q: AgentRequest = { id: `q${++n}`, message, status: 'open', replies: [] }
        requests.unshift(q)
        return { id: q.id }
      },
      async agentRequests() {
        calls.push('agentRequests')
        return structuredClone(requests)
      },
      async sample(req, onToken) {
        calls.push('sample')
        samples.push(req)
        const parts = ['Hel', 'lo', '!']
        if (onToken) for (const p of parts) onToken(p)
        return parts.join('')
      },
    } satisfies Partial<HostAdapter>)
  }
  return { adapter, data, threads, calls, rows, room, dbs, requests, samples }
}

/**
 * 内存里的作品版本（M3 的 content）：versions[n] 是第 n 版的文件。像服务器那样：base_version 不是最新版 → 409
 * version_conflict（current 是最新版本号），patch 保留没提到的文件。publish() 假装别人（agent）发了一版。
 */
export function memoryContent(files: Record<string, string> = { 'content/board.json': '{"cards":[]}' }, start = 1) {
  const versions = new Map<number, Map<string, string>>()
  for (let i = 1; i <= start; i++) versions.set(i, new Map(Object.entries(files)))
  const saves: { base: number; paths: string[]; remove?: string[]; label?: string }[] = []
  const calls: string[] = []
  const live = () => Math.max(...versions.keys())
  const publish = (next: Record<string, string>, remove: string[] = []) => {
    const v = new Map(versions.get(live()))
    for (const [k, x] of Object.entries(next)) v.set(k, x)
    for (const k of remove) v.delete(k)
    versions.set(live() + 1, v)
    return live()
  }
  const at = (version: number) => {
    const v = versions.get(version)
    if (!v) throw new AdapterError('not_found', `no version ${version}`, { status: 404 })
    return v
  }
  const adapter: Pick<HostAdapter, 'contentRead' | 'contentList' | 'contentSave'> = {
    async contentRead(path, version) {
      calls.push(`read ${path}@${version}`)
      const x = at(version).get(path)
      if (x === undefined) throw new AdapterError('not_found', `no file ${path}`, { status: 404 })
      return x
    },
    async contentList(version): Promise<ContentFile[]> {
      calls.push(`list @${version}`)
      return [...at(version)].map(([path, c]) => ({ path, size: c.length, mime: 'application/json' })).sort((a, b) => (a.path < b.path ? -1 : 1))
    },
    async contentSave(list, o) {
      calls.push(`save @${o.base}`)
      if (o.base !== live()) throw new AdapterError('version_conflict', 'version conflict', { status: 409, current: live() })
      saves.push({ base: o.base, paths: list.map((f) => f.path), ...(o.remove ? { remove: o.remove } : {}), ...(o.label ? { label: o.label } : {}) })
      return { version: publish(Object.fromEntries(list.map((f) => [f.path, f.content])), o.remove) }
    },
  }
  return { adapter, versions, saves, calls, live, publish }
}
