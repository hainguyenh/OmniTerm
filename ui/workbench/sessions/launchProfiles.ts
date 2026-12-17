import type { AgentChatProfile } from '../../ide/bindings'
import type { ChatProfileSelection } from '../../ide/features/agents/profileIdentity'
import { wrapperProfileChoices } from '../../ide/features/agents/wrapperProfileChoices'
import type { MenuItem } from '../../ide/ui/Menu'
import type { ClaudeProfileChoice, QuickStartAgent } from '../../utils/sessionQuickStart'

import type { AgentViewMode } from './chatViewMode'

type ProfileChoice =
  | { key: string; label: string; command: string; profile?: ChatProfileSelection; disabled?: false }
  | { key: string; label: string; disabled: true }

/** A terminal runs its launcher; a wrapper accepts only its own verified account binding. */
export function launchProfiles(
  agent: QuickStartAgent,
  mode: AgentViewMode,
  terminals: readonly ClaudeProfileChoice[],
  chats: readonly AgentChatProfile[],
): readonly ProfileChoice[] {
  if (mode === 'terminal') {
    return agent.id === 'claude' ? terminals.map((choice) => ({ key: choice.command, ...choice })) : []
  }
  const command = agent.command
  if (!command) return []
  const choices = wrapperProfileChoices(agent.id, chats, terminals)
  if (!choices.length) return []
  return [
    { key: command, label: `${agent.label} (default)`, command },
    ...choices.map((choice): ProfileChoice => choice.kind === 'profile'
      ? { key: choice.key, label: choice.label, command, profile: choice.selection }
      : { key: choice.key, label: choice.label, disabled: true }),
  ]
}

export function launchProfileMenuItems(
  choices: readonly ProfileChoice[],
  start: (command: string, profile?: ChatProfileSelection) => void,
): MenuItem[] {
  return choices.map((choice): MenuItem => ({
    id: choice.key,
    label: choice.label,
    verbatim: true,
    ...(choice.disabled ? { disabled: true } : { run: () => start(choice.command, choice.profile) }),
  }))
}
