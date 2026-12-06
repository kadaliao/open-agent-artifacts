// 白板的几何（纯函数，单元测试见 packages/type-kit/test/whiteboard-geom.test.js）：
// 矩形运算、命中、框选、连线的端点和路径（直线 / 折线）、改大小、对齐和均匀分布、吸附、视口（适合全部、按点缩放）。
// 矩形一律 { x, y, w, h }，点是 [x, y]，都是画布坐标。

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

export const rect = (x, y, w, h) => ({ x, y, w, h })

export const center = (r) => [r.x + r.w / 2, r.y + r.h / 2]

/** 两点或任意多点围成的矩形 */
export function rectFromPoints(pts) {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const [x, y] of pts) {
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (x > x1) x1 = x
    if (y > y1) y1 = y
  }
  if (x0 === Infinity) return null
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** 并集；空列表给 null */
export function union(rects) {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const r of rects) {
    if (!r) continue
    if (r.x < x0) x0 = r.x
    if (r.y < y0) y0 = r.y
    if (r.x + r.w > x1) x1 = r.x + r.w
    if (r.y + r.h > y1) y1 = r.y + r.h
  }
  if (x0 === Infinity) return null
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

export const inflate = (r, d) => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d })

export const intersects = (a, b) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h

/** outer 完全包住 inner（边重合也算） */
export const containsRect = (outer, inner) =>
  inner.x >= outer.x - 1e-6 &&
  inner.y >= outer.y - 1e-6 &&
  inner.x + inner.w <= outer.x + outer.w + 1e-6 &&
  inner.y + inner.h <= outer.y + outer.h + 1e-6

export const containsPoint = (r, [x, y]) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h

/** 点到线段的距离 */
export function distToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0
  t = clamp(t, 0, 1)
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

export function distToPolyline(p, pts) {
  let d = Infinity
  for (let i = 1; i < pts.length; i++) d = Math.min(d, distToSegment(p, pts[i - 1], pts[i]))
  return d
}

function segmentsCross(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]))
  const o1 = o(a, b, c)
  const o2 = o(a, b, d)
  const o3 = o(c, d, a)
  const o4 = o(c, d, b)
  if (o1 !== o2 && o3 !== o4) return true
  const on = (p, q, r) => Math.min(p[0], r[0]) <= q[0] && q[0] <= Math.max(p[0], r[0]) && Math.min(p[1], r[1]) <= q[1] && q[1] <= Math.max(p[1], r[1])
  return (o1 === 0 && on(a, c, b)) || (o2 === 0 && on(a, d, b)) || (o3 === 0 && on(c, a, d)) || (o4 === 0 && on(c, b, d))
}

/** 线段碰到矩形（端点在里面也算） */
export function segmentIntersectsRect(a, b, r) {
  if (containsPoint(r, a) || containsPoint(r, b)) return true
  const c = [
    [r.x, r.y],
    [r.x + r.w, r.y],
    [r.x + r.w, r.y + r.h],
    [r.x, r.y + r.h],
  ]
  for (let i = 0; i < 4; i++) if (segmentsCross(a, b, c[i], c[(i + 1) % 4])) return true
  return false
}

export function polylineIntersectsRect(pts, r) {
  if (pts.length === 1) return containsPoint(r, pts[0])
  for (let i = 1; i < pts.length; i++) if (segmentIntersectsRect(pts[i - 1], pts[i], r)) return true
  return false
}

// ---------- 形状的轮廓 ----------

/** 点在形状里（tol：往外放宽多少） */
export function insideShape(shape, r, [x, y], tol = 0) {
  const [cx, cy] = center(r)
  const hw = r.w / 2 + tol
  const hh = r.h / 2 + tol
  if (hw <= 0 || hh <= 0) return false
  const dx = Math.abs(x - cx) / hw
  const dy = Math.abs(y - cy) / hh
  if (shape === 'ellipse') return dx * dx + dy * dy <= 1
  if (shape === 'diamond') return dx + dy <= 1
  return dx <= 1 && dy <= 1
}

/** 从形状中心朝 toward 的射线和轮廓的交点，再往外让出 gap */
export function outlinePoint(shape, r, toward, gap = 0) {
  const [cx, cy] = center(r)
  const dx = toward[0] - cx
  const dy = toward[1] - cy
  const len = Math.hypot(dx, dy)
  if (len < 1e-9) return [cx, cy]
  const hw = Math.max(r.w / 2, 1e-9)
  const hh = Math.max(r.h / 2, 1e-9)
  let t
  if (shape === 'ellipse') t = 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2)
  else if (shape === 'diamond') t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh)
  else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity)
  return [cx + dx * t + (dx / len) * gap, cy + dy * t + (dy / len) * gap]
}

// ---------- 连线 ----------

