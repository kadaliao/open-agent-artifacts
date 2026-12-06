// 白板的配色：一份 JS 数据，屏幕上生成 CSS 变量（亮暗跟着 data-theme 切换，不用重画），导出时直接用亮色的十六进制值。
// 便签用柔和的纸色（像 FigJam），形状是同色系的浅底 + 深一点的描边，文字和连线用“墨色”。

export const COLORS = ['yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'teal', 'green', 'gray']

const NOTE = {
  light: {
    yellow: '#ffeaa3',
    orange: '#ffd8b8',
    red: '#ffd0ca',
    pink: '#fbd5ea',
    purple: '#e5dafb',
    blue: '#d2e4fd',
    teal: '#c8ece4',
    green: '#d6ecca',
    gray: '#e9e8e4',
  },
  dark: {
    yellow: '#5a4c1f',
    orange: '#5b3b23',
    red: '#5c2f2b',
    pink: '#562a41',
    purple: '#3f335a',
    blue: '#233f5d',
    teal: '#1d4741',
    green: '#2d4628',
    gray: '#3a3a38',
  },
}

const INK = {
  light: {
    yellow: '#c5940c',
    orange: '#dd7a2c',
    red: '#d9473d',
    pink: '#cf4a8e',
    purple: '#7f56d6',
    blue: '#2f6fe4',
    teal: '#1c8f80',
    green: '#358f50',
    gray: '#7a7974',
  },
  dark: {
    yellow: '#e8bd45',
    orange: '#f09a55',
    red: '#ef7066',
    pink: '#ec77b2',
    purple: '#a687ee',
    blue: '#6b9cf4',
    teal: '#45b8a7',
    green: '#5dbd79',
    gray: '#a3a29d',
  },
}

const BASE = {
  light: {
    canvas: '#f5f5f3',
    dot: '#cfcec9',
    surface: '#ffffff',
    frameFill: '#ffffff',
    frameLine: '#e2e1dc',
    frameTitle: '#5f5e5b',
    noteText: '#2b2a27',
    noteMeta: 'rgba(43, 42, 39, 0.55)',
    shapeText: '#252421',
    plainFill: '#ffffff',
    plainLine: '#8d8c87',
    text: '#1f1e1c',
    arrow: '#6f6e69',
    labelBg: '#ffffff',
    shadow: 'rgba(15, 15, 15, 0.07)',
    shadow2: 'rgba(15, 15, 15, 0.04)',
    imageBg: '#ecebe8',
    imageLine: '#dcdbd7',
  },
  dark: {
    canvas: '#141414',
    dot: '#2f2f2d',
    surface: '#1e1e1e',
    frameFill: '#1c1c1c',
    frameLine: '#333332',
    frameTitle: '#a9a8a4',
    noteText: '#f2f0ea',
    noteMeta: 'rgba(242, 240, 234, 0.55)',
    shapeText: '#eceae5',
    plainFill: '#1e1e1e',
    plainLine: '#8a8984',
    text: '#e8e7e4',
    arrow: '#9d9c97',
    labelBg: '#1e1e1e',
    shadow: 'rgba(0, 0, 0, 0.35)',
    shadow2: 'rgba(0, 0, 0, 0.2)',
    imageBg: '#262625',
    imageLine: '#3a3a39',
  },
}

/** 两个 #rrggbb 按比例混合：t = 0 是 a，1 是 b */
export function mix(a, b, t) {
  const pa = parseInt(a.slice(1), 16)
  const pb = parseInt(b.slice(1), 16)
  const ch = (p, s) => (p >> s) & 255
  const c = (s) => Math.round(ch(pa, s) + (ch(pb, s) - ch(pa, s)) * t)
  return '#' + ((1 << 24) | (c(16) << 16) | (c(8) << 8) | c(0)).toString(16).slice(1)
}

/** 某个主题下的全部颜色（十六进制），键名和 CSS 变量 --wb-<键> 一一对应 */
export function themeColors(theme) {
  const th = theme === 'dark' ? 'dark' : 'light'
  const out = { ...BASE[th] }
  const surface = BASE[th].surface
  for (const c of COLORS) {
    const ink = INK[th][c]
    out['note-' + c] = NOTE[th][c]
    out['ink-' + c] = ink
    out['fill-' + c] = mix(ink, surface, th === 'dark' ? 0.8 : 0.87)
    out['line-' + c] = ink
    out['frame-' + c] = mix(ink, BASE[th].frameFill, th === 'dark' ? 0.9 : 0.94)
    out['frameline-' + c] = mix(ink, BASE[th].frameFill, th === 'dark' ? 0.6 : 0.62)
  }
  return out
}

/** 屏幕用的 CSS：:root 和 [data-theme=dark] 两套变量 */
export function paletteCss() {
  const block = (sel, theme) =>
    `${sel}{${Object.entries(themeColors(theme))
      .map(([k, v]) => `--wb-${k}:${v}`)
      .join(';')}}`
  return block(':root', 'light') + block(":root[data-theme='dark']", 'dark')
}

/** 取颜色的函数：屏幕上给 var(--wb-…)（主题切换不用重画），导出时给十六进制 */
export function screenPal() {
  return (k) => `var(--wb-${k})`
}
export function hexPal(theme = 'light') {
  const c = themeColors(theme)
  return (k) => c[k] ?? '#000000'
}

/** 多人的颜色：和网页的 colorFor 一样按 id 固定选一个 */
const PEER = ['#e5484d', '#f76b15', '#d6a000', '#30a46c', '#12a594', '#0090ff', '#3e63dd', '#8e4ec6', '#d6409f', '#7c6f64']
export function peerColor(id) {
  let h = 2166136261
  const s = String(id ?? '')
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return PEER[(h >>> 0) % PEER.length]
}
