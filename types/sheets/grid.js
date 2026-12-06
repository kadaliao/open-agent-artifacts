// 表格的网格视图：虚拟化（只画看得见的行列，行列多少都一样快），冻结行列（四个窗格），表头，网格线，
// 合并的格子，文字溢出到右边的空格子，叠加层（选区、正在编辑的公式引用的格子、别人的选区、刚被别人改过的格子）。
//
// 结构：滚动容器里一个和整张表一样大的垫子撑出滚动条，垫子里一个 sticky 的视口贴在左上角；视口里的格子按
// 滚动位置平移（每个窗格一层，改一次 transform），滚动时只补上新露出来的格子。
// 数据和事件都交给 api（app.js）：这里只管画和把鼠标位置换成行列。

import { colName } from './formula.js'

const HH = 26 // 列表头高
const OVERSCAN = 3 // 视口外多画几行几列，快速滚动时不露白

export class Grid {
  /**
   * api：
   *   dims() → { nrows, ncols, colWidth(c), rowHeight(r), fr, fc }
   *   cell(r, c) → null | { text, kind, cls, css, align, wrap, bg（有底色） }
   *   blocks(r, c) → 这一格挡不挡左边溢出来的文字（有内容、有底色、合并）
   *   merges() → [{ r1, c1, r2, c2 }]
   *   overlays() → [{ r1, c1, r2, c2, cls, color?, label? }]
   *   headerState(axis, i) → '' | 'sel' | 'all'
   *   pointer(kind, hit, ev)：kind = 'down' | 'move' | 'up' | 'dbl' | 'context'
   */
  constructor(root, api) {
    this.api = api
    this.root = root
    root.classList.add('g')
    root.innerHTML = `
      <div class="g-scroll">
        <div class="g-spacer">
          <div class="g-view">
            ${['main', 'top', 'left', 'corner'].map((p) => `<div class="g-pane g-${p}"><div class="g-layer"><div class="g-lines"></div><div class="g-cells"></div><div class="g-ov"></div></div></div>`).join('')}
            ${['cm', 'cf', 'rm', 'rf'].map((p) => `<div class="g-hdr g-hdr-${p}"><div class="g-layer"></div></div>`).join('')}
            <div class="g-selall" aria-hidden="true"></div>
            <div class="g-fz g-fz-v"></div><div class="g-fz g-fz-h"></div>
            <div class="g-guide" hidden></div>
          </div>
        </div>
      </div>`
    this.scroller = root.querySelector('.g-scroll')
    this.spacer = root.querySelector('.g-spacer')
    this.view = root.querySelector('.g-view')
    this.guide = root.querySelector('.g-guide')
    this.panes = {}
    for (const p of ['main', 'top', 'left', 'corner']) {
      const el = root.querySelector('.g-' + p)
      this.panes[p] = {
        name: p,
        el,
        layer: el.querySelector('.g-layer'),
        lines: el.querySelector('.g-lines'),
        cellsEl: el.querySelector('.g-cells'),
        ov: el.querySelector('.g-ov'),
        cells: new Map(),
        vlines: [],
        hlines: [],
        ovs: [],
      }
    }
    this.hdrs = {}
    for (const p of ['cm', 'cf', 'rm', 'rf']) {
      const el = root.querySelector('.g-hdr-' + p)
      this.hdrs[p] = { el, layer: el.querySelector('.g-layer'), items: new Map() }
    }
    this.fzV = root.querySelector('.g-fz-v')
    this.fzH = root.querySelector('.g-fz-h')
    this.W = 0
    this.H = 0
    this.sx = 0
    this.sy = 0
    this.colX = new Float64Array(1)
    this.rowY = new Float64Array(1)
    this.HW = 46
    this.dirty = true
    this.raf = 0

    this.scroller.addEventListener('scroll', () => {
      this.sx = this.scroller.scrollLeft
      this.sy = this.scroller.scrollTop
      this.paint()
    })
    new ResizeObserver(() => this.measure()).observe(this.scroller)
    this.view.addEventListener('pointerdown', (e) => this.onDown(e))
    this.view.addEventListener('dblclick', (e) => {
      const h = this.hit(e.clientX, e.clientY)
      if (h) api.pointer('dbl', h, e)
    })
    this.view.addEventListener('contextmenu', (e) => {
      const h = this.hit(e.clientX, e.clientY)
      if (h) api.pointer('context', h, e)
    })
    this.view.addEventListener('pointermove', (e) => {
      if (this.dragging) return
      const h = this.hit(e.clientX, e.clientY)
      this.view.style.cursor = h?.resize ? (h.resize.axis === 'col' ? 'col-resize' : 'row-resize') : h?.fill ? 'crosshair' : ''
    })
  }

