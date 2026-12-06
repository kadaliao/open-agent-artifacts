// 侧栏的“新建…”菜单（docs/m3-contract.md §7）：文档、数据库、上传 HTML / zip、导入 Markdown / Word，下面列出工作区里可用的类型
// （图标 + 名字 + 一句话；原生的文档、数据库已经在上面了）。点类型 → POST /workspaces/{ws}/artifacts { type, title } → 打开新作品。
// 在主包里：只引 types/api.ts（小）和 TypeIcon；样式在 types.css。
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from '../api'
import { artifactPage } from '../artifact/api'
import { useLocale } from '../i18n'
import { UploadIcon } from '../icons'
import { navigate, pagePath } from '../lib'
import type { PageStore } from '../store'
import { t } from '../strings'
import { createFromType, listTypes, localized, type TypeSummary } from './api'
import { TypeIcon } from './TypeIcon'
import './types.css'

interface Props {
  store: PageStore
  onPage: () => void
  onDatabase: () => void
  onUpload: () => void
  /** 导入 Markdown / Word（文档那一路的功能；没给就不列） */
  onImport?: () => void
}

/** 建一个类型作品，放进侧栏，打开它 */
export async function createTypeAndOpen(store: PageStore, type: TypeSummary, parent: string | null = null) {
  const a = await createFromType(store.ws, type.id, localized(type.name) || type.id, parent)
  const known = store.pages.get(a.id)
  store.upsert({ ...artifactPage(a), ...(known ? { position: known.position } : {}) })
  // 位置等服务器的页面信息（page.created 也会带来）
  api.page(a.id).then(
    (p) => store.upsert({ ...p, kind: 'artifact' }),
    () => {},
  )
  navigate(pagePath(a.id))
  return a
}

export function NewMenu({ store, onPage, onDatabase, onUpload, onImport }: Props) {
  useLocale()
  const btn = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const [types, setTypes] = useState<TypeSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  // 每次打开都拉一遍（装了、卸了别的类型以后能看到），先用上次的
  useEffect(() => {
    if (!open) return
    let alive = true
    setError(null)
    listTypes(store.ws, true).then(
      (l) => alive && setTypes(l.filter((x) => !x.native)),
      (e) => alive && (setTypes((x) => x ?? []), setError(e instanceof Error ? e.message : String(e))),
    )
    return () => {
      alive = false
    }
  }, [open, store.ws])

  // 放在按钮下面，超出窗口就往上挪
  useLayoutEffect(() => {
    if (!open || !btn.current) return
    const r = btn.current.getBoundingClientRect()
    const h = box.current?.offsetHeight ?? 0
    setPos({ left: r.left, top: Math.max(8, Math.min(r.bottom + 4, window.innerHeight - h - 8)) })
  }, [open, types, error])

  // 点外面、Esc 收起；打开时焦点给第一项；上下键在项之间走
  useEffect(() => {
    if (!open) return
    const items = () => [...(box.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not(:disabled)') ?? [])]
    items()[0]?.focus()
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        btn.current?.focus()
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const l = items()
        if (!l.length) return
        e.preventDefault()
        const i = l.indexOf(document.activeElement as HTMLButtonElement)
        l[(i + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length].focus()
      }
    }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', key)
    }
  }, [open])

  const pick = (f: () => void) => () => {
    setOpen(false)
    f()
  }
  const create = async (x: TypeSummary) => {
    setBusy(x.id)
    try {
      await createTypeAndOpen(store, x)
      setOpen(false)
    } catch (e) {
      window.alert(t('newTypeFailed', { msg: e instanceof Error ? e.message : String(e) }))
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <button ref={btn} className={'side-new side-new-menu' + (open ? ' is-on' : '')} onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} data-action="new-menu">
        <span className="side-new-plus" aria-hidden>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <rect x="2" y="2" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.2" />
            <rect x="9" y="2" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.2" />
            <rect x="2" y="9" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.2" />
            <path d="M11.5 9.25v4.5M9.25 11.5h4.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </span>
        {t('newMenu')}
      </button>
      {open && (
        <div ref={box} className="menu type-menu" role="menu" aria-label={t('newMenuLabel')} style={pos} data-testid="new-menu">
          <button role="menuitem" onClick={pick(onPage)} data-new="doc">
            <TypeIcon icon="doc" />
            <span className="type-menu-name">{t('newDoc')}</span>
          </button>
          <button role="menuitem" onClick={pick(onDatabase)} data-new="database">
            <TypeIcon icon="database" />
            <span className="type-menu-name">{t('newDb')}</span>
          </button>
          <button role="menuitem" onClick={pick(onUpload)} data-new="upload">
            <span className="type-icon" aria-hidden>
              <UploadIcon />
            </span>
            <span className="type-menu-name">{t('uploadArtifact')}</span>
          </button>
          {onImport && (
            <button role="menuitem" onClick={pick(onImport)} data-new="import">
              <span className="type-icon" aria-hidden>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path d="M4 1.75h5.2L12.5 5v8.25c0 .55-.45 1-1 1H4c-.55 0-1-.45-1-1v-10.5c0-.55.45-1 1-1z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
                  <path d="M7.75 6.5v5M5.6 9.4l2.15 2.15L9.9 9.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <span className="type-menu-name">{t('importDoc')}</span>
            </button>
          )}
          <div className="menu-sep" />
          <div className="type-menu-label">{t('newTypes')}</div>
          {types === null ? (
            <div className="type-menu-note muted">{t('newTypesLoading')}</div>
          ) : (
            <>
              {types.map((x) => {
                const name = localized(x.name) || x.id
                const desc = localized(x.description)
                return (
                  <button key={x.id} role="menuitem" className="type-menu-type" onClick={() => create(x)} disabled={busy !== null} data-type={x.id} title={desc || name}>
                    <TypeIcon icon={x.icon} name={name} />
                    <span className="type-menu-text">
                      <span className="type-menu-name">{busy === x.id ? t('newTypeCreating') : name}</span>
                      {desc && <span className="type-menu-desc">{desc}</span>}
                    </span>
                  </button>
                )
              })}
              {error ? (
                <div className="type-menu-note is-bad" role="alert">
                  {t('newTypesFailed', { msg: error })}
                </div>
              ) : (
                !types.length && <div className="type-menu-note muted">{t('newTypesEmpty')}</div>
              )}
            </>
          )}
          <div className="menu-sep" />
          <button role="menuitem" className="type-menu-manage" onClick={pick(() => navigate('/settings/types'))}>
            <span className="type-icon" aria-hidden />
            <span className="type-menu-name muted">{t('manageTypes')}</span>
          </button>
        </div>
      )}
    </>
  )
}
