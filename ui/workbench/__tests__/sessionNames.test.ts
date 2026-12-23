/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PromptInputOptions } from '../../ide/workbench/inputDialogs'
import { followSessionNames, renameSession, sessionNameOf, useSessionNames } from '../sessions/sessionNames'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), prompt: vi.fn(), changed: (_event: { payload: unknown }) => {}, stop: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (_name: string, callback: typeof mocks.changed) => {
    mocks.changed = callback
    return mocks.stop
  },
}))
vi.mock('../../ide/workbench/inputDialogs', () => ({ promptInput: mocks.prompt }))

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  mocks.invoke.mockReset()
  mocks.prompt.mockReset()
  useSessionNames.setState({ names: {} })
})

describe('session names', () => {
  it('loads the names, follows changes and stops', async () => {
    mocks.invoke.mockResolvedValue({ a: 'Build', b: 3 })
    const stop = followSessionNames()
    await settle()
    expect(useSessionNames.getState().names).toEqual({ a: 'Build' })
    mocks.changed({ payload: { a: 'Server' } })
    expect(sessionNameOf('a')).toBe('Server')
    expect(sessionNameOf('b')).toBeNull()
    stop()
    await settle()
    expect(mocks.stop).toHaveBeenCalled()
  })

  it('does not let a slow first read undo a change', async () => {
    let answer: (names: unknown) => void = () => {}
    mocks.invoke.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    followSessionNames()
    await settle()
    mocks.changed({ payload: { a: 'New' } })
    answer({ a: 'Old' })
    await settle()
    expect(sessionNameOf('a')).toBe('New')
  })

  it('saves the typed name, an empty one too, and keeps the dialog open on failure', async () => {
    let options!: PromptInputOptions
    mocks.prompt.mockImplementation(async (given: PromptInputOptions) => {
      options = given
      return null
    })
    expect(await renameSession('a', 'Shell')).toBe(false)
    expect(options.initial).toBe('Shell')
    expect(options.validate?.('')).toBeNull()
    expect(await options.submit?.('Shell', new AbortController().signal)).toBeNull()
    expect(mocks.invoke).not.toHaveBeenCalled()
    mocks.invoke.mockResolvedValue(null)
    expect(await options.submit?.('', new AbortController().signal)).toBeNull()
    expect(mocks.invoke).toHaveBeenCalledWith('session_rename', { id: 'a', name: '' })
    mocks.invoke.mockRejectedValue('too long')
    expect(await options.submit?.('x', new AbortController().signal)).toBe('too long')
  })
})
