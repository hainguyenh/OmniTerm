/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DetectedPaneAgent } from '../../../utils/agentSessionDetector'

const SESSION = '0f8fad5b-d9cb-469f-a165-70867728950e'
const PROFILE = 'C:/Users/me/claude-profiles/claude-th'

const detector = vi.hoisted(() => ({
  detectPaneAgents: vi.fn<() => Promise<DetectedPaneAgent[]>>(),
  resolveClaudeSessionId: vi.fn<() => Promise<string | null>>(),
}))
vi.mock('../../../utils/agentSessionDetector', () => detector)

const presence = vi.hoisted(() => ({ getPanePresence: vi.fn() }))
vi.mock('../../../utils/agentPresenceStore', () => presence)

vi.mock('../../../utils/agentSessionStorage', () => ({
  findSessionByTabId: () => ({ cwd: 'D:/work/app' }),
}))

const agents = vi.hoisted(() => ({
  tasks: new Map<string, { id: string; status: string; working?: boolean }>(),
  importSessionTask: vi.fn(),
  openTaskTab: vi.fn(),
  closeTaskTab: vi.fn(async () => true),
  archiveTask: vi.fn(async () => null),
  unarchiveTask: vi.fn(async () => null),
}))
vi.mock('../../../ide/features/agents/store', () => ({
  useAgents: { getState: () => ({ tasks: agents.tasks }) },
  importSessionTask: agents.importSessionTask,
  openTaskTab: agents.openTaskTab,
  closeTaskTab: agents.closeTaskTab,
  archiveTask: agents.archiveTask,
  unarchiveTask: agents.unarchiveTask,
}))

const { useSessionBridge } = await import('../sessionBridge')
const { chatViewLink, resetChatViewLinksForTests, setChatViewLink } = await import('../chatViewLinks')
const { claudeIsWorking, setHandoverTimingForTests, showTaskTab, switchToChat, switchToTerminal } = await import('../chatHandover')

const order: string[] = []
const localInput = vi.fn((_id: string, data: string) => {
  order.push(`input:${data}`)
  return Promise.resolve()
})

function claudeRow(pid = 42): DetectedPaneAgent {
  return { sessionId: 'tab1', agent: 'claude', pid, startTime: 1, profileDir: PROFILE, profileName: 'claude-th', launcher: 'claude-th', subAgentCount: 0 }
}

function showPane(title: string, connType = 'LOCAL'): void {
  useSessionBridge.setState({
    sessions: [{ id: 'tab1', connId: 'c1', name: title, connType, workspaceId: null, status: 'connected', busy: true, cwd: 'D:/work/app', hasCommand: false }],
  })
}

/** The CLI exits once it got `/exit` and Enter. */
function exitOnSlashExit(): void {
  let exited = false
  localInput.mockImplementation((_id: string, data: string) => {
    order.push(`input:${data}`)
    if (data === '\r' && order.includes('input:/exit')) exited = true
    return Promise.resolve()
  })
  detector.detectPaneAgents.mockImplementation(async () => {
    order.push('detect')
    return exited ? [] : [claudeRow()]
  })
}

