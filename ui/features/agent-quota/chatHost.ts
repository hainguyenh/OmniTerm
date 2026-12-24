/** The live chats, as Agent Quota reads and holds them (see chatSessions.ts). */
import { useMemo, useSyncExternalStore } from 'react'

import type { ChatHost } from './chatSessions'

import { commands } from '../../ide/bindings'
import { useTabs } from '../../ide/editor/core/controller'
import { isWorking, sessionKey } from '../../ide/features/agents/model'
import { useAgents } from '../../ide/features/agents/store'
import { call } from '../../ide/platform/ipc'
import { chatPanes, subscribeChatViewLinks } from '../../workbench/sessions/chatViewLinks'
import { openChatTasks } from '../../workbench/sessions/chatViewTabs'
import { quotaChats } from './chatSessions'

export function shownChats(): ReadonlySet<string> {
  const docked = useAgents.getState().docked
  return new Set([...openChatTasks(), ...chatPanes().map(([, link]) => link.taskId), ...(docked ? [docked] : [])])
}

export const LIVE_CHATS: ChatHost = {
  tasks: () => [...useAgents.getState().tasks.values()],
  shown: shownChats,
  setPaused: async (task, paused) => {
    await call(commands.agentSetPaused(task, paused))
  },
  cancel: async (task) => {
    await call(commands.agentCancel(task, null))
  },
}

const SEPARATOR = '\n'

/**
 * The chats Agent Quota counts, and which of them work, as one string (`<session id>` or
 * `<session id> *`): tasks change all the time, and the quota surfaces must not re-render with them.
 */
const signature = (): string => quotaChats(useAgents.getState().tasks.values(), shownChats())
  .map((task) => `${sessionKey(task.id)}${isWorking(task) ? ' *' : ''}`)
  .join(SEPARATOR)

const subscribe = (changed: () => void) => {
  const stop = [useAgents.subscribe(changed), useTabs.subscribe(changed), subscribeChatViewLinks(changed)]
  return () => stop.forEach((unsubscribe) => unsubscribe())
}

/** The terminal inputs of the quota engine, with the chats added to them. */
export function useWithChats(sessionIds: readonly string[], busy: Readonly<Record<string, boolean>>) {
  const chats = useSyncExternalStore(subscribe, signature)
  return useMemo(() => {
    const rows = chats ? chats.split(SEPARATOR).map((row) => row.split(' ')) : []
    return {
      sessionIds: [...sessionIds, ...rows.map(([id]) => id)],
      busy: { ...busy, ...Object.fromEntries(rows.map(([id, working]) => [id, working === '*'])) },
    }
  }, [chats, sessionIds, busy])
}