/** 折线的总长和沿线某个比例处的点 */
export function pointAlong(pts, frac = 0.5) {
  let total = 0
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  let want = total * frac
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    if (want <= seg || i === pts.length - 1) {
      const t = seg ? clamp(want / seg, 0, 1) : 0
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]
    }
    want -= seg
  }
  return pts[0] ? [...pts[0]] : [0, 0]
}

/**
 * 连线的路径。a、b 是两端：绑着元素的 { rect, shape }，或者一个点 { point: [x, y] }。
 * route：'straight'（直线，从中心连向中心、停在轮廓外 gap）或 'elbow'（折线，从相对的两条边的中点出、进）。
 * 返回 { pts, mid }：pts 至少两个点（起点、终点），mid 是标签放的位置（沿线一半）。
 */
export function routeArrow(a, b, route = 'straight', gap = 4) {
  const anchor = (e) => (e.rect ? center(e.rect) : e.point)
  const ca = anchor(a)
  const cb = anchor(b)
  if (route === 'elbow') {
    const ra = a.rect ?? { x: a.point[0], y: a.point[1], w: 0, h: 0 }
    const rb = b.rect ?? { x: b.point[0], y: b.point[1], w: 0, h: 0 }
    const gapX = Math.max(rb.x - (ra.x + ra.w), ra.x - (rb.x + rb.w))
    const gapY = Math.max(rb.y - (ra.y + ra.h), ra.y - (rb.y + rb.h))
    if (gapX > 0 || gapY > 0) {
      const ga = a.rect ? gap : 0
      const gb = b.rect ? gap : 0
      let pts
      if (gapX >= gapY) {
        const dir = cb[0] >= ca[0] ? 1 : -1
        const s = [dir > 0 ? ra.x + ra.w + ga : ra.x - ga, ca[1]]
        const e = [dir > 0 ? rb.x - gb : rb.x + rb.w + gb, cb[1]]
        const mx = (s[0] + e[0]) / 2
        pts = Math.abs(s[1] - e[1]) < 0.5 ? [s, [e[0], s[1]]] : [s, [mx, s[1]], [mx, e[1]], e]
      } else {
        const dir = cb[1] >= ca[1] ? 1 : -1
        const s = [ca[0], dir > 0 ? ra.y + ra.h + ga : ra.y - ga]
        const e = [cb[0], dir > 0 ? rb.y - gb : rb.y + rb.h + gb]
        const my = (s[1] + e[1]) / 2
        pts = Math.abs(s[0] - e[0]) < 0.5 ? [s, [s[0], e[1]]] : [s, [s[0], my], [e[0], my], e]
      }
      return { pts, mid: pointAlong(pts, 0.5) }
    }
    // 两个框叠在一起：退回直线
  }
  const s = a.rect ? outlinePoint(a.shape, a.rect, cb, gap) : [...a.point]
  const e = b.rect ? outlinePoint(b.shape, b.rect, a.rect ? ca : s, gap) : [...b.point]
  const pts = [s, e]
  return { pts, mid: pointAlong(pts, 0.5) }
}

// ---------- 命中、框选 ----------

/** 分组框能点中的地方：顶上标题那一条，或者四条边附近 */
export const FRAME_HEADER = 40

/**
 * 点中了谁。items 按叠放顺序从下到上：{ id, kind, rect, shape?, pts?, labelRect? }。
 * 分组框只在标题条（高 headerH）和边上能点中（框里的空白处用来框选）。tol 是放宽的距离（画布单位）。
 */
export function hitTest(items, p, tol = 0, headerH = FRAME_HEADER) {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'arrow') {
      if (it.pts && distToPolyline(p, it.pts) <= tol + 3) return it.id
      if (it.labelRect && containsPoint(inflate(it.labelRect, tol), p)) return it.id
      continue
    }
    const r = it.rect
    if (!r) continue
    if (it.kind === 'frame') {
      const header = { x: r.x, y: r.y, w: r.w, h: Math.min(r.h, headerH) }
      if (containsPoint(inflate(header, tol), p)) return it.id
      const outer = inflate(r, tol + 2)
      const inner = inflate(r, -(tol + 2))
      if (containsPoint(outer, p) && !(inner.w > 0 && inner.h > 0 && containsPoint(inner, p))) return it.id
      continue
    }
    if (it.kind === 'shape') {
      if (insideShape(it.shape, r, p, tol)) return it.id
      continue
    }
    if (containsPoint(inflate(r, tol), p)) return it.id
  }
  return null
}

/** 框选：碰到的都选上；分组框要整个框进来才算 */
export function marqueeSelect(items, m) {
  const out = []
  for (const it of items) {
    if (it.kind === 'frame') {
      if (containsRect(m, it.rect)) out.push(it.id)
    } else if (it.kind === 'arrow') {
      if (it.pts && polylineIntersectsRect(it.pts, m)) out.push(it.id)
    } else if (it.rect && intersects(m, it.rect)) out.push(it.id)
  }
  return out
}

