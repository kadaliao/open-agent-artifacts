// 一页的连接：用 @open-agent-artifacts/client 的 openPage（Y.Doc + 本机缓存 + WebSocket 同步）。单独打包，比编辑器先下载、先连上。
import { registerPlugin, type PageConn, type PageStatus } from '@open-agent-artifacts/client/core'
import { openPage as open } from '@open-agent-artifacts/client/page'
import { client } from './api'
import { onToken } from './token'

// 登记 client.openPage（Yjs、y-websocket、y-indexeddb 在这个包里，不进主包）
registerPlugin('openPage', open)

export type Status = PageStatus
export type Conn = PageConn

// 开着的连接：嵌入时宿主换了 token，下次重连带新的（y-websocket 每次连都按 params 重新拼地址）
const live = new Set<Conn>()
onToken((t) => {
  for (const c of live) c.provider.params.token = t
})

// 服务器用 4404 关掉同步连接（docs/m5-contract.md §1.2）：这一页不存在或没有权限了。y-websocket（≥ 3.1）收到 4400–4499
// 的关闭码就不再重连，发一个 'closed' 事件；这里记下来，页面在它之后才挂上监听（启动时预先开的连接）也拿得到
const gone = new WeakSet<Conn>()
const goneListeners = new WeakMap<Conn, Set<() => void>>()
export const isGone = (c: Conn) => gone.has(c)
export function onGone(c: Conn, f: () => void) {
  let set = goneListeners.get(c)
  if (!set) goneListeners.set(c, (set = new Set()))
  set.add(f)
  return () => {
    set!.delete(f)
  }
}

export function openPage(pageId: string): Conn {
  performance.mark('oad:open')
  const c = client.openPage(pageId)
  c.provider.on('closed', (e) => {
    if (e.code !== 4404) return
    gone.add(c)
    goneListeners.get(c)?.forEach((f) => f())
  })
  live.add(c)
  const destroy = c.destroy
  c.destroy = () => {
    live.delete(c)
    destroy()
  }
  return c
}

// 启动时就打开地址栏里那一页（App 里调用），不等登录信息和界面
let preopened: { id: string; conn: Conn } | null = null
export function preopenPage(pageId: string) {
  if (!preopened) preopened = { id: pageId, conn: openPage(pageId) }
}
export function takeConn(pageId: string): Conn {
  const p = preopened
  preopened = null
  if (p && p.id === pageId) return p.conn
  if (p) closePage(p.conn)
  return openPage(pageId)
}

/** 地址栏那一页其实不是文档（比如数据库）：启动时预先开的连接关掉 */
export function dropPreopened(pageId: string) {
  if (preopened?.id === pageId) {
    closePage(preopened.conn)
    preopened = null
  }
}

export function closePage(c: Conn) {
  c.destroy()
}

