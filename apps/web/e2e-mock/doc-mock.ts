// 文档 M3 的 mock（docs/m3-contract.md §8–§10）：叠在 ArtifactMock 上面（后登记的 route 先跑，管不了的 fallback 给它）。
//   - 文档的同步：/api/v1/sync/{页面} 的 WebSocket 用 routeWebSocket 接到内存里的 Y.Doc（y-websocket 的协议：sync step1/step2/update），
//     Y.Doc 照服务器会写的样子手写（建议标记是 XmlText 的格式属性，块属性是 XmlElement 上的对象）；
//   - 修订建议的接口：列表、接受、拒绝、全部处理；处理时改内存里的 Y.Doc（改动推给连着的页面），再推 SSE page.suggestions；
//   - 导出（GET /pages/{id}/export）、导入（POST /workspaces/{ws}/import）、收件箱里的通知、只读的人。
import type { BrowserContext, Route, WebSocketRoute } from '@playwright/test'
import * as Y from 'yjs'
import { ArtifactMock, ME, WS } from './artifact-mock'

type Json = Record<string, any>

// ---------- y-websocket 的消息（lib0 的变长整数编码） ----------
const MSG_SYNC = 0
const STEP1 = 0
const STEP2 = 1
const UPDATE = 2

function encode(...parts: (number | Uint8Array)[]): Buffer {
  const out: number[] = []
  const uint = (n: number) => {
    while (n > 127) {
      out.push(128 | (n & 127))
      n = Math.floor(n / 128)
    }
    out.push(n)
  }
  for (const p of parts) {
    if (typeof p === 'number') uint(p)
    else {
      uint(p.length)
      for (const b of p) out.push(b)
    }
  }
  return Buffer.from(out)
}

class Decoder {
  pos = 0
  constructor(private u8: Uint8Array) {}
  uint() {
    let n = 0
    let mult = 1
    for (;;) {
      const b = this.u8[this.pos++]
      n += (b & 127) * mult
      mult *= 128
      if (b < 128) return n
    }
  }
  bytes() {
    const len = this.uint()
    const v = this.u8.subarray(this.pos, this.pos + len)
    this.pos += len
    return v
  }
}

export interface DocCall {
  method: string
  path: string
  query: Record<string, string>
  type?: string
  body?: any
}

/** 一组建议在 Y 文档里的样子：方便测试里写 */
export const ins = (id: string, author: Json, created_at = Date.now() - 600_000) => ({ suggestInsert: { id, author, created_at } })
export const del = (id: string, author: Json, created_at = Date.now() - 600_000) => ({ suggestDelete: { id, author, created_at } })

/** 往片段里加一块（先挂进文档再填内容，和 yrs 一样）；runs 是 [文字, 格式] */
export function block(parent: Y.XmlFragment | Y.XmlElement, name: string, attrs: Json, runs: [string, Json?][] = []) {
  const el = new Y.XmlElement(name)
  parent.insert(parent.length, [el])
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v as any)
  if (runs.length) {
    const t = new Y.XmlText()
    el.insert(0, [t])
    for (const [text, fmt] of runs) t.insert(t.length, text, fmt ?? {})
  }
  return el
}

const textOf = (el: Y.XmlElement | Y.XmlText): string =>
  el instanceof Y.XmlText
    ? (el.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === 'string' ? d.insert : '')).join('')
    : el
        .toArray()
        .map((c) => textOf(c as Y.XmlElement | Y.XmlText))
        .join('')

export class DocMock {
  docs = new Map<string, Y.Doc>()
  conns = new Map<string, Set<WebSocketRoute>>()
  calls: DocCall[] = []
  notifications: Json[] = []
  /** 导入时按文件名回错误 */
  importErrors: Record<string, { status: number; code: string; message: string }> = {}
  /** 看不到了的页面（docs/m5-contract.md §1.2）：同步连接用 4404 关 */
  denied = new Set<string>()
  /** 每页连了几次同步（测 4404 之后不重连） */
  opens = new Map<string, number>()
  private seq = 0

  constructor(public base: ArtifactMock) {}

  /** 加一页文档：title 进 Y.Text("title")，build 往正文片段里写 */
  addDoc(title: string, build: (frag: Y.XmlFragment) => void = () => {}, o: { parent_id?: string | null } = {}) {
    const page: Json = this.base.addDoc(title)
    if (o.parent_id) page.parent_id = o.parent_id
    const doc = new Y.Doc()
    doc.getText('title').insert(0, title)
    doc.transact(() => build(doc.getXmlFragment('default')))
    doc.on('update', (u: Uint8Array, origin: unknown) => {
      for (const ws of this.conns.get(page.id) ?? []) if (ws !== origin) ws.send(encode(MSG_SYNC, UPDATE, u))
    })
    this.docs.set(page.id, doc)
    return page
  }

