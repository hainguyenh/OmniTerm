/**
 * @vitest-environment jsdom
 */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { useTabs } from '../../../ide/editor/core/controller'
import { activateTab, closeTab, initialTabsState, openTab, splitPane } from '../../../ide/editor/core/model/tabs'
import type { AgentTask } from '../../../ide/bindings'
import { disconnect, useAgents } from '../../../ide/features/agents/store'
import type { PanePresence } from '../../../utils/agentPresenceStore'
import { resetChatViewLinksForTests, setChatViewLink } from '../chatViewLinks'
import { useSessionsChats } from '../useSessionsChats'

const SESSION = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

const task = (id: string, patch: Partial<AgentTask> = {}): AgentTask => ({
  id, title: `Task ${id}`, provider: 'claude', status: 'ready', cwd: 'D:/work/app', projectRoot: null, ...patch,
}) as AgentTask

const setTasks = (...tasks: AgentTask[]) => act(() => {
  useAgents.setState({ tasks: new Map(tasks.map((item) => [item.id, item])) })
})

const link = (showing: 'chat' | 'terminal', taskId = 'k1') =>
  setChatViewLink('t1', { taskId, sessionId: SESSION, profileDir: 'C:/profiles/a', showing })

const chatInput = (id: string) => ({ kind: 'agent-session', key: `agent:${id}`, data: { task: id } })
const fileInput = { kind: 'file', key: 'file:a.ts', path: 'D:/work/app/a.ts' }

/** Opens an editor tab in the active pane, as the editor does. */
const openInput = (input: ReturnType<typeof chatInput> | typeof fileInput) => act(() => {
  const state = useTabs.getState()
  useTabs.setState(openTab(state, state.activePane, input).state, true)
})

const closeChatTab = (id: string) => act(() => {
  let state = useTabs.getState()
  for (const pane of Object.values(state.panes)) {
    for (const tab of pane.tabs) if (tab.input.key === `agent:${id}`) state = closeTab(state, pane.id, tab.id)
  }
  useTabs.setState(state, true)
})

const TABS = [{ id: 't1', connId: 'c1', name: 'pwsh' }]

const render = (presence: Record<string, PanePresence> = {}, tabs = TABS) => {
  let renders = 0
  const hook = renderHook(() => {
    renders += 1
    return useSessionsChats(presence, tabs)
  })
  const ids = () => hook.result.current.map((chat) => chat.id)
  return { ...hook, ids, renders: () => renders }
}

