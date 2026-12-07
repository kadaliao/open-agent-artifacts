// 英文界面的文字：不混进全角标点；带数量的句子有单数（1 个时用 xxxOne）；拼出来的“标签：值”“文字（补充）”按语言用对标点。
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { editorStringsEn as editorEn } from '@open-agent-artifacts/editor'
import { setLocale } from '../src/i18n'
import { auditSummary } from '../src/settings/audit-util'
import { en, t, zh } from '../src/strings'

const FULL_WIDTH = /[：（），。；！？、【】《》]/

let errText: typeof import('../src/settings/flash').errText
let ApiError: typeof import('../src/api').ApiError

beforeAll(async () => {
  // settings/flash.tsx 经 src/api.ts 引到 token.ts，加载时要读 location：给个假的浏览器环境（同 m5.test.ts）
  vi.stubGlobal('location', { origin: 'http://localhost', protocol: 'http:', host: 'localhost', pathname: '/', search: '', hash: '' })
  vi.stubGlobal('history', { state: null, replaceState() {} })
  vi.stubGlobal('window', { parent: undefined, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) })
  ;({ errText } = await import('../src/settings/flash'))
  ;({ ApiError } = await import('../src/api'))
})
afterAll(() => vi.unstubAllGlobals())

afterEach(() => {
  setLocale('zh')
})

describe('英文表', () => {
  it('网页和编辑器的英文表里没有全角标点', () => {
    for (const [table, name] of [
      [en, 'web'],
      [editorEn, 'editor'],
    ] as const)
      for (const [k, v] of Object.entries(table)) expect(v, `${name}.${k}`).not.toMatch(FULL_WIDTH)
  })

  it('带数量的句子都有单数（1 个时用）', () => {
    // 不用分单复数的：数量后面没有名词，或者至少是 2（“{n} people here” 把自己也算进去）
    const noNoun = new Set(['moreHits', 'editingNow'])
    const one: Record<string, string> = { suggestionsCount: 'suggestionsOne' }
    const table = en as Record<string, string>
    for (const [k, v] of Object.entries(table)) {
      if (!v.includes('{n}') || noNoun.has(k)) continue
      const single = one[k] ?? `${k}One`
      expect(table[single], `${k} 缺 ${single}`).toBeTruthy()
      expect(table[single], single).not.toContain('{n}')
      expect((zh as Record<string, string>)[single], `zh.${single}`).toBeTruthy()
    }
  })
})

describe('拼出来的句子', () => {
  it('英文：标签后面是半角冒号加空格，补充说明用半角括号', () => {
    setLocale('en')
    expect(t('lastUsed') + t('colon') + t('never')).toBe('Last used: Never')
    expect(t('withDetail', { text: t('webhookError'), detail: 'HTTP 503' })).toBe(`${en.webhookError} (HTTP 503)`)
    expect(errText(new ApiError(404, 'not_found', 'gone'))).toBe(`${en.error} (404)`)
    const one = auditSummary({ action: 'access.changed', detail: { before: { general: 'workspace', grants: [{}] }, after: { inherit: true } } })
    expect(one).toContain('(1 grant)')
    expect(one).not.toMatch(FULL_WIDTH)
    const two = auditSummary({ action: 'access.changed', detail: { before: { general: 'workspace', grants: [{}, {}] }, after: { inherit: true } } })
    expect(two).toContain('(2 grants)')
  })

  it('中文照旧用全角', () => {
    setLocale('zh')
    expect(t('lastUsed') + t('colon')).toBe('最后使用：')
    expect(errText(new ApiError(404, 'not_found', 'gone'))).toBe('出错了（404）')
    expect(auditSummary({ action: 'access.changed', detail: { before: { general: 'workspace', grants: [{}] }, after: { inherit: true } } })).toBe('工作区成员（1 项授权） → 继承上级')
  })
})
