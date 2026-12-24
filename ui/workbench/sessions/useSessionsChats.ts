import { useMemo, useSyncExternalStore } from 'react'
import type { AgentTask } from '../../ide/bindings'

import { useTabs } from '../../ide/editor/core/controller'
import { isBusy, isWorking, taskActivity } from '../../ide/features/agents/model'
import { useAgents } from '../../ide/features/agents/store'
import { agentBrandFor } from '../../utils/agentIdentity'
import type { PanePresence } from '../../utils/agentPresenceStore'
import type { SessionsTreeChat, SessionsTreeTab } from '../../utils/sessionsTree'

import { chatViewLinksSnapshot, subscribeChatViewLinks } from './chatViewLinks'
import { openChatTasks } from './chatViewTabs'

type OpenChat = Pick<SessionsTreeChat, 'id' | 'name' | 'agent' | 'cwd'>

/** The chats with an editor tab, in any split, as one string: switching tabs does not change it. */
const tabbedChats = (): string => [...openChatTasks()].sort().join('\n')

const sameChat = (a: OpenChat, b: OpenChat | undefined): boolean =>
  b !== undefined && a.id === b.id && a.name === b.name && a.agent === b.agent && a.cwd === b.cwd

/**
 * A chat that still holds a process without a tab: in a turn or waiting for an answer, working,
 * or with anything at all left in the background.
 */
export const holdsWork = (task: AgentTask): boolean =>
  isBusy(task.status) || isWorking(task) || (task.background?.length ?? 0) > 0

/**
 * Selects the open chats: not archived, and working, suspended, docked in the Agents view or
 * `shown` in a tab or pane. It returns the same array until something the tree shows changes:
 * tasks change all the time while an agent works, and the list and badge must not re-render with them.
 */
function openChatSelector(shown: ReadonlySet<string>) {
  let readTasks: ReadonlyMap<string, AgentTask> | null = null
  let readDocked: string | null = null
  let openChats: readonly OpenChat[] = []
  return ({ tasks, docked }: { tasks: ReadonlyMap<string, AgentTask>; docked: string | null }): readonly OpenChat[] => {
    if (tasks === readTasks && docked === readDocked) return openChats
    readTasks = tasks
    readDocked = docked
    const next = [...tasks.values()].flatMap((task) => {
      // A quota hold alone keeps no process: `taskActivity` does not call it suspended.
      const open = task.status !== 'archived'
        && (shown.has(task.id) || task.id === docked || holdsWork(task) || taskActivity(task) === 'suspended')
      return open ? [{
        id: task.id,
        name: task.title,
        agent: agentBrandFor(task.provider) ?? task.provider,
        // A worktree task belongs to the project it was started for.
        cwd: task.projectRoot ?? task.cwd,
      }] : []
    })
    if (next.length !== openChats.length || !next.every((chat, index) => sameChat(chat, openChats[index]))) openChats = next
    return openChats
  }
}

/** The open chats of the project, as the Sessions list and its badge count them. */
export function useSessionsChats(
  presence: Readonly<Record<string, PanePresence>>,
  tabs: readonly SessionsTreeTab[],
): readonly SessionsTreeChat[] {
  const tabbed = useSyncExternalStore(useTabs.subscribe, tabbedChats)
  const links = useSyncExternalStore(subscribeChatViewLinks, chatViewLinksSnapshot)
  const chatPanes = useMemo(() => {
    const panes = new Set(tabs.map((tab) => tab.id))
    // A link outlives its pane, so a closed pane's chat is not open for it.
    return Object.entries(links).filter(([tabId, link]) => link.showing === 'chat' && panes.has(tabId))
  }, [links, tabs])
  const shown = useMemo(() => [tabbed, ...chatPanes.map(([, link]) => link.taskId)].join('\n'), [tabbed, chatPanes])
  const selectOpenChats = useMemo(() => openChatSelector(new Set(shown.split('\n'))), [shown])
  const chats = useAgents(selectOpenChats)
  return useMemo(() => chats.map((chat): SessionsTreeChat => {
    const pane = chatPanes.find(([, link]) => link.taskId === chat.id)
    if (!pane) {
      // The chat still holds the session its closed pane linked, so that is not one to resume.
      const closed = Object.values(links).find((link) => link.taskId === chat.id && link.showing === 'chat')
      return closed ? { ...chat, sessionId: closed.sessionId } : chat
    }
    const [tabId, { sessionId }] = pane
    // A pane that runs another Claude session by now is listed on its own.
    const running = presence[tabId]?.claudeSessionId
    return { ...chat, sessionId, ...(running && running !== sessionId ? {} : { tabId }) }
  }), [chats, links, chatPanes, presence])
}
