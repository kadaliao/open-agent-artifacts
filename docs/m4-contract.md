# M4 约定：第一批内置类型

在 M1–M3 上加。目标：四个团队用得上的内置类型，agent 照着 `SKILL.md` 从零做出像样的作品，人在网页上接着改。

| id | 名字 | 一句话 |
|---|---|---|
| `dashboard` | 数据看板 / Dashboard | 数字和图表，来自工作区数据库、作品自己的数据或写明出处的数，每个数字点开能看到来源 |
| `slides` | 幻灯片 / Slides | 16:9 / 4:3 的演示文稿，演示模式，导出 PDF / PPTX |
| `whiteboard` | 白板 / Whiteboard | 无限画布：便签、形状、文字、连线、分组框，多人同时改、看得到别人的光标 |
| `sheets` | 表格 / Sheets | 多张工作表、公式、格式，导出 CSV / XLSX |

2026-12-07 定稿。开工后改约定先改这里；实现时的调整记在最后一节。

## 0. 分工和顺序

1. **公共部分**（先做，四个类型都等它）：运行时的 `lang`（§1.1）、类型工具包 `packages/type-kit`（§1.2）、
   `create_from_type` 带能力声明（§2.1）。
2. **四个类型**并行，各自只动自己的目录（§1.4），互不等待。
3. **网页**（和类型并行）：版本列表折叠自动保存（§2.2）。
4. 合并后整体验收（§7）。

## 1. 公共部分

### 1.1 运行时：宿主的界面语言

- `oaa.ready` 的结果多一个 `lang: 'zh' | 'en'`（宿主网页当前的界面语言），`oaa.on('lang', cb)` 在宿主切换语言时回调。
  桥协议里 `init` 多带 `lang`，宿主切语言时发 `{ event: 'lang', data }`。没带 `lang` 的旧宿主：运行时按 `navigator.language` 猜。
- 运行时同时把 `lang` 设到 `<html lang>` 上（和 `data-theme` 一样跟着变）。
- 只加不改，运行时大版本仍是 `"1"`。

### 1.2 类型工具包 `packages/type-kit`

内置类型共用的几件事写一次、测一次：`packages/type-kit/src/kit.js`（ES 模块，不依赖任何包）和 `kit.css`（基础样式）。
类型是自带全部文件的独立包（zip 也要能单独装），所以**复制**进每个类型：`node scripts/type-kit.mjs` 把两份文件拷成
`types/<id>/kit.js`、`types/<id>/kit.css`；`node scripts/type-kit.mjs --check` 在 CI 里检查拷贝和源文件一致。
类型里不要改 `kit.*`，要改就改源文件再同步。

```js
// 启动：连上宿主、拿能力。caps 里的能力都会 oaa.use()；拿不到的是 null。
export async function boot(caps: string[]): Promise<{
  oaa, info /* ready 的结果 */, lang: 'zh' | 'en', caps: Record<string, unknown | null>
}>
// 文案：t({ zh: '保存', en: 'Save' })；跟着 lang 变（onLang 回调里重画）
export function t(text: { zh: string; en: string }): string
export function onLang(cb: (lang) => void): () => void

// 内容文件的协同编辑：本地先改、自动保存、冲突时三方合并再存、别人的新版本合进来。
export function liveDoc<T>(content: ContentCap, opts: {
  path?: string                       // 默认 content.index
  parse?: (text: string) => T          // 默认 JSON.parse
  serialize?: (data: T) => string      // 默认 JSON.stringify(data, null, 2) + '\n'
  merge?: (base: T, mine: T, theirs: T) => T   // 默认 merge3
  debounce?: number                    // 默认 800ms；一直在改时最多 3s 存一次
}): Promise<LiveDoc<T>>
interface LiveDoc<T> {
  readonly data: T                     // 当前内容（含还没存的本地改动）。当作只读：改要走 update
  readonly editable: boolean           // content.editable
  readonly version: number
  readonly status: 'saved' | 'dirty' | 'saving' | 'error' | 'readonly'
  update(fn: (draft: T) => void): void // 在 data 的副本上改（structuredClone），排一次自动保存
  replace(data: T): void
  flush(): Promise<void>               // 立刻存（离开页面、导出前用）
  onChange(cb: (data: T, cause: 'local' | 'remote') => void): () => void
  onStatus(cb: (s: LiveDoc<T>['status'], err?: unknown) => void): () => void
}
// 三方合并：对象按键递归；元素都带 id 的数组按 id 合（双方各自的增、删、改都留，顺序以 theirs 为准，
// mine 新加的插在它在 mine 里的前一个元素后面）；其余值：mine 改了用 mine，否则用 theirs。
export function merge3<T>(base: T, mine: T, theirs: T): T

export function uid(prefix?: string): string           // 8 位 [A-Za-z0-9]，加前缀
export function zip(files: { name: string; data: Uint8Array | string }[]): Uint8Array   // 只存不压（PPTX、XLSX 用）
export async function download(caps, data: Blob | string, filename: string, mime?: string): Promise<void>  // 有 downloads 用它，否则 <a download>
export function toast(text: string, kind?: 'info' | 'error'): void
export function statusBadge(doc: LiveDoc<unknown>): HTMLElement                       // “已保存 / 保存中… / 只读”小标签
```

- 自动保存：`update` 后 `debounce` 毫秒存一次；存的时候又改了，存完再排一次。`pagehide` / `visibilitychange(hidden)` 时 `flush`。
- 冲突（`conflict`）：`content.read()` 读最新版 → `merge(base, mine, theirs)` → 再存，最多 5 次，仍失败报 `error`。
- `onVersion`（别人存了新版本）：读新版本，和本地没存的改动合并（`base` 是上次同步的内容），`onChange(…, 'remote')`。
  自己存出来的版本不重读。
- 只读（`editable: false`）：`update` 只改本地显示、不存（类型应当在只读时不给编辑入口），`status` 是 `readonly`。
- `kit.css`：颜色、字号、圆角、阴影这些 CSS 变量（亮色、暗色两套，跟 `data-theme`），按钮、输入框、工具栏、菜单、浮层、
  提示条的基础样式，系统字体栈。类型自己的样式写在自己的 CSS 里，用这些变量。
