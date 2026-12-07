English | [简体中文](https://github.com/kadaliao/open-agent-artifacts/blob/main/packages/editor/README.zh-CN.md)

# @open-agent-artifacts/editor

The editor and components for [Open Agent Artifacts](https://github.com/kadaliao/open-agent-artifacts): a collaborative editor (Tiptap + Yjs), a title,
a comments sidebar, database views, and a `useOadPage` hook. React 19; the styles are a single CSS file.

```sh
npm i @open-agent-artifacts/editor @open-agent-artifacts/client react react-dom yjs
```

```tsx
import { createClient } from '@open-agent-artifacts/client'
import { OadComments, OadDatabaseView, OadEditor, OadProvider, OadTitle, useOadPage } from '@open-agent-artifacts/editor'
import '@open-agent-artifacts/editor/style.css'

const client = createClient({ baseUrl: '' }) // same origin (the host forwards /api to Open Agent Artifacts)

function Doc({ id, me }) {
  const user = { id: me.user.id, name: me.user.name, color: '#3e63dd' }
  const page = useOadPage(client, id, { user })
  if (!page.ydoc) return null
  return (
    <>
      <OadTitle ydoc={page.ydoc} />
      <OadEditor ydoc={page.ydoc} provider={page.provider} user={user} />
    </>
  )
}

<OadProvider client={client}>
  <Doc id={pageId} me={me} />
  <OadDatabaseView dbId={dbId} me={me} ws={ws} canWrite />   {/* table and board code is only downloaded when used */}
</OadProvider>
```

| Component / function | Description |
| --- | --- |
| `OadEditor` | The body editor (`ydoc`, `provider`, `user`, `editable`, `onComment`, `media`…) |
| `OadTitle` | The title (`title` in the `ydoc`) |
| `OadComments` | The comments sidebar; use it with `usePageComments(client, pageId, events)` and `usePeople(...)` |
| `OadDatabaseView` | Databases: table, board, calendar, gallery and list (loaded on demand; `@open-agent-artifacts/editor/database` has a version that isn't) |
| `useOadPage(client, id)` | Opens a page's collaborative document and closes it on unmount |
| `OadProvider` / `useOadClient` | Puts the client in context so you don't pass `client` to every component |
| `setLocale('zh' \| 'en' \| 'auto')` | UI language (follows the browser by default); takes effect without a reload (`@open-agent-artifacts/editor/i18n`) |

## Theming

Colors and fonts are CSS variables; override them in the host's own styles. Dark mode follows `prefers-color-scheme`, or set it explicitly with
`<html data-theme="dark">`.

```css
:root {
  --oad-accent: #7c3aed;           /* accent: selection, links, buttons */
  --oad-accent-soft: rgba(124, 58, 237, 0.14);
  --oad-font: 'Inter', -apple-system, 'PingFang SC', sans-serif;
  --oad-fg: #1f1e1c; --oad-fg-2: #5f5e5b; --oad-fg-3: #9b9a97;   /* text: primary / secondary / faint */
  --oad-bg: #fff; --oad-bg-2: #f7f7f5; --oad-bg-3: #efeeeb;       /* backgrounds */
  --oad-line: #e9e8e5; --oad-line-2: #dcdbd7;                     /* lines */
  --oad-radius: 8px;
}
```

Every class, animation and CSS variable the components use starts with `oad-` (except ProseMirror's own `ProseMirror-*` classes), so the
stylesheet doesn't touch the host page's own classes. Older versions used generic names (`.composer`, `.thread`, `.btn`, `.db-table`…); if your
CSS overrode those, add the prefix (`.composer` → `.oad-composer`, `.is-active` → `.oad-is-active`).

## Bundled y-prosemirror

`dist/` includes a patched copy of [y-prosemirror](https://github.com/yjs/y-prosemirror) 1.3.7, so you don't need to install it. The patch fixes one bug in the upstream release: when you had an atom node selected (a placeholder, a divider, an image) and someone else deleted it, the remote change was dropped, and your next local edit wrote the old content back over theirs. Its ProseMirror imports point at `@tiptap/pm`, so it shares one ProseMirror with Tiptap. License: [THIRD_PARTY_LICENSES.md](https://github.com/kadaliao/open-agent-artifacts/blob/main/packages/editor/THIRD_PARTY_LICENSES.md).

## More

- [Embedding in your own app](https://github.com/kadaliao/open-agent-artifacts/blob/main/docs/en/embedding.md) ([简体中文](https://github.com/kadaliao/open-agent-artifacts/blob/main/docs/zh/embedding.md))
- [`@open-agent-artifacts/elements`](https://www.npmjs.com/package/@open-agent-artifacts/elements): the same editor as Web Components, for hosts that don't use React
