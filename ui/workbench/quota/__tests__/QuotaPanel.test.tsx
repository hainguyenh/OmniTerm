/** @vitest-environment jsdom */
import { readFileSync } from 'node:fs'

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  groups: { sessionId: null as string | null, active: null as { profileName: string } | null, groups: [] as unknown[] },
  dock: 'left' as string,
  setQuotaDock: vi.fn(),
  sessions: [] as Array<{ id: string; name: string }>,
  chats: new Map<string, { title: string }>(),
}))

vi.mock('../useQuotaGroups', () => ({ useQuotaGroups: () => state.groups }))
vi.mock('../quotaDockState', () => ({
  useQuotaDock: () => state.dock,
  setQuotaDock: (dock: string) => state.setQuotaDock(dock),
}))
vi.mock('../../sessions/sessionBridge', () => ({
  useSessionBridge: (select: (s: { sessions: Array<{ id: string; name: string }> }) => unknown) => select({ sessions: state.sessions }),
}))
vi.mock('../../../ide/features/agents/store', () => ({
  useAgents: (select: (s: { tasks: typeof state.chats }) => unknown) => select({ tasks: state.chats }),
}))
vi.mock('../quotaWorkbench.css', () => ({}))

import { resetQuotaStore, updateQuota } from '../../../features/agent-quota/quotaStore'
import { QuotaBody, QuotaDockButtons, QuotaToolWindow } from '../QuotaPanel'

const row = (over: Partial<{ key: string; name: string; pct: number | null; detail: string; active: boolean }> = {}) => ({
  key: 'k', name: 'work', pct: 40, detail: '5h window', active: false, ...over,
})

describe('QuotaBody', () => {
  beforeEach(() => {
    state.groups = { sessionId: null, active: null, groups: [] }
    state.sessions = []
    state.chats = new Map()
    resetQuotaStore()
  })
  afterEach(cleanup)

  it('explains an empty panel and a tab that is not an agent session', () => {
    render(<QuotaBody />)
    expect(screen.getByText(/No agent profile has been seen yet/)).toBeInTheDocument()
    expect(screen.getByText(/Active tab is not an agent session/)).toBeInTheDocument()
  })

  it('shows the active session and marks its profile', () => {
    state.sessions = [{ id: 's1', name: 'Build tab' }]
    state.groups = {
      sessionId: 's1',
      active: { profileName: 'work' },
      groups: [
        { agent: 'claude', name: 'Claude', active: true, profiles: [row({ active: true }), row({ key: 'k2', name: 'home', pct: null })] },
        { agent: 'codex', name: 'Codex', active: false, profiles: [row({ key: 'c', name: 'solo', active: true })] },
      ],
    }
    render(<QuotaBody />)
    expect(screen.getByText('Build tab')).toBeInTheDocument()
    expect(screen.getByText('active session')).toBeInTheDocument()
    expect(screen.getByText('Claude · work')).toBeInTheDocument()
    const rows = screen.getAllByTestId('quota-profile-row')
    expect(rows.map((item) => item.getAttribute('aria-current'))).toEqual(['true', null, null])
    expect(screen.getByText('solo')).toBeInTheDocument()
    expect(screen.getByText('2 profiles')).toBeInTheDocument()
    expect(screen.getByText('1 profile')).toBeInTheDocument()
    expect(screen.getByText('–')).toBeInTheDocument()
    expect(screen.getAllByText('40%')).toHaveLength(2)
    expect(screen.queryByText(/No agent profile/)).toBeNull()
  })

  // Regression: a chat's line showed its raw `agent:<id>`, which ran out of the narrow panel.
  it('names a chat by its title, and never shows a raw session id', () => {
    state.groups = {
      sessionId: 'agent:4f2a',
      active: { profileName: 'work' },
      groups: [{ agent: 'claude', name: 'Claude', active: true, profiles: [row()] }],
    }
    state.chats = new Map([['4f2a', { title: 'Fix the build' }]])
    const { unmount } = render(<QuotaBody />)
    expect(screen.getByText('Fix the build')).toBeInTheDocument()
    unmount()
    state.chats = new Map()
    render(<QuotaBody />)
    expect(screen.getByText('Active session')).toBeInTheDocument()
    expect(screen.queryByText(/4f2a/)).toBeNull()
  })

  it('draws the bar and number as used, or as what is left in the muted colours', () => {
    state.groups = { sessionId: null, active: null, groups: [{ agent: 'claude', name: 'Claude', active: false, profiles: [row({ pct: 85 })] }] }
    const { container } = render(<QuotaBody />)
    const bar = () => container.querySelector<HTMLElement>('.omt-q-progress > i')
    expect(screen.getByTestId('quota-profile-row')).toHaveTextContent('85% used')
    expect(bar()?.style.width).toBe('85%')
    act(() => updateQuota((s) => ({ ...s, config: { ...s.config, display: { ...s.config.display, show: 'remaining', palette: 'muted' } } })))
    expect(screen.getByTestId('quota-profile-row')).toHaveTextContent('15% left')
    expect(bar()?.style.width).toBe('15%')
    expect(bar()?.style.background).toBe('var(--aq-muted-high)')
  })

  it('renders the same body inside the tool window', () => {
    render(<QuotaToolWindow />)
    expect(screen.getByTestId('quota-body')).toBeInTheDocument()
  })
})

describe('QuotaDockButtons', () => {
  beforeEach(() => state.setQuotaDock.mockClear())
  afterEach(cleanup)

  it('marks the current dock and moves quota on click', () => {
    state.dock = 'footer'
    render(<QuotaDockButtons />)
    const buttons = screen.getAllByRole('button')
    expect(buttons).toHaveLength(5)
    expect(screen.getByLabelText('Move quota to: footer status line')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Move quota to: left tool window')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByLabelText('Move quota to: right tool window'))
    expect(state.setQuotaDock).toHaveBeenCalledWith('right')
  })

  it('treats "both" as the right tool window being pressed', () => {
    state.dock = 'both'
    render(<QuotaDockButtons />)
    expect(screen.getByLabelText('Move quota to: right tool window')).toHaveAttribute('aria-pressed', 'true')
  })
})

// Regression: the status bar's rules for a shared class name squeezed the panel's bars to nothing.
describe('quota styles', () => {
  it('defines each row class once, so the footer cannot restyle the panel', () => {
    const css = readFileSync('ui/workbench/quota/quotaWorkbench.css', 'utf8')
    for (const name of ['.omt-q-row', '.omt-q-row-name', '.omt-q-chip', '.omt-q-progress']) {
      expect(css.split('\n').filter((line) => line.trim() === `${name} {`), name).toHaveLength(1)
    }
  })
})
