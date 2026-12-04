// dist/host.iife.js 的入口：给服务器直接出的公开链接页面用（网页构建时复制成 /_oaa/host.js）。
//   <script src="/_oaa/host.js"></script>
//   OaaHost.createArtifactHost({ iframe, channel, info, adapter: OaaHost.createShareAdapter({ shareToken }) })
import { AdapterError } from './errors.ts'
import { createArtifactHost, sanitizeFilename } from './host.ts'
import { createHttpAdapter, createShareAdapter } from './http.ts'

;(window as Window & { OaaHost?: unknown }).OaaHost = {
  createArtifactHost,
  createHttpAdapter,
  createShareAdapter,
  sanitizeFilename,
  AdapterError,
}
