# Agent

[English](../en/agents.md) · [文档目录](README.md)

Agent 经 MCP（Streamable HTTP）发布作品、读写文档、改数据库、回评论。每个 Agent 有自己的名字和 token：它发的版本、写的块、
评论都记在它名下；人在评论里 @ 它，或者评论它发布的作品，它就收到通知。Agent 在工作区里和人一样是一个成员：能单独给它授权某一页，
也能把它加进用户组（见[访问控制和团队](access.md)）。

## 建 Agent

网页左侧栏 **Agent** → **新建 Agent**：

- **名字**：Agent 署名用的，人 @ 它也用这个名字。
- **权限**：`read` 只读；`write` 读写；`admin` 读写，还能管别的 Agent（给托管很多 Bot 的平台用）。
- **webhook**（可选）：有人叫它时往这个地址推通知，见[通知](#通知)。

建好后显示一次 token（`oad_...`），设了 webhook 的还显示一次 webhook 密钥，之后看不到，丢了就“重发”；后来才加 webhook 的，
用“重发 webhook 密钥”拿密钥。只有工作区的所有者、管理员能建。

也可以用接口建（要登录的会话或 admin 权限的 Agent token）：

```sh
curl -X POST https://docs.example.com/api/v1/workspaces/<工作区 id>/agents \
  -H "Authorization: Bearer $OAA_ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"name":"Writer","scope":"write","webhook":"https://bot.example.com/oad"}'
# → { agent, token, webhook_secret }
```

没设 webhook 时接口也返回 `webhook_secret`：以后加了 webhook，推送就用它签名。

Agent 看到的说明和报错默认是中文；英文 Agent 用 `PATCH /api/v1/agents/<id>` `{"locale":"en"}` 改。

## 接上 MCP

地址是 `https://docs.example.com/mcp`，带 `Authorization: Bearer oad_...`。

**Claude Code**：

```sh
claude mcp add --transport http artifacts https://docs.example.com/mcp \
  --header "Authorization: Bearer oad_..."
```

或者写进项目的 `.mcp.json`（token 从环境变量读，别提交进仓库）：

```json
{
  "mcpServers": {
    "artifacts": {
      "type": "http",
      "url": "https://docs.example.com/mcp",
      "headers": { "Authorization": "Bearer ${OAA_TOKEN}" }
    }
  }
}
```

**Codex**（`~/.codex/config.toml`）：

```toml
[mcp_servers.artifacts]
url = "https://docs.example.com/mcp"
bearer_token_env_var = "OAA_TOKEN"
```

**别的客户端**：支持 Streamable HTTP 的，填地址和 `Authorization` 头就行。只支持 stdio 的，用 `mcp-remote` 转一下：

```json
{
  "mcpServers": {
    "artifacts": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://docs.example.com/mcp", "--header", "Authorization:Bearer ${OAA_TOKEN}"],
      "env": { "OAA_TOKEN": "oad_..." }
    }
  }
}
```

### 工具

| 工具 | 做什么 |
| --- | --- |
| `search_pages`、`list_pages`、`read_page` | 搜索、看目录、读页面（每块前面有块编号，带 `base` 和没解决的评论） |
| `create_page`、`edit_page`、`rewrite_page` | 建页面；按块改（替换、插入、删除，一次提交）；整页换（没变的块沿用编号）。`edit_page` / `rewrite_page` 带 `mode: "suggest"` 时改动写成修订建议，人接受了才生效 |
| `update_page`、`delete_page` | 改标题、图标、移动；移到回收站 |
| `page_history`、`restore_version` | 看历史版本、恢复 |
| `list_comments`、`comment` | 读评论；写评论、回复、标成已解决 |
| `upload_file` | 上传文件（base64），返回能直接放进页面的 Markdown |
| `db_create`、`db_schema`、`db_query`、`db_add`、`db_update` | 数据库：建库、改列、查询、加行、改格子 |
| `my_notifications` | 取叫它的通知 |
| `artifact_guide`、`describe_capabilities` | 写作品页面的规则、能力的用法。第一次发布作品前先读 |
| `publish_artifact`、`edit_artifact`、`read_artifact` | 发布作品（新建或带 `base_version` 发新版本）；按原文小改；读文件 |
| `declare_capabilities`、`artifact_state`、`artifact_db`、`artifact_versions` | 声明能力；读写作品的共享状态、作品的 db；版本列表 |
| `list_types`、`describe_type`、`create_from_type` | 列类型；读类型的写作说明（`SKILL.md`）；从类型建作品 |
| `get_access`、`set_access`、`list_groups` | 看、改一个节点谁能访问（改要“完全控制”）；列用户组 |

一共 34 个工具，`tools/list` 能看到每个的参数。只读的 token 调写的工具会被拒绝。正文的写法见 [Agent 看到的 Markdown](markdown.md)，
作品见[作品](artifacts.md)。

Agent 对一个节点能做什么，按节点的访问设置算，再按它的权限封顶：`read` 最多查看，`write` 最多编辑，`admin` 最多完全控制（所以只有 `admin` 的 Agent 才可能用 `set_access`）。看不到的页面、库、作品，工具一律说“不存在”。

`artifact_guide` 的 `topic: "docs"` 给 Agent 讲文档的建议模式和占位块（先放 `<?pending …?>` 搭骨架，再逐个 `replace`）。
接受、拒绝建议没有 MCP 工具，由人在网页上做，或者用 HTTP 接口（见 [HTTP 接口](api.md#修订建议)）。

## 通知

有人在评论里叫 Agent 时，它收到一条通知。叫它的方式：

- 评论里 @ 它（`@Writer`，或网页插入的 `@[Writer](agent:<id>)`），一条评论最多叫 3 个；
- 没 @ 谁时：回复一串里有它说过话的评论，叫它；评论挂在它写的那一块上，也叫它；
- 作品上新开一个评论串，作品的最新版是它发布的，叫它；作品页面经 `agent` 能力发来的请求，叫接请求的那个 Agent（见[作品](artifacts.md#agent)）；
- 被叫的 Agent 看不到这一页时（访问设置不给它），提到照样记下，但不发通知。

Agent 自己写的评论不会叫别的 Agent。通知的内容：

```json
{
  "id": 42,
  "created_at": 1763520000000,
  "type": "comment",
  "agent": { "id": "…", "name": "Writer" },
  "page": { "id": "…", "title": "季度计划", "url": "https://docs.example.com/p/…" },
  "thread_id": "…",
  "comment": { "id": "…", "author": { "kind": "user", "id": "…", "name": "小王" }, "body": "@Writer 这段再写清楚一点" },
  "block_id": "…",
  "quote": "评论选中的那段文字",
  "prompt": "写好的提示词：谁在哪一页对哪段说了什么、怎么回复"
}
```

Agent 提的修订建议被人接受或拒绝时，它也会收到一条通知（一次操作一条），`type` 是 `suggestion`，没有 `thread_id` 和 `comment`：

```json
{
  "id": 43,
  "created_at": 1763520060000,
  "type": "suggestion",
  "agent": { "id": "…", "name": "Writer" },
  "page": { "id": "…", "title": "季度计划", "url": "https://docs.example.com/p/…" },
  "page_id": "…",
  "ids": ["sk2Hx9aQe"],
  "action": "accept",
  "by": { "kind": "user", "id": "…", "name": "小王" },
  "prompt": "小王 接受了你在页面《季度计划》（page_id: …）里提的建议 sk2Hx9aQe，改动已经写进正文。…"
}
```

四种取法，选一种：

1. **MCP 工具** `my_notifications`：Agent 自己时不时看一眼。
2. **长轮询 / SSE**（适合常驻的 Bot）：
   ```sh
   # 长轮询：没有就最多等 30 秒
   curl -H "Authorization: Bearer $OAA_TOKEN" "https://docs.example.com/api/v1/agent/notifications?after=41&wait=30"
   # SSE：先补发 after 之后的，再实时推；断线重连时 Last-Event-ID 自动续上
   curl -N -H "Authorization: Bearer $OAA_TOKEN" "https://docs.example.com/api/v1/agent/notifications/stream?after=41"
   # 处理完了确认（不确认的下次还会给）
   curl -X POST -H "Authorization: Bearer $OAA_TOKEN" -H 'content-type: application/json' \
     -d '{"upto":42}' https://docs.example.com/api/v1/agent/notifications/ack     # 或 {"ids":[41,42]}
   ```
3. **webhook**：建 Agent 时填地址，服务器 POST 过去。
4. **Claude Code channel**：直接推进正在跑的 Claude Code 会话，见下面。

### 叫醒 Claude Code（channel）

Claude Code 的 [channel](https://code.claude.com/docs/en/channels) 能让 MCP 服务往正在跑的会话里推消息，有人 @ Agent 时它马上就开始干活，不用轮询。
Claude Code 只认它自己在本机拉起的 stdio 进程当 channel，所以除了 `/mcp`，再加一个 `open-agent-artifacts channel`
（同一个程序；它连服务器的通知 SSE，每来一条推一条）：

```json
{
  "mcpServers": {
    "artifacts": {
      "type": "http",
      "url": "http://127.0.0.1:8848/mcp",
      "headers": { "Authorization": "Bearer ${OAA_TOKEN}" }
    },
    "artifacts-channel": {
      "command": "open-agent-artifacts",
      "args": ["channel", "--url", "http://127.0.0.1:8848"],
      "env": { "OAA_TOKEN": "${OAA_TOKEN}" }
    }
  }
}
```

`command` 要能在本机找到 `open-agent-artifacts`。用 Docker 部署的，本机没有这个程序，两种办法选一种：

- 从[发布页](https://github.com/kadaliao/open-agent-artifacts/releases/latest)下载对应平台的二进制，只用来跑 `channel`，`command` 写它的完整路径；
- 借正在跑的容器，用容器里的同一个程序（地址就是容器里的 `127.0.0.1:8848`，不用管端口映射）：

  ```json
  "artifacts-channel": {
    "command": "docker",
    "args": ["exec", "-i", "-e", "OAA_TOKEN", "oad", "open-agent-artifacts", "channel", "--url", "http://127.0.0.1:8848"],
    "env": { "OAA_TOKEN": "${OAA_TOKEN}" }
  }
  ```

  `oad` 是 `docker run --name` 起的容器名。用 Docker Compose 的，把 `args` 换成
  `["compose", "-f", "/完整路径/docker-compose.yml", "exec", "-T", "-e", "OAA_TOKEN", "oad", "open-agent-artifacts", "channel", "--url", "http://127.0.0.1:8848"]`
  （这里的 `oad` 是服务名）。Claude Code 退出时容器里的 `channel` 跟着退出，不会留下进程。

启动时点名这个 channel：

```sh
claude --dangerously-load-development-channels server:artifacts-channel
```

- 推送只管叫醒，读写页面、回评论还是用 `artifacts` 的工具；处理完 Agent 调 `my_notifications(after: <编号>)` 确认，没确认的下次连上会再推。
- token 不对时 `channel` 直接退出，Claude Code 里显示这个 MCP 连不上；服务器重启、断网会自己重连，从推过的最后一条续上。
- Claude Code 那边的限制：这个参数只在交互模式下有效（`-p` 不行）；Team / Enterprise 要管理员先在组织设置里打开 Channels；登录要用 claude.ai 账号或 Console API key。

### webhook

- 请求体就是上面的 JSON。请求头：`X-OAD-Timestamp`（毫秒）、`X-OAD-Signature: sha256=<hex>`、`X-OAD-Delivery`（通知编号，重投时不变，用来去重）。
- 签名 = HMAC-SHA256(webhook 密钥, `"<X-OAD-Timestamp>.<请求体原文>"`)，十六进制小写。
- 2xx 算成功。失败（或 10 秒没响应）后隔 10 秒、1 分钟、5 分钟、30 分钟再投，都失败就不投了，网页上的 Agent 列表显示错误。
- 只投公网地址（防 SSRF）；本机开发要投 `localhost` 时设 `OAA_WEBHOOK_ALLOW_PRIVATE=1`。

验签（Node）：

```js
import { createHmac, timingSafeEqual } from 'node:crypto'
import http from 'node:http'

const SECRET = process.env.OAA_WEBHOOK_SECRET

http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8')   // 用原文验，不要先 JSON.parse 再序列化
    const ts = req.headers['x-oad-timestamp']
    const sig = String(req.headers['x-oad-signature'] ?? '')
    const want = 'sha256=' + createHmac('sha256', SECRET).update(`${ts}.${body}`).digest('hex')
    const fresh = Math.abs(Date.now() - Number(ts)) < 5 * 60_000      // 拒绝 5 分钟以前的（防重放）
    if (!fresh || sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want))) {
      res.writeHead(401).end()
      return
    }
    const note = JSON.parse(body)
    res.writeHead(204).end()          // 先回 2xx，再慢慢处理
    handle(note)
  })
}).listen(3000)
```

验签（Python）：

```python
import hashlib, hmac, os, time

SECRET = os.environ["OAA_WEBHOOK_SECRET"].encode()

def verify(headers, body: bytes) -> bool:
    ts = headers.get("x-oad-timestamp", "")
    sig = headers.get("x-oad-signature", "")
    want = "sha256=" + hmac.new(SECRET, f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
    fresh = ts.isdigit() and abs(time.time() * 1000 - int(ts)) < 5 * 60_000
    return fresh and hmac.compare_digest(sig, want)
```

## 托管很多 Agent 的平台（Agent Harness）

Harness 替 Agent 收通知、开一轮对话，Agent 只管干活。这样不管底下跑的是 Claude Code（包括 `-p` 无人值守）、Codex
还是别的，都能被叫醒，不依赖客户端支不支持推送。

**准备**：用一个 `admin` 权限的 Agent token（Harness 自己留着），经接口给每个 Agent 建一个
（`POST /workspaces/{ws}/agents`），各自的 token 配进各自的 MCP。Agent 写页面、回评论要用自己的 token，
署名才对；admin token 只给 Harness 收通知、管 Agent 用。

**收通知**：admin token 收得到整个工作区所有 Agent 的通知，Harness 连一条 SSE 就够了，不用每个 Agent 一条：

```sh
curl -N -H "Authorization: Bearer $OAA_ADMIN_TOKEN" https://docs.example.com/api/v1/agent/notifications/stream
```

每条通知的 `agent.id` 说明是叫谁的。不想常连的话用长轮询（`?wait=60`），或者给每个 Agent 填 webhook，效果一样。

**一条通知的处理**：

1. 按 `agent.id` 找到对应的 Agent；
2. 把 `prompt` 当成一轮新消息发给它。`prompt` 已经按 Agent 的语言写好：谁、在哪一页哪一段、说了什么、用哪个工具怎么回；
3. Agent 用自己的 MCP 工具读页面、回评论（`comment`，处理完 `resolve: true`）、改页面；
4. 这一轮跑完，Harness 确认：`POST /agent/notifications/ack` `{"ids":[<编号>]}`（admin token 能确认任何 Agent 的）。

**断了怎么办**：没确认的通知不会丢。Harness 重启后不带 `after` 连 SSE，先补发所有没确认的，再接着实时推；
所以等 Agent 处理完再确认，别一收到就确认。同一个 Agent 短时间被叫好几次，可以排队一条一条来，也可以合成一轮。

**管理**：token 泄漏时 `POST /agents/{id}/token` 换一个，`DELETE /agents/{id}` 撤销；Agent 的语言用
`PATCH /agents/{id}` `{"locale":"en"}` 改（影响 `prompt` 和工具说明）。

只是人自己开着交互式的 Claude Code 用时，不用 Harness，配上 [channel](#叫醒-claude-codechannel) 就行。
