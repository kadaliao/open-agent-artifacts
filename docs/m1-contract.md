# M1 约定：平台层 + 自由 HTML 作品

总计划见 `docs/pivot-plan.md`。这份文件是服务器、运行时、网页三边的接口约定，改约定先改这里。

**目标**：agent 通过 MCP 发布一个 HTML 作品（可以多文件），团队成员在浏览器里打开、使用共享状态、评论，评论回到 agent；
能公开分享；托管用户 HTML 是安全的。

## 0. 分工

| 部分 | 目录 | 负责 |
|---|---|---|
| 服务器 | `crates/oad-core`、`crates/oad-server`、`crates/oad-mcp`、迁移（SQLite + Postgres） | Rust |
| 页面运行时和宿主桥 | `packages/artifact-runtime`（新包 `@open-agent-docs/artifact-runtime`） | JS |
| 网页 | `apps/web` | 等前两部分合进来后再做 |
| 端到端和安全测试、文档 | `apps/web/e2e`、`docs/` | 集成时做 |

## 1. 数据

新迁移 `007_artifacts.sql`，SQLite（`migrations/`）和 Postgres（`migrations_pg/`）各一份，语义相同。

```sql
-- pages.kind 新增取值 'artifact'（列已经有了，不用改表）

CREATE TABLE artifacts (
    page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
    type_id TEXT,                          -- M3 起用；NULL = 自由 HTML 作品
    live_version INTEGER NOT NULL,         -- artifact_versions.seq
    capabilities TEXT NOT NULL DEFAULT '{}'-- 声明的能力，JSON 对象
);

CREATE TABLE artifact_versions (
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,                  -- 从 1 起，每个作品内递增
    files TEXT NOT NULL,                   -- JSON：[{ "path", "hash", "size", "mime" }]，按 path 排序
    label TEXT,
    created_by TEXT,                       -- users.id（人或 agent）
    created_at INTEGER NOT NULL,
    PRIMARY KEY (page_id, seq)
);

CREATE TABLE artifact_state (
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,                   -- JSON
    rev INTEGER NOT NULL,                  -- 这个键的修订号，从 1 起，每次写 +1
    updated_by TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (page_id, key)
);

-- 评论锚点的扩展数据（作品上的评论用；文档评论照旧用 block_id / start / end / quote）
ALTER TABLE comment_threads ADD COLUMN anchor_data TEXT;   -- JSON，≤ 4 KB
```

- 文件内容存现有 blob 存储（按 SHA-256 去重），版本里只记哈希。
- 彻底删除（回收站 purge）时，作品的三张表随页面级联删掉；**blob 清理必须把所有作品版本引用的哈希当作“在用”**，
  没有任何 `files`、`media`、作品版本引用的才删。
- 资源上传（`assets` 能力）走现有 `files` 表，并写 `file_refs(page_id = 作品, file_id)`。

### 限制（都可用环境变量改）

