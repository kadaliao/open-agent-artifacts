// 文字排版（纯函数，量宽度的函数从外面给）：自动换行（中日韩逐字可断、西文按词断、超长的词按字断、
// 行首不放收尾标点）、在框里放不下时缩小字号，到下限还放不下就截断加省略号。
// 页面上用 canvas 量每个字的宽度并缓存（见 charMeasurer），排两千张便签也只是加法。

export const LINE_HEIGHT = 1.32

// 中日韩文字、全角符号：每个字单独可断
const CJK = /[⺀-鿿가-힯豈-﫿＀-￯　-〿]/
// 不放在行首的标点（跟着前一个字）
const NO_START = /[，。、；：！？）》」』】〉”’,.;:!?)\]}%…·]/

/** 把一段（不含换行）切成可断的片：西文词（含后面的空格）、单个中日韩字 */
export function tokenize(line) {
  const out = []
  let word = ''
  for (const ch of line) {
    if (CJK.test(ch) && !NO_START.test(ch)) {
      if (word) out.push(word)
      word = ''
      out.push(ch)
    } else if (NO_START.test(ch)) {
      // 标点粘在前一片后面
      if (word) word += ch
      else if (out.length) out[out.length - 1] += ch
      else word = ch
    } else if (ch === ' ' || ch === '\t') {
      word += ch === '\t' ? '  ' : ' '
      out.push(word)
      word = ''
    } else word += ch
  }
  if (word) out.push(word)
  return out
}

/**
 * 换行：measure(str, size) 给出字号 size 下的宽度。返回行（不含行尾空格）。
 * maxWidth 不是正数时不自动换行，只按 \n 分行。
 */
export function wrapText(text, maxWidth, size, measure) {
  const lines = []
  for (const para of String(text ?? '').split('\n')) {
    if (!(maxWidth > 0)) {
      lines.push(para)
      continue
    }
    let cur = ''
    let curW = 0
    const push = () => {
      lines.push(cur.replace(/\s+$/, ''))
      cur = ''
      curW = 0
    }
    for (const tok of tokenize(para)) {
      const w = measure(tok, size)
      const trimmedW = w - (tok.endsWith(' ') ? measure(tok.slice(tok.trimEnd().length), size) : 0)
      if (curW + trimmedW <= maxWidth) {
        cur += tok
        curW += w
        continue
      }
      if (cur) push()
      if (trimmedW <= maxWidth) {
        cur = tok
        curW = w
        continue
      }
      // 一个片比一行还宽：按字断
      for (const ch of tok) {
        const cw = measure(ch, size)
        if (curW + cw > maxWidth && cur) push()
        if (ch === ' ' && !cur) continue
        cur += ch
        curW += cw
      }
    }
    lines.push(cur.replace(/\s+$/, ''))
  }
  return lines
}

/** 一行截到 maxWidth 以内，截了的加 … */
export function ellipsize(line, maxWidth, size, measure) {
  if (measure(line, size) <= maxWidth) return line
  const chars = Array.from(line)
  let lo = 0
  let hi = chars.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (measure(chars.slice(0, mid).join('') + '…', size) <= maxWidth) lo = mid
    else hi = mid - 1
  }
  return chars.slice(0, lo).join('').replace(/\s+$/, '') + '…'
}

/**
 * 在 box（w × h）里放下文字：从 max 字号往下试，第一个放得下的；到 min 还放不下就用 min、截掉放不下的行、最后一行加 …
 * opts.fewerLines：小一点（最多 20%）就能少一行时用小一点的（形状里居中的短标签用，免得“正式版评 / 审”）。
 * 返回 { size, lines, overflow }。
 */
export function fitText(text, box, opts, measure) {
  const max = opts.max ?? 20
  const min = Math.min(opts.min ?? 10, max)
  const lh = opts.lineHeight ?? LINE_HEIGHT
  const w = Math.max(1, box.w)
  const h = Math.max(1, box.h)
  const s = String(text ?? '')
  if (!s) return { size: max, lines: [], overflow: false }
  // 先二分找到放得下的最大字号（字号越小行数越少、越矮，单调）
  const fits = (size) => {
    const lines = wrapText(s, w, size, measure)
    return lines.length * size * lh <= h + 0.5 ? lines : null
  }
  let best = fits(max)
  let bestSize = max
  if (!best) {
    let lo = min
    let hi = max - 1
    bestSize = min
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2)
      const lines = fits(mid)
      if (lines) {
        best = lines
        bestSize = mid
        lo = mid + 1
      } else hi = mid - 1
    }
  }
  if (best) {
    // 小一点就能少一行（比如“正式版评 / 审”）时用小一点的，最多小 20%
    if (opts.fewerLines && best.length > 1)
      for (let s2 = bestSize - 1; s2 >= Math.max(min, Math.ceil(bestSize * 0.8)); s2--) {
        const lines = wrapText(s, w, s2, measure)
        if (lines.length < best.length) return { size: s2, lines, overflow: false }
      }
    return { size: bestSize, lines: best, overflow: false }
  }
  // 最小字号也放不下：截断
  const all = wrapText(s, w, min, measure)
  const n = Math.max(1, Math.floor(h / (min * lh)))
  if (all.length <= n) return { size: min, lines: all, overflow: true }
  const lines = all.slice(0, n)
  lines[n - 1] = ellipsize(lines[n - 1] + '…', w, min, measure)
  if (lines[n - 1].endsWith('……')) lines[n - 1] = lines[n - 1].slice(0, -1)
  return { size: min, lines, overflow: true }
}

/**
 * 量宽度：measureChar(ch, weight) 给出 100px 下一个字的宽度（页面上用 canvas 量），这里缓存每个字，
 * 返回 measure(str, size, weight)。忽略字距调整（白板上看不出来），换来两千张便签的排版只是加法。
 */
export function charMeasurer(measureChar) {
  const cache = new Map()
  return (str, size, weight = 400) => {
    let m = cache.get(weight)
    if (!m) cache.set(weight, (m = new Map()))
    let w = 0
    for (const ch of String(str)) {
      let c = m.get(ch)
      if (c === undefined) m.set(ch, (c = measureChar(ch, weight)))
      w += c
    }
    return (w * size) / 100
  }
}
