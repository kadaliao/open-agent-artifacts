// 作品页面的纯函数（src/artifact/util.ts）和“更多 → 能力”的列表（src/artifact/caps.ts）
import { afterAll, describe, expect, it } from 'vitest'
import { describeCapabilities } from '../src/artifact/caps'
import { anchorSummary, errorReport, fullOf, fullPath, groupVersions, importType, requestOf, threadAnchorLabel, ticketFresh, titleFromFile, toMs, versionLabel, viewersOf } from '../src/artifact/util'
import { setLocale } from '../src/i18n'

describe('toMs', () => {
  it('keeps milliseconds and converts seconds', () => {
    expect(toMs(1_733_000_000_000)).toBe(1_733_000_000_000)
    expect(toMs(1_733_000_000)).toBe(1_733_000_000_000)
    expect(toMs(0)).toBe(0)
    expect(toMs(null)).toBe(0)
  })
})

describe('versionLabel', () => {
  const ago = (ms: number) => `ago(${ms})`
  it('seq · author · when', () => {
    expect(versionLabel({ seq: 3, created_at: 1_000_000_000_000, author: { id: 'a', name: 'Claude', kind: 'agent' } }, ago)).toBe('v3 · Claude · ago(1000000000000)')
  })
  it('seconds timestamps are converted before formatting', () => {
    expect(versionLabel({ seq: 1, created_at: 1_700_000_000 }, ago)).toBe('v1 · ago(1700000000000)')
  })
  it('missing author / time are skipped', () => {
    expect(versionLabel({ seq: 7 }, ago)).toBe('v7')
    expect(versionLabel({ seq: 2, author: { name: '  ' } }, ago)).toBe('v2')
  })
  it('works with the real relative-time formatter', async () => {
    const { fmtAgo, setLocale } = await import('../src/i18n')
    setLocale('zh', { persist: false })
    expect(versionLabel({ seq: 3, created_at: Date.now() - 2 * 60_000, author: { name: 'Claude' } }, fmtAgo)).toBe('v3 · Claude · 2分钟前')
    setLocale('en', { persist: false })
    expect(versionLabel({ seq: 3, created_at: Date.now() - 5_000, author: { name: 'Claude' } }, fmtAgo)).toBe('v3 · Claude · just now')
  })
})

describe('anchorSummary', () => {
  it('null / empty → null', () => {
    expect(anchorSummary(null)).toBeNull()
    expect(anchorSummary(undefined)).toBeNull()
    expect(anchorSummary('   ')).toBeNull()
    expect(anchorSummary({})).toBeNull()
  })
  it('strings are flattened to one line', () => {
    expect(anchorSummary('第 3 张\n  卡片')).toBe('第 3 张 卡片')
  })
  it('prefers human-readable fields', () => {
    expect(anchorSummary({ selector: '#c3', label: '第三张卡片' })).toBe('第三张卡片')
    expect(anchorSummary({ x: 1, quote: 'hello\nworld' })).toBe('hello world')
  })
  it('falls back to compact JSON', () => {
    expect(anchorSummary({ x: 10, y: 20 })).toBe('{"x":10,"y":20}')
    expect(anchorSummary([1, 2])).toBe('[1,2]')
    expect(anchorSummary(42)).toBe('42')
  })
  it('clips long values', () => {
    const s = anchorSummary({ path: 'a'.repeat(200) }, 20)!
    expect(Array.from(s)).toHaveLength(20)
    expect(s.endsWith('…')).toBe(true)
    expect(anchorSummary('汉'.repeat(30), 10)).toBe('汉'.repeat(9) + '…')
  })
})

describe('ticketFresh', () => {
  const now = 1_733_000_000_000
  it('needs more than the margin left', () => {
    expect(ticketFresh({ expires_at: now + 10 * 60_000 }, now)).toBe(true)
    expect(ticketFresh({ expires_at: now + 60_000 }, now)).toBe(false)
    expect(ticketFresh({ expires_at: now - 1 }, now)).toBe(false)
    expect(ticketFresh(null, now)).toBe(false)
  })
  it('accepts seconds', () => {
    expect(ticketFresh({ expires_at: now / 1000 + 3600 }, now)).toBe(true)
    expect(ticketFresh({ expires_at: now / 1000 + 30 }, now)).toBe(false)
  })
})

describe('errorReport', () => {
  it('numbers errors, folds duplicates, drops the repeated first stack line', () => {
    const text = errorReport('Header', [
      { message: 'TypeError: x is undefined', stack: 'TypeError: x is undefined\n    at draw (index.html:12:3)\n    at main (index.html:40:1)' },
      { message: 'TypeError: x is undefined', stack: 'TypeError: x is undefined\n    at draw (index.html:12:3)\n    at main (index.html:40:1)' },
      { message: 'Refused to load https://evil.example/x.js' },
    ])
    expect(text).toBe(
      ['Header', '1. TypeError: x is undefined (×2)', '   at draw (index.html:12:3)', '   at main (index.html:40:1)', '2. Refused to load https://evil.example/x.js'].join('\n'),
    )
  })
})

