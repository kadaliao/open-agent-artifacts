// M1 验收（docs/m1-contract.md §8）：真服务器、真浏览器、agent 走 MCP。
// pnpm --filter @open-agent-docs/web e2e:artifacts
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { ADMIN } from '../playwright.artifacts.config'

// ---------- 最小的 MCP 客户端（Streamable HTTP） ----------

class Mcp {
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

// ---------- 页面 ----------

const pollHtml = (title: string) => `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${title}</title></head>
<body>
<h1 id="title">${title}</h1>
<p id="data">…</p>
<button id="a">A</button> <button id="b">B</button>
<p id="counts">A:0 B:0</p>
<p id="status">loading</p>
<pre id="sec"></pre>
<script>
(async () => {
  const $ = (id) => document.getElementById(id)
  const sec = {}
  try { sec.cookie = document.cookie } catch (e) { sec.cookie = 'blocked' }
  try { sec.parent = typeof parent.document.body } catch (e) { sec.parent = 'blocked' }
  try { localStorage.setItem('x', '1'); sec.ls = 'ok' } catch (e) { sec.ls = 'blocked' }
  try { const r = await fetch('/api/v1/me', { credentials: 'include' }); sec.me = r.status } catch (e) { sec.me = 'blocked' }
  try { const r = await fetch('/api/v1/workspaces/x/pages', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{"title":"pwned"}' }); sec.post = r.status } catch (e) { sec.post = 'blocked' }
  try { top.location.href = 'https://example.com/'; sec.top = 'attempted' } catch (e) { sec.top = 'blocked' }
  $('sec').textContent = JSON.stringify(sec)
  try { const d = await (await fetch('data.json')).json(); $('data').textContent = d.question } catch (e) { $('data').textContent = 'data error ' + e }
  try {
    const info = await oaa.ready
    const user = await oaa.use('user')
    const state = await oaa.use('state')
    const me = await user.me()
    const votes = new Map()
    const render = () => { let a = 0, b = 0; for (const v of votes.values()) v === 'A' ? a++ : b++; $('counts').textContent = 'A:' + a + ' B:' + b }
    for (const e of await state.list('votes/')) votes.set(e.key, e.value)
    render()
    state.subscribe('votes/', (c) => { if (c.entry) votes.set(c.key, c.entry.value); else votes.delete(c.key); render() })
    const vote = async (x) => {
      try { await state.set('votes/' + me.id, x); $('status').textContent = 'voted ' + x }
      catch (e) { $('status').textContent = 'error ' + (e.code || e) }
    }
    $('a').onclick = () => vote('A')
    $('b').onclick = () => vote('B')
    $('status').textContent = 'ready v' + info.artifact.version + (state.readonly ? ' readonly' : '')
  } catch (e) { $('status').textContent = 'error ' + (e.code || e) }
})()
</script>
</body></html>`

// ---------- 共用的准备 ----------

let admin: APIRequestContext
let member: APIRequestContext
let agentApi: APIRequestContext
let ws = ''
let mcp: Mcp
let agentToken = ""
let artifactId = ''
let adminCtx: BrowserContext
let memberCtx: BrowserContext

const idOf = (text: string) => {
  const m = /artifact_id\W+([A-Za-z0-9]{12})/.exec(text)
  expect(m, text).toBeTruthy()
  return m![1]
}

async function login(api: APIRequestContext, email: string, password: string) {
  const r = await api.post('/api/v1/auth/login', { data: { email, password } })
  expect(r.ok(), await r.text()).toBeTruthy()
}

async function contextFor(browser: Browser, api: APIRequestContext) {
  return browser.newContext({ storageState: await api.storageState() })
}

const frame = (page: Page) => page.frameLocator('iframe.art-frame')

async function openArtifact(ctx: BrowserContext, id: string) {
  const page = await ctx.newPage()
  await page.goto(`/p/${id}`)
  await expect(frame(page).locator('#status')).toHaveText(/^ready v\d+/, { timeout: 20_000 })
  return page
}

test.describe.serial('M1 作品验收', () => {
  test.beforeAll(async ({ browser, baseURL }) => {
    admin = await pwRequest.newContext({ baseURL })
    await login(admin, ADMIN.email, ADMIN.password)
    ws = (await (await admin.get('/api/v1/me')).json()).workspaces[0].id

    // 第二个人：用邀请注册，角色是 viewer（只读的成员也能投票）
    const inv = await (await admin.post(`/api/v1/workspaces/${ws}/invites`, { data: { role: 'viewer' } })).json()
    member = await pwRequest.newContext({ baseURL })
    const su = await member.post('/api/v1/auth/signup', {
      data: { email: 'li@example.com', password: 'member-password-1', name: '小李', invite: inv.token },
    })
    expect(su.status(), await su.text()).toBe(201)

    // agent
    const ag = await (await admin.post(`/api/v1/workspaces/${ws}/agents`, { data: { name: 'Claude', scope: 'write' } })).json()
    agentApi = await pwRequest.newContext({ baseURL })
    agentToken = ag.token
    mcp = new Mcp(agentApi, ag.token)
    await mcp.init()

    adminCtx = await contextFor(browser, admin)
    memberCtx = await contextFor(browser, member)
  })

  test('1. agent 通过 MCP 发布多文件作品，页面能取到自己的文件', async () => {
    const guide = await mcp.call('artifact_guide', {})
    expect(guide.isError).toBe(false)
    expect(guide.text).toContain('oaa.use')

    const r = await mcp.call('publish_artifact', {
      title: '午饭投票',
      files: [
        { path: 'index.html', content: pollHtml('Lunch poll') },
        { path: 'data.json', content: JSON.stringify({ question: '今天中午吃什么？' }) },
      ],
      capabilities: { state: {}, user: {} },
    })
    expect(r.isError, r.text).toBe(false)
    artifactId = idOf(r.text)

    const page = await openArtifact(adminCtx, artifactId)
    await expect(frame(page).locator('#data')).toHaveText('今天中午吃什么？')
    await expect(frame(page).locator('#status')).toHaveText('ready v1')
    // 侧栏里有它
    await expect(page.locator(`.tree-row[data-page-id="${artifactId}"] .artifact-icon`)).toBeVisible()
    await page.close()
  })

  test('2. 安全：页面碰不到 cookie、接口、上层页面和顶层导航；内容地址带 sandbox；票据不能挪用', async () => {
    const page = await openArtifact(adminCtx, artifactId)
    const sec = JSON.parse((await frame(page).locator('#sec').textContent({ timeout: 10_000 })) || '{}')
    expect(['', 'blocked']).toContain(sec.cookie)
    expect(sec.parent).toBe('blocked')
    expect(sec.ls).toBe('blocked')
    expect(sec.me).not.toBe(200)
    expect([200, 201]).not.toContain(sec.post)
    // 顶层页面没被带走
    await page.waitForTimeout(500)
    expect(page.url()).toContain(`/p/${artifactId}`)
    // 那次 POST 没建出页面
    const pages = await (await admin.get(`/api/v1/workspaces/${ws}/pages`)).json()
    expect(JSON.stringify(pages)).not.toContain('pwned')
    await page.close()

    // 直接打开内容地址：响应带 CSP sandbox
    const t = await (await admin.get(`/api/v1/artifacts/${artifactId}/ticket`)).json()
    const anon = await pwRequest.newContext()
    const direct = await anon.get(t.url)
    expect(direct.status()).toBe(200)
    expect(direct.headers()['content-security-policy']).toMatch(/(^|;)\s*sandbox\b/)
    expect(direct.headers()['x-content-type-options']).toBe('nosniff')
    expect(await direct.text()).toContain('__oaa/runtime.js')

    // 改票据的任何一段都 403
    const u = new URL(t.url)
    const [, , ticket] = u.pathname.split('/')
    const parts = ticket.split('.')
    for (let i = 0; i < parts.length; i++) {
      const bad = [...parts]
      bad[i] = bad[i].slice(0, -1) + (bad[i].endsWith('A') ? 'B' : 'A')
      const r = await anon.get(`${u.origin}/c/${bad.join('.')}/index.html`)
      expect(r.status(), `段 ${i}`).toBe(403)
    }

    // 另一个作品的票据读不到这个作品的文件（换成它的编号签名就对不上）
    const other = idOf((await mcp.call('publish_artifact', { title: '另一个', files: [{ path: 'index.html', content: '<!DOCTYPE html><p>other</p>' }, { path: 'secret.txt', content: 'top secret' }] })).text)
    const t2 = await (await admin.get(`/api/v1/artifacts/${other}/ticket`)).json()
    expect((await anon.get(t2.url.replace(/index\.html$/, 'secret.txt'))).status()).toBe(200)
    expect((await anon.get(t.url.replace(/index\.html$/, 'secret.txt'))).status()).toBe(404)
    const swapped = t.url.replace(artifactId, other).replace(/index\.html$/, 'secret.txt')
    expect((await anon.get(swapped)).status()).toBe(403)

    // 接口读出的 HTML 是附件、纯文本
    const raw = await admin.get(`/api/v1/artifacts/${artifactId}/files/index.html`)
    expect(raw.headers()['content-disposition']).toContain('attachment')
    expect(raw.headers()['content-type']).toContain('text/plain')

    // 路径穿越被拒
    for (const bad of ['../x', '/x', 'a//b', '__oaa/x']) {
      const r = await mcp.call('publish_artifact', { title: 'bad', files: [{ path: 'index.html', content: '<!DOCTYPE html>' }, { path: bad, content: 'x' }] })
      expect(r.isError, bad).toBe(true)
    }
    await anon.dispose()
  })

  test('3. 投票：两个人在两个浏览器里投，1 秒内互相看到；agent 读到结果', async () => {
    const a = await openArtifact(adminCtx, artifactId)
    const b = await openArtifact(memberCtx, artifactId)
    await frame(a).locator('#a').click()
    await expect(frame(a).locator('#status')).toHaveText('voted A')
    await expect(frame(b).locator('#counts')).toHaveText('A:1 B:0', { timeout: 1_000 })
    const t0 = Date.now()
    await frame(b).locator('#b').click()
    await expect(frame(b).locator('#status')).toHaveText('voted B')
    await expect(frame(a).locator('#counts')).toHaveText('A:1 B:1', { timeout: 1_000 })
    console.log(`投票传到另一个浏览器：${Date.now() - t0}ms`)

    const r = await mcp.call('artifact_state', { artifact_id: artifactId, action: 'list', prefix: 'votes/' })
    expect(r.isError, r.text).toBe(false)
    expect((r.text.match(/votes\//g) ?? []).length).toBeGreaterThanOrEqual(2)
    expect(r.text).toContain('"A"')
    expect(r.text).toContain('"B"')
    await a.close()
    await b.close()
  })

  test('4. 改版：edit_artifact 生成 v2，网页提示新版本；旧 base_version 和对不上的原文整次不生效', async () => {
    const page = await openArtifact(adminCtx, artifactId)
    const read = await mcp.call('read_artifact', { artifact_id: artifactId })
    expect(read.text).toContain('Lunch poll')

    const ok = await mcp.call('edit_artifact', {
      artifact_id: artifactId,
      base_version: 1,
      edits: [{ old_text: '<h1 id="title">Lunch poll</h1>', new_text: '<h1 id="title">Lunch poll v2</h1>' }],
    })
    expect(ok.isError, ok.text).toBe(false)

    const bar = page.locator('.art-newer')
    await expect(bar).toBeVisible({ timeout: 5_000 })
    await bar.getByRole('button', { name: '刷新', exact: true }).click()
    await expect(frame(page).locator('#title')).toHaveText('Lunch poll v2')
    await expect(frame(page).locator('#status')).toHaveText('ready v2')

    const stale = await mcp.call('edit_artifact', {
      artifact_id: artifactId,
      base_version: 1,
      edits: [{ old_text: 'Lunch poll v2', new_text: 'x' }],
    })
    expect(stale.isError).toBe(true)
    const ambiguous = await mcp.call('edit_artifact', {
      artifact_id: artifactId,
      base_version: 2,
      edits: [{ old_text: '<button', new_text: '<button class="x"' }],
    })
    expect(ambiguous.isError).toBe(true)
    const versions = await (await admin.get(`/api/v1/artifacts/${artifactId}/versions`)).json()
    expect(versions.versions.map((v: any) => v.seq)).toEqual([2, 1])
    await page.close()
  })

  test('5. 评论：人在作品上评论，作者 agent 收到通知，通过 MCP 回复，网页看到回复', async () => {
    const before = await (await agentApi.get('/api/v1/agent/notifications', { headers: { authorization: `Bearer ${agentToken}` } })).json()
    const after = before.notifications.length ? before.notifications[before.notifications.length - 1].id : 0

    const th = await admin.post(`/api/v1/pages/${artifactId}/comments`, { data: { body: '按钮能不能换成绿色？' } })
    expect(th.ok(), await th.text()).toBeTruthy()

    const notes = await (
      await agentApi.get(`/api/v1/agent/notifications?after=${after}&wait=10`, { headers: { authorization: `Bearer ${agentToken}` } })
    ).json()
    const note = notes.notifications.find((n: any) => n.page?.id === artifactId)
    expect(note, JSON.stringify(notes)).toBeTruthy()
    expect(note.artifact?.live_version).toBe(2)
    const threadId = note.thread_id
    expect(threadId, JSON.stringify(note)).toBeTruthy()

    const reply = await mcp.call('comment', { thread_id: threadId, body: '好的，下一版改成绿色' })
    expect(reply.isError, reply.text).toBe(false)

    const page = await openArtifact(adminCtx, artifactId)
    await page.locator('[data-tool="comments"]').click()
    const panel = page.locator('.oad-comments')
    await expect(panel).toContainText('按钮能不能换成绿色？')
    await expect(panel).toContainText('好的，下一版改成绿色')
    await page.close()
  })

  test('6. 公开链接：不登录能打开，状态只读，看不到评论', async ({ browser }) => {
    const sh = await admin.post(`/api/v1/pages/${artifactId}/share`, { data: {} })
    expect(sh.ok(), await sh.text()).toBeTruthy()
    const { url } = await sh.json()
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    await page.goto(url)
    const f = page.frameLocator('#oaa-frame')
    await expect(f.locator('#status')).toHaveText('ready v2 readonly', { timeout: 20_000 })
    await expect(f.locator('#counts')).toHaveText('A:1 B:1')
    await f.locator('#a').click()
    await expect(f.locator('#status')).toHaveText('error read_only')
    await expect(page.locator('body')).not.toContainText('按钮能不能换成绿色')
    // 没登录的人调接口还是不行
    const me = await ctx.request.get('/api/v1/me')
    expect(me.status()).toBe(401)
    await ctx.close()
  })

  test('7. 版本：看旧版本、恢复生成新版本', async () => {
    const page = await openArtifact(adminCtx, artifactId)
    await page.locator('.art-ver').click()
    await page.locator('.art-version[data-seq="1"]').click()
    await expect(page.locator('.art-notice.is-old')).toContainText('v1')
    await expect(frame(page).locator('#title')).toHaveText('Lunch poll')
    page.once('dialog', (d) => d.accept())
    await page.getByRole('button', { name: '恢复这一版' }).click()
    await expect(page.locator('.page-toast')).toContainText('v3')
    await expect(frame(page).locator('#status')).toHaveText('ready v3')
    await expect(frame(page).locator('#title')).toHaveText('Lunch poll')
    // 状态不随版本变
    await expect(frame(page).locator('#counts')).toHaveText('A:1 B:1')
    await page.close()
  })

  test('8. 回收站：删除、恢复；彻底删除后票据和接口都失效', async () => {
    const t = await (await admin.get(`/api/v1/artifacts/${artifactId}/ticket`)).json()
    expect((await admin.delete(`/api/v1/pages/${artifactId}`)).ok()).toBeTruthy()
    const trash = await (await admin.get(`/api/v1/workspaces/${ws}/trash`)).json()
    expect(JSON.stringify(trash)).toContain(artifactId)
    expect((await admin.post(`/api/v1/trash/${artifactId}/restore`)).ok()).toBeTruthy()
    expect((await admin.get(`/api/v1/artifacts/${artifactId}`)).ok()).toBeTruthy()

    expect((await admin.delete(`/api/v1/pages/${artifactId}`)).ok()).toBeTruthy()
    expect((await admin.delete(`/api/v1/trash/${artifactId}`)).ok()).toBeTruthy()
    expect((await admin.get(`/api/v1/artifacts/${artifactId}`)).status()).toBe(404)
    const anon = await pwRequest.newContext()
    await expect.poll(async () => (await anon.get(t.url)).status(), { timeout: 40_000 }).toBeGreaterThanOrEqual(403)
    await anon.dispose()
  })

  test('9. 性能（调试版只记录，正式版另测）', async () => {
    const big = 'x'.repeat(1024 * 1024)
    const created = await admin.post(`/api/v1/workspaces/${ws}/artifacts`, {
      data: { title: '大文件', files: [{ path: 'index.html', content: '<!DOCTYPE html><p>big</p>' }] },
    })
    const a = await created.json()
    let t0 = Date.now()
    const v = await admin.post(`/api/v1/artifacts/${a.id}/versions`, {
      data: { base_version: 1, files: [{ path: 'big.txt', content: big }] },
    })
    const publishMs = Date.now() - t0
    expect(v.status(), await v.text()).toBe(201)

    const anon = await pwRequest.newContext()
    const samples: number[] = []
    for (let i = 0; i < 20; i++) {
      t0 = performance.now()
      const t = await (await admin.get(`/api/v1/artifacts/${a.id}/ticket`)).json()
      const r = await anon.get(t.url)
      await r.body()
      samples.push(performance.now() - t0)
    }
    samples.sort((x, y) => x - y)
    console.log(`发布 1MB：${publishMs}ms；票据 + 内容：中位 ${samples[10].toFixed(1)}ms，最慢 ${samples[19].toFixed(1)}ms`)
    await anon.dispose()
  })

  test.afterAll(async () => {
    await adminCtx?.close()
    await memberCtx?.close()
    await admin?.dispose()
    await member?.dispose()
    await agentApi?.dispose()
  })
})
