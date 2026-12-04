// 作品页面的 iframe 和宿主桥（docs/m1-contract.md §5）：拿票据 → 先建宿主（createArtifactHost）再设 src →
// 工作区 SSE 里这个作品的状态变化、评论变化推给页面 → 主题跟着应用 → 卸载、换版本时 dispose。
// 每张票据一个新的 iframe（key 换掉）：改已有 iframe 的 src 会在浏览器历史里多出一条，按“后退”会退到上一版。
import { createArtifactHost, createHttpAdapter, stateChangeFromEvent, type ArtifactHost } from '@open-agent-docs/artifact-runtime/host'
import { useEffect, useRef, useState } from 'react'
import { authHeaders, type Me } from '../api'
import { useResolvedTheme } from '../lib'
import type { PageStore } from '../store'
import { t } from '../strings'
import { EMBED_AUTH } from '../token'
import { getTicket, type Artifact, type Ticket } from './api'

export interface PageError {
  message: string
  stack?: string
  at: number
}

const COMMENT_EVENTS = ['comment.created', 'comment.updated', 'comment.deleted', 'thread.updated']
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pageOf = (d: any): string | undefined => d?.page_id ?? d?.thread?.page_id ?? d?.comment?.page_id

// 跨域嵌入（JWT）时 cookie 用不了：宿主桥的请求也带上 Authorization
const authedFetch: typeof fetch = (input, init = {}) => fetch(input, { ...init, headers: { ...(init.headers as Record<string, string>), ...authHeaders() } })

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
  className?: string
}

export function ArtifactFrame({ artifact, version, me, role = null, store, reloadKey = 0, onPageError, onTicket, className }: Props) {
  const ref = useRef<HTMLIFrameElement>(null)
  const host = useRef<ArtifactHost | null>(null)
  // n：第几次加载。同一张票据重新加载时也换一个新的 iframe
  const [ticket, setTicket] = useState<(Ticket & { n: number }) | null>(null)
  const loads = useRef(0)
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const theme = useResolvedTheme()
  // 建宿主时用最新的值，但它们变了不用重建宿主
  const latest = useRef({ theme, artifact, onPageError, onTicket })
  latest.current = { theme, artifact, onPageError, onTicket }
  const [retry, setRetry] = useState(0)

  // 1. 票据。看最新版时按“已知的最新版本号”找记着的票据；作品信息更新了（来了新版本）不自动换，
  //    等外面换 version 或 reloadKey（人点了“刷新”、恢复了旧版本）才重新加载
  useEffect(() => {
    let alive = true
    setTicket(null)
    setError(null)
    setLoaded(false)
    getTicket(artifact.id, version, { known: artifact.live_version }).then(
      (tk) => {
        if (!alive) return
        setTicket({ ...tk, n: ++loads.current })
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
    const adapter = createHttpAdapter({ artifactId: a.id, workspaceId: a.workspace_id || store.ws, ...(EMBED_AUTH ? { fetch: authedFetch } : {}) })
    const h = createArtifactHost({
      iframe,
      channel: ticket.channel,
      adapter,
      info: {
        artifact: { id: a.id, title: a.title, version: ticket.version, live: version === null || ticket.version === a.live_version },
        theme: latest.current.theme,
        capabilities: Object.keys(a.capabilities ?? {}),
        viewer: { id: me.user.id, name: me.user.name, kind: 'user', avatar: me.user.avatar ?? null, role },
      },
      onPageError: (e) => latest.current.onPageError?.({ ...e, at: Date.now() }),
    })
    host.current = h
    iframe.src = ticket.url
    return () => {
      h.dispose()
      if (host.current === h) host.current = null
    }
  }, [ticket]) // eslint-disable-line react-hooks/exhaustive-deps

  // 3. 主题
  useEffect(() => {
    host.current?.setTheme(theme)
  }, [theme])

  // 4. 工作区 SSE：状态变化、评论变化
  useEffect(() => {
    const offs = [
      store.on('artifact.state', (d) => {
        if (d?.page_id === artifact.id) host.current?.pushState(stateChangeFromEvent(d))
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
