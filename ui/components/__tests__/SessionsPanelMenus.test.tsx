/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Connection, Workspace } from '../../domain'

const menu = vi.hoisted(() => ({ show: vi.fn() }))
vi.mock('../../ide/ui/Menu', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  showContextMenu: menu.show,
}))
vi.mock('../BookmarksPanel', () => ({ default: () => null }))
const profiles = vi.hoisted(() => ({ list: vi.fn(), chat: vi.fn() }))
vi.mock('../../ide/features/agents/chatProfiles', () => ({
  useChatProfiles: () => profiles.chat(),
  loadChatProfiles: async () => profiles.chat(),
}))
vi.mock('../../features/agent-quota/agentQuotaAPI', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  scanAgentProfiles: () => profiles.list(),
}))

import { registerQuotaCommands, resetQuotaStore, updateQuota } from '../../features/agent-quota/quotaStore'
import { MenuList, type MenuItem } from '../../ide/ui/Menu'
import { useWorkspaceStore } from '../../platform/workspaceStore'
import { resetPanePresenceForTests, setPanePresence } from '../../utils/agentPresenceStore'
import { clearStoredSessions } from '../../utils/agentSessionStorage'
import { refreshClaudeProfiles } from '../../utils/useClaudeProfiles'
import { sessionRowLabel } from '../../utils/sessionRowLabel'
import { resetSessionBridge, useSessionBridge } from '../../workbench/sessions/sessionBridge'
import SessionsPanel from '../SessionsPanel'

const local = { id: 'c1', name: 'Local', type: 'LOCAL', host: '', port: '', user: '', localCwd: 'D:/work/app' } as Connection
const workspace = { id: 'w1', name: 'Work', folders: [{ path: 'D:/work/app' }] } as unknown as Workspace

const emptyWorkspace = { id: 'w1', name: 'Work', folders: [{ path: 'D:/work/app' }, { path: 'D:/work/lib' }] } as unknown as Workspace

function setup(workspaces: Workspace[] = [workspace], tabs = [{ id: 't1', connId: 'c1', name: 'pwsh' }]) {
  const onStart = vi.fn()
  const onShowTab = vi.fn()
  render(
    <SessionsPanel
      tabs={tabs}
      workspaces={workspaces}
      connById={(id) => (id === 'c1' ? local : undefined)}
      isEditor={() => false}
      sessionCwds={{}}
      activeTabId={null}
      onShowTab={onShowTab}
      onStart={onStart}
      onResume={vi.fn()}
    />,
  )
  return { onStart, onShowTab }
}

/** Opening a start menu waits for the profile scan: let it settle. */
async function openMenu(open: () => void): Promise<void> {
  await act(async () => {
    open()
  })
}

const lastMenu = () => menu.show.mock.calls.at(-1)![1] as MenuItem[]
const labels = (items: MenuItem[]) => items.map((item) => ('label' in item ? item.label : item.kind))
const run = (items: MenuItem[], label: string) => {
  const item = items.find((entry) => 'label' in entry && entry.label === label) as { run: () => void }
  item.run()
}

beforeEach(() => {
  localStorage.clear()
  clearStoredSessions()
  resetPanePresenceForTests()
  resetQuotaStore()
  menu.show.mockClear()
  profiles.list.mockResolvedValue([])
  profiles.chat.mockReturnValue([])
  useWorkspaceStore.setState({ workspaces: [workspace], selection: 'w1', scope: 'workspace' })
  useSessionBridge.setState({
    sessions: [{ id: 't1', connId: 'c1', name: 'pwsh', connType: 'LOCAL', workspaceId: 'w1', status: 'connected', busy: false, cwd: 'D:/work/app', hasCommand: false }],
  })
})
afterEach(() => {
  cleanup()
  resetSessionBridge()
})

