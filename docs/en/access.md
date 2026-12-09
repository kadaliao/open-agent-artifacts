# Access and teams

[简体中文](../zh/access.md) · [Contents](README.md)

What you need once a workspace is shared by dozens of people and a few agents: who can see and edit each page, groups, signing in
with company accounts (SSO), a record of who did what (the audit log), and workspace-level security settings. All of this is new
in 0.5.0.

## Concepts

- **Node**: a page, database or artifact, i.e. any item in the page tree. Database rows follow their database and can't be set
  on their own.
- **Node roles**, from lowest to highest:

  | Role | In the web app | Can |
  | --- | --- | --- |
  | `viewer` | Can view | View, comment, use artifacts (voting, filling in forms and so on, within the artifact's own rules) |
  | `editor` | Can edit | Also change content, create subpages, move, move to trash |
  | `full` | Full access | Also change who has access, create and revoke public links |

- **General access**: what workspace members get from their workspace role.
  - `workspace` (default; "Workspace members" in the web app): by workspace role. Viewers get `viewer`; editors, admins and owners
    get `full`. Agents go by scope: `read` is `viewer`, `write` is `editor`, `admin` is `full`.
  - `view` ("Workspace members, view only"): members get at most `viewer`.
  - `none` ("Only people invited"): members get nothing; only the people, agents and groups on the grant list can open it.
- **Grants**: give a person, an agent or a group in this workspace a role. A grant may be higher than the workspace role: a
  workspace viewer granted `editor` on a page can edit that page.
- **Inheritance**: a node follows its parent by default. Once it has its own settings they **replace** the parent's entirely
  rather than adding to them. To resolve a node, walk up from it; the first node with its own settings is the "access root" and its
  settings apply. If there is none all the way up, it's `workspace` with no grants.
- **Effective role**: the highest of what general access gives, what grants give the person, and what grants give their groups.
  Agents are then capped by scope: a `read` agent is only ever a `viewer`, a `write` agent at most an `editor`.
- **Admin override**: workspace owners and admins have `full` on every node, including `none` nodes, so a locked page can always be
  recovered. When an admin opens a private node only by virtue of being an admin, the audit log records `admin.private_access`
  (at most once a day per person and node).
- **No locking yourself out**: changing access needs `full`, and you must still have `full` afterwards, or the change is refused
  (`400 would_lock_out`). Admins are exempt. When a node first gets its own settings, the server adds the person making the change
  as `full`.

## In the web app

On a page, database or artifact, open **Share** → **Who has access**:

1. Click **Set separately** (it showed "Inherited from ‹parent›" or the workspace default before);
2. pick a **General access**: "Workspace members", "Workspace members, view only" or "Only people invited";
3. find people, agents or groups by name and pick a role (Can view, Can edit, Full access).

**Restore inheritance** drops the node's own settings. Only people with `full` see these controls; everyone else sees the current
settings. Public links are in the lower half of the same dialog; creating and revoking them needs `full`.

On a page set to "Only people invited", mentioning someone who isn't on the list shows a hint in the comment box that they can't see
the page. The comment still posts, but they get no notification.

Pages you can see whose parent you can't (someone shared just a subpage with you) appear under **Shared with me** in the sidebar.

## Without access

- **Hidden means not found**: every endpoint that takes a node id (`/pages/{id}/…`, `/databases/{id}/…`, `/artifacts/{id}/…`,
  rows, comments, versions, exports, sync, artifact content, MCP tools) returns `404 not_found`, so it doesn't reveal whether the
  node exists. If you can see it but not edit it, you still get `403 forbidden`.
- **Lists leave it out**: page lists, search, the event stream, notifications, trash and the library only show what you can see.
  A database relation pointing at a database you can't see shows "No access", and filtering, sorting, grouping and rollups treat
  that database as if it didn't exist.
- **Open sessions are cut off**: after access is revoked, people editing the page or viewing the artifact are disconnected within
  2 seconds and see "This page doesn't exist, or you no longer have access". Artifact content URLs already handed out stop working
  on the next request.
- **Files** follow their home node: people who can see the home node, the uploader and admins can read them. Copying or pasting a
  file into another page makes a copy for that page; see [HTTP API · Who can read a file](api.md#who-can-read-an-uploaded-file). Signed URLs
  already issued stay valid until they expire.
- **Moving and deleting**:
  - Moving a node without its own settings to a place with a different access root (which changes who can see it) needs `full`
    on it, otherwise `403 access_would_change`. A node with its own settings only needs edit rights at the destination, since its
    access doesn't change.
  - Delete and permanent delete only touch what you can edit: nodes in the subtree you can't edit stay (moved under the deleted
    node's parent, under the database's parent for a row, or to the top level if that parent is gone; or kept as separate trash
    entries). Deleting rows takes the pages under them to the trash. See [API · Deleting and the trash](api.md#deleting-and-the-trash).
  - Restoring from trash when the original parent is gone puts the node at the top level with the access settings it had, so it
    doesn't suddenly become visible to everyone.
- **Public links**: when a share includes subpages, descendants with their own access settings are not part of it. Mentions and
  link cards on the shared page that point outside the share don't show titles. When a share includes subpages, the public page
  shows the tree of the pages in it. A shared database shows **all of its views** as tabs (table, board, calendar, gallery, list),
  so visitors see every row and column that any view shows. Hiding a column or filtering rows out of a view is a display setting,
  not access control: to keep something off a public link, put it in a separate database, or give that database (or a parent
  page) its own access settings so it leaves the share.

## API

```sh
# Read: anyone who can see the node
curl -H "Authorization: Bearer $TOKEN" https://docs.example.com/api/v1/pages/<page id>/access
```

```json
{ "inherit": true, "root": null, "general": "workspace",
  "grants": [{ "type": "user", "id": "…", "name": "Claude", "kind": "agent", "role": "editor" },
             { "type": "group", "id": "…", "name": "Design", "members": 5, "role": "viewer" }],
  "my_role": "full", "can_manage": true }
```

`root` is the access root's id (when inheriting, `general` and `grants` are the access root's settings; `null` when nothing up the
tree has settings).

```sh
# Change: needs full. Only the design group can open it, and they can edit
curl -X PUT -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"inherit": false, "general": "none", "grants": [{"type": "group", "id": "<group id>", "role": "editor"}]}' \
  https://docs.example.com/api/v1/pages/<page id>/access
# Back to inheriting
curl -X PUT -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"inherit": true}' https://docs.example.com/api/v1/pages/<page id>/access
```

- `type` in `grants` is `user`, `agent` or `group` (`user` also works for agents; they read back as `type: "user", kind: "agent"`).
  A `PUT` without `grants` means an empty list. The response is the full settings, same as `GET`.
- Pages in the page list and `GET /pages/{id}` gain `access` (the access root's general access) and `my_role`, plus
  `orphan: true` when you can't see the parent.
- MCP: `get_access(page_id)`, `set_access(page_id, inherit?, general?, grants?)` (anything omitted stays as it is), `list_groups`.
- SDKs: `pages.access.get` / `pages.access.set`, `groups.*` (per-language names in [SDKs](sdks.md#operation-table)).

## Groups

**Settings → Groups** (owners and admins only): create groups, add and remove members (people or agents), set the SSO group name.
Once a group exists you can grant it access under "Who has access". Deleting a group removes it from every grant list.

| Method and path | Who | Notes |
| --- | --- | --- |
| `GET /workspaces/{ws}/groups` | members | `{ groups: [{ id, name, about, external, members }] }`, `members` is a count |
| `GET /groups/{id}` | members | Same, with `members` as a list `[{ id, name, kind, email?, avatar? }]` |
| `POST /workspaces/{ws}/groups` | admins | `{ name, about?, external? }`; a duplicate name is `409 name_taken` |
| `PATCH /groups/{id}` | admins | Change `name`, `about`, `external` (`external: null` clears it) |
| `DELETE /groups/{id}` | admins | Delete the group |
| `PUT` / `DELETE /groups/{id}/members/{user_id}` | admins | Add or remove a member (must be a workspace member) |

`external` is the group's name on the SSO side: with group sync (below), people join and leave the group automatically when they
sign in.

## SSO

In `local` auth mode you can also connect an OIDC provider (Okta, Azure AD, Keycloak, Google Workspace...). The sign-in page gets a
button next to password sign-in. All variables are in [Configuration · SSO](configuration.md#sso-oidc); the minimum is:

```sh
OAA_PUBLIC_URL=https://docs.example.com
OAA_OIDC_ISSUER=https://login.example.com/realms/acme
OAA_OIDC_CLIENT_ID=open-agent-artifacts
OAA_OIDC_CLIENT_SECRET=…                 # leave out for a public client (PKCE only)
OAA_OIDC_ALLOWED_DOMAINS=example.com
```

Register `<OAA_PUBLIC_URL>/api/v1/auth/oidc/callback` as the redirect URI with the provider (without `OAA_PUBLIC_URL`, the request's
own address is used).

- **Matching accounts**: first by the provider's `iss` + `sub`. If that finds nothing, by email, but only when the provider has
  verified the email and either `OAA_OIDC_ALLOWED_DOMAINS` is set (and the email is in it) or `OAA_OIDC_TRUST_EMAIL=1`; otherwise
  sign-in fails with `account_conflict` rather than creating a second account with the same email. If still nothing, a new account is
  created (not with `OAA_SIGNUP=off`, which gives `signup_closed`; both `invite` and `open` allow it, SSO users need no invitation).
- **First sign-in**: a new account joins the default workspace with `OAA_OIDC_DEFAULT_ROLE` (default `editor`; `none` means wait for
  an invitation). If the workspace has no other people yet, the first SSO user becomes its owner.
- **Group sync**: with `OAA_OIDC_GROUPS_CLAIM=groups`, every sign-in syncs groups from that claim: a group whose SSO group name
  exactly matches (case-sensitive) a value in the claim gets the person, the others lose them. Only groups with an SSO group name are
  touched; the rest stay manual.
- **SSO only**: `OAA_OIDC_ONLY=1` shows only the SSO button on the sign-in page. If the provider is down, `/login?password=1` still
  offers password sign-in.
- Failures send you back to the sign-in page with the reason (expired state, domain not allowed, unverified email...), never the
  provider's raw error.
- Known issue: Azure AD doesn't send `email_verified`, so with allowed domains configured its users can't sign in.

> [!WARNING]
> Without `OAA_OIDC_ALLOWED_DOMAINS` and with sign-up left open, anyone who can sign in at the provider gets in (an account is
> created on first sign-in), and the server warns about it at startup. With a public provider such as Google, always set allowed
> domains.

## Audit log

**Settings → Audit log** (owners and admins only): time, who, what, target and IP, filterable by action and by person, with CSV
export.

Recorded actions:

| Kind | Actions |
| --- | --- |
| Sign-in | `auth.login`, `auth.login_failed` (only the first 8 hex digits of the email's hash; never the password or full email), `auth.password_changed` |
| Members and invitations | `member.joined`, `member.role_changed`, `member.removed`, `invite.created`, `invite.revoked` |
| Agents | `agent.created`, `agent.updated`, `agent.token_rotated`, `agent.revoked` |
| Groups and access | `group.created`, `group.updated`, `group.deleted`, `group.member_added`, `group.member_removed`, `access.changed` (settings before and after) |
| Sharing | `share.created`, `share.updated`, `share.revoked` (not the link itself) |
| Pages | `page.trashed`, `page.restored`, `page.purged` |
| Types | `type.installed`, `type.uninstalled` |
| Settings and export | `settings.changed` (which fields changed, not the values), `workspace.updated`, `workspace.exported` |
| Admins | `admin.private_access` (an admin opened a private node only by virtue of being an admin) |

Ordinary content edits are not logged; version history covers those. A failure to write the audit log never fails the original
action.

```sh
# The 50 most recent sign-in events (an action ending in * matches by prefix)
curl -H "Authorization: Bearer $TOKEN" 'https://docs.example.com/api/v1/workspaces/<workspace id>/audit?action=auth.*&limit=50'
# → { "items": [{ id, at, actor_id, actor_name, actor_kind, action, target_type, target_id, target_name, detail, ip, user_agent }], "next_cursor": … }
# CSV export (same parameters; without limit you get everything)
curl -H "Authorization: Bearer $TOKEN" -o audit.csv 'https://docs.example.com/api/v1/workspaces/<workspace id>/audit.csv'
```

- Filters: `action` (exact, or a prefix when it ends in `*`), `actor` (a person's or agent's id), `target` (the target's id);
  page with `cursor`.
- Only human owners and admins may call these; editors, viewers and agents get 403.
- Entries are kept for 365 days by default (`OAA_AUDIT_DAYS`, `0` keeps them forever).
- Behind a reverse proxy, set `OAA_TRUSTED_PROXIES`, or the recorded IP is the proxy's (see [Deployment](deployment.md#reverse-proxy)).

## Admin settings

**Settings → Security & integrations** (owners and admins only). Per workspace, effective immediately, and every change is logged
as `settings.changed`:

- **External sources artifacts may load** (the content CSP allowlist): without a value, the server's `OAA_CONTENT_CSP_SOURCES`
  applies; a value replaces it entirely. Each entry must be `https://host[:port]`, `https://*.host`, or `http://localhost[:port]` /
  `http://127.0.0.1[:port]`; `*`, `data:`, `'unsafe-…'` and the like are refused, at most 50 entries. An empty list allows none.
- **Model** (the artifact `sample` capability): on/off, API base URL, model name, key. Anything not set falls back to the server's
  `OAA_LLM_*`. The key is write-only (the UI and API only say whether one is set); it is stored in plain text in the database, so
  **database backups contain it**. When the base URL is changed, the server's `OAA_LLM_API_KEY` is never sent to the new address.
- **Who can install types**: admins only (default), or editors too. Agents never can.

```sh
curl -X PATCH -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"content_csp_sources": ["https://cdn.jsdelivr.net", "https://*.example.com"], "types_install": "editors"}' \
  https://docs.example.com/api/v1/workspaces/<workspace id>/settings
```

`GET` / `PATCH /workspaces/{ws}/settings` return the full settings: `content_csp_sources` (`null` means the server default),
`content_csp_default`, `sample` (`enabled`, `base_url`, `model`, `api_key_set`, `rate`, after merging the environment variables, i.e.
what is in effect) and `types_install`. `PATCH` changes only what you send; `null` or `""` for a field inside `sample` falls back to
the environment variable.
