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

### A-access

**`.require(` 的 28 处**（M4 结束时）逐个看过的结论：

| # | 位置 | 做什么 | 结论 |
|---|---|---|---|
| 1 | `oad-core/agents.rs` `create_agent` | 建 agent | 工作区级，不变 |
| 2 | `oad-core/agents.rs` `list_agents` | 列 agent | 工作区级，不变 |
| 3 | `oad-core/artifacts.rs` `list_artifacts` | 列作品 | 工作区级，结果过滤掉看不到的（分批多取，凑够一页） |
| 4 | `oad-core/artifacts.rs` `create_artifact` | 建作品（含从类型建） | 改成 `check_place`：给了上级时上级要 editor，顶层看工作区角色 |
| 5 | `oad-core/artifacts.rs` `import_artifact` | 导入作品 | 同 4 |
| 6 | `oad-core/db.rs` `create_database` | 建库 | 同 4 |
| 7 | `oad-core/dbcsv.rs` `import_csv` | 导入 CSV 建库 | 同 4 |
| 8 | `oad-core/lib.rs` `page_for` | 所有节点接口的入口 | 改成 `node_for`：看不到和不存在一样 404，能看不能写 403 |
| 9 | `oad-core/lib.rs` `list_pages` | 列页面 | 工作区级，过滤；每个页面带 `access`、`my_role`，上级看不到时 `orphan: true` |
| 10 | `oad-core/lib.rs` `create_page` | 建页面 | 同 4 |
| 11 | `oad-core/members.rs` `require_manager` | 管成员、邀请 | 工作区级，不变 |
| 12 | `oad-core/search.rs` `search_index` | 搜索（HTTP 和 MCP） | 工作区级，结果按节点过滤（多取再滤，最多取 2000 条） |
| 13 | `oad-core/transfer.rs` `import_page` | 导入 Markdown / Word | 同 4 |
| 14 | `oad-core/trash.rs` `list_trash` | 回收站列表 | 工作区级，过滤；上级看不到时不给上级的标题 |
| 15 | `oad-core/trash.rs` `trashed` | 放回、彻底删 | 改成 `trashed_for`：回收站里的节点要 editor，看不到 404 |
| 16–21 | `oad-core/types.rs` 六处 | 列类型、类型详情、类型文件、安装、按网址安装、卸载 | 工作区级（类型不是节点），不变 |
| 22 | `oad-core/unfurl.rs`（文件） | 链接卡片：本站上传的文件 | 改成 `can_read_file`（见下面“文件”） |
| 23 | `oad-core/unfurl.rs`（库） | 链接卡片：本站的库嵌成视图 | 改成节点检查；看不到时当普通网址，和不存在一样 |
| 24 | `oad-mcp/lib.rs` `upload_file` | MCP 上传文件 | 工作区写权限，不变（上传时还不属于任何节点） |
| 25 | `oad-server/api.rs` `events` | SSE 事件流 | 工作区级；逐条按节点过滤，访问变化时发 `resync`，被移出工作区时结束 |
| 26 | `oad-server/files.rs` `upload` | 上传文件 | 同 24 |
| 27 | `oad-server/files.rs` `get_file` | 读文件 | `can_read_file` |
| 28 | `oad-server/files.rs` `sign_visible` | 批量签名 | `can_read_file`，读不了的不签 |

**实现方式**

- 入口：`Core::node_role(id, who)`、`node_for(id, who, need)`（`page_for` / `doc_for` 走它）、`trashed_for`、`check_place`（建、移动的目标上级）、`node_filter`（列表、搜索、SSE 按节点过滤）、`can_read_file`、`member_can_see`（通知、webhook）。代码在 `oad-core/src/access.rs`，组在 `oad-core/src/groups.rs`，接口在 `oad-server/src/access.rs`，MCP 工具在 `oad-mcp/src/access.rs`。
- `AccessIndex` 每个工作区一份：上级关系、`node_access`、`node_grants`、组成员、agent 的 scope。两个计数：
  - **generation**：树、设置、组、成员一变就加一，下次用到时重建索引（建好的新节点直接记进当前索引，不重建）。检查结果按（用户, 访问根）缓存在这一代的索引里。
  - **epoch**：可能改变“谁能看到什么”的变化才加（访问设置、组和组员、成员角色、移出成员、agent 的 scope 和撤销、跨访问根的移动、从回收站放回到别处）。同步、room、SSE 订阅它（`Core::access_watch`），变了就重新判断；不逐条消息查库。同一个访问根里的移动只加 generation。
- 行没有放进快照，用到时从库里取它的上级（库）记进索引。
- 索引只在本进程有效，和同步中心一样，一个库只给一个服务器进程用。

**和约定不一样、或者约定没写到的地方**

1. **工作区角色不进索引**：每次检查照旧从库里取一次工作区角色（M4 的 `require` 也是这一次查询），索引只算节点那部分。成员角色在 JWT 登录、邀请、header 登录自动加入等好几处直接写存储，放进索引容易漏加代次（漏了就是越权）。代价：`node_role` 整体比索引里的单次检查多一次查询，数字见下面“性能”。B 路做 OIDC 时，登录时改了角色或组成员要调 `Core::access_changed(ws)`，长连接才会马上重新判断（现在 JWT 登录改角色不会断开已经连着的同步，下次连接时按新角色）。
2. **在看不到的上级下建**（页面、库、作品、导入）、**移到看不到的上级下**：返回 400“父页面 X 不存在”，和上级不存在时一模一样（现有的行为是 400，不是 404）。移走时原来的上级只能看：403“没有原来上级的编辑权限，不能移走”。
3. **作品的 `databases` 能力**：列了看不到的库，和列了不存在的库一样返回 400 `invalid_capabilities`（约定 §1.4 写的 404；现有对不存在的库就是 400，为了“看不到 = 不存在”保持一致）。
4. **不是工作区成员**访问节点接口：以前 403“不是这个工作区的成员”，现在 404。工作区级接口对非成员照旧 403。
5. **评论**：节点的 viewer 就能评论（§1.1）。以前文档要写权限，查看者不能评论，现在能了；read 范围的 agent 只能看评论不能写。
6. **公开链接**：建、改、撤要 full。带子页面时，有自己访问设置的子孙（和它们下面的）不在分享里、不列出来——建分享的人不一定看得到它们，不能借分享公开出去（约定写“照旧”，这里收紧了）。
7. **文件**：`file_refs` 由搜索索引异步记，刚写进正文的文件在索引跟上之前（通常几百毫秒）只有上传者和管理员能读。成员正在用作头像的文件，同一个工作区的成员都能读。库里“文件”格子用的上传文件以前没记 `file_refs`，现在索引行时一起记，启动时补记一次（设置键 `access:row_file_refs`）。
8. **关系列**：关联到看不到的库的列，行数据（`GET rows`、`query`）里每项是 `{ id, hidden: true }`，`computed` 里给 null；沿它汇总的列、公式里用到它（按名字或 key 出现在公式里判断）的列也给 null；表格文字、CSV 导出、MCP 的 `db_query` 和行属性写“无权查看”。
9. **反向链接、最近**：代码里还没有这两个功能，没有要改的。
10. **通知**：看不到的通知不再给——收件箱里那条标成已读（未读数不算它），agent 自己的标成已处理；一页被滤空时接着往后取，游标不会卡住。webhook 投递前再判断一次，看不到就放弃（错误“已经看不到这个页面”，不再重试）。建议被接受 / 拒绝的通知同样只发给还看得到的 agent。
11. **`GET /pages/{id}`、`GET /workspaces/{ws}/pages`** 带 `access`、`my_role`（`orphan` 只在是的时候给）；别的返回 `Page` 的接口（建、改、放回）不带，字段是可选的。
12. **MCP `set_access`**：`general`、`grants` 不给时保持现在的（继承中时以继承来的设置为起点）；HTTP 照约定（`grants` 不给 = 空单子）。
13. **组的接口**（和 C 路网页对齐过）：`GET /workspaces/{ws}/groups` 回 `{ "groups": [{ id, name, about, external, members: 人数, … }] }`；`GET /groups/{id}` 的 `members` 是组员数组 `[{ id, name, kind: user|agent, email?, avatar? }]`；`POST` 收 `{ name, about?, external? }`（201），`PATCH` 收 `name`、`about`、`external`（`external: null` 清掉，不给不改）；重名 409，code `name_taken`（也加进了 `ErrorCode`）。加组员要是工作区成员（人或 agent）；重复加 200；移出不在组里的人 404；组名必填、最长 100 字，说明最长 2000 字，`external` 最长 200 字。不是成员或组不存在都是 404“组 X 不存在”。加减组员、删组后 SSE 发 `resync`。`external` 只存着，按它同步组员是 B 路的事。
14. **授权单子**：`type` 收 `user`、`agent`、`group`；agent 用 `user` 或 `agent` 都行（网页发 `user`），存成 user，`GET` 返回 `type: "user", kind: "agent"`。`PUT` 回完整的访问设置，和 `GET` 一样。新错误码 `would_lock_out`（400）加进了 OpenAPI 的 `ErrorCode`。管理员（所有者、管理员）不受锁死保护限制。节点第一次有自己的设置时，单子里没有调用者就把他以 full 加进去（管理员也加），之后整个换掉单子时不再自动加。
15. **operationId**：`get_page_access`、`set_page_access`、`list_groups`、`create_group`、`get_group`、`update_group`、`delete_group`、`add_group_member`、`remove_group_member`，都在 `sdks/operations.json` 的 skip 里（“M5 合并时登记”）。
16. **审计**：没写审计代码。`set_access` 里留了注释，B 路接 `access.changed`；`admin.private_access`（管理员只靠管理员规则打开节点）也要 B 路在 `node_for` 里接。

**已知不足**

- 关系列：按看不到的关联列筛选、排序、分组时仍按真实值算（能被拿来试探）；公开分享页里的库表格不做“无权查看”处理。
- 一个看得到的页面里链到看不到的页面时，公开分享页仍显示链接文字（M4 原样）。
- 搜索结果先多取再过滤，看不到的很多时一页可能不满（最多取 2000 条）。

**性能**（`cargo test --release -p oad-server --test access_bench -- --ignored --nocapture`，Mac mini，SQLite）

1 万个节点（每层 3 个子节点，8 层，最深一层补齐），查的是工作区的 editor bob：

| | 没有设置 | 200 个节点各自带设置 |
|---|---|---|
| 单次检查（索引里算，§1.5 要求中位数 ≤ 5 µs） | 中位数 209 ns，p99 292 ns | 中位数 334 ns，p99 542 ns |
| `node_role` 整个入口（含取工作区角色的一次查询） | 中位数 15.8 µs | 中位数 15.7 µs |
| 改了设置以后第一次检查（重建索引） | 3.5 ms | 5.0 ms |
| `storage.pages`（不过滤，直接读库） | 7.4 ms | 7.2 ms |
| 有过滤的 `list_pages`（§1.5 要求 ≤ 30 ms） | 11.9 ms | 13.3 ms |

