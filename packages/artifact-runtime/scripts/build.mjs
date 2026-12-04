// 构建 dist/：
//   runtime.js     页面里的运行时（IIFE，压缩）——服务器注入到作品的 HTML 里
//   host.js        宿主桥（ESM，网页 import）+ host/*.d.ts
//   host.iife.js   宿主桥（IIFE，window.OaaHost，压缩）——公开链接页面用
//   oaa.d.ts       手写的页面 API 声明（src/oaa.d.ts 原样复制）
// apps/web 的构建会先跑这个，再把 runtime.js、host.iife.js 复制到 apps/web/dist/_oaa/。
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))

/** 一个产物的 vite 配置。`write: false` 时不写文件，build() 返回产物（测试量大小用）。 */
export function config(name, { write = true, outDir = 'dist' } = {}) {
  const entries = {
    runtime: { entry: 'src/runtime/index.ts', format: 'iife', file: 'runtime.js', minify: true },
    host: { entry: 'src/host/index.ts', format: 'es', file: 'host.js', minify: false },
    'host.iife': { entry: 'src/host/iife.ts', format: 'iife', file: 'host.iife.js', minify: true },
  }
  const e = entries[name]
  return {
    root,
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    build: {
      outDir,
      emptyOutDir: false,
      write,
      target: 'es2020',
      sourcemap: false,
      minify: e.minify,
      reportCompressedSize: false,
      lib: { entry: e.entry, formats: [e.format], name: 'OaaBundle', fileName: () => e.file },
      rolldownOptions: { output: { minify: e.minify } },
    },
  }
}

/** 打一个产物，返回它的代码。 */
export async function bundle(name, opts) {
  const out = await build(config(name, opts))
  const first = Array.isArray(out) ? out[0] : out
  return first.output?.find((o) => o.type === 'chunk')?.code ?? ''
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.chdir(root)
  rmSync('dist', { recursive: true, force: true })
  mkdirSync('dist', { recursive: true })
  for (const name of ['runtime', 'host', 'host.iife']) await bundle(name)
  copyFileSync('src/oaa.d.ts', 'dist/oaa.d.ts')
  // 宿主的类型声明（dist/host/*.d.ts）
  const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc')
  execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], { stdio: 'inherit' })
  console.log('artifact-runtime: dist/{runtime.js,host.js,host.iife.js,oaa.d.ts,host/*.d.ts}')
}
