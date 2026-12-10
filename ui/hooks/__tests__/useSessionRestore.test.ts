/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { diag } from '../../diag'
import type { Connection } from '../../domain'
import { useSessionRestore } from '../useSessionRestore'
import { SNAPSHOT_VERSION, type SessionSnapshot } from '../../utils/sessionStore'
import { clearStoredSessions, upsertSession, type StoredAgentSession } from '../../utils/agentSessionStorage'
import { chatViewLink, resetChatViewLinksForTests, setChatViewLink } from '../../workbench/sessions/chatViewLinks'
import { setAgentViewMode } from '../../workbench/sessions/chatViewMode'

const registeredConn = (over: Partial<Connection> = {}): Connection => ({
  id: 'adhoc-fresh-99',
  name: 'PowerShell',
  type: 'LOCAL',
  host: '',
  port: '',
  user: '',
  shell: 'powershell',
  localCwd: 'F:/repo',
  ...over,
})

function snapshot(): SessionSnapshot {
  return {
    version: SNAPSHOT_VERSION,
    activeTabs: [{
      id: 'old-tab-1',
      connId: 'old-adhoc-1',
      name: 'PowerShell',
      recovery: { cwd: 'F:/repo', cwdSource: 'reported', shell: 'powershell' },
    }],
    ephemeralConns: [{
      id: 'old-adhoc-1',
      name: 'PowerShell',
      type: 'LOCAL',
      ephemeral: true,
      shell: 'powershell',
      localCwd: 'F:/repo',
    }],
    viewGroups: [{
      id: 'ungrouped',
      label: 'Ungrouped',
      layoutMode: 2,
      panes: ['old-tab-1', null, null, null, null, null, null, 'ghost'],
      focusedPane: 7,
    }],
    tabGroups: { 'old-tab-1': 'ungrouped' },
    activeGroupId: 'ungrouped',
    layoutMode: 2,
    revision: 0,
  }
}

const setters = () => ({
  setActiveTabs: vi.fn(),
  setEphemeralConns: vi.fn(),
  setResumeMode: vi.fn(),
  setRestoreOutcomes: vi.fn(),
  setPanes: vi.fn(),
  setLayoutMode: vi.fn(),
  setFocusedPane: vi.fn(),
})

const applied = <T,>(setter: { mock: { calls: unknown[][] } }, prev: T): T =>
  (setter.mock.calls[0][0] as (p: T) => T)(prev)

