/**
 * @vitest-environment jsdom
 */
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Workspace } from '../../domain'
import { TOKYO_NIGHT } from '../../themes'
import { mockOmnitermAPI } from '../../testUtils'
import { useWorkspaceStore } from '../../platform/workspaceStore'
import { useShellPanels } from '../../workbench/shellPanelsStore'
import { usePaneQuickStart } from '../../workbench/sessions/paneQuickStartStore'
import type { MainLayoutProps } from '../mainLayoutShared'
import { useMainLayoutBase } from '../useMainLayoutBase'

const openNewSession = vi.fn(async (_shell: string, connect: (conn: unknown) => void) => connect({ id: 'new', type: 'LOCAL' }))
vi.mock('../../hooks/useDialog', () => ({ useDialog: () => ({ dialogState: null, showAlert: vi.fn(), showConfirm: vi.fn() }) }))
vi.mock('../../newSession', () => ({
  openNewSession: (shell: string, connect: (conn: unknown) => void) => openNewSession(shell, connect),
}))
vi.mock('../../shellOptions', () => ({
  loadShellOptions: async () => [{ id: 'powershell', label: 'PowerShell' }],
  pickShell: () => 'powershell',
}))

const settings: AppSettings = {
  themeId: TOKYO_NIGHT.id, fontSize: 14, smartColors: true, checkUpdatesOnStartup: true, darkMode: true,
}
const props = (): MainLayoutProps => ({
  appSettings: settings, setAppSettings: vi.fn(), currentTheme: TOKYO_NIGHT, layoutMode: 1, setLayoutMode: vi.fn(),
  themes: [TOKYO_NIGHT], onSettingsReload: vi.fn(),
})

const folder = (id: string) => ({ id, name: id, path: `D:/work/${id}` })
const workspace = (folders: Workspace['folders']): Workspace => ({ id: 'w1', name: 'Work', folders, order: 0, pins: [] })
const several = workspace([folder('api'), folder('web')])
const single = workspace([folder('api')])

function openWorkspace(workspace: Workspace) {
  useShellPanels.setState({ sessions: { workspaces: [workspace], onStart: vi.fn() } as never })
  useWorkspaceStore.setState({ workspaces: [workspace], selection: `${workspace.id}::${workspace.folders[0]!.id}`, scope: 'workspace' })
}

beforeEach(() => {
  localStorage.clear()
  openNewSession.mockClear()
  mockOmnitermAPI({
    customArt: { get: vi.fn(async (slot: string) => `blob:${slot}`) },
    workspace: { list: vi.fn(async () => []), loadConnections: vi.fn(async () => []) },
    connect: { onRDPDetachState: vi.fn(() => vi.fn()), rdpSetDetached: vi.fn() },
    terminalWindow: { detach: vi.fn(), reattach: vi.fn(), focus: vi.fn(), onReattached: vi.fn(() => vi.fn()) },
    settings: { save: vi.fn(async () => {}), onChanged: vi.fn(() => vi.fn()) },
  })
})

afterEach(() => {
  usePaneQuickStart.setState({ target: null })
  useShellPanels.setState({ sessions: null })
  useWorkspaceStore.setState({ workspaces: [], selection: null })
  vi.restoreAllMocks()
})

describe('a bare new-session request (the pane "+", Ctrl+N, the palette)', () => {
  it('asks for the folder first when the workspace has several, and starts nothing yet', () => {
    openWorkspace(several)
    renderHook(() => useMainLayoutBase(props()))
    act(() => window.dispatchEvent(new CustomEvent('omniterm:new-session')))
    expect(usePaneQuickStart.getState().target).not.toBeNull()
    expect(openNewSession).not.toHaveBeenCalled()
  })

  it('starts at once with a single folder', async () => {
    openWorkspace(single)
    renderHook(() => useMainLayoutBase(props()))
    act(() => window.dispatchEvent(new CustomEvent('omniterm:new-session')))
    await waitFor(() => expect(openNewSession).toHaveBeenCalledTimes(1))
    expect(usePaneQuickStart.getState().target).toBeNull()
  })

  it('starts at once without a workspace', async () => {
    renderHook(() => useMainLayoutBase(props()))
    act(() => window.dispatchEvent(new CustomEvent('omniterm:new-session')))
    await waitFor(() => expect(openNewSession).toHaveBeenCalledTimes(1))
    expect(usePaneQuickStart.getState().target).toBeNull()
  })

  it('never asks when the request already names a folder or a shell', async () => {
    openWorkspace(several)
    renderHook(() => useMainLayoutBase(props()))
    act(() => window.dispatchEvent(new CustomEvent('omniterm:new-session', { detail: { cwd: 'D:/work/web' } })))
    act(() => window.dispatchEvent(new CustomEvent('omniterm:new-session', { detail: {} })))
    await waitFor(() => expect(openNewSession).toHaveBeenCalledTimes(2))
    expect(usePaneQuickStart.getState().target).toBeNull()
  })
})

describe('a session a browser asked for', () => {
  it('reaches the connect handler marked as background', async () => {
    openWorkspace(single)
    const { result } = renderHook(() => useMainLayoutBase(props()))
    const connect = vi.fn()
    result.current.handleConnectRef.current = connect
    act(() => result.current.requestNewSession(undefined, 'w1', 'D:/work/api', null, true))
    await waitFor(() => expect(connect).toHaveBeenCalledWith(expect.objectContaining({ id: 'new' }), true))
  })
})
