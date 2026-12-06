// 类型和作品库的纯函数和类型（docs/m3-contract.md §2、§5、§7）：不引 api.ts（单元测试在 Node 里跑，api.ts 一加载就要 location）。
// api.ts 把这里的都转出去，别处从 api.ts 引就行。
import type { Artifact, ArtifactPerson } from '../artifact/api'
import { getLocale } from '../i18n'

/** 名字、说明：服务器可能给 { zh, en }，也可能已经按语言给了字符串 */
export type Localized = string | { zh?: string | null; en?: string | null } | null | undefined

export function localized(v: Localized): string {
  if (!v) return ''
  if (typeof v === 'string') return v
  const [a, b] = getLocale() === 'en' ? [v.en, v.zh] : [v.zh, v.en]
  return a || b || ''
}

/** GET /workspaces/{ws}/types 的一项 */
export interface TypeSummary {
  id: string
  /** 最新的版本 */
  version: string
  /** 装着的所有版本 */
  versions?: string[]
  name: Localized
  description?: Localized
  icon?: string | null
  /** 文档、数据库：新建时走现有的接口 */
  native: boolean
  builtin?: boolean
  installed_by?: ArtifactPerson | string | null
  installed_at?: number | null
}

/** type.json */
export interface TypeManifest {
  id: string
  version: string
  name?: Localized
  description?: Localized
  icon?: string | null
  entry?: string
  content?: { root?: string; index?: string; template?: string; schema?: string } | null
  capabilities?: Record<string, unknown> | string[] | null
  runtime?: string
}

/** GET /workspaces/{ws}/types/{id}?version= 整理以后 */
export interface TypeDetail {
  id: string
  version: string
  manifest: TypeManifest
  /** SKILL.md 原文 */
  skill: string
  files: { path: string; size?: number; mime?: string }[]
}

/** ArtifactView.type（docs/m3-contract.md §2） */
export interface ArtifactTypeRef {
  id: string
  version?: string | null
  major?: number | null
  name?: Localized
  icon?: string | null
  native?: boolean
  /** 类型被卸载了、缺了对应的大版本（约定里没写字段，服务器给了就认） */
  available?: boolean
}

/** 作品的类型：ArtifactView.type；老服务器只有 type_id */
export function typeOf(a: Pick<Artifact, 'type_id'> & { type?: ArtifactTypeRef | null }): ArtifactTypeRef | null {
  if (a.type && a.type.id) return a.type
  return a.type_id ? { id: a.type_id } : null
}

/**
 * 类型不可用：有 type_id 却没有 type（服务器找不到那个大版本时给 null），或者服务器说了 available: false。
 * 拿票据时回 type_unavailable 也算（frame 里认）。
 */
export const typeUnavailable = (a: Pick<Artifact, 'type_id'> & { type?: ArtifactTypeRef | null }) =>
  (!!a.type_id && !a.type) || a.type?.available === false

/**
 * 详情的形状约定里只写了“type.json、SKILL.md 原文、文件清单”。这里认 { type | meta | manifest: type.json, skill | skill_md: 文字, files }，
 * 也认直接把 type.json 的字段摊在最外层的。
 */
export function detailFrom(r: Record<string, unknown> | null | undefined, id: string): TypeDetail {
  const o = r ?? {}
  const pick = (...ks: string[]) => ks.map((k) => o[k]).find((v) => v && typeof v === 'object' && !Array.isArray(v)) as TypeManifest | undefined
  const manifest = pick('type', 'meta', 'manifest', 'type_json') ?? (o as unknown as TypeManifest)
  const skill = [o.skill, o.skill_md, o['SKILL.md'], o.skillMd].find((v) => typeof v === 'string') as string | undefined
  const files = Array.isArray(o.files) ? (o.files as TypeDetail['files']) : []
  return { id: String(manifest.id ?? o.id ?? id), version: String(manifest.version ?? o.version ?? ''), manifest, skill: skill ?? '', files }
}

/** 能力声明：对象或名字数组 → 对象 */
export const capsObject = (c: unknown): Record<string, unknown> =>
  Array.isArray(c) ? Object.fromEntries(c.map((n) => [String(n), {}])) : c && typeof c === 'object' ? (c as Record<string, unknown>) : {}

/** 作品的能力 = 类型的能力 + 作品自己声明的（同名的以作品的为准；服务器已经合过了也不要紧） */
export function mergeCaps(typeCaps: unknown, own: unknown): Record<string, unknown> {
  return { ...capsObject(typeCaps), ...capsObject(own) }
}

// ---------- 作品库 ----------

/** 作品库的一项（服务器 GET /workspaces/{ws}/artifacts 的形状，见 normalizeLibraryItem） */
export interface LibraryItem {
  id: string
  title: string
  icon: string | null
  /** null：自由 HTML 作品 */
  type: ArtifactTypeRef | null
  author: ArtifactPerson | null
  /** 最新版本号；文档、数据库没有 */
  version: number | null
  updated_at: number
}

const person = (v: unknown): ArtifactPerson | null => (v && typeof v === 'object' && typeof (v as ArtifactPerson).name === 'string' ? (v as ArtifactPerson) : null)

/** 服务器给的一项（ArtifactView 或精简的摘要）→ LibraryItem */
export function normalizeLibraryItem(x: Record<string, any>): LibraryItem {
  const type: ArtifactTypeRef | null = x.type && typeof x.type === 'object' ? x.type : x.type_id ? { id: String(x.type_id) } : null
  const updated = Number(x.updated_at ?? x.created_at ?? 0)
  return {
    id: String(x.id),
    title: String(x.title ?? ''),
    icon: x.icon ?? null,
    type,
    // 服务器的列表给 creator（{ kind, id, name }，账号不在了 name 是空串）；created_by 是字符串 id
    author: person(x.creator) ?? person(x.created_by) ?? person(x.author) ?? null,
    version: x.live_version != null ? Number(x.live_version) : x.version?.seq != null ? Number(x.version.seq) : null,
    // 服务器有的用秒，有的用毫秒
    updated_at: updated && updated < 1e12 ? updated * 1000 : updated,
  }
}
