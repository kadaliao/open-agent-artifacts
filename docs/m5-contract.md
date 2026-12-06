# M5 约定：团队与产品

在 M1–M4 上加。目标：一个团队能放心地把工作区交给几十个人和几个 agent 一起用。具体是四件事：
- 每个节点能设谁能看、谁能改，agent 也算一个主体；
- 用公司账号登录；
- 管理员知道谁做了什么；
- 作品能嵌进别的产品，四种语言的 SDK 都能操作作品。

2026-12-07 定稿。开工后要改约定，先改这里；实现时的调整记在 §9。

## 0. 分工和顺序

四路并行，各自只动自己的文件（每一路的范围见各节），互不等待：

| 路 | 内容 | 主要文件 |
|---|---|---|
| A 服务器·权限 | §1 访问控制、§2 用户组 | `oad-core`（新 `access.rs`、`groups.rs`，改 `lib.rs` 的检查入口和各处调用）、`oad-server`、`oad-mcp`、迁移 011 |
| B 服务器·登录审计设置 | §3 OIDC、§4 审计日志、§5 管理员设置 | `oad-core`（新 `oidc.rs`、`audit.rs`、`wsettings.rs`）、`oad-server`、迁移 012 |
| C 网页 | §1.6、§2–§5 的界面 | `apps/web` |
| D 嵌入和 SDK | §6 `<oaa-artifact>`、§7 SDK | `packages/elements`、`packages/artifact-runtime`（只加 `resize`）、`packages/client`、`sdks/` |

- A 和 B 都会重新生成 `docs/openapi.json` 和 SDK 里生成的代码。合并时有冲突，就用 `sdks/regen.sh` 重新生成，不手动合。
- 合并的人负责：
  - 把 A 里的 `access.changed`、`group.*` 接到 B 的审计上；
  - 把 A、B 的新接口登记进 `sdks/operations.json`；
  - 跑 §8 的整体验收。
- C 先对着本约定里的接口形状写，用 `e2e-mock` 测。A、B 合并后再跑真服务器的验收。

## 1. 访问控制（A）

### 1.1 概念

- **节点**指页面、数据库、作品，也就是 `pages` 表里 `kind` 不是 `row` 的行。行跟着自己的数据库，不能单独设。
- **节点角色**从低到高是 `none`、`viewer`、`editor`、`full`：
  - `viewer`：能看、能评论、能用作品；
  - `editor`：能改内容、建子节点、移动、放回收站；
  - `full`：除了 editor 能做的，还能改访问设置、建和撤公开链接。
- **一般访问**（`general`）决定工作区成员凭工作区角色能拿到什么：
  - `workspace`（默认）：成员按工作区角色。查看者是 viewer；编辑者、管理员、所有者是 full。agent 按 scope 算：read 是 viewer，write 是 editor，admin 是 full。
  - `view`：成员最多是 viewer。
  - `none`：成员什么都拿不到，只有授权单子上的人和组能进。
- **授权单子**（`grants`）：`[{ type: 'user' | 'agent' | 'group', id, role }]`，只能给本工作区的成员和组。授权可以高过工作区角色：比如查看者在某一页被授了 editor，就能改这一页。**例外**：scope 是 read 的 agent 不管被授什么，都只有 viewer。
- **继承**：节点要么继承上级（默认），要么有自己的设置。有自己的设置时，这份设置完整取代上级的，不和上级的合起来算。要算一个节点的权限，从它往上找，第一个有自己设置的节点叫“访问根”，用访问根的设置；一直找到顶都没有，就是 `general: workspace`、单子是空的。
- **有效角色**取这几项里最大的：一般访问给的、单子上给本人的、单子上给本人所在组的。然后再按 agent 的 scope 封顶。
- **管理员**：工作区的所有者和管理员对每个节点都是 full，包括 `none` 的节点。这样被锁住的节点总有人能救回来。管理员只靠这条规则打开一个节点时，记一条审计 `admin.private_access`（§4），同一个人同一个节点一天最多记一条。
- **不让人把自己锁在外面**：设置要由 full 的人改。改完后操作的人自己必须还是 full，否则拒绝，返回 `400 would_lock_out`。管理员不受这条限制。节点从继承改成自己设置时，单子自动加上操作人的 full。
- **公开链接**（现有的 `shares`）照旧。建链接需要 full，被分享的人只读。

### 1.2 没权限时

