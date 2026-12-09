// 演示登录（OAA_DEMO_USER）：登录页的“进入演示（只读）”按钮——服务器说有演示（auth_config.demo）才显示，
// 只用 SSO（OAA_OIDC_ONLY）、密码表单藏起来时也显示；按钮不是提交按钮（在密码框里回车不会进演示）。
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setLocale } from '../src/i18n'
import { en, zh } from '../src/strings'

// usePath 用的 useSyncExternalStore 在服务端渲染时要 getServerSnapshot：测试里直接给一个地址
vi.mock('../src/lib', async (orig) => ({ ...(await orig<typeof import('../src/lib')>()), usePath: () => '/' }))

let Login: typeof import('../src/Login').Login

beforeAll(async () => {
  // Login 经 src/api.ts 引到 token.ts，加载时要读 location：给个假的浏览器环境（同 m5.test.ts）
  vi.stubGlobal('location', { origin: 'http://localhost', protocol: 'http:', host: 'localhost', pathname: '/', search: '', hash: '' })
  vi.stubGlobal('history', { state: null, replaceState() {} })
  vi.stubGlobal('window', { parent: undefined, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) })
  ;({ Login } = await import('../src/Login'))
})
afterAll(() => vi.unstubAllGlobals())
afterEach(() => setLocale('zh'))

const render = (props: { demo?: boolean; oidc?: { label: string; only: boolean } | null }) => renderToStaticMarkup(createElement(Login, { onDone() {}, ...props }))

/** 演示按钮那个标签（没有就是 null） */
const demoButton = (html: string) => /<button[^>]*data-testid="demo-login"[^>]*>[^<]*<\/button>/.exec(html)?.[0] ?? null

describe('登录页的演示按钮', () => {
  it('服务器没说有演示：没有按钮', () => {
    expect(demoButton(render({}))).toBeNull()
    expect(demoButton(render({ demo: false }))).toBeNull()
  })

  it('有演示：密码表单下面一个普通按钮（不是提交按钮）', () => {
    const html = render({ demo: true })
    const b = demoButton(html)
    expect(b).toContain(zh.demoLogin)
    expect(b).toContain('type="button"')
    expect(b).not.toContain('btn-primary')
    // 在密码登录按钮后面
    expect(html.indexOf(zh.login + '</button>')).toBeGreaterThan(-1)
    expect(html.indexOf('data-testid="demo-login"')).toBeGreaterThan(html.indexOf(zh.login + '</button>'))
  })

  it('只用 SSO（密码表单藏起来）时也有', () => {
    const html = render({ demo: true, oidc: { label: 'SSO', only: true } })
    expect(html).not.toContain('type="password"')
    expect(demoButton(html)).toContain(zh.demoLogin)
  })

  it('英文界面', () => {
    setLocale('en')
    expect(demoButton(render({ demo: true }))).toContain('Try the demo (read-only)')
    expect(en.demoBadge).toBe('Demo account · read-only')
    expect(zh.demoBadge).toBe('演示账号 · 只读')
  })
})

describe('只能看的人第一次来打开哪一页（landingPage）', () => {
  // store.ts 引到 api.ts、token.ts：和上面一样要假的浏览器环境，所以在 beforeAll 之后再加载
  const page = (id: string, position: string, parent_id: string | null = null) => ({ id, position, parent_id, title: id }) as never
  it('能写的人：留在首页（那里能新建）', async () => {
    const { landingPage } = await import('../src/store')
    expect(landingPage([page('a', 'a0')], true)).toBeNull()
  })
  it('查看者、演示账号：页面树里第一个顶层页面（按位置，不是按加载顺序；子页面不算）', async () => {
    const { landingPage } = await import('../src/store')
    const pages = [page('child', 'a0', 'second'), page('second', 'b0'), page('first', 'a5')]
    expect(landingPage(pages, false)).toBe('first')
  })
  it('一页都看不到：null（照旧显示首页）', async () => {
    const { landingPage } = await import('../src/store')
    expect(landingPage([], false)).toBeNull()
  })
})
