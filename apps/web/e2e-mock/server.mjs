// 不要 Rust 服务器的端到端测试用的小服务器（playwright.mock.config.ts 起它）：
//   - 静态文件：apps/web/dist（先 vite build），别的路径回 index.html（单页应用）；
//   - 工作区事件流 GET /api/v1/workspaces/{ws}/events：连着不断，POST /__test/emit { type, data } 推一条给所有连着的；
//   - /c/{票据}/…：测试一般用 Playwright 的 route 给作品页面；这里只是兜底（service worker 的测试要真的网络请求）；
//   - 其余 /api/v1/… 回 404（接口由各个测试用 route 模拟）。
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const port = Number(process.env.PORT ?? 18860)
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
}
export const CONTENT_CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; default-src 'self' data: blob:; " +
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "connect-src 'self'; form-action 'none'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'"

const clients = new Set()
let seq = 0

function file(res, path, extra = {}) {
  res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-cache', ...extra })
  createReadStream(path).pipe(res)
}

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  const p = decodeURIComponent(url.pathname)
  if (p === '/__test/emit' && req.method === 'POST') {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const { type, data } = JSON.parse(body || '{}')
      const msg = `id: ${++seq}\nevent: ${type}\ndata: ${JSON.stringify(data ?? {})}\n\n`
      for (const c of clients) c.write(msg)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ sent: clients.size }))
    })
    return
  }
  if (p === '/__test/clients') {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ clients: clients.size }))
  }
  if (/^\/api\/v1\/workspaces\/[^/]+\/events$/.test(p)) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
    res.write('retry: 300\n\n')
    clients.add(res)
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000)
    req.on('close', () => {
      clearInterval(ping)
      clients.delete(res)
    })
    return
  }
  if (p.startsWith('/api/')) {
    res.writeHead(404, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ error: { code: 'not_found', message: 'mock server: ' + p } }))
  }
  // 作品内容的兜底：一个最小的页面（带运行时），和线上一样的安全头
  const c = /^\/c\/([^/]+)\/(.*)$/.exec(p)
  if (c) {
    const headers = { 'content-security-policy': CONTENT_CSP, 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*', 'cache-control': 'private, max-age=300' }
    if (c[2] === '__oaa/runtime.js') return file(res, join(dist, '_oaa/runtime.js'), headers)
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers })
    return res.end(`<!DOCTYPE html><html><head><script src="/c/${c[1]}/__oaa/runtime.js" data-oaa-channel="chan-${c[1]}"></script><title>artifact</title></head><body><p id="marker">ARTIFACT-CONTENT ${c[1]}</p></body></html>`)
  }
  const safe = normalize(p).replace(/^(\.\.[/\\])+/, '')
  const f = join(dist, safe)
  if (f.startsWith(dist) && existsSync(f) && statSync(f).isFile()) return file(res, f)
  file(res, join(dist, 'index.html'))
}).listen(port, '127.0.0.1', () => console.log(`mock server on http://127.0.0.1:${port}`))

// 提前读一遍，dist 没构建时马上报错
readFileSync(join(dist, 'index.html'))
