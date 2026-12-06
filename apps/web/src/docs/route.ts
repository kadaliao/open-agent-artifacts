// 文档的打印视图地址：/p/{id}/print（docs/m3-contract.md §10）。在主包里，所以单独一个小文件。
export const printPath = (id: string) => `/p/${id}/print`

/** /p/{id}/print → id */
export function printOf(path: string): string | null {
  return /^\/p\/([^/?#]+)\/print\/?(?:[?#]|$)/.exec(path)?.[1] ?? null
}
