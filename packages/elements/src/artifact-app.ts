// <oaa-artifact> 按需加载的那部分：作品信息、看的人、票据 → 先建宿主桥再设 iframe 的 src（和网页的 frame.tsx 一样）→
// 工作区 SSE 里这个作品的状态、记录、评论、新版本推给页面。
//   - 能力用 token 的身份调接口（宿主桥的 fetch 是元素的 authFetch：快过期先换，401 换了再试）；
//   - height="auto"：连上时要 autoHeight，页面报高度（运行时节流 100ms）就改 iframe 的高度；
//   - follow="live"：来了新版本换一张票据、一个新的 iframe（这个页面自己 content.save 出来的版本不换，页面已经有了）；
//   - SSE 的 resync（权限变了）：重新拉一次作品，看不到了就报 oaa-error、拆掉；room 被服务器用 4404 关掉（权限收回）也一样，
//     code 是 not_found；
//   - downloads：先发 oaa-download（可以 preventDefault），没人拦就在宿主页面里下载。
import {
  ARTIFACT_ALLOW,
  ARTIFACT_SANDBOX,
  createArtifactHost,
  createHttpAdapter,
  hostInfoFromArtifact,
  pushWorkspaceEvent,
  versionChangeFromEvent,
  type ArtifactHost,
  type HostAdapter,
  type Person,
} from '@open-agent-artifacts/artifact-runtime/host'
import { ApiError, type Artifact, type ArtifactTicket, type EventsHandle } from '@open-agent-artifacts/client/core'
import type { ArtifactApp, ArtifactHostContext } from './artifact.ts'
import type { ElementHost } from './base.ts'
import type { OaaDownloadDetail, OaaReadyDetail, OaaVersionDetail } from './types.ts'

/** 自动高度时，页面还没报高度前 iframe 多高 */
const FIRST_HEIGHT = 160

