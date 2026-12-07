// M5 验收（docs/m5-contract.md §8 第 2–5 条）：真服务器、真浏览器、agent 走 MCP、模拟 OIDC 提供方（OAD_PORT+3）。
//   2. 管理员建组；A 把一页设成“仅指定的人”只给设计组：组外的人在侧栏、搜索、链接卡片里都看不到，直接打开是“不存在”，组内的人能改；
//      agent 进组能用 MCP 读、出组读不到；正打开这一页的人被收回后 2 秒内看到“你已没有权限”；
//   3. SSO 按钮登录、第一次自动加入、组同步（进了设计组就看得到）、OAA_OIDC_ONLY（另起一个服务器，要 OAD_BIN）；
//   4. 上面这些在审计页里查得到，能按动作筛、导出 CSV；
//   5. 改内容 CSP 白名单后作品能从新来源加载脚本（本机静态服务 OAD_PORT+5）；改模型配置后 sample 用新的
//      （第二个假模型 OAD_PORT+6），key 读不出来。
// 截图（亮色、暗色）在 test-results/m5/，录屏在 test-results/m5/videos/（helpers.recordContext，系统 ffmpeg）。
// pnpm --filter @open-agent-artifacts/web e2e:artifacts -- m5.spec
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ADMIN, OIDC } from '../playwright.artifacts.config'
import { idOf, invite, login, makeAgent, recordContext, stopRecordings, type Mcp } from './helpers'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../..')
const shots = join(here, '../test-results/m5')
mkdirSync(shots, { recursive: true })
const port = Number(process.env.OAD_PORT ?? 18871)
const libPort = port + 5
const llm2Port = port + 6
const onlyPort = port + 7
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

let admin: APIRequestContext
let anna: APIRequestContext // A：编辑者，页面的主人
let gina: APIRequestContext // 设计组的组员
let otto: APIRequestContext // 组外的编辑者
let ws = ''
let ids: Record<string, string> = {}
let agent: { api: APIRequestContext; mcp: Mcp; token: string; id: string }
let adminCtx: BrowserContext
let annaCtx: BrowserContext
let ginaCtx: BrowserContext
let ottoCtx: BrowserContext
let groupId = ''
let secret = '' // “设计稿”
let index = '' // “索引”：链到设计稿
let lib: HttpServer
let llm2: ChildProcess | null = null

const contextFor = async (browser: Browser, api: APIRequestContext, who: string) => {
  const ctx = await browser.newContext({ storageState: await api.storageState(), viewport: { width: 1320, height: 900 } })
  recordContext(ctx, join(shots, 'videos'), who)
  return ctx
}

/** 截图：亮色、暗色各一张 */
async function shot(page: Page, name: string) {
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(shots, `${name}-light.png`) })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(shots, `${name}-dark.png`) })
  await page.emulateMedia({ colorScheme: 'light' })
}

async function myId(api: APIRequestContext) {
  return (await (await api.get('/api/v1/me')).json()).user.id as string
}

async function newPage(api: APIRequestContext, title: string, markdown: string) {
  const r = await api.post(`/api/v1/workspaces/${ws}/pages`, { data: { title } })
  expect(r.status(), await r.text()).toBe(201)
  const id = (await r.json()).id as string
  const c = await api.put(`/api/v1/pages/${id}/content`, { data: { markdown } })
  expect(c.status(), await c.text()).toBe(204)
  return id
}

async function search(api: APIRequestContext, q: string) {
  const r = await api.get(`/api/v1/workspaces/${ws}/search?q=${encodeURIComponent(q)}`)
  expect(r.ok(), await r.text()).toBeTruthy()
  return ((await r.json()).results as { page_id: string; title: string }[])
}

async function waitHttp(url: string) {
  await expect(async () => {
    const r = await fetch(url)
    expect(r.ok).toBe(true)
  }).toPass({ timeout: 30_000, intervals: [200] })
}

