// 适配器抛的错 → 页面收到的 OaaError（code 只有 §5 列出的那几个）。
import type { WireError } from '../protocol.ts'
import { ERROR_CODES, type OaaErrorCode } from '../types.ts'

/**
 * 适配器可以抛这个（也可以抛任何带 `code` / `status` 的错）。`code` 是 OaaError 的码或服务器的错误码
 * （`rev_conflict`、`too_many_requests`…），宿主会换成 OaaError 的码；`current` 原样带给页面（冲突时的最新值）。
 */
export class AdapterError extends Error {
  // declare：不生成类字段（IIFE 版的 target 是 es2020）
  declare readonly code: string
  declare readonly status?: number
  declare readonly current?: unknown
  constructor(code: string, message?: string, opts: { status?: number; current?: unknown } = {}) {
    super(message || code)
    const self = this as { name: string; code: string; status?: number; current?: unknown }
    self.name = 'AdapterError'
    self.code = code
    if (opts.status !== undefined) self.status = opts.status
    if (opts.current !== undefined) self.current = opts.current
  }
}

// 服务器的错误码（crates/oad-server/src/error.rs、openapi.rs 的 ErrorCode，加上 M1、M2、M3 新的）
const SERVER_CODES: Record<string, OaaErrorCode> = {
  rev_conflict: 'conflict',
  version_conflict: 'conflict',
  conflict: 'conflict',
  not_found: 'not_found',
  gone: 'not_found',
  too_large: 'too_large',
  too_many_requests: 'rate_limited',
  bad_request: 'invalid',
  capability_not_declared: 'not_granted',
  forbidden: 'not_granted',
  forbidden_origin: 'not_granted',
  unauthorized: 'not_granted',
  invalid_capabilities: 'invalid',
  // M2：db 的集合数、行数到上限（409）不是冲突，是装不下了
  limit_reached: 'too_large',
  // agent：作品没有能接请求的 agent（409）
  no_agent: 'not_found',
  // sample：服务器没配模型（503；这时 use('sample') 本来就是 null）、上游模型出错（502）
  not_configured: 'unavailable',
  upstream_error: 'failed',
  room_full: 'unavailable',
  // M3 content.save：路径在类型的 content.root 外面、主内容文件不符合类型的 schema（400）
  path_reserved_by_type: 'invalid',
  invalid_content: 'invalid',
}

const STATUS: Record<number, OaaErrorCode> = {
  400: 'invalid',
  401: 'not_granted',
  403: 'not_granted',
  404: 'not_found',
  409: 'conflict',
  410: 'not_found',
  413: 'too_large',
  422: 'invalid',
  429: 'rate_limited',
}

export function oaaCode(code: unknown, status?: unknown): OaaErrorCode {
  if (typeof code === 'string') {
    if ((ERROR_CODES as readonly string[]).includes(code)) return code as OaaErrorCode
    if (Object.hasOwn(SERVER_CODES, code)) return SERVER_CODES[code]
  }
  return (typeof status === 'number' && STATUS[status]) || 'failed'
}

export function toWire(e: unknown): WireError {
  const x = (e ?? {}) as { code?: unknown; status?: unknown; message?: unknown; current?: unknown }
  const w: WireError = {
    code: oaaCode(x.code, x.status),
    message: typeof x.message === 'string' && x.message ? x.message : typeof e === 'string' ? e : 'failed',
  }
  if (typeof e === 'object' && e && 'current' in e && x.current !== undefined) w.current = x.current
  return w
}
