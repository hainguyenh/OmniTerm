import { isBoundProfile, sameDraftProfile, type ChatProfileSelection } from '../../ide/features/agents/profileIdentity'
import { HOME, openHome, useAgents } from '../../ide/features/agents/store'
import { useProject } from '../../ide/platform/project'
import { notifications } from '../../ide/workbench/contributions'
import { QUICK_START_AGENTS, type QuickStartProject } from '../../utils/sessionQuickStart'

import { DEFAULT_LAUNCH, agentViewMode, type AgentViewMode } from './chatViewMode'

const pathKey = (path: string) => {
  const normalized = path.replaceAll('\\', '/').replace(/\/+$/, '')
  return /^[a-z]:/i.test(normalized) ? normalized.toLowerCase() : normalized
}

/** Start a new, independent conversation, never attach a second writer to a running CLI. */
export function launchAgent(
  project: QuickStartProject | null,
  command: string | null,
  start: (project: QuickStartProject | null, command: string | null) => void,
  mode: AgentViewMode = agentViewMode(DEFAULT_LAUNCH),
  profile?: ChatProfileSelection,
): void {
  const agent = command && QUICK_START_AGENTS.find(item => item.command === command)
  if (profile != null && (!agent || mode !== 'chat' || !isBoundProfile(profile))) {
    notifications().notify({
      level: 'warning', title: 'Chat profile unavailable',
      body: 'Choose a profile supported by this chat provider.', userInitiated: true,
    })
    return
  }
  // A named shell launcher may carry a different account. Never substitute its default profile.
  if (!agent || mode === 'terminal') {
    start(project, command)
    return
  }
  const current = useProject.getState().project
  const roots = current?.workspace?.projects ?? (current ? [current.root] : [])
  const root = project ? roots.find(path => pathKey(path) === pathKey(project.cwd)) : roots[0]
  if (!root) {
    notifications().notify({
      level: 'info', title: 'Open the project before starting a chat',
      body: 'Choose a folder in the active project or start a terminal session instead.',
      userInitiated: true,
    })
    return
  }
  const { composers, draft } = useAgents.getState()
  const pending = composers.get(HOME)
  const hasPending = !!(pending && (pending.text || pending.files.length || pending.images.length))
  const sameTarget = draft.provider === agent.id && sameDraftProfile(draft, profile ?? {})
    && draft.projectRoot != null && pathKey(draft.projectRoot) === pathKey(root)
  if (hasPending && !sameTarget) {
    notifications().notify({
      level: 'warning', title: 'Unsent chat draft',
      body: 'Finish or clear the existing New Task draft before switching agents, profiles or folders.',
      userInitiated: true,
    })
    return
  }
  const target = { provider: agent.id, ...profile }
  if (hasPending && sameTarget && draft.projectRoot != null) {
    openHome(undefined, { ...target, projectRoot: draft.projectRoot, preserveDraft: true })
  } else {
    openHome(undefined, { ...target, projectRoot: root })
  }
}
