// 分享对话框上半部分：谁能访问（docs/m5-contract.md §1.6）。
//   - 一般访问：工作区成员按角色 / 成员只能看 / 仅指定的人；
//   - 授权单子：搜成员、Agent、组来加，角色下拉选可查看 / 可编辑 / 完全控制，也能移除；
//   - 继承的显示“继承自 ‹上级›”和“单独设置”，单独设置了有“恢复继承”；
//   - 不能管理的人只读地看到这些。
// 改动马上发给服务器（PUT /pages/{id}/access），界面先改着；失败就退回服务器的样子并说原因（把自己锁在外面是 would_lock_out）。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError, type Agent, type Me, type Member } from '../api'
import { useLocale } from '../i18n'
import { loadAgents } from '../people'
import type { PageStore } from '../store'
import { t } from '../strings'
import { generalHint, generalLabel, roleLabel } from './labels'
import { getAccess, isAdminRole, listGroups, putAccess, type Group } from './api'
import { GENERALS, GRANT_ROLES, grantKind, grantsInput, sameGrant, type AccessInfo, type GeneralAccess, type Grant, type GrantRole } from './model'
import { Picker, PrincipalAvatar, type PickOption } from './Picker'
import './access.css'

const REMOVE = '__remove'
/** 用户组的人数（英文 1 个是单数） */
const groupCount = (n: number) => t(n === 1 ? 'accessGroupCountOne' : 'accessGroupCount', { n })

