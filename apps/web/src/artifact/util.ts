// 作品页面用的纯函数：版本标记、锚点摘要（含页面发来的请求）、顶栏正在看的人、票据是否还能用、页面报错的文字、上传文件的类型。
// 不碰 DOM，单元测试在 test/artifact.test.ts。

/** 服务器的时间戳：现有接口是毫秒；秒级的（比秒级票据的 exp 习惯写法）也认，小于 1e12 的当秒 */
export const toMs = (t: number | null | undefined): number => (!t ? 0 : t < 1e12 ? t * 1000 : t)

export interface VersionLike {
  seq: number
  label?: string | null
  created_at?: number | null
  author?: { id?: string; name?: string | null; kind?: string } | null
}

/** 版本标记：“v3 · Claude · 2 分钟前”。ago 是“多久以前”的格式化（界面语言的那个） */
export function versionLabel(v: VersionLike, ago: (ms: number) => string): string {
  const parts = [`v${v.seq}`]
  const who = v.author?.name?.trim()
  if (who) parts.push(who)
  const when = v.created_at ? ago(toMs(v.created_at)) : ''
  if (when) parts.push(when)
  return parts.join(' · ')
}

/** 版本列表里的一项：单独一版，或折起来的一串自动保存（docs/m4-contract.md §2.2） */
export type VersionRow<V> = { kind: 'one'; v: V } | { kind: 'run'; key: string; items: V[] }

/**
 * 把连续的自动保存折成一串：同一个人、都没有 label、相邻两版间隔 ≤ gapMs（默认 10 分钟），至少 2 版。
 * keep 里的版本（最新版、正在看的版）总是单独一行，也会打断一串。list 是从新到旧排好的。
 */
