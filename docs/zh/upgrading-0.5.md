# 从 0.4 升级到 0.5

[English](../en/upgrading-0.5.md) · [文档目录](README.md)

0.5 起项目改名叫 Open Agent Artifacts（原名 Open Agent Docs）。二进制、镜像、Homebrew、各语言的包都换了新名字，
数据和配置不用动：旧的环境变量照样认，数据库文件、默认数据目录、接口路径、token 都没变。

0.5 也是第一个带作品（artifact）的版本，同时加了按页面的访问控制。后者会改变一些老功能的表现，升级前请看完[行为上的变化](#行为上的变化)。
从 0.3 或更早的 0.x 升上来，步骤也一样：迁移会从你现在的版本一路跑到最新。

## 升级步骤

1. **先备份。** 0.5 第一次启动时会自动把数据库升级到新结构（迁移 007 到 013，SQLite 和 Postgres 都一样），
   升级以后 0.4 不能再用这份数据。要退回 0.4，只能用升级前的备份。
   ```sh
   # SQLite（默认）：服务器开着也能做
   sqlite3 data/oad.db ".backup 'oad-before-0.5.db'"
   cp -a data/blobs blobs-before-0.5
   # Postgres
   pg_dump "postgres://…" > oad-before-0.5.sql      # 换成你的连接串
   ```
   文件放在 S3 上的，S3 里的东西升级不会改，备份数据库就行。
2. 停掉旧的服务器，按下面的办法换成新程序，用**同一个数据目录**（或同一个 `DATABASE_URL`）启动。
3. 看一眼启动日志：迁移跑完、服务起来，就可以了。新旧两个名字的同一个环境变量都设了时，日志里会有一行警告（只写变量名）。

## 换成新名字

| 东西 | 0.4 | 0.5 |
| --- | --- | --- |
| 二进制 | `open-agent-docs` | `open-agent-artifacts` |
| Docker 镜像 | `ghcr.io/kadaliao/open-agent-docs` | `ghcr.io/kadaliao/open-agent-artifacts` |
| Homebrew | `kadaliao/tap/open-agent-docs` | `kadaliao/tap/open-agent-artifacts` |
| GitHub 仓库 | `kadaliao/open-agent-docs` | `kadaliao/open-agent-artifacts`（旧地址自动跳转） |
| 环境变量 | `OAD_*` | `OAA_*`（旧的继续认） |
| npm | `@open-agent-docs/*` | `@open-agent-artifacts/*`（包名后半截不变） |
| Python 客户端 | `open-agent-docs`，`import open_agent_docs` | `open-agent-artifacts`，`import open_agent_artifacts` |
| Python 进程内服务器 | `open-agent-docs-server` | `open-agent-artifacts-server` |
| Rust | `open-agent-docs`，`use open_agent_docs` | `open-agent-artifacts`，`use open_agent_artifacts` |
| Go | `github.com/kadaliao/open-agent-docs/sdks/go` | `github.com/kadaliao/open-agent-artifacts/sdks/go`（包名还是 `oad`） |

旧名字的包、镜像以后的去向：npm 上的旧包会标成已废弃（指向新名字）；PyPI、crates.io、Go 的旧名字不再更新；
旧镜像名在 0.5.x 期间照样推送，之后不再更新。

**没改的**：数据库文件 `oad.db`、默认数据目录 `./data`、HTTP 接口路径、cookie（登录状态不会丢）、token（还是 `oad_` 开头）、
网页组件的标签名 `<oad-editor>` 这些、页面里的 `oaa` 全局对象、命令行子命令。

### 二进制

从[发布页](https://github.com/kadaliao/open-agent-artifacts/releases/latest)下载新的压缩包，里面的程序叫 `open-agent-artifacts`，
参数和子命令和以前一样。systemd 之类的服务文件里把 `ExecStart` 的路径换掉就行，`--data-dir` 不变。

### Docker

镜像换成新名字，**数据卷别换**：

```sh
docker pull ghcr.io/kadaliao/open-agent-artifacts
docker stop oad && docker rm oad
docker run -d --name oad -p 8848:8848 -v oad-data:/data ghcr.io/kadaliao/open-agent-artifacts
```

用 Docker Compose 的，把 `image:` 换成 `ghcr.io/kadaliao/open-agent-artifacts:latest`，`volumes` 照旧，再 `docker compose up -d`。
镜像里还有一个 `open-agent-docs` 命令（指向新程序），自己写了启动命令的不用马上改。

### Homebrew

tap 里登记了改名，`brew update` 会把已经装的 `open-agent-docs` 迁到新名字：

```sh
brew services stop open-agent-docs
brew update
brew upgrade open-agent-artifacts
brew services start open-agent-artifacts
```

数据还在原来的 `$(brew --prefix)/var/open-agent-docs`，新的 `var/open-agent-artifacts` 是指向它的链接，不搬数据。
日志写到 `$(brew --prefix)/var/log/open-agent-artifacts.log`。`open-agent-docs` 命令还在（指向新程序）。

### 环境变量

**不用改。** 每个 `OAD_X` 都有一个新名字 `OAA_X`，旧的照样认；两个都设了用 `OAA_X`。新写的配置建议用新名字。
完整的列表见[配置](configuration.md)。只在开发、测试里用的几个变量（`OAD_TEST_*`、`OAD_BIN` 等）没改名。

### 各语言的包

```sh
# JS
npm uninstall @open-agent-docs/client @open-agent-docs/editor @open-agent-docs/elements
npm i @open-agent-artifacts/client @open-agent-artifacts/editor @open-agent-artifacts/elements
# Python
pip uninstall open-agent-docs && pip install open-agent-artifacts
# Rust
cargo remove open-agent-docs && cargo add open-agent-artifacts
# Go
go get github.com/kadaliao/open-agent-artifacts/sdks/go
```

代码里改导入：

| | 改前 | 改后 |
| --- | --- | --- |
| JS | `from '@open-agent-docs/client'` | `from '@open-agent-artifacts/client'` |
| Python | `import open_agent_docs as oad` | `import open_agent_artifacts as oad` |
| Rust | `use open_agent_docs as oad;` | `use open_agent_artifacts as oad;` |
| Go | `import oad "github.com/kadaliao/open-agent-docs/sdks/go"` | `import oad "github.com/kadaliao/open-agent-artifacts/sdks/go"` |

SDK 读的环境变量也有了新名字：`OAA_BASE_URL`、`OAA_TOKEN`、`OAA_BINARY`（旧的 `OAD_*` 照样认）。

### Agent 的 MCP 配置

不用改。MCP 的地址还是 `/mcp`，token 不变；`claude mcp add` 时起的名字是你自己的，不受改名影响。
服务器报给客户端的名字变成了 `open-agent-artifacts`。

## 行为上的变化

0.5 加了按页面的访问控制（见[访问控制和团队](access.md)）。没给任何页面设过访问的工作区，谁能看什么和以前一样；
下面这些变化有的现在就生效，有的要等有人设了访问才看得出来。

### 权限

- **没权限一律 404。** 看不到的页面、库、作品，接口回 404，和不存在一样（以前不是工作区成员访问页面接口回 403）。
  只认 403 的脚本要改。工作区级的接口对非成员照旧 403。
- **查看者能评论了。** 页面上只有“查看”权限的人（包括工作区的查看者）也能发评论。`read` 范围的 Agent 照旧只能读评论。
- **公开链接要“完全控制”。** 建、改、撤销公开链接要对这一页有完全控制，以前有编辑权限就行。默认设置下工作区的编辑者就是完全控制，
  不受影响；`write` 权限的 Agent（最多“可编辑”）和只被授了“可编辑”的人不能再建、撤公开链接。带子页面分享时，有自己访问设置的子页面不在分享里。
- **分享页上看不到范围外的东西。** 公开分享的库里，关联到分享范围外的库的格子显示“无权查看”；提及范围外的页面显示成“页面”，不给标题。
- **移到访问不同的地方要完全控制。** 编辑者把一页拖到另一个访问范围下（移过去以后能看到它的人会变）要有这一页的完全控制，
  否则 403 `access_would_change`。自己有访问设置的页面不受影响。
- **删除不带走你改不了的部分。** 删一页时，子页面里你不能编辑的（别人设成私密的，或者你只能看）不跟着进回收站，
  挪到被删那页原来的上级下面；删的是数据库的一行，就挪到库的上级下面。它们都有自己的访问设置，谁能看、谁能改不变。
- **删行带走行下面的页面。** 在表格里删行（`DELETE /databases/{db}/rows`）、撤销加行时，行下面的页面跟着行进回收站，
  以前留在原地。彻底删除只删回收站里的东西，见 [接口 · 删除和回收站](api.md#删除和回收站)。
- **通知、搜索按权限过滤。** 看不到的页面上的提及不再通知，webhook 也不发；搜索结果只有看得到的。

### 上传的文件

- **文件归属上传时的那一页。** 能读文件的是：上传者、工作区管理员、看得到它所在那一页的人。以前是看引用它的页面，
  往自己的页面里写别人私密文件的地址就能读到，这个洞补上了。
- **升级后第一次启动会给已有文件找归属**，做完才开始接请求。它要把每一页的正文过一遍，看哪些页面引用了哪些文件，页面多时会多等一会。只认上传者自己建过或编辑过、
  而且引用了这个文件的页面。找不到的文件之后只有上传者和管理员能读：管理员在服务器上用 `open-agent-artifacts file unowned`
  列出来，确认该归到哪一页后用 `open-agent-artifacts file claim <文件编号> <节点编号>` 归过去，见 [部署 · 升级](deployment.md#升级)。
- **贴到别处会复制一份。** 把一个文件粘贴、拖进另一页，或者经接口、MCP 写进另一页时，如果你能读它，服务器给那一页复制一份
  （同一份内容，新的地址），那一页的读者就能看到。
- **上传时指定了页面（`?page_id=`），要能编辑这一页。**
- **手写的地址别人可能打不开。** 直接把文件地址发给别人，或者在编辑器里手打一个指向别的页面文件的地址，看不到原来那一页的人打不开（404）。
- Word 导出里，你读不了的图片会空着。

### SDK

- **Go：`Files.Upload` 多了一个参数** `oad.FilesUploadParams`（上传时可以指定归属的页面 `PageID`）。不用这个功能就传零值：
  ```go
  file, err := client.Files.Upload(ctx, ws, "a.png", body, oad.FilesUploadParams{})
  ```
  Python、Rust、JS 的上传是加了可选参数，旧代码不用改。
- **通知多了一种。** Agent 提的修订建议被接受或拒绝时，它会收到 `type: "suggestion"` 的通知，这种通知没有 `thread_id` 和 `comment`。
  自己解析通知、webhook 的代码要能处理这两个字段不存在（见 [Agent · 通知](agents.md#通知)）。

### 登录和部署

- **OIDC 按邮箱认已有账号要明确打开。** 配了 OIDC、但没配 `OAA_OIDC_ALLOWED_DOMAINS` 的部署，以前用同一个邮箱就能登进已有的账号，
  现在会被拒（`account_conflict`），要设 `OAA_OIDC_TRUST_EMAIL=1`。只在提供方的邮箱可信（公司自己的目录）时这样设。
  配了允许的域名的不受影响。见 [SSO](access.md#sso)。
- **反向代理要配 `OAA_TRUSTED_PROXIES`。** 服务器不再相信谁都能带的 `X-Forwarded-For`、`X-Forwarded-Host`、`X-Forwarded-Proto`，
  只认 `OAA_TRUSTED_PROXIES` 里的代理加的。不配的话：审计日志和限流看到的 IP 是代理的地址；导出、登录回调里的绝对链接
  只按请求的 `Host` 拼（这时最好配 `OAA_PUBLIC_URL`）。见[部署 · 反向代理](deployment.md#反向代理)。
- **`header` 登录模式下限流按用户算。** 以前宿主转发过来的请求都算在宿主的 IP 上，共用一份额度，现在每个用户一份。
  另外随便编一个 token 不再能换到新的额度：认不出的请求按 IP 算。登录失败的限制多了一条：同一个 IP 15 分钟最多 50 次。
- **审计日志默认留 365 天**（`OAA_AUDIT_DAYS`），数据库会比以前大一点。
- **一个数据库只跑一个服务器进程。** 第二个进程用同一个数据目录或同一个 Postgres schema 时，等 30 秒后拒绝启动。
  先停旧进程再起新的；Kubernetes 上用 `Recreate` 策略。见[部署 · 一个数据库只跑一个服务器进程](deployment.md#一个数据库只跑一个服务器进程)。

### 数据库

- 新建关联列时指向一个不存在的库，或者把已有的关联改指过去，现在回 400（以前接受了）。看不到的库也算不存在。

### 作品的内容

- 作品 HTML 的响应是 `Cache-Control: private, no-cache`（带 ETag，浏览器每次都问一下，没变就是 304），作品里别的文件是
  `private, max-age=300`。在服务器前面加了缓存的，别把 `/c/` 下的 HTML 缓存得更久，不然管理员改了内容安全策略之后旧页面还会用旧的。

## 升级后可以做的

- 给团队设访问：哪些页面只给某些人看、建用户组、接公司的 SSO，见[访问控制和团队](access.md)。
- 让 Agent 发布第一个作品，见[作品](artifacts.md)；内置的看板、幻灯片、白板、表格见[内置类型](artifacts.md#内置类型)。
- 把作品嵌进自己的产品：[`<oaa-artifact>`](embedding.md#作品oaa-artifact)。