  // ---------- 几何 ----------

  /** 表的大小、列宽行高变了：重算前缀和、垫子的大小 */
  layout() {
    const d = this.api.dims()
    this.d = d
    const cx = new Float64Array(d.ncols + 1)
    for (let c = 0; c < d.ncols; c++) cx[c + 1] = cx[c] + d.colWidth(c)
    const ry = new Float64Array(d.nrows + 1)
    for (let r = 0; r < d.nrows; r++) ry[r + 1] = ry[r] + d.rowHeight(r)
    this.colX = cx
    this.rowY = ry
    this.fr = Math.min(d.fr, d.nrows)
    this.fc = Math.min(d.fc, d.ncols)
    this.FW = cx[this.fc]
    this.FH = ry[this.fr]
    this.HW = Math.max(46, 18 + 8 * String(d.nrows).length)
    this.spacer.style.width = this.HW + cx[d.ncols] + 'px'
    this.spacer.style.height = HH + ry[d.nrows] + 'px'
    this.place()
    this.dirty = true
    this.paint()
  }

  measure() {
    const W = this.scroller.clientWidth
    const H = this.scroller.clientHeight
    if (W === this.W && H === this.H) return
    this.W = W
    this.H = H
    this.view.style.width = W + 'px'
    this.view.style.height = H + 'px'
    this.place()
    this.paint()
  }

  /** 窗格、表头的位置和大小 */
  place() {
    const { W, H, HW, FW, FH } = this
    const box = (el, x, y, w, h) => {
      el.style.left = x + 'px'
      el.style.top = y + 'px'
      el.style.width = Math.max(0, w) + 'px'
      el.style.height = Math.max(0, h) + 'px'
    }
    box(this.panes.main.el, HW + FW, HH + FH, W - HW - FW, H - HH - FH)
    box(this.panes.top.el, HW + FW, HH, W - HW - FW, FH)
    box(this.panes.left.el, HW, HH + FH, FW, H - HH - FH)
    box(this.panes.corner.el, HW, HH, FW, FH)
    box(this.hdrs.cm.el, HW + FW, 0, W - HW - FW, HH)
    box(this.hdrs.cf.el, HW, 0, FW, HH)
    box(this.hdrs.rm.el, 0, HH + FH, HW, H - HH - FH)
    box(this.hdrs.rf.el, 0, HH, HW, FH)
    box(this.root.querySelector('.g-selall'), 0, 0, HW, HH)
    this.fzV.hidden = !this.fc
    this.fzH.hidden = !this.fr
    box(this.fzV, HW + FW - 2, 0, 2, H)
    box(this.fzH, 0, HH + FH - 2, W, 2)
  }

  colAt(x) {
    return bsearch(this.colX, x)
  }
  rowAt(y) {
    return bsearch(this.rowY, y)
  }

  /** 视口坐标 → 表里的坐标（考虑冻结和滚动） */
  toSheetX(vx) {
    const x = vx - this.HW
    return x < this.FW ? x : x + this.sx
  }
  toSheetY(vy) {
    const y = vy - HH
    return y < this.FH ? y : y + this.sy
  }

  /** 格子在视口里的位置（合并的格子按整块） */
  cellRect(r, c, m) {
    const r2 = m ? m.r2 : r
    const c2 = m ? m.c2 : c
    const x = this.HW + this.colX[c] - (c >= this.fc ? this.sx : 0)
    const y = HH + this.rowY[r] - (r >= this.fr ? this.sy : 0)
    return { x, y, w: this.colX[c2 + 1] - this.colX[c], h: this.rowY[r2 + 1] - this.rowY[r] }
  }