  doc(id: string) {
    return this.docs.get(id)!
  }

  /** 收回权限：开着的同步连接用 4404 关掉，之后再连也是 4404 */
  revoke(id: string) {
    this.denied.add(id)
    for (const ws of this.conns.get(id) ?? []) ws.close({ code: 4404, reason: 'not_found' })
    this.conns.get(id)?.clear()
  }

  /** 文档里的建议，按组（和服务器的 GET /pages/{id}/suggestions 一样的形状） */
  suggestions(id: string) {
    const groups = new Map<string, Json>()
    const g = (s: Json, blockId: unknown) => {
      let x = groups.get(s.id)
      if (!x) groups.set(s.id, (x = { id: s.id, author: s.author ?? null, created_at: s.created_at ?? 0, inserted: '', deleted: '', blocks: [] as string[] }))
      if (typeof blockId === 'string' && !x.blocks.includes(blockId)) x.blocks.push(blockId)
      return x
    }
    const walk = (parent: Y.XmlFragment | Y.XmlElement) => {
      for (const c of parent.toArray()) {
        if (c instanceof Y.XmlElement) {
          const s = c.getAttribute('suggestion') as Json | undefined
          if (s?.id) {
            const x = g(s, c.getAttribute('id'))
            if (s.kind === 'delete') x.deleted += textOf(c)
            else x.inserted += textOf(c)
          }
          walk(c)
        } else if (c instanceof Y.XmlText) {
          const blockId = parent instanceof Y.XmlElement ? parent.getAttribute('id') : null
          for (const d of c.toDelta() as { insert: string; attributes?: Json }[]) {
            if (typeof d.insert !== 'string') continue
            const a = d.attributes ?? {}
            if (a.suggestInsert?.id) g(a.suggestInsert, blockId).inserted += d.insert
            if (a.suggestDelete?.id) g(a.suggestDelete, blockId).deleted += d.insert
          }
        }
      }
    }
    walk(this.doc(id).getXmlFragment('default'))
    return [...groups.values()]
  }

  /** 像服务器那样处理：接受 = 去掉插入的标记、删掉标了删除的；拒绝反过来。返回处理了的编号 */
  resolve(id: string, ids: Set<string>, action: 'accept' | 'reject') {
    const doc = this.doc(id)
    const done = new Set<string>()
    doc.transact(() => {
      const walk = (parent: Y.XmlFragment | Y.XmlElement) => {
        const kids = parent.toArray()
        for (let i = kids.length - 1; i >= 0; i--) {
          const c = kids[i]
          if (c instanceof Y.XmlElement) {
            const s = c.getAttribute('suggestion') as Json | undefined
            if (s?.id && ids.has(s.id)) {
              done.add(s.id)
              if ((s.kind === 'insert') === (action === 'accept')) c.removeAttribute('suggestion')
              else {
                parent.delete(i, 1)
                continue
              }
            }
            walk(c)
          } else if (c instanceof Y.XmlText) {
            const ops: { at: number; len: number; mark: string; keep: boolean }[] = []
            let at = 0
            for (const d of c.toDelta() as { insert: string; attributes?: Json }[]) {
              const len = typeof d.insert === 'string' ? d.insert.length : 1
              for (const mark of ['suggestInsert', 'suggestDelete']) {
                const m = d.attributes?.[mark]
                if (m?.id && ids.has(m.id)) {
                  done.add(m.id)
                  ops.push({ at, len, mark, keep: (mark === 'suggestInsert') === (action === 'accept') })
                }
              }
              at += len
            }
            for (const op of ops.reverse()) {
              if (op.keep) c.format(op.at, op.len, { [op.mark]: null })
              else c.delete(op.at, op.len)
            }
          }
        }
      }
      walk(doc.getXmlFragment('default'))
    })
    return [...done]
  }

