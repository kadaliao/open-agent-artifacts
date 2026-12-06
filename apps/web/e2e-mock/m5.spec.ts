// M5 网页部分（docs/m5-contract.md §1.6 访问控制、§2 用户组、§3 SSO 登录、§4 审计日志、§5 管理员设置）的端到端测试，不要 Rust 服务器：
// 接口照约定的形状由 access-mock.ts 在内存里模拟（叠在 doc-mock.ts / artifact-mock.ts 上面），事件流由 e2e-mock/server.mjs 推。
//   - 分享对话框“谁能访问”：继承、单独设置、一般访问、加人加组、改角色、移除、恢复继承；键盘（Esc 先收列表、焦点回到按钮）；只读；
//   - 侧栏：小锁、“共享给我”，SSE resync 以后重新拉列表；
//   - 没权限：同步连接 4404、room 4404、直接打开看不到的页面都显示“这一页不存在，或你已没有权限”，不再重连；
//   - 提到：看不到这一页的人标出来；
//   - 设置：用户组、审计日志、安全与集成（只有管理员有）；
//   - 登录页：SSO 按钮、只用 SSO、回调的错误码。
// 截图放在 OAD_SHOTS_DIR（默认 apps/web/e2e-results/m5/）。
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AccessMock, CAT } from './access-mock'
import { ArtifactMock, BOB, CLAUDE, ME, plainPage, roomPage } from './artifact-mock'
import { block, DocMock } from './doc-mock'

const shots = process.env.OAD_SHOTS_DIR || fileURLToPath(new URL('../e2e-results/m5/', import.meta.url))
mkdirSync(shots, { recursive: true })
/** 截图：先等弹出层的淡入动画走完 */
async function shot(page: Page, name: string, o: { fullPage?: boolean } = {}) {
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(shots, name + '.png'), ...o })
}

let base: ArtifactMock
let docs: DocMock
let acc: AccessMock

async function setup(ctx: BrowserContext, me = ME) {
  await docs.install(ctx, { me })
  await acc.install(ctx, { me })
}

/** 打开网页并等事件流连上（之后 emit 的事件页面收得到） */
async function boot(page: Page, path = '/') {
  const events = page.waitForResponse((r) => /\/api\/v1\/workspaces\/[^/]+\/events$/.test(r.url()))
  await page.goto(path)
  await events
}

/** 没模拟到的请求（页面作者列表 /authors 是原有的接口，原来的 mock 也不管） */
const unknown = () => base.unknown.filter((u) => !/^GET \/pages\/[^/]+\/authors$/.test(u))
const puts = (id: string) => acc.writes.filter((w) => w.method === 'PUT' && w.path === `/pages/${id}/access`).map((w) => w.body)
const lastPut = (id: string) => puts(id).at(-1)

const paragraph = (text: string) => (f: Parameters<typeof block>[0]) => block(f, 'paragraph', { id: 'blk' + text.length.toString().padStart(5, '0') }, [[text]])

