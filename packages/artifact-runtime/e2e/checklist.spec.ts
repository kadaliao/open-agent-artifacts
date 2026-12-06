// 内置类型 checklist（types/checklist/）的自测：真浏览器里用 e2e/memory-host.ts 的内存宿主跑类型的页面。
// Alice、Bob 能编辑，Carol 是只读成员，还有一个公开链接的访客。勾选走共享状态（checks/<id>），加、删、改条目走
// content.save（每次一个新版本），别人发了新版本页面重读；只读成员和访客只能看；页面不请求别的地方的东西（离线可用）。
import { expect, test, type FrameLocator, type Page } from '@playwright/test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { editor, serve, viewer, visitor, type HostOptions } from './memory-host.ts'

const DIR = fileURLToPath(new URL('../../../types/checklist/', import.meta.url))
const INDEX = 'content/checklist.json'
const TEMPLATE = readFileSync(join(DIR, 'template', INDEX), 'utf8')
const type = JSON.parse(readFileSync(join(DIR, 'type.json'), 'utf8'))

const opts: HostOptions = {
  viewers: [
    { id: 'A', person: editor('u1', 'Alice') },
    { id: 'B', person: editor('u2', 'Bob') },
    { id: 'C', person: viewer('u3', 'Carol') },
    { id: 'V', person: visitor, readonly: true },
  ],
  declared: type.capabilities,
  files: { [INDEX]: TEMPLATE },
  index: type.content.index,
  title: 'Launch',
}

let srv: Awaited<ReturnType<typeof serve>>
test.beforeAll(async () => {
  // 作品自己的文件（访客 fetch 的就是它）来自第 1 版，其余从类型目录取
  srv = await serve(opts, (_who, path) => {
    if (path.startsWith(type.content.root)) return opts.files[path] ?? null
    const file = normalize(join(DIR, path))
    return file.startsWith(DIR) && existsSync(file) && statSync(file).isFile() ? readFileSync(file) : null
  })
})
test.afterAll(() => srv.close())
test.use({ locale: 'en-US' })

const rows = (f: FrameLocator) => f.locator('li.item')
const row = (f: FrameLocator, id: string) => f.locator(`li.item[data-id="${id}"]`)
const box = (f: FrameLocator, id: string) => row(f, id).locator('input[type=checkbox]')
const file = (page: Page) => page.evaluate((p) => JSON.parse((window as any).server.versions.at(-1)[p]), INDEX)
const versionCount = (page: Page) => page.evaluate(() => (window as any).server.versions.length - 1)

async function open(page: Page) {
  const foreign: string[] = []
  page.on('request', (r) => {
    if (!r.url().startsWith(srv.base) && !r.url().startsWith('data:')) foreign.push(r.url())
  })
  await page.goto(srv.base + '/host.html')
  const f = { A: page.frameLocator('#A'), B: page.frameLocator('#B'), C: page.frameLocator('#C'), V: page.frameLocator('#V') }
  for (const x of Object.values(f)) {
    await expect(x.locator('main')).not.toHaveAttribute('aria-busy', 'true')
    await expect(x.locator('#title')).toHaveText('上线前检查')
    await expect(rows(x)).toHaveCount(4)
  }
  return { ...f, foreign }
}

