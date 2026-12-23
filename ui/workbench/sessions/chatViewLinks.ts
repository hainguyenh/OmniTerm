import type { AgentViewMode } from './chatViewMode'

/**
 * A pane's chat view: the agent task that continues the pane's Claude session, the account it runs
 * under, and which side the pane shows now. Kept across restarts so the same task is reused (one
 * task per Claude session) and a restored pane knows its chat.
 */
export interface ChatViewLink {
  taskId: string
  /** The Claude session both sides continue. */
  sessionId: string
  /** The Claude configuration directory (account) the pane's CLI ran with. */
  profileDir: string
  /** The profile launcher the pane ran (`claude-th`), for resuming it in the terminal. */
  launcher?: string
  profileName?: string
  showing: AgentViewMode
}

const STORAGE_KEY = 'omniterm.agentChatLinks'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const isString = (value: unknown): value is string => typeof value === 'string' && value.length > 0

function parseLink(value: unknown): ChatViewLink | null {
  if (value === null || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  if (!isString(row.taskId) || !isString(row.sessionId) || !UUID.test(row.sessionId) || !isString(row.profileDir)) return null
  if (row.showing !== 'chat' && row.showing !== 'terminal') return null
  return {
    taskId: row.taskId,
    sessionId: row.sessionId,
    profileDir: row.profileDir,
    ...(isString(row.launcher) ? { launcher: row.launcher } : {}),
    ...(isString(row.profileName) ? { profileName: row.profileName } : {}),
    showing: row.showing,
  }
}

function readLinks(): Record<string, ChatViewLink> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).flatMap(([tabId, raw]) => {
      const link = parseLink(raw)
      return link ? [[tabId, link]] : []
    }))
  } catch {
    return {}
  }
}

const listeners = new Set<() => void>()
let links: Readonly<Record<string, ChatViewLink>> = readLinks()

function save(next: Record<string, ChatViewLink>): void {
  links = next
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(links))
  } catch {
    // Storage full or unavailable: the link holds for this run only.
  }
  for (const listener of listeners) listener()
}

export function chatViewLink(tabId: string): ChatViewLink | undefined {
  return links[tabId]
}

export function setChatViewLink(tabId: string, link: ChatViewLink): void {
  save({ ...links, [tabId]: link })
}

/** Every pane's link; the same object until one changes, for `useSyncExternalStore`. */
export function chatViewLinksSnapshot(): Readonly<Record<string, ChatViewLink>> {
  return links
}

/** The pane showing the chat of task `taskId`, if one does. */
export function paneShowingTask(taskId: string): string | undefined {
  return Object.entries(links).find(([, link]) => link.taskId === taskId && link.showing === 'chat')?.[0]
}

/** Every pane that shows its chat now. */
export function chatPanes(): Array<[string, ChatViewLink]> {
  return Object.entries(links).filter(([, link]) => link.showing === 'chat')
}

/** What pane `tabId` shows: its chat, or (by default) its terminal. */
export function paneViewMode(tabId: string): AgentViewMode {
  return links[tabId]?.showing ?? 'terminal'
}

export function subscribeChatViewLinks(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function resetChatViewLinksForTests(): void {
  links = readLinks()
}
