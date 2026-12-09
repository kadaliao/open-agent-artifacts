# 访问控制和团队

[English](../en/access.md) · [文档目录](README.md)

一个工作区交给几十个人和几个 Agent 一起用时要管的事：每一页谁能看、谁能改；用户组；用公司账号登录（SSO）；谁做了什么（审计日志）；
工作区级的安全设置。这些都在 0.5.0 加入。

## 概念

- **节点**：页面、数据库、作品，也就是页面树上的每一项。数据库的行跟着自己的库，不能单独设。
- **节点角色**，从低到高：

  | 角色 | 网页上叫 | 能做什么 |
  | --- | --- | --- |
  | `viewer` | 可查看 | 看、评论、使用作品（投票、填表这类按作品自己的规则） |
  | `editor` | 可编辑 | 再加上改内容、建子页面、移动、放进回收站 |
  | `full` | 完全控制 | 再加上改“谁能访问”、建和撤销公开链接 |

- **一般访问**：工作区成员凭工作区角色能拿到什么。
  - `workspace`（默认，网页上叫“工作区成员”）：按工作区角色。查看者是 `viewer`；编辑者、管理员、所有者是 `full`。
    Agent 按它的权限：`read` 是 `viewer`，`write` 是 `editor`，`admin` 是 `full`。
  - `view`（“工作区成员，只能看”）：成员最多 `viewer`。
  - `none`（“仅指定的人”）：成员什么都拿不到，只有下面单子上的人、Agent、组能进。
- **授权单子**：给本工作区的某个人、某个 Agent 或某个组一个角色。授权可以高过工作区角色，比如工作区的查看者在某一页被授了
  `editor`，就能改这一页。
- **继承**：节点默认跟着上级走。单独设置以后，这份设置**整个取代**上级的，不和上级的合起来算。算一个节点的权限时从它往上找，
  第一个有单独设置的节点叫“访问根”，用它的设置；一直找到顶都没有，就是 `workspace`、单子是空的。
- **有效角色**：一般访问给的、单子上给本人的、单子上给他所在组的，取最大的那个。Agent 再按权限封顶：`read` 的 Agent 不管被授什么都只是
  `viewer`，`write` 的最多 `editor`。
- **管理员兜底**：工作区的所有者和管理员对每个节点都是 `full`，包括 `none` 的节点，被锁住的页面总有人能救回来。
  管理员只靠这一条打开别人设成私有的节点时，审计日志里记一条 `admin.private_access`（同一个人、同一个节点一天一条）。
- **不能把自己锁在外面**：改“谁能访问”要 `full`；改完以后自己必须还是 `full`，否则拒绝（`400 would_lock_out`）。管理员不受这条限制。
  第一次单独设置时，服务器自动把操作的人以 `full` 加进单子。

## 在网页上设

页面、数据库、作品顶栏的 **分享** → **谁能访问**：

1. 点 **单独设置**（之前显示的是“继承自 ‹上级›”或“用工作区的默认设置”）；
2. **一般访问**选“工作区成员”“工作区成员，只能看”或“仅指定的人”；
3. 在 **添加成员、Agent 或组** 里搜名字，选角色（可查看、可编辑、完全控制）。

**恢复继承**把单独的设置去掉，跟着上级走。只有 `full` 的人看得到这些开关；别人只看得到现在的设置。
公开链接在同一个对话框的下半部分，建和撤销都要 `full`。

页面设成“仅指定的人”时，在评论里 @ 一个不在单子上的人或 Agent，评论框会提示他看不到这一页；照样能发，但他不会收到通知。

上级看不到、自己看得到的页面（别人把一个子页单独授权给你），出现在侧栏的 **共享给我** 下面。

## 没有权限时会怎样

- **看不到的和不存在一样**：凡是带节点编号的接口（`/pages/{id}/…`、`/databases/{id}/…`、`/artifacts/{id}/…`、行、评论、版本、导出、
  同步、作品内容、MCP 工具）一律回 `404 not_found`，不透露这个节点在不在。能看不能写的照旧回 `403 forbidden`。
