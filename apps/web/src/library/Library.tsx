// 作品库（/library，docs/m3-contract.md §7）：工作区里所有作品，按类型筛选、搜索、按更新时间排；每项显示类型图标、标题、作者、最新版本。
// 列表来自 GET /workspaces/{ws}/artifacts（约定里还没有这个接口，形状见 types/api.ts 的 normalizeLibraryItem）；
// 服务器没有这个接口（404）时退回侧栏里的页面：只有标题和更新时间，没有作者和版本，类型只分得出文档、数据库、作品。
import { useEffect, useMemo, useState } from 'react'
import { ApiError, type Page } from '../api'
import { fmtAgo, fmtDate, useLocale } from '../i18n'
import { navigate, pagePath } from '../lib'
import { Shell } from '../settings/Shell'
import '../settings/settings.css'
import { usePages, type PageStore } from '../store'
import { t } from '../strings'
import { listLibrary, listTypes, localized, type ArtifactTypeRef, type LibraryItem, type TypeSummary } from '../types/api'
import { TypeIcon } from '../types/TypeIcon'
import './library.css'

/** 筛选：全部、自由 HTML 作品、某个类型 */
const ALL = '*'
const FREE = '-'

/** 没有作品库接口时：侧栏里的页面 → 作品库的项 */
function fromPages(pages: Page[]): LibraryItem[] {
  return pages
    .filter((p) => p.kind === 'artifact' || p.kind === 'page' || p.kind === 'database')
    .map((p) => ({
      id: p.id,
      title: p.title ?? '',
      icon: p.icon ?? null,
      type: p.kind === 'page' ? { id: 'doc', native: true } : p.kind === 'database' ? { id: 'database', native: true } : null,
      author: null,
      version: null,
      updated_at: Number(p.updated_at ?? 0) < 1e12 ? Number(p.updated_at ?? 0) * 1000 : Number(p.updated_at),
    }))
    .sort((a, b) => b.updated_at - a.updated_at)
}

const keyOf = (x: { type: ArtifactTypeRef | null }) => x.type?.id ?? FREE

