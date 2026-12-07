# embed-elements：纯 HTML 里放编辑器、作品（Web Components）

宿主是一个纯 HTML 页面（`index.html`，没有 React、没有打包），用 `@open-agent-artifacts/elements` 的 `<oad-editor>`、`<oad-viewer>`、`<oad-database>`
（作品的 `<oaa-artifact>` 在 `artifact.html`，见下面）；
加一个几十行的 Node 服务（`server.mjs`）：宿主自己管登录，给浏览器发 Open Agent Artifacts 的 JWT。元素带着 JWT **直连** Open Agent Artifacts（另一个端口，跨域：
服务器对 `OAA_ALLOWED_ORIGINS` 里的宿主回 CORS 头），图片、文件用签名地址显示。

```
浏览器 ──► server.mjs（:5184）─┬ /token：当前用户的 JWT（signJwt）
   │                           ├ /host/page：后端替当前用户建好演示的页面（带一张图）和库（withUser）
   │                           ├ /host/artifact：后端建好演示的作品（artifact/index.html，午饭投票）
   │                           └ /oad/*：@open-agent-artifacts/elements 的 dist（真实项目换成 CDN）
   └──── 直连（CORS）────────► open-agent-artifacts serve（OAA_AUTH=jwt，OAA_ALLOWED_ORIGINS=http://localhost:5184，:8848）
                                 /api/*、协作编辑的 WebSocket、图片（?exp=&sig= 签名地址）
```

第二种写法：`PROXY=1 pnpm start`，宿主把 `/api/*`（含 WebSocket）原样转给 Open Agent Artifacts，元素不给 `base-url`（同源）。
Open Agent Artifacts 只听内网、或者不想让浏览器看到它的地址时用。

## 跑起来

```sh
# 1. Open Agent Artifacts（JWT 登录，允许宿主页面跨域）
OAA_AUTH=jwt OAA_JWT_SECRET=change-me-change-me-change-me OAA_ALLOWED_ORIGINS=http://localhost:5184 \
  open-agent-artifacts serve --port 8848

# 2. 宿主
pnpm install
pnpm --filter @open-agent-artifacts/client build && pnpm --filter @open-agent-artifacts/elements build
OAA_JWT_SECRET=change-me-change-me-change-me OAA_URL=http://127.0.0.1:8848 pnpm start   # http://localhost:5184
```

打开 http://localhost:5184 是 Alice，右上角能换成 Bob（演示用的“登录”，真的服务换成自己的会话）。页面底下的日志能看到 `oad-ready`、`oad-change` 这些事件。

`pnpm smoke`（`OAA_BINARY=` 指向编好的 `open-agent-artifacts`）把上面整个走一遍：起服务器和宿主，检查接口、WebSocket 都直连服务器（没走宿主），
编辑器和只读视图里的图片显示出来（签名地址），浏览器里两个人写字、看到对方写的，样式进了 Shadow DOM、数据库的弹出菜单能用、拿掉编辑器后 WebSocket 断开；
最后用 `PROXY=1` 再起一个宿主，看转发的写法图片也出得来。

## 看点

- `index.html`：元素的 `getToken` 指到宿主的 `/token`；JWT 快过期（这里故意只给 10 分钟）、遇到 401 时元素自己来换。
- `server.mjs`：`signJwt` 给浏览器签 JWT；`createClient({ jwtSecret }).withUser(...)` 是后端替用户调接口。两个都在 `@open-agent-artifacts/client/node`。
- 直连要服务器的 `OAA_ALLOWED_ORIGINS` 里有宿主页面的 origin（`http://localhost:5184`）：CORS、WebSocket 握手的 Origin 检查都看它。
  上线时设成宿主的域名，`OAA_PUBLIC_URL` 设成浏览器连 Open Agent Artifacts 的地址（`server.mjs` 也读 `OAA_PUBLIC_URL` 告诉页面）。
- 图片：`<img>` 带不了 JWT。元素先把图片地址交给 `POST /api/v1/files/sign` 换成签名地址（`?exp=&sig=`，默认 24 小时有效），`<oad-viewer>` 拿到的 `format=html` 里本来就是签名地址。
- 换主题：`index.html` 里 `oad-editor { --oad-accent: … }`（CSS 变量写在元素上）。

## 作品：`<oaa-artifact>`

打开 http://localhost:5184/artifact：宿主后端（`server.mjs` 的 `demoArtifact`）用 `createArtifact` 建一个作品——`artifact/index.html` 是一个午饭投票，
声明了 `state`（`votes/` 下每人只能写自己的）、`user`、`downloads`。`artifact.html` 里：

```html
<oaa-artifact id="vote" follow="live" lang="zh"></oaa-artifact>
<script type="module">
  const vote = document.getElementById('vote')
  vote.getToken = () => fetch('/token').then((r) => r.json()).then((j) => j.token)
  vote.server = baseUrl        // Open Agent Artifacts 的地址（直连，CORS）
  vote.artifact = artifactId   // 或者直接写在属性上
  vote.addEventListener('oaa-error', (e) => console.warn(e.detail.code, e.detail.message))
</script>
```

- 投票走作品的共享状态：用 token 的身份写（和在网页里一样），换成 Bob（右上角）或者开两个窗口，票数实时变；
- 高度默认 `auto`：作品里点“看看谁投了什么”，iframe 跟着变高（运行时用 ResizeObserver 报高度，最多 100 毫秒一次）；
- “后端发一个新版本”：`server.mjs` 用 `editArtifact` 按 old_text 改标题，`follow="live"` 的元素自动换上（发 `oaa-version`、`oaa-ready`）；
- “导出 CSV”：页面的 `downloads.save` → 元素发 `oaa-download`（可以 `preventDefault()` 自己处理），不拦就由浏览器下载；
- 右边那个是没有权限的人（JWT 里的 `workspaces` 是空的）：`oaa-error`，界面上写“没有权限看这个作品”；
- 右上角换深色、English：元素马上告诉页面（`oaa.on('theme')`、`oaa.on('lang')`），不重新加载。

作品的页面跑在服务器的内容地址上（沙箱 iframe），服务器的 `OAA_ALLOWED_ORIGINS` 里要有宿主的 origin（内容的 `frame-ancestors` 也看它）。

`pnpm smoke:artifact` 把这些走一遍（显示、两个人投票实时同步、自动高度、JWT 快过期时自己换和 401 后换了重发、没权限报 `oaa-error`、下载、
主题和语言、follow）：

```sh
pnpm --filter @open-agent-artifacts/web build   # 服务器给作品页面的运行时（/c/…/__oaa/runtime.js）来自网页的构建产物
OAA_BINARY=$PWD/target/debug/open-agent-artifacts pnpm --filter @open-agent-artifacts/example-embed-elements smoke:artifact
```

服务器用 `OAA_WEB_DIR`（不给是仓库里的 `apps/web/dist`）；端口自己找空闲的（`OAA_PORT`、`PORT` 可以指定），截图放在系统临时目录（`SHOTS` 可以指定）。
