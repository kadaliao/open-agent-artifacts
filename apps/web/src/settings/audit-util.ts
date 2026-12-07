// 审计日志（docs/m5-contract.md §4）的动作名翻成人话、按类分组（筛选的下拉）、detail 里常见的几样写成一句话。纯函数，单元测试在 test/m5.test.ts。
import type { AuditEntry } from '../access/api'
import { generalLabel } from '../access/labels'
import type { GeneralAccess } from '../access/model'
import { t, type AppStrings } from '../strings'

type Key = keyof AppStrings

/** 约定 §4 的动作，按类排；组的几个动作名是约定里 group.* 的展开（§9） */
export const AUDIT_ACTIONS: { cat: Key; actions: [string, Key][] }[] = [
  {
    cat: 'auditCatAuth',
    actions: [
      ['auth.login', 'auditAuthLogin'],
      ['auth.login_failed', 'auditAuthLoginFailed'],
      ['auth.password_changed', 'auditAuthPasswordChanged'],
    ],
  },
  {
    cat: 'auditCatMembers',
    actions: [
      ['member.joined', 'auditMemberJoined'],
      ['member.role_changed', 'auditMemberRoleChanged'],
      ['member.removed', 'auditMemberRemoved'],
      ['invite.created', 'auditInviteCreated'],
      ['invite.revoked', 'auditInviteRevoked'],
    ],
  },
  {
    cat: 'auditCatAgents',
    actions: [
      ['agent.created', 'auditAgentCreated'],
      ['agent.updated', 'auditAgentUpdated'],
      ['agent.token_rotated', 'auditAgentTokenRotated'],
      ['agent.revoked', 'auditAgentRevoked'],
    ],
  },
  {
    cat: 'auditCatAccess',
    actions: [
      ['access.changed', 'auditAccessChanged'],
      ['group.created', 'auditGroupCreated'],
      ['group.updated', 'auditGroupUpdated'],
      ['group.deleted', 'auditGroupDeleted'],
      ['group.member_added', 'auditGroupMemberAdded'],
      ['group.member_removed', 'auditGroupMemberRemoved'],
    ],
  },
  {
    cat: 'auditCatShare',
    actions: [
      ['share.created', 'auditShareCreated'],
      ['share.revoked', 'auditShareRevoked'],
    ],
  },
  {
    cat: 'auditCatPages',
    actions: [
      ['page.trashed', 'auditPageTrashed'],
      ['page.restored', 'auditPageRestored'],
      ['page.purged', 'auditPagePurged'],
    ],
  },
  {
    cat: 'auditCatTypes',
    actions: [
      ['type.installed', 'auditTypeInstalled'],
      ['type.uninstalled', 'auditTypeUninstalled'],
    ],
  },
  {
    cat: 'auditCatSettings',
    actions: [
      ['settings.changed', 'auditSettingsChanged'],
      ['workspace.updated', 'auditWorkspaceUpdated'],
      ['workspace.exported', 'auditWorkspaceExported'],
    ],
  },
  { cat: 'auditCatAdmin', actions: [['admin.private_access', 'auditAdminPrivateAccess']] },
]

const LABELS = new Map(AUDIT_ACTIONS.flatMap((c) => c.actions))

/** 动作名 → 给人看的话；没见过的动作原样显示 */
export const actionLabel = (action: string) => {
  const k = LABELS.get(action)
  return k ? t(k) : action
}

const WS_ROLES: Record<string, Key> = { owner: 'roleOwner', admin: 'roleAdmin', editor: 'roleEditor', viewer: 'roleViewer' }
const roleText = (r: unknown) => (typeof r === 'string' && Object.hasOwn(WS_ROLES, r) ? t(WS_ROLES[r]) : String(r ?? '?'))
const FIELDS: Record<string, Key> = { content_csp_sources: 'auditFieldCsp', sample: 'auditFieldSample', types_install: 'auditFieldTypes' }

/** access.changed 的一边（before / after）：继承，或者一般访问加授权数 */
function accessSide(x: unknown): string | null {
  if (!x || typeof x !== 'object') return null
  const o = x as { inherit?: boolean; general?: string; grants?: unknown[] }
  if (o.inherit) return t('auditDetailInherit')
  if (!o.general || !['workspace', 'view', 'none'].includes(o.general)) return null
  const n = Array.isArray(o.grants) ? o.grants.length : 0
  const label = generalLabel(o.general as GeneralAccess)
  return n ? t('withDetail', { text: label, detail: t(n === 1 ? 'auditDetailGrantsOne' : 'auditDetailGrants', { n }) }) : label
}

/** detail 里常见的几样写成一句话（表格里动作下面那行小字）；别的没有，点“详情”看原样 */
export function auditSummary(e: Pick<AuditEntry, 'action' | 'detail'>): string | null {
  const d = e.detail ?? {}
  switch (e.action) {
    case 'auth.login':
      return d.method === 'oidc' || d.method === 'sso' ? t('auditDetailMethodSso') : d.method === 'password' ? t('auditDetailMethodPassword') : null
    case 'auth.login_failed':
      return typeof d.email_hash === 'string' ? t('auditDetailEmailHash', { hash: d.email_hash.slice(0, 8) }) : null
    case 'member.role_changed':
    case 'member.joined':
    case 'invite.created':
      if (d.from !== undefined && d.to !== undefined) return roleText(d.from) + ' → ' + roleText(d.to)
      return d.role !== undefined ? roleText(d.role) : null
    case 'access.changed': {
      const a = accessSide(d.before)
      const b = accessSide(d.after)
      return a && b ? a + ' → ' + b : (b ?? null)
    }
    case 'settings.changed': {
      const fields = Array.isArray(d.fields) ? (d.fields as string[]) : []
      return fields.length ? t('auditDetailFields', { fields: fields.map((f) => (Object.hasOwn(FIELDS, f) ? t(FIELDS[f]) : String(f))).join(t('listSep')) }) : null
    }
    default:
      return null
  }
}

/** 时间：今年的不写年份 */
export function auditTime(ms: number, locale: 'zh' | 'en', now = new Date()): string {
  const d = new Date(ms)
  if (isNaN(d.getTime())) return ''
  const sameYear = d.getFullYear() === now.getFullYear()
  return d.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US', { ...(sameYear ? {} : { year: 'numeric' }), month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}
