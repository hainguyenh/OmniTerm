import type { Terminal } from '@xterm/xterm'
import { beforeEach, expect, it, vi } from 'vitest'
import { confirmProcessStop } from '../../ide/platform/confirmProcessStop'
import { createTerminalStopGuard } from '../terminalStopGuard'

vi.mock('../../ide/platform/confirmProcessStop', () => ({ confirmProcessStop: vi.fn() }))
const confirm = vi.mocked(confirmProcessStop)

function setup() {
  let line = '$ stop'
  const active = { type: 'normal', baseY: 0, cursorY: 0, getLine: () => ({ translateToString: () => line }) }
  const sendData = vi.fn()
  const guard = createTerminalStopGuard({
    term: { buffer: { active } } as unknown as Pick<Terminal, 'buffer'>,
    isLocal: true, getAgent: () => null, name: 'terminal', isCurrent: () => true, sendData,
  })
  return { guard, sendData, setLine: (value: string) => { line = value } }
}

beforeEach(() => confirm.mockReset())

it('only submits a stop command after Yes and if the prompt is unchanged', async () => {
  const { guard, sendData, setLine } = setup()
  confirm.mockResolvedValueOnce(false)
  guard.handleInput('\r')
  await Promise.resolve()
  expect(sendData).not.toHaveBeenCalled()
  confirm.mockResolvedValueOnce(true)
  guard.handleInput('\r')
  setLine('$ exit')
  await Promise.resolve()
  expect(sendData).not.toHaveBeenCalled()
  confirm.mockResolvedValueOnce(true)
  guard.handleInput('\r')
  await Promise.resolve()
  expect(sendData).toHaveBeenCalledExactlyOnceWith('\r')
})

it('invalidates a pending interrupt on exit and asks on unknown or busy state', async () => {
  const { guard } = setup()
  expect(guard.interruptOptions.shouldConfirmInterrupt()).toBe(true)
  guard.noteActivity(false)
  expect(guard.interruptOptions.shouldConfirmInterrupt()).toBe(false)
  guard.noteActivity(true)
  expect(guard.interruptOptions.shouldConfirmInterrupt()).toBe(true)
  confirm.mockResolvedValueOnce(true)
  const pending = guard.interruptOptions.confirmInterrupt()
  guard.noteExit()
  expect(await pending).toBe(false)
})
