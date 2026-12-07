// 作品页（docs/m1-contract.md §7、docs/m2-contract.md §7）：顶栏（图标、可改的标题、版本标记和版本列表、正在看的人、页面报错、评论、分享、
// 更多）+ 全高的沙箱 iframe + 右侧评论栏（页面发来的请求带“来自页面”）。“更多 → 能力”列出作品声明的能力。
// 另有 ArtifactFull：/p/{id}/full，只有 iframe 和宿主桥（新标签页全屏打开）。
// 类型作品（docs/m3-contract.md §7）：顶栏显示类型名，“更多 → 类型说明”看 SKILL.md；类型不可用时代替 iframe 显示提示；
// 内容的新版本由页面自己重读（content.onVersion），不弹“有新版本”。
import { capabilityInfo, type Peer } from '@open-agent-artifacts/artifact-runtime/host'
import { CommentsPanel, usePageComments } from '@open-agent-artifacts/editor'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError, authHeaders, client, type Me, type Person, type Thread } from '../api'
import { ShareDialog } from '../history/Share'
import '../history/history.css'
import { fmtAgo, fmtDate, useLocale } from '../i18n'
import { Inbox } from '../Inbox'
import { ArtifactIcon, SidebarIcon } from '../icons'
import { copyText, navigate, onCommand, pagePath, threadOf, usePath } from '../lib'
import { forgetGone, NoAccess } from '../access/NoAccess'
import { useMentionAccess } from '../access/mentions'
import { usePeople } from '../people'
import { usePages, type PageStore } from '../store'
import { t } from '../strings'
import { EMBED_AUTH } from '../token'
import { archiveUrl, getArtifact, listVersions, restoreVersion, type Artifact, type ArtifactVersion, type Ticket, type VersionEvent } from './api'
import { describeCapabilities } from './caps'
import { ArtifactFrame, type PageError } from './frame'
import { Popover } from './Popover'
import { mergeCaps, typeHostInfo, typeOf, typeUnavailable } from '../types/api'
import { TypeBadge, TypeInfoPop, TypeUnavailable, useTypeName } from '../types/TypeInfo'
import { errorReport, fullPath, groupVersions, requestOf, threadAnchorLabel, toMs, versionLabel } from './util'
import { Viewers } from './Viewers'
import './artifact.css'

export interface ArtifactViewProps {
  pageId: string
  me: Me
  store: PageStore
  canWrite: boolean
  sidebarCollapsed: boolean
  onExpandSidebar: () => void
}

const NO_AUTHORS: Record<string, Person> = {}
const MAX_ERRORS = 100
/** 换了宿主（新的房间连接）以后，上一次的“正在看的人”最多留多久 */
const PEERS_GRACE_MS = 5000

type PopKind = 'versions' | 'more' | 'errors' | 'share' | 'caps' | 'type'

/** 拉作品信息；404 → missing（不存在或没有权限）。开着时被删了（侧栏、别人、agent）、权限被收回（resync 后再拉是 404、
 *  room 的连接被 4404 关了，docs/m5-contract.md §1.2）也算 missing */
