// 启动时做了什么（App.tsx 写，别的模块读）：单独一个文件，免得互相 import 成环。
export const boot = {
  /** 启动时为地址栏那一页预先开了文档连接（conn.ts 的 preopenPage）；后来发现它不是文档时要关掉 */
  preopened: null as string | null,
}
