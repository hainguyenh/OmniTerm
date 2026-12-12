import { beforeEach, describe, expect, it, vi } from 'vitest'

import { toggleSessionsToolWindow } from '../toggleSessionsToolWindow'

const slotOfId = vi.fn()
const toggleToolWindow = vi.fn()
vi.mock('../../ide/workbench/toolwindows/store', () => ({
  slotOfId: (id: string) => slotOfId(id),
  toggleToolWindow: (id: string) => toggleToolWindow(id),
}))

describe('toggleSessionsToolWindow', () => {
  beforeEach(() => {
    slotOfId.mockReset()
    toggleToolWindow.mockReset()
  })

  it('toggles the Sessions panel once it is registered', () => {
    slotOfId.mockImplementation((id: string) => (id === 'omniterm.sessions' ? 'left' : undefined))
    expect(toggleSessionsToolWindow()).toBe(true)
    expect(toggleToolWindow).toHaveBeenCalledWith('omniterm.sessions')
  })

  it('does nothing before the workbench registers the panel', () => {
    slotOfId.mockReturnValue(undefined)
    expect(toggleSessionsToolWindow()).toBe(false)
    expect(toggleToolWindow).not.toHaveBeenCalled()
  })
})
