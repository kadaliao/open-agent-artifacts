#!/usr/bin/env node
// 把 packages/type-kit/src/kit.js、kit.css 复制进每个内置类型（types/<id>/，有 type.json 的目录）。
// 类型要能单独打成 zip 安装，所以每个类型自带一份；--check 只检查拷贝和源文件一致（CI 用），不一致时列出来并以 1 退出。
// 只复制进用了 kit 的类型：types/<id>/index.html 里引用了 kit.js 或 kit.css（checklist 这种不用的不动）。
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'packages/type-kit/src')
const typesDir = join(root, 'types')
const check = process.argv.includes('--check')
const files = ['kit.js', 'kit.css']

const stale = []
for (const id of readdirSync(typesDir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name)) {
  const dir = join(typesDir, id)
  if (!existsSync(join(dir, 'type.json'))) continue
  const entry = join(dir, 'index.html')
  const html = existsSync(entry) ? readFileSync(entry, 'utf8') : ''
  if (!/kit\.(js|css)/.test(html)) continue
  for (const f of files) {
    const want = readFileSync(join(src, f))
    const at = join(dir, f)
    const have = existsSync(at) ? readFileSync(at) : null
    if (have && have.equals(want)) continue
    if (check) stale.push(`types/${id}/${f}`)
    else {
      writeFileSync(at, want)
      console.log(`copied ${f} → types/${id}/${f}`)
    }
  }
}
if (check && stale.length) {
  console.error(`type kit copies are out of date (run node scripts/type-kit.mjs):\n  ${stale.join('\n  ')}`)
  process.exit(1)
}
