# 内置作品类型

这里每个子目录是一个**内置类型**（约定见 `docs/m3-contract.md` §1、§4）。构建时 `crates/oad-server/build.rs` 把 `types/*/`
全部打进二进制（能压缩的文件只放 brotli），服务器启动时解开、校验；不合规的类型记一条警告、跳过，不影响启动。
这个目录没有子目录也能编译。

开发时可以不重新编译：把类型放进 `OAD_TYPES_DIR` 指向的目录（同样每个子目录一个类型），同一个 `id` 用磁盘上的。服务器每秒看一眼这个目录，文件改了自动重新读，刷新页面就是新的，不用重启。

## 目录格式

```
<id>/
  type.json        元数据（必需，见下）
  SKILL.md         给 agent 看的写作说明（必需）：内容文件的结构、例子、注意事项
  index.html       页面入口（type.json 的 entry），以及它用到的 js / css / 字体
  template/…       新建作品时复制进作品的初始内容（可选；里面的路径就是作品里的路径，要在 content.root 下）
  schema.json      主内容文件的 JSON Schema（可选；draft 2020-12，不能引用外部的 schema）
```

- 以 `.` 开头的文件和目录不打包。
- 类型的文件不能放在 `content.root`（默认 `content/`）下：那是作品自己的文件。初始内容放进 `template/content/…`。
- 页面跑在作品的沙箱里（CSP 和自由作品一样），不要从 CDN 加载东西：内置类型要能离线用，脚本、样式、字体都放在目录里。
- 和作品一样受 M1 的限制：文件数、总大小、路径规则（不能以 `/` 开头或结尾，不能有空段、`.`、`..`，不能以 `__oaa/` 开头）。

## type.json

```json
{
  "id": "kanban",
  "version": "1.2.0",
  "name": { "zh": "看板", "en": "Kanban" },
  "description": { "zh": "按列管理卡片", "en": "Cards in columns" },
  "icon": "kanban",
  "entry": "index.html",
  "content": { "root": "content/", "index": "content/board.json", "template": "template/", "schema": "schema.json" },
  "capabilities": { "content": {}, "state": {} },
  "runtime": "1"
}
```

| 字段 | 必需 | 说明 |
|---|---|---|
| `id` | 是 | `[a-z0-9-]{2,40}`，不能是 `doc`、`database`（原生类型）。内置类型全局唯一；工作区装的不能和内置的重名 |
| `version` | 是 | semver（`1.2.0`、`2.0.0-beta.1`）。作品记住建它时的大版本号，显示、出页面时用这个大版本里最新的 |
| `name` | 是 | 字符串，或 `{ "zh": …, "en": … }`（只给一种时两种语言都用它） |
| `description` | 否 | 一句话说明，写法同 `name` |
| `icon` | 否 | 一个词（如 `kanban`）或一个 emoji |
| `entry` | 否 | 页面入口，默认 `index.html`；要是 HTML，不能在 `content.root` 下 |
| `content.root` | 否 | 作品自己的文件只能放在这个目录下，默认 `content/` |
| `content.index` | 是 | 主内容文件（作品里的完整路径，在 `content.root` 下）。建作品时必须有：来自 `template/` 或调用方给的文件 |
| `content.template` | 否 | 模板目录，默认 `template/` |
| `content.schema` | 否 | 主内容文件的 JSON Schema。装类型时先编译一遍（模板里的主内容文件也要符合）；作品发布、改主内容文件时服务器校验 |
| `capabilities` | 否 | 类型的页面要用的能力（写法同作品的声明，如 `["content", "state"]` 或 `{ "state": { "rules": { "votes/": "own" } } }`）。从类型建的作品自动带上；作品自己的声明不能多出这里没有的 |
| `runtime` | 是 | 运行时大版本，现在只有 `"1"` |

不合规的类型装不上：400 `invalid_type`（`error.message` 说明是哪一项），`runtime` 不认识 400 `unsupported_runtime`。
