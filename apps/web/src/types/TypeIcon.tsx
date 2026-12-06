// 类型的图标（type.json 的 icon）：认识的名字画一个线条图标，表情符号照原样显示，别的用名字的第一个字。
// 新建菜单（侧栏、主包）、作品库、设置、作品页顶栏共用；自由 HTML 作品（没有类型）用作品图标。
import type { ReactNode } from 'react'
import { ArtifactIcon } from '../icons'

const s = { stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' } as const

const ICONS: Record<string, ReactNode> = {
  checklist: (
    <>
      <rect x="2.25" y="2.75" width="3.5" height="3.5" rx="0.8" {...s} />
      <path d="M3.1 4.5l.75.75 1.2-1.4" {...s} />
      <rect x="2.25" y="9.75" width="3.5" height="3.5" rx="0.8" {...s} />
      <path d="M8 4.5h5.75M8 11.5h5.75" {...s} />
    </>
  ),
  kanban: (
    <>
      <rect x="1.75" y="2.25" width="3.5" height="11" rx="0.9" {...s} />
      <rect x="6.25" y="2.25" width="3.5" height="7.5" rx="0.9" {...s} />
      <rect x="10.75" y="2.25" width="3.5" height="9.5" rx="0.9" {...s} />
    </>
  ),
  doc: (
    <>
      <path d="M4 1.75h5.2L12.5 5v8.25c0 .55-.45 1-1 1H4c-.55 0-1-.45-1-1v-10.5c0-.55.45-1 1-1z" {...s} />
      <path d="M9 1.9V5.2h3.3M5.5 8h5M5.5 10.5h3.5" {...s} />
    </>
  ),
  database: (
    <>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" {...s} />
      <path d="M1.75 6.25h12.5M1.75 9.75h12.5M6 6.25v7" {...s} />
    </>
  ),
  poll: (
    <>
      <path d="M2.5 13.5h11" {...s} />
      <rect x="3" y="7.5" width="2.5" height="6" rx="0.6" {...s} />
      <rect x="6.75" y="3" width="2.5" height="10.5" rx="0.6" {...s} />
      <rect x="10.5" y="9.5" width="2.5" height="4" rx="0.6" {...s} />
    </>
  ),
  form: (
    <>
      <rect x="2.25" y="1.75" width="11.5" height="12.5" rx="1.5" {...s} />
      <path d="M4.75 5h6.5M4.75 8h6.5M4.75 11h3.5" {...s} />
    </>
  ),
  calendar: (
    <>
      <rect x="1.75" y="2.75" width="12.5" height="11.5" rx="1.5" {...s} />
      <path d="M1.75 6.25h12.5M5 1.5v2.5M11 1.5v2.5" {...s} />
    </>
  ),
  chart: (
    <>
      <path d="M2.25 2v11.75h11.75" {...s} />
      <path d="M4.5 10.5l3-3.5 2.25 2 3.5-4.5" {...s} />
    </>
  ),
  slides: (
    <>
      <rect x="1.75" y="2.25" width="12.5" height="8.75" rx="1.2" {...s} />
      <path d="M8 11v2.75M5.5 13.75h5" {...s} />
    </>
  ),
  map: (
    <>
      <path d="M1.75 3.5 5.75 2l4.5 1.5 4-1.5v10.5l-4 1.5-4.5-1.5-4 1.5z" {...s} />
      <path d="M5.75 2v10.5M10.25 3.5V14" {...s} />
    </>
  ),
}
// 别名
const ALIAS: Record<string, string> = { document: 'doc', page: 'doc', table: 'database', vote: 'poll', survey: 'form', deck: 'slides', presentation: 'slides', todo: 'checklist', board: 'kanban' }

/** 名字里认识的图标；不认识的 null */
export function knownIcon(icon: string | null | undefined): string | null {
  const k = (icon ?? '').trim().toLowerCase()
  const name = ALIAS[k] ?? k
  return Object.hasOwn(ICONS, name) ? name : null
}

/** 表情符号这类：不是字母数字开头的短串 */
const isGlyph = (s: string) => s.length > 0 && s.length <= 8 && !/^[\p{L}\p{N}_-]/u.test(s)

/** icon：type.json 的 icon；name：没有认识的图标时取第一个字；type 为 null 时是自由 HTML 作品 */
export function TypeIcon({ icon, name, free, className }: { icon?: string | null; name?: string; free?: boolean; className?: string }) {
  const cls = 'type-icon' + (className ? ' ' + className : '')
  if (free) return <span className={cls} aria-hidden><ArtifactIcon /></span>
  const known = knownIcon(icon)
  if (known)
    return (
      <span className={cls} aria-hidden>
        <svg width="16" height="16" viewBox="0 0 16 16">
          {ICONS[known]}
        </svg>
      </span>
    )
  const raw = (icon ?? '').trim()
  if (isGlyph(raw))
    return (
      <span className={cls + ' is-glyph'} aria-hidden>
        {raw}
      </span>
    )
  return (
    <span className={cls + ' is-letter'} aria-hidden>
      {[...(name || raw || '?').trim()][0]?.toUpperCase() ?? '?'}
    </span>
  )
}
