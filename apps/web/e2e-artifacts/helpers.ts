// 作品验收测试共用：最小的 MCP 客户端、登录、邀请成员、建 agent、打开作品。
import { expect, request as pwRequest, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test'

// ---------- 最小的 MCP 客户端（Streamable HTTP） ----------

export class Mcp {
  private session = ''
  private id = 0
  constructor(
    private api: APIRequestContext,
    private token: string,
  ) {}

  private async rpc(method: string, params: unknown, notify = false): Promise<any> {
    const body: any = { jsonrpc: '2.0', method, params }
    if (!notify) body.id = ++this.id
    const r = await this.api.post('/mcp', {
      headers: {
        authorization: `Bearer ${this.token}`,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        ...(this.session ? { 'mcp-session-id': this.session } : {}),
      },
      data: body,
    })
    expect(r.status(), await r.text()).toBeLessThan(300)
    const sid = r.headers()['mcp-session-id']
    if (sid) this.session = sid
    if (notify) return null
    const text = await r.text()
    // SSE（data: 行）或者直接 JSON
    const msgs = text.trim().startsWith('{')
      ? [JSON.parse(text)]
      : text
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .filter(Boolean)
          .map((l) => JSON.parse(l))
    const m = msgs.find((x) => x.id === body.id)
    expect(m, text).toBeTruthy()
    if (m.error) throw new Error(JSON.stringify(m.error))
    return m.result
  }

  async init() {
    await this.rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'e2e', version: '1' },
    })
    await this.rpc('notifications/initialized', {}, true)
  }

  /** 调工具，返回 { text, isError }。 */
  async call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    const r = await this.rpc('tools/call', { name, arguments: args })
    const text = (r.content ?? []).map((c: any) => c.text ?? '').join('\n')
    return { text, isError: r.isError === true }
  }
}

export const idOf = (text: string) => {
  const m = /artifact_id\W+([A-Za-z0-9]{12})/.exec(text)
  expect(m, text).toBeTruthy()
  return m![1]
}

export async function login(api: APIRequestContext, email: string, password: string) {
  const r = await api.post('/api/v1/auth/login', { data: { email, password } })
  expect(r.ok(), await r.text()).toBeTruthy()
}

export async function contextFor(browser: Browser, api: APIRequestContext) {
  return browser.newContext({ storageState: await api.storageState() })
}

export const frame = (page: Page) => page.frameLocator('iframe.art-frame')

export async function openArtifact(ctx: BrowserContext, id: string) {
  const page = await ctx.newPage()
  await page.goto(`/p/${id}`)
  await expect(frame(page).locator('#status')).toHaveText(/^ready v\d+/, { timeout: 20_000 })
  // 沙箱 iframe（不透明源）在 Chrome 里是单独的进程：刚画出来的几十毫秒内浏览器的命中测试数据还没更新，
  // 这时的鼠标点击会派给外层页面而丢掉（冷启动的第一个页面常见；人点不了这么快）。等一下再操作。
  await page.waitForTimeout(200)
  return page
}

/** 管理员发邀请，新用户凭邀请注册（注册完就是登录状态）。 */
export async function invite(admin: APIRequestContext, baseURL: string | undefined, ws: string, email: string, name: string, role = 'viewer') {
  const inv = await (await admin.post(`/api/v1/workspaces/${ws}/invites`, { data: { role } })).json()
  const api = await pwRequest.newContext({ baseURL })
  const r = await api.post('/api/v1/auth/signup', { data: { email, password: 'member-password-1', name, invite: inv.token } })
  expect(r.status(), await r.text()).toBe(201)
  return api
}

/** 建一个 agent，连上 MCP。 */
export async function makeAgent(admin: APIRequestContext, baseURL: string | undefined, ws: string, name: string) {
  const ag = await (await admin.post(`/api/v1/workspaces/${ws}/agents`, { data: { name, scope: 'write' } })).json()
  expect(ag.token, JSON.stringify(ag)).toBeTruthy()
  const api = await pwRequest.newContext({ baseURL })
  const mcp = new Mcp(api, ag.token)
  await mcp.init()
  return { api, mcp, token: ag.token as string, id: ag.id as string }
}
