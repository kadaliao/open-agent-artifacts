/** 打一个产物（runtime / host / host.iife），返回它的代码；`write: false` 不写文件。 */
export function bundle(name: 'runtime' | 'host' | 'host.iife', opts?: { write?: boolean; outDir?: string }): Promise<string>
export function config(name: 'runtime' | 'host' | 'host.iife', opts?: { write?: boolean; outDir?: string }): object
