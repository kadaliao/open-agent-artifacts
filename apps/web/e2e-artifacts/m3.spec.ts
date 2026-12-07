// M3 验收（docs/m3-contract.md §11），真服务器 + 真浏览器：
// 1. 第三方类型：测试里现场打一个投票类型的 zip，管理员在网页上安装；agent list_types / describe_type / create_from_type；
//    人在网页上投票、用 content.save 改问题出新版本，agent 读到；路径越界、不合 schema 被拒；在用的卸不掉。
// 2. 内置类型 checklist：从新建菜单建出来能用，不碰任何外部地址。
// 3. 建议模式：人写的文档，agent 用 edit_page mode: "suggest" 改两处；网页上两组建议，接受一组、拒绝一组，正文对；
//    agent 收到通知；read_page 里不再有 CriticMarkup。
// 4. 占位块：agent 先建骨架（三个占位），再逐个填；另一个浏览器里实时看到占位变成正文。
// 5. 导入导出：md 往返不丢内容；网页上导出 Word 再从网页导入，标题、列表、表格、图片都在。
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

/** 工具输出里的 `key: 值` */
const field = (text: string, key: string) => {
  const m = new RegExp(key + ': ([^\\s，,）)]+)').exec(text)
  expect(m, text).toBeTruthy()
  return m![1]
}
const sidOf = (text: string) => {
  const m = /\[\^s:([^\]]+)\]/.exec(text)
  expect(m, text).toBeTruthy()
  return m![1]
}
const blocksOf = (text: string) => [...text.matchAll(/⟦([^⟧]+)⟧/g)].map((m) => m[1])
// 正文都用 .oad-prose[contenteditable]：文档刚打开时先画一份静态快照（.doc-snapshot 里也有 .oad-prose），
// 实时编辑器挂好后才撤掉，两份会同时在 DOM 里一小会儿
// 1×1 的 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

let admin: APIRequestContext
let member: APIRequestContext
let ws = ''
let mcp: Mcp
let agent: Awaited<ReturnType<typeof makeAgent>>
let adminCtx: BrowserContext
let memberCtx: BrowserContext

