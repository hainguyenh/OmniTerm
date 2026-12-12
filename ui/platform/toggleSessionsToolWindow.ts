import { slotOfId, toggleToolWindow } from '../ide/workbench/toolwindows/store'

/** The Sessions panel's tool window id (registered in `registerShellToolWindows`). */
export const SESSIONS_TOOL_WINDOW = 'omniterm.sessions'

/**
 * Shows the Sessions panel when hidden and hides it when shown: what Toggle Sessions Panel (Ctrl+B)
 * does. Returns false while the workbench has not registered the panel yet.
 */
export function toggleSessionsToolWindow(): boolean {
  if (!slotOfId(SESSIONS_TOOL_WINDOW)) return false
  toggleToolWindow(SESSIONS_TOOL_WINDOW)
  return true
}
