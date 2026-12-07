#!/usr/bin/env node
// 检查仓库里所有 Markdown 的链接：相对链接指向的文件或目录要存在，带 #锚点 的要在目标 md 里找得到对应的标题；
// 指向本仓库 main 分支的绝对地址（github.com/kadaliao/open-agent-artifacts/blob|tree/main/…、raw.githubusercontent.com/…/main/…）
// 换成本地路径照样检查。别的外部地址不联网，不查。
//
//   node scripts/check-md-links.mjs            有坏链接时列出“文件:行号”，退出码 1
//   node scripts/check-md-links.mjs --strict   还没拍的图（docs/assets/SHOTS.md 里列着、文件还没有）也算坏链接
//
// 不查的：vendor/ 下的文件；代码块和行内代码里的东西；mailto:、tel:、data: 之类。
// 锚点按 GitHub 的规则从标题算：转小写，去掉标点和符号（保留字母、数字、空格、- 和 _），空格换成 -，重名的依次加 -1、-2。
// 另外认 <a id="…"> / <a name="…">。

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, normalize, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = 'kadaliao/open-agent-artifacts'
const STRICT = process.argv.includes('--strict')
const SHOTS = 'docs/assets/SHOTS.md'

/** 本仓库 main 分支的绝对地址 → 仓库里的相对路径；不是的返回 null */
function repoPath(url) {
  const m =
    url.match(new RegExp(`^https://github\\.com/${REPO}/(?:blob|tree)/main/([^?#]*)(\\?[^#]*)?(#.*)?$`)) ??
    url.match(new RegExp(`^https://raw\\.githubusercontent\\.com/${REPO}/main/([^?#]*)(\\?[^#]*)?(#.*)?$`))
  if (!m) return null
  return { path: decodeURIComponent(m[1]), hash: m[3] ? m[3].slice(1) : '' }
}

/** 去掉代码块和行内代码（换成等长的空白，行号不变） */
function stripCode(text) {
  const lines = text.split('\n')
  let fence = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})/)
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && line.trim() === m[1]) fence = null
      lines[i] = ''
      continue
    }
    if (m) {
      fence = m[1]
      lines[i] = ''
      continue
    }
    // 行内代码：成对的反引号串
    lines[i] = line.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (s) => ' '.repeat(s.length))
  }
  return lines.join('\n')
}

/** GitHub 的标题锚点（github-slugger 的做法） */
function slug(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\p{Pc} -]/gu, '')
    .replace(/ /g, '-')
}

