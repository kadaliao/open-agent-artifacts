// 给 agent 看的能力说明（crates/oad-mcp/src/guide/capabilities.*.md 里的“oaa.d.ts”一节）是 src/oaa.d.ts 的精简版。
// 这里检查两边没走样：说明里每个接口的每个成员，在真的类型文件的同名接口里都有。
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const dts = readFileSync(resolve(here, '../src/oaa.d.ts'), 'utf8')
const guideDir = resolve(here, '../../../crates/oad-mcp/src/guide')

/** 去掉注释，取出 `interface 名字 [extends …] { … }` 的成员名。 */
function interfaces(src: string): Map<string, Set<string>> {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  const out = new Map<string, Set<string>>()
  const re = /interface\s+(\w+)[^{]*\{/g
  for (let m = re.exec(code); m; m = re.exec(code)) {
    let depth = 1
    let i = re.lastIndex
    const start = i
    while (depth > 0 && i < code.length) {
      if (code[i] === '{') depth++
      else if (code[i] === '}') depth--
      i++
    }
    const body = code.slice(start, i - 1)
    // 只看最外层的成员：把里面嵌套的 {…} 先抹掉
    let flat = body
    for (let prev = ''; prev !== flat; ) {
      prev = flat
      flat = flat.replace(/\{[^{}]*\}/g, 'OBJ')
    }
    const names = new Set<string>()
    for (const line of flat.split(/[\n;]/)) {
      const n = /^\s*(?:readonly\s+)?(\w+)\??\s*[(:<]/.exec(line)
      if (n) names.add(n[1])
    }
    out.set(m[1], names)
  }
  return out
}

function guideTypes(file: string): string {
  const md = readFileSync(resolve(guideDir, file), 'utf8')
  const sec = md.split(/^## oaa\.d\.ts\s*$/m)[1]
  expect(sec, `${file} 里没有“## oaa.d.ts”一节`).toBeTruthy()
  const block = /```ts\n([\s\S]*?)```/.exec(sec!)
  expect(block, `${file} 的 oaa.d.ts 一节没有 ts 代码块`).toBeTruthy()
  return block![1]
}

const real = interfaces(dts)

describe('能力说明和 oaa.d.ts 一致', () => {
  for (const file of ['capabilities.zh.md', 'capabilities.en.md']) {
    it(file, () => {
      const guide = interfaces(guideTypes(file))
      expect(guide.size).toBeGreaterThan(5)
      for (const [name, members] of guide) {
        const r = real.get(name)
        expect(r, `oaa.d.ts 里没有 interface ${name}`).toBeTruthy()
        for (const m of members) expect(r!.has(m), `${name}.${m} 在 oaa.d.ts 里没有`).toBe(true)
      }
      // 反过来：真的能力接口的方法，说明里也都写了（Oaa 本身和错误类型除外）
      for (const [name, members] of real) {
        if (!name.endsWith('Cap')) continue
        const g = guide.get(name)
        expect(g, `说明里没有 interface ${name}`).toBeTruthy()
        for (const m of members) expect(g!.has(m), `说明里的 ${name} 少了 ${m}`).toBe(true)
      }
    })
  }
})
