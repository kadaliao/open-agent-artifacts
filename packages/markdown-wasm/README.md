English | [简体中文](https://github.com/kadaliao/open-agent-artifacts/blob/main/packages/markdown-wasm/README.zh-CN.md)

# @open-agent-artifacts/markdown

The [Open Agent Artifacts](https://github.com/kadaliao/open-agent-artifacts) Markdown engine as WASM: Markdown ⇄ document (ProseMirror JSON), and document → read-only HTML.
It's the same Rust code as the server, and the output is byte-for-byte identical.

```js
import init, { toHtml } from '@open-agent-artifacts/markdown'
import '@open-agent-artifacts/markdown/content.css'   // the same stylesheet as the server's /embed/content.css

await init()
el.innerHTML = toHtml('# Title\n\nBody text', { baseUrl: 'https://docs.example.com' })   // wrapped in <div class="oad-content">
```

`toHtml(input, options?)`: `input` is a Markdown string or document JSON; when `baseUrl` is given, links that start with `/` (files, pages) are expanded to full URLs.
The output only contains allow-listed tags and attributes, never scripts.

`original(docJson)`: for a document with suggestions or placeholders, returns the "original only" document (every suggestion rejected, placeholders removed) — the same view the server uses for export and search.

More: [Embedding in your own app](https://github.com/kadaliao/open-agent-artifacts/blob/main/docs/en/embedding.md) ([简体中文](https://github.com/kadaliao/open-agent-artifacts/blob/main/docs/zh/embedding.md))