test.describe.serial('M3 类型验收', () => {
  test.beforeAll(async ({ browser, baseURL }) => {
    admin = await pwRequest.newContext({ baseURL })
    await login(admin, ADMIN.email, ADMIN.password)
    ws = (await (await admin.get('/api/v1/me')).json()).workspaces[0].id
    member = await invite(admin, baseURL, ws, 'zhao@example.com', '小赵')
    agent = await makeAgent(admin, baseURL, ws, 'Writer')
    mcp = agent.mcp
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

  const notes = async (after: number, wait = 10) => {
    const r = await agent.api.get(`/api/v1/agent/notifications?after=${after}&wait=${wait}`, { headers: { authorization: `Bearer ${agent.token}` } })
    expect(r.ok(), await r.text()).toBeTruthy()
    return (await r.json()).notifications as any[]
  }

  /** 人写的文档（网页里打字也是这样存：正文按 Markdown 写进去） */
  const humanDoc = async (title: string, markdown: string) => {
    const p = await (await admin.post(`/api/v1/workspaces/${ws}/pages`, { data: { title } })).json()
    const put = await admin.put(`/api/v1/pages/${p.id}/content`, { data: { markdown } })
    expect(put.ok(), await put.text()).toBeTruthy()
    return p.id as string
  }

  test('3. 建议模式：agent 提两组建议；网页上接受一组、拒绝一组，正文对；agent 收到通知；read_page 不再有 CriticMarkup', async () => {
    const id = await humanDoc('发布计划', '发布时间定在周五。\n\n负责人是小王。\n\n第三段不动。\n')
    const before = await notes(0, 0)
    const cursor = before.length ? before[before.length - 1].id : 0

    // agent：读页面，分两次提建议（两组）
    let t = (await mcp.call('read_page', { page_id: id })).text
    const [b1, b2] = blocksOf(t)
    const r1 = await mcp.call('edit_page', { page_id: id, base: field(t, 'base'), mode: 'suggest', ops: [{ op: 'replace', block: b1, markdown: '发布时间定在下周一。' }] })
    expect(r1.isError, r1.text).toBeFalsy()
    const s1 = sidOf(r1.text)
    const r2 = await mcp.call('edit_page', { page_id: id, base: field(r1.text, 'base'), mode: 'suggest', ops: [{ op: 'replace', block: b2, markdown: '负责人是小李。' }] })
    expect(r2.isError, r2.text).toBeFalsy()
    const s2 = sidOf(r2.text)
    expect(s2).not.toBe(s1)

    // 网页：两组建议，插入绿下划线、删除红删除线
    const page = await adminCtx.newPage()
    await page.goto(`/p/${id}`)
    const prose = page.locator('.oad-prose[contenteditable]')
    const bar = page.getByTestId('suggestion-bar')
    await expect(bar).toContainText('2 处建议')
    await expect(bar).toContainText('Writer')
    await expect(prose.locator('ins.oad-suggest-ins')).toHaveText(['下周一', '李'])
    await expect(prose.locator('del.oad-suggest-del')).toHaveText(['周五', '王'])

    // 接受第一组，拒绝第二组（点到建议上弹浮层）
    const pop = page.locator('.sugg-pop')
    await prose.locator('ins.oad-suggest-ins').first().click()
    await expect(pop).toHaveAttribute('data-suggestion-id', s1)
    await pop.locator('[data-action="accept"]').click()
    await expect(bar).toContainText('1 处建议')
    await prose.locator('del.oad-suggest-del').first().click()
    await expect(pop).toHaveAttribute('data-suggestion-id', s2)
    await pop.locator('[data-action="reject"]').click()
    await expect(bar).toHaveCount(0)
    await expect(prose.locator('ins.oad-suggest-ins, del.oad-suggest-del')).toHaveCount(0)
    await expect(prose.locator('p')).toHaveText(['发布时间定在下周一。', '负责人是小王。', '第三段不动。'])

    // agent 收到两条通知：一组被接受、一组被拒绝
    await expect
      .poll(async () => (await notes(cursor, 0)).filter((n) => n.type === 'suggestion' && n.page_id === id).map((n) => `${n.action}:${n.ids.join(',')}`).sort())
      .toEqual([`accept:${s1}`, `reject:${s2}`].sort())

    // read_page：没有 CriticMarkup 了，正文是处理后的
    t = (await mcp.call('read_page', { page_id: id })).text
    expect(t).not.toMatch(/\{\+\+|\{--|\[\^s:|<\?suggest/)
    expect(t).toContain('发布时间定在下周一。')
    expect(t).toContain('负责人是小王。')
  })

  test('4. 占位块：agent 先建三个占位的骨架，再逐个填；另一个浏览器里实时看到占位变成正文', async () => {
    const made = await mcp.call('create_page', {
      title: '季度复盘',
      markdown: '<?pending 概述：这个季度做了什么?>\n\n<?pending 做得好的地方?>\n\n<?pending 下季度计划?>\n',
    })
    expect(made.isError, made.text).toBeFalsy()
    const id = field(made.text, 'page_id')
    // 只读成员在另一个浏览器里开着
    const page = await memberCtx.newPage()
    await page.goto(`/p/${id}`)
    const pending = page.locator('.oad-prose[contenteditable] .oad-pending')
    await expect(pending).toHaveCount(3)
    await expect(pending.locator('.oad-pending-intent')).toHaveText(['概述：这个季度做了什么', '做得好的地方', '下季度计划'])
    await expect(pending.first().locator('.oad-pending-who')).toContainText('Writer')

    const bodies = ['## 概述\n\n上线了作品平台。', '## 做得好的地方\n\n验收全自动。', '## 下季度计划\n\n做第一批内置类型。']
    for (let i = 0; i < 3; i++) {
      const t = (await mcp.call('read_page', { page_id: id })).text
      const m = /⟦([^⟧]+)⟧\n<\?pending /.exec(t)
      expect(m, t).toBeTruthy()
      const r = await mcp.call('edit_page', { page_id: id, base: field(t, 'base'), ops: [{ op: 'replace', block: m![1], markdown: bodies[i] }] })
      expect(r.isError, r.text).toBeFalsy()
      await expect(pending).toHaveCount(2 - i)
      await expect(page.locator('.oad-prose[contenteditable] h2').nth(i)).toHaveText(bodies[i].split('\n')[0].slice(3))
    }
    await expect(page.locator('.oad-prose[contenteditable]')).toContainText('做第一批内置类型。')
    const t = (await mcp.call('read_page', { page_id: id })).text
    expect(t).not.toContain('<?pending')
  })

  test('5. 导入导出：md 往返不丢内容；网页上导出 Word 再从网页导入，标题、列表、表格、图片都在', async () => {
    // 带图片的文档：图片先传成附件
    const up = await admin.post(`/api/v1/workspaces/${ws}/files`, { multipart: { file: { name: '图.png', mimeType: 'image/png', buffer: PNG } } })
    expect(up.status(), await up.text()).toBe(201)
    const img = (await up.json()).url as string
    const md = [
      '## 背景',
      '',
      '这是**加粗**和[链接](https://example.com/)。',
      '',
      '- 第一条',
      '- 第二条',
      '',
      '1. 先做',
      '2. 再做',
      '',
      '| 名字 | 数量 |',
      '| --- | --- |',
      '| 苹果 | 3 |',
      '| 梨 | 5 |',
      '',
      '> 引用的一句话',
      '',
      '```js',
      'console.log(1)',
      '```',
      '',
      `![图](${img})`,
      '',
    ].join('\n')
    const id = await humanDoc('导出测试', md)

    // md 往返：导出 → 导入 → 再导出，内容一样
    const md1 = await (await admin.get(`/api/v1/pages/${id}/export?format=md`)).text()
    expect(md1).toContain('## 背景')
    expect(md1).toContain('| 苹果 | 3 |')
    const imp = await admin.post(`/api/v1/workspaces/${ws}/import?filename=${encodeURIComponent('导出测试.md')}`, {
      headers: { 'content-type': 'text/markdown; charset=utf-8' },
      data: Buffer.from(md1, 'utf8'),
    })
    expect(imp.status(), await imp.text()).toBe(201)
    const back = await imp.json()
    expect(back.title).toBe('导出测试')
    const md2 = await (await admin.get(`/api/v1/pages/${back.id}/export?format=md`)).text()
    // 导入时引用的文件复制一份归到新页面（M5 安全修复），编号换了；别的一样
    const fileIds = (m: string) => [...m.matchAll(/\/api\/v1\/files\/([A-Za-z0-9]{12})(?![A-Za-z0-9])/g)].map((x) => x[1])
    const noIds = (m: string) => m.replace(/(\/api\/v1\/files\/)[A-Za-z0-9]{12}(?![A-Za-z0-9])/g, '$1<文件>')
    expect(noIds(md2)).toBe(noIds(md1))
    expect(fileIds(md2).length).toBe(fileIds(md1).length)
    expect(fileIds(md2).some((f) => fileIds(md1).includes(f))).toBe(false)

    // 网页上导出 Word
    const page = await adminCtx.newPage()
    await page.goto(`/p/${id}`)
    await expect(page.locator('.oad-prose[contenteditable] h2')).toHaveText('背景')
    await page.locator('.topbar [data-tool="more"]').click()
    const download = page.waitForEvent('download')
    await page.locator('.doc-menu [data-export="docx"]').click()
    const dl = await download
    expect(dl.suggestedFilename()).toBe('导出测试.docx')
    const docx = await (await import('node:fs/promises')).readFile((await dl.path())!)
    expect(docx.subarray(0, 2).toString()).toBe('PK')

    // 再从网页导入这个 Word：跳到新文档，标题、列表、表格、图片都在
    const chooser = page.waitForEvent('filechooser')
    await page.locator('[data-action="import-doc"]').click()
    await (await chooser).setFiles({ name: '导出测试.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: docx })
    await expect(page).not.toHaveURL(new RegExp(`/p/${id}$`))
    const prose = page.locator('.oad-prose[contenteditable]')
    await expect(prose.locator('h2')).toHaveText('背景')
    await expect(prose.locator('ul li')).toHaveText(['第一条', '第二条'])
    await expect(prose.locator('ol li')).toHaveText(['先做', '再做'])
    await expect(prose.locator('table td')).toHaveText(['苹果', '3', '梨', '5'])
    await expect(prose.locator('img')).toHaveCount(1)
    await expect(prose.locator('strong')).toHaveText('加粗')
    // 图片存成了新页面的附件：能取到
    const src = await prose.locator('img').getAttribute('src')
    expect(src).toBeTruthy()
    const got = await page.request.get(src!)
    expect(got.ok()).toBeTruthy()
  })
})