| 项 | 默认 | 环境变量 |
|---|---|---|
| 单个文件 | `OAD_MAX_UPLOAD_MB`（现有，100 MB） | |
| 一个版本所有文件合计 | 64 MB | `OAD_ARTIFACT_MAX_MB` |
| 一个版本的文件数 | 2000 | |
| 路径 | UTF-8，≤ 512 字节；不能以 `/` 开头或结尾；不能有空段、`.`、`..` 段、`\`、控制字符；不能以 `__oaa/` 开头（保留） | |
| 必须有 | `index.html` | |
| 状态：单个值 | 256 KB（JSON 序列化后） | |
| 状态：每个作品合计 | 32 MB、10000 个键 | `OAD_STATE_MAX_MB` |
| 状态：键 | 1–256 个字符，不含控制字符 | |
| 内容票据有效期 | 12 小时 | `OAD_CONTENT_TICKET_TTL`（秒） |

MIME 按扩展名（`mime_guess`），文本类型带 `; charset=utf-8`。

## 2. 权限

作品是树上的节点，沿用工作区角色：

| 操作 | 要求 |
|---|---|
| 看、拿票据、读文件、读状态、读评论 | 工作区成员（viewer 起），或 `read` 范围的 agent |
| 发布、编辑、恢复版本、声明能力、改标题、移动、删除 | editor 起，或 `write` 范围的 agent |
| 写状态、上传资源、发评论 | 能看的成员都可以（viewer 也行：投票、报名这类页面要让所有人能写）；`read` 范围的 agent 不行。写状态后来改成按声明的写入规则，见 §9「共享状态的写入规则」 |
| 公开链接的访客 | 只能看页面、读状态（作品声明了 `state` 时）；不能写，看不到评论 |

页面里的能力还要求作品声明过（见 §5）。服务器在状态、资源接口上**也**检查声明：没声明 `state` 的作品，状态接口对网页会话
返回 403 `capability_not_declared`；agent 的 token 不受此限（agent 可以先写数据再声明）。

## 3. HTTP 接口

都在 `/api/v1` 下，错误格式沿用现有的 `{ code, message, ... }`，错误信息中英双语（i18n 表）。都要有 utoipa 注解，
`docs/openapi.json` 重新生成；`sdks/operations.json` 把这些新接口先放进 `skip`（说明“M5 加进 SDK”），保证 `check-operations` 通过。

### 视图

```jsonc
// ArtifactView
{
  "id": "…", "workspace_id": "…", "parent_id": null, "title": "…", "icon": null,
  "kind": "artifact", "type_id": null,
  "live_version": 3,
  "capabilities": { "state": {}, "user": {} },
  "created_by": "…", "created_at": 0, "updated_at": 0,
  "url": "https://docs.example.com/<id>",          // 网页里的地址
  "version": VersionView                           // 最新版
}
// VersionView
{
  "seq": 3, "label": null, "created_at": 0,
  "author": { "id": "…", "name": "Claude", "kind": "agent" },
  "file_count": 2, "size": 12345,
  "files": [{ "path": "index.html", "size": 1000, "mime": "text/html; charset=utf-8", "hash": "…" }]  // 列表接口里省略
}
// StateEntry
{ "key": "votes/alice", "value": {…}, "rev": 2, "updated_at": 0, "updated_by": { "id", "name", "kind" } }
// FileInput（发布时）：content 和 content_base64 恰好给一个
{ "path": "index.html", "content": "<!DOCTYPE html>…" }
```

### 路由

| 方法 路径 | 请求 | 回答 |
|---|---|---|
| `POST /workspaces/{ws}/artifacts` | `{ title, icon?, parent_id?, files: FileInput[], capabilities?, label? }` | 201 `ArtifactView` |
| `POST /workspaces/{ws}/artifacts/import?title=&parent_id=` | 请求体是 zip（`application/zip`）或单个 HTML（`text/html`）。zip 里如果所有文件都在同一个顶层目录下，去掉这一层 | 201 `ArtifactView` |
| `GET /artifacts/{id}` | | `ArtifactView` |
| `POST /artifacts/{id}/versions` | `{ base_version, files?: FileInput[], remove?: string[], mode?: "patch" \| "replace", label?, capabilities? }`。`patch`（默认）：没提到的文件保留；`replace`：只留这次给的 | 201 `VersionView`；`base_version` 不是最新版 → 409 `{ code: "version_conflict", live_version }` |
| `POST /artifacts/{id}/edit` | `{ base_version, path?: "index.html", edits: [{ old_text, new_text }], label? }`。按顺序替换，每段 `old_text` 必须在**当时的**文件里恰好出现一次，有一处不满足就整次不生效 | 201 `VersionView`；422 `{ code: "edit_not_applied", index, reason: "not_found" \| "ambiguous" }`；409 同上 |
| `GET /artifacts/{id}/versions` | | `{ versions: VersionView[] }`（新的在前，不带 files） |
| `GET /artifacts/{id}/versions/{seq}` | | `VersionView`（带 files） |
| `POST /artifacts/{id}/versions/{seq}/restore` | `{ base_version? }` | 201 `VersionView`（新版本，文件同 seq 那版） |
| `GET /artifacts/{id}/files?version=` | | `{ version, files: [...] }` |
| `GET /artifacts/{id}/files/{*path}?version=` | | 原始字节。**一律**带 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox`；HTML 也按 `text/plain; charset=utf-8` 给。永远不在应用的源上渲染用户 HTML |
| `GET /artifacts/{id}/archive.zip?version=` | | zip，附件 |
| `PUT /artifacts/{id}/capabilities` | `{ capabilities }` | `ArtifactView` |
| `GET /artifacts/{id}/ticket?version=` | | `{ url, channel, version, expires_at }`（见 §4） |
| `GET /artifacts/{id}/state?prefix=` | | `{ entries: StateEntry[] }`（按 key 排序） |
| `GET /artifacts/{id}/state/{key}` | key 做 URL 编码 | `StateEntry`；没有 → 404 |
| `PUT /artifacts/{id}/state/{key}` | `{ value, if_rev? }`。`if_rev: 0` 表示“必须还不存在” | `StateEntry`；对不上 → 409 `{ code: "rev_conflict", current: StateEntry \| null }` |
| `DELETE /artifacts/{id}/state/{key}?if_rev=` | | 204；对不上 → 409 |
| `POST /artifacts/{id}/assets?name=` | 请求体是文件，`Content-Type` 是它的类型 | 201 `{ id, name, size, mime, url }`。`url` 是相对页面可用的地址 `/c/{ticket}/__oaa/files/{id}/{name}` 中 `__oaa/files/{id}/{name}` 这一段（运行时补全成绝对地址） |

现有接口对作品的行为：

- `GET /workspaces/{ws}/pages` 列出作品（`kind: "artifact"`）。`PATCH /pages/{id}`（标题、图标）、移动、删除、回收站、恢复对作品照常可用。
- `GET /pages/{id}/content` 对作品返回 409 `{ code: "not_a_document" }`，并提示用 `/artifacts/{id}`。
- 评论接口 `/pages/{id}/comments` 对作品可用；建评论时可带 `anchor: { data: {...} }`（任意 JSON，≤ 4 KB，原样存进 `anchor_data` 并在 ThreadView 里返回 `anchor.data`）。
- 分享：`POST /pages/{id}/share` 对作品可用（`include_children` 对作品无意义，忽略）。
- 搜索：作品的标题和 `index.html` 的正文文字（去掉标签、`<script>`、`<style>`）进索引，`kind: "artifact"`，每次发布更新。
- 历史接口 `/pages/{id}/versions` 不用于作品（返回 409 `not_a_document`），作品用 `/artifacts/{id}/versions`。

### 事件（工作区 SSE，现有 `/workspaces/{ws}/events`）

