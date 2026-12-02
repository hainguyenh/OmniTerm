/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { useTabs } from '../../ide/editor/core/controller'
import { BranchWidget, useBranchesPopup } from '../../ide/features/vcs/BranchWidget'
import { useBranchProject } from '../../ide/features/vcs/branchProject'
import { useVcs } from '../../ide/features/vcs/store'
import { useWorkspaceStore } from '../../platform/workspaceStore'
import { useExternalRepos } from '../externalRepos'
import { useSessionBridge } from '../sessions/sessionBridge'
import { sessionInput } from '../sessions/sessionInput'
import { useShellPanels } from '../shellPanelsStore'

const branch = { head: 'feature/title-bar', headCommit: null, upstream: null, ahead: 1, behind: 0, operation: null, linkedWorktree: false }

describe('title bar branch widget', () => {
  beforeEach(() => {
    useBranchesPopup.setState({ open: false, fromStatus: false })
    useBranchProject.setState({ root: null, against: null, collapsed: false })
    useVcs.setState({ available: true, branch, roots: [], repo: null, heads: {} } as never)
    useTabs.setState({ panes: {}, activePane: '' } as never)
    useShellPanels.setState({ sessions: null, bookmarks: null, connections: null })
    useSessionBridge.setState({ sessions: [] })
    useExternalRepos.setState({ byDir: {} })
  })
  afterEach(cleanup)

  it('names the current branch and shows whether it is a local branch or worktree', () => {
    render(<BranchWidget />)
    expect(screen.getByText('feature/title-bar')).toBeTruthy()
    expect(screen.getByTestId('branch-checkout-kind').textContent).toBe('local')

    act(() => useVcs.setState({ branch: { ...branch, linkedWorktree: true } }))
    expect(screen.getByTestId('branch-checkout-kind').textContent).toBe('worktree')
  })

  it('opens the same Branches popup below the title bar', () => {
    const { container } = render(<BranchWidget />)
    fireEvent.click(container.querySelector('[data-branches-widget]')!)
    expect(useBranchesPopup.getState()).toMatchObject({ open: true, fromStatus: false })
  })

  it('renders nothing while the project has no repository', () => {
    useVcs.setState({ available: false })
    const { container } = render(<BranchWidget />)
    expect(container.querySelector('[data-branches-widget]')).toBeNull()
  })

  it('follows the default project: choosing another project selects its repository', () => {
    useVcs.setState({ available: true, branch, roots: ['D:/ws/a', 'D:/ws/b'], repo: 'D:/ws/a' } as never)
    useWorkspaceStore.setState({
      workspaces: [{ id: 'w1', name: 'ws', order: 0, pins: [], folders: [{ id: 'fa', name: 'a', path: 'D:/ws/a' }, { id: 'fb', name: 'b', path: 'D:/ws/b' }] }],
      selection: 'w1::fb',
    } as never)
    render(<BranchWidget />)
    expect(useVcs.getState().repo).toBe('D:/ws/b')
  })

  it('selects the project matching the active terminal instead of staying on the default folder', () => {
    useVcs.setState({
      available: true,
      branch,
      root: 'D:/ws',
      roots: ['D:/ws/a', 'D:/ws/b'],
      repo: 'D:/ws/a',
      heads: {
        'D:/ws/a': { head: 'main', headCommit: '1', linkedWorktree: false },
        'D:/ws/b': { head: 'feat/b', headCommit: '2', linkedWorktree: true },
      },
    } as never)
    useWorkspaceStore.setState({
      workspaces: [{ id: 'w1', name: 'ws', order: 0, pins: [], folders: [{ id: 'fa', name: 'a', path: 'D:/ws/a' }, { id: 'fb', name: 'b', path: 'D:/ws/b' }] }],
      selection: 'w1::fa',
    } as never)
    useSessionBridge.setState({
      sessions: [
        { id: 't1', connId: 'c1', name: 't1', connType: 'LOCAL', workspaceId: 'w1', status: 'connected', busy: false, cwd: 'D:/ws/a', hasCommand: false },
        { id: 't2', connId: 'c2', name: 't2', connType: 'LOCAL', workspaceId: 'w1', status: 'connected', busy: false, cwd: 'D:/ws/b/sub', hasCommand: false },
      ],
    })
    useTabs.setState({
      activePane: 'p1',
      panes: {
        p1: {
          active: 'tab-2',
          tabs: [
            { id: 'tab-1', input: sessionInput('t1') },
            { id: 'tab-2', input: sessionInput('t2') },
          ],
        },
      },
    } as never)

    render(<BranchWidget />)
    expect(useVcs.getState().repo).toBe('D:/ws/b')
    expect(screen.getByText('feat/b')).toBeTruthy()
    expect(screen.getByTestId('branch-checkout-kind').textContent).toBe('worktree')

    act(() => useTabs.setState({ panes: { p1: { active: 'tab-1', tabs: [{ id: 'tab-1', input: sessionInput('t1') }, { id: 'tab-2', input: sessionInput('t2') }] } } } as never))
    expect(useVcs.getState().repo).toBe('D:/ws/a')
    expect(screen.getByText('main')).toBeTruthy()
    expect(screen.getByTestId('branch-checkout-kind').textContent).toBe('local')
  })
})
