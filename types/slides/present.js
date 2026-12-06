// 演示模式：整页覆盖层（能全屏就全屏），← → / 空格 / 点击翻页，Esc 退出；S 打开演讲者视图（当前页、下一页、备注、计时），
// 也是页面里的覆盖层（弹新窗口在沙箱里麻烦）。正在演示时用 room 广播当前页，别人可以“跟随演示”。
import { t } from './kit.js'
import { canvasSize, deckAspect } from './deck.js'
import { fitSlide, renderSlide } from './render.js'
import { S, btn, h, icon, tf } from './ui.js'

/** 把 .sl 缩放进 box（居中） */
export function placeSlide(box, el, aspect, pad = 0) {
  const { w, h: hh } = canvasSize(aspect)
  const bw = Math.max(1, box.clientWidth - pad * 2)
  const bh = Math.max(1, box.clientHeight - pad * 2)
  const s = Math.min(bw / w, bh / hh)
  el.style.transformOrigin = '0 0'
  el.style.transform = `scale(${s})`
  el.style.position = 'absolute'
  el.style.left = `${Math.round((box.clientWidth - w * s) / 2)}px`
  el.style.top = `${Math.round((box.clientHeight - hh * s) / 2)}px`
  return s
}

const pad2 = (n) => String(n).padStart(2, '0')
const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const hh = Math.floor(s / 3600)
  return (hh ? hh + ':' : '') + pad2(Math.floor((s % 3600) / 60)) + ':' + pad2(s % 60)
}

/**
 * @param {{ deck: () => object, src: (p: string) => string, room: any, onMove: (idx: number, presenting: boolean) => void, onEnd: (idx: number) => void }} ctx
 */
