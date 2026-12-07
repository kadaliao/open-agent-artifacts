// 设置 → 类型（docs/m3-contract.md §5、§7）：工作区里的类型（内置、已安装、原生），从 zip 或网址安装，卸载（还有作品在用时
// 服务器回 409 type_in_use 和 error.count，提示在用的作品数）。只有工作区管理员看得到安装、卸载。
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../api'
import { fmtDate, useLocale } from '../i18n'
import type { PageStore } from '../store'
import { t } from '../strings'
import { canInstallTypes, forgetTypes, installTypeUrl, installTypeZip, listTypes, localized, uninstallType, type TypeApiError, type TypeSummary } from './api'
import { TypeIcon } from './TypeIcon'
import './types.css'
import './types-page.css'

/** 列表里的一行：已安装的类型每个版本一行（能分别卸载），内置和原生的一行 */
interface Row {
  type: TypeSummary
  version: string
  removable: boolean
}

const rowsOf = (list: TypeSummary[]): Row[] =>
  list.flatMap((x) => {
    const removable = !x.native && !x.builtin
    const versions = removable && x.versions?.length ? [...x.versions].sort((a, b) => cmpSemver(b, a)) : [x.version]
    return versions.map((version) => ({ type: x, version, removable }))
  })

/** semver 比大小（只比数字部分，够排序用） */
function cmpSemver(a: string, b: string) {
  const pa = a.split(/[.+-]/).map((x) => parseInt(x, 10) || 0)
  const pb = b.split(/[.+-]/).map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0)
  return 0
}

const who = (v: TypeSummary['installed_by']) => (v && typeof v === 'object' ? v.name : null)
const ms = (v: number | null | undefined) => (!v ? 0 : v < 1e12 ? v * 1000 : v)

/** 安装失败的说明 */
function installError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'type_exists') return t('typesExists')
    if (e.code === 'invalid_type') return t('typesInvalid', { msg: e.message })
    if (e.code === 'unsupported_runtime') return t('typesUnsupportedRuntime')
    if (e.code === 'too_large' || e.status === 413) return t('typesTooLarge')
    if (e.status === 403) return t('typesOnlyAdmins')
  }
  return t('typesFailed', { msg: e instanceof Error ? e.message : String(e) })
}

