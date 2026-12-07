// @open-agent-artifacts/elements：Open Agent Artifacts 的 Web Components，宿主不用 React。
//   <script type="module" src="https://cdn.jsdelivr.net/npm/@open-agent-artifacts/elements@0.2.0/dist/elements.js"></script>
//   <oad-editor base-url="https://docs.example.com" page-id="…" token="…"></oad-editor>
//   <oad-viewer base-url="…" page-id="…"></oad-viewer>        只读，最轻（不连 WebSocket）
//   <oad-database base-url="…" db-id="…"></oad-database>      数据库视图
//   <oaa-artifact server="…" artifact="…"></oaa-artifact>     作品（沙箱 iframe + 宿主桥，宿主桥用到时才下载）
// 引进来就注册好；名字已经被占了（引了两份）就跳过。
import { OaaArtifactElement } from './artifact.ts'
import { OadDatabaseElement } from './database.ts'
import { OadEditorElement } from './editor.ts'
import { OadViewerElement } from './viewer.ts'

export { OaaArtifactElement, OadDatabaseElement, OadEditorElement, OadViewerElement }
export type * from './types.ts'

const defs: [string, CustomElementConstructor][] = [
  ['oad-editor', OadEditorElement],
  ['oad-viewer', OadViewerElement],
  ['oad-database', OadDatabaseElement],
  ['oaa-artifact', OaaArtifactElement],
]
if (typeof customElements !== 'undefined') for (const [name, c] of defs) if (!customElements.get(name)) customElements.define(name, c)
