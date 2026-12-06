// “这一页不存在，或你已没有权限”（docs/m5-contract.md §1.2）：打开一个 404 的节点、同步的 WebSocket 用 4404 关了、
// 开着时被收回了权限（SSE 的 resync 之后再问服务器是 404）都显示这个。不说是哪一种，和服务器一样不暴露节点在不在。
import { useEffect } from 'react'
import { api, ApiError } from '../api'
import { forgetPages, navigate } from '../lib'
import { dropSnapshot } from '../snapshot'
import type { PageStore } from '../store'
import { t } from '../strings'

export function NoAccess() {
  return (
    <div className="page">
      <div className="page-missing no-access" role="alert">
        <span className="no-access-icon" aria-hidden>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
            <path d="M7.5 10.5V8a4.5 4.5 0 0 1 9 0v2.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            <rect x="4.75" y="10.5" width="14.5" height="10" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
            <path d="M12 14.4v2.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </span>
        <p className="no-access-title">{t('pageNotFound')}</p>
        <p className="no-access-hint">{t('noAccessHint')}</p>
        <button className="btn" onClick={() => navigate('/')} autoFocus>
          {t('backHome')}
        </button>
      </div>
    </div>
  )
}

/**
 * 页面开着时权限可能被收回：服务器给每个订阅者发 resync（§1.2），侧栏重新拉列表；这里再问一次这一页，404 就算没了。
 * 文档页另有同步连接的 4404（见 conn.ts 的 onGone），库、作品页靠这个。
 */
export function useRecheckOnResync(store: PageStore, pageId: string, onGone: () => void) {
  useEffect(
    () =>
      store.on('resync', () => {
        api.page(pageId).then(
          () => {},
          (e) => {
            if (e instanceof ApiError && e.status === 404) onGone()
          },
        )
      }),
    [store, pageId], // eslint-disable-line react-hooks/exhaustive-deps
  )
}

/**
 * 看不到了：别再当“上次打开的页面”，侧栏里也去掉（列表可能还是重新拉之前的）；本机缓存的内容（首屏快照、IndexedDB 里的正文）
 * 也删掉，没权限的人不该还能从本机读到。IndexedDB 还开着时删除会等它关了（离开这一页时）再删。
 */
export function forgetGone(store: PageStore, pageId: string) {
  forgetPages([pageId])
  dropSnapshot(pageId)
  try {
    indexedDB.deleteDatabase('oad:page:' + pageId)
  } catch {
    /* 没有 IndexedDB */
  }
  if (store.pages.has(pageId)) store.remove([pageId])
}