export function groupVersions<V extends VersionLike>(list: readonly V[], keep: readonly number[] = [], gapMs = 10 * 60_000): VersionRow<V>[] {
  const rows: VersionRow<V>[] = []
  let run: V[] = []
  const close = () => {
    if (run.length >= 2) rows.push({ kind: 'run', key: `${run[0].seq}-${run[run.length - 1].seq}`, items: run })
    else for (const v of run) rows.push({ kind: 'one', v })
    run = []
  }
  for (const v of list) {
    const who = v.author?.id ?? null
    const joinable = !v.label?.trim() && who !== null && !keep.includes(v.seq)
    if (!joinable) {
      close()
      rows.push({ kind: 'one', v })
      continue
    }
    const prev = run[run.length - 1]
    if (prev && (prev.author?.id !== who || Math.abs(toMs(prev.created_at) - toMs(v.created_at)) > gapMs)) close()
    run.push(v)
  }
  close()
  return rows
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const clip = (s: string, max: number) => (Array.from(s).length > max ? Array.from(s).slice(0, max - 1).join('') + '…' : s)
// 页面自己存的锚点里，这些字段最像给人看的说明
const LABEL_KEYS = ['label', 'title', 'text', 'quote', 'name', 'summary', 'description']

/**
 * 评论锚点（`anchor.data`，页面自己定的任意 JSON）的一行摘要：字符串就是它本身；对象里有 label、title 这类字段用它；
 * 其他的给紧凑的 JSON。都压成一行、最多 max 个字。没有锚点返回 null。
 */
export function anchorSummary(data: unknown, max = 80): string | null {
  if (data === null || data === undefined) return null
  if (typeof data === 'string') return oneLine(data) ? clip(oneLine(data), max) : null
  if (typeof data === 'number' || typeof data === 'boolean') return String(data)
  if (typeof data === 'object' && !Array.isArray(data)) {
    const o = data as Record<string, unknown>
    for (const k of LABEL_KEYS) {
      const v = o[k]
      if (typeof v === 'string' && oneLine(v)) return clip(oneLine(v), max)
    }
    if (!Object.keys(o).length) return null
  }
  let s: string
  try {
    s = JSON.stringify(data) ?? ''
  } catch {
    s = String(data)
  }
  s = oneLine(s)
  return s ? clip(s, max) : null
}

/**
 * 页面发来的请求（docs/m2-contract.md §4）：评论串的锚点是 `{ data: { kind: 'request', data } }`。
 * 是请求就给出它带的 data（没带是 null），不是返回 null。
 */
export function requestOf(anchor: unknown): { data: unknown } | null {
  const d = (anchor as { data?: unknown } | null | undefined)?.data
  if (!d || typeof d !== 'object' || Array.isArray(d) || (d as { kind?: unknown }).kind !== 'request') return null
  return { data: (d as { data?: unknown }).data ?? null }
}

/** 评论串锚点在评论栏里的一行摘要：页面发来的请求用它带的 data（没带就不显示），别的用页面存的 anchor.data */
export function threadAnchorLabel(anchor: unknown): string | null {
  const r = requestOf(anchor)
  return anchorSummary(r ? r.data : (anchor as { data?: unknown } | null | undefined)?.data)
}

export interface ViewerLike {
  id: string
  name: string
  kind?: string
  avatar?: string | null
}

/**
 * 房间里的连接（`{ conn, person }`）→ 顶栏上显示的人：同一个人开了几个标签页只算一次；自己不显示
 * （和文档页顶栏的“正在看”一样，自己不算在头像里）；按进房间的先后，没有 id 的跳过。
 */
export function viewersOf<P extends ViewerLike>(peers: readonly { person: P }[], me: string): P[] {
  const seen = new Map<string, P>()
  for (const { person: p } of peers) {
    if (!p?.id || (p.id === me && p.kind !== 'agent')) continue
    const k = (p.kind === 'agent' ? 'a:' : 'u:') + p.id
    if (!seen.has(k)) seen.set(k, p)
  }
  return [...seen.values()]
}

export interface TicketLike {
  expires_at: number
}

/** 票据离过期还够不够 margin（默认 5 分钟）：不够就重新要。只在（重新）加载页面时看 */
export const ticketFresh = (t: TicketLike | null | undefined, now = Date.now(), margin = 5 * 60_000) => !!t && toMs(t.expires_at) - now > margin

export interface PageErrorLike {
  message: string
  stack?: string
  at?: number
}

/** “复制给 agent”的文字：一行说明是哪个作品哪一版，下面逐条列出错误（同样的只列一次，带次数） */
export function errorReport(header: string, errors: PageErrorLike[]): string {
  const seen = new Map<string, { e: PageErrorLike; n: number }>()
  for (const e of errors) {
    const k = e.message + '\n' + (e.stack ?? '')
    const x = seen.get(k)
    if (x) x.n++
    else seen.set(k, { e, n: 1 })
  }
  const lines = [header]
  let i = 0
  for (const { e, n } of seen.values()) {
    lines.push(`${++i}. ${e.message}${n > 1 ? ` (×${n})` : ''}`)
    const stack = (e.stack ?? '').trim()
    // 栈里第一行常常就是 message，别重复
    const rest = stack
      .split('\n')
      .map((l) => l.trim())
      .filter((l, j) => l && !(j === 0 && e.message.includes(l)))
    for (const l of rest.slice(0, 8)) lines.push('   ' + l)
  }
  return lines.join('\n')
}

/** 上传的文件按什么类型发：zip、HTML，别的不收（null） */
export function importType(file: { name?: string; type?: string }): 'application/zip' | 'text/html' | null {
  const name = (file.name ?? '').toLowerCase()
  const type = (file.type ?? '').toLowerCase()
  if (name.endsWith('.zip') || /zip/.test(type)) return 'application/zip'
  if (name.endsWith('.html') || name.endsWith('.htm') || type.startsWith('text/html')) return 'text/html'
  return null
}

/** 用文件名当作品标题：去掉目录和扩展名 */
export const titleFromFile = (name: string) =>
  (name.split(/[\\/]/).pop() ?? '')
    .replace(/\.(zip|html?)$/i, '')
    .trim()

/** 全屏地址：/p/{id}/full，看旧版时带 ?version= */
export const fullPath = (id: string, version?: number | null) => `/p/${id}/full${version ? `?version=${version}` : ''}`
/** /p/{id}/full[?version=N] → { id, version } */
export function fullOf(path: string): { id: string; version: number | null } | null {
  const m = /^\/p\/([^/?#]+)\/full\/?(?:[?#]|$)/.exec(path)
  if (!m) return null
  const v = /[?&]version=(\d+)/.exec(path)?.[1]
  return { id: m[1], version: v ? Number(v) : null }
}
