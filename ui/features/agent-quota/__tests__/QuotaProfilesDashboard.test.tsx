/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { QuotaSnapshot } from '../usage/types'

import { QuotaProfilesDashboard } from '../QuotaProfilesDashboard'
import { DEFAULT_QUOTA_CONFIG } from '../quotaConfig'
import { getProfileDashboard, resetProfileDashboard, setDashboardOpen, setDiscoveredProfiles } from '../profileDashboard'
import { getQuotaState, resetQuotaStore } from '../quotaStore'

import { NOW, profile, reading, seed, terminal } from './quotaFixtures'

beforeEach(() => {
  resetQuotaStore()
  resetProfileDashboard()
})
// Unmount before resetting: the reset notifies the store and clock listeners, and a still-mounted
// view would re-render outside act().
afterEach(() => {
  cleanup()
  resetQuotaStore()
  resetProfileDashboard()
})

/** Renders the dashboard and lets its mount-time profile discovery settle inside act(). */
async function renderDashboard() {
  let view: ReturnType<typeof render> | undefined
  await act(async () => {
    view = render(<QuotaProfilesDashboard />)
  })
  if (!view) throw new Error('the dashboard did not render')
  return view
}

describe('QuotaProfilesDashboard', () => {
  it('renders the active engine profiles and allows fetching quota', async () => {
    const active = terminal({
      profileKey: 'claude:launcher:claude-work',
      profileName: 'claude-work',
      profileDir: null,
      launcher: 'claude-work',
    })
    seed({
      terminals: [active],
      profiles: [profile(reading(20, 30), { key: active.profileKey, profileName: active.profileName, profileDir: null, launcher: active.launcher })],
    })

    await renderDashboard()

    expect(screen.getByRole('listitem', { name: 'claude-work profile' })).toBeInTheDocument()
    expect(screen.getByText('1 active profile · live engine status')).toBeInTheDocument()
    expect(screen.queryByText(/Use now/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fetch quota for claude-work' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fetch all' })).toBeInTheDocument()
  })

  it('shows what is left, with the limit marker mirrored, when the user chose that', async () => {
    seed({
      config: { ...DEFAULT_QUOTA_CONFIG, display: { ...DEFAULT_QUOTA_CONFIG.display, show: 'remaining', palette: 'muted' } },
      profiles: [profile(reading(85, 30))],
    })
    await renderDashboard()
    const cell = screen.getByLabelText('5H 15% left')
    expect(cell.querySelector('.aq-pd-fill')).toHaveStyle({ width: '15%' })
    expect(cell.querySelector<HTMLElement>('.aq-pd-fill')?.style.background).toBe('var(--aq-muted-high)')
    expect(cell.querySelector('.aq-pd-limit')).toHaveStyle({ left: '10%' })
  })

  it('collapses multiple active terminals for the same profile into one row', async () => {
    const active = terminal({ profileKey: 'claude:launcher:claude-work', profileName: 'claude-work', profileDir: null, launcher: 'claude-work' })
    const second = { ...active, sessionId: 's2', instanceKey: 's2:10:100' }
    seed({
      terminals: [active, second],
      profiles: [profile(reading(20), { key: active.profileKey, profileName: active.profileName, profileDir: null, launcher: active.launcher })],
    })

    await renderDashboard()

    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByRole('listitem', { name: 'claude-work profile' })).toHaveTextContent('2 active terminals')
  })

  it('shows a stale reading with the current engine error', async () => {
    const current = profile(reading(40), {
      snapshot: { windows: [], fetchedAt: 2, error: 'timeout', message: 'Quota service timed out.' },
    })
    seed({ profiles: [current] })

    await renderDashboard()

    const row = screen.getByRole('listitem', { name: 'work profile' })
    expect(row).toHaveTextContent('Quota service timed out. · showing last good reading')
    expect(within(row).getByLabelText('5H 40% used')).toBeInTheDocument()
  })

  it('explains an empty active state and closes on Escape, the close button or the backdrop', async () => {
    seed({ terminals: [], profiles: [] })
    await renderDashboard()
    expect(screen.getByText('No Claude Code profile is active in an open terminal.')).toBeInTheDocument()
    for (const close of [
      () => fireEvent.keyDown(window, { key: 'Escape' }),
      () => fireEvent.click(screen.getByRole('button', { name: 'Close profiles' })),
      () => fireEvent.mouseDown(screen.getByRole('dialog').parentElement as HTMLElement),
    ]) {
      act(() => setDashboardOpen(true))
      close()
      expect(getProfileDashboard().open).toBe(false)
    }
    act(() => setDashboardOpen(true))
    fireEvent.mouseDown(screen.getByRole('dialog'))
    expect(getProfileDashboard().open).toBe(true)
  })

  it('moves by its header', async () => {
    seed()
    await renderDashboard()
    const dialog = screen.getByRole('dialog')
    const handle = screen.getByTestId('aq-pd-handle')

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100, clientY: 100 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 160, clientY: 140 })
    fireEvent.pointerUp(handle, { pointerId: 1 })
    expect(dialog.style.transform).toBe('translate(60px, 40px)')
  })

  it('reflects store changes while open', async () => {
    seed()
    await renderDashboard()
    expect(screen.getByRole('listitem', { name: 'work profile' })).toBeInTheDocument()

    act(() => seed({ terminals: [], profiles: [] }))
    expect(screen.getByText('No Claude Code profile is active in an open terminal.')).toBeInTheDocument()
    expect(getQuotaState().profiles).toEqual({})
  })

  it('covers window edge cases and formatAgo variants', async () => {
    const active = terminal({
      profileKey: 'claude:launcher:claude-work',
      profileName: 'claude-work',
      profileDir: null,
      launcher: 'claude-work',
    })
    const snap1 = {
      windows: [
        { kind: 'session' as const, label: 'Session', usedPct: 80, resetsAt: NOW - 1000 },
      ],
      fetchedAt: NOW - 30_000,
    }
    seed({
      terminals: [active],
      profiles: [profile(snap1, { key: active.profileKey, profileName: active.profileName, profileDir: null, launcher: active.launcher })],
    })

    const { rerender } = await renderDashboard()
    expect(screen.getByText('5H')).toBeInTheDocument()
    expect(screen.getByText('7D —')).toBeInTheDocument()
    expect(screen.getByText(/just now/)).toBeInTheDocument()

    act(() => seed({
      terminals: [active],
      profiles: [profile({ ...snap1, fetchedAt: NOW - 12 * 60_000 }, { key: active.profileKey, profileName: active.profileName, profileDir: null, launcher: active.launcher })],
    }))
    rerender(<QuotaProfilesDashboard />)
    expect(screen.getByText(/12m ago/)).toBeInTheDocument()

    act(() => seed({
      terminals: [active],
      profiles: [profile({ ...snap1, fetchedAt: NOW - 3 * 3600_000 }, { key: active.profileKey, profileName: active.profileName, profileDir: null, launcher: active.launcher })],
    }))
    rerender(<QuotaProfilesDashboard />)
    expect(screen.getByText(/3h ago/)).toBeInTheDocument()

    act(() => seed({
      terminals: [active],
      profiles: [profile({ ...snap1, fetchedAt: NOW - 50 * 3600_000 }, { key: active.profileKey, profileName: active.profileName, profileDir: null, launcher: active.launcher })],
    }))
    rerender(<QuotaProfilesDashboard />)
    expect(screen.getByText(/2d ago/)).toBeInTheDocument()
  })

  it('renders limited status, error without reading, fetching status, and waiting for first reading', async () => {
    const limitedProfile = profile(
      {
        windows: [{ kind: 'session' as const, label: 'Session', usedPct: 95, resetsAt: NOW + 3600_000 }],
        fetchedAt: NOW - 10_000,
      },
      { key: 'claude:p1', profileName: 'limited-prof', profileDir: 'p1', launcher: null },
    )
    const errorProfile = profile(undefined, {
      key: 'claude:p2',
      profileName: 'error-prof',
      profileDir: 'p2',
      launcher: null,
      snapshot: { windows: [], fetchedAt: NOW, error: 'failed', message: 'Failed to probe' },
    })
    const fetchingProfile = profile(undefined, {
      key: 'claude:p3',
      profileName: 'fetching-prof',
      profileDir: 'p3',
      launcher: null,
      fetching: true,
    })
    const freshProfile = profile(undefined, {
      key: 'claude:p4',
      profileName: 'fresh-prof',
      profileDir: 'p4',
      launcher: null,
    })

    seed({
      terminals: [
        terminal({ sessionId: 's1', profileKey: 'claude:p1', profileName: 'limited-prof', profileDir: 'p1', launcher: null }),
        terminal({ sessionId: 's2', profileKey: 'claude:p2', profileName: 'error-prof', profileDir: 'p2', launcher: null }),
        terminal({ sessionId: 's3', profileKey: 'claude:p3', profileName: 'fetching-prof', profileDir: 'p3', launcher: null }),
        terminal({ sessionId: 's4', profileKey: 'claude:p4', profileName: 'fresh-prof', profileDir: 'p4', launcher: null }),
      ],
      profiles: [limitedProfile, errorProfile, fetchingProfile, freshProfile],
    })

    await renderDashboard()
    expect(screen.getByText(/Limited ·/)).toBeInTheDocument()
    expect(screen.getByText('Error')).toBeInTheDocument()
    expect(screen.getByText(/Failed to probe/)).toBeInTheDocument()
    expect(screen.getByText(/Updating quota…/)).toBeInTheDocument()
    expect(screen.getByText(/waiting for first quota reading/)).toBeInTheDocument()
  })

  it('ignores non-Escape keys when open', async () => {
    seed()
    await renderDashboard()
    act(() => setDashboardOpen(true))
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(getProfileDashboard().open).toBe(true)
  })

  it('renders a Fetch button for inactive profiles and fetches on demand', async () => {
    const readingNow: QuotaSnapshot = {
      windows: [
        { kind: 'session', label: 'Current session', usedPct: 15, resetsAt: Date.now() + 3_600_000 },
        { kind: 'weekly', label: 'Current week', usedPct: 25, resetsAt: Date.now() + 3 * 86_400_000 },
      ],
      fetchedAt: Date.now(),
      source: 'cli',
    }
    const fetchUsage = vi.fn().mockResolvedValue(readingNow)
    const listProfiles = vi.fn().mockResolvedValue([
      { agent: 'claude', profileName: 'claude-alt', profileDir: null, launcher: 'claude-alt' },
    ])
    const mockApi = {
      info: vi.fn(),
      detect: vi.fn(),
      suspend: vi.fn(),
      resume: vi.fn(),
      resumeAll: vi.fn(),
      terminate: vi.fn(),
      fetchUsage,
      listProfiles,
      wake: vi.fn(),
    }
    act(() => {
      resetQuotaStore()
      setDiscoveredProfiles([{ agent: 'claude', profileName: 'claude-alt', profileDir: null, launcher: 'claude-alt' }])
    })

    await act(async () => {
      render(<QuotaProfilesDashboard api={mockApi} />)
    })

    const row = screen.getByRole('listitem', { name: 'claude-alt profile' })
    expect(row).toBeInTheDocument()
    expect(within(row).getByText(/inactive/)).toBeInTheDocument()

    const fetchBtn = screen.getByRole('button', { name: 'Fetch quota for claude-alt' })
    expect(fetchBtn).toBeInTheDocument()

    await act(async () => {
      fireEvent.click(fetchBtn)
    })

    expect(fetchUsage).toHaveBeenCalledWith({ agent: 'claude', profileDir: null, launcher: 'claude-alt' })
    expect(screen.getByLabelText('5H 15% used')).toBeInTheDocument()
    expect(screen.getByLabelText('7D 25% used')).toBeInTheDocument()
  })

  it('renders Fetch all button when profiles exist and fetches all profiles', async () => {
    const readingNow: QuotaSnapshot = {
      windows: [
        { kind: 'session', label: 'Current session', usedPct: 15, resetsAt: Date.now() + 3_600_000 },
        { kind: 'weekly', label: 'Current week', usedPct: 25, resetsAt: Date.now() + 3 * 86_400_000 },
      ],
      fetchedAt: Date.now(),
      source: 'cli',
    }
    const fetchUsage = vi.fn().mockResolvedValue(readingNow)
    const listProfiles = vi.fn().mockResolvedValue([
      { agent: 'claude', profileName: 'claude-has-info', profileDir: null, launcher: 'claude-has-info' },
      { agent: 'claude', profileName: 'claude-needs-info', profileDir: null, launcher: 'claude-needs-info' },
    ])
    const mockApi = {
      info: vi.fn(),
      detect: vi.fn(),
      suspend: vi.fn(),
      resume: vi.fn(),
      resumeAll: vi.fn(),
      terminate: vi.fn(),
      fetchUsage,
      listProfiles,
      wake: vi.fn(),
    }
    act(() => {
      resetQuotaStore()
      setDiscoveredProfiles([
        { agent: 'claude', profileName: 'claude-has-info', profileDir: null, launcher: 'claude-has-info' },
        { agent: 'claude', profileName: 'claude-needs-info', profileDir: null, launcher: 'claude-needs-info' },
      ])
    })

    await act(async () => {
      render(<QuotaProfilesDashboard api={mockApi} />)
      await Promise.resolve()
    })

    // claude-has-info fetches its reading first
    const fetchFirstBtn = screen.getByRole('button', { name: 'Fetch quota for claude-has-info' })
    await act(async () => {
      fireEvent.click(fetchFirstBtn)
      await Promise.resolve()
    })
    expect(fetchUsage).toHaveBeenCalledTimes(1)
    expect(fetchUsage).toHaveBeenCalledWith({ agent: 'claude', profileDir: null, launcher: 'claude-has-info' })

    // Now click 'Fetch all' — refreshes all profiles
    const fetchAllBtn = screen.getByRole('button', { name: 'Fetch all' })
    expect(fetchAllBtn).toBeInTheDocument()
    expect(fetchAllBtn).toBeEnabled()

    await act(async () => {
      fireEvent.click(fetchAllBtn)
      await Promise.resolve()
    })

    expect(fetchUsage).toHaveBeenCalledTimes(3)
    expect(fetchUsage).toHaveBeenLastCalledWith({ agent: 'claude', profileDir: null, launcher: 'claude-needs-info' })
    expect(fetchAllBtn).toBeEnabled()
  })
})