- 涉及节点 id 的接口（`/pages/{id}/…`、`/databases/{id}/…`、`/artifacts/{id}/…`、行、评论串、版本、导出、同步 WebSocket、room、票据、MCP 工具）一律返回 **404 not_found**，和节点不存在一样，不暴露节点是否存在。
- 能看但不能写，照旧返回 403。
- 工作区级的接口（列页面、搜索、事件流、通知、回收站、最近、反向链接、数据库的关系列）**过滤掉**看不到的节点，不报错：
  - 关系列指到看不到的行时，只给 `{ id, hidden: true }`；
  - 链接卡片指到看不到的页面时，显示“无权查看”；
  - 反向链接的来源页看不到时，不列出来。
- 文件（`/files/{id}`）：只有能看到某个引用它的节点的人（`file_refs`）、上传者、管理员能读；还没被任何节点引用的文件，只有上传者和管理员能读。已经签发的带签名地址照旧到期才失效，文档里写明。
- 作品内容的票据（`/c/{ticket}`）在签发时检查权限，权限收回后已签发的票据最多再用到它过期（`OAD_CONTENT_TICKET_TTL`）。
- 已经连着的同步 WebSocket、room、SSE：权限收回后 **2 秒内断开或停止推送**（看 §1.5 的代次）。

### 1.3 存储（迁移 011，SQLite 和 Postgres 各一份）

```sql
CREATE TABLE node_access (            -- 有自己设置的节点才有一行
    page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
    general TEXT NOT NULL,            -- workspace | view | none
    updated_by TEXT, updated_at INTEGER NOT NULL
);
CREATE TABLE node_grants (
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    principal_type TEXT NOT NULL,     -- user | group（agent 也存成 user，按 users.kind 区分）
    principal_id TEXT NOT NULL,
    role TEXT NOT NULL,               -- viewer | editor | full
    PRIMARY KEY (page_id, principal_type, principal_id)
);
CREATE INDEX node_grants_principal ON node_grants(principal_type, principal_id);
CREATE TABLE groups (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '',
    external TEXT,                    -- OIDC 的组名（§3），同步成员用；NULL = 只在这里管
    created_by TEXT, created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX groups_name ON groups(workspace_id, name);
CREATE TABLE group_members (
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (group_id, user_id)
);
CREATE INDEX group_members_user ON group_members(user_id);
```

成员被移出工作区时，同时删掉他的 `group_members` 行和直接给他的 `node_grants` 行。

### 1.4 在哪里检查（全部都要）

- 统一入口是 `Core::page_for` / `doc_for`，再加一个 `Core::node_role(id, who) -> NodeRole`。现在直接调 `require(workspace)`、实际操作某个节点的地方，都要改走节点检查。实现时先 `grep` 出 `.require(` 的全部 28 处，逐个判断，并在 §9 记下结论。
- 建子节点、移动：目标上级要 editor；移动还要求原来的上级也是 editor。顶层的建和移动看工作区角色。
- `list_pages`、搜索、最近、回收站：只返回能看到的。上级看不到、自己能看到的节点，`parent_id` 照旧，另给 `orphan: true`，网页把它们放到“共享给我”下面。
- 事件：`Audience` 加一种 `Node(page_id)`，`page.*`、`comment.*`、`db.changed`、`artifact.*`、建议之类的事件都用它，推给每个订阅者前判断能不能看到。agent 的 webhook 和通知同样过滤。
- 提到（@）一个看不到这个节点的人或 agent：照常记下，但**不发通知**。网页在提到的时候提示“X 看不到这一页”（§1.6）。
- 作品的 `databases` 能力、MCP 的 `db_*`：库要能看到才能用。从类型建作品、声明能力时，列出的库都要能看到，看不到就返回 404。
- 导出（工作区导出、zip、md/docx）：只包含能看到的节点。

### 1.5 实现要求

- `AccessIndex`：每个工作区在内存里放一份，内容有上级关系、`node_access`、`node_grants`、组成员。树、设置、组、成员一变就把代次（generation）加一，下次用到时重建；一次检查是 O(深度)。
- 检查结果按（用户, 访问根, 代次）缓存。
- 已经连着的长连接（同步、room、SSE、webhook 队列）每次推送前比一下代次，代次变了就重新判断。
- 性能：1 万个节点、深度 8，单次检查中位数 ≤ 5 µs；有过滤的 `list_pages` ≤ 30 ms；有 200 个节点各自带设置时同样达标。写进基准测试（`cargo test --release -- --ignored`）。

### 1.6 接口

HTTP（新加的都进 OpenAPI）：