- 测试：`packages/type-kit/test/`（vitest，jsdom）。`merge3` 的表驱动用例，`liveDoc` 用假的 `ContentCap` 测自动保存、冲突合并、
  别人的版本合进来、只读。

### 1.3 所有类型共同的要求

- **离线、自带**：不从任何外部地址加载东西（脚本、样式、字体、图片），系统字体；图表、导出文件都自己画、自己写。
  可以用 `<script type="module">`（内容服务带 `Access-Control-Allow-Origin: *`）。
- **两种语言**：界面文案中英两套，跟 `lang`。内容本身是什么语言就显示什么。
- **亮色、暗色**都要好看（跟 `data-theme`）。
- **只读**：看的人没有编辑权限、看的是旧版本、公开链接访客：不出现任何编辑入口，能看、能演示、能导出。
- **实时**：别人存了新版本，几百毫秒内跟上（`liveDoc` 已处理）；`room` 只在“正在看的人”和实时预览上用（§5）。
- **键盘**：常用操作有快捷键（撤销 / 重做 `⌘Z` / `⇧⌘Z` 只撤自己的本地改动），焦点看得见。
- **容错**：内容文件不合 schema（老版本、手改坏了）时显示能看懂的错误和“查看原文”，不白屏。
- **体积**：每个类型自己的文件（不含 `template/`、`kit.*`）合计 ≤ 300 KB；四个类型打进二进制后，正式版二进制比 M3 结束时
  多不超过 1.5 MiB。
- **性能**：调试版服务器、本机 Chrome，下面的规模打开到能操作 ≤ 1 秒：幻灯片 100 页、白板 2000 个元素、表格 1 万个有值的格子
  （其中 2000 个公式）、看板 20 个部件（数据库每个 ≤ 5000 行）。
- `SKILL.md`（英文，和 checklist 一样的写法）：这类作品适合什么、文件结构和每个字段、完整的例子、怎么写出好看的作品
  （版式、配色、篇幅的具体建议）、怎么改已有的作品（先读、保留人改的、id 不变）、常见错误。`describe_type` 原样给 agent。
- `schema.json` 尽量严：未知字段报错（`additionalProperties: false`），长度和数量有上限。

### 1.4 目录（每个类型只动自己的）

```
types/<id>/                     类型本身（type.json、SKILL.md、schema.json、template/、index.html、*.js、*.css、kit.*）
packages/type-kit/test/<id>-*.test.js   纯逻辑的单元测试（公式引擎、合并、图表刻度、PPTX / XLSX 生成……），直接 import ../../../types/<id>/x.js
apps/web/e2e-artifacts/m4-<id>.spec.ts  真服务器验收（§7）
docs/m4-contract.md 第 8 节里自己那一小节
```

开发时不用重新编译服务器：`OAD_TYPES_DIR=<仓库>/types` 让服务器从磁盘读类型（同 `id` 用磁盘上的），改了文件刷新页面就行。

## 2. 服务器和网页的小改动

### 2.1 建作品时一起声明能力

- MCP `create_from_type` 多一个 `capabilities`（作品自己的那部分，写法和 `declare_capabilities` 一样）；
  HTTP `POST /workspaces/{ws}/artifacts` 带 `type` 时也认 `capabilities`。
- 检查和 `declare_capabilities` 相同：不能多出类型声明的（400 `invalid_capabilities`），`databases` 的库要声明的人能读（能写）。
- 用途：`dashboard` 一步建好并列出要读的库（`{ "databases": { "ids": [...] } }`）。

### 2.2 网页：版本列表折叠自动保存

类型页面每改一次就存一个版本，版本列表会很长。连续的版本如果是同一个人、相邻两版间隔 ≤ 10 分钟、都没有 `label`，
在列表里折成一行“小赵 · 自动保存 12 次 · 10:01–10:14”，点开展开；每一版照样能看、能恢复。

## 3. `dashboard`：数据看板

内容文件 `content/dashboard.json`：

```json
{
  "title": "销售周报",
  "subtitle": "2026 年第 49 周",
  "widgets": [
    { "id": "won", "kind": "kpi", "title": "本周成交额", "w": 3,
      "source": { "database": "<page_id>", "filter": { "op": "and", "items": [{ "prop": "状态", "cond": "eq", "value": "成交" }] } },
      "value": { "op": "sum", "prop": "金额" }, "format": { "style": "currency", "currency": "CNY" },
      "compare": { "source": { "...": "上周的同一口径" }, "label": "比上周" } },
    { "id": "by-owner", "kind": "bar", "title": "各人成交额", "w": 6,
      "source": { "database": "<page_id>" }, "groupBy": "负责人", "value": { "op": "sum", "prop": "金额" }, "sort": "value-desc", "limit": 10 },
    { "id": "nps", "kind": "kpi", "title": "NPS", "w": 3,
      "data": { "value": 42 }, "cite": { "text": "Q4 客户调研", "url": "https://…" } },
    { "id": "note", "kind": "text", "w": 12, "text": "成交额含已签未回款的合同。" }
  ]
}
```

- 部件 `kind`：`kpi`（大数字，可带对比和目标）、`bar`（横 / 竖、可分组堆叠）、`line`、`area`、`donut`、`table`（前 N 行）、`text`。
  `w` 是 12 栏里占几栏（手机上一栏一个）。
- 数从哪来（三选一，每个部件都必须有来源）：
  - `source.database`：工作区数据库（`databases` 能力），可带 `view`、`filter`、`sort`（格式同 `POST /databases/{id}/query` 和
    `Database.query`：`filter: { op: "and", items: [{ prop, cond, value }] }`，见 `crates/oad-mcp/src/guide/capabilities.zh.md` 的 databases 一节），
    聚合 `value: { op: count | sum | avg | min | max | distinct, prop? }`，分组 `groupBy`（属性名；日期属性可 `bucket: day | week | month`）。
    页面用看的人的权限查；看的人读不了这个库（`open()` 给 `null`）时该部件显示“无权查看”，公开链接的访客（没有 `databases`）
    显示“登录后才能看”，都不显示数。
  - `source.collection`：作品自己的数据（M2 `db` 能力），字段同上。agent 用 `artifact_db` 往里写。
  - `data` + `cite`：直接写的数，`cite.text` 必填（出处），`cite.url` 可选。
