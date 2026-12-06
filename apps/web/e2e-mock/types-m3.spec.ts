// 类型 M3 的网页部分（docs/m3-contract.md §2、§3、§7）的端到端测试，不要 Rust 服务器：
// 接口用 route 模拟（type-mock.ts 叠在 artifact-mock.ts 上面），内置类型 checklist 用仓库里真的 types/checklist/，
// 在网页的 iframe 里跑（运行时、宿主、content 能力、HTTP 适配器一起走一遍）。事件流由 e2e-mock/server.mjs 推。
//   - 新建菜单：列出类型（不列原生的），点了建作品并打开；清单能勾、能加条目（存成新版本，不弹“有新版本”），agent 发的新版本页面自己重读；
//   - 作品库：按类型筛选、搜索、按更新时间排，显示作者和最新版本；
//   - 设置 → 类型：从 zip 安装、从网址安装失败的提示、卸载（在用时提示作品数）、只读管理员以外的人看不到安装和卸载；
//   - 类型作品的页面：顶栏的类型名、“更多 → 类型说明”渲染 SKILL.md、“能力”里有类型的能力、类型不可用时的提示。
// 截图放在 apps/web/e2e-results/。
import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ArtifactMock, BOB, CLAUDE, ME, plainPage } from './artifact-mock'
import { TypeMock } from './type-mock'

const shots = fileURLToPath(new URL('../e2e-results/', import.meta.url))
mkdirSync(shots, { recursive: true })

const MIN = 60_000
const INDEX = 'content/checklist.json'

let base: ArtifactMock
let types: TypeMock

/** 打开网页并等事件流连上（之后 emit 的事件页面收得到） */
async function boot(page: Page, path = '/') {
  const events = page.waitForResponse((r) => /\/api\/v1\/workspaces\/[^/]+\/events$/.test(r.url()))
  await page.goto(path)
  await events
}

/** 投票类型（装好的第三方类型） */
const poll = () => types.makeType('poll', { zh: '投票', en: 'Poll' }, { description: { zh: '大家投一票', en: 'Everyone votes' }, icon: 'poll' })

