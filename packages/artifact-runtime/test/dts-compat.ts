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
  // M2
  Check<Equal<Page.Row, Shared.Row>>,
  Check<Equal<Page.RowChange, Shared.RowChange>>,
  Check<Equal<Page.RowQuery, Shared.RowQuery>>,
  Check<Equal<Page.RowPage, Shared.RowPage>>,
  Check<Equal<Page.RoomSelf, Shared.RoomSelf>>,
  Check<Equal<Page.Peer, Shared.Peer>>,
  Check<Equal<Page.RoomMessage, Shared.RoomMessage>>,
  Check<Equal<Page.DatabaseProp, Shared.DatabaseProp>>,
  Check<Equal<Page.DatabaseView, Shared.DatabaseView>>,
  Check<Equal<Page.DatabaseSchema, Shared.DatabaseSchema>>,
  Check<Equal<Page.DatabaseQuery, Shared.DatabaseQuery>>,
  Check<Equal<Page.DbRow, Shared.DbRow>>,
  Check<Equal<Page.DbRowPage, Shared.DbRowPage>>,
  Check<Equal<Page.DatabaseChange, Shared.DatabaseChange>>,
  Check<Equal<Page.AgentReply, Shared.AgentReply>>,
  Check<Equal<Page.AgentRequest, Shared.AgentRequest>>,
  Check<Equal<Page.SampleMessage, Shared.SampleMessage>>,
  Check<Equal<Page.SampleInput, Shared.SampleInput>>,
  // M3
  Check<Equal<Page.ContentFile, Shared.ContentFile>>,
  Check<Equal<Page.ContentInput, Shared.ContentInput>>,
  Check<Equal<Page.ContentVersion, Shared.ContentVersion>>,
  Check<Equal<ReturnType<typeof createOaa>, Page.Oaa>>,
  Check<Equal<keyof Page.Capabilities, Shared.Capability>>,
]
