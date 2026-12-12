import { registerKeyClaim } from '../../ide/platform/keymap'
import { isNewPaneShortcut } from '../../utils/shortcuts'

/** The same places the window handler (`useAppShortcuts`) treats as "a pane has focus". */
const PANE_FOCUS = '.xterm, [data-pane-header]'

type NewPaneKeyEvent = Pick<KeyboardEvent, 'target' | 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>

/**
 * Ctrl+Alt+N opens a new terminal in the next pane, but the IntelliJ keymap binds it to Inline and
 * New Branch, and the workbench dispatcher runs first and stops the key. Inside a terminal pane the
 * keystroke is left alone so it reaches the window handler; in the code editor it stays the IDE's.
 */
export function claimsNewPaneShortcut(event: NewPaneKeyEvent): boolean {
  if (!isNewPaneShortcut(event)) return false
  return event.target instanceof Element && !!event.target.closest(PANE_FOCUS)
}

/** Leaves the new-pane shortcut in terminal panes to the window handler; returns the uninstaller. */
export function installNewPaneKeyClaim(): () => void {
  return registerKeyClaim((event) => claimsNewPaneShortcut(event))
}