- §1.5 的两条都达标。
- §8 第 9 条（`list_pages` 比 M4 慢不超过 10%）：在核心这一层，1 万个节点时过滤比直接读库多 4.5–6 ms（多 60%–80%），主要花在逐个节点算角色、给每个页面填 `access`、`my_role`。经 HTTP 时还有 1 万个页面的 JSON 序列化和传输，比例会小一些，但没有单独量。打开文档（`page_for` → `node_for`）多出来的是一次索引里的检查（中位数 0.2–0.3 µs），角色查询 M4 也有；索引过期后的第一次要重建（3.5–5 ms）。
- 这次基准里 200 个设置一半是 `none` 加上 bob 的授权、一半是 `view`，bob 每个都看得到，量的是逐个算角色的开销，不是“看不到的很多”的情况。

**测试**

- `crates/oad-server/tests/access.rs`：规则和继承、锁死保护、参数检查、行、agent 封顶、组、事件过滤和 resync、同步和 room 的 4404、文件、搜索、回收站、通知、关系列、公开分享、orphan（8 个）。
- `crates/oad-server/tests/access_matrix.rs`：矩阵（§8 第 1 条）。读 `docs/openapi.json`，HTTP 75 个（方法, 路径）用受限节点的真实编号（页面、块、版本、建议、评论串、评论、回收站里的子页、库、行、视图、作品、作品的集合和行、状态键、文件）都是 404 `not_found`，错误里不带标题和内容；同步、room 的 WebSocket 拒绝原因是 `not_found`；MCP `tools/list` 里每个涉及节点的工具都报“不存在”，列表类工具里看不到受限节点。不涉及节点的接口、工具在白名单里；新加的接口或工具既不在白名单、又填不上参数时测试失败。
- `crates/oad-core/src/access.rs` 里的单元测试：角色、agent 封顶、索引里没有的节点。
- 行为改了的旧测试：
  - `crates/oad-server/tests/artifacts.rs` 的 `migration_backfills_state_creator`：退回到迁移 8 时要连 011 的四张表一起删。
  - `crates/oad-core/tests/storage_pg.rs` 的 `migrate_users_pages`：迁移版本 10 → 11。
  - `crates/oad-server/tests/media.rs` 的 `uploads_and_file_serving`：只读成员读别人刚传、还没写进任何页面的文件，以前 200，现在 404；写进页面后（等索引跟上）200。
  - `crates/oad-server/tests/mcp.rs` 的 `every_tool`、`crates/oad-server/tests/mcp_i18n.rs` 的 `english_agent`：MCP 工具从 31 个变成 34 个（加了 `get_access`、`set_access`、`list_groups`）。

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

### C-web

网页按本约定的接口写，服务器（A、B）还没合进来，用 `apps/web/e2e-mock/access-mock.ts` 照下面的形状模拟，用例在 `apps/web/e2e-mock/m5.spec.ts`。合并时请 A、B 对一下这些假设，对不上的以服务器为准，告诉合并的人改网页。

**访问设置（§1）**

- `GET /pages/{id}/access`：继承时 `general`、`grants` 给的是访问根的设置，`root` 是访问根的 id（一直到顶都没有就是 `null`）。网页显示“继承自‘‹访问根的标题›’”；访问根不在自己的页面列表里（看不到）时显示“继承自上级页面”，`root` 为 `null` 时显示“用工作区的默认设置”。
- `PUT` 的 `grants` 里，agent 用 `type: 'user'`，和 `GET` 回来的一样（`type: 'user'` 加 `kind: 'agent'`）。§1.1 写的是 `'user' | 'agent' | 'group'`，请 A 两种都收。网页读的时候 `type: 'agent'` 也认。
- `PUT` 回完整的访问设置（和 `GET` 一样）；回的不是（没有 `general`），网页再 `GET` 一次。
- `GET` 回 404 / 405 时当成老服务器，分享对话框里不显示“谁能访问”，公开链接照旧。
- 回应里不认识的值，显示时按最严的算：`general` 当 `none`，角色当 `viewer`，`can_manage` 只认 `true`。权限由服务器管，这只影响显示。
- `400 would_lock_out` 显示固定的一句话，不显示服务器的 message。
- 一页能不能改：有 `my_role` 就按它（`editor`、`full` 能改），没有就按工作区角色。编辑器只读、侧栏的拖动、改名、右键菜单都按它。
- 公开链接的按钮：`can_manage` 为真才显示（建链接要 full）；没有访问接口时照旧按“能写”。

**收回权限（§1.2）**

- 同步 WebSocket 的 4404：y-websocket 3.1 对 4400–4499 本来就不重连，`packages/client` 没改。网页收到后再 `GET /pages/{id}` 确认一次（是作品、数据库就不算），然后显示“这一页不存在，或你已没有权限”，并清掉这一页的本地快照、IndexedDB 里的离线副本、“最近打开”、侧栏里的这一项。
- room 的 4404：`packages/artifact-runtime` 的 `openRoom` 现在不管关闭码都重连。网页这边给 `createHttpAdapter` 传了一个 WebSocket 子类，收到 4404 就把作品页换成“没有权限”并卸掉宿主，重连随之停止。**请 D** 在 `openRoom` 里对 4400–4499 不重连（和 y-websocket 一样），嵌入的 `<oaa-artifact>` 也需要。
- SSE `resync`：网页重新拉页面列表（原来就这样），开着的页面、作品、数据库再 `GET` 一次，404 就显示没有权限。

**提到时的提示（§1.6）**

- 只在页面的 `access` 是 `none` 时才算（`workspace`、`view` 时成员都看得到）。用到 `GET /pages/{id}/access`、成员表、agent 列表、单子上每个组的 `GET /groups/{id}`。读不到组成员时不提示。所有者、管理员总是看得到；不在成员表里的人当看不到。这只是提示，通知要由服务器按权限过滤。

**用户组（§2）**

- 列表回 `{ "groups": [...] }`（也认数组和 `items`），每项是 `{ id, name, about, external, members: <人数> }`；`GET /groups/{id}` 的 `members` 是数组 `[{ id, name, kind: 'user'|'agent', email?, avatar? }]`。
- 说明的字段名用 `about`（和 agent 的一样），读的时候也认 `description`。`external` 是对应的 SSO 组名，没有就是 `null`。
- `POST` 的请求体是 `{ name, about?, external? }`；`PATCH` 收 `name`、`about`、`external`（`null` 表示清掉）。重名回 409（code 是 `name_taken` 或 `conflict`），网页显示“已经有叫这个名字的组了”。
- 加减成员、删组以后 SSE 发 `resync`（有人的访问权限可能变了）。
- 审计动作名：`group.created`、`group.updated`、`group.deleted`、`group.member_added`、`group.member_removed`（§4 写的是 `group.*`）。

**审计日志（§4）**

- 回应是 `{ "items": [...], "next_cursor": "…" | null }`（也认 `next_before`、`next`）。没给游标时，这一页满了（`limit` 条）就拿最后一条的 id 当下一页的 `before`。网页一页要 50 条。
- 筛选：`action` 完全匹配；`actor` 是人或 agent 的 id；`target` 是 `target_id`。
- CSV：网页用 fetch 带登录取回来再存（出错时能显示一句话），文件名取 `Content-Disposition`。
- 每条的字段照迁移 012。`detail` 是 JSON 对象（是字符串也会解析）。网页拿来写摘要的：`auth.login` 的 `method`（`password` / `oidc`）、`auth.login_failed` 的 `email_hash`、`member.role_changed` 的 `from` / `to`、`access.changed` 的 `before` / `after`（`{ "inherit": true }` 或 `{ general, grants }`）、`settings.changed` 的 `fields`。别的点“详情”看原样。

**工作区设置（§5）**

- `PATCH` 只发改了的那一块。回完整的设置（和 `GET` 一样），回的不是就再 `GET` 一次。
- `sample.base_url`、`sample.model` 是空字符串时表示用环境变量；`api_key: ""` 表示清掉；`rate` 只读。
- CSP 白名单网页先按 §5 的规则查一遍格式，服务器仍要查，出错回 400，网页显示服务器的 message。
- `types_install` 只在这里改。“设置 → 类型”的安装、卸载按钮还是只给管理员看，真正能不能装由服务器按这个设置判断。

**SSO 登录（§3）**

- 按钮链到 `/api/v1/auth/oidc/start?next=<本站相对路径>`；以 `/login` 开头的 `next` 换成 `/`。
- 回调失败时跳到 `/login?error=<code>`。网页认这些码：`state_mismatch`、`invalid_state`、`expired`、`state_expired`、`domain_not_allowed`、`email_not_verified`、`provider_error`、`access_denied`、`invalid_token`、`nonce_mismatch`、`not_invited`、`signup_closed`、`account_disabled`、`oidc_not_configured`。别的码显示通用的一句话，不显示提供方的原始报错。显示后从地址栏去掉。
- `only` 为真时登录页只有 SSO 按钮和一个“用密码登录”的小链接，链到 `/login?password=1`。

### 整合

**合并和迁移**

- 按 A、B、C 的顺序合进来，每合一路编译、跑测试。`docs/m5-contract.md` §9 各路的小节都留着；`sdks/operations.json`、`docs/openapi.json` 和生成的 SDK 代码不手工合，合完跑 `sdks/regen.sh` 重新生成。
- 迁移：011（A 的节点访问设置和组表）是准的，改成能重跑；012（B 的审计、设置）去掉了重复建的组表，也能重跑。Postgres 迁移个数 12；退回迁移的测试把 011、012 建的表一起删。

**接线**

- 审计：
  - `access.changed` 在 `Core::set_access` 里记，HTTP 和 MCP 都走这里。detail 是 `{ before, after }`，每边是 `{ "inherit": true }` 或 `{ general, grants: [{ type, id, name, role }] }`。授权给 agent 的那条 `type` 写 `agent`（存储里只分 user / group）。设置没变、被 `would_lock_out` 拒掉的都不记。
  - `group.created` / `updated` / `deleted` / `member_added` / `member_removed`。加减成员的 detail 带 `user_id`、`user_name`。
  - `admin.private_access`：管理员打开一个“不是管理员就看不到”的节点时记（`node_for` 里判断）。同一个人、同一个节点一天只记一条。
- `Core::access_changed(ws)` 的调用点：
  - OIDC 组同步真的改了组员时调（没变不调，长连接不用重新判断）；
  - OIDC 登录改了工作区角色时调；
  - JWT 登录按 claims 改了角色时也调。为此 `JwtAuth` 拿到了 `Arc<AccessHub>`，`Core::access` 改成 `Arc`。
  - 测试：`tests/m5_wiring.rs`、`tests/oidc.rs` 的 group_sync（看代次变没变）。