- `GET /pages/{id}/access`（viewer 能读）返回：
  ```json
  { "inherit": true, "root": "<访问根 id 或 null>", "general": "workspace",
    "grants": [{ "type": "user", "id": "…", "name": "…", "kind": "user|agent", "role": "editor" },
               { "type": "group", "id": "…", "name": "设计组", "members": 5, "role": "viewer" }],
    "my_role": "full", "can_manage": true }
  ```
- `PUT /pages/{id}/access`（full），请求体是 `{ "inherit": true }` 或 `{ "inherit": false, "general": "none", "grants": [{ "type", "id", "role" }] }`。
- `Page` 多三个字段：`access`（`workspace | view | none`，取访问根的 general）、`my_role`、`orphan`。只加不改。
- MCP：
  - `get_access(page_id)`；
  - `set_access(page_id, inherit?, general?, grants?)`，需要 full；
  - `list_groups`。
  - 已有工具碰到看不到的节点，一律报“不存在”。
  - `crates/oad-mcp/src/guide` 里补一段，讲 agent 怎么看待权限：别把私密内容复制到别人能看的地方。
- SDK 名字由合并的人登记：`pages.access.get`、`pages.access.set`、`groups.*`。

## 2. 用户组（A 做服务器，C 做界面）

- `GET /workspaces/{ws}/groups`：成员都能列，返回组名、说明、成员数；分享对话框要用。
- `POST /workspaces/{ws}/groups`、`PATCH /groups/{id}`、`DELETE /groups/{id}`、`PUT /groups/{id}/members/{user_id}`、`DELETE /groups/{id}/members/{user_id}`：管理员。
- 组里可以有人，也可以有 agent。
- 删组时，授权单子里的这个组一起删。
- `GET /groups/{id}` 返回成员列表。

## 3. OIDC 登录（B）

- 和本地密码登录并存（`OAD_AUTH=local`，默认就是）。配置：

  | 变量 | 说明 |
  |---|---|
  | `OAD_OIDC_ISSUER` | 发行方地址；用 `/.well-known/openid-configuration` 发现端点 |
  | `OAD_OIDC_CLIENT_ID` / `OAD_OIDC_CLIENT_SECRET` | 密钥可以不配（公开客户端，靠 PKCE） |
  | `OAD_OIDC_SCOPES` | 默认 `openid email profile` |
  | `OAD_OIDC_LABEL` | 登录页按钮上的字，默认 `SSO` |
  | `OAD_OIDC_ALLOWED_DOMAINS` | 逗号分隔，邮箱域名要在里面；空 = 不限 |
  | `OAD_OIDC_DEFAULT_ROLE` | 第一次登录、自动加入默认工作区时给的角色，默认 `editor`；设成 `none` = 不自动加入，等邀请 |
  | `OAD_OIDC_GROUPS_CLAIM` | 可选，claim 名（如 `groups`）；登录时按 `groups.external` 同步组成员（只增删 `external` 非空的组） |
  | `OAD_OIDC_ONLY` | `1` = 登录页只显示 SSO；密码登录仍可用 `/login?password=1` 进（保底） |

- 流程：
  - `GET /api/v1/auth/oidc/start?next=` 跳到提供方，带 `state`、`nonce`、PKCE `S256`。这几个值放在一个签名的短期 cookie 里，10 分钟有效。
  - `GET /api/v1/auth/oidc/callback` 换 code，验 `id_token`：签名（JWKS，复用 `jwt.rs` 的取钥和缓存）、`iss`、`aud`、`exp`、`nonce`。
  - 验过之后建会话，和密码登录一样设 cookie，跳到 `next`。`next` 只认本站的相对路径。
- 账号对应：
  - 先按 `users.external_id = "oidc:" + iss + "#" + sub` 找。
  - 找不到，再按邮箱找已有用户，要求 `email_verified` 是 true、域名在允许范围里。找到就把 external_id 写上。
  - 还找不到，按注册规则新建用户。
  - 提供方给的名字只在新建时用。
- 失败（state 不对、过期、域名不允许、提供方报错）时跳回登录页，带一个错误码，界面显示对应的话。不显示提供方的原始报错。
- `auth_config` 多一个 `oidc: { label, only } | null`。
- 测试：Rust 集成测试里起一个模拟的提供方（axum，固定的 RSA 测试密钥），覆盖成功、nonce 不对、过期、签名错、邮箱未验证、域名不允许、组同步。网页真服务器 e2e 用同一个模拟提供方（node 写，用 `node:crypto` 签 RS256）。

