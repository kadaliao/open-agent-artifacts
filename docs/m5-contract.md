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
  - 同步和 room 的 WebSocket 断开时用关闭码 **4404**（reason `not_found`），客户端不要重连。网页收到后显示“这一页不存在，或你已没有权限”。
  - 工作区里有节点的访问设置变了、组成员变了，或者有成员被移出，SSE 给这个工作区的每个订阅者发一条 `resync`（和落下事件时一样）。网页收到后重新拉页面列表，侧栏跟着变。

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

### D-embed-sdk

**运行时、宿主桥（`packages/artifact-runtime`）**

- `resize` 照 §6：`ConnectInfo.autoHeight`，页面发 `{ event: 'resize', data: { height } }`（ResizeObserver 看 `<html>`，节流 100 ms，高度没变不发），运行时大版本仍是 `"1"`。宿主桥多了两个选项：`onResize(height)`（高度上限 1e6 px）、`onDownload({ blob, filename, mime })`（返回 `false` 表示宿主自己处理了，不再在宿主页面里下载）。网页的作品页不用这两个。
- room 的关闭码：服务器用 4400–4499 关掉 room 时不再重连（和 y-websocket 一样；1006、4000、4500 之类照旧退避重连），给页面一条 room `error`（4404 → `not_found`、4403 → `forbidden`、4401 → `unauthorized`、4400 → `bad_request`，别的用 reason），再调适配器的新选项 `HttpAdapterOptions.onRoomClosed({ code, closeCode, reason })`。`roomClosedFor(closeCode, reason)` 也导出了。网页 `frame.tsx` 里临时包的 WebSocket 可以换成 `onRoomClosed`。**只用假 WebSocket 测过**（`test/http-m2.test.ts`），没对真服务器的 4404 测（共享调试版里不确定有没有 A 的改动）。
- 宿主共用的代码放在 `src/host/embed.ts`，从 `@open-agent-docs/artifact-runtime/host` 导出：`ARTIFACT_SANDBOX`、`ARTIFACT_ALLOW`（iframe 的 sandbox、allow）、`hostInfoFromArtifact(artifact, { version, viewer, theme, lang })`（`GET /artifacts/{id}` 的结果 → 宿主桥的 `info`）、`pushWorkspaceEvent(host, artifactId, name, data)`（工作区 SSE 里这个作品的 state / db / 评论 / resync 推给宿主桥）。`<oaa-artifact>` 用它们；网页的 `frame.tsx` 没改成用它们（不是嵌入模式的改动），以后可以换。

**`<oaa-artifact>`（`packages/elements`）**

- 照 §6 做了。和约定不一样、多出来的：
  - 事件的 detail：`oaa-ready { artifact, version, title }`、`oaa-version { artifact, version, by, followed }`（没跟着换也发）、`oaa-error { code, message, status?, error }`、`oaa-download { artifact, filename, mime, size, blob }`（可以 `preventDefault` 自己处理）。
  - `follow="live"`：页面自己 `content.save` 出来的版本不换 iframe（页面里已经是新的）。
  - 权限收回：SSE 的 `resync` 以后重新拉作品，404 就拆掉 iframe、报 `oaa-error`；room 被 4404 关掉也一样（`code: not_found`），两者前后脚到时只报一次。
  - `lang` 不给时用编辑器的 `getLocale()`，不看 `<html lang>`（编辑器的 i18n 模块加载时会改 `<html lang>`）。
  - `server` 也认 `base-url`（和别的元素一样）。