describe('Sessions panel labels', () => {
  it('reads profile – conversation title for an agent, the name for a terminal', () => {
    expect(sessionRowLabel('pwsh', null, null)).toBe('pwsh')
    expect(sessionRowLabel('pwsh', 'claude-work', null)).toBe('claude-work \u2013 pwsh')
    expect(sessionRowLabel('pwsh', 'claude-work', 'Fix the login bug')).toBe('claude-work \u2013 Fix the login bug')
    expect(sessionRowLabel('claude-work', 'claude-work', null)).toBe('claude-work')
  })

  // Regression: an agent's row showed the terminal's name ("pwsh") instead of its profile.
  it('names an agent row after its profile', () => {
    setPanePresence({ t1: { agent: 'claude', profileName: 'claude-work', pid: 1, startTime: 0 } })
    setup()
    expect(screen.getByText('claude-work \u2013 pwsh')).toBeTruthy()
  })
})

describe('Sessions panel menus', () => {
  // Regression: a project row had no way to start a terminal or an agent in its folder.
  it('starts a terminal or an agent from a project row', async () => {
    const { onStart } = setup()
    await openMenu(() => fireEvent.contextMenu(screen.getByRole('button', { name: /^app/, expanded: true })))
    expect(labels(lastMenu())).toContain('New Terminal')
    run(lastMenu(), 'New Claude Session')
    expect(onStart).toHaveBeenCalledWith({ key: 'dir:d:/work/app', label: 'app', cwd: 'D:/work/app', workspaceId: 'w1' }, 'claude')
    await openMenu(() => fireEvent.click(screen.getByRole('button', { name: 'New session in app' })))
    run(lastMenu(), 'New Terminal')
    expect(onStart).toHaveBeenLastCalledWith(expect.objectContaining({ cwd: 'D:/work/app' }), null)
  })

  // Regression: a session row had no context menu: no bookmark, kill or suspend.
  it('offers show, suspend (through the quota monitor) and kill on a session row', () => {
    const suspend = vi.fn()
    const stop = registerQuotaCommands({ suspend })
    setPanePresence({ t1: { agent: 'claude', profileName: 'claude', pid: 1, startTime: 0 } })
    act(() => {
      updateQuota((state) => ({
        ...state,
        terminals: { t1: { sessionId: 't1', agent: 'claude', pid: 1, startTime: 0, profileDir: null, profileName: 'claude', subAgentCount: 0, launcher: null, instanceKey: 'i1', profileKey: 'claude:default' } },
      }))
    })
    const { onShowTab } = setup()
    fireEvent.contextMenu(screen.getByRole('button', { name: /claude/ }))
    const items = lastMenu()
    expect(labels(items)).toEqual(expect.arrayContaining(['Show', 'Suspend Agent', 'Bookmark Agent Session', 'Kill Session']))
    run(items, 'Suspend Agent')
    expect(suspend).toHaveBeenCalledWith('t1')
    run(items, 'Show')
    expect(onShowTab).toHaveBeenCalledWith('t1')
    stop()
  })
})

