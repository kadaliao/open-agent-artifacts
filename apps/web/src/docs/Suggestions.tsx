// 修订建议的交互（docs/m3-contract.md §8.4、§8.5）：
// - 页面顶上的“N 处建议”条（N 按组数算），带“全部接受 / 全部拒绝”；
// - 点到正文里的建议弹的小浮层：谁提的、什么时候、加了 / 删了什么，“接受 / 拒绝”（整组）；
// - 没有编辑权限的人只看到标记和说明，没有按钮。
// 接受、拒绝都只调接口，结果通过同步回到文档；收到 SSE page.suggestions、文档里的建议编号变了时重新拉列表。
import { suggestionInfo, type Editor, type OpenSuggestion, type SuggestionInfo } from '@open-agent-artifacts/editor'
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ApiError } from '../api'
import { ago, colorFor, initials } from '../lib'
import type { PageStore } from '../store'
import { t } from '../strings'
import { listSuggestions, resolveAll, resolveSuggestion, type SuggestAction, type SuggestionPerson, type SuggestionsEvent, type SuggestionSummary } from './api'
import './docs.css'

const sameIds = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')

/** 一页的建议列表：打开时拉，SSE page.suggestions、重连、文档里的建议编号变了时重新拉。
 *  enabled：确定是文档（或库的行）了才拉——直接打开地址时还不知道是不是作品，别对作品发这个请求 */
export function useSuggestions(pageId: string, store: PageStore, enabled = true) {
  const [list, setList] = useState<SuggestionSummary[]>([])
  const listRef = useRef(list)
  listRef.current = list
  const seq = useRef(0)
  const on = useRef(enabled)
  on.current = enabled
  const reload = useCallback(() => {
    if (!on.current) return
    const n = ++seq.current
    listSuggestions(pageId).then(
      (l) => n === seq.current && setList(l),
      () => {},
    )
  }, [pageId])
  useEffect(() => {
    setList([])
    if (!enabled) return
    reload()
    const offs = [store.on('page.suggestions', (d: SuggestionsEvent | null) => d?.page_id === pageId && reload()), store.on('resync', reload)]
    return () => offs.forEach((f) => f())
  }, [pageId, store, reload, enabled])
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])
  /** 编辑器告诉的：文档里现在有哪些建议编号。和列表对不上就去拉（agent 刚提的、别人刚处理的） */
  const onIdsChange = useCallback(
    (ids: string[]) => {
      clearTimeout(timer.current)
      if (sameIds(ids, listRef.current.map((s) => s.id))) return
      timer.current = window.setTimeout(reload, 250)
    },
    [reload],
  )
  return { list, reload, onIdsChange }
}

function Who({ p }: { p: SuggestionPerson | null | undefined }) {
  const agent = p?.kind === 'agent'
  return (
    <span className="sugg-who">
      <span className={'avatar avatar-sm' + (agent ? ' is-agent' : '')} style={{ background: colorFor(p?.id ?? '?') }} aria-hidden>
        {agent ? '✦' : initials(p?.name ?? '?')}
      </span>
      <b>{p?.name ?? t('untitled')}</b>
    </span>
  )
}

/** 正文上面的“N 处建议”条 */
export function SuggestionBar({ list, canWrite, busy, onAll }: { list: SuggestionSummary[]; canWrite: boolean; busy: boolean; onAll: (a: SuggestAction) => void }) {
  if (!list.length) return null
  const n = list.length
  const names = [...new Set(list.map((s) => s.author?.name).filter(Boolean))] as string[]
  return (
    <div className="sugg-bar" role="region" aria-label={n === 1 ? t('suggestionsOne') : t('suggestionsCount', { n })} data-testid="suggestion-bar">
      <span className="sugg-bar-mark" aria-hidden />
      <span className="sugg-bar-count">{n === 1 ? t('suggestionsOne') : t('suggestionsCount', { n })}</span>
      {names.length > 0 && <span className="sugg-bar-names">{names.slice(0, 3).join(t('listSep')) + (names.length > 3 ? '…' : '')}</span>}
      {canWrite ? (
        <span className="sugg-bar-actions">
          <button className="sugg-btn is-accept" disabled={busy} onClick={() => onAll('accept')} data-action="accept-all">
            {t('acceptAll')}
          </button>
          <button className="sugg-btn" disabled={busy} onClick={() => onAll('reject')} data-action="reject-all">
            {t('rejectAll')}
          </button>
        </span>
      ) : null}
    </div>
  )
}

