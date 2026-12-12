/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const UUID = '11111111-1111-4111-8111-111111111111'
const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('../../../utils/agentPresenceStore', () => ({
  usePanePresence: () => ({ agent: 'claude', claudeSessionId: '11111111-1111-4111-8111-111111111111' }),
  getPanePresence: () => ({ agent: 'claude' }),
}))
vi.mock('../../../utils/agentSessionStorage', () => ({ useStoredSessions: () => [] }))

import { STATUS_LINE_POLL_MS, useAgentStatusLine } from '../agentStatusLine'
import { resetQuotaStore, updateQuota } from '../quotaStore'

import { seed } from './quotaFixtures'

beforeEach(() => {
  vi.useFakeTimers()
  invoke.mockReset()
  invoke.mockResolvedValue({ text: 'Opus 5h 4%', contextPct: 12 })
  resetQuotaStore()
})
afterEach(() => {
  vi.useRealTimers()
  resetQuotaStore()
})

const turn = (enabled: boolean) => act(() => updateQuota((state) => ({ ...state, config: { ...state.config, enabled } })))

describe('the pane status line and the Agent Quota switch', () => {
  it('stops polling and shows nothing while off, and reads again when on', async () => {
    seed()
    const { result } = renderHook(() => useAgentStatusLine('s1'))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(invoke).toHaveBeenCalledWith('agent_quota_statusline_text', { profileDir: 'C:\\p\\work', sessionId: UUID })
    expect(result.current).toEqual({ text: 'Opus 5h 4%', contextPct: 12 })

    turn(false)
    expect(result.current).toBeNull()
    invoke.mockClear()
    await act(async () => { await vi.advanceTimersByTimeAsync(STATUS_LINE_POLL_MS * 5) })
    expect(invoke).not.toHaveBeenCalled()

    turn(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(result.current).toEqual({ text: 'Opus 5h 4%', contextPct: 12 })
  })

  it('drops a read that was already in flight when it was switched off', async () => {
    seed()
    let answer: (value: unknown) => void = () => {}
    invoke.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    const { result } = renderHook(() => useAgentStatusLine('s1'))
    turn(false)
    answer({ text: 'late', contextPct: 1 })
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(result.current).toBeNull()
  })
})
