// 真浏览器里测运行时 + 宿主桥：e2e/bridge.spec.ts 自己起一个静态服务器，先 `pnpm build`（e2e 脚本会先构建）。
// 没装 Playwright 自带的 Chromium（npx playwright install chromium）时用本机的 Chrome；OAA_E2E_CHANNEL 可以指定。
import { chromium, defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

const bundled = (() => {
  try {
    return existsSync(chromium.executablePath())
  } catch {
    return false
  }
})()
const channel = process.env.OAA_E2E_CHANNEL || (bundled ? undefined : 'chrome')

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { headless: true, acceptDownloads: true, ...(channel ? { channel } : {}) },
})