describe('Sessions panel AI Session launcher', () => {
  /** Scans the profiles first: the menu opens with the last scan's result. */
  async function setupEmptyProject(found: unknown[]) {
    profiles.list.mockResolvedValue(found)
    await act(() => refreshClaudeProfiles())
    useWorkspaceStore.setState({ workspaces: [emptyWorkspace] })
    const result = setup([emptyWorkspace], [])
    expect(screen.getAllByTestId('session-group')).toHaveLength(2)
    expect(screen.queryByText(/no (?:open )?sessions?/i)).toBeNull()
    expect(screen.getByText('lib').closest('button')?.querySelector('.text-theme-accent')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'New session' }))
    expect(screen.getByRole('button', { name: 'Project' })).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('option', { name: /lib/ }))
    return result
  }

  it('launches the first terminal directly from a visible empty project row', async () => {
    useWorkspaceStore.setState({ workspaces: [emptyWorkspace] })
    const { onStart } = setup([emptyWorkspace], [])
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByTestId('session-group')).toHaveLength(2)
    const lib = screen.getByText('lib')
    expect(lib).not.toHaveAttribute('title')
    fireEvent.mouseEnter(lib)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('D:/work/lib')
    expect(screen.queryByText(/no (?:open )?sessions?/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open terminal in lib' }))
    expect(onStart).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cwd: 'D:/work/lib', workspaceId: 'w1' }), null)
  })

  it('lists the Claude profiles on right-click and starts the chosen one in the project', async () => {
    const { onStart } = await setupEmptyProject([
      { agent: 'claude', profileName: 'claude-work', profileDir: null, launcher: 'claude-work' },
      { agent: 'codex', profileName: 'codex-alt', profileDir: null, launcher: 'codex-alt' },
    ])
    await openMenu(() => fireEvent.contextMenu(screen.getByRole('button', { name: 'AI Session' })))
    expect(labels(lastMenu())).toEqual(['Start Claude with profile', 'claude (default)', 'claude-work'])
    run(lastMenu(), 'claude-work')
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ cwd: 'D:/work/lib' }), 'claude-work')
  })

  // Without launchers only the default is offered: the menu still opens so the right-click is not lost.
  it('offers just the default profile when no other profile is found', async () => {
    const { onStart } = await setupEmptyProject([])
    await openMenu(() => fireEvent.contextMenu(screen.getByRole('button', { name: 'AI Session' })))
    expect(labels(lastMenu())).toEqual(['Start Claude with profile', 'claude (default)'])
    run(lastMenu(), 'claude (default)')
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ cwd: 'D:/work/lib' }), 'claude')
  })

  it('shows launcher names as Terminal only in quick start and the Wrapper chat submenu', async () => {
    profiles.chat.mockReturnValue([{ agent: 'claude', profileId: 'claude-work', profileBindingKey: 'proof', displayName: 'Work' }])
    const { onStart } = await setupEmptyProject([
      { agent: 'claude', profileName: 'claude-extra', profileDir: null, launcher: 'claude-extra' },
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Wrapper chat' }))
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Claude' }).parentElement!)
    expect(screen.getByRole('menuitem', { name: 'Work' })).toBeTruthy()
    const quickAlias = screen.getByRole('menuitem', { name: 'claude-extra · Terminal only' })
    expect(quickAlias).toBeDisabled()
    fireEvent.click(quickAlias)
    await openMenu(() => fireEvent.click(screen.getByRole('button', { name: 'AI Session' })))
    const item = lastMenu().find(entry => 'label' in entry && entry.label === 'Claude chat')
    expect(item).toMatchObject({ submenu: [
      { label: 'Claude (default)' }, { label: 'Work' }, { label: 'claude-extra · Terminal only', disabled: true },
    ] })
    if (!item) throw new Error('Wrapper chat submenu missing')
    render(<MenuList items={[item]} onDone={vi.fn()} />)
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Claude chat' }), { key: 'ArrowRight' })
    const defaultRow = await screen.findByRole('menuitem', { name: 'Claude (default)' })
    const marker = screen.getByRole('menuitem', { name: 'claude-extra · Terminal only' })
    expect(marker).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(marker)
    fireEvent.keyDown(defaultRow, { key: 'End' })
    expect(screen.getByRole('menuitem', { name: 'Work' })).toHaveFocus()
    expect(onStart).not.toHaveBeenCalled()
  })

  it('offers explicit CLI and chat choices on a plain click', async () => {
    const { onStart } = await setupEmptyProject([])
    const button = screen.getByRole('button', { name: 'AI Session' })
    expect(button.textContent?.trim()).toBe('AI Session')
    expect(button.getAttribute('aria-haspopup')).toBe('menu')
    fireEvent.focus(button)
    expect((await screen.findByRole('tooltip')).textContent).toBe('Start a new AI agent session')
    await openMenu(() => fireEvent.click(button))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(labels(lastMenu())).toEqual(expect.arrayContaining(['Antigravity chat', 'Claude CLI', 'Codex CLI']))
    run(lastMenu(), 'Claude CLI')
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ cwd: 'D:/work/lib' }), 'claude')
    expect(labels(lastMenu())).toContain('Codex chat')
  })
})
