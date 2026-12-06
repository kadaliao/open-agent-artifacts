// 白板的几何：矩形运算、命中、框选、连线路径、改大小、对齐分布、吸附、视口。
import { describe, expect, it } from 'vitest'
import * as G from '../../../types/whiteboard/geom.js'

const R = (x, y, w, h) => ({ x, y, w, h })
const close = (a, b) => {
  expect(a.length).toBe(b.length)
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6))
}

describe('矩形', () => {
  it('并集、点围成的矩形、空的给 null', () => {
    expect(G.union([R(0, 0, 10, 10), R(20, -5, 5, 5), null])).toEqual(R(0, -5, 25, 15))
    expect(G.union([])).toBeNull()
    expect(G.rectFromPoints([[3, 4], [-1, 10], [5, 0]])).toEqual(R(-1, 0, 6, 10))
    expect(G.rectFromPoints([])).toBeNull()
  })

  it('相交、包含（边重合也算）', () => {
    expect(G.intersects(R(0, 0, 10, 10), R(10, 10, 5, 5))).toBe(true)
    expect(G.intersects(R(0, 0, 10, 10), R(11, 0, 5, 5))).toBe(false)
    expect(G.containsRect(R(0, 0, 100, 100), R(0, 0, 100, 100))).toBe(true)
    expect(G.containsRect(R(0, 0, 100, 100), R(50, 50, 51, 10))).toBe(false)
    expect(G.containsPoint(R(0, 0, 10, 10), [10, 0])).toBe(true)
  })

  it('点到线段、折线的距离', () => {
    expect(G.distToSegment([5, 5], [0, 0], [10, 0])).toBe(5)
    expect(G.distToSegment([-3, 4], [0, 0], [10, 0])).toBe(5)
    expect(G.distToSegment([1, 1], [0, 0], [0, 0])).toBeCloseTo(Math.SQRT2)
    expect(G.distToPolyline([10, 5], [[0, 0], [10, 0], [10, 10]])).toBe(0)
  })

  it('线段碰到矩形：穿过、端点在里面、擦边、离开', () => {
    const r = R(0, 0, 10, 10)
    expect(G.segmentIntersectsRect([-5, 5], [15, 5], r)).toBe(true)
    expect(G.segmentIntersectsRect([5, 5], [50, 50], r)).toBe(true)
    expect(G.segmentIntersectsRect([-5, 0], [15, 0], r)).toBe(true)
    expect(G.segmentIntersectsRect([-5, -1], [15, -1], r)).toBe(false)
    expect(G.polylineIntersectsRect([[-5, -5], [-5, 20], [20, 20]], r)).toBe(false)
    expect(G.polylineIntersectsRect([[-5, -5], [-5, 5], [20, 5]], r)).toBe(true)
  })
})

describe('形状轮廓', () => {
  const r = R(0, 0, 200, 100)
  it('点在形状里：矩形、椭圆、菱形的角不一样', () => {
    expect(G.insideShape('rect', r, [2, 2])).toBe(true)
    expect(G.insideShape('ellipse', r, [2, 2])).toBe(false)
    expect(G.insideShape('diamond', r, [2, 2])).toBe(false)
    expect(G.insideShape('diamond', r, [100, 2])).toBe(true)
    expect(G.insideShape('ellipse', r, [100, -3], 4)).toBe(true)
  })

  it('朝某个方向和轮廓的交点（再让出 gap）', () => {
    close(G.outlinePoint('rect', r, [500, 50]), [200, 50])
    close(G.outlinePoint('rect', r, [100, 500], 4), [100, 104])
    close(G.outlinePoint('ellipse', r, [100, -500]), [100, 0])
    // 菱形朝右上 45°：|dx|/100 + |dy|/50 = 1 → t = 100/3
    close(G.outlinePoint('diamond', r, [200, -50]), [100 + 100 / 3, 50 - 100 / 3])
    close(G.outlinePoint('rect', r, [100, 50]), [100, 50])
  })
})

describe('连线', () => {
  const a = { rect: R(0, 0, 100, 100), shape: 'rect' }
  const b = { rect: R(300, 0, 100, 100), shape: 'rect' }

  it('直线：中心连中心，停在两边轮廓外 gap', () => {
    const { pts, mid } = G.routeArrow(a, b, 'straight', 5)
    close(pts[0], [105, 50])
    close(pts[1], [295, 50])
    close(mid, [200, 50])
  })

  it('一端是点', () => {
    const { pts } = G.routeArrow(a, { point: [50, 300] }, 'straight', 4)
    close(pts[0], [50, 104])
    close(pts[1], [50, 300])
  })

  it('折线：横向隔开时从相对的两条边出进，中间拐两次', () => {
    const c = { rect: R(300, 200, 100, 100), shape: 'rect' }
    const { pts, mid } = G.routeArrow(a, c, 'elbow', 0)
    expect(pts).toEqual([
      [100, 50],
      [200, 50],
      [200, 250],
      [300, 250],
    ])
    close(mid, [200, 150])
  })

  it('折线：纵向隔得更开时上下出进；正对着时是一条直线', () => {
    const c = { rect: R(0, 400, 100, 100), shape: 'rect' }
    expect(G.routeArrow(a, c, 'elbow', 0).pts).toEqual([
      [50, 100],
      [50, 400],
    ])
    const d = { rect: R(150, 400, 100, 100), shape: 'rect' }
    expect(G.routeArrow(a, d, 'elbow', 0).pts).toEqual([
      [50, 100],
      [50, 250],
      [200, 250],
      [200, 400],
    ])
  })

  it('折线：两个框叠在一起时退回直线', () => {
    const c = { rect: R(50, 50, 100, 100), shape: 'rect' }
    expect(G.routeArrow(a, c, 'elbow', 0).pts).toHaveLength(2)
  })

  it('沿线的点', () => {
    close(G.pointAlong([[0, 0], [10, 0], [10, 10]], 0.75), [10, 5])
    close(G.pointAlong([[0, 0], [10, 0]], 0), [0, 0])
    close(G.pointAlong([[3, 3]], 0.5), [3, 3])
  })
})