- **每个数字能看到来源**：每个部件角上有来源标记，点开说明“来自数据库「销售线索」· 筛选 状态 = 成交 · 求和 金额 · 37 行”，
  带“打开数据库”的链接（`DbRow.url` 的同一种地址）；直接写的数显示出处和链接。表格和图表的每个数也能悬停看到。
- 实时：库有变化（`subscribe`）几秒内重算；作品数据变化同理。
- 网页上能改：标题、副标题、部件标题、说明文字；拖动调整顺序、改宽度；删部件；切换图表种类（bar / line / area / donut 之间）。
  加新的数据部件由 agent 做（页面上“让 agent 加一个”可以先不做）。
- 类型声明的能力：`content`、`databases`（不带 `ids`，作品建时自己列）、`db`（`collections` 由作品声明）、`user`。
- 导出：PNG（整张看板）、CSV（每个部件的数）。

## 4. `slides`：幻灯片

内容文件 `content/deck.json`，图片放 `content/media/`（或 `assets` 上传后的 `__oaa/files/…` 路径）：

```json
{
  "title": "M4 发布评审",
  "aspect": "16:9",
  "theme": { "palette": "ink", "font": "sans", "accent": "#2563eb" },
  "slides": [
    { "id": "s1", "layout": "title", "title": "M4 发布评审", "subtitle": "2026-12-20 · 平台组" },
    { "id": "s2", "layout": "bullets", "title": "这次做了什么", "body": "- 四个内置类型\n- 版本列表折叠\n  - 自动保存不刷屏", "notes": "先讲用户能看到的。" },
    { "id": "s3", "layout": "two-column", "title": "前后对比", "left": "**以前**\n…", "right": "**现在**\n…" },
    { "id": "s4", "layout": "image", "title": "白板截图", "image": { "src": "content/media/board.png", "alt": "白板" }, "caption": "…" },
    { "id": "s5", "layout": "big-number", "number": "8ms", "label": "看板跟上数据库的延迟" },
    { "id": "s6", "layout": "quote", "quote": "…", "by": "…" },
    { "id": "s7", "layout": "section", "title": "下一步" }
  ]
}
```

- 版式（`layout`）：`title`、`section`、`bullets`、`two-column`、`image`、`image-left` / `image-right`（图文各半）、`big-number`、
  `quote`、`table`（`rows: string[][]`，首行表头）、`blank`。每种版式字号、留白、对齐都排好，agent 只填内容就好看；
  另有可选的 `elements`（绝对定位的文本框、形状、图片，坐标按 1600×900 / 1600×1200 的画布）给需要自由排版的页。
- 文本是轻量 Markdown：段落、`-` 列表（两层）、`**粗**`、`*斜*`、`` `代码` ``、链接。字太多时自动缩小到下限，再多就提示“这页字太多”。
- `theme`：几套内置配色（`palette`）、字体风格（`sans` / `serif` / `mono` 都是系统字体栈）、强调色。
- 网页：左边缩略图列表（拖动排序、增删、复制页、换版式），中间直接在页上改文字（点哪改哪），右边或下面备注；
  演示模式（全屏，←→ / 空格 / 点击翻页，`Esc` 退出，`S` 打开演讲者视图：当前页、下一页、备注、计时），从当前页开始演示。
  正在演示时，同一作品其他人可以“跟随演示”（`room` 广播当前页）。
- 导出：PDF（打印视图，每页一张，按 `aspect` 设纸张）、PPTX（自己写 OOXML：每种版式对应文本框和图片，文字可在 PowerPoint /
  Keynote 里改；用 `kit.zip`）。
- 类型声明的能力：`content`、`room`、`assets`、`downloads`、`user`。

## 5. `whiteboard`：白板

内容文件 `content/board.json`：

```json
{
  "title": "季度规划",
  "elements": [
    { "id": "f1", "kind": "frame", "x": 0, "y": 0, "w": 900, "h": 600, "title": "要做的" },
    { "id": "n1", "kind": "note", "x": 40, "y": 80, "w": 200, "h": 140, "text": "内置类型", "color": "yellow" },
    { "id": "r1", "kind": "shape", "shape": "rect", "x": 320, "y": 80, "w": 180, "h": 80, "text": "评审", "color": "blue" },
    { "id": "t1", "kind": "text", "x": 40, "y": 300, "text": "风险：体积", "size": "l" },
    { "id": "a1", "kind": "arrow", "from": { "id": "n1" }, "to": { "id": "r1" }, "label": "然后" },
    { "id": "i1", "kind": "image", "x": 600, "y": 300, "w": 240, "h": 160, "src": "content/media/x.png" }
  ]
}
```

- 元素：`note`（便签，几种颜色）、`shape`（`rect` / `ellipse` / `diamond`，可带文字）、`text`、`arrow`（两端绑元素或给坐标，
  直线 / 折线，可带标签；绑着的元素移动时跟着走）、`frame`（分组框，带标题；拖框时里面的东西一起走）、`image`。
  坐标是画布坐标，元素顺序就是叠放顺序。
- 网页：平移（空格拖 / 触控板）、缩放（⌘ 滚轮 / 捏合，“适合全部”）、选中（点选、框选、⇧ 多选）、移动、改大小、双击改文字、
  从工具栏加元素、从元素边上拉出箭头连到另一个元素、删除、复制粘贴、颜色、对齐和均匀分布、撤销重做。
- **多人**（`room`）：
  - 别人的光标（名字 + 颜色）和选中框实时显示（presence，≤ 20 次 / 秒）。
  - 别人拖动、改大小时实时看到过程（broadcast 预览，≤ 20 次 / 秒），松手后由那个人的自动保存落盘。
  - 两人同时改不同元素都留下（`merge3` 按元素 id 合并）；改同一个元素后存的赢。
- 导出：PNG、SVG（全部或选中的）。
- 类型声明的能力：`content`、`room`、`assets`、`downloads`、`user`。

## 6. `sheets`：表格

内容文件 `content/workbook.json`：

