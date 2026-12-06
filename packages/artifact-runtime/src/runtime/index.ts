// dist/runtime.js 的入口（IIFE）。服务器在每个 HTML 里注入
//   <script src="/c/{ticket}/__oaa/runtime.js" data-oaa-channel="{channel}"></script>
// 这里读自己的 <script> 拿频道和作品根目录，建好 window.oaa。重复引入时什么都不做。
import { createOaa } from './oaa.ts'

const w = window as Window & { oaa?: unknown }
if (!w.oaa) {
  const s = (document.currentScript || document.querySelector('script[data-oaa-channel]')) as HTMLScriptElement | null
  // /c/{ticket}/__oaa/runtime.js → /c/{ticket}/（资源地址 __oaa/files/… 相对它）
  const root = /^(.*\/)__oaa\/runtime\.js(?:[?#].*)?$/.exec(s?.src || '')
  w.oaa = createOaa({
    win: window,
    parent: window.parent !== window ? window.parent : null,
    channel: s?.getAttribute('data-oaa-channel') || null,
    root: document.documentElement,
    dark: window.matchMedia?.('(prefers-color-scheme: dark)'),
    language: navigator.language,
    base: root ? root[1] : document.baseURI,
  })
}