describe('命中、框选', () => {
  const items = [
    { id: 'f', kind: 'frame', rect: R(0, 0, 500, 400) },
    { id: 'n', kind: 'note', rect: R(50, 100, 100, 100) },
    { id: 'e', kind: 'shape', shape: 'ellipse', rect: R(300, 100, 100, 100) },
    { id: 'a', kind: 'arrow', pts: [[150, 150], [300, 150]], labelRect: R(200, 140, 40, 20) },
  ]

  it('上面的先中；箭头按线的距离', () => {
    expect(G.hitTest(items, [100, 150])).toBe('n')
    expect(G.hitTest(items, [180, 152])).toBe('a')
    expect(G.hitTest(items, [220, 158])).toBe('a')
    expect(G.hitTest(items, [180, 170])).toBe(null)
  })

  it('椭圆的角上点不中', () => {
    expect(G.hitTest(items, [303, 103])).toBe(null)
    expect(G.hitTest(items, [350, 150])).toBe('e')
  })

  it('分组框：标题条和边能点中，里面的空白点不中（留给框选）；标题条高度可以给', () => {
    expect(G.hitTest(items, [250, 20])).toBe('f')
    expect(G.hitTest(items, [499, 300])).toBe('f')
    expect(G.hitTest(items, [250, 300])).toBe(null)
    expect(G.hitTest(items, [250, 60])).toBe(null)
    expect(G.hitTest(items, [250, 60], 0, 80)).toBe('f')
  })

  it('框选：碰到就选；分组框要整个框进来', () => {
    expect(G.marqueeSelect(items, R(140, 90, 200, 20)).sort()).toEqual(['e', 'n'])
    expect(G.marqueeSelect(items, R(160, 140, 20, 20))).toEqual(['a'])
    expect(G.marqueeSelect(items, R(-10, -10, 600, 600)).sort()).toEqual(['a', 'e', 'f', 'n'])
  })

  it('分组框框住的：整个在里面的，不算箭头和自己', () => {
    const more = [...items, { id: 'out', kind: 'note', rect: R(450, 350, 100, 100) }]
    expect(G.frameContents(items[0], more).sort()).toEqual(['e', 'n'])
  })
})

describe('改大小', () => {
  const r = R(100, 100, 200, 100)

  it('八个手柄的位置', () => {
    expect(G.HANDLES.map((h) => G.handlePoint(r, h))).toEqual([
      [100, 100],
      [200, 100],
      [300, 100],
      [300, 150],
      [300, 200],
      [200, 200],
      [100, 200],
      [100, 150],
    ])
  })

  it('拖边、拖角', () => {
    expect(G.resizeRect(r, 'e', 50, 999)).toEqual(R(100, 100, 250, 100))
    expect(G.resizeRect(r, 'nw', -10, -20)).toEqual(R(90, 80, 210, 120))
    expect(G.resizeRect(r, 's', 0, 30)).toEqual(R(100, 100, 200, 130))
  })

  it('拖过头翻到另一边', () => {
    expect(G.resizeRect(r, 'e', -250, 0)).toEqual(R(50, 100, 50, 100))
  })

  it('不小于最小边长；从左边拖时右边不动', () => {
    expect(G.resizeRect(r, 'w', 195, 0, { min: 20 })).toEqual(R(280, 100, 20, 100))
    expect(G.resizeRect(r, 'n', 0, 99, { min: 20 })).toEqual(R(100, 180, 200, 20))
  })

  it('保持宽高比：角上对角不动，边上另一边绕中心', () => {
    const c = G.resizeRect(r, 'se', 100, 10, { keepRatio: true })
    expect(c).toEqual(R(100, 100, 300, 150))
    const nw = G.resizeRect(r, 'nw', -100, 0, { keepRatio: true })
    expect(nw).toEqual(R(0, 50, 300, 150))
    const e = G.resizeRect(r, 'e', 200, 0, { keepRatio: true })
    expect(e).toEqual(R(100, 50, 400, 200))
  })

  it('多选一起改大小：按比例映射', () => {
    expect(G.scaleRect(R(150, 120, 50, 50), R(100, 100, 200, 100), R(100, 100, 400, 200))).toEqual(R(200, 140, 100, 100))
  })
})

