// 作品页面的 iframe 和宿主桥（docs/m1-contract.md §5、docs/m2-contract.md §6）：拿票据 → 先建宿主（createArtifactHost）再设 src →
// 工作区 SSE 里这个作品的状态、记录（db）、评论的变化和工作区数据库的变化推给页面 → 主题跟着应用 → 卸载、换版本时 dispose。
// 每张票据一个新的 iframe（key 换掉）：改已有 iframe 的 src 会在浏览器历史里多出一条，按“后退”会退到上一版。
// 作品声明了 room 时，顶栏的“正在看的人”和页面共用宿主的房间连接（onPeers）；每个宿主一条，换票据时跟着换。
// 类型作品（docs/m3-contract.md §2、§3）：和票据一起拉类型详情，主内容文件给宿主（content.read() 默认读它），类型的能力和作品的合起来；
// SSE 的 artifact.version 转给宿主（content.onVersion）。
import {
  capabilityInfo,
  createArtifactHost,
  createHttpAdapter,
  dbChangeFromEvent,
  stateChangeFromEvent,
  versionChangeFromEvent,
  type ArtifactHost,
  type Peer,
  type Person,
} from '@open-agent-docs/artifact-runtime/host'
import { useEffect, useRef, useState } from 'react'
import { authHeaders, type Me } from '../api'
import { EMBED, post } from '../embed'
import { useLocale } from '../i18n'
import { useResolvedTheme } from '../lib'
import type { PageStore } from '../store'
import { t } from '../strings'
import { EMBED_AUTH, getToken, watch401 } from '../token'
import { mergeCaps, typeHostInfo } from '../types/api'
import { getTicket, type Artifact, type ArtifactPerson, type Ticket } from './api'

export interface PageError {
  message: string
  stack?: string
  at: number
}

const COMMENT_EVENTS = ['comment.created', 'comment.updated', 'comment.deleted', 'thread.updated']
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pageOf = (d: any): string | undefined => d?.page_id ?? d?.thread?.page_id ?? d?.comment?.page_id

// 跨域嵌入（JWT）时 cookie 用不了：宿主桥的请求也带上 Authorization，房间的 WebSocket 带 ?token=（每次连都取最新的）；
// 回 401 时和别的请求一样向宿主要新的 token（oad:auth-required）
const authedFetch: typeof fetch = watch401((input, init = {}) => fetch(input, { ...init, headers: { ...(init.headers as Record<string, string>), ...authHeaders() } }))
const embedOpts = () => (EMBED_AUTH ? { fetch: authedFetch, token: getToken } : {})

/**
 * room 的 WebSocket 被服务器用 4404 关了（docs/m5-contract.md §1.2：不存在或没有权限）：告诉外面。宿主桥自己的房间连接
 * 不认关闭码、会一直退避重连（packages/artifact-runtime 的 openRoom），外面换成“没有权限”的界面、宿主 dispose 后才停。
 */
function goneAwareWS(onGone: () => void): typeof WebSocket | undefined {
  const WS = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket
  if (!WS) return undefined
  return class extends WS {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols)
      this.addEventListener('close', (e) => e.code === 4404 && onGone())
    }
  }
}

/** ArtifactView.agent → 宿主的 Person */
const hostPerson = (p: ArtifactPerson | null | undefined): Person | null =>
  p ? { id: p.id, name: p.name, kind: p.kind === 'agent' ? 'agent' : 'user', avatar: p.avatar ?? null, role: null } : null

export const SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox'

interface Props {
  artifact: Artifact
  /** 看哪一版：null = 最新版 */
  version: number | null
  me: Me
  /** 看的人在工作区里的角色（给页面的 user.me） */
  role?: string | null
  store: PageStore
  /** 变了就重新加载（票据离过期还远就接着用） */
  reloadKey?: number
  onPageError?: (e: PageError) => void
  /** 拿到票据了（票据上的版本号可能比手里的作品信息新） */
  onTicket?: (t: Ticket) => void
  /**
   * 房间里的人（作品声明了 room 时；给了这个才开房间连接）。null：换了宿主（换版本、重新加载、卸载），
   * 新的房间连接还没给名单——外面先留着上一次的，别闪。
   */
  onPeers?: (peers: Peer[] | null) => void
  /** room 的连接被服务器用 4404 关了：这个作品看不到了 */
  onGone?: () => void
  className?: string
}

