/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAgents } from '../../ide/features/agents/store'
import { useProject } from '../../ide/platform/project'
import { useWebState } from '../webState'
import { WebSessions } from '../WebSessions'
import { WebTerminal } from '../WebTerminal'
import { refreshWebSessions, useWebTerminals, type WebSession } from '../webTerminals'
import { asBrowser } from './asBrowser'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), openHome: vi.fn() }))

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: mocks.invoke,
}))
vi.mock('../../ide/workbench/contributions', async (original) => ({
  ...(await original<typeof import('../../ide/workbench/contributions')>()),
  editorService: () => ({ openInput: vi.fn(async () => {}), closeInput: vi.fn(async () => true) }),
  useEditorShown: () => true,
}))
vi.mock('../../ide/features/agents/store', async (original) => ({
  ...(await original<typeof import('../../ide/features/agents/store')>()),
  openHome: mocks.openHome,
}))
vi.mock('../../components/TerminalView', () => ({ default: () => <div data-testid="terminal" /> }))
vi.mock('../../features/outside-agents/RunningElsewhere', () => ({ RunningElsewhere: () => null }))

const session = (id: string, extra: Partial<WebSession> = {}): WebSession => ({
  id, label: `Shell ${id}`, busy: false, agent: 'codex', open: true, cols: 80, rows: 24, ...extra,
})

const task = (id: string, status = 'ready') => [id, { id, title: `Chat ${id}`, provider: 'claude', status, cwd: '/work/app' }] as const

let answer: { sessions: WebSession[]; chats: string[] | null }
let leave: () => void

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 20))
})

beforeEach(() => {
  leave = asBrowser(['web_sessions_list', 'web_launch_terminal', 'agent_create'])
  answer = { sessions: [], chats: [] }
  mocks.invoke.mockReset().mockImplementation(async (command: string) =>
    command === 'web_sessions_list' ? answer : [],
  )
  useWebState.setState({ screen: 'sessions', sidebarOpen: true, generation: 0, following: false })
  useWebTerminals.setState({ sessions: [], chats: null, loaded: false, error: null })
  useAgents.setState({ tasks: new Map(), error: null })
  useProject.setState({ project: { root: '/work/app', name: 'app' } as never })
})

afterEach(() => {
  cleanup()
  leave()
})

describe('the Sessions screen', () => {
  it('lists only the agent sessions the desktop has open', async () => {
    answer = {
      sessions: [
        session('agent'),
        session('plain', { agent: null }),
        session('detached', { open: false }),
      ],
      chats: ['open', 'old'],
    }
    useAgents.setState({ tasks: new Map([task('open'), task('closed'), task('old', 'archived')]) as never })
    render(<WebSessions />)
    await settle()
    const terminals = within(screen.getByRole('region', { name: 'Terminals' }))
    expect(terminals.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      expect.stringContaining('Shell agent'),
    ])
    const chats = within(screen.getByRole('region', { name: 'Chats' }))
    expect(chats.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      expect.stringContaining('Chat open'),
    ])
    expect(screen.queryByText('No agent sessions are open.')).toBeNull()
  })

  it('follows an agent starting and exiting in a terminal', async () => {
    answer = { sessions: [session('1', { agent: null })], chats: [] }
    render(<WebSessions />)
    await settle()
    expect(screen.queryByRole('region', { name: 'Terminals' })).toBeNull()
    answer = { sessions: [session('1')], chats: [] }
    await act(async () => void (await refreshWebSessions()))
    expect(screen.getByRole('button', { name: /Shell 1/ })).not.toBeNull()
    answer = { sessions: [session('1', { agent: null })], chats: [] }
    await act(async () => void (await refreshWebSessions()))
    expect(screen.queryByRole('button', { name: /Shell 1/ })).toBeNull()
  })

  it('says that nothing is open and offers to start a session', async () => {
    render(<WebSessions />)
    await settle()
    const empty = screen.getByText('No agent sessions are open.').closest<HTMLElement>('.web-empty')!
    fireEvent.click(within(empty).getByRole('button', { name: 'New Chat' }))
    expect(mocks.openHome).toHaveBeenCalled()
  })

  it('offers a terminal from the empty list when no chat can be started', async () => {
    useProject.setState({ project: null })
    render(<WebSessions />)
    await settle()
    const empty = screen.getByText('No agent sessions are open.').closest<HTMLElement>('.web-empty')!
    fireEvent.click(within(empty).getByRole('button', { name: 'New Terminal' }))
    expect(screen.getByRole('form', { name: 'New Terminal' })).not.toBeNull()
  })

  it.each([[[]], [null], [{ sessions: 'no', chats: 3 }]])('takes %j for no report, not a list', async (malformed) => {
    answer = malformed as never
    render(<WebSessions />)
    await settle()
    expect(useWebTerminals.getState()).toMatchObject({ sessions: [], chats: null })
    expect(screen.getByText('Waiting for OmniTerm on the desktop…')).not.toBeNull()
  })

  it('does not call the list empty before the desktop said what is open', async () => {
    answer = { sessions: [session('1', { open: false })], chats: null }
    render(<WebSessions />)
    await settle()
    expect(screen.queryByText('No agent sessions are open.')).toBeNull()
    expect(screen.getByText('Waiting for OmniTerm on the desktop…')).not.toBeNull()
  })
})

describe('a terminal the browser has open', () => {
  it('stays usable when it leaves the list', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true })
    answer = { sessions: [session('1', { agent: null, open: false })], chats: [] }
    await refreshWebSessions()
    render(<WebTerminal input={{ kind: 'web-terminal', key: 'web-terminal:1', data: { id: '1', label: 'Shell 1' } }} />)
    await settle()
    expect(screen.getByTestId('terminal')).not.toBeNull()
    expect(screen.queryByText('This terminal has ended.')).toBeNull()
  })
})