```json
{
  "title": "预算",
  "sheets": [
    { "id": "s1", "name": "总表",
      "cols": { "A": { "width": 160 } }, "freeze": { "rows": 1 },
      "cells": {
        "A1": { "v": "项目", "s": { "bold": true } }, "B1": { "v": "金额", "s": { "bold": true } },
        "A2": { "v": "服务器" }, "B2": { "v": 1200, "s": { "fmt": "currency:CNY" } },
        "A3": { "v": "人力" },   "B3": { "v": 30000 },
        "A4": { "v": "合计" },   "B4": { "f": "SUM(B2:B3)", "s": { "bold": true, "fmt": "currency:CNY" } }
      } },
    { "id": "s2", "name": "明细", "cells": { "A1": { "f": "总表!B4*0.1" } } }
  ]
}
```

- 格子：`v`（数字、字符串、布尔）或 `f`（公式，不带 `=`），`s` 样式：`bold`、`italic`、`color`、`bg`、`align`、`wrap`、
  `fmt`（`number:2`、`percent:1`、`currency:CNY`、`date`、`text`）。列宽、行高、冻结行列、合并格子（`merges: ["A1:C1"]`）。
- **公式引擎自己写**（JS，放在类型里）。不用 oad-db 的公式：那是“按属性算一行”的，不是 A1 引用的网格；也不引第三方包
  （要构建、要审许可证和体积）。要支持：
  - 四则、`^`、`&`、比较；`A1`、`$A$1`、`A1:B9`、整列 `A:A`、`工作表!A1`、`'带 空格'!A1`。
  - 函数（至少）：`SUM AVERAGE MIN MAX COUNT COUNTA COUNTIF COUNTIFS SUMIF SUMIFS AVERAGEIF IF IFS IFERROR AND OR NOT
    ROUND ROUNDUP ROUNDDOWN ABS INT MOD POWER SQRT LEN LEFT RIGHT MID UPPER LOWER TRIM CONCAT TEXTJOIN SUBSTITUTE
    VLOOKUP XLOOKUP INDEX MATCH TODAY DATE YEAR MONTH DAY`。
  - 错误值 `#DIV/0! #REF! #NAME? #VALUE! #N/A #CYCLE!`；依赖图增量重算，循环引用报 `#CYCLE!`。
  - 插入 / 删除行列时公式里的引用跟着调整（删掉的变 `#REF!`）。
- 网页：选格子、方向键、直接打字改、`Enter` / `Tab`、编辑栏、公式输入时高亮被引用的格子、拖选范围、复制粘贴（和 Excel /
  Google Sheets 互贴：TSV）、填充柄（向下拖复制或递增）、插入删除行列、排序一列、样式工具栏、工作表标签（加、改名、删、排序）。
  别人改了的格子短暂高亮。
- 导出：CSV（当前表）、XLSX（自己写 OOXML：值、公式、基本样式、列宽；用 `kit.zip`）。
- `SKILL.md` 要写清公式支持哪些、不支持哪些，并说明 agent 读文件看到的是公式、不是算好的值（要值就自己算或在页面上看）。
- 类型声明的能力：`content`、`room`、`downloads`、`user`。

## 7. 验收

每个类型一个 `apps/web/e2e-artifacts/m4-<id>.spec.ts`，真服务器，录屏（`video: 'on'`）：

1. agent 先 `describe_type`，再 `create_from_type`（`dashboard` 带 `capabilities`）从零建一份**内容像样**的作品：
   内容照着 `SKILL.md` 写成 fixture（`apps/web/e2e-artifacts/fixtures/m4/<id>.json`），不是两三行的玩具：
   幻灯片 ≥ 8 页、用到 ≥ 5 种版式；白板 ≥ 25 个元素、有分组框和连线；表格 ≥ 2 张表、≥ 30 个公式；看板 ≥ 6 个部件、
   三种来源都有（库由测试先建好并写入数据）。
2. 网页打开：截一张图存进 `test-results/`（合并时人看一眼是否像样），没有页面报错（作品页的“页面报错”是空的）。
3. 人在网页上改（每种至少三类操作，见各节“网页”），出新版本；agent `read_artifact` / 读文件看到改动，且文件仍合 schema。
4. 第二个人（另一个浏览器）同时开着：看到改动；`whiteboard` 还要看到对方光标和拖动过程、两人同时改不同元素都留下；
   `sheets` 两人同时改不同格子都留下；`slides` 跟随演示翻页。
5. 只读成员：没有编辑入口；能演示、能导出。
6. 导出：下载到的文件能打开（PPTX / XLSX 用 zip 读出主要 XML 检查内容；PDF / PNG 检查文件头和大小）。
7. `dashboard`：测试改库里的一行，几秒内数字跟上；点开来源说明对得上；公开链接的访客（拿不到 `databases`）在库来源的部件上
   看到“登录后才能看”，直接写的数照常显示。（现在工作区成员都能读所有页面；按节点设权限是 M5，到时再测“无权查看”。）

另外：`cargo test --workspace`、Postgres 上的服务器测试、运行时和网页的单元测试、mock e2e、`e2e:artifacts` 全部通过；
正式版二进制体积在 §1.3 的预算内。

## 8. 实现时的调整

（各路完成时在这里记：和约定不一样的地方、为什么、体积和性能的实测。）

### 合并时的公共调整

四个类型的报告里提到的公共问题，合并时处理如下：

- **`OAD_TYPES_DIR` 刷新就生效**：原来只在启动时读一次，和 §1.4 说的不一样。现在服务器每秒看一眼这个目录，文件的路径、大小、修改时间有变化就重新读，不用重启（`types::watch_types_dir`）。
- **kit**：
  - `liveDoc.update(fn)` 不再拿回调的返回值当新文档。原来 `d => d.x = 1` 这种写法会把整份文档换成 `1`。要整个换掉用 `replace`。
  - `update` / `replace` 加了 `{ flush: true }`，马上存、不等防抖，适合拖完、松手这类别人该尽快看到的改动。
  - `kit.css` 的注释里去掉了小于号和与号。导出图片时这份样式会塞进 SVG，按 XML 解析，有这两个字符就出错。