export function createPresenter(ctx) {
  let st = null
  let ro = null

  const deck = () => ctx.deck()
  const slides = () => deck().slides
  const aspect = () => deckAspect(deck())

  function slideEl(i) {
    const s = slides()[i]
    if (!s) return h('div')
    return renderSlide(s, deck(), { index: i, total: slides().length, src: ctx.src })
  }

  function show(box, i, pad = 0) {
    const el = slideEl(i)
    box.replaceChildren(el)
    fitSlide(el)
    placeSlide(box, el, aspect(), pad)
    return el
  }

  function build() {
    const root = h('div.pv', { role: 'dialog', 'aria-label': t(S.present), tabindex: '-1' })
    const stage = h('div.pv-stage')
    const slot = h('div.pv-slot')
    stage.append(slot)
    const end = h('div.pv-end', { hidden: true }, [h('p', { text: t(S.end) }), h('p.pv-end-hint', { text: t(S.shortcuts) })])
    stage.append(end)

    const counter = h('span.pv-count')
    const hud = h('div.pv-hud', {}, [
      btn('pv-btn', 'left', null, { title: t(S.prev), 'aria-label': t(S.prev), 'data-act': 'prev' }),
      counter,
      btn('pv-btn', 'right', null, { title: t(S.next), 'aria-label': t(S.next), 'data-act': 'next' }),
      h('span.pv-sep'),
      btn('pv-btn', 'presenter', null, { title: t(S.presenterTip), 'aria-label': t(S.presenter), 'data-act': 'presenter' }),
      btn('pv-btn', 'x', null, { title: t(S.exitTip), 'aria-label': t(S.exit), 'data-act': 'exit' }),
    ])
    const followPill = h('div.pv-follow', { hidden: true })

    // 演讲者视图
    const timer = h('span.pp-timer')
    const now = h('span.pp-now')
    const ppCount = h('span.pp-count')
    const pauseBtn = btn('pp-btn', 'pause', null, { 'data-act': 'pause' })
    const ppCur = h('div.pp-cur')
    const ppNext = h('div.pp-next')
    const ppNotes = h('div.pp-notes')
    const pp = h('div.pp', { hidden: true }, [
      h('header.pp-head', {}, [
        h('div.pp-time', {}, [timer, pauseBtn, btn('pp-btn', 'reset', null, { title: t(S.reset), 'aria-label': t(S.reset), 'data-act': 'reset' })]),
        ppCount,
        h('div.pp-right', {}, [
          now,
          btn('pp-btn', 'minus', null, { title: t(S.notesSmaller), 'aria-label': t(S.notesSmaller), 'data-act': 'notes-' }),
          btn('pp-btn', 'plus', null, { title: t(S.notesBigger), 'aria-label': t(S.notesBigger), 'data-act': 'notes+' }),
          btn('pp-btn.pp-close', 'presenter', t(S.presenter), { 'aria-pressed': 'true', 'data-act': 'presenter' }),
          btn('pp-btn', 'x', null, { title: t(S.exitTip), 'aria-label': t(S.exit), 'data-act': 'exit' }),
        ]),
      ]),
      h('div.pp-main', {}, [
        h('section.pp-curwrap', {}, [ppCur]),
        h('aside.pp-side', {}, [
          h('div.pp-label', { text: t(S.nextUp) }),
          h('div.pp-nextwrap', {}, [ppNext]),
          h('div.pp-label', { text: t(S.notes) }),
          ppNotes,
        ]),
      ]),
    ])
    root.append(stage, hud, followPill, pp)
    return { root, stage, slot, end, counter, hud, followPill, pp, timer, now, ppCount, pauseBtn, ppCur, ppNext, ppNotes }
  }

  function render() {
    if (!st) return
    const n = slides().length
    st.idx = Math.max(0, Math.min(st.idx, n - 1))
    const d = st.dom
    const atEnd = st.atEnd
    d.end.hidden = !atEnd
    d.slot.hidden = atEnd
    if (!atEnd) show(d.slot, st.idx)
    d.counter.textContent = tf(S.of, { n: st.idx + 1, total: n })
    d.root.classList.toggle('is-follow', !!st.follow)
    d.followPill.hidden = !st.follow
    if (st.follow) {
      d.followPill.replaceChildren(
        h('span.pv-dot'),
        h('span', { text: `${t(S.following)} · ${st.follow.name}` }),
        btn('pv-pill-btn', null, t(S.stopFollow), { 'data-act': 'exit' }),
      )
    }
    if (st.presenter) renderPresenter()
  }

  function renderPresenter() {
    const d = st.dom
    d.pp.hidden = !st.presenter
    d.root.classList.toggle('has-presenter', st.presenter)
    if (!st.presenter) return
    const n = slides().length
    d.ppCount.textContent = tf(S.of, { n: st.idx + 1, total: n })
    show(d.ppCur, st.idx)
    if (st.idx + 1 < n) show(d.ppNext, st.idx + 1)
    else d.ppNext.replaceChildren(h('div.pp-nonext', { text: t(S.end) }))
    const notes = slides()[st.idx]?.notes ?? ''
    d.ppNotes.textContent = notes || t(S.noNotes)
    d.ppNotes.classList.toggle('is-empty', !notes)
    d.ppNotes.style.fontSize = `${st.notesSize}px`
    tick()
  }

  function tick() {
    if (!st) return
    const d = st.dom
    const elapsed = (st.paused ?? Date.now()) - st.started
    d.timer.textContent = clock(elapsed)
    d.timer.classList.toggle('is-paused', st.paused != null)
    d.pauseBtn.innerHTML = icon(st.paused != null ? 'play' : 'pause')
    d.pauseBtn.title = t(st.paused != null ? S.resume : S.pause)
    d.pauseBtn.setAttribute('aria-label', d.pauseBtn.title)
    const dt = new Date()
    d.now.textContent = `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`
  }

  function relayout() {
    if (!st) return
    for (const box of [st.dom.slot, st.dom.ppCur, st.dom.ppNext]) {
      const el = box.firstElementChild
      if (el?.classList.contains('sl')) placeSlide(box, el, aspect())
    }
  }

  function go(i, { fromRemote = false } = {}) {
    if (!st) return
    const n = slides().length
    if (st.follow && !fromRemote) return
    if (i >= n) {
      // 最后一页再往后：黑底的结束页
      st.atEnd = true
      render()
      return
    }
    st.atEnd = false
    st.idx = Math.max(0, i)
    render()
    if (!st.follow) ctx.onMove(st.idx, true)
  }

  function onKey(e) {
    if (!st) return
    const k = e.key
    if (e.metaKey || e.ctrlKey || e.altKey) return
    let used = true
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || k === ' ' || k === 'Enter' || k === 'n' || k === 'N') go(st.atEnd ? st.idx + 1 : st.idx + 1)
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || k === 'Backspace' || k === 'p' || k === 'P') {
      if (st.atEnd) {
        st.atEnd = false
        render()
      } else go(st.idx - 1)
    } else if (k === 'Home') go(0)
    else if (k === 'End') go(slides().length - 1)
    else if (k === 's' || k === 'S') togglePresenter()
    else if (k === 'Escape') stop()
    else used = false
    if (used) {
      e.preventDefault()
      e.stopPropagation()
    }
    wake()
  }

  function togglePresenter() {
    if (!st) return
    st.presenter = !st.presenter
    st.dom.pp.hidden = !st.presenter
    st.dom.root.classList.toggle('has-presenter', st.presenter)
    if (st.presenter) renderPresenter()
    else render()
  }

  // 鼠标动一下才出控制条，2 秒后藏起来
  function wake() {
    if (!st) return
    st.dom.root.classList.add('is-awake')
    clearTimeout(st.hudTimer)
    st.hudTimer = setTimeout(() => st?.dom.root.classList.remove('is-awake'), 2200)
  }

  function onClick(e) {
    if (!st) return
    const act = e.target.closest('[data-act]')?.dataset.act
    if (act) {
      e.stopPropagation()
      if (act === 'prev') go(st.idx - 1)
      else if (act === 'next') go(st.idx + 1)
      else if (act === 'presenter') togglePresenter()
      else if (act === 'exit') stop()
      else if (act === 'pause') {
        if (st.paused != null) {
          st.started += Date.now() - st.paused
          st.paused = null
        } else st.paused = Date.now()
        tick()
      } else if (act === 'reset') {
        st.started = Date.now()
        if (st.paused != null) st.paused = st.started
        tick()
      } else if (act === 'notes+' || act === 'notes-') {
        st.notesSize = Math.max(14, Math.min(40, st.notesSize + (act === 'notes+' ? 2 : -2)))
        st.dom.ppNotes.style.fontSize = `${st.notesSize}px`
      }
      return
    }
    // 点画面翻到下一页（演讲者视图里点当前页也一样）
    if (e.target.closest('.pv-stage, .pp-curwrap') && !e.target.closest('a')) {
      if (st.atEnd) stop()
      else go(st.idx + 1)
    }
  }

  function onFs() {
    if (st && st.fs && !document.fullscreenElement) stop()
  }

  function start(idx, opts = {}) {
    if (st) stop({ silent: true })
    const dom = build()
    document.body.appendChild(dom.root)
    st = {
      dom,
      idx,
      presenter: false,
      atEnd: false,
      started: Date.now(),
      paused: null,
      notesSize: 22,
      follow: opts.follow ?? null,
      fs: false,
      hudTimer: 0,
      clock: setInterval(() => st?.presenter && tick(), 1000),
    }
    dom.root.addEventListener('click', onClick)
    dom.root.addEventListener('pointermove', wake)
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('fullscreenchange', onFs)
    ro = new ResizeObserver(relayout)
    ro.observe(dom.root)
    render()
    dom.root.focus({ preventScroll: true })
    wake()
    // 能全屏就全屏（iframe 带 allow="fullscreen"）；不行就是页面里的覆盖层
    if (!opts.noFullscreen && dom.root.requestFullscreen) {
      dom.root.requestFullscreen({ navigationUI: 'hide' }).then(
        () => st && (st.fs = true),
        () => {},
      )
    }
    if (!st.follow) ctx.onMove(st.idx, true)
  }

  function stop({ silent = false } = {}) {
    if (!st) return
    const s = st
    st = null
    clearInterval(s.clock)
    clearTimeout(s.hudTimer)
    document.removeEventListener('keydown', onKey, true)
    document.removeEventListener('fullscreenchange', onFs)
    ro?.disconnect()
    ro = null
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    s.dom.root.remove()
    if (!silent) ctx.onEnd(s.idx, !!s.follow)
  }

  return {
    start,
    stop,
    get active() {
      return !!st
    },
    get following() {
      return st?.follow ?? null
    },
    get index() {
      return st?.idx ?? -1
    },
    /** 跟随时别人翻页了 */
    remoteGo(i) {
      if (st?.follow) go(i, { fromRemote: true })
    },
    /** 内容变了（别人改了）：重画 */
    refresh() {
      if (st) render()
    },
    relang() {
      if (!st) return
      const s = st
      const dom = build()
      s.dom.root.replaceWith(dom.root)
      dom.root.addEventListener('click', onClick)
      dom.root.addEventListener('pointermove', wake)
      ro?.disconnect()
      ro = new ResizeObserver(relayout)
      ro.observe(dom.root)
      s.dom = dom
      render()
    },
  }
}
