import { chatViewLink, setChatViewLink } from './chatViewLinks'
import { agentViewMode } from './chatViewMode'

/**
 * Whether a pane recreated at startup comes back as the chat it showed: a Claude pane whose chat
 * held its session, while chat is the remembered mode. Its CLI is then not resumed (the chat task
 * holds the session); otherwise the pane shows its terminal again and the CLI resumes as before.
 */
export function restoresAsChat(tabId: string, agent: string | undefined): boolean {
  const link = chatViewLink(tabId)
  if (link?.showing !== 'chat') return false
  if (agent === 'claude' && agentViewMode('claude') === 'chat') return true
  setChatViewLink(tabId, { ...link, showing: 'terminal' })
  return false
}