  /** 滚到 (r, c) 看得见 */
  reveal(r, c) {
    if (!this.d) return
    const mainW = this.W - this.HW - this.FW
    const mainH = this.H - HH - this.FH
    if (c >= this.fc && c < this.d.ncols) {
      const x0 = this.colX[c] - this.FW
      const x1 = this.colX[c + 1] - this.FW
      if (x0 < this.sx) this.scroller.scrollLeft = x0
      else if (x1 > this.sx + mainW) this.scroller.scrollLeft = Math.min(x0, x1 - mainW + 1)
    }
    if (r >= this.fr && r < this.d.nrows) {
      const y0 = this.rowY[r] - this.FH
      const y1 = this.rowY[r + 1] - this.FH
      if (y0 < this.sy) this.scroller.scrollTop = y0
      else if (y1 > this.sy + mainH) this.scroller.scrollTop = Math.min(y0, y1 - mainH + 1)
    }
    this.sx = this.scroller.scrollLeft
    this.sy = this.scroller.scrollTop
    this.paint()
  }

  /** 看得见的行数（翻页用） */
  pageRows() {
    return Math.max(1, Math.floor((this.H - HH - this.FH) / 25) - 1)
  }

  /** 鼠标位置 → { area: 'cell' | 'col' | 'row' | 'all', r, c, resize?, fill? } */
  hit(cx, cy) {
    if (!this.d) return null
    const b = this.view.getBoundingClientRect()
    const vx = cx - b.left
    const vy = cy - b.top
    if (vx < 0 || vy < 0 || vx > this.W || vy > this.H) return null
    const x = this.toSheetX(vx)
    const y = this.toSheetY(vy)
    const c = Math.min(this.colAt(Math.max(0, x)), this.d.ncols - 1)
    const r = Math.min(this.rowAt(Math.max(0, y)), this.d.nrows - 1)
    if (vx < this.HW && vy < HH) return { area: 'all', r: 0, c: 0 }
    if (vy < HH) {
      // 列边界附近：拖动改列宽
      const right = this.colX[c + 1]
      const left = this.colX[c]
      if (Math.abs(x - right) <= 4) return { area: 'col', r, c, resize: { axis: 'col', i: c } }
      if (c > 0 && Math.abs(x - left) <= 4) return { area: 'col', r, c: c - 1, resize: { axis: 'col', i: c - 1 } }
      return { area: 'col', r, c }
    }
    if (vx < this.HW) {
      const bottom = this.rowY[r + 1]
      const top = this.rowY[r]
      if (Math.abs(y - bottom) <= 3) return { area: 'row', r, c, resize: { axis: 'row', i: r } }
      if (r > 0 && Math.abs(y - top) <= 3) return { area: 'row', r: r - 1, c, resize: { axis: 'row', i: r - 1 } }
      return { area: 'row', r, c }
    }
    // 填充柄：选区右下角的小方块
    const fh = this.fillAt
    if (fh) {
      const rc = this.cellRect(fh.r, fh.c)
      const hx = rc.x + rc.w
      const hy = rc.y + rc.h
      if (Math.abs(vx - hx) <= 6 && Math.abs(vy - hy) <= 6) return { area: 'cell', r, c, fill: true, x, y }
    }
    return { area: 'cell', r, c, x, y }
  }

  onDown(e) {
    if (e.button !== 0 && e.button !== undefined) return
    if (e.target.closest('.g-edit, .g-noptr')) return
    const h = this.hit(e.clientX, e.clientY)
    if (!h) return
    if (h.resize) return this.startResize(h.resize, e)
    this.api.pointer('down', h, e)
    this.dragging = true
    const id = e.pointerId
    try {
      this.view.setPointerCapture(id)
    } catch {
      /* 合成的事件没有 pointerId */
    }
    let last = { x: e.clientX, y: e.clientY }
    let auto = 0
    const tick = () => {
      // 拖到边上时自动滚动
      const b = this.view.getBoundingClientRect()
      const dx = last.x < b.left + this.HW + this.FW ? -1 : last.x > b.right - 10 ? 1 : 0
      const dy = last.y < b.top + HH + this.FH ? -1 : last.y > b.bottom - 10 ? 1 : 0
      if ((dx && this.sx + dx >= 0) || (dy && this.sy + dy >= 0)) {
        this.scroller.scrollLeft += dx * 24
        this.scroller.scrollTop += dy * 24
        const hh = this.hit(Math.min(Math.max(last.x, b.left + 1), b.right - 2), Math.min(Math.max(last.y, b.top + 1), b.bottom - 2))
        if (hh) this.api.pointer('move', hh, { clientX: last.x, clientY: last.y, shiftKey: true })
      }
      auto = requestAnimationFrame(tick)
    }
    const move = (ev) => {
      last = { x: ev.clientX, y: ev.clientY }
      const b = this.view.getBoundingClientRect()
      const hh = this.hit(Math.min(Math.max(ev.clientX, b.left + 1), b.right - 2), Math.min(Math.max(ev.clientY, b.top + 1), b.bottom - 2))
      if (hh) this.api.pointer('move', hh, ev)
      if (!auto) auto = requestAnimationFrame(tick)
    }
    const up = (ev) => {
      this.dragging = false
      cancelAnimationFrame(auto)
      this.view.removeEventListener('pointermove', move)
      this.view.removeEventListener('pointerup', up)
      this.view.removeEventListener('pointercancel', up)
      const b = this.view.getBoundingClientRect()
      const hh = this.hit(Math.min(Math.max(ev.clientX, b.left + 1), b.right - 2), Math.min(Math.max(ev.clientY, b.top + 1), b.bottom - 2))
      this.api.pointer('up', hh ?? h, ev)
    }
    this.view.addEventListener('pointermove', move)
    this.view.addEventListener('pointerup', up)
    this.view.addEventListener('pointercancel', up)
  }

