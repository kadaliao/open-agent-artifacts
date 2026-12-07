// 改名检查（docs/m6-contract.md §5）：旧名字只能出现在白名单里的地方。
//   旧名字：产品名 Open Agent Docs、open-agent-docs（二进制、仓库、镜像、包）、open_agent_docs（Python / Rust 的模块名）、
//   @open-agent-docs/（npm scope），以及用户配置的环境变量的旧名字 OAD_*（§2，新名字是 OAA_*）。
//   node scripts/check-names.mjs                 查整个仓库（git 管的文件，加上还没 add 的新文件）
//   node scripts/check-names.mjs ':!*.md'        只查一部分（参数是 git 的 pathspec）
// 有不在白名单里的就退出 1，列出文件和行号。
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

// 用户配置的环境变量（docs/*/configuration.md 里的，加上 SDK、channel、脚本读的），旧名字 OAD_<后半截> 都要换成 OAA_<后半截>。
// 只在开发和测试里用的（OAD_TEST_*、OAD_BIN、e2e 的 OAD_PORT、OAD_WRITE_OPENAPI、OAD_FUZZ、OAD_BENCH_*、OAD_UNFURL_SKIP……）不改，不在这里。
const CONFIG = `ADMIN_EMAIL ADMIN_PASSWORD ALLOWED_HOSTS ALLOWED_ORIGINS ARTIFACT_MAX_MB AUDIT_DAYS AUTH BLOB_URL
  CONTENT_CSP_SOURCES CONTENT_TICKET_TTL CONTENT_URL COOKIE_SECURE DATA_DIR DATABASE_URL DB_MAX_MB FETCH_ALLOW_CIDRS
  FETCH_PROXY GITHUB_TOKEN HEADER_SECRET HOST JWT_AUDIENCE JWT_ISSUER JWT_JWKS_URL JWT_LEEWAY JWT_SECRET LLM_API_KEY
  LLM_BASE_URL LLM_MAX_TOKENS LLM_MODEL LLM_RATE MAX_UPLOAD_MB OIDC_ALLOWED_DOMAINS OIDC_CLIENT_ID OIDC_CLIENT_SECRET
  OIDC_DEFAULT_ROLE OIDC_GROUPS_CLAIM OIDC_ISSUER OIDC_LABEL OIDC_ONLY OIDC_SCOPES OIDC_TRUST_EMAIL PORT PUBLIC_URL
  RATE_LIMIT SIGNED_URL_TTL SIGNUP STATE_MAX_MB TENANT_SECRET TENANTS TRUSTED_PROXIES TYPES_DIR TZ USER_PASSWORD WEB_DIR
  WEBHOOK_ALLOW_PRIVATE BASE_URL TOKEN BINARY URL`
  .split(/\s+/)
  .filter(Boolean)

const PRODUCT = /open-agent-docs|Open Agent Docs|open_agent_docs|OpenAgentDocs/g
const ENV = new RegExp(`\\bOAD_(${CONFIG.join('|')})\\b`, 'g')

