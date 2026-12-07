// M5 验收：OIDC 登录（docs/m5-contract.md §3）。真服务器 + 模拟提供方（e2e-artifacts/oidc-mock.mjs，端口 OAD_PORT+3）。
// 登录页有 SSO 按钮（网页那一路做的）就点它；没有就直接打开 /api/v1/auth/oidc/start。
// pnpm --filter @open-agent-artifacts/web e2e:artifacts -- m5-oidc
import { expect, test, type Page } from '@playwright/test'
import { OIDC } from '../playwright.artifacts.config'

/** 设模拟提供方下一次登录的是谁。 */
async function as(page: Page, who: Record<string, string>) {
  const q = new URLSearchParams({ email: '', email_verified: 'true', groups: '', name: '', sub: '', error: '', ...who })
  const r = await page.request.get(`${OIDC.issuer}/__set?${q}`)
  expect(r.ok()).toBeTruthy()
}

/** 从登录页走 SSO；没有按钮就直接打开 start。 */
async function sso(page: Page, next = '/') {
  await page.goto(`/login?next=${encodeURIComponent(next)}`)
  const button = page.getByRole('button', { name: OIDC.label }).or(page.getByRole('link', { name: OIDC.label }))
  if (await button.first().isVisible({ timeout: 3000 }).catch(() => false)) {
    await button.first().click()
  } else {
    await page.goto(`/api/v1/auth/oidc/start?next=${encodeURIComponent(next)}`)
  }
}

test.afterEach(async ({ page }) => {
  await page.request.get(`${OIDC.issuer}/__reset`)
})

test('SSO：点按钮 → 模拟提供方 → 回来已登录，第一次自动加入默认工作区', async ({ page, baseURL }) => {
  const home = (u: URL) => u.origin === new URL(baseURL!).origin && !u.pathname.startsWith('/login') && !u.pathname.startsWith('/api/')
  const cfg = await (await page.request.get('/api/v1/auth/config')).json()
  expect(cfg.oidc).toEqual({ label: OIDC.label, only: false })

  await as(page, { email: 'sso-alice@example.com', name: 'SSO Alice', groups: 'eng' })
  await sso(page, '/')
  await page.waitForURL(home)
  const me = await page.request.get('/api/v1/me')
  expect(me.status()).toBe(200)
  const body = await me.json()
  expect(body.user.name).toBe('SSO Alice')
  expect(body.user.email).toBe('sso-alice@example.com')
  // 已经有管理员了：按默认角色（editor）加入
  expect(body.workspaces[0].role).toBe('editor')
  // 换 token 时带了 PKCE 和客户端认证
  const log = await (await page.request.get(`${OIDC.issuer}/__log`)).json()
  expect(log.at(-1)).toMatchObject({ ok: true, pkce: true, basic: true })

  // 再登录一次：同一个账号
  await page.context().clearCookies()
  await sso(page, '/')
  await page.waitForURL(home)
  expect((await (await page.request.get('/api/v1/me')).json()).user.id).toBe(body.user.id)
})

/** 不经过浏览器页面，一跳一跳地走（cookie 和浏览器共用）：返回最后一跳的 Location。 */
async function hops(page: Page, next: string): Promise<string> {
  let url = `/api/v1/auth/oidc/start?next=${encodeURIComponent(next)}`
  for (let i = 0; i < 3; i++) {
    const r = await page.request.get(url, { maxRedirects: 0 })
    expect([302, 303]).toContain(r.status())
    url = r.headers()['location']
  }
  return url
}

test('SSO：next 只认本站路径；在提供方那边取消 → 回登录页带错误码', async ({ page }) => {
  await as(page, { email: 'sso-bob@example.com' })
  expect(await hops(page, '/some/page?x=1')).toBe('/some/page?x=1')
  expect((await page.request.get('/api/v1/me')).status()).toBe(200)
  for (const bad of ['//evil.example/x', 'https://evil.example/', '/\\evil.example']) {
    expect(await hops(page, bad), bad).toBe('/')
  }

  await page.context().clearCookies()
  await as(page, { email: 'sso-bob@example.com', error: 'access_denied' })
  expect(await hops(page, '/p/x')).toBe('/login?error=access_denied&next=/p/x')
  expect((await page.request.get('/api/v1/me')).status()).toBe(401)
})