- `artifact.version`：`{ page_id, seq, author: { id, name, kind } }`
- `artifact.state`：`{ page_id, key, rev, value?, deleted?, by: { id, name, kind } }`；`value` 序列化后 ≤ 8 KB 才带，否则客户端自己取。
- 评论沿用现有事件。

### 通知

- 作品上**新建**一个评论串时：如果最新版的作者是 agent，叫这个 agent（和“评论 agent 写的内容”同一条规则，`notify` 参数照样能关或指定）。
  @提及、回复沿用现有规则。
- 通知的 prompt 写明：作品编号、最新版本号、评论内容和锚点；怎么做：`read_artifact` 读，`edit_artifact` / `publish_artifact`
  带 `base_version` 改，`comment` 回复这个评论串。中英双语。

## 4. 内容服务（安全的核心）

### 地址和票据

- 内容地址：`{content_base}/c/{ticket}/{path}`。
  - `content_base`：配了 `OAD_CONTENT_URL`（如 `https://usercontent.example.com`）就用它，否则用应用自己的源（`OAD_PUBLIC_URL`，
    没有就用请求的源）。
  - 配了 `OAD_CONTENT_URL` 时，请求的 Host 是内容域名的，只服务 `/c/…` 和 `/healthz`，其余 404；应用域名上的 `/c/…` 也 404。
- 票据：`{artifact_id}.{seq}.{viewer}.{exp}.{sig}`，全是 URL 安全字符。
  - `viewer` 是 `u{用户id}` 或 `s{分享id}`。
  - `exp` 是秒级时间戳。
  - `sig` 用现有 `UrlSigner`（每个租户一把密钥）签 `art:{artifact_id}:{seq}:{viewer}:{exp}`。
  - 校验：签名对、没过期、作品没被删；`viewer` 是分享时，分享没被撤销（这两项查询结果缓存 30 秒）。
  - 票据只对它那个作品的那个版本有效。
- `GET /artifacts/{id}/ticket?version=` 返回：
  - `url`：`index.html` 的完整地址。
  - `channel`：`HMAC(密钥, "chan:" + ticket)` 的前 32 个十六进制字符，宿主桥用它认运行时。
  - `version`、`expires_at`。

### `/c/{ticket}/{*path}` 的响应

- 路径为空或以 `/` 结尾时按 `index.html`。文件不存在 → 404（纯文本，带同样的安全头）。
- `__oaa/runtime.js`：运行时脚本（网页构建产物 `apps/web/dist/_oaa/runtime.js`，随二进制打包）。
- `__oaa/files/{file_id}/{name}`：作品上传的资源，要求 `file_refs` 里有 (作品, file_id)。
- 每个响应都带：
  ```
  Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox;
      default-src 'self' data: blob:;
      script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: {CDN};
      style-src 'self' 'unsafe-inline' {CDN} https://fonts.googleapis.com;
      font-src 'self' data: {CDN} https://fonts.gstatic.com;
      img-src 'self' data: blob:;  media-src 'self' data: blob:;
      connect-src 'self';  worker-src 'self' blob:;  frame-src 'self' blob: data:;
      form-action 'none';  base-uri 'self';  object-src 'none';
      frame-ancestors {应用的源和 OAD_ALLOWED_ORIGINS；同域名模式为 'self'}
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Access-Control-Allow-Origin: *          (不透明源里的 fetch 和 module script 需要；票据本身就是凭证)
  Cache-Control: private, max-age=300
  ```
  `{CDN}` 默认是 `https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://cdn.tailwindcss.com`，
  `OAD_CONTENT_CSP_SOURCES`（逗号分隔）追加；`OAD_CONTENT_CSP_SOURCES=none` 清空。
- `text/html` 文件在返回前注入运行时：在第一个 `<head …>` 之后（大小写不敏感）插入
  `<script src="/c/{ticket}/__oaa/runtime.js" data-oaa-channel="{channel}"></script>`；没有 `<head>` 就插在 `<html …>` 之后，
  都没有就放在最前面（`<!DOCTYPE …>` 之后）。注入后的 HTML 不缓存到 blob。
- 支持 `Range` 和 `ETag`（文件哈希）。不压缩已经压缩过的类型；其他按现有方式 br / gzip。

### 守卫（`guard.rs`）

- 带 `Origin: null` 的请求（沙箱页面发出的），除了 `/c/…`，不论读写一律拒绝（403 `forbidden_origin`）。
- 会话 cookie 已经是 `SameSite=Lax`，不透明源的请求不会带它；这条要写进安全测试里确认。

### 公开链接 `/s/{token}`（作品）

- 服务器直接出一个精简的页面：标题栏（图标、标题、“由 Open Agent Docs 托管”），下面是全屏 iframe，
  `sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"`，`src` 是以 `s{分享id}` 为 viewer 的票据地址。
- 页面里加载 `/_oaa/host.js`（宿主桥的 IIFE 版，见 §5），用只读适配器（`OaaHost.createShareAdapter({ shareToken })`）：
  `user` 返回匿名访客；`state` 用 `GET /s/{token}/_/state?prefix=`（作品声明了 `state` 才有；回答和
  `GET /artifacts/{id}/state` 一样是 `{ entries: StateEntry[] }`）；其他能力返回 `null`（`info.capabilities` 里只放 `user`、`state`）。
- `noindex`，除非分享设了 `indexable`。

## 5. 页面运行时和宿主桥（`packages/artifact-runtime`）

### 产物

