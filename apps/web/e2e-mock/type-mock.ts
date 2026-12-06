// 类型 M3 的 mock（docs/m3-contract.md §1–§7）：叠在 ArtifactMock 上面（后登记的 route 先跑，管不了的 fallback 给它）。
//   - 类型：内置的 checklist 用仓库里真的 types/checklist/（页面、SKILL.md、模板都是真的），原生的文档、数据库，测试再加别的；
//     列表、详情、从 zip / 网址安装（zip 不解析：测试先说好装进来的是什么）、卸载（还有作品在用 → 409 type_in_use + error.count）；
//   - 从类型建作品（POST /workspaces/{ws}/artifacts { type, title }，用模板）、作品库（GET /workspaces/{ws}/artifacts）；
//   - 类型作品：ArtifactView 带 type；/c/{票据}/… 的页面文件从类型取、content/ 下的从作品的版本取；content 能力的接口
//     （GET …/files/{path}?version=、GET …/files?version=、POST …/versions mode: patch + base_version），发了新版本推 SSE artifact.version。
// 作品的能力声明只给作品自己的（{}），类型的能力由网页从类型详情里合进去。
import type { BrowserContext, Route } from '@playwright/test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ArtifactMock, ME, WS, type MockArtifact } from './artifact-mock'

type Json = Record<string, any>

const runtime = readFileSync(fileURLToPath(new URL('../dist/_oaa/runtime.js', import.meta.url)))
const TYPES_DIR = fileURLToPath(new URL('../../../types/', import.meta.url))
const CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; default-src 'self' data: blob:; " +
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "connect-src 'self'; form-action 'none'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'"
const MIME: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', md: 'text/markdown; charset=utf-8', svg: 'image/svg+xml' }
const mimeOf = (p: string) => MIME[/\.([a-z0-9]+)$/i.exec(p)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream'

/** 一个目录里的文件（相对路径 → 内容） */
function readTree(dir: string, prefix = ''): Record<string, Buffer> {
  const out: Record<string, Buffer> = {}
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) Object.assign(out, readTree(full, prefix + name + '/'))
    else out[prefix + name] = readFileSync(full)
  }
  return out
}

export interface MockType {
  manifest: Json
  skill: string
  files: Record<string, Buffer>
  native: boolean
  builtin: boolean
  installed_by: Json | null
  installed_at: number | null
}

interface Typed {
  type: string
  version: string
  /** 第 n 版作品自己的文件（下标是版本号） */
  files: (Record<string, string> | null)[]
}

export class TypeMock {
  types = new Map<string, MockType>()
  typed = new Map<string, Typed>()
  /** 下一次从 zip 安装时装进来的类型（zip 不解析） */
  nextZip: MockType | null = null
  /** 从网址安装：网址 → 类型；没有的回 400 invalid_type */
  urls = new Map<string, MockType>()
  /** 这个 mock 管的写请求 */
  writes: { method: string; path: string; body: any; type?: string }[] = []

  constructor(public base: ArtifactMock) {
    const files = readTree(join(TYPES_DIR, 'checklist'))
    this.types.set('checklist', { manifest: JSON.parse(files['type.json'].toString()), skill: files['SKILL.md'].toString(), files, native: false, builtin: true, installed_by: null, installed_at: null })
    this.addNative('doc', { zh: '文档', en: 'Document' }, { zh: '多人一起写的文档', en: 'A document people write together' }, 'doc')
    this.addNative('database', { zh: '数据库', en: 'Database' }, { zh: '表格、看板、日历', en: 'Tables, boards and calendars' }, 'database')
  }

  private addNative(id: string, name: Json, description: Json, icon: string) {
    this.types.set(id, { manifest: { id, version: '1.0.0', name, description, icon }, skill: '', files: {}, native: true, builtin: true, installed_by: null, installed_at: null })
  }

