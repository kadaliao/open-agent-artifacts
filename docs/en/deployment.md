# Deployment

[简体中文](../zh/deployment.md) · [Contents](README.md)

To serve others: run Open Agent Artifacts on a loopback or private address and put an HTTPS reverse proxy in front.

```sh
OAA_HOST=127.0.0.1 OAA_PORT=8848 OAA_DATA_DIR=/var/lib/oad \
OAA_PUBLIC_URL=https://docs.example.com OAA_COOKIE_SECURE=true \
  open-agent-artifacts serve
```

- `OAA_PUBLIC_URL`: the public address, used in links in notifications, webhooks and shares; its Host and Origin are allowed.
- `OAA_COOKIE_SECURE=true`: the sign-in cookie only travels over HTTPS.
- Everything else: [Configuration](configuration.md).

## One server process per database

Run exactly one server process per database: one per data directory with SQLite, one per database schema with Postgres, and
give each process its own data directory. Open documents, the search index and access caches live inside the process, so two
processes on the same data would overwrite each other's work. The server enforces this:

- At startup it takes a lock: a `.lock` file in the data directory with SQLite, an advisory lock on the schema (held on a
  connection of its own) with Postgres. If another process holds it, the new one waits up to 30 seconds, long enough for an old
  process that is still shutting down, then exits with `Another server process is already using this database (…). Only one
  server process per database is supported: stop the other process first`.
- So stop the old process before starting the new one when you restart or upgrade. systemd and Docker Compose already do this.
  On Kubernetes, run one replica with the `Recreate` strategy rather than a rolling update. Several replicas pointed directly at
  one database are not supported; to run more than one node, use a [cluster](#several-nodes-cluster).
- With Postgres the lock belongs to a connection. If that connection is lost (the database restarted, the network dropped), the
  process stops writing and `serve` exits with an error; your service manager restarts it and it takes the lock again. Each
  tenant schema keeps one extra connection open for this. pgbouncer in transaction pooling mode can't carry the lock.
- The admin commands `user add`, `file unowned` and `file claim` may run while the server is up (for example with
  `docker compose exec`). They don't upgrade the database schema in that case, so run them with the same version as the server.
- Network file systems (NFS, SMB) may not honor the lock file; keep the data directory on a local disk.

## Several nodes (cluster)

Several nodes share one Postgres database and one S3 bucket behind a load balancer, and a request can go to any of them:
browsers and agents on different nodes see each other's edits, cursors and presence on the same page in real time, and when a
node goes away another takes over. It is off unless you set `OAA_CLUSTER_ADVERTISE`; the default is still a single node.

```
                 ┌─ node 1 (leader) ─┬─ Postgres
load balancer ───┤       ↑ 8849      └─ S3
                 └─ node 2 ──────────  (ready to take over)
```

```sh
# The same on every node, except OAA_CLUSTER_ADVERTISE, which is the node's own address
OAA_HOST=0.0.0.0 OAA_DATA_DIR=/var/lib/oad \
OAA_DATABASE_URL=postgres://user:pass@db:5432/oad \
OAA_BLOB_URL='s3://bucket/oad?region=us-east-1' AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… \
OAA_CLUSTER_ADVERTISE=10.0.0.1:8849 \
  open-agent-artifacts serve
```

**How it works**

- The rule in the previous section still holds: one node at a time, the **leader**, reads and writes the database and keeps
  documents open. It holds a lock with a time limit in the database, and every new leader increments the term.
- The other nodes pass the connections they receive (web app, API, MCP, SSE, WebSocket) as is to the leader's cluster port (8849
  by default). A page therefore has a single live state and can't fork.
- The leader writes document edits to the database before broadcasting them and before telling an agent that the write succeeded.
  A write that was reported as successful survives the leader losing power right after.
- When the leader is gone, another node takes the lock, increments the term, and loads pages from the database before it accepts
  requests. Browsers reconnect on their own and use Yjs state vectors to fill in what either side is missing, so text typed while
  disconnected isn't lost. An agent write that did not get a success response may or may not have been saved: read the page before
  retrying.
- If the old leader was only stalled, database transactions reject its late writes because the term no longer matches. It exits,
  your service manager restarts it, and it comes back as an ordinary node.

**How long a takeover takes**: about a second or two after a clean shutdown (SIGTERM) or a crash. If the host loses power, the
network drops or the process stalls, the database has to release the lock first, which takes about 15 seconds. Meanwhile new
connections wait up to 10 seconds, then get a 503. When a node disappears, cursors and presence of the connections that went
through it are cleared within 10 seconds.

**Requirements**

- Postgres 14 or later (earlier versions have no `idle_session_timeout`, so only TCP can tell that a host is gone, and a stalled
  process goes unnoticed). pgbouncer in transaction pooling mode won't work.
- Uploads in S3-compatible storage (`OAA_BLOB_URL`). SQLite and local file storage can't be used in a cluster; the server refuses
  to start with them.
