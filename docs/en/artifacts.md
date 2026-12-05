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
| `artifact_state` | Read and write shared state |
| `artifact_versions` | Version list; `restore_version` restores one |

If `base_version` isn't the latest version nothing changes (`version_conflict`, with the latest version number): read again
and redo the change on the latest version.

The HTTP API lives under `/api/v1/workspaces/{ws}/artifacts` and `/api/v1/artifacts/{id}/…` (the `artifacts` tag in
[openapi.json](../openapi.json)). You can also import: `POST /api/v1/workspaces/{ws}/artifacts/import` with a zip or a single
HTML file as the body.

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
capability (`null` if not declared), `oaa.on('theme', …)`. Capabilities: `user`, `state` (shared state, synced live, with
revisions), `comments`, `assets`, `downloads`. The full types are in the `oaa.d.ts` returned by
`artifact_guide(topic: "capabilities")`.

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
  channel id and checks declared capabilities. The server checks declarations on the state and asset endpoints too.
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
