import { defineConfig } from 'vitest/config'

// test/ 下的用例：kit 本身，和各类型的纯逻辑（直接 import ../../../types/<id>/x.js）
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.js'],
  },
})