## 4. 审计日志（B）

- 迁移 012：

  ```sql
  CREATE TABLE audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,   -- Postgres: BIGSERIAL
      workspace_id TEXT, at INTEGER NOT NULL,
      actor_id TEXT, actor_name TEXT NOT NULL DEFAULT '', actor_kind TEXT NOT NULL DEFAULT 'user',
      action TEXT NOT NULL, target_type TEXT, target_id TEXT, target_name TEXT,
      detail TEXT NOT NULL DEFAULT '{}', ip TEXT, user_agent TEXT
  );
  CREATE INDEX audit_ws_at ON audit_log(workspace_id, at);
  CREATE INDEX audit_ws_action ON audit_log(workspace_id, action, at);
  ```
- 记的动作：
  - 登录：`auth.login`、`auth.login_failed`（只记邮箱的哈希前 8 位，不记密码，也不记完整邮箱）、`auth.password_changed`；
  - 成员和邀请：`member.joined`、`member.role_changed`、`member.removed`、`invite.created`、`invite.revoked`；
  - agent：`agent.created`、`agent.updated`、`agent.token_rotated`、`agent.revoked`；
  - 组和权限：`group.*`、`access.changed`（变更前后的 general 和单子，合并后接）；
  - 分享：`share.created`、`share.revoked`；
  - 页面：`page.trashed`、`page.restored`、`page.purged`；
  - 类型：`type.installed`、`type.uninstalled`；
  - 设置和导出：`settings.changed`（只记改了哪些字段，不记值）、`workspace.updated`、`workspace.exported`；
  - 管理员：`admin.private_access`。
- 普通的内容编辑不记，版本历史已经有了。
- 写审计不能让原来的操作失败：写不进去只记一条错误日志。
- 接口（管理员）：
  - `GET /workspaces/{ws}/audit?before=&limit=&action=&actor=&target=`，按时间倒序翻页；
  - `GET /workspaces/{ws}/audit.csv`，参数一样，流式输出。
- 保留：`OAD_AUDIT_DAYS`，默认 365，每天清一次。

## 5. 管理员设置（B 做服务器，C 做界面）

按工作区设，所有者和管理员能改。值存在 `settings` 表里，键是 `ws:{id}:{name}`。

- `GET /workspaces/{ws}/settings`、`PATCH /workspaces/{ws}/settings`：
  ```json
  { "content_csp_sources": ["https://cdn.jsdelivr.net"], "content_csp_default": ["…服务器的 OAD_CONTENT_CSP_SOURCES…"],
    "sample": { "enabled": true, "base_url": "…", "model": "…", "api_key_set": true, "rate": "30/min" },
    "types_install": "admins" }
  ```
- `content_csp_sources`：
  - `null` 表示用服务器的默认（`OAD_CONTENT_CSP_SOURCES`），设了就整个换掉默认。
  - 每一项只能是 `https://host[:port]`、`https://*.host`，或者 `http://localhost[:port]` / `http://127.0.0.1[:port]`。`*`、`data:`、`'unsafe-…'` 之类的都拒绝。
  - 内容服务按作品所在工作区取这份设置，有缓存，改了马上生效。
- `sample`：
  - 没设时用服务器环境变量（`OAD_LLM_*`）。
  - `api_key` 只能写不能读：读的时候只给 `api_key_set`。文档写明数据库备份里有这个 key。
  - 设成空字符串表示清掉，回到环境变量。
- `types_install`：`admins`（默认）或 `editors`，决定谁能装、卸类型。
- 每次改都记 `settings.changed`。

## 6. 嵌入：`<oaa-artifact>`（D）

- `packages/elements` 加一个元素 `<oaa-artifact>`。现有的 `oad-*` 不改名，M6 再看要不要加别名。属性：
  - `artifact`（id）、`server`、`token`（或 `getToken` 属性回调，和现有元素一样会自动续）；
  - `version`（不给就是最新）；
  - `follow="live"`：出了新版本自动换上；
  - `theme`（`light` / `dark` / `auto`）、`lang`（`zh` / `en`）；
  - `height`（`auto` 或像素，默认 `auto`）。
- 做法：
  - 用 client 要票据（`artifact_ticket`），再用 `@open-agent-docs/artifact-runtime` 的宿主桥（`host`）连 iframe。
  - 能力用 token 的身份调接口，和网页里的行为一致。
  - 没声明的能力拿不到。
  - `downloads` 在宿主页面里触发下载。
