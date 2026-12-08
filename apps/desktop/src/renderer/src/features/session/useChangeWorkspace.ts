import { useEngineState } from '@/features/engine'
import type { WorkspaceRef } from '../../../../shared/types/workspace'

export function useChangeWorkspace(ref?: WorkspaceRef): string {
  return useEngineState(state => {
    const id = ref?.sessionId
    const record = id ? state.snapshots[id]?.record ?? state.sessions.find(s => s.record.id === id)?.record : undefined
    const project = state.projects.find(project => project.id === (record?.projectId ?? ref?.projectId))
    return (ref?.folder ? project?.folders?.[ref.folder - 1]?.path : record?.cwd ?? project?.path) ?? ''
  })
}
