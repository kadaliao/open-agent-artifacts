# 部署

[English](../en/deployment.md) · [文档目录](README.md)

对外提供服务时：Open Agent Artifacts 只监听本机或内网，前面放一个做 HTTPS 的反向代理。

```sh
OAA_HOST=127.0.0.1 OAA_PORT=8848 OAA_DATA_DIR=/var/lib/oad \
OAA_PUBLIC_URL=https://docs.example.com OAA_COOKIE_SECURE=true \
  open-agent-artifacts serve
```

- `OAA_PUBLIC_URL`：对外的地址。通知、webhook、分享链接里用它；它的 Host 和 Origin 自动允许。
- `OAA_COOKIE_SECURE=true`：登录 cookie 只走 HTTPS。
- 别的设置见[配置](configuration.md)。

## 一个数据库只跑一个服务器进程

一个数据库只能有一个服务器进程在用：SQLite 是一个数据目录一个进程，Postgres 是一个 schema 一个进程，每个进程也要有自己的数据目录。
打开着的文档、搜索索引、访问权限的缓存都在进程里，两个进程用同一份数据会互相盖掉对方的改动。服务器自己会挡：

- 启动时先拿一把锁：SQLite 是数据目录里的 `.lock` 文件，Postgres 是这个 schema 上的 advisory 锁（用一条单独的连接拿着）。
  别的进程拿着的话，新进程最多等 30 秒（留给还没退干净的旧进程），还拿不到就报错退出：
  `另一个服务器进程正在用这个数据库（……）。一个数据库只支持一个服务器进程：先停掉另一个进程再启动`。
- 所以重启、升级时先停旧的再起新的。systemd、Docker Compose 本来就是这样做的；Kubernetes 上用一个副本、`Recreate` 策略，
  不要滚动更新。多个副本直接连同一个库不支持，要多个节点就用[集群](#多个节点集群)。
- 用 Postgres 时锁跟着那条连接走。连接断了（库重启、网络断了），这个进程就停止写入，`serve` 报错退出，由守护进程重启，重启后重新拿锁。
  每个租户的 schema 为此多占一条连接。事务池模式的 pgbouncer 拿不住这把锁。
- 管理命令 `user add`、`file unowned`、`file claim` 可以在服务器运行时跑（比如 `docker compose exec`），这时它们不升级表结构，
  要用和服务器同一个版本的程序。
- 网络文件系统（NFS、SMB）上的锁文件不一定管用，数据目录放在本地盘上。

## 多个节点（集群）

几个节点连同一个 Postgres 和同一个 S3，前面放负载均衡，请求到哪个节点都一样：同一页在不同节点上的浏览器、Agent 实时看到彼此的改动、
光标和在线状态；一个节点没了，别的节点接替。要设 `OAA_CLUSTER_ADVERTISE` 才开，默认还是单个节点。

```
             ┌─ 节点 1（主节点）─┬─ Postgres
负载均衡 ────┤       ↑ 8849      └─ S3
             └─ 节点 2 ──────────（随时准备接替）
```

```sh
# 每个节点都一样，只有 OAA_CLUSTER_ADVERTISE 写自己的地址
OAA_HOST=0.0.0.0 OAA_DATA_DIR=/var/lib/oad \
OAA_DATABASE_URL=postgres://user:pass@db:5432/oad \
OAA_BLOB_URL='s3://bucket/oad?region=us-east-1' AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… \
OAA_CLUSTER_ADVERTISE=10.0.0.1:8849 \
  open-agent-artifacts serve
```

**怎么工作**

- 上一节的规则没变：同一时刻只有一个节点（**主节点**）读写数据库、打开文档。它在数据库里拿着一把有期限的锁，每次当选任期加一。
- 别的节点把收到的连接（网页、API、MCP、SSE、WebSocket）原样转给主节点的集群端口（默认 8849）。所以一页只有一份实时状态，不会分叉。
- 主节点先把正文的改动写进数据库，再广播给别人、再告诉 Agent 写入成功。收到成功的写入，主节点马上断电也不会丢。
- 主节点没了，别的节点拿到锁、任期加一，从数据库里恢复页面再接请求。浏览器自动重连，用 Yjs 的状态向量补齐两边缺的，断开时打的字不会丢。
  没收到成功的 Agent 写入可能存进去了也可能没有，重试前先读一遍。
- 旧主节点要是只是卡住了，醒来以后它的写入会因为任期对不上被数据库事务拒绝；它自己退出，由守护进程重启，回来当普通节点。

**接替要多久**：正常关机（SIGTERM）或进程崩溃，大约一两秒。主机断电、网络断了或者进程卡住，要等数据库放掉锁，大约 15 秒。
这期间新来的连接最多等 10 秒，等不到回 503。节点失联后，经过它的连接的光标和在线状态最多 10 秒清掉。

**要求**

- Postgres 14 以上（更早的版本没有 `idle_session_timeout`，只能靠 TCP 发现主机没了，发现不了卡住的进程）。
  不能经过事务池模式的 pgbouncer。
- 上传的文件放 S3 兼容的存储（`OAA_BLOB_URL`）。SQLite、本地文件存储不能用集群，配错了启动时报错。
- 每个节点自己的 `OAA_DATA_DIR`（放搜索索引，当上主节点时补上缺的），别的配置各节点保持一样。
- 节点之间能互相连上集群端口。这个端口上的内容不加密，连它要出示主节点写在数据库里的口令；只开给别的节点，不要对外，也不要让负载均衡指向它。
- 用守护进程（systemd、Kubernetes）运行，退出后自动重启：主节点丢了锁就会退出。
- `OAA_TRUSTED_PROXIES` 只写负载均衡的地址，不用写别的节点：转发时会带上客户端连进来的地址。

**限制**

- 集群给的是高可用和任意节点接入，不提高单个库的处理能力：所有请求最后都由主节点处理。多租户时也是一个主节点服务所有租户。
- 数据库和 S3 自己的高可用不归它管。数据库断开期间不能写；主节点会退出，数据库回来以后重新选。
- 任期只保护数据库。旧主节点卡住前已经开始的 S3 操作、webhook 投递，醒来后仍可能做完。
- 升级：可以滚动更新，一次换一个节点。新版本的节点当上主节点时会升级表结构，之后尽快把别的节点也换完，不要长期混跑。
- Node、Python 进程内启动的服务器不支持集群。

负载均衡的健康检查用 `/healthz`：它经过主节点，连不上主节点的节点会检查失败。

## 反向代理

要转发的：所有路径（网页、`/api`、`/mcp`、分享页 `/s/…`）。其中：

- `/api/v1/sync/*` 是 WebSocket（协作编辑），要支持 Upgrade；
- `/api/v1/workspaces/*/events`、`/api/v1/agent/notifications/stream` 是 SSE，不能缓冲；
- `/mcp` 是 Streamable HTTP（也会用 SSE）；
- 代理要传原来的 `Host`（或 `X-Forwarded-Host`），服务器靠它判断同源；
- 审计日志、登录限流要看到真实的客户端 IP，就把代理的地址写进 `OAA_TRUSTED_PROXIES`（下面的例子是 `127.0.0.1`），
  服务器才按代理加的 `X-Forwarded-For` 取 IP；不配时记的是代理的地址（客户端自己带的 `X-Forwarded-For` 不会被信）。

**Caddy**（自动申请证书，WebSocket、SSE 不用额外配置）：

```
docs.example.com {
    reverse_proxy 127.0.0.1:8848
}
```

**nginx**：

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name docs.example.com;
    ssl_certificate     /etc/letsencrypt/live/docs.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/docs.example.com/privkey.pem;

    client_max_body_size 100m;          # 和 OAA_MAX_UPLOAD_MB 对上

    location / {
        proxy_pass http://127.0.0.1:8848;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;     # WebSocket
        proxy_set_header Connection $connection_upgrade;
        proxy_buffering off;                        # SSE
        proxy_read_timeout 1h;
    }
}