export function AccessPanel({ pageId, store, me, onInfo }: { pageId: string; store: PageStore; me: Me; onInfo?: (info: AccessInfo | null) => void }) {
  useLocale()
  const [info, setInfo] = useState<AccessInfo | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [members, setMembers] = useState<Member[]>([])
  const [agents, setAgents] = useState<Agent[]>([])
  const [groups, setGroups] = useState<Group[]>([])
  // 新加的人给什么角色
  const [addRole, setAddRole] = useState<GrantRole>('editor')
  // 第几次保存：只认最后一次的回应（连着改两下时，先发的那次回来晚了不能盖掉后面的）
  const seq = useRef(0)
  // 保存按顺序发：前一次回来了才发下一次。并发的两个 PUT 服务器可能倒着处理，最后存下的就不是用户最后选的
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const generalRef = useRef<HTMLSelectElement>(null)
  const customizeRef = useRef<HTMLButtonElement>(null)

  const load = useCallback(
    () =>
      getAccess(pageId).then(
        (a) => {
          setInfo(a)
          onInfo?.(a)
          return a
        },
        (e) => {
          // 老服务器（还没有这个接口）：不显示这一块，公开链接照旧
          if (e instanceof ApiError && (e.status === 404 || e.status === 405)) {
            setInfo(null)
            onInfo?.(null)
          } else {
            setInfo(null)
            setError(t('accessLoadFailed', { msg: e instanceof Error ? e.message : String(e) }))
          }
          return null
        },
      ),
    [pageId], // eslint-disable-line react-hooks/exhaustive-deps
  )
  useEffect(() => {
    load()
    // 搜索要用的：成员、Agent、组（拿不到就算了，只是不能搜）
    api.members(store.ws).then(setMembers, () => {})
    loadAgents(store.ws).then(setAgents, () => {})
    listGroups(store.ws).then(setGroups, () => {})
  }, [load, store.ws])

  /** 改设置：界面先改，发给服务器；失败就退回。保存时控件不禁用（禁用会丢键盘焦点），只认最后一次的回应 */
  const save = async (next: AccessInfo) => {
    if (!info) return false
    const prev = info
    const n = ++seq.current
    setInfo(next)
    setBusy(true)
    setError(null)
    try {
      const body: Parameters<typeof putAccess>[1] = next.inherit ? { inherit: true } : { inherit: false, general: next.general, grants: grantsInput(next.grants) }
      const send = () => putAccess(pageId, body)
      const req = queue.current.then(send, send)
      queue.current = req.catch(() => {})
      const r = await req
      if (n !== seq.current) return true
      setInfo(r)
      onInfo?.(r)
      // 侧栏的小锁跟着变（服务器的 page.updated 也会来）
      const p = store.pages.get(pageId)
      if (p) store.upsert({ ...p, access: r.general } as typeof p)
      return true
    } catch (e) {
      if (n !== seq.current) return false
      setInfo(prev)
      setError(e instanceof ApiError && e.code === 'would_lock_out' ? t('accessLockOut') : e instanceof Error ? e.message : String(e))
      // 退回服务器那边现在的样子
      load()
      return false
    } finally {
      if (n === seq.current) setBusy(false)
    }
  }

  const agentById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents])
  const memberById = useMemo(() => new Map(members.map((m) => [m.user.id, m])), [members])

  if (info === null && !error) return null
  if (info === undefined)
    return (
      <section className="acc" aria-busy="true">
        <div className="acc-head">
          <b>{t('accessTitle')}</b>
        </div>
        <div className="sk acc-sk" />
        <div className="sk acc-sk" style={{ width: '70%' }} />
      </section>
    )
  if (!info)
    return (
      <section className="acc">
        <div className="form-error" role="alert">
          {error}
        </div>
      </section>
    )

  const editable = info.can_manage && !info.inherit
  const own = (grants: Grant[]): AccessInfo => ({ ...info, inherit: false, root: pageId, grants })
  const rootTitle = info.root ? store.pages.get(info.root)?.title : undefined
  const inheritedText = !info.root ? t('accessInheritedDefault') : rootTitle !== undefined ? t('accessInheritedFrom', { title: rootTitle || t('untitled') }) : t('accessInheritedParent')

  const options: PickOption[] = [
    ...groups.map((g) => ({ type: 'group' as const, id: g.id, name: g.name, sub: t('accessKindGroup') + ' · ' + groupCount(g.count) })),
    ...members.map((m) => ({ type: 'user' as const, id: m.user.id, name: m.user.name, sub: m.user.email ?? '' })),
    ...agents.filter((a) => !a.revoked_at).map((a) => ({ type: 'agent' as const, id: a.id, name: a.name, sub: t('accessKindAgent') + (a.about ? ' · ' + a.about : '') })),
  ].filter((o) => !info.grants.some((g) => sameGrant(g, { type: o.type, id: o.id })))

  return (
    <section className="acc" aria-labelledby="acc-title">
      <div className="acc-head">
        <b id="acc-title">{t('accessTitle')}</b>
        {busy && (
          <span className="acc-saving" role="status">
            {t('accessSaving')}
          </span>
        )}
      </div>

      {info.inherit && (
        <div className="acc-inherit" data-testid="access-inherited">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
            <path d="M4 2.5v6a2.5 2.5 0 0 0 2.5 2.5h6.5M10.5 8.5 13 11l-2.5 2.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="acc-inherit-text">{inheritedText}</span>
          {info.can_manage && (
            <button
              ref={customizeRef}
              className="btn btn-sm"
              disabled={busy}
              onClick={async () => {
                // 不是管理员时，和服务器一样先把自己加进单子（full）：紧接着的下一次保存（比如马上改成“仅指定的人”）
                // 带着自己，不会因为单子是空的被当成把自己锁在外面（管理员不受这条限制）。
                // 改成单独设置以后，焦点放到“一般访问”上（按钮自己没了）
                const admin = isAdminRole(me.workspaces.find((w) => w.id === store.ws)?.role)
                const mine = admin || info.grants.some((g) => grantKind(g) !== 'group' && g.id === me.user.id)
                const grants: Grant[] = mine ? info.grants : [...info.grants, { type: 'user', kind: me.user.kind === 'agent' ? 'agent' : 'user', id: me.user.id, name: me.user.name, role: 'full' }]
                if (await save(own(grants))) requestAnimationFrame(() => generalRef.current?.focus())
              }}
            >
              {t('accessCustomize')}
            </button>
          )}
        </div>
      )}

      {editable && (
        <Picker
          options={options}
          placeholder={t('accessAddPlaceholder')}
          empty={t('accessNoMatch')}
          onPick={(o) => save(own([...info.grants, { type: o.type === 'group' ? 'group' : 'user', kind: o.type === 'group' ? undefined : o.type, id: o.id, name: o.name, role: addRole }]))}
        >
          <select className="acc-select acc-add-role" aria-label={t('accessAddRole')} value={addRole} onChange={(e) => setAddRole(e.target.value as GrantRole)}>
            {GRANT_ROLES.map((r) => (
              <option key={r} value={r}>
                {roleLabel(r)}
              </option>
            ))}
          </select>
        </Picker>
      )}

      <div className="acc-list" role="list">
        <div className="acc-row acc-general" role="listitem">
          <GeneralIcon g={info.general} />
          <div className="acc-main">
            {editable ? (
              <select ref={generalRef} className="acc-select acc-general-select" aria-label={t('accessGeneral')} value={info.general} onChange={(e) => save({ ...own(info.grants), general: e.target.value as GeneralAccess })}>
                {GENERALS.map((g) => (
                  <option key={g} value={g}>
                    {generalLabel(g)}
                  </option>
                ))}
              </select>
            ) : (
              <span className="acc-name">{generalLabel(info.general)}</span>
            )}
            <span className="acc-sub">{generalHint(info.general)}</span>
          </div>
        </div>
        {info.grants.map((g) => {
          const kind = grantKind(g)
          const agent = kind === 'agent' ? agentById.get(g.id) : undefined
          const member = kind === 'user' ? memberById.get(g.id) : undefined
          const group = kind === 'group' ? groups.find((x) => x.id === g.id) : undefined
          const name = g.name || agent?.name || member?.user.name || group?.name || g.id
          const isMe = kind === 'user' && g.id === me.user.id
          const sub =
            kind === 'group'
              ? t('accessKindGroup') + ' · ' + groupCount(g.members ?? group?.count ?? 0)
              : kind === 'agent'
                ? agent?.scope === 'read' && g.role !== 'viewer'
                  ? t('accessReadAgent')
                  : t('accessKindAgent')
                : (member?.user.email ?? '')
          return (
            <div key={kind + ':' + g.id} className="acc-row" role="listitem" data-grant={g.id} data-kind={kind}>
              <PrincipalAvatar kind={kind} id={g.id} name={name} avatar={member?.user.avatar} />
              <div className="acc-main">
                <span className="acc-name">
                  {name}
                  {isMe && <span className="acc-you"> · {t('you')}</span>}
                </span>
                {sub && <span className={'acc-sub' + (agent?.scope === 'read' && g.role !== 'viewer' ? ' is-warn' : '')}>{sub}</span>}
              </div>
              {editable ? (
                <select
                  className="acc-select acc-role"
                  aria-label={t('accessRoleOf', { name })}
                  value={g.role}
                  onChange={(e) => {
                    const v = e.target.value
                    const rest = info.grants.filter((x) => !sameGrant(x, g))
                    save(own(v === REMOVE ? rest : info.grants.map((x) => (sameGrant(x, g) ? { ...x, role: v as GrantRole } : x))))
                  }}
                >
                  {GRANT_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {roleLabel(r)}
                    </option>
                  ))}
                  <option value={REMOVE}>{t('accessRemove')}</option>
                </select>
              ) : (
                <span className="acc-role-text">{roleLabel(g.role)}</span>
              )}
            </div>
          )
        })}
        {info.grants.length === 0 && info.general === 'none' && <div className="acc-empty">{t('accessNoGrants')}</div>}
      </div>

      {!info.inherit && info.can_manage && (
        <div className="acc-foot">
          <span className="muted">{t('accessOwnSettings')}</span>
          <button
            className="link-btn"
            disabled={busy}
            onClick={async () => {
              // 恢复以后焦点放到“单独设置”上（这个按钮自己没了）
              if (window.confirm(t('accessRestoreConfirm')) && (await save({ ...info, inherit: true }))) requestAnimationFrame(() => customizeRef.current?.focus())
            }}
          >
            {t('accessRestore')}
          </button>
        </div>
      )}
      {!info.can_manage && <p className="acc-note">{t('accessReadOnly')}</p>}
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
    </section>
  )
}

function GeneralIcon({ g }: { g: GeneralAccess }) {
  return (
    <span className={'acc-avatar is-general is-' + g} aria-hidden>
      {g === 'none' ? (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
          <path d="M5 7V5.2a3 3 0 0 1 6 0V7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <rect x="3.25" y="7" width="9.5" height="6.75" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      ) : g === 'view' ? (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
          <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      ) : (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
          <rect x="2.5" y="2.25" width="7" height="11.5" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
          <path d="M9.5 6.25h3a1 1 0 0 1 1 1v6.5h-4M4.75 5h2.5M4.75 7.5h2.5M4.75 10h2.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      )}
    </span>
  )
}
