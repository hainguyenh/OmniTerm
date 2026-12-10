/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ClaudeSessionStats, SubAgentSummary } from '../../utils/claudeSessionStats'
import { ClaudeModelButton } from '../ClaudeModelButton'

const context = (tokens: number) => ({ tokens, window: 200_000, autoCompactThreshold: 167_000 })

const agent = (overrides: Partial<SubAgentSummary>): SubAgentSummary => ({
  agentId: 'a1',
  description: 'Review the diff',
  agentType: 'code-reviewer',
  state: 'running',
  modelLabel: 'Sonnet 5.5',
  effort: 'High',
  context: context(40_000),
  ...overrides,
})

function statsWith(subAgents: SubAgentSummary[]): ClaudeSessionStats {
  return {
    sessionId: 's',
    modelId: 'claude-opus-5-5',
    modelLabel: 'Opus 5.5',
    effort: 'Medium',
    display: 'Opus 5.5 - Medium',
    context: context(123_000),
    cache: { lastTurn: 0.98, session: 0.95 },
    subAgents,
  }
}

const api = vi.hoisted(() => ({
  claudeSessionStats: vi.fn(),
  claudeSubAgentTranscript: vi.fn(),
}))

beforeEach(() => {
  api.claudeSessionStats.mockReset()
  api.claudeSubAgentTranscript.mockReset()
  api.claudeSubAgentTranscript.mockResolvedValue({
    text: '## User\n\nReview the diff\n\n## Claude\n\nLooks fine.\n\n',
    nextOffset: 100,
    speaker: 'claude',
    more: false,
    reset: false,
  })
  Object.defineProperty(window, 'omnitermAPI', { value: { agentSessions: api }, configurable: true, writable: true })
})
afterEach(cleanup)

function mount(label?: string) {
  return render(<ClaudeModelButton profileDir="C:/p" sessionId="s" label={label} />)
}

describe('ClaudeModelButton label', () => {
  it('shows the presence label and no badge while no sub-agent runs', async () => {
    api.claudeSessionStats.mockResolvedValue(statsWith([agent({ state: 'finished' })]))
    mount('Opus 5.5 - Medium')
    await waitFor(() => expect(api.claudeSessionStats).toHaveBeenCalledWith('C:/p', 's'))
    expect(screen.getByTestId('status-bar-session-model')).toHaveTextContent('Opus 5.5 - Medium')
    expect(screen.queryByTestId('subagent-badge')).toBeNull()
  })

  it('adds a badge with the number of running sub-agents', async () => {
    api.claudeSessionStats.mockResolvedValue(
      statsWith([agent({ agentId: 'a' }), agent({ agentId: 'b' }), agent({ agentId: 'c' }), agent({ agentId: 'd', state: 'finished' })]),
    )
    mount('Opus 5.5 - Medium')
    expect(await screen.findByTestId('subagent-badge')).toHaveTextContent('\u00b7 3 agents')
    expect(screen.getByTestId('status-bar-session-model')).toHaveTextContent(/Opus 5\.5 - Medium\s*\u00b7 3 agents/)
  })

  it('uses singular wording for one agent', async () => {
    api.claudeSessionStats.mockResolvedValue(statsWith([agent({})]))
    mount('Opus 5.5 - Medium')
    expect(await screen.findByTestId('subagent-badge')).toHaveTextContent('\u00b7 1 agent')
  })

  it('falls back to the transcript label when presence has none, and hides when neither is known', async () => {
    api.claudeSessionStats.mockResolvedValue(statsWith([]))
    mount()
    expect(await screen.findByText('Opus 5.5 - Medium')).toBeInTheDocument()
    cleanup()
    api.claudeSessionStats.mockResolvedValue(null)
    const { container } = mount()
    await waitFor(() => expect(api.claudeSessionStats).toHaveBeenCalledTimes(2))
    expect(container).toBeEmptyDOMElement()
  })
})

