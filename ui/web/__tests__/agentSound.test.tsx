/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createTerminalWatch, installAgentSound, readAgentSound, STEADY_MS, useAgentSound,
} from '../agentSound'
import { webConnection } from '../webMode'
import { WebSessions } from '../WebSessions'
import { SESSION_POLL_MS, useWebTerminals, type WebSession } from '../webTerminals'
import { asBrowser } from './asBrowser'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  play: vi.fn(async () => {}),
  unlock: vi.fn(async () => {}),
  finished: new Set<() => void>(),
}))

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: mocks.invoke,
}))
vi.mock('../../ide/workbench/chime', () => ({ playChime: mocks.play, unlockChime: mocks.unlock }))
vi.mock('../../ide/features/agents/store', async (original) => ({
  ...(await original<typeof import('../../ide/features/agents/store')>()),
  onAgentFinished: (listener: () => void) => {
    mocks.finished.add(listener)
    return () => mocks.finished.delete(listener)
  },
}))
vi.mock('../../features/outside-agents/RunningElsewhere', () => ({ RunningElsewhere: () => null }))

const LABEL = 'Sound When an Agent Finishes'
const session = (busy: boolean, extra: Partial<WebSession> = {}): WebSession => ({
  id: '1', label: 'Shell', busy, agent: 'codex', open: true, cols: 80, rows: 24, ...extra,
})

let leave: () => void
let stop = () => {}
let sessions: WebSession[]

beforeEach(() => {
  leave = asBrowser(['web_sessions_list'])
  window.localStorage.clear()
  sessions = []
  mocks.play.mockClear()
  mocks.unlock.mockClear()
  mocks.invoke.mockReset().mockImplementation(async (command: string) =>
    command === 'web_sessions_list' ? { sessions: [...sessions], chats: [] } : [],
  )
  useAgentSound.setState({ on: true })
  useWebTerminals.setState({ sessions: [], chats: null, loaded: false, error: null })
})

afterEach(() => {
  cleanup()
  stop()
  leave()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the sound button', () => {
  it('switches the sound for this browser, plays it when switched on and asks no permission', () => {
    const requestPermission = vi.fn()
    vi.stubGlobal('Notification', { permission: 'default', requestPermission })
    render(<WebSessions />)
    const button = screen.getByRole('button', { name: LABEL })
    expect(button.getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(button)
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(readAgentSound()).toBe(false)
    expect(mocks.play).not.toHaveBeenCalled()

    fireEvent.click(button)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(readAgentSound()).toBe(true)
    expect(mocks.play).toHaveBeenCalledTimes(1)
    expect(requestPermission).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('still works when the browser refuses storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('refused') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('refused') })
    expect(readAgentSound()).toBe(true)
    render(<WebSessions />)
    fireEvent.click(screen.getByRole('button', { name: LABEL }))
    expect(useAgentSound.getState().on).toBe(false)
  })
})

describe('an agent in a terminal', () => {
  const run = (...steps: [number, WebSession[]][]) => {
    const watch = createTerminalWatch()
    return steps.map(([at, list]) => watch(list, at))
  }

  it('has finished once it rests after working, and only once', () => {
    expect(run(
      [0, [session(true)]],
      [3000, [session(true)]],
      [6000, [session(false)]],
      [9000, [session(false)]],
      [12000, [session(false)]],
    )).toEqual([false, false, false, true, false])
  })

  it('has not finished when it was idle all along or works on after a short rest', () => {
    expect(run([0, [session(false)]], [9000, [session(false)]])).toEqual([false, false])
    expect(run(
      [0, [session(true)]],
      [3000, [session(false)]],
      [3000 + STEADY_MS - 1, [session(true)]],
      [9000, [session(true)]],
    )).toEqual([false, false, false, false])
  })

  it('does not count a blip, an agent that exits, a plain shell or a closed terminal', () => {
    expect(run([0, [session(true)]], [400, [session(false)]], [9000, [session(false)]])).not.toContain(true)
    for (const extra of [{ agent: null }, { open: false }]) {
      expect(run(
        [0, [session(true)]], [3000, [session(false, extra)]], [9000, [session(false, extra)]],
      )).not.toContain(true)
    }
    expect(run([0, [session(true)]], [3000, []], [9000, []])).not.toContain(true)
  })
})

describe('the installed sound', () => {
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

  it('sounds for a chat and a terminal without the Sessions screen, and is silent when off', async () => {
    vi.useFakeTimers()
    stop = installAgentSound()
    mocks.finished.forEach((finish) => finish())
    expect(mocks.play).toHaveBeenCalledTimes(1)

    sessions = [session(true)]
    await pass(SESSION_POLL_MS * 2)
    sessions = [session(false)]
    await pass(SESSION_POLL_MS * 3)
    expect(mocks.play).toHaveBeenCalledTimes(2)

    useAgentSound.setState({ on: false })
    mocks.invoke.mockClear()
    mocks.finished.forEach((finish) => finish())
    await pass(SESSION_POLL_MS * 3)
    expect(mocks.play).toHaveBeenCalledTimes(2)
    expect(mocks.invoke).not.toHaveBeenCalled()

    // What finished while it was off stays silent once it is on again.
    useAgentSound.setState({ on: true })
    await pass(SESSION_POLL_MS * 3)
    expect(mocks.play).toHaveBeenCalledTimes(2)
    stop()
    expect(mocks.finished.size).toBe(0)
  })

  it('asks the server for nothing while the connection is down', async () => {
    vi.useFakeTimers()
    stop = installAgentSound()
    webConnection.setState({ state: 'closed' })
    await pass(SESSION_POLL_MS * 3)
    expect(mocks.invoke).not.toHaveBeenCalled()
    webConnection.setState({ state: 'open' })
    await pass(SESSION_POLL_MS)
    expect(mocks.invoke).toHaveBeenCalled()
  })

  it('follows the choice made in another tab of the browser', () => {
    stop = installAgentSound()
    const elsewhere = (key: string | null) => window.dispatchEvent(new StorageEvent('storage', { key }))
    window.localStorage.setItem('omniterm.web.agentSound', 'off')
    elsewhere('something.else')
    expect(useAgentSound.getState().on).toBe(true)
    elsewhere('omniterm.web.agentSound')
    expect(useAgentSound.getState().on).toBe(false)
    window.localStorage.clear()
    elsewhere(null)
    expect(useAgentSound.getState().on).toBe(true)
    stop()
    window.localStorage.setItem('omniterm.web.agentSound', 'off')
    elsewhere('omniterm.web.agentSound')
    expect(useAgentSound.getState().on).toBe(true)
  })

  it('unlocks audio on a tap or a key, only while it is on', () => {
    stop = installAgentSound()
    fireEvent.pointerUp(document.body)
    fireEvent.keyDown(document.body)
    expect(mocks.unlock).toHaveBeenCalledTimes(2)
    useAgentSound.setState({ on: false })
    fireEvent.pointerUp(document.body)
    stop()
    useAgentSound.setState({ on: true })
    fireEvent.pointerUp(document.body)
    expect(mocks.unlock).toHaveBeenCalledTimes(2)
  })
})
