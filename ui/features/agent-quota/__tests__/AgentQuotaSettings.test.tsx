/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { QuotaConfig } from '../quotaConfig'

import AgentQuotaSettings from '../AgentQuotaSettings'
import { DEFAULT_QUOTA_CONFIG } from '../quotaConfig'
import { getQuotaState, registerQuotaCommands, resetQuotaStore, setOverride, updateQuota } from '../quotaStore'

import { chooseOption } from '../../../testUtils'

import { seed, shareGuardrails, sharedOverride } from './quotaFixtures'

/** saveConfig that behaves like the real one: the store picks up what was saved. */
function liveSave() {
  const saveConfig = vi.fn((config: QuotaConfig) => updateQuota((state) => ({ ...state, config })))
  registerQuotaCommands({ saveConfig })
  return saveConfig
}

const claudeCard = () => within(screen.getByRole('region', { name: 'Claude Code quota settings' }))
const apply = () => fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
const openGroup = (name: 'Agents' | 'Quota lines' | 'Loading artwork') => fireEvent.click(screen.getByRole('tab', { name }))

beforeEach(() => resetQuotaStore())
// Unmount before resetting: the reset notifies the store and clock listeners, and a still-mounted
// view would re-render outside act().
afterEach(() => {
  cleanup()
  resetQuotaStore()
})

