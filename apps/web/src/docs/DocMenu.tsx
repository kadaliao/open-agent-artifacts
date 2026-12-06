// 文档顶栏的“更多”：导出（docs/m3-contract.md §10）。Markdown、Word、HTML 由服务器生成（附件下载）；
// PDF 打开打印视图 /p/{id}/print，那边加载完自己调浏览器的打印。
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { t } from '../strings'
import { downloadExport } from './api'
import { exportName, type ExportFormat } from './util'
import { printPath } from './route'
import './docs.css'

const FORMATS: { f: ExportFormat; label: () => string }[] = [
  { f: 'md', label: () => t('exportMd') },
  { f: 'docx', label: () => t('exportDocx') },
  { f: 'html', label: () => t('exportHtml') },
]

export function DocMoreButton({ pageId, title, onToast }: { pageId: string; title: () => string; onToast: (msg: string) => void }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const [busy, setBusy] = useState<ExportFormat | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const [pos, setPos] = useState<React.CSSProperties>({})
  useLayoutEffect(() => {
    if (!anchor) return
    const w = box.current?.offsetWidth ?? 200
    setPos({ top: anchor.bottom + 6, left: Math.max(8, Math.min(anchor.right - w, window.innerWidth - w - 8)) })
  }, [anchor])
  useEffect(() => {
    if (!anchor) return
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node) && setAnchor(null)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setAnchor(null)
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', key)
    }
  }, [anchor])

  const run = async (f: ExportFormat) => {
    setBusy(f)
    try {
      await downloadExport(pageId, f, exportName(title(), f, t('untitled')))
      setAnchor(null)
    } catch (e) {
      onToast(t('exportFailed', { msg: e instanceof Error ? e.message : String(e) }))
    } finally {
      setBusy(null)
    }
  }
  const pdf = () => {
    setAnchor(null)
    // 新标签页打开打印视图；被拦了就在这里打开
    const w = window.open(printPath(pageId), '_blank')
    if (!w) location.assign(printPath(pageId))
  }

  return (
    <>
      <button
        ref={btn}
        className={'topbar-btn topbar-icon' + (anchor ? ' is-on' : '')}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect())}
        aria-label={t('more')}
        title={t('more')}
        aria-expanded={!!anchor}
        aria-haspopup="menu"
        data-tool="more"
      >
        <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden>
          <circle cx="5.5" cy="12" r="1.7" fill="currentColor" />
          <circle cx="12" cy="12" r="1.7" fill="currentColor" />
          <circle cx="18.5" cy="12" r="1.7" fill="currentColor" />
        </svg>
      </button>
      {anchor && (
        <div ref={box} className="menu doc-menu" role="menu" aria-label={t('more')} style={pos}>
          <div className="doc-menu-label">{t('exportAs')}</div>
          {FORMATS.map(({ f, label }) => (
            <button key={f} role="menuitem" disabled={!!busy} onClick={() => run(f)} data-export={f}>
              <span>{label()}</span>
              {busy === f && <span className="doc-menu-busy">{t('exporting')}</span>}
            </button>
          ))}
          <button role="menuitem" disabled={!!busy} onClick={pdf} data-export="pdf">
            <span>{t('exportPdf')}</span>
          </button>
        </div>
      )}
    </>
  )
}
