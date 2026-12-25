import { useTabs } from '../../ide/editor/core/controller'
import { HOME_KIND, SESSION_KIND, draftFolder } from '../../ide/features/agents/model'
import { sameFolderProject } from '../../ide/features/agents/project'
import { useAgents } from '../../ide/features/agents/store'
import { useProject } from '../../ide/platform/project'

import { waitingSessionId } from './chatWaitingInput'
import { sessionById } from './sessionBridge'
import { parseSessionInput } from './sessionInput'

/**
 * The folder the terminal or chat shown in a pane works in; null for any other tab, an empty pane
 * or a remote session. A chat in a worktree answers with the project the worktree was made from.
 */
export function activeTabFolder(paneId: string): string | null {
  const pane = useTabs.getState().panes[paneId]
  const input = pane?.tabs.find((tab) => tab.id === pane.active)?.input
  if (!input) return null
  const sessionId = parseSessionInput(input) ?? waitingSessionId(input)
  if (sessionId) {
    const session = sessionById(sessionId)
    return session?.connType === 'LOCAL' ? session.cwd || null : null
  }
  const { project } = useProject.getState()
  const { tasks, draft } = useAgents.getState()
  if (input.kind === HOME_KIND) return draftFolder(project, draft.projectRoot) || null
  if (input.kind !== SESSION_KIND) return null
  const id = (input.data as { task?: unknown } | null)?.task
  const task = typeof id === 'string' ? tasks.get(id) : undefined
  return task ? sameFolderProject(project, task) : null
}