- `dist/runtime.js`：页面里的运行时，IIFE，压缩后 gzip ≤ 6 KB（现在约 2.2 KB，`test/size.test.ts` 检查），定义 `window.oaa`。
  网页构建时复制到 `apps/web/dist/_oaa/runtime.js`。
- `dist/host.js`（ESM，给网页 import：`@open-agent-docs/artifact-runtime/host`）和 `dist/host.iife.js`
  （`window.OaaHost = { createArtifactHost, createHttpAdapter, createShareAdapter, sanitizeFilename, AdapterError }`，
  网页构建时复制到 `apps/web/dist/_oaa/host.js`，给公开页面用）。
- `dist/oaa.d.ts`：页面 API 的类型声明（`describe_capabilities` 会把它给 agent 看）。手写的源文件是
  `packages/artifact-runtime/src/oaa.d.ts`（`dist/` 不进仓库，Rust 侧 `include_str!` 用这个），构建时原样复制。
- 网页的 `vite build` 先构建这个包（`apps/web/vite.config.ts` 里的插件），所以 `pnpm --filter @open-agent-docs/web build`
  从干净的仓库就能跑。

### 页面里的 API（`window.oaa`）

```ts
interface Oaa {
  readonly version: '1'
  /** 连上宿主后 resolve。不在宿主里（比如直接打开内容地址）时 reject OaaError('unavailable')。 */
  ready: Promise<{ artifact: { id: string; title: string; version: number; live: boolean }; theme: 'light' | 'dark'; lang: 'zh' | 'en' /* M4 */ }>
  use(name: 'user'): Promise<UserCap | null>
  use(name: 'state'): Promise<StateCap | null>
  use(name: 'comments'): Promise<CommentsCap | null>
  use(name: 'assets'): Promise<AssetsCap | null>
  use(name: 'downloads'): Promise<DownloadsCap | null>
  use(name: string): Promise<unknown | null>          // 没声明、不认识、当前环境不提供 → null
  on(event: 'theme', cb: (theme: 'light' | 'dark') => void): () => void
  readonly OaaError: typeof OaaError                 // 不是全局变量：`err instanceof oaa.OaaError`
}
type Person = { id: string; name: string; kind: 'user' | 'agent' | 'anonymous'; avatar?: string | null; role?: string | null }
interface UserCap { me(): Promise<Person>; members(): Promise<Person[]> }
interface StateEntry { key: string; value: unknown; rev: number; updated_at: number; updated_by: Person | null }
interface StateCap {
  readonly readonly: boolean                          // 公开访客为 true
  get(key: string): Promise<StateEntry | null>
  set(key: string, value: unknown, opts?: { ifRev?: number }): Promise<StateEntry>
  delete(key: string, opts?: { ifRev?: number }): Promise<void>
  list(prefix?: string): Promise<StateEntry[]>
  /** 订阅某个前缀（'' 是全部）的变化：别人（和自己）写入、删除都会收到。返回取消函数。 */
  subscribe(prefix: string, cb: (change: { key: string; entry: StateEntry | null; by: Person | null }) => void): () => void
}
interface Thread { id: string; anchor: unknown | null; resolved: boolean; comments: { id: string; author: Person; body: string; created_at: number }[] }
interface CommentsCap {
  list(): Promise<Thread[]>
  create(input: { body: string; anchor?: unknown }): Promise<Thread>
  reply(threadId: string, body: string): Promise<Thread>
  resolve(threadId: string, resolved?: boolean): Promise<Thread>
  subscribe(cb: (threads: Thread[]) => void): () => void   // 订阅时马上给一次完整列表，之后每次变化再给
}
// url：给当前页面用的绝对地址（带着看的人的票据，别存给别人）；path：相对作品根目录的 `__oaa/files/{id}/{name}`，谁都能用
interface AssetsCap { upload(file: Blob, opts?: { name?: string }): Promise<{ id: string; url: string; path: string; name: string; size: number; mime: string }> }
interface DownloadsCap { save(data: Blob | string, filename: string, mime?: string): Promise<void> }
class OaaError extends Error { code: 'unavailable' | 'not_granted' | 'read_only' | 'conflict' | 'not_found' | 'too_large' | 'rate_limited' | 'invalid' | 'failed'; current?: unknown }
```

运行时还负责：把 `data-theme` 设到 `<html>` 上并跟着宿主变（连上宿主之前先跟系统的 `prefers-color-scheme`）；捕获页面
未处理的错误、未处理的 rejection、被 CSP 挡下的加载（`securitypolicyviolation`）和订阅回调里抛的错，转给宿主（显示在作品页的
“页面报错”里，方便人告诉 agent；连上之前的先攒着，最多 20 条，每个页面最多报 100 条）。重复引入 `runtime.js` 时什么都不做。

### 桥协议

1. 运行时从自己的 `<script>`（`document.currentScript`）读 `data-oaa-channel`，向 `window.parent` 发
   `{ oaa: 'hello', v: 1, channel, nonce }`（targetOrigin `'*'`；`nonce` 是页面每次加载随机生成的）。没收到回应时每 250ms 重发，
   最多 20 次，之后 `ready` reject `unavailable`。不在 iframe 里（`parent === window`）或没有频道时马上 reject。
