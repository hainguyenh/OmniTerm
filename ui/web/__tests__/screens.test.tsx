/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAgents } from '../../ide/features/agents/store'
import { useProject } from '../../ide/platform/project'
import { layoutSizeFor } from '../useLayoutSize'
import { showScreen, useWebState } from '../webState'
import { WebShell } from '../WebShell'
import { WebSessions } from '../WebSessions'
import { WebTerminal } from '../WebTerminal'
import { launchWebTerminal, useWebTerminals, type WebSession } from '../webTerminals'
import { asBrowser } from './asBrowser'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  openInput: vi.fn(async () => {}),
  closeInput: vi.fn(async () => true),
  openTask: vi.fn(),
  openHome: vi.fn(),
  signOut: vi.fn(async () => {}),
  renameSession: vi.fn(async () => true),
  terminal: [] as Record<string, unknown>[],
  mounts: 0,
}))

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: mocks.invoke,
}))
vi.mock('../../ide/workbench/contributions', async (original) => ({
  ...(await original<typeof import('../../ide/workbench/contributions')>()),
  editorService: () => ({ openInput: mocks.openInput, closeInput: mocks.closeInput }),
  useEditorShown: () => true,
}))
vi.mock('../../ide/features/agents/store', async (original) => ({
  ...(await original<typeof import('../../ide/features/agents/store')>()),
  openTask: mocks.openTask,
  openHome: mocks.openHome,
}))
vi.mock('../../components/TerminalView', async () => {
  const { useEffect } = await import('react')
  function FakeTerminalView(props: Record<string, unknown>) {
    mocks.terminal.push(props)
    useEffect(() => {
      mocks.mounts += 1
    }, [])
    return <div data-testid="terminal" />
  }
  return { default: FakeTerminalView }
})
vi.mock('../../ide/workbench/EditorArea', () => ({ EditorArea: () => <div data-testid="editor" /> }))
vi.mock('../../ide/workbench/OverlayHost', () => ({ OverlayHost: () => null }))
vi.mock('../../workbench/sessions/sessionNames', async (original) => ({
  ...(await original<typeof import('../../workbench/sessions/sessionNames')>()),
  renameSession: mocks.renameSession,
}))
vi.mock('../WebFiles', () => ({ WebFiles: () => <div data-testid="files" /> }))
vi.mock('../WebGit', () => ({ WebGit: () => <div data-testid="git" /> }))
vi.mock('../WebPlugins', () => ({ WebPlugins: () => <div data-testid="plugins" /> }))

const session = (id: string, extra: Partial<WebSession> = {}): WebSession => ({
  id, label: `Shell ${id}`, busy: false, agent: null, open: true, cols: 80, rows: 24, ...extra,
})

let sessions: WebSession[] = []
let leave: () => void

const setWidth = (width: number) => {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true })
}

beforeEach(() => {
  leave = asBrowser(['web_sessions_list', 'web_launch_terminal', 'list_workspaces', 'agent_create', 'session_rename'])
  sessions = [session('1', { busy: true, agent: 'codex' })]
  mocks.terminal.length = 0
  mocks.mounts = 0
  mocks.invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === 'web_sessions_list') return { sessions, chats: ['a', 'b'] }
    if (command === 'list_workspaces') {
      return [{ folders: [{ path: '/work/app' }, { path: '/work/off', disabled: true }] }]
    }
    return null
  })
  useWebState.setState({ screen: 'sessions', sidebarOpen: true, generation: 0, following: false })
  useWebTerminals.setState({ sessions: [], chats: null, loaded: false, error: null })
  useProject.setState({ project: { root: '/work/app', name: 'app' } as never })
})

afterEach(() => {
  cleanup()
  leave()
  vi.useRealTimers()
  vi.clearAllMocks()
})

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 20))
})

