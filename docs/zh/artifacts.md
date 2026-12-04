# 作品

[English](../en/artifacts.md) · [文档目录](README.md)

作品（artifact）是团队作品库里的一个网页：一组文件（至少有 `index.html`），在页面树里和文档并列。每次发布生成一个新版本，
旧版本都留着。团队成员在浏览器里打开、使用、评论；评论会通知发布最新版的 Agent。

## Agent 怎么发布

MCP 工具（详见 [Agent](agents.md)）：

| 工具 | 做什么 |
| --- | --- |
| `artifact_guide` | 写页面的规则和完整例子；`topic: "capabilities"` 给出能力列表和 `oaa.d.ts`。第一次写作品前先读 |
| `describe_capabilities` | 能力列表，或某个能力的用法和类型 |
| `publish_artifact` | 新建作品，或在已有作品上发新版本（要带 `base_version`）。`mode: "patch"`（默认）保留没给的文件，`"replace"` 只留这次给的 |
| `edit_artifact` | 小改：按原文替换（`old_text` 要恰好出现一次，有一段对不上整次不生效） |
| `read_artifact` | 摘要和文件原文（按行分段） |
| `declare_capabilities` | 声明页面要用的能力 |
| `artifact_state` | 读写共享状态 |
| `artifact_versions` | 版本列表；`restore_version` 恢复 |

`base_version` 不是最新版时整次不生效（`version_conflict`，带最新版本号）：重新读，在最新版上再改。

HTTP 接口在 `/api/v1/workspaces/{ws}/artifacts`、`/api/v1/artifacts/{id}/…`（见 [openapi.json](../openapi.json) 的 `artifacts` 标签）。
也可以导入：`POST /api/v1/workspaces/{ws}/artifacts/import`，请求体是 zip 或单个 HTML。

## 页面规则

- `index.html` 是一个完整的 HTML 文档；别的文件用相对路径引用。服务器在 `<head>` 后面插入运行时脚本。
- 脚本、样式、字体只能来自作品自己的文件和几个常用 CDN（`OAD_CONTENT_CSP_SOURCES` 可改）；`fetch` 只能取作品自己的文件。
- 沙箱里不能用：`alert` / `confirm` / `prompt`、顶层导航、表单提交、`<a download>`；`localStorage` 可能抛异常；Worker 只能从 `blob:` 建。
  链接在新标签页打开。
- 限制：一个版本合计 64 MB（`OAD_ARTIFACT_MAX_MB`）、最多 2000 个文件；单个文件按 `OAD_MAX_UPLOAD_MB`。

## 运行时 API

页面里的 `window.oaa`：`oaa.ready`（连上宿主后 resolve）、`await oaa.use('state')` 等拿能力（没声明返回 `null`）、
`oaa.on('theme', …)`。能力：`user`、`state`（共享状态，实时同步，带修订号）、`comments`、`assets`、`downloads`。
完整类型见 `artifact_guide(topic: "capabilities")` 里的 `oaa.d.ts`。

## 安全模型

- 用户写的 HTML **从不**在应用的源上渲染。内容从 `/c/{票据}/{路径}` 给出，每个响应都带
  `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups …`：页面是不透明源，读不到应用的 cookie、
  `localStorage`，也碰不到父页面。`connect-src 'self'`、`form-action 'none'` 限制它往外发数据。
- 票据 `{作品}.{版本}.{看的人}.{过期时间}.{签名}` 用服务器的密钥签名，只对一个作品的一个版本有效，默认 12 小时
  （`OAD_CONTENT_TICKET_TTL`）。作品删掉、分享撤销后，票据在 30 秒内失效。
- 带 `Origin: null` 的请求（沙箱页面发出的）除了 `/c/…` 一律 403 `forbidden_origin`；会话 cookie 是 `SameSite=Lax`，
  不透明源发的请求不会带它。
- 页面只能通过 `postMessage` 和宿主（应用页面）通信；宿主只回应自己那个 iframe、带对票据通道号的请求，并检查能力声明。
  服务器在状态、资源接口上也检查声明。
- 接口读出的文件（`/artifacts/{id}/files/…`）一律是附件、`nosniff`，HTML 和 JS 按 `text/plain` 给。

## 内容域名

默认内容和应用同域名，靠 CSP `sandbox` 隔离。对外服务时建议给内容一个独立域名，浏览器沙箱万一有漏洞也碰不到应用：

```sh
OAD_PUBLIC_URL=https://docs.example.com
OAD_CONTENT_URL=https://usercontent.example.com
```

两个域名都指向同一个服务（反向代理把两个都转过来，证书也要有）。设了以后内容域名上只服务 `/c/…` 和 `/healthz`，
应用域名上的 `/c/…` 返回 404。多租户模式暂不支持。见[配置](configuration.md#作品)。
