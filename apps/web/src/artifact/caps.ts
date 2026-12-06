// “更多 → 能力”（docs/m2-contract.md §7）：作品的能力声明 → 只读列表，每个能力一句说明，带上具体设置
// （state 的写入规则、db 的集合和读写规则、databases 的库名、agent 交给谁、sample 能不能用）。单元测试在 test/artifact.test.ts。
import { t } from '../strings'

export interface CapItem {
  /** 声明里的名字（user、db…） */
  name: string
  /** 给人看的名字；不认识的能力是 null */
  title: string | null
  text: string
  /** 具体设置：每个集合一行、每个库一行；code：label 是名字、编号这类（等宽显示） */
  lines: { label: string; text?: string; code?: boolean }[]
  /** 现在用不了的原因（服务器没配模型、找不到 agent） */
  note?: string
}

export interface CapContext {
  /** ArtifactView.agent */
  agent?: { name: string } | null
  /** ArtifactView.features.sample */
  sample?: boolean
  /** 工作区数据库的名字（侧栏里有就有） */
  dbTitle?: (id: string) => string | null | undefined
}

// 认识的能力按这个顺序列，不认识的放最后
const ORDER = ['user', 'state', 'comments', 'assets', 'downloads', 'db', 'room', 'databases', 'agent', 'sample', 'content'] as const
type Known = (typeof ORDER)[number]

const READ = { all: 'capReadAll', own: 'capReadOwn', editors: 'capReadEditors', none: 'capReadNone' } as const
const WRITE = { all: 'capWriteAll', own: 'capWriteOwn', editors: 'capWriteEditors', none: 'capWriteNone' } as const
const STATE_WRITE = { all: 'capStateAll', own: 'capStateOwn', editors: 'capWriteEditors' } as const

/** 一条规则的说明；不认识的值照原样写出来 */
function rule(kind: 'read' | 'write' | 'state', v: unknown): string {
  const map: Record<string, Parameters<typeof t>[0]> = kind === 'read' ? READ : kind === 'write' ? WRITE : STATE_WRITE
  if (typeof v === 'string' && Object.hasOwn(map, v)) return t(map[v])
  return t('capRuleRaw', { what: t(kind === 'read' ? 'capRead' : 'capWrite'), rule: v === undefined ? '—' : JSON.stringify(v) })
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** 作品的能力声明（对象，或名字数组）→ 列表项 */
export function describeCapabilities(declared: unknown, ctx: CapContext = {}): CapItem[] {
  const o: Record<string, unknown> = Array.isArray(declared) ? Object.fromEntries(declared.map((n) => [String(n), {}])) : obj(declared)
  const names = Object.keys(o)
  const known = ORDER.filter((n) => names.includes(n))
  const unknown = names.filter((n) => !(ORDER as readonly string[]).includes(n))
  const items: CapItem[] = known.map((n) => describe(n, o[n], ctx))
  for (const n of unknown) items.push({ name: n, title: null, text: t('capUnknown'), lines: [] })
  return items
}

function describe(name: Known, v: unknown, ctx: CapContext): CapItem {
  const base = (title: Parameters<typeof t>[0], text: string): CapItem => ({ name, title: t(title), text, lines: [] })
  switch (name) {
    case 'user':
      return base('capUser', t('capUserText'))
    case 'state': {
      // 写入规则（docs/m1-contract.md §9）：每个前缀一行（按前缀排），最后是没有前缀对得上时的 write（不写是 editors）
      const s = obj(v)
      const rules = Object.entries(obj(s.rules)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      const it = base('capState', t('capStateText'))
      it.lines = rules.map(([p, r]) => (p ? { label: p, code: true, text: rule('state', r) } : { label: t('capStateAllKeys'), text: rule('state', r) }))
      if (!Object.hasOwn(obj(s.rules), '')) {
        const write = s.write == null ? t('capWriteEditors') + t('capStateDefault') : rule('state', s.write)
        it.lines.push({ label: t(rules.length ? 'capStateOtherKeys' : 'capStateAllKeys'), text: write })
      }
      return it
    }
    case 'comments':
      return base('capComments', t('capCommentsText'))
    case 'assets':
      return base('capAssets', t('capAssetsText'))
    case 'downloads':
      return base('capDownloads', t('capDownloadsText'))
    case 'db': {
      const cols = Object.entries(obj(obj(v).collections))
      if (!cols.length) return base('capDb', t('capDbNone'))
      const it = base('capDb', t('capDbText'))
      it.lines = cols.map(([col, r]) => ({ label: col, code: true, text: t('capDbRule', { read: rule('read', obj(r).read), write: rule('write', obj(r).write) }) }))
      return it
    }
    case 'room':
      return base('capRoom', t('capRoomText'))
    case 'databases': {
      const d = obj(v)
      const ids = Array.isArray(d.ids) ? d.ids.map(String) : []
      if (!ids.length) return base('capDatabases', t('capDatabasesNone'))
      const it = base('capDatabases', t(d.write === true ? 'capDatabasesWrite' : 'capDatabasesRead'))
      it.lines = ids.map((id) => {
        const title = ctx.dbTitle?.(id)?.trim()
        return title ? { label: title, text: id } : { label: id, code: true }
      })
      return it
    }
    case 'agent': {
      const named = typeof obj(v).name === 'string' ? String(obj(v).name).trim() : ''
      if (ctx.agent) return base('capAgent', t('capAgentText', { name: ctx.agent.name || 'agent' }))
      const it = base('capAgent', t('capAgentText', { name: named || 'agent' }))
      if (named) it.lines = [{ label: t('capAgentNamed', { name: named }) }]
      it.note = t('capAgentMissing')
      return it
    }
    case 'sample': {
      const it = base('capSample', t('capSampleText'))
      if (!ctx.sample) it.note = t('capSampleOff')
      return it
    }
    case 'content':
      // M3（docs/m3-contract.md §3）
      return base('capContent', t('capContentText'))
  }
}
