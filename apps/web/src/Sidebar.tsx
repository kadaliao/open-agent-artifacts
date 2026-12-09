// 侧栏：页面树。新建、重命名、拖动排序和移进别的页面、删除；别人（或 Agent）改了会通过 SSE 实时更新。
// 访问控制（docs/m5-contract.md §1.6）：受限的节点标题旁一个小锁；上级看不到、自己能看到的节点（orphan）放在“共享给我”下面。
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError, type Me, type Page } from './api'
import { ArtifactIcon, Logo, SidebarIcon, UploadIcon } from './icons'
import { applyTheme, colorFor, initials, navigate, onCommand, pagePath, runCommand, storageGet, storageSet, useTheme, type Theme } from './lib'
import { buildTree, createAndOpen, uploadAndOpen, usePages, type PageStore, type TreeNode } from './store'
import { importAndOpen, importErrorText } from './docs/importDoc'
import { NewMenu } from './types/NewMenu'
import { useLocale } from './i18n'
import { t } from './strings'
import { canWriteNode, isRestricted, splitShared } from './access/model'

type Zone = 'before' | 'inside' | 'after'
const EXPANDED_KEY = 'oad:expanded'

interface Props {
  store: PageStore
  me: Me
  workspaceName: string
  currentId: string | null
  canWrite: boolean
  canLogout: boolean
  onLogout: () => void
  onCollapse: () => void
}

