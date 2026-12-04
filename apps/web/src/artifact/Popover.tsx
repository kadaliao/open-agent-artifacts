// 顶栏按钮下面的小浮层（版本列表、更多、页面报错）：挂到 body 上，按按钮的位置放；点外面、按 Esc、焦点进了 iframe 都收起。
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function Popover({ anchor, onClose, children, className, label, align = 'left' }: { anchor: DOMRect; onClose: () => void; children: ReactNode; className?: string; label: string; align?: 'left' | 'right' }) {
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<React.CSSProperties>({ top: anchor.bottom + 6, left: anchor.left })
  useLayoutEffect(() => {
    const w = box.current?.offsetWidth ?? 280
    const vw = window.innerWidth
    const left = align === 'right' ? anchor.right - w : anchor.left
    setPos({ top: anchor.bottom + 6, left: Math.max(8, Math.min(left, vw - w - 8)) })
  }, [anchor, align])
  useEffect(() => {
    const down = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && onClose()
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    // 点进 iframe 里：外层收不到 mousedown，只有窗口失去焦点
    const blur = () => setTimeout(() => document.activeElement?.tagName === 'IFRAME' && onClose())
    const id = setTimeout(() => document.addEventListener('mousedown', down))
    document.addEventListener('keydown', key)
    window.addEventListener('blur', blur)
    return () => {
      clearTimeout(id)
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', key)
      window.removeEventListener('blur', blur)
    }
  }, [onClose])
  return createPortal(
    <div ref={box} className={'art-pop ' + (className ?? '')} role="dialog" aria-label={label} style={pos}>
      {children}
    </div>,
    document.body,
  )
}
