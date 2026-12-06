// M3 验收（docs/m3-contract.md §11），真服务器 + 真浏览器：
// 1. 第三方类型：测试里现场打一个投票类型的 zip，管理员在网页上安装；agent list_types / describe_type / create_from_type；
//    人在网页上投票、用 content.save 改问题出新版本，agent 读到；路径越界、不合 schema 被拒；在用的卸不掉。
// 2. 内置类型 checklist：从新建菜单建出来能用，不碰任何外部地址。
import { expect, request as pwRequest, test, type APIRequestContext, type BrowserContext } from '@playwright/test'
import { ADMIN } from '../playwright.artifacts.config'
import { contextFor, frame, idOf, invite, login, makeAgent, openArtifact, zipStore, type Mcp } from './helpers'

const SKILL_MARK = '投票类型的写作说明'

const pollPage = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>poll</title></head><body>
<h1 id="q">…</h1><div id="opts"></div><p id="counts"></p>
<input id="newq"><button id="saveq">改问题</button>
<p id="status">loading</p>
<script>
(async () => {
  const $ = (id) => document.getElementById(id)
  try {
    const info = await oaa.ready
    const content = await oaa.use('content')
    const state = await oaa.use('state')
    const me = await (await oaa.use('user')).me()
    let poll = JSON.parse(await content.read())
    const votes = new Map()
    const vote = async (o) => {
      try { await state.set('votes/' + me.id, o); $('status').textContent = 'voted ' + o }
      catch (e) { $('status').textContent = 'error ' + (e.code || e) }
    }
    const render = () => {
      $('q').textContent = poll.question
      $('opts').replaceChildren(...poll.options.map((o) => {
        const b = document.createElement('button')
        b.className = 'opt'; b.dataset.opt = o; b.textContent = o; b.onclick = () => vote(o)
        return b
      }))
      const c = {}
      for (const v of votes.values()) c[v] = (c[v] || 0) + 1
      $('counts').textContent = poll.options.map((o) => o + ':' + (c[o] || 0)).join(' ')
    }
    for (const e of await state.list('votes/')) votes.set(e.key, e.value)
    state.subscribe('votes/', (c) => { if (c.entry) votes.set(c.key, c.entry.value); else votes.delete(c.key); render() })
    content.onVersion(async () => { poll = JSON.parse(await content.read()); render() })
    $('saveq').onclick = async () => {
      try {
        const r = await content.save([{ path: 'content/poll.json', content: JSON.stringify({ ...poll, question: $('newq').value }) }], { label: '改问题' })
        $('status').textContent = 'saved v' + r.version
      } catch (e) { $('status').textContent = 'save error ' + (e.code || e) }
    }
    render()
    $('status').textContent = 'ready v' + info.artifact.version + (content.editable ? ' editable' : '')
  } catch (e) { $('status').textContent = 'error ' + (e.code || e) }
})()
</script>
</body></html>`

const pollType = {
  'type.json': JSON.stringify({
    id: 'poll',
    version: '1.0.0',
    name: { zh: '投票', en: 'Poll' },
    description: { zh: '大家投一票', en: 'Everyone votes once' },
    icon: 'poll',
    entry: 'index.html',
    content: { root: 'content/', index: 'content/poll.json', template: 'template/', schema: 'schema.json' },
    capabilities: { content: {}, state: { rules: { 'votes/': 'own' } }, user: {} },
    runtime: '1',
  }),
  'SKILL.md': `# ${SKILL_MARK}\n\n主内容文件是 \`content/poll.json\`：\`{ "question": "…", "options": ["…", "…"] }\`。票在共享状态 \`votes/<人的 id>\` 里，由人来投。\n`,
  'index.html': pollPage,
  'schema.json': JSON.stringify({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    required: ['question', 'options'],
    properties: { question: { type: 'string', minLength: 1 }, options: { type: 'array', minItems: 2, items: { type: 'string' } } },
  }),
  'template/content/poll.json': JSON.stringify({ question: '问题', options: ['是', '否'] }),
}

let admin: APIRequestContext
let member: APIRequestContext
let ws = ''
let mcp: Mcp
let adminCtx: BrowserContext
let memberCtx: BrowserContext

