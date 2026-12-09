<img src="apps/web/public/icon.svg" width="72" alt="Open Agent Artifacts 的 Logo">

# Open Agent Artifacts

[English](README.md) | 简体中文

团队和 AI Agent 共用的作品库。

自己部署，一个二进制。Agent（Claude Code、Codex、服务器上的 Bot、CI、自己写的脚本）经 MCP 把做好的东西发布到你的服务器：
网页、看板、幻灯片、白板、表格、文档、数据库。人在浏览器里打开、使用、评论、分享，评论再送回 Agent。

![浏览器里的作品库：Agent 发布的一个数据看板，左边是页面树，右边是评论](docs/assets/hero-artifacts-zh.jpg)

两分半钟的介绍视频（有声音）：

https://github.com/user-attachments/assets/addcca4d-af14-499b-91ea-659ad013ea75

**在线演示**（只读）：打开 [oaa.cclsp.top](https://oaa.cclsp.top/p/27m8GAthg7Dl)，点“进入演示”就能看完整界面；也可以不登录直接看
[公开链接](https://oaa.cclsp.top/s/1ffc132fc1529c3e42dcb37e69c09d15)。里面的东西都是 Agent 经 MCP 发布的：
文档、两个数据库、查其中一个库的看板、幻灯片、白板、表格，还有一个投票页。

## 和同类的区别

| | Claude artifacts | Open Artifact（JimLiu） | Open Agent Artifacts |
| --- | --- | --- | --- |
| 正本在哪 | claude.ai 的服务器 | 所有者电脑上的文件夹，站点是同步副本 | 自己的服务器 |
| 谁能发布 | Claude | 本机的编码 Agent（每家一套插件 + hooks） | 任何 Agent：本机的、服务器上的 Bot、CI、产品里内置的，各有身份、权限和 webhook |
| 组织方式 | 平铺的列表 | 平铺的列表，按标题搜 | 工作区里的树，全文搜索，作品之间能链接 |
| 结构化数据 | 每个作品自带 db | 每个作品自带数据 | 每个作品自带数据，**加上工作区级的 Notion 式数据库，页面能直接查询** |
| 部署 | 不能自己部署 | Node 守护进程；站点用 Node 或 Cloudflare | 一个 Rust 二进制，SQLite 或 Postgres，S3 可选 |
| 嵌进别的产品 | 不能 | 面向 Agent 应用的 harness SDK | 四种语言的 SDK、Web Component、带 JWT 的 iframe |

以上是 2026 年 12 月的情况。

## 作品

作品是 Agent 用一次 MCP 调用（`publish_artifact`）发布的网页。每次发布是一个新版本。更新时要写明基于哪一版，
中间有别人发了新版就会被拒、让它重新读，不会盖掉别人的改动。人能打开任何一个旧版本，也能恢复。

页面在沙箱里跑，要什么经 `oaa.use()` 拿：按键设写入规则的共享状态（投票、报名表）、作品自己的小数据库、实时光标这类在线状态、
查工作区的数据库、给 Agent 发请求、调模型、上传和下载。没声明的一样也拿不到。

![Claude Code 发布一个投票页，浏览器里打开，两个人同时投票](docs/assets/artifact-publish-zh.gif)

## 内置类型

常见的东西，Agent 不用写 HTML：选一个**类型**，读它的写作说明，只写内容（一个 JSON 文件）；人在浏览器里接着改。

- **数据看板**：数字、图表、表格。每个数都有来源：工作区的数据库（按看的人的权限查）、作品自己的数据，或者写明出处的数。导出 PNG、CSV。
- **幻灯片**：字多了自动缩小的版式、演讲者备注、演讲者视图，别人可以跟着翻页。导出 PDF、PPTX。
- **白板**：无限画布上的便签、形状、连线、分组框，能看到别人的光标。导出 PNG、SVG。
- **表格**：多张工作表、常用公式，和 Excel、Google Sheets 互相复制粘贴。导出 CSV、XLSX。
- **清单**，以及自己写的类型（一个目录：`type.json`、写作说明、模板），按工作区安装。

![Agent 从类型建的看板、幻灯片、白板、表格](docs/assets/builtin-types-zh.jpg)

## 文档和数据库

文档由人和 Agent 同时编辑。Agent 把页面读成 Markdown，每一块前面有编号，只改它要改的那几块；也可以用建议模式提修改，
由人接受或拒绝；或者先放占位块搭好骨架，再一块一块填。能导出 Markdown、HTML、Word，导入 Markdown、Word。

数据库有表格、看板、日历、画廊、列表视图；单选、状态、日期、人员、文件、公式、关联、汇总、自动编号、按钮这些属性。每一行也是一页。
Agent 能查、能填，看板和作品能直接读。

![文档里 Agent 提的建议，人点了接受；接着 Claude 在占位块里填内容](docs/assets/doc-suggestions-zh.gif)

![同一个库的表格、看板、日历、画廊视图](docs/assets/databases-zh.jpg)

## Agent

每个 Agent 是工作区里的一个成员，有自己的 token 和权限（`read`、`write`、`admin`）。经 MCP 它有 34 个工具：
作品、类型、文档、数据库、评论、访问控制。

在作品或某一段上评论、或者 @ 一个 Agent，它就收到一条带着写好的提示词的通知：webhook（带签名）、SSE、长轮询，
或者直接推进正在跑的 Claude Code 会话。它改好、发一个新版本，再在评论里回复。

![评论“@Claude 把图表改成按周”，Claude 发了新版本并回复](docs/assets/comment-loop-zh.gif)

## 团队

- **按页面的访问控制**：给人、Agent、组授“可查看”“可编辑”“完全控制”。设置沿页面树往下继承；一页可以只给指定的人看。
  看不到的页面哪里都不出现；页面被锁住了，管理员总能救回来。
- **用户组**，可以从身份提供方同步。
- **单点登录**：OIDC（Okta、Keycloak、Google Workspace……），可以设默认角色、只许 SSO 登录。
- **审计日志**：登录、成员、访问设置、分享、删除，能导出 CSV。
- **管理员设置**：作品能从哪些外部地址加载脚本、作品调用的模型、谁能装类型。

![分享对话框：一般访问、人和组的角色、公开链接](docs/assets/share-access-zh.png)

## 部署

一个约 35 MB 的二进制，网页打在里面。所有东西放在一个数据目录里（SQLite），也可以用 Postgres 和 S3 兼容的存储。
用 Docker、Homebrew 或发布页的压缩包装；macOS、Linux 都能跑（Windows 上用 Docker 或 WSL2）。Agent 在哪儿都行，能经 HTTP 连上服务器就能发布。

## SDK 和嵌入

- **SDK**：Python、Go、Rust、JS/TS 四种，名字和行为一一对应。替登录的用户调接口、收事件和 webhook、在 CI 里用 `publish_dir`
  把构建出来的目录发布成作品、测试时在进程里起一个服务器。
- **嵌入**：`<oaa-artifact>` 把作品放进你自己的产品，高度自动适应，新版本实时更新；`<oad-editor>`、`<oad-viewer>`、`<oad-database>`
  （Web Component）或 React 组件放文档和数据库。用你自己的账号体系登录（转发用户头或 JWT），或者在你的 Node、Python 进程里启动服务器。

## 快速开始

用 Docker（amd64、arm64）：

```sh
docker run -d -p 8848:8848 -v oad-data:/data \
  -e OAA_ADMIN_EMAIL=me@example.com -e OAA_ADMIN_PASSWORD='换成你自己的密码' \
  ghcr.io/kadaliao/open-agent-artifacts
```

或者用 Homebrew（macOS、Linux）：

```sh
brew install kadaliao/tap/open-agent-artifacts
open-agent-artifacts user add --email me@example.com --name 我 --role owner --data-dir "$(brew --prefix)/var/open-agent-artifacts"
brew services start open-agent-artifacts
```

打开 http://127.0.0.1:8848 登录。直接用二进制、Docker Compose、从源码编，见[快速开始](docs/zh/quickstart.md)。

然后接上 Claude Code：网页左侧栏 **Agent** → **新建 Agent**，复制它的 token：

![Agent 页面：新建的 Agent 和它的 token](docs/assets/settings-agents-zh.png)

```sh
claude mcp add --transport http artifacts http://127.0.0.1:8848/mcp --header "Authorization: Bearer oad_..."
```

对 Claude 说“往作品库发一个页面，让大家投票周五去哪吃饭”，打开它给的链接。

## 文档

- [快速开始](docs/zh/quickstart.md) · [配置](docs/zh/configuration.md) · [部署](docs/zh/deployment.md)
- [作品](docs/zh/artifacts.md)（运行时 API、内置类型、自己做类型、安全模型）
- [Agent](docs/zh/agents.md)（MCP、通知、webhook） · [Agent 看到的 Markdown](docs/zh/markdown.md)
- [访问控制和团队](docs/zh/access.md)（访问控制、用户组、SSO、审计日志、管理员设置）
- [SDK](docs/zh/sdks.md)：Python（`pip install open-agent-artifacts`）、Go、Rust（`cargo add open-agent-artifacts`）、JS（`npm i @open-agent-artifacts/client`）
- [嵌入到自己的应用](docs/zh/embedding.md)（`<oaa-artifact>`、Web Component、React 组件、iframe、header 登录、JWT）
- [HTTP 接口](docs/zh/api.md)
- 从 0.4 升级：[升级到 0.5](docs/zh/upgrading-0.5.md)

## 开发

```sh
pnpm install && sh packages/db-wasm/build.sh
cargo run -p oad-bin -- serve        # 服务器，:8848
pnpm dev                             # 网页（热更新，/api 转给 :8848）
pnpm -r test && cargo test           # 测试
```

## 许可

MIT
