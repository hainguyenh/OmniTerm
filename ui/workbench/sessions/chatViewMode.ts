import { useSyncExternalStore } from 'react'

/** How a pane running an agent CLI is shown: its terminal, or a chat of the same session. */
export type AgentViewMode = 'terminal' | 'chat'

export const DEFAULT_LAUNCH = 'new-session'

const STORAGE_KEY = 'omniterm.agentViewMode'

const isMode = (value: unknown): value is AgentViewMode => value === 'terminal' || value === 'chat'

/** The remembered modes, keeping only valid entries: anything else reads as the terminal. */
function readModes(): Record<string, AgentViewMode> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, AgentViewMode] => isMode(entry[1])))
  } catch {
    return {}
  }
}

const listeners = new Set<() => void>()
let modes: Readonly<Record<string, AgentViewMode>> = readModes()

// Settings can run in a separate window from the session launcher.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key !== STORAGE_KEY && event.key !== null) return
    modes = readModes()
    for (const listener of listeners) listener()
  })
}

/** The mode last chosen for `agent` (`claude`, …), the terminal until one was chosen. */
export function agentViewMode(agent: string): AgentViewMode {
  return modes[agent] ?? 'terminal'
}

export function setAgentViewMode(agent: string, mode: AgentViewMode): void {
  if (agentViewMode(agent) === mode) return
  modes = { ...modes, [agent]: mode }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(modes))
  } catch {
    // Storage full or unavailable: the choice holds for this run only.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAgentViewMode(agent: string): AgentViewMode {
  return useSyncExternalStore(subscribe, () => agentViewMode(agent), () => 'terminal')
}
