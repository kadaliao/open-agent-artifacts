// 清单类型的页面脚本。手写、无依赖、不打包。
//
// 数据放两处：
// - 条目（标题、每一条的 id 和文字）在作品自己的文件 content/checklist.json 里，用 content 能力读写；
//   编辑者加、删、改条目都是 content.save，每次存成一个新版本。别人存了新版本时 onVersion 通知，重读一遍。
// - 谁勾了哪条在共享状态里：键 checks/<条目 id>，值 { done: true }；取消勾选就删掉这个键。
//   写入规则用默认的（只有编辑者能写），只读成员和公开访客只能看。
//
// 不在应用里打开（直接打开文件、预览类型）时退回成只读：用相对路径取 content/checklist.json，取不到再取模板。
;(function () {
  'use strict'

  var INDEX = 'content/checklist.json'
  var PREFIX = 'checks/'
  var MAX_ITEMS = 1000
  var MAX_TEXT = 2000
  var MAX_TITLE = 200

  var LANG = /^zh/i.test(navigator.language || '') ? 'zh' : 'en'
  var T = {
    zh: {
      untitled: '未命名清单',
      progress: function (d, n) { return d + ' / ' + n + ' 已完成' },
      empty: '还没有条目。',
      emptyEdit: '还没有条目，在下面添加第一条。',
      addPlaceholder: '添加一条，按回车',
      add: '添加',
      del: '删除这一条',
      editHint: '点一下修改',
      saving: '正在保存…',
      saved: '已保存',
      updatedBy: function (name) { return name + ' 更新了清单' },
      justNow: '刚刚',
      you: '你',
      readOnlyMember: '你可以查看这份清单；编辑者才能勾选和修改。',
      readOnlyPublic: '这是公开链接，只能查看。',
      oldVersion: '这是旧版本，只能查看。',
      tickOnly: '可以勾选；修改条目需要编辑权限。',
      preview: '预览：不在应用里打开，只能查看。',
      badFile: '清单文件不是有效的 JSON，请让 agent 修好它。',
      loadFailed: '清单没能加载。',
      tooMany: '最多 ' + MAX_ITEMS + ' 条。',
      errors: {
        not_granted: '没有权限做这件事。',
        read_only: '这里只能查看。',
        conflict: '别人刚改过这份清单，请再试一次。',
        too_large: '清单太大了。',
        invalid: '内容不符合清单的格式。',
        rate_limited: '操作太快了，稍等一下再试。',
        unavailable: '连不上应用，请刷新页面。',
        other: '没能保存，请再试一次。',
      },
    },
    en: {
      untitled: 'Untitled checklist',
      progress: function (d, n) { return d + ' of ' + n + ' done' },
      empty: 'No items yet.',
      emptyEdit: 'No items yet. Add the first one below.',
      addPlaceholder: 'Add an item and press Enter',
      add: 'Add',
      del: 'Delete this item',
      editHint: 'Click to edit',
      saving: 'Saving…',
      saved: 'Saved',
      updatedBy: function (name) { return name + ' updated the checklist' },
      justNow: 'just now',
      you: 'you',
      readOnlyMember: 'You can view this checklist; editors can tick and change it.',
      readOnlyPublic: 'This is a public link; it is view-only.',
      oldVersion: 'This is an old version; it is view-only.',
      tickOnly: 'You can tick items; changing them needs edit access.',
      preview: 'Preview: not opened in the app, so it is view-only.',
      badFile: 'The checklist file is not valid JSON. Ask the agent to fix it.',
      loadFailed: 'The checklist could not be loaded.',
      tooMany: 'At most ' + MAX_ITEMS + ' items.',
      errors: {
        not_granted: 'You are not allowed to do that.',
        read_only: 'This is view-only.',
        conflict: 'Someone just changed this checklist. Please try again.',
        too_large: 'The checklist is too large.',
        invalid: 'The content does not fit the checklist format.',
        rate_limited: 'Too fast. Wait a moment and try again.',
        unavailable: 'Lost the connection to the app. Reload the page.',
        other: 'Could not save. Please try again.',
      },
    },
  }[LANG]

  var CHECK_SVG =
    '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M5.5 10.5l3 3 6-7" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  var TRASH_SVG =
    '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.1a1 1 0 001 .9h3.8a1 1 0 001-.9l.6-8.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>'

  var $ = function (id) { return document.getElementById(id) }
  var $main = document.querySelector('main')
  var $title = $('title')
  var $items = $('items')
  var $empty = $('empty')
  var $add = $('add')
  var $addInput = $('add-input')
  var $addBtn = $('add-btn')
  var $progress = $('progress')
  var $progressText = $('progress-text')
  var $bar = $('bar')
  var $note = $('note')
  var $status = $('status')

  // 运行时给的能力；不在应用里时都是 null
  var content = null
  var state = null
  var me = null
  var inApp = false
  var live = true

  var saved = blank() // 服务器上最新的、我们读到的内容（content.version 那一版）
  var doc = saved // saved 加上还没存完的改动，画在页面上的就是它
  var pending = [] // 还没存完的改动：每个是 function (doc) { 直接改 doc }
  var flushing = false
  var stale = false // 存的时候别人发了新版本，存完再重读
  var bad = false // 内容文件解析不了：不让改，免得把它覆盖掉
  var checks = new Map() // 条目 id → 共享状态里的 entry
  var editing = null // 正在改的东西（'title' 或条目 id），改完之前不整页重画
  var deferred = false
  var statusTimer = 0

  function blank() { return { title: '', items: [] } }

  // ---- 内容文件 ----

  function parse(text) {
    var raw = JSON.parse(text)
    var d = blank()
    if (raw && typeof raw === 'object') {
      if (typeof raw.title === 'string') d.title = raw.title
      if (Array.isArray(raw.items)) {
        var seen = new Set()
        raw.items.forEach(function (it) {
          if (!it || typeof it.id !== 'string' || typeof it.text !== 'string' || seen.has(it.id)) return
          seen.add(it.id)
          d.items.push({ id: it.id, text: it.text })
        })
      }
    }
    return d
  }

  function serialize(d) {
    var out = { title: d.title, items: d.items.map(function (it) { return { id: it.id, text: it.text } }) }
    return JSON.stringify(out, null, 2) + '\n'
  }

  function clone(d) { return { title: d.title, items: d.items.map(function (it) { return { id: it.id, text: it.text } }) } }

  function withPending(base) {
    var d = clone(base)
    pending.forEach(function (op) { op(d) })
    return d
  }

  function newId() {
    var a = crypto.getRandomValues(new Uint8Array(6))
    var s = ''
    a.forEach(function (b) { s += (b % 36).toString(36) })
    return doc.items.some(function (it) { return it.id === s }) ? newId() : s
  }

  function load(text) {
    try {
      saved = parse(text)
      bad = false
    } catch (e) {
      saved = blank()
      bad = true
    }
    doc = withPending(saved)
  }

  function readFile() {
    if (content) return content.read(INDEX)
    return fetchText(INDEX)
  }

  function fetchText(path) {
    return fetch(path, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(r.status + ' ' + path)
      return r.text()
    })
  }

  // 改内容：先画出来，再排队存。op 要能在别人改过的版本上重放（找不到条目就什么也不做）。
  function change(op) {
    if (!canEdit()) return
    pending.push(op)
    doc = withPending(saved)
    render()
    flush()
  }

  function flush() {
    if (flushing || !pending.length) return
    flushing = true
    setStatus(T.saving)
    var ops = pending.slice()
    var tries = 0
    var attempt = function () {
      var next = clone(saved)
      ops.forEach(function (op) { op(next) })
      if (serialize(next) === serialize(saved)) return Promise.resolve()
      return content.save([{ path: INDEX, content: serialize(next) }]).then(
        function () { saved = next },
        function (err) {
          // 别人先存了：读最新的，把这几步改动重放在它上面再存
          if (err && err.code === 'conflict' && ++tries < 4) {
            return content.read(INDEX).then(function (text) { load(text); return attempt() })
          }
          throw err
        }
      )
    }
    attempt().then(
      function () {
        pending.splice(0, ops.length)
        flushing = false
        if (pending.length) return flush()
        setStatus(T.saved, false, 1500)
        doc = withPending(saved)
        render()
        if (stale) refresh()
      },
      function (err) {
        pending.length = 0
        flushing = false
        setStatus(message(err), true)
        // 回到服务器上的样子
        refresh()
      }
    )
  }

  function refresh(by) {
    stale = false
    return readFile().then(
      function (text) {
        load(text)
        render()
        if (by && by.name && (!me || by.id !== me.id)) setStatus(T.updatedBy(by.name), false, 4000)
      },
      function (err) { setStatus(message(err), true) }
    )
  }

  function onVersion(v) {
    if (!v || v.version <= content.version) return // 自己刚存的那一版，或者已经读过了
    if (flushing) { stale = true; return }
    refresh(v.by)
  }

  // ---- 勾选（共享状态） ----

  function isDone(entry) { return !!(entry && entry.value && entry.value.done === true) }

  function onCheck(change) {
    var id = change.key.slice(PREFIX.length)
    if (change.entry) checks.set(id, change.entry)
    else checks.delete(id)
    paint(id)
    progress()
  }

  function tick(id, done) {
    if (!canTick()) return
    var key = PREFIX + id
    var prev = checks.get(id)
    if (done) checks.set(id, { key: key, value: { done: true }, rev: 0, updated_at: Date.now(), updated_by: me, local: true })
    else checks.delete(id)
    paint(id)
    progress()
    var p = done ? state.set(key, { done: true }) : state.delete(key)
    p.then(
      function (entry) {
        // 订阅通常已经送来了真的 entry；没送来就用返回的
        var cur = checks.get(id)
        if (done && entry && (!cur || cur.local)) { checks.set(id, entry); paint(id) }
      },
      function (err) {
        if (prev) checks.set(id, prev)
        else checks.delete(id)
        paint(id)
        progress()
        setStatus(message(err), true)
      }
    )
  }

  // ---- 权限 ----

  function canEdit() { return !!(content && content.editable && !bad) }
  function canTick() { return !!(state && !state.readonly && live) }

  // ---- 画页面 ----

  function el(tag, cls) {
    var e = document.createElement(tag)
    if (cls) e.className = cls
    return e
  }

  function render() {
    if (editing) { deferred = true; return }
    deferred = false
    var editable = canEdit()
    $title.textContent = doc.title || T.untitled
    $title.classList.toggle('is-empty', !doc.title)
    $title.classList.toggle('is-editable', editable)
    if (editable) { $title.tabIndex = 0; $title.title = T.editHint } else { $title.removeAttribute('tabindex'); $title.removeAttribute('title') }
    document.title = doc.title || T.untitled

    var frag = document.createDocumentFragment()
    doc.items.forEach(function (it) { frag.appendChild(row(it, editable)) })
    $items.replaceChildren(frag)
    $items.hidden = !doc.items.length
    $empty.hidden = !!doc.items.length
    $empty.textContent = editable ? T.emptyEdit : T.empty
    $add.hidden = !editable
    progress()
    note()
  }

  function row(it, editable) {
    var li = el('li', 'item')
    li.dataset.id = it.id

    var label = el('label', 'check')
    var box = el('input')
    box.type = 'checkbox'
    box.setAttribute('aria-label', it.text)
    box.disabled = !canTick()
    box.addEventListener('change', function () { tick(it.id, box.checked) })
    var mark = el('span', 'box')
    mark.innerHTML = CHECK_SVG
    label.append(box, mark)

    var body = el('div', 'body')
    var text = el('div', 'text')
    text.textContent = it.text
    var meta = el('div', 'meta')
    meta.hidden = true
    body.append(text, meta)
    li.append(label, body)

    if (editable) {
      text.classList.add('is-editable')
      text.tabIndex = 0
      text.title = T.editHint
      text.addEventListener('click', function () { editText(it.id, text) })
      text.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); editText(it.id, text) }
      })
      var actions = el('div', 'actions')
      var del = el('button', 'act del')
      del.type = 'button'
      del.setAttribute('aria-label', T.del)
      del.title = T.del
      del.innerHTML = TRASH_SVG
      del.addEventListener('click', function () { remove(it.id) })
      actions.append(del)
      li.append(actions)
    }
    paintRow(li, it.id)
    return li
  }

  function paint(id) {
    var li = $items.querySelector('li[data-id="' + cssEscape(id) + '"]')
    if (li) paintRow(li, id)
  }

  function paintRow(li, id) {
    var entry = checks.get(id)
    var done = isDone(entry)
    li.classList.toggle('is-done', done)
    li.querySelector('input').checked = done
    var meta = li.querySelector('.meta')
    var by = done && entry.updated_by
    if (by) {
      var name = me && by.id === me.id ? T.you : by.name
      meta.textContent = '✓ ' + name + ' · ' + ago(entry.updated_at)
      meta.title = entry.updated_at ? new Date(entry.updated_at).toLocaleString(LANG) : ''
      meta.hidden = false
    } else {
      meta.textContent = ''
      meta.hidden = true
    }
  }

  function progress() {
    var n = doc.items.length
    var d = doc.items.filter(function (it) { return isDone(checks.get(it.id)) }).length
    $progress.hidden = !n
    $progressText.textContent = T.progress(d, n)
    $bar.style.width = n ? Math.round((d / n) * 100) + '%' : '0'
  }

  function note() {
    var text = ''
    if (bad) text = T.badFile
    else if (!inApp) text = T.preview
    else if (!live) text = T.oldVersion
    else if (!canEdit() && !canTick()) text = me && me.kind === 'anonymous' ? T.readOnlyPublic : T.readOnlyMember
    else if (!canEdit()) text = T.tickOnly
    $note.textContent = text
    $note.hidden = !text
  }

  function setStatus(text, isBad, ttl) {
    clearTimeout(statusTimer)
    $status.textContent = text || ''
    $status.classList.toggle('is-bad', !!isBad)
    if (ttl) statusTimer = setTimeout(function () { $status.textContent = '' }, ttl)
  }

  function message(err) {
    var code = err && err.code
    return T.errors[code] || T.errors.other
  }

  function ago(ms) {
    if (!ms) return ''
    var s = Math.round((Date.now() - ms) / 1000)
    if (s < 45) return T.justNow
    var rtf = window.Intl && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat(LANG, { numeric: 'auto' }) : null
    if (rtf && s < 3600) return rtf.format(-Math.round(s / 60), 'minute')
    if (rtf && s < 86400) return rtf.format(-Math.round(s / 3600), 'hour')
    return new Date(ms).toLocaleDateString(LANG, { month: 'short', day: 'numeric' })
  }

  function cssEscape(s) { return window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&') }

  // ---- 编辑 ----

  // 把一个元素换成输入框；回车或失焦提交，Esc 放弃
  function inlineEdit(key, node, value, cls, max, done) {
    if (editing) return
    editing = key
    var input = el('input', cls)
    input.value = value
    input.maxLength = max
    node.replaceWith(input)
    input.focus()
    input.select()
    var finished = false
    var finish = function (commit) {
      if (finished) return
      finished = true
      editing = null
      input.replaceWith(node)
      if (commit) done(input.value.trim())
      if (deferred || commit) render()
      if (!commit) node.focus()
    }
    input.addEventListener('keydown', function (e) {
      if (e.isComposing) return
      if (e.key === 'Enter') { e.preventDefault(); finish(true) }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false) }
    })
    input.addEventListener('blur', function () { finish(true) })
  }

  function editTitle() {
    if (!canEdit()) return
    inlineEdit('title', $title, doc.title, 'title-input', MAX_TITLE, function (t) {
      if (t === doc.title) return
      change(function (d) { d.title = t })
    })
  }

  function editText(id, node) {
    if (!canEdit()) return
    var it = doc.items.find(function (x) { return x.id === id })
    if (!it) return
    inlineEdit(id, node, it.text, 'text-input', MAX_TEXT, function (t) {
      if (!t || t === it.text) return
      change(function (d) {
        var x = d.items.find(function (i) { return i.id === id })
        if (x) x.text = t
      })
    })
  }

  function remove(id) {
    change(function (d) { d.items = d.items.filter(function (i) { return i.id !== id }) })
    // 勾选记录一起清掉（失败也无所谓，没有条目的勾选不显示）
    if (checks.has(id) && canTick()) {
      checks.delete(id)
      state.delete(PREFIX + id).catch(function () {})
    }
  }

  function add(text) {
    if (doc.items.length >= MAX_ITEMS) { setStatus(T.tooMany, true); return }
    var id = newId()
    change(function (d) {
      if (d.items.length >= MAX_ITEMS || d.items.some(function (i) { return i.id === id })) return
      d.items.push({ id: id, text: text })
    })
  }

  $title.addEventListener('click', editTitle)
  $title.addEventListener('keydown', function (e) {
    if (e.target === $title && (e.key === 'Enter' || e.key === 'F2')) { e.preventDefault(); editTitle() }
  })
  $addInput.placeholder = T.addPlaceholder
  $addInput.setAttribute('aria-label', T.addPlaceholder)
  $addBtn.textContent = T.add
  var syncAdd = function () { $addBtn.disabled = !$addInput.value.trim() }
  $addInput.addEventListener('input', syncAdd)
  syncAdd()
  // 不用 <form> 的提交：宿主的 iframe 不一定给 allow-forms
  var submitAdd = function () {
    var text = $addInput.value.trim()
    if (!text) return
    add(text)
    $addInput.value = ''
    syncAdd()
    $addInput.focus()
  }
  $addInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submitAdd() }
  })
  $addBtn.addEventListener('click', submitAdd)

  // ---- 启动 ----

  function done() {
    render()
    $main.removeAttribute('aria-busy')
    // 让“几分钟前”跟着走
    setInterval(function () { checks.forEach(function (_, id) { paint(id) }) }, 60000)
  }

  function preview() {
    return fetchText(INDEX)
      .catch(function () { return fetchText('template/' + INDEX) })
      .then(load, function () { setStatus(T.loadFailed, true) })
  }

  function start() {
    if (typeof window.oaa === 'undefined') return preview().then(done)
    oaa.ready.then(
      function (info) {
        inApp = true
        live = info.artifact.live !== false
        return Promise.all([oaa.use('content'), oaa.use('state'), oaa.use('user')])
          .then(function (caps) {
            content = caps[0]
            state = caps[1]
            var user = caps[2]
            return user ? user.me().catch(function () { return null }) : null
          })
          .then(function (who) {
            me = who
            if (content) content.onVersion(onVersion)
            var seen = new Set()
            var checksReady = state
              ? (state.subscribe(PREFIX, function (c) { seen.add(c.key); onCheck(c) }),
                state.list(PREFIX).then(function (list) {
                  list.forEach(function (e) {
                    if (!seen.has(e.key)) checks.set(e.key.slice(PREFIX.length), e)
                  })
                }))
              : Promise.resolve()
            return Promise.all([
              readFile().then(load, function () { setStatus(T.loadFailed, true) }),
              checksReady.catch(function () {}),
            ])
          })
      },
      function () { return preview() }
    ).then(done)
  }

  start()
})()