- SDK：
  - `operations.json` 补了 13 个接口：A 的 `pages.access.get` / `set`、`groups.list` / `create` / `get` / `update` / `delete`、`groups.members.add` / `remove`，B 的 `workspaces.audit.list`（翻页）/ `export_csv`（下载）、`workspaces.settings.get` / `update`。
  - `oidc_start`、`oidc_callback` 留在 skip，它们是浏览器跳转，不是 API。
  - js 的方法名（`pageAccess`、`setPageAccess`、`groups`、`createGroup`、`group`、`patchGroup`、`deleteGroup`、`addGroupMember`、`removeGroupMember`、`auditLog`、`eachAudit`、`auditCsv`、`wsSettings`、`patchWsSettings`）在 `packages/client/src/core.ts` 里都有实现，`operations.test.ts` 会查。
  - 服务器的 `IntoParams` 结构体都加了 `#[into_params(parameter_in = Query)]`（D 在 §9 提的问题），`docs/openapi.json` 里的查询参数不再标成 `in: path`。
  - `sdks/regen.sh --check` 通过。
- 网页：
  - `frame.tsx` 去掉自己包的 WebSocket，改用 `createHttpAdapter({ …, onRoomClosed })`。
  - 登录页认 `account_conflict`、`server_error` 两个码（中英文各一句）。
  - “设置 → 类型”的安装、卸载按钮跟着 `types_install` 走。**和 C 的 §9 不一样**：`GET /workspaces/{ws}/types` 多了 `can_install: bool`，由服务器按调用者和 `types_install` 算（`Core::can_install_types`）。网页按它显示按钮；老服务器没有这个字段时照旧只给管理员看。

**安全**

1. **关联到看不到的库**（A 的已知不足）：
   - 查询、导出、行属性、Word 导出都按调用者算一份 `RelMask`（`access::RelMask::new`）：关联列指向的库看不到时，这一列，以及从它出发的汇总、引用它的公式（传递闭包）都算“看不到的列”。
   - 引擎用 `DbCache::engine_masked(page, meta, skip)`，不加载 `skip` 里的库。这样筛选、排序、分组、合计、公式、汇总里那个库就和不存在一样：关联筛选都不命中，汇总是空的，公式里取不到值。拿“标题 = X”去试探某行存不存在、排序看先后、按关联分组数个数、用合计反推数值，这些办法都不灵。缓存键是 `库 id + \u{1f} + 跳过的库`；`forget(db)` 连带清掉所有带这个前缀的键。
   - 写：`add_db_rows`、`patch_db_rows` 在规范化之前就查 `check_hidden_writes`，写看不到的列回 403。行存不存在都是这个回应，不会因为按标题找行而泄露。
   - 改结构（`check_hidden_schema_ops`）：
     - 看不到的关联列不能改类型、改选项、改公式、改配置（403），改名照旧可以；
     - 新建关联、或者把关联改指到看不到的库，回 400“关联的库 X 不存在”，和指到真不存在的库一模一样；
     - 结构文本（`schema_text`）里列可选的库时只列看得到的。
   - **行为变化**：以前新建关联指向不存在的库是接受的，现在回 400。
   - 测试：`tests/m5_security.rs` 的 `hidden_relation_cannot_be_probed`，HTTP 和 MCP 都测了。
2. **公开分享**（A 的已知不足）：分享出去的库表格、行属性、“加载更多”里，关联到分享范围以外的库（`Core::share_hidden_dbs`）的格子显示“无权查看”（英文 “No access”），汇总和公式同样当那个库不存在。比 M4 严：以前公开页上能看到关联行的标题。测试：`share_masks_relations_outside_scope`。
3. **搜索**（A 的已知不足：先取 2000 条再按权限过滤，看不到的多了，看得到的就排不进来）：
   - `oad-search` 的 `SearchQuery` 加了 `exclude: &[String]`，在 tantivy 查询里用 `MustNot` + `TermSetQuery` 排除，对页面 id 和行所在的库 id 都排。
   - 要排除的节点由 `AccessIndex::hidden_nodes(subject)` 给：没有任何设置，或者调用者是管理员时是空的；否则是索引里所有对他解析成看不到的节点。
   - 原来的事后过滤留着兜底：刚建、还没进索引的节点，在下次重建索引之前仍然按“取 2000 条再过滤”处理。
   - 测试：
     - `search_finds_visible_behind_many_hidden`：2100 个看不到的页面都命中同一个词，看得到的那一页仍然搜得到；
     - `oad-search` 的单元测试 `exclude_pages_and_rows_of_dbs`。

**客户端 IP（`OAD_TRUSTED_PROXIES`）**

- 新的环境变量，逗号分隔的 CIDR 或单个地址，默认空，谁都不信。连接的对端在名单里时，才按 `X-Forwarded-For` 从右往左找第一个不在名单里的地址；对端不在名单里，就忽略这个头。
- 多个 `X-Forwarded-For` 头按出现顺序连起来。认 `ip`、`ip:port`、`[v6]:port`，也认带引号的。遇到不认识的项、或者头里有非 ASCII 字符，就停在当前这一跳。IPv4 映射的 IPv6 地址先规范成 IPv4 再比较。
- 实现：`oad-server/src/client_ip.rs` 是最外层中间件，把算出来的地址放进 extensions 的 `ClientIp`。审计的 `request_meta`、登录限流、请求限流都用它。B 在 §9 写的“IP 是 TCP 对端”从此作废，配了信得过的代理就是真实客户端。
- 文档：`docs/{zh,en}/configuration.md` 的环境变量表，`docs/{zh,en}/deployment.md` 的反向代理一节。systemd 示例里加了 `OAD_TRUSTED_PROXIES=127.0.0.1`。
- 测试：
  - 单元测试：默认谁都不信、伪造的头、一层代理、多层代理、IPv6 和映射地址、名单的解析和报错；
  - `forwarded_for_only_from_trusted_proxies`：不配时伪造头绕不过登录限流；配了以后按客户端分别限流，审计记到真实地址。

**性能**

- `list_pages`：
  - 工作区角色只取一次，`subject` 里取了，不再先 `require` 一次；
  - 快路径：工作区里没有任何节点设置、调用者按工作区角色看得到时，每页直接填 `access: workspace` 和自己的角色，不逐个判断，也不做“管理员看了私有节点”的记录。
  - 有设置时走原来的逐个判断。
- 基准：`crates/oad-server/tests/list_bench.rs`（`--ignored`，同一份文件也放到 M4 的代码上跑）。1 万个节点，每层 3 个，8 层；一个编辑者经 HTTP：
  - 读完整个 `GET /workspaces/{ws}/pages`；
  - 打开 1000 块的文档 `GET /pages/{id}/content?format=json`，看首字节时间。
  - 各 60 次。

- 结果：发布版，Mac mini，SQLite，HTTP 走本机回环。M4 是 `3e11d3f`（D 路合并后、A/B/C 合并前，还没有访问控制），用 `git archive` 取出来，用同一份网页产物、单独的 target 目录编译。两边各跑两遍，和 M5 前后交替。

| | M4 | M5 | 差 |
|---|---|---|---|
| `GET /workspaces/{ws}/pages`，1 万个节点，没有访问设置（走快路径） | 中位数 18.36 / 18.51 ms | 中位数 19.47 / 19.77 ms | +6.4%（要求 ≤ 10%） |
| 同上，10 棵子树设成只有 alice（bob 看到 6200 个） | —— | 中位数 20.20 ms | |
| 打开 1000 块的文档，首字节 | 中位数 1.43 / 1.37 ms | 中位数 1.37 / 1.38 ms | 没有差别 |

- 列表多出来的时间主要花在两处：每页多了 `access`、`my_role` 两个字段（1 万页约多 40 万字节的 JSON），还有取访问索引。快路径加上之前，核心这一层多 60%–80%（A 在 §9 的数字）。打开文档只多一次索引里的检查（亚微秒），量不出来。
- **共用 target 目录的坑**：两个工作区里相对路径一样的 crate，编出来的产物名字也一样。M4 那边会直接拿 M5 编好的 `oad-search`，结果编不过。所以 M4 要用单独的 `CARGO_TARGET_DIR`。

**二进制体积**（§8 第 8 条）：发布版 `target/release/open-agent-docs`，同一工具链、同一份网页产物、同一份 `types/`，M4（`3e11d3f`）34,837,792 字节，M5 36,178,224 字节，多 1,340,432 字节（1.28 MiB，预算 1.5 MiB）。

**分享对话框的竞态**（真服务器 e2e 查出来的，C 的代码）

- 现象：连着点“单独设置”和“仅指定的人”，第二次保存不等第一次回来就发了，带的是空单子。服务器先处理完第一次（把操作人加进单子）以后，把第二次当成“把自己锁在外面”，回 400，界面退回“工作区成员”。并发的两个 PUT 还可能被倒着处理。
- 改法：
  - 不是管理员时，点“单独设置”就先把自己（full）放进单子，和服务器的做法一样；
  - 保存按顺序发，前一次回来才发下一次，仍然只认最后一次的回应。

**验收**

| 项 | 命令 | 结果 |
|---|---|---|
| Rust 全量（SQLite） | `cargo test --workspace --no-fail-fast -- --test-threads=4` | 378 过，18 个默认不跑（基准之类） |
| Rust 全量（Postgres） | 同上，加 `OAD_TEST_POSTGRES_URL` | 378 过；其中服务器的集成测试 157 个走 Postgres |
| clippy、格式 | `cargo clippy --workspace --tests`、`cargo fmt --all --check` | 没有警告 |
| JS 单元测试 | `pnpm -r test` | 运行时 148、类型工具包 887、client 76（另 17 个要服务器的跳过）、编辑器 61、网页 91、元素 29、db-wasm 5、server-node 2、迁移脚本 4，全过 |
| JS 类型检查 | `pnpm -r typecheck` | 全过 |
| 网页 mock e2e | `playwright test -c playwright.mock.config.ts` | 41 过 |
| 真服务器 e2e | `playwright test -c playwright.artifacts.config.ts`（`OAD_BIN`、`OAD_WEB_DIR`、`OAD_PORT=19701`） | M1–M5 共 51 个，连跑三遍都全过。最后一次修改以后又连跑了三遍，也全过。M5 新加的是 `m5.spec.ts` 7 个，加上 B 的 `m5-oidc.spec.ts` 2 个 |
| SDK | `sdks/regen.sh --check`；`sdks/conformance/run.sh` | 最新；Python 29、Go、Rust 18、JS 19 个场景全过 |