- 运行时只加一件事：`resize`。页面在宿主要求 `autoHeight` 时，用 ResizeObserver 报文档高度，节流 100ms。宿主据此改 iframe 高度，网页的作品页不用这个。运行时大版本仍是 `"1"`。
- 事件：`oaa-ready`（`{ artifact, version }`）、`oaa-version`、`oaa-error`（`{ code, message }`）、`oaa-download`。
- 体积：元素入口 gzip 后最多增加 8 KB，宿主桥按需加载。
- `examples/embed-elements` 加一个作品示例，浏览器冒烟测试要覆盖：显示、共享状态投票、自动高度、token 过期后续上、没权限时报 `oaa-error`。
- 网页的 iframe 嵌入（`?embed=1`）打开作品也要能用，测一下，不行就修。

## 7. SDK（D）

- 把 `sdks/operations.json` 的 `skip` 里这些移进 `operations`，起好名字（`artifacts.*`、`artifacts.versions.*`、`artifacts.files.*`、`artifacts.state.*`、`artifacts.rows.*`、`types.*`、`pages.suggestions.*`、`pages.export`、`pages.import`）：
  - 作品：list、create、import、get、publish、edit、版本、文件、archive、capabilities、ticket、state、assets、rows；
  - 类型：list、get、file、install、uninstall；
  - 建议：list、accept、reject、resolve；
  - 导出、导入。
- 只留在 skip 里的：`handler`、`artifact_room`（WebSocket）、`sample_artifact`（给页面运行时用）。
- 四种语言（JS client、Python、Go、Rust）都生成好，再各加一个辅助函数 `publish_dir(path, …)`：读一个目录、发布成作品（新建或带 base_version 发新版本），给 CI 用。
- `sdks/conformance` 加场景：
  - 发布作品再按 `old_text` 改；
  - 共享状态带 rev 写，冲突时拿到 current；
  - 从类型建作品；
  - `publish_dir`。
- 四种语言都要跑通。
- `docs/sdk-contract.md` 的命名表跟着改。

## 8. 验收（合并后整体做）

1. **权限的自动化矩阵测试**（Rust）：
   - 读 `docs/openapi.json`，把所有路径里带 `{id}`、`{page}`、`{db}`、`{artifact}`、`{thread}` 的接口都枚举出来。一个工作区成员访问一个 `general: none`、没授权给他的节点，每个接口都必须是 404，SSE、webhook、搜索、列表里也都看不到。
   - MCP 工具同样枚举一遍。
   - 新加接口忘了检查时，这个测试失败。
2. 真服务器 e2e：
   - 管理员建组。A 把一页设成“仅指定的人”，只授给设计组。组外的人在侧栏、搜索、链接卡片里都看不到它，直接打开地址看到“不存在”。组内的人能改。
   - 把一个 agent 加进组：它的 MCP 能读这一页，移出组后读不到。
   - 正打开这一页的人被收回权限后 2 秒内被断开，界面提示“你已没有权限”。
3. OIDC：模拟提供方登录、首次自动加入、组同步、`OAD_OIDC_ONLY`（e2e）。
4. 审计：上面这些操作都在审计页里能查到，能按动作筛选、导出 CSV。
5. 管理员设置：改内容 CSP 白名单后，作品能从新加的来源加载脚本；改模型配置后 `sample` 用新的；key 读不出来。
6. 嵌入：示例页里 `<oaa-artifact>` 显示一个投票作品，两人投票同步，高度自适应。
7. SDK：四种语言的 conformance 全过，`sdks/regen.sh --check` 通过。
8. SQLite 和 Postgres 都通过。二进制比 M4 结束时最多多 1.5 MiB（同一工具链、同一份网页产物）。
9. 性能：§1.5 的基准达标；有权限检查后，`list_pages` 和打开文档的首字节时间比 M4 慢不超过 10%。

## 9. 实现时的调整

（开发中填）

### B-auth-audit-settings

服务器的 OIDC 登录、审计日志、按工作区的管理员设置。代码：oad-core 的 `oidc.rs`、`audit.rs`、`wsettings.rs`，oad-server 的同名三个文件，迁移 012；测试 `crates/oad-server/tests/{oidc,audit,wsettings}.rs`，e2e `apps/web/e2e-artifacts/{oidc-mock.mjs,m5-oidc.spec.ts}`。

**OIDC**