export default function LibraryPage({ store, sidebarCollapsed, onExpandSidebar }: { store: PageStore; sidebarCollapsed: boolean; onExpandSidebar: () => void }) {
  useLocale()
  const pages = usePages(store)
  const [items, setItems] = useState<LibraryItem[] | null>(null)
  // 服务器还没有作品库接口：用侧栏的页面
  const [partial, setPartial] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [types, setTypes] = useState<TypeSummary[]>([])
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState(ALL)

  const load = () =>
    listLibrary(store.ws).then(
      (l) => {
        setItems(l)
        setPartial(false)
        setError(null)
      },
      (e) => {
        if (e instanceof ApiError && (e.status === 404 || e.status === 405)) setPartial(true)
        else setError(e instanceof Error ? e.message : String(e))
        setItems((x) => x ?? [])
      },
    )
  useEffect(() => {
    load()
    listTypes(store.ws).then(setTypes, () => {})
  }, [store.ws]) // eslint-disable-line react-hooks/exhaustive-deps
  // 有人发了新版本、建了或删了东西：重新拉（版本号、更新时间、列表都可能变）
  useEffect(() => {
    let timer = 0
    const again = () => {
      clearTimeout(timer)
      timer = window.setTimeout(load, 300)
    }
    const offs = [store.on('artifact.version', again), store.on('pages.removed', again), store.on('resync', again)]
    return () => {
      clearTimeout(timer)
      offs.forEach((f) => f())
    }
  }, [store]) // eslint-disable-line react-hooks/exhaustive-deps

  const known = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages])
  // 标题跟着侧栏（改名不用等重新拉）；侧栏里删掉了的不列
  const all = useMemo(() => {
    if (partial) return fromPages(pages)
    return (items ?? [])
      .filter((x) => !store.loaded || known.has(x.id) || !pages.length)
      .map((x) => {
        const p = known.get(x.id)
        return p ? { ...x, title: p.title ?? x.title, icon: p.icon ?? x.icon } : x
      })
  }, [items, partial, pages, known, store.loaded])

  const typeName = (ref: ArtifactTypeRef | null): string => {
    if (!ref) return t('libraryFree')
    const fromList = types.find((x) => x.id === ref.id)
    return localized(ref.name) || localized(fromList?.name) || (ref.id === 'doc' ? t('newDoc') : ref.id === 'database' ? t('newDb') : ref.id)
  }
  const typeIcon = (ref: ArtifactTypeRef | null) => ref?.icon ?? types.find((x) => x.id === ref?.id)?.icon ?? (ref?.native ? ref.id : null)

  // 筛选项：有作品的类型（带个数），按个数排
  const facets = useMemo(() => {
    const m = new Map<string, { key: string; ref: ArtifactTypeRef | null; n: number }>()
    for (const x of all) {
      const k = keyOf(x)
      const f = m.get(k)
      if (f) f.n++
      else m.set(k, { key: k, ref: x.type, n: 1 })
    }
    return [...m.values()].sort((a, b) => b.n - a.n || (a.key < b.key ? -1 : 1))
  }, [all])

  const shown = useMemo(() => {
    const w = q.trim().toLowerCase()
    return all.filter((x) => (filter === ALL || keyOf(x) === filter) && (!w || (x.title || t('untitled')).toLowerCase().includes(w) || typeName(x.type).toLowerCase().includes(w)))
  }, [all, q, filter, types]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Shell store={store} title={t('library')} sidebarCollapsed={sidebarCollapsed} onExpandSidebar={onExpandSidebar}>
      <div className="settings library">
        <div className="settings-head">
          <div>
            <h1>{t('library')}</h1>
            <p className="muted">{t('libraryHint')}</p>
          </div>
        </div>
        <div className="lib-tools">
          <input className="set-input lib-search" type="search" placeholder={t('librarySearch')} aria-label={t('librarySearch')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="lib-facets" role="radiogroup" aria-label={t('libraryFilter')}>
          <button role="radio" aria-checked={filter === ALL} className={'lib-facet' + (filter === ALL ? ' is-on' : '')} onClick={() => setFilter(ALL)} data-facet={ALL}>
            {t('libraryAll')}
            <span className="lib-facet-n">{all.length}</span>
          </button>
          {facets.map((f) => (
            <button key={f.key} role="radio" aria-checked={filter === f.key} className={'lib-facet' + (filter === f.key ? ' is-on' : '')} onClick={() => setFilter(f.key)} data-facet={f.key}>
              <TypeIcon icon={typeIcon(f.ref)} name={typeName(f.ref)} free={!f.ref} />
              {typeName(f.ref)}
              <span className="lib-facet-n">{f.n}</span>
            </button>
          ))}
        </div>
        {partial && <p className="lib-partial muted">{t('libraryPartial')}</p>}
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        {items === null && !partial ? (
          <div className="lib-list" aria-busy="true">
            <div className="sk" />
            <div className="sk" />
          </div>
        ) : !shown.length ? (
          <div className="settings-empty">{all.length ? t('libraryNoMatch') : t('libraryEmpty')}</div>
        ) : (
          <ul className="lib-list">
            {shown.map((x) => {
              const name = typeName(x.type)
              return (
                <li key={x.id}>
                  <button className="lib-item" onClick={() => navigate(pagePath(x.id))} data-id={x.id} data-type={keyOf(x)}>
                    <TypeIcon icon={typeIcon(x.type)} name={name} free={!x.type} className="lib-item-icon" />
                    <span className="lib-item-main">
                      <span className="lib-item-title">{x.title || t('untitled')}</span>
                      <span className="lib-item-meta muted">
                        <span className="lib-item-type">{name}</span>
                        {x.author && <span className="lib-item-author">{x.author.name}</span>}
                      </span>
                    </span>
                    {x.version != null && <span className="lib-item-ver">v{x.version}</span>}
                    <span className="lib-item-when muted" title={x.updated_at ? fmtDate(x.updated_at, true) : undefined}>
                      {x.updated_at ? fmtAgo(x.updated_at) : ''}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Shell>
  )
}
