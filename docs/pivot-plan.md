# 转型计划：Open Agent Docs → Open Agent Artifacts

2026-12-04 定。开发在 `artifacts` 分支，每个里程碑做完、验收通过后合回 `next`。每个里程碑开工前先写它的约定文件
（`docs/m<N>-contract.md`），改约定先改文件。本文件末尾的进度表随开发更新。

## 一句话

**Open Agent Artifacts：团队和 AI agent 共用的作品库。** 自托管，一个二进制。Agent 在任何地方通过 MCP 把作品发布到服务器：
网页、文档、数据库，之后还有看板、幻灯片、白板、表格。人在浏览器里打开、使用、评论、分享，评论再送回 agent。

和同类的区别：

| | Claude artifacts | Open Artifact（JimLiu） | Open Agent Artifacts |
|---|---|---|---|
| 正本在哪 | claude.ai 服务器 | 所有者电脑上的文件夹，站点是同步副本 | 自己的服务器 |
| 谁能写 | Claude | 本机的编码 agent（各家插件 + hooks） | 任何 agent：本机的、服务器上的 bot、CI、产品里内置的，各有身份、权限和 webhook |
| 组织方式 | 平铺的列表 | 平铺的列表，按标题搜 | 工作区里的树，全文搜索，作品之间能链接 |
| 结构化数据 | 每个作品自带 db | 每个作品自带数据 | 每个作品自带数据，**加上工作区级的 Notion 式数据库，页面能直接查询** |
| 部署 | 不能自托管 | Node 守护进程；站点用 Node 或 Cloudflare | 一个 Rust 二进制，SQLite 或 Postgres，S3 可选 |
| 嵌入别的产品 | 否 | 面向 agent 应用的 harness SDK | 四种语言 SDK、Web Components、JWT iframe |

## 已定的决策

1. **服务端优先。** 服务器上的是唯一正本，不做本机文件夹同步。
2. **作品是工作区树上的一个节点。** 沿用 `pages` 表：`kind` 现有 `page`（文档）、`database`、`row`，新增 `artifact`。
   回收站、移动、搜索、分享、评论、通知这些现有机制都直接适用。
3. **作品 = 一组文件的一个个版本。** 每次发布生成一个新版本（文件清单 + 作者 + 时间），文件内容放进现有的按哈希去重的 blob 存储。
   发布要带 `base_version`，不是最新版就拒绝并返回最新版本号。和 Claude artifacts 的发布方式一致，agent 不用学新习惯。
4. **用户写的 HTML 一律在沙箱里跑。**
   - 内容地址带签名票据（`/c/{ticket}/{path}`），响应头带 CSP `sandbox`。页面是不透明源，读不到应用的 cookie、
     存储和 DOM，直接打开内容地址也一样。
   - 推荐另配一个内容域名（`OAD_CONTENT_URL`），不配时同域名也安全（单域名靠 CSP sandbox + 不透明源）。
5. **页面能力走运行时桥。**
   - 服务器给 HTML 自动注入运行时脚本，页面用 `await oaa.use("<能力>")` 拿到能力对象；没声明或不可用时返回 `null`。
   - 运行时通过 MessageChannel 和外层的应用页面（shell）通信，shell 用看页面的人的身份调接口。
   - 能力要事先声明（存在作品上），不声明不给。
6. **类型 = 一个可复用的页面加写作说明。** 从里程碑 3 起，一个类型包含 `type.json`、页面文件和给 agent 看的 `SKILL.md`。
   从类型建的作品只存内容（文件或数据），页面用类型的。现有的文档、数据库作为「原生类型」进同一个目录，由现有编辑器渲染。
7. **内部名字不改。** crate（`oad-*`）、表名、JS 全局变量 `oaa` 从一开始就定好不再改。对外的名字（产品名、二进制、环境变量、
   包名、镜像）在里程碑 6 统一改，改的时候旧环境变量继续认。
8. **现有数据原样保留。** 页面和数据库原样可用。HTTP 接口只加不改，MCP 工具可以改名，但旧名在 1.0 前继续能用。
9. **不做的**：本机守护进程和文件夹同步、动画类型、设计系统类型、给每家 agent 应用做插件（我们用通用 HTTP MCP + webhook/SSE + 已有的
   Claude Code channel）。

## 概念模型

```
Workspace
 └─ 树节点（pages）
     ├─ page       文档（Yjs 正文，现有）
     ├─ database   数据库（现有）
     │   └─ row
     └─ artifact   作品
         ├─ 版本 artifact_versions：seq、文件清单 [{path, hash, size, mime}]、作者、时间、标签
         ├─ 能力声明 capabilities：{ "state": {}, "user": {}, ... }
         ├─ 共享状态 artifact_state：键 → JSON（state 能力）
         ├─ 数据 artifact_db（里程碑 2，db 能力：集合 + 行 + 规则）
         ├─ 类型 type_id（里程碑 3，空 = 自由 HTML 页面）
         └─ 评论（现有 comment_threads，加 anchor JSON）
```