test.describe.serial('M3 类型验收', () => {
  test.beforeAll(async ({ browser, baseURL }) => {
    admin = await pwRequest.newContext({ baseURL })
    await login(admin, ADMIN.email, ADMIN.password)
    ws = (await (await admin.get('/api/v1/me')).json()).workspaces[0].id
    member = await invite(admin, baseURL, ws, 'zhao@example.com', '小赵')
    mcp = (await makeAgent(admin, baseURL, ws, 'Writer')).mcp
    adminCtx = await contextFor(browser, admin)
    memberCtx = await contextFor(browser, member)
  })

  test.afterAll(async () => {
    await adminCtx?.close()
    await memberCtx?.close()
  })

  test('1. 第三方类型：网页上装 zip；agent 看说明、从类型建作品；人投票、改问题出新版本，agent 读到；越界、不合 schema 被拒；在用的卸不掉', async () => {
    // 管理员在设置里从 zip 安装
    const settings = await adminCtx.newPage()
    settings.on('dialog', (d) => d.accept())
    await settings.goto('/settings/types')
    await settings.getByTestId('install-type-input').setInputFiles({ name: 'poll-1.0.0.zip', mimeType: 'application/zip', buffer: zipStore(pollType) })
    await expect(settings.locator('.types-flash')).toHaveText('装好了：投票 1.0.0')
    await expect(settings.locator('.types-item[data-type="poll"] .types-badge')).toHaveText(['v1.0.0'])

    // agent：先看有哪些类型，再看说明，再建
    const list = await mcp.call('list_types', {})
    expect(list.text).toContain('poll')
    expect(list.text).toContain('checklist')
    const desc = await mcp.call('describe_type', { type: 'poll' })
    expect(desc.text).toContain(SKILL_MARK)
    expect(desc.text).toContain('content/poll.json')
    const made = await mcp.call('create_from_type', {
      type: 'poll',
      title: '午饭投票',
      files: [{ path: 'content/poll.json', content: JSON.stringify({ question: '午饭吃什么？', options: ['面', '饭'] }) }],
    })
    expect(made.isError, made.text).toBeFalsy()
    const id = idOf(made.text)

    // 管理员（编辑者）和只读成员都来投票：页面是类型的，内容是作品的
    const a = await openArtifact(adminCtx, id)
    const m = await openArtifact(memberCtx, id)
    await expect(frame(a).locator('#status')).toHaveText('ready v1 editable')
    await expect(frame(m).locator('#status')).toHaveText('ready v1')
    await expect(frame(m).locator('#q')).toHaveText('午饭吃什么？')
    await expect(a.locator('.type-badge')).toHaveText('投票')
    await frame(a).locator('.opt[data-opt="面"]').click()
    await frame(m).locator('.opt[data-opt="饭"]').click()
    await expect(frame(a).locator('#counts')).toHaveText('面:1 饭:1')
    await expect(frame(m).locator('#counts')).toHaveText('面:1 饭:1')

    // 管理员用 content.save 改问题：出 v2，成员那边跟着变；只读成员存不了
    await frame(a).locator('#newq').fill('今天午饭吃什么？')
    await frame(a).locator('#saveq').click()
    await expect(frame(a).locator('#status')).toHaveText('saved v2')
    await expect(frame(m).locator('#q')).toHaveText('今天午饭吃什么？')
    await frame(m).locator('#newq').fill('改不了')
    await frame(m).locator('#saveq').click()
    await expect(frame(m).locator('#status')).toHaveText('save error not_granted')
    // 票还在（存在共享状态里，和版本无关）
    await expect(frame(m).locator('#counts')).toHaveText('面:1 饭:1')

    // agent 读到新内容（类型作品默认读主内容文件），摘要写明类型
    const read = await mcp.call('read_artifact', { artifact_id: id })
    expect(read.isError, read.text).toBeFalsy()
    expect(read.text).toContain('今天午饭吃什么？')
    expect(read.text).toContain('poll')

    // 路径越界、不合 schema：都是 400，不出新版本
    const live = (await (await admin.get(`/api/v1/artifacts/${id}`)).json()).live_version
    expect(live).toBe(2)
    const bad1 = await admin.post(`/api/v1/artifacts/${id}/versions`, { data: { base_version: 2, mode: 'patch', files: [{ path: 'index.html', content: 'x' }] } })
    expect(bad1.status()).toBe(400)
    expect((await bad1.json()).error.code).toBe('path_reserved_by_type')
    const bad2 = await admin.post(`/api/v1/artifacts/${id}/versions`, {
      data: { base_version: 2, mode: 'patch', files: [{ path: 'content/poll.json', content: JSON.stringify({ question: 1, options: [] }) }] },
    })
    expect(bad2.status()).toBe(400)
    expect((await bad2.json()).error.code).toBe('invalid_content')
    expect((await (await admin.get(`/api/v1/artifacts/${id}`)).json()).live_version).toBe(2)

    // 卸载：还有作品在用，网页提示，类型还在
    await settings.reload()
    await settings.locator('.types-item[data-type="poll"] .btn-danger').click()
    await expect(settings.locator('.types-flash')).toHaveText('还有 1 个作品在用“投票”，不能卸载')
    await expect(settings.locator('.types-item[data-type="poll"]')).toHaveCount(1)
  })

  test('2. 内置类型 checklist：从新建菜单建出来能勾、能加条目，不碰任何外部地址', async () => {
    const page = await adminCtx.newPage()
    const outside: string[] = []
    page.on('request', (r) => {
      const u = new URL(r.url())
      if (/^(https?|wss?):$/.test(u.protocol) && !['127.0.0.1', 'localhost'].includes(u.hostname)) outside.push(r.url())
    })
    await page.goto('/')
    await page.locator('[data-action="new-menu"]').click()
    await page.locator('[data-type="checklist"]').click()
    await expect(page).toHaveURL(/\/p\//)
    await expect(page.locator('.type-badge')).toHaveText('清单')
    const f = frame(page)
    await expect(f.locator('li.item')).toHaveCount(4)
    await page.waitForTimeout(200)
    await f.locator('li.item[data-id="tests"] input').check()
    await expect(f.locator('li.item[data-id="tests"] .meta')).toContainText('✓')
    await expect(f.locator('#progress-text')).toHaveText('1 / 4 已完成')
    await f.locator('#add-input').fill('通知客服')
    await f.locator('#add-input').press('Enter')
    await expect(f.locator('li.item')).toHaveCount(5)
    await expect(page.locator('.art-ver-seq')).toHaveText('v2')
    // 刷新：条目和勾选都还在
    await page.reload()
    await expect(frame(page).locator('li.item')).toHaveCount(5)
    await expect(frame(page).locator('li.item[data-id="tests"] input')).toBeChecked()
    expect(outside).toEqual([])
  })
})
