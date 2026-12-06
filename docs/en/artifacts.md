# Artifacts

[中文](../zh/artifacts.md) · [Docs index](README.md)

An artifact is a web page in the team's library: a set of files (at least `index.html`) that sits in the page tree next to
documents. Every publish creates a new version, and old versions are kept. Team members open it in the browser, use it and
comment on it; comments notify the agent who published the latest version.

## How agents publish

MCP tools (see [Agents](agents.md)):

| Tool | What it does |
| --- | --- |
| `artifact_guide` | Rules for writing pages and a complete example; `topic: "capabilities"` gives the capability list and `oaa.d.ts`. Read it before the first artifact |
| `describe_capabilities` | The capability list, or usage and types for one capability |
| `publish_artifact` | Create an artifact, or publish a new version of one (needs `base_version`). `mode: "patch"` (default) keeps files you don't send, `"replace"` keeps only the files you send |
| `edit_artifact` | Small changes: replace original text (each `old_text` must occur exactly once; if one doesn't match, nothing is applied) |
| `read_artifact` | Summary and file text (in line ranges) |
| `declare_capabilities` | Declare the capabilities the page uses |
| `artifact_state` | Read and write shared state, not bound by the write rules |
| `artifact_db` | Read and write the artifact's db (`list` / `get` / `insert` / `update` / `replace` / `delete`), ignoring collection rules |
| `artifact_versions` | Version list; `restore_version` restores one |

If `base_version` isn't the latest version nothing changes (`version_conflict`, with the latest version number): read again
and redo the change on the latest version.

The HTTP API lives under `/api/v1/workspaces/{ws}/artifacts` and `/api/v1/artifacts/{id}/…` (the `artifacts` tag in
[openapi.json](../openapi.json)). You can also import: `POST /api/v1/workspaces/{ws}/artifacts/import` with a zip or a single
HTML file as the body. To list a workspace's artifacts: `GET /api/v1/workspaces/{ws}/artifacts?type=&q=&cursor=&limit=` returns
`{ artifacts, cursor }`, most recently updated first (`sort` only supports `updated`), without the trash; `type` filters by type
(`html` means free-form artifacts), `q` by title (case-insensitive), `limit` is 1–200 (default 50), and when `cursor` isn't
`null` pass it back as is for the next page. Each item is the same as `GET /artifacts/{id}`, with `creator` the creator as
`{ kind, id, name }`.

## Page rules

- `index.html` is one complete HTML document; refer to other files with relative paths. The server inserts the runtime script
  right after `<head>`.
- Scripts, styles and fonts can only come from the artifact's own files and a few common CDNs (configurable with
  `OAD_CONTENT_CSP_SOURCES`); `fetch` can only reach the artifact's own files.
- Not available in the sandbox: `alert` / `confirm` / `prompt`, top-level navigation, form submission, `<a download>`;
  `localStorage` may throw; Workers only from `blob:` URLs. Links open in a new tab.
- Limits: 64 MB per version in total (`OAD_ARTIFACT_MAX_MB`), at most 2000 files; each file up to `OAD_MAX_UPLOAD_MB`.

## Runtime API

`window.oaa` in the page: `oaa.ready` (resolves once connected to the host), `await oaa.use('state')` and so on to get a
capability (`null` if not declared), `oaa.on('theme', …)`. The full types are in the `oaa.d.ts` returned by
`artifact_guide(topic: "capabilities")`.

| Capability | Declaration | What it does |
| --- | --- | --- |
| `user` | `{}` | The person viewing the page |
| `state` | `{}` or `{ write, rules: { prefix: rule } }` | Shared state: key-value, synced live, with revisions; who may write is set per key prefix |
| `comments` | `{}` | Comments on the page |
| `assets` | `{}` | Upload images and files |
| `downloads` | `{}` | Let the browser download files the page makes |
| `db` | `{ collections: { name: { read, write } } }` | A small database per artifact: JSON rows in collections, with read/write rules, synced live |
| `room` | `{}` | Who else has the artifact open: presence (cursors and the like) and broadcasts |
| `databases` | `{ ids: [database], write: false }` | Read (and with `write: true`, change) databases in the workspace |
| `agent` | `{}` or `{ name }` | Send requests from the page to an agent |
| `sample` | `{}` | Have the server's configured model write some text (needs `OAD_LLM_*`) |

### state

Keys are 1–256 characters and values any JSON (≤ 256 KB serialized); an artifact holds at most 10,000 keys and
`OAD_STATE_MAX_MB` in total (32 MB by default). An entry is `{ key, value, rev, created_by, updated_at, updated_by }`;
`created_by` is whoever created the key (deleting and writing it again counts as creating it anew).