export function Sidebar({ store, me, workspaceName, currentId, canWrite, canLogout, onLogout, onCollapse }: Props) {
  const pages = usePages(store)
  const tree = useMemo(() => buildTree(pages), [pages])
  const { main, shared } = useMemo(() => splitShared(tree), [tree])
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(storageGet<string[]>(EXPANDED_KEY) ?? []))
  const [renaming, setRenaming] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  // 菜单实际放的位置：超出窗口就往上、往左挪（树长了以后，底下几页的菜单原来会落到窗口外，点不到“删除”）
  const menuBox = useRef<HTMLDivElement>(null)
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const el = menuBox.current
    if (!menu || !el) return setMenuPos(null)
    setMenuPos({
      left: Math.max(8, Math.min(menu.x, window.innerWidth - el.offsetWidth - 8)),
      top: Math.max(8, Math.min(menu.y, window.innerHeight - el.offsetHeight - 8)),
    })
  }, [menu])
  const [drag, setDrag] = useState<{ id: string; over: string | null; zone: Zone } | null>(null)
  // 移动失败的提示（比如移过去会改变谁能看到这一页、又没有它的完全权限：服务器给的人话）
  const [moveError, setMoveError] = useState<string | null>(null)
  const moveErrorTimer = useRef(0)
  useEffect(() => () => clearTimeout(moveErrorTimer.current), [])

  const toggle = (id: string, open?: boolean) =>
    setExpanded((s) => {
      const n = new Set(s)
      if (open ?? !n.has(id)) n.add(id)
      else n.delete(id)
      storageSet(EXPANDED_KEY, [...n])
      return n
    })

  // 打开的页面所在的分支展开
  useEffect(() => {
    if (!currentId) return
    const byId = new Map(pages.map((p) => [p.id, p]))
    let p = byId.get(currentId)
    const need: string[] = []
    while (p?.parent_id && byId.has(p.parent_id)) {
      if (!expanded.has(p.parent_id)) need.push(p.parent_id)
      p = byId.get(p.parent_id)
    }
    if (need.length) need.forEach((id) => toggle(id, true))
  }, [currentId, pages.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const create = async (parent: string | null, kind: 'page' | 'database' = 'page') => {
    if (parent) toggle(parent, true)
    await createAndOpen(store, kind, parent)
  }
  useEffect(
    () =>
      onCommand((c) => {
        if (c === 'newPage') create(null)
        else if (c === 'newDatabase') create(null, 'database')
      }),
    [], // eslint-disable-line react-hooks/exhaustive-deps
  )
  // 上传 HTML / zip 建作品：选文件的框只有一个，记着这次要放在谁下面
  const fileInput = useRef<HTMLInputElement>(null)
  const uploadParent = useRef<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const pickUpload = (parent: string | null) => {
    uploadParent.current = parent
    fileInput.current?.click()
  }
  const upload = async (file: File) => {
    const parent = uploadParent.current
    if (parent) toggle(parent, true)
    setUploading(true)
    try {
      await uploadAndOpen(store, file, parent)
    } catch (e) {
      window.alert(t('uploadArtifactFailed', { msg: e instanceof Error ? e.message : String(e) }))
    } finally {
      setUploading(false)
    }
  }
  // 导入 Markdown / Word 建文档：和上传作品一样，记着这次要放在谁下面
  const importInput = useRef<HTMLInputElement>(null)
  const importParent = useRef<string | null>(null)
  const [importing, setImporting] = useState(false)
  const pickImport = (parent: string | null) => {
    importParent.current = parent
    importInput.current?.click()
  }
  const importDoc = async (file: File) => {
    const parent = importParent.current
    if (parent) toggle(parent, true)
    setImporting(true)
    try {
      await importAndOpen(store, file, parent)
    } catch (e) {
      window.alert(importErrorText(e))
    } finally {
      setImporting(false)
    }
  }
  const remove = async (id: string) => {
    const page = store.pages.get(id)
    if (!window.confirm(t('deleteConfirm', { title: page?.title || t('untitled') }))) return
    const gone = store.removeTree(id)
    if (currentId && gone.includes(currentId)) navigate('/')
    await api.deletePage(id).catch(() => store.load())
  }

  const move = async (id: string, b: { parent_id: string | null; after?: string | null }) => {
    try {
      store.upsert(await api.patchPage(id, b))
    } catch (e) {
      store.load().catch(() => {})
      clearTimeout(moveErrorTimer.current)
      setMoveError(e instanceof ApiError && e.status !== 404 ? e.message : t('moveFailed'))
      moveErrorTimer.current = window.setTimeout(() => setMoveError(null), 6000)
      return
    }
    if (b.parent_id) toggle(b.parent_id, true)
  }

  const siblingsOf = (parent: string | null) =>
    pages.filter((p) => (p.parent_id ?? null) === parent).sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0))

  const onDrop = (target: Page, zone: Zone, dragged: string) => {
    if (dragged === target.id || store.descendants(dragged).includes(target.id)) return
    if (zone === 'inside') return move(dragged, { parent_id: target.id })
    const parent = target.parent_id ?? null
    if (zone === 'after') return move(dragged, { parent_id: parent, after: target.id })
    const sibs = siblingsOf(parent).filter((p) => p.id !== dragged)
    const i = sibs.findIndex((p) => p.id === target.id)
    move(dragged, { parent_id: parent, after: i > 0 ? sibs[i - 1].id : null })
  }

  const renameDone = async (id: string, title: string) => {
    setRenaming(null)
    const p = store.pages.get(id)
    if (!p || p.title === title) return
    store.upsert({ ...p, title })
    const r = await api.patchPage(id, { title }).catch(() => null)
    if (r) store.upsert(r)
  }

  const theme = useTheme()
  const nextTheme = () => {
    const order: Theme[] = ['system', 'light', 'dark']
    const n = order[(order.indexOf(theme) + 1) % order.length]
    applyTheme(n)
  }

  return (
    <aside className="sidebar" onClick={() => setMenu(null)}>
      <div className="side-head">
        <div className="ws">
          {me.workspaces[0]?.icon ? (
            <span className="ws-mark" aria-hidden>
              {me.workspaces[0].icon}
            </span>
          ) : (
            <Logo size={22} />
          )}
          <span className="ws-name">{workspaceName}</span>
        </div>
        <button className="icon-btn" onClick={onCollapse} aria-label={t('toggleSidebar')} title={t('toggleSidebar')}>
          <SidebarIcon />
        </button>
      </div>

      <button className="side-new side-search" onClick={() => runCommand('palette')}>
        <span className="side-new-plus" aria-hidden>
          <SearchIcon />
        </span>
        {t('searchShort')}
        <kbd className="side-kbd">{/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      {canWrite && (
        <button className="side-new" onClick={() => create(null)}>
          <span className="side-new-plus" aria-hidden>
            +
          </span>
          {t('newPage')}
        </button>
      )}
      {canWrite && (
        <button className="side-new side-new-db" onClick={() => create(null, 'database')}>
          <span className="side-new-plus" aria-hidden>
            <TableIcon />
          </span>
          {t('newDatabase')}
        </button>
      )}
      {canWrite && (
        <button className="side-new side-new-artifact" disabled={uploading} onClick={() => pickUpload(null)} data-action="upload-artifact">
          <span className="side-new-plus" aria-hidden>
            <UploadIcon />
          </span>
          {uploading ? t('uploading') : t('uploadArtifact')}
        </button>
      )}
      <input
        ref={fileInput}
        type="file"
        hidden
        accept=".html,.htm,.zip,text/html,application/zip"
        data-testid="upload-artifact-input"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) upload(f)
        }}
      />
      {canWrite && (
        <button className="side-new side-new-import" disabled={importing} onClick={() => pickImport(null)} data-action="import-doc">
          <span className="side-new-plus" aria-hidden>
            <ImportIcon />
          </span>
          {importing ? t('importing') : t('importDoc')}
        </button>
      )}
      <input
        ref={importInput}
        type="file"
        hidden
        accept=".md,.markdown,.txt,.docx,text/markdown,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        data-testid="import-doc-input"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) importDoc(f)
        }}
      />
      {/* 新建菜单：上面几样再加上工作区里的类型（docs/m3-contract.md §7） */}
      {canWrite && <NewMenu store={store} onPage={() => create(null)} onDatabase={() => create(null, 'database')} onUpload={() => pickUpload(null)} onImport={() => pickImport(null)} />}

      <div className="side-label">{t('pages')}</div>
      <nav className="tree" aria-label={t('pages')} onDragEnd={() => setDrag(null)}>
        {main.length === 0 ? (
          <div className="tree-empty">{t('noPages')}</div>
        ) : (
          main.map((n) => (
            <TreeItem
              key={n.page.id}
              node={n}
              depth={0}
              currentId={currentId}
              expanded={expanded}
              renaming={renaming}
              drag={drag}
              canWrite={canWrite}
              onToggle={toggle}
              onCreate={create}
              onMenu={(id, x, y) => setMenu({ id, x, y })}
              onRename={setRenaming}
              onRenameDone={renameDone}
              setDrag={setDrag}
              onDrop={onDrop}
            />
          ))
        )}
        {shared.length > 0 && (
          <div className="tree-section" role="group" aria-label={t('sharedWithMe')} data-section="shared">
            <div className="side-label tree-section-label">{t('sharedWithMe')}</div>
            {shared.map((n) => (
              <TreeItem
                key={n.page.id}
                node={n}
                depth={0}
                currentId={currentId}
                expanded={expanded}
                renaming={renaming}
                drag={drag}
                canWrite={canWrite}
                onToggle={toggle}
                onCreate={create}
                onMenu={(id, x, y) => setMenu({ id, x, y })}
                onRename={setRenaming}
                onRenameDone={renameDone}
                setDrag={setDrag}
                onDrop={onDrop}
              />
            ))}
          </div>
        )}
      </nav>

      <button className={'side-link' + (location.pathname.startsWith('/library') ? ' is-active' : '')} onClick={() => navigate('/library')} data-action="library">
        <span className="side-new-plus" aria-hidden>
          <LibraryIcon />
        </span>
        {t('library')}
      </button>
      <button className={'side-link' + (location.pathname.startsWith('/settings/agents') ? ' is-active' : '')} onClick={() => navigate('/settings/agents')}>
        <span className="side-new-plus" aria-hidden>
          ✦
        </span>
        {t('agents')}
      </button>
      <button className={'side-link' + (location.pathname.startsWith('/trash') ? ' is-active' : '')} onClick={() => navigate('/trash')}>
        <span className="side-new-plus" aria-hidden>
          <TrashIcon />
        </span>
        {t('trash')}
      </button>
      {/* 演示账号（OAA_DEMO_USER）：一直提醒只能看 */}
      {me.user.demo && (
        <div className="side-demo" role="note" title={t('demoBadgeTitle')} data-testid="demo-badge">
          {t('demoBadge')}
        </div>
      )}
      <div className="side-foot">
        <button className="me" title={t('settings')} onClick={() => navigate('/settings/profile')}>
          {me.user.avatar ? (
            <img className="avatar" src={me.user.avatar} alt="" />
          ) : (
            <span className="avatar" style={{ background: colorFor(me.user.id) }}>
              {initials(me.user.name)}
            </span>
          )}
          <span className="me-name">{me.user.name}</span>
        </button>
        <button className="icon-btn" onClick={nextTheme} title={theme === 'light' ? t('themeLight') : theme === 'dark' ? t('themeDark') : t('themeSystem')}>
          {theme === 'light' ? '☀︎' : theme === 'dark' ? '☾' : '◐'}
        </button>
        {canLogout && (
          <button className="icon-btn" onClick={onLogout} title={t('logout')} aria-label={t('logout')}>
            ⎋
          </button>
        )}
      </div>

      {menu && (
        <div ref={menuBox} className="menu" style={menuPos ?? { left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()} role="menu">
          <button
            role="menuitem"
            onClick={() => {
              setRenaming(menu.id)
              setMenu(null)
            }}
          >
            {t('rename')}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              create(menu.id)
              setMenu(null)
            }}
          >
            {t('newSubpage')}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              create(menu.id, 'database')
              setMenu(null)
            }}
          >
            {t('newSubDatabase')}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              pickUpload(menu.id)
              setMenu(null)
            }}
          >
            {t('uploadArtifactInside')}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              pickImport(menu.id)
              setMenu(null)
            }}
          >
            {t('importDocInside')}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              const p = store.pages.get(menu.id)
              move(menu.id, { parent_id: p?.parent_id ?? null, after: null })
              setMenu(null)
            }}
          >
            {t('moveToTop')}
          </button>
          {store.pages.get(menu.id)?.parent_id && (
            <button
              role="menuitem"
              onClick={() => {
                const p = store.pages.get(menu.id)!
                const parent = store.pages.get(p.parent_id!)
                move(menu.id, { parent_id: parent?.parent_id ?? null, after: parent?.id })
                setMenu(null)
              }}
            >
              {t('moveOut')}
            </button>
          )}
          <div className="menu-sep" />
          <button
            role="menuitem"
            className="is-danger"
            onClick={() => {
              remove(menu.id)
              setMenu(null)
            }}
          >
            {t('delete')}
          </button>
        </div>
      )}
      {moveError && (
        <div className="side-toast" role="alert" onClick={() => setMoveError(null)}>
          {moveError}
        </div>
      )}
    </aside>
  )
}