- **列表里没有它**：页面列表、搜索、事件流、通知、回收站、作品库都只列看得到的。数据库的关联列指到看不到的库时，格子里显示“无权查看”，
  按它筛选、排序、分组、汇总都当那个库不存在。
- **正打开着的会被断开**：权限收回后，正在编辑这一页、正在看这个作品的人 2 秒内被断开，网页显示“这一页不存在，或你已没有权限”。
  已经发出去的作品内容地址，下一个请求就打不开了。
- **文件**跟着它的归属节点：能看到归属节点的人、上传的人、管理员能读。复制、粘贴到别的页面时自动复制一份，
  详见 [HTTP 接口 · 文件的读权限](api.md#文件的读权限)。已经签发的签名地址照旧到期才失效。
- **移动和删除**：
  - 一个没有单独设置的节点，移到访问根不同的地方（移过去以后能看到它的人会变）要对它有 `full`，否则 `403 access_would_change`。
    有单独设置的节点只要目标处的编辑权限（它的访问不变）。
  - 删除、彻底删除只动自己能编辑的部分：子树里改不了的节点留下来（挪到被删节点原来的上级下面，删的是行就挪到库的上级下面，
    那个上级也不在了就放到最外层；或者在回收站里单独成一项）。删行时行下面的页面跟着进回收站。见[接口 · 删除和回收站](api.md#删除和回收站)。
  - 从回收站放回、原来的上级已经不在时，它带着原来生效的访问设置放到最外层，不会因此变得谁都能看。
- **公开链接**：带子页面的分享里，有单独访问设置的子孙不在分享范围内。分享页上指向范围外的提及、链接卡片不显示标题。
  带子页面的分享，公开页左边列出范围里的页面树。分享出去的库在公开页上列出**全部视图**（表格、看板、日历、画廊、列表），
  点标签就能切换，所以任何一个视图里显示的行和列访客都看得到。在视图里隐藏列、筛掉行只是显示设置，不是权限：
  不想让公开链接看到的内容，放进另一个库，或者给那个库（或它的上级页面）单独设访问权限，让它不在分享范围里。

## 接口

```sh
# 读：能看的人都能读
curl -H "Authorization: Bearer $TOKEN" https://docs.example.com/api/v1/pages/<页面 id>/access
```

```json
{ "inherit": true, "root": null, "general": "workspace",
  "grants": [{ "type": "user", "id": "…", "name": "Claude", "kind": "agent", "role": "editor" },
             { "type": "group", "id": "…", "name": "设计组", "members": 5, "role": "viewer" }],
  "my_role": "full", "can_manage": true }
```

`root` 是访问根的编号（继承时 `general`、`grants` 是访问根的设置；一直到顶都没有设置时是 `null`）。

```sh
# 改：要 full。只给设计组编辑权限，别的成员看不到
curl -X PUT -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"inherit": false, "general": "none", "grants": [{"type": "group", "id": "<组 id>", "role": "editor"}]}' \
  https://docs.example.com/api/v1/pages/<页面 id>/access
# 恢复继承
curl -X PUT -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"inherit": true}' https://docs.example.com/api/v1/pages/<页面 id>/access
```

- `grants` 里的 `type` 是 `user`、`agent` 或 `group`（Agent 写 `user` 也行，读回来是 `type: "user", kind: "agent"`）。
  `PUT` 时不给 `grants` 就是空单子。回的是和 `GET` 一样的完整设置。
- 页面列表和 `GET /pages/{id}` 里每一页多了 `access`（访问根的一般访问）、`my_role`，上级看不到时还有 `orphan: true`。
- MCP：`get_access(page_id)`、`set_access(page_id, inherit?, general?, grants?)`（不给的项保持现在的）、`list_groups`。
- SDK：`pages.access.get` / `pages.access.set`、`groups.*`（各语言的写法见 [SDK](sdks.md#接口对照表)）。

## 用户组

**设置 → 用户组**（只有所有者、管理员看得到）：建组，加减成员（人或 Agent），填 SSO 组名。
组建好以后就能在“谁能访问”里授权给整个组。删组时，授权单子里的这个组一起删掉。

| 方法 路径 | 谁能调 | 说明 |
| --- | --- | --- |
| `GET /workspaces/{ws}/groups` | 成员 | `{ groups: [{ id, name, about, external, members }] }`，`members` 是人数 |
| `GET /groups/{id}` | 成员 | 同上，`members` 是组员数组 `[{ id, name, kind, email?, avatar? }]` |
| `POST /workspaces/{ws}/groups` | 管理员 | `{ name, about?, external? }`；重名 `409 name_taken` |
| `PATCH /groups/{id}` | 管理员 | 改 `name`、`about`、`external`（`external: null` 清掉） |
| `DELETE /groups/{id}` | 管理员 | 删组 |
| `PUT` / `DELETE /groups/{id}/members/{user_id}` | 管理员 | 加、减组员（要是工作区成员） |

`external` 是 SSO 那边的组名：配了组同步（下面）时，登录的人按它自动进出这个组。

## SSO

`local` 登录方式下可以再接一个 OIDC 提供方（Okta、Azure AD、Keycloak、Google Workspace……），登录页多一个按钮，和密码登录并存。
变量的完整列表见[配置 · SSO](configuration.md#ssooidc)。最少要这几个：

```sh
OAA_PUBLIC_URL=https://docs.example.com
OAA_OIDC_ISSUER=https://login.example.com/realms/acme
OAA_OIDC_CLIENT_ID=open-agent-artifacts
OAA_OIDC_CLIENT_SECRET=…                 # 不给就是公开客户端，只靠 PKCE
OAA_OIDC_ALLOWED_DOMAINS=example.com
```

在提供方那边登记的回调地址是 `<OAA_PUBLIC_URL>/api/v1/auth/oidc/callback`（没配 `OAA_PUBLIC_URL` 时用请求的地址）。

- **账号怎么对上**：先按提供方的 `iss` + `sub` 找；找不到，再按邮箱找已有账号——要提供方验证过这个邮箱，而且配了
  `OAA_OIDC_ALLOWED_DOMAINS`（邮箱在里面）或者设了 `OAA_OIDC_TRUST_EMAIL=1`；否则回 `account_conflict`，不另建同邮箱的账号。
  还找不到就新建（`OAA_SIGNUP=off` 时不建，回 `signup_closed`；`invite` 和 `open` 都建，SSO 的人不用邀请）。
- **第一次登录**：新建的账号自动加入默认工作区，角色是 `OAA_OIDC_DEFAULT_ROLE`（默认 `editor`；`none` 不自动加入，等邀请）。
  工作区里还没有别的人时，第一个用 SSO 登录的人是所有者。
- **组同步**：设 `OAA_OIDC_GROUPS_CLAIM=groups` 后，每次登录按这个 claim 同步：claim 里有、组的 SSO 组名完全一样（分大小写）就加进去，
  没有就移出。只动填了 SSO 组名的组，别的组照旧手工管。
- **只用 SSO**：`OAA_OIDC_ONLY=1` 时登录页只显示 SSO 按钮；万一提供方出问题，`/login?password=1` 还能用密码登录。
- 失败时回到登录页并显示原因（state 过期、域名不允许、邮箱没验证……），不显示提供方的原始报错。
- 已知问题：Azure AD 不给 `email_verified`，配了允许的域名就登不进来。

> [!WARNING]
> 没配 `OAA_OIDC_ALLOWED_DOMAINS`、注册又没关时，任何能在提供方登录的人都能进来（第一次登录就建账号），启动日志会提醒。
> 用公共提供方（比如 Google）时一定要配允许的域名。

## 审计日志

**设置 → 审计日志**（只有所有者、管理员看得到）：时间、谁、做了什么、对象、IP，能按动作、按人筛选，能导出 CSV。

记下来的动作：

| 类 | 动作 |
| --- | --- |
| 登录 | `auth.login`、`auth.login_failed`（只记邮箱哈希的前 8 位，不记密码和完整邮箱）、`auth.password_changed` |
| 成员和邀请 | `member.joined`、`member.role_changed`、`member.removed`、`invite.created`、`invite.revoked` |
| Agent | `agent.created`、`agent.updated`、`agent.token_rotated`、`agent.revoked` |
| 组和权限 | `group.created`、`group.updated`、`group.deleted`、`group.member_added`、`group.member_removed`、`access.changed`（前后的设置） |
| 分享 | `share.created`、`share.updated`、`share.revoked`（不记链接本身） |
| 页面 | `page.trashed`、`page.restored`、`page.purged` |
| 类型 | `type.installed`、`type.uninstalled` |
| 设置和导出 | `settings.changed`（只记改了哪几项，不记值）、`workspace.updated`、`workspace.exported` |
| 管理员 | `admin.private_access`（管理员只凭管理员身份打开了私有的节点） |

普通的内容编辑不记，那些在版本历史里。写审计失败不会让原来的操作失败。

```sh
# 最近 50 条登录相关的（action 以 * 结尾按前缀匹配）
curl -H "Authorization: Bearer $TOKEN" 'https://docs.example.com/api/v1/workspaces/<工作区 id>/audit?action=auth.*&limit=50'
# → { "items": [{ id, at, actor_id, actor_name, actor_kind, action, target_type, target_id, target_name, detail, ip, user_agent }], "next_cursor": … }
# 导出 CSV（参数一样，不给 limit 就是全部）
curl -H "Authorization: Bearer $TOKEN" -o audit.csv 'https://docs.example.com/api/v1/workspaces/<工作区 id>/audit.csv'
```

- 筛选参数：`action`（完全匹配，或以 `*` 结尾按前缀）、`actor`（人或 Agent 的编号）、`target`（对象编号）；翻页用 `cursor`。
- 只有人类的所有者、管理员能调；编辑者、查看者、Agent 都是 403。
- 默认留 365 天（`OAA_AUDIT_DAYS`，`0` 一直留着）。
- 放在反向代理后面时设 `OAA_TRUSTED_PROXIES`，不然记下的 IP 是代理的地址（见[部署](deployment.md#反向代理)）。

## 管理员设置

**设置 → 安全与集成**（只有所有者、管理员看得到），按工作区设，改了马上生效，每次改动记 `settings.changed`：

- **作品能加载的外部来源**（内容 CSP 白名单）：不设时用服务器的 `OAA_CONTENT_CSP_SOURCES`；设了就整个换掉。
  每一项只能是 `https://主机[:端口]`、`https://*.主机`，或 `http://localhost[:端口]` / `http://127.0.0.1[:端口]`；`*`、`data:`、
  `'unsafe-…'` 这类都不收，最多 50 项。留空列表表示一个都不许。
- **模型**（作品的 `sample` 能力）：开关、接口地址、模型名、key。不设的项用服务器的 `OAA_LLM_*`。
  key 只能写不能读（界面和接口只告诉你设没设）；它明文存在数据库里，**数据库备份里有它**。换了接口地址时，服务器的 `OAA_LLM_API_KEY` 不会发给新地址。
- **谁能装类型**：只有管理员（默认），或者编辑者也可以。Agent 总是不能装。

```sh
curl -X PATCH -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"content_csp_sources": ["https://cdn.jsdelivr.net", "https://*.example.com"], "types_install": "editors"}' \
  https://docs.example.com/api/v1/workspaces/<工作区 id>/settings
```

`GET` / `PATCH /workspaces/{ws}/settings` 回完整的设置：`content_csp_sources`（`null` 是用服务器默认）、`content_csp_default`、
`sample`（`enabled`、`base_url`、`model`、`api_key_set`、`rate`，是合上环境变量以后实际生效的）、`types_install`。
`PATCH` 只改给了的项；`sample` 里某一项给 `null` 或 `""` 表示回到环境变量。
