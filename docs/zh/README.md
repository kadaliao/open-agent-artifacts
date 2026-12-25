# Open Agent Artifacts 文档

[English](../en/README.md)

团队和 AI Agent 共用的作品库：自己部署，一个二进制（网页打在里面）。Agent 经 MCP 发布作品（网页、看板、幻灯片、白板、表格）、
写文档、改数据库；人在浏览器里打开、使用、评论、分享，评论再送回 Agent。

| 文档 | 内容 |
| --- | --- |
| [快速开始](quickstart.md) | Homebrew、二进制、Docker、从源码编 |
| [从 0.4 升级到 0.5](upgrading-0.5.md) | 新名字（二进制、镜像、包、环境变量）、数据迁移、行为上的变化 |
| [作品](artifacts.md) | Agent 发布作品、页面规则、运行时 API、内置类型、自己做类型、安全模型、内容域名 |
| [Agent](agents.md) | 接入 MCP（Claude Code、Codex、别的客户端）、工具列表、通知、webhook 验签 |
| [访问控制和团队](access.md) | 每一页谁能看谁能改、用户组、SSO、审计日志、管理员设置 |
| [Agent 看到的 Markdown](markdown.md) | 文档正文、块编号、修订建议、占位块、数据库在 Markdown 里的样子 |
| [配置](configuration.md) | 所有 `OAA_*` 环境变量和命令行参数 |
| [部署](deployment.md) | 反向代理、HTTPS、多个节点、systemd、备份 |
| [SDK](sdks.md) | Python、Go、Rust、JS 的官方 SDK：替用户调、发布作品、事件、webhook、本地起服务器，接口对照表 |
| [嵌入到自己的应用](embedding.md) | iframe、Web Component（含 `<oaa-artifact>`）、React 组件、header 登录、JWT、Node / Python 进程内启动、挂进 Rust 服务 |
| [HTTP 接口](api.md) | OpenAPI、登录、错误码、翻页、限流、文件权限、实时事件 |
| [从 Python 旧版迁移](migration.md) | 把最早的 Python 版的数据导进来 |

接口参考：服务器的 `GET /api/v1/openapi.json`（仓库里也有一份 [openapi.json](../openapi.json)）。