/** 一组建议里不连着的几段：编辑器和服务器都用 “ … ” 连起来。分开显示，中间的 … 颜色淡、不跟着删除划线 */
const GAP = ' … '
function Segments({ text }: { text: string }) {
  return (
    <span className="sugg-pop-text">
      {text.split(GAP).map((s, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="sugg-pop-gap">{GAP}</span>}
          <span className="sugg-pop-seg">{s}</span>
        </Fragment>
      ))}
    </span>
  )
}

/** 点到建议弹的小浮层 */
export function SuggestionPopover({
  open,
  editor,
  summary,
  canWrite,
  onAction,
  onClose,
}: {
  open: OpenSuggestion
  editor: Editor | null
  summary: SuggestionSummary | null
  canWrite: boolean
  onAction: (id: string, a: SuggestAction) => Promise<void>
  onClose: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // 文档里的那一组（作者、时间以文档为准）；文档变了重算，没了就收起
  const [info, setInfo] = useState<SuggestionInfo | null>(() => (editor ? suggestionInfo(editor.state.doc, open.id) : null))
  useEffect(() => {
    setError(null)
    if (!editor) return
    const update = () => {
      const i = suggestionInfo(editor.state.doc, open.id)
      if (!i) onClose()
      else setInfo(i)
    }
    update()
    editor.on('update', update)
    return () => {
      editor.off('update', update)
    }
  }, [editor, open.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // 放在点到的那一行下面，不出屏幕
  const [pos, setPos] = useState<React.CSSProperties>({ top: open.rect.bottom + 6, left: open.rect.left })
  useLayoutEffect(() => {
    const w = box.current?.offsetWidth ?? 300
    const h = box.current?.offsetHeight ?? 120
    const vw = window.innerWidth
    const vh = window.innerHeight
    const below = open.rect.bottom + 6
    const top = below + h > vh - 8 && open.rect.top - h - 6 > 8 ? open.rect.top - h - 6 : below
    setPos({ top, left: Math.max(8, Math.min(open.rect.left, vw - w - 8)) })
  }, [open.rect])

  // 点外面、按 Esc、滚动：收起
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const el = e.target as Element | null
      if (box.current?.contains(el)) return
      // 点到另一处建议：由编辑器换成那一处
      if (el?.closest?.('[data-suggestion]')) return
      onClose()
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    const scroll = (e: Event) => !box.current?.contains(e.target as Node) && onClose()
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    window.addEventListener('scroll', scroll, true)
    return () => {
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', key)
      window.removeEventListener('scroll', scroll, true)
    }
  }, [onClose])

  const author = info?.author ?? summary?.author ?? null
  const at = info?.created_at ?? summary?.created_at ?? null
  const inserted = info?.inserted ?? summary?.inserted ?? ''
  const deleted = info?.deleted ?? summary?.deleted ?? ''
  const act = async (a: SuggestAction) => {
    setBusy(true)
    setError(null)
    try {
      await onAction(open.id, a)
      onClose()
    } catch (e) {
      setError(e instanceof ApiError && e.status === 404 ? t('suggestionGone') : t('suggestionFailed', { msg: e instanceof Error ? e.message : String(e) }))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div ref={box} className="sugg-pop" role="dialog" aria-label={t('suggestionOf', { name: author?.name ?? '' })} style={pos} data-suggestion-id={open.id}>
      <div className="sugg-pop-head">
        <Who p={author} />
        {at ? <span className="sugg-pop-time">{ago(at)}</span> : null}
      </div>
      {inserted && (
        <div className="sugg-pop-line is-ins">
          <span className="sugg-pop-tag">{t('suggestionInserted')}</span>
          <Segments text={inserted} />
        </div>
      )}
      {deleted && (
        <div className="sugg-pop-line is-del">
          <span className="sugg-pop-tag">{t('suggestionDeleted')}</span>
          <Segments text={deleted} />
        </div>
      )}
      {error && <div className="sugg-pop-error">{error}</div>}
      {canWrite ? (
        <div className="sugg-pop-actions">
          <button className="sugg-btn is-accept" disabled={busy} onClick={() => act('accept')} data-action="accept">
            {t('acceptSuggestion')}
          </button>
          <button className="sugg-btn" disabled={busy} onClick={() => act('reject')} data-action="reject">
            {t('rejectSuggestion')}
          </button>
        </div>
      ) : (
        <div className="sugg-pop-ro">{t('suggestionReadOnly')}</div>
      )}
    </div>
  )
}

/** 接受 / 拒绝一组：调接口，成功后刷新列表（文档的变化通过同步回来） */
export async function actOnSuggestion(pageId: string, id: string, a: SuggestAction, reload: () => void) {
  try {
    await resolveSuggestion(pageId, id, a)
  } finally {
    reload()
  }
}

export async function actOnAll(pageId: string, a: SuggestAction, reload: () => void) {
  try {
    return await resolveAll(pageId, a)
  } finally {
    reload()
  }
}