- **运行时**：
  - `databases` 能力的 `schema()` 带上属性的 `format`、`precision`、`date_format`、`prefix`，看板能按库里设的格式显示金额和百分比。
  - `query()` 多返回一个 `total`，即符合条件的总行数。
- **录屏**：Playwright 自带的录屏要它那份 ffmpeg，本机不装。`e2e-artifacts/helpers.ts` 新加了 `record` / `recordContext` / `stopRecordings`，用 Chrome 截屏流加系统 ffmpeg 录成 mp4，看板和表格改用它。幻灯片、白板的 spec 还用各自那份，功能一样。
- **一起跑**：四个 spec 和 M1–M3 的放在一起跑时共用一个服务器。`invite` 给邮箱加 `+<spec 名>`，`makeAgent` 遇到重名时在名字后面加编号。打开作品后用 `waitForFrameInput` 等 iframe 真能收到鼠标事件，不再固定等两三百毫秒：机器忙时，沙箱 iframe 的命中测试要几百毫秒才更新，固定等待会丢点击。
- **表格的标签点击会丢**：别人的在线状态变了、或有新版本推过来时，标签栏会整个重画。重画正好落在按下和松开之间时，浏览器不发 click。现在鼠标按在标签栏上时先不重画，松手后再补画。
- **不做**：
  - 作品 iframe 不加 `clipboard-read`。浏览器的授权框会显示成应用自己的域名在要剪贴板，作品是不受信任的 HTML，用户分辨不出是谁在读。⌘V 粘贴走 paste 事件，不受影响；右键菜单里的“粘贴”提示按 ⌘V。
  - 页面里取不到 iframe 的报错（`pageerror`），这一条留到以后做。

### slides

和 §4 不一样或者 §4 没写到的地方：

- **画布**：每页按固定画布排版（16:9 是 1600×900，4:3 是 1600×1200，两种一样宽），缩略图、编辑区、演示、导出用同一个
  `renderSlide`，只是缩放不同。字号写在 `slide.css` 里（画布像素），字放不下时每个文字区单独二分出一个缩小比例
  （`--fit`），下限 0.55～0.8 不等（标题 0.6、正文 0.56、表格 0.55、数字 0.3）；到了下限还放不下，编辑器右上角提示
  “这页字太多”，演示和导出时多出来的部分被裁掉。
- **字段**：`image` 是 `{ src, alt, fit }`（`fit`：`cover` / `contain`）；`big-number` 的 `title` 当数字上面的小标题用，
  `body` 是一行补充说明；`elements` 除了位置还有 `text`、`size`、`bold`、`align`、`valign`、`color`、`fill`、`shape`
  （`rect` / `round` / `ellipse` / `line`）、`src`、`alt`、`fit`，颜色可以写主题色的名字（`fg`、`accent`…），换配色时跟着变。
  `theme.palette` 六套：`paper`、`ink`、`night`、`mist`、`forest`、`plum`。没有每页单独的背景色。
- **换版式**：内容按“主内容 / 副标题类”搬（要点 ↔ 左栏、两栏合成正文、副标题 ↔ 说明 ↔ 署名），新版式用不上的字段去掉，
  撤销能找回来；备注和自由元素留着。
- **编辑**：点到哪个文字区就把那个区换成 Markdown 原文的 `contenteditable="plaintext-only"`（不支持的浏览器退回 `true`，
  粘贴只取纯文本），`⌘B` / `⌘I` 加减标记，`Esc` 结束；表格一格一格改（`Tab` 走到下一格，最后一格再 `Tab` 加一行）。
  自由元素能拖、拉角改大小、方向键微调。liveDoc 的合并按页 id 和元素 id。
- **公开链接**：访客拿不到 `content` 能力，页面直接按相对路径读 `content/deck.json`，只读；编辑器下面的演讲者备注不显示
  （文件本身还是公开的，只是界面上不摆出来）。
- **内容不合格式**（老版本、手改坏了）：能整理出来的照样显示、整页只读，上面一条横幅列出哪几处不合格式，带“查看原文”；
  JSON 都坏了就显示说明和原文。有人存了新版本（多半是修好了）会自动重新打开。
- **PDF**：沙箱里不能 `print()`，所以按约定的另一种办法：每页在屏幕外画出来，克隆一份、图片换成 data URL、`slide.css`
  原样塞进 SVG 的 `foreignObject`，画到 1.5 倍的 canvas 上转 JPEG（质量 0.9），再手写 PDF（每页一张图，16:9 是
  960×540 点，和 PowerPoint 宽屏一样；4:3 是 720×540）。字是图，不能选中。画布转字节用 `toDataURL`，不用 `toBlob`：
  Chrome 把 `toBlob` 排成空闲任务，页面不在前台时每页要多等约 1 秒。Safari 画过 `foreignObject` 的画布会被污染，
  导不出来时提示改用 PPTX。
- **PPTX**：不是每个版式一个 slideLayout：只有一套母版、一个空白版式、两个主题（幻灯片、备注），每页的内容按屏幕外量出来的
  位置、字号、颜色写成文本框（`txBox`，Markdown 变成段落、项目符号、粗斜体、超链接）、图片（`cover` 用 `srcRect` 裁）、
  真表格（`a:tbl`）、矩形 / 圆角矩形 / 线，备注写进备注页。字体写 Helvetica Neue / PingFang SC（衬线 Georgia / Songti SC，
  等宽 Menlo），Windows 上 PowerPoint 会自己换。webp、svg 之类的图转成 PNG 再放进去。
- **跟随演示**：演示的人把 `{ slide, present: { slide, idx } }` 放进 `room` 的 presence，每次翻页再广播
  `{ t: 'present', on, slide, idx }`；别人看到“某某正在演示”和“跟随”按钮，跟随时自己的翻页键不起作用，演示的人退出或离开时
  跟着退出。按页 id 找页，找不到（刚被删掉）再按序号。
- **验收的录屏**：Playwright 自带的录屏要它自己的 ffmpeg（本机没有，也不下载），`m4-slides.spec.ts` 改用 CDP 截屏流
  加系统的 ffmpeg 写 `test-results/m4-slides/videos/*.webm`，没有 ffmpeg 就不录。

