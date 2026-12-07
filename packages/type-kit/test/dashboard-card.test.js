// 数据看板：卡片标题的样式（types/dashboard/dashboard.css）。jsdom 不排版，这里只核对样式规则落到了哪些元素上：
// KPI 的标题只占一行（省略号），来源标记先让位；改标题时整段显示；别的卡片照旧可以折行。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

// 测试从 packages/type-kit 跑（jsdom 环境里 import.meta.url 不是 file:）
const repo = join(process.cwd(), '../..')
const css = readFileSync(join(repo, 'types/dashboard/dashboard.css'), 'utf8')

function card(kind, title) {
  document.head.innerHTML = `<style>${css}</style>`
  document.body.innerHTML = `<article class="card" data-kind="${kind}"><header class="card-head">
    <h3 class="card-title" tabindex="0">${title}</h3><span class="src-slot"><button class="src-btn"><span class="src-name">Orders</span></button></span>
    <button class="menu-btn"></button></header><div class="card-body"></div></article>`
  return { title: document.querySelector('.card-title'), chip: document.querySelector('.src-btn') }
}

afterEach(() => {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
})

describe('卡片标题', () => {
  it('KPI：标题只占一行，放不下用省略号；来源标记先缩', () => {
    const { title, chip } = card('kpi', 'Revenue, last week')
    const s = getComputedStyle(title)
    expect(s.whiteSpace).toBe('nowrap')
    expect(s.overflow).toBe('hidden')
    expect(s.textOverflow).toBe('ellipsis')
    expect(Number(getComputedStyle(chip).flexShrink)).toBeGreaterThan(1)
  })

  it('KPI：改标题（获得焦点）时整段显示，可以折行', () => {
    const { title } = card('kpi', 'Revenue, last week')
    title.focus()
    expect(document.activeElement).toBe(title)
    expect(getComputedStyle(title).whiteSpace).not.toBe('nowrap')
  })

  it('别的卡片的标题照旧折行', () => {
    const { title, chip } = card('line', 'Revenue per day')
    expect(getComputedStyle(title).whiteSpace).not.toBe('nowrap')
    expect(getComputedStyle(chip).flexShrink).not.toBe('1000')
  })
})
