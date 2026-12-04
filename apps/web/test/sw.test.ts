// public/sw.js 的 fetch 处理：作品的内容（/c/）和运行时（/_oaa/）一律不接手（不 respondWith，也就不进缓存），
// 别的照旧。浏览器里的那一遍在 e2e-mock/artifacts.spec.ts（service worker 一节）。
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

const src = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')

function load() {
  const handlers: Record<string, (e: unknown) => void> = {}
  const self = { location: { origin: 'https://docs.example.com' }, addEventListener: (t: string, f: (e: unknown) => void) => (handlers[t] = f), skipWaiting: vi.fn(), clients: { claim: vi.fn() } }
  const cache = { match: vi.fn(async () => undefined), put: vi.fn(), keys: vi.fn(async () => []), addAll: vi.fn(async () => {}), delete: vi.fn() }
  const caches = { open: vi.fn(async () => cache), keys: vi.fn(async () => []), delete: vi.fn() }
  const fetchFn = vi.fn(async () => ({ ok: true, type: 'basic', clone: () => ({}) }))
  new Function('self', 'caches', 'fetch', src)(self, caches, fetchFn)
  /** 发一个 fetch 事件，返回 service worker 有没有接手 */
  const handle = (path: string, o: { mode?: string; method?: string; destination?: string; origin?: string } = {}) => {
    const respondWith = vi.fn()
    handlers.fetch({ request: { url: (o.origin ?? 'https://docs.example.com') + path, method: o.method ?? 'GET', mode: o.mode ?? 'cors', destination: o.destination ?? '' }, respondWith })
    return respondWith.mock.calls.length > 0
  }
  return { handle, src }
}

describe('sw.js', () => {
  it('bumped the cache version', () => {
    expect(src).toMatch(/const VERSION = 'v3'/)
  })
  it('leaves artifact content and the runtime alone (also iframe navigations)', () => {
    const { handle } = load()
    expect(handle('/c/art.1.u1.9.sig/index.html', { mode: 'navigate', destination: 'iframe' })).toBe(false)
    expect(handle('/c/art.1.u1.9.sig/', { mode: 'navigate', destination: 'document' })).toBe(false)
    expect(handle('/c/art.1.u1.9.sig/data.json')).toBe(false)
    expect(handle('/c/art.1.u1.9.sig/__oaa/runtime.js', { destination: 'script' })).toBe(false)
    expect(handle('/c/art.1.u1.9.sig/logo.png', { destination: 'image' })).toBe(false)
    expect(handle('/_oaa/runtime.js', { destination: 'script' })).toBe(false)
    expect(handle('/_oaa/host.js', { destination: 'script' })).toBe(false)
  })
  it('still handles the app shell, assets and cached API reads', () => {
    const { handle } = load()
    expect(handle('/p/abc', { mode: 'navigate', destination: 'document' })).toBe(true)
    expect(handle('/assets/index-abc.js')).toBe(true)
    expect(handle('/api/v1/me')).toBe(true)
    expect(handle('/icon.svg')).toBe(true)
    // 不缓存的：写、作品接口、公开分享页、别的源
    expect(handle('/api/v1/artifacts/a1/ticket')).toBe(false)
    expect(handle('/api/v1/artifacts/a1/state/k', { method: 'PUT' })).toBe(false)
    expect(handle('/s/tok', { mode: 'navigate' })).toBe(false)
    expect(handle('/x', { mode: 'navigate', origin: 'https://usercontent.example.com' })).toBe(false)
  })
})