  startResize(rs, e) {
    if (!this.api.canResize?.()) return
    e.preventDefault()
    const isCol = rs.axis === 'col'
    const start = isCol ? e.clientX : e.clientY
    const base = isCol ? this.colX[rs.i + 1] - this.colX[rs.i] : this.rowY[rs.i + 1] - this.rowY[rs.i]
    const min = isCol ? 24 : 16
    let size = base
    const g = this.guide
    g.hidden = false
    g.className = 'g-guide g-guide-' + rs.axis
    const show = () => {
      const r = this.cellRect(isCol ? 0 : rs.i, isCol ? rs.i : 0)
      if (isCol) {
        g.style.left = r.x + size - 1 + 'px'
        g.style.top = '0px'
        g.style.height = this.H + 'px'
        g.style.width = '2px'
      } else {
        g.style.top = r.y + size - 1 + 'px'
        g.style.left = '0px'
        g.style.width = this.W + 'px'
        g.style.height = '2px'
      }
    }
    show()
    const move = (ev) => {
      size = Math.max(min, Math.round(base + (isCol ? ev.clientX : ev.clientY) - start))
      show()
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      g.hidden = true
      if (size !== base) this.api.resized(rs.axis, rs.i, size)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // ---------- 画 ----------

  /** 内容变了：下一次画时所有看得见的格子都重新比对 */
  invalidate() {
    this.dirty = true
    this.paint()
  }

  paint() {
    if (!this.d || !this.W) return
    const { sx, sy, FW, FH } = this
    const tx = -(FW + sx)
    const ty = -(FH + sy)
    this.panes.main.layer.style.transform = `translate(${tx}px, ${ty}px)`
    this.panes.top.layer.style.transform = `translate(${tx}px, 0)`
    this.panes.left.layer.style.transform = `translate(0, ${ty}px)`
    this.hdrs.cm.layer.style.transform = `translate(${tx}px, 0)`
    this.hdrs.rm.layer.style.transform = `translate(0, ${ty}px)`
    const mainW = this.W - this.HW - FW
    const mainH = this.H - HH - FH
    // 看得见的行列（含多画的）
    const c0 = Math.max(this.fc, this.colAt(FW + sx) - OVERSCAN)
    const c1 = Math.min(this.d.ncols - 1, this.colAt(FW + sx + mainW) + OVERSCAN)
    const r0 = Math.max(this.fr, this.rowAt(FH + sy) - OVERSCAN)
    const r1 = Math.min(this.d.nrows - 1, this.rowAt(FH + sy + mainH) + OVERSCAN)
    const merges = this.api.merges()
    const force = this.dirty
    this.dirty = false
    this.paintPane(this.panes.main, r0, r1, c0, c1, merges, force)
    this.paintPane(this.panes.top, 0, this.fr - 1, c0, c1, merges, force)
    this.paintPane(this.panes.left, r0, r1, 0, this.fc - 1, merges, force)
    this.paintPane(this.panes.corner, 0, this.fr - 1, 0, this.fc - 1, merges, force)
    this.paintHdr(this.hdrs.cm, 'col', c0, c1)
    this.paintHdr(this.hdrs.cf, 'col', 0, this.fc - 1)
    this.paintHdr(this.hdrs.rm, 'row', r0, r1)
    this.paintHdr(this.hdrs.rf, 'row', 0, this.fr - 1)
    this.paintOverlays()
  }

  paintPane(p, r0, r1, c0, c1, merges, force) {
    const live = new Set()
    if (r1 >= r0 && c1 >= c0) {
      const { colX, rowY } = this
      // 网格线
      let k = 0
      for (let c = c0; c <= c1; c++) {
        const el = p.vlines[k] ?? p.lines.appendChild(Object.assign(document.createElement('div'), { className: 'g-vl' }))
        p.vlines[k++] = el
        setBox(el, colX[c + 1] - 1, rowY[r0], 1, rowY[r1 + 1] - rowY[r0])
      }
      for (let i = k; i < p.vlines.length; i++) p.vlines[i].style.display = 'none'
      for (let i = 0; i < k; i++) p.vlines[i].style.display = ''
      k = 0
      for (let r = r0; r <= r1; r++) {
        const el = p.hlines[k] ?? p.lines.appendChild(Object.assign(document.createElement('div'), { className: 'g-hl' }))
        p.hlines[k++] = el
        setBox(el, colX[c0], rowY[r + 1] - 1, colX[c1 + 1] - colX[c0], 1)
      }
      for (let i = k; i < p.hlines.length; i++) p.hlines[i].style.display = 'none'
      for (let i = 0; i < k; i++) p.hlines[i].style.display = ''
      // 合并：盖住的格子不画，左上角那格按整块画（左上角在窗格外也要画）
      const covered = new Set()
      const anchors = []
      for (const m of merges) {
        if (m.r2 < r0 || m.r1 > r1 || m.c2 < c0 || m.c1 > c1) continue
        for (let r = Math.max(m.r1, r0); r <= Math.min(m.r2, r1); r++) for (let c = Math.max(m.c1, c0); c <= Math.min(m.c2, c1); c++) covered.add(r * 1024 + c)
        anchors.push(m)
      }
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          if (covered.size && covered.has(r * 1024 + c)) continue
          const info = this.api.cell(r, c)
          if (!info) continue
          const key = r * 1024 + c
          live.add(key)
          let w = colX[c + 1] - colX[c]
          let over = 0
          // 左对齐、不换行的文字溢出到右边的空格子（只伸到放得下为止）
          if (info.kind === 'text' && info.align === 'left' && !info.wrap && info.text.length * 4 > w - 12) {
            const need = textWidth(info.text, info.bold) + 14
            let k2 = c + 1
            const lim = Math.min(this.d.ncols - 1, c1 + 8)
            while (w < need && k2 <= lim && !this.api.blocks(r, k2) && !(covered.size && covered.has(r * 1024 + k2))) {
              w += colX[k2 + 1] - colX[k2]
              k2++
              over++
            }
          }
          this.putCell(p, key, info, colX[c], rowY[r], w, rowY[r + 1] - rowY[r], over, force)
        }
      }
      for (const m of anchors) {
        const info = this.api.cell(m.r1, m.c1) ?? { text: '', kind: 'empty', cls: '', css: '', align: 'left' }
        const key = m.r1 * 1024 + m.c1
        live.add(key)
        this.putCell(p, key, info, colX[m.c1], rowY[m.r1], colX[m.c2 + 1] - colX[m.c1], rowY[m.r2 + 1] - rowY[m.r1], 0, force, true)
      }
    } else {
      for (const el of [...p.vlines, ...p.hlines]) el.style.display = 'none'
    }
    for (const [key, el] of p.cells)
      if (!live.has(key)) {
        el.remove()
        p.cells.delete(key)
      }
  }

