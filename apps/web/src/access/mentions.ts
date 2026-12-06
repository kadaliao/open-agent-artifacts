// 提到（@）的候选里标出看不到这一页的人和 agent（docs/m5-contract.md §1.4、§1.6）：服务器照常记下提到，但不发通知，
// 评论框在选中这样的人时提示“X 看不到这一页”。只有一般访问是“仅指定的人”时才可能有人看不到：这时拉一次这一页的访问设置、
// 成员的工作区角色、单子上的组的成员，在本机算（model.ts 的 canSee）。管理员永远能看到。
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { api, type Me } from '../api'
import { loadAgents, type Candidate } from '../people'
import type { PageStore } from '../store'
import { getAccess, getGroup } from './api'
import { accessOf, canSee, grantKind, type AccessInfo, type VisibilityCtx } from './model'

export function useMentionAccess(pageId: string, store: PageStore, me: Me, candidates: Candidate[]): Candidate[] {
  const general = useSyncExternalStore(store.subscribe, () => accessOf(store.pages.get(pageId)))
  const [info, setInfo] = useState<{ id: string; access: AccessInfo; ctx: VisibilityCtx } | null>(null)
  // 组成员、单子变了（服务器发 resync）：重新算
  const [tick, setTick] = useState(0)
  useEffect(() => store.on('resync', () => setTick((x) => x + 1)), [store])
  useEffect(() => {
    if (general !== 'none') {
      setInfo(null)
      return
    }
    let alive = true
    ;(async () => {
      const [access, members, agents] = await Promise.all([getAccess(pageId), api.members(store.ws).catch(() => null), loadAgents(store.ws)])
      const groups = new Map<string, Set<string>>()
      await Promise.all(
        access.grants
          .filter((g) => grantKind(g) === 'group')
          .map((g) =>
            getGroup(g.id).then(
              (gr) => gr.members && groups.set(g.id, new Set(gr.members.map((m) => m.id))),
              () => {},
            ),
          ),
      )
      if (!alive) return
      setInfo({
        id: pageId,
        access,
        ctx: {
          roles: members ? new Map(members.map((m) => [m.user.id, m.role])) : null,
          agents: agents.length ? new Set(agents.filter((a) => !a.revoked_at).map((a) => a.id)) : null,
          groups,
        },
      })
    })().catch(() => {})
    return () => {
      alive = false
    }
  }, [pageId, general, tick, store.ws, me.user.id])
  return useMemo(() => {
    if (!info || info.id !== pageId) return candidates
    return candidates.map((c) => (c.kind === 'user' || c.kind === 'agent') && !canSee(info.access, { kind: c.kind, id: c.id }, info.ctx) ? { ...c, noAccess: true } : c)
  }, [info, pageId, candidates])
}
