[English](https://github.com/kadaliao/open-agent-artifacts/blob/main/packages/markdown-wasm/README.md) | 简体中文

# @open-agent-artifacts/markdown

[Open Agent Artifacts](https://github.com/kadaliao/open-agent-artifacts) 的 Markdown 引擎（WASM）：Markdown 和文档（ProseMirror JSON）互转，文档转成只读 HTML。
和服务器是同一份 Rust 代码，输出逐字一样。

```js
import init, { toHtml } from '@open-agent-artifacts/markdown'
import '@open-agent-artifacts/markdown/content.css'   // 和服务器 /embed/content.css 同一份样式

await init()
el.innerHTML = toHtml('# 标题\n\n正文', { baseUrl: 'https://docs.example.com' })   // 外面包着 <div class="oad-content">
```

`toHtml(input, options?)`：`input` 是 Markdown 字符串或文档 JSON；`baseUrl` 给了时，以 `/` 开头的链接（文件、页面）拼成完整地址。
输出只有白名单里的标签和属性，不会有脚本。

`original(docJson)`：文档里有修订建议、占位块时，返回“只看原文”的文档（建议全部按拒绝处理、去掉占位块），和服务器导出、搜索用的一样。

更多：[嵌入到自己的应用](https://github.com/kadaliao/open-agent-artifacts/blob/main/docs/zh/embedding.md)（[English](https://github.com/kadaliao/open-agent-artifacts/blob/main/docs/en/embedding.md)）