describe('对齐、分布', () => {
  const items = [
    { id: 'a', rect: R(0, 0, 50, 50) },
    { id: 'b', rect: R(100, 30, 20, 80) },
    { id: 'c', rect: R(400, 10, 100, 20) },
  ]

  it('六种对齐都按整体外框', () => {
    expect(Object.fromEntries(G.align(items, 'left'))).toEqual({ a: [0, 0], b: [0, 30], c: [0, 10] })
    expect(Object.fromEntries(G.align(items, 'right'))).toEqual({ a: [450, 0], b: [480, 30], c: [400, 10] })
    expect(Object.fromEntries(G.align(items, 'hcenter'))).toEqual({ a: [225, 0], b: [240, 30], c: [200, 10] })
    expect(Object.fromEntries(G.align(items, 'top'))).toEqual({ a: [0, 0], b: [100, 0], c: [400, 0] })
    expect(Object.fromEntries(G.align(items, 'bottom'))).toEqual({ a: [0, 60], b: [100, 30], c: [400, 90] })
    expect(Object.fromEntries(G.align(items, 'vcenter'))).toEqual({ a: [0, 30], b: [100, 15], c: [400, 45] })
  })

  it('横向分布：两头不动，间距相等', () => {
    const m = G.distribute(items, 'h')
    // 总宽 500，元素共 170，间距 165
    expect(m.get('a')).toEqual([0, 0])
    expect(m.get('b')).toEqual([215, 30])
    expect(m.get('c')).toEqual([400, 10])
  })

  it('纵向分布按中心排序；少于 3 个不动', () => {
    const m = G.distribute(
      [
        { id: 'x', rect: R(0, 200, 10, 10) },
        { id: 'y', rect: R(0, 0, 10, 10) },
        { id: 'z', rect: R(0, 50, 10, 10) },
      ],
      'v',
    )
    expect(m.get('y')).toEqual([0, 0])
    expect(m.get('z')).toEqual([0, 100])
    expect(m.get('x')).toEqual([0, 200])
    expect(G.distribute(items.slice(0, 2), 'h').size).toBe(0)
  })
})

describe('吸附', () => {
  const others = [R(0, 0, 100, 100), R(300, 200, 100, 50)]

  it('边对边吸过去，给出参考线', () => {
    const s = G.snapMove(R(103, 140, 50, 50), others, 6)
    expect(s.dx).toBe(-3)
    expect(s.dy).toBe(0)
    expect(s.guides).toEqual([{ x1: 100, y1: 0, x2: 100, y2: 190 }])
  })

  it('中线对中线、两个方向同时', () => {
    const s = G.snapMove(R(326, 102, 50, 50), others, 6)
    // 中线 351 → 350；上边 102 → 100
    expect(s.dx).toBe(-1)
    expect(s.dy).toBe(-2)
    expect(s.guides).toHaveLength(2)
  })

  it('离得远不吸', () => {
    expect(G.snapMove(R(160, 140, 20, 20), others, 6)).toEqual({ dx: 0, dy: 0, guides: [] })
  })
})

describe('视口', () => {
  it('画布、屏幕坐标互换', () => {
    const v = { tx: 100, ty: -50, z: 2 }
    expect(G.toScreen(v, [10, 20])).toEqual([120, -10])
    expect(G.toWorld(v, [120, -10])).toEqual([10, 20])
    expect(G.viewRect(v, 800, 600)).toEqual(R(-50, 25, 400, 300))
  })

  it('适合全部：居中、留边、不超过最大倍数', () => {
    const v = G.fitView(R(0, 0, 1000, 500), 1128, 628, 64)
    expect(v.z).toBe(1)
    expect(v.tx).toBe(64)
    expect(v.ty).toBe(64)
    const big = G.fitView(R(0, 0, 10000, 1000), 1128, 628, 64)
    expect(big.z).toBeCloseTo(0.1)
    expect(G.toScreen(big, [5000, 500])).toEqual([564, 314])
    expect(G.fitView(R(0, 0, 1e7, 10), 1000, 1000).z).toBe(G.MIN_ZOOM)
  })

  it('空白板：中心在 0,0、100%', () => {
    expect(G.fitView(null, 800, 600)).toEqual({ tx: 400, ty: 300, z: 1 })
  })

  it('按点缩放：那个点下面的画布位置不变；有上下限', () => {
    const v = { tx: 30, ty: 40, z: 1 }
    const w = G.zoomAt(v, 200, 100, 2)
    expect(w.z).toBe(2)
    expect(G.toWorld(w, [200, 100])).toEqual(G.toWorld(v, [200, 100]))
    expect(G.zoomAt(v, 0, 0, 100).z).toBe(G.MAX_ZOOM)
    expect(G.zoomAt(v, 0, 0, 0.0001).z).toBe(G.MIN_ZOOM)
  })
})
