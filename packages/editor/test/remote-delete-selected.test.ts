// 本地选中了一个原子块（占位块、分割线……），别人（agent）把它删了：编辑器要跟上，不能停在旧内容上。
// y-prosemirror 1.3.7 恢复节点选区时，原位置已经没有节点会抛错（NodeSelection.create 读 null.nodeSize），
// 这次远端改动就没进编辑器；之后本地随便一个事务都会把编辑器里的旧内容写回 Y 文档，盖掉别人的改动。
// 修在 patches/y-prosemirror@1.3.7.patch。npm 上的 y-prosemirror 是原版，所以发布的包把打过补丁的 y-prosemirror 打进
// dist（vite.config.ts）：同样的用例对源码跑一遍，dist 在的话对 dist 再跑一遍（用这个包的人拿到的就是 dist）。
import { type AnyExtension, Editor, type Extension } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { OadCollaboration as srcCollaboration } from '../src/extensions/collaboration'
import { schemaExtensions as srcSchema } from '../src/schema'

type Impl = { OadCollaboration: typeof srcCollaboration; schemaExtensions: () => AnyExtension[] }
const distEntry = resolve(__dirname, '../dist/index.js')
const impls: [string, () => Promise<Impl>][] = [
  ['源码', async () => ({ OadCollaboration: srcCollaboration, schemaExtensions: srcSchema })],
]
if (existsSync(distEntry)) impls.push(['dist', async () => (await import(/* @vite-ignore */ pathToFileURL(distEntry).href)) as Impl])

let impl: Impl
const collab = (fragment: Y.XmlFragment): Extension => impl.OadCollaboration.configure({ fragment }) as Extension

const editors: Editor[] = []
afterEach(() => editors.splice(0).forEach((e) => e.destroy()))

const AUTHOR = { id: 'a1', name: 'Writer', kind: 'agent' }

function atom(type: 'pending' | 'horizontalRule', id: string) {
  const el = new Y.XmlElement(type)
  el.setAttribute('id', id)
  if (type === 'pending') {
    el.setAttribute('intent', '这一节写 ' + id)
    el.setAttribute('author', AUTHOR as unknown as string)
    el.setAttribute('created_at', Date.now() as unknown as string)
  }
  return el
}

function textBlock(type: 'heading' | 'paragraph', id: string, text: string) {
  const el = new Y.XmlElement(type)
  el.setAttribute('id', id)
  if (type === 'heading') el.setAttribute('level', 2 as unknown as string)
  el.insert(0, [new Y.XmlText(text)])
  return el
}

/** “服务器”的文档和一个连着它的编辑器（双向转发增量，像网页和服务器那样） */
function setup(kind: 'pending' | 'horizontalRule') {
  const server = new Y.Doc()
  const frag = server.getXmlFragment('default')
  frag.insert(0, [textBlock('paragraph', 'p0', '开头'), atom(kind, 'b1'), atom(kind, 'b2'), atom(kind, 'b3')])
  const client = new Y.Doc()
  Y.applyUpdate(client, Y.encodeStateAsUpdate(server))
  server.on('update', (u: Uint8Array, origin: unknown) => origin !== 'client' && Y.applyUpdate(client, u, 'server'))
  client.on('update', (u: Uint8Array, origin: unknown) => origin !== 'server' && Y.applyUpdate(server, u, 'client'))
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: [...impl.schemaExtensions(), collab(client.getXmlFragment('default'))],
  })
  editors.push(editor)
  return { server, frag, editor }
}

const types = (editor: Editor) => (editor.getJSON().content ?? []).map((n) => n.type)
const serverTypes = (frag: Y.XmlFragment) => frag.toArray().map((x) => (x as Y.XmlElement).nodeName)

/** 选中最后一个原子块 */
function selectLast(editor: Editor, kind: string) {
  let pos = -1
  editor.state.doc.forEach((n, off) => {
    if (n.type.name === kind) pos = off
  })
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)))
  expect(editor.state.selection).toBeInstanceOf(NodeSelection)
}

for (const [label, load] of impls) describe(`选中的原子块被别人删了（${label}）`, () => {
  beforeAll(async () => {
    impl = await load()
  })

  for (const kind of ['pending', 'horizontalRule'] as const) {
    it(`${kind}：编辑器跟上远端，之后本地的事务不会把旧内容写回去`, () => {
      const { server, frag, editor } = setup(kind)
      expect(types(editor)).toEqual(['paragraph', kind, kind, kind])
      selectLast(editor, kind)

      // agent 把最后一块换成标题 + 段落（同一个事务）
      server.transact(() => {
        frag.delete(3, 1)
        frag.insert(3, [textBlock('heading', 'h1', '下季度计划'), textBlock('paragraph', 'p1', '做第一批内置类型。')])
      })
      expect(serverTypes(frag)).toEqual(['paragraph', kind, kind, 'heading', 'paragraph'])
      expect(types(editor)).toEqual(['paragraph', kind, kind, 'heading', 'paragraph'])

      // 本地随便一个事务（比如别人的光标、自己点一下）：服务器上的内容不能被改回去
      editor.view.dispatch(editor.state.tr.setMeta('test', true))
      editor.commands.setTextSelection(1)
      expect(serverTypes(frag)).toEqual(['paragraph', kind, kind, 'heading', 'paragraph'])
      expect(editor.state.doc.textContent).toContain('做第一批内置类型。')
    })
  }

  it('整篇都是占位块（初始选区就是节点选区），逐个被换掉也都跟得上', () => {
    const server = new Y.Doc()
    const frag = server.getXmlFragment('default')
    frag.insert(0, [atom('pending', 'a'), atom('pending', 'b'), atom('pending', 'c')])
    const client = new Y.Doc()
    Y.applyUpdate(client, Y.encodeStateAsUpdate(server))
    server.on('update', (u: Uint8Array, origin: unknown) => origin !== 'client' && Y.applyUpdate(client, u, 'server'))
    client.on('update', (u: Uint8Array, origin: unknown) => origin !== 'server' && Y.applyUpdate(server, u, 'client'))
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: [...impl.schemaExtensions(), collab(client.getXmlFragment('default'))],
    })
    editors.push(editor)
    selectLast(editor, 'pending')
    for (let i = 0; i < 3; i++) {
      server.transact(() => {
        const at = frag.toArray().findIndex((x) => (x as Y.XmlElement).nodeName === 'pending')
        frag.delete(at, 1)
        frag.insert(at, [textBlock('heading', 'h' + i, '第 ' + i + ' 节'), textBlock('paragraph', 'p' + i, '正文 ' + i)])
      })
      expect(types(editor)).toEqual(serverTypes(frag))
    }
    editor.view.dispatch(editor.state.tr.setMeta('test', true))
    expect(serverTypes(frag)).toEqual(['heading', 'paragraph', 'heading', 'paragraph', 'heading', 'paragraph'])
  })
})
