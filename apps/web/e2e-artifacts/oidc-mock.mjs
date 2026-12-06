// 验收测试用的模拟 OIDC 提供方（M5，docs/m5-contract.md §3）：发现文档、JWKS、authorize（不显示页面，直接跳回）、token（RS256 的 id_token）。
// 只用 node:http 和 node:crypto；钥匙每次启动时现生成。不连任何真实的提供方。
//
//   node e2e-artifacts/oidc-mock.mjs <端口>
//
// 发行方是 http://127.0.0.1:<端口>。客户端：OIDC_MOCK_CLIENT_ID（默认 oad-e2e）、OIDC_MOCK_CLIENT_SECRET（默认 e2e-secret，
// Basic 或 client_secret_post 都认）。登录的是谁，三处都能设，后面的盖前面的：
//   1. 环境变量：OIDC_MOCK_EMAIL、OIDC_MOCK_EMAIL_VERIFIED（默认 true）、OIDC_MOCK_GROUPS（逗号分隔）、OIDC_MOCK_NAME、OIDC_MOCK_SUB；
//   2. GET /__set?email=&email_verified=&groups=&name=&sub=&error=：设下一次以及之后的登录（GET /__reset 回到环境变量的）；
//      error=access_denied 之类的让 authorize 带着错误跳回；
//   3. authorize 请求自己带的 mock_email、mock_email_verified、mock_groups、mock_name、mock_sub、mock_error（测试改地址时用）。
// sub 不给时按邮箱算（同一个邮箱同一个 sub）。GET /__log 返回最近收到的 token 请求（看 PKCE、客户端认证）。
import { createServer } from 'node:http'
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto'

const port = Number(process.argv[2] ?? 18874)
const issuer = `http://127.0.0.1:${port}`
const clientId = process.env.OIDC_MOCK_CLIENT_ID ?? 'oad-e2e'
const clientSecret = process.env.OIDC_MOCK_CLIENT_SECRET ?? 'e2e-secret'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'e2e-1', use: 'sig', alg: 'RS256' }

const fromEnv = () => ({
  email: process.env.OIDC_MOCK_EMAIL ?? 'sso-user@example.com',
  email_verified: process.env.OIDC_MOCK_EMAIL_VERIFIED ?? 'true',
  groups: process.env.OIDC_MOCK_GROUPS ?? '',
  name: process.env.OIDC_MOCK_NAME ?? '',
  sub: process.env.OIDC_MOCK_SUB ?? '',
  error: '',
})
let who = fromEnv()
/** code → { nonce, challenge, redirectUri, who } */
const codes = new Map()
const tokenLog = []

const b64url = (b) => Buffer.from(b).toString('base64url')

function sign(claims) {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: jwk.kid }))
  const body = b64url(JSON.stringify(claims))
  const s = createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey)
  return `${head}.${body}.${b64url(s)}`
}

function send(res, status, body, headers = {}) {
  const json = typeof body !== 'string'
  res.writeHead(status, { 'content-type': json ? 'application/json' : 'text/plain', 'cache-control': 'no-store', ...headers })
  res.end(json ? JSON.stringify(body) : body)
}

function identity(q) {
  const pick = (k) => q.get(`mock_${k}`) ?? who[k]
  const email = pick('email')
  const groups = pick('groups')
  return {
    email,
    email_verified: pick('email_verified') !== 'false',
    groups: groups ? groups.split(',').map((s) => s.trim()).filter(Boolean) : [],
    name: pick('name'),
    sub: pick('sub') || `sub-${createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 16)}`,
    error: pick('error'),
  }
}

function readBody(req) {
  return new Promise((ok) => {
    let b = ''
    req.on('data', (c) => (b += c))
    req.on('end', () => ok(b))
  })
}

createServer(async (req, res) => {
  const u = new URL(req.url, issuer)
  const q = u.searchParams
  if (req.method === 'GET' && u.pathname === '/') return send(res, 200, 'ok')
  if (u.pathname === '/__set') {
    for (const k of Object.keys(who)) if (q.has(k)) who[k] = q.get(k)
    return send(res, 200, who)
  }
  if (u.pathname === '/__reset') {
    who = fromEnv()
    return send(res, 200, who)
  }
  if (u.pathname === '/__log') return send(res, 200, tokenLog.slice(-20))
  if (u.pathname === '/.well-known/openid-configuration') {
    return send(res, 200, {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      jwks_uri: `${issuer}/jwks`,
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['openid', 'email', 'profile'],
    })
  }
  if (u.pathname === '/jwks') return send(res, 200, { keys: [jwk] })
  if (u.pathname === '/authorize') {
    const redirectUri = q.get('redirect_uri')
    const ok =
      q.get('response_type') === 'code' &&
      q.get('client_id') === clientId &&
      q.get('code_challenge_method') === 'S256' &&
      q.get('code_challenge') &&
      q.get('state') &&
      q.get('nonce') &&
      (q.get('scope') ?? '').split(' ').includes('openid') &&
      redirectUri?.startsWith('http')
    if (!ok) return send(res, 400, 'bad authorize request')
    const id = identity(q)
    const back = new URL(redirectUri)
    back.searchParams.set('state', q.get('state'))
    if (id.error) {
      back.searchParams.set('error', id.error)
    } else {
      const code = b64url(randomBytes(18))
      codes.set(code, { nonce: q.get('nonce'), challenge: q.get('code_challenge'), redirectUri, who: id })
      back.searchParams.set('code', code)
    }
    return send(res, 302, '', { location: back.toString() })
  }
  if (u.pathname === '/token' && req.method === 'POST') {
    const f = new URLSearchParams(await readBody(req))
    // 客户端认证：Basic（两段先按表单编码）或者表单里的 client_id / client_secret
    let id = f.get('client_id')
    let secret = f.get('client_secret')
    const auth = req.headers.authorization ?? ''
    if (auth.startsWith('Basic ')) {
      const [a, b] = Buffer.from(auth.slice(6), 'base64').toString().split(':')
      const dec = (s) => decodeURIComponent((s ?? '').replace(/\+/g, ' '))
      id = dec(a)
      secret = dec(b)
    }
    const entry = { at: Date.now(), basic: auth.startsWith('Basic '), pkce: false, ok: false }
    tokenLog.push(entry)
    const c = codes.get(f.get('code') ?? '')
    codes.delete(f.get('code') ?? '')
    const verifier = f.get('code_verifier') ?? ''
    entry.pkce = !!c && createHash('sha256').update(verifier).digest('base64url') === c.challenge
    if (id !== clientId || secret !== clientSecret) return send(res, 401, { error: 'invalid_client' })
    if (f.get('grant_type') !== 'authorization_code' || !c || f.get('redirect_uri') !== c.redirectUri || !entry.pkce) {
      return send(res, 400, { error: 'invalid_grant' })
    }
    entry.ok = true
    const now = Math.floor(Date.now() / 1000)
    const claims = {
      iss: issuer,
      aud: clientId,
      sub: c.who.sub,
      iat: now,
      exp: now + 300,
      nonce: c.nonce,
      email: c.who.email,
      email_verified: c.who.email_verified,
      groups: c.who.groups,
    }
    if (c.who.name) claims.name = c.who.name
    return send(res, 200, { access_token: b64url(randomBytes(16)), token_type: 'Bearer', expires_in: 300, id_token: sign(claims) })
  }
  send(res, 404, 'not found')
}).listen(port, '127.0.0.1')