- 回调地址是 `{OAD_PUBLIC_URL，没配就用请求的源}/api/v1/auth/oidc/callback`，要在提供方登记；`OAD_COOKIE_SECURE` 时是 https。只能和 `OAD_AUTH=local` 一起用，别的模式下配了启动就报错。`OAD_OIDC_ISSUER` 和 `OAD_OIDC_CLIENT_ID` 要一起设；`OAD_OIDC_DEFAULT_ROLE` 不接受 owner。
- 失败跳 `/login?error=<码>&next=<next>`（next 是 `/` 时不带）。码和网页那一路对齐过：`invalid_state`（流程 cookie 没有或签名不对）、`state_mismatch`、`expired`（过期时也带 next）、`access_denied`（提供方回 `error=access_denied`）、`provider_error`（别的提供方错误、换 token 失败、发现文档取不到）、`invalid_token`、`nonce_mismatch`、`domain_not_allowed`、`email_not_verified`、`signup_closed`、`oidc_not_configured`（`/auth/oidc/start` 没配时也跳登录页，不回 404）。C 的列表里没有、新加的两个：`account_conflict`（已验证邮箱对上的账号已经连着另一个外部身份）、`server_error`（服务器自己出错），网页要补这两条的文案。没用到 `state_expired`、`not_invited`、`account_disabled`。
- 流程 cookie `oad_oidc`：`Path=/api/v1/auth/oidc; HttpOnly; SameSite=Lax`，Secure 跟 `OAD_COOKIE_SECURE`；值是 `base64url(JSON).HMAC`，HMAC 用已有的 `url_signing_key`（`core.signer`）。里面的 exp 是 10 分钟，cookie 的 Max-Age 是 1 小时，为了分清“过期”和“没有”；回调以后不论成败都删掉。
- 账号对应：外部编号 `oidc:{issuer}#{sub}` → 已验证的邮箱（`email_verified` 是 true 或 `"true"`）对上本地的人就连上（那个账号已经有外部编号 → `account_conflict`）→ 新建。
  - 没验证的邮箱不拿来对账号，也不存进新账号（防止先占住别人的邮箱）。
  - 新建按 `OAD_SIGNUP`：off → `signup_closed`；invite 和 open 都让建（SSO 的人算公司的人，不要邀请）。
  - 名字：name → preferred_username → 已验证邮箱 @ 前面 → sub。
  - 只有新建时自动加入默认工作区：里面还没有别的人类成员就当 owner，否则按 `OAD_OIDC_DEFAULT_ROLE`（默认 editor，none 不加）。
  - 配了 OIDC 时 `auth_config.needs_admin` 是 false（第一个用 SSO 登录的人当 owner）。
- 允许的域名：配了 `OAD_OIDC_ALLOWED_DOMAINS` 就要有邮箱、已验证、域名完全一样（不含子域名）；没邮箱 → `domain_not_allowed`，没验证 → `email_not_verified`。已知问题：Azure AD 不给 `email_verified`，配了域名限制就登不进。
- id_token：只认非对称算法（RS256/384/512、ES256/384、EdDSA），HS* 和 none 拒绝；iss 要等于发现文档里的 issuer（它又要等于 `OAD_OIDC_ISSUER`，末尾的 `/` 不算）；aud 要有 client_id，aud 有好几个时 azp 要是 client_id；必须有 exp，误差 60 秒；nonce 按常数时间比较。
- 发现文档缓存 1 小时，到期了取不到就接着用旧的。JWKS 和 jwt.rs 共用抽出来的 `Jwks`（同样的缓存时间、kid 找不到时强制再取一次的节流，JwtAuth 的行为没变）。请求提供方：连接 5 秒、总共 10 秒超时。
- 客户端认证：有密钥时默认 client_secret_basic（两段先按表单编码，RFC 6749 §2.3.1），提供方只支持 client_secret_post 时用 post；没密钥是公开客户端（client_id + PKCE）。
- 组同步（配了 `OAD_OIDC_GROUPS_CLAIM`）：每次登录都同步。claim 是字符串数组或一个字符串；没有这个 claim 当空的（从所有外部组移出）。只动这个人所在工作区里 `external` 非空的组，`external` 和 claim 里的值完全一样才算（分大小写）。每个变化记 `group.member_added` / `group.member_removed`，detail `{ user_id, user_name, via: "oidc" }`。
- **合并时要做**：
  - 迁移 012 末尾的 `CREATE TABLE IF NOT EXISTS groups / group_members`（和 §1.3 同一份）在 A 的 011 合进来后删掉。
  - `Core::oidc_sync_groups`（oad-core/src/oidc.rs，有注释）：组成员变了要让 A 的 AccessIndex 代次加一。
  - 存储 trait 的 `sync_external_groups` 是 B 加的，A 的组存储合进来后可以改用 A 的方法。