function useArtifact(id: string, store: PageStore) {
  const [artifact, setArtifact] = useState<Artifact | null>(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(
    () =>
      getArtifact(id).then(
        (a) => {
          setArtifact(a)
          setError(null)
          return a
        },
        (e) => {
          if (e instanceof ApiError && e.status === 404) {
            forgetGone(store, id)
            setMissing(true)
          } else setError(e instanceof Error ? e.message : String(e))
          return null
        },
      ),
    [id],
  )
  useEffect(() => {
    setArtifact(null)
    setMissing(false)
    reload()
  }, [reload])
  useEffect(() => store.on('pages.removed', (ids: string[]) => ids.includes(id) && setMissing(true)), [store, id])
  // 访问设置变了（服务器发 resync）：再拉一次，404 就是没权限了
  useEffect(() => store.on('resync', () => void reload()), [store, reload])
  const gone = useCallback(() => {
    forgetGone(store, id)
    setMissing(true)
  }, [store, id])
  return { artifact, setArtifact, missing, error, reload, gone }
}

async function downloadZip(id: string, version: number | null, title: string) {
  const url = archiveUrl(id, version)
  const a = document.createElement('a')
  a.download = (title || 'artifact') + '.zip'
  if (EMBED_AUTH) {
    // 嵌入时没有 cookie：带着 token 取回来再存
    const r = await fetch(url, { headers: authHeaders() })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    a.href = URL.createObjectURL(await r.blob())
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
  } else a.href = url
  document.body.append(a)
  a.click()
  a.remove()
}

const Missing = NoAccess

export default function ArtifactView({ pageId, me, store, canWrite, sidebarCollapsed, onExpandSidebar }: ArtifactViewProps) {
  useLocale()
  const { artifact, setArtifact, missing, error, reload, gone } = useArtifact(pageId, store)
  const page = usePages(store).find((p) => p.id === pageId)
  const title = page?.title ?? artifact?.title ?? ''
  const role = me.workspaces.find((w) => w.id === store.ws)?.role ?? null

  // 看哪一版：null = 最新版；viewed 是版本列表里点的那一项（旧版本条上显示谁、什么时候）
  const [version, setVersion] = useState<number | null>(null)
  const [viewed, setViewed] = useState<ArtifactVersion | null>(null)
  // 正在看最新版时来了更新的版本：先提示，人点“刷新”才换
  const [newer, setNewer] = useState<VersionEvent | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [errors, setErrors] = useState<PageError[]>([])
  const [pop, setPop] = useState<{ kind: PopKind; at: DOMRect } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const toastTimer = useRef(0)
  const say = (s: string) => {
    setToast(s)
    clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 2400)
  }

  // ---- 评论 ----
  const { threads, reload: reloadThreads } = usePageComments(client, pageId, store)
  const wantThread = threadOf(usePath())
  const [panel, setPanel] = useState(!!wantThread)
  const [active, setActive] = useState<string | null>(wantThread)
  useEffect(() => {
    if (!wantThread) return
    setPanel(true)
    setActive(wantThread)
  }, [wantThread])
  const people = usePeople(store.ws, me, NO_AUTHORS, threads)
  // @ 候选：看不到这个作品的人标出来（docs/m5-contract.md §1.4）
  const candidates = useMentionAccess(pageId, store, me, people.candidates)
  const openCount = threads.filter((x) => !x.resolved_at).length
  const anchorLabel = useCallback((th: Thread) => threadAnchorLabel(th.anchor), [])
  // 页面发来的请求（docs/m2-contract.md §4）：标“来自页面”，解决了标“已完成”
  const threadTag = useCallback((th: Thread) => (requestOf(th.anchor) ? t(th.resolved_at ? 'artRequestDone' : 'artFromPage') : null), [])

  // ---- 正在看的人（作品声明了 room 时）：换宿主时先留着上一次的，新的连接一直没给名单才清掉 ----
  const hasRoom = useMemo(() => capabilityInfo(artifact?.capabilities).capabilities.includes('room'), [artifact?.capabilities])
  const [peers, setPeers] = useState<Peer[]>([])
  const peersTimer = useRef(0)
  const onPeers = useCallback((list: Peer[] | null) => {
    clearTimeout(peersTimer.current)
    if (list) setPeers(list)
    else peersTimer.current = window.setTimeout(() => setPeers([]), PEERS_GRACE_MS)
  }, [])
  useEffect(() => () => clearTimeout(peersTimer.current), [])

  useEffect(() => {
    document.title = (title || t('untitled')) + ' · ' + t('appName')
  }, [title])

  // 类型作品：类型（ArtifactView.type，老服务器只有 type_id）、名字、是不是不可用了
  const typeRef = useMemo(() => (artifact ? typeOf(artifact) : null), [artifact])
  const typeName = useTypeName(store.ws, typeRef)
  const typeGone = !!artifact && typeUnavailable(artifact)
  // 页面自己管内容的新版本（content.onVersion 里重读）：类型作品，或者声明了 content、这一版是自己在页面里存的
  const selfManaged = useRef<(d: VersionEvent) => boolean>(() => false)
  selfManaged.current = (d) => !!artifact && (!!typeRef || (capabilityInfo(artifact.capabilities).capabilities.includes('content') && d.author?.id === me.user.id))

  // 新版本：正在看最新版 → 提示条；正在看旧版本 → 只把作品信息更新了（“回到最新”去最新的那版）
  const versionRef = useRef(version)
  versionRef.current = version
  const liveRef = useRef(artifact?.live_version ?? 0)
  liveRef.current = artifact?.live_version ?? 0
  useEffect(
    () =>
      store.on('artifact.version', (d: VersionEvent) => {
        if (d?.page_id !== pageId || !(d.seq > liveRef.current)) return
        if (versionRef.current === null && !selfManaged.current(d)) setNewer((n) => (n && n.seq >= d.seq ? n : d))
        else reload()
      }),
    [store, pageId, reload],
  )
  // 侧栏的分享命令（⌘K）
  const shareBtn = useRef<HTMLButtonElement>(null)
  useEffect(() => onCommand((c) => c === 'share' && shareBtn.current && setPop({ kind: 'share', at: shareBtn.current.getBoundingClientRect() })), [])

  // 换了版本、重新加载：报错清掉
  const shownSeq = version ?? artifact?.live_version ?? 0
  useEffect(() => setErrors([]), [shownSeq, reloadKey])
  const onPageError = useCallback((e: PageError) => setErrors((xs) => (xs.length >= MAX_ERRORS ? xs : [...xs, e])), [])
  const onTicket = useCallback(
    (tk: Ticket) => {
      // 票据上的“最新版”比手里的新（刚好有人发布了）：作品信息也更新
      if (versionRef.current === null && tk.version > liveRef.current) reload()
    },
    [reload],
  )

  const refresh = async () => {
    setNewer(null)
    const a = await reload()
    if (a) {
      setVersion(null)
      setReloadKey((k) => k + 1)
    }
  }

  const view = (v: ArtifactVersion) => {
    setPop(null)
    if (!artifact || v.seq === artifact.live_version) {
      setVersion(null)
      setViewed(null)
    } else {
      setVersion(v.seq)
      setViewed(v)
    }
  }

  const restore = async () => {
    if (!artifact || version === null) return
    if (!window.confirm(t('artRestoreConfirm', { seq: version }))) return
    try {
      const v = await restoreVersion(artifact.id, version, artifact.live_version)
      // 换回最新版（version 从旧版本号变成 null，iframe 重新加载）
      setArtifact({ ...artifact, live_version: v.seq, version: v })
      setVersion(null)
      setViewed(null)
      setNewer(null)
      say(t('artRestored', { seq: v.seq }))
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : String(e))
      reload()
    }
  }

  const remove = async () => {
    setPop(null)
    if (!window.confirm(t('artDeleteConfirm', { title: title || t('untitled') }))) return
    store.removeTree(pageId)
    navigate('/')
    await api.deletePage(pageId).catch(() => store.load())
  }

  if (missing) return <Missing />

  const shown: ArtifactVersion | null = version === null ? (artifact?.version ?? (artifact ? { seq: artifact.live_version, created_at: 0 } : null)) : (viewed ?? { seq: version, created_at: 0 })
  const toggle = (kind: PopKind) => (e: React.MouseEvent<HTMLElement>) => {
    // 位置要马上量：setPop 的函数可能晚一点才跑，那时 currentTarget 已经是 null
    const at = e.currentTarget.getBoundingClientRect()
    setPop((p) => (p?.kind === kind ? null : { kind, at }))
  }
  const closePop = () => setPop(null)

  return (
    <div className="page is-artifact">
      <header className="topbar art-topbar">
        {sidebarCollapsed && (
          <button className="icon-btn" onClick={onExpandSidebar} aria-label={t('toggleSidebar')}>
            <SidebarIcon />
          </button>
        )}
        <div className="art-head">
          <span className="art-icon" aria-hidden>
            {page?.icon || artifact?.icon || <ArtifactIcon />}
          </span>
          <TitleInput key={pageId} value={title} canWrite={canWrite} onCommit={(v) => commitTitle(store, pageId, v)} />
          {shown && (
            <button className={'art-ver' + (pop?.kind === 'versions' ? ' is-on' : '') + (version !== null ? ' is-old' : '')} onClick={toggle('versions')} aria-expanded={pop?.kind === 'versions'} data-tool="versions" title={t('artVersions')}>
              <span className="art-ver-seq">v{shown.seq}</span>
              <span className="art-ver-rest">{versionLabel(shown, fmtAgo).slice(`v${shown.seq}`.length)}</span>
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
                <path d="M2.5 3.75 5 6.25l2.5-2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          )}
          {typeRef && <TypeBadge type={typeRef} name={typeName} on={pop?.kind === 'type'} onClick={toggle('type')} />}
        </div>
        <div className="topbar-right">
          {hasRoom && <Viewers peers={peers} me={me.user.id} />}
          {errors.length > 0 && (
            <button className={'topbar-btn art-errors-btn' + (pop?.kind === 'errors' ? ' is-on' : '')} onClick={toggle('errors')} data-tool="page-errors" title={t('artErrors')}>
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
                <path d="M8 1.8 15 14H1z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                <path d="M8 6v3.6M8 11.6v.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              <span className="art-errors-n">{errors.length}</span>
            </button>
          )}
          <button
            className={'topbar-btn' + (panel ? ' is-on' : '')}
            onClick={() => {
              setPanel((v) => !v)
              if (panel && wantThread) navigate(pagePath(pageId), true)
            }}
            aria-pressed={panel}
            data-tool="comments"
          >
            {t('comments')}
            {openCount > 0 && <span className="topbar-count">{openCount}</span>}
          </button>
          <button ref={shareBtn} className={'topbar-btn art-wide' + (pop?.kind === 'share' ? ' is-on' : '')} onClick={toggle('share')} aria-expanded={pop?.kind === 'share'} data-tool="share">
            {t('share')}
          </button>
          <button className={'topbar-btn topbar-icon' + (pop?.kind === 'more' ? ' is-on' : '')} onClick={toggle('more')} aria-label={t('more')} title={t('more')} aria-expanded={pop?.kind === 'more'} data-tool="more">
            ⋯
          </button>
          <Inbox store={store} />
        </div>
      </header>

      {version !== null && (
        <div className="art-notice is-old" role="status">
          <span className="art-notice-text">
            {t('artOldBar', { seq: version })}
            {viewed && <span className="muted">{' · ' + [viewed.author?.name, fmtAgo(toMs(viewed.created_at))].filter(Boolean).join(' · ')}</span>}
          </span>
          <button className="btn btn-sm" onClick={() => (setVersion(null), setViewed(null))}>
            {t('artBackToLatest')}
          </button>
          {canWrite && (
            <button className="btn btn-sm btn-primary" onClick={restore}>
              {t('artRestore')}
            </button>
          )}
        </div>
      )}

      <div className="page-body">
        <div className="art-stage">
          {artifact && typeGone && typeRef ? (
            <TypeUnavailable type={typeRef} name={typeName} onDownload={() => downloadZip(pageId, version, title).catch((e) => say(e instanceof Error ? e.message : String(e)))} />
          ) : artifact ? (
            <ArtifactFrame artifact={artifact} version={version} me={me} role={role} store={store} reloadKey={reloadKey} onPageError={onPageError} onTicket={onTicket} onPeers={onPeers} onGone={gone} />
          ) : error ? (
            <div className="art-frame-error" role="alert">
              <p>{t('artLoadFailed', { msg: error })}</p>
              <button className="btn btn-sm" onClick={() => reload()}>
                {t('retry')}
              </button>
            </div>
          ) : (
            <div className="art-frame-box" aria-busy="true">
              <div className="art-frame-loading" />
            </div>
          )}
          {newer && version === null && artifact && newer.seq > artifact.live_version && (
            <div className="art-newer" role="status">
              <span>{newer.author?.name ? t('artNewVersionBy', { seq: newer.seq, who: newer.author.name }) : t('artNewVersion', { seq: newer.seq })}</span>
              <span className="art-newer-sep">·</span>
              <button className="link-btn" onClick={refresh}>
                {t('artRefresh')}
              </button>
              <button className="art-newer-x" onClick={() => setNewer(null)} aria-label={t('artDismiss')} title={t('artDismiss')}>
                ×
              </button>
            </div>
          )}
        </div>
        {panel && (
          <CommentsPanel
            client={client}
            pageId={pageId}
            me={me}
            editor={null}
            threads={threads}
            reload={reloadThreads}
            active={active}
            setActive={setActive}
            draft={null}
            setDraft={() => {}}
            candidates={candidates}
            nameOf={people.nameOf}
            // 作品上能看的成员都能评论（docs/m1-contract.md §2）
            canWrite
            composer
            anchorLabel={anchorLabel}
            threadTag={threadTag}
            emptyText={t('artCommentsEmpty')}
            docVersion={0}
            onClose={() => {
              setPanel(false)
              setActive(null)
              if (wantThread) navigate(pagePath(pageId), true)
            }}
          />
        )}
        {toast && (
          <div className="page-toast" role="status">
            {toast}
          </div>
        )}
      </div>

      {pop?.kind === 'versions' && artifact && <VersionsPop anchor={pop.at} artifact={artifact} viewing={shownSeq} onPick={view} onClose={closePop} />}
      {pop?.kind === 'errors' && (
        <Popover anchor={pop.at} onClose={closePop} label={t('artErrors')} className="art-errors-pop" align="right">
          <div className="art-pop-head">
            <b>{t(errors.length === 1 ? 'artErrorsCountOne' : 'artErrorsCount', { n: errors.length })}</b>
            <span className="muted">{t('artErrorsHint')}</span>
          </div>
          <ol className="art-errors-list">
            {errors.map((e, i) => (
              <li key={i}>
                <div className="art-error-msg">{e.message}</div>
                {e.stack && <pre className="art-error-stack">{e.stack}</pre>}
              </li>
            ))}
          </ol>
          <div className="art-pop-foot">
            <button className="btn btn-sm" onClick={() => (setErrors([]), closePop())}>
              {t('artClearErrors')}
            </button>
            <button
              className="btn btn-sm btn-primary"
              onClick={async () => {
                const header = t('artErrorsReport', { title: title || t('untitled'), id: pageId, seq: shownSeq })
                await copyText(errorReport(header, errors))
                say(t('copied'))
              }}
            >
              {t('artCopyForAgent')}
            </button>
          </div>
        </Popover>
      )}
      {pop?.kind === 'more' && (
        <Popover anchor={pop.at} onClose={closePop} label={t('more')} className="art-menu" align="right">
          <button role="menuitem" className="art-narrow" onClick={() => setPop({ kind: 'share', at: pop.at })}>
            {t('share')}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              closePop()
              window.open(fullPath(pageId, version), '_blank', 'noopener')
            }}
          >
            {t('artOpenFull')} ↗
          </button>
          <button
            role="menuitem"
            onClick={() => {
              closePop()
              downloadZip(pageId, version, title).catch((e) => say(e instanceof Error ? e.message : String(e)))
            }}
          >
            {t('artDownloadZip')}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              closePop()
              setReloadKey((k) => k + 1)
            }}
          >
            {t('artReload')}
          </button>
          <button role="menuitem" data-action="capabilities" onClick={() => setPop({ kind: 'caps', at: pop.at })}>
            {t('artCaps')}
          </button>
          {typeRef && (
            <button role="menuitem" data-action="type-info" onClick={() => setPop({ kind: 'type', at: pop.at })}>
              {t('typeInfo')}
            </button>
          )}
          {canWrite && (
            <>
              <div className="menu-sep" />
              <button role="menuitem" className="is-danger" onClick={remove}>
                {t('delete')}
              </button>
            </>
          )}
        </Popover>
      )}
      {pop?.kind === 'caps' && artifact && <CapsPop anchor={pop.at} artifact={artifact} store={store} onClose={closePop} />}
      {pop?.kind === 'type' && typeRef && <TypeInfoPop anchor={pop.at} ws={store.ws} type={typeRef} onClose={closePop} />}
      {pop?.kind === 'share' && <ShareDialog pageId={pageId} canWrite={canWrite} anchor={pop.at} onClose={closePop} artifact store={store} me={me} returnFocus={shareBtn.current} />}
    </div>
  )
}

