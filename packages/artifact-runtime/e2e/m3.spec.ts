// 真浏览器里的 M3 content（docs/m3-contract.md §3）：宿主页面里几个 sandbox iframe，各自一个宿主（e2e/memory-host.ts）。
// Alice、Bob 能编辑，Carol 是只读成员，还有一个公开链接的访客。一个人 save，别人收到 onVersion 并重读；只读成员存不了；
// 没重读就存会冲突；公开访客拿不到 content，用相对路径 fetch 读当前这一版。
import { expect, test, type Frame, type Page } from '@playwright/test'
import { editor, serve, viewer, visitor, type HostOptions } from './memory-host.ts'

const INDEX = 'content/board.json'
const opts: HostOptions = {
  viewers: [
    { id: 'A', person: editor('u1', 'Alice') },
    { id: 'B', person: editor('u2', 'Bob') },
    { id: 'C', person: viewer('u3', 'Carol') },
    { id: 'V', person: visitor, readonly: true },
  ],
  declared: { user: {}, content: {} },
  files: { [INDEX]: '{"cards":[]}', 'content/notes.md': '# notes' },
  index: INDEX,
  title: 'Board',
}

// 作品页面：拿到 content 就读；记下 onVersion；把错误码放出来
const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Board</title></head><body><p id="out">loading</p><pre id="text"></pre>
<script>
  window.versions = []
  const show = (t) => (document.getElementById('text').textContent = t)
  window.err = async (p) => { try { await p; return null } catch (e) { return { isOaa: e instanceof oaa.OaaError, code: e.code, current: e.current, message: e.message } } }
  oaa.ready.then(async () => {
    window.content = await oaa.use('content')
    if (!content) {
      show(await (await fetch('content/board.json')).text())
      document.getElementById('out').textContent = 'no content'
      return
    }
    content.onVersion((v) => versions.push({ ...v, had: content.version }))
    show(await content.read())
    document.getElementById('out').textContent = 'ready v' + content.version + (content.editable ? ' editable' : ' read-only')
  }, (e) => (document.getElementById('out').textContent = 'failed ' + e.code))
</script></body></html>`

let srv: Awaited<ReturnType<typeof serve>>
test.beforeAll(async () => {
  srv = await serve(opts, (_who, path) => (path === 'index.html' ? PAGE : path === INDEX ? opts.files[INDEX] : null))
})
test.afterAll(() => srv.close())

async function open(page: Page): Promise<Record<string, Frame>> {
  await page.goto(srv.base + '/host.html')
  await expect(page.frameLocator('#A').locator('#out')).toHaveText('ready v1 editable')
  await expect(page.frameLocator('#B').locator('#out')).toHaveText('ready v1 editable')
  await expect(page.frameLocator('#C').locator('#out')).toHaveText('ready v1 read-only')
  await expect(page.frameLocator('#V').locator('#out')).toHaveText('no content')
  const frame = (id: string) => page.frames().find((f) => f.url().endsWith(`/c/${id}/index.html`))!
  return { A: frame('A'), B: frame('B'), C: frame('C'), V: frame('V') }
}

const versions = (f: Frame) => f.evaluate(() => (window as any).versions.map((v: any) => ({ version: v.version, by: v.by?.name ?? null })))

test('content: one viewer saves, the others get onVersion and read the new version; read-only members cannot save', async ({ page }) => {
  const { A, B, C, V } = await open(page)
  // Alice 存：回答里是新版本号，content.version 跟着变；自己的 onVersion 也来一次
  const r = await A.evaluate(async (path) => {
    const c = (window as any).content
    return { r: await c.save([{ path, content: '{"cards":["from Alice"]}' }], { label: 'added a card' }), version: c.version }
  }, INDEX)
  expect(r).toEqual({ r: { version: 2 }, version: 2 })
  await expect.poll(() => versions(A)).toEqual([{ version: 2, by: 'Alice' }])
  // Bob、Carol 收到 onVersion（by 是 Alice），重读拿到新内容
  for (const f of [B, C]) {
    await expect.poll(() => versions(f)).toEqual([{ version: 2, by: 'Alice' }])
    expect(await f.evaluate(() => (window as any).content.read())).toBe('{"cards":["from Alice"]}')
    expect(await f.evaluate(() => (window as any).content.version)).toBe(2)
  }
  expect(await page.evaluate(() => (window as any).server.saves)).toEqual([{ by: 'Alice', base: 1, label: 'added a card' }])

  // Carol 是只读成员：editable false，save → not_granted，服务器没收到
  expect(await C.evaluate(() => (window as any).content.editable)).toBe(false)
  expect(await C.evaluate((path) => (window as any).err((window as any).content.save([{ path, content: '{}' }])), INDEX)).toMatchObject({
    isOaa: true,
    code: 'not_granted',
  })
  expect(await page.evaluate(() => (window as any).server.versions.length - 1)).toBe(2)

  // Bob 存（他读过 v2）→ v3；Alice 手里还是 v2，没重读就存 → conflict，current 是 3
  expect(await B.evaluate((path) => (window as any).content.save([{ path, content: '{"cards":["from Alice","from Bob"]}' }]), INDEX)).toEqual({ version: 3 })
  const conflict = await A.evaluate((path) => (window as any).err((window as any).content.save([{ path, content: '{"cards":[]}' }])), INDEX)
  expect(conflict).toMatchObject({ isOaa: true, code: 'conflict', current: 3 })
  // 重读、合并、再存
  const merged = await A.evaluate(async (path) => {
    const c = (window as any).content
    const board = JSON.parse(await c.read())
    board.cards.push('Alice again')
    return c.save([{ path, content: JSON.stringify(board) }])
  }, INDEX)
  expect(merged).toEqual({ version: 4 })
  await expect.poll(() => versions(B)).toEqual([
    { version: 2, by: 'Alice' },
    { version: 3, by: 'Bob' },
    { version: 4, by: 'Alice' },
  ])

  // agent 发的版本（SSE）：都收到，by 是 agent
  await page.evaluate(() => (window as any).publish({ 'content/board.json': '{"cards":["agent"]}' }, { id: 'a1', name: 'Claude', kind: 'agent' }))
  for (const f of [A, B, C]) await expect.poll(async () => (await versions(f)).at(-1)).toEqual({ version: 5, by: 'Claude' })
  expect(await B.evaluate(() => (window as any).content.read())).toBe('{"cards":["agent"]}')
  // list：作品自己的文件
  expect(await B.evaluate(() => (window as any).content.list().then((l: any[]) => l.map((f) => f.path)))).toEqual([INDEX, 'content/notes.md'])

  // 公开访客：没有 content，页面用相对路径读到了当前这一版
  expect(await V.evaluate(() => document.getElementById('text')!.textContent)).toBe('{"cards":[]}')
  expect(await V.evaluate(() => (window as any).content)).toBeNull()
})

test('content: saving outside the type content root is invalid; a missing file is not_found', async ({ page }) => {
  const { A } = await open(page)
  expect(await A.evaluate(() => (window as any).err((window as any).content.save([{ path: 'index.html', content: 'x' }])))).toMatchObject({ code: 'invalid' })
  expect(await A.evaluate(() => (window as any).err((window as any).content.read('content/nope.json')))).toMatchObject({ code: 'not_found' })
  expect(await A.evaluate(() => (window as any).content.read('content/notes.md'))).toBe('# notes')
})