体积（不含 `template/`、`kit.*`）：自己的文件合计约 225 KB（`app.js` 62 KB、`pptx.js` 27 KB、`style.css` 25 KB、
`deck.js` 21 KB、`ui.js` 19 KB，其余每个 ≤ 13 KB，`SKILL.md` 12 KB）。

性能（本机 Chrome、headless，M4 共用的调试版服务器）：

- 100 页（12 种版式轮着来）从开始导航到能操作：中位数 191 ms（iframe 里从开始到画好约 66 ms）；缩略图按需画（滚到附近才画），
  点第 50 页换过去约 80 ms。
- 导出 12 页、3 张图的评审稿：PDF 0.36 秒（1.4 MB），PPTX 0.08 秒（150 KB）。

### whiteboard

**和 §5 不一样或补上的地方**

- 文件格式在 §5 的例子上补了几个字段（都写进了 `schema.json` 和 `SKILL.md`，未知字段一律报错）：
  - `note.author`：便签左下角的小字署名（回顾会、行动项要知道是谁写的）。网页上新建的便签自动填当前用户的名字。
  - `arrow.route`（`straight` / `elbow`）、`arrow.line`（`solid` / `dashed`）、`arrow.heads`（`end` / `both` / `none`）。
    `from` / `to` 是 `{ "id" }`（绑元素，贴着它的外形）或 `{ "x", "y" }`（空点）；不能绑到箭头上。
  - `text` 没有 `h`（高度跟着文字走），`w` 可选（不给就每段一行，给了就按宽度折行）；`size` 是 `s` / `m` / `l` / `xl`。
  - `frame.color`（给框染一点底色）、`image.alt`。
  - 颜色固定九种：`yellow orange red pink purple blue teal green gray`，存的是名字，亮色 / 暗色各一套色值由页面决定。
  - 上限：5000 个元素、每个元素的文字 5000 字、标题和标签 200 字。`image.src` 只能是 `content/media/…`（agent 用
    `content_base64` 放进去）或 `__oaa/files/…`（网页上传后存 `assets` 返回的 `path`，不存带访问凭据的 `url`），不能是网址或 `data:`。
- 叠放：分组框不管在数组里排第几，总画在最底层（否则框会盖住里面的东西）；其余照数组顺序。分组框只在标题栏和边上点得中，
  框里的空白处按下是框选（和 FigJam 一样，不然在框里框选不了）。
- “拖框带着里面的东西走”按“完全在框里”算，开始拖的那一刻算一次；只露出一点的不跟着走（`SKILL.md` 里提醒 agent 留够边距）。
- 容错分两层：整个文件不对（不是对象、没有 `elements`）显示错误和原文；单个元素不对（字段不合法、id 重复、箭头连到不存在的元素
  或箭头上）只跳过它，顶上一条提示“有 N 个元素格式不对，没有显示 · 查看原文”，原文弹窗把 JSON 排好版、列出每个问题。
  连到不存在的元素的箭头过得了服务器的 schema 检查，所以这一层是必要的。
- 只读（没编辑权限、看旧版本、公开链接）：工具条只剩“选择”和“抓手”，不能改任何东西；但能选中、**复制**（贴到自己能改的白板里）、
  导出全部或选中的。复制不改内容，所以没按“不出现任何编辑入口”拦掉。
- 缩放到 30% 以下时简化画法：不画文字和阴影，分组框的标题改成屏幕坐标里固定大小的标签（像 Figma），2000 个元素缩到全部可见也不卡。
  正常缩放时分组框标题的字号随缩放变化（`clamp(12 / zoom, 14, 40)`），缩小后在屏幕上仍有 12 px。
- 多人（`room`）：presence 带画布坐标的光标、选中的 id、名字和颜色，≤ 20 次 / 秒，超过 4 KB 时减少选中 id 的个数；拖动、改大小的
  预览 broadcast ≤ 20 次 / 秒、每条 ≤ 16 KB（装不下就只发平移量和前面的 id）。别人的预览在收到对方落盘的新版本时丢掉，8 秒收不到也丢
  （防对方掉线留下残影）。**拖完、改完大小马上存**（`doc.flush()`，不等 kit 的 800 ms 防抖），让别人尽快从预览换到真版本；其他改动照常防抖。
  一次拖动、一次改大小、一次改字都只调一次 `liveDoc.update`，撤销算一步。
- 复制粘贴：⌘C / ⌘X / ⌘V 走系统剪贴板（纯文本 + 带元素数据的 HTML），能在两块白板之间粘；右键菜单里的“粘贴”读不了系统剪贴板
  （宿主给 iframe 的权限只有 `clipboard-write`，没有 `clipboard-read`），只贴本页复制的。粘贴图片文件、拖进图片文件都走 `assets` 上传。
- 导出：SVG 颜色写死成亮色主题的色值、图片内联成 data URL、字体用系统字体栈；PNG 是这份 SVG → `<img>` → canvas，两倍清晰度，
  超过 16000 px 边长或 1.2 亿像素时自动缩小。
- 验收的录屏：§7 写的 `video: 'on'` 要 Playwright 自己那份 ffmpeg（`ms-playwright/ffmpeg-*`），本机没有、又不许下载；而且测试里手动
  `browser.newContext()` 建的 context 不吃 `test.use({ video })`。改成 CDP `Page.startScreencast` 存帧，结束时用系统 ffmpeg 按时间戳拼成
  `test-results/m4-whiteboard/videos/*.mp4`，系统没有 ffmpeg 就留帧图片。
- 开发：§1.4 说改了 `OAD_TYPES_DIR` 里的文件刷新页面就行，实际服务器启动时把类型读进内存（`crates/oad-core/src/types.rs`
  `load_types_dir`），改了类型文件要重启服务器。

**体积**：`types/whiteboard/` 自己的文件（不含 `template/`、`kit.*`）合计 183,431 字节（≈ 179 KiB，预算 300 KB）：app.js 90.8 KB、
geom.js 16.6 KB、style.css 13.1 KB、render.js 12.6 KB、SKILL.md 11.6 KB、model.js 9.9 KB、schema.json 6.5 KB、其余 7 个文件 22.3 KB。

