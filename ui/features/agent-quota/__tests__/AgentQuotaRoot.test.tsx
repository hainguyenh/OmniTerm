/**
 * @vitest-environment jsdom
 */
import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentQuotaAPI } from '../agentQuotaAPI'

import { diag } from '../../../diag'
import { mockOmnitermAPI } from '../../../testUtils'
import { AgentQuotaRoot, QUICK_SETTINGS_EVENT, SETTINGS_TAB_EVENT } from '../AgentQuotaRoot'
import { getQuotaState, quotaCommands, resetQuotaStore } from '../quotaStore'

function fakeApi(present: boolean | (() => Promise<boolean>)): AgentQuotaAPI {
  return {
    info: vi.fn(typeof present === 'function' ? present : async () => present),
    detect: vi.fn(async () => []),
    suspend: vi.fn(async () => ({ frozen: [], newlyFrozen: 0, errors: [] })),
    resume: vi.fn(async () => 0),
    resumeAll: vi.fn(async () => 0),
    terminate: vi.fn(async () => 0),
    fetchUsage: vi.fn(async () => ({ windows: [], fetchedAt: 0 })),
    wake: vi.fn(async () => ({ ok: true })),
  }
}

const settings = { themeId: 't', fontSize: 12, smartColors: false, checkUpdatesOnStartup: false, darkMode: true } as AppSettings

beforeEach(() => {
  resetQuotaStore()
  mockOmnitermAPI()
})
afterEach(() => {
  resetQuotaStore()
  vi.useRealTimers()
})

