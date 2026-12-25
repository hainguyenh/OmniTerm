/** What the browser's screens share: which one is shown, and how often the connection came back. */
import { create } from 'zustand'

export type WebScreen = 'sessions' | 'work' | 'files' | 'git' | 'plugins'

/** The screens a tablet or desktop shows in its side panel. */
export type SideScreen = Extract<WebScreen, 'sessions' | 'files' | 'git'>

export const isSideScreen = (screen: WebScreen): screen is SideScreen =>
  screen === 'sessions' || screen === 'files' || screen === 'git'

const SIDEBAR_KEY = 'omniterm.web.sidebar'

/** Open unless this browser hid it before. Storage may be refused, which is not an error. */
function readSidebarOpen(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) !== 'hidden'
  } catch {
    return true
  }
}

export const useWebState = create<{
  screen: WebScreen
  /** Whether the side panel of a tablet or desktop is open. */
  sidebarOpen: boolean
  /** Counts reconnects: what streams from the server is built again when it changes. */
  generation: number
  /** The desktop has closed or switched its project and the browser is catching up. */
  following: boolean
}>(() => ({ screen: 'sessions', sidebarOpen: readSidebarOpen(), generation: 0, following: false }))

useWebState.subscribe((state, previous) => {
  if (state.sidebarOpen === previous.sidebarOpen) return
  try {
    window.localStorage.setItem(SIDEBAR_KEY, state.sidebarOpen ? 'shown' : 'hidden')
  } catch {
    // Without storage the choice lasts as long as the page.
  }
})

export function showScreen(screen: WebScreen): void {
  // Asking for the editor or the plugins leaves a hidden side panel hidden.
  useWebState.setState(isSideScreen(screen) ? { screen, sidebarOpen: true } : { screen })
}
