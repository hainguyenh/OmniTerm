/**
 * @vitest-environment jsdom
 */
import { useCallback, useRef, useState } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Connection, SessionStatus, WorkspaceScript } from '../../domain'
import { TOKYO_NIGHT, type LayoutMode } from '../../themes'
import { mockOmnitermAPI } from '../../testUtils'
import { useMainLayoutSessions } from '../useMainLayoutSessions'
import { singleViewGroup } from '../../viewGroups'

const pairWithRun = vi.fn()
const noteShellOpen = vi.fn()
const runScript = vi.fn()
const detachStateOf = vi.fn(() => null)
const detachToggle = vi.fn()
vi.mock('../../hooks/useScriptRuns', () => ({
  editorTabId: (path: string) => `editor:${path}`,
  useScriptRuns: (options: any) => ({ pairWithRun, noteShellOpen, run: runScript, options }),
}))
vi.mock('../../hooks/useDetachControl', () => ({
  useDetachControl: () => ({ stateOf: detachStateOf, toggle: detachToggle }),
}))
const showSessionTabMock = vi.hoisted(() => vi.fn())
vi.mock('../../workbench/sessions/sessionTabActions', () => ({ showSessionTab: showSessionTabMock }))
vi.mock('../PaneHeader', () => ({
  default: (p: any) => <div data-testid="pane-header">
    <button onClick={p.onFocus}>focus</button><button onClick={p.onDragStart}>drag</button>
    <button onClick={p.onDragEnd}>end</button><button onClick={p.onTogglePicker}>picker</button>
    <button onClick={() => p.onAssign('assigned')}>assign</button><button onClick={p.onClear}>clear</button>
    <button onClick={p.onToggleDetach}>detach</button>
    {p.appearance && <><button onClick={() => p.appearance.onThemeApply('theme-x')}>theme</button><button onClick={() => p.appearance.onFontSizeChange(2)}>font</button></>}
  </div>,
}))

const local: Connection = { id: 'local', name: 'Local', type: 'LOCAL', host: '', port: '', user: '', shell: 'powershell' }
const ssh: Connection = { id: 'ssh', name: 'SSH', type: 'SSH', host: 'host', port: '22', user: 'me' }
const rdp: Connection = { id: 'rdp', name: 'RDP', type: 'RDP', host: 'desk', port: '3389', user: 'me' }
const editorScript: WorkspaceScript = { id: '/a.ts', name: 'a.ts', path: '/a.ts' } as WorkspaceScript
const showAlert = vi.fn(async () => {})
const showConfirm = vi.fn(async () => true)
const focusTerminal = vi.fn()
const onActiveTerminalChange = vi.fn()
const onThemeApply = vi.fn()
const onFontSizeChange = vi.fn()
let shellOpen: ((conn: unknown) => void) | undefined
let shellCleanup: ReturnType<typeof vi.fn>
let emitWindowClosed: ((id: string) => void) | undefined

interface Initial {
  tabs?: Array<{ id: string; connId: string; name: string }>
  panes?: (string | null)[]
  conns?: Connection[]
  statuses?: Record<string, SessionStatus>
  layoutMode?: LayoutMode
  focusedPane?: number
  activeView?: 'workspace' | 'files' | null
  editorTabs?: Record<string, { workspaceId: string; script: WorkspaceScript }>
  editorDirty?: Record<string, boolean>
  activity?: Record<string, boolean>
  previewTabId?: string | null
  poppedOut?: Record<string, boolean>
  resumeMode?: Record<string, boolean>
  settingsOpen?: boolean
  dataMenuOpen?: boolean
  panePicker?: number | null
  dragPane?: number | null
  sessionCwds?: Record<string, string>
}

