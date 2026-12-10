/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../QuotaPanel', () => ({ QuotaDockButtons: () => null, QuotaToolWindow: () => null }))
vi.mock('../QuotaPopover', () => ({ QuotaPopover: () => null }))
vi.mock('../../QuotaStripVertical', () => ({ QuotaStripVertical: () => null }))
vi.mock('../quotaIcons', () => ({ QUOTA_ICON: 'quota', registerQuotaIcons: () => () => {} }))

import { getQuotaState, registerQuotaCommands, resetQuotaStore, updateQuota } from '../../../features/agent-quota/quotaStore'
import { getAction } from '../../../ide/platform/actions'
import { registerQuotaWorkbench, TOGGLE_AGENT_QUOTA } from '../registerQuotaWorkbench'

let dispose: (() => void) | null = null

beforeEach(() => {
  resetQuotaStore()
  dispose = registerQuotaWorkbench()
})
afterEach(() => {
  dispose?.()
  resetQuotaStore()
})

describe('the Toggle Agent Quota action', () => {
  it('is registered while the workbench feature is, and removed with it', () => {
    expect(getAction(TOGGLE_AGENT_QUOTA)).toMatchObject({ title: 'Toggle Agent Quota' })
    dispose?.()
    dispose = null
    expect(getAction(TOGGLE_AGENT_QUOTA)).toBeUndefined()
  })

  it('switches quota off and on, reports its state as a toggle, and needs the built-in feature', async () => {
    const saveConfig = vi.fn()
    registerQuotaCommands({ saveConfig })
    const action = getAction(TOGGLE_AGENT_QUOTA)
    const ctx = { ctx: {} }
    expect(action?.enabled?.(ctx)).toBe(false)
    updateQuota((state) => ({ ...state, available: true }))
    expect(action?.enabled?.(ctx)).toBe(true)
    expect(action?.toggled?.()).toBe(true)

    await action?.run(ctx)
    expect(getQuotaState().config.enabled).toBe(false)
    expect(action?.toggled?.()).toBe(false)
    expect(saveConfig).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }))

    await action?.run(ctx)
    expect(getQuotaState().config.enabled).toBe(true)
    expect(saveConfig).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true }))
  })
})