beforeEach(() => {
  localStorage.clear()
  resetChatViewLinksForTests()
  order.length = 0
  agents.tasks.clear()
  vi.clearAllMocks()
  Object.assign(window, { omnitermAPI: { connect: { localInput } } })
  setHandoverTimingForTests({ pollMs: 1, interruptWaitMs: 40, exitWaitMs: 40, submitDelayMs: 0 })
  presence.getPanePresence.mockReturnValue({ agent: 'claude', profileName: 'claude-th', pid: 42, startTime: 1, profileDir: PROFILE, claudeSessionId: SESSION })
  detector.resolveClaudeSessionId.mockResolvedValue(null)
  agents.importSessionTask.mockImplementation(async () => {
    order.push('import')
    agents.tasks.set('task1', { id: 'task1', status: 'ready' })
    return { id: 'task1' }
  })
  showPane('✳ Fix the login bug')
  exitOnSlashExit()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('claudeIsWorking', () => {
  it('reads the spinner Claude Code titles its terminal with while it works', () => {
    expect(claudeIsWorking('⠐ Fix the login bug')).toBe(true)
    expect(claudeIsWorking('✶ Fix the login bug')).toBe(true)
    expect(claudeIsWorking('✳ Fix the login bug')).toBe(false)
    expect(claudeIsWorking('✳ Claude Code')).toBe(false)
    expect(claudeIsWorking('pwsh')).toBe(false)
  })
})

describe('switchToChat', () => {
  it("imports the pane's session id under the pane's profile and opens it", async () => {
    expect(await switchToChat('tab1')).toEqual({ ok: true, taskId: 'task1' })
    expect(agents.importSessionTask).toHaveBeenCalledWith('claude', SESSION, PROFILE)
    expect(agents.openTaskTab).toHaveBeenCalledWith('task1')
    expect(chatViewLink('tab1')).toMatchObject({ taskId: 'task1', sessionId: SESSION, profileDir: PROFILE, launcher: 'claude-th', showing: 'chat' })
  })

  it('resolves the session id on disk when the pane does not track it yet', async () => {
    presence.getPanePresence.mockReturnValue({ agent: 'claude', profileName: 'claude-th', pid: 42, startTime: 1 })
    detector.resolveClaudeSessionId.mockResolvedValue(SESSION)
    expect(await switchToChat('tab1')).toEqual({ ok: true, taskId: 'task1' })
    expect(detector.resolveClaudeSessionId).toHaveBeenCalledWith(expect.objectContaining({ profileDir: PROFILE }), 'D:/work/app')
    expect(agents.importSessionTask).toHaveBeenCalledWith('claude', SESSION, PROFILE)
  })

  it('stops the PTY agent before importing', async () => {
    await switchToChat('tab1')
    const exit = order.indexOf('input:/exit')
    const confirmed = order.lastIndexOf('detect')
    expect(exit).toBeGreaterThanOrEqual(0)
    expect(order.indexOf('input:\r')).toBeGreaterThan(exit)
    // The exit was confirmed by a process scan before the chat took the session.
    expect(confirmed).toBeGreaterThan(exit)
    expect(order.indexOf('import')).toBeGreaterThan(confirmed)
  })

  it('refuses while the terminal agent is busy', async () => {
    showPane('⠐ Fix the login bug')
    expect(await switchToChat('tab1')).toEqual({ ok: false, reason: 'busy' })
    expect(localInput).not.toHaveBeenCalled()
    expect(agents.importSessionTask).not.toHaveBeenCalled()
  })

  it('interrupts the turn when asked, waits for idle, then hands over', async () => {
    showPane('⠐ Fix the login bug')
    localInput.mockImplementationOnce((_id: string, data: string) => {
      order.push(`input:${data}`)
      showPane('✳ Fix the login bug')
      return Promise.resolve()
    })
    expect(await switchToChat('tab1', { interrupt: true })).toEqual({ ok: true, taskId: 'task1' })
    expect(order.find((step) => step.startsWith('input:'))).toBe('input:\x1b')
  })

  it('stays busy when the interrupted turn does not end in time', async () => {
    showPane('⠐ Fix the login bug')
    const result = await switchToChat('tab1', { interrupt: true })
    expect(result).toMatchObject({ ok: false, reason: 'busy' })
    expect(agents.importSessionTask).not.toHaveBeenCalled()
  })

  it('reports no session when the pane has none yet', async () => {
    presence.getPanePresence.mockReturnValue({ agent: 'claude', profileName: 'claude-th', pid: 42, startTime: 1 })
    expect(await switchToChat('tab1')).toEqual({ ok: false, reason: 'no-session' })
    expect(localInput).not.toHaveBeenCalled()
    expect(agents.importSessionTask).not.toHaveBeenCalled()
    expect(chatViewLink('tab1')).toBeUndefined()
    detector.resolveClaudeSessionId.mockResolvedValue(SESSION)
    expect(await switchToChat('tab1')).toEqual({ ok: true, taskId: 'task1' })
    expect(agents.importSessionTask).toHaveBeenCalledExactlyOnceWith('claude', SESSION, PROFILE)
  })

  it.each([{ pid: 41 }, { startTime: 0 }, { profileDir: 'D:/other/config' }])(
    'does not reuse a cached session when the fresh process identity has changed (%o)',
    async (different) => {
      const current = { agent: 'claude', profileName: 'Fixture', pid: 42, startTime: 1, profileDir: PROFILE, claudeSessionId: SESSION }
      presence.getPanePresence.mockReturnValue({ ...current, ...different })
      expect(await switchToChat('tab1')).toEqual({ ok: false, reason: 'no-session' })
      expect(localInput).not.toHaveBeenCalled()
      expect(agents.importSessionTask).not.toHaveBeenCalled()
      expect(detector.resolveClaudeSessionId).not.toHaveBeenCalled()
      presence.getPanePresence.mockReturnValue(current)
      expect(await switchToChat('tab1')).toEqual({ ok: true, taskId: 'task1' })
      expect(agents.importSessionTask).toHaveBeenCalledExactlyOnceWith('claude', SESSION, PROFILE)
    },
  )

  it('does not hand over other agents or remote panes', async () => {
    detector.detectPaneAgents.mockResolvedValue([{ ...claudeRow(), agent: 'codex' }])
    expect(await switchToChat('tab1')).toEqual({ ok: false, reason: 'unsupported' })
    showPane('✳ Claude', 'SSH')
    expect(await switchToChat('tab1')).toEqual({ ok: false, reason: 'unsupported' })
    expect(localInput).not.toHaveBeenCalled()
  })

  it('fails without importing when the CLI does not exit', async () => {
    detector.detectPaneAgents.mockResolvedValue([claudeRow()])
    expect(await switchToChat('tab1')).toMatchObject({ ok: false, reason: 'error' })
    expect(agents.importSessionTask).not.toHaveBeenCalled()
  })

  it('resumes the terminal when the import fails, so the pane is never left without its agent', async () => {
    agents.importSessionTask.mockRejectedValue(new Error('the Claude configuration directory does not exist'))
    const result = await switchToChat('tab1')
    expect(result).toEqual({ ok: false, reason: 'error', message: 'the Claude configuration directory does not exist' })
    expect(localInput).toHaveBeenCalledWith('tab1', `claude-th --resume ${SESSION}`)
    expect(chatViewLink('tab1')).toBeUndefined()
  })

  it('imports again after an earlier hand-over, so the held task reloads what the CLI added', async () => {
    agents.tasks.set('task0', { id: 'task0', status: 'archived' })
    setChatViewLink('tab1', { taskId: 'task0', sessionId: SESSION, profileDir: PROFILE, showing: 'terminal' })
    agents.importSessionTask.mockResolvedValueOnce({ id: 'task0', status: 'ready' })
    expect(await switchToChat('tab1')).toEqual({ ok: true, taskId: 'task0' })
    expect(agents.importSessionTask).toHaveBeenCalledWith('claude', SESSION, PROFILE)
    expect(agents.unarchiveTask).not.toHaveBeenCalled()
    expect(agents.openTaskTab).toHaveBeenCalledWith('task0')
  })

  it('unarchives the task the import hands back when it already held the session', async () => {
    agents.importSessionTask.mockResolvedValueOnce({ id: 'task9', status: 'archived' })
    expect(await switchToChat('tab1')).toEqual({ ok: true, taskId: 'task9' })
    expect(agents.unarchiveTask).toHaveBeenCalledWith('task9')
    expect(agents.openTaskTab).toHaveBeenCalledWith('task9')
  })

  it('concurrent toggles run one hand-over', async () => {
    const [first, second] = await Promise.all([switchToChat('tab1'), switchToChat('tab1')])
    expect(first).toEqual(second)
    expect(agents.importSessionTask).toHaveBeenCalledTimes(1)
    expect(order.filter((step) => step === 'input:/exit')).toHaveLength(1)
  })
})

describe('showTaskTab', () => {
  it('opens the chat tab of a task', () => {
    showTaskTab('task1')
    expect(agents.openTaskTab).toHaveBeenCalledWith('task1')
  })
})

describe('switchToTerminal', () => {
  beforeEach(() => {
    agents.tasks.set('task1', { id: 'task1', status: 'ready' })
    setChatViewLink('tab1', { taskId: 'task1', sessionId: SESSION, profileDir: PROFILE, launcher: 'claude-th', profileName: 'claude-th', showing: 'chat' })
  })

  it('switchToTerminal relaunches claude --resume with the same profile', async () => {
    agents.archiveTask.mockImplementation(async () => {
      order.push('stop-chat')
      return null
    })
    expect(await switchToTerminal('tab1')).toEqual({ ok: true, taskId: 'task1' })
    expect(order.indexOf('stop-chat')).toBeLessThan(order.indexOf(`input:claude-th --resume ${SESSION}`))
    expect(localInput).toHaveBeenLastCalledWith('tab1', '\r')
    expect(agents.closeTaskTab).toHaveBeenCalledWith('task1')
    expect(chatViewLink('tab1')).toMatchObject({ taskId: 'task1', showing: 'terminal' })
  })

  it('refuses while the chat is mid-turn', async () => {
    agents.tasks.set('task1', { id: 'task1', status: 'running' })
    expect(await switchToTerminal('tab1')).toEqual({ ok: false, reason: 'busy' })
    expect(agents.archiveTask).not.toHaveBeenCalled()
    expect(localInput).not.toHaveBeenCalled()
  })

  it('refuses while the chat waits for its subagents or commands, which leaving would stop', async () => {
    agents.tasks.set('task1', { id: 'task1', status: 'ready', working: true })
    expect(await switchToTerminal('tab1')).toEqual({ ok: false, reason: 'busy' })
    expect(agents.archiveTask).not.toHaveBeenCalled()
  })

  it('reports no session for a pane that never showed a chat', async () => {
    expect(await switchToTerminal('tab2')).toEqual({ ok: false, reason: 'no-session' })
  })

  it('types the resume command once when closing the chat tab starts a second hand-over', async () => {
    // An archived chat skips archiving, so closing its tab is the first thing the hand-over does;
    // the closed-tab watcher then asks for the same hand-over before the first one is tracked.
    agents.tasks.set('task1', { id: 'task1', status: 'archived' })
    let nested: Promise<unknown> | undefined
    agents.closeTaskTab.mockImplementationOnce(async () => {
      nested = switchToTerminal('tab1')
      return true
    })
    expect(await switchToTerminal('tab1')).toEqual({ ok: true, taskId: 'task1' })
    await nested
    expect(localInput.mock.calls.filter(([, data]) => data === `claude-th --resume ${SESSION}`)).toHaveLength(1)
  })

  it('resumes the terminal even when the chat task is already gone', async () => {
    agents.tasks.clear()
    expect(await switchToTerminal('tab1')).toEqual({ ok: true, taskId: 'task1' })
    expect(agents.archiveTask).not.toHaveBeenCalled()
    expect(localInput).toHaveBeenCalledWith('tab1', `claude-th --resume ${SESSION}`)
  })
})
