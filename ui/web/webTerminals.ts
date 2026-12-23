/**
 * The desktop's terminals as the browser sees them: listed, started on the desktop, and attached
 * as editor tabs. The browser never starts or ends one.
 */
import { invoke } from '@tauri-apps/api/core'
import { create } from 'zustand'

import { editorService } from '../ide/workbench/contributions'
import { showScreen } from './webState'

export const WEB_TERMINAL_KIND = 'web-terminal'

export interface WebSession {
  id: string
  label: string
  busy: boolean
  agent: string | null
  /** The folder it was started in, when known. */
  folder?: string | null
  /** The session's grid; null until a resize was seen since the desktop app started. */
  cols: number | null
  rows: number | null
}

export const useWebTerminals = create<{ sessions: WebSession[]; loaded: boolean; error: string | null }>(() => ({
  sessions: [],
  loaded: false,
  error: null,
}))

export const errorText = (error: unknown): string =>
  error instanceof Error
    ? error.message
    : typeof error === 'object' && error !== null && 'message' in error
      ? String(error.message)
      : String(error)

export async function refreshWebSessions(): Promise<WebSession[]> {
  try {
    const sessions = await invoke<WebSession[]>('web_sessions_list')
    useWebTerminals.setState({ sessions, loaded: true, error: null })
    return sessions
  } catch (error) {
    useWebTerminals.setState({ loaded: true, error: errorText(error) })
    return useWebTerminals.getState().sessions
  }
}

export async function openWebTerminal({ id, label }: Pick<WebSession, 'id' | 'label'>): Promise<void> {
  showScreen('work')
  await editorService().openInput({ kind: WEB_TERMINAL_KIND, key: `${WEB_TERMINAL_KIND}:${id}`, data: { id, label } })
}

export const LAUNCH_WAIT_MS = 10_000
const LAUNCH_POLL_MS = 400

/**
 * Asks the desktop for a new terminal and opens it once it shows up in the list. The request is
 * only accepted here: a desktop that cannot start it says why on its own screen.
 */
export async function launchWebTerminal(folder: string, profileId: string): Promise<boolean> {
  const before = new Set((await refreshWebSessions()).map((session) => session.id))
  await invoke('web_launch_terminal', { folder, profileId })
  for (let waited = 0; waited < LAUNCH_WAIT_MS; waited += LAUNCH_POLL_MS) {
    await new Promise((resolve) => setTimeout(resolve, LAUNCH_POLL_MS))
    const started = (await refreshWebSessions()).find((session) => !before.has(session.id))
    if (started) {
      await openWebTerminal(started)
      return true
    }
  }
  return false
}