function useHarness(initial: Initial = {}) {
  const [appSettings, setAppSettings] = useState<AppSettings>({ themeId: TOKYO_NIGHT.id, fontSize: 14, smartColors: true, checkUpdatesOnStartup: true, darkMode: true, split2Style: 'rows' })
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(initial.layoutMode ?? 1)
  const [activeTabs, setActiveTabs] = useState(initial.tabs ?? [])
  const [ephemeralConns, setEphemeralConns] = useState<Connection[]>(initial.conns ?? [local, ssh, rdp])
  const [panes, setPanes] = useState<(string | null)[]>(initial.panes ?? Array(8).fill(null))
  const [focusedPane, setFocusedPane] = useState(initial.focusedPane ?? 0)
  const viewGroups = [singleViewGroup(layoutMode, panes, focusedPane)]
  const activeTabId = panes[focusedPane] ?? null
  const [panePicker, setPanePicker] = useState<number | null>(initial.panePicker ?? null)
  const panePickerRef = useRef<HTMLDivElement>(null)
  const [dragPane, setDragPane] = useState<number | null>(initial.dragPane ?? null)
  const [statuses, setStatuses] = useState<Record<string, SessionStatus>>(initial.statuses ?? {})
  const [reconnectKeys, setReconnectKeys] = useState<Record<string, number>>({})
  const [latencies, setLatencies] = useState<Record<string, number | null>>({ s1: 1 })
  const [detached, setDetached] = useState<Record<string, boolean>>({ s1: true })
  const [poppedOut, setPoppedOut] = useState<Record<string, boolean>>(initial.poppedOut ?? { s1: true })
  const [resumeMode, setResumeMode] = useState<Record<string, boolean>>(initial.resumeMode ?? { s1: true })
  const [metrics, setMetrics] = useState<Record<string, SessionMetrics>>({ s1: { latency: 1, cpu: 1, memUsed: 1, memTotal: 1, diskUsedPct: 1, ts: 1 } })
  const [connectedAt, setConnectedAt] = useState<Record<string, number>>({ s1: 1 })
  const [activity, setActivity] = useState<Record<string, boolean>>(initial.activity ?? { s1: true })
  const [pendingCloseTabIds, setPendingCloseTabIds] = useState<string[] | null>(null)
  const skipCloseConfirmRef = useRef(false)
  const [editorTabs, setEditorTabs] = useState(initial.editorTabs ?? {})
  const [editorDirty, setEditorDirty] = useState(initial.editorDirty ?? {})
  const [previewTabId, setPreviewTabId] = useState<string | null>(initial.previewTabId ?? null)
  const [activeView, setActiveView] = useState<'workspace' | 'files' | null>(initial.activeView ?? 'workspace')
  const handleConnectRef = useRef<(conn: Connection) => void>(() => undefined)
  const setStatus = useCallback((id: string, status: SessionStatus) => setStatuses(p => ({ ...p, [id]: status })), [])
  const connById = useCallback((id?: string) => ephemeralConns.find(c => c.id === id), [ephemeralConns])
  const base: any = {
  sessionCwds: initial.sessionCwds ?? {}, workspaces: [], requestNewSession: vi.fn(),
    appSettings, setAppSettings, themes: [TOKYO_NIGHT], resolveAppearance: vi.fn(() => ({ themeId: TOKYO_NIGHT.id, fontSize: 17 })),
    onActiveTerminalChange, onFontSizeChange, onThemeApply, layoutMode, setLayoutMode, settingsOpen: initial.settingsOpen ?? false,
    activeTabs, setActiveTabs, viewGroups, ephemeralConns, setEphemeralConns, panes, setPanes, focusedPane, setFocusedPane, activeTabId,
    setPendingCloseTabIds, skipCloseConfirmRef, panePicker, setPanePicker, panePickerRef, dragPane, setDragPane,
    statuses, setStatuses, setReconnectKeys, latencies, setLatencies, detached, setDetached, poppedOut, setPoppedOut,
    resumeMode, setResumeMode, metrics, setMetrics, connectedAt, setConnectedAt, setStatus, activity, setActivity,
    connById, toggleDetach: vi.fn(), canDetachWindow: true, popOutTerminal: vi.fn(), reattachTerminal: vi.fn(), focusTerminal,
    showAlert, showConfirm, dataMenuOpen: initial.dataMenuOpen ?? false, activeView, setActiveView,
    editorTabs, setEditorTabs, editorDirty, setEditorDirty, previewTabId, setPreviewTabId, handleConnectRef,
  }
  const sessions = useMainLayoutSessions(base)
  return { base, sessions, pendingCloseTabIds, reconnectKeys }
}