test('checklist: editors tick and everyone sees who ticked; read-only members and visitors only look', async ({ page }) => {
  const { A, B, C, V, foreign } = await open(page)

  // 编辑者能勾、能改；只读成员和访客不能
  await expect(A.locator('#add')).toBeVisible()
  await expect(box(A, 'tests')).toBeEnabled()
  await expect(A.locator('#note')).toBeHidden()
  await expect(C.locator('#add')).toBeHidden()
  await expect(box(C, 'tests')).toBeDisabled()
  await expect(C.locator('#note')).toHaveText('You can view this checklist; editors can tick and change it.')
  await expect(C.locator('li.item .del')).toHaveCount(0)
  await expect(C.locator('#title')).not.toHaveClass(/is-editable/)
  await expect(box(V, 'tests')).toBeDisabled()
  await expect(V.locator('#note')).toHaveText('This is a public link; it is view-only.')
  for (const x of [A, B, C, V]) await expect(x.locator('#progress-text')).toHaveText('0 of 4 done')

  // Alice 勾一条：共享状态里是 checks/tests = { done: true }；所有人都看到，还看到是谁勾的
  await box(A, 'tests').check()
  await expect
    .poll(() => page.evaluate(() => (window as any).server.state.get('checks/tests')?.value))
    .toEqual({ done: true })
  for (const x of [B, C, V]) {
    await expect(box(x, 'tests')).toBeChecked()
    await expect(row(x, 'tests')).toHaveClass(/is-done/)
    await expect(x.locator('#progress-text')).toHaveText('1 of 4 done')
  }
  await expect(row(A, 'tests').locator('.meta')).toHaveText('✓ you · just now')
  await expect(row(B, 'tests').locator('.meta')).toHaveText('✓ Alice · just now')
  await expect(row(C, 'tests').locator('.meta')).toHaveText('✓ Alice · just now')

  // Bob 也勾一条，再取消 Alice 那条：取消就是删掉键
  await box(B, 'backup').check()
  await expect(box(A, 'backup')).toBeChecked()
  await box(B, 'tests').uncheck()
  await expect(box(A, 'tests')).not.toBeChecked()
  await expect(row(A, 'tests').locator('.meta')).toBeHidden()
  expect(await page.evaluate(() => [...(window as any).server.state.keys()])).toEqual(['checks/backup'])
  for (const x of [A, B, C, V]) await expect(x.locator('#progress-text')).toHaveText('1 of 4 done')

  // 只读成员点了也没用（勾选框是禁用的），共享状态不变；勾选不产生新版本
  await box(C, 'notes').click({ force: true })
  await expect(box(C, 'notes')).not.toBeChecked()
  expect(await page.evaluate(() => [...(window as any).server.state.keys()])).toEqual(['checks/backup'])
  expect(await versionCount(page)).toBe(1)

  // Carol 刷新页面：勾选从共享状态读回来
  await page.evaluate(() => {
    const f = document.getElementById('C') as HTMLIFrameElement
    f.src = f.src
  })
  await expect(C.locator('main')).not.toHaveAttribute('aria-busy', 'true')
  await expect(box(C, 'backup')).toBeChecked()
  await expect(row(C, 'backup').locator('.meta')).toHaveText('✓ Bob · just now')
  await expect(C.locator('#progress-text')).toHaveText('1 of 4 done')

  expect(foreign).toEqual([])
})

test('checklist: editors add, edit and delete items; each change is a new version the others re-read', async ({ page }) => {
  const { A, B, C, V, foreign } = await open(page)

  // Alice 加一条：存成第 2 版，Bob 和 Carol 收到 onVersion 重读，看到是谁改的
  await A.locator('#add-input').fill('Tell support')
  await A.locator('#add-input').press('Enter')
  await expect(A.locator('#add-input')).toHaveValue('')
  await expect(rows(A)).toHaveCount(5)
  await expect.poll(() => versionCount(page)).toBe(2)
  const added = (await file(page)).items[4]
  expect(added.text).toBe('Tell support')
  expect(added.id).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
  for (const x of [B, C]) {
    await expect(rows(x)).toHaveCount(5)
    await expect(row(x, added.id).locator('.text')).toHaveText('Tell support')
  }
  await expect(B.locator('#status')).toHaveText('Alice updated the checklist')
  // 访客没有 content，看的是打开时那一版
  await expect(rows(V)).toHaveCount(4)

  // Bob 改一条的文字（点一下变输入框，回车存）
  await row(B, 'notes').locator('.text').click()
  await B.locator('.text-input').fill('Write the release notes')
  await B.locator('.text-input').press('Enter')
  await expect(row(A, 'notes').locator('.text')).toHaveText('Write the release notes')
  await expect.poll(() => versionCount(page)).toBe(3)

  // Esc 放弃，不存
  await row(B, 'backup').locator('.text').click()
  await B.locator('.text-input').fill('nope')
  await B.locator('.text-input').press('Escape')
  await expect(row(B, 'backup').locator('.text')).toHaveText('备份数据库')

  // 改标题
  await A.locator('#title').click()
  await A.locator('.title-input').fill('Launch checks')
  await A.locator('.title-input').press('Enter')
  await expect(B.locator('#title')).toHaveText('Launch checks')
  await expect(C.locator('#title')).toHaveText('Launch checks')
  await expect.poll(() => versionCount(page)).toBe(4)

  // 勾了的条目被删掉：条目和勾选记录一起没了
  await box(A, 'announce').check()
  await expect(box(B, 'announce')).toBeChecked()
  await row(B, 'announce').hover()
  await row(B, 'announce').locator('.del').click()
  await expect(row(A, 'announce')).toHaveCount(0)
  await expect(row(C, 'announce')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => (window as any).server.state.has('checks/announce'))).toBe(false)
  for (const x of [A, B, C]) await expect(x.locator('#progress-text')).toHaveText('0 of 4 done')
  await expect.poll(() => versionCount(page)).toBe(5)

  const f = await file(page)
  expect(f).toEqual({
    title: 'Launch checks',
    items: [
      { id: 'notes', text: 'Write the release notes' },
      { id: 'tests', text: '所有测试都通过' },
      { id: 'backup', text: '备份数据库' },
      { id: added.id, text: 'Tell support' },
    ],
  })
  // 存出来的文件格式化过，结尾有换行
  expect(await page.evaluate((p) => (window as any).server.versions.at(-1)[p].endsWith('\n'), INDEX)).toBe(true)
  // 每一版都是看的人存的
  expect(await page.evaluate(() => (window as any).server.saves.map((s: any) => s.by))).toEqual(['Alice', 'Bob', 'Alice', 'Bob'])

  expect(foreign).toEqual([])
})

