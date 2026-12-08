# M6 约定：改名与发布

在 M1–M5 上做。目标：对外统一叫 **Open Agent Artifacts**，老用户升级不丢数据、不改配置也能照常跑。然后发 **0.5.0**。

2026-12-07 定稿。开工后要改约定，先改这里；实现时的调整记在 §9。

**为什么是 0.5.0 不是 1.0.0：**
- 1.0 要承诺接口稳定，并去掉 MCP 的旧工具名（总计划“已定的决策”第 8 条）；
- 访问控制、作品类型都是这一轮才有的，还没在真团队里用过。

## 0. 分工和顺序

| 路 | 内容 | 范围 |
|---|---|---|
| R 改名 | §1、§2、§3、§5 | 除了 `*.md` 以外的所有文件：代码、配置、CI、包清单、生成器、示例、测试 |
| W 文档 | §4 | 所有 `*.md`：根目录 README、`docs/zh`、`docs/en`、各包的 README、升级说明、0.5.0 发布说明；README 的截图和动图 |
| V 视频 | §6 | 仓库外的 `/Users/Shared/oad-demo/video-pipeline`；成片放 `docs/assets/`（只加文件，不改别的） |

- R 和 W 并行，按文件类型分开，互不改对方的文件。
- 这几个 md 文件由 R 改，W 不动：`docs/openapi.json` 生成的接口表、`docs/sdk-contract.md`、`docs/m*-contract.md`、`docs/pivot-plan.md`。
- 新名字以 §1 的表为准，W 不用等 R。
- V 等 R 合并后开工（录屏要新名字的界面）。
- 合并的人负责 §7 的整体验收，再按 §8 把要你做的外部动作列出来。

## 1. 名字对照（R 照这个改，W 照这个写）

| 东西 | 旧 | 新 | 旧的怎么办 |
|---|---|---|---|
| 产品名 | Open Agent Docs | Open Agent Artifacts | 升级说明、发布说明里提一次“原名 Open Agent Docs” |
| GitHub 仓库 | `kadaliao/open-agent-docs` | `kadaliao/open-agent-artifacts` | GitHub 自动跳转 |
| 二进制 | `open-agent-docs` | `open-agent-artifacts` | Homebrew 和镜像里放一个同名软链接，指到新的（§3） |
| 环境变量 | `OAD_*` | `OAA_*` | 旧的继续认（§2） |
| 镜像 | `ghcr.io/kadaliao/open-agent-docs` | `ghcr.io/kadaliao/open-agent-artifacts` | 0.5.x 期间两个名字都推 |
| npm | `@open-agent-docs/*`（10 个包） | `@open-agent-artifacts/*`，包名后半截不变 | 发布后对旧包 `npm deprecate`，写明新名字 |
| PyPI 客户端 | `open-agent-docs`，导入名 `open_agent_docs` | `open-agent-artifacts`，导入名 `open_agent_artifacts` | 旧包留在 0.3.x，不再更新 |
| PyPI 服务器 | `open-agent-docs-server` | `open-agent-artifacts-server` | 同上 |
| crates.io | `open-agent-docs`（库名 `open_agent_docs`） | `open-agent-artifacts`（库名 `open_agent_artifacts`） | 同上 |
| Go 模块 | `github.com/kadaliao/open-agent-docs/sdks/go` | `github.com/kadaliao/open-agent-artifacts/sdks/go`，包名还是 `oad` | 旧路径停在 v0.3.0 |
| Homebrew | `kadaliao/tap/open-agent-docs` | `kadaliao/tap/open-agent-artifacts` | tap 里加 `formula_renames.json`，`brew upgrade` 自动迁移（§3） |
| MCP 的 server_info、Claude Code channel | `open-agent-docs`、`open-agent-docs-channel` | `open-agent-artifacts`、`open-agent-artifacts-channel` | 用户配置里的名字是用户自己起的，不受影响 |
| 发给 agent 的提示文字、网页上的产品名、登录页、`<title>` | Open Agent Docs | Open Agent Artifacts | |
| monorepo 里私有包的名字（`apps/web` 等） | `@open-agent-docs/*` | `@open-agent-artifacts/*` | 一起改，`pnpm --filter` 的地方跟着改 |

**不改的**（总计划“已定的决策”第 7 条，改了会打断现有用户或数据）：
- crate 名 `oad-*`、表名、数据库文件 `oad.db`、默认数据目录 `./data`；
- HTTP 接口路径、cookie 名、浏览器存储里 `oad:` 开头的键；
- JS 全局 `oaa`、Web Components 的标签名（`<oad-*>` 和 `<oaa-artifact>`）、CLI 子命令；
- 只在开发和测试里用的环境变量：`OAD_TEST_*`、`OAD_BIN`、`OAD_PORT`（e2e 用的那个）、`OAD_WRITE_OPENAPI`、`OAD_FUZZ`、`OAD_BENCH_*`、`OAD_EDITOR_FIXTURES` 这些照旧。

## 2. 环境变量（R）

- **哪些是用户配置**：写在 `docs/*/configuration.md` 里的，都有一个新名字 `OAA_<同样的后半截>`。
- **新旧都设了**：
  - 用 `OAA_`；
  - 启动日志里打一行警告，只写变量名，不写值，比如 `OAA_DATABASE_URL 和 OAD_DATABASE_URL 都设了，用 OAA_DATABASE_URL`。