# http 块里：
map $http_upgrade $connection_upgrade { default upgrade; '' close; }
```

## systemd

```ini
# /etc/systemd/system/open-agent-artifacts.service
[Unit]
Description=Open Agent Artifacts
After=network.target

[Service]
User=oad
Environment=OAA_DATA_DIR=/var/lib/oad
Environment=OAA_PUBLIC_URL=https://docs.example.com
Environment=OAA_COOKIE_SECURE=true
Environment=OAA_TRUSTED_PROXIES=127.0.0.1
ExecStart=/usr/local/bin/open-agent-artifacts serve
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

收到 SIGTERM 时服务器先把内存里的改动写完再退出。

## Docker Compose

仓库根目录的 [docker-compose.yml](../../docker-compose.yml) 下载下来就能用（`curl -fsSLO https://raw.githubusercontent.com/kadaliao/open-agent-artifacts/main/docker-compose.yml`）。对外提供服务时大致是这样：

```yaml
services:
  oad:
    image: ghcr.io/kadaliao/open-agent-artifacts:latest   # 自己编的话换成 build: .
    restart: unless-stopped
    ports: ["127.0.0.1:8848:8848"]
    volumes: ["oad-data:/data"]
    environment:
      OAA_PUBLIC_URL: https://docs.example.com
      OAA_COOKIE_SECURE: "true"
      OAA_ADMIN_EMAIL: me@example.com
      OAA_ADMIN_PASSWORD: ${OAA_ADMIN_PASSWORD}
volumes:
  oad-data:
```

## 备份

所有数据都在 `OAA_DATA_DIR` 里：

| 路径 | 内容 | 备份 |
| --- | --- | --- |
| `oad.db`（和 `oad.db-wal`、`oad.db-shm`） | 页面、数据库、评论、账号、Agent、历史版本（SQLite，WAL 模式） | 要 |
| `blobs/` | 上传的图片和文件 | 要 |
| `search/` | 搜索索引 | 可以不备：丢了启动时按库重新建 |

服务器运行时不要直接复制 `oad.db`（可能复制到写了一半的状态）。用 SQLite 的在线备份：

```sh
sqlite3 /var/lib/oad/oad.db ".backup '/backup/oad-$(date +%F).db'"
rsync -a /var/lib/oad/blobs/ /backup/blobs/
```

或者先停服务再整个目录复制。恢复：停服务，把 `oad.db` 和 `blobs/` 放回去（删掉旧的 `oad.db-wal`、`oad.db-shm`），启动。

Docker 卷的备份：

```sh
docker run --rm -v oad-data:/data -v "$PWD":/backup alpine \
  sh -c 'apk add -q sqlite && sqlite3 /data/oad.db ".backup /backup/oad.db" && tar czf /backup/blobs.tgz -C /data blobs'
```

## 升级

换掉二进制（或镜像）重启，用 Docker Compose 的话是 `docker compose pull && docker compose up -d`。数据库结构的升级在启动时自动做；升级前先备份。

从 0.5 之前的版本升级时，第一次启动会给已有的上传文件定归属（规则见 [API 的“文件的读权限”](api.md)），回填不到的只有上传的人和管理员能读：
`open-agent-artifacts file unowned` 列出它们和引用它们的节点，确认该归到哪一页以后用 `open-agent-artifacts file claim <文件编号> <节点编号>`。
两个命令和服务器读同一个数据目录（`--data-dir` / `OAA_DATA_DIR`，或者 `OAA_DATABASE_URL`）。