test.describe('M5 访问控制和管理员设置', () => {
  test.beforeEach(async ({ baseURL }) => {
    base = new ArtifactMock(baseURL!)
    docs = new DocMock(base)
    acc = new AccessMock(base, docs)
  })
  test.afterEach(() => {
    expect(unknown()).toEqual([])
  })

  test('分享对话框：继承自上级 → 单独设置 → 仅指定的人、加人加组、改角色、移除；Esc 先收列表再关、焦点回到按钮；恢复继承', async ({ page, context }) => {
    const proj = docs.addDoc('项目')
    const d = docs.addDoc('设计稿', paragraph('首页改版的设计稿。'), { parent_id: proj.id })
    acc.setAccess(proj.id, 'workspace')
    acc.addGroup('设计组', [CAT.id], { about: '视觉' })
    await setup(context)
    await boot(page, `/p/${d.id}`)

    const btn = page.locator('[data-tool="share"]')
    await btn.click()
    const dlg = page.locator('.share-pop')
    await expect(dlg).toHaveAttribute('role', 'dialog')
    await expect(dlg.locator('.acc')).toContainText('谁能访问')
    // 继承：写明从哪儿继承，管理的人能“单独设置”；公开链接还在下面
    const inherit = dlg.getByTestId('access-inherited')
    await expect(inherit).toContainText('继承自“项目”')
    await expect(dlg.locator('.acc-general-select')).toHaveCount(0)
    await expect(dlg.locator('.share-public')).toContainText('公开这一页')
    await shot(page, 'share-inherited')

    await inherit.getByRole('button', { name: '单独设置' }).click()
    await expect.poll(() => lastPut(d.id)).toEqual({ inherit: false, general: 'workspace', grants: [] })
    await expect(inherit).toHaveCount(0)
    await expect(dlg.locator('.acc-general-select')).toBeFocused()

    // 一般访问 → 仅指定的人：侧栏出现小锁
    await dlg.locator('.acc-general-select').selectOption('none')
    await expect.poll(() => lastPut(d.id)?.general).toBe('none')
    await expect(dlg.locator('.acc-empty')).toHaveText('还没有单独授权的人或组')
    await expect(page.locator(`.tree-row[data-page-id="${d.id}"] .tree-lock`)).toHaveAttribute('aria-label', '仅指定的人能访问')

    // 加 Bob（先把角色换成“可查看”），全用键盘
    const add = dlg.getByRole('combobox', { name: '添加成员、Agent 或组…' })
    await dlg.getByLabel('授予的角色').selectOption('viewer')
    await add.fill('bo')
    await expect(dlg.locator('.acc-result')).toHaveCount(1)
    await expect(dlg.locator('.acc-result')).toContainText('bob@example.com')
    await add.press('Enter')
    await expect.poll(() => lastPut(d.id)?.grants).toEqual([{ type: 'user', id: BOB.id, role: 'viewer' }])
    const bob = dlg.locator(`.acc-row[data-grant="${BOB.id}"]`)
    await expect(bob).toContainText('Bob')
    await expect(bob.locator('.acc-role')).toHaveValue('viewer')
    await expect(add).toBeFocused()

    // 加组（↓ 选第一个）、加 agent
    await add.fill('设计')
    await add.press('ArrowDown')
    await add.press('ArrowUp')
    await add.press('Enter')
    await expect(dlg.locator('.acc-row[data-kind="group"]')).toContainText('组 · 1 人')
    await add.fill('Claude')
    await add.press('Enter')
    await expect(dlg.locator(`.acc-row[data-grant="${CLAUDE.id}"]`)).toHaveAttribute('data-kind', 'agent')
    await expect.poll(() => lastPut(d.id)?.grants.map((g: { type: string; id: string }) => g.type + ':' + g.id)).toEqual(['user:u2', 'group:grp001', 'user:a1'])

    // 改 Bob 的角色、移除组
    await dlg.getByLabel('Bob 的角色').selectOption('full')
    await expect.poll(() => lastPut(d.id)?.grants.find((g: { id: string }) => g.id === BOB.id)?.role).toBe('full')
    await dlg.getByLabel('设计组 的角色').selectOption('__remove')
    await expect(dlg.locator('.acc-row[data-kind="group"]')).toHaveCount(0)
    await expect.poll(() => lastPut(d.id)?.grants.length).toBe(2)
    await shot(page, 'share-custom')

    // Esc：先收起列表，再清空输入，再关对话框；焦点回到“分享”按钮
    await add.fill('zzz')
    await expect(dlg.locator('.acc-results')).toContainText('没有匹配的成员、Agent 或组')
    await add.press('Escape')
    await expect(dlg.locator('.acc-results')).toHaveCount(0)
    await expect(dlg).toBeVisible()
    await add.press('Escape')
    await expect(add).toHaveValue('')
    await expect(dlg).toBeVisible()
    await add.press('Escape')
    await expect(dlg).toHaveCount(0)
    await expect(btn).toBeFocused()

    // 再打开：设置还在；恢复继承
    await btn.click()
    await expect(dlg.locator(`.acc-row[data-grant="${BOB.id}"] .acc-role`)).toHaveValue('full')
    page.once('dialog', (x) => x.accept())
    await dlg.getByRole('button', { name: '恢复继承' }).click()
    await expect.poll(() => lastPut(d.id)).toEqual({ inherit: true })
    await expect(dlg.getByTestId('access-inherited')).toContainText('继承自“项目”')
    await expect(dlg.getByRole('button', { name: '单独设置' })).toBeFocused()
    await expect(page.locator(`.tree-row[data-page-id="${d.id}"] .tree-lock`)).toHaveCount(0)
    // 审计里记了
    expect(acc.audit.filter((e) => e.action === 'access.changed').length).toBeGreaterThanOrEqual(6)
  })

  test('分享对话框：不能把自己锁在外面（服务器 400 would_lock_out），界面退回原样', async ({ page, context }) => {
    const d = docs.addDoc('团队周报', paragraph('本周进展。'))
    // Bob 是编辑者：工作区默认下是 full，能管
    await setup(context, BOB)
    await boot(page, `/p/${d.id}`)
    await page.locator('[data-tool="share"]').click()
    const dlg = page.locator('.share-pop')
    await dlg.getByRole('button', { name: '单独设置' }).click()
    // 从继承改成自己设置：服务器把 Bob 自己加成 full
    await expect(dlg.locator(`.acc-row[data-grant="${BOB.id}"]`)).toContainText('你')
    await dlg.locator('.acc-general-select').selectOption('none')
    await expect.poll(() => lastPut(d.id)?.general).toBe('none')
    // 把自己降成可查看：被拒，退回 full，给一句人话
    await dlg.getByLabel('Bob 的角色').selectOption('viewer')
    await expect(dlg.getByRole('alert')).toHaveText('这样改完你自己就管理不了这一页了，所以没有改。')
    await expect(dlg.getByLabel('Bob 的角色')).toHaveValue('full')
  })

  test('侧栏：小锁、“共享给我”；SSE resync 以后重新拉列表；看得到但管不了时对话框只读', async ({ page, context }) => {
    const secret = docs.addDoc('机密项目')
    const memo = docs.addDoc('对外说明', paragraph('给合作方看的。'), { parent_id: secret.id })
    const pub = docs.addDoc('公共文档')
    const ro = docs.addDoc('制度（只读）')
    acc.setAccess(secret.id, 'none')
    acc.setAccess(memo.id, 'none', [{ type: 'user', id: BOB.id, role: 'viewer' }])
    acc.setAccess(ro.id, 'view')
    await setup(context, BOB)
    await boot(page, '/')

    const shared = page.locator('.tree-section[data-section="shared"]')
    await expect(shared).toContainText('共享给我')
    await expect(shared.locator(`.tree-row[data-page-id="${memo.id}"]`)).toBeVisible()
    await expect(shared.locator(`.tree-row[data-page-id="${memo.id}"] .tree-lock`)).toHaveAttribute('aria-label', '仅指定的人能访问')
    await expect(page.locator(`.tree-row[data-page-id="${secret.id}"]`)).toHaveCount(0)
    await expect(page.locator(`.tree-row[data-page-id="${pub.id}"] .tree-lock`)).toHaveCount(0)
    await expect(page.locator(`.tree-row[data-page-id="${ro.id}"] .tree-lock`)).toHaveAttribute('aria-label', '工作区成员只能看')
    await shot(page, 'sidebar-shared')

    // 只读：对话框里没有下拉和搜索框，写明谁能改
    await shared.locator(`.tree-row[data-page-id="${memo.id}"]`).click()
    await expect(page.locator('.oad-prose')).toContainText('给合作方看的。')
    await page.locator('[data-tool="share"]').click()
    const dlg = page.locator('.share-pop')
    await expect(dlg.locator('.acc-note')).toHaveText('只有对这一页有完全控制的人能改谁能访问。')
    await expect(dlg.locator('select')).toHaveCount(0)
    await expect(dlg.getByRole('combobox')).toHaveCount(0)
    await expect(dlg.locator(`.acc-row[data-grant="${BOB.id}"] .acc-role-text`)).toHaveText('可查看')
    await expect(dlg.getByRole('button', { name: '公开这一页' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    // 管理员把上级也给了 Bob：resync 以后“共享给我”没了，上级出现在树里
    acc.setAccess(secret.id, 'none', [{ type: 'user', id: BOB.id, role: 'viewer' }])
    await base.emit('resync', {})
    await expect(shared).toHaveCount(0)
    await expect(page.locator(`.tree-row[data-page-id="${secret.id}"]`)).toBeVisible()
  })

  test('没权限：打开着的文档被收回（同步 4404）→ 显示没有权限、不再重连、侧栏里去掉；直接打开看不到的页面也一样', async ({ page, context }) => {
    const d = docs.addDoc('周计划', paragraph('周一开会。'))
    const other = docs.addDoc('别的页面')
    await setup(context, BOB)
    await boot(page, `/p/${d.id}`)
    await expect(page.locator('.oad-prose')).toContainText('周一开会。')
    const opens = docs.opens.get(d.id)!

    await acc.revoke(d.id, BOB.id)
    const gone = page.locator('.no-access')
    await expect(gone).toContainText('这一页不存在，或你已没有权限')
    await expect(page.locator('.oad-prose')).toHaveCount(0)
    await expect(page.locator(`.tree-row[data-page-id="${d.id}"]`)).toHaveCount(0)
    await expect(page.locator(`.tree-row[data-page-id="${other.id}"]`)).toBeVisible()
    await expect(gone.getByRole('button', { name: '回到首页' })).toBeFocused()
    await shot(page, 'no-access')
    // 4404 之后不重连
    await page.waitForTimeout(2500)
    expect(docs.opens.get(d.id)).toBe(opens)

    await gone.getByRole('button', { name: '回到首页' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(gone).toHaveCount(0)

    // 直接打开：同样的话（不说是不存在还是没权限）
    await page.goto(`/p/${d.id}`)
    await expect(page.locator('.no-access')).toContainText('这一页不存在，或你已没有权限')
    await page.goto('/p/doc-nope')
    await expect(page.locator('.no-access')).toContainText('这一页不存在，或你已没有权限')
  })

  test('没权限：打开着的作品被收回（room 4404）→ 显示没有权限、不再重连', async ({ page, context }) => {
    const a = base.addArtifact('一起看', [roomPage('r1')], { capabilities: { user: {}, room: {} } })
    await setup(context, BOB)
    await boot(page, `/p/${a.page.id}`)
    await expect(page.frameLocator('iframe.art-frame').locator('#status')).toHaveText('in room as Bob')
    await acc.revoke(a.page.id, BOB.id)
    await expect(page.locator('.no-access')).toContainText('这一页不存在，或你已没有权限')
    await expect(page.locator('iframe.art-frame')).toHaveCount(0)
    const n = acc.roomOpens.get(a.page.id) ?? 0
    await page.waitForTimeout(2500)
    expect(acc.roomOpens.get(a.page.id) ?? 0).toBe(n)
  })

  test('提到：看不到这一页的人标“看不到这一页”，选了以后提示不会收到通知', async ({ page, context }) => {
    const a = base.addArtifact('评审稿', [plainPage('r')], { capabilities: { comments: {} } })
    acc.setAccess(a.page.id, 'none', [{ type: 'user', id: BOB.id, role: 'editor' }])
    await setup(context)
    await boot(page, `/p/${a.page.id}`)
    await page.locator('[data-tool="comments"]').click()
    const panel = page.locator('.oad-comments')
    const box = panel.locator('.oad-thread-new textarea')
    await box.click()
    await box.pressSequentially('请看 @Ca')
    const cat = panel.locator('.oad-mention-item', { hasText: 'Cat' })
    await expect(cat.locator('.oad-mention-noaccess')).toHaveText('看不到这一页')
    await shot(page, 'mention-noaccess')
    await box.press('Enter')
    await expect(panel.locator('.oad-mention-warn')).toHaveText('Cat 看不到这一页，不会收到通知')
    await shot(page, 'mention-warn')
    // 选完以后输入框下一帧才把光标放回去（人打字没这么快）
    await page.waitForTimeout(100)
    // Bob 在单子上：不标
    await box.pressSequentially('和 @Bo')
    await expect(panel.locator('.oad-mention-item', { hasText: 'Bob' })).toBeVisible()
    await expect(panel.locator('.oad-mention-item', { hasText: 'Bob' }).locator('.oad-mention-noaccess')).toHaveCount(0)
    await box.press('Enter')
    await expect(panel.locator('.oad-mention-warn')).toHaveText('Cat 看不到这一页，不会收到通知')
  })

  test('设置 · 用户组：新建、加减成员（人和 Agent）、说明、SSO 组名、重名、删除', async ({ page, context }) => {
    await setup(context)
    await boot(page, '/settings')
    const tabs = page.locator('.set-tabs')
    await expect(tabs.getByRole('tab')).toHaveText(['个人', '工作区', 'Agent', '类型', '用户组', '审计日志', '安全与集成'])
    await tabs.getByRole('tab', { name: '用户组' }).click()
    await expect(page).toHaveURL(/\/settings\/groups$/)
    await expect(page.locator('.grp-empty')).toHaveText('还没有用户组')

    await page.getByLabel('名字').fill('设计组')
    await page.getByRole('button', { name: '新建组' }).click()
    await expect(page).toHaveURL(/\/settings\/groups\/grp001$/)
    await expect(page.locator('.grp-title h2')).toHaveText('设计组')

    const add = page.getByRole('combobox', { name: '添加成员或 Agent…' })
    await add.fill('cat')
    await add.press('Enter')
    await expect(page.locator(`.set-member[data-member="${CAT.id}"]`)).toContainText('cat@example.com')
    await add.fill('Clau')
    await add.press('Enter')
    await expect(page.locator(`.set-member[data-member="${CLAUDE.id}"]`)).toContainText('Agent')
    expect(acc.writes.filter((w) => w.method === 'PUT').map((w) => w.path)).toEqual([`/groups/grp001/members/${CAT.id}`, `/groups/grp001/members/${CLAUDE.id}`])

    await page.getByLabel('说明').fill('负责视觉和交互')
    await page.getByLabel('说明').press('Enter')
    await expect.poll(() => acc.writes.find((w) => w.method === 'PATCH')?.body).toEqual({ about: '负责视觉和交互' })
    await page.getByLabel('SSO 组名').fill('design')
    await page.getByLabel('SSO 组名').press('Enter')
    await expect(page.locator('.grp-title .grp-sso')).toHaveText('SSO')
    await expect(page.locator('.grp-note')).toContainText('由 SSO 同步')
    await shot(page, 'groups-detail', { fullPage: true })

    await page.getByRole('button', { name: '移出组 Cat' }).click()
    await expect(page.locator(`.set-member[data-member="${CAT.id}"]`)).toHaveCount(0)
    expect(acc.groups[0].members).toEqual([CLAUDE.id])

    await page.locator('.set-back').click()
    const row = page.locator('.grp-row[data-group="设计组"]')
    await expect(row).toContainText('负责视觉和交互')
    await expect(row).toContainText('1 个成员')
    await expect(row.locator('.grp-sso')).toBeVisible()
    await shot(page, 'groups-list')

    // 重名
    await page.getByLabel('名字').fill('设计组')
    await page.getByRole('button', { name: '新建组' }).click()
    await expect(page.getByRole('alert')).toHaveText('已经有叫这个名字的组了')

    // 删除
    await row.click()
    page.once('dialog', (x) => x.accept())
    await page.getByRole('button', { name: '删除', exact: true }).click()
    await expect(page).toHaveURL(/\/settings\/groups$/)
    await expect(page.locator('.grp-empty')).toBeVisible()
    expect(acc.audit.map((e) => e.action)).toEqual(['group.created', 'group.member_added', 'group.member_added', 'group.updated', 'group.updated', 'group.member_removed', 'group.deleted'])
  })

  test('设置：不是管理员看不到用户组、审计日志、安全与集成；直接打开地址回到个人', async ({ page, context }) => {
    await setup(context, BOB)
    await boot(page, '/settings/audit')
    await expect(page.locator('.set-tabs').getByRole('tab')).toHaveText(['个人', '工作区', 'Agent', '类型'])
    await expect(page.locator('.set-tabs').getByRole('tab', { name: '个人' })).toHaveAttribute('aria-selected', 'true')
    await page.goto('/settings/security')
    await expect(page.locator('.set-tabs').getByRole('tab', { name: '个人' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.sec-csp')).toHaveCount(0)
    expect(acc.reads).toEqual([])
    expect(acc.writes).toEqual([])
  })

  test('设置 · 审计日志：动作翻成人话、按动作 / 人 / 对象筛、往下加载更早的、导出 CSV、详情', async ({ page, context }) => {
    const d = docs.addDoc('周报')
    const t0 = Date.now() - 3 * 86400_000
    for (let i = 0; i < 52; i++) acc.log('auth.login', { at: t0 + i * 60_000, actor: i % 2 ? BOB : ME, detail: { method: i % 3 ? 'password' : 'oidc' } })
    acc.log('auth.login_failed', { at: t0 + 60 * 60_000, actor: null, detail: { email_hash: 'a1b2c3d4e5' }, ip: '203.0.113.9' })
    acc.log('member.role_changed', { at: t0 + 61 * 60_000, target_type: 'user', target_id: BOB.id, target_name: 'Bob', detail: { from: 'viewer', to: 'editor' } })
    acc.log('access.changed', {
      at: t0 + 62 * 60_000,
      target_type: 'page',
      target_id: d.id,
      target_name: '周报',
      detail: { before: { inherit: true }, after: { general: 'none', grants: [{ type: 'user', id: BOB.id, role: 'editor' }] } },
    })
    acc.log('settings.changed', { at: t0 + 63 * 60_000, actor: BOB, target_type: 'workspace', target_id: 'w1', target_name: '测试工作区', detail: { fields: ['content_csp_sources', 'sample'] } })
    acc.log('share.created', { at: t0 + 64 * 60_000, actor: CLAUDE, target_type: 'page', target_id: d.id, target_name: '周报' })
    await setup(context)
    await boot(page, '/settings/audit')

    const rows = page.locator('tr.audit-row')
    await expect(rows).toHaveCount(50)
    const first = rows.first()
    await expect(first).toHaveAttribute('data-action', 'share.created')
    await expect(first.locator('.audit-action')).toHaveText('公开了链接')
    await expect(first.locator('.audit-actor')).toContainText('Claude')
    const access = page.locator('tr.audit-row[data-action="access.changed"]')
    await expect(access.locator('.audit-action')).toHaveText('改了谁能访问')
    await expect(access.locator('.audit-summary')).toHaveText('继承上级 → 仅指定的人（1 项授权）')
    await expect(page.locator('tr.audit-row[data-action="settings.changed"] .audit-summary')).toHaveText('改了：内容 CSP 白名单、模型')
    await expect(page.locator('tr.audit-row[data-action="member.role_changed"] .audit-summary')).toHaveText('只读 → 可编辑')
    const failed = page.locator('tr.audit-row[data-action="auth.login_failed"]')
    await expect(failed.locator('.audit-c-actor')).toHaveText('系统')
    await expect(failed.locator('.audit-summary')).toHaveText('邮箱指纹 a1b2c3d4')
    await expect(failed.locator('.audit-c-ip')).toHaveText('203.0.113.9')
    await shot(page, 'audit')

    // 详情
    await failed.getByRole('button', { name: '详情' }).click()
    await expect(page.locator('.audit-detail')).toContainText('"email_hash": "a1b2c3d4e5"')
    await expect(page.locator('.audit-detail')).toContainText('user_agent')
    await failed.getByRole('button', { name: '详情' }).click()
    await expect(page.locator('.audit-detail')).toHaveCount(0)

    // 往下翻：加载更早的
    await page.locator('.audit-foot').scrollIntoViewIfNeeded()
    await expect(rows).toHaveCount(57)
    await expect(page.locator('.audit-foot')).toHaveText('没有更早的记录了')
    expect(acc.reads.some((r) => /before=\d+/.test(r))).toBe(true)

    // 按动作
    await page.getByLabel('按动作筛选').selectOption('auth.login_failed')
    await expect(rows).toHaveCount(1)
    expect(acc.reads.at(-1)).toContain('action=auth.login_failed')
    await page.getByLabel('按动作筛选').selectOption('')
    // 按人
    await page.getByLabel('按人筛选').selectOption(BOB.id)
    await expect(rows).toHaveCount(27)
    expect(acc.reads.at(-1)).toContain('actor=u2')
    await page.getByLabel('按人筛选').selectOption('')
    // 点对象：只看它
    await access.locator('.audit-target').click()
    await expect(page.getByTestId('audit-target-chip')).toHaveText(/对象：周报/)
    await expect(rows).toHaveCount(2)
    expect(acc.reads.at(-1)).toContain('target=' + d.id)

    // 导出：带着同样的筛选
    const dl = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 CSV' }).click()
    const file = await dl
    expect(file.suggestedFilename()).toMatch(/\.csv$/)
    const csv = readFileSync((await file.path())!, 'utf8')
    expect(csv.split('\n')[0]).toBe('at,actor,action,target,ip')
    expect(csv.split('\n')).toHaveLength(3)
    expect(acc.reads.at(-1)).toBe(`/workspaces/w1/audit.csv?target=${d.id}`)

    await page.getByRole('button', { name: '去掉这个筛选' }).click()
    await expect(page.getByTestId('audit-target-chip')).toHaveCount(0)
    await expect(rows).toHaveCount(50)

    // 没有符合条件的
    await page.getByLabel('按动作筛选').selectOption('type.installed')
    await expect(page.locator('.audit-empty')).toHaveText('没有符合条件的记录')
  })

  test('设置 · 安全与集成：CSP 白名单（默认 / 自定义、本机先查格式）、模型（key 只能写）、谁能装类型', async ({ page, context }) => {
    await setup(context)
    await boot(page, '/settings/security')

    const csp = page.locator('.sec-csp')
    await expect(csp.getByRole('radio', { name: '用服务器的默认' })).toHaveAttribute('aria-checked', 'true')
    await expect(csp.locator('.sec-sources.is-readonly .sec-source')).toHaveText(['https://cdn.jsdelivr.net', 'https://unpkg.com'])
    await expect(csp.getByRole('button', { name: '保存' })).toBeDisabled()

    await csp.getByRole('radio', { name: '自定义' }).click()
    await expect(csp.locator('.sec-sources .sec-source code')).toHaveText(['https://cdn.jsdelivr.net', 'https://unpkg.com'])
    const input = csp.getByLabel('添加')
    const rule = csp.locator('.sec-rule')
    for (const [bad, msg] of [
      ['http://evil.example.com', '只能用 https://（本机的 http://localhost、http://127.0.0.1 除外）'],
      ["'unsafe-inline'", "不能用 *、data:、'unsafe-…' 这类通配或关键字"],
      ['*', "不能用 *、data:、'unsafe-…' 这类通配或关键字"],
      ['https://cdn.example.com/lib.js', '格式是 https://域名[:端口] 或 https://*.域名，不带路径'],
      ['https://unpkg.com', '已经在列表里了'],
    ]) {
      await input.fill(bad)
      await input.press('Enter')
      await expect(rule).toHaveText(msg)
      await expect(input).toHaveAttribute('aria-invalid', 'true')
    }
    await input.fill('https://*.example.com')
    await expect(input).toHaveAttribute('aria-invalid', 'false')
    await csp.getByRole('button', { name: '添加' }).click()
    await input.fill('http://localhost:5173')
    await input.press('Enter')
    await csp.getByRole('button', { name: '去掉 https://unpkg.com' }).click()
    await expect(csp.locator('.sec-sources .sec-source code')).toHaveText(['https://cdn.jsdelivr.net', 'https://*.example.com', 'http://localhost:5173'])
    await expect(csp.locator('.sec-dirty')).toHaveText('有改动没保存')
    await shot(page, 'security-csp')
    await csp.getByRole('button', { name: '保存' }).click()
    await expect(csp.getByRole('status')).toHaveText('已保存')
    expect(acc.writes.at(-1)?.body).toEqual({ content_csp_sources: ['https://cdn.jsdelivr.net', 'https://*.example.com', 'http://localhost:5173'] })
    // 回到默认
    await csp.getByRole('radio', { name: '用服务器的默认' }).click()
    await csp.getByRole('button', { name: '保存' }).click()
    await expect.poll(() => acc.writes.at(-1)?.body).toEqual({ content_csp_sources: null })

    // 模型：key 只能写
    const model = page.locator('.sec-model')
    await expect(model.getByTestId('api-key-state')).toHaveText('未设置')
    await model.getByLabel('允许作品用模型').check()
    await model.getByLabel('接口地址').fill('https://llm.example.com/v1')
    await model.getByLabel('模型名').fill('small-model')
    await model.getByLabel('API key').fill('test-key-not-real-123')
    await model.getByRole('button', { name: '保存' }).click()
    await expect(model.getByTestId('api-key-state')).toHaveText('已设置')
    expect(acc.writes.at(-1)?.body).toEqual({ sample: { enabled: true, base_url: 'https://llm.example.com/v1', model: 'small-model', api_key: 'test-key-not-real-123' } })
    await expect(model.getByLabel('API key')).toHaveValue('')
    // 刷新：读回来的设置里没有 key，页面上也没有
    await page.reload()
    await expect(page.locator('.sec-model').getByTestId('api-key-state')).toHaveText('已设置')
    expect(await page.content()).not.toContain('test-key-not-real-123')
    await expect(page.locator('.sec-model').getByLabel('模型名')).toHaveValue('small-model')
    await shot(page, 'security', { fullPage: true })
    page.once('dialog', (x) => x.accept())
    await page.locator('.sec-model').getByRole('button', { name: '清除' }).click()
    await expect(page.locator('.sec-model').getByTestId('api-key-state')).toHaveText('未设置')
    expect(acc.writes.at(-1)?.body).toEqual({ sample: { api_key: '' } })

    // 谁能装类型
    const types = page.locator('.sec-types')
    await expect(types.getByRole('radio', { name: '只有管理员' })).toHaveAttribute('aria-checked', 'true')
    await types.getByRole('radio', { name: '编辑者和管理员' }).click()
    await expect(types.getByRole('radio', { name: '编辑者和管理员' })).toHaveAttribute('aria-checked', 'true')
    expect(acc.writes.at(-1)?.body).toEqual({ types_install: 'editors' })
    expect(acc.audit.filter((e) => e.action === 'settings.changed')).toHaveLength(5)
  })
})

test.describe('M5 登录页', () => {
  test.beforeEach(async ({ baseURL }) => {
    base = new ArtifactMock(baseURL!)
    docs = new DocMock(base)
    acc = new AccessMock(base, docs)
    acc.loggedOut = true
  })
  test.afterEach(() => {
    expect(unknown()).toEqual([])
  })

  test('SSO 按钮和密码登录并存；回调的错误码显示成人话，不留在地址栏', async ({ page, context }) => {
    acc.oidc = { label: '用公司账号登录', only: false }
    await setup(context)
    await page.goto('/login?error=domain_not_allowed')
    const sso = page.getByTestId('sso-login')
    await expect(sso).toHaveText('用公司账号登录')
    await expect(sso).toHaveAttribute('href', '/api/v1/auth/oidc/start?next=%2F')
    await expect(page.getByTestId('sso-error')).toHaveText('这个邮箱的域名不能登录这里。请换公司邮箱，或者联系管理员。')
    await expect(page).not.toHaveURL(/error=/)
    await expect(page.getByLabel('邮箱')).toBeVisible()
    await shot(page, 'login-sso')

    await page.goto('/login?error=something_new')
    await expect(page.getByTestId('sso-error')).toHaveText('SSO 登录没有成功，请再试一次。')

    // 密码登录照旧
    await page.getByLabel('邮箱').fill('u1@example.com')
    await page.getByLabel('密码').fill('secret-pass')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page.locator('.sidebar')).toBeVisible()
    await expect(page).toHaveURL(/\/$/)
  })

  test('只用 SSO：登录页只有 SSO，“用密码登录”进 /login?password=1', async ({ page, context }) => {
    acc.oidc = { label: 'Okta', only: true }
    await setup(context)
    await page.goto('/p/some-page')
    const sso = page.getByTestId('sso-login')
    await expect(sso).toHaveText('Okta')
    await expect(sso).toHaveClass(/btn-primary/)
    await expect(sso).toHaveAttribute('href', '/api/v1/auth/oidc/start?next=%2Fp%2Fsome-page')
    await expect(page.getByLabel('邮箱')).toHaveCount(0)
    await shot(page, 'login-sso-only')
    await page.getByRole('link', { name: '用密码登录' }).click()
    await expect(page).toHaveURL(/\/login\?password=1$/)
    await expect(page.getByLabel('邮箱')).toBeVisible()
    await expect(sso).toBeVisible()
  })

  test('没配 SSO：登录页和原来一样', async ({ page, context }) => {
    await setup(context)
    await page.goto('/login')
    await expect(page.getByLabel('邮箱')).toBeVisible()
    await expect(page.getByTestId('sso-login')).toHaveCount(0)
    await expect(page.locator('.login-or')).toHaveCount(0)
  })
})

// 深色、英文、窄屏下的样子（截图给人看；顺便确认文字换成了英文）
test.describe('M5 截图：深色、英文、窄屏', () => {
  test.beforeEach(async ({ baseURL }) => {
    base = new ArtifactMock(baseURL!)
    docs = new DocMock(base)
    acc = new AccessMock(base, docs)
  })

  async function seed() {
    const proj = docs.addDoc('Roadmap', paragraph('Q3 plans.'))
    acc.addGroup('Design', [CAT.id, BOB.id], { external: 'design' })
    acc.setAccess(proj.id, 'none', [
      { type: 'user', id: BOB.id, role: 'editor' },
      { type: 'group', id: 'grp001', role: 'viewer' },
      { type: 'user', id: 'a2', role: 'editor' },
    ])
    const t0 = Date.now() - 86400_000
    acc.log('auth.login', { at: t0, detail: { method: 'oidc' } })
    acc.log('access.changed', { at: t0 + 60_000, target_type: 'page', target_id: proj.id, target_name: 'Roadmap', detail: { before: { inherit: true }, after: { general: 'none', grants: [1, 2, 3] } } })
    acc.log('group.member_added', { at: t0 + 120_000, actor: BOB, target_type: 'group', target_id: 'grp001', target_name: 'Design', ip: '2001:db8::1' })
    acc.log('settings.changed', { at: t0 + 180_000, target_type: 'workspace', target_id: 'w1', target_name: 'Workspace', detail: { fields: ['types_install'] } })
    return proj
  }

  test('深色', async ({ page, context }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    const proj = await seed()
    await setup(context)
    await boot(page, `/p/${proj.id}`)
    await page.locator('[data-tool="share"]').click()
    await expect(page.locator('.acc-row[data-kind="agent"] .acc-sub')).toHaveText('只读 Agent，最多能查看')
    await shot(page, 'dark-share')
    await page.keyboard.press('Escape')
    await page.goto('/settings/audit')
    await expect(page.locator('tr.audit-row')).toHaveCount(4)
    await shot(page, 'dark-audit')
    await page.goto('/settings/security')
    await expect(page.locator('.sec-csp')).toBeVisible()
    await shot(page, 'dark-security', { fullPage: true })
    await page.goto('/settings/groups/grp001')
    await expect(page.locator('.grp-title h2')).toHaveText('Design')
    await shot(page, 'dark-group')
    await acc.revoke(proj.id, ME.id)
    await page.goto(`/p/${proj.id}`)
    await expect(page.locator('.no-access')).toBeVisible()
    await shot(page, 'dark-no-access')
  })

  test('英文', async ({ page, context }) => {
    acc.locale = 'en'
    const proj = await seed()
    await setup(context)
    await boot(page, `/p/${proj.id}`)
    await page.locator('[data-tool="share"]').click()
    const dlg = page.locator('.share-pop')
    await expect(dlg.locator('.acc-head')).toHaveText('Who has access')
    await expect(dlg.locator('.acc-general-select')).toHaveValue('none')
    await expect(dlg.locator('.acc-general .acc-sub')).toContainText('Only the people and groups listed below')
    await shot(page, 'en-share')
    await page.keyboard.press('Escape')
    await page.goto('/settings/audit')
    await expect(page.locator('tr.audit-row[data-action="access.changed"] .audit-action')).toHaveText('Changed who has access')
    await shot(page, 'en-audit')
    await page.goto('/settings/groups')
    await expect(page.locator('.grp-row')).toContainText('2 members')
    await shot(page, 'en-groups')
    await page.goto('/settings/security')
    await expect(page.locator('.sec-csp h2')).toHaveText('External sources artifacts can load')
    await shot(page, 'en-security', { fullPage: true })
  })

  test.describe('窄屏', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    test('分享、审计、没权限、登录', async ({ page, context }) => {
      const proj = await seed()
      await setup(context)
      await boot(page, `/p/${proj.id}`)
      const btn = page.locator('[data-tool="share"]')
      if (await btn.isVisible()) await btn.click()
      else {
        await page.locator('[data-tool="more"]').click()
        await page.getByRole('menuitem', { name: '分享' }).click()
      }
      const dlg = page.locator('.share-pop')
      await expect(dlg.locator('.acc')).toBeVisible()
      const box = await dlg.boundingBox()
      expect(box!.width).toBeLessThanOrEqual(390)
      await shot(page, 'narrow-share')
      await page.keyboard.press('Escape')
      await page.goto('/settings/audit')
      await expect(page.locator('tr.audit-row')).toHaveCount(4)
      // 一条一张卡片：不横着滚
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      await shot(page, 'narrow-audit')
      await page.goto('/settings/security')
      await expect(page.locator('.sec-csp')).toBeVisible()
      await shot(page, 'narrow-security', { fullPage: true })
      await page.goto('/p/doc-nope')
      await expect(page.locator('.no-access')).toBeVisible()
      await shot(page, 'narrow-no-access')
      acc.loggedOut = true
      acc.oidc = { label: 'Company SSO', only: false }
      await page.goto('/login')
      await expect(page.getByTestId('sso-login')).toBeVisible()
      await shot(page, 'narrow-login')
    })
  })
})