async function commitTitle(store: PageStore, id: string, title: string) {
  const p = store.pages.get(id)
  if (p && p.title === title) return
  if (p) store.upsert({ ...p, title })
  const r = await api.patchPage(id, { title }).catch(() => null)
  if (r) store.upsert({ ...r, kind: 'artifact' })
}

function TitleInput({ value, canWrite, onCommit }: { value: string; canWrite: boolean; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value)
  const editing = useRef(false)
  // 按了 Esc：失去焦点时不保存
  const cancelled = useRef(false)
  // 别处改了标题（侧栏、agent）：没在改的时候跟上
  useEffect(() => {
    if (!editing.current) setV(value)
  }, [value])
  const done = () => {
    editing.current = false
    const next = v.trim()
    if (cancelled.current || next === value) {
      cancelled.current = false
      setV(value)
    } else onCommit(next)
  }
  // 输入框跟着文字变宽：外面一层 grid，里面藏一份同样的文字撑开宽度（::after），输入框占满那一格
  return (
    <span className="art-title-wrap" data-value={v || t('untitled')}>
      <input
        className="art-title"
        value={v}
        placeholder={t('untitled')}
        readOnly={!canWrite}
        aria-label={t('artTitle')}
        size={1}
        onFocus={() => (editing.current = true)}
        onChange={(e) => setV(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            cancelled.current = true
            e.currentTarget.blur()
          }
        }}
      />
    </span>
  )
}

