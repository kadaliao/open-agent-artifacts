# Configuration

[简体中文](../zh/configuration.md) · [Contents](README.md)

Everything is an environment variable; the first few `serve` settings are also command-line flags (`open-agent-artifacts serve --help`).
When starting in-process (Node's `@open-agent-artifacts/server`, Python's `open_agent_artifacts`) the same names are options; `OAA_DATA_DIR` can also be written
`dataDir` / `data_dir`, and anything not given falls back to the environment (see [Embedding](embedding.md#in-process-node--python)).
An empty value counts as unset. The tables list every user setting the code reads (under `crates/`).

> [!NOTE]
> **Old names still work.** Since 0.5.0 the variables start with `OAA_`. The `OAD_` names from 0.4 and earlier (`OAD_DATA_DIR`,
> `OAD_DATABASE_URL`, ...) are still read, so existing configurations keep working unchanged. If both the new and the old name are
> set, the `OAA_` one wins and the server logs a warning at startup (variable names only, never values).
> In-process options work the same way: `OAA_X`, `OAD_X` and `x` (or its camelCase form) all mean the same setting.
> A few variables used only in development and tests keep their old names; see [Test-only](#test-only).

## Server

| Variable | Flag | Default | Meaning |
| --- | --- | --- | --- |
| `OAA_PORT` | `--port` | `8848` | Port |
| `OAA_HOST` | `--host` | `127.0.0.1` | Listen address; `0.0.0.0` to serve others (already set in the Docker image) |
| `OAA_DATA_DIR` | `--data-dir` | `./data` | Data directory: `oad.db` (SQLite), `blobs/` (uploads), `search/` (search index). Also used by `user add` |
| `OAA_WEB_DIR` | `--web-dir` | none | Serve the web app from this directory (development); otherwise the embedded copy |
| `OAA_PUBLIC_URL` | `--public-url` | none | Public address, e.g. `https://docs.example.com`. Used in links in notifications, webhooks and shares; its Host and Origin are allowed automatically |
| `OAA_COOKIE_SECURE` | `--cookie-secure` | off | Mark the session cookie `Secure`. Turn on behind HTTPS (`true` / `1`) |
| `OAA_ALLOWED_HOSTS` | `--allowed-hosts` | none | Extra allowed Host values, comma-separated; `*` disables the check. See "Request origin" below |
| `OAA_ALLOWED_ORIGINS` | `--allowed-origins` | none | Origins allowed cross-origin (when embedding from another domain), comma-separated, e.g. `https://app.example.com`. The same list (plus `OAA_PUBLIC_URL`'s origin) drives three things: the Origin check on writes and WebSocket handshakes, CORS on `/api/v1` (pages on other domains calling the API and event streams directly), and which hosts an embedded iframe accepts `oad:token` from. See "Request origin" below |
| `OAA_SIGNED_URL_TTL` | | `86400` | Lifetime in seconds of signed file URLs (`?exp=&sig=`: images in `format=html`, `POST /files/sign`). Rounded up to a step (1/24 of the lifetime, at most an hour). See the note below |
| `OAA_RATE_LIMIT` | | `1200` | Requests per minute per token / session (per IP without one; per signature for signed URLs fetched without sign-in); `0` for no limit. Covers public links (`/s/…`) too; their images and files have a separate bucket four times as large, and a live-update stream counts once when it connects. Live-update streams on public links are also capped at 20 per IP and 1000 per server (see [Public links](artifacts.md#live-updates)) |
| `OAA_TRUSTED_PROXIES` | | none | Trusted reverse proxies: comma-separated IPs or CIDRs (e.g. `127.0.0.1,10.0.0.0/8,::1`). When the connection comes from one of them, `X-Forwarded-For` is walked right to left, skipping trusted proxies, and the first address that is not a proxy is taken as the client IP (used by the audit log, the failed-login limit and the per-IP request limit). Unset means trust nobody: only the TCP peer address is used and any `X-Forwarded-For` the client sends is ignored, so it cannot be spoofed. `X-Forwarded-Host` and `X-Forwarded-Proto` (used to build the public address in exports and sign-in callbacks, and in the Origin check) are also honored only when the connection comes from a trusted proxy; otherwise the server treats them as absent. With `OAA_PUBLIC_URL` set, the public address always comes from it |
| `OAA_MAX_UPLOAD_MB` | | `100` | Upload size limit (MB) |
| `OAA_TZ` | | system | Server time zone, IANA name such as `Europe/Berlin`. Used for "today", relative dates and time display in databases; falls back to the system zone if unknown |
| `OAA_AUDIT_DAYS` | | `365` | How many days to keep the audit log; `0` keeps it forever. Pruned a minute after startup and then daily (see [Access and teams](access.md#audit-log)) |

> [!WARNING]
> **Two consequences of `OAA_SIGNED_URL_TTL`**:
>
> 1. Image and file URLs in the HTML from `format=html` carry signatures that expire (after 24 hours by default). If the host caches the HTML
>    (knowledge-base front ends often do), don't cache it longer than that: fetch it again before it expires, or schedule a refresh from
>    `assets_expire_at` (ms timestamp) in the response.
> 2. Anyone who gets this HTML (or a signed URL) can open its images and files without signing in until they expire. Where documents must
>    not leak, shorten the lifetime; for content meant to stay public, use a share link.
>
> The signing key is generated at first start and stored in the database (one per tenant). To revoke every signed URL already handed out,
> delete `url_signing_key` from the `settings` table and restart.

## Artifacts

Artifacts are web pages (HTML and other files) published by users or agents. User HTML always runs in a sandboxed iframe
(opaque origin); content is served from `/c/{ticket}/…` with a strict CSP.

| Variable | Default | Description |
| --- | --- | --- |
| `OAA_CONTENT_URL` | none | A separate domain for artifact content, e.g. `https://usercontent.example.com` (scheme and host only). When set, that domain serves only `/c/…` and `/healthz`, and `/c/…` on the app domain returns 404. Requires `OAA_PUBLIC_URL` with a different domain; not supported in multi-tenant mode yet. When unset, the app's own domain is used (content still runs sandboxed, isolated by the CSP `sandbox`) |
| `OAA_CONTENT_CSP_SOURCES` | see description | Where artifact pages may load scripts, styles and fonts from, comma-separated, added to the defaults `https://cdnjs.cloudflare.com`, `https://cdn.jsdelivr.net`, `https://unpkg.com`, `https://cdn.tailwindcss.com` (fonts may also come from Google Fonts). `none` clears the defaults, e.g. `none,https://cdn.example.com` keeps only your own. This is the server default; workspace admins can replace it for their workspace under Settings → Security & integrations (see [Access and teams](access.md#admin-settings)) |
| `OAA_CONTENT_TICKET_TTL` | `43200` | Lifetime in seconds of content tickets (the part after `/c/`). The web app fetches a new one before it expires |
| `OAA_ARTIFACT_MAX_MB` | `64` | Limit on the total size of all files in one artifact version (MB). The per-file limit is `OAA_MAX_UPLOAD_MB` |
| `OAA_TYPES_DIR` | none | A directory of built-in artifact types: each subdirectory is one type (format in [Artifacts](artifacts.md#types)), used together with the types embedded in the binary; for the same id the one here wins. The server checks the directory every second and reloads changed files, no restart needed; invalid ones are logged and skipped. Meant for developing types |
| `OAA_STATE_MAX_MB` | `32` | Limit on the total shared state of one artifact (MB). A single value is at most 256 KB, and an artifact has at most 10000 keys |
| `OAA_DB_MAX_MB` | `64` | Limit on the total db data of one artifact (MB). A row is at most 64 KB, and an artifact has at most 50 collections and 100,000 rows |
| `OAA_LLM_BASE_URL` | none | The model behind the artifact `sample` capability: base URL of an OpenAI-compatible API, e.g. `https://api.openai.com/v1` (the server posts to `<url>/chat/completions`). Set together with `OAA_LLM_MODEL`; when unset, `sample` returns 503 `not_configured`. `OAA_LLM_*` is the server default; workspace admins can switch the model or key, or turn `sample` off, for their workspace under Settings → Security & integrations |
| `OAA_LLM_MODEL` | none | Model name |
| `OAA_LLM_API_KEY` | none | The upstream key, sent as `Authorization: Bearer`; never logged or returned. Can be left unset for a local model server that needs no key |
| `OAA_LLM_MAX_TOKENS` | `1024` | The most tokens one call may generate (pages asking for more get this many) |
| `OAA_LLM_RATE` | `20` | Calls per person per minute; beyond that 429 `rate_limited` |

> [!TIP]
> When serving others, set `OAA_CONTENT_URL`: user HTML then lives on a different domain from the app, so even a browser sandbox bug
> can't reach the app's cookies. Point both domains at the same server, and have the reverse proxy forward the content domain too.

## Storage

| Variable | Default | Meaning |
| --- | --- | --- |
| `OAA_DATABASE_URL` | none | `postgres://user:pass@host:5432/db`: use Postgres instead of SQLite in the data dir. Uploads and the search index stay in `OAA_DATA_DIR`. Add `?sslmode=require` for TLS (verified against public CAs); otherwise unencrypted |
| `OAA_BLOB_URL` | none | `s3://<bucket>/<prefix>?region=<region>&endpoint=<url>`: keep uploads and thumbnails in S3-compatible storage (AWS S3, MinIO, R2…). With `endpoint`, path-style addressing (MinIO-style); without, AWS virtual-hosted |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | none | Credentials for `OAA_BLOB_URL` (required); optional `AWS_SESSION_TOKEN`, `AWS_REGION` (when the URL has no region) |

## Cluster

For several nodes on one database, see [Deployment · Several nodes (cluster)](deployment.md#several-nodes-cluster). Requires
`OAA_DATABASE_URL` (Postgres) and `OAA_BLOB_URL`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `OAA_CLUSTER_ADVERTISE` | none | Turns on cluster mode: the address other nodes use to reach this node's cluster port, `host:port`, e.g. `10.0.0.1:8849`. Different on every node |
| `OAA_CLUSTER_LISTEN` | `0.0.0.0:<port above>` | Address the cluster port listens on. Open it to the other nodes only, not to the public |

## Multi-tenancy

| Variable | Default | Meaning |
| --- | --- | --- |
| `OAA_TENANTS` | none (single tenant) | `host:<domain>`: tenant by subdomain (`acme.docs.example.com` is tenant `acme`, `docs.example.com` itself is `main`); `header:<header name>`: by request header (e.g. `header:x-oad-tenant`; only behind a trusted reverse proxy). Each tenant's data lives in `<OAA_DATA_DIR>/tenants/<tenant>/`; with Postgres in schema `t_<tenant>`, with S3 under `<prefix>/<tenant>`. Tenant names: lowercase letters, digits, `-` |
| `OAA_TENANT_SECRET` | none | Optional for `header:`: also require `X-OAD-Tenant-Secret` to match |

Log level uses the standard `RUST_LOG` (default `info`), e.g. `RUST_LOG=warn` or `RUST_LOG=oad_server=debug`.

## Sign-in

| Variable | Flag | Default | Meaning |
| --- | --- | --- | --- |
| `OAA_AUTH` | `--auth` | `local` | `local`: built-in accounts; `header`: a host app signs people in and forwards user headers; `none`: single local user, no sign-in; `jwt`: the host signs JWTs (see [Embedding](embedding.md#jwt)) |
| `OAA_ADMIN_EMAIL`, `OAA_ADMIN_PASSWORD` | | none | `local` mode: when there are no users yet, create the admin (workspace owner) at startup. Ignored once any user exists |
| `OAA_SIGNUP` | | `invite` | `local` mode sign-up: `invite` only with an invite link; `open` anyone; `off` nobody |
| `OAA_DEMO_USER` | | none | `local` mode: email of an existing account that visitors can use without a password, read-only (a "Try the demo (read-only)" button on the sign-in page). The account must be a viewer in every workspace it belongs to. See [Demo sign-in](#demo-sign-in) |
| `OAA_USER_PASSWORD` | | none | Password for `open-agent-artifacts user add`; read from the terminal if unset |
| `OAA_HEADER_SECRET` | | none | Required in `header` mode: the `X-OAD-Secret` request header must match it |
| `OAA_JWT_SECRET` | | none | `jwt` mode: HS256 / HS384 / HS512 shared secret (give this and/or `OAA_JWT_JWKS_URL`) |
| `OAA_JWT_JWKS_URL` | | none | `jwt` mode: JWKS URL (RS256 / RS384 / RS512, ES256 / ES384, EdDSA). Cached by kid for 10 minutes; an unknown kid triggers a refetch (at most every 30 seconds) |
| `OAA_JWT_ISSUER`, `OAA_JWT_AUDIENCE` | | none | `jwt` mode: check `iss` / `aud` when set |
| `OAA_JWT_LEEWAY` | | `60` | `jwt` mode: allowed clock skew for expiry (seconds) |

### Demo sign-in

For a public showcase, visitors can look around without an account. Create a user with the viewer role, then point `OAA_DEMO_USER` at it:

```sh
OAA_USER_PASSWORD="$(openssl rand -hex 16)" open-agent-artifacts user add --email demo@example.com --name Demo --role viewer --data-dir ./data
OAA_DEMO_USER=demo@example.com open-agent-artifacts serve --data-dir ./data
```

- The sign-in page shows **Try the demo (read-only)**, also when `OAA_OIDC_ONLY` hides the password form. It calls `POST /api/v1/auth/demo`,
  which signs the visitor in as that account without a password. Demo sessions last 1 day. Each IP (IPv6: each /64) can start 20 per hour;
  after that it gets 429 with `Retry-After`. Each one is audited as `auth.login` with method `demo`.
- The account must be a **viewer in every workspace it belongs to**. If it isn't, or doesn't exist, the button is hidden, `POST /auth/demo` is
  refused (403 / 404) and the server logs why. Only `local` sign-in supports it; in other modes the setting is ignored with a warning at startup.
- Read-only is enforced by the server, not just the web app: any request from that account that isn't `GET` / `HEAD` / `OPTIONS` gets
  403 `demo_read_only`, except a short allowlist of requests that change nothing others can see: `POST /auth/logout`,
  `POST /databases/{id}/query` (a read), `POST /files/sign` and `POST /me/notifications/read`. So it can't edit its profile, password or
  language (the web app keeps language and theme on the device), post comments, write artifact state or database rows, or edit pages; the
  collaborative-editing WebSocket is read-only for it even where a page grants it edit access. The check is by account, so signing in to it
  with its password is just as read-only.
- Since the demo account can't leave comments or write shared state, a public demo doesn't need a nightly reset.
- It sees everything a viewer sees, including the workspace's member list (names and emails). Keep private material on another server, or
  behind page access settings it isn't granted.

### SSO (OIDC)

In `local` mode you can also connect an OIDC provider (Okta, Azure AD, Keycloak, Google Workspace...); the sign-in page gets an extra button. It's on when both `OAA_OIDC_ISSUER` and `OAA_OIDC_CLIENT_ID` are set. How accounts are matched and groups synced: [Access and teams](access.md#sso).

| Variable | Default | Description |
| --- | --- | --- |
| `OAA_OIDC_ISSUER` | none | Issuer URL; discovery is `{issuer}/.well-known/openid-configuration` |
| `OAA_OIDC_CLIENT_ID`, `OAA_OIDC_CLIENT_SECRET` | none | Client ID; without a secret it's a public client (PKCE only). The callback URL is `<OAA_PUBLIC_URL>/api/v1/auth/oidc/callback` |
| `OAA_OIDC_SCOPES` | `openid email profile` | Scopes to request |
| `OAA_OIDC_LABEL` | `SSO` | Text on the sign-in button |
| `OAA_OIDC_ALLOWED_DOMAINS` | none (any) | Comma-separated email domains (e.g. `example.com`): people whose (provider-verified) email isn't in them can't sign in |
| `OAA_OIDC_TRUST_EMAIL` | off | `1` / `true`: when the provider-verified email matches an existing account, sign in as that account (and link the two on first sign-in). By default this only happens when `OAA_OIDC_ALLOWED_DOMAINS` is set and the email is in one of those domains; otherwise an email that matches an existing account is refused (`account_conflict`), so registering the same email at the provider isn't enough to get into someone else's account. Turn it on only if the provider's emails are trustworthy (your own company directory) |
| `OAA_OIDC_DEFAULT_ROLE` | `editor` | Role in the default workspace on first sign-in: `admin`, `editor`, `viewer`; `none` to wait for an invitation |
| `OAA_OIDC_GROUPS_CLAIM` | none | Name of the groups claim (e.g. `groups`): on every sign-in, workspace groups that have an SSO group name are synced from it |
| `OAA_OIDC_ONLY` | off | Show only the SSO button on the sign-in page (the password sign-in API still works) |

> [!WARNING]
> With OIDC configured, no `OAA_OIDC_ALLOWED_DOMAINS`, and sign-up not turned off (`OAA_SIGNUP` isn't `off`), anyone who can sign in at the provider gets a
> new account on first sign-in; the server logs a warning at startup. A company directory usually has its domains set; a public provider (such as Google) must.

## Notifications and fetching other sites

| Variable | Default | Meaning |
| --- | --- | --- |
| `OAA_WEBHOOK_ALLOW_PRIVATE` | off | `1` / `true`: allow webhooks to private addresses. Local development only; by default only public addresses (SSRF protection) |
| `OAA_FETCH_PROXY` | none | Proxy for fetching link previews (title, image, player), e.g. `http://127.0.0.1:7890` |
| `OAA_FETCH_ALLOW_CIDRS` | none | Private ranges link previews may fetch, comma-separated, e.g. `10.0.0.0/8`. Private addresses are refused by default |
| `OAA_GITHUB_TOKEN` | none | Token for the GitHub API when previewing GitHub links (higher rate limit) |

## The `channel` subcommand

`open-agent-artifacts channel` runs as a Claude Code channel (see [Agents](agents.md#waking-up-claude-code-channel)) and reads only these two:

| Variable | Flag | Default | Meaning |
| --- | --- | --- | --- |
| `OAA_URL` | `--url` | `http://127.0.0.1:8848` | Server address (the MCP address `…/mcp` works too) |
| `OAA_TOKEN` | `--token` | none | The agent's token (`oad_…`); pass it in the environment rather than on the command line |

## Test-only

These are only used in development and test runs and keep their `OAD_` names:
`OAD_UNFURL_SKIP` (skip link-preview steps), `OAD_FUZZ` (rounds of the Markdown fuzz test), `OAD_WRITE_OPENAPI=1` (regenerate
`docs/openapi.json`), `OAD_TEST_POSTGRES_URL` (run the whole server test suite on Postgres), `OAD_TEST_S3_URL` (test the blob store
against a real S3 / MinIO), `OAD_BIN` and `OAD_PORT` (binary and port for the end-to-end tests), `OAD_BENCH_*` (benchmarks),
`OAD_EDITOR_FIXTURES` (editor / server parity tests). Not used in deployments.

## Request origin (Host and Origin)

- **Host** guards against DNS rebinding. Always checked in `none` mode; in other modes only when `OAA_ALLOWED_HOSTS` or
  `OAA_PUBLIC_URL` is set. `localhost`, `127.0.0.1` and `[::1]` are always allowed. If you reach a `none`-mode server by another
  name or IP, add it to `OAA_ALLOWED_HOSTS`.
- **Origin**: requests that change data (POST / PUT / PATCH / DELETE) and WebSocket handshakes that carry an Origin must be
  same-origin, listed in `OAA_ALLOWED_ORIGINS`, or `OAA_PUBLIC_URL`. Requests without an Origin (agents, curl, server to server) pass.
- **CORS**: `/api/v1` sends CORS headers only to origins in that same list (preflight handled; `Authorization`, `Content-Type`, `Last-Event-ID`,
  `Accept-Language`, `X-Filename` and other request headers plus credentials allowed; `RateLimit-*`, `Retry-After`, `ETag` exposed). Other origins
  get none, so browsers block them. Event streams (SSE) work the same way.
- Behind a reverse proxy: set `OAA_PUBLIC_URL` and have the proxy pass the original `Host` (or `X-Forwarded-Host`). See [Deployment](deployment.md).
