# Configuration

[简体中文](../zh/configuration.md) · [Contents](README.md)

Everything is an environment variable; the first few `serve` settings are also command-line flags (`open-agent-docs serve --help`).
When starting in-process (Node's `@open-agent-docs/server`, Python's `open_agent_docs`) the same names are options; `OAD_DATA_DIR` can also be written
`dataDir` / `data_dir`, and anything not given falls back to the environment (see [Embedding](embedding.md#in-process-node--python)).
An empty value counts as unset. The tables list every `OAD_*` variable the code reads (under `crates/`).

## Server

| Variable | Flag | Default | Meaning |
| --- | --- | --- | --- |
| `OAD_PORT` | `--port` | `8848` | Port |
| `OAD_HOST` | `--host` | `127.0.0.1` | Listen address; `0.0.0.0` to serve others (already set in the Docker image) |
| `OAD_DATA_DIR` | `--data-dir` | `./data` | Data directory: `oad.db` (SQLite), `blobs/` (uploads), `search/` (search index). Also used by `user add` |
| `OAD_WEB_DIR` | `--web-dir` | none | Serve the web app from this directory (development); otherwise the embedded copy |
| `OAD_PUBLIC_URL` | `--public-url` | none | Public address, e.g. `https://docs.example.com`. Used in links in notifications, webhooks and shares; its Host and Origin are allowed automatically |
| `OAD_COOKIE_SECURE` | `--cookie-secure` | off | Mark the session cookie `Secure`. Turn on behind HTTPS (`true` / `1`) |
| `OAD_ALLOWED_HOSTS` | `--allowed-hosts` | none | Extra allowed Host values, comma-separated; `*` disables the check. See "Request origin" below |
| `OAD_ALLOWED_ORIGINS` | `--allowed-origins` | none | Origins allowed cross-origin (when embedding from another domain), comma-separated, e.g. `https://app.example.com`. The same list (plus `OAD_PUBLIC_URL`'s origin) drives three things: the Origin check on writes and WebSocket handshakes, CORS on `/api/v1` (pages on other domains calling the API and event streams directly), and which hosts an embedded iframe accepts `oad:token` from. See "Request origin" below |
| `OAD_SIGNED_URL_TTL` | | `86400` | Lifetime in seconds of signed file URLs (`?exp=&sig=`: images in `format=html`, `POST /files/sign`). Rounded up to a step (1/24 of the lifetime, at most an hour). See the note below |
| `OAD_RATE_LIMIT` | | `1200` | Requests per minute per token / session (per IP without one; per signature for signed URLs fetched without sign-in); `0` for no limit |
| `OAD_TRUSTED_PROXIES` | | none | Trusted reverse proxies: comma-separated IPs or CIDRs (e.g. `127.0.0.1,10.0.0.0/8,::1`). When the connection comes from one of them, `X-Forwarded-For` is walked right to left, skipping trusted proxies, and the first address that is not a proxy is taken as the client IP (used by the audit log, the failed-login limit and the per-IP request limit). Unset means trust nobody: only the TCP peer address is used and any `X-Forwarded-For` the client sends is ignored, so it cannot be spoofed. `X-Forwarded-Host` and `X-Forwarded-Proto` (used to build the public address in exports and sign-in callbacks, and in the Origin check) are also honored only when the connection comes from a trusted proxy; otherwise the server treats them as absent. With `OAD_PUBLIC_URL` set, the public address always comes from it |
| `OAD_MAX_UPLOAD_MB` | | `100` | Upload size limit (MB) |
| `OAD_TZ` | | system | Server time zone, IANA name such as `Europe/Berlin`. Used for "today", relative dates and time display in databases; falls back to the system zone if unknown |

> [!WARNING]
> **Two consequences of `OAD_SIGNED_URL_TTL`**:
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
| `OAD_CONTENT_URL` | none | A separate domain for artifact content, e.g. `https://usercontent.example.com` (scheme and host only). When set, that domain serves only `/c/…` and `/healthz`, and `/c/…` on the app domain returns 404. Requires `OAD_PUBLIC_URL` with a different domain; not supported in multi-tenant mode yet. When unset, the app's own domain is used (content still runs sandboxed, isolated by the CSP `sandbox`) |
| `OAD_CONTENT_CSP_SOURCES` | see description | Where artifact pages may load scripts, styles and fonts from, comma-separated, added to the defaults `https://cdnjs.cloudflare.com`, `https://cdn.jsdelivr.net`, `https://unpkg.com`, `https://cdn.tailwindcss.com` (fonts may also come from Google Fonts). `none` clears the defaults, e.g. `none,https://cdn.example.com` keeps only your own |
| `OAD_CONTENT_TICKET_TTL` | `43200` | Lifetime in seconds of content tickets (the part after `/c/`). The web app fetches a new one before it expires |
| `OAD_ARTIFACT_MAX_MB` | `64` | Limit on the total size of all files in one artifact version (MB). The per-file limit is `OAD_MAX_UPLOAD_MB` |
| `OAD_TYPES_DIR` | none | A directory of built-in artifact types: each subdirectory is one type (format in [Artifacts](artifacts.md#types)), used together with the types embedded in the binary; for the same id the one here wins. Read at startup; invalid ones are logged and skipped. Meant for developing types |
| `OAD_STATE_MAX_MB` | `32` | Limit on the total shared state of one artifact (MB). A single value is at most 256 KB, and an artifact has at most 10000 keys |
| `OAD_DB_MAX_MB` | `64` | Limit on the total db data of one artifact (MB). A row is at most 64 KB, and an artifact has at most 50 collections and 100,000 rows |
| `OAD_LLM_BASE_URL` | none | The model behind the artifact `sample` capability: base URL of an OpenAI-compatible API, e.g. `https://api.openai.com/v1` (the server posts to `<url>/chat/completions`). Set together with `OAD_LLM_MODEL`; when unset, `sample` returns 503 `not_configured` |
| `OAD_LLM_MODEL` | none | Model name |
| `OAD_LLM_API_KEY` | none | The upstream key, sent as `Authorization: Bearer`; never logged or returned. Can be left unset for a local model server that needs no key |
| `OAD_LLM_MAX_TOKENS` | `1024` | The most tokens one call may generate (pages asking for more get this many) |
| `OAD_LLM_RATE` | `20` | Calls per person per minute; beyond that 429 `rate_limited` |

> [!TIP]
> When serving others, set `OAD_CONTENT_URL`: user HTML then lives on a different domain from the app, so even a browser sandbox bug
> can't reach the app's cookies. Point both domains at the same server, and have the reverse proxy forward the content domain too.

## Storage

| Variable | Default | Meaning |
| --- | --- | --- |
| `OAD_DATABASE_URL` | none | `postgres://user:pass@host:5432/db`: use Postgres instead of SQLite in the data dir. Uploads and the search index stay in `OAD_DATA_DIR`. Add `?sslmode=require` for TLS (verified against public CAs); otherwise unencrypted |
| `OAD_BLOB_URL` | none | `s3://<bucket>/<prefix>?region=<region>&endpoint=<url>`: keep uploads and thumbnails in S3-compatible storage (AWS S3, MinIO, R2…). With `endpoint`, path-style addressing (MinIO-style); without, AWS virtual-hosted |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | none | Credentials for `OAD_BLOB_URL` (required); optional `AWS_SESSION_TOKEN`, `AWS_REGION` (when the URL has no region) |

## Multi-tenancy

| Variable | Default | Meaning |
| --- | --- | --- |
| `OAD_TENANTS` | none (single tenant) | `host:<domain>`: tenant by subdomain (`acme.docs.example.com` is tenant `acme`, `docs.example.com` itself is `main`); `header:<header name>`: by request header (e.g. `header:x-oad-tenant`; only behind a trusted reverse proxy). Each tenant's data lives in `<OAD_DATA_DIR>/tenants/<tenant>/`; with Postgres in schema `t_<tenant>`, with S3 under `<prefix>/<tenant>`. Tenant names: lowercase letters, digits, `-` |
| `OAD_TENANT_SECRET` | none | Optional for `header:`: also require `X-OAD-Tenant-Secret` to match |

Log level uses the standard `RUST_LOG` (default `info`), e.g. `RUST_LOG=warn` or `RUST_LOG=oad_server=debug`.

## Sign-in

| Variable | Flag | Default | Meaning |
| --- | --- | --- | --- |
| `OAD_AUTH` | `--auth` | `local` | `local`: built-in accounts; `header`: a host app signs people in and forwards user headers; `none`: single local user, no sign-in; `jwt`: the host signs JWTs (see [Embedding](embedding.md#jwt)) |
| `OAD_ADMIN_EMAIL`, `OAD_ADMIN_PASSWORD` | | none | `local` mode: when there are no users yet, create the admin (workspace owner) at startup. Ignored once any user exists |
| `OAD_SIGNUP` | | `invite` | `local` mode sign-up: `invite` only with an invite link; `open` anyone; `off` nobody |
| `OAD_USER_PASSWORD` | | none | Password for `open-agent-docs user add`; read from the terminal if unset |
| `OAD_HEADER_SECRET` | | none | Required in `header` mode: the `X-OAD-Secret` request header must match it |
| `OAD_JWT_SECRET` | | none | `jwt` mode: HS256 / HS384 / HS512 shared secret (give this and/or `OAD_JWT_JWKS_URL`) |
| `OAD_JWT_JWKS_URL` | | none | `jwt` mode: JWKS URL (RS256 / RS384 / RS512, ES256 / ES384, EdDSA). Cached by kid for 10 minutes; an unknown kid triggers a refetch (at most every 30 seconds) |
| `OAD_JWT_ISSUER`, `OAD_JWT_AUDIENCE` | | none | `jwt` mode: check `iss` / `aud` when set |
| `OAD_JWT_LEEWAY` | | `60` | `jwt` mode: allowed clock skew for expiry (seconds) |

### SSO (OIDC)

In `local` mode you can also connect an OIDC provider (Okta, Azure AD, Keycloak, Google Workspace...); the sign-in page gets an extra button. It's on when both `OAD_OIDC_ISSUER` and `OAD_OIDC_CLIENT_ID` are set.

| Variable | Default | Description |
| --- | --- | --- |
| `OAD_OIDC_ISSUER` | none | Issuer URL; discovery is `{issuer}/.well-known/openid-configuration` |
| `OAD_OIDC_CLIENT_ID`, `OAD_OIDC_CLIENT_SECRET` | none | Client ID; without a secret it's a public client (PKCE only). The callback URL is `<OAD_PUBLIC_URL>/api/v1/auth/oidc/callback` |
| `OAD_OIDC_SCOPES` | `openid email profile` | Scopes to request |
| `OAD_OIDC_LABEL` | `SSO` | Text on the sign-in button |
| `OAD_OIDC_ALLOWED_DOMAINS` | none (any) | Comma-separated email domains (e.g. `example.com`): people whose (provider-verified) email isn't in them can't sign in |
| `OAD_OIDC_TRUST_EMAIL` | off | `1` / `true`: when the provider-verified email matches an existing account, sign in as that account (and link the two on first sign-in). By default this only happens when `OAD_OIDC_ALLOWED_DOMAINS` is set and the email is in one of those domains; otherwise an email that matches an existing account is refused (`account_conflict`), so registering the same email at the provider isn't enough to get into someone else's account. Turn it on only if the provider's emails are trustworthy (your own company directory) |
| `OAD_OIDC_DEFAULT_ROLE` | `editor` | Role in the default workspace on first sign-in: `admin`, `editor`, `viewer`; `none` to wait for an invitation |
| `OAD_OIDC_GROUPS_CLAIM` | none | Name of the groups claim (e.g. `groups`): on every sign-in, workspace groups that have an SSO group name are synced from it |
| `OAD_OIDC_ONLY` | off | Show only the SSO button on the sign-in page (the password sign-in API still works) |

> [!WARNING]
> With OIDC configured, no `OAD_OIDC_ALLOWED_DOMAINS`, and sign-up not turned off (`OAD_SIGNUP` isn't `off`), anyone who can sign in at the provider gets a
> new account on first sign-in; the server logs a warning at startup. A company directory usually has its domains set; a public provider (such as Google) must.

## Notifications and fetching other sites

| Variable | Default | Meaning |
| --- | --- | --- |
| `OAD_WEBHOOK_ALLOW_PRIVATE` | off | `1` / `true`: allow webhooks to private addresses. Local development only; by default only public addresses (SSRF protection) |
| `OAD_FETCH_PROXY` | none | Proxy for fetching link previews (title, image, player), e.g. `http://127.0.0.1:7890` |
| `OAD_FETCH_ALLOW_CIDRS` | none | Private ranges link previews may fetch, comma-separated, e.g. `10.0.0.0/8`. Private addresses are refused by default |
| `OAD_GITHUB_TOKEN` | none | Token for the GitHub API when previewing GitHub links (higher rate limit) |

## Test-only

`OAD_UNFURL_SKIP` (skip link-preview steps), `OAD_FUZZ` (rounds of the Markdown fuzz test), `OAD_WRITE_OPENAPI=1` (regenerate
`docs/openapi.json`), `OAD_TEST_POSTGRES_URL` (run the whole server test suite on Postgres), `OAD_TEST_S3_URL` (test the blob store
against a real S3 / MinIO). Not used in deployments.

## Request origin (Host and Origin)

- **Host** guards against DNS rebinding. Always checked in `none` mode; in other modes only when `OAD_ALLOWED_HOSTS` or
  `OAD_PUBLIC_URL` is set. `localhost`, `127.0.0.1` and `[::1]` are always allowed. If you reach a `none`-mode server by another
  name or IP, add it to `OAD_ALLOWED_HOSTS`.
- **Origin**: requests that change data (POST / PUT / PATCH / DELETE) and WebSocket handshakes that carry an Origin must be
  same-origin, listed in `OAD_ALLOWED_ORIGINS`, or `OAD_PUBLIC_URL`. Requests without an Origin (agents, curl, server to server) pass.
- **CORS**: `/api/v1` sends CORS headers only to origins in that same list (preflight handled; `Authorization`, `Content-Type`, `Last-Event-ID`,
  `Accept-Language`, `X-Filename` and other request headers plus credentials allowed; `RateLimit-*`, `Retry-After`, `ETag` exposed). Other origins
  get none, so browsers block them. Event streams (SSE) work the same way.
- Behind a reverse proxy: set `OAD_PUBLIC_URL` and have the proxy pass the original `Host` (or `X-Forwarded-Host`). See [Deployment](deployment.md).
