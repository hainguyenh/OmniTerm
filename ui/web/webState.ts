/** What the browser's screens share: which one is shown, and how often the connection came back. */
import { create } from 'zustand'

export type WebScreen = 'sessions' | 'work' | 'files' | 'git' | 'plugins'

export const useWebState = create<{
  screen: WebScreen
  /** Whether the tablet's side panel is open. */
  sidebarOpen: boolean
  /** Counts reconnects: what streams from the server is built again when it changes. */
  generation: number
  /** The desktop has closed or switched its project and the browser is catching up. */
  following: boolean
}>(() => ({ screen: 'sessions', sidebarOpen: true, generation: 0, following: false }))

export function showScreen(screen: WebScreen): void {
  useWebState.setState({ screen, sidebarOpen: true })
}
