// 库模式打包：dist/ 下是 ES 模块（每个入口一个文件，按需加载的部分各自一块）+ 一个 style.css；
// 依赖（react、tiptap、yjs、@open-agent-artifacts/client……）都不打进去，由用的人装。类型声明另外用 tsc 出到 dist/types。
// 例外是 y-prosemirror：仓库里用 pnpm 补丁修了它的一个问题（patches/y-prosemirror@1.3.7.patch：选中的原子块被别人删了，
// 编辑器停在旧内容上，之后把旧内容写回去），npm 上的原版没修，所以把打过补丁的源码打进来。上游 yjs/y-prosemirror#283、
// 修复 PR #285，v1 线发了带这个修复的版本就可以去掉补丁和这个例外。它引用的 prosemirror-*
// 在产物里换成 @tiptap/pm 的同名入口，和 Tiptap 用同一份；lib0、yjs、y-protocols 照旧留给宿主装。
import react from '@vitejs/plugin-react'
import { isAbsolute } from 'node:path'
import { defineConfig } from 'vite'

const bundled = (id: string) => id === 'y-prosemirror' || id.startsWith('y-prosemirror/')
const pm: Record<string, string> = {
  'prosemirror-model': '@tiptap/pm/model',
  'prosemirror-state': '@tiptap/pm/state',
  'prosemirror-view': '@tiptap/pm/view',
}

export default defineConfig({
  plugins: [react()],
  resolve: { conditions: ['oad-source', 'module', 'browser', 'production', 'default'] },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: true,
    minify: false,
    cssCodeSplit: false,
    lib: {
      entry: {
        index: 'src/index.ts',
        database: 'src/database/index.ts',
        schema: 'src/schema/index.ts',
        i18n: 'src/i18n.ts',
        resolve: 'src/media/resolve.ts',
      },
      formats: ['es'],
      cssFileName: 'style',
    },
    rolldownOptions: {
      // 自己的源码打进去，别的（npm 包、css 以外的裸模块名）都留给宿主装
      external: (id) =>
        (!bundled(id) && !id.startsWith('.') && !isAbsolute(id) && !id.startsWith('\0') && !id.endsWith('.css')) ||
        id.startsWith('katex/'),
      output: { chunkFileNames: 'chunks/[name]-[hash].js', paths: pm },
    },
  },
})
