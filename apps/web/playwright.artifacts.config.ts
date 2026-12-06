// 作品（M1）的真服务器验收：起一个本地登录模式的服务器（管理员 + 邀请来的第二个人 + 一个 agent），
// 网页用 apps/web/dist。先 `pnpm --filter @open-agent-docs/web build`。
// 有编好的二进制：OAD_BIN=/path/to/open-agent-docs，省掉 cargo run。
// 端口 OAD_PORT（默认 18871，假模型服务用 +2，模拟 OIDC 提供方用 +3）；内置类型从磁盘读：OAD_TYPES_DIR=<仓库>/types（改了类型不用重新编译）。
// 本机没装 Playwright 自带的 Chromium 时用系统的 Chrome（OAA_E2E_CHANNEL 可以指定）。
import { defineConfig, devices } from '@playwright/test'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const port = Number(process.env.OAD_PORT ?? 18871)
// 假模型服务（e2e-artifacts/fake-llm.mjs），给 sample 能力用
const llmPort = port + 2
// 模拟 OIDC 提供方（e2e-artifacts/oidc-mock.mjs），SSO 登录用（M5）
export const oidcPort = port + 3
export const OIDC = { issuer: `http://127.0.0.1:${oidcPort}`, label: '模拟 SSO' }
const baseURL = `http://127.0.0.1:${port}`
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const bin = process.env.OAD_BIN ? `"${process.env.OAD_BIN}"` : 'cargo run -q -p oad-bin --'

const bundled = (() => {
  try {
    return existsSync(chromium.executablePath())
  } catch {
    return false
  }
})()
const channel = process.env.OAA_E2E_CHANNEL ?? (bundled ? undefined : 'chrome')

export const ADMIN = { email: 'admin@example.com', password: 'admin-password-1', name: '管理员' }

export default defineConfig({
  testDir: './e2e-artifacts',
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL,
    ...devices['Desktop Chrome'],
    channel,
    viewport: { width: 1320, height: 900 },
    headless: true,
    serviceWorkers: 'block',
    locale: 'zh-CN',
  },
  webServer: [
    {
      command: `node e2e-artifacts/fake-llm.mjs ${llmPort}`,
      url: `http://127.0.0.1:${llmPort}/`,
      reuseExistingServer: false,
      stdout: 'ignore',
    },
    {
      command: `node e2e-artifacts/oidc-mock.mjs ${oidcPort}`,
      url: `${OIDC.issuer}/`,
      reuseExistingServer: false,
      stdout: 'ignore',
    },
    {
      command: `${bin} serve --port ${port}`,
      cwd: root,
      url: `${baseURL}/api/v1/auth/config`,
      timeout: 900_000,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
      env: {
        OAD_AUTH: 'local',
        OAD_ADMIN_EMAIL: ADMIN.email,
        OAD_ADMIN_PASSWORD: ADMIN.password,
        OAD_SIGNUP: 'invite',
        OAD_DATA_DIR: mkdtempSync(join(tmpdir(), 'oad-artifacts-e2e-')),
        // 可以指到别处编好的网页（并行开发时几个工作区共用一份）
        OAD_WEB_DIR: process.env.OAD_WEB_DIR ?? join(root, 'apps/web/dist'),
        OAD_WEBHOOK_ALLOW_PRIVATE: '1',
        OAD_LLM_BASE_URL: `http://127.0.0.1:${llmPort}/v1`,
        OAD_LLM_API_KEY: 'fake-key-for-e2e',
        OAD_LLM_MODEL: 'fake-model',
        OAD_OIDC_ISSUER: OIDC.issuer,
        OAD_OIDC_CLIENT_ID: 'oad-e2e',
        OAD_OIDC_CLIENT_SECRET: 'e2e-secret',
        OAD_OIDC_LABEL: OIDC.label,
        OAD_OIDC_GROUPS_CLAIM: 'groups',
        RUST_LOG: 'warn',
      },
    },
  ],
})
