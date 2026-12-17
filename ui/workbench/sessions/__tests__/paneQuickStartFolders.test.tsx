/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { SessionsPanelProps } from '../../../components/SessionsPanel'
import type { Workspace } from '../../../domain'
import { useTabs } from '../../../ide/editor/core/controller'
import { initialTabsState } from '../../../ide/editor/core/model/tabs'
import { useWorkspaceStore } from '../../../platform/workspaceStore'
import { resetRecentLaunchesForTests } from '../../../utils/recentAgentLaunches'
import { applyPreset } from '../../layout/layoutPresets'
import { useShellPanels } from '../../shellPanelsStore'
import { PaneQuickStartHost } from '../PaneQuickStartHost'
import { openPaneQuickStartForFolders, usePaneQuickStart } from '../paneQuickStartStore'

vi.mock('../../../features/agent-quota/agentQuotaAPI', () => ({ listAgentProfiles: () => Promise.resolve([]), scanAgentProfiles: () => Promise.resolve([]) }))

const api = { id: 'f1', name: 'api', path: 'D:/work/api' }
const web = { id: 'f2', name: 'web', path: 'D:/work/web' }

const workspace = (id: string, folders: Workspace['folders']): Workspace => ({ id, name: id, folders, order: 0, pins: [] })

function publish(workspaces: Workspace[], selection: string | null, onStart = vi.fn()) {
  useShellPanels.setState({ sessions: { workspaces, onStart } as unknown as SessionsPanelProps })
  useWorkspaceStore.setState({ workspaces, selection, scope: 'workspace' })
  return onStart
}

afterEach(() => {
  cleanup()
  resetRecentLaunchesForTests()
  usePaneQuickStart.setState({ target: null })
  useShellPanels.setState({ sessions: null })
  useWorkspaceStore.setState({ workspaces: [], selection: null })
  useTabs.setState(initialTabsState(), true)
})

describe('openPaneQuickStartForFolders', () => {
  it('opens the picker for the active pane when the workspace has several folders', () => {
    publish([workspace('w1', [api, web])], 'w1::f1')
    expect(openPaneQuickStartForFolders()).toBe(true)
    expect(usePaneQuickStart.getState().target?.paneId).toBe(useTabs.getState().activePane)
  })

  it('opens nothing with one folder, with disabled folders left out, or without a workspace', () => {
    publish([workspace('w1', [api])], 'w1::f1')
    expect(openPaneQuickStartForFolders()).toBe(false)
    publish([workspace('w1', [api, { ...web, disabled: true }])], 'w1::f1')
    expect(openPaneQuickStartForFolders()).toBe(false)
    // Another workspace's folders do not count.
    publish([workspace('w1', [api]), workspace('w2', [web])], 'w1::f1')
    expect(openPaneQuickStartForFolders()).toBe(false)
    publish([workspace('w1', [api, web])], null)
    expect(openPaneQuickStartForFolders()).toBe(false)
    useShellPanels.setState({ sessions: null })
    useWorkspaceStore.setState({ selection: 'w1::f1' })
    expect(openPaneQuickStartForFolders()).toBe(false)
    expect(usePaneQuickStart.getState().target).toBeNull()
  })

  it('starts the session in the chosen folder, in the pane whose "+" was pressed', () => {
    const onStart = publish([workspace('w1', [api, web])], 'w1::f1')
    act(() => useTabs.setState(applyPreset(useTabs.getState(), '2'), true))
    const panes = Object.keys(useTabs.getState().panes)
    const target = panes[1]!
    act(() => useTabs.setState((state) => ({ ...state, activePane: target }), true))
    render(<PaneQuickStartHost />)
    act(() => { openPaneQuickStartForFolders() })
    expect(screen.getByRole('dialog', { name: 'Start a session' })).toBeTruthy()
    // The project dropdown lists the workspace's folders; the one that is not the default is chosen.
    const project = screen.getByRole('button', { name: 'Project' })
    expect(project).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('combobox', { name: 'Search projects' })).toHaveFocus()
    expect(screen.getAllByRole('option').map((item) => item.textContent)).toEqual([
      expect.stringContaining('api'),
      expect.stringContaining('web'),
    ])
    fireEvent.click(screen.getByRole('option', { name: /web/ }))
    expect(project).toHaveFocus()
    expect(project).toHaveAttribute('aria-expanded', 'false')
    act(() => useTabs.setState((state) => ({ ...state, activePane: panes[0]! }), true))
    fireEvent.click(screen.getByRole('button', { name: 'Terminal' }))
    expect(onStart).toHaveBeenCalledTimes(1)
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ cwd: 'D:/work/web', workspaceId: 'w1' }), null)
    expect(useTabs.getState().activePane).toBe(target)
    expect(screen.queryByRole('dialog', { name: 'Start a session' })).toBeNull()
  })

  it('starts nothing when Escape cancels the picker', () => {
    const onStart = publish([workspace('w1', [api, web])], 'w1::f1')
    render(<PaneQuickStartHost />)
    act(() => { openPaneQuickStartForFolders() })
    expect(screen.getByRole('dialog', { name: 'Start a session' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Start a session' })).toBeNull()
    expect(usePaneQuickStart.getState().target).toBeNull()
    expect(onStart).not.toHaveBeenCalled()
  })
})