## 能力清单（页面里 `oaa.use(name)`）

| 能力 | 作用 | 里程碑 |
|---|---|---|
| `user` | 谁在看：id、名字、是人还是 agent、角色；工作区成员列表 | 1 |
| `state` | 作品的共享键值状态：投票、清单、打卡；带 `rev` 防覆盖，实时推送变化；agent 也能读写 | 1 |
| `comments` | 页面自己的评论界面接到作品的评论上：列出、新建（带锚点）、回复、解决、订阅 | 1 |
| `assets` | 上传文件，拿到页面里能用的地址 | 1 |
| `downloads` | 让看的人下载页面生成的文件（沙箱本身不让下载） | 1 |
| `db` | 作品自带的数据：集合、行、按行的规则（谁能读写自己的行），agent 能查询 | 2 |
| `room` | 正在看这个页面的人：在线状态、光标、广播消息 | 2 |
| `databases` | 用看的人的权限查询和写入工作区的数据库（我们独有） | 2 |
| `agent` | 页面上的按钮把请求发给作品的 agent（走现有通知：webhook、SSE、轮询、channel） | 2 |
| `sample` | 让服务器配置的模型写一段内容（OpenAI 兼容接口，默认关） | 2 |

## Agent 接口（MCP）

现有工具保留。新增：

- `artifact_guide(topic?)`：页面规则（能加载什么、沙箱限制、运行时用法），agent 写页面前读。
- `describe_capabilities(capability?)`：能力列表或单个能力的用法和 TypeScript 声明。
- `publish_artifact`：新建，或带 `artifact_id` + `base_version` 发布新版本。参数有文件、`mode`（patch / replace）、`remove`、
  `capabilities`、`parent_id`、`label`。
- `edit_artifact`：按 `old_text` / `new_text` 改一个文件（每段旧文本必须恰好出现一次），生成新版本。
- `read_artifact`：读文件清单或某个文件（按行分段）。
- `declare_capabilities`
- `artifact_state`：读、写、列出共享状态。
- `artifact_versions`；恢复沿用 `restore_version`。
- 里程碑 2 加 `db_*` 的作品版（名字带 `artifact_`，和工作区数据库的工具区分开）。
- 里程碑 3 加 `list_types`、`describe_type`、`create_from_type`。

## 里程碑

每个里程碑有自己的约定文件和验收清单；下面是目标和主要验收点。

### M1 平台层 + 自由 HTML 作品

目标：agent 通过 MCP 发布一个 HTML 作品，团队成员在浏览器里打开、使用（共享状态）、评论，评论回到 agent；能公开分享；安全。

验收要点（完整清单见 `docs/m1-contract.md`）：
- 多文件发布，页面里相对路径能取到自己的文件；版本冲突返回 409 和最新版本号；`edit_artifact` 有一段旧文本对不上时整次不生效。
- 投票示例：两个人在两个浏览器里投票，1 秒内互相看到；agent 通过 MCP 读到结果。
- 安全测试全部自动化：页面里拿不到 cookie，调不了接口，碰不到上层页面，导航不了顶层窗口；直接打开内容地址也在沙箱里；
  A 作品的票据读不了 B 作品；票据过期就失效；路径穿越被拒；接口读出的 HTML 按附件下载，不会被渲染。
- 评论里 @agent，agent 收到通知并通过 MCP 回复。
- 公开链接不用登录就能打开，状态只读。
- SQLite 和 Postgres 都通过；二进制增加不超过 2 MiB。

### M2 数据与实时

目标：页面能做真正的团队小工具。
- `db`、`room`、`databases`、`agent`、`sample` 五个能力。
- 作品事件（状态变化、页面发来的请求）进 agent 通知。
- 验收：报名表（每人只能改自己的行）、一个读工作区「任务库」的 HTML 看板、多人实时白板式小页面、页面按钮叫 agent 改页面并发布新版本，各一个端到端用例。

### M3 类型系统 + 文档升级

目标：作品可以从类型建，文档和数据库成为原生类型。
- 类型的格式、内置类型打进二进制、管理员安装类型（zip / URL）；`list_types`、`describe_type`、`create_from_type`。
- 新建菜单和作品库按类型展示。
- 文档补齐 agent 协作的基本功能：修订建议模式（agent 只提建议，人逐条接受或拒绝）、`pending` 占位块（先骨架后填充）、
  导出 docx / pdf / md，导入 md / docx。
