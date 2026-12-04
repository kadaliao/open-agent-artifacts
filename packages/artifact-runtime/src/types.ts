// 宿主和运行时共用的数据形状（docs/m1-contract.md §5）。页面看到的 API 以手写的 oaa.d.ts 为准；
// 这里的类型和它一一对应（test/dts-compat.ts 在 typecheck 时检查两边一致），单独放一份是为了宿主的类型声明
// 不带上 oaa.d.ts 里的全局 `oaa`。

export type Theme = 'light' | 'dark'

export interface Person {
  id: string
  name: string
  kind: 'user' | 'agent' | 'anonymous'
  avatar?: string | null
  role?: string | null
}

export interface ArtifactInfo {
  id: string
  title: string
  version: number
  live: boolean
}

export interface StateEntry {
  key: string
  value: unknown
  rev: number
  updated_at: number
  updated_by: Person | null
}

export interface StateChange {
  key: string
  entry: StateEntry | null
  by: Person | null
}

export interface Comment {
  id: string
  author: Person
  body: string
  created_at: number
}

export interface Thread {
  id: string
  anchor: unknown | null
  resolved: boolean
  comments: Comment[]
}

/** 适配器上传后给的：`url` 可以是相对作品根目录的地址（`__oaa/files/{id}/{name}`），运行时补成绝对地址。 */
export interface UploadedAsset {
  id: string
  url: string
  name: string
  size: number
  mime: string
}

export type OaaErrorCode =
  | 'unavailable'
  | 'not_granted'
  | 'read_only'
  | 'conflict'
  | 'not_found'
  | 'too_large'
  | 'rate_limited'
  | 'invalid'
  | 'failed'

export const ERROR_CODES: readonly OaaErrorCode[] = [
  'unavailable',
  'not_granted',
  'read_only',
  'conflict',
  'not_found',
  'too_large',
  'rate_limited',
  'invalid',
  'failed',
]

/** 运行时认识、宿主能提供的能力。 */
export const CAPABILITIES = ['user', 'state', 'comments', 'assets', 'downloads'] as const
export type Capability = (typeof CAPABILITIES)[number]