export function mountArtifact(h: ElementHost, ctx: ArtifactHostContext): () => void {
  const { el, bearer } = ctx
  const client = h.client
  const id = el.artifact
  const pinned = el.version
  const fixed = el.fixedHeight
  let alive = true
  let viewer: Person | null = null
  let host: ArtifactHost | null = null
  let frame: HTMLIFrameElement | null = null
  let events: EventsHandle | null = null
  /** 正在显示的版本 */
  let shown = 0
  /** 已经报过错、拆掉了（resync 和 room 的 4404 可能前后脚到，只报一次） */
  let stopped = false
  /** 第几次加载（换票据时旧的回答作废） */
  let loads = 0
  /** 页面自己 content.save 出来的版本，和还没回来的 save */
  const own = new Set<number>()
  const saving = new Set<Promise<unknown>>()
  /** 上一个 iframe 的高度：换版本时新的先用它，不跳 */
  let lastHeight = FIRST_HEIGHT

  const box = document.createElement('div')
  box.className = 'oaa-box'
  box.setAttribute('part', 'box')
  box.setAttribute('aria-busy', 'true')
  h.mount.replaceChildren(box)

  // 宿主桥的请求：用元素的 fetch（带 token、会续）；用 token 时不带 cookie（跨域时服务器不用另开 Allow-Credentials）
  const hostFetch: typeof fetch = (input, init = {}) => ctx.fetch(input, bearer ? { ...init, credentials: 'omit' } : init)

  const applyHeight = () => {
    const fh = el.fixedHeight
    box.classList.toggle('is-fixed', fh !== null)
    if (fh !== null) box.style.setProperty('--oaa-height', fh)
    else box.style.removeProperty('--oaa-height')
  }
  applyHeight()

  const app: ArtifactApp = {
    look() {
      host?.setTheme(el.resolvedTheme)
      host?.setLang(el.resolvedLang)
    },
    height: applyHeight,
  }
  el.app = app

  // 主题 auto：跟着系统变
  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
  const onScheme = () => el.theme !== 'light' && el.theme !== 'dark' && host?.setTheme(el.resolvedTheme)
  mq?.addEventListener?.('change', onScheme)

  /** 页面 content.save：记下出来的版本，SSE 的 artifact.version 是它时不重新加载 */
  const watchSaves = (a: HostAdapter): HostAdapter => {
    if (!a.contentSave) return a
    const save = a.contentSave.bind(a)
    return Object.assign(Object.create(a) as HostAdapter, {
      contentSave: (...args: Parameters<NonNullable<HostAdapter['contentSave']>>) => {
        const p = save(...args).then((r) => {
          own.add(r.version)
          return r
        })
        saving.add(p)
        p.finally(() => saving.delete(p)).catch(() => {})
        return p
      },
    })
  }

  function show(a: Artifact, tk: ArtifactTicket) {
    host?.dispose()
    host = null
    frame?.remove()
    shown = tk.version
    box.setAttribute('aria-busy', 'true')
    const f = document.createElement('iframe')
    f.className = 'oaa-frame'
    f.setAttribute('part', 'frame')
    f.setAttribute('sandbox', ARTIFACT_SANDBOX)
    f.setAttribute('allow', ARTIFACT_ALLOW)
    f.setAttribute('referrerpolicy', 'no-referrer')
    f.title = a.title || (el.resolvedLang === 'zh' ? '作品' : 'Artifact')
    f.dataset.version = String(tk.version)
    if (fixed === null) f.style.height = lastHeight + 'px'
    box.append(f)
    frame = f

    const adapter = watchSaves(
      createHttpAdapter({
        baseUrl: h.baseUrl,
        artifactId: a.id,
        workspaceId: a.workspace_id,
        fetch: hostFetch,
        token: () => ctx.token(),
        // 服务器用 4400–4499 关掉 room（4404：权限收回、作品没了）：和接口回 404 一样报错、拆掉
        onRoomClosed: (e) => {
          if (alive && frame === f) stopWith(new ApiError(e.code === 'not_found' ? 404 : e.code === 'forbidden' ? 403 : e.code === 'unauthorized' ? 401 : 400, e.code, e.reason || e.code))
        },
      }),
    )
    const me = viewer!
    const hb = createArtifactHost({
      iframe: f,
      channel: tk.channel,
      adapter,
      info: hostInfoFromArtifact(a, { version: tk.version, viewer: me, theme: el.resolvedTheme, lang: el.resolvedLang }),
      onPageError: (e) => console.warn('[oaa] 作品页面出错：' + e.message, e.stack ?? ''),
      ...(fixed === null
        ? {
            onResize: (px: number) => {
              lastHeight = px
              if (frame === f) f.style.height = px + 'px'
            },
          }
        : {}),
      onDownload: ({ blob, filename, mime }) => {
        const d: OaaDownloadDetail = { artifact: a.id, filename, mime, size: blob.size, blob }
        return h.emit('oaa-download', d, true)
      },
    })
    host = hb
    let ready = false
    f.addEventListener('load', () => {
      if (frame !== f || ready) return
      ready = true
      f.classList.add('is-loaded')
      box.removeAttribute('aria-busy')
      const d: OaaReadyDetail = { artifact: a.id, version: tk.version, title: a.title ?? '' }
      h.emit('oaa-ready', d)
    })
    f.src = /^https?:/i.test(tk.url) ? tk.url : h.baseUrl + tk.url
  }

  /** 拿作品、看的人、票据，显示 version（null 是最新版） */
  async function load(version: number | null) {
    const n = ++loads
    stopped = false
    try {
      const [a, me, tk] = await Promise.all([
        client.artifact(id),
        viewer ? null : client.me(),
        client.artifactTicket(id, version ? { version } : {}),
      ])
      if (!alive || n !== loads) return
      if (me) {
        const role = me.workspaces?.find((w) => w.id === a.workspace_id)?.role ?? null
        viewer = { id: me.user.id, name: me.user.name, kind: me.user.kind === 'agent' ? 'agent' : 'user', avatar: me.user.avatar ?? null, role }
      }
      show(a, tk)
      if (!events) listen(a.workspace_id)
    } catch (e) {
      if (alive && n === loads) stopWith(e)
    }
  }

  /** 出错了：拆掉 iframe，报 oaa-error */
  function stopWith(e: unknown) {
    if (stopped) return
    stopped = true
    host?.dispose()
    host = null
    frame?.remove()
    frame = null
    events?.close()
    events = null
    h.fail(e)
  }

  async function onVersion(d: unknown) {
    const v = versionChangeFromEvent(d)
    if (!Number.isFinite(v.version)) return
    const follow = el.follow === 'live' && pinned === null
    // 页面自己存的：等 save 回来再判断（SSE 可能比 save 的回答先到）
    if (saving.size) await Promise.allSettled([...saving])
    if (!alive) return
    const reload = follow && v.version > shown && !own.has(v.version)
    const detail: OaaVersionDetail = { artifact: id, version: v.version, by: v.by ? { id: v.by.id, name: v.by.name, kind: v.by.kind } : null, followed: reload }
    h.emit('oaa-version', detail)
    if (reload) load(v.version)
    else host?.pushVersion(v)
  }

  function listen(ws: string) {
    const es = client.events(ws)
    events = es
    es.on('*', (d, name) => {
      if (!alive) return
      if (name === 'artifact.version') {
        if ((d as { page_id?: string })?.page_id === id) onVersion(d)
        return
      }
      if (host) pushWorkspaceEvent(host, id, name, d)
      // 访问设置、成员变了：看看还能不能看
      if (name === 'resync')
        client.artifact(id).catch((e) => alive && stopWith(e))
    })
    es.onError((e) => console.warn('[oaa] 实时更新连不上（' + e.code + '）：页面不会自动收到别人的改动', e))
  }

  load(pinned)

  return () => {
    alive = false
    loads++
    mq?.removeEventListener?.('change', onScheme)
    events?.close()
    host?.dispose()
    frame?.remove()
    if (el.app === app) el.app = null
  }
}
