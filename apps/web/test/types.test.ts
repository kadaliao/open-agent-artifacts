// 类型 M3 的纯函数（src/types/api.ts、src/types/TypeIcon.tsx）和“更多 → 能力”里的 content
import { afterAll, describe, expect, it } from 'vitest'
import { describeCapabilities } from '../src/artifact/caps'
import { setLocale } from '../src/i18n'
import { detailFrom, localized, mergeCaps, normalizeLibraryItem, typeOf, typeUnavailable } from '../src/types/util'
import { knownIcon } from '../src/types/TypeIcon'

afterAll(() => setLocale('zh', { persist: false }))

describe('localized', () => {
  it('picks the current language and falls back to the other one', () => {
    setLocale('zh', { persist: false })
    expect(localized({ zh: '清单', en: 'Checklist' })).toBe('清单')
    expect(localized({ en: 'Checklist' })).toBe('Checklist')
    setLocale('en', { persist: false })
    expect(localized({ zh: '清单', en: 'Checklist' })).toBe('Checklist')
    expect(localized({ zh: '清单', en: '' })).toBe('清单')
    expect(localized('看板')).toBe('看板')
    expect(localized(null)).toBe('')
  })
})

describe('detailFrom', () => {
  const manifest = { id: 'checklist', version: '1.0.0', content: { root: 'content/', index: 'content/checklist.json' }, capabilities: { content: {}, state: {} } }
  it('reads { type, skill, files }', () => {
    const d = detailFrom({ type: manifest, skill: '# Checklist', files: [{ path: 'index.html', size: 10 }] }, 'x')
    expect(d).toMatchObject({ id: 'checklist', version: '1.0.0', skill: '# Checklist', files: [{ path: 'index.html', size: 10 }] })
    expect(d.manifest.content?.index).toBe('content/checklist.json')
  })
  it('also reads { meta, skill_md } and a flat type.json', () => {
    expect(detailFrom({ meta: manifest, skill_md: 'hi' }, 'x')).toMatchObject({ id: 'checklist', skill: 'hi', files: [] })
    expect(detailFrom({ ...manifest, 'SKILL.md': 'flat' }, 'x')).toMatchObject({ id: 'checklist', version: '1.0.0', skill: 'flat' })
    expect(detailFrom(null, 'kanban')).toMatchObject({ id: 'kanban', version: '', skill: '' })
  })
})

describe('mergeCaps', () => {
  it('adds the type capabilities under the artifact’s own declaration', () => {
    expect(mergeCaps({ content: {}, state: {} }, { state: { rules: { 'votes/': 'own' } }, comments: {} })).toEqual({
      content: {},
      state: { rules: { 'votes/': 'own' } },
      comments: {},
    })
    expect(mergeCaps(['content', 'user'], ['state'])).toEqual({ content: {}, user: {}, state: {} })
    expect(mergeCaps(null, { user: {} })).toEqual({ user: {} })
  })
})

describe('typeOf / typeUnavailable', () => {
  it('uses ArtifactView.type, else type_id; a type_id without type means unavailable', () => {
    const ref = { id: 'checklist', version: '1.0.0', name: { zh: '清单', en: 'Checklist' }, icon: 'checklist', native: false }
    expect(typeOf({ type_id: 'checklist', type: ref })).toBe(ref)
    expect(typeOf({ type_id: 'checklist' })).toEqual({ id: 'checklist' })
    expect(typeOf({ type_id: null })).toBeNull()
    expect(typeUnavailable({ type_id: 'checklist', type: ref })).toBe(false)
    expect(typeUnavailable({ type_id: 'checklist', type: null })).toBe(true)
    expect(typeUnavailable({ type_id: 'checklist', type: { ...ref, available: false } })).toBe(true)
    expect(typeUnavailable({ type_id: null })).toBe(false)
  })
})

describe('normalizeLibraryItem', () => {
  it('takes an ArtifactView', () => {
    const x = normalizeLibraryItem({
      id: 'a1',
      title: 'Launch',
      type_id: 'checklist',
      type: { id: 'checklist', name: { zh: '清单' }, icon: 'checklist' },
      live_version: 3,
      created_by: 'u1',
      creator: { id: 'u1', name: 'Ann', kind: 'user' },
      updated_at: 1_733_000_000,
    })
    expect(x).toEqual({ id: 'a1', title: 'Launch', icon: null, type: { id: 'checklist', name: { zh: '清单' }, icon: 'checklist' }, author: { id: 'u1', name: 'Ann', kind: 'user' }, version: 3, updated_at: 1_733_000_000_000 })
  })
  it('takes a summary with only type_id, a string creator and version.seq', () => {
    const x = normalizeLibraryItem({ id: 'a2', title: '', type_id: 'kanban', created_by: 'u1', author: { id: 'a1', name: 'Claude', kind: 'agent' }, version: { seq: 2 }, updated_at: 1_733_000_000_000 })
    expect(x).toMatchObject({ type: { id: 'kanban' }, author: { name: 'Claude' }, version: 2, updated_at: 1_733_000_000_000 })
    expect(normalizeLibraryItem({ id: 'a3', title: 'Free' })).toMatchObject({ type: null, author: null, version: null, updated_at: 0 })
  })
})

describe('knownIcon', () => {
  it('knows the built-in names and a few aliases', () => {
    expect(knownIcon('checklist')).toBe('checklist')
    expect(knownIcon(' Kanban ')).toBe('kanban')
    expect(knownIcon('document')).toBe('doc')
    expect(knownIcon('vote')).toBe('poll')
    expect(knownIcon('🗳️')).toBeNull()
    expect(knownIcon('constructor')).toBeNull()
    expect(knownIcon(null)).toBeNull()
  })
})

describe('describeCapabilities: content', () => {
  it('describes content (M3) instead of calling it unknown', () => {
    setLocale('zh', { persist: false })
    const items = describeCapabilities({ content: {}, state: {}, user: {} })
    expect(items.map((c) => c.name)).toEqual(['user', 'state', 'content'])
    expect(items[2]).toMatchObject({ title: '作品的文件', text: '读作品自己的文件；有编辑权限的人在页面里改了，存成一个新版本。' })
  })
})
