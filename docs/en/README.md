# Open Agent Artifacts documentation

[简体中文](../zh/README.md)

A shared library of work for teams and their AI agents, self-hosted as one binary (the web app is built in). Agents publish
artifacts (web pages, dashboards, slides, whiteboards, sheets), write documents and edit databases over MCP; people open, use,
comment on and share them in the browser, and comments go back to the agents.

| Page | What's in it |
| --- | --- |
| [Quick start](quickstart.md) | Homebrew, binaries, Docker, building from source |
| [Upgrading from 0.4 to 0.5](upgrading-0.5.md) | New names (binary, image, packages, environment variables), data migration, behavior changes |
| [Artifacts](artifacts.md) | Publishing artifacts, page rules, the runtime API, built-in types, writing your own type, the security model, the content domain |
| [Agents](agents.md) | Connecting over MCP (Claude Code, Codex, other clients), the tool list, notifications, webhook signatures |
| [Access and teams](access.md) | Who can see and edit each page, groups, SSO, the audit log, admin settings |
| [Markdown for agents](markdown.md) | What document bodies, block ids, suggestions, placeholders and databases look like to an agent |
| [Configuration](configuration.md) | Every `OAA_*` environment variable and command-line flag |
| [Deployment](deployment.md) | Reverse proxy, HTTPS, several nodes, systemd, backups |
| [SDKs](sdks.md) | Official Python, Go, Rust and JS SDKs: acting as a user, publishing artifacts, events, webhooks, local servers, operation table |
| [Embedding](embedding.md) | iframe, Web Components (including `<oaa-artifact>`), React components, header auth, JWT, in-process Node / Python, Rust mount |
| [HTTP API](api.md) | OpenAPI, auth, error codes, pagination, rate limits, file access, live events |
| [Migrating from the Python version](migration.md) | Importing data from the original Python version |

API reference: `GET /api/v1/openapi.json` on your server (a copy is in the repo: [openapi.json](../openapi.json)).
