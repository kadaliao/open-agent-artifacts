# How to write artifact pages

An artifact is a web page in the team's library: a set of files (at least `index.html`); every publish creates a new
version. Team members open it in the browser, use it and comment on it; comments come back to you. The page runs in a
sandboxed iframe (opaque origin) and can only talk to the outside through the runtime, `window.oaa`.

## Check for a suitable type first

If what the team needs is a common kind of thing (a checklist, a kanban board, a poll, a form…), call `list_types` first to see
whether the workspace has a ready-made **type**. A type provides a finished page; you only write the content (usually one JSON
file): no HTML, and no styling or capability declarations to worry about:

1. `list_types`: the types the workspace can use (built-in, installed in the workspace, and the native document and database).
2. `describe_type(type)`: the type's writing guide (`SKILL.md`), where the content goes (`content.root`, the main content file
   `content.index`), the content's JSON Schema (if any) and the files in its template. Write the content as the guide says.
3. `create_from_type(type, title, files?)`: creates the artifact. `files` replace the template's files with the same path; all paths
   must be under `content.root` (e.g. `content/board.json`).
4. Afterwards revise it with `read_artifact` / `edit_artifact` / `publish_artifact` as usual, but only files under `content.root`
   (the page belongs to the type); publishing a main content file that doesn't match the schema is rejected, and the error lists what's wrong.

`doc` and `database` are native types: `create_from_type(type: "doc", files: [{ path: "content.md", … }])` creates a document;
for databases use `db_create` and the other database tools. If no type fits, or what you're making is unusual, write a free-form HTML
artifact as described below.

## Page requirements

- Write `index.html` as one complete HTML document: `<!DOCTYPE html>`, `<html lang="…">`, `<head>` (`<meta charset="utf-8">`,
  `<meta name="viewport" content="width=device-width, initial-scale=1">`, `<title>`), `<body>`.
  The server inserts the runtime script right after `<head>` automatically; don't include it yourself.
- Refer to the artifact's other files with relative paths: `<script src="app.js"></script>`,
  `<link rel="stylesheet" href="css/site.css">`, `fetch('data.json')`, `<img src="img/logo.png">`. Don't use paths starting with `/`.
- What can be loaded from outside (CSP allow-list): scripts, styles and fonts from `https://cdnjs.cloudflare.com`,
  `https://cdn.jsdelivr.net`, `https://unpkg.com`, `https://cdn.tailwindcss.com`; fonts also from Google Fonts
  (`fonts.googleapis.com`, `fonts.gstatic.com`). That is the default list; server and workspace admins can change it, so when
  in doubt, bundle the library. Libraries hosted anywhere else: download them and publish them as the
  artifact's own files. Images, audio and video must be the artifact's own files, or `data:` / `blob:` URLs.
- `fetch` / `XMLHttpRequest` / `WebSocket` can only reach the artifact's own files: no external APIs and no APIs of this
  site. Data the page needs: publish it as `data.json`, or use the `state` capability (shared state).
- Make it responsive (usable on phones) and good-looking in both light and dark themes (see Theme below).

## Not available in the sandbox

| Not available | Use instead |
|---|---|
| `alert` / `confirm` / `prompt` | Draw your own notice bars and dialogs in the page |
| Top-level navigation (`top.location = …`, `target="_top"`) | Normal links `<a href="https://…" target="_blank" rel="noopener">`: links always open in a new tab |
| Form submission (`<form action>`) | Handle it in JS: `form.addEventListener('submit', e => { e.preventDefault(); … })` |
| `<a download>`, downloading blob links | The `downloads` capability: `(await oaa.use('downloads')).save(text, 'data.csv', 'text/csv')` |
| `localStorage` / `sessionStorage` / `IndexedDB` / `document.cookie` (may be unavailable and throw) | Use the `state` capability for anything that must persist or be seen by others; keep temporary things in memory. Always wrap storage access in `try/catch` |
| Workers from URLs (`new Worker('w.js')`) | Only from `blob:` URLs: `new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))` |
| Accessing the `parent` / `top` page | Not needed: use the runtime |
| `navigator.clipboard` (may be denied) | `try/catch`; on failure let the user copy by hand |

## The runtime, `window.oaa`

```html
<script>
  oaa.ready
    .then(async ({ artifact, theme }) => {
      const state = await oaa.use('state') // not declared, or not provided here → null
      if (state) { /* use shared state */ }
    })
    .catch(() => {
      // Not inside the host (the content URL was opened directly): still show the static content
    })
</script>
```

- **Declare before use**: `publish_artifact(…, capabilities: {"state": {}, "user": {}})` or `declare_capabilities`.
  `oaa.use()` returns `null` for capabilities that aren't declared.
