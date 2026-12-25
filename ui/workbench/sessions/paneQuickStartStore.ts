import { create } from 'zustand'

import { useTabs } from '../../ide/editor/core/controller'
import { setActivePane } from '../../ide/editor/core/model/tabs'
import { selectedWorkspaceId, useWorkspaceStore } from '../../platform/workspaceStore'
import { QUICK_START_WIDTH, quickStartProjects } from '../../utils/sessionQuickStart'
import { useShellPanels } from '../shellPanelsStore'

import { activeTabFolder } from './activeTabFolder'

/** The action of an empty pane's "New session…" button. */
export const NEW_SESSION_IN_PANE = 'omniterm.newSessionInPane'

interface PaneQuickStartTarget {
  /** The pane the started session opens in. */
  paneId: string
  /** Viewport point of the picker's top-left corner. */
  at: { x: number; y: number }
  /** Folder of the terminal or chat the pane showed: its project is chosen to begin with. */
  folder: string | null
}

interface PaneQuickStartState {
  target: PaneQuickStartTarget | null
}

/** The session picker an empty pane opened, if any: one at a time. */
export const usePaneQuickStart = create<PaneQuickStartState>(() => ({ target: null }))

/** Near the top of the pane, centred: where its "New session…" button sits. */
function anchorOf(paneId: string): { x: number; y: number } {
  const rect = document.querySelector(`[data-pane-id="${CSS.escape(paneId)}"]`)?.getBoundingClientRect()
  if (!rect) return { x: 48, y: 72 }
  return { x: rect.left + Math.max(0, (rect.width - QUICK_START_WIDTH) / 2), y: rect.top + Math.min(96, rect.height / 4) }
}

/** Opens the session picker (project, then terminal or agent) for the active pane. */
export function openPaneQuickStart(): void {
  const paneId = useTabs.getState().activePane
  usePaneQuickStart.setState({ target: { paneId, at: anchorOf(paneId), folder: activeTabFolder(paneId) } })
}

/**
 * A bare "new session" request (the pane's "+", Ctrl+N, the command palette) in a workspace of
 * several folders asks which folder first: opens the picker for the active pane and returns true.
 * With one folder (or no workspace) it opens nothing and returns false, so the session starts at
 * once as it always has.
 */
export function openPaneQuickStartForFolders(): boolean {
  const workspaces = useShellPanels.getState().sessions?.workspaces
  const workspaceId = selectedWorkspaceId(useWorkspaceStore.getState().selection)
  if (!workspaces || !workspaceId) return false
  const folders = quickStartProjects(workspaces.filter((workspace) => workspace.id === workspaceId))
  if (folders.length < 2) return false
  openPaneQuickStart()
  return true
}

export function closePaneQuickStart(): void {
  usePaneQuickStart.setState({ target: null })
}

/**
 * Makes the picker's pane the active one again just before the session starts, so its new tab
 * opens there even when the user clicked elsewhere while the picker was open.
 */
export function focusPickerPane(paneId: string): void {
  const tabs = useTabs.getState()
  if (tabs.panes[paneId] && tabs.activePane !== paneId) useTabs.setState(setActivePane(tabs, paneId), true)
}
