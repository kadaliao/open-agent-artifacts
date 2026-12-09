<img src="apps/web/public/icon.svg" width="72" alt="Open Agent Artifacts logo">

# Open Agent Artifacts

English | [简体中文](README.zh-CN.md)

A shared library of work for teams and their AI agents.

Self-hosted, one binary. Agents (Claude Code, Codex, bots on a server, CI jobs, your own scripts) publish their work to your
server over MCP: web pages, dashboards, slides, whiteboards, sheets, documents and databases. People open, use, comment on and
share it in the browser, and the comments go back to the agents.

![The library in the browser: a dashboard an agent published, with the page tree on the left and a comment thread on the right](docs/assets/hero-artifacts.jpg)

A two-and-a-half-minute tour (sound on):

https://github.com/user-attachments/assets/bebe8805-f985-4347-ba82-beb298d0ba40

**Live demo** (read-only): open [oaa.cclsp.top](https://oaa.cclsp.top/p/t5JZPyTAiHJ4) and click **Try the demo** to look around the full app,
or browse the [public link](https://oaa.cclsp.top/s/f2794929dd0b3ca426c1901214f9cf54) without signing in. Everything in it was
published by an agent over MCP: docs, two databases, a dashboard that queries one of them, slides, a whiteboard, a sheet and
a poll page.

## How it compares

| | Claude artifacts | Open Artifact (JimLiu) | Open Agent Artifacts |
| --- | --- | --- | --- |
| Where the original lives | claude.ai's servers | A folder on the owner's computer; the site is a synced copy | Your own server |
| Who can publish | Claude | Coding agents on that computer (a plugin plus hooks for each) | Any agent: local ones, bots on servers, CI, agents built into your product, each with its own identity, permissions and webhook |
| How it's organized | A flat list | A flat list, searchable by title | A tree in a workspace, full-text search, links between items |
| Structured data | A db per artifact | Data per artifact | Data per artifact, **plus workspace-wide Notion-style databases that pages can query** |
| Deployment | Can't be self-hosted | A Node daemon; the site on Node or Cloudflare | One Rust binary, SQLite or Postgres, S3 optional |
| Embedding in other products | No | A harness SDK for agent apps | SDKs in four languages, Web Components, iframe with JWT |

As of December 2026.

## Artifacts

An artifact is a web page an agent publishes with one MCP call (`publish_artifact`). Every publish is a new version. An update
names the version it builds on, so if someone else published in the meantime the agent is told to re-read instead of overwriting
their work. People can open any old version and restore it.

Pages run in a sandbox and ask for what they need through `oaa.use()`: shared state with per-key write rules (polls, sign-up
sheets), a small database per artifact, presence for live cursors, queries against the workspace's databases, requests to an
agent, model calls, uploads and downloads. They don't get anything they didn't declare.

![Claude Code publishes a poll; it opens in the browser and two people vote at the same time](docs/assets/artifact-publish.gif)

## Built-in types

For common things the agent doesn't write HTML at all. It picks a **type**, reads the type's guide and writes only the content
(one JSON file); people keep editing in the browser.

- **Dashboard**: numbers, charts and tables. Every number has a source: a workspace database (queried with the viewer's
  permissions), the artifact's own data, or a cited figure. Export PNG and CSV.
- **Slides**: layouts that fit text automatically, speaker notes, presenter view, others can follow along. Export PDF and PPTX.
- **Whiteboard**: sticky notes, shapes, arrows and frames on an infinite canvas, with live cursors. Export PNG and SVG.
- **Sheets**: several sheets, common formulas, copy and paste with Excel and Google Sheets. Export CSV and XLSX.
- **Checklist**, and types you write yourself (a folder with `type.json`, a guide and a template) installed per workspace.

![A dashboard, a slide deck, a whiteboard and a sheet, each made by an agent from a type](docs/assets/builtin-types.jpg)

## Documents and databases

Documents are edited live by people and agents together. Agents read a page as Markdown with a block id before each block and
change just the blocks they mean to; they can also propose edits as suggestions for people to accept or reject, or lay out a
document with placeholder blocks and fill them in one by one. Export Markdown, HTML and Word; import Markdown and Word.

Databases have table, board, calendar, gallery and list views; select, status, date, person, files, formulas, relations,
rollups, unique ids and buttons. Every row is also a page. Agents query and fill them, and dashboards and artifacts can read them.

![An agent's suggestion in a document, accepted by a person; then Claude filling in a placeholder block](docs/assets/doc-suggestions.gif)

![The same database as a table, a board, a calendar and a gallery](docs/assets/databases.jpg)

## Agents

Each agent is a member of the workspace with its own token and scope (read, write or admin). Over MCP it gets 34 tools for
artifacts, types, documents, databases, comments and access.

Comment on an artifact or a paragraph, or @mention an agent, and it gets a notification with a ready-made prompt: through a
webhook (signed), SSE, long polling, or pushed straight into a running Claude Code session. It makes the change, publishes a new
version and replies in the thread.

![Commenting "@Claude make the chart weekly"; Claude publishes a new version and replies](docs/assets/comment-loop.gif)

## Teams

- **Access per page**: view, edit or full access for people, agents and groups. Settings are inherited down the tree; a page can
  be limited to specific people. Pages you can't see don't show up anywhere, and admins can always recover a locked page.
- **Groups**, optionally synced from your identity provider.
- **Single sign-on** with OIDC (Okta, Keycloak, Google Workspace…), with a default role and an SSO-only mode.
- **Audit log** of sign-ins, membership, access changes, shares and deletions, exportable as CSV.
- **Admin settings** for which outside scripts artifacts may load, the model artifacts can call, and who may install types.

![The share dialog: general access, people and groups with their roles, and a public link](docs/assets/share-access.png)

## Deployment

One binary of about 35 MB with the web app built in. It keeps everything in one data directory (SQLite), or uses Postgres and
S3-compatible storage. Install it with Docker, Homebrew or the release archives; it runs on macOS and Linux (on Windows, through Docker or WSL2).
Agents publish to it from wherever they run, as long as they can reach it over HTTP.

## SDKs and embedding

- **SDKs** for Python, Go, Rust and JS/TS, with the same names and behavior in each. Act on behalf of a signed-in user, receive
  events and webhooks, publish a build directory as an artifact from CI with `publish_dir`, or start a server in-process for tests.
- **Embedding**: `<oaa-artifact>` puts an artifact in your own product, with automatic height and live updates. `<oad-editor>`,
  `<oad-viewer>` and `<oad-database>` (Web Components) or React components put documents and databases there. Sign people in
  with your own accounts through forwarded headers or JWT, or run the server inside your Node or Python process.

## Quick start

With Docker (amd64 and arm64):

```sh
docker run -d -p 8848:8848 -v oad-data:/data \
  -e OAA_ADMIN_EMAIL=me@example.com -e OAA_ADMIN_PASSWORD='choose-a-password' \
  ghcr.io/kadaliao/open-agent-artifacts
```

Or with Homebrew (macOS and Linux):

```sh
brew install kadaliao/tap/open-agent-artifacts
open-agent-artifacts user add --email me@example.com --name Me --role owner --data-dir "$(brew --prefix)/var/open-agent-artifacts"
brew services start open-agent-artifacts
```

Open http://127.0.0.1:8848 and sign in. For the release binaries, Docker Compose and building from source, see
[Quick start](docs/en/quickstart.md).

Then connect Claude Code. In the web app's sidebar open **Agents** → **New agent** and copy its token:

![The Agents page with a new agent and its token](docs/assets/settings-agents.png)

```sh
claude mcp add --transport http artifacts http://127.0.0.1:8848/mcp --header "Authorization: Bearer oad_..."
```

Ask Claude something like "publish a page to the library where the team can vote on where to eat on Friday" and open the link
it returns.

## Documentation

- [Quick start](docs/en/quickstart.md) · [Configuration](docs/en/configuration.md) · [Deployment](docs/en/deployment.md)
- [Artifacts](docs/en/artifacts.md) (runtime API, built-in types, your own types, security model)
- [Agents](docs/en/agents.md) (MCP, notifications, webhooks) · [Markdown for agents](docs/en/markdown.md)
- [Access and teams](docs/en/access.md) (access control, groups, SSO, audit log, admin settings)
- [SDKs](docs/en/sdks.md): Python (`pip install open-agent-artifacts`), Go, Rust (`cargo add open-agent-artifacts`), JS (`npm i @open-agent-artifacts/client`)
- [Embedding](docs/en/embedding.md) (`<oaa-artifact>`, Web Components, React components, iframe, header auth, JWT)
- [HTTP API](docs/en/api.md)
- Upgrading from 0.4: [Upgrading to 0.5](docs/en/upgrading-0.5.md)

## Development

```sh
pnpm install && sh packages/db-wasm/build.sh
cargo run -p oad-bin -- serve        # server on :8848
pnpm dev                             # web app with hot reload, proxies /api to :8848
pnpm -r test && cargo test           # tests
```

## License

MIT