**性能**（调试版服务器、本机 Mac mini、headless Chrome、视口 1440 × 900；“打开”是 iframe 开始加载到画完第一屏，`performance.mark('wb-ready')`）：

| 规模 | 文件大小 | 打开（冷 / 热 / 热） | 进页面到能操作 |
|---|---|---|---|
| 2000 个元素（25 个分组框、1471 张便签、480 条连线、24 段文字） | 233 KB | 126 / 54 / 55 ms | 314 / 137 / 144 ms |
| 5000 个元素 | 586 KB | 213 / 73 / 71 ms | 428 / 193 / 162 ms |

e2e 里 2000 个元素的白板跑了 7 遍（每遍开两次）：第一次 93–114 ms、第二次 51–138 ms。2000 和 5000 个元素时，⌘ 滚轮缩放、在 100% 平移、全部可见时平移和缩放、
拖一个带 80 个元素的分组框、拖一张便签：平均帧间隔 16.7–17.5 ms（headless 的 60 fps 上限），p95 16.8 ms，没有长任务。
做法：屏幕外的不画（按视口剔除），节点按“元素数据 + 缩放档位”缓存，拖动时只改动了的节点，缩小到 30% 以下简化画法。

### dashboard

和约定不一样的地方：

- **多声明了 `downloads` 能力**（`type.json` 里是 `content`、`databases`、`db`、`user`、`downloads`）。导出 PNG / CSV 要经宿主的
  `downloads.save` 存文件，沙箱 iframe 自己下载不了。
- **字段比 §3 的例子多**，都写进了 `schema.json`（未知字段照样报错）和 `SKILL.md`：
  `value.op` 多了 `share`（带 `where`，算占比，如赢单率）；KPI 有 `compare`（另一个来源或直接写的数，加 `label`）、
  `target`（进度条）、`trend`（小折线：`groupBy` + `bucket` + `points`）；图表有 `series`（第二个分组）、`stack`、`orient`、
  `other`（多出来的并成“其他”）、`limit`；表格有 `columns`，表格的 `format` 管所有数字列；每个部件可带 `note`（说明）。
  `bucket` 放在部件上（`"groupBy": "签约日期", "bucket": "week"`），不放进 `groupBy` 里，`groupBy` 始终是属性名。
- **聚合在页面里算**。库的筛选交给服务器（看的人的权限），按页取回对得上的行（每页 500，最多 2 万行，再多在角落注明
  “只算了前 2 万行”），分组、聚合、日期分桶、格式都在页面里算（纯函数，有单元测试）。同一个库、同样的筛选只查一次，
  几个部件共用；按数字、日期排序的表格也在页面里排，和不排序的部件共用一次查询。
- **作品数据的筛选在页面里做**，格式和库一样，但不支持 `is_within`（没有表结构，相对日期说不清以哪天为准），`SKILL.md` 里写了。
- **库的数字格式**：运行时 http 适配器的 `Database.schema()` 只给 key / name / type / options，丢了属性的 `format`
  （如金额的 `cny`），所以页面认不出库里“这是钱”，要部件自己写 `format`。`SKILL.md` 要求 agent 给钱、百分比写 `format`。
- **“无权查看”**只有单元测试（`open()` 给 `null` 或报 `not_granted` → `denied`），e2e 里没有，按 §7 等 M5 的节点权限。
- 配色：自己的 8 色分类色板，亮色、暗色各一套，用 dataviz 的校验脚本跑过。暗色全部通过；亮色全部通过，但其中 4 色
  （黄、绿、粉、橙）在白底上的对比度只有 WARN。补偿是：两个系列以上一定有图例；数值标签用文字色，不用系列色；
  每个图表菜单里都有“看数据表”。

体积和性能（实测）：

- 自己的文件（不含 `template/`、`kit.*`）209,829 字节（约 205 KB），其中 JS / CSS / HTML 186 KB，`SKILL.md` 14 KB，
  `schema.json` 8.5 KB。页面用到的 JS + CSS（含 kit）gzip 后约 66 KB。
- 20 个部件、一个 5000 行的库加一个 2000 行的库（调试版服务器，本机 Chrome）：从开始导航到骨架画出来、能编辑是 90–210 ms；
  20 个部件全部算完（`performance.mark('dash-ready')`）冷启动 729 ms，之后 480–540 ms。时间几乎都花在翻页取行上：
  5000 行要按顺序取 10 页，每页 30–40 ms。在 node 里把 14 个部件在 5000 行上算一遍只要 16–28 ms。
- 实时：小库改一行，e2e 里 300 ms 左右数字就跟上（库变化先攒 250 ms 再一起重算）。5000 行的库加一行后重算完约 820 ms。

e2e（`m4-dashboard.spec.ts`，6 个用例，连跑 3 次都通过）：MCP 建两个库写数据；agent 先 `describe_type`，再带
`capabilities` 调 `create_from_type`，建一个 12 个部件的看板，三种来源都有；外呼量用 `artifact_db` 写进作品数据。
然后依次验：

- 数对得上，亮色、暗色各截一张图。
- 来源说明的文字和“打开数据库”的链接都对。
- 改库里一行、往作品数据加一行，都跟得上。
- 在网页上改了 7 类东西，agent 读到的文件里有这些改动；同时开着页面的只读成员也看到了。
- 只读成员没有任何编辑入口，能导出 PNG 和 CSV。
- 公开链接里，库来源的部件显示“登录后才能看”。

录屏用自己建的浏览器上下文（两个人加一个访客），`video: 'on'` 管不到这些上下文，所以每个上下文自己开 `recordVideo`。
本机没有 Playwright 的 ffmpeg 时会打一行提示，照常跑完，只是不录屏。

发现的问题和建议：

- **服务器**：`OAD_TYPES_DIR` 下的类型只在启动时读一次，改了文件要重启服务器才生效，和 §1.4 说的“刷新页面就行”不一样。
- **运行时**：`Database.query` 的结果里没有 `total`，cursor 又是不透明的，所以只能一页一页按顺序翻。大库打开慢主要就慢在这里。
  建议任选一个：
  - 把 `total` 给出来，页面就能并行翻页；
  - 放宽每页 500 行的上限；
  - 或者给一个服务器端的分组聚合查询，按 `groupBy` + `value` 直接返回每组的数，不用把行全取回来。

  另外，`Database.schema()` 应该把属性的 `format` 传出来。