- Each node has its own `OAA_DATA_DIR` (for the search index, which catches up when the node becomes leader). Keep all other
  settings the same on every node.
- Nodes can reach each other's cluster port. Traffic on it is not encrypted, and connecting requires a token that the leader
  stores in the database. Open it to the other nodes only, not to the public, and don't point the load balancer at it.
- A service manager (systemd, Kubernetes) that restarts the process when it exits: a leader that loses its lock exits.
- `OAA_TRUSTED_PROXIES` lists only the load balancer, not the other nodes: the address the client connected from is passed along.

**Limits**

- A cluster gives you high availability and lets clients connect to any node. It doesn't raise the throughput of one database:
  the leader handles every request in the end. In multi-tenant mode one leader serves all tenants.
- High availability of the database and S3 themselves is up to you. Nothing can be written while the database is down; the leader
  exits, and a new one is elected when the database is back.
- The term protects the database only. S3 operations and webhook deliveries that an old leader had already started before it
  stalled may still finish when it wakes up.
- Upgrades can be rolling, one node at a time. A node with the new version upgrades the database schema when it becomes leader, so
  replace the remaining nodes soon after; don't keep mixed versions running.
- Servers started in-process from Node or Python don't support clusters.

Use `/healthz` for the load balancer's health check: it goes through the leader, so a node that can't reach the leader fails it.

## Reverse proxy

Forward every path (web app, `/api`, `/mcp`, share pages at `/s/…`). In particular:

- `/api/v1/sync/*` is a WebSocket (collaborative editing) and needs Upgrade;
- `/api/v1/workspaces/*/events` and `/api/v1/agent/notifications/stream` are SSE and must not be buffered;
- `/mcp` is Streamable HTTP (which also uses SSE);
- pass the original `Host` (or `X-Forwarded-Host`); the server uses it for same-origin checks;
- for the audit log and the login limit to see the real client IP, put the proxy's address in `OAA_TRUSTED_PROXIES`
  (`127.0.0.1` in the examples below) so the server reads the `X-Forwarded-For` the proxy adds. Without it the proxy's
  address is recorded (an `X-Forwarded-For` sent by the client itself is never trusted).

**Caddy** (gets certificates automatically; WebSocket and SSE need no extra settings):

```
docs.example.com {
    reverse_proxy 127.0.0.1:8848
}
```

**nginx**:

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name docs.example.com;
    ssl_certificate     /etc/letsencrypt/live/docs.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/docs.example.com/privkey.pem;

    client_max_body_size 100m;          # match OAA_MAX_UPLOAD_MB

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

# in the http block:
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

On SIGTERM the server finishes writing pending changes before it exits.

## Docker Compose

The [docker-compose.yml](../../docker-compose.yml) at the repository root works as is (`curl -fsSLO https://raw.githubusercontent.com/kadaliao/open-agent-artifacts/main/docker-compose.yml`). For a public
deployment it looks roughly like this:

```yaml
services:
  oad:
    image: ghcr.io/kadaliao/open-agent-artifacts:latest   # or build: . to build it yourself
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

## Backups

All data lives in `OAA_DATA_DIR`:

| Path | Contents | Back up |
| --- | --- | --- |
| `oad.db` (with `oad.db-wal`, `oad.db-shm`) | Pages, databases, comments, accounts, agents, history (SQLite, WAL mode) | Yes |
| `blobs/` | Uploaded images and files | Yes |
| `search/` | Search index | Optional: rebuilt from the database at startup if missing |

Don't copy `oad.db` while the server runs (you may catch it half-written). Use SQLite's online backup:

```sh
sqlite3 /var/lib/oad/oad.db ".backup '/backup/oad-$(date +%F).db'"
rsync -a /var/lib/oad/blobs/ /backup/blobs/
```

Or stop the server and copy the whole directory. To restore: stop the server, put `oad.db` and `blobs/` back (delete any old
`oad.db-wal` and `oad.db-shm`), start it.

Backing up a Docker volume:

```sh
docker run --rm -v oad-data:/data -v "$PWD":/backup alpine \
  sh -c 'apk add -q sqlite && sqlite3 /data/oad.db ".backup /backup/oad.db" && tar czf /backup/blobs.tgz -C /data blobs'
```

## Upgrading

Replace the binary (or image) and restart; with Docker Compose that is `docker compose pull && docker compose up -d`. Database schema upgrades run automatically at startup; back up first.

When upgrading from a version before 0.5, the first start gives existing uploaded files a home (rules in [the API guide's "Who can read an uploaded file"](api.md)); files it can't place
can be read only by the uploader and admins. `open-agent-artifacts file unowned` lists them with the nodes that reference them; once you know where one belongs,
run `open-agent-artifacts file claim <file id> <node id>`. Both commands use the same data directory as the server (`--data-dir` / `OAA_DATA_DIR`, or `OAA_DATABASE_URL`).
