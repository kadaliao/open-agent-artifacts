// 设置 · 用户组（docs/m5-contract.md §2，只有管理员看得到）：
//   /settings/groups        列表（名字、说明、成员数、来自 SSO 的标记）和新建；
//   /settings/groups/{id}   改名、说明、对应的 SSO 组名，加减成员（人和 Agent），删除。
import { useEffect, useMemo, useState } from 'react'
import { addGroupMember, createGroup, deleteGroup, getGroup, listGroups, patchGroup, removeGroupMember, type Group, type GroupMember } from '../access/api'
import { GroupGlyph, Picker, PrincipalAvatar, type PickOption } from '../access/Picker'
import { api, ApiError, type Agent, type Me, type Member } from '../api'
import { navigate, usePath } from '../lib'
import { loadAgents } from '../people'
import type { PageStore } from '../store'
import { t } from '../strings'
import { errText, Flash, useFlash } from './flash'

const nameErr = (e: unknown) => (e instanceof ApiError && (e.status === 409 || e.code === 'name_taken' || e.code === 'conflict') ? t('groupNameTaken') : errText(e))

export default function GroupsSettings({ store, me }: { store: PageStore; me: Me }) {
  const path = usePath()
  const id = /^\/settings\/groups\/([^/?#]+)/.exec(path)?.[1]
  return id ? <GroupDetail key={id} id={decodeURIComponent(id)} store={store} me={me} /> : <GroupList store={store} />
}

function GroupList({ store }: { store: PageStore }) {
  const [groups, setGroups] = useState<Group[] | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, flash] = useFlash()
  useEffect(() => {
    listGroups(store.ws).then(setGroups, (e) => {
      setGroups([])
      flash(false, errText(e))
    })
  }, [store.ws]) // eslint-disable-line react-hooks/exhaustive-deps

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    const n = name.trim()
    if (!n || busy) return
    setBusy(true)
    try {
      const g = await createGroup(store.ws, { name: n })
      setName('')
      navigate('/settings/groups/' + encodeURIComponent(g.id))
    } catch (err) {
      flash(false, nameErr(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="set-sections">
      <p className="muted set-intro">{t('groupsHint')}</p>
      <section className="set-card">
        <form className="grp-create" onSubmit={create}>
          <input className="set-input" value={name} placeholder={t('groupsNamePlaceholder')} aria-label={t('groupName')} maxLength={80} onChange={(e) => setName(e.target.value)} />
          <button className="btn btn-primary" disabled={!name.trim() || busy}>
            {t('groupsNew')}
          </button>
          <Flash msg={msg} />
        </form>
        <h2 className="set-h2">
          {t('settingsGroups')}
          {groups && <span className="set-count">{groups.length}</span>}
        </h2>
        {groups === null ? (
          <div className="grp-list" aria-busy="true">
            <div className="sk" style={{ height: 40 }} />
          </div>
        ) : groups.length === 0 ? (
          <div className="grp-empty">{t('groupsEmpty')}</div>
        ) : (
          <div className="grp-list" role="list">
            {groups.map((g) => (
              <button key={g.id} role="listitem" className="grp-row" data-group={g.name} onClick={() => navigate('/settings/groups/' + encodeURIComponent(g.id))}>
                <PrincipalAvatar kind="group" id={g.id} name={g.name} />
                <span className="grp-main">
                  <span className="grp-name">
                    {g.name}
                    {g.external && (
                      <span className="grp-sso" title={t('groupsSsoTitle', { name: g.external })}>
                        {t('groupsSso')}
                      </span>
                    )}
                  </span>
                  {g.about && <span className="grp-about">{g.about}</span>}
                </span>
                <span className="grp-count">{t(g.count === 1 ? 'groupsCountOne' : 'groupsCount', { n: g.count })}</span>
                <svg className="grp-chev" width="12" height="12" viewBox="0 0 10 10" aria-hidden>
                  <path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function GroupDetail({ id, store, me }: { id: string; store: PageStore; me: Me }) {
  const [group, setGroup] = useState<Group | null | undefined>(undefined)
  const [form, setForm] = useState({ name: '', about: '', external: '' })
  const [members, setMembers] = useState<Member[]>([])
  const [agents, setAgents] = useState<Agent[]>([])
  const [msg, flash] = useFlash()
  const [memMsg, memFlash] = useFlash()
  const [busy, setBusy] = useState(false)

  // resetForm：加减成员以后再拉一次只为了成员表，不动输入框（不然正在填的说明、SSO 组名会被晚到的回应清掉）
  const load = (resetForm = true) =>
    getGroup(id).then(
      (g) => {
        setGroup(g)
        if (resetForm) setForm({ name: g.name, about: g.about, external: g.external ?? '' })
      },
      (e) => {
        if (e instanceof ApiError && e.status === 404) setGroup(null)
        else flash(false, errText(e))
      },
    )
  useEffect(() => {
    load()
    api.members(store.ws).then(setMembers, () => {})
    loadAgents(store.ws).then(setAgents, () => {})
  }, [id, store.ws]) // eslint-disable-line react-hooks/exhaustive-deps

  const list: GroupMember[] = group?.members ?? []
  const options = useMemo<PickOption[]>(() => {
    const inGroup = new Set(list.map((m) => m.id))
    return [
      ...members.filter((m) => !inGroup.has(m.user.id)).map((m) => ({ type: 'user' as const, id: m.user.id, name: m.user.name, sub: m.user.email ?? '' })),
      ...agents.filter((a) => !a.revoked_at && !inGroup.has(a.id)).map((a) => ({ type: 'agent' as const, id: a.id, name: a.name, sub: t('accessKindAgent') + (a.about ? ' · ' + a.about : '') })),
    ]
  }, [members, agents, list])

  if (group === undefined)
    return (
      <div className="set-sections" aria-busy="true">
        <BackLink />
        <div className="sk" style={{ height: 120, borderRadius: 12 }} />
      </div>
    )
  if (group === null)
    return (
      <div className="set-sections">
        <BackLink />
        <div className="settings-empty">{t('groupNotFound')}</div>
      </div>
    )

  const save = async (field: 'name' | 'about' | 'external') => {
    const v = form[field].trim()
    const cur = field === 'external' ? (group.external ?? '') : group[field]
    if (v === cur || (field === 'name' && !v)) {
      if (field === 'name' && !v) setForm((f) => ({ ...f, name: group.name }))
      return
    }
    try {
      const b = field === 'external' ? { external: v || null } : { [field]: v }
      const r = await patchGroup(id, b)
      const next = r ? { ...group, ...r, members: group.members } : { ...group, ...(field === 'external' ? { external: v || null } : { [field]: v }) }
      setGroup(next)
      flash(true, t('saved'))
    } catch (e) {
      setForm((f) => ({ ...f, [field]: cur }))
      flash(false, field === 'name' ? nameErr(e) : errText(e))
    }
  }
  const add = async (o: PickOption) => {
    const m: GroupMember = { id: o.id, name: o.name, kind: o.type === 'agent' ? 'agent' : 'user', email: o.type === 'user' ? o.sub : null }
    setGroup({ ...group, members: [...list, m], count: list.length + 1 })
    try {
      await addGroupMember(id, o.id)
    } catch (e) {
      memFlash(false, errText(e))
    }
    load(false)
  }
  const remove = async (m: GroupMember) => {
    setGroup({ ...group, members: list.filter((x) => x.id !== m.id), count: Math.max(0, list.length - 1) })
    try {
      await removeGroupMember(id, m.id)
    } catch (e) {
      memFlash(false, errText(e))
    }
    load(false)
  }
  const del = async () => {
    if (!window.confirm(t('groupDeleteConfirm', { name: group.name }))) return
    setBusy(true)
    try {
      await deleteGroup(id)
      navigate('/settings/groups', true)
    } catch (e) {
      flash(false, errText(e))
      setBusy(false)
    }
  }
  const memberOf = (uid: string) => members.find((m) => m.user.id === uid)
  const field = (k: 'name' | 'about' | 'external') => ({
    value: form[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value })),
    onBlur: () => save(k),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
      if (e.key === 'Escape') setForm((f) => ({ ...f, [k]: k === 'external' ? (group.external ?? '') : group[k] }))
    },
  })

  return (
    <div className="set-sections grp-detail" data-group-id={id}>
      <BackLink />
      <div className="grp-title">
        <span className="acc-avatar is-group grp-title-ico" aria-hidden>
          <GroupGlyph size={18} />
        </span>
        <h2>{group.name}</h2>
        {group.external && (
          <span className="grp-sso" title={t('groupsSsoTitle', { name: group.external })}>
            {t('groupsSso')}
          </span>
        )}
      </div>
      <section className="set-card">
        <label className="set-row">
          <span className="set-label">{t('groupName')}</span>
          <input className="set-input" maxLength={80} {...field('name')} />
        </label>
        <label className="set-row">
          <span className="set-label">{t('groupAbout')}</span>
          <input className="set-input" maxLength={200} placeholder={t('groupAboutPlaceholder')} {...field('about')} />
        </label>
        <label className="set-row">
          <span className="set-label">{t('groupExternal')}</span>
          <input className="set-input grp-mono" maxLength={200} placeholder={t('groupExternalPlaceholder')} {...field('external')} />
        </label>
        <p className="muted set-p grp-hint">{t('groupExternalHint')}</p>
        <div className="set-foot">
          <Flash msg={msg} />
        </div>
      </section>

      <section className="set-card">
        <h2 className="set-h2">
          {t('groupMembers')}
          <span className="set-count">{list.length}</span>
        </h2>
        {group.external && <div className="grp-note">{t('groupExternalNote')}</div>}
        <Picker options={options} onPick={add} placeholder={t('groupAddMember')} empty={t('groupNoMatch')} className="grp-picker" />
        <Flash msg={memMsg} />
        {list.length === 0 ? (
          <div className="grp-empty">{t('groupNoMembers')}</div>
        ) : (
          <div className="set-members" role="list">
            {list.map((m) => {
              const full = memberOf(m.id)
              return (
                <div key={m.id} className="set-member" role="listitem" data-member={m.id}>
                  <PrincipalAvatar kind={m.kind} id={m.id} name={m.name} avatar={m.avatar ?? full?.user.avatar} />
                  <div className="set-member-name">
                    <b>
                      {m.name}
                      {m.id === me.user.id && <span className="muted"> · {t('you')}</span>}
                    </b>
                    {m.kind === 'agent' ? <span className="muted">{t('accessKindAgent')}</span> : (m.email || full?.user.email) && <span className="muted">{m.email || full?.user.email}</span>}
                  </div>
                  <button className="icon-btn" title={t('groupRemoveMember')} aria-label={t('groupRemoveMember') + ' ' + m.name} onClick={() => remove(m)}>
                    ×
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <section className="set-card set-danger">
        <div className="set-danger-row">
          <div>
            <b>{t('groupDelete')}</b>
            <p className="muted">{t('groupDeleteHint')}</p>
          </div>
          <button className="btn btn-danger" disabled={busy} onClick={del}>
            {t('delete')}
          </button>
        </div>
      </section>
    </div>
  )
}

function BackLink() {
  return (
    <button className="set-back" onClick={() => navigate('/settings/groups')}>
      <svg width="12" height="12" viewBox="0 0 10 10" aria-hidden>
        <path d="M6.5 2l-3 3 3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {t('groupsBack')}
    </button>
  )
}