  /** 一个装好的（或待装的）第三方类型：页面就是一个显示主内容文件的小页面 */
  makeType(id: string, name: Json, o: { description?: Json; icon?: string; version?: string; skill?: string; by?: Json } = {}): MockType {
    const index = `content/${id}.json`
    const manifest = { id, version: o.version ?? '1.0.0', name, description: o.description ?? null, icon: o.icon ?? id, entry: 'index.html', content: { root: 'content/', index, template: 'template/' }, capabilities: { content: {}, state: {} }, runtime: '1' }
    const page = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${id}</title></head><body><h1 id="type">${id}</h1><pre id="content">loading</pre>
<script>oaa.ready.then(async () => { const c = await oaa.use('content'); document.getElementById('content').textContent = c ? await c.read() : 'no content' })</script></body></html>`
    return {
      manifest,
      skill: o.skill ?? `# ${id}\n\nWrite \`${index}\`.`,
      files: { 'type.json': Buffer.from(JSON.stringify(manifest)), 'SKILL.md': Buffer.from(o.skill ?? ''), 'index.html': Buffer.from(page), [`template/${index}`]: Buffer.from('{}') },
      native: false,
      builtin: false,
      installed_by: o.by ?? ME,
      installed_at: Date.now() - 86400_000,
    }
  }

  install1(t: MockType) {
    this.types.set(t.manifest.id, t)
    return t
  }

  /** 从类型建一个作品（files 覆盖模板里的同名文件） */
  createTyped(typeId: string, title: string, o: { author?: Json; files?: Record<string, string>; versions?: number; updatedAgo?: number; parent_id?: string | null } = {}): MockArtifact {
    const t = this.types.get(typeId)!
    const tpl: Record<string, string> = {}
    for (const [p, b] of Object.entries(t.files)) if (p.startsWith('template/')) tpl[p.slice('template/'.length)] = b.toString()
    const first = { ...tpl, ...(o.files ?? {}) }
    const n = o.versions ?? 1
    const a = this.base.addArtifact(title, Array.from({ length: n }, (_, i) => `<!-- ${typeId} v${i + 1} -->`), { capabilities: {}, author: o.author ?? ME, parent_id: o.parent_id ?? null })
    if (o.updatedAgo !== undefined) {
      a.page.updated_at = Date.now() - o.updatedAgo
      for (const v of a.versions) v.created_at = Math.min(v.created_at, a.page.updated_at)
    }
    this.typed.set(a.page.id, { type: typeId, version: t.manifest.version, files: [null, ...Array.from({ length: n }, () => ({ ...first }))] })
    return a
  }

  /** 别人（agent）发一版内容：推 SSE artifact.version */
  async publishContent(id: string, files: Record<string, string>, author: Json) {
    const ty = this.typed.get(id)!
    const v = this.base.publish(id, `<!-- v -->`, author)
    ty.files[v.seq] = { ...ty.files[v.seq - 1]!, ...files }
    this.base.artifacts.get(id)!.page.updated_at = Date.now()
    await this.base.emit('artifact.version', { page_id: id, seq: v.seq, author })
    return v.seq
  }

  /** 类型被卸载了：作品留着，ArtifactView.type 变成 null */
  dropType(id: string) {
    this.types.delete(id)
  }

  summary(t: MockType) {
    const m = t.manifest
    return { id: m.id, version: m.version, versions: [m.version], name: m.name, description: m.description, icon: m.icon, native: t.native, builtin: t.builtin, installed_by: t.installed_by, installed_at: t.installed_at }
  }

  typeRef(ty: Typed) {
    const t = this.types.get(ty.type)
    if (!t) return null
    return { id: ty.type, version: t.manifest.version, major: Number(String(t.manifest.version).split('.')[0]), name: t.manifest.name, icon: t.manifest.icon, native: false }
  }

  view(a: MockArtifact) {
    const ty = this.typed.get(a.page.id)
    const v = this.base.view(a)
    return ty ? { ...v, type_id: ty.type, type: this.typeRef(ty) } : { ...v, type: null }
  }

  /** 作品库的一项：ArtifactView 再加上建的人（服务器的 creator） */
  libraryItem(a: MockArtifact) {
    // 和服务器一样：created_by 是字符串 id，creator 是 { kind, id, name }
    const by = a.versions[0].author
    return { ...this.view(a), created_by: by?.id ?? null, creator: by, updated_at: a.page.updated_at }
  }

  async install(ctx: BrowserContext, o: { me?: Json } = {}) {
    const me = o.me ?? ME
    await this.base.install(ctx, { me })
    await ctx.route((u) => u.pathname.startsWith('/api/v1/') && !/\/events$/.test(u.pathname), (route) => this.api(route, me))
    await ctx.route((u) => u.pathname.startsWith('/c/'), (route) => this.content(route))
  }

  private content(route: Route) {
    const url = new URL(route.request().url())
    const m = /^\/c\/([^/]+)\/(.*)$/.exec(url.pathname)!
    const tk = this.base.tickets.get(m[1])
    const ty = tk && this.typed.get(tk.id)
    if (!tk || !ty) return route.fallback()
    const headers = { 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*', 'referrer-policy': 'no-referrer' }
    const path = decodeURIComponent(m[2] || 'index.html')
    if (path === '__oaa/runtime.js') return route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', headers, body: runtime })
    const t = this.types.get(ty.type)
    const root = t?.manifest.content?.root ?? 'content/'
    let body: string | Buffer | undefined
    if (path.startsWith(root)) body = ty.files[tk.seq]?.[path]
    else body = t?.files[path === '' ? t.manifest.entry : path]
    if (body === undefined) return route.fulfill({ status: 404, contentType: 'text/plain', headers, body: 'not found' })
    const type = mimeOf(path)
    if (type.startsWith('text/html')) {
      const tag = `<script src="/c/${m[1]}/__oaa/runtime.js" data-oaa-channel="${tk.channel}"></script>`
      const s = body.toString()
      body = /<head[^>]*>/i.test(s) ? s.replace(/<head[^>]*>/i, (h) => h + tag) : tag + s
    }
    return route.fulfill({ status: 200, contentType: type, headers, body })
  }

  private async api(route: Route, me: Json) {
    const req = route.request()
    const url = new URL(req.url())
    const p = url.pathname.slice('/api/v1'.length)
    const method = req.method()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    const err = (status: number, code: string, extra: Json = {}) => json({ error: { code, message: extra.message ?? code, ...extra } }, status)
    const ctype = req.headers()['content-type'] ?? ''
    const record = () => {
      const body = method === 'GET' || method === 'DELETE' ? null : ctype.includes('json') ? req.postDataJSON() : req.postDataBuffer()
      this.writes.push({ method, path: p + url.search, body, type: ctype })
      return body
    }
    const admin = me.id === ME.id
    let m: RegExpExecArray | null

    if (p === `/workspaces/${WS}/types`) {
      if (method === 'GET') return json({ types: [...this.types.values()].map((t) => this.summary(t)).sort((a, b) => (a.id < b.id ? -1 : 1)) })
      if (method === 'POST') {
        const body = record()
        if (!admin) return err(403, 'forbidden')
        let t: MockType | null | undefined
        if (ctype.includes('application/zip')) {
          t = this.nextZip
          this.nextZip = null
          if (!t) return err(400, 'invalid_type', { message: 'type.json is missing' })
        } else if (ctype.includes('json')) {
          t = this.urls.get(body?.url)
          if (!t) return err(400, 'invalid_type', { message: 'could not download ' + body?.url })
        } else return err(415, 'unsupported_media_type')
        if (this.types.get(t.manifest.id)?.manifest.version === t.manifest.version) return err(409, 'type_exists')
        this.types.set(t.manifest.id, t)
        return json(this.summary(t), 201)
      }
    }
    if ((m = new RegExp(`^/workspaces/${WS}/types/([^/]+)$`).exec(p))) {
      const id = decodeURIComponent(m[1])
      const t = this.types.get(id)
      if (!t) return err(404, 'not_found')
      if (method === 'GET')
        return json({
          type: t.manifest,
          skill: t.skill,
          files: Object.entries(t.files).map(([path, b]) => ({ path, size: b.length, mime: mimeOf(path) })),
        })
      if (method === 'DELETE') {
        record()
        if (!admin) return err(403, 'forbidden')
        if (t.native || t.builtin) return err(400, 'builtin_type')
        const count = [...this.typed.entries()].filter(([aid, ty]) => ty.type === id && this.base.artifacts.has(aid) && this.base.pages.some((x) => x.id === aid)).length
        if (count) return err(409, 'type_in_use', { count, message: `${count} artifacts use this type` })
        this.types.delete(id)
        return route.fulfill({ status: 204 })
      }
    }
    if (p === `/workspaces/${WS}/artifacts`) {
      if (method === 'GET') {
        const list = [...this.base.artifacts.values()].filter((a) => this.base.pages.some((x) => x.id === a.page.id))
        return json({ artifacts: list.map((a) => this.libraryItem(a)).sort((a, b) => b.updated_at - a.updated_at) })
      }
      if (method === 'POST') {
        const body = record()
        if (!this.types.has(body?.type) || this.types.get(body.type)!.native) return err(400, 'unknown_type')
        const a = this.createTyped(body.type, body.title ?? '', { author: me, parent_id: body.parent_id ?? null })
        this.base.emit('page.created', { ...a.page })
        return json(this.view(a), 201)
      }
    }
    if ((m = /^\/artifacts\/([^/]+)(\/.*)?$/.exec(p))) {
      const a = this.base.artifacts.get(m[1])
      const ty = this.typed.get(m[1])
      if (!a || !ty) return route.fallback()
      const rest = m[2] ?? ''
      const live = a.versions[a.versions.length - 1].seq
      let r: RegExpExecArray | null
      if (rest === '' && method === 'GET') return json(this.view(a))
      if ((r = /^\/files\/(.+)$/.exec(rest)) && method === 'GET') {
        const path = r[1].split('/').map(decodeURIComponent).join('/')
        const v = Number(url.searchParams.get('version') ?? live)
        const f = ty.files[v]?.[path]
        if (f === undefined) return err(404, 'not_found')
        return route.fulfill({ status: 200, contentType: mimeOf(path), body: f })
      }
      if (rest === '/files' && method === 'GET') {
        const v = Number(url.searchParams.get('version') ?? live)
        return json({ files: Object.entries(ty.files[v] ?? {}).map(([path, c]) => ({ path, size: Buffer.byteLength(c), mime: mimeOf(path), hash: 'h' })) })
      }
      if (rest === '/versions' && method === 'POST') {
        const body = record()
        if (body?.base_version !== undefined && body.base_version !== live) return err(409, 'version_conflict', { live_version: live })
        const root = this.types.get(ty.type)?.manifest.content?.root ?? 'content/'
        const files: { path: string; content: string }[] = body?.files ?? []
        if (files.some((f) => !f.path.startsWith(root))) return err(400, 'path_reserved_by_type')
        const next = body?.mode === 'patch' ? { ...ty.files[live]! } : {}
        for (const f of files) next[f.path] = f.content
        for (const x of body?.remove ?? []) delete next[x]
        const v = this.base.publish(a.page.id, '<!-- v -->', me)
        if (body?.label) v.label = body.label
        ty.files[v.seq] = next
        a.page.updated_at = Date.now()
        this.base.emit('artifact.version', { page_id: a.page.id, seq: v.seq, author: me })
        return json(this.base.versionView(a, v, true), 201)
      }
    }
    return route.fallback()
  }
}