- **只设了 `OAD_`**：照常用，不警告。0.5.x 期间旧名字不算废弃，文档里写“旧名字继续认”。
- **怎么实现**：
  - 在 `oad-core` 加一个读配置的函数（比如 `oad_core::env::var("DATABASE_URL")`），先找 `OAA_`，再找 `OAD_`。代码里直接 `std::env::var("OAD_…")` 读用户配置的地方，全部换成它。
  - clap 的 `env = "OAD_…"` 只认一个名字。在 `main` 里解析参数之前（这时还是单线程），把每个 `OAA_X` 抄到 `OAD_X`。
  - 嵌入用的入口（`oad-bin` 的 `Env`、`oad-py`、`packages/server-node`）里，配置键写 `OAA_X`、`OAD_X`、`x`、`X` 都算同一个。
- **报错和提示**：里面提到的变量名改成新的，比如“设 OAA_ADMIN_EMAIL / OAA_ADMIN_PASSWORD 后重启”。
- **测试**：只设旧名、只设新名、两个都设且值不同（用新的，警告里没有值），三种情况都要有。

## 3. 打包和发布（R 写，发布时跑）

- **版本**：0.5.0。`node scripts/versions.mjs 0.5.0`，加上 `Cargo.toml` 的 workspace 版本、内部依赖的版本、`crates/oad-py/pyproject.toml`，再跑 `sdks/regen.sh`（openapi.json 里有版本号）。版本号的改动单独一个提交，放在最后。
- **`release.yml`**：
  - 二进制、压缩包、`SHA256SUMS` 都用新名字。
  - 镜像推新、旧两个名字（`X.Y.Z`、`X.Y`、`latest`）。镜像里 `/usr/local/bin/open-agent-docs` 是指向新二进制的软链接。
  - PyPI 两个 job 用新的包名；crates.io 发 `open-agent-artifacts`；Go 打 `sdks/go/v0.5.0`。
- **`npm.yml`**：
  - 发 `@open-agent-artifacts/*`。
  - 发完以后对 `@open-agent-docs/*` 每个包执行 `npm deprecate "<包>@*" "Renamed to @open-agent-artifacts/<名>"`，失败不让整个 job 失败。
- **`ci.yml`**：跟着改名。另外加一步 `node scripts/check-names.mjs`（§7 第 1 条）。
- **Homebrew**：在 `/Volumes/Data-External/MacCache/tap-m6/` 准备好 tap 的改动，不推送。
  - 新的 `Formula/open-agent-artifacts.rb`：四个平台，URL 里写死版本号，让 `bump.py` 能更新。
  - 装一个 `open-agent-docs` 软链接，指到新二进制。
  - `brew services` 的数据目录用 `var/open-agent-artifacts`。旧的 `var/open-agent-docs` 存在、新的不存在时，`post_install` 建一个新目录指向旧目录的软链接，不搬数据。
  - `formula_renames.json`：`{"open-agent-docs": "open-agent-artifacts"}`，删掉旧 formula。
  - `scripts/bump.py` 如果写死了名字，跟着改。
- **`docker-compose.yml`**：镜像换新名字。数据卷路径不变。

## 4. 文档（W）

- **根目录 README（英文为主，加中文版）**：按新定位重写。
  - 开头一句话：团队和 AI agent 共用的作品库。
  - 和 Claude artifacts、JimLiu 的 Open Artifact 对比的那张表（总计划“一句话”一节）。
  - 按顺序讲：
    1. 作品：发布、版本、能力；
    2. 内置类型：看板、幻灯片、白板、表格；
    3. 文档和数据库；
    4. agent：MCP、webhook、评论回路；
    5. 团队：访问控制、组、SSO、审计；
    6. 部署：一个二进制、Docker、Homebrew；
    7. SDK 和嵌入。
  - 截图和动图用新界面重拍：亮色为主，中英文各一套，放 `docs/assets/`，旧的不再引用就删掉。
- **`docs/zh|en/*.md`**：
  - 全部过一遍，产品名、二进制、环境变量、包名换成新的；
  - `configuration.md` 每个变量写新名字，开头一段说明旧名字继续认；
  - `artifacts.md`、`agents.md`、`embedding.md` 补上 M4、M5 的内容：内置类型、访问控制、`<oaa-artifact>`。