- 验收：一个第三方类型从 zip 安装到能被 agent 用来建作品；agent 用建议模式改人写的文档，人在网页上逐条接受。

### M4 第一批内置类型

按团队用得上的程度排：
1. **Data（看板）**：数字来自工作区数据库或作品数据，每个数字能看到来源。
2. **Slides（幻灯片）**：16:9 / 4:3，演示模式，导出 PDF / PPTX。
3. **Whiteboard（白板）**：无限画布、便签、箭头、实时光标（用 `room`）。
4. **Sheets（表格）**：公式引擎复用我们自己的 `oad-db` 公式实现，或者 Open Artifact 的 `open-artifact-sheets`（Apache-2.0，保留 NOTICE）。

每个类型带 `SKILL.md`。验收：每个类型由 agent 通过 MCP 从零做出一份像样的作品（e2e 录屏），人能在网页上改。

### M5 团队与产品

- 统一的访问控制：每个节点可设「仅自己 / 指定的人和组 / 整个工作区 / 公开链接」，agent 也是主体。
- 用户组、OIDC 登录、审计日志、管理员设置（内容 CSP 白名单、模型配置、类型安装）。
- 嵌入：`<oaa-artifact>` Web Component；四种语言 SDK 补上作品相关接口（`sdks/regen.sh`）。

### M6 改名与发布

- 对外名字统一改成 Open Agent Artifacts：二进制 `open-agent-artifacts`、环境变量 `OAA_*`（`OAD_*` 继续认）、镜像、
  npm `@open-agent-artifacts/*`、PyPI `open-agent-artifacts`、crate、Go 模块、Homebrew。
- README、文档、宣传视频按新定位重写；旧版升级说明。
- 发 0.5.0（或 1.0.0，到时候看完成度）。

**需要你做的外部动作**（到 M6 时我会列成清单，其余都不用你管）：GitHub 仓库改名、建 npm 组织 `open-agent-artifacts`、
PyPI 配 pending publisher、crates.io 发布 token、同意推送和打 tag。

## 风险

| 风险 | 对策 |
|---|---|
| 托管用户 HTML 出安全问题 | M1 第一件事就做沙箱；安全用例写成自动化测试，每次 CI 跑 |
| 能力太多，做成摊大饼 | 每个能力都要有一个真实的团队场景用例，没有就不做 |
| 类型编辑器工作量大 | M4 按顺序一个一个做完再做下一个；能复用的开源实现（Apache/MIT）优先复用 |
| 现有用户（嵌入方、SDK 用户）被打断 | HTTP 接口只加不改；MCP 旧工具名到 1.0 前保留 |
| CDN 白名单在内网用不了 | 白名单可配置；文档写明把库作为作品自己的文件一起发布 |

## 进度

