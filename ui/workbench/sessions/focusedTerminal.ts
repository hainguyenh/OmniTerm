import type { MouseEvent } from 'react'

import { fileKey, useTabs } from '../../ide/editor/core/controller'
import { HOME_KEY, HOME_KIND, SESSION_KIND, draftFolder, sessionKey } from '../../ide/features/agents/model'
import { isCurrentChatTerminalTarget, resolveChatTerminalFolder, type ChatTerminalTarget } from '../../ide/features/agents/chatTerminalFolder'
import { useAgents } from '../../ide/features/agents/store'
import { isRemoteWindow, useRemote } from '../../ide/platform/remote'
import { useProject } from '../../ide/platform/project'
import { localTerminalPath, openTerminalHere } from '../../platform/terminalFolder'

import { openPaneQuickStart, usePaneQuickStart } from './paneQuickStartStore'
import { waitingSessionId } from './chatWaitingInput'
import { sessionById, useSessionBridge } from './sessionBridge'
import { parseSessionInput } from './sessionInput'

export const FOCUSED_TERMINAL_HINT = 'Ctrl+click to open a terminal in the focused pane’s folder'

/** Both the standalone and the workbench Sessions headers share the same modifier behavior. */
export function toggleQuickStart(event: MouseEvent, open: boolean, setOpen: (open: boolean) => void) {
  if (event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && openFocusedTerminal(() => setOpen(true))) {
    setOpen(false)
  } else {
    pendingRequest++
    setOpen(!open)
  }
}

/** False means use the normal launcher, not another pane's last folder. */
let pendingRequest = 0

function activeInput() {
  const { panes, activePane } = useTabs.getState()
  const pane = panes[activePane]
  return { activePane, input: pane?.tabs.find(tab => tab.id === pane.active)?.input }
}

function openFocusedChat(target: ChatTerminalTarget | null, denied: () => void): boolean {
  const { project } = useProject.getState()
  const seq = pendingRequest
  const picker = usePaneQuickStart.getState().target
  const { activePane, input } = activeInput()
  let moved = false
  const samePane = () => {
    const active = activeInput()
    return active.activePane === activePane && active.input === input
  }
  const stop = useTabs.subscribe(() => { moved ||= !samePane() })
  const stopRemote = useRemote.subscribe(() => { moved ||= isRemoteWindow() })
  const current = () => !isRemoteWindow() && seq === pendingRequest && !moved && samePane()
    && useProject.getState().project === project && usePaneQuickStart.getState().target === picker
    && (!target || !project || isCurrentChatTerminalTarget(project, target))
  const resolution = target ? resolveChatTerminalFolder(target, current) : Promise.resolve(null)
  void resolution.then((folder) => {
    stop()
    stopRemote()
    if (!current()) return
    if (!openTerminalHere(folder)) denied()
  })
  return true
}

export function openFocusedTerminal(denied = openPaneQuickStart): boolean {
  pendingRequest++
  // No remote path may become a local shell cwd. A remote shortcut is a no-op;
  // the ordinary launch action remains available and still requires explicit use.
  if (isRemoteWindow()) return true
  const { input } = activeInput()
  if (!input) return false

  const id = parseSessionInput(input) ?? waitingSessionId(input)
  if (id) {
    const session = sessionById(id)
    const api = useSessionBridge.getState().api
    if (session?.connType !== 'LOCAL' || !localTerminalPath(session.cwd)) return false
    // Reuse the shell/workspace only if the session's published folder and identity are current.
    return api?.newLocalSessionLike?.(id, session) ?? false
  }
  if (input.kind === SESSION_KIND) {
    const task = (input.data as { task?: unknown } | null)?.task
    const chat = typeof task === 'string' && input.key === sessionKey(task) ? useAgents.getState().tasks.get(task) : null
    return openFocusedChat(chat ? { kind: 'task', task: chat } : null, denied)
  }
  if (input.kind === HOME_KIND && input.key === HOME_KEY) {
    return openFocusedChat({
      kind: 'draft',
      folder: draftFolder(useProject.getState().project, useAgents.getState().draft.projectRoot),
    }, denied)
  }
  if (input.kind !== 'file' || typeof input.path !== 'string' || input.key !== fileKey(input.path)) return false
  const path = localTerminalPath(input.path)
  if (!path || path.endsWith('/')) return false
  // Keep the separator at drive and filesystem roots (D:/ and /).
  const separator = path.lastIndexOf('/')
  return openTerminalHere(path.slice(0, separator === 0 || path[separator - 1] === ':' ? separator + 1 : separator))
}
