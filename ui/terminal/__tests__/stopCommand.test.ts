// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { confirmProcessStop } from '../../ide/platform/confirmProcessStop'
import { isStopCommand } from '../stopCommand'

it('recognizes explicit stop commands at a prompt, never arbitrary scripts or output', () => {
  for (const line of ['$ kill 12', 'PS C:\\work> Stop-Process -Id 12', '❯ /exit', 'dev$ npm run stop']) expect(isStopCommand(line)).toBe(true)
  for (const line of ['$ echo stop', 'stop', 'Started: kill 12', '$ stop && start', '$ stop\nexit']) expect(isStopCommand(line)).toBe(false)
})

it('defaults to No, refuses a competing request, and requires explicit Yes', async () => {
  const proto = HTMLDialogElement.prototype
  const show = proto.showModal
  const close = proto.close
  proto.showModal = function () { this.open = true }
  proto.close = function () { this.open = false }
  try {
    const first = confirmProcessStop('agent', '<script>')
    expect(document.activeElement?.textContent).toBe('No')
    expect(document.querySelector('dialog script')).toBeNull()
    expect(await confirmProcessStop('subagent', 'child')).toBe(false)
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(await first).toBe(false)
    const next = confirmProcessStop('terminal', 'dev')
    document.querySelector<HTMLButtonElement>('dialog button:last-child')?.click()
    expect(await next).toBe(true)
    expect(document.querySelector('dialog')).toBeNull()
  } finally {
    proto.showModal = show
    proto.close = close
    vi.restoreAllMocks()
  }
})
