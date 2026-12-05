// runtime.js 压缩后 gzip ≤ 8 KB（docs/m1-contract.md §5 定的 6 KB，M2 加了五个能力放宽到 8 KB：docs/m2-contract.md §8 第 6 条）。现打一次（不写文件），不依赖 dist/。
import { gzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { bundle } from '../scripts/build.mjs'

const LIMIT = 8 * 1024

it('runtime.js：IIFE、压缩、gzip ≤ 8 KB，不带 import/export', async () => {
  const code: string = await bundle('runtime', { write: false })
  const gz = gzipSync(code, { level: 9 }).length
  console.log(`runtime.js: ${code.length} B, gzip ${gz} B（上限 ${LIMIT}）`)
  expect(code.length).toBeGreaterThan(1000)
  expect(gz).toBeLessThanOrEqual(LIMIT)
  expect(code.startsWith('(function(){')).toBe(true)
  expect(code).not.toMatch(/\bimport\s*[({"'`]|\bexport\s*[{*]/)
  expect(code.split('\n').length).toBeLessThan(5) // 压缩过
})
