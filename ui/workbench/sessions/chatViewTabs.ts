import { useTabs } from '../../ide/editor/core/controller'
import type { EditorInput } from '../../ide/workbench/contributions'

/** The agent chat editor's input kind (`ui/ide/features/agents/model.ts`). */
const AGENT_SESSION_KIND = 'agent-session'

function taskOf(input: EditorInput | undefined): string | null {
  const task = (input?.data as { task?: unknown } | undefined)?.task
  return input?.kind === AGENT_SESSION_KIND && typeof task === 'string' ? task : null
}

/** The tasks of every open agent chat tab, in any pane. */
export function openChatTasks(): Set<string> {
  const state = useTabs.getState()
  return new Set(Object.values(state.panes).flatMap((pane) => pane.tabs.flatMap((tab) => taskOf(tab.input) ?? [])))
}

/** The task of the active tab when it is an agent chat. */
export function activeChatTask(): string | null {
  const state = useTabs.getState()
  const pane = state.panes[state.activePane]
  return taskOf(pane?.tabs.find((tab) => tab.id === pane.active)?.input)
}