- **工具包**：`kit.css` 的注释里有 `<`（`<html data-theme>`）。导出 PNG 要把 CSS 塞进 SVG 的 `<style>`，SVG 按 XML 解析，
  遇到这个 `<` 就画不出来，看板是用 CDATA 包起来绕过去的。其他类型如果也走 SVG `foreignObject` 导出，会踩到同一个问题；
  建议把注释里的 `<` 改掉。
- **e2e 环境**：录屏要 Playwright 自带的 ffmpeg（`ffmpeg-1013`）。不想下载的话，可以用 `PLAYWRIGHT_BROWSERS_PATH`
  指到一个目录，里面放 `ffmpeg-1013/ffmpeg-mac`，链到 Homebrew 的 ffmpeg。这样录得出来，本机就是这么录的。

### sheets

**和约定不一样的地方**

- 文件格式（`schema.json` 是准）：
  - 顶层多了可选的 `locale`（如 `zh-CN`、`en-US`），管数字、货币、日期怎么显示。不写就跟看的人的界面语言。界面文字始终跟宿主语言，所以英文界面也可以显示 `¥7,200,000`。
  - 行高写在 `rows: { "3": { "height": 40 } }`，和 `cols` 对称。
  - `v` 里的 `YYYY-MM-DD` 字符串当日期（Excel 序号）参与计算，格式是 `text` 的除外。
  - `fmt` 比约定多几种：`general`（默认）、`number` / `percent` 不带位数时分别是 2 位和 0 位、`currency:XXX:N`（任意 ISO 货币代码加小数位）、`date:iso`、`date:long`。
- 文件怎么写：自己写序列化，一格一行，按行再按列排，键的顺序固定。agent 改一格只动一行，`edit_artifact` 的 `old_text` 好找，版本 diff 也好读。
- 公式：
  - 函数 97 个，约定列的都有，另外加了 SUMPRODUCT、ROUND 家族、文本、日期、查找、统计和信息函数，全表见 `SKILL.md`。
  - 不支持 `INDIRECT`、`OFFSET`（引用在运行时才知道，依赖图就做不了增量）。也不支持命名范围、数组常量、动态数组溢出：`XLOOKUP` 返回多列时只取第一个。函数名不认识时报 `#NAME?`。
  - 和 Excel 的细小差别：
    - 公式写错了显示 `#ERROR!`（和 Google 表格一样），悬停能看到原因。
    - 引用一个空格子显示空白，不显示 0（和 Google 表格一样）。
    - `ROUND` 的位数可以省略。
    - 范围的两角按行、列分别排好，`B3:$B$2` 写成 `B$2:$B3`。
    - `#CYCLE!` 导出 XLSX 时缓存成 `#REF!`，因为 Excel 不认 `#CYCLE!`。
  - 上限：99999 行、702 列（A–ZZ）、50 张表、10 万个格子。
- 多人：
  - liveDoc 的 `merge3` 按格子键合并，两人改不同的格子都会留下。
  - 插删行列时，格子会整体改名（换地址）。如果有人正好同时改了被挪动的格子，他的改动会落在旧地址上，不会跟着挪。
  - 排序同理。这些操作不常见，所以没做操作变换（OT）。
- 剪切：剪切加粘贴等于“复制加粘贴，再清空原处”。挪走的公式里，相对引用会跟着平移；别的格子里指向原处的引用不会改指新位置（Excel 会）。
- 导出：
  - CSV 只导出当前表。导出的是算好的值，不是公式：数字不带格式，日期写成 ISO。文件开头带 BOM，这样 Excel 打开中文不乱码。
  - XLSX 写出这些：值、公式（带算好的缓存值，打开时 Excel 会重算）、新函数的 `_xlfn.` 前缀、加粗、斜体、颜色、底色、对齐、换行、数字格式、列宽、行高、冻结、合并。
- 验收里的录屏：
  - 测试自己用 `browser.newContext` 建上下文（要两个人、要切语言和配色），所以录屏写在 `recordVideo` 里。
  - Playwright 录屏需要它自带的 ffmpeg，这台机器没装，按要求也不下载。所以只在找到 ffmpeg 时才录，装上（`npx playwright install ffmpeg`）就录到 `test-results/m4-sheets/videos/`。

**体积**：不算 `template/` 和 `kit.*`，共 265,384 字节（约 259 KB，gzip -9 后 81 KB）。分项如下，单位是字节：

| 文件 | 大小 |
|---|---:|
| `app.js` | 83,826 |
| `formula.js` | 52,466 |
| `workbook.js` | 34,339 |
| `grid.js` | 22,443 |
| `sheets.css` | 15,419 |
| `xlsx.js` | 15,183 |
| `engine.js` | 12,122 |
| `SKILL.md` | 12,007 |
| `format.js` | 9,210 |
| `schema.json` | 3,757 |
| `fnhelp.js` | 3,540 |
| 其余 | 1,072 |

**性能（实测，Mac mini）**

- 浏览器，大表（12,008 个格子，其中 2,000 个公式，含 200 个整列 `SUMIF`）：
  - 从 iframe 开始导航到画好，145–229 ms（机器上同时跑着别的测试时偏高）。其中算全部公式约 30 ms，第一次画网格约 8 ms。
  - 同时在 DOM 里的格子不到 800 个，只画看得见的。
- Node，引擎（1 万个数加 2,000 个公式）：
  - 加载并算完 34 ms。
  - 改一个数，增量重算 12 ms（只重算受影响的 201 格）。
  - 5 万个数加 1 万个公式，加载 0.3 s。
  - 1 万层的链不爆栈。
- 同一张 2,000 行的表：
  - 序列化 12 ms，解析加校验 12 ms，文件 458 KB。
  - 导出 XLSX 19 ms，得到 491 KB。

**测试**

- 单元测试在 `packages/type-kit/test/sheets-*.test.js`，共 5 个文件，分别是 formula、engine、format、workbook、xlsx。
- e2e 是 `apps/web/e2e-artifacts/m4-sheets.spec.ts` 里的 7 个用例。