- **升级说明** `docs/zh|en/upgrading-0.5.md`：
  - 从 0.3.x 升上来要做什么：二进制、镜像、Homebrew、各语言包怎么换名字；环境变量不用改；
  - 数据怎么迁移：自动迁移，迁移号到 012；先备份；
  - 行为上的变化：没权限一律 404、查看者能评论、公开链接要“完全控制”、作品 HTML 的缓存头……从 `docs/m5-contract.md` §9 和 M1–M4 约定里挑对老用户有影响的。至少要写：
    - Go SDK 的 `Files.Upload` 多了 `FilesUploadParams` 参数（传零值就行），调用它的代码要改；
    - 文件归属于上传时的页面，粘贴、写入到别的页面时自动复制一份；直接手写别的页面的文件地址，看不到原页面的人打不开；
    - 编辑者把页面移到访问范围不同的地方，要“完全控制”；
    - OIDC 没配允许域名时，按邮箱登进已有账号要设 `OAA_OIDC_TRUST_EMAIL=1`；
    - 反向代理后面要设 `OAA_TRUSTED_PROXIES`，否则审计和限流记到的是代理的地址，`X-Forwarded-Host` 也不再被信任（没设 `OAA_PUBLIC_URL` 时导出的链接会用对端地址）；
    - `header` 认证模式下限流按用户算，不再整个宿主共用一份；
    - 升级后第一次启动会给已有文件找归属（只认上传者建过、编辑过的节点），做完才接请求。找不到的文件只有上传者和管理员能读：管理员用 `open-agent-artifacts file unowned` 列出来，用 `file claim <文件> <节点>` 归过去；
    - 带 `?page_id=` 上传要能编辑这个节点；
    - 删行（表格里删、`DELETE /databases/{db}/rows`）、撤销加行时，行下面的页面跟着行进回收站（以前留在原地）；删除时保护下来的页面，删的是行就放到库的上级下面（以前放在库下面，表格和侧栏都看不到）；彻底删除只删回收站里的；
    - 自己实现 `Storage` 的（嵌入 `oad-core` 的人）要补 `backfill_file_homes`、`set_file_home`、`unowned_files`、`db_op_added_rows`、`blob_unused` 五个方法，`delete_db_rows`、`undo_db_ops` 的返回值变了，`purge_page` 只删回收站里的（见 `docs/m5-contract.md` §9 第三轮）。
- **0.5.0 发布说明**：中英两份，放 `docs/releases/0.5.0.md`（发布时用 `gh release edit --notes-file`）。
- **各包的 README**：都改。英文为主，头一行 `English | [简体中文](绝对地址)`，里面的链接都写成新仓库的绝对地址（npm、PyPI 不认相对链接）。
- **链接**：全部指向新仓库名。

## 5. 名字检查脚本（R）

`scripts/check-names.mjs`：`git grep` 旧名字（`open-agent-docs`、`Open Agent Docs`、`open_agent_docs`、`@open-agent-docs/`，以及 §2 里那些用户配置变量的 `OAD_` 名字）。
- 只允许出现在白名单里的地方：
  - 兼容代码和它的测试；
  - 升级说明、发布说明、`CHANGELOG`；
  - 历史约定文件 `docs/m*-contract.md`、`docs/pivot-plan.md`、`docs/sdk-contract.md` 的历史段落；
  - `npm deprecate` 那一步；Homebrew 的兼容软链接；
  - `pnpm-lock.yaml`、`Cargo.lock`；`vendor/`。
- 白名单写在脚本里，每一条带一句为什么。
- 有不在白名单里的就失败，并列出文件和行号。

## 6. 宣传视频（V）

- **改什么**：沿用 2026-11-19 的流程（`/Users/Shared/oad-demo/video-pipeline`，见其中的说明），按新定位重做三条：中文横屏、中文竖屏、英文横屏，每条 2–3 分钟。
- **讲的顺序**：
  1. agent 用 MCP 发布一个作品，人在浏览器里打开；
  2. 从类型建看板、幻灯片；
  3. 评论回到 agent，agent 改出新版本；
  4. 数据库和文档；
  5. 访问控制和 SSO；
  6. 一个二进制部署。
- **数据**：演示服务器用新二进制，种子数据重写。
- **配音**：只用 OpenRouter 的 `google/gemini-3.8-flash-tts`（或 `-lite-tts`），3 并发加退避。其他模型、其他渠道都不用。
- **成片**：
  - 放 `/Volumes/Data-External/MacCache/oaa-video/`，README 里引用的封面图和短动图放 `docs/assets/`。
  - 视频文件太大的，不进仓库，发布时传到 GitHub Release 的附件里（这一步算外部动作）。

## 7. 验收（合并后整体做）

1. `node scripts/check-names.mjs` 通过。
2. **全部测试照 M5 的标准再跑一遍**：
   - Rust：SQLite 和 Postgres；clippy、fmt；
   - JS：单元测试、类型检查、mock e2e；
   - 真服务器 e2e：M1–M5 连跑 3 遍；
   - SDK conformance：四种语言。
3. **环境变量兼容**：
   - 只用旧名字的配置（`OAD_DATA_DIR`、`OAD_PORT`、`OAD_ADMIN_*`、`OAD_DATABASE_URL` 指向 Postgres），启动新二进制，能登录、能读数据；
   - 换成新名字也一样。
4. **从 0.3.0 升级**：
   - 从 GitHub Release 下 v0.3.0 的 macOS arm64 二进制，建一个有文档、数据库、评论、附件、agent 的数据目录；
   - 用新二进制直接打开，迁移到 012。原来的内容、权限、agent token 都能用。
   - SQLite 和 Postgres 各做一遍。
5. **打包空跑**：
   - 每个 npm 包 `npm pack --dry-run`，包名、`files`、README 都对；
   - Python 两个包 `python -m build`，`twine check`；
   - `cargo publish --dry-run -p open-agent-artifacts`；
   - Go 用新模块路径 `go build ./...`、`go vet`；
   - `actionlint` 查三个 workflow（没装就用 `brew install actionlint`）。