const treeRow = (page: Page, id: string) => page.locator(`.tree-row[data-page-id="${id}"]`)

test.describe.serial('M5 访问控制、SSO、审计、管理员设置', () => {
  test.beforeAll(async ({ browser, baseURL }) => {
    admin = await pwRequest.newContext({ baseURL })
    await login(admin, ADMIN.email, ADMIN.password)
    ws = (await (await admin.get('/api/v1/me')).json()).workspaces[0].id
    anna = await invite(admin, baseURL, ws, 'anna@example.com', '安娜', 'editor')
    gina = await invite(admin, baseURL, ws, 'gina@example.com', '吉娜', 'editor')
    otto = await invite(admin, baseURL, ws, 'otto@example.com', '奥托', 'editor')
    ids = { admin: await myId(admin), anna: await myId(anna), gina: await myId(gina), otto: await myId(otto) }
    agent = await makeAgent(admin, baseURL, ws, 'Designer')
    adminCtx = await contextFor(browser, admin, '1-管理员')
    annaCtx = await contextFor(browser, anna, '2-安娜')
    ginaCtx = await contextFor(browser, gina, '3-组员')
    ottoCtx = await contextFor(browser, otto, '4-组外')
    // 作品从这里加载脚本（CSP 白名单的测试）
    lib = createServer((_req: unknown, res: { writeHead: (c: number, h: Record<string, string>) => void; end: (b: string) => void }) => {
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' })
      res.end("document.getElementById('status').textContent = 'lib loaded'")
    })
    await new Promise<void>((ok) => lib.listen(libPort, '127.0.0.1', ok))
  })

  test.afterAll(async () => {
    // 设置放回去（同一个服务器后面可能还有别的测试）
    await admin?.patch(`/api/v1/workspaces/${ws}/settings`, { data: { content_csp_sources: null, sample: null } }).catch(() => {})
    await stopRecordings()
    for (const c of [adminCtx, annaCtx, ginaCtx, ottoCtx]) await c?.close()
    for (const a of [admin, anna, gina, otto, agent?.api]) await a?.dispose()
    lib?.close()
    llm2?.kill()
  })

  test('1. 管理员建组；A 把页面设成只给设计组：组外的人在侧栏、搜索、链接卡片里看不到，直接打开是“不存在”；组内的人能改', async () => {
    // 管理员在设置里建组、加组员、填 SSO 组名
    const p = await adminCtx.newPage()
    await p.goto('/settings')
    await p.locator('.set-tabs').getByRole('tab', { name: '用户组' }).click()
    await expect(p).toHaveURL(/\/settings\/groups$/)
    await p.getByLabel('名字').fill('设计组')
    await p.getByRole('button', { name: '新建组' }).click()
    await expect(p).toHaveURL(/\/settings\/groups\/[^/]+$/)
    groupId = p.url().split('/').pop()!
    await expect(p.locator('.grp-title h2')).toHaveText('设计组')
    const add = p.getByRole('combobox', { name: '添加成员或 Agent…' })
    await add.fill('吉娜')
    await add.press('Enter')
    await expect(p.locator(`.set-member[data-member="${ids.gina}"]`)).toBeVisible()
    await p.getByLabel('SSO 组名').fill('design')
    await p.getByLabel('SSO 组名').press('Enter')
    await expect(p.locator('.grp-title .grp-sso')).toHaveText('SSO')
    await shot(p, 'groups')
    await p.close()

    // A 建页面，在分享对话框里设成“仅指定的人”，授给设计组（可编辑）
    secret = await newPage(anna, '设计稿', '首页改版的设计稿。')
    index = await newPage(anna, '索引', `资料在这里：\n\nhttp://127.0.0.1:${port}/p/${secret}\n\n别的说明。`)
    const a = await annaCtx.newPage()
    await a.goto(`/p/${secret}`)
    await expect(a.locator('.oad-prose[contenteditable]')).toContainText('首页改版的设计稿。')
    await a.locator('[data-tool="share"]').click()
    const dlg = a.locator('.share-pop')
    // 紧接着点“单独设置”和“仅指定的人”（第二次保存不等第一次回来）：A 不是管理员，单子里得有她自己，不能被当成把自己锁在外面
    await dlg.getByTestId('access-inherited').getByRole('button', { name: '单独设置' }).click()
    await dlg.locator('.acc-general-select').selectOption('none')
    await expect(dlg.locator(`.acc-row[data-grant="${ids.anna}"]`)).toContainText('你')
    const pick = dlg.getByRole('combobox', { name: '添加成员、Agent 或组…' })
    await expect(dlg.getByLabel('授予的角色')).toHaveValue('editor')
    await pick.fill('设计')
    await expect(dlg.locator('.acc-result').first()).toContainText('设计组')
    await pick.press('Enter')
    await expect(dlg.locator('.acc-row[data-kind="group"]')).toContainText('设计组')
    await expect(treeRow(a, secret).locator('.tree-lock')).toHaveAttribute('aria-label', '仅指定的人能访问')
    await shot(a, 'share-group')
    await a.keyboard.press('Escape')
    const acc = await (await anna.get(`/api/v1/pages/${secret}/access`)).json()
    expect(acc.general).toBe('none')
    expect(acc.grants.map((g: any) => `${g.type}:${g.id}:${g.role}`)).toEqual(expect.arrayContaining([`group:${groupId}:editor`, `user:${ids.anna}:full`]))
    await a.close()

    // 组外：侧栏没有、搜不到、链接卡片里没有它的标题、直接打开是“不存在”
    await expect.poll(async () => (await search(admin, '首页改版')).some((r) => r.page_id === secret), { timeout: 15_000 }).toBe(true)
    expect((await search(otto, '首页改版')).map((r) => r.page_id)).not.toContain(secret)
    expect((await search(otto, '设计稿')).map((r) => r.page_id)).not.toContain(secret)
    const list = await (await otto.get(`/api/v1/workspaces/${ws}/pages`)).json()
    expect(list.pages.map((x: any) => x.id)).not.toContain(secret)
    const card = await otto.get(`/api/v1/unfurl?url=${encodeURIComponent(`http://127.0.0.1:${port}/p/${secret}`)}`)
    expect(await card.text()).not.toContain('设计稿')
    const o = await ottoCtx.newPage()
    await o.goto(`/p/${index}`)
    await expect(o.locator('.oad-prose[contenteditable]')).toContainText('别的说明。')
    await expect(treeRow(o, index)).toBeVisible()
    await expect(treeRow(o, secret)).toHaveCount(0)
    await o.waitForTimeout(800) // 链接卡片画出来
    expect(await o.locator('main').innerText()).not.toContain('设计稿')
    await o.keyboard.press(`${mod}+k`)
    const pal = o.locator('.palette')
    await expect(pal).toBeVisible()
    await o.keyboard.type('首页改版')
    await expect(pal.locator('.palette-empty')).toBeVisible({ timeout: 10_000 })
    await expect(pal.locator('.palette-item', { hasText: '设计稿' })).toHaveCount(0)
    await o.keyboard.press('Escape')
    await o.goto(`/p/${secret}`)
    await expect(o.locator('.no-access')).toContainText('这一页不存在，或你已没有权限')
    await shot(o, 'outsider-no-access')
    expect(await o.content()).not.toContain('首页改版')
    // 接口：和不存在的页面一模一样的 404
    const r1 = await otto.get(`/api/v1/pages/${secret}`)
    const r2 = await otto.get('/api/v1/pages/doesNotExist')
    expect([r1.status(), r2.status()]).toEqual([404, 404])
    expect((await r1.json()).error.code).toBe((await r2.json()).error.code)
    await o.close()

    // 组内：侧栏有，能改
    const g = await ginaCtx.newPage()
    await g.goto('/')
    await expect(treeRow(g, secret)).toBeVisible()
    await treeRow(g, secret).click()
    const prose = g.locator('.oad-prose[contenteditable]')
    await expect(prose).toContainText('首页改版的设计稿。')
    await prose.locator('p').first().click()
    await g.keyboard.press('End')
    await g.keyboard.type('组员补充了配色。')
    await expect
      .poll(async () => (await (await anna.get(`/api/v1/pages/${secret}/content`)).text()), { timeout: 10_000 })
      .toContain('组员补充了配色。')
    await shot(g, 'member-editing')
    await g.close()
  })

  test('2. agent 加进设计组：MCP 能读这一页；移出组后读不到', async () => {
    const before = await agent.mcp.call('read_page', { page_id: secret })
    expect(before.isError, before.text).toBe(true)
    expect(before.text).not.toContain('首页改版')
    const put = await admin.put(`/api/v1/groups/${groupId}/members/${agent.id}`)
    expect(put.ok(), await put.text()).toBeTruthy()
    const got = await agent.mcp.call('read_page', { page_id: secret })
    expect(got.isError, got.text).toBe(false)
    expect(got.text).toContain('首页改版的设计稿。')
    const s = await agent.mcp.call('search_pages', { query: '首页改版' })
    expect(s.isError, s.text).toBe(false)
    expect(s.text).toContain(secret)
    const del = await admin.delete(`/api/v1/groups/${groupId}/members/${agent.id}`)
    expect(del.ok(), await del.text()).toBeTruthy()
    const after = await agent.mcp.call('read_page', { page_id: secret })
    expect(after.isError, after.text).toBe(true)
    expect(after.text).not.toContain('首页改版')
  })

  test('3. 正打开这一页的组员被移出组：2 秒内断开，界面提示没有权限，侧栏里也没了', async () => {
    const g = await ginaCtx.newPage()
    await g.goto(`/p/${secret}`)
    await expect(g.locator('.oad-prose[contenteditable]')).toContainText('首页改版的设计稿。')
    await g.waitForTimeout(500) // 同步连接连上
    const t0 = Date.now()
    const r = await admin.delete(`/api/v1/groups/${groupId}/members/${ids.gina}`)
    expect(r.ok(), await r.text()).toBeTruthy()
    await expect(g.locator('.no-access')).toContainText('你已没有权限', { timeout: 2_000 })
    const took = Date.now() - t0
    test.info().annotations.push({ type: '收回到提示', description: `${took} ms` })
    console.log(`收回到提示：${took} ms`)
    expect(took).toBeLessThanOrEqual(2_000)
    await expect(g.locator('.oad-prose[contenteditable]')).toHaveCount(0)
    await expect(treeRow(g, secret)).toHaveCount(0)
    await shot(g, 'revoked')
    await g.close()
  })

  test('4. SSO：点按钮登录，第一次自动加入，按 groups 进了设计组，看得到设计稿；OAA_OIDC_ONLY 时登录页只有 SSO', async ({ browser }) => {
    const q = new URLSearchParams({ email: 'sso-designer@example.com', email_verified: 'true', groups: 'design,unknown', name: 'SSO 设计师', sub: '', error: '' })
    expect((await fetch(`${OIDC.issuer}/__set?${q}`)).ok).toBe(true)
    const ctx = await browser.newContext({ viewport: { width: 1320, height: 900 } })
    recordContext(ctx, join(shots, 'videos'), '5-SSO')
    const p = await ctx.newPage()
    await p.goto('/login')
    const btn = p.getByTestId('sso-login')
    await expect(btn).toHaveText(OIDC.label)
    await expect(p.getByLabel('邮箱')).toBeVisible()
    await shot(p, 'login-sso')
    await btn.click()
    await p.waitForURL((u) => !u.pathname.startsWith('/login') && !u.pathname.startsWith('/api/'))
    const me = await (await p.request.get('/api/v1/me')).json()
    expect(me.user.name).toBe('SSO 设计师')
    expect(me.workspaces.map((w: any) => w.id)).toContain(ws)
    const grp = await (await admin.get(`/api/v1/groups/${groupId}`)).json()
    expect(grp.members.map((m: any) => m.id ?? m.user_id ?? m.user?.id)).toContain(me.user.id)
    await expect(treeRow(p, secret)).toBeVisible({ timeout: 10_000 })
    await treeRow(p, secret).click()
    await expect(p.locator('.oad-prose[contenteditable]')).toContainText('首页改版的设计稿。')
    await ctx.close()
    await fetch(`${OIDC.issuer}/__reset`)

    // OAA_OIDC_ONLY：另起一个服务器（同一个二进制、同一个模拟提供方）
    const bin = process.env.OAD_BIN
    test.skip(!bin, '没有 OAD_BIN：OAA_OIDC_ONLY 要另起一个服务器')
    const data = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'oad-m5-only-'))
    const srv = spawn(bin!, ['serve', '--port', String(onlyPort)], {
      cwd: root,
      stdio: 'ignore',
      env: {
        PATH: process.env.PATH ?? '',
        HOME: process.env.HOME ?? '',
        TMPDIR: process.env.TMPDIR ?? tmpdir(),
        OAA_AUTH: 'local',
        OAA_DATA_DIR: data,
        OAA_WEB_DIR: process.env.OAA_WEB_DIR ?? join(root, 'apps/web/dist'),
        OAA_ADMIN_EMAIL: ADMIN.email,
        OAA_ADMIN_PASSWORD: ADMIN.password,
        OAA_OIDC_ISSUER: OIDC.issuer,
        OAA_OIDC_CLIENT_ID: 'oad-e2e',
        OAA_OIDC_CLIENT_SECRET: 'e2e-secret',
        OAA_OIDC_LABEL: OIDC.label,
        OAA_OIDC_ONLY: '1',
        RUST_LOG: 'warn',
      },
    })
    try {
      const base = `http://127.0.0.1:${onlyPort}`
      await waitHttp(`${base}/api/v1/auth/config`)
      const cfg = await (await fetch(`${base}/api/v1/auth/config`)).json()
      expect(cfg.oidc).toEqual({ label: OIDC.label, only: true })
      const c2 = await browser.newContext({ viewport: { width: 1320, height: 900 } })
      const o = await c2.newPage()
      await o.goto(`${base}/login`)
      await expect(o.getByTestId('sso-login')).toHaveText(OIDC.label)
      await expect(o.getByTestId('sso-login')).toHaveClass(/btn-primary/)
      await expect(o.getByLabel('邮箱')).toHaveCount(0)
      await o.screenshot({ path: join(shots, 'login-sso-only-light.png') })
      await c2.close()
    } finally {
      srv.kill()
    }
  })

  test('5. 审计页：上面这些都查得到；按动作筛选；导出 CSV', async () => {
    const p = await adminCtx.newPage()
    await p.goto('/settings/audit')
    const rows = p.locator('tr.audit-row')
    await expect(rows.first()).toBeVisible()
    await expect(p.locator('tr.audit-row[data-action^="group."]').first()).toBeVisible()
    await shot(p, 'audit')
    // 前面几个测试做的事，按动作筛出来都在（同一个服务器上前面的测试也写了很多条，所以按动作筛）
    const pick = p.getByLabel('按动作筛选')
    const actions = async () => new Set(await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-action'))))
    for (const a of ['group.created', 'group.updated', 'group.member_added', 'group.member_removed', 'auth.login', 'access.changed']) {
      await pick.selectOption(a)
      await expect(rows.first(), a).toHaveAttribute('data-action', a)
      await expect.poll(actions, { message: a }).toEqual(new Set([a]))
    }
    // 只剩 access.changed：最新一条是安娜把设计稿设成只给设计组
    const ch = rows.first()
    await expect(ch.locator('.audit-action')).toHaveText('改了谁能访问')
    await expect(ch.locator('.audit-target')).toContainText('设计稿')
    const dl = p.waitForEvent('download')
    await p.getByRole('button', { name: '导出 CSV' }).click()
    const file = await dl
    expect(file.suggestedFilename()).toMatch(/\.csv$/)
    const csv = readFileSync((await file.path())!, 'utf8').replace(/^﻿/, '')
    const lines = csv.trim().split('\n')
    expect(lines[0].split(',')).toEqual(expect.arrayContaining(['at', 'action', 'actor_name', 'target_name', 'ip']))
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.slice(1).every((l: string) => l.includes('access.changed'))).toBe(true)
    expect(csv).toContain('设计稿')
    // 接口：agent（不是管理员）读不了审计
    const r = await agent.api.get(`/api/v1/workspaces/${ws}/audit`, { headers: { authorization: `Bearer ${agent.token}` } })
    expect(r.status()).toBe(403)
    await p.close()
  })

  test('6. 内容 CSP 白名单：加了本机的来源以后，作品能从那里加载脚本', async () => {
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>CSP</title></head><body>
<p id="status">loading</p>
<script>
const s = document.createElement('script')
s.src = 'http://127.0.0.1:${libPort}/lib.js?t=' + Date.now()
s.onerror = () => { document.getElementById('status').textContent = 'blocked' }
document.head.appendChild(s)
</script>
</body></html>`
    const r = await agent.mcp.call('publish_artifact', { title: '外部脚本', files: [{ path: 'index.html', content: html }], capabilities: {} })
    expect(r.isError, r.text).toBe(false)
    const id = idOf(r.text)
    const p = await adminCtx.newPage()
    await p.goto(`/p/${id}`)
    const f = p.frameLocator('iframe.art-frame')
    await expect(f.locator('#status')).toHaveText('blocked', { timeout: 15_000 })

    // 安全与集成：自定义，加上本机的来源
    const s = await adminCtx.newPage()
    await s.goto('/settings/security')
    const csp = s.locator('.sec-csp')
    await csp.getByRole('radio', { name: '自定义' }).click()
    await csp.getByLabel('添加').fill(`http://127.0.0.1:${libPort}`)
    await csp.getByLabel('添加').press('Enter')
    await expect(csp.locator('.sec-sources .sec-source code', { hasText: `http://127.0.0.1:${libPort}` })).toBeVisible()
    await shot(s, 'security-csp')
    await csp.getByRole('button', { name: '保存' }).click()
    await expect(csp.getByRole('status')).toHaveText('已保存')
    const got = await (await admin.get(`/api/v1/workspaces/${ws}/settings`)).json()
    expect(got.content_csp_sources).toContain(`http://127.0.0.1:${libPort}`)
    await s.close()

    await p.reload()
    await expect(p.frameLocator('iframe.art-frame').locator('#status')).toHaveText('lib loaded', { timeout: 15_000 })
    await p.close()
  })

  test('7. 模型配置：换成第二个假模型后 sample 用新的；key 只能写、读不出来', async () => {
    llm2 = spawn(process.execPath, [join(here, 'fake-llm.mjs'), String(llm2Port), '新模型'], { stdio: 'ignore' })
    await waitHttp(`http://127.0.0.1:${llm2Port}/`)
    const key = 'e2e-fake-key-for-m5-7c1d'
    const s = await adminCtx.newPage()
    await s.goto('/settings/security')
    const model = s.locator('.sec-model')
    await model.getByLabel('允许作品用模型').check()
    await model.getByLabel('接口地址').fill(`http://127.0.0.1:${llm2Port}/v1`)
    await model.getByLabel('模型名').fill('m5-new-model')
    await model.getByLabel('API key').fill(key)
    await model.getByRole('button', { name: '保存' }).click()
    await expect(model.getByTestId('api-key-state')).toHaveText('已设置')
    await expect(model.getByLabel('API key')).toHaveValue('')
    await s.reload()
    await expect(s.locator('.sec-model').getByTestId('api-key-state')).toHaveText('已设置')
    expect(await s.content()).not.toContain(key)
    await shot(s, 'security-model')
    await s.close()
    const raw = await (await admin.get(`/api/v1/workspaces/${ws}/settings`)).text()
    expect(raw).not.toContain(key)
    expect(JSON.parse(raw).sample).toMatchObject({ api_key_set: true, model: 'm5-new-model' })

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>sample</title></head><body>
<p id="status">loading</p><button id="go">写</button><p id="out"></p>
<script>
;(async () => {
  try {
    const info = await oaa.ready
    const s = await oaa.use('sample')
    document.getElementById('go').onclick = async () => {
      try { document.getElementById('out').textContent = await s.sample('你好') }
      catch (e) { document.getElementById('status').textContent = 'error ' + (e.code || e) }
    }
    document.getElementById('status').textContent = 'ready v' + info.artifact.version
  } catch (e) { document.getElementById('status').textContent = 'error ' + (e.code || e) }
})()
</script>
</body></html>`
    const r = await agent.mcp.call('publish_artifact', { title: '换了模型', files: [{ path: 'index.html', content: html }], capabilities: { sample: {} } })
    expect(r.isError, r.text).toBe(false)
    const id = idOf(r.text)
    const p = await adminCtx.newPage()
    await p.goto(`/p/${id}`)
    const f = p.frameLocator('iframe.art-frame')
    await expect(f.locator('#status')).toHaveText(/^ready v\d+/, { timeout: 20_000 })
    await f.locator('#go').click()
    await expect(f.locator('#out')).toHaveText('[新模型] 回声：你好', { timeout: 15_000 })
    const last = await (await fetch(`http://127.0.0.1:${llm2Port}/__last`)).json()
    expect(last).toEqual({ model: 'm5-new-model', authorization: `Bearer ${key}` })
    await p.close()
  })

  // M5 安全修复（§9 安全修复）：文件按归属节点判断谁能读；粘贴时编辑器把别处的文件复制一份归到这一页
  test('8. 复制图片：安娜把“仅指定的人”页面里的图片贴到全工作区可见的页面，奥托能看到；内容里是新的文件编号', async () => {
    const fileIds = (md: string) => [...md.matchAll(/\/api\/v1\/files\/([A-Za-z0-9]{12})(?![A-Za-z0-9])/g)].map((m) => m[1])
    // 受限页面（只有安娜），里面一张图片：上传时归到这一页
    const locked = await newPage(anna, '受限图库', '图在下面：\n')
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGP4z8AARww4OQD1MQv1NXv7ggAAAABJRU5ErkJggg==', 'base64')
    const up = await anna.post(`/api/v1/workspaces/${ws}/files?page_id=${locked}`, { multipart: { file: { name: 'red.png', mimeType: 'image/png', buffer: png } } })
    expect(up.status(), await up.text()).toBe(201)
    const orig = (await up.json()) as { id: string; url: string }
    const put = await anna.put(`/api/v1/pages/${locked}/content`, { data: { markdown: `图在下面：\n\n![红点](${orig.url})\n` } })
    expect(put.status()).toBe(204)
    const acc = await anna.put(`/api/v1/pages/${locked}/access`, { data: { inherit: false, general: 'none' } })
    expect(acc.status(), await acc.text()).toBe(200)
    expect((await otto.get(`/api/v1/files/${orig.id}`)).status()).toBe(404)
    const open = await newPage(anna, '公开的图', '下面贴图：\n')

    // 安娜在受限页面全选、复制，到公开页面末尾粘贴
    await annaCtx.grantPermissions(['clipboard-read', 'clipboard-write'])
    const p = await annaCtx.newPage()
    await p.goto(`/p/${locked}`)
    const prose = p.locator('.oad-prose[contenteditable]')
    await expect(prose.locator('img')).toHaveCount(1)
    await prose.click()
    await p.keyboard.press(`${mod}+a`)
    await p.keyboard.press(`${mod}+c`)
    await p.goto(`/p/${open}`)
    const prose2 = p.locator('.oad-prose[contenteditable]')
    await expect(prose2).toContainText('下面贴图')
    await prose2.locator('p', { hasText: '下面贴图' }).click()
    await p.keyboard.press('End')
    await p.keyboard.press('Enter')
    await p.keyboard.press(`${mod}+v`)
    await expect(prose2.locator('img')).toHaveCount(1)
    // 先按原地址插入，复制回来以后换成新文件：存下去的内容里是新编号，归属这一页
    let fresh = ''
    await expect
      .poll(async () => {
        const md = (await (await anna.get(`/api/v1/pages/${open}/content`)).json()).markdown as string
        const got = fileIds(md)
        fresh = got.length === 1 && got[0] !== orig.id ? got[0] : ''
        return fresh
      }, { timeout: 15_000 })
      .not.toBe('')
    await expect(prose2.locator('img')).toHaveAttribute('src', new RegExp(fresh))
    await shot(p, 'paste-copied-image')
    await p.close()
    // 奥托：新文件能读，原文件照样读不到；打开公开页图片能显示
    expect((await otto.get(`/api/v1/files/${fresh}`)).status()).toBe(200)
    expect((await otto.get(`/api/v1/files/${orig.id}`)).status()).toBe(404)
    const o = await ottoCtx.newPage()
    await o.goto(`/p/${open}`)
    const img = o.locator('.oad-prose img').first()
    await expect(img).toBeVisible()
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    await o.close()
  })
  test('9. 编辑者把受限页面下的子页拖到最外层：被拒，侧栏提示要完全权限，子页还在原处', async () => {
    // 安娜的受限上级（只给奥托编辑），下面一个没有自己设置的子页：奥托对子页是编辑者，不是完全权限
    const parent = await newPage(anna, '受限上级', '只给奥托编辑\n')
    const acc = await anna.put(`/api/v1/pages/${parent}/access`, {
      data: { inherit: false, general: 'none', grants: [{ type: 'user', id: ids.otto, role: 'editor' }] },
    })
    expect(acc.status(), await acc.text()).toBe(200)
    const made = await anna.post(`/api/v1/workspaces/${ws}/pages`, { data: { title: '受限子页', parent_id: parent } })
    expect(made.status(), await made.text()).toBe(201)
    const child = ((await made.json()) as { id: string }).id
    const top = await newPage(otto, '奥托的顶层页', '在最外层\n')

    const p = await ottoCtx.newPage()
    await p.goto(`/p/${top}`)
    await expect(treeRow(p, parent)).toBeVisible()
    // 展开受限上级，把子页拖到“奥托的顶层页”前面（最外层）
    await treeRow(p, parent).locator('.tree-chevron').click()
    await expect(treeRow(p, child)).toBeVisible()
    await treeRow(p, child).dragTo(treeRow(p, top), { targetPosition: { x: 30, y: 2 } })
    const toast = p.locator('.side-toast')
    await expect(toast).toBeVisible()
    await expect(toast).toContainText('完全权限')
    await shot(p, 'move-rejected')
    // 服务器上没动；侧栏里子页还在受限上级下面
    const got = (await (await otto.get(`/api/v1/pages/${child}`)).json()) as { parent_id: string | null }
    expect(got.parent_id).toBe(parent)
    await expect(treeRow(p, child)).toBeVisible()
    await p.close()
  })
})
