// M2 验收（docs/m2-contract.md §8）：报名表（db）、看板（databases）、多人页面（room）、叫 agent（agent）、sample。
// 真服务器、真浏览器、agent 走 MCP；sample 指向 e2e-artifacts/fake-llm.mjs。
// pnpm --filter @open-agent-artifacts/web e2e:artifacts
import { expect, request as pwRequest, test, type APIRequestContext, type BrowserContext } from '@playwright/test'
import { ADMIN } from '../playwright.artifacts.config'
import { contextFor, frame, idOf, invite, login, makeAgent, openArtifact, type Mcp } from './helpers'

const page = (title: string, body: string, script: string) => `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${title}</title></head>
<body>
<p id="status">loading</p>
${body}
<script>
const $ = (id) => document.getElementById(id)
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
;(async () => {
  try {
    const info = await oaa.ready
    const ready = (extra) => { $('status').textContent = 'ready v' + info.artifact.version + (extra ? ' ' + extra : '') }
    ${script}
  } catch (e) { $('status').textContent = 'error ' + (e.code || e) }
})()
</script>
</body></html>`

// 报名表：每人报一行，只能改自己的
const signupHtml = page(
  '报名',
  `<input id="name"> <button id="join">报名</button> <span id="count">0</span><ul id="list"></ul>`,
  `
    const col = (await oaa.use('db')).collection('signups')
    let busy = Promise.resolve()
    const render = () => (busy = busy.then(async () => {
      const { rows } = await col.list({ order: 'created_at' })
      $('list').innerHTML = ''
      for (const r of rows) {
        const li = document.createElement('li')
        li.innerHTML = '<span class="n"></span> <button class="edit">改</button>'
        li.querySelector('.n').textContent = r.data.name
        li.querySelector('.edit').onclick = async () => {
          try { await col.update(r.id, { name: r.data.name + ' ✓' }); $('status').textContent = 'edited' }
          catch (e) { $('status').textContent = 'error ' + (e.code || e) }
        }
        $('list').appendChild(li)
      }
      $('count').textContent = String(rows.length)
    }))
    col.subscribe(() => render())
    await render()
    $('join').onclick = async () => {
      try { await col.insert({ name: $('name').value }); $('status').textContent = 'joined' }
      catch (e) { $('status').textContent = 'error ' + (e.code || e) }
    }
    ready()`,
)

// 看板：读工作区的数据库，按状态分列
const boardHtml = (dbId: string) =>
  page(
    '看板',
    `<div id="board"></div>`,
    `
    const dbs = await oaa.use('databases')
    if (!dbs) return ready('no-databases')
    const d = await dbs.open(${JSON.stringify(dbId)})
    if (!d) return ready('no-access')
    const schema = await d.schema()
    const sp = schema.props.find((p) => p.type === 'status')
    const opts = (sp.options && (sp.options.options || sp.options)) || []
    const render = async () => {
      const { rows } = await d.query({ limit: 100 })
      $('board').innerHTML = opts.map((o) => {
        const items = rows.filter((r) => r.props[sp.key] === o.id).map((r) => '<li>' + esc(r.title) + '</li>').join('')
        return '<div class="col" data-name="' + esc(o.name) + '"><h3>' + esc(o.name) + '</h3><ul>' + items + '</ul></div>'
      }).join('')
    }
    d.subscribe(() => render())
    await render()
    ready()`,
  )

// 多人页面：光标位置走 presence，接收方记下延迟
const roomHtml = page(
  '多人',
  `<div id="peers"></div>`,
  `
    const room = await oaa.use('room')
    const render = () => {
      $('peers').innerHTML = ''
      for (const p of room.peers()) {
        if (p.conn === room.self.conn) continue
        const d = document.createElement('div')
        d.className = 'peer'
        d.dataset.name = p.person.name
        if (p.data && p.data.t) d.dataset.lag = String(Date.now() - p.data.t)
        d.textContent = p.person.name + ' ' + (p.data ? p.data.x + ',' + p.data.y : '-')
        $('peers').appendChild(d)
      }
    }
    room.onPeers(render)
    render()
    document.addEventListener('mousemove', (e) => room.setPresence({ x: e.clientX, y: e.clientY, t: Date.now() }))
    ready()`,
)