test('checklist: a change made on an old version is replayed on the latest one; an agent publish shows up everywhere', async ({ page }) => {
  const { A, B, C } = await open(page)

  // 服务器上已经有了第 2 版（agent 加了一条），但还没推给页面：Alice 这时加一条会冲突，页面读最新的再重放一遍
  await page.evaluate((p) => {
    const s = (window as any).server
    const cur = JSON.parse(s.versions.at(-1)[p])
    cur.items.push({ id: 'agent1', text: 'From the agent' })
    s.versions.push({ ...s.versions.at(-1), [p]: JSON.stringify(cur) })
    s.authors.push(null)
  }, INDEX)
  await A.locator('#add-input').fill('Mine')
  await A.locator('#add-input').press('Enter')
  await expect.poll(() => versionCount(page)).toBe(3)
  const f = await file(page)
  expect(f.items.map((i: any) => i.text)).toEqual(['写好更新说明', '所有测试都通过', '备份数据库', '通知团队上线时间', 'From the agent', 'Mine'])
  await expect(rows(A)).toHaveCount(6)
  await expect(rows(B)).toHaveCount(6)

  // agent 发一版（换掉整个清单，保留 tests 的 id）：所有人都重读；勾选按 id 跟着条目走
  await box(B, 'tests').check()
  await expect(box(A, 'tests')).toBeChecked()
  await page.evaluate((p) => {
    ;(window as any).publish(
      { [p]: JSON.stringify({ title: 'Agent list', items: [{ id: 'tests', text: 'Tests are green' }, { id: 'x', text: 'New' }] }) },
      { id: 'agent', name: 'Helper', kind: 'agent', avatar: null, role: null }
    )
  }, INDEX)
  for (const x of [A, B, C]) {
    await expect(x.locator('#title')).toHaveText('Agent list')
    await expect(rows(x)).toHaveCount(2)
    await expect(box(x, 'tests')).toBeChecked()
    await expect(x.locator('#progress-text')).toHaveText('1 of 2 done')
  }
  await expect(A.locator('#status')).toHaveText('Helper updated the checklist')

  // 内容文件坏了：只显示提示，不让改（免得把它覆盖掉）
  await page.evaluate((p) => (window as any).publish({ [p]: '{ not json' }, null), INDEX)
  await expect(A.locator('#note')).toHaveText('The checklist file is not valid JSON. Ask the agent to fix it.')
  await expect(A.locator('#add')).toBeHidden()
  await expect(rows(A)).toHaveCount(0)
})