  putCell(p, key, info, x, y, w, h, over, force, merged = false) {
    let el = p.cells.get(key)
    const sig = info.text + '\u0001' + info.cls + '\u0001' + info.css + '\u0001' + x + ',' + y + ',' + w + ',' + h + '\u0001' + over + (merged ? 'm' : '')
    if (el && el._sig === sig) return
    if (!el) {
      el = document.createElement('div')
      el.appendChild(document.createElement('span'))
      p.cellsEl.appendChild(el)
      p.cells.set(key, el)
    }
    el._sig = sig
    const r = Math.floor(key / 1024)
    const c = key % 1024
    el.className = 'g-c ' + info.cls + (over ? ' g-over' : '') + (merged ? ' g-merged' : '') + (info.bg ? ' g-fill' : '')
    el.dataset.a = colName(c) + (r + 1)
    el.style.cssText = info.css
    // 有底色、合并、溢出的格子盖住里面的网格线；普通格子露出右边和下边的线
    const cover = info.bg || merged || over
    setBox(el, x, y, cover ? w - (merged || over ? 1 : 0) : w - 1, cover ? h - (merged || over ? 1 : 0) : h - 1)
    el.firstChild.textContent = info.text
  }

  paintHdr(hd, axis, a, b) {
    const live = new Set()
    const { colX, rowY } = this
    for (let i = a; i <= b; i++) {
      live.add(i)
      let el = hd.items.get(i)
      if (!el) {
        el = document.createElement('div')
        el.className = 'g-h'
        hd.layer.appendChild(el)
        hd.items.set(i, el)
      }
      const st = this.api.headerState(axis, i)
      const cls = 'g-h' + (st ? ' g-h-' + st : '')
      if (el.className !== cls) el.className = cls
      const label = axis === 'col' ? colName(i) : String(i + 1)
      if (el.textContent !== label) el.textContent = label
      if (axis === 'col') setBox(el, colX[i], 0, colX[i + 1] - colX[i], HH)
      else setBox(el, 0, rowY[i], this.HW, rowY[i + 1] - rowY[i])
    }
    for (const [i, el] of hd.items)
      if (!live.has(i)) {
        el.remove()
        hd.items.delete(i)
      }
  }

