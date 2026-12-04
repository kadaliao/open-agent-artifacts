// 只给 tsc 看（pnpm typecheck），不运行：手写的 src/oaa.d.ts 和宿主用的 src/types.ts 必须一致，
// 运行时的实现必须满足 oaa.d.ts 的 Oaa。
import type * as Page from '../src/oaa.d.ts'
import type * as Shared from '../src/types.ts'
import type { createOaa } from '../src/runtime/oaa.ts'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Check<T extends true> = T

export type Checks = [
  Check<Equal<Page.Theme, Shared.Theme>>,
  Check<Equal<Page.Person, Shared.Person>>,
  Check<Equal<Page.ArtifactInfo, Shared.ArtifactInfo>>,
  Check<Equal<Page.StateEntry, Shared.StateEntry>>,
  Check<Equal<Page.StateChange, Shared.StateChange>>,
  Check<Equal<Page.Comment, Shared.Comment>>,
  Check<Equal<Page.Thread, Shared.Thread>>,
  Check<Equal<Page.OaaErrorCode, Shared.OaaErrorCode>>,
  Check<Equal<Omit<Page.Asset, 'path'>, Shared.UploadedAsset>>,
  Check<Equal<ReturnType<typeof createOaa>, Page.Oaa>>,
  Check<Equal<keyof Page.Capabilities, Shared.Capability>>,
]
