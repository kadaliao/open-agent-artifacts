// 宿主的 Node 服务（示意）：宿主自己管登录，给浏览器发 Open Agent Artifacts 的 JWT；页面上的 <oad-editor> / <oad-viewer> 带着 JWT 直接调 Open Agent Artifacts。
// Open Agent Artifacts 用 JWT 登录跑，并且允许宿主的 origin 跨域（CORS、WebSocket 的 Origin 检查、图片的签名地址都靠它）：
//   OAA_AUTH=jwt OAA_JWT_SECRET=<密钥> OAA_ALLOWED_ORIGINS=http://localhost:5184 open-agent-artifacts serve
//
//   浏览器 ──► 本服务（:5184）  ├ /token：当前用户的 JWT（signJwt）
//      │                        ├ /host/page：宿主后端替当前用户找（没有就建）一页（withUser），顺便告诉页面 Open Agent Artifacts 在哪
//      │                        ├ /host/artifact：同样，一个作品（artifact/index.html，午饭投票）；POST /host/artifact/publish 发一个新版本
//      │                        ├ /oad/*：@open-agent-artifacts/elements 的 dist（真实项目用 CDN）
//      │                        ├ /artifact：嵌作品的宿主页面（artifact.html，<oaa-artifact>）
//      │                        └ /：宿主页面（index.html）
//      └──── 直连（CORS）──────► Open Agent Artifacts（:8848）：/api/*、协作编辑的 WebSocket、图片（签名地址）
//
// 第二种写法（PROXY=1）：本服务把 /api/*（含 WebSocket）原样转给 Open Agent Artifacts，页面只和宿主同一个域名打交道（base-url 不给）。
// 不想让浏览器看到 Open Agent Artifacts 的地址、或者服务器只听内网时用。
// 环境变量：PORT（默认 5184）、OAA_URL（默认 http://127.0.0.1:8848，后端调它）、OAA_PUBLIC_URL（浏览器连的地址，默认同 OAA_URL）、
// OAA_JWT_SECRET（必填，和服务器一样）、PROXY（1：转发 /api）
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'
import { dirname, extname, join, normalize } from 'node:path'
import { createClient, signJwt } from '@open-agent-artifacts/client/node'

const PORT = Number(process.env.PORT ?? 5184)
const OAD = new URL(process.env.OAA_URL ?? 'http://127.0.0.1:8848')
const PROXY = process.env.PROXY === '1'
// 页面上元素的 base-url：直连时是浏览器能连到的 Open Agent Artifacts 地址；转发时空（同源）
const BASE_URL = PROXY ? '' : (process.env.OAA_PUBLIC_URL ?? OAD.origin).replace(/\/+$/, '')
const SECRET = process.env.OAA_JWT_SECRET
if (!SECRET) throw new Error('要设 OAA_JWT_SECRET（和 Open Agent Artifacts 服务器的一样）')
const here = new URL('.', import.meta.url).pathname
const ELEMENTS = join(dirname(createRequire(import.meta.url).resolve('@open-agent-artifacts/elements/package.json')), 'dist')
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }

// 宿主的“登录”：演示用 cookie 里的 demo_user（没有就是 alice）。真的服务换成自己的会话。
const USERS = { alice: { id: 'alice', name: 'Alice 王', email: 'alice@example.com' }, bob: { id: 'bob', name: 'Bob 李', email: 'bob@example.com' } }
const userOf = (req) => USERS[/(?:^|;\s*)demo_user=([a-z]+)/.exec(req.headers.cookie ?? '')?.[1]] ?? USERS.alice

// 后端自己调 Open Agent Artifacts：同一个 JWT 密钥，withUser 替当前用户签
const admin = createClient({ baseUrl: OAD.origin, jwtSecret: SECRET, jwtTtl: 600 })
let shared = null // 演示：大家用同一页、同一个库（第一次有人来时建）
async function demoPage(user) {
  const u = admin.withUser(user.id, { name: user.name, email: user.email })
  const ws = await u.defaultWorkspace()
  shared ??= (async () => {
    const page = await u.createPage(ws, { title: '宿主里的共享页' })
    // 一张图：<img> 带不了 JWT，元素会换成签名地址（POST /files/sign）
    const img = await u.upload(ws, png(), { name: '示意图.png' })
    await u.putContent(page.id, { markdown: `宿主后端写的第一段。\n\n![示意图](${img.url})` })
    const db = await u.createDatabase(ws, { title: '任务', schema: { props: [{ name: '状态', type: 'select', options: ['要做', '在做', '做完'] }] } })
    const title = db.schema.props.find((p) => p.type === 'title').key
    await u.addRows(db.page.id, [{ props: { [title]: '写周报' } }, { props: { [title]: '看评论' } }])
    return { pageId: page.id, dbId: db.page.id }
  })()
  return shared
}

/** 一张 64×40 的渐变 PNG（演示用，不带图片库） */
// 演示的作品：午饭投票（artifact/index.html）。声明共享状态（votes/ 下每人只能写自己建的键）、看的人、下载
let sharedArtifact = null
async function demoArtifact(user) {
  const u = admin.withUser(user.id, { name: user.name, email: user.email })
  sharedArtifact ??= (async () => {
    const ws = await u.defaultWorkspace()
    const a = await u.createArtifact(ws, {
      title: '午饭投票',
      files: [{ path: 'index.html', content: readFileSync(join(here, 'artifact/index.html'), 'utf8') }],
      capabilities: { state: { rules: { 'votes/': 'own' } }, user: {}, downloads: {} },
    })
    return a.id
  })()
  sharedArtifact.catch(() => (sharedArtifact = null))
  return sharedArtifact
}