2. 宿主只接受 `event.source === iframe.contentWindow` 且 `channel` 等于自己拿到的那个的 hello；建一个 `MessageChannel`，
   发 `{ oaa: 'connect', v: 1, channel, nonce, info: { artifact, theme, capabilities: string[], viewer: Person, readonly: boolean } }`，
   带上 `port2`。运行时只认 `event.source === parent`、频道和 `nonce` 都对得上的 connect。
   - `info.capabilities` 是**实际提供的**：声明了的、宿主认识的、适配器支持的（`comments` 要适配器有四个评论方法，`assets` 要有 `upload`）。
   - `info.readonly` 是适配器的 `readonly`（`StateCap.readonly` 用它）。
   - `nonce` 和当前连接一样的 hello 是重发（connect 还在路上），不理；不一样就是页面重新加载了，关掉旧连接、建新的。
   - iframe 的 `load`：从上一次 `load` 到这次都没收到过 hello（新页面没有运行时），关掉旧连接；收到过就留着。
     （新页面的 hello 通常比 `load` 先到，`load` 时一律重置会把新连接关掉。）
3. 之后都走端口：请求 `{ id, method, params }`，回答 `{ id, result }` 或 `{ id, error: { code, message, current? } }`；
   不带 `id` 的请求是通知，不回答（`page.error`）。宿主主动推送 `{ event, data }`：`state`（`{ key, entry, by }`）、
   `comments`（`Thread[]`）、`theme`；`disconnect`（宿主 `dispose` 了：页面里进行中的调用 reject `unavailable`，运行时重新发 hello，
   接上新建的宿主后把订阅重新登记一遍）。
4. 方法：`user.me`、`user.members`、`state.get|set|delete|list`、`state.subscribe { sub, prefix }`、`state.unsubscribe { sub }`、
   `comments.list|create|reply|resolve`、`comments.subscribe`（马上推一次列表）、`comments.unsubscribe`（最后一个订阅取消时发）、
   `assets.upload`（Blob 直接结构化克隆）、`downloads.save`、`page.error`。宿主对未声明能力的方法回 `not_granted`，
   只读适配器下写的方法（`state.set|delete`、`comments.create|reply|resolve`、`assets.upload`）回 `read_only`，参数不对回 `invalid`。
   前缀匹配在页面里也做一遍（宿主每个变化只推一次）。

### 宿主桥（`host.js`）

```ts
function createArtifactHost(opts: {
  iframe: HTMLIFrameElement
  channel: string
  info: { artifact: { id: string; title: string; version: number; live: boolean }; theme: 'light' | 'dark'; capabilities: string[]; viewer: Person }
  adapter: HostAdapter
  onPageError?: (e: { message: string; stack?: string }) => void
}): { setTheme(t: 'light' | 'dark'): void; pushState(change: { key: string; entry?: StateEntry | null; by?: Person | null }): void; pushComments(): void; dispose(): void }

interface HostAdapter {
  me(): Promise<Person>; members(): Promise<Person[]>
  stateGet(key: string): Promise<StateEntry | null>
  stateSet(key: string, value: unknown, ifRev?: number): Promise<StateEntry>
  stateDelete(key: string, ifRev?: number): Promise<void>
  stateList(prefix: string): Promise<StateEntry[]>
  commentsList?(): Promise<Thread[]>; commentCreate?(body: string, anchor?: unknown): Promise<Thread>
  commentReply?(threadId: string, body: string): Promise<Thread>; commentResolve?(threadId: string, resolved: boolean): Promise<Thread>
  upload?(file: Blob, name?: string): Promise<{ id: string; url: string; name: string; size: number; mime: string }>
  readonly?: boolean
}
```

`downloads.save` 由宿主在应用的源里建 object URL 触发下载（文件名做清洗：只留最后一段，去掉控制字符、方向控制符、
Windows 不认的字符和首尾的点；`text/html`、`image/svg+xml`、XML 这类能渲染的类型改成 `application/octet-stream`，
不在应用的源里留能渲染的 object URL）。`pushState` 由网页在收到 SSE `artifact.state` 时调用，宿主按各个订阅的前缀分发；
`entry` 没给、或 entry 里没有 `value`（SSE 里值太大没带）时宿主自己 `stateGet`。页面自己写成功后宿主马上推给自己的订阅，
之后 SSE 回来的同一个 `rev`（或更旧的）不再推。

适配器抛的错（`AdapterError(code, message, { status?, current? })`，或任何带 `code` / `status` 的错）换成页面的 `OaaError`：
是 OaaError 的码就原样；服务器的码 `rev_conflict`、`version_conflict`、`conflict` → `conflict`（带上 `current`），`not_found`、`gone`
→ `not_found`，`too_large` → `too_large`，`too_many_requests` → `rate_limited`，`bad_request` → `invalid`，
`capability_not_declared`、`forbidden`、`forbidden_origin`、`unauthorized` → `not_granted`；没有码按 HTTP 状态；其余 `failed`。

现成的适配器（都从 `host.js` 导出）：

- `createHttpAdapter({ baseUrl?, artifactId, workspaceId?, fetch? })`：网页用，`credentials: 'include'`，调 §3 的接口和现有的
  `/me`、`/workspaces/{ws}/members`、`/pages/{id}/comments?resolved=all`、`/threads/{id}/comments`、`PATCH /threads/{id}`。
  `workspaceId` 不给时第一次用到（`members()`、`me().role`）去 `GET /artifacts/{id}` 查。给页面的 `Person` 不带邮箱；
  `members()` 是人（带角色）加没撤销的 agent；`Thread.anchor` 是 `anchor.data`；删掉的评论不给。回复接口只回一条评论，
  所以 `commentReply` 回复后再取一次列表找到那一串。`stateGet` 遇到 404（不是 `capability_not_declared`）回 `null`。