describe('importType / titleFromFile', () => {
  it('zip and html by name or type', () => {
    expect(importType({ name: 'site.zip' })).toBe('application/zip')
    expect(importType({ name: 'x', type: 'application/x-zip-compressed' })).toBe('application/zip')
    expect(importType({ name: 'Page.HTML' })).toBe('text/html')
    expect(importType({ name: 'a.htm', type: '' })).toBe('text/html')
    expect(importType({ name: 'notes.md', type: 'text/markdown' })).toBeNull()
  })
  it('title is the file name without extension', () => {
    expect(titleFromFile('投票.html')).toBe('投票')
    expect(titleFromFile('C:\\x\\site.zip')).toBe('site')
    expect(titleFromFile('a.b.htm')).toBe('a.b')
  })
})

describe('full-screen route', () => {
  it('round-trips', () => {
    expect(fullPath('abc')).toBe('/p/abc/full')
    expect(fullPath('abc', 2)).toBe('/p/abc/full?version=2')
    expect(fullOf('/p/abc/full')).toEqual({ id: 'abc', version: null })
    expect(fullOf('/p/abc/full?version=2')).toEqual({ id: 'abc', version: 2 })
    expect(fullOf('/p/abc')).toBeNull()
    expect(fullOf('/p/abc/fuller')).toBeNull()
  })
})

describe('page requests in the comments (requestOf / threadAnchorLabel)', () => {
  it('recognises request anchors and returns their data', () => {
    expect(requestOf({ data: { kind: 'request', data: { color: 'blue' } } })).toEqual({ data: { color: 'blue' } })
    expect(requestOf({ data: { kind: 'request' } })).toEqual({ data: null })
    expect(requestOf({ data: { kind: 'note', data: 1 } })).toBeNull()
    expect(requestOf({ data: 'request' })).toBeNull()
    expect(requestOf(null)).toBeNull()
    expect(requestOf({ start: 'x' })).toBeNull()
  })
  it('a request shows the summary of its data (nothing without data); other anchors as before', () => {
    expect(threadAnchorLabel({ data: { kind: 'request', data: { color: 'blue' } } })).toBe('{"color":"blue"}')
    expect(threadAnchorLabel({ data: { kind: 'request', data: { label: '第 3 行' } } })).toBe('第 3 行')
    expect(threadAnchorLabel({ data: { kind: 'request', data: null } })).toBeNull()
    expect(threadAnchorLabel({ data: { label: '第三张卡片', selector: '#c3' } })).toBe('第三张卡片')
    expect(threadAnchorLabel(null)).toBeNull()
  })
})

describe('viewersOf', () => {
  const p = (id: string, name: string, kind = 'user') => ({ conn: id + Math.random(), person: { id, name, kind } })
  it('one entry per person, without me, in join order', () => {
    const peers = [p('u2', 'Bob'), p('u1', 'Me'), p('u3', 'Cat'), p('u2', 'Bob'), p('u1', 'Me'), p('a1', 'Claude', 'agent')]
    expect(viewersOf(peers, 'u1').map((x) => x.name)).toEqual(['Bob', 'Cat', 'Claude'])
  })
  it('an agent with the same id as me is someone else; empty ids are skipped', () => {
    expect(viewersOf([p('u1', 'Bot', 'agent'), p('', 'Nobody')], 'u1').map((x) => x.name)).toEqual(['Bot'])
  })
})