describe('useSessionRestore', () => {
  const mockOpen = vi.fn()
  const mockRelease = vi.fn()
  const localDisconnect = vi.fn()
  let restoreLog: ReturnType<typeof vi.spyOn>
  let restoreWarn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    // Every restore reports how many panes it recreated; the failure test asserts its own warning.
    restoreLog = vi.spyOn(diag, 'log').mockImplementation(() => {})
    restoreWarn = vi.spyOn(diag, 'warn').mockImplementation(() => {})
    clearStoredSessions()
    mockOpen.mockReset()
    mockRelease.mockReset()
    localDisconnect.mockReset().mockResolvedValue(undefined)
    Object.defineProperty(window, 'omnitermAPI', {
      configurable: true,
      value: {
        shells: { open: mockOpen, release: mockRelease },
        connect: { localDisconnect },
      },
    })
  })

  afterEach(() => vi.restoreAllMocks())

  it('does nothing without a saved pane', () => {
    const s = setters()
    renderHook(() => useSessionRestore({ initialSnapshot: null, ...s }))
    renderHook(() => useSessionRestore({ initialSnapshot: { ...snapshot(), activeTabs: [] }, ...s }))
    expect(localDisconnect).not.toHaveBeenCalled()
    expect(mockOpen).not.toHaveBeenCalled()
  })

  it('does not recreate a pane rejected by the auto-restore policy', async () => {
    const s = setters()
    renderHook(() => useSessionRestore({ initialSnapshot: snapshot(), shouldRestoreTab: () => false, ...s }))
    await Promise.resolve()
    expect(localDisconnect).not.toHaveBeenCalled()
    expect(mockOpen).not.toHaveBeenCalled()
  })

  it('kills stale process state and recreates the pane in its saved working directory', async () => {
    mockOpen.mockResolvedValue(registeredConn())
    const s = setters()

    renderHook(() => useSessionRestore({ initialSnapshot: snapshot(), ...s }))
    await vi.waitFor(() => expect(s.setActiveTabs).toHaveBeenCalled())

    expect(restoreLog).toHaveBeenCalledWith('[useSessionRestore] recreated', 1, 'terminal pane(s)')
    expect(localDisconnect).toHaveBeenCalledWith('old-tab-1')
    expect(mockOpen).toHaveBeenCalledWith('powershell', null, undefined, 'F:/repo', null)
    expect(applied(s.setActiveTabs, [])).toEqual([
      { id: 'old-tab-1', connId: 'adhoc-fresh-99', name: 'PowerShell' },
    ])
    expect(applied<Record<string, boolean>>(s.setResumeMode, {})).toEqual({ 'old-tab-1': false })

    const restoredPanes = s.setPanes.mock.calls[0][0] as (string | null)[]
    expect(restoredPanes[0]).toBe('old-tab-1')
    expect(restoredPanes[7]).toBeNull()
    expect(s.setLayoutMode).toHaveBeenCalledWith(2)
    expect(s.setFocusedPane).toHaveBeenCalledWith(1)
    expect(s.setRestoreOutcomes.mock.calls.at(-1)?.[0]?.['old-tab-1']).toMatchObject({
      phase: 'recovering',
      retryable: false,
    })
  })

  it('relaunches a known agent instead of leaving only a fresh shell', async () => {
    mockOpen.mockResolvedValue(registeredConn({ name: 'Claude Code', shell: 'powershell' }))
    const s = setters()
    const saved = snapshot()
    saved.activeTabs[0] = {
      ...saved.activeTabs[0],
      name: 'Claude Code - repo',
    }

    renderHook(() => useSessionRestore({ initialSnapshot: saved, ...s }))
    await vi.waitFor(() => expect(s.setActiveTabs).toHaveBeenCalled())

    expect(mockOpen).toHaveBeenCalledWith('powershell', null, undefined, 'F:/repo', 'claude --continue')
  })

  it('resumes the exact interrupted agent session even when the saved title is only a shell title', async () => {
    mockOpen.mockResolvedValue(registeredConn())
    upsertSession({
      id: 'claude:11111111-1111-4111-8111-111111111111',
      tabId: 'old-tab-1',
      agent: 'claude',
      launcher: 'claude-th',
      profileName: 'work',
      sessionId: '11111111-1111-4111-8111-111111111111',
      cwd: 'F:/repo',
      state: 'interrupted',
      updatedAt: Date.now(),
    })
    const s = setters()
    const saved = snapshot()
    saved.activeTabs[0] = { ...saved.activeTabs[0], name: 'PowerShell' }

    renderHook(() => useSessionRestore({ initialSnapshot: saved, ...s }))
    await vi.waitFor(() => expect(s.setActiveTabs).toHaveBeenCalled())

    expect(mockOpen).toHaveBeenCalledWith(
      'powershell', null, undefined, 'F:/repo',
      'claude-th --resume 11111111-1111-4111-8111-111111111111',
    )
  })

  describe('a Claude pane that showed its chat', () => {
    const SESSION = '11111111-1111-4111-8111-111111111111'

    beforeEach(() => {
      localStorage.removeItem('omniterm.agentViewMode')
      resetChatViewLinksForTests()
      upsertSession({
        id: `claude:${SESSION}`, tabId: 'old-tab-1', agent: 'claude', launcher: 'claude-th', profileName: 'work',
        sessionId: SESSION, cwd: 'F:/repo', state: 'interrupted', updatedAt: Date.now(),
      })
      setChatViewLink('old-tab-1', { taskId: 'task1', sessionId: SESSION, profileDir: 'C:/p', launcher: 'claude-th', showing: 'chat' })
    })

    afterEach(() => {
      setAgentViewMode('claude', 'terminal')
      localStorage.removeItem('omniterm.agentChatLinks')
      resetChatViewLinksForTests()
    })

    it('restores a Claude pane in chat mode when the remembered mode is chat', async () => {
      setAgentViewMode('claude', 'chat')
      mockOpen.mockResolvedValue(registeredConn())
      const s = setters()

      renderHook(() => useSessionRestore({ initialSnapshot: snapshot(), ...s }))
      await vi.waitFor(() => expect(s.setActiveTabs).toHaveBeenCalled())

      // A plain shell: the chat task holds the session, so the CLI must not resume it too.
      expect(mockOpen).toHaveBeenCalledWith('powershell', null, undefined, 'F:/repo', null)
      expect(chatViewLink('old-tab-1')?.showing).toBe('chat')
    })

    it('resumes the CLI as before when the remembered mode is the terminal', async () => {
      mockOpen.mockResolvedValue(registeredConn())
      const s = setters()

      renderHook(() => useSessionRestore({ initialSnapshot: snapshot(), ...s }))
      await vi.waitFor(() => expect(s.setActiveTabs).toHaveBeenCalled())

      expect(mockOpen).toHaveBeenCalledWith('powershell', null, undefined, 'F:/repo', `claude-th --resume ${SESSION}`)
      // The pane shows its terminal again: its chat is no longer the one driving the session.
      expect(chatViewLink('old-tab-1')?.showing).toBe('terminal')
    })
  })

  it('resumes each remembered session in one pane only when several panes share a project folder', async () => {
    mockOpen.mockResolvedValue(registeredConn())
    const session = (id: string, tabId?: string): StoredAgentSession => ({
      id: `claude:${id}`,
      ...(tabId ? { tabId } : {}),
      agent: 'claude',
      profileName: 'claude',
      sessionId: id,
      cwd: 'F:/repo',
      state: 'interrupted' as const,
      updatedAt: Date.now(),
    })
    // One session lost its pane binding; the other is bound to the second pane of the snapshot.
    upsertSession(session('11111111-1111-4111-8111-111111111111'))
    upsertSession(session('22222222-2222-4222-8222-222222222222', 'old-tab-2'))
    const saved = snapshot()
    const pane = (id: string) => ({ ...saved.activeTabs[0]!, id, name: 'PowerShell' })
    saved.activeTabs = [pane('old-tab-0'), pane('old-tab-1'), pane('old-tab-2')]
    const s = setters()

    renderHook(() => useSessionRestore({ initialSnapshot: saved, ...s }))
    await vi.waitFor(() => expect(s.setActiveTabs).toHaveBeenCalled())

    const commands = mockOpen.mock.calls.map(call => call[4])
    expect(commands).toEqual([
      'claude --resume 11111111-1111-4111-8111-111111111111',
      null,
      'claude --resume 22222222-2222-4222-8222-222222222222',
    ])
  })

  it('does not repeat restore when ordinary connection callbacks change', async () => {
    mockOpen.mockResolvedValue(registeredConn())
    const s = setters()
    const saved = snapshot()
    const view = renderHook(({ resolveConnection }) => useSessionRestore({
      initialSnapshot: saved,
      ...s,
      resolveConnection,
    }), { initialProps: { resolveConnection: () => undefined as Connection | undefined } })

    await vi.waitFor(() => expect(s.setActiveTabs).toHaveBeenCalled())
    view.rerender({ resolveConnection: () => registeredConn() })

    expect(localDisconnect).toHaveBeenCalledTimes(1)
    expect(mockOpen).toHaveBeenCalledTimes(1)
  })

  it('retries by starting another fresh shell under the stable pane id', async () => {
    mockOpen
      .mockResolvedValueOnce(registeredConn({ id: 'adhoc-fresh-1' }))
      .mockResolvedValueOnce(registeredConn({ id: 'adhoc-fresh-2' }))
    let tabs: { id: string; connId: string; name: string }[] = []
    const s = setters()
    const setActiveTabs = vi.fn((update: (previous: typeof tabs) => typeof tabs) => {
      tabs = update(tabs)
    })
    const view = renderHook(({ retryToken }) => useSessionRestore({
      initialSnapshot: snapshot(),
      ...s,
      setActiveTabs,
      retryToken,
    }), { initialProps: { retryToken: 0 } })

    await vi.waitFor(() => expect(tabs[0]?.connId).toBe('adhoc-fresh-1'))
    view.rerender({ retryToken: 1 })
    await vi.waitFor(() => expect(tabs[0]?.connId).toBe('adhoc-fresh-2'))

    expect(localDisconnect).toHaveBeenCalledTimes(2)
    expect(tabs).toEqual([{ id: 'old-tab-1', connId: 'adhoc-fresh-2', name: 'PowerShell' }])
  })

  it('keeps a retryable placeholder when fresh shell registration fails', async () => {
    mockOpen.mockRejectedValue(new Error('backend unavailable'))
    const s = setters()

    renderHook(() => useSessionRestore({ initialSnapshot: snapshot(), ...s }))
    await vi.waitFor(() => expect(s.setActiveTabs).toHaveBeenCalled())

    expect(applied(s.setActiveTabs, [])).toEqual([
      { id: 'old-tab-1', connId: 'old-adhoc-1', name: 'PowerShell' },
    ])
    expect(s.setRestoreOutcomes.mock.calls.at(-1)?.[0]?.['old-tab-1']).toMatchObject({
      phase: 'failed',
      retryable: true,
      action: 'retry-session',
    })
    expect(restoreWarn).toHaveBeenCalledWith('[useSessionRestore] fresh shell registration failed', expect.objectContaining({ message: 'backend unavailable' }))
  })

  it('releases a registration that resolves after its pane was explicitly closed', async () => {
    let resolveOpen: ((connection: Connection) => void) | undefined
    let allowed = true
    mockOpen.mockReturnValue(new Promise<Connection>(resolve => { resolveOpen = resolve }))
    const s = setters()

    renderHook(() => useSessionRestore({
      initialSnapshot: snapshot(),
      isRestoreAllowed: () => allowed,
      ...s,
    }))
    await vi.waitFor(() => expect(mockOpen).toHaveBeenCalled())
    allowed = false
    resolveOpen?.(registeredConn({ id: 'closed-pane-registration' }))

    await vi.waitFor(() => expect(mockRelease).toHaveBeenCalledWith('closed-pane-registration'))
    expect(s.setActiveTabs).not.toHaveBeenCalled()
  })
})
