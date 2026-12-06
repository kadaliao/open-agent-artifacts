// 设置 · 审计日志（docs/m5-contract.md §4，只有管理员看得到）：表格（时间、谁、动作、对象、IP），按动作、人筛选，
// 点表格里的对象只看它；往下翻自动加载更早的；导出 CSV（同样的筛选，服务器流式输出）。动作名翻成人话（audit-util.ts）。
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { downloadAuditCsv, listAudit, type AuditEntry, type AuditFilter } from '../access/api'
import { PrincipalAvatar } from '../access/Picker'
import { toMs } from '../artifact/util'
import { api, type Agent, type Member } from '../api'
import { useLocale } from '../i18n'
import { loadAgents } from '../people'
import type { PageStore } from '../store'
import { t } from '../strings'
import { actionLabel, AUDIT_ACTIONS, auditSummary, auditTime } from './audit-util'
import { errText } from './flash'

export default function AuditLog({ store }: { store: PageStore }) {
  const locale = useLocale()
  const [filter, setFilter] = useState<AuditFilter & { targetName?: string }>({})
  const [items, setItems] = useState<AuditEntry[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [agents, setAgents] = useState<Agent[]>([])
  const gen = useRef(0)

  useEffect(() => {
    api.members(store.ws).then(setMembers, () => {})
    loadAgents(store.ws).then(setAgents, () => {})
  }, [store.ws])

  const q: AuditFilter = { action: filter.action, actor: filter.actor, target: filter.target }
  const key = JSON.stringify(q)
  // 换了筛选：从头读
  useEffect(() => {
    const g = ++gen.current
    setLoading(true)
    setError(null)
    setOpen(null)
    listAudit(store.ws, q).then(
      (r) => {
        if (g !== gen.current) return
        setItems(r.items)
        setNext(r.next)
        setLoading(false)
      },
      (e) => {
        if (g !== gen.current) return
        setItems([])
        setNext(null)
        setError(errText(e))
        setLoading(false)
      },
    )
  }, [store.ws, key]) // eslint-disable-line react-hooks/exhaustive-deps

  const more = useCallback(() => {
    if (loading || !next) return
    const g = gen.current
    setLoading(true)
    listAudit(store.ws, q, next).then(
      (r) => {
        if (g !== gen.current) return
        setItems((xs) => [...xs, ...r.items.filter((x) => !xs.some((y) => y.id === x.id))])
        setNext(r.next)
        setLoading(false)
      },
      (e) => {
        if (g !== gen.current) return
        setError(errText(e))
        setLoading(false)
      },
    )
  }, [loading, next, store.ws, key]) // eslint-disable-line react-hooks/exhaustive-deps

  // 翻到底自动加载更早的
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el || !next || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && more(), { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [next, more])

  const [exporting, setExporting] = useState(false)
  const exportCsv = async () => {
    setExporting(true)
    try {
      await downloadAuditCsv(store.ws, q)
    } catch (e) {
      setError(errText(e))
    } finally {
      setExporting(false)
    }
  }

  const filtered = !!(filter.action || filter.actor || filter.target)
  const people = [
    ...members.map((m) => ({ id: m.user.id, name: m.user.name, agent: false })),
    ...agents.map((a) => ({ id: a.id, name: a.name, agent: true })),
  ]

  return (
    <div className="set-sections audit">
      <p className="muted set-intro">{t('auditHint')}</p>
      <div className="audit-bar">
        <select className="set-select audit-filter" aria-label={t('auditFilterAction')} value={filter.action ?? ''} onChange={(e) => setFilter({ ...filter, action: e.target.value || undefined })}>
          <option value="">{t('auditAllActions')}</option>
          {AUDIT_ACTIONS.map((c) => (
            <optgroup key={c.cat} label={t(c.cat)}>
              {c.actions.map(([a, k]) => (
                <option key={a} value={a}>
                  {t(k)}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <select className="set-select audit-filter" aria-label={t('auditFilterActor')} value={filter.actor ?? ''} onChange={(e) => setFilter({ ...filter, actor: e.target.value || undefined })}>
          <option value="">{t('auditAllActors')}</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.agent ? '✦ ' : ''}
              {p.name}
            </option>
          ))}
        </select>
        {filter.target && (
          <span className="audit-chip" data-testid="audit-target-chip">
            <span className="audit-chip-text">{t('auditTargetChip', { name: filter.targetName || filter.target })}</span>
            <button className="audit-chip-x" aria-label={t('auditClearFilter')} title={t('auditClearFilter')} onClick={() => setFilter({ ...filter, target: undefined, targetName: undefined })}>
              ×
            </button>
          </span>
        )}
        <span className="audit-gap" />
        <button className="btn btn-sm" onClick={exportCsv} disabled={exporting} data-action="audit-export">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
            <path d="M8 2.5v7.75M5 7.5l3 3 3-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M2.75 10.5v2c0 .55.45 1 1 1h8.5c.55 0 1-.45 1-1v-2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
          {t('auditExport')}
        </button>
      </div>

      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}

      <div className="audit-wrap">
        <table className="audit-table">
          <thead>
            <tr>
              <th className="audit-c-time">{t('auditColTime')}</th>
              <th className="audit-c-actor">{t('auditColActor')}</th>
              <th className="audit-c-action">{t('auditColAction')}</th>
              <th className="audit-c-target">{t('auditColTarget')}</th>
              <th className="audit-c-ip">{t('auditColIp')}</th>
              <th className="audit-c-more" aria-label={t('auditDetails')} />
            </tr>
          </thead>
          <tbody>
            {items.map((e) => {
              const id = String(e.id)
              const summary = auditSummary(e)
              const hasMore = Object.keys(e.detail).length > 0 || !!e.user_agent
              const ms = toMs(e.at)
              const isOpen = open === id
              return (
                <Fragment key={id}>
                  <tr className={'audit-row' + (isOpen ? ' is-open' : '')} data-action={e.action} data-id={id}>
                    <td className="audit-c-time" title={new Date(ms).toISOString()}>
                      {auditTime(ms, locale)}
                    </td>
                    <td className="audit-c-actor">
                      {e.actor_id || e.actor_name ? (
                        <span className="audit-actor">
                          <PrincipalAvatar kind={e.actor_kind === 'agent' ? 'agent' : 'user'} id={e.actor_id ?? e.actor_name} name={e.actor_name || '?'} small />
                          <span className="audit-actor-name">{e.actor_name || e.actor_id}</span>
                        </span>
                      ) : (
                        <span className="muted">{t('auditSystem')}</span>
                      )}
                    </td>
                    <td className="audit-c-action">
                      <span className="audit-action">{actionLabel(e.action)}</span>
                      {summary && <span className="audit-summary">{summary}</span>}
                    </td>
                    <td className="audit-c-target">
                      {e.target_id || e.target_name ? (
                        <button
                          className="audit-target"
                          title={t('auditFilterByTarget')}
                          onClick={() => setFilter({ ...filter, target: e.target_id ?? e.target_name ?? undefined, targetName: e.target_name ?? undefined })}
                        >
                          {e.target_name || e.target_id}
                        </button>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="audit-c-ip">{e.ip ?? ''}</td>
                    <td className="audit-c-more">
                      {hasMore && (
                        <button className={'icon-btn audit-more-btn' + (isOpen ? ' is-open' : '')} aria-expanded={isOpen} aria-label={t('auditDetails')} title={t('auditDetails')} onClick={() => setOpen(isOpen ? null : id)}>
                          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
                            <path d="M2.5 3.75 5 6.25l2.5-2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </button>
                      )}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="audit-detail-row">
                      <td colSpan={6}>
                        <pre className="audit-detail">{JSON.stringify({ action: e.action, target_type: e.target_type, target_id: e.target_id, ...e.detail, ...(e.user_agent ? { user_agent: e.user_agent } : {}) }, null, 2)}</pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
        {!loading && items.length === 0 && !error && <div className="audit-empty">{filtered ? t('auditEmptyFiltered') : t('auditEmpty')}</div>}
        {loading && (
          <div className="audit-loading" aria-busy="true">
            <div className="sk" />
            <div className="sk" style={{ width: '80%' }} />
          </div>
        )}
      </div>
      <div ref={sentinel} className="audit-foot">
        {next ? (
          <button className="btn btn-sm" onClick={more} disabled={loading}>
            {t('auditLoadMore')}
          </button>
        ) : (
          items.length > 0 && !loading && <span className="muted">{t('auditEnd')}</span>
        )}
      </div>
    </div>
  )
}