describe('AgentQuotaRoot', () => {
  it('stays inert while the plugin is absent, retrying with back-off', async () => {
    vi.useFakeTimers()
    const api = fakeApi(false)
    const { container, unmount } = render(<AgentQuotaRoot api={api} appSettings={settings} setAppSettings={vi.fn()} sessionIds={[]} busy={{}} openSettings={vi.fn()} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(8000) })
    expect(api.info).toHaveBeenCalledTimes(5)
    expect(container).toBeEmptyDOMElement()
    expect(getQuotaState().available).toBe(false)
    window.dispatchEvent(new CustomEvent(QUICK_SETTINGS_EVENT))
    expect(getQuotaState().quickOpen).toBe(false)
    unmount()
  })

  it('runs the engine, saves settings, opens quick settings and the settings tab, and thaws on unmount', async () => {
    const api = fakeApi(true)
    const setAppSettings = vi.fn()
    const openSettings = vi.fn()
    const onTab = vi.fn()
    const save = vi.spyOn(window.omnitermAPI.settings, 'save')
    window.addEventListener(SETTINGS_TAB_EVENT, onTab)
    const { unmount, rerender } = render(
      <AgentQuotaRoot api={api} appSettings={{ ...settings, agentQuota: { pinned: false } }} setAppSettings={setAppSettings} sessionIds={['s1']} busy={{}} openSettings={openSettings} />,
    )
    await waitFor(() => expect(getQuotaState().available).toBe(true))
    expect(getQuotaState().config.pinned).toBe(false)
    await waitFor(() => expect(api.detect).toHaveBeenCalled())

    const next = { ...getQuotaState().config, pinned: true }
    quotaCommands().saveConfig(next)
    expect(setAppSettings).toHaveBeenCalledWith(expect.objectContaining({ agentQuota: next }))
    expect(save).toHaveBeenCalledWith({ agentQuota: next })

    act(() => window.dispatchEvent(new CustomEvent(QUICK_SETTINGS_EVENT)))
    expect(screen.getByRole('dialog', { name: 'Agent Quota quick settings' })).toBeInTheDocument()
    act(() => quotaCommands().openSettings())
    expect(openSettings).toHaveBeenCalled()
    expect(getQuotaState().quickOpen).toBe(false)
    expect((onTab.mock.calls[0][0] as CustomEvent).detail).toEqual({ tab: 'quota' })

    quotaCommands().refresh()
    quotaCommands().wake('all')
    quotaCommands().resume('s1')
    quotaCommands().resumeAll()
    rerender(<AgentQuotaRoot api={api} appSettings={settings} setAppSettings={setAppSettings} sessionIds={['s1', 's2']} busy={{ s1: true }} openSettings={openSettings} />)
    unmount()
    expect(api.resumeAll).toHaveBeenCalled()
    window.removeEventListener(SETTINGS_TAB_EVENT, onTab)
  })

  it('stops the engine and thaws frozen agents when the plugin is disabled, and recovers if it is re-enabled', async () => {
    vi.useFakeTimers()
    let present = true
    const listeners = new Set<() => void>()
    const api: AgentQuotaAPI = {
      ...fakeApi(() => Promise.resolve(present)),
      onPluginsChanged: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }
    const announce = () => listeners.forEach((listener) => listener())
    const { unmount } = render(<AgentQuotaRoot api={api} appSettings={settings} setAppSettings={vi.fn()} sessionIds={[]} busy={{}} openSettings={vi.fn()} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(getQuotaState().available).toBe(true)
    const checks = vi.mocked(api.info).mock.calls.length

    // Nothing changed: the feature switch is not read again, however long the app runs.
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(vi.mocked(api.info).mock.calls.length).toBe(checks)

    // The Plugin Manager disabled it — no restart, no new mount, just the announcement.
    present = false
    await act(async () => {
      announce()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(getQuotaState().available).toBe(false)
    expect(api.resumeAll).toHaveBeenCalled()

    // Re-enabling brings it back without a restart either.
    present = true
    await act(async () => {
      announce()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(getQuotaState().available).toBe(true)
    unmount()
    expect(listeners.size).toBe(0)
  })

  it('logs a failed resume-all on shutdown', async () => {
    const api = fakeApi(true)
    const failure = new Error('ipc gone')
    vi.mocked(api.resumeAll).mockRejectedValueOnce(failure)
    const report = vi.spyOn(diag, 'error').mockImplementation(() => {})
    const { unmount } = render(<AgentQuotaRoot api={api} appSettings={settings} setAppSettings={vi.fn()} sessionIds={[]} busy={{}} openSettings={vi.fn()} />)
    await waitFor(() => expect(getQuotaState().available).toBe(true))
    unmount()
    await waitFor(() => expect(report).toHaveBeenCalledWith('[agentQuota] resume-all on shutdown failed', failure))
    expect(api.resumeAll).toHaveBeenCalled()
    report.mockRestore()
  })

  it('on the master switch: thaws and goes quiet when switched off, keeps quick settings reachable, resumes when on', async () => {
    const api = fakeApi(true)
    const props = { api, setAppSettings: vi.fn(), sessionIds: ['s1'], busy: {}, openSettings: vi.fn() }
    const { rerender, unmount } = render(<AgentQuotaRoot {...props} appSettings={settings} />)
    await waitFor(() => expect(api.detect).toHaveBeenCalled())
    expect(api.resumeAll).not.toHaveBeenCalled()

    rerender(<AgentQuotaRoot {...props} appSettings={{ ...settings, agentQuota: { enabled: false } }} />)
    await waitFor(() => expect(api.resumeAll).toHaveBeenCalledTimes(1))
    expect(getQuotaState().config.enabled).toBe(false)
    const detects = vi.mocked(api.detect).mock.calls.length
    // The plugin is still there, so the shortcut opens quick settings to turn quota back on.
    expect(getQuotaState().available).toBe(true)
    act(() => window.dispatchEvent(new CustomEvent(QUICK_SETTINGS_EVENT)))
    expect(screen.getByRole('switch', { name: 'Agent Quota' })).toHaveAttribute('aria-checked', 'false')
    expect(vi.mocked(api.detect).mock.calls.length).toBe(detects)

    rerender(<AgentQuotaRoot {...props} appSettings={{ ...settings, agentQuota: { enabled: true } }} />)
    await waitFor(() => expect(vi.mocked(api.detect).mock.calls.length).toBeGreaterThan(detects))
    expect(api.resumeAll).toHaveBeenCalledTimes(1)
    unmount()
  })
})
