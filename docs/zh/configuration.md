# 配置

[English](../en/configuration.md) · [文档目录](README.md)

都是环境变量；`serve` 的前几项也能写成命令行参数（`open-agent-docs serve --help`）。
进程内启动时（Node 的 `@open-agent-docs/server`、Python 的 `open_agent_docs`）同样的名字写成选项，`OAD_DATA_DIR` 也可以写成 `dataDir` / `data_dir`，
选项里没给的再看环境变量（见[嵌入](embedding.md#进程内启动node--python)）。
空值等于没设。下表是代码里读到的全部 `OAD_*`（`crates/` 下）。

## 服务器

| 变量 | 参数 | 默认 | 说明 |
| --- | --- | --- | --- |
| `OAD_PORT` | `--port` | `8848` | 端口 |
| `OAD_HOST` | `--host` | `127.0.0.1` | 监听地址；对外提供服务设 `0.0.0.0`（Docker 镜像里已设） |
| `OAD_DATA_DIR` | `--data-dir` | `./data` | 数据目录：`oad.db`（SQLite）、`blobs/`（上传的文件）、`search/`（搜索索引）。`user add` 也读它 |
| `OAD_WEB_DIR` | `--web-dir` | 无 | 从这个目录读网页（开发用）；不设就用打进二进制的 |
| `OAD_PUBLIC_URL` | `--public-url` | 无 | 对外的地址，如 `https://docs.example.com`。通知、webhook、分享里的链接用它；它的 Host 和 Origin 自动允许 |
| `OAD_COOKIE_SECURE` | `--cookie-secure` | 关 | 会话 cookie 加 `Secure`。走 HTTPS 时打开（`true` / `1`） |
| `OAD_ALLOWED_HOSTS` | `--allowed-hosts` | 无 | 额外允许的 Host，逗号分隔；`*` 表示不检查。见下面的“请求来源” |
| `OAD_ALLOWED_ORIGINS` | `--allowed-origins` | 无 | 允许跨源的 Origin（嵌入到别的域名时），逗号分隔，如 `https://app.example.com`。同一个列表（加上 `OAD_PUBLIC_URL` 的 origin）管三件事：写请求和 WebSocket 的 Origin 检查、`/api/v1` 的 CORS（别的域名的页面直连接口、事件流）、嵌入的 iframe 认不认宿主发来的 `oad:token`。见下面的“请求来源” |
| `OAD_SIGNED_URL_TTL` | | `86400` | 文件签名地址（`?exp=&sig=`，`format=html` 里的图片、`POST /files/sign`）的有效期，秒。往后凑整到一个刻度（有效期的 1/24，最多一小时）。见下面的提示 |
| `OAD_RATE_LIMIT` | | `1200` | 每个 token / 会话（没有就按 IP；不登录取签名地址的按签名算）每分钟最多多少个请求；`0` 不限 |
| `OAD_TRUSTED_PROXIES` | | 无 | 信得过的反向代理，逗号分隔的 IP 或 CIDR（如 `127.0.0.1,10.0.0.0/8,::1`）。连进来的是它们时，按 `X-Forwarded-For` 从右往左跳过它们，取第一个不是代理的地址，当作请求方的 IP（审计日志、登录失败限流、没登录时的请求限流都用它）。不配就谁都不信，只用连接的对端地址——这时客户端自己带的 `X-Forwarded-For` 一律不看，免得被伪造。`X-Forwarded-Host`、`X-Forwarded-Proto`（拼导出、登录回调里的对外地址，比对 Origin）也只在连进来的是它们时才看；不是的话服务器当作没有这两个头。配了 `OAD_PUBLIC_URL` 时对外地址只用它 |
| `OAD_MAX_UPLOAD_MB` | | `100` | 上传文件的大小上限（MB） |
| `OAD_TZ` | | 系统时区 | 服务器时区，IANA 名字，如 `Asia/Shanghai`。数据库里的“今天”、相对日期、时间的显示按它算；认不出时用系统的 |

> [!WARNING]
> **`OAD_SIGNED_URL_TTL` 的两个后果**：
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
| `OAD_CONTENT_URL` | 无 | 作品内容用的独立域名，如 `https://usercontent.example.com`（只写协议和主机）。设了以后，这个域名上只服务 `/c/…` 和 `/healthz`，应用域名上的 `/c/…` 返回 404。要同时设 `OAD_PUBLIC_URL`，两者域名不能相同；多租户模式暂不支持。不设就用应用自己的域名（内容照样在沙箱里，靠 CSP `sandbox` 隔离） |
| `OAD_CONTENT_CSP_SOURCES` | 见说明 | 作品页面能从哪里加载脚本、样式、字体，逗号分隔，追加在默认的 `https://cdnjs.cloudflare.com`、`https://cdn.jsdelivr.net`、`https://unpkg.com`、`https://cdn.tailwindcss.com` 后面（字体另外允许 Google Fonts）。写 `none` 清掉默认的，比如 `none,https://cdn.example.com` 只留自己的 |
| `OAD_CONTENT_TICKET_TTL` | `43200` | 内容票据（`/c/{票据}/` 里那段）的有效期，秒。网页会在过期前换新的 |
| `OAD_ARTIFACT_MAX_MB` | `64` | 作品一个版本所有文件合计的上限（MB）。单个文件的上限是 `OAD_MAX_UPLOAD_MB` |
| `OAD_TYPES_DIR` | 无 | 内置作品类型的目录：下面每个子目录是一个类型（格式见[作品](artifacts.md#类型)），和打进二进制的内置类型一起用，同一个 id 用这里的。启动时读，不合规的记警告、跳过。开发类型时用 |
| `OAD_STATE_MAX_MB` | `32` | 一个作品的共享状态合计的上限（MB）。单个值最多 256 KB、一个作品最多 10000 个键 |
| `OAD_DB_MAX_MB` | `64` | 一个作品的 db 合计的上限（MB）。一行最多 64 KB，一个作品最多 50 个集合、10 万行 |
| `OAD_LLM_BASE_URL` | 无 | 作品的 `sample` 能力用的模型：OpenAI 兼容接口的地址，如 `https://api.openai.com/v1`（服务器往 `<地址>/chat/completions` 发）。要和 `OAD_LLM_MODEL` 一起设；不设时 `sample` 回 503 `not_configured` |
| `OAD_LLM_MODEL` | 无 | 模型名 |
| `OAD_LLM_API_KEY` | 无 | 上游的 key，作为 `Authorization: Bearer` 发出；不进日志和任何响应。本机的模型服务不要 key 时可以不设 |
| `OAD_LLM_MAX_TOKENS` | `1024` | 一次最多生成多少 token（页面要得更多也按这个） |
| `OAD_LLM_RATE` | `20` | 每人每分钟最多调几次，超了 429 `rate_limited` |

> [!TIP]
> 对外服务时建议配 `OAD_CONTENT_URL`：用户的 HTML 和应用不同域名，即使浏览器的沙箱有漏洞也碰不到应用的 cookie。
> 两个域名都指向同一个服务；反向代理要把内容域名也转过来。

## 存储

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `OAD_DATABASE_URL` | 无 | `postgres://user:pass@host:5432/db`：数据库改用 Postgres（不设就是数据目录里的 SQLite）。上传的文件和搜索索引还在 `OAD_DATA_DIR`。地址里加 `?sslmode=require` 走 TLS（按公共 CA 验证书），否则不加密 |
| `OAD_BLOB_URL` | 无 | `s3://<bucket>/<前缀>?region=<区域>&endpoint=<地址>`：上传的文件、缩略图放进 S3 兼容的存储（AWS S3、MinIO、R2……）。给了 `endpoint` 用路径式地址（MinIO 这样），不给用 AWS 的 |
| `AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY` | 无 | `OAD_BLOB_URL` 用的密钥（必填）；可选 `AWS_SESSION_TOKEN`、`AWS_REGION`（地址里没写 region 时） |

## 多租户

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `OAD_TENANTS` | 无（单租户） | `host:<域名>`：按子域名分租户（`acme.docs.example.com` 是租户 `acme`，`docs.example.com` 本身是 `main`）；`header:<请求头名>`：按请求头（如 `header:x-oad-tenant`，只能放在可信的反向代理后面）。每个租户的数据在 `<OAD_DATA_DIR>/tenants/<租户>/`；用 Postgres 时是 schema `t_<租户>`，用 S3 时键前缀后面加 `/<租户>`。租户名只能是小写字母、数字、`-` |
| `OAD_TENANT_SECRET` | 无 | `header:` 方式时可选：还要请求头 `X-OAD-Tenant-Secret` 和它一样 |

日志级别用标准的 `RUST_LOG`（默认 `info`），如 `RUST_LOG=warn`、`RUST_LOG=oad_server=debug`。

## 登录

| 变量 | 参数 | 默认 | 说明 |
| --- | --- | --- | --- |
| `OAD_AUTH` | `--auth` | `local` | `local`：内置账号；`header`：宿主在前面登录、转发时带用户头；`none`：本机单人，不登录；`jwt`：宿主签 JWT（见[嵌入](embedding.md#jwt)） |
| `OAD_ADMIN_EMAIL`、`OAD_ADMIN_PASSWORD` | | 无 | `local` 模式：还没有任何用户时，启动时用它们建管理员（工作区所有者）。已经有用户就不管 |
| `OAD_SIGNUP` | | `invite` | `local` 模式的注册：`invite` 只能凭邀请链接；`open` 谁都能注册；`off` 不能注册 |
| `OAD_USER_PASSWORD` | | 无 | `open-agent-docs user add` 用的密码；没设就从终端读一行 |
| `OAD_HEADER_SECRET` | | 无 | `header` 模式必填：请求头 `X-OAD-Secret` 要和它一样才认 |
| `OAD_JWT_SECRET` | | 无 | `jwt` 模式：HS256 / HS384 / HS512 的共享密钥（和 `OAD_JWT_JWKS_URL` 至少给一个） |
| `OAD_JWT_JWKS_URL` | | 无 | `jwt` 模式：JWKS 地址（RS256 / RS384 / RS512、ES256 / ES384、EdDSA）。按 kid 缓存 10 分钟，遇到不认识的 kid 再取（最多 30 秒一次） |
| `OAD_JWT_ISSUER`、`OAD_JWT_AUDIENCE` | | 无 | `jwt` 模式：设了就检查 `iss` / `aud` |
| `OAD_JWT_LEEWAY` | | `60` | `jwt` 模式：过期时间允许的误差（秒） |

### SSO（OIDC）

`local` 模式下可以再接一个 OIDC 提供方（Okta、Azure AD、Keycloak、Google Workspace……），登录页多一个按钮。`OAD_OIDC_ISSUER` 和 `OAD_OIDC_CLIENT_ID` 一起设才开。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `OAD_OIDC_ISSUER` | 无 | 发行方地址，发现端点是 `{issuer}/.well-known/openid-configuration` |
| `OAD_OIDC_CLIENT_ID`、`OAD_OIDC_CLIENT_SECRET` | 无 | 客户端编号；密钥不配就是公开客户端（只靠 PKCE）。回调地址是 `<OAD_PUBLIC_URL>/api/v1/auth/oidc/callback` |
| `OAD_OIDC_SCOPES` | `openid email profile` | 要的 scope |
| `OAD_OIDC_LABEL` | `SSO` | 登录页按钮上的字 |
| `OAD_OIDC_ALLOWED_DOMAINS` | 无（不限） | 逗号分隔的邮箱域名（如 `example.com`）：邮箱（要提供方验证过）不在这些域名里的登不进来 |
| `OAD_OIDC_TRUST_EMAIL` | 关 | `1` / `true`：提供方验证过的邮箱和已有账号一样时，直接当作这个账号登录（第一次登录时把两边关联起来）。默认只在配了 `OAD_OIDC_ALLOWED_DOMAINS`、邮箱又在这些域名里时才这样做；别的情况下邮箱和已有账号撞上时拒绝登录（`account_conflict`），免得谁在提供方那边注册一个同样的邮箱就能登进别人的账号。只在提供方的邮箱可信（公司自己的目录）时打开 |
| `OAD_OIDC_DEFAULT_ROLE` | `editor` | 第一次登录时自动加入默认工作区的角色：`admin`、`editor`、`viewer`；`none` 不自动加入，等邀请 |
| `OAD_OIDC_GROUPS_CLAIM` | 无 | 组的 claim 名（如 `groups`）：每次登录时按它同步工作区里填了 SSO 组名的组 |
| `OAD_OIDC_ONLY` | 关 | 登录页只显示 SSO 按钮（密码登录接口还能用） |

> [!WARNING]
> 配了 OIDC、没配 `OAD_OIDC_ALLOWED_DOMAINS`、注册又没关（`OAD_SIGNUP` 不是 `off`）时，任何能在提供方登录的人第一次登录都会建一个新账号，
> 启动时日志里会提醒。公司自己的目录一般配上域名；公共提供方（如 Google）一定要配。

## 通知和抓取外部网页

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `OAD_WEBHOOK_ALLOW_PRIVATE` | 关 | `1` / `true`：webhook 可以投到内网地址。只在本机开发时用；默认只投公网地址（防 SSRF） |
| `OAD_FETCH_PROXY` | 无 | 抓链接预览（标题、图、播放器）时走的代理，如 `http://127.0.0.1:7890` |
| `OAD_FETCH_ALLOW_CIDRS` | 无 | 抓链接预览时额外允许的内网网段，逗号分隔，如 `10.0.0.0/8`。默认不抓内网地址 |
| `OAD_GITHUB_TOKEN` | 无 | GitHub 链接的预览用这个 token 调 GitHub API（额度更高） |

## 只在测试里用的

`OAD_UNFURL_SKIP`（跳过链接预览的某几步）、`OAD_FUZZ`（Markdown 随机测试的轮数）、`OAD_WRITE_OPENAPI=1`（重新生成 `docs/openapi.json`）、
`OAD_TEST_POSTGRES_URL`（设了就把服务器的整套测试跑在 Postgres 上）、`OAD_TEST_S3_URL`（设了就对真的 S3 / MinIO 测文件存储）。部署时不用管。

## 请求来源（Host 和 Origin）

- **Host**：防 DNS rebinding。`none` 模式一直检查；别的模式配了 `OAD_ALLOWED_HOSTS` 或 `OAD_PUBLIC_URL` 才检查。总是允许
  `localhost`、`127.0.0.1`、`[::1]`。用别的域名或 IP 访问 `none` 模式的服务器时，要把它写进 `OAD_ALLOWED_HOSTS`。
- **Origin**：改数据的请求（POST / PUT / PATCH / DELETE）和 WebSocket 握手，带了 Origin 的必须同源、在 `OAD_ALLOWED_ORIGINS` 里，
  或者是 `OAD_PUBLIC_URL`。不带 Origin 的（Agent、curl、服务器之间）照常放行。
- **CORS**：`/api/v1` 只对同一个列表里的 Origin 回 CORS 头（处理预检；允许 `Authorization`、`Content-Type`、`Last-Event-ID`、`Accept-Language`、
  `X-Filename` 等请求头和带 cookie；露出 `RateLimit-*`、`Retry-After`、`ETag`），别的 Origin 不回，浏览器就拦下了。事件流（SSE）一样。
- 反向代理后面：设 `OAD_PUBLIC_URL`，代理要传原来的 `Host`（或 `X-Forwarded-Host`）。见[部署](deployment.md)。
