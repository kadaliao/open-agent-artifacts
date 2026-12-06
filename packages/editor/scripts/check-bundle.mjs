// 检查 dist：y-prosemirror 打进来了，而且是打过补丁的（patches/y-prosemirror@1.3.7.patch）。
// npm 上的原版有个问题：选中的原子块被别人删了，编辑器停在旧内容上，之后把旧内容写回去。用这个包的人装的是原版，
// 所以修复要跟着产物走；它引用的 prosemirror-* 要换成 @tiptap/pm 的同名入口，和 Tiptap 用同一份。
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dist = new URL('../dist/', import.meta.url).pathname
const files = []
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name)
    if (e.isDirectory()) walk(p)
    else if (p.endsWith('.js')) files.push(p)
  }
}
walk(dist)

const problems = []
let patched = 0
let guarded = 0
for (const f of files) {
  const s = readFileSync(f, 'utf8')
  const bad = s.match(/from\s*["'](y-prosemirror|prosemirror-(model|state|view|transform))["']/g)
  if (bad) problems.push(`${f.slice(dist.length)}：还在引用 ${[...new Set(bad)].join('、')}`)
  if (/isSelectable\(node\)\s*\?\s*NodeSelection\S*\.create\(tr\.doc, \$anchor\.pos\)\s*:\s*Selection\S*\.near\(\$anchor\)/.test(s)) patched++
  if (/try\s*\{\s*restoreRelativeSelection\(tr, this\.beforeTransactionSelection, this\);?\s*\}\s*catch/.test(s)) guarded++
}
if (patched !== 1) problems.push(`打过补丁的 restoreRelativeSelection 应该正好一份，找到 ${patched} 份`)
if (guarded !== 1) problems.push(`_typeChanged 里包了 try 的 restoreRelativeSelection 应该正好一份，找到 ${guarded} 份`)

if (problems.length) {
  console.error('dist 里的 y-prosemirror 不对：\n- ' + problems.join('\n- '))
  process.exit(1)
}
console.log('dist：y-prosemirror 打进来了，带补丁，prosemirror 用 @tiptap/pm 的')