- `m5.spec.ts` 对应 §8 第 2–5 条：
  - 管理员在设置里建组、加组员、填 SSO 组名；
  - A（编辑者）在分享对话框里设成“仅指定的人”、授给设计组。组外的人：侧栏没有，接口搜索、⌘K 搜索都搜不到，链接卡片里没有标题，直接打开是“这一页不存在，或你已没有权限”，接口和不存在的页面同样是 404。组员能在网页里改；
  - agent 进组以后 MCP `read_page` / `search_pages` 能读能搜，出组以后读不到；
  - 打开着这一页的组员被移出组，14–34 ms 看到“你已没有权限”（两组连跑三遍：33、34、14 ms 和 29、31、31 ms；要求 2 秒内），侧栏里也没了；
  - SSO 按钮登录，第一次自动加入，`groups` 里的 `design` 让他进了设计组，看得到设计稿；另起一个 `OAD_OIDC_ONLY=1` 的服务器，登录页只有 SSO 按钮；
  - 审计页：按 `group.created`、`group.updated`、`group.member_added`、`group.member_removed`、`auth.login`、`access.changed` 筛选，每样都有；导出的 CSV 只有筛选的那种动作；agent 读审计是 403；
  - CSP：作品从本机另一个端口加载脚本，先是被拦，在“安全与集成”里加上这个来源以后能加载；
  - 模型：换成第二个假模型（`fake-llm.mjs` 可以带标记，`GET /__last` 看最近一次请求用的模型和 key）以后 `sample` 回的是新模型的话，服务器发出去的是新的模型名和 key。key 在设置接口、页面里都读不出来。
- 截图（亮色、暗色）在 `apps/web/test-results/m5/`，录屏在 `apps/web/test-results/m5/videos/`。
- 验收时查出来、顺手修了的：
  - 分享对话框的竞态，见上；
  - 用户组详情：加减成员以后会再拉一次组，晚到的回应把正在填的说明、SSO 组名清掉，回车保存时就什么也没发。改成那次再拉只更新成员表（mock e2e 在机器忙时偶发失败查出来的）；
  - `helpers.makeAgent` 返回的 `id` 原来是 `undefined`：创建接口回的是 `{ agent, token, … }`；
  - 新加的三条报错补了英文（`i18n_tables` 测试查出来的）；
  - 表格验收第 2 条偶发失败：有时 iframe 左上角收得到鼠标事件，下半截却一直派给外层页面的 iframe 元素。外层那一点上没有遮挡；换回 M4 的网页也出现过（8 次里 1 次），是浏览器跨进程派发鼠标事件的问题。`waitForFrameInput` 改成在捕获阶段听，可以选择再查左下角；表格的 `openSheets` 查不到就重新打开页面，最多三次。改完以后单跑表格 8 遍、全部 51 个连跑三遍都过。

**已知不足、待办**

- 关联的遮挡：每种“看不到的库”的组合各缓存一份引擎（同一个 LRU，16 个），看得到的库各不相同的人多了，缓存命中率会下降。
- 搜索：新建的节点在进索引之前仍然走事后过滤（2000 条上限）。
- 公开分享里，指向分享范围外页面的链接文字没改（A 的已知不足，这次没做）。
- `db_history`、按钮（`press_button`）的返回里有没有带出看不到的库的关联标题，这次没逐个查。
- 新建关联指向不存在的库从“接受”改成 400，用到这个行为的脚本要改。
- 分享对话框：管理员连着改两下时，第二次可能把服务器自动加进去的那条（管理员自己）去掉。管理员本来就不受单子限制，所以没处理。

### 安全修复

独立安全审查查出的问题。审查者的利用办法都写成了反向测试，大部分在 `crates/oad-server/tests/sec_regress.rs`，修之前失败、修之后通过（每个问题对应哪些测试，见各条）。

**1. 上传文件谁能读：按归属节点（高）**

- 以前按 `file_refs`（哪些页面引用了这个文件）判断：往自己的页面里写进别人私密文件的地址，就能读到它；再公开分享，匿名也能下载。
- 现在每个文件有归属节点 `files.home_id`（页面、库、行、作品）：
  - 读：上传者、工作区管理员、看得到归属节点的人。`file_refs` 只管垃圾回收，不再决定谁能读。
  - 上传时可以带 `?page_id=`（要看得到这个节点，看不到的和不存在一样，404），归属就是它。（第二轮改成要能编辑这个节点，见下面第二轮第 6 项）
  - 不带的，归属先空着，这时只有上传者和管理员能读。上传者（或管理员）经 HTTP、MCP 把它写进哪个节点（正文、库的文件格子、作品的文件），就归到哪里（“认领”）。别人写进去不认领。搜索索引记引用时也不认领。
  - 公开分享只给归属在分享范围里的文件（行算它所在的库）。
- 迁移 013（SQLite、Postgres 各一份，都能重跑）：加列和索引；已有的文件，归属回填成引用它的节点里创建最早的那个，没有引用的留空。（第二轮把回填挪出了迁移、改了规则，见第二轮第 7 项）
- **复制文件**（用户定的）：写入的人把归属在别处的文件 F 放进节点 N 时，如果他此刻能读 F，服务器给 N 复制一份 F′（同一份内容，新的一行，归属 N），内容里的引用改成 F′；读不了就不复制、不改写（N 的读者照样读不到 F）。同一个文件复制到同一个节点，复用已有的那份。
  - 网页编辑器：粘贴、拖放进来的本站文件（图片、文件卡片、指向 `/api/v1/files/<id>` 的链接），先按原地址插进去，再调 `POST /api/v1/files/{id}/copy`（`{ page_id }`，SDK 的 `files.copy`，JS 是 `copyFile`），回来以后按块编号找到那一块、把地址换掉（不进撤销历史）。复制失败（读不了 404、写不了 403、断网）就保持原地址，不打断粘贴。库的行详情里粘贴，复制到这一行。
  - HTTP、MCP 写正文（整篇、按块改、插入），库的文件格子（新建行、改行），导入，从类型新建：服务器自动复制并改写。库的格子复制到**库**（行跟着库的访问设置）。
  - 作品：新建、发新版本、改文件时，文本文件（HTML、CSS、JS、JSON、Markdown 之类）里的 `/api/v1/files/<id>`、`__oaa/files/<id>` 同样处理；复制品归属这个作品。作品的 `__oaa/files/<id>` 只出归属是这个作品的文件。
  - 代码里没有“复制页面”“页面模板”这两个功能，所以没有对应的复制路径。
- 已知代价：现在只剩“直接把地址发给别人”这一种情况别人打不开——地址指向的文件归属原来的节点，对方看不到那个节点就是 404。放进对方看得到的地方（粘贴、拖放、HTTP / MCP 写入）都会复制一份。网页编辑器里手打一个文件地址不会复制（编辑器走协同同步，不经过服务器的写入接口）。
- 测试：`file_ref_injection_does_not_grant_read`、`file_home_on_upload_and_write`、`file_copy_on_paste_and_write`、`migration_013_backfills_file_home`（第二轮由 `file_home_backfill_on_upgrade` 取代）；编辑器的 `test/file-copy.test.ts`（认哪些地址、粘贴后换地址、失败保持原样、不是粘贴不复制）；`m5.spec.ts` 第 8 条（安娜从“仅指定的人”页面复制图片贴到全工作区可见的页面，奥托看得到，内容里是新编号，原文件奥托仍然读不到）。
- SDK：上传接口多了可选的 `page_id`。Python（关键字参数）、Rust（builder）、JS（`upload(ws, file, { pageId })`）都兼容；Go 按生成器的惯例多了一个参数 `oad.FilesUploadParams`（可以传零值），**调用 `Files.Upload` 的 Go 代码要改**，Go 的测试和 README 跟着改了。
- 改了的旧测试：`access_matrix` 给复制接口加了请求体；Go SDK 的 `client_test.go`、`conformance_test.go` 给 `Files.Upload` 加了参数；`docs_m3` 的 `export_md_html_docx`、`m3.spec.ts` 第 5 条比较导入前后的内容时把文件编号换成占位（导入会复制，编号变了；另外查新编号和原来的都不一样）。

**2. 导出 Word 带出看不到的图片（中）**

- `docx_assets` 对每张本站图片按上面的规则查读权限，读不了的不放进 Word（图片那一处空着）。Markdown、HTML 导出只写地址、不带文件内容，打开地址时照样按归属检查。
- 测试：`docx_export_skips_unreadable_images`。

**3. 移动、放回改变有效访问（中）**

- 自己没有访问设置、换了访问根的移动（移过去以后能看到它的人会变），要这一页的完全权限，否则 403 `access_would_change`（中英文各一句）。自己有设置的节点照旧只要目标处的编辑权限（访问不变）。
- 侧栏拖动失败时显示服务器给的话（`.side-toast`，6 秒后消失，点一下关掉），树重新加载回原样。
- 从回收站放回、原来的上级不在了要放到最外层时：先把它原来的有效设置（访问根的一般访问和单子）复制到它自己身上，再放回来；记 `access.changed`，detail 带 `reason: "restore"`。
- 测试：`editor_cannot_declassify_by_move_or_restore`；`m5.spec.ts` 第 9 条（奥托是受限上级的编辑者，把子页拖到最外层被拒，侧栏提示“要有这一页的完全权限”，服务器上没动）。

**4. 删除、彻底删除带走看不到的节点（中）**

- 删除：子树里调用者看不到的部分，取最顶上的节点挪到被删节点原来的上级下面（这些节点一定有自己的设置，挪了访问不变），其余照常进回收站。（第二轮把“看不到的”扩成“不能编辑的”，也穿过库的行，见第二轮第 2、3 项）
- 彻底删除：回收站里的子树有调用者看不到的节点时，把它们拆出来，各自在回收站里单独成一项（`Storage::split_trash`）；没在回收站里的挪到最外层。
- 返回（删除的 `deleted`、放回的列表）只列调用者看得到的编号。
- 测试：`delete_and_purge_spare_hidden_nodes`。

**5. 公开分享页上的提及显示范围外的标题（低）**

- 不在分享范围里的页面，提及显示“页面”（英文 “Page”），不给标题。链接卡片、反向链接、库的关联、面包屑都查过：关联已经是“无权查看”，面包屑只到分享的根，反向链接不出，链接卡片按同样的规则不给标题。
- 测试：`share_mention_hides_out_of_scope_titles`。

**6. 没证实、但一起修了的**

1. 撤销（`undo_db`）：撤销前对这一步改到的列做 `check_hidden_writes`，看不到的关联列不能借撤销来改（403）。
2. 库的历史（`db_history`）：看不到的关联列不给原值，`old` / `new` 写成 `{ "hidden": true }`（原来是 null 的还是 null），这一条带 `hidden: true`。
   - 测试（1、2）：`undo_and_history_respect_hidden_relations`。
