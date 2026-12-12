/** @vitest-environment jsdom */
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SubAgentTranscriptChunk } from '../../utils/claudeSessionStats'
import { EMPTY_TAIL, MAX_VIEW_CHARS, TAIL_REFRESH_MS, applyChunk, useSubAgentTranscript } from '../useSubAgentTranscript'

const chunk = (overrides: Partial<SubAgentTranscriptChunk>): SubAgentTranscriptChunk => ({
  text: '',
  nextOffset: 0,
  speaker: null,
  more: false,
  reset: false,
  ...overrides,
})

describe('applyChunk', () => {
  it('appends text, moves the offset and remembers who spoke last', () => {
    const first = applyChunk(EMPTY_TAIL, chunk({ text: 'one\n', nextOffset: 4, speaker: 'user' }))
    const second = applyChunk(first, chunk({ text: 'two\n', nextOffset: 8, speaker: 'claude' }))

    expect(second).toEqual({ text: 'one\ntwo\n', offset: 8, speaker: 'claude', loading: false, failed: false })
  })

  it('replaces the text when the file was replaced', () => {
    const view = applyChunk(EMPTY_TAIL, chunk({ text: 'old', nextOffset: 3 }))

    expect(applyChunk(view, chunk({ text: 'new', nextOffset: 3, reset: true })).text).toBe('new')
  })

  it('keeps only the newest text of a very long run', () => {
    const view = applyChunk(EMPTY_TAIL, chunk({ text: 'x'.repeat(MAX_VIEW_CHARS) }))
    const next = applyChunk(view, chunk({ text: 'tail' }))

    expect(next.text).toHaveLength(MAX_VIEW_CHARS)
    expect(next.text.endsWith('tail')).toBe(true)
  })
})

describe('useSubAgentTranscript', () => {
  const read = vi.fn()

  beforeEach(() => {
    vi.useFakeTimers()
    read.mockReset()
    Object.defineProperty(window, 'omnitermAPI', {
      value: { agentSessions: { claudeSubAgentTranscript: read } },
      configurable: true,
      writable: true,
    })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('tails the file: each poll asks from the previous offset and appends', async () => {
    read
      .mockResolvedValueOnce(chunk({ text: 'first\n', nextOffset: 6, speaker: 'claude' }))
      .mockResolvedValueOnce(chunk({ text: 'second\n', nextOffset: 13, speaker: 'claude' }))
      .mockResolvedValue(chunk({ nextOffset: 13, speaker: 'claude' }))

    const { result, unmount } = renderHook(() => useSubAgentTranscript('C:/p', 's', 'a1'))
    await act(async () => {})
    expect(result.current.text).toBe('first\n')
    expect(read).toHaveBeenLastCalledWith('C:/p', 's', 'a1', 0, null)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TAIL_REFRESH_MS)
    })

    expect(result.current.text).toBe('first\nsecond\n')
    expect(read).toHaveBeenNthCalledWith(2, 'C:/p', 's', 'a1', 6, 'claude')

    unmount()
    const calls = read.mock.calls.length
    await vi.advanceTimersByTimeAsync(TAIL_REFRESH_MS * 3)
    expect(read).toHaveBeenCalledTimes(calls)
  })

  it('fetches again at once when the backend says there is more', async () => {
    read
      .mockResolvedValueOnce(chunk({ text: 'a', nextOffset: 1, more: true }))
      .mockResolvedValueOnce(chunk({ text: 'b', nextOffset: 2 }))
      .mockResolvedValue(chunk({ nextOffset: 2 }))

    const { result } = renderHook(() => useSubAgentTranscript('C:/p', 's', 'a1'))
    await act(async () => {})

    expect(result.current.text).toBe('ab')
  })

  it('reports a failure but keeps trying, and recovers', async () => {
    read.mockResolvedValueOnce(null).mockResolvedValue(chunk({ text: 'back', nextOffset: 4 }))

    const { result } = renderHook(() => useSubAgentTranscript('C:/p', 's', 'a1'))
    await act(async () => {})
    expect(result.current).toMatchObject({ failed: true, loading: false })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TAIL_REFRESH_MS)
    })
    expect(result.current).toMatchObject({ text: 'back', failed: false })
  })

  it('fails cleanly when the backend has no such command', async () => {
    Object.defineProperty(window, 'omnitermAPI', { value: { agentSessions: {} }, configurable: true, writable: true })

    const { result } = renderHook(() => useSubAgentTranscript('C:/p', 's', 'a1'))

    expect(result.current).toMatchObject({ failed: true, loading: false })
  })
})