/** 分组框“框住了谁”：整个在框里的（箭头除外，它们跟着两端走） */
export function frameContents(frame, items) {
  const out = []
  for (const it of items) {
    if (it.id === frame.id || it.kind === 'arrow' || !it.rect) continue
    if (containsRect(frame.rect, it.rect)) out.push(it.id)
  }
  return out
}

// ---------- 改大小 ----------

export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

/** 手柄在矩形上的位置 */
export function handlePoint(r, h) {
  const x = h.includes('w') ? r.x : h.includes('e') ? r.x + r.w : r.x + r.w / 2
  const y = h.includes('n') ? r.y : h.includes('s') ? r.y + r.h : r.y + r.h / 2
  return [x, y]
}

/**
 * 拖手柄改大小：handle 是 HANDLES 之一，(dx, dy) 是从按下开始的位移。
 * keepRatio：保持宽高比（角上按变化大的那一边，边上另一边绕中心跟着变）。min：最小边长。拖过头会翻到另一边。
 */
export function resizeRect(r, handle, dx, dy, opts = {}) {
  const min = opts.min ?? 8
  let x0 = r.x
  let y0 = r.y
  let x1 = r.x + r.w
  let y1 = r.y + r.h
  if (handle.includes('w')) x0 += dx
  if (handle.includes('e')) x1 += dx
  if (handle.includes('n')) y0 += dy
  if (handle.includes('s')) y1 += dy
  let nx = Math.min(x0, x1)
  let ny = Math.min(y0, y1)
  let nw = Math.abs(x1 - x0)
  let nh = Math.abs(y1 - y0)
  if (opts.keepRatio && r.w > 0 && r.h > 0) {
    const ratio = r.w / r.h
    const corner = handle.length === 2
    if (corner) {
      // 对角固定，拖的那个角到了 (hx, hy)
      const fx = handle.includes('w') ? r.x + r.w : r.x
      const fy = handle.includes('n') ? r.y + r.h : r.y
      const hx = handle.includes('w') ? x0 : x1
      const hy = handle.includes('n') ? y0 : y1
      const s = Math.max(Math.abs(hx - fx) / r.w, Math.abs(hy - fy) / r.h)
      nw = r.w * s
      nh = r.h * s
      nx = hx >= fx ? fx : fx - nw
      ny = hy >= fy ? fy : fy - nh
    } else if (handle === 'e' || handle === 'w') {
      nh = nw / ratio
      ny = r.y + r.h / 2 - nh / 2
    } else {
      nw = nh * ratio
      nx = r.x + r.w / 2 - nw / 2
    }
  }
  if (nw < min) {
    if (handle.includes('w') && x0 <= x1) nx = x1 - min
    nw = min
  }
  if (nh < min) {
    if (handle.includes('n') && y0 <= y1) ny = y1 - min
    nh = min
  }
  return { x: nx, y: ny, w: nw, h: nh }
}

/** 把 from 里的矩形 r 按 from → to 的比例映射过去（多选一起改大小） */
export function scaleRect(r, from, to) {
  const sx = from.w ? to.w / from.w : 1
  const sy = from.h ? to.h / from.h : 1
  return { x: to.x + (r.x - from.x) * sx, y: to.y + (r.y - from.y) * sy, w: r.w * sx, h: r.h * sy }
}

// ---------- 对齐、分布 ----------

/**
 * 对齐：items 是 [{ id, rect }]，mode 是 left | hcenter | right | top | vcenter | bottom。
 * 按所有选中的外框对齐；返回 Map(id → [x, y])（新的左上角）。
 */
export function align(items, mode) {
  const out = new Map()
  const b = union(items.map((i) => i.rect))
  if (!b) return out
  for (const { id, rect: r } of items) {
    let { x, y } = r
    if (mode === 'left') x = b.x
    else if (mode === 'hcenter') x = b.x + b.w / 2 - r.w / 2
    else if (mode === 'right') x = b.x + b.w - r.w
    else if (mode === 'top') y = b.y
    else if (mode === 'vcenter') y = b.y + b.h / 2 - r.h / 2
    else if (mode === 'bottom') y = b.y + b.h - r.h
    out.set(id, [x, y])
  }
  return out
}

/**
 * 均匀分布：axis 是 'h'（横向）或 'v'（纵向）。两头的不动，中间的按顺序排开、间距相等（像 Figma）。
 * 少于 3 个时不动。返回 Map(id → [x, y])。
 */