3. 请求限流的桶：
   - 认得出的登录（会话、token、宿主转发的用户头，验过的）按这个人算，认出来的人放进 extensions，后面不用再认一次；带有效签名（验过签、没过期）的文件地址按文件算；别的（没登录、token 不对、签名不对）一律按 IP。以前带什么 token / cookie 都拿来当桶键，每次换一个编出来的就是新的额度。
   - 登录限流在“IP + 邮箱 15 分钟 10 次”之外，加了“同一个 IP 15 分钟 50 次”（`ServerConfig::login_ip_max_failures`）。超了不再验密码。这个计数登录成功也不清，不然用自己的账号隔几次登一下就能接着试。
   - 测试：`rate_limit_keys_only_verified_callers`、`login_limit_per_ip_across_emails`。改了的旧测试：`openapi.rs` 的 `rate_limit_headers`（不登录模式下编出来的 token 认不出，还是本机用户的额度，照样 429；换成真的 agent token 才是别的调用者）。
   - **行为变化**：`header` 模式下各个用户分开算（以前宿主转发的请求都按宿主的 IP 算一个桶）。
4. WebSocket：
   - 同步、room 都改成先订阅 `access_watch`，再查一次权限，再进服务。升级前那次检查到订阅之间收回的权限也看得到。
   - `AccessIndex::note` / `note_all` 只补索引里没有的节点，不改已有的：从库里读到的上级可能比索引旧（读完以后别人移走了它）。同一代的索引里已有的上级就是对的：换上级（移动、放回到别处、彻底删时拆出来）都会换代，换代后从库里重建。
   - 测试：`access.rs` 的 `revoke_while_connecting_is_not_missed`（连上的同时收回，要么被拒要么很快被关；是竞态，修之前不一定每次都失败）；`oad-core` 的单元测试 `missing_and_noted`（改了：同一代里不改已有的上级，新的一代才是新的）。
5. 对外地址：对端不是 `OAD_TRUSTED_PROXIES` 里的代理（或者不知道对端）时，最外层的中间件拿掉 `X-Forwarded-Host`、`X-Forwarded-Proto`，拼导出的绝对链接、OIDC 回调、作品内容地址时就只用 Host。Origin 检查照旧比客户端带来的 `X-Forwarded-Host`（浏览器加不了这个头，只会多放行同源请求），放在 extensions 里给它用。测试：`public_base_ignores_untrusted_forwarded_headers`。
6. 作品内容票据：看的人是登录用户时，每次请求都按访问索引查一次（作品还在、是作品、他还看得到），不缓存。收回权限以后，已经签发的票据马上打不开内容。公开分享的票据照旧缓存一小会儿。测试：`content_ticket_rechecks_access`。
7. OIDC 按邮箱关联已有账号：只有配了 `OAD_OIDC_ALLOWED_DOMAINS`（登录时已经查过邮箱在里面）或者设了 `OAD_OIDC_TRUST_EMAIL=1` 时，才按已验证的邮箱关联；否则回 `account_conflict`，也不另建一个同邮箱的账号。配了 OIDC、没配允许的域名、注册又没关时，启动日志打一行警告。写进了 `docs/{zh,en}/configuration.md`（新加了 SSO 一节，列全 `OAD_OIDC_*`）。测试：`oidc.rs` 的 `email_link_needs_trust`。改了的旧测试：`login_mapping_and_cookies` 要测按邮箱关联，配置里打开了 `trust_email`。
   - **行为变化**：没配允许域名的部署，原来能凭同邮箱登进已有账号，现在要设 `OAD_OIDC_TRUST_EMAIL=1`。

**7. 彻底删除时有子页正被打开着，`DELETE /trash/{id}` 一直不返回（一直以来就有）**

- 复现：上级、子页、孙页，子页打开着、有还没存的改动；删上级，再彻底删：请求一直不返回，关机也卡住（`purge_with_open_child_returns` 修之前在 10 秒超时处失败）。
- 根因：`Core::purge` 只先关了它自己，然后 `purge_page` 把整棵子树的行删掉，最后才逐个 `hub.unload` 子页。关子页时 actor 要存好再退出（切版本、存增量、压缩），写的是已经删掉的页面，外键报错，存储错误按“库忙”处理，退避重试、没有上限；`unload` 等存盘任务的回话，一直等不到。
- 改法：
  - 先关、再删：彻底删之前，把打开着的、在这棵子树里的页面（它自己、子页、库的行）用新的 `Hub::discard` 关掉，没存的不要了，存盘任务里排着的也不再写；删完以后对删掉的编号再 `discard` 一遍（中间又被打开的）。
  - 存盘时“页面已经不在库里了”算最终结果：存储报错后先看页面还在不在，不在就放弃。
  - 别的存储错误最多试 30 次（退避 50 毫秒起、翻倍、最多 5 秒一次，大约两分钟），之后记错误日志放弃。
- 测试：`purge_with_open_child_returns`；`oad-core` 的 `persist_retries_until_it_lands`（改了：`retry` 多了存储和停止标记两个参数，加了“页面不在了只试一次”“丢弃了不再试”两种情况）、新加的 `persist_retry_is_capped`（测试里上限是 5 次）。

**验收**

| 项 | 命令 | 结果 |
|---|---|---|
| Rust 全量（SQLite） | `cargo test --workspace --no-fail-fast -- --test-threads=4` | 395 过，18 个默认不跑 |
| Rust 全量（Postgres） | 同上，加 `OAD_TEST_POSTGRES_URL` | 395 过 |
| clippy、格式 | `cargo clippy --workspace --tests`、`cargo fmt --all --check` | 没有警告 |
| JS | web、editor、client 的单元测试和类型检查 | 网页 91、编辑器 65（新加 4 个）、client 76 过；类型检查过 |
| 网页 mock e2e | `playwright test -c playwright.mock.config.ts` | 41 过 |
| 真服务器 e2e | `playwright test -c playwright.artifacts.config.ts`（`OAD_PORT=19801`） | 53 个（`m5.spec.ts` 新加第 8、9 条）连跑两遍全过 |
| SDK | `sdks/regen.sh --check`；`sdks/conformance/run.sh` | 最新；Python 29、Go、Rust 18、JS 19 个场景全过 |
| 修之前 | 把新测试放到 `100b85a` 的代码上跑（旧代码里没有的函数、字段做了替身） | `sec_regress.rs` 14 个全失败；`email_link_needs_trust`、改过的 `rate_limit_headers`、`missing_and_noted` 失败；竞态测试 `revoke_while_connecting_is_not_missed` 照样通过（见 6.4） |

**还剩的风险**

- 限流：带着 token 的请求要先认一次人才知道放进哪个桶，编出来的 token 每次都要查一次库（按哈希查，有索引），然后才按 IP 被挡住。
- 不登录模式（`none`）里谁都是本机用户，所有请求一个桶。
- 复制文件：同一份内容在多个节点下各有一行（共用一个 blob，所有行都没了才删内容）。彻底删一个节点时，没有别处引用的文件跟着删；归属它、别处还有引用的文件归属清空，之后只有上传者和管理员能读。已经发出去的原地址照旧按原来的归属判断。
- 对外地址：嵌入到宿主自己的 axum 程序里、又没有 `ConnectInfo` 时，`X-Forwarded-*` 一律不信，要配 `OAD_PUBLIC_URL`。
- 竞态测试（WebSocket）修之前不一定失败。

### 安全修复（第二轮）

复查查出的问题（复查者的利用办法 N1–N9，`sec_review2.rs`）都改成了 `crates/oad-server/tests/sec_regress.rs` 里“做不到”的反向测试，
放在“第二轮”那一段。修之前跑（基于 `88e9927`，只加了这些测试和测试钩子）12 个里 10 个失败，另外 2 个（N7、N8）本来就做不到，留作回归。
查第 4 项时又查出一处，加了第 13 个（`comment_errors_hide_page_and_thread_ids`），在修之前的代码上也失败。
每一项一个提交。

**1. 改树结构、访问设置的操作按工作区串行（高）**

- `Core` 加了按工作区的异步锁（`Core::tree_lock(ws)`，`tokio::sync::Mutex`，不可重入）。“先查后写”的操作把检查和写入放进同一个临界区：
  - 建：页面、库、作品（含从类型新建、导入作品）、导入 Markdown / Word / CSV。`check_place` 先查角色、再拿锁、在锁里查上级（`check_place_in`），把锁交给调用方，写完才放。
    导入、建作品要先做的慢活（解析、存文件）在锁外做，真建之前在锁里再查一遍上级。
  - 移动、排序（`update_page` 带 `parent_id` / `after` 时）：拿锁后重新读这一页，再查原上级、目标处、`access_would_change`。
  - 删除、放回、彻底删除、后台按天数清回收站（每一项各拿一次锁）。放回时判断原来的上级在不在、复制原来的设置、放回本身，都在同一个临界区里。
  - `set_access`：权限、“会不会把自己锁在外面”的检查和写入在锁里。复查里没证实的那种（把 D 设成继承的同时把 C 移进 D、再把 D 的设置写回去）也串行了。
  - 用户组加减组员、删组；改成员角色、移出成员（会改变谁在节点上是什么角色，影响上面几种检查的结果）。
  - HTTP 和 MCP 都经过这些 `Core` 方法，所以都走这把锁。
- **不加锁的**（及原因）：
  - OIDC 登录时按 IdP 的组同步组员：一个存储事务里跨工作区改，不读树、不做“先查后写”；和别的检查交错时，等同于那次检查在同步之前或之后做完。
    最坏是 `set_access` 的“会不会把自己锁在外面”用了旧的组员，结果把自己锁在外面（管理员能救回来），不会让节点被更多人看到。
  - 库里加行、改行：行跟着库的访问设置，不改树结构，也不改谁能看到什么。
  - 接受邀请、登录时按 JWT / 请求头同步角色：加人、改角色本身不读树；和正在做的检查交错时，等同于检查在改之前做完，不会留下不一致的树或设置。
  - 改组的名字和说明、建 / 吊销 agent：不影响节点上的访问。
  - 不是这个工作区成员的请求在拿锁之前就被拒（不为随便编的工作区编号建锁）。
- 测试钩子 `oad_core::testhook`：放回、改访问设置停在“检查完、写库前”，测试在这时候做另一个操作，稳定复现竞态。平时没挂钩子只读一个原子变量。
- 测试（修之前都失败）：
  - `restore_and_delete_parent_are_serialized`：钩子停住放回，删上级要等放回做完（修之前：放回检查完、还没写的时候，删上级就做完了）。
  - `restore_and_delete_parent_race_never_leaks`：300 轮同时发“放回 + 删上级”，受限子页一次都不能“放到最外层、没有设置”（修之前 300 轮漏了 27 次）。
  - `set_access_and_move_are_serialized`：钩子停住改设置，移动要等设置写完、再按新的设置检查（得到 403 `access_would_change`）。
  - `tree_lock_covers_tree_and_access_ops`：测试拿着树锁，12 个 HTTP 操作和 4 个 MCP 工具（建页面、移动、删除、改访问设置）500 毫秒内都不能做完。

