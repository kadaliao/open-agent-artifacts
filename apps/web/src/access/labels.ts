// 节点角色、一般访问给人看的名字（分享对话框、审计日志共用）
import { t, type AppStrings } from '../strings'
import type { GeneralAccess, GrantRole } from './model'

const ROLE_LABEL: Record<GrantRole, keyof AppStrings> = { viewer: 'nodeRoleViewer', editor: 'nodeRoleEditor', full: 'nodeRoleFull' }
export const GENERAL_LABEL: Record<GeneralAccess, [keyof AppStrings, keyof AppStrings]> = {
  workspace: ['generalWorkspace', 'generalWorkspaceHint'],
  view: ['generalView', 'generalViewHint'],
  none: ['generalNone', 'generalNoneHint'],
}
export const roleLabel = (r: GrantRole) => t(ROLE_LABEL[r] ?? 'nodeRoleViewer')
export const generalLabel = (g: GeneralAccess) => t(GENERAL_LABEL[g][0])
export const generalHint = (g: GeneralAccess) => t(GENERAL_LABEL[g][1])