  /** 叠加层：每个窗格画一遍全部（窗格自己会裁掉露不出来的部分） */
  paintOverlays() {
    const list = this.api.overlays()
    this.fillAt = null
    for (const o of list) if (o.cls.includes('ov-sel') && o.handle) this.fillAt = { r: o.r2, c: o.c2 }
    const { colX, rowY } = this
    for (const p of Object.values(this.panes)) {
      let k = 0
      for (const o of list) {
        if (o.r1 >= this.d.nrows || o.c1 >= this.d.ncols) continue
        const r2 = Math.min(o.r2, this.d.nrows - 1)
        const c2 = Math.min(o.c2, this.d.ncols - 1)
        // 只在这个窗格看得见的部分画
        const inRows = p.name === 'main' || p.name === 'left' ? r2 >= this.fr : o.r1 < this.fr
        const inCols = p.name === 'main' || p.name === 'top' ? c2 >= this.fc : o.c1 < this.fc
        if (!inRows || !inCols) continue
        let el = p.ovs[k]
        if (!el) {
          el = p.ov.appendChild(document.createElement('div'))
          p.ovs[k] = el
        }
        k++
        if (el.className !== 'g-o ' + o.cls) el.className = 'g-o ' + o.cls
        el.style.display = ''
        setBox(el, colX[o.c1], rowY[o.r1], colX[c2 + 1] - colX[o.c1], rowY[r2 + 1] - rowY[o.r1])
        el.style.setProperty('--oc', o.color ?? '')
        if (o.label) el.dataset.label = o.label
        else delete el.dataset.label
        el.classList.toggle('g-o-handle', !!o.handle)
      }
      for (let i = k; i < p.ovs.length; i++) p.ovs[i].style.display = 'none'
    }
  }
}

let measureCtx = null
let measureFont = ''
const widths = new Map()
/** 文字画出来多宽（13px 系统字体；结果缓存） */
export function textWidth(text, bold = false) {
  const key = (bold ? 'b' : '') + text
  let w = widths.get(key)
  if (w !== undefined) return w
  if (!measureCtx) {
    measureCtx = document.createElement('canvas').getContext('2d')
    measureFont = getComputedStyle(document.documentElement).getPropertyValue('--font').trim() || 'system-ui'
  }
  if (!measureCtx) return text.length * 8
  const font = `${bold ? '600 ' : ''}13px ${measureFont}`
  if (measureCtx.font !== font) measureCtx.font = font
  w = measureCtx.measureText(text).width
  if (widths.size > 5000) widths.clear()
  widths.set(key, w)
  return w
}

function setBox(el, x, y, w, h) {
  const s = el.style
  s.left = x + 'px'
  s.top = y + 'px'
  s.width = Math.max(0, w) + 'px'
  s.height = Math.max(0, h) + 'px'
}

/** 前缀和数组里 x 落在第几段 */
function bsearch(a, x) {
  let lo = 0
  let hi = a.length - 2
  if (hi < 0) return 0
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (a[mid] <= x) lo = mid
    else hi = mid - 1
  }
  return lo
}

export const HEADER_HEIGHT = HH
