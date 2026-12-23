/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Session = { id: string; connType: string; status: string }

const h = vi.hoisted(() => ({
  tabs: { activePane: 'p1', panes: {} as Record<string, { active: string | null; tabs: Array<{ id: string; input: unknown }> }> },
  sessions: [] as Session[],
  api: null as null | { reconnect: (id: string) => void; killSession: (id: string) => void },
  live: { latencies: {} as Record<string, number>, metrics: {} as Record<string, { latency?: number }>, connectedAt: {} as Record<string, number> },
  presence: null as null | { agent?: string; profileDir?: string; claudeSessionId?: string; modelInfo?: { display: string } },
  claude: vi.fn(),
  chips: vi.fn(),
}))

vi.mock('../../features/agent-quota/paneHosts', () => ({ FrozenSessionStatus: () => <i data-testid="frozen" /> }))
vi.mock('../../components/SessionMetricsChips', () => ({
  default: (props: unknown) => {
    h.chips(props)
    return <i data-testid="chips" />
  },
}))
vi.mock('../../ide/editor/core/controller', () => ({ useTabs: (select: (s: unknown) => unknown) => select(h.tabs) }))
vi.mock('../ClaudeModelButton', () => ({
  ClaudeModelButton: (props: unknown) => {
    h.claude(props)
    return <i data-testid="claude-model" />
  },
}))
vi.mock('../../utils/agentPresenceStore', () => ({ usePanePresence: () => h.presence }))
vi.mock('../sessions/sessionBridge', () => {
  const getState = () => ({ sessions: h.sessions, api: h.api })
  return { useSessionBridge: Object.assign((select: (s: unknown) => unknown) => select(getState()), { getState }) }
})
vi.mock('../sessions/sessionInput', () => ({ parseSessionInput: (input: unknown) => (input as { session?: string } | undefined)?.session ?? null }))
vi.mock('../sessions/sessionLive', () => ({ useSessionLive: () => h.live }))

import { StatusBarSessionWidget } from '../StatusBarSessionWidget'

function activeSession(id: string | null) {
  h.tabs = {
    activePane: 'p1',
    panes: { p1: { active: id ? 't1' : null, tabs: id ? [{ id: 't1', input: { session: id } }] : [{ id: 't0', input: { file: 'a' } }] } },
  }
}