**审计**

- 写：`core.audit(Entry)` 不是 async，进一个无界通道，后台任务一批最多 200 条、一个事务写入；写不进去只 `tracing::error!`，原来的操作照常。`core.audit_flush().await` 等队列写完（列表、导出、关机前都会调）。
- 构造：`Entry::new(ws, action).by(&principal)`（或 `.by_user(&user)`）`.target(type, id, Some(name))` 或 `.page(&page)`（type 取 page.kind）`.detail(json!(…))`。没有 by 的 actor_kind 是 system。
- IP、UA：每个请求过 `audit::request_meta` 中间件，放进 task-local。IP 是 TCP 对端（`ConnectInfo`），仓库里本来没有处理 X-Forwarded-For 的逻辑，在反向代理后面记到的是代理的地址（已知问题）。MCP 工具由 rmcp 另起任务执行，可能记不到 IP、UA。
- **给合并的人（A 的部分）**：
  - access.changed：`core.audit(Entry::new(&page.workspace_id, "access.changed").by(who).page(&page).detail(json!({ "before": { "general": …, "grants": … }, "after": { … } })))`（网页读 `detail.before` / `detail.after`）。
  - 组接口：`group.created` / `group.updated` / `group.deleted` / `group.member_added` / `group.member_removed`，`target("group", id, Some(name))`，成员变化的 detail 放 `user_id`、`user_name`。
  - admin.private_access：在“只靠管理员兜底才能进”的地方调 `core.audit_private_access(who, &page)`，里面自己去重：同一个人、同一个节点每天（UTC）一条（内存里记，重启清零）。
- 动作和 detail（§4 之外的取舍）：
  - `auth.login {method: password|oidc}`、`auth.password_changed {}`：记到这个人所在的每个工作区（还不在任何工作区的记到默认工作区）。
  - `auth.login_failed {method, reason, email_hash?}`：记到默认工作区；reason 是 `bad_credentials` 或 OIDC 的错误码；email_hash 是小写邮箱 SHA-256 的前 8 位十六进制。
  - `member.joined {via: signup|invite|admin|oidc, role, invite?}`；header / JWT 模式下自动加入的不记。`member.role_changed {from, to, via?}`（已是成员的人接受更高角色的邀请也记，via = invite；角色没变不记）。`member.removed {role, self}`。
  - `invite.created {role, expires_at}`、`invite.revoked {role}`：target_id 是令牌哈希的前 12 位，不记令牌本身。
  - `agent.created {scope, webhook}`、`agent.updated {fields, scope}`、`agent.token_rotated {kind: token|webhook_secret}`（换 webhook 密钥也记成这个）、`agent.revoked`。
  - `share.created`、**`share.updated`**（新加的：改了 include_children、indexable 时记，没变不记）、`share.revoked`；detail 放 share_id 和两个开关，不记分享令牌。
  - `page.trashed`、`page.restored {count}`、`page.purged`（到期自动清的 actor 是 system，detail `{auto: true, days}`）；数据库的行不记。
  - `type.installed {version}`、`type.uninstalled {versions}`。
  - `settings.changed {fields}`：字段名是 `content_csp_sources`、`types_install`、`sample.enabled` / `sample.base_url` / `sample.model` / `sample.api_key` / `sample.rate`，没变不记。`workspace.updated {fields}`。
  - `workspace.exported`：页面导出 `{format}`、数据库 CSV `{format: "csv", rows}`、作品打包 `{format: "zip", version}`，target 是那一页（现在没有整个工作区导出的接口）。
- 接口（和网页对齐过）：
  - `GET /workspaces/{ws}/audit?before=&cursor=&limit=&action=&actor=&target=` → `{ "items": [...], "next_cursor": "…" | null }`。before 和 cursor 一样（cursor 是别的列表接口的叫法）；limit 默认 50、最多 500；action 完全匹配，以 `*` 结尾时按前缀（如 `auth.*`，多出来的）；actor 是 actor_id，target 是 target_id。按 id 倒序（id 和写入顺序一致）。游标不对 400。
  - 每条：`{ id, at（毫秒）, actor_id, actor_name, actor_kind, action, target_type, target_id, target_name, detail（对象）, ip, user_agent }`。
  - `GET /workspaces/{ws}/audit.csv`：参数一样，limit 是导出的总条数上限（不给 = 全部）。UTF-8 带 BOM，列同上（at 是 RFC 3339 的 UTC 时间），每批 1000 条流式输出；`=`、`+`、`-`、`@` 开头的格子前面加 `'`。`Content-Disposition: attachment; filename="audit.csv"`，`Cache-Control: no-store`。
  - 人类的 owner、admin 能看；编辑、只读、agent 403。
  - 多加了两个索引：`audit_ws_id(workspace_id, id)`（翻页）、`audit_at(at)`（清理）。