beforeEach(() => {
  localStorage.clear()
  pairWithRun.mockReset(); noteShellOpen.mockReset(); runScript.mockReset()
  detachStateOf.mockReset().mockReturnValue(null); detachToggle.mockReset()
  showAlert.mockReset(); showConfirm.mockReset().mockResolvedValue(true); focusTerminal.mockReset()
  onActiveTerminalChange.mockReset(); onThemeApply.mockReset(); onFontSizeChange.mockReset()
  shellCleanup = vi.fn(); shellOpen = undefined; emitWindowClosed = undefined
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('12345678-1234-1234-1234-123456789012')
  mockOmnitermAPI({
    shells: { onOpen: vi.fn((fn: (request: unknown) => void) => { shellOpen = fn; return shellCleanup }), ready: vi.fn(), release: vi.fn() },
    connect: { rdpDisconnect: vi.fn(), localDisconnect: vi.fn(), sshDisconnect: vi.fn(), rdpSetOverlay: vi.fn() },
    terminalWindow: {
      release: vi.fn(async () => {}),
      onClosed: vi.fn((fn: (id: string) => void) => { emitWindowClosed = fn; return vi.fn() }),
    },
  })
})
afterEach(() => vi.restoreAllMocks())

describe('useMainLayoutSessions complete behavior', () => {
  it('shows visible, empty, auto-fill-only, and replacement tabs', () => {
    const { result } = renderHook(() => useHarness({ tabs: [{ id: 'a', connId: 'ssh', name: 'A' }, { id: 'b', connId: 'rdp', name: 'B' }], panes: ['a', null, null, null, null, null, null, null], layoutMode: 2 }))
    act(() => result.current.sessions.showTab('a'))
    expect(result.current.base.focusedPane).toBe(0)
    act(() => result.current.sessions.showTab('b'))
    expect(result.current.base.panes.slice(0, 2)).toEqual(['a', 'b'])
    act(() => result.current.sessions.showTab('c', { autoFillOnly: true }))
    expect(result.current.base.panes.slice(0, 2)).toEqual(['a', 'b'])
    act(() => result.current.sessions.showTab('c'))
    expect(result.current.base.panes[1]).toBe('c')
  })

  it('opens a browser-started session without moving the panes, and closes one that never starts', async () => {
    const panes = ['a', null, null, null, null, null, null, null]
    const { result } = renderHook(() => useHarness({ tabs: [{ id: 'a', connId: 'ssh', name: 'A' }], panes }))
    act(() => result.current.sessions.handleConnect(local, true))
    expect(result.current.base.activeTabs.map((tab: any) => tab.id)).toEqual(['a', 'local_12345678'])
    expect(result.current.base.panes).toEqual(panes)
    act(() => result.current.base.setStatus('local_12345678', 'error'))
    await waitFor(() => expect(result.current.base.activeTabs.map((tab: any) => tab.id)).toEqual(['a']))
  })

  it('opens repeatable local sessions, single remote sessions, and shell events', async () => {
    const { result, unmount } = renderHook(() => useHarness())
    act(() => result.current.sessions.handleConnect(local))
    expect(result.current.base.activeTabs[0]).toMatchObject({ id: 'local_12345678', name: 'Local' })
    act(() => result.current.sessions.handleConnect(local))
    expect(result.current.base.activeTabs[1].name).toBe('Local (2)')
    act(() => result.current.sessions.handleConnect(ssh))
    act(() => result.current.sessions.handleConnect(ssh))
    expect(result.current.base.activeTabs.filter((t: any) => t.connId === 'ssh')).toHaveLength(1)
    expect(window.omnitermAPI.shells.ready).toHaveBeenCalled()
    act(() => shellOpen?.({ ...local, id: 'event-shell', localCommand: 'echo hi' }))
    await waitFor(() => expect(noteShellOpen).toHaveBeenCalledWith('event-shell', true))
    expect(result.current.base.ephemeralConns.some((c: Connection) => c.id === 'event-shell')).toBe(true)
    unmount()
    expect(shellCleanup).toHaveBeenCalled()
  })

  it('shows an open remote connection again and reconnects one that ended', () => {
    const { result } = renderHook(() => useHarness({
      tabs: [{ id: 'ssh', connId: 'ssh', name: 'SSH' }],
      statuses: { ssh: 'connected' },
    }))
    act(() => result.current.sessions.handleConnect(ssh))
    expect(showSessionTabMock).toHaveBeenCalledWith('ssh')
    expect(result.current.reconnectKeys.ssh).toBeUndefined()

    act(() => result.current.base.setStatus('ssh', 'closed'))
    act(() => result.current.sessions.handleConnect(ssh))
    expect(result.current.reconnectKeys.ssh).toBe(1)
    expect(result.current.base.activeTabs).toHaveLength(1)
  })

  it('opens a new terminal in the focused pane when every pane is occupied', () => {
    const { result } = renderHook(() => useHarness({
      tabs: [{ id: 'a', connId: 'local', name: 'A' }, { id: 'b', connId: 'ssh', name: 'B' }],
      panes: ['a', 'b', null, null, null, null, null, null],
      layoutMode: 2,
    }))

    act(() => result.current.sessions.handleConnect(local))

    expect(result.current.base.activeTabs).toHaveLength(3)
    expect(result.current.base.panes[0]).toMatch(/^local_/)
    expect(result.current.base.panes[1]).toBe('b')
    expect(result.current.base.activeTabs.map((tab: { id: string }) => tab.id)).toContain('a')
  })

  it('disconnects each connection type and unknown sessions through SSH fallback', () => {
    const { result } = renderHook(() => useHarness({ tabs: [{ id: 'l', connId: 'local', name: 'L' }, { id: 's', connId: 'ssh', name: 'S' }, { id: 'r', connId: 'rdp', name: 'R' }] }))
    act(() => {
      result.current.sessions.disconnectByType('l', 'local')
      result.current.sessions.disconnectByType('s', 'ssh')
      result.current.sessions.disconnectByType('r', 'rdp')
      result.current.sessions.disconnectSession('unknown')
    })
    expect(window.omnitermAPI.connect.localDisconnect).toHaveBeenCalledWith('l')
    expect(window.omnitermAPI.connect.sshDisconnect).toHaveBeenCalledWith('s')
    expect(window.omnitermAPI.connect.rdpDisconnect).toHaveBeenCalledWith('r')
    expect(window.omnitermAPI.connect.sshDisconnect).toHaveBeenCalledWith('unknown')
  })

  it('defers active session closing, force-closes tabs, releases windows/shells, and prunes state', () => {
    const tabs = [{ id: 's1', connId: 'local', name: 'L' }, { id: 's2', connId: 'ssh', name: 'S' }]
    const { result } = renderHook(() => useHarness({ tabs, panes: ['s1', null, null, null, null, null, null, null], statuses: { s1: 'connected', s2: 'closed' }, poppedOut: { s1: true }, conns: [local, ssh] }))
    act(() => result.current.sessions.closeTabs(['s1']))
    expect(result.current.pendingCloseTabIds).toEqual(['s1'])
    expect(result.current.base.activeTabs).toHaveLength(2)
    act(() => result.current.sessions.closeTabs(['s1'], true))
    expect(result.current.base.activeTabs.map((t: any) => t.id)).toEqual(['s2'])
    expect(window.omnitermAPI.terminalWindow.release).toHaveBeenCalledWith('s1')
    expect(window.omnitermAPI.connect.localDisconnect).toHaveBeenCalledWith('s1')
    expect(window.omnitermAPI.shells.release).toHaveBeenCalledWith('local')
    expect(result.current.base.statuses.s1).toBeUndefined()
    const tabsAfter = result.current.base.activeTabs
    act(() => { result.current.sessions.closeTabs([]); result.current.sessions.clearTabState([]) })
    expect(result.current.base.activeTabs).toBe(tabsAfter)
  })

  it('closes an idle local shell immediately without confirmation', () => {
    const { result } = renderHook(() => useHarness({
      tabs: [{ id: 's1', connId: 'local', name: 'Local' }],
      panes: ['s1', null, null, null, null, null, null, null],
      statuses: { s1: 'connected' },
      activity: { s1: false },
      conns: [local],
    }))

    act(() => result.current.sessions.closeTab('s1'))

    expect(showConfirm).not.toHaveBeenCalled()
    expect(result.current.base.activeTabs).toEqual([])
    expect(window.omnitermAPI.connect.localDisconnect).toHaveBeenCalledWith('s1')
  })

  it('removes the tab when backend closes an idle detached session without killing it twice', () => {
    const { result } = renderHook(() => useHarness({
      tabs: [{ id: 's1', connId: 'local', name: 'Local' }],
      panes: ['s1', null, null, null, null, null, null, null],
      statuses: { s1: 'closed' },
      poppedOut: { s1: true },
    }))

    act(() => emitWindowClosed?.('s1'))

    expect(result.current.base.activeTabs).toEqual([])
    expect(window.omnitermAPI.connect.localDisconnect).not.toHaveBeenCalled()
    expect(window.omnitermAPI.terminalWindow.release).not.toHaveBeenCalled()
  })

  it('confirms dirty editor closes, preserves canceled edits, and removes clean editors', async () => {
    showConfirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const id = 'editor:/a.ts'
    const initial = { tabs: [{ id, connId: id, name: 'a.ts' }], editorTabs: { [id]: { workspaceId: 'w', script: editorScript } }, editorDirty: { [id]: true }, panes: [id, null, null, null, null, null, null, null] }
    const { result } = renderHook(() => useHarness(initial))
    act(() => result.current.sessions.closeTab(id))
    await waitFor(() => expect(showConfirm).toHaveBeenCalled())
    expect(result.current.base.activeTabs).toHaveLength(1)
    act(() => result.current.sessions.closeTab(id))
    await waitFor(() => expect(result.current.base.activeTabs).toHaveLength(0))
    expect(result.current.base.editorTabs[id]).toBeUndefined()
    expect(window.omnitermAPI.connect.sshDisconnect).not.toHaveBeenCalled()
  })

  it('reconnects, ranks connection states, redirects invalid file view, and reports active terminal', async () => {
    const tabs = [{ id: 's1', connId: 'ssh', name: 'SSH' }, { id: 's2', connId: 'ssh', name: 'SSH 2' }]
    const { result } = renderHook(() => useHarness({ tabs, panes: ['s1', null, null, null, null, null, null, null], statuses: { s1: 'connected', s2: 'error' }, activeView: 'files', resumeMode: { s1: true } }))
    await waitFor(() => expect(result.current.sessions.activeSshId).toBe('s1'))
    expect(result.current.sessions.activeSshName).toBe('SSH')
    expect(result.current.sessions.connStatuses.ssh).toBe('connected')
    expect(onActiveTerminalChange).toHaveBeenCalledWith({ id: 's1', connId: 'ssh' })
    act(() => result.current.sessions.reconnectSession('s1'))
    expect(result.current.base.statuses.s1).toBe('connecting')
    expect(result.current.base.resumeMode.s1).toBe(false)
    expect(result.current.reconnectKeys.s1).toBe(1)
    act(() => result.current.base.setStatuses({ s1: 'closed', s2: 'error' }))
    await waitFor(() => expect(result.current.base.activeView).toBe('workspace'))
    expect(localStorage.getItem('cc.activeView')).toBe('workspace')
  })

})
