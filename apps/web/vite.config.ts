import react from '@vitejs/plugin-react'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defaultClientConditions, defineConfig, type Plugin } from 'vite'

// WASM 版 oad-markdown（packages/markdown-wasm）还没编出来时，用占位模块
const wasm = fileURLToPath(new URL('../../packages/markdown-wasm', import.meta.url))
const markdownAlias = { '@open-agent-artifacts/markdown': existsSync(wasm + '/dist/oad_markdown.js') ? wasm + '/dist/oad_markdown.js' : fileURLToPath(new URL('./src/markdown-fallback.ts', import.meta.url)) }

const target = process.env.OAD_SERVER ?? 'http://localhost:8848'

// 作品的页面运行时和宿主桥（packages/artifact-runtime）：构建时先把它打出来，再放进 dist/_oaa/——
// runtime.js 由服务器在 /c/{ticket}/__oaa/runtime.js 给作品页面，host.js（IIFE 版）给公开链接页面（docs/m1-contract.md §4、§5）
function artifactRuntime(): Plugin {
  const pkg = fileURLToPath(new URL('../../packages/artifact-runtime/', import.meta.url))
  return {
    name: 'oad-artifact-runtime',
    apply: 'build',
    buildStart() {
      execFileSync(process.execPath, [pkg + 'scripts/build.mjs'], { cwd: pkg, stdio: 'inherit' })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_oaa/runtime.js', source: readFileSync(pkg + 'dist/runtime.js') })
      this.emitFile({ type: 'asset', fileName: '_oaa/host.js', source: readFileSync(pkg + 'dist/host.iife.js') })
    },
  }
}

export default defineConfig({
  plugins: [react(), artifactRuntime()],
  // 工作区里的包（@open-agent-artifacts/client、@open-agent-artifacts/editor）直接用源码，不用先打包
  resolve: { alias: { ...markdownAlias }, conditions: ['oad-source', ...defaultClientConditions] },
  server: {
    port: 5173,
    proxy: {
      '/api': { target, ws: true, changeOrigin: false },
      // 作品的内容地址（沙箱里的页面，服务器出）
      '/c/': { target, changeOrigin: false },
    },
  },
  preview: {
    proxy: {
      '/api': { target, ws: true },
      '/c/': { target },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    reportCompressedSize: true,
    chunkSizeWarningLimit: 800,
  },
})
