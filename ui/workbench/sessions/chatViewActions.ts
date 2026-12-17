/**
 * "Show Chat / Show Terminal" for panes running Claude Code: a button in the pane's editor actions
 * and a command-palette action. The chat is an agent-session editor tab opened in the pane's own
 * group; closing that tab hands the session back to the pane's terminal.
 */
import { useTabs } from '../../ide/editor/core/controller'
import { registerAction } from '../../ide/platform/actions'
import { clearContext, setContext } from '../../ide/platform/context'
import { notifications, registerEditorKind, registerMenuSlotItem } from '../../ide/workbench/contributions'
import { getPanePresence, subscribePanePresence } from '../../utils/agentPresenceStore'

import { askInterruptToSwitch } from './ChatHandoverPrompt'
import { ChatWaitingEditor } from './ChatWaitingEditor'
import { closeWaitingChat, openWaitingChat, WAITING_KIND } from './chatWaitingInput'
import { showTaskTab, switchToChat, switchToTerminal, type HandoverResult } from './chatHandover'
import { chatPanes, paneShowingTask, paneViewMode, subscribeChatViewLinks } from './chatViewLinks'
import { setAgentViewMode, type AgentViewMode } from './chatViewMode'
import { activeChatTask, openChatTasks } from './chatViewTabs'
import { useSessionBridge } from './sessionBridge'
import { showSessionTab } from './sessionTabActions'
import { activeSessionId } from './sessionToolbar'

export const TOGGLE_AGENT_CHAT = 'omniterm.toggleAgentChat'
/** Context key: the active tab is a pane whose Claude Code CLI shows its terminal. */
export const ACTIVE_TAB_IS_CLAUDE = 'omniterm.activeTabIsClaude'
/** Context key: the active tab is the chat a pane hands its Claude session to. */
export const ACTIVE_TAB_IS_PANE_CHAT = 'omniterm.activeTabIsPaneChat'

/** The pane the toggle acts on, and the side it switches the pane to. */
function toggleTarget(): { tabId: string; to: AgentViewMode } | null {
  const session = activeSessionId()
  if (session && getPanePresence(session)?.agent === 'claude' && paneViewMode(session) === 'terminal') {
    return { tabId: session, to: 'chat' }
  }
  const task = activeChatTask()
  const pane = task ? paneShowingTask(task) : undefined
  return pane ? { tabId: pane, to: 'terminal' } : null
}

const NOTICE: Record<Exclude<HandoverResult, { ok: true }>['reason'], { title: string; body: string }> = {
  'busy': { title: 'Claude is working', body: 'Switch once the current turn has finished.' },
  'no-session': { title: 'No linked Claude session', body: 'This chat is no longer linked to a terminal session.' },
  'unsupported': { title: 'No chat for this pane', body: 'Only a local pane running Claude Code can be shown as a chat.' },
  'error': { title: 'Could not switch the pane', body: 'The pane keeps its terminal.' },
}

async function report(result: HandoverResult, tabId: string, to: AgentViewMode, pane?: string): Promise<void> {
  if (result.ok) {
    setAgentViewMode('claude', to)
    if (to === 'terminal') showSessionTab(tabId)
    else await closeWaitingChat(tabId)
    return
  }
  if (to === 'chat' && result.reason === 'no-session' && !result.message && pane) {
    try {
      await openWaitingChat(tabId, pane)
      return
    } catch {
      result = { ok: false, reason: 'error', message: 'The waiting chat could not be opened. The terminal is unchanged.' }
    }
  }
  const notice = NOTICE[result.reason]
  notifications().notify({
    level: result.reason === 'error' ? 'error' : 'info',
    title: notice.title,
    body: result.message ?? notice.body,
    key: `agent-chat:${tabId}`,
    userInitiated: true,
  })
}

/** Switches the active Claude pane to its chat, or the active pane chat back to its terminal. */
async function toggleAgentChat(): Promise<void> {
  const target = toggleTarget()
  if (!target) return
  if (target.to === 'terminal') {
    await report(await switchToTerminal(target.tabId), target.tabId, 'terminal')
    return
  }
  const pane = useTabs.getState().activePane
  let result = await switchToChat(target.tabId)
  if (!result.ok && result.reason === 'busy' && !result.message) {
    if ((await askInterruptToSwitch()) !== 'interrupt') return
    result = await switchToChat(target.tabId, { interrupt: true })
  }
  await report(result, target.tabId, 'chat', pane)
}

function syncContext(): void {
  const target = toggleTarget()
  setContext(ACTIVE_TAB_IS_CLAUDE, target?.to === 'chat')
  setContext(ACTIVE_TAB_IS_PANE_CHAT, target?.to === 'terminal')
}

/**
 * A pane's chat tab closed by the user (not by a hand-over, which marks the pane as showing its
 * terminal first) gives the session back to the pane's terminal. A chat counts only once its tab
 * was seen open: right after a hand-over the tab may not have opened yet.
 */
function watchClosedChats(): () => void {
  const seen = new Set<string>()
  const check = () => {
    const open = openChatTasks()
    for (const [tabId, link] of chatPanes()) {
      if (open.has(link.taskId)) {
        seen.add(link.taskId)
      } else if (seen.delete(link.taskId)) {
        void switchToTerminal(tabId).then((result) => report(result, tabId, 'terminal'))
      }
    }
  }
  check()
  const stopTabs = useTabs.subscribe(check)
  const stopLinks = subscribeChatViewLinks(check)
  return () => {
    stopTabs()
    stopLinks()
  }
}

/**
 * Once the saved panes are back, a pane restored as its chat (`restoresAsChat`) whose chat tab the
 * editor did not reopen gets it opened: without it the pane would have neither its CLI nor its chat.
 */
function reopenRestoredChats(): () => void {
  let done = false
  const run = () => {
    if (done || !useSessionBridge.getState().restoreSettled) return
    done = true
    const open = openChatTasks()
    for (const [, link] of chatPanes()) if (!open.has(link.taskId)) showTaskTab(link.taskId)
  }
  run()
  return useSessionBridge.subscribe(run)
}

export function registerChatViewActions(): () => void {
  syncContext()
  const disposers = [
    registerEditorKind({
      kind: WAITING_KIND,
      component: ChatWaitingEditor,
      title: () => 'Claude Chat',
      icon: () => 'agent-claude',
      standalone: true,
      restorable: false,
    }),
    registerMenuSlotItem('editor.title', {
      action: TOGGLE_AGENT_CHAT,
      label: 'Show Chat',
      verbatim: true,
      icon: 'comment',
      when: ACTIVE_TAB_IS_CLAUDE,
    }),
    registerMenuSlotItem('editor.title', {
      action: TOGGLE_AGENT_CHAT,
      label: 'Show Terminal',
      verbatim: true,
      icon: 'toolwindow-terminal',
      when: ACTIVE_TAB_IS_PANE_CHAT,
    }),
    registerAction({
      id: TOGGLE_AGENT_CHAT,
      title: 'Show Chat / Show Terminal',
      category: 'Sessions',
      verbatim: true,
      run: toggleAgentChat,
    }),
    useTabs.subscribe(syncContext),
    subscribePanePresence(syncContext),
    subscribeChatViewLinks(syncContext),
    watchClosedChats(),
    reopenRestoredChats(),
  ]
  return () => {
    disposers.reverse().forEach((dispose) => dispose())
    clearContext(ACTIVE_TAB_IS_CLAUDE)
    clearContext(ACTIVE_TAB_IS_PANE_CHAT)
  }
}
