/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AlwaysAwakeModal from './AlwaysAwakeModal'
import { DEFAULT_HOURS, defaultCustomExpiry, endOfToday, expiryFor as scheduleExpiry, fromLocalInput, scheduleFromStatus, toLocalInput } from './awakeSchedule'
import { mockOmnitermAPI } from '../../testUtils'

const status: AlwaysAwakeStatus = {
  enabled: false,
  alwaysAwake: false,
  allowScreenSleep: true,
  mode: 'activeOnly',
  expiresAtMs: 0,
  activeSessionCount: 0,
  keepingAwake: false,
  supported: true,
  error: null,
}

const on: AlwaysAwakeStatus = { ...status, enabled: true }
const onSchedule: AlwaysAwakeStatus = { ...on, mode: 'always' }
const switchNamed = (name: string) => screen.getByRole('switch', { name })
const PLUGIN = 'Always Awake plugin'
const SCREEN = 'Allow screen sleep (but not the device)'

describe('AlwaysAwakeModal', () => {
  beforeEach(() => mockOmnitermAPI())

  it('is an app dialog like Settings: no blurred or dimmed backdrop, and a click outside keeps it open', () => {
    const onClose = vi.fn()
    render(<AlwaysAwakeModal status={status} onClose={onClose} onSaved={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Always Awake' })
    expect(dialog.querySelector('[data-dialog-titlebar]')).not.toBeNull()
    expect(document.querySelector('[class*="backdrop-blur"]')).toBeNull()
    fireEvent.pointerDown(dialog.parentElement!)
    fireEvent.click(dialog.parentElement!)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('selects mode with radio buttons, saves a duration, and closes', async () => {
    const onSaved = vi.fn()
    const onClose = vi.fn()
    const saved = { ...status, enabled: true, mode: 'always' as const, expiresAtMs: Date.now() + 1_000 }
    mockOmnitermAPI({ alwaysAwake: { setState: vi.fn(async () => saved) } })
    render(<AlwaysAwakeModal status={on} onClose={onClose} onSaved={onSaved} />)

    expect(screen.getByRole('radio', { name: /While terminal or chat work is active/ })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: /Always during schedule/ }))
    expect(screen.getByRole('radio', { name: /Always during schedule/ })).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Today' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved))
    expect(onClose).toHaveBeenCalled()
  })

  it('computes an expiry for each schedule', async () => {
    const setState = vi.fn(async (_payload: AlwaysAwakeConfig) => status)
    mockOmnitermAPI({ alwaysAwake: { setState } })
    render(<AlwaysAwakeModal status={onSchedule} onClose={vi.fn()} onSaved={vi.fn()} />)

    const expiryFor = async (label: string) => {
      fireEvent.click(screen.getByRole('button', { name: label }))
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(setState).toHaveBeenCalled())
      return setState.mock.calls.at(-1)![0].expiresAtMs
    }

    expect(await expiryFor('Today')).toBe(endOfToday())

    // Custom starts at 08:00 tomorrow.
    const custom = await expiryFor('Custom')
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    expect(new Date(custom).getDate()).toBe(tomorrow.getDate())
    expect([new Date(custom).getHours(), new Date(custom).getMinutes()]).toEqual([8, 0])

    // …and the user can set their own.
    const later = new Date()
    later.setDate(later.getDate() + 3)
    later.setHours(18, 30, 0, 0)
    fireEvent.change(screen.getByLabelText('Keep awake until'), { target: { value: toLocalInput(later.getTime()) } })
    expect(await expiryFor('Custom')).toBe(later.getTime())
  })

  it('keeps awake for a number of hours from the moment of saving', async () => {
    const setState = vi.fn(async (_payload: AlwaysAwakeConfig) => status)
    mockOmnitermAPI({ alwaysAwake: { setState } })
    render(<AlwaysAwakeModal status={onSchedule} onClose={vi.fn()} onSaved={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Hours' }))
    expect(screen.getByLabelText('Keep awake for hours')).toHaveValue(DEFAULT_HOURS)
    fireEvent.change(screen.getByLabelText('Keep awake for hours'), { target: { value: '2.5' } })
    const before = Date.now()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(setState).toHaveBeenCalled())
    const saved = setState.mock.calls[0][0].expiresAtMs
    expect(saved).toBeGreaterThanOrEqual(before + 2.5 * 3_600_000 - 1_000)
    expect(saved).toBeLessThanOrEqual(Date.now() + 2.5 * 3_600_000)
  })

  it('refuses no hours, negative hours or more than a week', () => {
    render(<AlwaysAwakeModal status={onSchedule} onClose={vi.fn()} onSaved={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Hours' }))
    for (const value of ['', '0', '-1', '169']) {
      fireEvent.change(screen.getByLabelText('Keep awake for hours'), { target: { value } })
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
      expect(screen.getByText(/at most 168 hours/)).toBeTruthy()
    }
    const now = Date.now()
    expect(scheduleExpiry({ duration: 'hours', hours: 10, customAt: 0 }, now)).toBe(now + 36_000_000)
    expect(scheduleExpiry({ duration: 'hours', hours: Number.NaN, customAt: 0 }, now)).toBeNull()
  })

  it('refuses a custom time that is not in the future', () => {
    const setState = vi.fn(async () => status)
    mockOmnitermAPI({ alwaysAwake: { setState } })
    render(<AlwaysAwakeModal status={onSchedule} onClose={vi.fn()} onSaved={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('Keep awake until'), { target: { value: toLocalInput(Date.now() - 3_600_000) } })
    expect(screen.getByText('Pick a time in the future.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Keep awake until'), { target: { value: '' } })
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    // Only the schedule mode needs a time.
    fireEvent.click(screen.getByRole('radio', { name: /While terminal or chat/ }))
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    fireEvent.click(screen.getByRole('radio', { name: /Always during schedule/ }))
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    fireEvent.click(switchNamed('Always awake'))
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    fireEvent.click(switchNamed('Always awake'))
    fireEvent.click(switchNamed(PLUGIN))
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    expect(setState).not.toHaveBeenCalled()
  })

  it('shows a failure from the backend instead of closing', async () => {
    const onClose = vi.fn()
    mockOmnitermAPI({
      alwaysAwake: {
        setState: vi.fn(async () => { throw new Error('Windows rejected the sleep-prevention request.') }),
      },
    })
    render(<AlwaysAwakeModal status={status} onClose={onClose} onSaved={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByText(/rejected the sleep-prevention/)).toBeInTheDocument())
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes from Escape and the X, and reports a backend error carried in the status', () => {
    const onClose = vi.fn()
    const { unmount } = render(
      <AlwaysAwakeModal status={{ ...status, error: 'Windows did not return the active sleep timeout.' }} onClose={onClose} onSaved={vi.fn()} />,
    )
    expect(screen.getByText(/did not return the active sleep timeout/)).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(2)
    unmount()
  })

  it('reports the live keep-awake state and the sessions holding it open', () => {
    const { rerender } = render(
      <AlwaysAwakeModal status={{ ...status, enabled: true, keepingAwake: true, activeSessionCount: 2 }} onClose={vi.fn()} onSaved={vi.fn()} />,
    )
    expect(screen.getByText(/^On, active/)).toBeInTheDocument()
    expect(screen.getByText(/2 active sessions/)).toBeInTheDocument()

    rerender(<AlwaysAwakeModal status={{ ...status, enabled: true, activeSessionCount: 1 }} onClose={vi.fn()} onSaved={vi.fn()} />)
    expect(screen.getByText('On, waiting')).toBeInTheDocument()
  })

  it('opens on the schedule that is actually running, not always on its default', () => {
    // Reopening used to reset the group to its default, so the panel claimed a schedule the
    // machine was not keeping.
    const { unmount } = render(
      <AlwaysAwakeModal status={{ ...status, enabled: true, expiresAtMs: endOfToday() }} onClose={vi.fn()} onSaved={vi.fn()} />,
    )
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByLabelText('Keep awake until')).toBeNull()
    unmount()

    const custom = fromLocalInput(toLocalInput(Date.now() + 5 * 86_400_000))
    render(<AlwaysAwakeModal status={{ ...status, enabled: true, expiresAtMs: custom }} onClose={vi.fn()} onSaved={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Keep awake until')).toHaveValue(toLocalInput(custom))
  })

  it('classifies a stored deadline back into the schedule that produced it', () => {
    const now = Date.now()
    const tomorrowAt8 = defaultCustomExpiry()
    const custom = now + 2 * 86_400_000

    expect(scheduleFromStatus({ ...status, enabled: true, expiresAtMs: endOfToday() }, now)).toEqual({ duration: 'today', hours: DEFAULT_HOURS, customAt: tomorrowAt8 })
    expect(scheduleFromStatus({ ...status, enabled: true, expiresAtMs: custom }, now)).toEqual({ duration: 'custom', hours: DEFAULT_HOURS, customAt: custom })
    expect(scheduleFromStatus({ ...status, expiresAtMs: custom }, now).customAt).toBe(custom)
    // No deadline ahead (lapsed or never set): Custom at its 08:00-tomorrow default.
    for (const stored of [{ enabled: true, expiresAtMs: now - 1 }, { enabled: true, expiresAtMs: 0 }]) {
      expect(scheduleFromStatus({ ...status, ...stored }, now)).toEqual({ duration: 'custom', hours: DEFAULT_HOURS, customAt: tomorrowAt8 })
    }
  })

  it('shows the deadline each schedule resolves to, and updates it on selection', () => {
    render(<AlwaysAwakeModal status={onSchedule} onClose={vi.fn()} onSaved={vi.fn()} />)
    const deadline = () => screen.getByText(/^Until /).textContent

    expect(screen.getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'true')
    const asCustom = deadline()
    fireEvent.click(screen.getByRole('button', { name: 'Today' }))
    expect(deadline()).not.toBe(asCustom)
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('puts the two switches above the mode, with screen sleep allowed by default', () => {
    render(<AlwaysAwakeModal status={on} onClose={vi.fn()} onSaved={vi.fn()} />)
    expect(switchNamed('Always awake')).not.toBeChecked()
    expect(switchNamed(SCREEN)).toBeChecked()
    const mode = screen.getByRole('radio', { name: /While terminal or chat work is active/ })
    expect(switchNamed(SCREEN).compareDocumentPosition(mode)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('changes nothing until Save, whichever switch is flipped', async () => {
    const onClose = vi.fn()
    const onSaved = vi.fn()
    const setState = vi.fn(async (_payload: AlwaysAwakeConfig) => on)
    mockOmnitermAPI({ alwaysAwake: { setState } })
    render(<AlwaysAwakeModal status={status} onClose={onClose} onSaved={onSaved} />)
    fireEvent.click(switchNamed(PLUGIN))
    expect(screen.getByText('On after you save')).toBeInTheDocument()
    fireEvent.click(switchNamed('Always awake'))
    fireEvent.click(switchNamed(SCREEN))
    expect(setState).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(on))
    expect(setState).toHaveBeenCalledWith(expect.objectContaining({ enabled: true, alwaysAwake: true, allowScreenSleep: false }))
    expect(onClose).toHaveBeenCalled()
  })

  it('dims the mode and the schedule while always awake, and everything while the plugin is off', () => {
    render(<AlwaysAwakeModal status={on} onClose={vi.fn()} onSaved={vi.fn()} />)
    const mode = screen.getByRole('radio', { name: /Always during schedule/ })
    expect(mode).toBeEnabled()
    fireEvent.click(switchNamed('Always awake'))
    expect(mode).toBeDisabled()
    expect(switchNamed(SCREEN)).toBeEnabled()
    fireEvent.click(switchNamed(PLUGIN))
    expect(screen.getByText('Off after you save')).toBeInTheDocument()
    expect(switchNamed('Always awake')).toBeDisabled()
    expect(switchNamed(SCREEN)).toBeDisabled()
  })

  it('offers the schedule only in its own mode', () => {
    render(<AlwaysAwakeModal status={on} onClose={vi.fn()} onSaved={vi.fn()} />)
    const schedule = () => [screen.getByRole('button', { name: 'Hours' }), screen.getByLabelText('Keep awake until')]
    schedule().forEach((control) => expect(control).toBeDisabled())
    fireEvent.click(screen.getByRole('radio', { name: /Always during schedule/ }))
    schedule().forEach((control) => expect(control).toBeEnabled())
  })

  it('saves the plugin switched off with its configuration', async () => {
    const setState = vi.fn(async (_payload: AlwaysAwakeConfig) => status)
    mockOmnitermAPI({ alwaysAwake: { setState } })
    const expiresAtMs = endOfToday()
    render(<AlwaysAwakeModal status={{ ...on, mode: 'always', expiresAtMs }} onClose={vi.fn()} onSaved={vi.fn()} />)
    fireEvent.click(switchNamed(PLUGIN))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(setState).toHaveBeenCalledWith({
      enabled: false, alwaysAwake: false, allowScreenSleep: true, mode: 'always', expiresAtMs,
    }))
  })

  it('cannot be switched on where it is not supported', () => {
    render(<AlwaysAwakeModal status={{ ...status, supported: false }} onClose={vi.fn()} onSaved={vi.fn()} />)
    expect(screen.getByText(/Windows only/)).toBeInTheDocument()
    expect(switchNamed(PLUGIN)).toBeDisabled()
  })
})