- 保留：`OAD_AUDIT_DAYS`（默认 365，0 = 一直留着），启动 1 分钟后清一次，之后每天一次。

**管理员设置**

- 存在 settings 表的 `ws:{id}:content_csp_sources`、`ws:{id}:sample`、`ws:{id}:types_install`（JSON），默认值不存。
- GET、PATCH 都只给人类的 owner、admin（编辑、只读、agent 403）。PATCH 只改给了的项，回完整设置（和 GET 一样）；认不出的字段 400。
- 返回 `{ content_csp_sources: string[] | null, content_csp_default: string[], sample: { enabled, base_url, model, api_key_set, rate: "N/min", overridden: string[] }, types_install: "admins" | "editors" }`。sample 里是**合上环境变量以后实际生效的**配置；`overridden` 是多出来的字段，列出工作区自己设了哪几项。
- content_csp_sources 的细节：主机名转小写、去掉末尾的 `/`、去重；`https://*.host` 的 host 至少两段（`*.com` 不行）；IPv6、非 ASCII、路径、用户名、端口 0 或大于 65535 都拒绝；最多 50 项；`[]` 是都不许，null 回到服务器默认。错误信息是给人看的话（有英文翻译）。
- CSP 生效：内容服务按作品找到工作区（作品 → 工作区记在内存里，作品不会换工作区）、取它的设置（缓存 15 秒，本进程改了马上清；几个进程连同一个库时，别的进程最多晚 15 秒）。HTML 的 ETag 带上白名单的指纹，Cache-Control 从 `private, max-age=300` 改成 `private, no-cache`（浏览器每次都问一下，304 很便宜），不然浏览器缓存里的旧 CSP 还能用 5 分钟。别的文件还是 5 分钟。**改了原来的一个测试**：tests/artifacts.rs 的 `publish_edit_and_serve` 里 cache-control 的断言。
- sample：
  - PATCH 的 `sample` 也是只改给了的项：null 或 `""` 清掉这一项（回到环境变量），`"sample": null` 全部清掉。
  - `enabled: false` 关掉：作品的 `features.sample` 是 false，调用回 503 `not_configured`。`enabled: true` 但凑不齐 base_url 和 model → 400。
  - rate：数字或 `"N/min"`，1 到 10000（网页只读，服务器也能写）。
  - api_key 只能写，明文存库（数据库备份里有它），读的时候只给 api_key_set。
  - **换了 base_url**（和服务器的不一样）时不发服务器的 `OAD_LLM_API_KEY`，只用工作区自己填的 key。这个地址按 webhook 的规矩只能是公网（`OAD_WEBHOOK_ALLOW_PRIVATE` 时可以内网）：保存时查一次，连的时候用 GuardedResolver 再查，不跟重定向。
  - 每个工作区一个 sampler，次数按它算；配置变了换新的（重新计数）。
- types_install：`editors` 时编辑者也能装、卸类型；agent 总是不行；改了马上生效。

**其他**

- 存储 trait 末尾（`// M5 审计和设置`）：`add_audit`、`audit`、`purge_audit`、`setting`、`put_setting`、`link_external_id`、`sync_external_groups`。
- 迁移 012 全部写成 IF NOT EXISTS：tests/artifacts.rs 的 `migration_backfills_state_creator` 把 user_version 退回 8 再升级，011、012 会重跑一遍，A 的 011 也要能重跑。sqlite.rs、pg.rs 里 012 前面留了一行注释，011 插在那里。SQLite 的语句缓存从 360 调到 400。**改了原来的一个测试**：oad-core/tests/storage_pg.rs 的 `migrate_users_pages` 断言迁移个数，10 改成 11，A 的 011 合进来以后要改成 12。
- 新接口（`oidc_start`、`oidc_callback`、`list_audit`、`audit_csv`、`get_ws_settings`、`patch_ws_settings`）先放在 `sdks/operations.json` 的 skip 里（“M5 合并时登记”）。
