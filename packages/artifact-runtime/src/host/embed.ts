// 宿主那边共用的几件事（M5，docs/m5-contract.md §6）：服务器的作品（ArtifactView）→ HostInfo、工作区 SSE 的事件 → 推给宿主、
// iframe 的 sandbox。网页的作品页（apps/web/src/artifact/frame.tsx）和 <oaa-artifact>（packages/elements）做的是同一件事。
import { capabilityInfo, type ArtifactHost, type HostInfo } from './host.ts'
import { dbChangeFromEvent, stateChangeFromEvent, toPerson, versionChangeFromEvent } from './http.ts'
import type { Lang, Person, Theme } from '../types.ts'

/** 作品 iframe 的 sandbox：不给 allow-same-origin（票据地址本来就是不透明的源） */
export const ARTIFACT_SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox'
/** 作品 iframe 的 allow */
export const ARTIFACT_ALLOW = 'fullscreen; clipboard-write'

/** 服务器的 ArtifactView 里宿主要用的字段（GET /artifacts/{id}） */
export interface ArtifactViewLike {
  id: string
  title?: string | null
  workspace_id?: string
  live_version?: number
  /** 类型作品是类型的能力加上作品自己声明的（服务器合好了） */
  capabilities?: unknown
  agent?: unknown
  features?: { sample: boolean } | null
  /** 类型作品：content.index 是主内容文件 */
  type?: { content?: { index?: string | null } | null } | null
}

/** 作品 + 这次看的版本 + 看的人 → createArtifactHost 的 info */
export function hostInfoFromArtifact(
  a: ArtifactViewLike,
  o: { version: number; viewer: Person; theme: Theme; lang?: Lang },
): HostInfo {
  const agent = toPerson(a.agent)
  return {
    artifact: { id: a.id, title: a.title ?? '', version: o.version, live: a.live_version === undefined || o.version >= a.live_version },
    theme: o.theme,
    ...(o.lang ? { lang: o.lang } : {}),
    viewer: o.viewer,
    ...capabilityInfo(a.capabilities),
    agent: agent ? { ...agent, role: null } : null,
    ...(a.features ? { features: a.features } : {}),
    content: a.type?.content?.index ? { index: a.type.content.index } : null,
  }
}

const COMMENT_EVENTS = new Set(['comment.created', 'comment.updated', 'comment.deleted', 'thread.updated'])
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pageOf = (d: any): string | undefined => d?.page_id ?? d?.thread?.page_id ?? d?.comment?.page_id

/**
 * 工作区 SSE 的一条事件交给宿主（这个作品的才推）：artifact.state / artifact.db / artifact.version、工作区数据库的 db.changed、
 * 评论（comment.*、thread.updated）和 resync。返回推了没有。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function pushWorkspaceEvent(host: ArtifactHost, artifactId: string, name: string, d: any): boolean {
  switch (name) {
    case 'artifact.state':
      if (d?.page_id !== artifactId) return false
      host.pushState(stateChangeFromEvent(d))
      return true
    case 'artifact.db':
      if (d?.page_id !== artifactId) return false
      host.pushDb(dbChangeFromEvent(d))
      return true
    case 'artifact.version':
      if (d?.page_id !== artifactId) return false
      host.pushVersion(versionChangeFromEvent(d))
      return true
    case 'db.changed':
      if (typeof d?.db_id !== 'string') return false
      host.pushDatabase(d.db_id, d.seq)
      return true
    case 'resync':
      host.pushComments()
      return true
    default: {
      if (!COMMENT_EVENTS.has(name)) return false
      const p = pageOf(d)
      if (p && p !== artifactId) return false
      host.pushComments()
      return true
    }
  }
}