- `createShareAdapter({ shareToken, baseUrl?, fetch?, viewer? })`：公开链接用，`readonly: true`，`me()` 是
  `{ id: 'anonymous', name: 'Anonymous', kind: 'anonymous' }`，`members()` 是空的，状态走 `GET /s/{token}/_/state?prefix=`
  （`stateGet` 也用它，取前缀等于键的那条），没有评论、上传。
- `stateChangeFromEvent(sse)`：把 SSE `artifact.state` 的数据换成 `pushState` 的参数（删了 → `entry: null`；没带值 → 不给 entry）。

宿主收到的 `state.set` 的值先按 JSON 走一遍（`JSON.parse(JSON.stringify(v))`），不是 JSON 的（`undefined`、BigInt、函数）回 `invalid`。

## 6. MCP 工具（`crates/oad-mcp`）

描述和返回都要中英双语（按 agent 的 `locale`，现有测试检查每条描述都有英文）。

| 工具 | 参数 | 返回 |
|---|---|---|
| `artifact_guide` | `topic?: "pages" \| "capabilities"` | 写页面的规则：一个完整的 HTML 文档；能加载什么（CSP 白名单，别的库要作为作品自己的文件发布）；沙箱里不能用的（alert/confirm/prompt、顶层导航、下载要用 `downloads` 能力、localStorage 可能不可用、Worker 只能用 blob: URL、fetch 只能取作品自己的文件）；怎么用运行时；发布和改版的规则（`base_version`、`edit_artifact` 适合小改）。`capabilities` 给出能力列表和 `oaa.d.ts` |
| `describe_capabilities` | `capability?` | 不给：能力列表各一行；给了：这个能力的用法示例和它在 `oaa.d.ts` 里的那段 |
| `publish_artifact` | `artifact_id?`, `base_version?`, `title?`, `icon?`, `parent_id?`, `files: [{ path, content?, content_base64? }]`, `remove?`, `mode?`, `capabilities?`, `label?` | 已发布 v{seq}、网页地址、`artifact_id`、`version`、文件清单 |
| `edit_artifact` | `artifact_id`, `base_version`, `path?`, `edits: [{ old_text, new_text }]`, `label?` | 同上；失败时说明第几段、为什么，并提示先 `read_artifact` |
| `read_artifact` | `artifact_id`, `path?`（默认 `index.html`）, `version?`, `offset?`, `limit?`（按行） | 摘要（标题、最新版、能力、文件清单）+ 文件原文；太长时给 `next_offset`。二进制文件只给大小和类型 |
| `declare_capabilities` | `artifact_id`, `capabilities` | 声明后的能力 |
| `artifact_state` | `artifact_id`, `action: "get" \| "set" \| "delete" \| "list"`, `key?`, `value?`, `if_rev?`, `prefix?` | 条目 |
| `artifact_versions` | `artifact_id` | 版本列表（谁、何时、标签、文件数） |

现有工具对作品：`list_pages` 列出作品并标出种类；`read_page` 遇到作品时提示用 `read_artifact`；`delete_page`、
`restore_version`（作品上恢复版本）、`list_comments`、`comment`（作品上的锚点显示成一行 JSON 摘要）照常可用；`search_pages` 能搜到作品。

## 7. 网页（第二批，前两部分合进来后做）

- 侧栏：作品用专门的图标；点开进 `ArtifactView`。“新建”菜单加“上传 HTML / zip”。
- `ArtifactView`：
  - 顶栏：图标、可改的标题、版本标记（“v3 · Claude · 2 分钟前”，点开是版本列表：看某一版、恢复）、评论、分享、更多
    （新标签页全屏打开、下载 zip、删除）。
  - 主体：全高的 iframe，`sandbox` 同 §4 的公开页面，`allow="fullscreen; clipboard-write"`。
  - 右侧评论栏：评论串（带锚点的显示锚点摘要），新评论可以 @agent。
  - 收到 `artifact.version` 时，正在看最新版就在顶部显示“有新版本 v4（Claude）· 刷新”。
  - 页面报错（`onPageError`）显示成一个小提示，点开能看错误、复制给 agent。
- 主题跟着应用切换（`host.setTheme`）。
- 移动端可用：顶栏收起、评论栏变底部抽屉。

实现上的约定（`apps/web/src/artifact/`，按实现补全）：

- 路由：作品就是 `/p/{id}`（和页面一样）；全屏是 `/p/{id}/full`，看旧版本 `/p/{id}/full?version=N`，只有 iframe 和宿主桥，
  没有侧栏、顶栏，页面报错打到控制台。作品的代码按需加载，不加载编辑器。
- 上传：侧栏的“上传 HTML / zip”和页面右键菜单的“在里面上传 HTML / zip”（`parent_id`），只收 `.html` / `.htm` / `.zip`，
  标题取文件名去掉扩展名；建好后加进侧栏并打开。
- 票据：每次（重新）加载才取，按（作品，版本）记在内存里，离 `expires_at` 还有 5 分钟以上就复用；`expires_at` 秒和毫秒都认。
  每次加载换一个新的 iframe（不在旧 iframe 上改 `src`，免得 iframe 里的导航进浏览器历史）。
- 版本：`artifact.version` 来了时正在看最新版就显示提示条，点“刷新”才换；正在看旧版本就只更新作品信息（标记和列表）。
  恢复带 `base_version` = 当前最新版本号，成功后回到最新版并提示“已恢复，生成了 vN”。
