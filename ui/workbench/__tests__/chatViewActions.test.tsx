/**
 * @vitest-environment jsdom
 */
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const SESSION = '0f8fad5b-d9cb-469f-a165-70867728950e'

const slots = vi.hoisted(() => ({ items: [] as Array<{ slot: string; action: string; when?: string; label?: string }> }))
const notify = vi.hoisted(() => vi.fn())
const editor = vi.hoisted(() => ({ openInput: vi.fn(), closeInput: vi.fn() }))
vi.mock('../../ide/workbench/contributions', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  registerMenuSlotItem: vi.fn((slot: string, item: { action: string }) => {
    slots.items.push({ slot, ...item })
    return () => {}
  }),
  notifications: () => ({ notify }),
  editorService: () => editor,
}))

const handover = vi.hoisted(() => ({ switchToChat: vi.fn(), switchToTerminal: vi.fn(), showTaskTab: vi.fn() }))
vi.mock('../sessions/chatHandover', () => handover)

const tabs = vi.hoisted(() => ({ showSessionTab: vi.fn() }))
vi.mock('../sessions/sessionTabActions', () => tabs)

const messages = vi.hoisted(() => ({ ask: vi.fn() }))
vi.mock('../../ide/workbench/messages', () => messages)

vi.mock('@tauri-apps/api/core', () => ({ invoke: async () => null }))

import { useTabs } from '../../ide/editor/core/controller'
import { closeTab, initialTabsState, openTab } from '../../ide/editor/core/model/tabs'
import { getAction } from '../../ide/platform/actions'
import { evaluateWhen, getContext } from '../../ide/platform/context'
import { resetPanePresenceForTests, setPanePresence } from '../../utils/agentPresenceStore'
import { chatViewLink, resetChatViewLinksForTests, setChatViewLink } from '../sessions/chatViewLinks'
import { agentViewMode, setAgentViewMode } from '../sessions/chatViewMode'
import {
  ACTIVE_TAB_IS_CLAUDE,
  ACTIVE_TAB_IS_PANE_CHAT,
  registerChatViewActions,
  TOGGLE_AGENT_CHAT,
} from '../sessions/chatViewActions'
import { useSessionBridge } from '../sessions/sessionBridge'
import { sessionInput } from '../sessions/sessionInput'

const claude = { agent: 'claude' as const, profileName: 'claude', pid: 1, startTime: 0 }
const chatInput = (task: string) => ({ kind: 'agent-session', key: `agent:${task}`, data: { task } })

function open(input: Parameters<typeof openTab>[2]): string {
  let id = ''
  act(() => {
    const { state, tabId } = openTab(useTabs.getState(), useTabs.getState().activePane, input, { preview: false })
    id = tabId
    useTabs.setState(state, true)
  })
  return id
}

const flush = () => act(async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
})

let dispose: () => void = () => {}

beforeEach(() => {
  localStorage.clear()
  resetChatViewLinksForTests()
  setAgentViewMode('claude', 'terminal')
  slots.items.length = 0
  vi.clearAllMocks()
  useTabs.setState(initialTabsState(), true)
  editor.openInput.mockResolvedValue(undefined)
  editor.closeInput.mockResolvedValue(true)
  handover.switchToChat.mockResolvedValue({ ok: true, taskId: 'task1' })
  handover.switchToTerminal.mockResolvedValue({ ok: true, taskId: 'task1' })
  dispose = registerChatViewActions()
})

afterEach(() => {
  dispose()
  resetPanePresenceForTests()
})

