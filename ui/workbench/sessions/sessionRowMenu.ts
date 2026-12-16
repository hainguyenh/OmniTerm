import type { AgentChatProfile } from '../../ide/bindings'
import type { ChatProfileSelection } from '../../ide/features/agents/profileIdentity'
import { confirmProcessStop } from '../../ide/platform/confirmProcessStop'
import { getQuotaState, quotaCommands } from '../../features/agent-quota/quotaStore'
import { isHeld } from '../../features/agent-quota/quotaGuard'
import type { MenuItem } from '../../ide/ui/Menu'
import { DEFAULT_CLAUDE_CHOICE, QUICK_START_AGENTS, type ClaudeProfileChoice, type QuickStartAgent, type QuickStartProject } from '../../utils/sessionQuickStart'
import { undockSession } from '../terminalDock/terminalDockStore'

import { launchAgent } from './agentLauncher'
import { DEFAULT_LAUNCH, agentViewMode, type AgentViewMode } from './chatViewMode'
import { launchProfiles } from './launchProfiles'
import { sessionById, useSessionBridge } from './sessionBridge'
import { sessionTabMenuItems } from './sessionTabMenu'

/**
 * Suspend / Resume of the agent in a session, through the quota monitor's freeze (the same one it
 * applies at the limit). Null when no agent the monitor follows runs there.
 */
function suspendItem(sessionId: string): MenuItem | null {
  const state = getQuotaState()
  const terminal = state.terminals[sessionId]
  if (!terminal) return null
  const held = isHeld(state.guards[terminal.instanceKey])
  return held
    ? { label: 'Resume Agent', icon: 'resume', run: () => quotaCommands().resume(sessionId) }
    : { label: 'Suspend Agent', icon: 'pause', run: () => quotaCommands().suspend(sessionId) }
}

/** Ends a session after the usual confirmation; its tab (or dock tab) goes with it. */
export async function killSession(sessionId: string): Promise<void> {
  const session = sessionById(sessionId)
  if (!session || !(await confirmProcessStop('terminal', session.name))) return
  if (sessionById(sessionId)?.connId !== session.connId) return
  undockSession(sessionId)
  useSessionBridge.getState().api?.killSession(sessionId)
}

/** The context menu of a live session row in the Sessions tool window. */
export function sessionRowMenuItems(sessionId: string, show: () => void): MenuItem[] {
  if (!sessionById(sessionId)) return []
  const suspend = suspendItem(sessionId)
  return [
    { label: 'Show', icon: 'eye', run: show },
    ...(suspend ? [{ kind: 'separator' } as const, suspend] : []),
    ...sessionTabMenuItems(sessionId),
    { kind: 'separator' },
    { label: 'Kill Session', icon: 'close', run: () => void killSession(sessionId) },
  ]
}

/**
 * The context menu of a project's "Claude" link: start Claude in the project with one of the
 * profiles found on this machine. The default is always listed, so the menu is never empty.
 */
export function claudeProfileMenuItems(
  project: QuickStartProject,
  start: (project: QuickStartProject, command: string | null) => void,
  claudeProfiles: readonly ClaudeProfileChoice[],
): MenuItem[] {
  const choices = claudeProfiles.length ? claudeProfiles : [DEFAULT_CLAUDE_CHOICE]
  return [
    { kind: 'header', label: 'Start Claude with profile' },
    ...choices.map((choice): MenuItem => ({
      label: choice.label,
      verbatim: true,
      icon: 'agent-claude',
      run: () => start(project, choice.command),
    })),
  ]
}

type Start = (project: QuickStartProject, command: string | null) => void

function launchItem(
  agent: QuickStartAgent, label: string, mode: AgentViewMode,
  project: QuickStartProject, start: Start,
  terminals: readonly ClaudeProfileChoice[], chats: readonly AgentChatProfile[],
): MenuItem {
  const choices = launchProfiles(agent, mode, terminals, chats)
  const begin = (command: string | null, profile?: ChatProfileSelection) =>
    launchAgent(project, command, (_, command) => start(project, command), mode, profile)
  return {
    label,
    icon: agent.command ? (agent.icon ?? `agent-${agent.id}`) : 'terminal',
    run: () => begin(agent.command),
    ...(choices.length > 1 ? {
      submenu: choices.map((choice): MenuItem => ({
        label: choice.label,
        verbatim: true,
        run: () => begin(choice.command, choice.profile),
      })),
    } : {}),
  }
}

/** The context menu (and "+") of a project in the Sessions tool window: start a session in it. */
export function projectStartMenuItems(
  project: QuickStartProject,
  start: Start,
  terminals: readonly ClaudeProfileChoice[] = [],
  chats: readonly AgentChatProfile[] = [],
): MenuItem[] {
  const mode = agentViewMode(DEFAULT_LAUNCH)
  return [
    { kind: 'header', label: project.label },
    ...QUICK_START_AGENTS.map(agent => launchItem(
      agent, agent.command ? `New ${agent.label} Session` : 'New Terminal', mode, project, start, terminals, chats,
    )),
    ...agentChatMenuItems(project, start, true, chats, terminals),
  ]
}

export function agentChatMenuItems(
  project: QuickStartProject,
  start: Start,
  alternateOnly = false,
  chats: readonly AgentChatProfile[] = [],
  terminals: readonly ClaudeProfileChoice[] = [],
): MenuItem[] {
  const agents = QUICK_START_AGENTS.filter(agent => agent.command)
  const modes = agentViewMode(DEFAULT_LAUNCH) === 'chat' ? ['chat', 'terminal'] as const : ['terminal', 'chat'] as const
  return modes.slice(alternateOnly ? 1 : 0).flatMap((mode): MenuItem[] => [
    { kind: 'header', label: mode === 'chat' ? 'Wrapper chat' : 'Terminal CLI' },
    ...agents.map(agent => launchItem(
      agent, mode === 'chat' ? `${agent.label} chat` : `${agent.label} CLI`, mode, project, start, terminals, chats,
    )),
  ])
}
