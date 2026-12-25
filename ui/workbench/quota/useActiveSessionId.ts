import { useSyncExternalStore } from 'react'

import { useTabs } from '../../ide/editor/core/controller'
import { SESSION_KIND, sessionKey } from '../../ide/features/agents/model'
import { chatViewLink, subscribeChatViewLinks } from '../sessions/chatViewLinks'
import { parseSessionInput } from '../sessions/sessionInput'

/**
 * The agent session of the active editor tab: a terminal's session id, or `agent:<task>` for a
 * chat (its own tab, or a pane showing it). Null while the active tab is neither.
 */
export function useActiveSessionId(): string | null {
  const active = useTabs((state) => {
    const pane = state.panes[state.activePane]
    const input = pane?.tabs.find((tab) => tab.id === pane.active)?.input
    if (input?.kind !== SESSION_KIND) return parseSessionInput(input)
    const task = (input.data as { task?: unknown } | null)?.task
    return typeof task === 'string' ? sessionKey(task) : null
  })
  // Only a pane's own link changes what this returns.
  return useSyncExternalStore(subscribeChatViewLinks, () => {
    const link = active ? chatViewLink(active) : undefined
    return link?.showing === 'chat' ? sessionKey(link.taskId) : active
  })
}