**2. 上级的编辑者能删掉、彻底删掉自己只能看的子页（中）**

- 删除、彻底删除时保护的范围从“调用者看不到的”扩成“调用者不能编辑的”：不能编辑的子树取最上面的节点，删除时挪到被删节点原来的上级下面，
  彻底删除时拆成单独的回收站项（`split_trash`），不在回收站里的挪到最外层。只读的库连同它的行一样（行不单独算，跟着库）。
- 这样的节点一定有自己的设置（它的上级调用者能编辑、它不能，两者的访问根不同），挪过去以后谁能看到、谁能改都不变。
- 返回的内容、事件里的编号按调用者能看到的过滤（删除的 `deleted`；行按所在的库算）。
- 测试：`editor_cannot_delete_or_purge_read_only_children`（修之前：只读子页在 `deleted` 里，进了回收站）。

**3. 挂在库的行下面的私密页面没有保护（中）**

- `Storage::subtree` 穿过 `kind = 'row'` 继续往下找，和 `delete_page`、`purge_page` 的递归是同一个范围。删的、彻底删的就是一行时也保护它下面的页面（挪到库下面）。
- `subtree` 只有找要保护的子树（`protected_tops`）在用；访问索引、列表不用它。行下面建页面是现有功能，没有禁止。
- 测试：`delete_and_purge_reach_pages_under_rows`（修之前：私密页的编号在 `deleted` 里、进了回收站）。

**4. 看不到的子页已经单独进了回收站时，删上级失败、错误里带出它的编号（低）**

- 删除时，要保护的节点已经在回收站里的（有自己的 `trash_root`）不挪、不报错，直接跳过（删除本来就不碰回收站里的）。彻底删上级时照旧拆成单独的回收站项。
- 对调用者不一定看得到的节点做的操作（删除时挪走、彻底删除时拆出来）出错时，换成不带编号的 409 `conflict`“页面树刚被改过，请重试”（`conceal`，中英文各一句）。有了树锁，正常情况下不会走到。
- 查过 `oad-core` 里带编号的“不存在”，查出一处：按评论串、评论的编号回复、解决、改、删时，看不到所在的页面报的是“页面 X 不存在”（X 是页面编号），
  改评论、删评论时还会经评论串报出评论串的编号。现在分别报“评论串 {编号} 不存在”“评论 {编号} 不存在”（调用者自己给的编号）。
  别的编号都是调用者自己给的，或者已经在他看得到的东西里：上级的编号（看得到的页面的 `parent_id` 本来就给，“共享给我”的也给）、行所在的库、
  关联的目标库（看不到的关联列在这之前就按列名拒了）。
- 测试：`delete_parent_with_trashed_hidden_child`（修之前：404“页面 X 不存在”，X 是看不到的子页）；`comment_errors_hide_page_and_thread_ids`
  （修之前：回复时 404“页面 X 不存在”）。

**5. 删除时给所有 SSE 订阅者发 resync，泄露“下面有看不到的东西”（低）**

- 删除、彻底删除时挪走的节点自己有设置，访问不变：只让访问索引换代（`AccessHub::bump(ws, false)`），不加 epoch，SSE 不发 `resync`，长连接也不重新检查。
- 看得到这些节点的人收到 `page.moved`（按节点过滤）。彻底删除时挪到最外层的以前没有事件，现在也发 `page.moved`。
- 网页侧栏：`page.moved` 里的页面不带 `orphan`，以前合并进本机列表时留着旧的 `orphan`。现在按本机的列表算（`access/model.ts` 的 `movedPage`）：挪到最外层、新上级在列表里的不是 orphan；
  新上级不在列表里（看不到的上级、库的行）就重新拉一遍列表，由服务器算。
- 测试：`delete_moves_hidden_nodes_without_resync`（删有私密子孙和没有的节点，删的人收到的事件一样、没有 `resync`、没有私密节点的编号；看得到私密节点的人收到 `page.moved`，`parent_id` 是原来的上级）。
  修之前：删的人收到 `resync`。网页的 `m5.test.ts` 加了 `movedPage` 的用例。

**6. 带 `?page_id=` 上传只要能看（中）**

- 改成要能编辑这个节点（只能看 403，看不到 404），和复制接口一样。只能看别人公开分享的页面的人，以前能把自己的文件挂到它下面、经分享链接匿名下载。
- 调用方都查过：网页编辑器（`mediaServices` 带当前页面）、库的文件格子、行详情、导入 Word 上传时用户本来就能写这个节点（只读时编辑器、库不让上传）；设置页传头像不带 `page_id`。
- **例外**：作品上传素材（`POST /artifacts/{id}/assets`，作品声明了 `assets` 能力时）照旧按作品的声明，参与的查看者也能传——这是 §1.1“查看者能用作品”的设计，素材归属作品、只在作品里用。没有改。
- `openapi.json` 里 `page_id` 的说明改了，SDK 跟着重新生成（只有注释变了，**签名没变**）；`docs/{zh,en}/api.md` 同步。
- 测试：`upload_with_page_id_needs_edit`（修之前：bob 带只能看的页面上传 201）。

**7. 迁移 013 的回填把文件归给别人的页面（中）**

- 迁移 013 不再回填，只加列、建索引（SQLite、Postgres 两份都改了，都能重跑）。原来的回填有两个问题：取“引用它的节点里创建最早的”，
  引用是索引器从任何人写的内容里记的，别人把文件地址写进自己更早的页面就把文件领走了；它又比补记库格子引用（`backfill_row_file_refs`，Core 打开时才做）早，库格子里的附件回填不到。
- 回填挪到 Rust 里的一次性升级步骤 `Core::upgrade_file_access`：先补记库格子的引用，再回填归属（`Storage::backfill_file_homes`，一条 `UPDATE`，SQLite 和 Postgres 同一句）。
  在 `Core` 打开时做完再接请求（以前补记引用是丢到后台做的）；失败了记日志照常启动，下次启动再做。
- 规则：引用这个文件的节点里，取同时满足下面几条的、创建最早的那个；都不满足就留空。
  - 不在回收站里；
  - 是页面、库、作品时：上传者建的，或者在它的编辑记录里出现过（正文的作者 `doc_clients`，含行详情里的正文；正文的版本历史 `doc_versions`；作品的版本 `artifact_versions`）；
  - 是库的行时：上面这些，或者上传者写过这一格（库的历史 `db_ops` 里他写的、新值里有这个文件）。行的建者也算（行的 `created_by` 是 `user:<id>` 形式，两种写法都认）。
- 做过没有用设置键记：`access:file_home` 和回填在同一个事务里写；`access:row_file_refs` 改成做完才记（以前一开始就记，中途停了就不再补）。做过的不再做，手动清掉的归属不会被填回去。
- **升级后只有上传者和管理员能读的文件**：没有节点引用的；只有别人的节点引用的（上传者没建过、没编辑过，比如别人把地址贴进了自己的页面）；只有回收站里的节点引用的；
  上传者账号已经没有了的（`created_by` 为空）。处理办法：
  - 管理员在服务器上跑 `open-agent-docs file unowned`，列出这些文件（编号、文件名、上传者、引用它的节点）；确认该归到哪个节点以后
    `open-agent-docs file claim <文件编号> <节点编号>`（`Core::set_file_home`：节点要在、不在回收站里、和文件在同一个工作区；已经有归属的也能改）。命令和服务器读同一个数据目录或数据库。
  - 上传者自己经 HTTP / MCP 把文件写进那个节点也会认领；在网页编辑器里重新粘贴一次会复制一份归到这一页。
  - 写进了 `docs/{zh,en}/api.md`、`deployment.md`。
- 测试：`file_home_backfill_on_upgrade`。造数据以后退回到 M5 之前的样子（归属清空、库格子的引用删掉、两个设置键删掉、迁移版本退回 12），再启动：
  alice 写进自己页面的 → 这一页；alice 写进 bob 的页面（alice 编辑过）→ bob 的页面；carol 把 alice 的文件地址写进自己更早的页面 → 仍归 alice 的页面（alice 把它设成私密以后 carol 读不到）；
  库格子里 alice 自己的行 → 这一行；alice 的文件在 carol 的行里（alice 没写过）→ 空；先写进的页面后来进了回收站 → 跳过，归后面那个还在的；只在回收站里的、没人引用的 → 空；
  再启动一次不重做；`unowned_files` 列出没归属的，`set_file_home` 归过去以后 carol 能读，不能归到回收站里的、别的工作区的、不存在的节点。SQLite、Postgres 都过。
  修之前：carol 写进去的引用领走了文件。
- 改了的旧测试：删掉了 `migration_013_backfills_file_home`（测的是迁移里的旧规则），由上面这个取代。

**复查里没查出问题、留作回归的**：`cross_workspace_files_stay_put`（N7，跨工作区复制、写入）、`unreadable_files_not_adopted_by_cells_or_artifacts`（N8，读不了的人写进库格子、作品不复制、不认领）。

**和约定不一样的地方**

- 树锁比约定多管了删组、改成员角色、移出成员（会改变节点上的角色）；不管的几种见第 1 项。
- 第 4 项多了一条：挪走、拆出时出错一律换成不带编号的 409。
- 第 5 项多改了网页侧栏的 `orphan`（不改的话私密子页挪到最外层以后，看得到它的人侧栏里它还留在“共享给我”下面；挪到列表里没有的上级下面时侧栏里找不到它）。
- 第 7 项的编辑记录多认了正文的版本历史（`doc_versions.created_by`，存版本要能写）；设置键和回填在同一个事务里写，不是“做完再记”两步。

**验收**

| 项 | 命令 | 结果 |
|---|---|---|
| Rust 全量（SQLite） | `cargo test --workspace --no-fail-fast -- --test-threads=4` | 406 过（第一轮 395，加 12 个、删 1 个），18 个默认不跑；之后加的 `comment_errors_hide_page_and_thread_ids` 另跑过 |
| Rust 全量（Postgres） | 同上，加 `OAD_TEST_POSTGRES_URL` | 406 过。第一遍 `m5_security` 的 `search_finds_visible_behind_many_hidden` 等索引超时（见下），重跑整套全过；之后改的 `sec_regress`、`comments`、`m5_security` 另跑过 |
| clippy、格式 | `cargo clippy --workspace --tests`、`cargo fmt --all --check` | 没有警告 |
| JS | 网页单元测试、类型检查；client 类型检查 | 网页 92 过（新加 1 个）；类型检查过 |
| 网页 mock e2e | `pnpm --filter @open-agent-docs/web e2e:mock` | 41 过 |
| 真服务器 e2e | `playwright test -c playwright.artifacts.config.ts`（`OAD_PORT=20001`） | 53 过（第一遍白板第 2 条点连线手柄时拿不到位置、没跑到后面 3 条，单独重跑和整套重跑都过；和这次的改动无关） |
| SDK | `sdks/regen.sh --check` | 重新生成后最新（只有 `page_id` 的说明变了） |
| 竞态 | `restore_and_delete_parent_race_never_leaks` | 修之前 300 轮漏 27 次（`{子页还在回收站: 157, 放到最外层、带着复制来的设置: 116, 放到最外层、没有设置: 27}`）；修之后 0 次（`{87, 213, 0}`） |
| 修之前 | 基于 `88e9927` 只加测试和钩子 | 第二轮 12 个里 10 个失败（N7、N8 两个回归测试本来就过）；后加的评论那条在修之前的代码上也失败 |