describe('the chat toggle', () => {
  it('is offered on Claude panes only, as Show Chat, and on their chat as Show Terminal', () => {
    expect(slots.items).toEqual([
      expect.objectContaining({ slot: 'editor.title', action: TOGGLE_AGENT_CHAT, when: ACTIVE_TAB_IS_CLAUDE, label: 'Show Chat' }),
      expect.objectContaining({ slot: 'editor.title', action: TOGGLE_AGENT_CHAT, when: ACTIVE_TAB_IS_PANE_CHAT, label: 'Show Terminal' }),
    ])
    expect(getAction(TOGGLE_AGENT_CHAT)?.category).toBe('Sessions')
    open(sessionInput('s1'))
    expect(evaluateWhen(ACTIVE_TAB_IS_CLAUDE)).toBe(false)
    act(() => setPanePresence({ s1: { ...claude, agent: 'codex' } }))
    expect(evaluateWhen(ACTIVE_TAB_IS_CLAUDE)).toBe(false)
    act(() => setPanePresence({ s1: claude }))
    expect(evaluateWhen(ACTIVE_TAB_IS_CLAUDE)).toBe(true)
    expect(evaluateWhen(ACTIVE_TAB_IS_PANE_CHAT)).toBe(false)
  })

  it('toggle on a Claude pane opens the chat for its session', async () => {
    act(() => setPanePresence({ s1: claude }))
    open(sessionInput('s1'))
    await act(async () => {
      await getAction(TOGGLE_AGENT_CHAT)?.run({ ctx: {} })
    })
    expect(handover.switchToChat).toHaveBeenCalledWith('s1')
    expect(agentViewMode('claude')).toBe('chat')
  })

  it("toggles the pane's chat back to its terminal", async () => {
    setChatViewLink('s1', { taskId: 'task1', sessionId: SESSION, profileDir: 'C:/p', showing: 'chat' })
    open(chatInput('task1'))
    expect(evaluateWhen(ACTIVE_TAB_IS_PANE_CHAT)).toBe(true)
    setAgentViewMode('claude', 'chat')
    await act(async () => {
      await getAction(TOGGLE_AGENT_CHAT)?.run({ ctx: {} })
    })
    expect(handover.switchToTerminal).toHaveBeenCalledWith('s1')
    expect(agentViewMode('claude')).toBe('terminal')
    expect(tabs.showSessionTab).toHaveBeenCalledWith('s1')
  })

  it('busy shows the wait/interrupt prompt', async () => {
    act(() => setPanePresence({ s1: claude }))
    open(sessionInput('s1'))
    handover.switchToChat.mockResolvedValueOnce({ ok: false, reason: 'busy' })
    messages.ask.mockResolvedValueOnce({ button: 'interrupt', checked: false })
    await act(async () => {
      await getAction(TOGGLE_AGENT_CHAT)?.run({ ctx: {} })
    })
    expect(messages.ask).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Claude is working',
      buttons: [expect.objectContaining({ id: 'wait', label: 'Wait' }), expect.objectContaining({ id: 'interrupt', label: 'Interrupt and switch' })],
    }))
    expect(handover.switchToChat).toHaveBeenLastCalledWith('s1', { interrupt: true })
    expect(agentViewMode('claude')).toBe('chat')
  })

  it('waits when the user chooses to', async () => {
    act(() => setPanePresence({ s1: claude }))
    open(sessionInput('s1'))
    handover.switchToChat.mockResolvedValueOnce({ ok: false, reason: 'busy' })
    messages.ask.mockResolvedValueOnce({ button: 'wait', checked: false })
    await act(async () => {
      await getAction(TOGGLE_AGENT_CHAT)?.run({ ctx: {} })
    })
    expect(handover.switchToChat).toHaveBeenCalledTimes(1)
    expect(agentViewMode('claude')).toBe('terminal')
  })

  it('opens a passive waiting view without a toast, and closes it later on a real handover', async () => {
    act(() => setPanePresence({ s1: claude }))
    open(sessionInput('s1'))
    handover.switchToChat.mockResolvedValueOnce({ ok: false, reason: 'no-session' })
    await act(async () => { await getAction(TOGGLE_AGENT_CHAT)?.run({ ctx: {} }) })
    const waiting = editor.openInput.mock.calls[0]?.[0]
    expect(waiting).toMatchObject({ kind: 'omniterm.claude-chat-waiting', data: { sessionId: 's1' } })
    expect(notify).not.toHaveBeenCalled()
    expect(agentViewMode('claude')).toBe('terminal')
    expect(handover.switchToTerminal).not.toHaveBeenCalled()
    expect(chatViewLink('s1')).toBeUndefined()
    // The agent stays in the terminal. The next explicit Show Chat can perform a real handover.
    open(waiting)
    open(sessionInput('s1'))
    await act(async () => { await getAction(TOGGLE_AGENT_CHAT)?.run({ ctx: {} }) })
    expect(handover.switchToChat).toHaveBeenCalledTimes(2)
    expect(editor.closeInput).toHaveBeenCalledExactlyOnceWith(waiting.key)
    expect(agentViewMode('claude')).toBe('chat')
  })

  it('still reports a genuine handover failure instead of presenting it as an empty state', async () => {
    act(() => setPanePresence({ s1: claude }))
    open(sessionInput('s1'))
    handover.switchToChat.mockResolvedValueOnce({ ok: false, reason: 'error', message: 'The session could not be loaded.' })
    await act(async () => { await getAction(TOGGLE_AGENT_CHAT)?.run({ ctx: {} }) })
    expect(editor.openInput).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({
      level: 'error', title: 'Could not switch the pane', body: 'The session could not be loaded.',
    }))
    expect(agentViewMode('claude')).toBe('terminal')
  })

  it('closing the chat task from its editor sets mode back to terminal and resumes there', async () => {
    setChatViewLink('s1', { taskId: 'task1', sessionId: SESSION, profileDir: 'C:/p', showing: 'chat' })
    setAgentViewMode('claude', 'chat')
    const tab = open(chatInput('task1'))
    expect(handover.switchToTerminal).not.toHaveBeenCalled()
    act(() => useTabs.setState(closeTab(useTabs.getState(), useTabs.getState().activePane, tab), true))
    await flush()
    expect(handover.switchToTerminal).toHaveBeenCalledWith('s1')
    expect(agentViewMode('claude')).toBe('terminal')
    expect(chatViewLink('s1')?.showing).toBe('chat')
  })

  it('does not resume the terminal before the chat tab was ever open', async () => {
    setChatViewLink('s1', { taskId: 'task1', sessionId: SESSION, profileDir: 'C:/p', showing: 'chat' })
    open(sessionInput('s2'))
    await flush()
    expect(handover.switchToTerminal).not.toHaveBeenCalled()
  })

  it('reopens the chat of a pane restored as its chat once the restore settled', () => {
    dispose()
    useSessionBridge.setState({ restoreSettled: false })
    setChatViewLink('s1', { taskId: 'task1', sessionId: SESSION, profileDir: 'C:/p', showing: 'chat' })
    setChatViewLink('s2', { taskId: 'task2', sessionId: SESSION, profileDir: 'C:/p', showing: 'terminal' })
    dispose = registerChatViewActions()
    expect(handover.showTaskTab).not.toHaveBeenCalled()
    act(() => useSessionBridge.setState({ restoreSettled: true }))
    expect(handover.showTaskTab).toHaveBeenCalledTimes(1)
    expect(handover.showTaskTab).toHaveBeenCalledWith('task1')
    act(() => useSessionBridge.setState({ restoreSettled: false }))
    act(() => useSessionBridge.setState({ restoreSettled: true }))
    expect(handover.showTaskTab).toHaveBeenCalledTimes(1)
  })

  it('leaves a restored chat tab the editor already reopened', () => {
    dispose()
    useSessionBridge.setState({ restoreSettled: true })
    setChatViewLink('s1', { taskId: 'task1', sessionId: SESSION, profileDir: 'C:/p', showing: 'chat' })
    open(chatInput('task1'))
    dispose = registerChatViewActions()
    expect(handover.showTaskTab).not.toHaveBeenCalled()
  })

  it('clears its context keys when disposed', () => {
    dispose()
    dispose = () => {}
    expect(getContext()[ACTIVE_TAB_IS_CLAUDE]).toBeUndefined()
    expect(getContext()[ACTIVE_TAB_IS_PANE_CHAT]).toBeUndefined()
    expect(getAction(TOGGLE_AGENT_CHAT)).toBeUndefined()
  })
})
