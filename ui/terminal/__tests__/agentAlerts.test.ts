/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { attach, bytes } from '../../__tests__/terminalStreamHarness'
import { PERMISSIONS_TRUST, PERMISSIONS_TRUST_ON_YES } from '../../features/agent-quota/__tests__/trustScreens'
import { mockOmnitermAPI } from '../../testUtils'
import { forgetCtrlC, noteConfirmedInterrupt } from '../ctrlCGuard'
import { useProject } from '../../ide/platform/project'
import { resetPanePresenceForTests, setPanePresence } from '../../utils/agentPresenceStore'
import { useSessionBridge, type SessionInfo } from '../../workbench/sessions/sessionBridge'
import { agentPhase, createAgentAlerts } from '../agentAlerts'

const { notify, expire, showSessionTab } = vi.hoisted(() => ({
  notify: vi.fn(), expire: vi.fn(), showSessionTab: vi.fn(),
}))
vi.mock('../../ide/workbench/contributions', async original => ({
  ...(await original<typeof import('../../ide/workbench/contributions')>()),
  notifications: () => ({ notify, expire }),
}))
vi.mock('../../workbench/sessions/sessionTabActions', () => ({ showSessionTab }))

const id = 'pane-1'
const shell: SessionInfo = {
  id, connId: 'test', name: 'private tab', connType: 'LOCAL', workspaceId: null,
  status: 'connected', busy: true, cwd: null, hasCommand: false,
}
const processInfo = { agent: 'claude' as const, pid: 99, startTime: 10, profileName: 'secret profile' }
const working = ['✻ Thinking… (esc to interrupt · 3s)']
const ready = ['● Finished the thing.', '❯', '? for shortcuts']
const options = ['› 1. Yes, proceed', '2. No, cancel']
let lines: string[] = []
const getLine = vi.fn((i: number) => ({ translateToString: () => lines[i] ?? '' }))
const screen = { rows: 24, buffer: { active: { baseY: 0, getLine } } }
const prefs = {
  'agent-terminal-input': { display: 'balloon', log: true },
  'agent-terminal-finished': { display: 'balloon', log: true },
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  useSessionBridge.setState({ sessions: [shell] })
  setPanePresence({ [id]: processInfo })
  useProject.setState({ settings: { notifications: { groups: prefs } } })
  lines = []
})

afterEach(() => {
  useSessionBridge.setState({ sessions: [] })
  forgetCtrlC(id)
  resetPanePresenceForTests()
  useProject.setState({ settings: null })
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function observer(visible = false) {
  const alerts = createAgentAlerts(id, screen, () => visible)
  return {
    ...alerts,
    draw(rows: string[]) {
      lines = [...Array<string>(24 - rows.length).fill(''), ...rows]
      alerts.live()
      vi.advanceTimersByTime(200)
    },
  }
}

it('does not infer a turn from silence, ordinary prose, an initial prompt, or a shell', () => {
  expect(agentPhase(['• Working (5s • esc to interrupt)'])).toBe('working')
  expect(agentPhase(['• Read the docs, press Esc to interrupt later', ...ready])).toBe('ready')
  expect(agentPhase(['I need your input', '1. Yes', '2. No'])).toBe('unknown')
  expect(agentPhase(['❯ 1. Yes, proceed'])).toBe('unknown')
  expect(agentPhase([...options, ...ready])).toBe('ready')
  const a = observer()
  a.draw(ready)
  a.draw(working)
  vi.advanceTimersByTime(60_000)
  a.draw(['❯'])
  a.draw(['Interrupted · What should Claude do instead?', ...ready])
  a.draw(working)
  noteConfirmedInterrupt(id, Date.now())
  a.draw(ready)
  a.draw(working)
  a.draw(['PS C:\\project>'])
  a.draw(ready)
  expect(notify).not.toHaveBeenCalled()
})

it('reports each live working-to-ready edge once, expires answered prompts and never echoes terminal data', () => {
  const a = observer()
  a.draw(working)
  a.draw(PERMISSIONS_TRUST)
  a.draw(PERMISSIONS_TRUST_ON_YES)
  a.draw(working)
  a.draw(ready)
  a.draw(ready)
  expect(notify).toHaveBeenCalledTimes(2)
  expect(notify).toHaveBeenNthCalledWith(1, expect.objectContaining({ body: 'Your agent needs your input.', sticky: true }))
  expect(notify).toHaveBeenNthCalledWith(2, expect.objectContaining({ body: 'Your agent is ready.', sticky: false }))
  expect(expire).toHaveBeenCalledOnce()
  expect(JSON.stringify(notify.mock.calls)).not.toMatch(/private|PowerShell|Finished the thing/)
  a.draw(working)
  a.draw(['› Type something', '83% context left'])
  expect(notify).toHaveBeenCalledTimes(3)
})

it.each([
  ['a named Claude profile', { profileName: 'claude-work', launchCwd: 'D:\\repos\\web-app' }, null, 'Claude Code claude-work - web-app'],
  ['the default Claude profile', { profileName: 'claude' }, '/home/x/web-app/', 'Claude Code - web-app'],
  ['another agent, whose profile is left out', { agent: 'codex' as const, profileName: 'codex-alt' }, '/x/api', 'Codex - api'],
  ['an unknown folder', { profileName: 'claude' }, null, 'Claude Code'],
])('titles the notice of %s with agent, profile and folder name only', (_, presence, cwd, title) => {
  useSessionBridge.setState({ sessions: [{ ...shell, cwd }] })
  setPanePresence({ [id]: { ...processInfo, ...presence } })
  const a = observer()
  a.draw(options)
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title, verbatim: true }))
  a.dispose()
})