// 叫 agent：按钮把请求交给作品的 agent
const agentHtml = page(
  '叫 agent',
  `<h1 id="title" style="color: black">标题</h1><p id="who"></p><button id="ask">把标题改成蓝色</button><ul id="reqs"></ul>`,
  `
    const ag = await oaa.use('agent')
    if (!ag) return ready('no-agent')
    $('who').textContent = ag.agent.name
    const render = async () => {
      const rs = await ag.requests()
      $('reqs').innerHTML = rs.map((r) => '<li data-status="' + r.status + '">' + esc(r.message) + ' · ' + r.status + ' · ' + r.replies.length + '</li>').join('')
    }
    ag.subscribe(() => render())
    await render()
    $('ask').onclick = async () => {
      try { await ag.send('把标题改成蓝色', { data: { color: 'blue' } }); $('status').textContent = 'sent'; await render() }
      catch (e) { $('status').textContent = 'error ' + (e.code || e) }
    }
    ready()`,
)

// sample：让模型写一段（流式）
const sampleHtml = page(
  'sample',
  `<button id="go">写</button><p id="partial"></p><p id="out"></p><p id="chunks"></p>`,
  `
    const s = await oaa.use('sample')
    if (!s) return ready('no-sample')
    $('go').onclick = async () => {
      const chunks = []
      try {
        const text = await s.sample('你好', { onToken: (t) => { chunks.push(t); $('partial').textContent = chunks.join('') } })
        $('out').textContent = text
        $('chunks').textContent = String(chunks.length)
      } catch (e) { $('status').textContent = 'error ' + (e.code || e) }
    }
    ready()`,
)

// ---------- 共用的准备 ----------

let admin: APIRequestContext
let zhang: APIRequestContext
let wang: APIRequestContext
let ws = ''
let mcp: Mcp
let agent: { api: APIRequestContext; token: string; id: string }
let adminCtx: BrowserContext
let zhangCtx: BrowserContext
let wangCtx: BrowserContext

const publish = async (title: string, html: string, capabilities: Record<string, unknown>) => {
  const r = await mcp.call('publish_artifact', { title, files: [{ path: 'index.html', content: html }], capabilities })
  expect(r.isError, r.text).toBe(false)
  return idOf(r.text)
}

const notes = async (after: number, wait = 10) => {
  const r = await agent.api.get(`/api/v1/agent/notifications?after=${after}&wait=${wait}`, {
    headers: { authorization: `Bearer ${agent.token}` },
  })
  expect(r.ok(), await r.text()).toBeTruthy()
  return (await r.json()).notifications as any[]
}

