// 选人：输入名字或邮箱，从成员、Agent、组里挑一个（分享对话框的“添加”、设置里给组加成员都用它）。
// 键盘：↑↓ 选、回车加、Esc 先收起列表再清空（不往外传，外面的对话框不会跟着关）。
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { colorFor, initials } from '../lib'
import './access.css'

export interface PickOption {
  type: 'user' | 'agent' | 'group'
  id: string
  name: string
  /** 名字后面灰色的一行：邮箱、“Agent · 说明”、“组 · 5 人” */
  sub: string
}

export function Picker({
  options,
  onPick,
  placeholder,
  empty,
  disabled,
  children,
  className,
}: {
  options: PickOption[]
  onPick: (o: PickOption) => void
  placeholder: string
  empty: string
  disabled?: boolean
  /** 搜索框右边的东西（分享对话框里是“授予的角色”） */
  children?: ReactNode
  className?: string
}) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [cur, setCur] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const matches = useMemo(() => {
    const s = q.trim().toLowerCase()
    return options.filter((o) => !s || o.name.toLowerCase().includes(s) || o.sub.toLowerCase().includes(s)).slice(0, 8)
  }, [q, options])
  useEffect(() => setCur(0), [q])
  const pick = (o: PickOption | undefined) => {
    if (!o) return
    onPick(o)
    setQ('')
    setOpen(false)
    input.current?.focus()
  }
  const show = open && (q.trim() !== '' || matches.length > 0)
  return (
    <div className={'acc-add ' + (className ?? '')}>
      <div className="acc-search">
        <svg className="acc-search-ico" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
          <circle cx="7" cy="7" r="4.6" stroke="currentColor" strokeWidth="1.4" />
          <path d="m10.5 10.5 3.2 3.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
        <input
          ref={input}
          role="combobox"
          aria-expanded={show}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label={placeholder}
          aria-activedescendant={show && matches[cur] ? listId + '-' + cur : undefined}
          placeholder={placeholder}
          value={q}
          disabled={disabled}
          onChange={(e) => {
            setQ(e.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setOpen(true)
              setCur((c) => (matches.length ? (c + 1) % matches.length : 0))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setCur((c) => (matches.length ? (c - 1 + matches.length) % matches.length : 0))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              if (show) pick(matches[cur])
            } else if (e.key === 'Escape' && (show || q)) {
              // 先收起列表、清空输入；再按一次才关外面的对话框
              e.preventDefault()
              if (show) setOpen(false)
              else setQ('')
            }
          }}
        />
        {show && (
          <div className="acc-results" role="listbox" id={listId} onMouseDown={(e) => e.preventDefault()}>
            {matches.length === 0 ? (
              <div className="acc-results-empty">{empty}</div>
            ) : (
              matches.map((o, i) => (
                <div key={o.type + o.id} id={listId + '-' + i} role="option" aria-selected={i === cur} className="acc-result" data-option={o.id} onMouseMove={() => i !== cur && setCur(i)} onClick={() => pick(o)}>
                  <PrincipalAvatar kind={o.type} id={o.id} name={o.name} small />
                  <span className="acc-result-name">{o.name}</span>
                  {o.sub && <span className="acc-result-sub">{o.sub}</span>}
                </div>
              ))
            )}
          </div>
        )}
      </div>
      {children}
    </div>
  )
}

/** 人（首字）、Agent（✦）、组（两个人的图标）的头像 */
export function PrincipalAvatar({ kind, id, name, avatar, small }: { kind: 'user' | 'agent' | 'group'; id: string; name: string; avatar?: string | null; small?: boolean }) {
  const cls = 'acc-avatar' + (small ? ' is-small' : '') + ' is-' + kind
  if (kind === 'group')
    return (
      <span className={cls} aria-hidden>
        <GroupGlyph />
      </span>
    )
  if (avatar) return <img className={cls} src={avatar} alt="" />
  return (
    <span className={cls} style={{ background: colorFor(id) }} aria-hidden>
      {kind === 'agent' ? '✦' : initials(name)}
    </span>
  )
}

export function GroupGlyph({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
      <circle cx="6" cy="5.5" r="2.4" stroke="currentColor" strokeWidth="1.3" />
      <path d="M1.75 13.25c.4-2.3 2.1-3.6 4.25-3.6s3.85 1.3 4.25 3.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M10.6 3.4a2.3 2.3 0 0 1 0 4.4M12 9.8c1.2.5 2 1.6 2.25 3.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}
