// 打印视图 /p/{id}/print（docs/m3-contract.md §10 的 PDF）：只读的标题 + 正文，没有侧栏、顶栏、评论；
// 打印样式见 docs.css（A4 边距、代码块不截断、表格行不拆开、图片不超宽）。内容、图片、字体都到了以后自动打印一次。
// 修订建议和占位块按“全部拒绝”打（和服务器的导出一样）：插入的不打，删除的照原文，占位块不打。
import { OadEditor, type Editor, type OadUser } from '@open-agent-artifacts/editor'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Me } from '../api'
import { closePage, takeConn } from '../conn'
import { colorFor, navigate, pagePath } from '../lib'
import { mediaServices } from '../media'
import type { PageStore } from '../store'
import { t } from '../strings'
import './docs.css'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 正文里的图片都加载完（或出错），最多等 timeout */
function imagesLoaded(root: HTMLElement, timeout: number) {
  const imgs = Array.from(root.querySelectorAll('img'))
  for (const img of imgs) if (img.loading === 'lazy') img.loading = 'eager'
  const waits = imgs.filter((i) => !i.complete).map((i) => new Promise<void>((r) => (i.addEventListener('load', () => r(), { once: true }), i.addEventListener('error', () => r(), { once: true }))))
  return Promise.race([Promise.all(waits), sleep(timeout)])
}

export default function PrintPage({ pageId, me, store }: { pageId: string; me: Me; store: PageStore }) {
  const user = useMemo<OadUser>(() => ({ id: me.user.id, name: me.user.name, color: colorFor(me.user.id), kind: 'user' }), [me.user.id, me.user.name])
  const [conn] = useState(() => takeConn(pageId))
  const [ready, setReady] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [title, setTitle] = useState(() => store.pages.get(pageId)?.title ?? '')
  const [printing, setPrinting] = useState(true)
  const printed = useRef(false)
  const services = useMemo(() => mediaServices(store.ws), [store.ws])

  // 打印一律用浅色（深色主题的浅色字印在白纸上看不见）；离开时恢复
  useEffect(() => {
    const root = document.documentElement
    const prev = root.dataset.theme
    root.dataset.theme = 'light'
    root.classList.add('is-print-view')
    return () => {
      if (prev === undefined) delete root.dataset.theme
      else root.dataset.theme = prev
      root.classList.remove('is-print-view')
    }
  }, [])

  useEffect(() => {
    let alive = true
    const text = conn.ydoc.getText('title')
    const onTitle = () => setTitle(text.toString())
    conn.ready.then(() => {
      if (!alive) return
      onTitle()
      setReady(true)
    })
    text.observe(onTitle)
    return () => {
      alive = false
      text.unobserve(onTitle)
      closePage(conn)
    }
  }, [conn])

  useEffect(() => {
    document.title = (title || t('untitled')) + ' · ' + t('appName')
  }, [title])

  // 内容到了、编辑器装好：等服务器同步完（先出来的可能是本机缓存）、字体、图片，再打印
  useEffect(() => {
    if (!ready || !editor || printed.current) return
    let cancelled = false
    ;(async () => {
      for (let i = 0; i < 30 && conn.status() !== 'synced' && conn.status() !== 'denied'; i++) await sleep(100)
      await (document.fonts?.ready ?? Promise.resolve())
      await imagesLoaded(editor.view.dom, 8000)
      // 公式、代码高亮、图是异步画的：再等一下
      await sleep(400)
      if (cancelled || printed.current) return
      printed.current = true
      setPrinting(false)
      window.print()
    })()
    return () => {
      cancelled = true
    }
  }, [ready, editor, conn])

  return (
    <div className="print-page">
      <div className="print-bar">
        <button className="btn btn-primary btn-sm" onClick={() => window.print()} disabled={!ready} data-action="print">
          {t('printNow')}
        </button>
        <button className="btn btn-sm" onClick={() => navigate(pagePath(pageId))}>
          {t('backToPage')}
        </button>
        {printing && <span className="muted print-status">{t('printPreparing')}</span>}
      </div>
      <article className="doc print-doc" data-ready={ready && !!editor ? 'true' : 'false'}>
        <h1 className="oad-title print-title">{title || t('untitled')}</h1>
        <OadEditor ydoc={conn.ydoc} user={user} editable={false} media={services} onReady={setEditor} />
      </article>
    </div>
  )
}