describe('AgentQuotaSettings', () => {
  it('edits land in a draft — nothing saves until Apply', () => {
    seed()
    const save = liveSave()
    render(<AgentQuotaSettings />)
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled()
    // Seeded pinned only; "Hidden" clears the pin in the draft.
    chooseOption('Agent quota display', 'Hidden')
    expect(save).not.toHaveBeenCalled()
    expect(getQuotaState().config.pinned).toBe(true)
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
    apply()
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ pinned: false }))
    expect(getQuotaState().config.pinned).toBe(false)
    expect(screen.getByRole('status')).toHaveTextContent('Applied')
  })

  it('keeps agent loading art hidden until enabled and offers uploads per built-in slot only', () => {
    seed({ config: { ...DEFAULT_QUOTA_CONFIG, display: { ...DEFAULT_QUOTA_CONFIG.display, customArtSession: false } } })
    const save = liveSave()
    render(<AgentQuotaSettings />)
    openGroup('Loading artwork')
    expect(screen.queryByRole('region', { name: 'Custom agent session artwork' })).toBeNull()
    expect(screen.getByText('off: plain running dots')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Agent loading artwork' }))
    const panel = screen.getByRole('region', { name: 'Custom agent session artwork' })
    // Uploads live on each built-in slot; the separate "Custom artwork overrides" section is gone.
    expect(within(panel).queryByText('Custom artwork overrides')).toBeNull()
    expect(within(panel).queryByAltText('Light mode session artwork preview')).toBeNull()
    expect(within(panel).getByRole('button', { name: 'Upload Slow light mode artwork' })).toBeInTheDocument()
    expect(within(panel).getByAltText('Slow light mode artwork')).toBeInTheDocument()
    expect(within(panel).getByAltText('Slow dark mode artwork')).toBeInTheDocument()
    expect(within(panel).getByAltText('On-track light mode artwork')).toBeInTheDocument()
    expect(within(panel).getByAltText('On-track dark mode artwork')).toBeInTheDocument()
    expect(within(panel).getByAltText('Fast light mode artwork')).toBeInTheDocument()
    expect(within(panel).getByAltText('Fast dark mode artwork')).toBeInTheDocument()
    expect(within(panel).getByAltText('Critical light mode artwork')).toBeInTheDocument()
    expect(within(panel).getByAltText('Critical dark mode artwork')).toBeInTheDocument()
    expect(panel.querySelector('[data-art-mode="light"]')).toBeInTheDocument()
    expect(panel.querySelector('[data-art-mode="dark"]')).toBeInTheDocument()

    fireEvent.click(within(panel).getByRole('button', { name: 'Fast (1.6x)' }))
    fireEvent.click(within(panel).getByRole('button', { name: 'large' }))

    apply()
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({
      display: expect.objectContaining({ customArtSession: true, artSpeed: 'fast', artSize: 'large' }),
    }))
  })

  it('the master switch takes effect at once, without Apply, and leaves other draft edits unsaved', () => {
    seed()
    const save = liveSave()
    render(<AgentQuotaSettings />)
    chooseOption('Agent quota display', 'Hidden')
    fireEvent.click(screen.getByRole('switch', { name: 'Agent Quota' }))
    expect(screen.queryByRole('region', { name: 'Claude Code quota settings' })).toBeNull()
    expect(screen.getByTestId('aq-master-state')).toHaveTextContent('Off')
    expect(getQuotaState().config.enabled).toBe(false)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false, pinned: true }))
    // The display edit is still a draft.
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('switch', { name: 'Agent Quota' }))
    expect(getQuotaState().config.enabled).toBe(true)
    expect(screen.getByRole('region', { name: 'Claude Code quota settings' })).toBeInTheDocument()
  })

  it('previews and saves showing what remains in the muted colours', () => {
    seed()
    const save = liveSave()
    render(<AgentQuotaSettings />)
    openGroup('Quota lines')
    const lines = () => within(screen.getByLabelText('Preview')).getAllByTestId('aq-line-session')
    expect(lines()[4]).toHaveTextContent('85%')
    fireEvent.click(within(screen.getByRole('group', { name: 'Show quota as' })).getByRole('button', { name: 'remaining' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Colors' })).getByRole('button', { name: 'muted' }))
    expect(lines().map((line) => line.querySelector('.aq-used-value')?.textContent)).toEqual(['70%', '45%', '32%', '24%', '15%', '5%'])
    expect(lines().map((line) => line.className.match(/aq-tone-(\w+)/)?.[1])).toEqual(['low', 'low', 'low', 'low', 'high', 'max'])
    expect(save).not.toHaveBeenCalled()
    apply()
    expect(getQuotaState().config.display).toMatchObject({ show: 'remaining', palette: 'muted' })
  })

  it('Reset discards the draft back to the committed config', () => {
    seed()
    liveSave()
    render(<AgentQuotaSettings />)
    fireEvent.change(claudeCard().getByLabelText('Claude Code Weekly limit'), { target: { value: '80' } })
    expect(screen.getByRole('button', { name: 'Reset' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(claudeCard().getByLabelText('Claude Code Weekly limit')).toHaveValue('95')
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled()
  })

  it('edits one agent: enable, limits, resume, delays and the hard stop', () => {
    seed()
    liveSave()
    render(<AgentQuotaSettings />)
    fireEvent.change(claudeCard().getByLabelText('Claude Code Weekly limit'), { target: { value: '80' } })
    fireEvent.click(claudeCard().getByRole('checkbox', { name: 'Resume after reset, Claude Code' }))
    fireEvent.change(claudeCard().getByLabelText('Resume delay (min)'), { target: { value: '500' } })
    fireEvent.change(claudeCard().getByLabelText('Watch after suspend (min)'), { target: { value: 'x' } })
    const hardStop = claudeCard().getByLabelText('Hard stop percentage')
    expect(hardStop).toBeDisabled()
    fireEvent.click(claudeCard().getByRole('checkbox', { name: 'Stop if usage still rises past' }))
    fireEvent.change(hardStop, { target: { value: '97' } })
    apply()
    const claude = getQuotaState().config.agents.claude
    expect(claude).toMatchObject({ limits: { weekly: 80 }, autoResume: false, resumeDelayMinutes: 120, guardMinutes: 1, hardStopAtPct: 97 })
  })

  it('configures auto-continue on interrupted response for an agent', () => {
    seed()
    liveSave()
    render(<AgentQuotaSettings />)
    const toggle = claudeCard().getByRole('checkbox', { name: 'Auto-continue on interrupted response, Claude Code' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    fireEvent.change(claudeCard().getByLabelText('Check delay (s)'), { target: { value: '5' } })
    fireEvent.change(claudeCard().getByLabelText('Claude Code continue command'), { target: { value: 'tiếp tục' } })
    apply()
    expect(getQuotaState().config.agents.claude.resumeRecovery).toEqual({
      enabled: true,
      delaySeconds: 5,
      prompt: 'tiếp tục',
    })
  })

  it('has no header icon setting: the busy header shows the loading artwork instead', () => {
    seed()
    render(<AgentQuotaSettings />)
    expect(claudeCard().queryByText('Header icon')).toBeNull()
    expect(claudeCard().queryByLabelText('Claude Code header icon mode')).toBeNull()
  })

  it('requires confirmation to turn suspend off for an agent, applied only after Apply', () => {
    seed()
    liveSave()
    render(<AgentQuotaSettings />)
    const suspend = claudeCard().getByRole('checkbox', { name: 'Suspend at limit, Claude Code' })
    fireEvent.click(suspend)
    expect(getQuotaState().confirm?.title).toBeDefined()
    act(() => getQuotaState().confirm?.onConfirm())
    expect(getQuotaState().config.agents.claude.suspendAtLimit).toBe(true) // draft only
    apply()
    expect(getQuotaState().config.agents.claude.suspendAtLimit).toBe(false)
  })

  it('configures the wake schedule and refuses Apply for an unsafe prompt', () => {
    seed()
    liveSave()
    render(<AgentQuotaSettings />)
    chooseOption('Claude Code wake-up schedule', 'After each session reset')
    fireEvent.change(claudeCard().getByLabelText('Minutes after the reset'), { target: { value: '7' } })
    fireEvent.change(claudeCard().getByLabelText('Prompt', { exact: false }), { target: { value: 'hi & bye' } })
    expect(claudeCard().getByText('Use letters, digits and simple punctuation only.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled()

    fireEvent.change(claudeCard().getByLabelText('Prompt', { exact: false }), { target: { value: 'good morning' } })
    apply()
    expect(getQuotaState().config.agents.claude.wake).toMatchObject({ mode: 'afterReset', delayMinutes: 7, prompt: 'good morning' })
    expect(screen.queryByRole('region', { name: 'Antigravity quota settings' })).toBeNull()
  })

  it('offers to clear per-profile guardrails and terminal pauses alongside Apply', () => {
    seed()
    liveSave()
    act(() => shareGuardrails({ limits: { session: 50 } }))
    act(() => setOverride('s1:10:100', { enabled: false }))
    render(<AgentQuotaSettings />)
    fireEvent.change(claudeCard().getByLabelText('Claude Code Session (5h) limit'), { target: { value: '85' } })
    expect(screen.getByText(/2 profiles or terminals with custom settings/)).toBeInTheDocument()
    apply()
    // Unchecked by default: existing per-profile customizations are left alone.
    expect(sharedOverride()).toEqual({ limits: { session: 50 } })
    expect(getQuotaState().overrides).not.toEqual({})

    fireEvent.change(claudeCard().getByLabelText('Claude Code Session (5h) limit'), { target: { value: '86' } })
    fireEvent.click(screen.getByLabelText(/Also reset 2 profiles/))
    apply()
    expect(getQuotaState().config.profiles).toEqual({})
    expect(getQuotaState().overrides).toEqual({})
  })

  // Regression guard: the form's draft is a snapshot of the whole config, so a pane edit made while
  // it is open must neither mark it dirty nor be rolled back by its Apply.
  it('keeps a guardrail a pane changed while the form was open', () => {
    seed()
    liveSave()
    render(<AgentQuotaSettings />)
    act(() => shareGuardrails({ limits: { weekly: 70 } }))
    expect(screen.getByText('No unsaved changes')).toBeInTheDocument()
    fireEvent.change(claudeCard().getByLabelText('Claude Code Session (5h) limit'), { target: { value: '85' } })
    apply()
    expect(getQuotaState().config.agents.claude.limits.session).toBe(85)
    expect(sharedOverride()).toEqual({ limits: { weekly: 70 } })
  })

  it('changes line size, lines, icons and animations with a live preview before Apply', () => {
    seed()
    liveSave()
    render(<AgentQuotaSettings />)
    openGroup('Quota lines')
    fireEvent.click(screen.getByRole('button', { name: 'thick' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Monthly' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Reset countdown' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Warning animations' }))
    const preview = screen.getByLabelText('Preview')
    expect(preview).toHaveClass('aq-size-thick')
    expect(within(preview).getAllByTestId('aq-line-session').map((line) => line.getAttribute('data-zone')))
      .toEqual(['calm', 'watch', 'warm', 'hot', 'critical', 'over'])
    apply()
    const { display } = getQuotaState().config
    expect(display).toMatchObject({ size: 'thick', lines: { monthly: false }, icons: { resetCountdown: false }, animations: false })
    expect(DEFAULT_QUOTA_CONFIG.display.size).toBe('thin')
  })

  it('configures weekly auto-hide visibility threshold', () => {
    seed()
    const save = liveSave()
    render(<AgentQuotaSettings />)
    openGroup('Quota lines')
    const thresholdInput = screen.getByLabelText('Auto-hide weekly while usage is below this percentage')
    expect(thresholdInput).toHaveValue(60)
    fireEvent.change(thresholdInput, { target: { value: '75' } })
    apply()
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({
      display: expect.objectContaining({ weeklyAutoHide: true, weeklyThresholdPct: 75 }),
    }))
  })

  it('allows uploading custom art for individual pace animations', async () => {
    seed()
    const uploadMock = vi.fn().mockResolvedValue('blob:custom-slow-light')
    const getMock = vi.fn().mockResolvedValue(null)
    const removeMock = vi.fn().mockResolvedValue(undefined)
    window.omnitermAPI = {
      ...(window.omnitermAPI ?? {}),
      customArt: {
        get: getMock,
        upload: uploadMock,
        remove: removeMock,
      },
    } as any

    render(<AgentQuotaSettings />)
    openGroup('Loading artwork')
    // The loading artwork is on by default, so its uploads show straight away.
    const uploadButton = screen.getByRole('button', { name: 'Upload Slow light mode artwork' })
    await act(async () => {
      fireEvent.click(uploadButton)
    })
    expect(uploadMock).toHaveBeenCalledWith('pace-slow-light')
  })

  it('shows one group at a time, starting with Agents', () => {
    seed()
    liveSave()
    render(<AgentQuotaSettings />)
    expect(screen.getByRole('tab', { name: 'Agents' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('region', { name: 'Claude Code quota settings' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Preview')).toBeNull()

    openGroup('Quota lines')
    expect(screen.getByRole('tab', { name: 'Quota lines' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('region', { name: 'Claude Code quota settings' })).toBeNull()
    expect(screen.getByLabelText('Preview')).toBeInTheDocument()

    openGroup('Loading artwork')
    expect(screen.queryByLabelText('Preview')).toBeNull()
    expect(screen.getByRole('checkbox', { name: 'Agent loading artwork' })).toBeInTheDocument()
  })

  it('summarises each agent on one line and expands it on demand', () => {
    seed()
    liveSave()
    render(<AgentQuotaSettings />)
    const codex = within(screen.getByRole('region', { name: 'Codex quota settings' }))
    expect(claudeCard().getByTestId('claude-summary')).toHaveTextContent('5h 90% · Weekly 95% · Monthly 95% · Suspend on · Wake off')
    // Claude starts expanded, Codex collapsed.
    expect(claudeCard().getByLabelText('Claude Code Weekly limit')).toBeInTheDocument()
    expect(claudeCard().getByLabelText('Claude Code limits preview')).toBeInTheDocument()
    expect(codex.queryByLabelText('Codex Weekly limit')).toBeNull()

    fireEvent.click(claudeCard().getByRole('button', { name: 'Hide Claude Code settings' }))
    expect(claudeCard().queryByLabelText('Claude Code Weekly limit')).toBeNull()
    fireEvent.click(claudeCard().getByRole('button', { name: 'Show Claude Code settings' }))
    fireEvent.change(claudeCard().getByLabelText('Claude Code Session (5h) limit'), { target: { value: '70' } })
    expect(claudeCard().getByTestId('claude-summary')).toHaveTextContent('5h 70%')
  })

  it('previews every artwork tier at the chosen size and speed', () => {
    seed()
    liveSave()
    render(<AgentQuotaSettings />)
    openGroup('Loading artwork')
    fireEvent.click(screen.getByRole('button', { name: 'large' }))
    fireEvent.click(screen.getByRole('button', { name: 'Slow (0.6x)' }))
    const preview = screen.getByLabelText('Loading artwork preview')
    for (const tier of ['slow', 'onTrack', 'fast', 'overshooting']) {
      expect(within(preview).getByTestId(`art-preview-${tier}`)).toHaveClass(`aq-busy-art-${tier}`, 'aq-art-size-large', 'aq-art-speed-slow')
    }
    expect(screen.getByText('≤40% of limit')).toBeInTheDocument()
    expect(screen.getByText('>85%')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'light' }))
    expect(preview).toHaveAttribute('data-art-mode', 'light')
  })

  it('shared scope leaves the per-agent cards to the agent pages', () => {
    seed()
    liveSave()
    render(<AgentQuotaSettings scope="shared" />)
    expect(screen.getByRole('switch', { name: 'Agent Quota' })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Agents' })).toBeNull()
    expect(screen.getByRole('tab', { name: 'Quota lines' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('region', { name: 'Claude Code quota settings' })).toBeNull()
  })

  it('an agent scope edits only that agent, behind the same Apply', () => {
    seed()
    liveSave()
    render(<AgentQuotaSettings scope="codex" />)
    expect(screen.queryByRole('switch', { name: 'Agent Quota' })).toBeNull()
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Claude Code quota settings' })).toBeNull()
    const codex = within(screen.getByRole('region', { name: 'Codex quota settings' }))
    fireEvent.change(codex.getByLabelText('Codex Weekly limit'), { target: { value: '70' } })
    expect(getQuotaState().config.agents.codex.limits.weekly).not.toBe(70)
    apply()
    expect(getQuotaState().config.agents.codex.limits.weekly).toBe(70)
  })

  it('an agent scope says where to turn the feature on while it is off', () => {
    seed()
    act(() => updateQuota((state) => ({ ...state, config: { ...state.config, enabled: false } })))
    render(<AgentQuotaSettings scope="claude" />)
    expect(screen.queryByRole('region', { name: 'Claude Code quota settings' })).toBeNull()
    expect(screen.getByText(/Agent quota is off/)).toBeInTheDocument()
  })
})