`search_finds_visible_behind_many_hidden`（建 2100 页再等索引跟上）在 Postgres 上机器忙时 5 秒等不到索引，`0c777d7` 上也失败过一次，和这次的改动无关
（量过：建页面持不持锁耗时一样，见下）。这个测试里两处等索引改成最多 60 秒（`common` 加了 `eventually_for`），别的测试照旧 5 秒。

性能：拿一次没人占着的树锁约 0.8 微秒。Postgres 上连建 300 页每页约 31 毫秒，建页面时持锁到写完和只在检查时持锁一样（差别在误差里）；
建页面多了一次查成员角色（约 0.35 毫秒，锁外先挡掉不是成员的、锁里再查一次）。升级步骤在第一次启动时扫一遍所有库的行、跑一条回填 `UPDATE`，之后只读一个设置键。

**还剩的风险**

- 树锁只在一个进程里：几个服务器进程连同一个 Postgres（不是支持的部署方式；多租户是一个进程）时互相不串行。
- 同一个工作区里改树结构的操作排队：删、彻底删一大棵子树，导入、从类型新建作品时，同一个工作区的建、移、删要等它做完。改正文、改库的行、读不受影响。
- 第 6 项的作品素材例外（见上）。
- 第 7 项：已经跑过旧迁移 013 的部署（只有没发布的 `artifacts` 分支的构建）里，旧规则回填的归属保留，新的回填只补空着的。要按新规则重来，管理员要先确认没有别的归属是上传、认领时定的。
- 回填按编辑记录认人：上传者在升级前改过的页面都算“编辑过”，哪怕他只改了一个字；比原来按“谁最早引用”窄得多，但不是“文件是为这一页传的”的证明。

### 安全修复（第三轮）

再次复查查出的问题（复查者的利用办法 X1、X1 对照、X2、X3，`sec_review3.rs`）和另外三条，都改成了 `crates/oad-server/tests/sec_regress.rs` 里“第三轮”那一段的反向测试。
修之前跑（基于 `940aedd`，只加了这些测试和测试钩子 `BLOB_DELETE`；第 4 项的钩子那时放在持锁删内容之前）7 个全部失败，修之后全过。
第 1、2、3 项改的是同一块（删除的流程），一个提交；第 4、5 项各一个提交。

**1. 删行接口、撤销加行不走删除的流程（中）**

- 以前：`DELETE /databases/{db}/rows`、`DELETE /databases/{db}/rows/{row}`（网页表格删行走这里）和撤销加行（`POST /databases/{db}/history/undo`）只把行自己标成删除，
  不查 `protected_tops`，行下面的页面（包括别人的私密页）还挂在回收站里的行下面；之后彻底删这一行（手动或到期自动清），`purge_page` 的递归不看 `deleted_at`，把它们一起删掉。
- 现在：
  - 这两条路和删除（`DELETE /pages/{row}`）一样：拿工作区的树锁，锁里重新取库、查权限，先把行下面调用者不能编辑的子树挪出来（`spare_protected`，和 `delete_page` 共用），
    再把行连同下面的其余页面一起放进回收站。存储层 `delete_db_rows`、`undo_db_ops` 和 `delete_page` 共用 `trash_subtree`（一条递归 CTE，`deleted_at`、`trash_root = 行`）。
    撤销删行、撤销“撤销加行”时，连同一起删的页面放回来（`restore_subtree`，和从回收站放回共用）；侧栏收到 `page.deleted` / `page.created`。
  - 撤销只改格子时不拿树锁（行不进出回收站，不改树结构）。
  - “回收站里的行下面挂着没删的页面”不会再出现。
- 纵深防御（两层都做了）：
  - `Storage::purge_page` 的递归只走回收站里的节点（行跟着库，照旧走）；要删的节点下面还挂着没在回收站里的页面时报 `Conflict`，什么也不删。
  - `Core::purge`（手动、到期自动清都经过它）先找出这样的页面（`rescue_live`，第三轮之前删的行留下的），取最上面的挪到最外层，谁能看到、谁能改都不变：
    自己没有设置的，先把原来的有效设置（访问根的一般访问和单子）复制到它身上（`pin_access`，记 `access.changed`，`reason: "purge"`；到期自动清时没有操作人），看得到它的人收到 `page.moved`，记一条 warn 日志。
    没有按“调用者能不能编辑”拆：这些页面没人删过，彻底删除不该替任何人删它们。
- 测试（修之前都失败）：
  - `rows_api_delete_takes_pages_under_row`（X1）：库的编辑者 bob 经删行接口删一行（批量、单行各一次），行下面 carol 的私密页（bob 看不到）挪到库的上级下面、没进回收站；
    行下面 bob 能编辑的页面跟着进回收站，从回收站放回行时一起回来；到期自动清以后私密页还在。修之前：私密页的上级还是那一行。
  - `undo_add_row_takes_pages_under_row`（X2）：撤销加行同上；库在最外层时私密页挪到最外层；撤销这次撤销，跟着行进回收站的页面一起回来。修之前：私密页的上级还是那一行。
  - `purge_spares_live_pages_under_trashed_row`（X1 对照，造第三轮之前的数据）：直接改库造出“行在回收站里、下面的页面没删”，手动彻底删、到期自动清都不删它们，挪到最外层，
    carol 的私密页照旧只有 carol 看得到，没有自己设置的页面复制了库的设置。修之前：“没在回收站里的页面被彻底删了”。

**2. 挪出来的子树原来的上级不能用了，删除总是 409（低）**

- 以前：删除时把不能编辑的子树挪到被删节点原来的上级下面；上级在回收站里（比如 X3：挂在回收站里的行下面的页面）时 `move_page` 一直失败，`conceal` 成 409“页面树刚被改过，请重试”。
  有没有私密子页回的不一样（409 和 200），等于告诉删的人“下面有我看不到的东西”，这一页也永远删不掉，叫人重试也没用。
- 现在（`spare_dest`）：目标上级不在、在回收站里、或者不在同一个工作区，就放到最外层。挪出来的子树最上面的节点一定有自己的设置（第二轮第 2 项的推论），
  `spare_protected` 里加了 `debug_assert!` 查这一点（发布版记 error 日志）；挪的时候仍然经过 `move_keeping_access`：万一没有设置、挪过去访问会变，先复制原来的有效设置，不会因此让更多人看到。
- 新的删除路径下，这样的页面会跟着行进回收站，本身就删不到了（404）。
- 测试：`trashed_row_child_delete_is_not_an_oracle`（X3）：照第三轮之前的做法造出数据，bob 删 X（下面有 carol 的私密子页）和 X2（没有），两个都是 200，
  返回里没有私密子页的编号，私密子页挪到最外层、有自己的设置；新做法删的行下面的 X、X2 回的一样（跟着行进了回收站，都是 404）。修之前：409 和 200。

**3. 删行时挪出来的子树放在库下面（低）**

- 以前：`DELETE /pages/{row}` 把行下面受保护的子树挪到“原来的上级”也就是库下面。库下面不是行的页面，表格不显示，侧栏也不显示（侧栏不展开库），它的主人找不到它。
- 现在：删的是一行（三条路都一样），挪到库的上级下面；库在最外层就放到最外层（同时套用第 2 项：库的上级不能用了也放到最外层）。
- 网页不用改：侧栏收到 `page.moved` 时由 `movedPage` 处理（第二轮第 5 项），新上级在列表里或者是最外层就直接合并，不在就重新拉一遍列表；返回的形状没变。
- 测试：`deleting_row_moves_protected_pages_beside_database`：删的 bob 收到的返回里没有私密页的编号；carol 收到 `page.moved`（`parent_id` 是库的上级，库在最外层的是 `null`），列表里它在新的上级下面、不是 `orphan`。修之前：上级是库。

**4. 彻底删除持着树锁删文件存储里的内容（中低）**

- 以前：`purge()` 在树锁里一份一份删内容（原文件加 6 个缩略图，每份 7 次请求；作品可能有上万份），整个工作区的建、移、删、改访问设置都要等。
- 现在：
  - `purge()` 只做库里的部分（`purge_page` 的事务、关掉打开着的页面、`hub.discard`），返回要删的内容；`DELETE /trash/{id}` 放开树锁以后起后台任务删，请求不等；
    到期自动清本来就在后台，每一项放开锁以后接着删，不另起任务。
  - 内容按哈希共用（复制的文件、重新上传的同样内容、别的工作区的同样内容都是同一份），删之前要再查一次：`Media` 加了按哈希分的 64 把锁，
    写进来（`Media::store`、作品和类型的 `store_file`）和删掉（`Media::delete_unused`）在同一把锁里；删之前在锁里查 `Storage::blob_unused`
    （`blobs` 表里没有，文件、转存图片、作品版本、类型也都不引用），又有人用了就留着。`store_file` 写进文件存储以后马上记进 `blobs` 表（以前要等作品的事务）。
  - 卸载类型也改成经过 `delete_unused`（以前直接删）。
  - `Core.pauses` 改成 `Arc`（后台任务也用），加测试钩子 `BLOB_DELETE`（库里删完、删内容之前）。
- 测试：`purge_deletes_blobs_outside_tree_lock`：钩子停在删内容之前，这时建页面 2 秒内做完、彻底删的请求已经回了 204；再传一份同样的内容（共用同一份），放开钩子以后
  没人用的那份删了，又有人用的那份留着、读得出来。修之前：建页面等不到（“删内容的时候树锁已经放开了”超时）。

**5. 拿树锁之前不查是不是成员（信息）**

- `set_access`、`delete_page`、`restore_trash`、`purge_trash` 改用 `tree_lock_member`：拿锁之前查节点在不在、调用者是不是它所在工作区的成员，
  不是就马上报和不存在一样的 404（“页面 {id} 不存在”，编号是调用者自己给的），不在别人的树锁上排队。完整的检查（节点上的角色）照旧在锁里做。到期自动清没有调用者，照旧用 `tree_lock_for`。
