import { registerAction } from '../../ide/platform/actions'
import { clearContext, setContext } from '../../ide/platform/context'
import { provideEmptyPane, registerMenuSlotItem } from '../../ide/workbench/contributions'
import { omnitermActionId } from '../../platform/omnitermActions'
import { FOCUSED_TERMINAL_HINT, openFocusedTerminal } from '../sessions/focusedTerminal'
import { EmptyPaneLauncher } from '../sessions/EmptyPaneLauncher'
import { NEW_SESSION_IN_PANE, openPaneQuickStart } from '../sessions/paneQuickStartStore'

import { useTabs } from '../../ide/editor/core/controller'
import { activeSessionId } from '../sessions/sessionToolbar'

import { isMaximized, subscribeMaximized } from './layoutPresetStore'

/** The action that maximizes the active pane, or restores the layout from a maximized one. */
export const TOGGLE_MAXIMIZE_PANE = 'omniterm.toggleMaximizePane'

/** Context key: a pane fills the editor area. The title button then shows Restore, not Maximize. */
export const PANE_MAXIMIZED = 'omniterm.paneMaximized'

/** The action that opens a terminal in the next pane, in the working folder of the active session. */
export const NEW_TERMINAL_IN_NEXT_PANE = 'omniterm.newTerminalInNextPane'

/** Context key: the active editor tab is a terminal or agent session, so there is a folder to copy. */
export const ACTIVE_TAB_IS_SESSION = 'omniterm.activeTabIsSession'

/** Keeps `PANE_MAXIMIZED` in step with the layout. */
function trackMaximized(): () => void {
  const sync = () => setContext(PANE_MAXIMIZED, isMaximized())
  sync()
  const stop = subscribeMaximized(sync)
  return () => {
    stop()
    clearContext(PANE_MAXIMIZED)
  }
}

/** Keeps `ACTIVE_TAB_IS_SESSION` in step with the active tab. */
function trackSessionTab(): () => void {
  const sync = () => setContext(ACTIVE_TAB_IS_SESSION, activeSessionId() !== null)
  sync()
  const stop = useTabs.subscribe(sync)
  return () => {
    stop()
    clearContext(ACTIVE_TAB_IS_SESSION)
  }
}

/**
 * The buttons of every pane. Maximize acts on the editor shown, so it floats with the editor's
 * actions at its top-right corner (`editor.title`), after the button that opens a terminal in the
 * next pane in the same folder; the new session ends the pane's tab strip
 * (`editor.pane`). An empty pane of a split layout (a split of a session tab is one) shows the
 * session launcher inline: the project, then the terminal (default) or an agent. The floating
 * picker stays an action ("New Session in This Pane…") for the command palette and shortcuts.
 */
export function registerPaneTitleActions(): () => void {
  const disposers = [
    // First, so it sits just left of Maximize.
    registerMenuSlotItem('editor.title', {
      action: NEW_TERMINAL_IN_NEXT_PANE,
      label: 'New terminal in the next pane, same folder (Ctrl+Alt+N)',
      verbatim: true,
      icon: 'split',
      when: ACTIVE_TAB_IS_SESSION,
    }),
    trackSessionTab(),
    registerMenuSlotItem('editor.title', {
      action: TOGGLE_MAXIMIZE_PANE,
      label: 'Maximize this pane',
      verbatim: true,
      icon: 'fullscreen',
      when: `!${PANE_MAXIMIZED}`,
    }),
    registerMenuSlotItem('editor.title', {
      action: TOGGLE_MAXIMIZE_PANE,
      label: 'Restore the pane layout',
      verbatim: true,
      icon: 'fullscreen-exit',
      when: PANE_MAXIMIZED,
    }),
    trackMaximized(),
    registerMenuSlotItem('editor.pane', {
      action: omnitermActionId('newSession'),
      label: 'New terminal or agent session in this pane',
      verbatim: true,
      icon: 'plus',
      ctrlClick: { hint: FOCUSED_TERMINAL_HINT, run: openFocusedTerminal },
    }),
    registerAction({
      id: NEW_SESSION_IN_PANE,
      title: 'New Session in This Pane…',
      category: 'Sessions',
      verbatim: true,
      run: openPaneQuickStart,
    }),
    provideEmptyPane(EmptyPaneLauncher),
  ]
  return () => disposers.reverse().forEach((dispose) => dispose())
}
