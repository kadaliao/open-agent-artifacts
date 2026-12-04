// @open-agent-docs/artifact-runtime/host：网页 import 这个（dist/host.js）；公开链接页面用 IIFE 版（dist/host.iife.js → window.OaaHost）。
export {
  createArtifactHost,
  sanitizeFilename,
  type ArtifactHost,
  type ArtifactHostOptions,
  type HostAdapter,
  type HostInfo,
  type PushedStateChange,
} from './host.ts'
export {
  createHttpAdapter,
  createShareAdapter,
  stateChangeFromEvent,
  type HttpAdapterOptions,
  type ShareAdapterOptions,
} from './http.ts'
export { AdapterError } from './errors.ts'
export type {
  ArtifactInfo,
  Comment,
  OaaErrorCode,
  Person,
  StateChange,
  StateEntry,
  Theme,
  Thread,
  UploadedAsset,
} from '../types.ts'