export function distribute(items, axis) {
  const out = new Map()
  if (items.length < 3) return out
  const h = axis === 'h'
  const pos = (r) => (h ? r.x : r.y)
  const size = (r) => (h ? r.w : r.h)
  const sorted = [...items].sort((a, b) => pos(a.rect) + size(a.rect) / 2 - (pos(b.rect) + size(b.rect) / 2))
  const first = sorted[0].rect
  const last = sorted[sorted.length - 1].rect
  const start = pos(first)
  const end = Math.max(pos(last) + size(last), start)
  const total = sorted.reduce((n, i) => n + size(i.rect), 0)
  const gap = (end - start - total) / (sorted.length - 1)
  let at = start
  for (const { id, rect: r } of sorted) {
    out.set(id, h ? [at, r.y] : [r.x, at])
    at += size(r) + gap
  }
  return out
}

// ---------- 吸附 ----------

/**
 * 拖动时吸附到别的元素的边和中线：moving 是正在动的外框（已经加上位移），others 是参照的矩形。
 * 返回要再加上的修正 { dx, dy } 和参考线 guides: [{ x1, y1, x2, y2 }]（画布坐标）。thr 是吸附距离（画布单位）。
 */
export function snapMove(moving, others, thr) {
  const xs = (r) => [r.x, r.x + r.w / 2, r.x + r.w]
  const ys = (r) => [r.y, r.y + r.h / 2, r.y + r.h]
  let bestX = null
  let bestY = null
  for (const o of others) {
    for (const a of xs(moving))
      for (const b of xs(o)) {
        const d = b - a
        if (Math.abs(d) <= thr && (!bestX || Math.abs(d) < Math.abs(bestX.d) - 1e-9)) bestX = { d, at: b }
      }
    for (const a of ys(moving))
      for (const b of ys(o)) {
        const d = b - a
        if (Math.abs(d) <= thr && (!bestY || Math.abs(d) < Math.abs(bestY.d) - 1e-9)) bestY = { d, at: b }
      }
  }
  const dx = bestX ? bestX.d : 0
  const dy = bestY ? bestY.d : 0
  const m = { x: moving.x + dx, y: moving.y + dy, w: moving.w, h: moving.h }
  const guides = []
  const near = (v, w) => Math.abs(v - w) < 0.5
  if (bestX) {
    let y0 = m.y
    let y1 = m.y + m.h
    for (const o of others)
      if (xs(o).some((v) => near(v, bestX.at))) {
        y0 = Math.min(y0, o.y)
        y1 = Math.max(y1, o.y + o.h)
      }
    guides.push({ x1: bestX.at, y1: y0, x2: bestX.at, y2: y1 })
  }
  if (bestY) {
    let x0 = m.x
    let x1 = m.x + m.w
    for (const o of others)
      if (ys(o).some((v) => near(v, bestY.at))) {
        x0 = Math.min(x0, o.x)
        x1 = Math.max(x1, o.x + o.w)
      }
    guides.push({ x1: x0, y1: bestY.at, x2: x1, y2: bestY.at })
  }
  return { dx, dy, guides }
}

// ---------- 视口 ----------
// view = { tx, ty, z }：屏幕坐标 = 画布坐标 × z + (tx, ty)

export const MIN_ZOOM = 0.05
export const MAX_ZOOM = 4

export const toWorld = (v, [sx, sy]) => [(sx - v.tx) / v.z, (sy - v.ty) / v.z]
export const toScreen = (v, [x, y]) => [x * v.z + v.tx, y * v.z + v.ty]

/** 屏幕上的这块（vw × vh）对应的画布矩形 */
export const viewRect = (v, vw, vh) => ({ x: -v.tx / v.z, y: -v.ty / v.z, w: vw / v.z, h: vh / v.z })

/** 让 bounds 整个放进 vw × vh（四周留 pad 像素），最大放大到 maxZoom */
export function fitView(bounds, vw, vh, pad = 64, maxZoom = 1, minZoom = MIN_ZOOM) {
  if (!bounds || bounds.w <= 0 || bounds.h <= 0) {
    const c = bounds ? center(bounds) : [0, 0]
    return { tx: vw / 2 - c[0], ty: vh / 2 - c[1], z: 1 }
  }
  const z = clamp(Math.min((vw - 2 * pad) / bounds.w, (vh - 2 * pad) / bounds.h), minZoom, maxZoom)
  const [cx, cy] = center(bounds)
  return { tx: vw / 2 - cx * z, ty: vh / 2 - cy * z, z }
}

/** 以屏幕上的 (sx, sy) 为中心缩放 factor 倍 */
export function zoomAt(v, sx, sy, factor, minZoom = MIN_ZOOM, maxZoom = MAX_ZOOM) {
  const z = clamp(v.z * factor, minZoom, maxZoom)
  const [wx, wy] = toWorld(v, [sx, sy])
  return { tx: sx - wx * z, ty: sy - wy * z, z }
}