- 删组、加减组员、改成员角色：锁外本来就查了（不是管理员不排队）。锁里再查一遍很简单，就加上了：删组、加减组员在锁里重新取组、再查管理员；
  改成员角色在锁里再查一遍，用锁里的角色判断（等锁时被降了角色就按新的算）。
- 测试：`tree_lock_waits_only_for_members`：测试拿着 w2 的树锁，不是 w2 成员的 bob 改访问设置、删除、放回、彻底删除都 2 秒内拿到 404，正文和不存在的编号一样（编号换成占位后比较）。
  修之前：“改访问设置：不是成员也在别的工作区的树锁上排队”。

**和约定不一样的地方**

- 第 1 项的纵深防御两样都做了（`purge_page` 只走回收站里的、`Core::purge` 先救出没删的），救出来的放到最外层，没有按 `protected_tops` 拆：没人删过它们。
- 第 2 项“上级不能用”的判断多算了一种：目标在别的工作区（正常不会有）。
- 第 4 项多了按哈希的锁和 `store_file` 马上记 `blobs` 表，卸载类型也走 `delete_unused`；手动彻底删在后台删，到期自动清在当前任务里放开锁以后删。
- 第 5 项把组和成员角色的锁里复查也做了。
- 彻底删除时挪到最外层的受保护节点也改成经过 `move_keeping_access`（以前直接 `move_page`；它们有自己的设置，正常不会多复制）。
- `purge_page` 的新报错补了英文（`i18n_tables`）；`docs/m6-contract.md` 的升级说明加了这次的行为变化和 `Storage` 的变化。

**行为变化**

- 表格里删行、`DELETE /databases/{db}/rows`、撤销加行：行下面的页面跟着行进回收站（以前留在原地），放回、撤销时一起回来。删的人不能编辑的挪出来。
- 删一行时保护下来的页面放到库的上级下面（以前放在库下面）；原来的上级不能用了放到最外层（以前 409）。
- 彻底删除只删回收站里的；没在回收站里的挪到最外层，可能记一条 `access.changed`（`reason: "purge"`）。
- 彻底删除返回时，文件存储里的内容可能还没删（后台在删）。
- `Storage`（嵌入 `oad-core` 自己实现存储的人）：新增 `db_op_added_rows`、`blob_unused`；`delete_db_rows` 返回 `(seq, 进了回收站的页面)`，`undo_db_ops` 返回 `DbUndo`；
  `purge_page` 只删回收站里的，下面还有没删的页面时报 `Conflict`。HTTP 接口、SDK 没变（`sdks/regen.sh --check` 不用跑）。
- `docs/{zh,en}/api.md` 加了“删除和回收站”一节。

**验收**

| 项 | 命令 | 结果 |
|---|---|---|
| 修之前 | 基于 `940aedd` 只加这 7 个测试和钩子 | 7 个全部失败（原因见各条） |
| Rust 全量（SQLite） | `cargo test --workspace --no-fail-fast -- --test-threads=4` | 414 过（第二轮 407，加 7 个），18 个默认不跑 |
| Rust 全量（Postgres） | 同上，加 `OAD_TEST_POSTGRES_URL` | 413 过，1 个超时（见下）；`sec_regress` 在 Postgres 上整套重跑，33 个全过 |
| clippy、格式 | `cargo clippy --workspace --all-targets -- -D warnings`、`cargo fmt --all --check` | 没有警告 |
| JS、SDK | —— | 没改网页、client，接口没变，没跑 |

超时的是第二轮的 `file_home_backfill_on_upgrade`：在 Postgres 上等索引记下引用，5 秒等不到。第 4 项改完以后跑 `sec_regress` 时也出现过一次，单跑、整套重跑都过。
等的是索引器（这次没改），超时出现在造数据之后、删除之前。量过这一步平时约 1 秒（索引的 1 秒防抖）；失败的两次，机器 15 分钟负载约 11（8 核，和别的任务共用）。没有改这个测试的等待时间。

**还剩的风险**

- 内容的锁只在一个进程里（同树锁）。同一进程里还剩一个很窄的窗口：作品上传在“看到 `blobs` 表里已经有这份内容、不再写”之后，彻底删除的事务删掉了这一行、后台又在作品的事务提交之前查完删掉了内容，
  作品就引用了一份不存在的内容。上传文件不会这样（`files.hash` 有外键，建文件会失败，重传就好）。第三轮之前这个窗口也在（而且更宽：别的工作区不拿同一把树锁）。
- 后台删内容时进程退出，这些内容留在文件存储里（多占空间，不丢数据）；没有补删。生成缩略图和删内容交错时也可能留下没用的缩略图（以前就有）。
- 第三轮之前删的行：行下面没删的页面要等彻底删这一行时才挪到最外层，在这之前还挂在回收站里的行下面。没有做一次性的迁移去挪它们。
- 撤销加行、删行现在会挪动别人的页面（挪到库的上级下面）并发 `page.moved`，和删除一样；挪不动时（存储报错）整次删除失败，回不带编号的 409。
- 拿树锁前查成员多一次查询（约 0.35 毫秒，同建页面）。

### 单进程

**为什么**：第二、三轮的树锁（`Core::tree_lock`）和内容的锁（`Media` 按哈希的 64 把）都在进程的内存里。同一个库还有别的只在本进程有效的东西：
同步中心里打开着的文档、数据目录里的搜索索引、访问索引的缓存、SSE 事件。两个服务器进程连同一个库时它们互相看不见，
这两轮挡住的竞争会重新出现（私密页漏出去、刚重传的内容被删）。不把这些锁做成跨进程的：**一个数据库只支持一个服务器进程**，启动时强制。

**强制的办法**（`oad_core::storage::instance`，打开存储时做，在升级表结构之前）：

- SQLite：数据目录（`oad.db` 所在的目录）里 `.lock` 文件上的独占文件锁（`File::try_lock`）。跟着文件句柄，放在写线程里，
  排着的写做完、连接关掉才放；进程退出时系统自动放。
- Postgres：一条池子外的连接拿着会话级的 advisory 锁 `pg_try_advisory_lock(hashtext('oad-instance'), hashtext(current_schema()))`。
  advisory 锁本来按库分，所以是“库 + schema”；多租户时每个租户的 `t_<租户>` 各一把，在建这个租户的 `Core` 时拿（建租户的锁改成按租户分，一个租户等锁不挡别的租户）。
  两个 int4 的键和写事务的 `pg_advisory_xact_lock(hashtext(current_schema()))`（一个 bigint）是 Postgres 里分开的两个空间
  （`pg_locks.objsubid` 分别是 2 和 1），不会互相挡（`storage_pg.rs` 的 `instance_lock` 里验证了）。
- 被占着：每 0.2 秒再试一次，最多等 30 秒（重启时旧进程可能还没退干净）；等过 1 秒打一条 warn 日志，之后每 5 秒一条；还拿不到就报错、不启动：
  - SQLite：`另一个服务器进程正在用这个数据目录（<绝对路径>）。一个数据库只支持一个服务器进程：先停掉另一个进程再启动`
  - Postgres：`另一个服务器进程正在用这个数据库（库 <库名>，schema <schema>）。一个数据库只支持一个服务器进程：先停掉另一个进程再启动`（不带地址、密码）
  - 英文在 `i18n` 的表里。错误码 `instance_locked`。
- 存储关掉（`Core` 和存储都放掉）时放锁。Postgres 的锁连接在放掉时等解锁做完（最多 2 秒），同一个进程里关掉再开不用等。
  Node、Python 绑定关服务器时整个运行时收掉，锁跟着放。
- Postgres 拿着锁的连接断了（库重启、网络断、被 `pg_terminate_backend`），锁就没了。每 5 秒查一次（`pg_locks` 里这条连接还拿着没有；
  这条连接开了 TCP keepalive，网络断了大约半分钟内查询会报错）。发现没了：记 error 日志，**这个进程从此不再写**（写事务报 503
  `instance_lock_lost`），不重新拿：断开期间别的进程可能拿到过锁、改过库，这个进程内存里的文档和索引就旧了，接着写会盖掉别人写的；
  重启进程会从库里重建。命令行的 `serve` 看到锁丢了就退出（退出码 1），交给守护进程重启，重启时照常等锁。
  进程内的服务器（Node、Python）不退出，只是写失败，要宿主重启它。从断开到发现之间（最多约 5 秒）的写不受保护。

**命令行的规则**：`user add`、`file unowned`、`file claim` 是一次性命令，**不等锁**，服务器在跑时也能用：

- 只开存储，不开 `Core`（不起同步中心、搜索、投 webhook、清回收站；以前开 `Core` 会和服务器一起投 webhook）。
  只读写服务器每次都从库里取的数据（用户、工作区成员、文件的归属；这些都不缓存），不碰页面树和文件内容，所以和服务器同时跑是安全的。
- 锁只试一次（`InstanceLock::Shared`）：拿到了（没有服务器在跑）就拿着直到命令结束，需要时照常升级表结构；
  拿不到（服务器在跑）照样做，但不升级表结构，库的版本和程序不一样时报错
  `服务器进程正在用这个数据库，库的表结构是第 <n> 版，这个程序要第 <m> 版：用和服务器同一个版本的程序运行这个命令，或者先停掉服务器`（错误码 `instance_version`）。
- `file unowned`、`file claim` 先做一遍升级时回填文件归属的一次性步骤（服务器做过就什么也不做），和以前开 `Core` 时一样。

**部署上的影响**：不能两个进程同时连一个库做滚动更新（新的会等 30 秒后启动失败），要先停旧的再起新的（Kubernetes 用 `Recreate`）；
多副本、负载均衡到同一个库不支持。`docs/{zh,en}` 的部署说明另外补。
（后来加了可选的集群模式：别的节点把连接转给主节点，同一时刻仍然只有一个进程开着 `Core`，这一节照旧成立。见 `oad_core::storage::cluster`。）

**还剩的风险**：

- 锁文件被删掉（`rm data/.lock`）时，新进程会建一个新文件拿到锁，挡不住。网络文件系统（NFS、SMB）、宿主和容器之间挂载的目录上，文件锁可能不可靠。
- Postgres 经 pgbouncer 的事务池连时，会话级的锁不跟着会话走，挡不住（准备好的语句本来也要求会话池）。
- 多租户的 Postgres 每个用到的租户多一条一直开着的连接；`hashtext` 是 32 位的，两个租户的 schema 名撞上时后一个起不来，报“另一个服务器进程正在用”（N 个租户约 N²/2³³：100 个约百万分之一，1000 个约万分之一）。
- 拿着锁的连接断开以后、被查到以前（最多约 5 秒）的写没有锁保护。
- Postgres 模式下不锁数据目录（里面是搜索索引，不用 S3 时还有上传的文件内容）：两个进程连不同的库、却用同一个数据目录，这把锁挡不住。
