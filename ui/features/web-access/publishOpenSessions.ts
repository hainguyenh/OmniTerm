/**
 * Tells the desktop's Web Access what this window has open, so that a browser lists those sessions
 * only: the terminals, the agent its tab shows in each, and the chats the Sessions window counts as
 * open.
 */
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'

import { diag } from '../../diag'
import { useTabs } from '../../ide/editor/core/controller'
import { taskActivity } from '../../ide/features/agents/model'
import { useAgents } from '../../ide/features/agents/store'
import { useProject } from '../../ide/platform/project'
import { getPanePresence, subscribePanePresence } from '../../utils/agentPresenceStore'
import { chatViewLinksSnapshot, subscribeChatViewLinks } from '../../workbench/sessions/chatViewLinks'
import { openChatTasks } from '../../workbench/sessions/chatViewTabs'
import { useSessionBridge } from '../../workbench/sessions/sessionBridge'
import { holdsWork } from '../../workbench/sessions/useSessionsChats'

/** An agent one process scan missed stays listed this long: longer than a scan's interval. */
export const AGENT_SETTLE_MS = 6_000

interface Held {
  agent: string
  /** When a scan first stopped finding it. */
  lostAt: number | null
}

/**
 * The open chats: in a tab, in the Agents tool window or in a terminal pane's chat view, and those
 * without any that still hold work or are suspended.
 */
function openChats(panes: ReadonlySet<string>): string[] {
  const { tasks, docked } = useAgents.getState()
  const ids = openChatTasks()
  if (docked) ids.add(docked)
  for (const [pane, link] of Object.entries(chatViewLinksSnapshot())) {
    if (link.showing === 'chat' && panes.has(pane)) ids.add(link.taskId)
  }
  for (const task of tasks.values()) {
    if (task.status !== 'archived' && (holdsWork(task) || taskActivity(task) === 'suspended')) ids.add(task.id)
  }
  return [...ids].sort()
}

export function publishOpenSessions(): () => void {
  if (getCurrentWindow().label !== 'main') return () => {}
  const held = new Map<string, Held>()
  let sent = ''
  let queued: ReturnType<typeof setTimeout> | undefined
  let settling: ReturnType<typeof setTimeout> | undefined

  /** The agent in terminal `id`, kept over a scan that missed it. */
  const agentOf = (id: string, now: number): string | null => {
    const found = getPanePresence(id)?.agent
    if (found) {
      held.set(id, { agent: found, lostAt: null })
      return found
    }
    const last = held.get(id)
    if (!last) return null
    last.lostAt ??= now
    if (now - last.lostAt < AGENT_SETTLE_MS) return last.agent
    held.delete(id)
    return null
  }

  const publish = () => {
    queued = undefined
    const { sessions, restoreSettled } = useSessionBridge.getState()
    // While sessions are restored or a project opens, what is open is not yet known.
    if (!restoreSettled || useProject.getState().opening) return
    const now = Date.now()
    const terminals = sessions.map(({ id }) => ({ id, agent: agentOf(id, now) }))
    const open = new Set(sessions.map((session) => session.id))
    for (const id of held.keys()) if (!open.has(id)) held.delete(id)

    clearTimeout(settling)
    const lost = [...held.values()].flatMap((item) => (item.lostAt === null ? [] : [item.lostAt]))
    if (lost.length > 0) settling = setTimeout(schedule, Math.min(...lost) + AGENT_SETTLE_MS - now)

    const report = { terminals, chats: openChats(open) }
    const next = JSON.stringify(report)
    if (next === sent) return
    sent = next
    invoke('web_access_open_sessions', report).catch((error: unknown) => {
      // The next change sends it again.
      sent = ''
      diag.warn('[web-access] could not report the open sessions', error)
    })
  }

  function schedule(): void {
    queued ??= setTimeout(publish, 0)
  }

  const stops = [
    useSessionBridge.subscribe(schedule),
    subscribePanePresence(schedule),
    useTabs.subscribe(schedule),
    useAgents.subscribe(schedule),
    subscribeChatViewLinks(schedule),
    useProject.subscribe(schedule),
  ]
  schedule()
  return () => {
    stops.forEach((stop) => stop())
    clearTimeout(queued)
    clearTimeout(settling)
  }
}