export default function TypesSettings({ store, isAdmin }: { store: PageStore; isAdmin: boolean }) {
  useLocale()
  const [list, setList] = useState<TypeSummary[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [url, setUrl] = useState('')
  const zip = useRef<HTMLInputElement>(null)
  const timer = useRef(0)
  const flash = (ok: boolean, text: string) => {
    setMsg({ ok, text })
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMsg(null), ok ? 3000 : 8000)
  }

  const load = () =>
    listTypes(store.ws, true).then(
      (l) => {
        setList([...l].sort((a, b) => Number(a.native) - Number(b.native) || localized(a.name).localeCompare(localized(b.name))))
        setLoadError(null)
      },
      (e) => {
        setList([])
        setLoadError(e instanceof Error ? e.message : String(e))
      },
    )
  useEffect(() => {
    load()
  }, [store.ws]) // eslint-disable-line react-hooks/exhaustive-deps

  const installed = (r: TypeSummary | null, fallback: string) => {
    forgetTypes(store.ws)
    flash(true, t('typesInstalled', { name: (r && localized(r.name)) || fallback, version: r?.version ?? '' }).trim())
    load()
  }
  const fromZip = async (f: File) => {
    setBusy('install')
    try {
      installed(await installTypeZip(store.ws, f), f.name)
    } catch (e) {
      flash(false, installError(e))
    } finally {
      setBusy(null)
    }
  }
  const fromUrl = async (e: React.FormEvent) => {
    e.preventDefault()
    const u = url.trim()
    if (!u) return
    if (!/^https?:\/\//i.test(u)) return flash(false, t('typesUrlBad'))
    setBusy('install')
    try {
      installed(await installTypeUrl(store.ws, u), u)
      setUrl('')
    } catch (err) {
      flash(false, installError(err))
    } finally {
      setBusy(null)
    }
  }
  const remove = async (r: Row) => {
    const name = localized(r.type.name) || r.type.id
    if (!window.confirm(t('typesUninstallConfirm', { name, version: r.version }))) return
    setBusy(r.type.id + '@' + r.version)
    try {
      await uninstallType(store.ws, r.type.id, r.version)
      forgetTypes(store.ws)
      flash(true, t('typesUninstalled', { name, version: r.version }))
      load()
    } catch (e) {
      const err = e as TypeApiError
      if (err instanceof ApiError && err.code === 'type_in_use') flash(false, err.count != null ? t(err.count === 1 ? 'typesInUseOne' : 'typesInUse', { name, n: err.count }) : t('typesInUseSome', { name }))
      else flash(false, t('typesFailed', { msg: err instanceof Error ? err.message : String(err) }))
    } finally {
      setBusy(null)
    }
  }

  const rows = rowsOf(list ?? [])
  // 装、卸按钮：管理员；工作区设置 types_install 是 editors 时编辑者也能（服务器在列表里给 can_install）
  const canManage = canInstallTypes(store.ws) ?? isAdmin
  return (
    <div className="set-sections types-settings">
      <p className="muted types-hint">{t('typesHint')}</p>
      {canManage ? (
        <section className="set-card types-install">
          <h2 className="set-h2">{t('typesInstallTitle')}</h2>
          <div className="types-install-row">
            <button className="btn" onClick={() => zip.current?.click()} disabled={busy !== null} data-action="install-type-zip">
              {busy === 'install' ? t('typesInstalling') : t('typesInstallZip')}
            </button>
            <input
              ref={zip}
              type="file"
              hidden
              accept=".zip,application/zip"
              data-testid="install-type-input"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) fromZip(f)
              }}
            />
            <span className="muted">{t('typesOr')}</span>
            <form className="types-url" onSubmit={fromUrl}>
              <input className="set-input" type="url" inputMode="url" placeholder={t('typesUrlPlaceholder')} aria-label={t('typesInstallUrl')} value={url} onChange={(e) => setUrl(e.target.value)} disabled={busy !== null} />
              <button className="btn" disabled={busy !== null || !url.trim()}>
                {t('typesInstallUrl')}
              </button>
            </form>
          </div>
        </section>
      ) : (
        <p className="muted">{t('typesOnlyAdmins')}</p>
      )}
      {msg && (
        <div className={'types-flash' + (msg.ok ? ' is-ok' : ' is-bad')} role={msg.ok ? 'status' : 'alert'}>
          {msg.text}
        </div>
      )}
      <section className="set-card">
        <h2 className="set-h2">
          {t('typesTab')}
          {list && <span className="set-count">{list.length}</span>}
        </h2>
        {loadError && (
          <div className="form-error" role="alert">
            {loadError}
          </div>
        )}
        {list && !list.length && !loadError && <div className="settings-empty">{t('typesEmpty')}</div>}
        <div className="types-list">
          {rows.map((r) => {
            const x = r.type
            const name = localized(x.name) || x.id
            const desc = localized(x.description)
            const by = who(x.installed_by)
            const at = ms(x.installed_at)
            return (
              <div key={x.id + '@' + r.version} className="types-item" data-type={x.id} data-version={r.version}>
                <TypeIcon icon={x.icon} name={name} className="types-item-icon" />
                <div className="types-item-main">
                  <div className="types-item-head">
                    <b className="types-item-name">{name}</b>
                    <code className="types-item-id">{x.id}</code>
                    {!x.native && <span className="types-badge">v{r.version}</span>}
                    {x.builtin && !x.native && <span className="types-badge is-builtin">{t('typesBuiltin')}</span>}
                    {x.native && <span className="types-badge is-native">{t('typesNative')}</span>}
                  </div>
                  {desc && <div className="types-item-desc">{desc}</div>}
                  {r.removable && (by || at > 0) && (
                    <div className="types-item-meta muted">{[by ? t('typesInstalledBy', { name: by }) : '', at ? fmtDate(at) : ''].filter(Boolean).join(' · ')}</div>
                  )}
                </div>
                {canManage && r.removable && (
                  <button className="btn btn-sm btn-danger" onClick={() => remove(r)} disabled={busy !== null}>
                    {busy === x.id + '@' + r.version ? t('typesUninstalling') : t('typesUninstall')}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