6. **镜像**：用 `.github/release.Dockerfile` 在本机编一次 linux/arm64 镜像，或者用现成的 Linux 二进制拼。起来以后能用，`open-agent-docs` 软链接能用。实在编不了 Linux 二进制就记下来，发布后用 CI 的镜像补验。
7. **体积**：正式版二进制和 M5 结束时比（同一工具链、同一份网页产物），改名不该变大超过 0.1 MiB。

## 8. 要你做的外部动作（合并的人在验收后列给你，按顺序）

1. 同意把 GitHub 仓库改名为 `open-agent-artifacts`。你同意后可以由我用 `gh repo rename` 执行。PyPI 的 pending publisher 绑仓库名，所以要在发布之前改。
2. **npm**：
   - 建组织 `open-agent-artifacts`；
   - 建一个 granular token，能发 `@open-agent-artifacts/*`，也能 deprecate `@open-agent-docs/*`；
   - 用 `gh secret set NPM_TOKEN` 存进仓库。
   - 现在那个 token 只管旧 scope，约 2026-12-20 过期。
3. **PyPI**：给 `open-agent-artifacts`（环境 `pypi`）、`open-agent-artifacts-server`（环境 `pypi-server`）配 pending publisher，仓库填新名字。
4. **crates.io**：新 token（publish-new，限 `open-agent-artifacts`），用 `gh secret set CARGO_REGISTRY_TOKEN` 存进仓库。旧 token 也约 2026-12-20 过期。
5. **同意推送**：`artifacts` → `next` → `main`，打 `v0.5.0` 的 tag。改了 `.github/workflows/`，要走 ssh 推。
6. 同意推送 homebrew-tap 的改动；发布后跑 `gh workflow run bump.yml -R kadaliao/homebrew-tap`。
7. **发布后**：npm 和 crates.io 的新包改成 trusted publishing，删掉这两个 token。
8. （可选）把 M3 验收时修的 y-prosemirror 问题报给上游，公开发 issue。

第 2–4 步可以像 2026-11-20 那样：你在旁边，我用 Chrome 操作；token 从剪贴板直接 `gh secret set`，不打印出来。

**进度（2026-12-07）**：第 1–4 步已做完。仓库已改名 `kadaliao/open-agent-artifacts`；npm 组织已建，新的 `NPM_TOKEN`（两个 scope 读写、绕过 2FA）和 `CARGO_REGISTRY_TOKEN`（只限 `open-agent-artifacts`）都 2027-01-06 过期；PyPI 两个 pending publisher 已配。还剩第 5–8 步。