function VersionsPop({ anchor, artifact, viewing, onPick, onClose }: { anchor: DOMRect; artifact: Artifact; viewing: number; onPick: (v: ArtifactVersion) => void; onClose: () => void }) {
  useLocale()
  const [list, setList] = useState<ArtifactVersion[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // 展开了的那几串自动保存（docs/m4-contract.md §2.2）
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const versionRow = (v: ArtifactVersion) => (
    <button key={v.seq} role="option" aria-selected={v.seq === viewing} className={'art-version' + (v.seq === viewing ? ' is-on' : '')} data-seq={v.seq} onClick={() => onPick(v)}>
      <span className="art-version-seq">v{v.seq}</span>
      <span className="art-version-main">
        <span className="art-version-line">
          {v.label && <span className="art-version-label">{v.label}</span>}
          {v.seq === artifact.live_version && <span className="art-tag">{t('artLatest')}</span>}
          {v.seq === viewing && v.seq !== artifact.live_version && <span className="art-tag is-viewing">{t('artViewing')}</span>}
        </span>
        <span className="art-version-meta muted" title={v.created_at ? fmtDate(toMs(v.created_at), true) : undefined}>
          {[v.author?.name, v.created_at ? fmtAgo(toMs(v.created_at)) : '', v.file_count ? t(v.file_count === 1 ? 'artFilesOne' : 'artFiles', { n: v.file_count }) : ''].filter(Boolean).join(' · ')}
        </span>
      </span>
    </button>
  )
  useEffect(() => {
    listVersions(artifact.id).then(setList, (e) => {
      setList([])
      setError(e instanceof Error ? e.message : String(e))
    })
  }, [artifact.id, artifact.live_version])
  return (
    <Popover anchor={anchor} onClose={onClose} label={t('artVersions')} className="art-versions">
      <div className="art-pop-head">
        <b>{t('artVersions')}</b>
      </div>
      {list === null ? (
        <div className="sk" style={{ margin: '8px 12px' }} />
      ) : list.length === 0 ? (
        <div className="art-pop-empty muted">{error ?? t('artVersionsEmpty')}</div>
      ) : (
        <div className="art-versions-list" role="listbox" aria-label={t('artVersions')}>
          {groupVersions(list, [artifact.live_version, viewing]).map((r) =>
            r.kind === 'one' ? (
              versionRow(r.v)
            ) : (
              <Fragment key={r.key}>
                <button
                  type="button"
                  className={'art-version art-version-run' + (open.has(r.key) ? ' is-open' : '')}
                  data-run={r.key}
                  aria-expanded={open.has(r.key)}
                  onClick={() => setOpen((o) => new Set(o.has(r.key) ? [...o].filter((k) => k !== r.key) : [...o, r.key]))}
                >
                  <span className="art-version-seq">
                    v{r.items[r.items.length - 1].seq}–{r.items[0].seq}
                  </span>
                  <span className="art-version-main">
                    <span className="art-version-line">
                      <span className="art-version-label">{t(r.items.length === 1 ? 'artAutosavesOne' : 'artAutosaves', { n: r.items.length })}</span>
                      <span className="art-version-chevron" aria-hidden="true">
                        {open.has(r.key) ? '▾' : '▸'}
                      </span>
                    </span>
                    <span className="art-version-meta muted" title={`${fmtDate(toMs(r.items[r.items.length - 1].created_at), true)} – ${fmtDate(toMs(r.items[0].created_at), true)}`}>
                      {[r.items[0].author?.name, fmtAgo(toMs(r.items[0].created_at))].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </button>
                {open.has(r.key) && <div className="art-version-runitems">{r.items.map(versionRow)}</div>}
              </Fragment>
            ),
          )}
        </div>
      )}
    </Popover>
  )
}

/** 更多 → 能力：作品声明的能力，只读，每个一句说明和具体设置（docs/m2-contract.md §7） */
function CapsPop({ anchor, artifact, store, onClose }: { anchor: DOMRect; artifact: Artifact; store: PageStore; onClose: () => void }) {
  useLocale()
  const pages = usePages(store)
  // 类型作品：类型的能力也算上（docs/m3-contract.md §2）
  const [typeCaps, setTypeCaps] = useState<Record<string, unknown> | null>(null)
  useEffect(() => {
    let alive = true
    typeHostInfo(store.ws, artifact).then((ti) => alive && setTypeCaps(ti?.capabilities ?? null))
    return () => {
      alive = false
    }
  }, [store.ws, artifact])
  const items = useMemo(() => {
    const titles = new Map(pages.map((p) => [p.id, p.title]))
    const declared = typeCaps ? mergeCaps(typeCaps, artifact.capabilities) : artifact.capabilities
    return describeCapabilities(declared, { agent: artifact.agent, sample: !!artifact.features?.sample, dbTitle: (id) => titles.get(id) })
  }, [artifact, pages, typeCaps])
  return (
    <Popover anchor={anchor} onClose={onClose} label={t('artCaps')} className="art-caps" align="right">
      <div className="art-pop-head">
        <b>{t('artCaps')}</b>
        <span className="muted">{items.length ? t('artCapsHint') : t('artCapsEmpty')}</span>
      </div>
      {items.length > 0 && (
        <ul className="art-caps-list">
          {items.map((c) => (
            <li key={c.name} className="art-cap" data-cap={c.name}>
              <div className="art-cap-head">
                <span className="art-cap-title">{c.title ?? c.name}</span>
                <code className="art-cap-name">{c.name}</code>
              </div>
              <div className="art-cap-text">{c.text}</div>
              {c.lines.length > 0 && (
                <ul className="art-cap-lines">
                  {c.lines.map((l, i) => (
                    <li key={i}>
                      <span className={'art-cap-label' + (l.code ? ' is-code' : '') + (l.text ? '' : ' is-whole')} title={l.label}>
                        {l.label}
                      </span>
                      {l.text && <span className="muted">{l.text}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {c.note && <div className="art-cap-note">{c.note}</div>}
            </li>
          ))}
        </ul>
      )}
    </Popover>
  )
}

/** /p/{id}/full：只有 iframe 和宿主桥（新标签页里全屏看） */
export function ArtifactFull({ id, version, me, store }: { id: string; version: number | null; me: Me; store: PageStore }) {
  useLocale()
  const { artifact, missing, error, reload, gone } = useArtifact(id, store)
  const role = me.workspaces.find((w) => w.id === store.ws)?.role ?? null
  useEffect(() => {
    if (artifact) document.title = (artifact.title || t('untitled')) + ' · ' + t('appName')
  }, [artifact])
  const onPageError = useMemo(() => (e: PageError) => console.warn('[artifact]', e.message, e.stack ?? ''), [])
  if (missing) return <Missing />
  return (
    <div className="art-full">
      {artifact ? (
        <ArtifactFrame artifact={artifact} version={version} me={me} role={role} store={store} onPageError={onPageError} onGone={gone} />
      ) : error ? (
        <div className="art-frame-error" role="alert">
          <p>{t('artLoadFailed', { msg: error })}</p>
          <button className="btn btn-sm" onClick={() => reload()}>
            {t('retry')}
          </button>
        </div>
      ) : (
        <div className="art-frame-box" aria-busy="true">
          <div className="art-frame-loading" />
        </div>
      )}
    </div>
  )
}