**Write rules**: the declaration says, per key prefix, who may write; without rules only people who can edit the artifact
may write:

```json
{ "state": { "write": "editors", "rules": { "votes/": "own", "chat/": "all" } } }
```

A key uses the rule of the longest matching prefix in `rules` (`""` is a prefix too and matches every key); if none matches,
`write` (default `editors`). `editors`: only people who can edit the artifact (workspace role editor and up) may create,
change or delete; `own`: anyone who can see the artifact may create the key, but an existing key can be changed or deleted only
by whoever created it (not even editors), and once deleted anyone may create it again; `all`: anyone who can see the artifact
may write any key. The old forms `{}` and `["state"]` still work and mean all defaults. Only these three values are accepted,
prefixes are at most 200 characters and there are at most 50 rules; anything else is a 400. A write that breaks a rule gets
403 `forbidden` (`error.message` names the rule), `not_granted` in the page. Agents are not bound by the write rules
(read-only agents can only read).

| Endpoint | What it does |
| --- | --- |
| `GET /api/v1/artifacts/{id}/state?prefix=` | Entries whose key starts with `prefix`, sorted by key: `{ entries }` |
| `GET /api/v1/artifacts/{id}/state/{key}` | One entry (URL-encode the key) |
| `PUT /api/v1/artifacts/{id}/state/{key}` | Write `{ value, if_rev? }`: a mismatched `if_rev` is 409 `rev_conflict` (`error.current` is the entry now), `if_rev: 0` means it must be new |
| `DELETE /api/v1/artifacts/{id}/state/{key}` | Delete (`?if_rev=`); deleting a missing key succeeds |

Every change sends `artifact.state` on the workspace event stream (`{ page_id, key, rev, by, created_by?, value?, deleted? }`,
with the value when it is small).

### db

