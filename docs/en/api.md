# HTTP API

[简体中文](../zh/api.md) · [Contents](README.md)

The full reference is OpenAPI 3.1: `GET /api/v1/openapi.json` on a running server (no sign-in needed), with a copy in the repo at
[docs/openapi.json](../openapi.json) (generated from the code; a test keeps it in sync). Generate a client from it with
`npx openapi-typescript docs/openapi.json -o api.d.ts`, or use `@open-agent-artifacts/client` (generated the same way). Swagger UI, Scalar, Redocly and similar tools can display it.

## Basics

- Every endpoint is under **`/api/v1`**; requests and responses are JSON (multipart for uploads and CSV import; binary for CSV export and files).
- **Versioning**: `/api/v1` only grows (new endpoints, new optional fields, new events) — nothing is changed or removed. Breaking changes go to a
  future `/api/v2`, with `v1` kept for a while. Clients should ignore unknown fields and events.
- Times are millisecond timestamps (UTC); ids are strings.
- **Compression**: JSON responses over 1KB are compressed with br or gzip according to `Accept-Encoding` (browsers and common HTTP libraries
  decode it for you). Live events (SSE), WebSocket and files are not compressed.
- **Page content formats**: `GET /pages/{id}/content` returns `{ markdown, version }`; `?format=json` returns the document tree `{ doc, version }`;
  `?format=html` returns read-only HTML `{ html, version, assets_expire_at }` (wrapped in `<div class="oad-content">`, whitelisted tags only, styled by
  `GET /embed/content.css`; see [Embedding](embedding.md#read-only-html)): images and files the caller can see are [signed URLs](#signed-file-urls),
  and `assets_expire_at` is when those signatures expire (ms; `null` when there are none). Writing (`PUT`) takes Markdown or the document tree.
- **Cross-origin**: pages on another domain calling the API directly need their origin in `OAA_ALLOWED_ORIGINS` (`/api/v1` sends CORS headers
  only to those; see [Configuration](configuration.md#request-origin-host-and-origin)).
- **First screen of a big page**: `GET /pages/{id}/content?limit=N` (any `format`) returns only the first N top-level blocks,
  plus `total` (how many there are).

## Authentication

Tried in this order (see [Configuration](configuration.md#sign-in) and [Embedding](embedding.md)):

| Method | How |
| --- | --- |
| Agent token | `Authorization: Bearer oad_…` (from the Agent settings; agents can also use MCP at `/mcp`) |
| Session | The `oad_session` cookie after `POST /auth/login`, or `Authorization: Bearer <session token>` |
| JWT (`OAA_AUTH=jwt`) | `Authorization: Bearer <jwt>`, `?token=<jwt>` or the `oad_token` cookie |
| Header (`OAA_AUTH=header`) | The host forwards `X-OAD-Secret` and `X-OAD-User-Id` / `-Name` / `-Email` |

WebSockets (`/api/v1/sync/{page}`) can't carry headers in browsers; use the cookie or `?token=`.

## Errors

Errors are an HTTP status plus `{ "error": { "code": "...", "message": "..." } }`. `message` follows the caller's language (the user's / agent's
setting > `Accept-Language` > Chinese); programs should look at `code`:

| code | Status | When |
| --- | --- | --- |
| `bad_request` | 400 | Invalid parameters |
| `unauthorized` | 401 | Not signed in / bad token |
| `forbidden` | 403 | Not allowed (read-only member writing, not a member…) |
| `demo_read_only` | 403 | The demo account (`OAA_DEMO_USER`) tried to change something; see [Configuration](configuration.md#demo-sign-in) |
| `not_found` | 404 | Doesn't exist (or you can't see it) |
| `conflict` | 409 | Conflict (duplicate name, email already registered) |
| `gone` | 410 | Existed but no longer valid (expired / revoked invite) |
| `too_large` | 413 | Upload or imported file too large |
| `invalid_document` | 400 | The imported file can't be read (a broken docx, Markdown that isn't UTF-8) |
| `too_many_requests` | 429 | Rate limited (with `Retry-After`) |
| `bad_gateway` | 502 | Fetching from another site failed (link previews) |
| `internal` | 500 | Server error |

## Pagination

Long lists use cursors: `?limit=&cursor=`; the response has `next_cursor`, `null` on the last page, otherwise pass it back. Currently: page versions,
database history, trash, agent notifications, the inbox. Other lists (pages, members, comments…) come in full; database rows use
`GET /databases/{id}/rows?since=<seq>` for increments, and queries use `offset`.

## Rate limits

Each caller gets `OAA_RATE_LIMIT` requests per minute (default 1200, `0` = unlimited). A recognized sign-in (a valid session or token) is counted per
account, a file URL with a valid signature per file, and everything else (not signed in, an unknown token, a bad signature) per IP, so making up a
new token for every request doesn't get you a fresh allowance. Every response carries:

| Header | Meaning |
| --- | --- |
| `RateLimit-Limit` | Per-minute limit |
| `RateLimit-Remaining` | Requests left this minute |
| `RateLimit-Reset` | Seconds until reset |

Over the limit you get 429 `too_many_requests` with `Retry-After` (seconds). Failed sign-ins have their own limit: 10 failures per IP + email per 15 minutes, and 50 per IP across
all emails; once over, even the right password is refused until the window passes.

## Who can read an uploaded file

Every uploaded file has a **home node** (a page, database, row or artifact): anyone who can see that node can read the file, and so can the uploader
and workspace admins. Mentioning a file's URL in content doesn't count: writing someone else's private file URL into your own page doesn't let you
read it, and sharing that page publicly doesn't expose it.

- **Set the home when uploading**: `POST /workspaces/{ws}/files?page_id=<node>`. You must be able to edit the node (view-only is 403; an invisible
  node is treated as missing, 404). The web editor always sends the current page. Without `page_id` the file starts with no home (only the uploader and admins can read it);
  the first node the uploader writes it into through the API or MCP (page content, a database files cell, an artifact) becomes its home.
- **Placing it in another node makes a copy**: when someone writes a file that lives elsewhere into another node and can read that file at that moment,
  the server makes a copy homed in the target node (it shares the stored bytes, so it takes no extra space) and rewrites the reference to the new file.
  If the writer can't read the file, nothing is copied or rewritten and the reference simply won't open.
  - Images and files pasted or dropped into the web editor: the editor calls `POST /files/{id}/copy` (`{ "page_id": "<node>" }`; you need to be able to
    read the file and write the node), inserts the original URL first and swaps in the new one when the copy comes back. Hosts embedding the editor get
    this by passing `media.copyFile` (`clientFileCopier(client, pageId)`).
  - Writing page content through the API or MCP (replace, block edits, append), writing database files cells, importing Markdown / Word and publishing
    artifacts: the server copies and rewrites automatically. Copies made for a database files cell are homed in the database (rows follow the database's access).
- **The cost**: if a file URL is handed out directly instead of being pasted or written (a `/api/v1/files/…` link sent in chat, HTML a host builds itself),
  the recipient can open it only if they can see the file's home node. To show it to people who can't, put the file into a page they can see (paste it or
  write it through the API, which makes a copy), or use a signed URL or a share link.
- When upgrading from a version before M5, existing files get their home once, at the first start: among the nodes that reference the file,
  the earliest-created one that is not in the trash and that the uploader created or edited (for a database row: wrote that cell or created
  the row). References other people wrote into their own pages don't count. Files with no such node (no references, only other people's
  pages, or only trashed pages) can be read only by the uploader and admins; once an admin knows where one belongs, run
  `open-agent-artifacts file unowned` on the server to list them and `open-agent-artifacts file claim <file id> <node id>` to home it.

## Signed file URLs

Uploaded files (`GET /files/{id}`, `/files/{id}/{name}`) and rehosted images (`GET /media/{hash}`) need sign-in, but `<img>`, `<video>` and links
can't send `Authorization`. Signed URLs work without signing in:

```sh
curl -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"urls": ["/api/v1/files/Qj1y9Gufp11a/pic.png", "Qj1y9Gufp11b", "/api/v1/media/9f86d0…"]}' \
  https://docs.example.com/api/v1/files/sign
# { "urls": ["/api/v1/files/Qj1y9Gufp11a/pic.png?exp=1763712000&sig=…", "/api/v1/files/Qj1y9Gufp11b?exp=…&sig=…", null], "expires_at": 1763712000000 }
```

- `POST /files/sign`: `urls` takes file URLs (root-relative or absolute, `?w=` allowed), rehosted image URLs, or bare file ids, up to 500 per call.
  The returned `urls` match the request one to one and **only cover what the caller can see** (`null` for files in workspaces you're not in,
  missing files, or URLs that aren't this server's files); `expires_at` is the expiry (ms).
- A signed URL is the original URL plus `?exp=<unix seconds>&sig=<base64url(HMAC-SHA256(key, "<file id or media hash>|<exp>"))>`. The signature
  doesn't cover the thumbnail width `w` or the file name, so add `&w=320` yourself. Lifetime: `OAA_SIGNED_URL_TTL` (24 hours by default),
  rounded up to a step so URLs signed close together are identical (browser caches can reuse them).
- With a valid signature the file is served without sign-in (browsers cache it until expiry); expired gives 403 `signature_expired`,
  wrong gives 403 `bad_signature` (still served if you're signed in and can see it).
- Images and files in `GET /pages/{id}/content?format=html` are already signed; `assets_expire_at` is their expiry.

> [!WARNING]
> 1. **They expire**: signatures on image and file URLs in the `format=html` output expire after 24 hours by default (`OAA_SIGNED_URL_TTL`).
>    If the host caches the HTML (knowledge-base front ends often do), don't cache it longer than that: fetch it again before it expires,
>    or schedule a refresh from `assets_expire_at` in the response.
> 2. **Whoever has it can open it**: anyone who gets this HTML (or a signed URL) can open its images and files without signing in until they
>    expire. Where documents must not leak, shorten the lifetime; for content meant to stay public, use a share link.

## Deleting and the trash

- Deleting a page (`DELETE /pages/{id}`) and deleting rows (`DELETE /databases/{db}/rows`, `DELETE /databases/{db}/rows/{row}`, which the web table uses;
  undoing an "add row" counts too) move them to the trash together with the pages under them (rows can have pages under them). The trash shows the item you
  deleted; restoring it brings back everything deleted with it, and so does undoing a row deletion.
- You need edit access to the node you delete. Pages under it that you can't edit (someone made them private, or you can only view them) are not deleted
  but moved out: under the deleted node's parent; for a row, under the database's parent (to the top level if the database is at the top level); to the top
  level if that parent is gone (in the trash). Moved pages always have their own access settings, so who can see and edit them doesn't change; people who can
  see them get `page.moved`. The `deleted` list in the response only contains what you can see.
- Deleting permanently (`DELETE /trash/{id}`; the server also empties items that have been in the trash for 30 days) only removes what is in the trash: pages
  under it that you can't edit are split out (as their own trash item if they are in the trash, or moved to the top level if not). Pages that are not in the
  trash are never removed; they move to the top level with the same access (pages without their own settings first get a copy of the settings they had).
  Uploaded files and artifact content that nothing uses any more are removed from file storage in the background; the request doesn't wait for that.

## Suggestions

Changes agents make with `mode: "suggest"` on `edit_page` / `rewrite_page` are suggestions (see [Markdown](markdown.md#suggestions)).
To handle them:

| Method path | Notes |
| --- | --- |
| `GET /pages/{id}/suggestions` | `[{ id, author, created_at, inserted, deleted, blocks }]`, one group per change, in document order. `inserted` / `deleted` are text summaries (at most 200 characters each); `blocks` are the top-level blocks involved |
| `POST /pages/{id}/suggestions/{sid}/accept` | Accept a group: inserted text stays, deleted text and blocks go. Returns `{ ids, action }`; 404 for an unknown id |
| `POST /pages/{id}/suggestions/{sid}/reject` | Reject a group: the other way round |
| `POST /pages/{id}/suggestions/resolve` | `{ "action": "accept" \| "reject", "author": "<person or agent id>" }`: handle all of them (or one author's) at once; returns the handled `ids` |

- You need to be able to edit the page (an editor, or an agent with write scope). Accepting or rejecting is a normal edit on the
  server: it shows up live on the web and goes into the version history.
- Afterwards an SSE `page.suggestions { page_id, ids, action, by }` is sent; for suggestions made by an agent, that agent gets a
  notification with `type: "suggestion"` (see [Agents](agents.md#notifications)).

## Import and export

```sh
# Export: md / html / docx, as an attachment named after the title
curl -OJ -H "Authorization: Bearer $TOKEN" "https://docs.example.com/api/v1/pages/$PAGE/export?format=docx"
# Import Markdown or Word as a new document (returns the page, like creating one)
curl -H "Authorization: Bearer $TOKEN" --data-binary @report.docx \
  "https://docs.example.com/api/v1/workspaces/$WS/import?filename=report.docx&parent_id=$PARENT"
```

- `GET /pages/{id}/export?format=md|html|docx` (md by default) exports the original text (suggestions treated as rejected,
  placeholders skipped), with this site's image, file and page URLs made absolute (`OAA_PUBLIC_URL`, or the request's host).
  `md` starts with `# Title`; `html` is a standalone file with inline styles; `docx` is generated on the server (headings,
  paragraphs, bold / italic / strikethrough / code / links, lists and to-dos, quotes, code blocks, tables, images, dividers), with
  images taken from storage (a link when unavailable) and embedded database views exported as tables (at most 1000 rows).
  Non-ASCII file names go in `filename*` of `Content-Disposition`.
- `POST /workspaces/{ws}/import?parent_id=&title=&filename=`: the body is the file itself (`text/markdown` or the docx
  Content-Type; otherwise the extension of `filename` decides), or a multipart `file` field. Without `title`, the document's own
  title is used (Word's Title style, or the first level-1 heading, which is then removed from the body), then the file name.
  Images in Word files are stored as attachments of the new page. At most 20 MB (413 `too_large` beyond); 400
  `invalid_document` when it can't be read.
- PDF: the web app's print view ("More → Export PDF"); the server doesn't generate PDFs.

## Live events and webhooks

- Workspace events: `GET /workspaces/{ws}/events` (SSE). Event names and payloads are in OpenAPI's `webhooks`: `page.created`, `page.updated`,
  `page.moved`, `page.deleted`, `page.purged`, `db.changed` (then fetch `rows?since=`), `db.schema`, `comment.*`, `thread.updated`, `page.suggestions`, `notification`,
  `workspace.updated`; `resync` means events were missed — reload.
- Collaborative editing: `/api/v1/sync/{page}`, the standard y-websocket protocol.
- Agent webhooks: POST to the agent's URL with an `AgentNotification` body and headers `X-OAD-Timestamp`,
  `X-OAD-Signature: sha256=<hex(HMAC-SHA256(secret, "<timestamp>.<body>"))>`, `X-OAD-Delivery`; any 2xx counts as delivered. See [Agents](agents.md) for verification.