describe('useSessionsChats', () => {
  beforeEach(() => {
    localStorage.clear()
    resetChatViewLinksForTests()
    useTabs.setState(initialTabsState(), true)
    useAgents.setState({ tasks: new Map(), entries: new Map(), docked: null })
  })
  afterEach(cleanup)

  it('lists an idle chat only while its tab is open', () => {
    setTasks(task('k1'), task('k2', { status: 'failed' }), task('k3', { status: 'limited' }))
    const { ids } = render()
    expect(ids()).toEqual([])
    openInput(chatInput('k1'))
    expect(ids()).toEqual(['k1'])
    closeChatTab('k1')
    expect(ids()).toEqual([])
  })

  it('counts a tab that is not visible, in any split', () => {
    setTasks(task('k1'), task('k2'))
    openInput(chatInput('k1'))
    openInput(fileInput)
    act(() => {
      const state = useTabs.getState()
      const split = splitPane(state, state.activePane, 'row', false)
      useTabs.setState(openTab(split.state, split.paneId, chatInput('k2')).state, true)
    })
    openInput(fileInput)
    expect(render().ids()).toEqual(['k1', 'k2'])
  })

  it('lists a working chat that has no tab', () => {
    setTasks(task('k1', { status: 'running' }), task('k2', { status: 'starting' }), task('k3', { status: 'needsInput' }))
    expect(render().ids()).toEqual(['k1', 'k2', 'k3'])
  })

  it('lists an idle chat without a tab while its background work runs', () => {
    const background = [{ id: 'b1', kind: 'local_bash', description: 'dev server', startedMs: 1 }]
    setTasks(task('k1', { background }), task('k2', { background: [] }))
    expect(render().ids()).toEqual(['k1'])
  })

  it('lists a suspended chat, but not one a quota only holds back', () => {
    setTasks(
      task('k1', { paused: true }),
      task('k2', { paused: true, pauseReason: 'quotaWhileSuspended' }),
      task('k3', { paused: true, pauseReason: 'resumeNeeded' }),
      task('k4', { paused: true, pauseReason: 'quota' }),
    )
    expect(render().ids()).toEqual(['k1', 'k2', 'k3'])
  })

  it('lists the chat shown in the docked Agents view', () => {
    setTasks(task('k1'), task('k2'))
    const { ids } = render()
    act(() => useAgents.setState({ docked: 'k2' }))
    expect(ids()).toEqual(['k2'])
    act(() => useAgents.setState({ docked: null }))
    expect(ids()).toEqual([])
  })

  it('never lists an archived chat', () => {
    setTasks(task('k1', { status: 'archived' }))
    openInput(chatInput('k1'))
    link('chat')
    useAgents.setState({ docked: 'k1' })
    expect(render().ids()).toEqual([])
  })

  it('names the brand of the provider and the project folder of a worktree task', () => {
    setTasks(
      task('k1', { status: 'running', provider: 'claude-acp', projectRoot: 'D:/work/app', cwd: 'D:/worktrees/x' }),
      task('k2', { status: 'running', provider: 'codex-acp' }),
      task('k3', { status: 'running', provider: 'cursor' }),
    )
    const chats = render().result.current
    expect(chats.map((chat) => chat.agent)).toEqual(['claude', 'codex', 'cursor'])
    expect(chats[0]).toEqual({ id: 'k1', name: 'Task k1', agent: 'claude', cwd: 'D:/work/app' })
  })

  it('lists an idle chat a pane shows, until the pane returns to its terminal', () => {
    setTasks(task('k1'))
    const { result, ids } = render()
    expect(ids()).toEqual([])
    act(() => link('chat'))
    expect(result.current[0]).toMatchObject({ id: 'k1', tabId: 't1', sessionId: SESSION })
    act(() => link('terminal'))
    expect(ids()).toEqual([])
  })

  it('ignores the link of a pane that was closed', () => {
    setTasks(task('k1'))
    link('chat')
    expect(render({}, []).ids()).toEqual([])
  })

  it('stands for the open pane when a closed one still links to the chat', () => {
    setTasks(task('k1'))
    setChatViewLink('t0', { taskId: 'k1', sessionId: SESSION, profileDir: 'C:/profiles/a', showing: 'chat' })
    link('chat')
    expect(render().result.current).toEqual([expect.objectContaining({ id: 'k1', tabId: 't1', sessionId: SESSION })])
  })

  it('keeps the session of a chat whose pane was closed, so it is not offered to resume', () => {
    setTasks(task('k1'))
    link('chat')
    openInput(chatInput('k1'))
    const [chat] = render({}, []).result.current
    expect(chat).toMatchObject({ id: 'k1', sessionId: SESSION })
    expect(chat?.tabId).toBeUndefined()
  })

  it('leaves the pane alone when it runs another Claude session now', () => {
    setTasks(task('k1'))
    link('chat')
    const presence = { t1: { agent: 'claude', profileName: 'claude', pid: 2, startTime: 2, claudeSessionId: OTHER } } as const
    const chat = render(presence).result.current[0]
    expect(chat?.tabId).toBeUndefined()
    expect(chat?.sessionId).toBe(SESSION)
  })

  it('drops the chats of the project that was left', () => {
    setTasks(task('k1', { status: 'running' }))
    const { ids } = render()
    act(() => disconnect())
    expect(ids()).toEqual([])
    setTasks(task('k9', { status: 'running' }))
    expect(ids()).toEqual(['k9'])
  })

  it('does not re-render for streamed updates or unrelated editor changes', () => {
    setTasks(task('k1', { status: 'running' }))
    openInput(chatInput('k1'))
    const { renders } = render()
    const before = renders()
    act(() => useAgents.setState({ entries: new Map([['k1', []]]) }))
    setTasks(task('k1', { status: 'ready', updatedMs: 5 }))
    openInput(fileInput)
    act(() => {
      const state = useTabs.getState()
      const pane = state.panes[state.activePane]
      useTabs.setState(activateTab(state, state.activePane, pane?.tabs[0]?.id ?? ''), true)
    })
    expect(renders()).toBe(before)
    setTasks(task('k1', { title: 'Renamed' }))
    expect(renders()).toBe(before + 1)
  })
})

describe('useSessionsChats and pending work', () => {
  beforeEach(() => {
    localStorage.clear()
    resetChatViewLinksForTests()
    useTabs.setState(initialTabsState(), true)
    useAgents.setState({ tasks: new Map(), entries: new Map(), docked: null })
  })
  afterEach(cleanup)

  it('lists a chat that still waits for work after its turn, without a tab', () => {
    setTasks(task('k1', { working: true }), task('k2'))
    expect(render().ids()).toEqual(['k1'])
  })
})
