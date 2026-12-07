// <oaa-artifact artifact="…" server="…" token="…">：把一个作品嵌进宿主页面（docs/m5-contract.md §6）。
// 入口里只有这个类（属性、样式、出错的样子）；拿票据、建宿主桥（@open-agent-artifacts/artifact-runtime/host）、接 SSE 在 artifact-app.ts，
// 第一次用到时才下载。登录和别的元素一样：token 属性 / el.token / el.getToken，快过期、401 时自动换。
import { isApiError, isConnectionError } from '@open-agent-artifacts/client/core'
import { getLocale } from '@open-agent-artifacts/editor/i18n'
import { OadBaseElement } from './base.ts'
import type { OaaArtifactElement as Api } from './types.ts'

/** 按需加载的那部分要的（不放进 ElementHost：别的元素用不到） */
export interface ArtifactHostContext {
  el: OaaArtifactElement
  /** 带 token 的 fetch（快过期先换，401 换了再试一次） */
  fetch: typeof fetch
  /** 当前的 token（房间的 WebSocket 带在 ?token= 上）；靠 cookie 时 null */
  token: () => string | null
  /** 用 token（不带 cookie）还是 cookie */
  bearer: boolean
}

/** 运行中的作品：属性变了不用重连的（主题、语言、高度）告诉它 */
export interface ArtifactApp {
  look(): void
  height(): void
}

const T = {
  zh: { 401: '没有登录，或者登录过期了', 403: '没有权限看这个作品', 404: '作品不存在，或者你没有权限', network: '连不上服务器' },
  en: { 401: 'Not signed in, or the session has expired', 403: "You don't have access to this artifact", 404: "This artifact doesn't exist, or you don't have access", network: "Can't reach the server" },
}

export class OaaArtifactElement extends OadBaseElement implements Api {
  static get observedAttributes() {
    return [...super.observedAttributes, 'artifact', 'server', 'version', 'follow', 'height']
  }
  /** artifact-app.ts 挂上来的；没在跑时 null */
  app: ArtifactApp | null = null

  constructor() {
    super()
    const s = document.createElement('style')
    s.setAttribute('data-oad-own', '')
    s.textContent = CSS
    this.shadow.append(s)
  }