  /** 装到一个浏览器上下文：先装 ArtifactMock，再装这个（role 给了就换掉 /me 里的角色，比如 viewer） */
  async install(ctx: BrowserContext, o: { me?: Json; role?: string } = {}) {
    const me = o.me ?? ME
    await this.base.install(ctx, { me })
    await ctx.route(
      (u) => u.pathname.startsWith('/api/v1/') && !/\/events$/.test(u.pathname),
      (route) => this.api(route, me, o.role),
    )
    await ctx.routeWebSocket(/\/api\/v1\/sync\//, (ws) => this.sync(ws))
  }

  private sync(ws: WebSocketRoute) {
    const id = decodeURIComponent(/\/api\/v1\/sync\/([^/?]+)/.exec(new URL(ws.url()).pathname)![1])
    const doc = this.docs.get(id)
    this.opens.set(id, (this.opens.get(id) ?? 0) + 1)
    if (!doc || this.denied.has(id)) return ws.close({ code: 4404, reason: 'not_found' })
    let set = this.conns.get(id)
    if (!set) this.conns.set(id, (set = new Set()))
    set.add(ws)
    ws.onClose(() => set!.delete(ws))
    ws.onMessage((raw) => {
      if (typeof raw === 'string') return
      const dec = new Decoder(new Uint8Array(raw))
      if (dec.uint() !== MSG_SYNC) return // 光标（awareness）不管
      const kind = dec.uint()
      const payload = dec.bytes()
      if (kind === STEP1) ws.send(encode(MSG_SYNC, STEP2, Y.encodeStateAsUpdate(doc, payload)))
      else if (kind === STEP2 || kind === UPDATE) Y.applyUpdate(doc, payload, ws)
    })
    // 也问一下页面那边有什么（离线时的改动）
    ws.send(encode(MSG_SYNC, STEP1, Y.encodeStateVector(doc)))
  }

  private async api(route: Route, me: Json, role?: string) {
    const req = route.request()
    const url = new URL(req.url())
    const p = url.pathname.slice('/api/v1'.length)
    const method = req.method()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    const err = (status: number, code: string, message = code) => json({ error: { code, message } }, status)
    const record = () => {
      const type = req.headers()['content-type'] ?? ''
      const buf = method === 'GET' ? null : req.postDataBuffer()
      const c: DocCall = { method, path: p, query: Object.fromEntries(url.searchParams), type }
      if (buf) c.body = type.includes('json') ? JSON.parse(buf.toString('utf8')) : buf
      this.calls.push(c)
      return c
    }
    let m: RegExpExecArray | null

    if (p === '/me' && role)
      return json({ user: { ...me, email: me.id + '@example.com', avatar: null, locale: 'zh' }, workspaces: [{ id: WS, name: '测试工作区', role, icon: null }] })
    if (p === '/me/notifications' && this.notifications.length)
      return json({ notifications: this.notifications, next_cursor: null, unread: this.notifications.filter((n) => !n.read_at).length })

    if ((m = /^\/pages\/([^/]+)\/suggestions$/.exec(p)) && method === 'GET' && this.docs.has(m[1])) {
      record()
      return json(this.suggestions(m[1]))
    }
    if ((m = /^\/pages\/([^/]+)\/suggestions\/resolve$/.exec(p)) && method === 'POST' && this.docs.has(m[1])) {
      const c = record()
      const all = this.suggestions(m[1]).filter((s) => !c.body?.author || s.author?.id === c.body.author)
      const ids = this.resolve(m[1], new Set(all.map((s) => s.id)), c.body.action)
      await this.base.emit('page.suggestions', { page_id: m[1], ids, action: c.body.action, by: me })
      return json({ ids })
    }
    if ((m = /^\/pages\/([^/]+)\/suggestions\/([^/]+)\/(accept|reject)$/.exec(p)) && method === 'POST' && this.docs.has(m[1])) {
      record()
      const sid = decodeURIComponent(m[2])
      if (!this.suggestions(m[1]).some((s) => s.id === sid)) return err(404, 'not_found')
      const ids = this.resolve(m[1], new Set([sid]), m[3] as 'accept' | 'reject')
      await this.base.emit('page.suggestions', { page_id: m[1], ids, action: m[3], by: me })
      return json({ ids })
    }
    if ((m = /^\/pages\/([^/]+)\/export$/.exec(p)) && method === 'GET' && this.docs.has(m[1])) {
      const c = record()
      const fmt = c.query.format
      const title = this.doc(m[1]).getText('title').toString()
      const types: Record<string, string> = {
        md: 'text/markdown; charset=utf-8',
        html: 'text/html; charset=utf-8',
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }
      if (!types[fmt]) return err(400, 'invalid_format')
      return route.fulfill({
        status: 200,
        headers: { 'content-type': types[fmt], 'content-disposition': `attachment; filename="export.${fmt}"; filename*=UTF-8''${encodeURIComponent(title)}.${fmt}` },
        body: fmt === 'docx' ? Buffer.from('PK\u0003\u0004fake-docx') : `# ${title}\n`,
      })
    }
    if (p === `/workspaces/${WS}/import` && method === 'POST') {
      const c = record()
      const name = c.query.filename ?? ''
      const e = this.importErrors[name]
      if (e) return err(e.status, e.code, e.message)
      const text = Buffer.isBuffer(c.body) ? c.body.toString('utf8') : ''
      const title = /^# (.+)$/m.exec(text)?.[1] ?? name.replace(/\.[^.]+$/, '')
      const page = this.addDoc(title, (frag) => block(frag, 'paragraph', { id: 'imp' + String(++this.seq).padStart(5, '0') }, [['导入的正文：' + (text.split('\n').find((l) => l && !l.startsWith('#')) ?? '')]]), {
        parent_id: c.query.parent_id ?? null,
      })
      return json(page, 201)
    }
    return route.fallback()
  }
}