describe('StatusBarSessionWidget', () => {
  beforeEach(() => {
    h.sessions = [{ id: 's1', connType: 'LOCAL', status: 'connected' }]
    h.api = { reconnect: vi.fn(), killSession: vi.fn() }
    h.live = { latencies: {}, metrics: {}, connectedAt: {} }
    h.presence = null
    h.chips.mockClear()
    h.claude.mockClear()
    activeSession('s1')
  })
  afterEach(cleanup)

  it('shows nothing when the active tab is not a session or the session is unknown', () => {
    activeSession(null)
    expect(render(<StatusBarSessionWidget />).container).toBeEmptyDOMElement()
    cleanup()
    activeSession('ghost')
    expect(render(<StatusBarSessionWidget />).container).toBeEmptyDOMElement()
    cleanup()
    h.tabs = { activePane: 'missing', panes: {} }
    expect(render(<StatusBarSessionWidget />).container).toBeEmptyDOMElement()
  })

  it('shows a local session with its agent model and no remote controls', () => {
    h.presence = { modelInfo: { display: 'Opus 5' } }
    render(<StatusBarSessionWidget />)
    expect(screen.getByTestId('status-bar-session')).toHaveAttribute('data-session', 's1')
    expect(screen.getByText('Opus 5')).toBeInTheDocument()
    expect(screen.queryByTestId('chips')).toBeNull()
    expect(screen.queryByText('Disconnect')).toBeNull()
    expect(screen.queryByText('Reconnect')).toBeNull()
  })

  it('hands a Claude session to the model button with its profile, session and label', () => {
    h.presence = { agent: 'claude', profileDir: 'C:/p', claudeSessionId: 'sid', modelInfo: { display: 'Opus 5.5 - Medium' } }
    render(<StatusBarSessionWidget />)
    expect(screen.getByTestId('claude-model')).toBeInTheDocument()
    expect(h.claude).toHaveBeenCalledWith({ profileDir: 'C:/p', sessionId: 'sid', label: 'Opus 5.5 - Medium' })
    expect(document.querySelector('[data-tooltip^="AI Agent Model"]')).toBeNull()
  })

  it('keeps the plain model label for a Claude pane without a session file or profile yet, and for other agents', () => {
    h.presence = { agent: 'claude', claudeSessionId: 'sid', modelInfo: { display: 'Claude Opus' } }
    render(<StatusBarSessionWidget />)
    expect(screen.queryByTestId('claude-model')).toBeNull()
    expect(screen.getByText('Claude Opus')).toBeInTheDocument()
    cleanup()
    h.presence = { agent: 'codex', profileDir: 'C:/p', claudeSessionId: 'sid', modelInfo: { display: 'GPT-5' } }
    render(<StatusBarSessionWidget />)
    expect(screen.queryByTestId('claude-model')).toBeNull()
    expect(screen.getByText('GPT-5')).toBeInTheDocument()
  })

  it('omits the model line when the agent reports none', () => {
    h.presence = {}
    render(<StatusBarSessionWidget />)
    expect(document.querySelector('[data-tooltip^="AI Agent Model"]')).toBeNull()
  })

  it('shows link metrics and disconnects a live remote session only after Yes', async () => {
    const proto = HTMLDialogElement.prototype
    const show = proto.showModal
    const close = proto.close
    proto.showModal = function () { this.open = true }
    proto.close = function () { this.open = false }
    try {
      h.sessions = [{ id: 's1', connType: 'SSH', status: 'connected' }]
      h.live = { latencies: {}, metrics: { s1: { latency: 42 } }, connectedAt: { s1: 7 } }
      render(<StatusBarSessionWidget />)
      expect(h.chips).toHaveBeenCalledWith(expect.objectContaining({ latency: 42, connectedAt: 7, compact: true }))
      const disconnect = screen.getByText('Disconnect')
      fireEvent.click(disconnect)
      const dialog = screen.getByRole('dialog', { name: 'Disconnect terminal?' })
      expect(h.api?.killSession).not.toHaveBeenCalled()
      fireEvent.click(within(dialog).getByRole('button', { name: 'No' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(h.api?.killSession).not.toHaveBeenCalled()
      fireEvent.click(screen.getByText('Disconnect'))
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Yes' }))
      await waitFor(() => expect(h.api?.killSession).toHaveBeenCalledExactlyOnceWith('s1'))
    } finally {
      proto.showModal = show
      proto.close = close
    }
  })

  it('reads the latency of an RDP session from its own table and tolerates missing data', () => {
    h.sessions = [{ id: 's1', connType: 'RDP', status: 'connected' }]
    h.live = { latencies: { s1: 15 }, metrics: {}, connectedAt: {} }
    render(<StatusBarSessionWidget />)
    expect(h.chips).toHaveBeenLastCalledWith(expect.objectContaining({ latency: 15 }))
    cleanup()
    h.live = { latencies: {}, metrics: {}, connectedAt: {} }
    render(<StatusBarSessionWidget />)
    expect(h.chips).toHaveBeenLastCalledWith(expect.objectContaining({ latency: null }))
    cleanup()
    h.sessions = [{ id: 's1', connType: 'SSH', status: 'connected' }]
    render(<StatusBarSessionWidget />)
    expect(h.chips).toHaveBeenLastCalledWith(expect.objectContaining({ latency: null }))
  })

  it.each(['closed', 'error'])('offers Reconnect for a %s session and not Disconnect', (status) => {
    h.sessions = [{ id: 's1', connType: 'SSH', status }]
    render(<StatusBarSessionWidget />)
    fireEvent.click(screen.getByText('Reconnect'))
    expect(h.api?.reconnect).toHaveBeenCalledWith('s1')
    expect(screen.queryByText('Disconnect')).toBeNull()
  })

  it('offers no actions without a session bridge', () => {
    h.api = null
    h.sessions = [{ id: 's1', connType: 'SSH', status: 'closed' }]
    render(<StatusBarSessionWidget />)
    expect(screen.queryByText('Reconnect')).toBeNull()
    cleanup()
    h.sessions = [{ id: 's1', connType: 'SSH', status: 'connected' }]
    render(<StatusBarSessionWidget />)
    expect(screen.queryByText('Disconnect')).toBeNull()
  })
})