/** 标题的显示文字：去掉行内 Markdown */
function headingText(raw) {
  // 行内代码里的字原样算（`<oaa-artifact>` 渲染出来就是这几个字），代码外面的 HTML 标签、链接、强调去掉
  return raw
    .replace(/\s+#+\s*$/, '') // 结尾的 #
    .split(/(`+[^`]*?`+)/)
    .map((part, i) =>
      i % 2
        ? part.replace(/^`+|`+$/g, '')
        : part
            .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/<[^>]+>/g, '')
            .replace(/(\*\*|__)(.*?)\1/g, '$2')
            .replace(/(^|\W)[*_]([^*_]+)[*_](?=\W|$)/g, '$1$2'),
    )
    .join('')
    .trim()
}

const anchorCache = new Map()
/** 一个 md 文件里所有的锚点 */
function anchorsOf(file) {
  if (anchorCache.has(file)) return anchorCache.get(file)
  const set = new Set()
  const text = readFileSync(file, 'utf8')
  const plain = stripCode(text)
  const seen = new Map()
  const lines = text.split('\n')
  const plainLines = plain.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (plainLines[i] === '' && lines[i] !== '') continue // 代码块里
    let h = null
    const atx = lines[i].match(/^\s{0,3}#{1,6}\s+(.*)$/)
    if (atx) h = atx[1]
    else if (i + 1 < lines.length && lines[i].trim() && /^\s{0,3}(=+|-+)\s*$/.test(lines[i + 1]) && !/^\s*[-*|>]/.test(lines[i])) {
      // setext 标题（下一行是 === 或 ---）；表格分隔行、列表不算
      if (!/\|/.test(lines[i + 1])) h = lines[i]
    }
    if (h !== null) {
      const base = slug(headingText(h))
      const n = seen.get(base) ?? 0
      seen.set(base, n + 1)
      set.add(n === 0 ? base : `${base}-${n}`)
    }
  }
  for (const m of text.matchAll(/<a\s+(?:[^>]*\s)?(?:id|name)="([^"]+)"/g)) set.add(m[1])
  anchorCache.set(file, set)
  return set
}

/** 一个文件里所有的链接：[{ url, line }] */
function linksOf(text) {
  const out = []
  const plain = stripCode(text)
  const lines = plain.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // [text](url "title") / ![alt](url)；url 可以用 <> 包起来
    for (const m of line.matchAll(/!?\[(?:[^\[\]]|\[[^\]]*\])*\]\(\s*(<[^>]*>|[^\s)]*(?:\([^\s)]*\)[^\s)]*)*)(?:\s+"[^"]*"|\s+'[^']*')?\s*\)/g)) {
      let url = m[1]
      if (url.startsWith('<')) url = url.slice(1, -1)
      out.push({ url, line: i + 1 })
    }
    // 引用式定义 [id]: url
    const def = line.match(/^\s{0,3}\[[^\]]+\]:\s*(\S+)/)
    if (def) out.push({ url: def[1], line: i + 1 })
    // HTML 的 src / href
    for (const m of line.matchAll(/<(?:img|a|source|video)\b[^>]*?\s(?:src|href)="([^"]*)"/g)) out.push({ url: m[1], line: i + 1 })
  }
  return out
}

/** 待拍的图：SHOTS.md 里提到的 docs/assets/ 下的文件名，连同中文版（扩展名前加 -zh，清单里说好了每张都有） */
function pendingShots() {
  const set = new Set()
  if (!existsSync(join(ROOT, SHOTS))) return set
  for (const m of readFileSync(join(ROOT, SHOTS), 'utf8').matchAll(/`([\w.-]+)\.(jpg|jpeg|png|gif|webp|mp4)`/g)) {
    set.add(`docs/assets/${m[1]}.${m[2]}`)
    if (!m[1].endsWith('-zh')) set.add(`docs/assets/${m[1]}-zh.${m[2]}`)
  }
  return set
}

function main() {
  const files = execFileSync('git', ['ls-files', '-z', '--', '*.md'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter((f) => f && !f.startsWith('vendor/') && existsSync(join(ROOT, f)))
  const pending = pendingShots()
  const errors = []
  const waiting = []
  let checked = 0

  for (const file of files) {
    const abs = join(ROOT, file)
    const text = readFileSync(abs, 'utf8')
    for (const { url, line } of linksOf(text)) {
      if (!url || /^(mailto|tel|data|javascript):/i.test(url)) continue
      let target, hash
      const repo = repoPath(url)
      if (repo) {
        target = join(ROOT, repo.path)
        hash = repo.hash
      } else if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//')) {
        continue // 别的外部地址
      } else if (url.startsWith('#')) {
        target = abs
        hash = url.slice(1)
      } else {
        const [pathPart, ...rest] = url.split('#')
        hash = rest.join('#')
        const p = decodeURIComponent(pathPart.split('?')[0])
        target = p.startsWith('/') ? join(ROOT, p) : join(dirname(abs), p)
      }
      checked++
      const rel = relative(ROOT, normalize(target)).split('\\').join('/')
      const where = `${file}:${line}`
      if (rel.startsWith('..')) {
        errors.push(`${where}: ${url} → 指到仓库外面`)
        continue
      }
      if (!existsSync(target)) {
        if (pending.has(rel) && !STRICT) waiting.push(`${where}: ${rel}`)
        else errors.push(`${where}: ${url} → ${rel} 不存在`)
        continue
      }
      if (hash) {
        if (statSync(target).isDirectory() || !target.endsWith('.md')) continue
        const want = decodeURIComponent(hash)
        if (!anchorsOf(target).has(want)) errors.push(`${where}: ${url} → ${rel} 里没有锚点 #${want}`)
      }
    }
  }

  if (waiting.length) {
    console.log(`还没拍的图（${SHOTS} 里列着），先不算错，--strict 时算：`)
    for (const w of waiting) console.log(`  ${w}`)
  }
  if (errors.length) {
    console.error(`${errors.length} 个坏链接：`)
    for (const e of errors) console.error(`  ${e}`)
    process.exit(1)
  }
  console.log(`${files.length} 个 Markdown 文件，${checked} 个链接，都没问题。`)
}

main()