describe('describeCapabilities', () => {
  afterAll(() => setLocale('zh', { persist: false }))
  const declared = {
    sample: {},
    user: {},
    db: { collections: { signups: { read: 'all', write: 'own' }, config: { read: 'editors', write: 'none' }, odd: { read: 'sometimes' } } },
    telepathy: {},
    databases: { ids: ['db1', 'db2'], write: true },
    agent: { name: 'Claude' },
    room: {},
  }
  it('known capabilities first in a fixed order, unknown ones last', () => {
    setLocale('zh', { persist: false })
    expect(describeCapabilities(declared).map((c) => c.name)).toEqual(['user', 'db', 'room', 'databases', 'agent', 'sample', 'telepathy'])
    expect(describeCapabilities(['state', 'user']).map((c) => c.name)).toEqual(['user', 'state'])
    expect(describeCapabilities(null)).toEqual([])
  })
  it('spells out collections, databases, the agent and whether sample works (zh)', () => {
    setLocale('zh', { persist: false })
    const items = describeCapabilities(declared, { agent: { name: 'Claude' }, sample: false, dbTitle: (id) => (id === 'db1' ? '任务库' : null) })
    const by = (n: string) => items.find((c) => c.name === n)!
    expect(by('db').lines).toEqual([
      { label: 'signups', code: true, text: '能看作品的人都能读；谁都能新建，只能改、删自己建的' },
      { label: 'config', code: true, text: '有编辑权限的人才能读；页面不能写' },
      { label: 'odd', code: true, text: '读："sometimes"；写：—' },
    ])
    expect(by('databases').text).toContain('读写')
    expect(by('databases').lines).toEqual([{ label: '任务库', text: 'db1' }, { label: 'db2', code: true }])
    expect(by('agent').text).toContain('Claude')
    expect(by('agent').note).toBeUndefined()
    expect(by('sample').note).toBe('服务器没配置模型，现在用不了。')
    expect(by('telepathy')).toMatchObject({ title: null, text: '这个版本的网页不认识这个能力。' })
    // 找不到 agent：写出指定的名字和用不了的原因
    const missing = describeCapabilities({ agent: { name: 'Claude' } }, { agent: null })[0]
    expect(missing.lines).toEqual([{ label: '指定的 agent：Claude' }])
    expect(missing.note).toBe('现在找不到能接请求的 agent，页面里用不了。')
    expect(describeCapabilities({ db: {} })[0].text).toBe('没有列出集合，页面读写不了。')
  })
  it('state: write rules per key prefix, then the default for other keys (zh)', () => {
    setLocale('zh', { persist: false })
    const one = (d: unknown) => describeCapabilities({ state: d })[0]
    expect(one({}).lines).toEqual([{ label: '所有键', text: '有编辑权限的人才能写（默认）' }])
    expect(describeCapabilities(['state'])[0].lines).toEqual([{ label: '所有键', text: '有编辑权限的人才能写（默认）' }])
    expect(one({ write: 'all' }).lines).toEqual([{ label: '所有键', text: '能看作品的人都能写' }])
    expect(one({ rules: { 'votes/': 'own', 'chat/': 'all' } }).lines).toEqual([
      { label: 'chat/', code: true, text: '能看作品的人都能写' },
      { label: 'votes/', code: true, text: '谁都能新建，只能改、删自己建的键' },
      { label: '其他键', text: '有编辑权限的人才能写（默认）' },
    ])
    // "" 覆盖全部：不再有“其他键”；不认识的规则照原样写出来
    expect(one({ write: 'editors', rules: { '': 'own' } }).lines).toEqual([{ label: '所有键', text: '谁都能新建，只能改、删自己建的键' }])
    expect(one({ write: 'nobody' }).lines).toEqual([{ label: '所有键', text: '写："nobody"' }])
  })
  it('English', () => {
    setLocale('en', { persist: false })
    expect(describeCapabilities({ state: { rules: { 'votes/': 'own' } } })[0].lines).toEqual([
      { label: 'votes/', code: true, text: 'anyone can create keys, but only change or delete their own' },
      { label: 'Other keys', text: 'only editors can write (default)' },
    ])
    const items = describeCapabilities(declared, { agent: { name: 'Claude' }, sample: true })
    expect(items.find((c) => c.name === 'db')!.lines[0].text).toBe('anyone who can see the artifact can read; anyone can add rows, but only change or delete their own')
    expect(items.find((c) => c.name === 'room')!.title).toBe('Who’s here')
    expect(items.find((c) => c.name === 'sample')!.note).toBeUndefined()
    expect(items.find((c) => c.name === 'databases')!.text).toMatch(/^Reads and writes/)
  })
})

describe('groupVersions（docs/m4-contract.md §2.2）', () => {
  const ann = { id: 'u1', name: 'Ann', kind: 'user' }
  const bob = { id: 'u2', name: 'Bob', kind: 'user' }
  const min = 60_000
  const T = 1_765_000_000_000
  // 从新到旧
  const v = (seq: number, at: number, author: typeof ann | null = ann, label: string | null = null) => ({ seq, created_at: T + at * min, author, label })
  const shape = (rows: ReturnType<typeof groupVersions>) => rows.map((r) => (r.kind === 'one' ? r.v.seq : r.items.map((x) => x.seq)))

  it('同一个人、没有 label、相邻间隔 ≤ 10 分钟的连续版本折成一串；最新版、正在看的版单独一行', () => {
    const list = [v(9, 40), v(8, 39), v(7, 38), v(6, 30), v(5, 12), v(4, 11, bob), v(3, 10, bob), v(2, 9, ann, '评审前'), v(1, 0)]
    expect(shape(groupVersions(list, [9]))).toEqual([9, [8, 7, 6], 5, [4, 3], 2, 1])
    // 6 → 5 隔了 18 分钟，断开；5 自己一个不成串
    expect(shape(groupVersions(list, [9, 7]))).toEqual([9, 8, 7, 6, 5, [4, 3], 2, 1])
  })
  it('没有作者的版本不折；空列表', () => {
    expect(shape(groupVersions([v(3, 2, null), v(2, 1, null), v(1, 0, null)]))).toEqual([3, 2, 1])
    expect(groupVersions([])).toEqual([])
  })
  it('一串的 key 是两头的版本号', () => {
    const rows = groupVersions([v(5, 4), v(4, 3), v(3, 2)])
    expect(rows).toEqual([{ kind: 'run', key: '5-3', items: [v(5, 4), v(4, 3), v(3, 2)] }])
  })
})