- 体积（gzip）：元素入口 14.1 → 16.2 KB（+2.1 KB，大头是 client 里新加的作品方法），`<oaa-artifact>` 按需加载的块 12.9 KB；`runtime.js` 3.7 KB。
- `base.ts` 公共的改动：`authFetch`、`errorBox` 改成 protected；加了三个可覆盖的钩子 `errorEvent`（默认 `oad-error`）、`errorCode`、`errorText`。现有元素的行为不变。
- `?embed=1` 打开作品（真服务器测过：显示、投票、token 在 `#token=`）：`frame.tsx` 加了嵌入模式下 iframe 加载完发 `oad:ready`，宿主桥的请求 401 时也向宿主要 token（`oad:auth-required`）。没修、不只是嵌入模式的问题：
  - 第一次打开作品（浏览器没缓存过页面种类）时先按文档预连了同步 WebSocket，服务器回 409、关闭原因 `not_a_document`，之后才按作品显示；
  - `oad:navigate` 一开始的 title 是空的；
  - `embed.ts` 的高度监听找的是 `.doc` / `.oad-db-page`，作品页不发 `oad:height`（§6 说网页的作品页不用 resize；要自适应高度用 `<oaa-artifact>`）。

**SDK（`sdks/**`、`packages/client`）**

- `operations.json` 照 §7 登记了 36 个接口（`handler`、`artifact_room`、`sample_artifact` 留在 skip）。命名表多了两样：
  - `next_cursor`：翻页时下一页游标的字段名。`ArtifactList`、`RowList` 用的是 `cursor`，不是 `next_cursor`；
  - `upload: "body"`：请求体就是文件（作品 import 的 zip / HTML、assets、`pages.import`）。
  - 顶层 `any_json.fields`：`StateEntry.value`、`PutStateBody.value` 文档里是 `object`，其实是任意 JSON（数字、数组都行），生成器当任意 JSON。`Anchor.data`、`AgentNotification.anchor` 也是这种情况，没动（改了会变现有的生成类型）。
- **openapi.json 的问题（给服务器那两路）**：`IntoParams` 的结构体没写 `#[into_params(parameter_in = Query)]`，一批查询参数被标成了 `in: path`：`artifacts.list` 的 sort / type / q / cursor / limit，`artifacts.import` 的 title / parent_id / type，`artifact_archive`、`artifact_ticket`、`list_artifact_files`、`get_artifact_file` 的 version，`upload_artifact_asset` 的 name，`list_artifact_rows` 的 where / order / limit / cursor，`delete_artifact_row`、`delete_artifact_state` 的 if_rev，`list_artifact_state` 的 prefix，`get_type`、`get_type_file`、`uninstall_type` 的 version。三个生成器把“路径模板里没有的 path 参数”当可选的查询参数，服务器改对以后生成结果不变。
- 错误带上整个 `error` 对象：JS `ApiError.details`、Python `APIError.details`、Go `APIError.Details` + `Detail(key, &v)`、Rust `ApiError.details` + `detail::<T>(key)`（Rust 的是 `Box<Map>`：不然 `Error` 太大，clippy 报 `result_large_err`）。
- `publish_dir` 四种语言：JS `publishDir(client, dir, o)`（`@open-agent-docs/client` 的 Node 入口）、Python `oad.publish_dir` / `publish_dir_async`、Go `client.PublishDir`、Rust `client.publish_dir(dir, PublishDirOptions)`。按扩展名分文本 / base64（扩展名表四份一样），单个文件默认上限 100 MB（和 `OAD_MAX_UPLOAD_MB` 默认一样），发新版本默认 `mode: replace`；发完再 `GET /artifacts/{id}` 返回作品（`publish` 只回版本）。超限的错误：JS `FileTooLargeError`、Python `oad.FileTooLargeError`、Go `*oad.FileTooLargeError`、Rust `Error::FileTooLarge`（Rust 另加了 `Error::Io`）。
- 其它：`types.install` 只有 JS 能直接传 zip，Python / Go / Rust 走 `{ url }`（文档里请求体只声明了 JSON）；Python 的 `artifacts.import` 叫 `import_`，`artifacts.rows.insert` 的路径参数叫 `artifact_id`（和请求体的 `id` 撞名）；Go 生成器支持了字符串枚举的查询参数（`pages.export` 的 `format`）；Rust 的请求体类型可以是运行时的字符串（`Spec::raw` 收 `Cow`）。
