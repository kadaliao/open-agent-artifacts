// 作品页的代码单独一个包，打开作品时才下载（用不着编辑器那个大包）。App 和 PageView 都从这里拿。
import { useEffect, useState } from 'react'
import type { Me } from '../api'
import { boot } from '../boot'
import type { PageStore } from '../store'
import type { ArtifactViewProps } from './ArtifactView'

type Mod = typeof import('./ArtifactView')
let mod: Mod | null = null
let loading: Promise<Mod> | null = null
export const loadArtifactView = () => (loading ??= import('./ArtifactView').then((m) => (mod = m)))

function useMod() {
  const [m, setM] = useState(mod)
  useEffect(() => {
    if (!m) loadArtifactView().then(setM)
  }, [m])
  return m
}

/** 启动时当成文档预先开了连接（侧栏缓存里还不知道它是作品）：关掉 */
function useDropPreopened(id: string) {
  useEffect(() => {
    if (boot.preopened !== id) return
    boot.preopened = null
    import('../conn').then((c) => c.dropPreopened(id))
  }, [id])
}

export function ArtifactPage(props: ArtifactViewProps) {
  const m = useMod()
  useDropPreopened(props.pageId)
  return m ? <m.default {...props} /> : <div className="page-skeleton" aria-busy="true" />
}

export function ArtifactFullPage(props: { id: string; version: number | null; me: Me; store: PageStore }) {
  const m = useMod()
  useDropPreopened(props.id)
  return m ? <m.ArtifactFull {...props} /> : <div className="art-full" aria-busy="true" />
}