interface ItemProps {
  node: TreeNode
  depth: number
  currentId: string | null
  expanded: Set<string>
  renaming: string | null
  drag: { id: string; over: string | null; zone: Zone } | null
  canWrite: boolean
  onToggle: (id: string) => void
  onCreate: (parent: string) => void
  onMenu: (id: string, x: number, y: number) => void
  onRenameDone: (id: string, title: string) => void
  onRename: (id: string) => void
  setDrag: (d: { id: string; over: string | null; zone: Zone } | null) => void
  onDrop: (target: Page, zone: Zone, dragged: string) => void
}

const TreeItem = memo(function TreeItem(p: ItemProps) {
  useLocale()
  const { page, children } = p.node
  const open = p.expanded.has(page.id)
  const active = p.currentId === page.id
  const row = useRef<HTMLDivElement>(null)
  const over = p.drag && p.drag.over === page.id && p.drag.id !== page.id ? p.drag.zone : null
  // 这个节点上我的角色（服务器给了 my_role 就按它）
  const write = canWriteNode(page, p.canWrite)
  const access = (page as { access?: string }).access

  const zoneAt = (y: number): Zone => {
    const r = row.current!.getBoundingClientRect()
    const f = (y - r.top) / r.height
    return f < 0.28 ? 'before' : f > 0.72 ? 'after' : 'inside'
  }

  return (
    <div className="tree-node" role="treeitem" aria-expanded={children.length ? open : undefined} aria-selected={active}>
      <div
        ref={row}
        className={'tree-row' + (active ? ' is-active' : '') + (over ? ' drop-' + over : '') + (p.drag?.id === page.id ? ' is-dragging' : '')}
        style={{ paddingLeft: 8 + p.depth * 16 }}
        data-page-id={page.id}
        draggable={write && p.renaming !== page.id}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/x-oad-page', page.id)
          p.setDrag({ id: page.id, over: null, zone: 'inside' })
        }}
        onDragOver={(e) => {
          if (!p.drag) return
          e.preventDefault()
          const zone = zoneAt(e.clientY)
          if (p.drag.over !== page.id || p.drag.zone !== zone) p.setDrag({ ...p.drag, over: page.id, zone })
        }}
        onDrop={(e) => {
          e.preventDefault()
          const id = e.dataTransfer.getData('text/x-oad-page') || p.drag?.id
          if (id) p.onDrop(page, zoneAt(e.clientY), id)
          p.setDrag(null)
        }}
        onClick={() => navigate(pagePath(page.id))}
        onDoubleClick={() => write && p.onRename(page.id)}
        onContextMenu={(e) => {
          if (!write) return
          e.preventDefault()
          p.onMenu(page.id, e.clientX, e.clientY)
        }}
      >
        <button
          className={'tree-chevron' + (children.length ? '' : ' is-leaf') + (open ? ' is-open' : '')}
          aria-label={open ? t('collapse') : t('expand')}
          onClick={(e) => {
            e.stopPropagation()
            p.onToggle(page.id)
          }}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
            <path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <span className="tree-icon" aria-hidden>
          {page.icon || (page.kind === 'database' ? <TableIcon /> : page.kind === 'artifact' ? <ArtifactIcon /> : <DocIcon />)}
        </span>
        {p.renaming === page.id ? (
          <RenameInput initial={page.title} onDone={(v) => p.onRenameDone(page.id, v)} />
        ) : (
          <span className={'tree-title' + (page.title ? '' : ' is-untitled')}>{page.title || t('untitled')}</span>
        )}
        {isRestricted(page) && (
          <span className="tree-lock" role="img" aria-label={access === 'none' ? t('lockedNone') : t('lockedView')} title={access === 'none' ? t('lockedNone') : t('lockedView')}>
            <LockIcon />
          </span>
        )}
        {write && (
          <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
            <button
              className="tree-act"
              aria-label={t('moreActions')}
              title={t('moreActions')}
              onClick={(e) => {
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                p.onMenu(page.id, r.left, r.bottom + 4)
              }}
            >
              ⋯
            </button>
            <button className="tree-act" aria-label={t('newSubpage')} title={t('newSubpage')} onClick={() => p.onCreate(page.id)}>
              +
            </button>
          </span>
        )}
      </div>
      {open && children.length > 0 && (
        <div role="group">
          {children.map((c) => (
            <TreeItem key={c.page.id} {...p} node={c} depth={p.depth + 1} />
          ))}
        </div>
      )}
    </div>
  )
})