it('does not sample turned-off, ordinary or remote shells; forgets work on restart or dispose', () => {
  const a = observer()
  const off = { display: 'none', log: false }
  useProject.setState({ settings: { notifications: { groups: { 'agent-terminal-input': off, 'agent-terminal-finished': off } } } })
  a.draw(options)
  useProject.setState({ settings: { notifications: { groups: prefs } } })
  setPanePresence({})
  a.draw(options)
  setPanePresence({ [id]: processInfo })
  useSessionBridge.setState({ sessions: [{ ...shell, connType: 'SSH' }] })
  a.draw(options)
  expect(getLine).not.toHaveBeenCalled()
  useSessionBridge.setState({ sessions: [shell] })
  a.draw(working)
  setPanePresence({ [id]: { ...processInfo, startTime: 11 } })
  a.draw(ready)
  a.live()
  a.dispose()
  a.draw(options)
  expect(notify).not.toHaveBeenCalled()
})

it('supports log-only alerts and suppresses the active pane; an old action never opens another process', async () => {
  const a = observer(true)
  vi.mocked(document.hasFocus).mockReturnValue(true)
  a.draw(options)
  a.draw(working)
  a.draw(ready)
  expect(notify).not.toHaveBeenCalled()
  vi.mocked(document.hasFocus).mockReturnValue(false)
  useProject.setState({ settings: { notifications: { groups: { 'agent-terminal-input': { display: 'none', log: true } } } } })
  a.draw(options)
  expect(notify).toHaveBeenCalledOnce()
  const action = notify.mock.calls[0]?.[0].actions[0].run
  action()
  await vi.dynamicImportSettled()
  expect(showSessionTab).toHaveBeenCalledWith(id)
  setPanePresence({ [id]: { ...processInfo, pid: 42 } })
  action()
  await vi.dynamicImportSettled()
  expect(showSessionTab).toHaveBeenCalledOnce()
})

it('samples parsed live local output, but not connection history or a closed pane', () => {
  mockOmnitermAPI()
  const { term, fire, stream } = attach({ isLocal: true })
  Object.assign(term, screen)
  term.write.mockImplementation((_data: string, parsed?: () => void) => parsed?.())
  lines = [...Array<string>(22).fill(''), ...options]
  fire.ready?.(undefined, { available: true, bytes: 7, generation: 1 })
  fire.data?.(bytes('history'))
  vi.advanceTimersByTime(500)
  expect(getLine).not.toHaveBeenCalled()
  fire.data?.(bytes('live'))
  vi.advanceTimersByTime(500)
  expect(notify).toHaveBeenCalledOnce()
  fire.closed?.()
  expect(expire).toHaveBeenCalledOnce()
  stream.dispose()
})

it('samples an AI terminal when its alerts were never configured, since they are on by default', () => {
  const a = observer()
  useProject.setState({ settings: {} })
  a.draw(options)
  expect(getLine).toHaveBeenCalled()
  a.dispose()
})

it('reads an agent that still waits for background work as working', () => {
  const footer = (status: string) => ['● Started the build.', '❯', status]
  expect(agentPhase(footer('? for shortcuts · 1 shell'))).toBe('working')
  expect(agentPhase(footer('⏵⏵ accept edits on · 2 local agents · ? for shortcuts'))).toBe('working')
  expect(agentPhase(footer('? for shortcuts · 1 background task'))).toBe('working')
  expect(agentPhase(['● Waiting for background work to finish', '❯', '? for shortcuts'])).toBe('working')
  // Prose that counts shells is not the status line.
  expect(agentPhase(['● I ran 1 shell command and 2 local agents.', '❯', '? for shortcuts'])).toBe('ready')
})

