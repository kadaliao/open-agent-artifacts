// 不要 Rust 服务器的端到端测试（e2e-mock/）：一个 Node 小服务器出 apps/web/dist 和事件流，接口和作品内容由测试用 route 模拟。
// 先 `pnpm --filter @open-agent-artifacts/web build`（e2e:mock 脚本会先构建）。没装 Playwright 自带的 Chromium 时用本机的 Chrome；
// OAA_E2E_CHANNEL 可以指定。要真服务器的那些在 e2e/（playwright.config.ts）。
import { chromium, defineConfig, devices } from '@playwright/test'
import { existsSync } from 'node:fs'

const port = Number(process.env.OAD_MOCK_PORT ?? 18860)
const bundled = (() => {
  try {
    return existsSync(chromium.executablePath())
  } catch {
    return false
  }
})()
const channel = process.env.OAA_E2E_CHANNEL || (bundled ? undefined : 'chrome')

export default defineConfig({
  testDir: './e2e-mock',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    ...devices['Desktop Chrome'],
    ...(channel ? { channel } : {}),
    viewport: { width: 1320, height: 860 },
    headless: true,
    serviceWorkers: 'block',
    locale: 'zh-CN',
  },
  webServer: {
    command: `node e2e-mock/server.mjs`,
    url: `http://127.0.0.1:${port}/__test/clients`,
    env: { PORT: String(port) },
    reuseExistingServer: false,
    timeout: 30_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
})