describe('layout', () => {
  it('is chosen by width', () => {
    expect([390, 699, 700, 1099, 1100, 1440].map(layoutSizeFor)).toEqual(
      ['phone', 'phone', 'tablet', 'tablet', 'desktop', 'desktop'],
    )
  })

  it('shows one screen at a time on a phone, the editor kept mounted', async () => {
    setWidth(390)
    render(<WebShell />)
    await settle()
    const bar = screen.getByRole('navigation', { name: 'Screens' })
    expect([...bar.children].map((button) => button.textContent)).toEqual(['Sessions', 'Work', 'Files', 'Git', 'Plugins'])
    expect([...bar.children].every((button) => button.querySelector('svg, img'))).toBe(true)
    // Without it OmniTerm's own field colours paint over the frames of the workbench's fields.
    expect(bar.closest('[data-workbench]')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Sessions' }).getAttribute('aria-current')).toBe('page')
    const work = screen.getByRole('main', { hidden: true })
    expect(work.hasAttribute('data-hidden')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Work' }))
    await settle()
    expect(work.hasAttribute('data-hidden')).toBe(false)
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(document.activeElement).toBe(work)

    fireEvent.click(screen.getByRole('button', { name: 'Files' }))
    await settle()
    expect(screen.getByTestId('files')).not.toBeNull()
    expect(screen.getByTestId('editor')).not.toBeNull()
  })

  it('has a folding side panel on a tablet and a desktop', async () => {
    setWidth(820)
    render(<WebShell />)
    await settle()
    expect(screen.getByRole('complementary')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Sessions', current: 'page' }))
    expect(screen.queryByRole('complementary')).toBeNull()
    cleanup()

    useWebState.setState({ screen: 'sessions', sidebarOpen: true })
    setWidth(1440)
    render(<WebShell />)
    await settle()
    expect(screen.queryByRole('button', { name: 'Work' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Sessions', current: 'page' }))
    expect(screen.queryByRole('complementary')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Sessions' }))
    expect(screen.getByRole('complementary')).not.toBeNull()
    act(() => showScreen('plugins'))
    await settle()
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(screen.getByTestId('plugins')).not.toBeNull()
  })
})

describe('sessions', () => {
  it('lists chats and terminals with their status and opens them', async () => {
    useAgents.setState({
      tasks: new Map([
        ['a', { id: 'a', title: 'Fix the build', provider: 'claude', status: 'needsInput', cwd: 'C:/mock/app' }],
        ['b', { id: 'b', title: 'Old', provider: 'claude', status: 'archived' }],
      ]) as never,
    })
    render(<WebSessions />)
    await settle()
    expect(screen.getByRole('button', { name: /Fix the build/ }).textContent).toContain('Waiting for you')
    expect(screen.queryByText('Old')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Fix the build/ }))
    expect(mocks.openTask).toHaveBeenCalledWith('a')
    expect(useWebState.getState().screen).toBe('work')

    // The folder's name; its whole path is the tooltip.
    expect(screen.getByRole('button', { name: /Fix the build/ }).textContent).toContain('app · claude')
    fireEvent.click(within(screen.getByRole('region', { name: 'Terminals' })).getAllByRole('button', { name: 'Rename…' })[0]!)
    expect(mocks.renameSession).toHaveBeenCalledWith('1', 'Shell 1')
    await settle()

    const terminal = screen.getByRole('button', { name: /Shell 1/ })
    expect(terminal.textContent).toContain('Working')
    fireEvent.click(terminal)
    expect(mocks.openInput).toHaveBeenCalledWith(
      { kind: 'web-terminal', key: 'web-terminal:1', data: { id: '1', label: 'Shell 1' } },
    )
    const buttons = ['New Chat', 'New Terminal', 'Light Theme', 'Sign Out'].map((name) => screen.getByRole('button', { name }))
    // Icons only; the name is the tooltip and what a screen reader says.
    expect(buttons.map((button) => [button.textContent, !!button.querySelector('svg, img')])).toEqual(buttons.map(() => ['', true]))
    expect(buttons.some((button) => button.hasAttribute('title'))).toBe(false)
    fireEvent.click(buttons[0]!)
    expect(mocks.openHome).toHaveBeenCalled()
  })

  it('offers the enabled folders and reports a refusal', async () => {
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === 'web_launch_terminal') throw { kind: 'forbidden', message: 'not allowed here' }
      if (command === 'list_workspaces') return [{ folders: [{ path: '/work/lib' }, { path: '/off', disabled: true }] }]
      return []
    })
    render(<WebSessions />)
    fireEvent.click(screen.getByRole('button', { name: 'New Terminal' }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Folder' }))
    // Both lists can be searched: a workspace may hold dozens of folders.
    fireEvent.change(screen.getByPlaceholderText('Search…'), { target: { value: 'lib' } })
    fireEvent.keyDown(screen.getByPlaceholderText('Search…'), { key: 'Enter' })
    expect(screen.getByRole('button', { name: 'Folder' }).textContent).toContain('lib')
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await settle()
    expect(screen.getByRole('alert').textContent).toBe('not allowed here')
    expect(mocks.invoke).toHaveBeenCalledWith('web_launch_terminal', { folder: '/work/lib', profileId: 'terminal' })
  })

  it('keeps what starts a session below the list on a phone, above it elsewhere', async () => {
    const order = () => {
      const list = screen.getByRole('button', { name: /Shell 1/ })
      return list.compareDocumentPosition(screen.getByRole('button', { name: 'New Terminal' }))
    }
    setWidth(390)
    render(<WebSessions />)
    await settle()
    expect(order()).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    cleanup()
    setWidth(1440)
    render(<WebSessions />)
    await settle()
    expect(order()).toBe(Node.DOCUMENT_POSITION_PRECEDING)
  })

  it('hides what this browser may not do', async () => {
    leave()
    leave = asBrowser(['web_sessions_list'])
    render(<WebSessions />)
    await settle()
    expect(screen.queryByRole('button', { name: 'New Terminal' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'New Chat' })).toBeNull()
  })

  it('opens the terminal the desktop started for it', async () => {
    vi.useFakeTimers()
    let lists = 0
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command !== 'web_sessions_list') return null
      lists += 1
      return { sessions: lists > 2 ? [session('old'), session('new')] : [session('old')], chats: [] }
    })
    const launched = launchWebTerminal('/work/app', 'claude')
    await vi.advanceTimersByTimeAsync(2000)
    expect(await launched).toBe(true)
    expect(mocks.invoke).toHaveBeenCalledWith('web_launch_terminal', { folder: '/work/app', profileId: 'claude' })
    expect(mocks.openInput).toHaveBeenCalledWith(expect.objectContaining({ key: 'web-terminal:new' }))
  })
})

describe('a terminal tab', () => {
  const input = { kind: 'web-terminal', key: 'web-terminal:1', data: { id: '1', label: 'Shell 1' } }

  beforeEach(() => {
    setWidth(1440)
  })

  it('only attaches, offers no restart, and says when the session has ended', async () => {
    render(<WebTerminal input={input} />)
    const props = mocks.terminal.at(-1) as { mode: string; onRestart?: unknown; onUnavailable: () => void }
    expect(props.mode).toBe('attach')
    expect(props.onRestart).toBeUndefined()
    act(() => props.onUnavailable())
    expect(screen.getByRole('status').textContent).toContain('This terminal has ended.')
    fireEvent.click(screen.getByRole('button', { name: 'Close Tab' }))
    expect(mocks.closeInput).toHaveBeenCalledWith('web-terminal:1')
    expect(mocks.invoke.mock.calls.map(([command]) => command)).not.toContain('disconnect_session')
  })

  it('attaches a fresh terminal after a reconnect, so the replay is not shown twice', () => {
    render(<WebTerminal input={input} />)
    expect(mocks.mounts).toBe(1)
    act(() => useWebState.setState({ generation: 1 }))
    expect(mocks.mounts).toBe(2)
  })

  it('waits until it is on screen on a phone', () => {
    setWidth(390)
    render(<WebTerminal input={input} />)
    expect(screen.queryByTestId('terminal')).toBeNull()
    act(() => showScreen('work'))
    expect(screen.getByTestId('terminal')).not.toBeNull()
  })

  it('shows the key bar for a finger only', () => {
    render(<WebTerminal input={input} />)
    expect(screen.queryByRole('toolbar', { name: 'Terminal keys' })).toBeNull()
    cleanup()
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(pointer: coarse)',
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    render(<WebTerminal input={input} />)
    const bar = screen.getByRole('toolbar', { name: 'Terminal keys' })
    // Pressing a key must not take the focus, which would close the on-screen keyboard.
    expect(fireEvent.pointerDown(screen.getByRole('button', { name: 'Tab' }))).toBe(false)
    const ctrl = screen.getByRole('button', { name: 'Ctrl' })
    fireEvent.click(ctrl)
    expect(ctrl.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(ctrl)
    expect(bar.querySelectorAll('button')).toHaveLength(9)
    vi.unstubAllGlobals()
  })
})
