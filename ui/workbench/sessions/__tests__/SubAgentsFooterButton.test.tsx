/** @vitest-environment jsdom */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ClaudeSessionStats, SubAgentSummary } from '../../../utils/claudeSessionStats'
import { SubAgentsFooterButton } from '../SubAgentsFooterButton'

const presence = vi.hoisted(() => ({ value: undefined as unknown }))
vi.mock('../../../utils/agentPresenceStore', () => ({ usePanePresence: () => presence.value }))

const context = { tokens: 1_000, window: 200_000, autoCompactThreshold: 167_000 }
const agent = (agentId: string, state: SubAgentSummary['state']): SubAgentSummary => ({
  agentId,
  description: 'Review the diff',
  agentType: 'code-reviewer',
  state,
  modelLabel: 'Sonnet 5.5',
  effort: 'High',
  context,
})
const statsWith = (subAgents: SubAgentSummary[]): ClaudeSessionStats => ({
  sessionId: 's',
  modelId: null,
  modelLabel: null,
  effort: null,
  display: null,
  context,
  cache: { lastTurn: null, session: null },
  subAgents,
})

const api = vi.hoisted(() => ({ claudeSessionStats: vi.fn(), claudeSubAgentTranscript: vi.fn() }))

beforeEach(() => {
  api.claudeSessionStats.mockReset()
  presence.value = { agent: 'claude', profileDir: 'C:/p', claudeSessionId: 's' }
  Object.defineProperty(window, 'omnitermAPI', { value: { agentSessions: api }, configurable: true, writable: true })
})
afterEach(cleanup)

describe('SubAgentsFooterButton', () => {
  it('shows the number of running sub-agents', async () => {
    api.claudeSessionStats.mockResolvedValue(statsWith([agent('a', 'running'), agent('b', 'running'), agent('c', 'finished')]))
    render(<SubAgentsFooterButton sessionId="pane" />)
    const button = await screen.findByTestId('agent-footer-subagents')
    expect(button).toHaveTextContent('2')
    expect(button).toHaveAttribute('data-running', '2')
  })

  it('shows nothing without sub-agents', async () => {
    api.claudeSessionStats.mockResolvedValue(statsWith([]))
    render(<SubAgentsFooterButton sessionId="pane" />)
    await waitFor(() => expect(api.claudeSessionStats).toHaveBeenCalled())
    expect(screen.queryByTestId('agent-footer-subagents')).toBeNull()
  })

  it('shows nothing for a pane that is not a Claude conversation', () => {
    presence.value = { agent: 'codex' }
    render(<SubAgentsFooterButton sessionId="pane" />)
    expect(screen.queryByTestId('agent-footer-subagents')).toBeNull()
    expect(api.claudeSessionStats).not.toHaveBeenCalled()
  })
})
