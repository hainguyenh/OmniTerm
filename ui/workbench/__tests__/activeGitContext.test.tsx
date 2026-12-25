/** @vitest-environment jsdom */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useTabs } from '../../ide/editor/core/controller'
import { HOME_KEY, HOME_KIND, SESSION_KIND, sessionKey } from '../../ide/features/agents/model'
import { useAgents } from '../../ide/features/agents/store'
import { useVcs } from '../../ide/features/vcs/store'
import { useProject } from '../../ide/platform/project'
import { useWorkspaceStore } from '../../platform/workspaceStore'

const lookup = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../externalRepos', async (original) => ({ ...(await original<typeof import('../externalRepos')>()), lookupExternalRepo: lookup }))

import { useExternalRepos } from '../externalRepos'
import { WAITING_KIND } from '../sessions/chatWaitingInput'
import { useSessionBridge } from '../sessions/sessionBridge'
import { useFooterGit } from '../useFooterGit'

const chat = (task: string) => ({ id: `tab-${task}`, input: { kind: SESSION_KIND, key: sessionKey(task), data: { task } } })
const pane = (tab: { id: string }) => ({ active: tab.id, tabs: [tab] })
const focus = (activePane: string) => act(() => useTabs.setState({ activePane } as never))
const head = (name: string, linkedWorktree = false) => ({ head: name, headCommit: '1', linkedWorktree })

// Regression: a focused chat was not recognised, so every chat pane showed the default project's branch.
describe('the branch of the focused pane', () => {
  const agents = useAgents.getState()

  beforeEach(() => {
    lookup.mockClear()
    useExternalRepos.setState({ byDir: {} })
    useVcs.setState({
      available: true, branch: null, repo: 'D:/ws/a', roots: ['D:/ws/a', 'D:/ws/b'],
      heads: { 'D:/ws/a': head('main'), 'D:/ws/b': head('feat/b') },
    } as never)
    useWorkspaceStore.setState({
      workspaces: [{ id: 'w1', name: 'ws', order: 0, pins: [], folders: [{ id: 'fa', name: 'a', path: 'D:/ws/a' }, { id: 'fb', name: 'b', path: 'D:/ws/b' }] }],
      selection: 'w1::fa',
    } as never)
    useProject.setState({ project: { root: 'D:/ws', workspace: { projects: ['D:/ws/a', 'D:/ws/b'] } } } as never)
    useAgents.setState({
      tasks: new Map([
        ['one', { id: 'one', cwd: 'D:\\ws\\a' }],
        ['two', { id: 'two', cwd: 'D:\\ws\\b' }],
        ['tree', { id: 'tree', cwd: 'E:/trees/b-topic' }],
      ]) as never,
      draft: { ...agents.draft, projectRoot: 'D:/ws/b' },
    })
    useTabs.setState({
      activePane: 'p1',
      panes: {
        p1: pane(chat('one')),
        p2: pane(chat('two')),
        p3: pane(chat('tree')),
        p4: pane({ id: 'home', input: { kind: HOME_KIND, key: HOME_KEY, data: null } } as never),
        p5: pane(chat('gone')),
        p6: pane({ id: 'waiting', input: { kind: WAITING_KIND, key: 'claude-chat-waiting:t1', data: { sessionId: 't1' } } } as never),
      },
    } as never)
  })
  afterEach(() => {
    cleanup()
    useAgents.setState(agents, true)
    useProject.setState({ project: null } as never)
    useSessionBridge.setState({ sessions: [] })
  })

  it('follows the focus from one chat to a chat of another project', () => {
    const { result } = renderHook(() => useFooterGit())
    expect(result.current).toMatchObject({ root: 'D:/ws/a', head: 'main' })
    focus('p2')
    expect(result.current).toMatchObject({ root: 'D:/ws/b', head: 'feat/b', inProject: true })
    focus('p1')
    expect(result.current).toMatchObject({ head: 'main' })
  })

  it('shows the worktree a chat works in', () => {
    useExternalRepos.setState({ byDir: { 'E:/trees/b-topic': { root: 'E:/trees/b-topic', ...head('topic', true), ahead: 0, behind: 0 } } })
    const { result } = renderHook(() => useFooterGit())
    focus('p3')
    expect(lookup).toHaveBeenCalledWith('E:/trees/b-topic')
    expect(result.current).toMatchObject({ head: 'topic', linkedWorktree: true, inProject: false })
  })

  it('follows the terminal of a chat that waits for its first message', () => {
    useSessionBridge.setState({
      sessions: [{ id: 't1', connId: 'c1', name: 't1', connType: 'LOCAL', workspaceId: 'w1', status: 'connected', busy: false, cwd: 'D:/ws/b', hasCommand: false }],
    })
    const { result } = renderHook(() => useFooterGit())
    focus('p6')
    expect(result.current).toMatchObject({ head: 'feat/b' })
  })

  it('follows the project picked for a new chat', () => {
    const { result } = renderHook(() => useFooterGit())
    focus('p4')
    expect(result.current).toMatchObject({ head: 'feat/b' })
  })

  it('falls back to the default project for a chat that is not loaded', () => {
    const { result } = renderHook(() => useFooterGit())
    focus('p5')
    expect(result.current).toMatchObject({ head: 'main' })
  })
})