/** 宿主后端发一个新版本：按 old_text 改标题（editArtifact），base_version 用现在的最新版 */
async function publishDemo(user) {
  const u = admin.withUser(user.id, { name: user.name, email: user.email })
  const id = await demoArtifact(user)
  const a = await u.artifact(id)
  const html = await (await u.artifactFile(id, 'index.html')).text()
  const old = /<h1 id="title">[^<]*<\/h1>/.exec(html)[0]
  const v = await u.editArtifact(id, {
    base_version: a.live_version,
    edits: [{ old_text: old, new_text: `<h1 id="title">今天中午吃什么？（第 ${a.live_version + 1} 版）</h1>` }],
  })
  return { version: v.seq }
}

function png() {
  const { deflateSync, crc32 } = zlib
  const W = 64
  const H = 40
  const raw = Buffer.alloc((W * 3 + 1) * H)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) raw.set([124 + x, 58 + y * 3, 237], y * (W * 3 + 1) + 1 + x * 3)
  const chunk = (t, d) => {
    const b = Buffer.alloc(12 + d.length)
    b.writeUInt32BE(d.length, 0)
    b.write(t, 4, 'latin1')
    d.copy(b, 8)
    b.writeUInt32BE(crc32(Buffer.concat([Buffer.from(t, 'latin1'), d])), 8 + d.length)
    return b
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(W, 0)
  ihdr.writeUInt32BE(H, 4)
  ihdr.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const send = (res, status, body, type = 'application/json') => res.writeHead(status, { 'content-type': type }).end(typeof body === 'string' ? body : JSON.stringify(body))

function serveFile(res, root, rel) {
  const f = normalize(join(root, rel))
  if (!f.startsWith(root) || !existsSync(f) || statSync(f).isDirectory()) return send(res, 404, 'not found', 'text/plain')
  res.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-cache' })
  createReadStream(f).pipe(res)
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  try {
    if (url.pathname === '/login') {
      const next = url.searchParams.get('next') ?? '/'
      res.writeHead(302, { 'set-cookie': `demo_user=${url.searchParams.get('as') ?? 'alice'}; Path=/; SameSite=Lax`, location: /^\/(?!\/)/.test(next) ? next : '/' })
      return res.end()
    }
    if (url.pathname === '/token') {
      // 没有权限的人（演示用）：JWT 里的 workspaces 是空的，进不了任何工作区
      if (url.searchParams.get('guest')) return send(res, 200, { token: signJwt(SECRET, 'guest', { name: 'Guest', workspaces: [], ttl: 600 }) })
      const u = userOf(req)
      // 有效期故意设短一点（10 分钟，?ttl= 可以更短），元素会在过期前 60 秒自己来换
      const ttl = Math.min(600, Math.max(5, Number(url.searchParams.get('ttl')) || 600))
      return send(res, 200, { token: signJwt(SECRET, u.id, { name: u.name, email: u.email, ttl }) })
    }
    if (url.pathname === '/host/artifact') {
      const u = userOf(req)
      return send(res, 200, { artifactId: await demoArtifact(u), user: u, baseUrl: BASE_URL })
    }
    if (url.pathname === '/host/artifact/publish' && req.method === 'POST') return send(res, 200, await publishDemo(userOf(req)))
    if (url.pathname === '/artifact') return send(res, 200, readFileSync(join(here, 'artifact.html'), 'utf8'), TYPES['.html'])
    if (url.pathname === '/host/page') {
      const u = userOf(req)
      return send(res, 200, { ...(await demoPage(u)), user: u, baseUrl: BASE_URL })
    }
    if (PROXY && url.pathname.startsWith('/api/')) {
      // 第二种写法：原样转发（JWT 在浏览器发来的 Authorization 里）
      const up = http.request({ host: OAD.hostname, port: OAD.port, path: req.url, method: req.method, headers: { ...req.headers, host: OAD.host } }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers)
        r.pipe(res)
      })
      up.on('error', () => send(res, 502, 'Open Agent Artifacts 连不上', 'text/plain'))
      return req.pipe(up)
    }
    if (url.pathname.startsWith('/oad/')) {
      if (!existsSync(join(ELEMENTS, 'elements.js'))) return send(res, 500, '先 pnpm --filter @open-agent-artifacts/elements build', 'text/plain')
      return serveFile(res, ELEMENTS, decodeURIComponent(url.pathname.slice('/oad/'.length)))
    }
    if (url.pathname === '/' || url.pathname === '/index.html') return send(res, 200, readFileSync(join(here, 'index.html'), 'utf8'), TYPES['.html'])
    send(res, 404, 'not found', 'text/plain')
  } catch (e) {
    send(res, 500, String(e?.message ?? e), 'text/plain')
  }
})

// 第二种写法：协作编辑的 WebSocket（/api/v1/sync/<页>?token=<JWT>）也原样转过去
server.on('upgrade', (req, sock, head) => {
  if (!PROXY || !req.url.startsWith('/api/')) return sock.destroy()
  const up = net.connect(Number(OAD.port), OAD.hostname, () => {
    const headers = { ...req.headers, host: OAD.host }
    up.write([`${req.method} ${req.url} HTTP/1.1`, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), '', ''].join('\r\n'))
    if (head.length) up.write(head)
    up.pipe(sock)
    sock.pipe(up)
  })
  up.on('error', () => sock.destroy())
  sock.on('error', () => up.destroy())
})

server.listen(PORT, () => console.log(`宿主应用：http://localhost:${PORT}（${PROXY ? '/api 转发到 ' + OAD.origin : '浏览器直连 ' + BASE_URL}）`))