**进度（2026-12-08）**：第 5–7 步已做完。
- npm 十个包、crates.io 都改成了 trusted publishing，`NPM_TOKEN`、`CARGO_REGISTRY_TOKEN` 两个仓库 secret 已删。
- npm 上的 `open-agent-artifacts-release`、`open-agent-docs-release` 两个 token 已撤销；crates.io 上新的那个 token 也已撤销，旧的 `open-agent-docs-release` 留着等它过期。
- 加了 GitHub 环境 `release`。它和 `pypi`、`pypi-server` 一样，只允许 `v*` 标签用；`v*` 标签只有仓库管理员能推（ruleset `release-tags`）。
- crates.io 和 npm 十个包的 publisher 都绑定了环境 `release`。用临时分支验证过：不带环境时十个 npm 包都返回 404、crates.io 拒绝；带环境时都换得到。
- 第 8 步：上游已经有人报过（[yjs/y-prosemirror#283](https://github.com/yjs/y-prosemirror/issues/283)），修复 PR [#285](https://github.com/yjs/y-prosemirror/pull/285) 和我们的补丁做法一样，还没合。所以没再开新 issue，在 #283 下补了一条评论：原 issue 只说编辑器停在旧内容上，其实之后本地随便一个事务（哪怕只是点一下换个选区）都会把被删的块写回共享文档、撤掉别人的删除，附了复现和打上 #285 之后的结果。上游在 `v1` 线上发了带这个修复的版本，就可以去掉 `patches/y-prosemirror@1.3.7.patch` 和 `packages/editor` 里把 y-prosemirror 打进 dist 的那套。

## 9. 实现时的调整

### R

**环境变量（§2）**
- `oad_core::env`：`var("DATABASE_URL")` 先读 `OAA_`、再读 `OAD_`，空值算没设；`conflicts()` 列出新旧都设了的（只有名字）；
  `copy_old_names()` 给 clap 用。core 里直接读进程环境变量的 `OAA_TZ`、`OAA_SIGNUP`、`OAA_AUDIT_DAYS` 都换成它。
  `oad-unfurl` 在 `oad-core` 下面用不了它，自己有一个同样规则的 `config_var`（`OAA_FETCH_PROXY`、`OAA_FETCH_ALLOW_CIDRS`、`OAA_GITHUB_TOKEN`）。
- **clap 的方向和约定相反**：clap 的 `env = "OAA_…"` 认新名字，`main` 一开头把“只设了旧名字”的抄一份到新名字（新名字有值的不动）。
  这样 `--help` 里显示的是新名字。
- **警告只在新旧都设了、而且值不一样时打**（`OAA_X 和 OAD_X 都设了，用 OAA_X`，不带值）。值一样时用哪个都一样，不打；
  抄名字那一步也不会造出假警告。嵌入入口（Node、Python）同一项给了新旧两种写法、值不一样时，打 `… 都给了，用 …`。
- 嵌入入口的名字一律规范成 `OAA_X`：`OAA_X`、`OAD_X`、`X`、`x`、`dataDir` 都算同一项；旧名字让着别的写法，别的写法之间后给的算。
  Node 的 `start()`、Python 的 `open_agent_artifacts_server.start()` 只在没给 `port` / `OAA_PORT` / `OAD_PORT` 时才补 `port=0`。
- 除了 configuration.md 里的，这些也有了 `OAA_` 名字：`OAA_AUDIT_DAYS`（服务器一直读，文档里没写）；SDK 的 `OAA_BASE_URL`、`OAA_TOKEN`、
  `OAA_BINARY`；channel 和 `scripts/migrate-legacy` 的 `OAA_URL`、`OAA_TOKEN`；示例自己的 `OAA_WEBHOOK_SECRET`、`OAA_PAGE_ID`、
  `OAA_URL`（示例只认新名字）。接口说明里的 `OAD_MAX_UPLOAD`（笔误）改成 `OAA_MAX_UPLOAD_MB`。
- 照旧不改的测试变量，除了 §1 列的，还有 `OAD_UNFURL_SKIP`、`OAD_DB_MOCK`、`OAD_SHOTS_DIR`、`OAD_PERF_ROUNDS`、`OAD_CONTRACT_REPORT`、
  `OAD_MOCK_PORT`、`OAD_SERVER`（vite 开发代理）、e2e 的 `OAD_URL`；`bench/bench.py` 测的是 Python 旧版，里面的旧名字是旧版的。
- 数据库迁移 010 的注释里有 `OAD_TYPES_DIR`，没改：迁移文件带校验和。
- 兼容测试：`crates/oad-bin/tests/env_compat.rs` 起真的二进制，只设旧名字、只设新名字、新旧都设且值不同（登录用新密码、数据目录用新的、
  警告里没有值）三种；`oad_core::env` 的单元测试；Node、Python 进程内服务器和四种 SDK 各有认旧名字的测试。

**打包（§3）**
- 镜像里的默认值 **故意写旧名字** `OAD_HOST`、`OAD_PORT`、`OAD_DATA_DIR`（两个 Dockerfile）：旧名字优先级最低，`-e OAA_*`、`-e OAD_*` 都盖得过它。
  写成新名字的话，老用户 `-e OAD_DATA_DIR=…` 会被镜像默认值盖掉，打开的是空数据目录。代价：新用户 `-e OAA_PORT=…` 这三个时，日志里有一行
  “都设了”的警告。
- 镜像里的 `open-agent-docs` 软链接：二进制和软链接放在一个目录里整体 `COPY`（单个文件的软链接 `COPY` 时会被解开）。
  release.yml 的 `images` 写死两个名字（`ghcr.io/<owner>/open-agent-artifacts` 和 `…/open-agent-docs`）。
- npm 的 deprecate 不写死包名：从这次打出来的 tgz 里的包名推出旧名字，整步 `continue-on-error`。
- `docker-compose.yml`：镜像和变量换成新名字；服务名 `oad`、卷 `oad-data` 不变。
- Homebrew：这里不能 `git clone`，tap 是从 GitHub 下载的压缩包，原样在 `/Volumes/Data-External/MacCache/tap-m6/orig/`，改好的在 `tap/`，
  差异在 `tap.patch`。sha256 要等 v0.5.0 的压缩包上了发布页才有：先填的是 0，推之前跑 `tap-m6/fill-sha256.sh`（用 tap 自己 `bump.py` 的
  `refresh_sha256` 下载重算）。`bump.py` 没写死名字，不用改；tap 的 README 跟着改（`bump.py --check-readme` 查它）。
  `post_install`：旧数据目录在、新的不在时建软链接，都不在时建空目录（`brew services` 要它做工作目录）；原来用 `brew services` 跑的要 `stop open-agent-docs` 再 `start open-agent-artifacts`
  （caveats 里写了，升级说明也要写）。

**名字检查（§5）**
- `node scripts/check-names.mjs [pathspec…]`：`git grep --untracked`，白名单每条带原因，可以只放过某些行（正则）、只放过某一类（产品名或环境变量）。
  另外一条通用规则：同一行里同时有 `OAA_X` 和 `OAD_X` 的（`OAA_X ?? OAD_X`、“旧名字 OAD_X 也认”），算兼容写法，放过。
- 白名单照协调人的要求加了 `docs/*/upgrading-0.5.md`、`docs/releases/`、`docs/*/migration.md`、`docs/baseline.md`、`docs/phase*-contract.md`、
  `docs/rewrite-plan.md`。

**别的**
- 产品介绍跟着新定位改：MCP instructions 第一句、登录页副标题、`manifest.webmanifest`、openapi 的 `info.description`、Rust SDK 的描述。
- Rust SDK 的 launcher 起子进程时去掉外面环境里的 `OAD_PORT`、`OAD_HOST`（不然服务器会因为和显式给的端口不一样打警告）。
- `content.css` 的注释改了，WASM 里带着一份：`packages/markdown-wasm` 重新编了一次（`oad-markdown` 的 wasm 测试比对两份）。
- `npm.yml` 里“先发平台包”的排序原来用 `ls | grep`，actionlint 报 SC2010，改成 `case`。
- 留给 W 的：`packages/editor/THIRD_PARTY_LICENSES.md` 第一行（随 npm 包发出去）、`types/README.md` 的 `OAD_TYPES_DIR`，
  名字检查会报。

**验收（R 分支上）**

| 项 | 命令 | 结果 |
|---|---|---|
| 名字检查 | `node scripts/check-names.mjs ':!*.md'` | 过；不带参数时只剩 50 个 md 文件（W 的） |
| Rust 全量（SQLite） | `cargo test --workspace --no-fail-fast -- --test-threads=4` | 412 过 |
| Rust 全量（Postgres） | 同上，加 `OAD_TEST_POSTGRES_URL` | 412 过 |
| clippy、格式 | `cargo clippy --workspace --all-targets -- -D warnings`、`cargo fmt --all` | 没有警告 |
| JS 单元测试 | `pnpm -r test` | 运行时 148、类型工具包 887、client 77（另 17 个要服务器的跳过）、编辑器 68、网页 92、元素 29、db-wasm 5、迁移脚本 4、markdown-wasm 2，全过 |
| JS 类型检查 | `pnpm -r typecheck` | 全过 |
| 网页 mock e2e | `playwright test -c playwright.mock.config.ts`（3 个 worker） | 41 个里 40 过；`artifacts.spec.ts:303`（全屏打开）超时，单独再跑过 |
| 真服务器 e2e（e2e/） | `playwright test`（`OAD_PORT=20101`、`OAD_BIN`） | 51 个里 43 过、2 个没过、6 个没跑（同一个串行文件里排在没过的后面）。没过的两个用 M5 的二进制跑也一样没过，和改名无关：`phase3.spec.ts:59` 要联网解析 X 的帖子，本机走 syndication 失败、退到 oEmbed，没有卡片；`phase5.spec.ts:257` 在前面的测试建了很多页以后，侧栏菜单的“删除”在视口外面点不到。`phase5.spec.ts` 单独跑 13 个全过 |
| 真服务器 e2e（M1–M5） | `playwright test -c playwright.artifacts.config.ts`（`OAD_PORT=20111`、`OAD_BIN` 用正式版二进制） | 53 个全过（跑了一遍） |
| SDK | `sdks/regen.sh --check`；`OAD_BINARY=… sdks/conformance/run.sh`（用旧名字） | 最新；Python 29、Go、Rust 18、JS 19 个场景全过 |
| SDK 单元测试 | Python `pytest`、pyright；Go `gofmt`、`go vet`、`go test`；Rust SDK fmt、clippy、test | Python 72 过、pyright 0 错；Go 过；Rust 过 |
| 进程内服务器 | `crates/oad-py` 的 pytest；`packages/server-node` 的 `node --test` | Python 4 过、Node 3 过（都有认旧名字的） |
| 环境变量兼容 | `cargo test -p oad-bin --test env_compat`；另外手动用 Postgres（`OAD_DATABASE_URL` / `OAA_DATABASE_URL` 指两个 schema） | 只设旧名字、只设新名字：能登录，表建在指定的 schema 里，数据目录里没有 oad.db；新旧都设、值不同：用的是新名字的库和密码，日志里四行“都设了”，没有值 |
| 打包空跑 | 7 个 npm 包 `npm pack --dry-run`；`uv build sdks/python`、`maturin sdist` + `twine check`；`cargo publish --dry-run -p open-agent-artifacts`；actionlint 三个 workflow | 都过（crates.io 空跑有一条 `pin-project-lite` 被撤回的警告，原来就有） |
| 体积 | `cargo build --release -p oad-bin` | 36,542,352 字节，M5 参考 36,442,944，多 99,408 字节（0.095 MiB）。参考是 11:02 编的，那时 M5 安全修复第二轮还没合进来，这个差值里也有它 |

### W-docs

**做了什么**

- 根目录 `README.md`（英文）、`README.zh-CN.md`：按 §4 重写。开头一句话、对比表（表下注明“2026 年 12 月的情况”）、七节依次讲、快速开始（Docker、Homebrew、接 Claude Code）。
  旧 README 里的 `docs/baseline.md` 性能数字没再引用（那是改写前测的），只写了二进制约 35 MB（M5 的正式版 36,178,224 字节）。
- 截图没拍：README 引用新文件名，`docs/assets/SHOTS.md` 写了每张图的场景、数据、亮暗、尺寸、用在哪一节，以及不再引用的 16 张旧图。
  **和 §4 不一样**：旧图先不删（用户这次的要求），等新图拍好再删。
- `docs/zh|en/*.md`：全部换名字。新加 `access.md`（访问控制、组、SSO、审计、管理员设置）、`upgrading-0.5.md`；
  `artifacts.md` 补 `content` 能力、`lang`、内置类型一节、`OAA_TYPES_DIR` 每秒自动重载、安装权限（`types_install` / `can_install`）、登录用户的票据每次复查、按工作区的 CSP；
  `agents.md` 补作品、类型、访问控制的工具（一共 34 个）和 Agent 的权限封顶；`embedding.md` 补 `<oaa-artifact>`，删了“还没发布到 npm”；`sdks.md` 补 `publish_dir`。
- `configuration.md`：开头加“旧名字继续认”；变量对照代码核过（`crates/oad-bin`、`oad-core`、`oad-server`），补了 `OAA_AUDIT_DAYS`、channel 子命令的 `OAA_URL` / `OAA_TOKEN`；只在测试里用的单独一节，不改名。
- `docs/releases/0.5.0.md`：先英文后中文，格式照 v0.4.1。
- 各包、SDK、示例的 README：头一行语言切换（中英两版都是），链接都是新仓库的绝对地址，版本号到 0.5（Rust `"0.5"`、elements 的 CDN `@0.5.0`）。
- `crates/oad-mcp/src/guide/pages.{zh,en}.md`：加了一句“CSP 白名单是默认的，管理员可以改”。别的指南、`types/*/SKILL.md` 里没有产品名。
- `scripts/check-md-links.mjs`：查所有 md 的相对链接和锚点（GitHub 的锚点规则），新仓库的 `blob/main`、`tree/main`、`raw.githubusercontent.com` 地址映射到本地文件；
  `SHOTS.md` 里列着、还没拍的图（连同 `-zh` 版）只提示不算错，`--strict` 时算错。

**和约定不一样、或者约定没写到的地方**

1. **迁移号到 013，不是 012**：M5 的安全修复加了 013（文件归属）。升级说明写的是“迁移 007 到 013”（0.4.1 停在 006）。
2. **升级说明写的是“从 0.4 升级”**（§4 写的 0.3.x）：最新的正式版是 0.4.1；文中说了从 0.3 或更早升上来步骤一样。
3. **SDK、channel、迁移脚本的环境变量也写成了新名字**：SDK 的 `OAA_BASE_URL`、`OAA_TOKEN`、`OAA_BINARY`，channel 的 `OAA_URL`、`OAA_TOKEN`，`scripts/migrate-legacy` 的 `OAA_URL`、`OAA_TOKEN`。
   §2 只说了 `configuration.md` 里的变量。**R 要让这些也先认 `OAA_` 再认 `OAD_`**；没做的话合并时把这几处文档改回 `OAD_`。
4. `OAD_UNFURL_SKIP` 算只在测试里用的，没改名（和 `OAD_TEST_*` 放在一起）。
5. **假定 R 做了的**：Rust SDK 的目录改成 `sdks/rust/open-agent-artifacts/`（不改的话 `sdks/rust/README*.md` 里 4 个示例链接是坏的，链接检查现在就报这 4 个）；
   Python 服务器的模块名 `open_agent_artifacts_server`；Homebrew 的数据目录 `var/open-agent-artifacts`、日志 `var/log/open-agent-artifacts.log`；MCP 报给客户端的名字 `open-agent-artifacts`。
6. Docker 的数据卷 `oad-data`、容器名 `oad`、systemd 例子里的数据目录 `/var/lib/oad` 都没改：老用户照着升级不会换到一个空卷上。
7. 文档里 MCP 例子的服务器名从 `docs` 改成了 `artifacts`（`claude mcp add … artifacts …`），channel 的从 `docs-channel` 改成 `artifacts-channel`。这是用户自己起的名字，老配置不受影响。
8. `examples/*/README.md` 原来只有中文，还是只有中文，只把相对链接改成了绝对地址。
9. 链接检查算锚点时，标题里行内代码的字照算（`` ## Artifacts: `<oaa-artifact>` `` → `#artifacts-oaa-artifact`），代码外的 HTML 标签去掉，和 GitHub 一致。

**验证**

- `node scripts/check-md-links.mjs`：只剩上面第 5 条的 4 个（等 R 改目录）；还没拍的图 16 张（中英各 8）。
- 旧名字：`git grep -nE 'open-agent-docs|Open Agent Docs|open_agent_docs|@open-agent-docs/' -- '*.md'` 剩下的都在：
  升级说明、发布说明；历史文件（`docs/baseline.md`、`docs/phase*-contract.md`、`docs/rewrite-plan.md`、`docs/m*-contract.md`、`docs/pivot-plan.md`、`docs/sdk-contract.md`）；
  `docs/{zh,en}/migration.md`（最早的 Python 版的命令和数据目录 `uv run open-agent-docs`、`~/.open-agent-docs`，是真实路径，不能改）。
  R 的 `check-names.mjs` 白名单要放进 `docs/*/upgrading-0.5.md`、`docs/releases/`、`docs/*/migration.md`、`docs/baseline.md`、`docs/phase*-contract.md`、`docs/rewrite-plan.md`。
- 每个命令、环境变量、接口、包名都对着代码或 M1–M5 约定核过；两个 README 按第一次来的人读了一遍，命令能直接复制。

**留给别的路**

- R：上面第 3、5 条；`types/checklist/style.css` 的注释里还写着 Open Agent Docs（不是 md，归 R）；`docker-compose.yml` 里的 `OAD_*` 和镜像名。
- 截图和动图：照 `SHOTS.md` 拍，拍好后删旧图、把 `check-md-links.mjs --strict` 加进 CI。
- 发布：`gh release edit v0.5.0 --notes-file docs/releases/0.5.0.md`。

### V

**做了什么**

- README 的截图和动图：照 `docs/assets/SHOTS.md` 拍了 16 个文件（中英各 8 张），改版前的 16 张旧图删了；CI 的链接检查加了 `--strict`。
  - 演示服务器用 0.5 的新二进制，数据是重写的种子（人只有 Anna / Otto、安娜 / 奥托，Agent 叫 Claude）。
  - 人在网页里的操作用 Playwright 驱动系统 Chrome，Claude 的动作用它自己的 token 调真的 MCP / HTTP 接口。
  - token 只露 `oad_`，webhook 密钥只露 `whsec_`，分享链接只露 `/s/`，后面都打码。
- 宣传视频三条：中文横屏、中文竖屏、英文横屏，都在 `/Volumes/Data-External/MacCache/oaa-video/`，不进仓库。
  - 按 §6 的顺序讲：MCP 发布投票页、两个人在浏览器里同时投 → 从类型建看板、幻灯片、白板、表格 → 评论里 @Claude，Claude 发第 2 版并回复 → 文档的修改建议和占位块、数据库四种视图 → 每页的访问控制、SSO 登录 → 一个二进制部署。前后加了开场、名字、上手三步和结尾。
  - 画面里的界面都是录的真操作：投票、评论回路、文档建议这三段是录屏，其余是同一份种子数据的截图。
  - 制作流程在 `/Users/Shared/oad-demo/video-pipeline-0.5/`（0.4 那份没动），说明见其中的 README。

**和约定不一样、或者约定没写到的地方**

1. **没有新 logo**：改名后还没有新标，视频里沿用 0.4 的标。
2. **SSO 只拍了登录页**：临时起了一台配了 OIDC 的服务器（身份提供方是 example.com 的假地址），画面里是带“用公司账号登录”按钮的登录页，没有走真的登录流程。
3. **“数据库和文档”这一步先讲文档再讲数据库**，和 README 里的顺序一致。
4. **封面图没放进 `docs/assets/`**：README 里没有引用视频封面，按“不改 README 文字”的要求，没加没人引用的文件。
   三条视频各出了一张封面（`open-agent-artifacts-<lang>-<fmt>-poster.jpg`），和视频放在一起，发布时可以一起用。
5. **旁白**：只用了 OpenRouter 的 `google/gemini-3.8-flash-tts`（音色 Charon），一共 26 次请求，都是 200，没碰到 403。每次请求记在流程目录的 `vo/calls.log`。

**验证**

- 16 个文件逐个打开看过；`node scripts/check-md-links.mjs --strict` 和名字检查都过。
- 视频：三条都是 1920×1080 或 1080×1920、60 帧，H.264 加 AAC（48 kHz 立体声）。
  - 时长：中文横屏 145.7 秒、中文竖屏 145.7 秒、英文横屏 146.2 秒（都是 2 分 26 秒左右）。
  - 渲染前逐场景出单帧预览，横屏、竖屏、英文各看了一遍。出片后每条按时长均匀抽 15 帧看过，画面、标题、字幕和旁白的段落对得上。
  - 响度：-16.2、-16.2、-16.4 LUFS，最高电平 -1.3 dB。

**发现的界面问题（没改，留给别的路）**

拍图时都绕开了，没有挡住哪个镜头。

1. 窄卡片里 KPI 的标题会折行（看板“Revenue, last week”“Average order value”在 1440 宽的窗口里折成两行）。
2. 作品里一条无害的 `ResizeObserver loop completed with undelivered notifications` 被当成页面错误，标题栏出红色角标。
   复现：打开内置看板，标题栏的“页面错误”按钮会出红色角标，点开就是这一条（拍图时每次点“清除”绕过去）。
3. 英文单复数：“1 errors”“1 members”。
4. 英文界面的 Agent 列表里用了全角冒号：“Last used：”“Pending：”“Webhook：”。
5. Agent 密钥弹窗里给的 Claude Code 命令和 MCP JSON，服务器名是 `oad`；README 和文档里是 `artifacts`。
6. `read_page` 读带修改建议的段落时，建议标记跨过加粗的地方会吐出原始的 `<strong>` HTML。
   复现：《上线清单》第一段“12 月 14 日周一”是加粗的，Claude 用 `edit_page` 的 suggest 模式把它改成 15 日周二，再 `read_page` 这一页。
7. 新建 Agent 时没填 webhook，也会发一个 webhook 密钥（`whsec_…`）。
8. 文档修改建议的浮层里，几段新加的文字直接连在一起，中间没有空格或分隔：英文显示成“Tuesday15, after the billing freezeTell existing customers…”，中文同样连在一起。
   复现：Claude 在《上线清单》里一次提的建议改了两处（第一段的日期、清单里加一条），点建议标记看浮层。
9. 录屏的限制（不是产品问题）：CDP 截图带 `clip.scale: 2` 时，鼠标事件进跨域 iframe 的坐标会错（投票点不上、图表冒出提示框），投票那段只能按 1 倍录。

**留给协调的人**

- README 的 alt 文字和图有两处对不上（我没改 README）：
  - `doc-suggestions` 中英两版的 alt 后半句都是数据库（“a database as a table and a board”“同一个库的表格和看板”），动图里后半段其实是 Claude 在填发布说明的占位块（照 SHOTS.md 拍的）；
  - 中文 `comment-loop` 的 alt 写的是“@Claude 图表改成按周”，动图里打的是“@Claude 把图表改成按周”。
- 视频文件太大，按 §6 发布时传到 GitHub Release 的附件里（外部动作）。
