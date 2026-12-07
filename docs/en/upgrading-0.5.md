# Upgrading from 0.4 to 0.5

[简体中文](../zh/upgrading-0.5.md) · [Contents](README.md)

As of 0.5 the project is called Open Agent Artifacts (formerly Open Agent Docs). The binary, the image, the Homebrew formula and
the packages for every language have new names. Your data and configuration don't need to change: the old environment variables
still work, and the database file, the default data directory, the API paths and existing tokens are all the same.

0.5 is also the first release with artifacts, and it adds per-page access control. Access control changes how some existing
features behave, so read [Behavior changes](#behavior-changes) before you upgrade. Coming from 0.3 or an earlier 0.x? The steps are the
same: the migrations run from whatever version you have up to the latest.

## Steps

1. **Back up first.** On its first start, 0.5 upgrades the database to the new schema (migrations 007 to 013, for SQLite and
   Postgres alike). After that, 0.4 can't use the data any more; the only way back to 0.4 is the backup.
   ```sh
   # SQLite (the default); works while the server is running
   sqlite3 data/oad.db ".backup 'oad-before-0.5.db'"
   cp -a data/blobs blobs-before-0.5
   # Postgres
   pg_dump "postgres://…" > oad-before-0.5.sql      # your connection string
   ```
   If your files are on S3, the upgrade doesn't touch them; backing up the database is enough.
2. Stop the old server, switch to the new program as described below, and start it with **the same data directory** (or the same
   `DATABASE_URL`).
3. Check the startup log: once the migrations have run and the server is listening, you're done. If you set both the old and the
   new name of the same environment variable, the log has a warning naming them (values are never logged).

## New names

| | 0.4 | 0.5 |
| --- | --- | --- |
| Binary | `open-agent-docs` | `open-agent-artifacts` |
| Docker image | `ghcr.io/kadaliao/open-agent-docs` | `ghcr.io/kadaliao/open-agent-artifacts` |
| Homebrew | `kadaliao/tap/open-agent-docs` | `kadaliao/tap/open-agent-artifacts` |
| GitHub repository | `kadaliao/open-agent-docs` | `kadaliao/open-agent-artifacts` (the old URL redirects) |
| Environment variables | `OAD_*` | `OAA_*` (the old names still work) |
| npm | `@open-agent-docs/*` | `@open-agent-artifacts/*` (same package names after the scope) |
| Python client | `open-agent-docs`, `import open_agent_docs` | `open-agent-artifacts`, `import open_agent_artifacts` |
| Python in-process server | `open-agent-docs-server` | `open-agent-artifacts-server` |
| Rust | `open-agent-docs`, `use open_agent_docs` | `open-agent-artifacts`, `use open_agent_artifacts` |
| Go | `github.com/kadaliao/open-agent-docs/sdks/go` | `github.com/kadaliao/open-agent-artifacts/sdks/go` (the package is still `oad`) |

What happens to the old names: the old npm packages are marked deprecated, pointing to the new names; the old PyPI, crates.io
and Go names get no further updates; the old image name is still pushed during 0.5.x and not after that.

**Unchanged**: the database file `oad.db`, the default data directory `./data`, the HTTP API paths, cookies (nobody gets signed
out), tokens (still starting with `oad_`), Web Component tag names such as `<oad-editor>`, the `oaa` global in artifact pages,
and the CLI subcommands.

### Binary

Download the new archive from the [releases page](https://github.com/kadaliao/open-agent-artifacts/releases/latest). The program
is now called `open-agent-artifacts`, with the same flags and subcommands. In a systemd unit or similar, change the `ExecStart`
path and keep `--data-dir` as it is.

### Docker

Switch the image name, but **keep the volume**:

```sh
docker pull ghcr.io/kadaliao/open-agent-artifacts
docker stop oad && docker rm oad
docker run -d --name oad -p 8848:8848 -v oad-data:/data ghcr.io/kadaliao/open-agent-artifacts
```

With Docker Compose, change `image:` to `ghcr.io/kadaliao/open-agent-artifacts:latest`, leave `volumes` alone, and run
`docker compose up -d`. The image still has an `open-agent-docs` command (pointing to the new program), so a custom command line
keeps working for now.

### Homebrew

The tap records the rename, so `brew update` moves an installed `open-agent-docs` to the new name:

```sh
brew services stop open-agent-docs
brew update
brew upgrade open-agent-artifacts
brew services start open-agent-artifacts
```

Your data stays in `$(brew --prefix)/var/open-agent-docs`; the new `var/open-agent-artifacts` is a link to it, and nothing is
moved. The log goes to `$(brew --prefix)/var/log/open-agent-artifacts.log`. The `open-agent-docs` command is still there,
pointing to the new program.

### Environment variables

**Nothing to change.** Every `OAD_X` has a new name `OAA_X`, and the old one still works; if both are set, `OAA_X` wins. Use the
new names in new configuration. The full list is in [Configuration](configuration.md). A few variables used only in development
and tests (`OAD_TEST_*`, `OAD_BIN` and so on) keep their names.

### Packages

```sh
# JS
npm uninstall @open-agent-docs/client @open-agent-docs/editor @open-agent-docs/elements
npm i @open-agent-artifacts/client @open-agent-artifacts/editor @open-agent-artifacts/elements
# Python
pip uninstall open-agent-docs && pip install open-agent-artifacts
# Rust
cargo remove open-agent-docs && cargo add open-agent-artifacts
# Go
go get github.com/kadaliao/open-agent-artifacts/sdks/go
```

Then update the imports:

| | Before | After |
| --- | --- | --- |
| JS | `from '@open-agent-docs/client'` | `from '@open-agent-artifacts/client'` |
| Python | `import open_agent_docs as oad` | `import open_agent_artifacts as oad` |
| Rust | `use open_agent_docs as oad;` | `use open_agent_artifacts as oad;` |
| Go | `import oad "github.com/kadaliao/open-agent-docs/sdks/go"` | `import oad "github.com/kadaliao/open-agent-artifacts/sdks/go"` |

The environment variables the SDKs read have new names too: `OAA_BASE_URL`, `OAA_TOKEN`, `OAA_BINARY` (the old `OAD_*` names
still work).

### Agents' MCP configuration

Nothing to change. The MCP endpoint is still `/mcp` and tokens stay the same; the name you gave the server in `claude mcp add`
is your own. The server now reports its name to clients as `open-agent-artifacts`.

## Behavior changes

0.5 adds per-page access control (see [Access and teams](access.md)). In a workspace where nobody has set access on any page,
who can see what is the same as before. Some of the changes below apply right away; others only show once someone sets access.

### Permissions

- **No access means 404.** Pages, databases and artifacts you can't see return 404, the same as if they didn't exist (before,
  someone outside the workspace got 403 from page endpoints). Scripts that check for 403 need updating. Workspace-level endpoints
  still return 403 to non-members.
- **Viewers can comment.** People with view access to a page, including workspace viewers, can now post comments. Agents with
  `read` scope can still only read them.
- **Public links need full access.** Creating, changing or revoking a public link now needs full access to the page; before,
  edit access was enough. With default settings workspace editors have full access, so nothing changes for them, but agents with
  `write` scope (at most "can edit") and people granted only "can edit" can no longer create or revoke public links. When a page
  is shared with its subpages, subpages that have their own access settings are left out.
- **Shared pages hide what's out of scope.** In a publicly shared database, relations to databases outside the share show
  "No access"; mentions of pages outside the share show as "Page" without the title.
- **Moving into a different access scope needs full access.** An editor who drags a page under a parent with different access
  (so that a different set of people could see it) needs full access to the page, or gets 403 `access_would_change`. Pages with
  their own access settings aren't affected.
- **Deleting leaves behind what you can't edit.** When you delete a page, subpages you can't edit (someone made them private, or
  you can only view them) don't go to the trash with it; they move up to the deleted page's former parent, or, for a database
  row, to the database's parent. They have their own access settings, so who can see and edit them doesn't change.
- **Deleting a row takes the pages under it.** Deleting rows in a table (`DELETE /databases/{db}/rows`) or undoing an added row
  now moves the pages under those rows to the trash too; before, they stayed where they were. Deleting permanently only removes
  what is in the trash; see [API · Deleting and the trash](api.md#deleting-and-the-trash).
- **Notifications and search follow access.** Mentions on pages an agent can't see no longer notify it, and no webhook is sent;
  search only returns what you can see.

### Uploaded files

- **A file belongs to the page it was uploaded to.** It can be read by the uploader, workspace admins, and people who can see that
  page. Before, access followed the pages that referenced the file, so writing the URL of someone else's private file into your
  own page let you read it; that hole is closed.
- **On its first start after the upgrade, the server finds a home for existing files** before it starts taking requests. It reads
  every page's content to see which pages reference which files, so this can take a moment on a large workspace. A file goes to a page that references it and that the uploader created or edited. Files
  without such a page can then only be read by the uploader and admins: an admin can list them on the server with
  `open-agent-artifacts file unowned` and, once they know where one belongs, run
  `open-agent-artifacts file claim <file id> <node id>`. See [Deployment · Upgrading](deployment.md#upgrading).
- **Files are copied when they move.** When you paste or drag a file into another page, or write it into another page through the
  API or MCP, and you can read it, the server gives that page its own copy (same content, new URL), so that page's readers can see it.
- **Uploading to a page (`?page_id=`) needs edit access to that page.**
- **Hand-written URLs may not open for others.** If you send someone a file's URL directly, or type a URL pointing at another
  page's file into the editor, people who can't see the original page get 404.
- Word exports leave out images you can't read.

### SDKs

- **Go: `Files.Upload` takes one more argument**, `oad.FilesUploadParams` (to set the page the file belongs to with `PageID`). If
  you don't need that, pass the zero value:
  ```go
  file, err := client.Files.Upload(ctx, ws, "a.png", body, oad.FilesUploadParams{})
  ```
  In Python, Rust and JS the upload gained an optional argument, so existing code keeps working.
- **A new kind of notification.** When someone accepts or rejects an agent's suggestion, the agent gets a notification with
  `type: "suggestion"`, which has no `thread_id` or `comment`. Code that parses notifications or webhooks must cope with those
  fields being absent (see [Agents · Notifications](agents.md#notifications)).

### Sign-in and deployment

- **Linking OIDC sign-ins to existing accounts by email must be switched on.** In a deployment with OIDC but no
  `OAA_OIDC_ALLOWED_DOMAINS`, someone signing in with the same email as an existing account used to get into that account; now
  they're refused (`account_conflict`) unless you set `OAA_OIDC_TRUST_EMAIL=1`. Only set it if the provider's emails can be
  trusted (your company's own directory). Deployments with allowed domains aren't affected. See [SSO](access.md#sso).
- **Behind a reverse proxy, set `OAA_TRUSTED_PROXIES`.** The server no longer trusts `X-Forwarded-For`, `X-Forwarded-Host` or
  `X-Forwarded-Proto` from just anyone, only from the proxies listed in `OAA_TRUSTED_PROXIES`. Without it, the audit log and rate
  limits see the proxy's IP, and absolute links in exports and sign-in callbacks are built from the request's `Host` alone (set
  `OAA_PUBLIC_URL` in that case). See [Deployment · Reverse proxy](deployment.md#reverse-proxy).
- **In `header` auth mode, rate limits are per user.** Before, everything the host forwarded counted against the host's IP and
  shared one budget; now each user has their own. A made-up token no longer buys a fresh budget either: requests that can't be
  identified count against their IP. Failed sign-ins have one more limit: at most 50 per IP per 15 minutes.
- **The audit log keeps 365 days by default** (`OAA_AUDIT_DAYS`), so the database grows a little.
- **Only one server process per database.** A second process on the same data directory or Postgres schema now refuses to start
  after waiting 30 seconds. Stop the old process before starting the new one; on Kubernetes use the `Recreate` strategy. See
  [Deployment · One server process per database](deployment.md#one-server-process-per-database).

### Databases

- Creating a relation column that points to a database that doesn't exist, or re-pointing an existing relation there, now returns
  400 (it used to be accepted).
  A database you can't see counts as not existing.

### Artifact content

- Artifact HTML is served with `Cache-Control: private, no-cache` (with an ETag, so the browser revalidates and usually gets a
  304); other artifact files get `private, max-age=300`. If you put a cache in front of the server, don't cache HTML under `/c/`
  for longer, or pages will keep an old content security policy after an admin changes it.

## After upgrading

- Set up access for your team: pages only some people can see, groups, your company's SSO. See [Access and teams](access.md).
- Have an agent publish its first artifact: [Artifacts](artifacts.md). The built-in dashboard, slides, whiteboard and sheets are
  under [Built-in types](artifacts.md#built-in-types).
- Embed artifacts in your own product: [`<oaa-artifact>`](embedding.md#artifacts-oaa-artifact).