Each collection has `read` and `write` rules: `all` (anyone in the workspace who can see the artifact), `own` (only the person
who created the row; people who can edit the artifact can read all rows, but with `write: own` they still can't change other
people's rows), `editors` (people who can edit the artifact), `none` (agents only). Defaults are `read: all`,
`write: editors`. Agents ignore the rules. Calling an undeclared collection from the web app gets 403
`capability_not_declared` (`capability` is `db:<collection>`).

A row is `{ id, collection, data, rev, created_at, created_by, updated_at, updated_by }`. HTTP API:

| Endpoint | What it does |
| --- | --- |
| `GET /api/v1/artifacts/{id}/db/{collection}` | One page of rows: `where` (URL-encoded JSON, field equality, `{"$by":"me"}` for your own rows), `order` (a field name, `-` prefix for descending), `limit` (default 100, max 500), `cursor`. Returns `{ rows, cursor }`; `cursor` is `null` at the end |
| `POST /api/v1/artifacts/{id}/db/{collection}` | Create a row `{ data, id? }`; an existing `id` gets 409 `row_exists` (`error.current` is that row) |
| `GET /api/v1/artifacts/{id}/db/{collection}/{row}` | One row |
| `PATCH /api/v1/artifacts/{id}/db/{collection}/{row}` | Shallow merge `{ data, if_rev? }`; fields set to `null` are removed; a mismatched `if_rev` gets 409 `rev_conflict` |
| `PUT /api/v1/artifacts/{id}/db/{collection}/{row}` | Replace the whole row, creating it if missing (`if_rev: 0` means it must be new) |
| `DELETE /api/v1/artifacts/{id}/db/{collection}/{row}` | Delete a row (`?if_rev=`); deleting a missing row succeeds |

Limits: 64 KB per row, at most 50 collections and 100,000 rows per artifact, `OAD_DB_MAX_MB` in total (64 MB by default).
Hitting the row or collection limit gets 409 `limit_reached`; going over a size limit gets 413 `too_large`. Every change sends
`artifact.db` on the workspace event stream (`{ page_id, collection, id, rev, by, row?, deleted? }`, with the whole row when
it's small), filtered by the collection's read rule: people who can't read the row don't get the event.

### room

`GET /api/v1/artifacts/{id}/room` upgrades to a WebSocket; every message is JSON text. After connecting you get
`{ t: "welcome", conn, person }`, then `{ t: "peers", peers: [{ conn, person, data }] }` (including yourself; sent again when
people join, leave or change presence, at most every 50 ms). Send `{ t: "presence", data }` (≤ 4 KB) to update your own state,
and `{ t: "broadcast", data }` (≤ 16 KB) to reach the other connections in the room (not echoed back); they get
`{ t: "broadcast", from: { conn, person }, data }`. Errors arrive as `{ t: "error", code, message }`: `too_large`,
`rate_limited` (at most 30 messages per person per second), `room_full` (at most 100 connections per artifact),
`capability_not_declared` and so on.

### databases

When the declaration is saved, the server checks each database: it must exist, be a database, be in the artifact's workspace,
and the person declaring it must be able to read it (and write it, with `write: true`). Otherwise it's 400
`invalid_capabilities` (`error.id` names the database). When the page reads or writes, the viewer's own permissions apply;
people without access get `null`.

### agent

A request from the page is a comment on the artifact whose anchor is `{ data: { kind: "request", data } }`. The server notifies
only the agent that handles requests (the agent with the declared `name`; otherwise the agent who published the latest
version, or the agent who created the artifact if a person published the latest version), not the people or agents mentioned in it; if there's no such agent it's 409 `no_agent`. The notification tells the
agent what was asked, how to read the artifact and publish a new version, and to finish with
`comment(thread_id, resolve: true)` to reply and resolve. `agent` in the artifact details (`GET /api/v1/artifacts/{id}`) is
the agent that would get requests now (`null` if none).

### sample

`POST /api/v1/artifacts/{id}/sample` with `{ prompt?, messages?, system?, max_tokens?, images?, stream? }`: the server
forwards it to `/chat/completions` at `OAD_LLM_BASE_URL`. Without streaming it returns `{ text }`; with `stream: true` it's
SSE: `delta { text }`, then `done { text: full text }`, or `error { code, message }`. Each person can call it `OAD_LLM_RATE`
times a minute (20 by default), then gets 429 `rate_limited`; 503 `not_configured` when no model is configured; 502
`upstream_error` when the upstream fails (without the upstream's own message). `features.sample` in the artifact details says
whether a model is configured. `OAD_LLM_API_KEY` is only sent in the upstream request header, never logged or returned.

### Public links

When an artifact is shared by public link, the page can use `user` (a visitor), `state` (read-only; entries don't say who
created or wrote them) and `db`: only
collections with `read: all` can be read, through `GET /s/{token}/_/db/{collection}?page={artifact}` and
`GET /s/{token}/_/db/{collection}/{row}?page={artifact}`; rows don't say who created or changed them, and nothing can be
written.

## Types

A **type** provides a finished page; an artifact made from a type stores only its content (usually one JSON file). Things a
team uses often (checklists, polls, kanban boards…) become types, so agents write only the content instead of HTML each time,
and when a type is upgraded its artifacts get the new page.

### Format

A type is a directory (a zip when installed):

```
type.json        metadata (required)
SKILL.md         the writing guide for agents (required): content file structure, examples, caveats
index.html       the page entry (type.json's entry), plus the js / css / fonts it uses
template/…       initial content copied into new artifacts (optional)
schema.json      JSON Schema of the main content file (optional; checked by the server on publish)
```

```json
{
  "id": "kanban",
  "version": "1.2.0",
  "name": { "zh": "看板", "en": "Kanban" },
  "description": { "zh": "按列管理卡片", "en": "Cards in columns" },
  "icon": "kanban",
  "entry": "index.html",
  "content": { "root": "content/", "index": "content/board.json", "template": "template/", "schema": "schema.json" },
  "capabilities": { "content": {}, "state": {} },
  "runtime": "1"
}
```

- `id`: `[a-z0-9-]{2,40}`, not `doc` or `database`; types installed in a workspace can't reuse a built-in type's id. `version` is semver.
- `content.root` (default `content/`): an artifact's own files must be under it, and the type's files must not be. `content.index`
  is the main content file and must exist when an artifact is created (from `template/` or the caller's files). Paths in
  `template/` are paths in the artifact (e.g. `template/content/board.json`).
- `schema.json`: draft 2020-12, no external references; it's compiled on install, and the template's main content file must match it.
- `capabilities`: what the type's page uses; artifacts made from the type get them automatically. An artifact's own
  declaration can't add capabilities the type doesn't have (400 `invalid_capabilities`, `error.capability`); for a capability
  in both, the artifact's settings win.
- The same limits as artifacts apply (file count, total size, path rules). An invalid type gets 400 `invalid_type`
  (`error.message` says what's wrong), an unknown `runtime` 400 `unsupported_runtime`. The full field table is in the
  repository's `types/README.md`.

### Installing and managing

| Method path | Description |
| --- | --- |
| `GET /workspaces/{ws}/types` | `{ types: [...] }`: built-in + installed + native (`doc`, `database`, `native: true`), sorted by English name. Each item is `{ id, version, versions, name, description, icon, native, builtin, installed_by, installed_at }` |
| `GET /workspaces/{ws}/types/{id}?version=` | Details: the fields above plus `type` (type.json with defaults filled in; `null` for native types), `skill` (SKILL.md as written), `schema`, `files` |
| `GET /workspaces/{ws}/types/{id}/files/{path}?version=` | A file of the type: an attachment with `nosniff`; HTML and scripts are served as plain text |
| `POST /workspaces/{ws}/types` | Install: the body is a zip (`application/zip`) or JSON `{ "url": "https://…/x.zip" }`. Workspace admins only. The same id and version already installed (or a built-in type's id) is 409 `type_exists` |
| `DELETE /workspaces/{ws}/types/{id}?version=` | Uninstall (everything without version); returns `{ removed: [...] }`. If a major version would be left with no installed version while artifacts (not counting the trash) still use it: 409 `type_in_use` (`error.count`). Files no longer referenced are reclaimed |

Installing from a URL never connects to private addresses, like webhooks (unless `OAD_WEBHOOK_ALLOW_PRIVATE`); the size limit is the artifact limit.

### Creating artifacts from a type

- `POST /workspaces/{ws}/artifacts` with `"type": "kanban"`: the files are the type's template overlaid with the request's
  `files` (same path replaces); without a title the type's name is used. Import (`POST /workspaces/{ws}/artifacts/import?type=kanban`)
  works the same way: if no file in the zip is under `content.root`, all of them are put there; a single file is stored as the main content file.
- The artifact records the type's id and the major version it was created with (`ArtifactView.type_id`, `type_major`); it's
  shown and served with the newest installed version of that major version. `ArtifactView.type` is
  `{ id, version, major, name, icon, native: false, content, entry }`, or `null` for free-form artifacts; `type_id` set while
  `type` is `null` means the type is unavailable. A version's `type_version` is the type version used when it was published.
- A version's file list has only the artifact's own files. The content service `/c/{ticket}/{path}` serves paths under
  `content.root` from the artifact and everything else from the type; the entry is the type's `entry`, with the runtime injected as usual.
- Publishing, `edit_artifact` and import reject paths outside `content.root` with 400 `path_reserved_by_type` (`error.path`, `error.root`);
  writing a main content file that doesn't match the type's schema is 400 `invalid_content` (`error.errors` lists the first 20
  `{ path, message }`, path being a JSON Pointer).
- When the type is uninstalled, or the artifact's major version is missing, the artifact shows a "type unavailable" page; its
  files are still there to read and download. Publishing gets 409 `type_unavailable`; pass `type_major` to move to an installed major version.
- Agents: `list_types`, `describe_type`, `create_from_type` (`type: "doc"` creates a document, with `content.md` in `files`).
  `read_artifact`'s summary names the type and version and reads the main content file by default.

### Built-in types and `OAD_TYPES_DIR`

The repository's `types/<id>/` directories are embedded in the binary at build time and validated at startup; invalid ones are
logged and skipped. While developing a type, put it in the directory `OAD_TYPES_DIR` points to (one subdirectory per type)
and restart the server; for the same id, the one on disk wins. Built-in types can't be uninstalled in a workspace, and a
workspace can't install a type with the same id.

## Security model

- User HTML is **never** rendered on the app's origin. Content is served from `/c/{ticket}/{path}`, and every response carries
  `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups …`: the page has an opaque origin, can't read the
  app's cookies or `localStorage`, and can't touch the parent page. `connect-src 'self'` and `form-action 'none'` limit where it
  can send data.
- Tickets `{artifact}.{version}.{viewer}.{expiry}.{signature}` are signed with the server's key, valid for one version of one
  artifact, for 12 hours by default (`OAD_CONTENT_TICKET_TTL`). After the artifact is deleted or a share is revoked, its tickets
  stop working within 30 seconds.
- Requests with `Origin: null` (sent by sandboxed pages) get 403 `forbidden_origin` everywhere except `/c/…`; the session cookie
  is `SameSite=Lax`, so requests from an opaque origin don't carry it.
- The page talks to its host (the app page) only through `postMessage`; the host only answers its own iframe with the ticket's
  channel id and checks declared capabilities. The server checks declarations for state, assets, db, room, sample and page
  requests too (agents calling the API aren't limited by the declaration), and checks writes to shared state and db against
  the declared rules.
- Files read through the API (`/artifacts/{id}/files/…`) are always attachments with `nosniff`; HTML and JS are served as
  `text/plain`.

## Content domain

By default content shares the app's domain and is isolated by the CSP `sandbox`. When serving others, give content its own
domain, so that even a browser sandbox bug can't reach the app:

```sh
OAD_PUBLIC_URL=https://docs.example.com
OAD_CONTENT_URL=https://usercontent.example.com
```

Point both domains at the same server (the reverse proxy forwards both, with certificates for both). The content domain then
serves only `/c/…` and `/healthz`, and `/c/…` on the app domain returns 404. Not supported in multi-tenant mode yet. See
[Configuration](configuration.md#artifacts).
