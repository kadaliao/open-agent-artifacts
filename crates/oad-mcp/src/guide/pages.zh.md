# 怎么写作品页面

作品（artifact）是团队作品库里的一个网页：一组文件（至少有 `index.html`），每次发布生成一个新版本。团队成员在浏览器里打开、
使用、评论；评论会回到你这里。页面跑在沙箱 iframe 里（不透明源），跟外面打交道只能通过运行时 `window.oaa`。

## 先看有没有合适的类型

团队要的东西如果是常见的一类（清单、看板、投票、表单……），先 `list_types` 看工作区里有没有现成的**类型**。类型提供做好的页面，
你只写内容（一般是一个 JSON 文件），不用写 HTML，也不用操心样式和能力声明：

1. `list_types`：工作区能用的类型（内置的、工作区装的，还有原生的文档、数据库）。
2. `describe_type(type)`：这个类型的写作说明（`SKILL.md`）、内容文件放在哪（`content.root`、主内容文件 `content.index`）、
   内容的 JSON Schema（有的话）和模板里的文件。照说明写内容。
3. `create_from_type(type, title, files?)`：建作品。`files` 盖掉模板里的同名文件，路径都要在 `content.root` 下（如 `content/board.json`）。
4. 之后照常用 `read_artifact` / `edit_artifact` / `publish_artifact` 改，但只能动 `content.root` 下的文件（页面是类型的）；
   主内容文件不符合 schema 时发布会被拒，错误里列出哪里不对。

`doc` 和 `database` 是原生类型：`create_from_type(type: "doc", files: [{ path: "content.md", … }])` 建文档；数据库用 `db_create` 等工具。
没有合适的类型、或者要做的东西很特别，再按下面写自由的 HTML 作品。

## 页面要求

- `index.html` 写成一个完整的 HTML 文档：`<!DOCTYPE html>`、`<html lang="…">`、`<head>`（`<meta charset="utf-8">`、
  `<meta name="viewport" content="width=device-width, initial-scale=1">`、`<title>`）、`<body>`。
  服务器会在 `<head>` 后面自动插入运行时脚本，不用自己引。
- 作品里的其他文件用相对路径：`<script src="app.js"></script>`、`<link rel="stylesheet" href="css/site.css">`、
  `fetch('data.json')`、`<img src="img/logo.png">`。不要用 `/` 开头的绝对路径。
- 能从外面加载的（CSP 白名单）：脚本、样式、字体可以来自 `https://cdnjs.cloudflare.com`、`https://cdn.jsdelivr.net`、
  `https://unpkg.com`、`https://cdn.tailwindcss.com`；字体还可以用 Google Fonts（`fonts.googleapis.com`、`fonts.gstatic.com`）。
  这是默认的名单，服务器和工作区的管理员可以改；不确定时把库下载下来最稳。
  别处的库：下载下来，作为作品自己的文件一起发布。图片、音视频只能是作品自己的文件，或者 `data:` / `blob:`。
- `fetch` / `XMLHttpRequest` / `WebSocket` 只能取作品自己的文件，不能调外部接口，也不能调本站接口。
  页面要的数据：写进 `data.json` 一起发布，或者用 `state` 能力（共享状态）。
- 做成响应式（手机上也能用），浅色、深色都好看（见下面的主题）。

## 沙箱里不能用的

| 不能用 | 改用 |
|---|---|
| `alert` / `confirm` / `prompt` | 页面里自己画提示条、对话框 |
| 顶层导航（`top.location = …`、`target="_top"`） | 普通链接 `<a href="https://…" target="_blank" rel="noopener">`：链接都在新标签页打开 |
| 表单提交（`<form action>`） | 用 JS 处理：`form.addEventListener('submit', e => { e.preventDefault(); … })` |
| `<a download>`、blob 链接下载 | `downloads` 能力：`(await oaa.use('downloads')).save(text, 'data.csv', 'text/csv')` |
| `localStorage` / `sessionStorage` / `IndexedDB` / `document.cookie`（可能不可用，访问会抛异常） | 要留下来、要大家看到的用 `state` 能力；临时的放内存。碰存储一定要 `try/catch` |
| 从地址新建 Worker（`new Worker('w.js')`） | 只能从 `blob:` 地址建：`new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))` |
| 访问 `parent` / `top` 的页面 | 不需要：用运行时 |
| `navigator.clipboard`（可能被拒） | `try/catch`，失败时让用户手动复制 |

## 运行时 `window.oaa`

```html
<script>
  oaa.ready
    .then(async ({ artifact, theme }) => {
      const state = await oaa.use('state') // 没声明、或者当前环境不提供 → null
      if (state) { /* 用共享状态 */ }
    })
    .catch(() => {
      // 不在宿主里（直接打开了内容地址）：照样显示静态内容
    })
</script>
```

- **先声明再用**：`publish_artifact(…, capabilities: {"state": {}, "user": {}})` 或 `declare_capabilities`。
  没声明的能力 `oaa.use()` 返回 `null`。
