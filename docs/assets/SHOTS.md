# README 截图和动图清单

根目录 `README.md`（英文）和 `README.zh-CN.md`（中文）引用的图。每张拍中英文两套：英文版用下面的文件名，中文版在扩展名前加 `-zh`
（`hero-artifacts.jpg` / `hero-artifacts-zh.jpg`），中文版用中文界面、中文数据。

通用要求：

- 新二进制（0.5，界面上是 Open Agent Artifacts），**亮色**，浏览器窗口 1440×900、2 倍像素密度拍，导出时缩到宽 1600 像素。
- 静态图用 JPG（质量 85）或 PNG（界面以文字为主、颜色少的用 PNG）；动图用 GIF，宽 1200 像素，12 帧/秒，每张 8 秒以内、2 MB 以内。
- 不出现真实的人名、邮箱、token；Agent 叫 Claude，人用演示数据里的名字（英文 Anna、Otto，中文 安娜、奥托）。token 打码或只露 `oad_` 前缀。
- 窗口里不要有浏览器的书签栏、别的标签页；macOS 的话关掉菜单栏的时间。

| 文件 | README 里的位置 | 场景 | 数据 | 亮/暗 | 尺寸 |
| --- | --- | --- | --- | --- | --- |
| `hero-artifacts.jpg` | 开头，定位下面 | 作品库首页的样子：左边页面树（有文档、库、几个作品），中间打开一个 Agent 发布的数据看板，右边评论栏有一串人和 Claude 的对话 | 工作区“Acme”，看板“Weekly sales”（读“Orders”库），评论 Anna：“@Claude can you add a weekly trend?”，Claude 回复“Done, see version 3” | 亮 | 1600×1000 |
| `artifact-publish.gif` | 作品 | 左半边终端里 Claude Code 调 `publish_artifact`，返回链接；右半边浏览器打开这个投票页，两个窗口（Anna、Otto）同时点，票数实时变 | 投票页“Where should we eat on Friday?”，三个选项 | 亮 | 1200×700，8 秒 |
| `builtin-types.jpg` | 内置类型 | 2×2 拼图：看板、幻灯片（演示模式下的一页）、白板（便签和连线）、表格（有公式的那一格选中） | 看板同 hero；幻灯片“Q3 review”；白板“Launch plan”；表格“Budget” | 亮 | 1600×1000 |
| `doc-suggestions.gif` | 文档和数据库 | 文档里出现 Claude 提的建议（删除线 + 新文字），Anna 点“接受”，正文更新；再切到侧栏里 Claude 正在填的占位块 | 文档“Launch checklist” | 亮 | 1200×700，8 秒 |
| `databases.jpg` | 文档和数据库 | 同一个库的表格、看板、日历、画廊视图，四格拼图 | 库“Content calendar”，20 行左右 | 亮 | 1600×1000 |
| `comment-loop.gif` | Agent | 在作品上评论“@Claude make the chart weekly”，Claude 的回复出现，作品自动换成新版本，图表变成按周 | 看板同 hero | 亮 | 1200×700，8 秒 |
| `share-access.png` | 团队 | 一页的分享对话框：一般访问“Only specific people”，单子上有 Anna（Full access）、组“Design”（Can edit）、Claude（Can view），下面是公开链接 | 页面“Roadmap 2027” | 亮 | 1200×800 |
| `settings-agents.png` | 快速开始，接上 Claude Code | 左侧栏的 **Agents** 页：刚建好的 Agent “Claude”，弹出的 token（只露 `oad_` 前缀，其余打码）和复制按钮 | Agent “Claude”，权限 `write` | 亮 | 1200×800 |

中文版的场景一样，数据换成中文（工作区“示例公司”，看板“每周销售”，评论“@Claude 能加一条按周的趋势吗？”，投票页“周五去哪吃饭？”，
幻灯片“第三季度回顾”，白板“上线计划”，表格“预算”，文档“上线清单”，库“内容日历”，页面“2027 路线图”，组“设计”）。

## 不再引用的旧图

改版前 README 用的，现在没有任何 md 文件引用。先留着，等新图拍好、README 不再需要时再删：

- `hero.jpg`、`hero-zh.jpg`
- `agent-writes.gif`、`agent-writes-zh.gif`
- `merge.gif`、`merge-zh.gif`
- `comment.gif`、`comment-zh.gif`
- `history.png`、`history-zh.png`
- `database-views.jpg`、`database-views-zh.jpg`
- `database-agent.gif`、`database-agent-zh.gif`
- `agents.png`、`agents-zh.png`