test.describe.serial('M2 作品验收', () => {
  test.beforeAll(async ({ browser, baseURL }) => {
    admin = await pwRequest.newContext({ baseURL })
    await login(admin, ADMIN.email, ADMIN.password)
    ws = (await (await admin.get('/api/v1/me')).json()).workspaces[0].id
    zhang = await invite(admin, baseURL, ws, 'zhang@example.com', '小张')
    wang = await invite(admin, baseURL, ws, 'wang@example.com', '小王')
    const a = await makeAgent(admin, baseURL, ws, 'Builder')
    mcp = a.mcp
    agent = a
    adminCtx = await contextFor(browser, admin)
    zhangCtx = await contextFor(browser, zhang)
    wangCtx = await contextFor(browser, wang)
  })

  test('1. 报名表：三个人各报一行，只能改自己的；agent 用 artifact_db 读到三行', async () => {
    const id = await publish('周五聚餐报名', signupHtml, { user: {}, db: { collections: { signups: { read: 'all', write: 'own' } } } })
    const pages = []
    for (const [ctx, name] of [
      [adminCtx, '管理员报名'],
      [zhangCtx, '小张报名'],
      [wangCtx, '小王报名'],
    ] as const) {
      const p = await openArtifact(ctx, id)
      await frame(p).locator('#name').fill(name)
      await frame(p).locator('#join').click()
      await expect(frame(p).locator('#status')).toHaveText('joined')
      pages.push(p)
    }
    // 三个浏览器都看到三行（订阅推过来的）
    for (const p of pages) await expect(frame(p).locator('#count')).toHaveText('3', { timeout: 5_000 })

    // 小张改管理员的那一行：被拒；改自己的：行
    const z = frame(pages[1])
    await z.locator('li', { hasText: '管理员报名' }).locator('.edit').click()
    await expect(z.locator('#status')).toHaveText('error not_granted')
    await z.locator('li', { hasText: '小张报名' }).locator('.edit').click()
    await expect(z.locator('#status')).toHaveText('edited')
    await expect(frame(pages[0]).locator('li', { hasText: '小张报名 ✓' })).toBeVisible({ timeout: 5_000 })

    const r = await mcp.call('artifact_db', { artifact_id: id, action: 'list', collection: 'signups' })
    expect(r.isError, r.text).toBe(false)
    for (const n of ['管理员报名', '小张报名 ✓', '小王报名']) expect(r.text).toContain(n)
    for (const p of pages) await p.close()
  })

  test('2. 看板：页面读工作区的任务库按状态分列；网页里改了状态 1 秒内跟着变；公开链接拿不到库', async ({ browser }) => {
    const created = await admin.post(`/api/v1/workspaces/${ws}/databases`, { data: { title: '任务库' } })
    expect(created.status(), await created.text()).toBe(201)
    const dbId = (await created.json()).page.id as string
    const sch = await admin.patch(`/api/v1/databases/${dbId}/schema`, { data: { ops: [{ op: 'add', name: '状态', type: 'status' }] } })
    expect(sch.ok(), await sch.text()).toBeTruthy()
    const props = (await sch.json()).schema.props as any[]
    const status = props.find((p) => p.type === 'status')
    const title = props.find((p) => p.type === 'title')
    const opts = (status.options?.options ?? status.options) as { id: string; name: string }[]
    const [todo, , done] = opts
    const add = await admin.post(`/api/v1/databases/${dbId}/rows`, {
      data: {
        rows: ['写周报', '修登录', '发版本'].map((t) => ({ props: { [title.key]: t, [status.key]: todo.id } })),
      },
    })
    expect(add.status(), await add.text()).toBe(201)
    const rowIds = (await add.json()).ids as string[]

    const id = await publish('任务看板', boardHtml(dbId), { databases: { ids: [dbId], write: false } })
    const p = await openArtifact(adminCtx, id)
    const f = frame(p)
    await expect(f.locator(`.col[data-name="${todo.name}"] li`)).toHaveCount(3)
    await expect(f.locator(`.col[data-name="${done.name}"] li`)).toHaveCount(0)

    const t0 = Date.now()
    const patch = await admin.patch(`/api/v1/databases/${dbId}/rows`, { data: { ops: [{ row_id: rowIds[2], set: { [status.key]: done.id } }] } })
    expect(patch.ok(), await patch.text()).toBeTruthy()
    await expect(f.locator(`.col[data-name="${done.name}"] li`)).toHaveText(['发版本'], { timeout: 1_000 })
    console.log(`库里改状态传到页面：${Date.now() - t0}ms`)
    await p.close()

    // 公开链接的访客：databases 不提供
    const sh = await admin.post(`/api/v1/pages/${id}/share`, { data: {} })
    expect(sh.ok(), await sh.text()).toBeTruthy()
    const ctx = await browser.newContext()
    const pub = await ctx.newPage()
    await pub.goto((await sh.json()).url)
    await expect(pub.frameLocator('#oaa-frame').locator('#status')).toHaveText('ready v1 no-databases', { timeout: 20_000 })
    await ctx.close()
  })

  test('3. 多人页面：两个浏览器互相看到对方的光标，延迟小于 200ms', async () => {
    const id = await publish('一起看', roomHtml, { room: {}, user: {} })
    const a = await openArtifact(adminCtx, id)
    const b = await openArtifact(zhangCtx, id)
    await expect(frame(a).locator('.peer')).toHaveCount(1, { timeout: 5_000 })
    await expect(frame(b).locator('.peer')).toHaveCount(1, { timeout: 5_000 })

    const box = (await a.locator('iframe.art-frame').boundingBox())!
    const lags: number[] = []
    for (let i = 0; i < 5; i++) {
      const x = 40 + i * 30
      const y = 60 + i * 10
      await a.mouse.move(box.x + x, box.y + y)
      const peer = frame(b).locator('.peer')
      await expect(peer).toContainText(`${x},${y}`, { timeout: 1_000 })
      lags.push(Number(await peer.getAttribute('data-lag')))
    }
    console.log(`光标延迟（ms）：${lags.join(', ')}`)
    expect(Math.max(...lags)).toBeLessThan(200)
    await a.close()
    await b.close()
  })

  test('4. 叫 agent：页面按钮发请求，agent 收到通知、发新版本、回复并标成完成；页面看到 done，网页提示新版本', async () => {
    const id = await publish('改颜色', agentHtml, { agent: {}, user: {} })
    const before = await notes(0, 0)
    const cursor = before.length ? before[before.length - 1].id : 0

    const p = await openArtifact(adminCtx, id)
    const f = frame(p)
    await expect(f.locator('#who')).toHaveText('Builder')
    await f.locator('#ask').click()
    await expect(f.locator('#status')).toHaveText('sent')
    await expect(f.locator('#reqs li')).toHaveAttribute('data-status', 'open')

    const got = await notes(cursor)
    const note = got.find((n) => n.page?.id === id && n.anchor?.kind === 'request')
    expect(note, JSON.stringify(got)).toBeTruthy()
    expect(note.anchor.data).toEqual({ color: 'blue' })
    expect(note.artifact.live_version).toBe(1)

    const ed = await mcp.call('edit_artifact', {
      artifact_id: id,
      base_version: 1,
      edits: [{ old_text: 'style="color: black"', new_text: 'style="color: blue"' }],
    })
    expect(ed.isError, ed.text).toBe(false)
    const reply = await mcp.call('comment', { thread_id: note.thread_id, body: '改好了，见 v2' })
    expect(reply.isError, reply.text).toBe(false)
    const fin = await mcp.call('comment', { thread_id: note.thread_id, resolve: true })
    expect(fin.isError, fin.text).toBe(false)

    await expect(f.locator('#reqs li')).toHaveAttribute('data-status', 'done', { timeout: 5_000 })
    await expect(f.locator('#reqs li')).toContainText('· 1')
    await expect(p.locator('.art-newer')).toBeVisible({ timeout: 5_000 })
    await p.locator('.art-newer').getByRole('button', { name: '刷新', exact: true }).click()
    await expect(f.locator('#title')).toHaveAttribute('style', 'color: blue')
    await p.close()
  })

  test('5. sample：页面拿到模型写的文本和流式片段', async () => {
    const id = await publish('写一段', sampleHtml, { sample: {} })
    const p = await openArtifact(adminCtx, id)
    const f = frame(p)
    await expect(f.locator('#status')).toHaveText('ready v1')
    await f.locator('#go').click()
    await expect(f.locator('#out')).toHaveText('回声：你好', { timeout: 10_000 })
    expect(Number(await f.locator('#chunks').textContent())).toBeGreaterThan(1)
    await p.close()
  })

  test.afterAll(async () => {
    for (const c of [adminCtx, zhangCtx, wangCtx]) await c?.close()
    for (const a of [admin, zhang, wang, agent?.api]) await a?.dispose()
  })
})