- 能力：`user`（当前的人、成员列表）、`state`（共享状态：所有人看到同一份，实时同步；默认只有对作品有编辑权限的人能写，
  要让大家都能写就按键的前缀声明规则，如 `{"state": {"rules": {"votes/": "own"}}}`）、`comments`（评论）、
  `assets`（上传文件）、`downloads`（下载文件）。用法看 `artifact_guide(topic: "capabilities")` 或 `describe_capabilities`。
- 页面在没有能力时也要能显示：`use()` 返回 `null`；公开链接的访客是只读的（`state.readonly === true`，写会失败）；
  写入规则不让写的人写状态会抛 `not_granted`，要接住并提示。
- 主题：`<html>` 上有 `data-theme="light"` 或 `"dark"`，跟着应用切换；CSS 用 `[data-theme="dark"] …` 写深色样式，
  JS 用 `oaa.on('theme', t => …)`。
- 语言：`(await oaa.ready).lang` 是应用的界面语言（`'zh'` 或 `'en'`，`<html lang>` 上也有），切换时 `oaa.on('lang', l => …)`
  回调。页面自己的按钮、提示用这个语言写；内容本身原来是什么语言就是什么语言。
- 页面里没捕获的错误会显示给打开它的人，他们可以转给你；写代码时注意边界情况（空数据、网络失败）。

## 发布和改版

- **新作品**：`publish_artifact(title, files: [{ path: "index.html", content: "<!DOCTYPE html>…" }], capabilities?)`。
  二进制文件（图片、字体）用 `content_base64`。返回 `artifact_id` 和版本号。
- **改版前先读**：`read_artifact(artifact_id)` 看最新版本号和文件。
- **小改用 `edit_artifact`**：`edit_artifact(artifact_id, base_version, path?, edits: [{ old_text, new_text }])`。
  `old_text` 要和文件原文一字不差（包括空白），而且在文件里只出现一次；多段按顺序替换，有一段对不上就整次不生效。
  失败时会告诉你第几段、为什么：先 `read_artifact` 看清现在的内容，带上更多上下文再试。
- **大改用 `publish_artifact`**：带上 `artifact_id` 和 `base_version`。默认 `mode: "patch"`：没给的文件保留；
  `mode: "replace"`：只留这次给的；`remove: ["old.js"]` 删文件。
- `base_version` 必须是最新版。冲突（别人刚发了新版）时**不要盲目重试**：重新 `read_artifact`，在最新版上再改。
- 每次发布都是新版本，旧版本都留着：`artifact_versions` 看历史，`restore_version` 恢复（恢复也是生成一个新版本）。
- 限制：一个版本合计 64 MB、最多 2000 个文件；路径不能以 `/` 开头或结尾，不能有 `..`、空段、`\`，不能以 `__oaa/` 开头。

## 一个完整的小例子：投票

```html
<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>午饭吃什么</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 560px; margin: 2rem auto; padding: 0 1rem; }
    [data-theme="dark"] body { background: #111; color: #eee; }
    button { margin: .25rem; padding: .5rem 1rem; }
  </style>
</head>
<body>
  <h1>午饭吃什么</h1>
  <div id="opts"></div>
  <p id="note"></p>
  <script>
    const options = ['面', '饭', '沙拉']
    const render = (counts, mine) => {
      document.getElementById('opts').innerHTML = options
        .map(o => `<button data-o="${o}">${o === mine ? '✓ ' : ''}${o}（${counts[o] || 0}）</button>`)
        .join('')
    }
    oaa.ready.then(async () => {
      const [state, user] = [await oaa.use('state'), await oaa.use('user')]
      if (!state || !user) return render({}, null)
      const me = await user.me()
      const refresh = async () => {
        const votes = await state.list('votes/')
        const counts = {}
        votes.forEach(v => { counts[v.value] = (counts[v.value] || 0) + 1 })
        render(counts, votes.find(v => v.key === 'votes/' + me.id)?.value)
      }
      document.getElementById('opts').onclick = async e => {
        const o = e.target.dataset.o
        if (!o || state.readonly) return
        try {
          await state.set('votes/' + me.id, o)   // 键里是自己的 id：votes/ 的规则是 own，只能改自己那一票
        } catch (err) {
          document.getElementById('note').textContent = err.code === 'not_granted' ? '没有投票的权限' : '没投上：' + err.message
        }
      }
      state.subscribe('votes/', refresh)
      if (state.readonly) document.getElementById('note').textContent = '只读：登录后才能投票'
      refresh()
    }).catch(() => render({}, null))
  </script>
</body>
</html>
```

发布：`publish_artifact(title: "午饭吃什么", files: [{ path: "index.html", content: … }], capabilities: { "state": { "rules": { "votes/": "own" } }, "user": {} })`。
`votes/` 的规则是 `own`：能看作品的人都能投（建自己的 `votes/<id>`），只有建它的人能改、删，别人的票动不了；
不写规则时共享状态只有对作品有编辑权限的人能写，只读成员投不了。之后用 `artifact_state(artifact_id, action: "list", prefix: "votes/")` 读结果。
