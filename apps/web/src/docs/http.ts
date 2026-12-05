// 文档 M3 自己发请求（不经过 client：要带文件当请求体、要读 Content-Disposition）时共用的两样：报错和语言头。
import { ApiError } from '../api'
import { getLocale } from '../i18n'

/** 不是 2xx：读出 error.code / error.message 抛 ApiError */
export async function fail(r: Response): Promise<never> {
  let code = 'http_' + r.status
  let message = r.statusText
  try {
    const j = await r.json()
    code = j?.error?.code ?? code
    message = j?.error?.message ?? message
  } catch {
    /* 不是 JSON */
  }
  throw new ApiError(r.status, code, message)
}

export const lang = () => (getLocale() === 'en' ? 'en' : 'zh-CN')