export function ArtifactFrame({ artifact, version, me, role = null, store, reloadKey = 0, onPageError, onTicket, onPeers, onGone, className }: Props) {
  const ref = useRef<HTMLIFrameElement>(null)
  const host = useRef<ArtifactHost | null>(null)
  // n：第几次加载。同一张票据重新加载时也换一个新的 iframe
  // ti：类型作品的主内容文件和类型的能力（不是类型作品、拉不到时 null）
  const [ticket, setTicket] = useState<(Ticket & { n: number; ti: Awaited<ReturnType<typeof typeHostInfo>> }) | null>(null)
  const loads = useRef(0)
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const theme = useResolvedTheme()
  const lang = useLocale()
  // 建宿主时用最新的值，但它们变了不用重建宿主
  const latest = useRef({ theme, lang, artifact, onPageError, onTicket, onPeers, onGone })
  latest.current = { theme, lang, artifact, onPageError, onTicket, onPeers, onGone }
  const [retry, setRetry] = useState(0)

  // 1. 票据。看最新版时按“已知的最新版本号”找记着的票据；作品信息更新了（来了新版本）不自动换，
  //    等外面换 version 或 reloadKey（人点了“刷新”、恢复了旧版本）才重新加载
  useEffect(() => {
    let alive = true
    setTicket(null)
    setError(null)
    setLoaded(false)
    Promise.all([getTicket(artifact.id, version, { known: artifact.live_version }), typeHostInfo(store.ws, artifact)]).then(
      ([tk, ti]) => {
        if (!alive) return
        setTicket({ ...tk, n: ++loads.current, ti })
        latest.current.onTicket?.(tk)
      },
      (e) => alive && setError(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      alive = false
    }
  }, [artifact.id, version, reloadKey, retry]) // eslint-disable-line react-hooks/exhaustive-deps

  // 2. 先建宿主（开始听 hello），再设 src；换票据、卸载时 dispose
  useEffect(() => {
    const iframe = ref.current
    if (!ticket || !iframe) return
    const a = latest.current.artifact
    const WebSocket = goneAwareWS(() => latest.current.onGone?.())
    const adapter = createHttpAdapter({ artifactId: a.id, workspaceId: a.workspace_id || store.ws, ...embedOpts(), ...(WebSocket ? { WebSocket } : {}) })
    const caps = capabilityInfo(ticket.ti ? mergeCaps(ticket.ti.capabilities, a.capabilities) : a.capabilities)
    const h = createArtifactHost({
      iframe,
      channel: ticket.channel,
      adapter,
      info: {
        artifact: { id: a.id, title: a.title, version: ticket.version, live: version === null || ticket.version === a.live_version },
        theme: latest.current.theme,
        lang: latest.current.lang,
        viewer: { id: me.user.id, name: me.user.name, kind: 'user', avatar: me.user.avatar ?? null, role },
        // 声明的能力和 db 集合的规则、databases 的库；agent 的目标、服务器有没有模型（M1 的服务器没有这两个字段：拿不到 agent、sample）
        ...caps,
        agent: hostPerson(a.agent),
        features: a.features,
        content: ticket.ti ? { index: ticket.ti.index } : null,
      },
      onPageError: (e) => latest.current.onPageError?.({ ...e, at: Date.now() }),
    })
    host.current = h
    iframe.src = ticket.url
    // 顶栏的“正在看的人”：和页面共用这个宿主的房间连接
    const peers = caps.capabilities.includes('room') && latest.current.onPeers ? (p: Peer[]) => latest.current.onPeers?.(p) : null
    const offPeers = peers ? h.onPeers(peers) : null
    return () => {
      offPeers?.()
      h.dispose()
      if (host.current === h) host.current = null
      if (peers) latest.current.onPeers?.(null)
    }
  }, [ticket]) // eslint-disable-line react-hooks/exhaustive-deps

  // 嵌入模式（?embed=1）：作品页面加载完了告诉宿主（和文档、数据库一样发 oad:ready）
  useEffect(() => {
    if (loaded && EMBED) post({ type: 'oad:ready', pageId: artifact.id })
  }, [loaded, artifact.id])

  // 3. 主题、界面语言
  useEffect(() => {
    host.current?.setTheme(theme)
  }, [theme])
  useEffect(() => {
    host.current?.setLang(lang)
  }, [lang])

  // 4. 工作区 SSE：状态、记录（db 的行）、评论的变化；工作区数据库的变化（宿主只推给订阅了那个库的页面）
  useEffect(() => {
    const offs = [
      store.on('artifact.state', (d) => {
        if (d?.page_id === artifact.id) host.current?.pushState(stateChangeFromEvent(d))
      }),
      store.on('artifact.version', (d) => {
        if (d?.page_id === artifact.id) host.current?.pushVersion(versionChangeFromEvent(d))
      }),
      store.on('artifact.db', (d) => {
        if (d?.page_id === artifact.id) host.current?.pushDb(dbChangeFromEvent(d))
      }),
      store.on('db.changed', (d) => {
        if (typeof d?.db_id === 'string') host.current?.pushDatabase(d.db_id, d.seq)
      }),
      ...COMMENT_EVENTS.map((e) =>
        store.on(e, (d) => {
          const p = pageOf(d)
          if (!p || p === artifact.id) host.current?.pushComments()
        }),
      ),
      store.on('resync', () => host.current?.pushComments()),
    ]
    return () => offs.forEach((f) => f())
  }, [store, artifact.id])

  if (error)
    return (
      <div className={'art-frame-error ' + (className ?? '')} role="alert">
        <p>{t('artLoadFailed', { msg: error })}</p>
        <button className="btn btn-sm" onClick={() => setRetry((x) => x + 1)}>
          {t('retry')}
        </button>
      </div>
    )
  return (
    <div className={'art-frame-box ' + (className ?? '')} aria-busy={!loaded}>
      {ticket && (
        <iframe
          key={ticket.n}
          ref={ref}
          className={'art-frame' + (loaded ? ' is-loaded' : '')}
          title={t('artFrameTitle', { title: artifact.title || t('untitled') })}
          sandbox={SANDBOX}
          allow="fullscreen; clipboard-write"
          referrerPolicy="no-referrer"
          data-version={ticket.version}
          onLoad={() => setLoaded(true)}
        />
      )}
      {!loaded && <div className="art-frame-loading" aria-hidden />}
    </div>
  )
}