test.describe('类型 M3', () => {
  test.beforeEach(async ({ baseURL }) => {
    base = new ArtifactMock(baseURL!)
    types = new TypeMock(base)
  })

  test('新建菜单：列出类型，点了建作品并打开；清单在网页里能勾、能加条目，新版本页面自己重读', async ({ page, context }) => {
    types.install1(poll())
    await types.install(context)
    base.addDoc('首页')
    await boot(page, '/')

    // 新建菜单：上面是文档、数据库、上传、导入，下面是类型（不列原生的文档、数据库）
    await page.locator('[data-action="new-menu"]').click()
    const menu = page.getByTestId('new-menu')
    await expect(menu).toBeVisible()
    await expect(menu.locator('[data-new]')).toHaveText(['文档', '数据库', '上传 HTML / zip', '导入 Markdown / Word'])
    await expect(menu.locator('.type-menu-type')).toHaveCount(2)
    const checklist = menu.locator('[data-type="checklist"]')
    await expect(checklist.locator('.type-menu-name')).toHaveText('清单')
    await expect(checklist.locator('.type-menu-desc')).toHaveText('团队一起勾的清单')
    await expect(menu.locator('[data-type="poll"] .type-menu-desc')).toHaveText('大家投一票')
    await expect(menu.locator('[data-type="doc"], [data-type="database"]')).toHaveCount(0)
    await page.waitForTimeout(200) // 等弹出的动画走完再截图
    await page.screenshot({ path: shots + 'types-new-menu.png' })

    // 点清单：POST /workspaces/w1/artifacts { type, title }，打开新作品
    await checklist.click()
    await expect(menu).toBeHidden()
    await expect(page).toHaveURL(/\/p\/art/)
    expect(types.writes.find((w) => w.method === 'POST' && w.path === '/workspaces/w1/artifacts')?.body).toEqual({ type: 'checklist', title: '清单' })
    const id = new URL(page.url()).pathname.split('/')[2]
    await expect(page.locator('.tree').getByText('清单')).toBeVisible()
    await expect(page.locator('.type-badge')).toHaveText('清单')

    // 真的清单页面：从模板来的四条；看的人是所有者，能勾能改
    const frame = page.frameLocator('iframe.art-frame')
    await expect(frame.locator('li.item')).toHaveCount(4)
    await expect(frame.locator('#title')).toHaveText('上线前检查')
    await expect(frame.locator('#add')).toBeVisible()

    // 勾一条：写共享状态 checks/tests
    await frame.locator('li.item[data-id="tests"] input').check()
    await expect.poll(() => base.artifacts.get(id)!.state.get('checks/tests')?.value).toEqual({ done: true })
    await expect(frame.locator('li.item[data-id="tests"] .meta')).toHaveText('✓ 你 · 刚刚')
    await expect(frame.locator('#progress-text')).toHaveText('1 / 4 已完成')

    // 加一条：content.save → POST /artifacts/{id}/versions（patch、base_version 1），存成第 2 版；不弹“有新版本”
    await frame.locator('#add-input').fill('通知客服')
    await frame.locator('#add-input').press('Enter')
    await expect(frame.locator('li.item')).toHaveCount(5)
    await expect.poll(() => base.artifacts.get(id)!.versions.length).toBe(2)
    const save = types.writes.find((w) => w.method === 'POST' && w.path === `/artifacts/${id}/versions`)!
    expect(save.body).toMatchObject({ base_version: 1, mode: 'patch', files: [{ path: INDEX }] })
    expect(JSON.parse(save.body.files[0].content).items.at(-1).text).toBe('通知客服')
    await expect(page.locator('.art-ver-seq')).toHaveText('v2')
    await expect(page.locator('.art-newer')).toHaveCount(0)

    // agent 发第 3 版：页面收到 onVersion 自己重读，网页不弹“有新版本”、不重新加载 iframe
    await page.locator('iframe.art-frame').evaluate((el) => (el.dataset.mark = 'same'))
    await types.publishContent(id, { [INDEX]: JSON.stringify({ title: 'Agent 改过', items: [{ id: 'tests', text: '测试全绿' }] }) }, CLAUDE)
    await expect(frame.locator('#title')).toHaveText('Agent 改过')
    await expect(frame.locator('li.item')).toHaveCount(1)
    await expect(frame.locator('li.item[data-id="tests"] input')).toBeChecked()
    await expect(frame.locator('#status')).toHaveText('Claude 更新了清单')
    await expect(page.locator('.art-ver-seq')).toHaveText('v3')
    await expect(page.locator('.art-newer')).toHaveCount(0)
    await expect(page.locator('iframe.art-frame')).toHaveAttribute('data-mark', 'same')
    await page.screenshot({ path: shots + 'types-checklist.png' })
  })

  test('作品库：按更新时间排，显示类型、作者、最新版本；按类型筛选、搜索，点了打开', async ({ page, context }) => {
    types.install1(poll())
    await types.install(context)
    const a = types.createTyped('checklist', '上线前检查', { author: ME, updatedAgo: 60 * MIN })
    const b = types.createTyped('checklist', '周会待办', { author: CLAUDE, versions: 3, updatedAgo: 5 * MIN })
    const c = types.createTyped('poll', '午饭吃什么', { author: BOB, updatedAgo: 30 * MIN })
    const d = base.addArtifact('周报图表', [plainPage('v1'), plainPage('v2')], { author: CLAUDE })
    d.page.updated_at = Date.now() - 2 * MIN
    await boot(page, '/')

    await page.locator('[data-action="library"]').click()
    await expect(page).toHaveURL(/\/library$/)
    await expect(page.locator('.library h1')).toHaveText('作品库')
    const items = page.locator('.lib-item')
    // 最近更新的在前
    await expect(items.locator('.lib-item-title')).toHaveText(['周报图表', '周会待办', '午饭吃什么', '上线前检查'])
    const second = items.nth(1)
    await expect(second.locator('.lib-item-type')).toHaveText('清单')
    await expect(second.locator('.lib-item-author')).toHaveText('Claude')
    await expect(second.locator('.lib-item-ver')).toHaveText('v3')
    await expect(items.nth(0).locator('.lib-item-type')).toHaveText('HTML 作品')
    await expect(items.nth(2).locator('.lib-item-author')).toHaveText('Bob')

    // 按类型筛选（个数）
    const facets = page.locator('.lib-facet')
    await expect(facets).toHaveText(['全部4', '清单2', 'HTML 作品1', '投票1'])
    await page.locator('.lib-facet[data-facet="checklist"]').click()
    await expect(items.locator('.lib-item-title')).toHaveText(['周会待办', '上线前检查'])
    await page.screenshot({ path: shots + 'types-library.png' })

    // 搜索（在筛选里面搜；搜类型名也行）
    await page.locator('.lib-search').fill('周')
    await expect(items.locator('.lib-item-title')).toHaveText(['周会待办'])
    await page.locator('.lib-facet[data-facet="*"]').click()
    await expect(items.locator('.lib-item-title')).toHaveText(['周报图表', '周会待办'])
    await page.locator('.lib-search').fill('投票')
    await expect(items.locator('.lib-item-title')).toHaveText(['午饭吃什么'])
    await page.locator('.lib-search').fill('没有这个')
    await expect(page.locator('.settings-empty')).toHaveText('没有找到符合条件的作品')

    // 点了打开
    await page.locator('.lib-search').fill('')
    await page.locator(`.lib-item[data-id="${a.page.id}"]`).click()
    await expect(page).toHaveURL(new RegExp(`/p/${a.page.id}$`))
    await expect(page.locator('.type-badge')).toHaveText('清单')
    expect(b && c).toBeTruthy()
  })

  test('设置 → 类型：从 zip 安装、网址装不上的提示、在用的不能卸载、没人用的能卸载；不是管理员看不到按钮', async ({ page, context, browser, baseURL }) => {
    types.install1(poll())
    types.createTyped('poll', '午饭吃什么')
    types.createTyped('poll', '团建去哪')
    await types.install(context)
    page.on('dialog', (d) => d.accept())
    await boot(page, '/settings/types')

    await expect(page.locator('.set-tab.is-on')).toHaveText('类型')
    const rows = page.locator('.types-item')
    await expect(rows.locator('.types-item-name')).toHaveText(['清单', '投票', '数据库', '文档'])
    await expect(page.locator('.types-item[data-type="checklist"] .types-badge')).toHaveText(['v1.0.0', '内置'])
    await expect(page.locator('.types-item[data-type="doc"] .types-badge')).toHaveText(['原生'])
    await expect(page.locator('.types-item[data-type="poll"] .types-item-meta')).toContainText('测试用户 安装')
    // 内置、原生的没有卸载
    await expect(page.locator('.types-item[data-type="checklist"] .btn-danger')).toHaveCount(0)
    await expect(page.locator('.types-item[data-type="doc"] .btn-danger')).toHaveCount(0)

    // 从 zip 安装：请求体就是 zip，Content-Type application/zip
    types.nextZip = types.makeType('kanban', { zh: '看板', en: 'Kanban' }, { description: { zh: '按列管理卡片', en: 'Cards in columns' }, icon: 'kanban', version: '1.2.0' })
    const zip = Buffer.from('PK\u0003\u0004 fake zip')
    await page.getByTestId('install-type-input').setInputFiles({ name: 'kanban-1.2.0.zip', mimeType: 'application/zip', buffer: zip })
    await expect(page.locator('.types-flash')).toHaveText('装好了：看板 1.2.0')
    const w = types.writes.find((x) => x.method === 'POST' && x.path === '/workspaces/w1/types')!
    expect(w.type).toBe('application/zip')
    expect(Buffer.compare(w.body, zip)).toBe(0)
    await expect(page.locator('.types-item[data-type="kanban"] .types-badge')).toHaveText(['v1.2.0'])
    await expect(page.locator('.types-item[data-type="kanban"] .types-item-desc')).toHaveText('按列管理卡片')

    // 再装同一个版本：409 type_exists
    types.nextZip = types.makeType('kanban', { zh: '看板', en: 'Kanban' }, { version: '1.2.0' })
    await page.getByTestId('install-type-input').setInputFiles({ name: 'kanban.zip', mimeType: 'application/zip', buffer: zip })
    await expect(page.locator('.types-flash')).toHaveText('这个类型的这个版本已经装过了')

    // 从网址安装：服务器下载不了 → 400 invalid_type 的说明
    await page.locator('.types-url input').fill('https://example.com/nope.zip')
    await page.locator('.types-url button').click()
    await expect(page.locator('.types-flash')).toHaveText('不是有效的类型：could not download https://example.com/nope.zip')
    expect(types.writes.at(-1)).toMatchObject({ method: 'POST', path: '/workspaces/w1/types', body: { url: 'https://example.com/nope.zip' } })

    // 卸载在用的：409 type_in_use，显示在用的作品数
    await page.locator('.types-item[data-type="poll"] .btn-danger').click()
    await expect(page.locator('.types-flash')).toHaveText('还有 2 个作品在用“投票”，不能卸载')
    await expect(page.locator('.types-item[data-type="poll"]')).toHaveCount(1)
    await page.screenshot({ path: shots + 'types-settings.png' })

    // 卸载没人用的：DELETE …?version=，列表里没了
    await page.locator('.types-item[data-type="kanban"] .btn-danger').click()
    await expect(page.locator('.types-flash')).toHaveText('已卸载 看板 1.2.0')
    await expect(page.locator('.types-item[data-type="kanban"]')).toHaveCount(0)
    expect(types.writes.at(-1)).toMatchObject({ method: 'DELETE', path: '/workspaces/w1/types/kanban?version=1.2.0' })

    // 编辑者：能看列表，看不到安装和卸载
    const bobCtx = await browser.newContext({ baseURL, locale: 'zh-CN' })
    const bobPage = await bobCtx.newPage()
    await types.install(bobCtx, { me: BOB })
    await boot(bobPage, '/settings/types')
    await expect(bobPage.locator('.types-item')).toHaveCount(4)
    await expect(bobPage.locator('.types-install')).toHaveCount(0)
    await expect(bobPage.locator('.types-item .btn-danger')).toHaveCount(0)
    await expect(bobPage.locator('.types-settings')).toContainText('只有工作区管理员能安装和卸载类型。')
    await bobCtx.close()
  })

  test('类型作品的页面：顶栏的类型名，“更多 → 类型说明”是渲染好的 SKILL.md，“能力”里有类型的能力；类型不可用时提示', async ({ page, context }) => {
    types.install1(poll())
    await types.install(context)
    const a = types.createTyped('checklist', '上线前检查')
    const gone = types.createTyped('poll', '午饭吃什么')
    types.dropType('poll')
    await boot(page, `/p/${a.page.id}`)

    await expect(page.locator('.type-badge')).toHaveText('清单')
    await expect(page.locator('.type-badge')).toHaveAttribute('title', '类型：清单（点开看说明）')
    await expect(page.frameLocator('iframe.art-frame').locator('li.item')).toHaveCount(4)

    // 更多 → 类型说明：SKILL.md 渲染成 HTML（标题、代码、列表）
    await page.locator('[data-tool="more"]').click()
    await page.locator('[data-action="type-info"]').click()
    const info = page.locator('.type-info')
    await expect(info.locator('.type-info-title b')).toHaveText('清单')
    await expect(info.locator('.type-info-title .muted')).toHaveText('checklist · 版本 1.0.0')
    await expect(info.locator('.type-info-desc')).toHaveText('团队一起勾的清单')
    const doc = info.getByTestId('type-doc')
    await expect(doc.locator('h1')).toHaveText('Checklist')
    await expect(doc.locator('h2').first()).toHaveText('Files')
    await expect(doc.locator('code', { hasText: 'content/checklist.json' }).first()).toBeVisible()
    await expect(doc.locator('pre code')).toHaveCount(1)
    await expect(doc.locator('li').first()).toBeVisible()
    await page.screenshot({ path: shots + 'types-info.png' })
    await page.keyboard.press('Escape')
    await expect(info).toBeHidden()

    // 点顶栏的类型名也能打开
    await page.locator('.type-badge').click()
    await expect(page.locator('.type-info')).toBeVisible()
    await page.keyboard.press('Escape')

    // 更多 → 能力：作品自己没声明，类型的能力（content、state、user）也列出来，content 不是“不认识的能力”
    await page.locator('[data-tool="more"]').click()
    await page.locator('[data-action="capabilities"]').click()
    await expect(page.locator('.art-cap')).toHaveCount(3)
    await expect(page.locator('.art-cap[data-cap="content"] .art-cap-title')).toHaveText('作品的文件')

    // 类型不可用：不加载 iframe，提示 + 下载
    await page.keyboard.press('Escape')
    await page.goto(`/p/${gone.page.id}`)
    await expect(page.locator('.type-unavailable h2')).toHaveText('类型不可用')
    await expect(page.locator('.type-unavailable')).toContainText('“poll”被卸载了')
    await expect(page.locator('.type-unavailable button')).toHaveText('下载 zip')
    await expect(page.locator('iframe.art-frame')).toHaveCount(0)
  })
})