describe('ClaudeModelButton popover', () => {
  async function openPopover(subAgents: SubAgentSummary[]) {
    api.claudeSessionStats.mockResolvedValue(statsWith(subAgents))
    mount('Opus 5.5 - Medium')
    await waitFor(() => expect(api.claudeSessionStats).toHaveBeenCalled())
    await act(async () => {})
    fireEvent.click(screen.getByTestId('status-bar-session-model'))
    return screen.findByTestId('claude-session-popover')
  }

  it('shows context against the auto-compact point, cache hit rates and sub-agents', async () => {
    const popover = await openPopover([agent({ agentId: 'a' }), agent({ agentId: 'b', state: 'finished', description: null, agentType: 'Explore' })])

    expect(popover).toHaveTextContent('Opus 5.5 - Medium')
    expect(screen.getByTestId('context-summary')).toHaveTextContent('123k / 167k (auto-compact)')
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '74')
    expect(screen.getByTestId('cache-last')).toHaveTextContent('98%')
    expect(screen.getByTestId('cache-session')).toHaveTextContent('95%')
    expect(screen.getByTestId('subagent-count')).toHaveTextContent('2 (1 running, 1 finished)')
    const rows = screen.getAllByTestId('subagent-row')
    expect(rows[0]).toHaveTextContent('Review the diff')
    expect(rows[0]).toHaveTextContent('Sonnet 5.5 - High')
    expect(rows[0]).toHaveTextContent('ctx 40k')
    expect(rows[1]).toHaveAttribute('data-state', 'finished')
    expect(rows[1]).toHaveTextContent('Explore')
  })

  it('shows dashes for cache rates before the first request and none for sub-agents', async () => {
    api.claudeSessionStats.mockResolvedValue({ ...statsWith([]), cache: { lastTurn: null, session: null } })
    mount('Opus 5.5 - Medium')
    await act(async () => {})
    fireEvent.click(screen.getByTestId('status-bar-session-model'))

    expect(await screen.findByTestId('cache-last')).toHaveTextContent('\u2014')
    expect(screen.getByTestId('subagent-count')).toHaveTextContent('none')
    expect(screen.queryAllByTestId('subagent-row')).toHaveLength(0)
  })

  it('toggles closed on a second click', async () => {
    await openPopover([])
    fireEvent.click(screen.getByTestId('status-bar-session-model'))
    expect(screen.queryByTestId('claude-session-popover')).toBeNull()
  })

  it('opens a read-only viewer of the clicked sub-agent and keeps it live', async () => {
    await openPopover([agent({ agentId: 'abc123' })])

    fireEvent.click(screen.getByTestId('subagent-row'))

    expect(await screen.findByTestId('subagent-viewer-text')).toHaveTextContent('Looks fine.')
    expect(api.claudeSubAgentTranscript).toHaveBeenCalledWith('C:/p', 's', 'abc123', 0, null)
    expect(screen.queryByTestId('claude-session-popover')).toBeNull()
    expect(screen.getByText(/Read-only/)).toBeInTheDocument()
    expect(screen.getByTestId('subagent-viewer-details')).toHaveTextContent('code-reviewer \u00b7 Sonnet 5.5 - High \u00b7 running')
    // Nothing in the viewer takes input: there is no way to type to the agent from here.
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(document.querySelector('[data-testid="subagent-viewer"] :is(input, textarea)')).toBeNull()

    fireEvent.click(within(document.querySelector('[data-dialog-footer]') as HTMLElement).getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('subagent-viewer')).toBeNull()
  })

  it('says so when the sub-agent transcript cannot be read', async () => {
    api.claudeSubAgentTranscript.mockResolvedValue(null)
    await openPopover([agent({ agentId: 'abc123' })])

    fireEvent.click(screen.getByTestId('subagent-row'))

    expect(await screen.findByText('The sub-agent transcript could not be read.')).toBeInTheDocument()
  })
})
