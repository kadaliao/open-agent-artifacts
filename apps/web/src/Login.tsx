// 登录页：邮箱和密码；服务器配了 SSO（docs/m5-contract.md §3，auth_config.oidc）时上面多一个 SSO 按钮，文字是配置的 label。
// only（OAA_OIDC_ONLY）时只显示 SSO，下面一个“用密码登录”的小入口（/login?password=1，保底）。
// SSO 回调失败会带着错误码（?error=）跳回来：显示成对应的话，不显示提供方的原始报错；读完就从地址栏去掉。
// 配了演示账号（auth_config.demo，OAA_DEMO_USER）时最下面多一个“进入演示（只读）”：不用密码，登录以后和正常登录一样。
import { useState } from 'react'
import { ssoErrorKey, ssoStartUrl } from './access/model'
import { api, ApiError, type Me } from './api'
import { navigate, usePath } from './lib'
import { t, type AppStrings } from './strings'
import { Logo } from './icons'

export interface OidcConfig {
  label: string
  only: boolean
}

/** 地址栏里 SSO 的错误码：读出来，再从地址栏去掉（刷新时不再显示） */
function takeSsoError(): string | null {
  const q = new URLSearchParams(location.search)
  const code = q.get('error')
  if (!code) return null
  q.delete('error')
  const rest = q.toString()
  history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash)
  return code
}

export function Login({ onDone, needsAdmin = false, oidc = null, demo = false }: { onDone: (me: Me) => void; needsAdmin?: boolean; oidc?: OidcConfig | null; demo?: boolean }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [demoBusy, setDemoBusy] = useState(false)
  const [demoError, setDemoError] = useState<string | null>(null)
  const [ssoError] = useState(() => ssoErrorKey(takeSsoError()))
  const path = usePath()
  const showPassword = !oidc?.only || /[?&]password=1(&|$)/.test(path)
  // 登录完回到现在这个地址（/login 自己除外）
  const next = path.startsWith('/login') ? '/' : path

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || !showPassword) return
    setBusy(true)
    setError(null)
    try {
      onDone(await api.login(email.trim(), password))
    } catch (err) {
      setError(err instanceof ApiError && (err.status === 401 || err.status === 400) ? t('loginFailed') : err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  const enterDemo = async () => {
    if (busy || demoBusy) return
    setDemoBusy(true)
    setDemoError(null)
    try {
      onDone(await api.demoLogin())
    } catch (err) {
      setDemoError(err instanceof Error ? err.message : String(err))
      setDemoBusy(false)
    }
  }

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <Logo size={48} />
        <h1>{t('appName')}</h1>
        <p className="muted">{t('loginSubtitle')}</p>
        {needsAdmin && (
          <div className="login-note" role="note">
            <strong>{t('needsAdminTitle')}</strong>
            <p>{t('needsAdminBody')}</p>
            <code>{t('needsAdminCmd')}</code>
            <p>{t('needsAdminAfter')}</p>
          </div>
        )}
        {ssoError && (
          <div className="login-alert" role="alert" data-testid="sso-error">
            {t(ssoError as keyof AppStrings)}
          </div>
        )}
        {oidc && (
          <a className={'btn btn-block btn-sso' + (showPassword ? '' : ' btn-primary')} href={ssoStartUrl(next)} autoFocus={!showPassword} data-testid="sso-login">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
              <circle cx="5.5" cy="10.5" r="3" stroke="currentColor" strokeWidth="1.4" />
              <path d="m7.7 8.3 5.8-5.8M11.2 4.8l1.6 1.6M9.8 6.2l1.3 1.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
            {oidc.label}
          </a>
        )}
        {oidc && showPassword && (
          <div className="login-or" aria-hidden>
            <span>{t('loginOr')}</span>
          </div>
        )}
        {showPassword ? (
          <>
            <label className="field">
              <span>{t('email')}</span>
              <input type="email" autoComplete="username" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="field">
              <span>{t('password')}</span>
              <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
            <button className="btn btn-primary btn-block" disabled={busy || demoBusy}>
              {busy ? t('loggingIn') : t('login')}
            </button>
          </>
        ) : (
          <a
            className="login-alt"
            href="/login?password=1"
            onClick={(e) => {
              e.preventDefault()
              navigate('/login?password=1')
            }}
          >
            {t('loginWithPassword')}
          </a>
        )}
        {demo && (
          <>
            <div className="login-or" aria-hidden>
              <span>{t('loginOr')}</span>
            </div>
            <button type="button" className="btn btn-block" onClick={enterDemo} disabled={busy || demoBusy} data-testid="demo-login">
              {demoBusy ? t('demoEntering') : t('demoLogin')}
            </button>
            {demoError && (
              <div className="form-error" role="alert">
                {demoError}
              </div>
            )}
          </>
        )}
      </form>
    </div>
  )
}
