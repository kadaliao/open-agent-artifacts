// 模拟的父窗口 / iframe：hello、connect 走假的 window.postMessage（数据结构化克隆、端口直接交过去），
// 之后走 Node 真的 MessageChannel。
import type { HostAdapter } from '../src/host/host.ts'
import { AdapterError } from '../src/host/errors.ts'
import { createOaa, type RuntimeEnv } from '../src/runtime/oaa.ts'
import type { Person, StateEntry, Thread } from '../src/types.ts'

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
export const claude: Person = { id: 'a1', name: 'Claude', kind: 'agent', avatar: null, role: null }

/** 内存里的适配器，记下每次调用。 */
export function memoryAdapter(opts: { readonly?: boolean; comments?: boolean; upload?: boolean } = {}) {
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
      const e: StateEntry = { key, value, rev: (cur?.rev ?? 0) + 1, updated_at: 1000 + ++n, updated_by: alice }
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
  return { adapter, data, threads, calls }
}
