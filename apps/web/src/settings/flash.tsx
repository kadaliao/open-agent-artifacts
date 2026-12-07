// 设置页里“已保存” / 出错的一行小字：成功的 2 秒后消失，出错的留 6 秒。
import { useRef, useState } from 'react'
import { ApiError } from '../api'
import { t } from '../strings'

export function useFlash() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const timer = useRef(0)
  const flash = (ok: boolean, text: string) => {
    setMsg({ ok, text })
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMsg(null), ok ? 2000 : 6000)
  }
  return [msg, flash] as const
}

export function Flash({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null
  return (
    <span className={'set-flash' + (msg.ok ? ' is-ok' : ' is-bad')} role={msg.ok ? 'status' : 'alert'}>
      {msg.text}
    </span>
  )
}

export const errText = (e: unknown) => (e instanceof ApiError && e.status === 404 ? t('withDetail', { text: t('error'), detail: '404' }) : e instanceof Error ? e.message : String(e))
