// 作品顶栏上正在看的人（docs/m2-contract.md §7，来自 room）：头像叠在一起，最多 5 个，多的显示 +N，悬停显示名字。
// 同一个人几个标签页只算一次，自己不显示（和文档页顶栏的“正在看”一样，人数里算上自己）。
// 别闪：有人换版本、重新加载页面时，他的房间连接会先断再连，在别人这里是“走了又回来”；走了的人多留一会儿再去掉。
import type { Peer } from '@open-agent-artifacts/artifact-runtime/host'
import { useEffect, useMemo, useRef, useState } from 'react'
import { getLocale, useLocale } from '../i18n'
import { colorFor, initials } from '../lib'
import { t } from '../strings'
import { viewersOf, type ViewerLike } from './util'

const MAX = 5
/** 走了的人多留多久（毫秒） */
export const LINGER_MS = 1500

const keyOf = (p: ViewerLike) => (p.kind === 'agent' ? 'a:' : 'u:') + p.id

/** 列表里少了的项多留 ms 再去掉（这期间又出现了就当没走过）；新来的接在后面，留下的保持原来的位置 */
function useLinger<T>(list: readonly T[], key: (x: T) => string, ms: number): T[] {
  const [shown, setShown] = useState<T[]>(() => [...list])
  const timers = useRef(new Map<string, number>())
  useEffect(() => {
    const live = new Map(list.map((x) => [key(x), x]))
    for (const k of live.keys()) {
      clearTimeout(timers.current.get(k))
      timers.current.delete(k)
    }
    setShown((prev) => {
      const had = new Set(prev.map(key))
      const next = prev.map((x) => live.get(key(x)) ?? x)
      for (const [k, x] of live) if (!had.has(k)) next.push(x)
      // 走了的：过一会儿再去掉（每个 key 只设一个定时器，这个函数跑两遍也不会重复）
      for (const k of had) {
        if (live.has(k) || timers.current.has(k)) continue
        timers.current.set(
          k,
          window.setTimeout(() => {
            timers.current.delete(k)
            setShown((s) => s.filter((y) => key(y) !== k))
          }, ms),
        )
      }
      return next
    })
  }, [list]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const m = timers.current
    return () => m.forEach((x) => clearTimeout(x))
  }, [])
  return shown
}

const listOf = (names: string[]) => {
  try {
    return new Intl.ListFormat(getLocale() === 'en' ? 'en' : 'zh', { type: 'conjunction' }).format(names)
  } catch {
    return names.join(getLocale() === 'en' ? ', ' : '、')
  }
}

function Face({ p }: { p: ViewerLike }) {
  const agent = p.kind === 'agent'
  if (p.avatar && !agent) return <img className="avatar" src={p.avatar} alt={p.name} title={p.name} data-person={p.id} />
  return (
    <span className={'avatar' + (agent ? ' is-agent' : '')} style={{ background: colorFor(p.id) }} title={p.name} data-person={p.id}>
      {agent ? '✦' : initials(p.name)}
    </span>
  )
}

export function Viewers({ peers, me }: { peers: readonly Peer[]; me: string }) {
  useLocale()
  const live = useMemo(() => viewersOf(peers, me), [peers, me])
  const people = useLinger(live, keyOf, LINGER_MS)
  if (!people.length) return null
  const shown = people.slice(0, MAX)
  const rest = people.slice(MAX)
  const label = t('editingNow', { n: people.length + 1 })
  return (
    <div className="presence art-viewers" role="group" aria-label={label} title={label} data-tool="viewers">
      <div className="avatars">
        {shown.map((p) => (
          <Face key={keyOf(p)} p={p} />
        ))}
        {rest.length > 0 && (
          <span className="avatar is-more" title={t('artViewersMore', { names: listOf(rest.map((p) => p.name)) })}>
            +{rest.length}
          </span>
        )}
      </div>
    </div>
  )
}