// 白名单：path 是 glob（** 跨目录，* 不跨），line 是可选的正则（只放过这些行），只放过 what 里的那一类
// （product：产品名、包名；env：环境变量的旧名字；不写是两类都放过）。每条都写为什么。
const ALLOW = [
  // —— 历史和升级说明：讲的就是旧名字 ——
  { path: 'docs/*/upgrading-0.5.md', why: '升级说明：从旧名字怎么换过来' },
  { path: 'docs/releases/**', why: '发布说明（0.5.0 要写“原名 Open Agent Docs”）' },
  { path: '**/CHANGELOG*', why: '更新记录：以前的版本就叫这个名字' },
  { path: 'docs/*/migration.md', why: '从最早的 Python 版迁移：那一版真实的命令和数据目录' },
  { path: 'docs/m*-contract.md', why: '里程碑约定：历史段落照当时写的' },
  { path: 'docs/phase*-contract.md', why: '重写时各阶段的约定（历史）' },
  { path: 'docs/pivot-plan.md', why: '转型计划（历史）' },
  { path: 'docs/sdk-contract.md', why: 'SDK 约定：历史段落照当时写的' },
  { path: 'docs/baseline.md', why: 'Python 版的基准（历史）' },
  { path: 'docs/rewrite-plan.md', why: 'Rust 重写计划（历史）' },
  { path: 'bench/bench.py', why: '和 Python 旧版比的基准：旧版的命令、模块名、环境变量都是那时的' },
  { path: 'bench/results-*.json', why: '以前测出来的结果（历史数据）' },
  {
    path: 'scripts/migrate-legacy/**',
    line: /~\/\.open-agent-docs/,
    what: 'product',
    why: 'Python 旧版的数据目录就叫 ~/.open-agent-docs',
  },
  { path: 'crates/oad-core/src/storage/migrations*/**', why: '数据库迁移文件发出去以后不能改（带校验和），注释里的旧名字留着' },
  { path: 'vendor/**', why: '第三方代码' },
  { path: 'pnpm-lock.yaml', why: '锁文件（自动生成）' },
  { path: '**/Cargo.lock', why: '锁文件（自动生成）' },
  { path: 'scripts/check-names.mjs', why: '这个脚本自己：要写出旧名字才能查' },

  // —— 兼容：旧名字继续认 ——
  {
    path: 'docs/*/configuration.md',
    line: /旧名字继续认|Old names still work|^> `OAD_DATABASE_URL`, \.\.\.\)|`OAD_BIN`/,
    what: 'env',
    why: '配置说明开头讲旧名字照样认；只在测试里用的变量（OAD_BIN、e2e 的 OAD_PORT）不改名',
  },
  {
    path: '.github/workflows/npm.yml',
    line: /@open-agent-docs\//,
    what: 'product',
    why: '发完新包以后把旧 scope 的包标成已改名（npm deprecate）',
  },
  {
    path: '.github/workflows/release.yml',
    line: /ghcr\.io\/.*\/open-agent-docs|ln -s open-agent-artifacts|改名前/,
    what: 'product',
    why: '镜像新、旧两个名字都推；镜像里放一个旧二进制名的软链接',
  },
  {
    path: 'Dockerfile',
    line: /ln -s open-agent-artifacts|改名前/,
    what: 'product',
    why: '镜像里放一个旧二进制名的软链接',
  },
  {
    path: '.github/release.Dockerfile',
    line: /改名前/,
    what: 'product',
    why: '镜像里放一个旧二进制名的软链接（构建目录由 release.yml 准备）',
  },
  {
    path: '{Dockerfile,.github/release.Dockerfile}',
    line: /^\s*(ENV )?OAD_(HOST|PORT|DATA_DIR)=|-e OAD_DATA_DIR=/,
    what: 'env',
    why: '镜像的默认值故意用旧名字（优先级最低），老用户 -e OAD_* 才盖得过它',
  },
  { path: 'crates/oad-bin/tests/env_compat.rs', what: 'env', why: '环境变量新旧名字的兼容测试' },
  { path: 'crates/oad-py/tests/test_server.py', what: 'env', why: '进程内服务器（Python）认旧名字的测试' },
  { path: 'packages/server-node/test/start.test.mjs', what: 'env', why: '进程内服务器（Node）认旧名字的测试' },
  { path: 'packages/client/test/node.test.ts', what: 'env', why: 'JS 客户端认 OAD_BASE_URL / OAD_TOKEN 的测试' },
  { path: 'sdks/python/tests/{conftest,test_client,test_server}.py', what: 'env', why: 'Python SDK 认旧名字的测试' },
  { path: 'sdks/go/{client,start}_test.go', what: 'env', why: 'Go SDK 认旧名字的测试' },
  { path: 'sdks/rust/open-agent-artifacts/tests/env_names.rs', what: 'env', why: 'Rust SDK 认旧名字的测试' },
  {
    path: 'sdks/rust/open-agent-artifacts/src/launcher.rs',
    line: /env_remove\("OAD_(PORT|HOST)"\)/,
    what: 'env',
    why: '起子进程时去掉外面环境里的旧名字，免得和显式给的端口打架',
  },
  {
    path: 'sdks/python/src/open_agent_artifacts/_server.py',
    line: /env\.pop\("OAD_PORT", None\)|env\.get\("OAD_HOST"\)/,
    what: 'env',
    why: '起子进程时旧名字也要认（外面环境里的端口、主机）',
  },

  // —— 开发和测试自己的变量（§1“不改的”）：名字碰巧和用户配置的一样 ——
  {
    path: 'apps/web/{playwright*.ts,e2e*/**}',
    line: /OAD_(PORT|URL)\b/,
    what: 'env',
    why: 'e2e 自己的变量（测试服务器的端口、已经在跑的服务器的地址），不是给服务器的配置',
  },
]

// 同一行里新旧名字都有（`OAA_X ?? OAD_X`、“OAA_X（旧名字 OAD_X 也认）”）：读配置时的兼容写法，放过。
const isFallback = (line, suffix) => new RegExp(`\\bOAA_${suffix}\\b`).test(line)

function globRe(glob) {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*' && glob[i + 1] === '*') {
      re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*'
      i += glob[i + 2] === '/' ? 2 : 1
    } else if (c === '*') re += '[^/]*'
    else if (c === '{') re += '(?:'
    else if (c === '}') re += ')'
    else if (c === ',') re += '|'
    else re += c.replace(/[.+?^$()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`)
}
const allow = ALLOW.map((a) => ({ ...a, re: globRe(a.path) }))

const allowed = (file, line, kind) =>
  allow.some((a) => a.re.test(file) && (!a.what || a.what === kind) && (!a.line || a.line.test(line)))

const pathspec = process.argv.slice(2)
let out = ''
try {
  out = execFileSync(
    'git',
    ['grep', '-n', '-I', '--untracked', '-e', 'open-agent-docs', '-e', 'Open Agent Docs', '-e', 'open_agent_docs', '-e', 'OpenAgentDocs', '-e', 'OAD_', '--', ...pathspec],
    { cwd: root, encoding: 'utf8', maxBuffer: 256 << 20 },
  )
} catch (e) {
  if (e.status !== 1) throw e // 1 = 一个都没找到
}

const bad = []
for (const raw of out.split('\n')) {
  const m = raw.match(/^(.*?):(\d+):(.*)$/)
  if (!m) continue
  const [, file, n, line] = m
  const hits = []
  for (const h of line.matchAll(PRODUCT)) if (!allowed(file, line, 'product')) hits.push(h[0])
  for (const h of line.matchAll(ENV)) if (!isFallback(line, h[1]) && !allowed(file, line, 'env')) hits.push(h[0])
  if (hits.length) bad.push({ file, n, hits: [...new Set(hits)], line: line.trim() })
}

if (bad.length) {
  const files = new Set(bad.map((b) => b.file))
  for (const b of bad) {
    const text = b.line.length > 160 ? b.line.slice(0, 157) + '...' : b.line
    console.log(`${b.file}:${b.n}: ${b.hits.join(', ')}\n    ${text}`)
  }
  console.error(`\n✗ 旧名字出现在 ${files.size} 个文件的 ${bad.length} 行里（换成新名字，或者在 scripts/check-names.mjs 的白名单里加一条并写明为什么）`)
  process.exit(1)
}
console.log('✓ 旧名字只出现在白名单里的地方')
