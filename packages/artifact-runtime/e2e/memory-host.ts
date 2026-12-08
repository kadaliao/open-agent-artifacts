// 真浏览器里测 content（docs/m3-contract.md §3）和类型页面用的“内存宿主”：一个 Node 静态服务器 + 一个宿主页面。
// 宿主页面里每个人一个 sandbox="allow-scripts" 的 iframe（各自一个宿主、一个频道）；“服务器”是宿主页面里的内存对象：
//   - 作品的版本（content.read / list / save，base_version 不是最新版 → 409 version_conflict，current 是最新版本号），
//     发了新版本像 SSE 的 artifact.version 那样给所有宿主 pushVersion；
//   - 共享状态（默认写入规则 editors：只读成员写 → 403 forbidden），写了像 SSE 的 artifact.state 那样 pushState；
//   - 公开访客（readonly）：只读适配器，没有 content（和服务器的分享页一样只给 user、state），页面要自己 fetch 内容。
// 作品页面由测试给（page(who, path)）：HTML 在 <head> 后面注入运行时，和服务器一样带 CSP sandbox。
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))

export const CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; default-src 'self' data: blob:; " +
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "font-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'"

export interface Viewer {
  /** iframe 的 id，也是频道、内容地址里的那一段 */
  id: string
  person: { id: string; name: string; kind: 'user' | 'agent' | 'anonymous'; avatar: null; role: string | null }
  /** 公开链接的访客：只读适配器，没有 content */
  readonly?: boolean
}

