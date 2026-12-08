// dist/host.iife.js 的入口：给服务器直接出的公开链接页面用（网页构建时复制成 /_oaa/host.js）。
//   <script src="/_oaa/host.js"></script>
//   const host = OaaHost.createArtifactHost({ iframe, channel, info, adapter: OaaHost.createShareAdapter({ shareToken }) })
//   OaaHost.connectShareEvents({ shareToken, host })   // 实时更新
import { AdapterError } from './errors.ts'
import { capabilityInfo, createArtifactHost, sanitizeFilename } from './host.ts'
import { connectShareEvents, createHttpAdapter, createShareAdapter, dbChangeFromEvent, stateChangeFromEvent, versionChangeFromEvent } from './http.ts'

;(window as Window & { OaaHost?: unknown }).OaaHost = {
  createArtifactHost,
  createHttpAdapter,
  createShareAdapter,
  connectShareEvents,
  capabilityInfo,
  stateChangeFromEvent,
  dbChangeFromEvent,
  versionChangeFromEvent,
  sanitizeFilename,
  AdapterError,
}