- 评论：复用编辑器的 `CommentsPanel`，加了三个参数：`composer`（顶上一直有写新评论的框，作品没有选区）、
  `anchorLabel(thread)`（带 `anchor.data` 的串显示一行摘要：字符串本身，或对象的 label / title / text / quote / name /
  summary / description，都没有就是压缩的 JSON）、`emptyText`。能看作品的成员都能评论。
- 分享：复用分享弹窗，作品不显示“包括子页面”，文案换成作品的。
- 页面报错：最多留 100 条，“复制给 agent”复制成一段纯文本（作品标题、id、版本号，每条错误和前几行调用栈，重复的合并成 ×n）。
- `sw.js`（缓存版本 v3）：`/c/` 和 `/_oaa/` 一律不接手，不进缓存，导航也不回退到应用的 `index.html`。
  开发时 Vite 把 `/c/` 也代理到服务器。
- 测试：`apps/web/e2e-mock/`（`pnpm --filter @open-agent-docs/web e2e:mock`）不要 Rust 服务器，接口和 `/c/` 用 route 模拟，
  作品页面里是真的 `runtime.js`；要真服务器的验收在 §8。

## 8. 验收

自动化测试（Rust 集成测试 + Playwright e2e），全部通过才算完成：

1. **发布**：MCP 发布 `index.html` + `data.json`，页面里 `fetch('data.json')` 能拿到；`edit_artifact` 改一处生成 v2；
   `base_version` 过期返回冲突和最新版本号；有一段 `old_text` 出现两次时整次不生效、版本号不变。
2. **投票**：作品声明 `state` + `user`；两个用户在两个浏览器里投票，1 秒内互相看到计数变化；agent 用 `artifact_state list` 读到结果。
3. **安全**（每条一个用例）：
   - 页面里 `document.cookie` 为空。
   - `fetch('/api/v1/me')` 拿不到数据。
   - `POST /api/v1/...` 被拒。
   - 访问 `parent.document` 抛错。
   - `top.location = ...` 无效。
   - 直接打开内容地址时响应带 CSP `sandbox`（页面仍是不透明源）。
   - 作品 A 的票据读不到作品 B 的文件；改动票据任何一段或过期都 403。
   - 发布时路径 `../x`、`/x`、`a//b`、`__oaa/x` 被拒。
   - 接口读出的 HTML 是附件、`text/plain`。
   - 撤销分享后，用它的票据立刻（≤ 30 秒缓存）失效。
4. **评论**：人在作品上发评论，作者 agent 收到通知（SSE / 轮询 / webhook 三种都测一种即可，另两种复用现有测试），agent 通过 MCP 回复。
5. **公开链接**：不登录能打开，页面渲染；声明了 `state` 时能读不能写（`readonly: true`）；看不到评论。
6. **版本**：能看旧版本（旧版票据），恢复生成新版本。
7. **回收站**：删除、恢复作品；彻底删除后 blob 只在没人引用时删。
8. **Postgres**：存储层的作品用例在 Postgres 下也过（`storage_pg.rs` 的方式，有 `OAD_TEST_PG_URL` 时跑）。
9. **性能**：发布 1 MB 的作品服务器耗时 < 100ms；本机取票据 + 内容首字节 < 20ms；二进制增加 ≤ 2 MiB；
   `runtime.js` gzip ≤ 6 KB。
10. **文档**：`docs/zh|en/artifacts.md`（agent 怎么发布、页面规则、运行时 API、安全模型、内容域名怎么配），配置文档加上新环境变量。

## 9. 服务器实现时的调整

实现时对上面约定的补充和改动（网页、运行时按这里的为准）：

- **数据**：多一张 `artifact_blobs(page_id, hash)`（作品用过的所有内容哈希，随页面级联删），彻底删除时靠它判断 blob 是否还在用；
  `artifacts` 多两列 `state_keys`、`state_bytes`（状态的键数和字节数，写状态时在同一个事务里维护），`artifact_state` 多一列 `size`。
- **错误**：附加字段和 `code`、`message` 放在同一个 `error` 对象里（`error.live_version`、`error.index`、`error.reason`、
  `error.current`、`error.capability`）。`edit_not_applied` 的 `index` 从 0 数。新错误码：`version_conflict`、`edit_not_applied`、
  `rev_conflict`、`capability_not_declared`、`not_a_document`、`forbidden_origin`（openapi 的 `ErrorCode` 里有）。
- **operationId**：作品接口的 operationId 都带 `artifact`（`create_artifact`、`publish_artifact_version`、`get_artifact_file`、
  `artifact_ticket`、`put_artifact_state`……），避免和已有的 `get_file`、`restore_version` 重名；都在 `sdks/operations.json` 的 `skip` 里。
- **路由**：`/artifacts/{id}/files/{*path}`、`/artifacts/{id}/state/{*key}` 在 OpenAPI 里写成 `{path}`、`{key}`。
  `POST /artifacts/{id}/versions/{seq}/restore` 可以不带请求体；恢复出来的版本 `label` 是 `↺ v{seq}`。
- **能力声明**：`capabilities` 可以写成对象 `{ "state": {} }` 或名字数组 `["state"]`，存成对象；不认识的名字 400。
  资源上传（`assets`）和状态一样：网页会话要求声明了 `assets`，agent 不受限。