export interface HostOptions {
  viewers: Viewer[]
  /** 作品的能力声明 */
  declared: Record<string, unknown>
  /** 第 1 版的文件 */
  files: Record<string, string>
  /** 类型的 content.index（HostInfo.content.index）；自由作品不给 */
  index?: string
  title?: string
}

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  md: 'text/markdown; charset=utf-8',
}
export const mimeOf = (path: string) => TYPES[/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream'

/** 宿主页面：opts 以 JSON 放进去，“服务器”和宿主都在页面里 */
export function hostPage(o: HostOptions): string {
  const cfg = JSON.stringify(o).replace(/</g, '\\u003c')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>host</title>
<style>body{margin:0;display:flex;gap:8px;padding:8px;background:#ddd} iframe{width:440px;height:640px;border:1px solid #999;background:#fff}</style>
</head><body>
${o.viewers.map((v) => `<iframe id="${v.id}" sandbox="allow-scripts"></iframe>`).join('\n')}
<script src="/host.js"></script>
<script>
  const cfg = ${cfg}
  const E = (code, message, o) => new OaaHost.AdapterError(code, message, o)
  const people = Object.fromEntries(cfg.viewers.map((v) => [v.id, v.person]))
  const hosts = {}
  window.hosts = hosts
  // ---- “服务器” ----
  const server = { versions: [null, { ...cfg.files }], authors: [null, null], state: new Map(), saves: [] }
  window.server = server
  const live = () => server.versions.length - 1
  const later = (f) => setTimeout(f, 5)
  // 别人（agent）发一版：像 SSE 那样推给所有宿主
  window.publish = (files, author) => {
    server.versions.push({ ...server.versions[live()], ...files })
    server.authors.push(author || null)
    const v = live()
    later(() => { for (const h of Object.values(hosts)) h.pushVersion(OaaHost.versionChangeFromEvent({ page_id: 'art1', seq: v, author })) })
    return v
  }
  const canWrite = (me) => me.kind !== 'anonymous' && me.role !== 'viewer'
  const stateEvent = (e) => later(() => { for (const h of Object.values(hosts)) h.pushState(OaaHost.stateChangeFromEvent(e)) })
  function adapterFor(v) {
    const me = v.person
    const a = {
      readonly: !!v.readonly,
      async me() { return me },
      async members() { return Object.values(people).filter((p) => p.kind !== 'anonymous') },
      async stateGet(key) { const e = server.state.get(key); return e ? (v.readonly ? { ...e, created_by: null, updated_by: null } : e) : null },
      async stateList(prefix) {
        return [...server.state.values()].filter((e) => e.key.startsWith(prefix)).sort((x, y) => (x.key < y.key ? -1 : 1))
          .map((e) => (v.readonly ? { ...e, created_by: null, updated_by: null } : e))
      },
      async stateSet(key, value, ifRev) {
        if (v.readonly) throw E('read_only', 'public link', { status: 403 })
        if (!canWrite(me)) throw E('forbidden', 'only editors may write ' + key, { status: 403 })
        const cur = server.state.get(key) || null
        if (ifRev !== undefined && (cur ? cur.rev : 0) !== ifRev) throw E('rev_conflict', 'changed meanwhile', { status: 409, current: cur })
        const e = { key, value, rev: (cur ? cur.rev : 0) + 1, created_by: cur ? cur.created_by : me, updated_at: Date.now(), updated_by: me }
        server.state.set(key, e)
        stateEvent({ page_id: 'art1', key, rev: e.rev, value, created_by: e.created_by, updated_at: e.updated_at, by: me })
        return e
      },
      async stateDelete(key, ifRev) {
        if (v.readonly) throw E('read_only', 'public link', { status: 403 })
        if (!canWrite(me)) throw E('forbidden', 'only editors may write ' + key, { status: 403 })
        const cur = server.state.get(key) || null
        if (ifRev !== undefined && (cur ? cur.rev : 0) !== ifRev) throw E('rev_conflict', 'changed meanwhile', { status: 409, current: cur })
        server.state.delete(key)
        stateEvent({ page_id: 'art1', key, rev: (cur ? cur.rev : 0) + 1, deleted: true, by: me })
      },
    }
    if (v.readonly) return a // 只读：不给 content，测页面退回用相对路径读内容的那条路（0.6 以前的公开链接是这样）
    a.contentRead = async (path, version) => {
      const files = server.versions[version]
      if (!files) throw E('not_found', 'no version ' + version, { status: 404 })
      if (!(path in files)) throw E('not_found', 'no file ' + path, { status: 404 })
      return files[path]
    }
    a.contentList = async (version) =>
      Object.entries(server.versions[version] || {}).map(([path, c]) => ({ path, size: new TextEncoder().encode(c).length, mime: 'application/json' }))
        .sort((x, y) => (x.path < y.path ? -1 : 1))
    a.contentSave = async (files, o) => {
      if (!canWrite(me)) throw E('forbidden', 'only editors may publish', { status: 403 })
      if (o.base !== live()) throw E('version_conflict', 'v' + o.base + ' is not the latest', { status: 409, current: live() })
      if (cfg.index && files.some((f) => !f.path.startsWith(cfg.index.split('/')[0] + '/'))) throw E('path_reserved_by_type', 'outside content/', { status: 400 })
      const next = { ...server.versions[live()] }
      for (const f of files) next[f.path] = f.content
      for (const p of o.remove || []) delete next[p]
      server.versions.push(next)
      server.authors.push(me)
      server.saves.push({ by: me.name, base: o.base, label: o.label || null })
      const seq = live()
      later(() => { for (const h of Object.values(hosts)) h.pushVersion(OaaHost.versionChangeFromEvent({ page_id: 'art1', seq, author: me })) })
      return { version: seq }
    }
    return a
  }
  for (const v of cfg.viewers) {
    const iframe = document.getElementById(v.id)
    const caps = OaaHost.capabilityInfo(cfg.declared)
    // 公开链接：服务器的分享页只给 user、state
    if (v.readonly) caps.capabilities = caps.capabilities.filter((c) => c === 'user' || c === 'state')
    hosts[v.id] = OaaHost.createArtifactHost({
      iframe, channel: 'chan-' + v.id, adapter: adapterFor(v),
      info: { artifact: { id: 'art1', title: cfg.title || 'Artifact', version: live(), live: true }, theme: 'light', viewer: v.person, ...caps,
        content: cfg.index ? { index: cfg.index } : null },
    })
    iframe.src = '/c/' + v.id + '/index.html'
  }
</script></body></html>`
}

/** 静态服务器：/host.html、/host.js、/c/{who}/__oaa/runtime.js，其余 /c/{who}/{path} 交给 page(who, path)（null → 404） */
export async function serve(o: HostOptions, page: (who: string, path: string) => string | Buffer | null): Promise<{ base: string; close(): Promise<void> }> {
  const runtime = readFileSync(dist + 'runtime.js')
  const hostJs = readFileSync(dist + 'host.iife.js')
  const html = hostPage(o)
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    const send = (status: number, type: string, body: string | Buffer, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...headers })
      res.end(body)
    }
    const content = { 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*' }
    if (url.pathname === '/host.html') return send(200, 'text/html; charset=utf-8', html)
    if (url.pathname === '/host.js') return send(200, 'text/javascript; charset=utf-8', hostJs)
    const m = /^\/c\/([^/]+)\/(.*)$/.exec(decodeURIComponent(url.pathname))
    if (!m) return send(404, 'text/plain', 'not found')
    const [, who, path] = m
    if (path === '__oaa/runtime.js') return send(200, 'text/javascript; charset=utf-8', runtime, content)
    const body = page(who, path || 'index.html')
    if (body === null) return send(404, 'text/plain; charset=utf-8', 'not found', content)
    const type = mimeOf(path || 'index.html')
    if (type.startsWith('text/html')) {
      // 和服务器一样：在第一个 <head …> 后面注入运行时
      const tag = `<script src="/c/${who}/__oaa/runtime.js" data-oaa-channel="chan-${who}"></script>`
      const s = String(body)
      return send(200, type, /<head[^>]*>/i.test(s) ? s.replace(/<head[^>]*>/i, (h) => h + tag) : tag + s, content)
    }
    send(200, type, body, content)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  }
}

export const editor = (id: string, name: string) => ({ id, name, kind: 'user' as const, avatar: null, role: 'editor' })
export const viewer = (id: string, name: string) => ({ id, name, kind: 'user' as const, avatar: null, role: 'viewer' })
export const visitor = { id: 'anonymous', name: 'Visitor', kind: 'anonymous' as const, avatar: null, role: null }