| 里程碑 | 状态 | 说明 |
|---|---|---|
| M0 计划 | 完成 | 本文件、`docs/m1-contract.md`、`docs/m2-contract.md`、`docs/m3-contract.md` |
| M1 平台层 + HTML 作品 | 完成（2026-12-05） | 真服务器验收 `pnpm --filter @open-agent-docs/web e2e:artifacts` 9 项全过（两人投票同步约 100ms）；Rust 全量 275 个用例、Postgres 上服务器测试 96 个都过；调试版发布 1 MB 17–76ms、票据 + 首字节中位 2–13ms；正式版二进制比 v0.4.0 发布版大 1.47 MiB |
| M2 数据与实时 | 完成（2026-12-05） | 约定 `docs/m2-contract.md`（§9 是实现时的调整）；真服务器验收 M1 + M2 共 14 项全过（看板 1 秒内跟上库的变化，实测约 8ms；两人光标延迟 1–44ms）；Rust 全量 289 个、Postgres 上服务器测试 102 个都过；运行时单元 108 个、e2e 10 个，网页 mock e2e 14 个 |
| M3 类型系统 + 文档升级 | 完成（2026-12-07） | 约定 `docs/m3-contract.md`（§13 是实现时的调整）；补了只读成员能改共享状态的漏洞（写入规则，迁移 009）；真服务器验收 M1–M3 共 19 项全过（第三方投票类型从 zip 装到 agent 建作品、两人投票；内置清单；agent 用建议模式改、人逐条接受拒绝；占位块逐个写成正文；md 往返一字不差、Word 导出再导入）；验收时查出 y-prosemirror 的老问题（选中的原子块被别人删了，编辑器停在旧内容上、之后把旧内容写回去），用 pnpm patch 修了并加回归测试；Rust 全量 330 个、Postgres 上服务器测试 114 个都过；运行时单元 137 个、网页单元 66 个、编辑器 61 个，mock e2e 25 个，真服务器网页 e2e 44 个里 43 个过（剩下的是依赖 X 线上数据的链接卡片）；正式版二进制比 M2 结束时多 2.54 MiB（同一工具链、同一份网页产物：31,859,456 → 34,523,536 字节，预算 3 MiB） |
| M4 第一批内置类型 | 完成（2026-12-07） | 约定 `docs/m4-contract.md`（§8 是实现时的调整）；四个内置类型幻灯片、白板、看板、表格都做完并合入，共用类型工具包 `packages/type-kit`（`node scripts/type-kit.mjs` 拷进每个类型，CI 查是否最新）；顺带：`OAD_TYPES_DIR` 改了自动重载、运行时 `databases.schema()` 带显示格式和 `query()` 带 total、表格切标签时被重绘吞掉点击的问题；真服务器网页 e2e（M1–M4）42 个连跑 3 遍全过，四个类型都有录屏；Rust 全量 330 个、Postgres 上服务器测试 114 个都过；类型工具包单元 887 个、运行时 137 个、网页 69 个、编辑器 61 个、客户端 88 个，mock e2e 25 个；正式版二进制比 M3 结束时多 0.28 MiB（34,523,536 → 34,821,232 字节，预算 1.5 MiB） |
| M5 团队与产品 | 完成（2026-12-07） | 约定 `docs/m5-contract.md`（§9 是实现时的调整，`### 整合` 是合并以后的）。四路都合进来了：节点级访问控制和用户组、OIDC 登录、审计日志、管理员设置、`<oaa-artifact>`、SDK 补上作品、访问、组、审计、设置接口。整合时补了三个漏洞：关联到看不到的库的列不能用来试探，公开分享里范围外的关联显示“无权查看”，搜索不再被看不到的结果挤掉。另外加了 `OAD_TRUSTED_PROXIES`（审计和限流取真实 IP），修了分享对话框连着改两下会把自己锁在外面的竞态。Rust 全量 378 个在 SQLite、Postgres 上都过（服务器集成测试 157 个走 Postgres）。真服务器 e2e M1–M5 共 51 个连跑三遍全过，其中 M5 新加 9 个：组和只给组的页面、agent 进出组、打开着的人被收回 14–34 ms 断开、SSO、审计、CSP、模型配置。mock e2e 41 个，SDK 四种语言 conformance 全过。1 万个节点时列页面比 M4 慢 6.4%、打开文档首字节没差别（预算 10%）。正式版二进制比 M4 多 1.28 MiB（34,837,792 → 36,178,224 字节，预算 1.5 MiB）。**验收后的安全复查（三轮）和单进程锁**：独立复查三轮，共修了 19 个问题（文件归属和粘贴/写入时复制、导出 Word 查读权限、跨访问根的移动要完全控制、删除只动能编辑的部分并带走行下面的页面、改树和改访问设置按工作区串行、报错不带出看不到的编号、带 page_id 上传要能编辑、文件归属回填只认上传者建过或编辑过的节点、清回收站时文件存储的内容放开锁再删、限流分桶、OIDC 按邮箱关联要显式信任等），每个都有反向测试（`crates/oad-server/tests/sec_regress.rs`）；一个数据库只给一个服务器进程用（启动时拿锁，拿不到等 30 秒后报错）。最终：Rust 全量 422 个在 SQLite、Postgres 上都过，clippy、fmt 干净，真服务器作品 e2e 53 个过。体积：正式版 36,707,728 字节，比 M4（同一工具链 34,837,792）多 1.78 MiB，超预算 0.28 MiB；安全复查之前是 +1.28 MiB，多出的约 0.5 MiB 是三轮安全修复和单进程锁，按必要的代码接受 |
| M6 改名与发布 | 完成（2026-12-07） | `docs/m6-contract.md`：对外统一叫 Open Agent Artifacts（二进制、`OAA_*` 环境变量且旧的继续认、镜像、npm、PyPI、crates.io、Go、Homebrew），文档和宣传视频按新定位重写，发 0.5.0；三路：改名、文档、视频。验收：Rust（SQLite、PG）、JS、四种语言 SDK 和统一测试、mock e2e、真服务器 e2e 各 3 遍都过（phase3 贴 X 链接那条在本机要加 `OAA_FETCH_ALLOW_CIDRS=198.18.0.0/15`：本机代理的 fake-ip 让 X 的 syndication 地址落在被拦的网段，加上后通过）；从 0.3.0 升级（SQLite、PG × 新旧环境变量名）各 3 遍都过，验收时修了升级回填文件归属漏掉正文引用的问题；拍截图时发现的 8 个界面问题和侧栏菜单出窗口都修了。正式版 36,724,400 字节（比 M5 多 16 KB） |