  get artifact(): string {
    return (this.getAttribute('artifact') ?? '').trim()
  }
  set artifact(v: string) {
    this.setAttribute('artifact', v)
  }
  get server(): string {
    return this.getAttribute('server') ?? ''
  }
  set server(v: string) {
    this.setAttribute('server', v)
  }
  /** server 属性，没有再看 base-url（和别的元素一样） */
  get baseUrl(): string {
    return (this.getAttribute('server') ?? this.getAttribute('base-url') ?? '').trim().replace(/\/+$/, '')
  }
  set baseUrl(v: string) {
    this.setAttribute('server', v)
  }
  get version(): number | null {
    const v = Number(this.getAttribute('version'))
    return Number.isInteger(v) && v > 0 ? v : null
  }
  set version(v: number | null) {
    if (v === null || v === undefined) this.removeAttribute('version')
    else this.setAttribute('version', String(v))
  }
  get follow(): string | null {
    return this.getAttribute('follow')
  }
  set follow(v: string | null) {
    if (v) this.setAttribute('follow', v)
    else this.removeAttribute('follow')
  }
  get height(): string {
    return this.getAttribute('height') ?? 'auto'
  }
  set height(v: string) {
    this.setAttribute('height', v)
  }
  /** 固定高度的 CSS 值；auto 时 null */
  get fixedHeight(): string | null {
    const h = this.height.trim()
    if (!h || h === 'auto') return null
    return /^\d+(\.\d+)?$/.test(h) ? h + 'px' : h
  }
  /** 宿主页面要的主题（auto 跟系统） */
  get resolvedTheme(): 'light' | 'dark' {
    const t = this.theme
    if (t === 'light' || t === 'dark') return t
    return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  /** 界面语言：lang 属性；没有就和别的元素一样（页面上元素共用的界面语言，默认跟浏览器） */
  get resolvedLang(): 'zh' | 'en' {
    const l = this.getAttribute('lang')
    return l ? (l.toLowerCase().startsWith('zh') ? 'zh' : 'en') : getLocale()
  }

  protected upgradeProps() {
    return [...super.upgradeProps(), 'artifact', 'server', 'version', 'follow', 'height']
  }

  attributeChangedCallback(name: string, old: string | null, v: string | null) {
    super.attributeChangedCallback(name, old, v)
    if (old === v || (name !== 'theme' && name !== 'lang')) return
    this.app?.look()
    // 正显示着错误：换成新语言的
    if (name === 'lang' && this.shownError && !this.errorBox.hidden) this.errorBox.textContent = this.errorText(...this.shownError)
  }

  /** 界面上那一行错误的来历（换语言时重写） */
  private shownError: [number | undefined, string] | null = null
  protected fail(e: unknown, show = true) {
    super.fail(e, show)
    if (show) this.shownError = [isApiError(e) ? e.status : undefined, e instanceof Error ? e.message : String(e)]
  }

  protected attributeUpdated(name: string) {
    if (name === 'height') this.app?.height()
    this.schedule()
  }

  // 换作品、换版本、在自动高度和固定高度之间换：重连（autoHeight 是连上时说好的）
  protected key() {
    return this.artifact ? [this.artifact, this.version ?? '', this.fixedHeight === null ? 'auto' : 'fixed'].join('\n') : null
  }

  protected start() {
    const ctx: ArtifactHostContext = {
      el: this,
      fetch: this.authFetch,
      token: () => this.token,
      bearer: !!(this.token || this.getToken),
    }
    const stop = this.lazyStart(() => import('./artifact-app.ts').then((m) => () => m.mountArtifact(this.host(), ctx)))
    return () => {
      stop()
      this.app = null
    }
  }

  // ---------- 出错：oaa-error { code, message }，界面上一行（中英文） ----------
  protected get errorEvent() {
    return 'oaa-error'
  }
  /** 上一个错误是连不上（界面上写“连不上服务器”） */
  private lastNetwork = false
  protected errorCode(e: unknown) {
    this.lastNetwork = isConnectionError(e) || e instanceof TypeError
    return this.lastNetwork ? 'network' : 'error'
  }
  protected errorText(status: number | undefined, message: string) {
    const t = T[this.resolvedLang]
    if (status === 401 || status === 403 || status === 404) return t[status]
    if (status === undefined && this.lastNetwork) return t.network
    return message
  }
}

const CSS = `
.oaa-box { position: relative; min-height: 40px; }
.oaa-box[aria-busy='true'] { min-height: 160px; border-radius: var(--oaa-radius, 8px); background: var(--oaa-placeholder, rgba(127,127,127,.07)); animation: oaa-pulse 1.6s ease-in-out infinite; }
.oaa-frame { display: block; width: 100%; height: 160px; border: 0; background: transparent; color-scheme: normal; opacity: 0; transition: opacity .18s ease-out; }
.oaa-frame.is-loaded { opacity: 1; }
.oaa-box.is-fixed, .oaa-box.is-fixed .oaa-frame { height: var(--oaa-height); min-height: 0; }
@keyframes oaa-pulse { 50% { opacity: .55; } }
@media (prefers-reduced-motion: reduce) { .oaa-box[aria-busy='true'] { animation: none; } .oaa-frame { transition: none; } }
.oad-el-error { line-height: 1.5; }
:host([theme='dark']) .oad-el-error { background: #252524; color: #a8a7a3; }
@media (prefers-color-scheme: dark) { :host(:not([theme='light'])) .oad-el-error { background: #252524; color: #a8a7a3; } }
`