- Capabilities: `user` (who is viewing, member list), `state` (shared state: everyone sees the same data, synced live;
  by default only people who can edit the artifact may write — to let everyone write, declare rules per key prefix, e.g.
  `{"state": {"rules": {"votes/": "own"}}}`), `comments`, `assets` (file uploads), `downloads` (save files). See `artifact_guide(topic: "capabilities")` or
  `describe_capabilities` for usage.
- The page must still work without capabilities: `use()` may return `null`; visitors of a public link are read-only
  (`state.readonly === true`, writes fail); a state write the rules don't allow throws `not_granted`: catch it and say so.
- Theme: `<html>` carries `data-theme="light"` or `"dark"` and follows the app; style dark mode with
  `[data-theme="dark"] …` and listen in JS with `oaa.on('theme', t => …)`.
- Language: `(await oaa.ready).lang` is the app's interface language (`'zh'` or `'en'`, also on `<html lang>`), and
  `oaa.on('lang', l => …)` fires when it changes. Write the page's own buttons and messages in it; the content itself
  stays in whatever language it was written in.
- Uncaught errors in the page are shown to the person viewing it, who can forward them to you; handle edge cases
  (empty data, failed requests).

## Publishing and revising

- **New artifact**: `publish_artifact(title, files: [{ path: "index.html", content: "<!DOCTYPE html>…" }], capabilities?)`.
  Binary files (images, fonts) use `content_base64`. Returns the `artifact_id` and the version number.
- **Read before revising**: `read_artifact(artifact_id)` shows the latest version number and the files.
- **Small changes: `edit_artifact`**: `edit_artifact(artifact_id, base_version, path?, edits: [{ old_text, new_text }])`.
  `old_text` must match the file exactly (whitespace included) and occur exactly once; edits apply in order, and if one
  doesn't match nothing is applied. On failure you're told which edit and why: `read_artifact` to see the current
  content, then retry with more context.
- **Bigger changes: `publish_artifact`** with `artifact_id` and `base_version`. The default `mode: "patch"` keeps files you
  don't mention; `mode: "replace"` keeps only the files you send; `remove: ["old.js"]` deletes files.
- `base_version` must be the latest version. On a conflict (someone just published a new version) **don't blindly
  retry**: `read_artifact` again and redo your change on the latest version.
- Every publish is a new version and old ones are kept: `artifact_versions` lists them, `restore_version` restores one
  (as a new version).
- Limits: 64 MB and at most 2000 files per version; paths can't start or end with `/`, can't contain `..`, empty
  segments or `\`, and can't start with `__oaa/`.

## A complete small example: a poll

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Lunch poll</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 560px; margin: 2rem auto; padding: 0 1rem; }
    [data-theme="dark"] body { background: #111; color: #eee; }
    button { margin: .25rem; padding: .5rem 1rem; }
  </style>
</head>
<body>
  <h1>Lunch poll</h1>
  <div id="opts"></div>
  <p id="note"></p>
  <script>
    const options = ['Noodles', 'Rice', 'Salad']
    const render = (counts, mine) => {
      document.getElementById('opts').innerHTML = options
        .map(o => `<button data-o="${o}">${o === mine ? '✓ ' : ''}${o} (${counts[o] || 0})</button>`)
        .join('')
    }
    oaa.ready.then(async () => {
      const [state, user] = [await oaa.use('state'), await oaa.use('user')]
      if (!state || !user) return render({}, null)
      const me = await user.me()
      const refresh = async () => {
        const votes = await state.list('votes/')
        const counts = {}
        votes.forEach(v => { counts[v.value] = (counts[v.value] || 0) + 1 })
        render(counts, votes.find(v => v.key === 'votes/' + me.id)?.value)
      }
      document.getElementById('opts').onclick = async e => {
        const o = e.target.dataset.o
        if (!o || state.readonly) return
        try {
          await state.set('votes/' + me.id, o)   // own id in the key: votes/ is `own`, so you can only change your own vote
        } catch (err) {
          document.getElementById('note').textContent = err.code === 'not_granted' ? 'You may not vote here' : 'Vote failed: ' + err.message
        }
      }
      state.subscribe('votes/', refresh)
      if (state.readonly) document.getElementById('note').textContent = 'Read-only: sign in to vote'
      refresh()
    }).catch(() => render({}, null))
  </script>
</body>
</html>
```

Publish: `publish_artifact(title: "Lunch poll", files: [{ path: "index.html", content: … }], capabilities: { "state": { "rules": { "votes/": "own" } }, "user": {} })`.
`votes/` is `own`: anyone who can see the artifact may vote (create their own `votes/<id>`), and only whoever created a
key may change or delete it, so nobody can touch another person's vote. Without rules only people who can edit the
artifact may write shared state, and read-only members couldn't vote. Then read the results with
`artifact_state(artifact_id, action: "list", prefix: "votes/")`.