function RenameInput({ initial, onDone }: { initial: string; onDone: (v: string) => void }) {
  const [v, setV] = useState(initial)
  const done = useRef(false)
  const finish = (val: string) => {
    if (done.current) return
    done.current = true
    onDone(val)
  }
  return (
    <input
      className="tree-rename"
      autoFocus
      value={v}
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => finish(v.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(v.trim())
        if (e.key === 'Escape') finish(initial)
      }}
    />
  )
}

function LockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="M5 7V5.2a3 3 0 0 1 6 0V7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <rect x="3" y="7" width="10" height="7" rx="1.7" fill="currentColor" />
    </svg>
  )
}

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <circle cx="7" cy="7" r="4.6" stroke="currentColor" strokeWidth="1.3" />
      <path d="m10.5 10.5 3.2 3.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M2.8 4.2h10.4M6.2 4V2.7h3.6V4M4 4.2l.7 9.1h6.6l.7-9.1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function LibraryIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <rect x="1.75" y="2.25" width="3" height="11.5" rx="0.8" stroke="currentColor" strokeWidth="1.2" />
      <rect x="6.25" y="2.25" width="3" height="11.5" rx="0.8" stroke="currentColor" strokeWidth="1.2" />
      <path d="m10.25 3.35 2.6-.7 2.4 10.4-2.6.7z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  )
}

function ImportIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M4 1.75h5.2L12.5 5v8.25c0 .55-.45 1-1 1H4c-.55 0-1-.45-1-1v-10.5c0-.55.45-1 1-1z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M7.75 6.5v5M5.6 9.4l2.15 2.15L9.9 9.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function TableIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <rect x="2" y="2.75" width="12" height="10.5" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
      <path d="M2 6.25h12M6.25 6.25v7" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

function DocIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M4 1.75h5.2L12.5 5v8.25c0 .55-.45 1-1 1H4c-.55 0-1-.45-1-1v-10.5c0-.55.45-1 1-1z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M9 1.9V5.2h3.3M5.5 8h5M5.5 10.5h3.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}
