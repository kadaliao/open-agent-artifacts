# 配置

[English](../en/configuration.md) · [文档目录](README.md)

都是环境变量；`serve` 的前几项也能写成命令行参数（`open-agent-artifacts serve --help`）。
进程内启动时（Node 的 `@open-agent-artifacts/server`、Python 的 `open_agent_artifacts`）同样的名字写成选项，`OAA_DATA_DIR` 也可以写成 `dataDir` / `data_dir`，
选项里没给的再看环境变量（见[嵌入](embedding.md#进程内启动node--python)）。
空值等于没设。下面列的是代码里读到的全部用户配置（`crates/` 下）。

> [!NOTE]
> **旧名字继续认。** 0.5.0 起环境变量以 `OAA_` 开头。0.4 及以前的 `OAD_` 开头的名字（`OAD_DATA_DIR`、`OAD_DATABASE_URL`……）照样能用，
> 不用改配置。新旧两个都设了时用 `OAA_` 的，启动日志里打一行警告（只写变量名，不写值）。
> 进程内启动的选项也一样：`OAA_X`、`OAD_X`、`x`（或驼峰写法）都算同一项。
> 只在开发和测试里用的几个变量没改名，见[只在测试里用的](#只在测试里用的)。

## 服务器

| 变量 | 参数 | 默认 | 说明 |
| --- | --- | --- | --- |
| `OAA_PORT` | `--port` | `8848` | 端口 |
| `OAA_HOST` | `--host` | `127.0.0.1` | 监听地址；对外提供服务设 `0.0.0.0`（Docker 镜像里已设） |
| `OAA_DATA_DIR` | `--data-dir` | `./data` | 数据目录：`oad.db`（SQLite）、`blobs/`（上传的文件）、`search/`（搜索索引）。`user add` 也读它 |
| `OAA_WEB_DIR` | `--web-dir` | 无 | 从这个目录读网页（开发用）；不设就用打进二进制的 |
| `OAA_PUBLIC_URL` | `--public-url` | 无 | 对外的地址，如 `https://docs.example.com`。通知、webhook、分享里的链接用它；它的 Host 和 Origin 自动允许 |
| `OAA_COOKIE_SECURE` | `--cookie-secure` | 关 | 会话 cookie 加 `Secure`。走 HTTPS 时打开（`true` / `1`） |
| `OAA_ALLOWED_HOSTS` | `--allowed-hosts` | 无 | 额外允许的 Host，逗号分隔；`*` 表示不检查。见下面的“请求来源” |
| `OAA_ALLOWED_ORIGINS` | `--allowed-origins` | 无 | 允许跨源的 Origin（嵌入到别的域名时），逗号分隔，如 `https://app.example.com`。同一个列表（加上 `OAA_PUBLIC_URL` 的 origin）管三件事：写请求和 WebSocket 的 Origin 检查、`/api/v1` 的 CORS（别的域名的页面直连接口、事件流）、嵌入的 iframe 认不认宿主发来的 `oad:token`。见下面的“请求来源” |
| `OAA_SIGNED_URL_TTL` | | `86400` | 文件签名地址（`?exp=&sig=`，`format=html` 里的图片、`POST /files/sign`）的有效期，秒。往后凑整到一个刻度（有效期的 1/24，最多一小时）。见下面的提示 |
| `OAA_RATE_LIMIT` | | `1200` | 每个 token / 会话（没有就按 IP；不登录取签名地址的按签名算）每分钟最多多少个请求；`0` 不限。公开链接（`/s/…`）也算在内；公开链接里的图片、文件另算一个桶，额度是 4 倍；实时更新的事件流只在连上时算一次。公开链接的实时更新另外限制每个 IP 同时 20 条、整个服务器 1000 条（见[公开链接](artifacts.md#实时更新)） |
| `OAA_TRUSTED_PROXIES` | | 无 | 信得过的反向代理，逗号分隔的 IP 或 CIDR（如 `127.0.0.1,10.0.0.0/8,::1`）。连进来的是它们时，按 `X-Forwarded-For` 从右往左跳过它们，取第一个不是代理的地址，当作请求方的 IP（审计日志、登录失败限流、没登录时的请求限流都用它）。不配就谁都不信，只用连接的对端地址——这时客户端自己带的 `X-Forwarded-For` 一律不看，免得被伪造。`X-Forwarded-Host`、`X-Forwarded-Proto`（拼导出、登录回调里的对外地址，比对 Origin）也只在连进来的是它们时才看；不是的话服务器当作没有这两个头。配了 `OAA_PUBLIC_URL` 时对外地址只用它 |
| `OAA_MAX_UPLOAD_MB` | | `100` | 上传文件的大小上限（MB） |
| `OAA_TZ` | | 系统时区 | 服务器时区，IANA 名字，如 `Asia/Shanghai`。数据库里的“今天”、相对日期、时间的显示按它算；认不出时用系统的 |
| `OAA_AUDIT_DAYS` | | `365` | 审计日志留几天，`0` 一直留着。启动 1 分钟后清一次，之后每天一次（见[访问控制和团队](access.md#审计日志)） |

> [!WARNING]
> **`OAA_SIGNED_URL_TTL` 的两个后果**：
>
> 1. `format=html` 返回的 HTML 里，图片和文件地址带的签名有有效期（默认 24 小时）。宿主把 HTML 缓存起来（知识库前台常这么做）的话，
>    缓存时间不要超过有效期：过期前重新取一次，或者按响应里的 `assets_expire_at`（毫秒时间戳）安排刷新。
> 2. 拿到这段 HTML（或者签名地址）的任何人，在有效期内不登录也能打开里面的图片和文件。文档不该外泄的场景就把有效期调短；
>    要长期公开的内容用分享链接。
>
> 签名的密钥第一次启动时随机生成、存在数据库里（多租户每个租户一把）。想让已经发出去的签名地址全部作废：删掉 `settings` 表里的
> `url_signing_key` 再重启。

## 作品

作品（artifact）是用户或 Agent 发布的网页（HTML 等一组文件）。用户写的 HTML 一律在沙箱 iframe 里跑（不透明源），
内容从 `/c/{票据}/…` 给出，带严格的 CSP。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `OAA_CONTENT_URL` | 无 | 作品内容用的独立域名，如 `https://usercontent.example.com`（只写协议和主机）。设了以后，这个域名上只服务 `/c/…` 和 `/healthz`，应用域名上的 `/c/…` 返回 404。要同时设 `OAA_PUBLIC_URL`，两者域名不能相同；多租户模式暂不支持。不设就用应用自己的域名（内容照样在沙箱里，靠 CSP `sandbox` 隔离） |
| `OAA_CONTENT_CSP_SOURCES` | 见说明 | 作品页面能从哪里加载脚本、样式、字体，逗号分隔，追加在默认的 `https://cdnjs.cloudflare.com`、`https://cdn.jsdelivr.net`、`https://unpkg.com`、`https://cdn.tailwindcss.com` 后面（字体另外允许 Google Fonts）。写 `none` 清掉默认的，比如 `none,https://cdn.example.com` 只留自己的。这是服务器的默认值；工作区管理员可以在“设置 → 安全与集成”里给自己的工作区整个换掉（见[访问控制和团队](access.md#管理员设置)） |
| `OAA_CONTENT_TICKET_TTL` | `43200` | 内容票据（`/c/{票据}/` 里那段）的有效期，秒。网页会在过期前换新的 |
| `OAA_ARTIFACT_MAX_MB` | `64` | 作品一个版本所有文件合计的上限（MB）。单个文件的上限是 `OAA_MAX_UPLOAD_MB` |
| `OAA_TYPES_DIR` | 无 | 内置作品类型的目录：下面每个子目录是一个类型（格式见[作品](artifacts.md#类型)），和打进二进制的内置类型一起用，同一个 id 用这里的。服务器每秒看一眼这个目录，文件改了自动重新读，不用重启；不合规的记警告、跳过。开发类型时用 |
| `OAA_STATE_MAX_MB` | `32` | 一个作品的共享状态合计的上限（MB）。单个值最多 256 KB、一个作品最多 10000 个键 |
| `OAA_DB_MAX_MB` | `64` | 一个作品的 db 合计的上限（MB）。一行最多 64 KB，一个作品最多 50 个集合、10 万行 |
| `OAA_LLM_BASE_URL` | 无 | 作品的 `sample` 能力用的模型：OpenAI 兼容接口的地址，如 `https://api.openai.com/v1`（服务器往 `<地址>/chat/completions` 发）。要和 `OAA_LLM_MODEL` 一起设；不设时 `sample` 回 503 `not_configured`。`OAA_LLM_*` 是服务器的默认值，工作区管理员可以在“设置 → 安全与集成”里给自己的工作区换模型、换 key、关掉 |
| `OAA_LLM_MODEL` | 无 | 模型名 |
| `OAA_LLM_API_KEY` | 无 | 上游的 key，作为 `Authorization: Bearer` 发出；不进日志和任何响应。本机的模型服务不要 key 时可以不设 |
| `OAA_LLM_MAX_TOKENS` | `1024` | 一次最多生成多少 token（页面要得更多也按这个） |
| `OAA_LLM_RATE` | `20` | 每人每分钟最多调几次，超了 429 `rate_limited` |

> [!TIP]
> 对外服务时建议配 `OAA_CONTENT_URL`：用户的 HTML 和应用不同域名，即使浏览器的沙箱有漏洞也碰不到应用的 cookie。
> 两个域名都指向同一个服务；反向代理要把内容域名也转过来。

## 存储

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `OAA_DATABASE_URL` | 无 | `postgres://user:pass@host:5432/db`：数据库改用 Postgres（不设就是数据目录里的 SQLite）。上传的文件和搜索索引还在 `OAA_DATA_DIR`。地址里加 `?sslmode=require` 走 TLS（按公共 CA 验证书），否则不加密 |
| `OAA_BLOB_URL` | 无 | `s3://<bucket>/<前缀>?region=<区域>&endpoint=<地址>`：上传的文件、缩略图放进 S3 兼容的存储（AWS S3、MinIO、R2……）。给了 `endpoint` 用路径式地址（MinIO 这样），不给用 AWS 的 |
| `AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY` | 无 | `OAA_BLOB_URL` 用的密钥（必填）；可选 `AWS_SESSION_TOKEN`、`AWS_REGION`（地址里没写 region 时） |

## 集群

几个节点共用一个库时用，见[部署 · 多个节点（集群）](deployment.md#多个节点集群)。要同时设 `OAA_DATABASE_URL`（Postgres）和 `OAA_BLOB_URL`。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `OAA_CLUSTER_ADVERTISE` | 无 | 设了就是集群模式：别的节点连这个节点的集群端口用的地址，`主机:端口`，如 `10.0.0.1:8849`。每个节点写自己的 |
| `OAA_CLUSTER_LISTEN` | `0.0.0.0:<上面的端口>` | 集群端口监听的地址。只开给别的节点，不要对外 |

## 多租户

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `OAA_TENANTS` | 无（单租户） | `host:<域名>`：按子域名分租户（`acme.docs.example.com` 是租户 `acme`，`docs.example.com` 本身是 `main`）；`header:<请求头名>`：按请求头（如 `header:x-oad-tenant`，只能放在可信的反向代理后面）。每个租户的数据在 `<OAA_DATA_DIR>/tenants/<租户>/`；用 Postgres 时是 schema `t_<租户>`，用 S3 时键前缀后面加 `/<租户>`。租户名只能是小写字母、数字、`-` |
| `OAA_TENANT_SECRET` | 无 | `header:` 方式时可选：还要请求头 `X-OAD-Tenant-Secret` 和它一样 |

日志级别用标准的 `RUST_LOG`（默认 `info`），如 `RUST_LOG=warn`、`RUST_LOG=oad_server=debug`。

## 登录

| 变量 | 参数 | 默认 | 说明 |
| --- | --- | --- | --- |
| `OAA_AUTH` | `--auth` | `local` | `local`：内置账号；`header`：宿主在前面登录、转发时带用户头；`none`：本机单人，不登录；`jwt`：宿主签 JWT（见[嵌入](embedding.md#jwt)） |
| `OAA_ADMIN_EMAIL`、`OAA_ADMIN_PASSWORD` | | 无 | `local` 模式：还没有任何用户时，启动时用它们建管理员（工作区所有者）。已经有用户就不管 |
| `OAA_SIGNUP` | | `invite` | `local` 模式的注册：`invite` 只能凭邀请链接；`open` 谁都能注册；`off` 不能注册 |
| `OAA_DEMO_USER` | | 无 | `local` 模式：一个已有账号的邮箱，访客不用密码就能以它登录，只能看（登录页多一个“进入演示（只读）”）。这个账号在它所在的每个工作区都要是 viewer。见[演示登录](#演示登录) |
| `OAA_USER_PASSWORD` | | 无 | `open-agent-artifacts user add` 用的密码；没设就从终端读一行 |
| `OAA_HEADER_SECRET` | | 无 | `header` 模式必填：请求头 `X-OAD-Secret` 要和它一样才认 |
| `OAA_JWT_SECRET` | | 无 | `jwt` 模式：HS256 / HS384 / HS512 的共享密钥（和 `OAA_JWT_JWKS_URL` 至少给一个） |
| `OAA_JWT_JWKS_URL` | | 无 | `jwt` 模式：JWKS 地址（RS256 / RS384 / RS512、ES256 / ES384、EdDSA）。按 kid 缓存 10 分钟，遇到不认识的 kid 再取（最多 30 秒一次） |
| `OAA_JWT_ISSUER`、`OAA_JWT_AUDIENCE` | | 无 | `jwt` 模式：设了就检查 `iss` / `aud` |
| `OAA_JWT_LEEWAY` | | `60` | `jwt` 模式：过期时间允许的误差（秒） |

### 演示登录

公开演示时，访客不用账号也能进来看。先建一个 viewer 角色的账号，再让 `OAA_DEMO_USER` 指向它：

```sh
OAA_USER_PASSWORD="$(openssl rand -hex 16)" open-agent-artifacts user add --email demo@example.com --name 演示 --role viewer --data-dir ./data
OAA_DEMO_USER=demo@example.com open-agent-artifacts serve --data-dir ./data
```

- 登录页多一个 **进入演示（只读）** 按钮，`OAA_OIDC_ONLY` 把密码表单藏起来时也有。点了调 `POST /api/v1/auth/demo`：不用密码，以这个账号登录。
  演示的会话 1 天过期。每个 IP（IPv6 按 /64 算）每小时最多进 20 次，超了回 429，带 `Retry-After`。每次都记审计，`auth.login`，方式是 `demo`。
- 这个账号**在它所在的每个工作区都要是 viewer**。不是（或者没有这个账号）时不显示按钮，`POST /auth/demo` 拒绝（403 / 404），日志里写为什么。
  只有 `local` 登录方式支持；别的方式下不管这个设置，启动时打一行警告。
- 只读由服务器保证，不只是网页上不显示：这个账号发的请求，不是 `GET` / `HEAD` / `OPTIONS` 的一律 403 `demo_read_only`，只放行几个不改别人看得到的东西的：
  `POST /auth/logout`、`POST /databases/{id}/query`（查询，只读）、`POST /files/sign`、`POST /me/notifications/read`。所以它改不了自己的资料、密码、语言
  （网页把语言和主题存在这台设备上），发不了评论，写不了作品的状态和库的行，改不了页面；协同编辑的 WebSocket 对它也只读，页面上单独授了它编辑也一样。
  按账号认：用密码登录这个账号也一样只读。
- 演示账号发不了评论、写不了共享状态，公开演示不用每晚重置数据。
- 它看得到 viewer 能看到的一切，包括工作区的成员列表（名字和邮箱）。不想给人看的放在别的服务器上，或者用页面的访问设置挡住（不授给它）。

### SSO（OIDC）

`local` 模式下可以再接一个 OIDC 提供方（Okta、Azure AD、Keycloak、Google Workspace……），登录页多一个按钮。`OAA_OIDC_ISSUER` 和 `OAA_OIDC_CLIENT_ID` 一起设才开。登录以后的账号对应、组同步怎么用，见[访问控制和团队](access.md#sso)。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `OAA_OIDC_ISSUER` | 无 | 发行方地址，发现端点是 `{issuer}/.well-known/openid-configuration` |
| `OAA_OIDC_CLIENT_ID`、`OAA_OIDC_CLIENT_SECRET` | 无 | 客户端编号；密钥不配就是公开客户端（只靠 PKCE）。回调地址是 `<OAA_PUBLIC_URL>/api/v1/auth/oidc/callback` |
| `OAA_OIDC_SCOPES` | `openid email profile` | 要的 scope |
| `OAA_OIDC_LABEL` | `SSO` | 登录页按钮上的字 |
| `OAA_OIDC_ALLOWED_DOMAINS` | 无（不限） | 逗号分隔的邮箱域名（如 `example.com`）：邮箱（要提供方验证过）不在这些域名里的登不进来 |
| `OAA_OIDC_TRUST_EMAIL` | 关 | `1` / `true`：提供方验证过的邮箱和已有账号一样时，直接当作这个账号登录（第一次登录时把两边关联起来）。默认只在配了 `OAA_OIDC_ALLOWED_DOMAINS`、邮箱又在这些域名里时才这样做；别的情况下邮箱和已有账号撞上时拒绝登录（`account_conflict`），免得谁在提供方那边注册一个同样的邮箱就能登进别人的账号。只在提供方的邮箱可信（公司自己的目录）时打开 |
| `OAA_OIDC_DEFAULT_ROLE` | `editor` | 第一次登录时自动加入默认工作区的角色：`admin`、`editor`、`viewer`；`none` 不自动加入，等邀请 |
| `OAA_OIDC_GROUPS_CLAIM` | 无 | 组的 claim 名（如 `groups`）：每次登录时按它同步工作区里填了 SSO 组名的组 |
| `OAA_OIDC_ONLY` | 关 | 登录页只显示 SSO 按钮（密码登录接口还能用） |

> [!WARNING]
> 配了 OIDC、没配 `OAA_OIDC_ALLOWED_DOMAINS`、注册又没关（`OAA_SIGNUP` 不是 `off`）时，任何能在提供方登录的人第一次登录都会建一个新账号，
> 启动时日志里会提醒。公司自己的目录一般配上域名；公共提供方（如 Google）一定要配。

## 通知和抓取外部网页

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `OAA_WEBHOOK_ALLOW_PRIVATE` | 关 | `1` / `true`：webhook 可以投到内网地址。只在本机开发时用；默认只投公网地址（防 SSRF） |
| `OAA_FETCH_PROXY` | 无 | 抓链接预览（标题、图、播放器）时走的代理，如 `http://127.0.0.1:7890` |
| `OAA_FETCH_ALLOW_CIDRS` | 无 | 抓链接预览时额外允许的内网网段，逗号分隔，如 `10.0.0.0/8`。默认不抓内网地址 |
| `OAA_GITHUB_TOKEN` | 无 | GitHub 链接的预览用这个 token 调 GitHub API（额度更高） |

## `channel` 子命令

`open-agent-artifacts channel` 给 Claude Code 当 channel 用（见 [Agent](agents.md#叫醒-claude-codechannel)），只读这两个：

| 变量 | 参数 | 默认 | 说明 |
| --- | --- | --- | --- |
| `OAA_URL` | `--url` | `http://127.0.0.1:8848` | 服务器地址（写 MCP 地址 `…/mcp` 也行） |
| `OAA_TOKEN` | `--token` | 无 | Agent 的 token（`oad_…`）；用环境变量给，别写在命令行里 |

## 只在测试里用的

这几个只在开发和跑测试时用，没有改名，还是 `OAD_` 开头：
`OAD_UNFURL_SKIP`（跳过链接预览的某几步）、`OAD_FUZZ`（Markdown 随机测试的轮数）、`OAD_WRITE_OPENAPI=1`（重新生成 `docs/openapi.json`）、
`OAD_TEST_POSTGRES_URL`（设了就把服务器的整套测试跑在 Postgres 上）、`OAD_TEST_S3_URL`（设了就对真的 S3 / MinIO 测文件存储）、
`OAD_BIN`、`OAD_PORT`（端到端测试用哪个二进制、哪个端口）、`OAD_BENCH_*`（基准测试）、`OAD_EDITOR_FIXTURES`（编辑器和服务器的对照测试）。部署时不用管。

## 请求来源（Host 和 Origin）

- **Host**：防 DNS rebinding。`none` 模式一直检查；别的模式配了 `OAA_ALLOWED_HOSTS` 或 `OAA_PUBLIC_URL` 才检查。总是允许
  `localhost`、`127.0.0.1`、`[::1]`。用别的域名或 IP 访问 `none` 模式的服务器时，要把它写进 `OAA_ALLOWED_HOSTS`。
- **Origin**：改数据的请求（POST / PUT / PATCH / DELETE）和 WebSocket 握手，带了 Origin 的必须同源、在 `OAA_ALLOWED_ORIGINS` 里，
  或者是 `OAA_PUBLIC_URL`。不带 Origin 的（Agent、curl、服务器之间）照常放行。
- **CORS**：`/api/v1` 只对同一个列表里的 Origin 回 CORS 头（处理预检；允许 `Authorization`、`Content-Type`、`Last-Event-ID`、`Accept-Language`、
  `X-Filename` 等请求头和带 cookie；露出 `RateLimit-*`、`Retry-After`、`ETag`），别的 Origin 不回，浏览器就拦下了。事件流（SSE）一样。
- 反向代理后面：设 `OAA_PUBLIC_URL`，代理要传原来的 `Host`（或 `X-Forwarded-Host`）。见[部署](deployment.md)。
