import type { AgentChatProfile } from '../../ide/bindings'
import { isBoundProfile, type ChatProfileSelection } from '../../ide/features/agents/profileIdentity'
import type { ClaudeProfileChoice, QuickStartAgent } from '../../utils/sessionQuickStart'

import type { AgentViewMode } from './chatViewMode'

interface ProfileChoice {
  label: string
  command: string
  profile?: ChatProfileSelection
}

/** A terminal runs the selected launcher; a wrapper passes only a native account id. */
export function launchProfiles(
  agent: QuickStartAgent,
  mode: AgentViewMode,
  terminals: readonly ClaudeProfileChoice[],
  chats: readonly AgentChatProfile[],
): readonly ProfileChoice[] {
  if (mode === 'terminal') return agent.id === 'claude' ? terminals : []
  const command = agent.command
  if (!command) return []
  const supported = chats.filter(profile => profile.agent === agent.id && isBoundProfile(profile))
  if (!supported.length) return []
  return [
    { label: `${agent.label} (default)`, command },
    ...supported.map(({ displayName, profileId, profileBindingKey }) => ({
      label: displayName, command, profile: { profileId, profileBindingKey },
    })),
  ]
}
