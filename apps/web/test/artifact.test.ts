// 作品页面的纯函数（src/artifact/util.ts）
import { describe, expect, it } from 'vitest'
import { anchorSummary, errorReport, fullOf, fullPath, importType, ticketFresh, titleFromFile, toMs, versionLabel } from '../src/artifact/util'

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