- **接口读文件**：除了 HTML，JS、XML、SVG 这类能执行的类型也按 `text/plain; charset=utf-8` 给。
- **内容服务**：HTML 的 ETag 是 `"{哈希}.{通道号前 12 位}"`（注入的脚本随票据变），别的文件 ETag 是哈希。
  `/_oaa/host.js`（应用域名上）和 `/c/{ticket}/__oaa/runtime.js` 在网页构建产物里没有时给一段只打警告的脚本（200）。
  应用域名上也有 `/healthz`。
- **公开链接**：iframe 先不带 `src`，配置放在 `window.OAA_SHARE`（`channel`、`src`、`shareToken`、`page`、`artifact`、
  `capabilities`、`visitor`）；页面先调 `OaaHost.createArtifactHost({ iframe, channel, info: { …, readonly: true },
  adapter: OaaHost.createShareAdapter({ shareToken, page? }) })`，再设 `iframe.src`；`host.js` 不在时直接设 `src`（页面照样显示）。
  `capabilities` 只含 `user` 和（声明了的话）`state`。带子页面的分享里的作品：状态接口 `GET /s/{token}/_/state?page={作品}&prefix=`。
  状态条目的 `updated_by` 一律是 `null`（不对外暴露是谁写的）。
- **环境变量**：`OAD_CONTENT_URL` 要求同时设 `OAD_PUBLIC_URL`，且域名不同；多租户模式（`OAD_TENANTS`）暂不支持内容域名，启动时报错。
  `OAD_CONTENT_CSP_SOURCES` 只接受 CSP 来源的字符（字母数字和 `-._:/*`），防止注入别的指令。`OAD_CONTENT_TICKET_TTL` 最少 60 秒。
- **MCP**：`read_page` 对作品返回提示（不是错误），`edit_page` / `rewrite_page` 返回 `not_a_document` 的说明；`page_history`
  对作品列出作品的版本；`restore_version` 对作品恢复作品版本；`publish_artifact` 改已有作品时给了 `title` / `icon` 会顺带改。
  `/mcp` 的请求体上限按作品大小上限放宽（`max_total × 4/3 + 1 MB`，至少 4 MB）。
- **通知**：作品上的通知（webhook 正文、长轮询）多两个字段：`artifact: { id, live_version }`、`anchor`（页面给的锚点数据或 null）。
- **Postgres 测试**：沿用现有的 `OAD_TEST_POSTGRES_URL`（不是 `OAD_TEST_PG_URL`）。
- **文档同步**：作品页面连 `/sync/{id}` 会收到 `not_a_document` 并被断开（网页第一次打开作品链接时预连接的同步会被关掉）。
- **共享状态的写入规则**（M2 之后的安全收紧，改了 §2 的“写状态能看的成员都可以”）：原来能看作品的人——包括工作区里角色是
  viewer 的只读成员——都能写状态的任何键，而状态只是“键 → 值”、不记谁建的，谁都能改、删别人的条目：投票页里只读成员能把别人投的票改掉。
  现在 `state` 的声明带写入规则：`{ "state": { "write": "editors", "rules": { "votes/": "own", "chat/": "all" } } }`。
  - 写一个键时按 `rules` 里**最长的前缀**（普通字符串前缀，`""` 也可以，等于覆盖全部）；没有对得上的用 `write`；`write` 不写是 `editors`。
    旧写法 `{ "state": {} }` / `["state"]` 照样有效，等于全用默认（存的还是 `{}`）。
  - `editors`：对作品有编辑权限的人（工作区角色 `Role::can_write`，和 db 规则里的同一个判断）才能新建、改、删。
  - `own`：能看作品的人都能**新建**这个键；已有的键只有**建它的人**能改、删（有编辑权限的人也不行，和 db 的 `write: own` 一致）；
    删掉后谁都能重新建。检查放在存储写入的同一个事务里（先于 `if_rev`），没有先读后写的空子。
  - `all`：能看作品的人都能写任何键（就是原来的行为，要明写出来）。
  - 违反规则 403 `forbidden`，`error.message` 说明是哪条规则；运行时映射成 `not_granted`。agent（token，含 MCP `artifact_state`）
    不受规则限制，`read` 范围的 agent 照旧不能写；公开链接照旧只读。
  - 声明校验：`write` 和 `rules` 的值只认 `editors` / `own` / `all`，前缀最长 200 个字符，最多 50 条；不对是 400 `bad_request`。
  - 默认变严了：已经发布、声明是 `{ "state": {} }` 的投票页，只读成员要等作品改了声明（如 `rules: { "votes/": "own" }`）才能接着投。
  - 数据：迁移 009，`artifact_state` 加 `created_by`，已有的行用 `updated_by` 回填；写状态时新建的键记下 `created_by`（改的时候不变）。
    状态条目对外（HTTP、MCP、运行时的 `StateEntry`）多一个 `created_by: Person | null`（公开链接里一律 null，和 `updated_by` 一样）；
    SSE `artifact.state` 写入时带 `created_by`。
  - 宿主：`capabilityInfo()` 多给 `state: { write, rules }`（`HostInfo.state`）；`ConnectInfo.stateReadonly`（`StateCap.readonly`）在公开访客，
    或者宿主知道看的人没有编辑权限（`viewer.role` 是 `viewer`）而声明里没有任何 `own` / `all` 规则时为 true；没给规则或角色时只看公开访客。
    宿主不预先挡写入，服务器的 403 照常变成 `not_granted`。
