/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { FooterMeters } from '../FooterMeters'
import { QuotaFooterChips } from '../QuotaFooterChips'
import { QuotaPaneLines } from '../QuotaPaneLines'
import { QuotaQuickPopover } from '../QuotaQuickPopover'
import { DEFAULT_QUOTA_CONFIG } from '../quotaConfig'
import { getQuotaState, registerQuotaCommands, resetQuotaStore, updateQuota } from '../quotaStore'
import { QuotaSummaryForm } from '../QuotaSummaryForm'

import { seed } from './quotaFixtures'

const footerOn = { ...DEFAULT_QUOTA_CONFIG, footer: true }
const turn = (enabled: boolean) => act(() => updateQuota((state) => ({ ...state, config: { ...state.config, enabled } })))

beforeEach(() => resetQuotaStore())
afterEach(() => {
  cleanup()
  resetQuotaStore()
})

describe('Agent Quota switch: quick settings', () => {
  it('shows On or Off beside an accessible switch at the top, and keeps the popover to turn it back on', () => {
    const saveConfig = vi.fn()
    seed()
    registerQuotaCommands({ saveConfig })
    render(<QuotaQuickPopover />)
    const toggle = screen.getByRole('switch', { name: 'Agent Quota' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('aq-master-state')).toHaveTextContent('On')
    expect(screen.getByRole('switch', { name: 'Monitor Codex' })).toBeInTheDocument()

    fireEvent.click(toggle)
    expect(saveConfig).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }))
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('aq-master-state')).toHaveTextContent('Off')
    // Off: only the way back on (and the settings page) is left.
    expect(screen.queryByRole('switch', { name: 'Monitor Codex' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Refresh/ })).toBeNull()
    expect(screen.getByRole('button', { name: /Settings/ })).toBeInTheDocument()

    fireEvent.click(toggle)
    expect(saveConfig).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true }))
    expect(screen.getByTestId('aq-master-state')).toHaveTextContent('On')
    expect(screen.getByRole('switch', { name: 'Monitor Codex' })).toBeInTheDocument()
  })
})

describe('Agent Quota switch: settings page form', () => {
  it('has the same switch, applied at once instead of waiting for Apply', () => {
    const onChange = vi.fn()
    const onEnabledChange = vi.fn()
    render(<QuotaSummaryForm draft={DEFAULT_QUOTA_CONFIG} onChange={onChange} onEnabledChange={onEnabledChange} />)
    expect(screen.getByTestId('aq-master-state')).toHaveTextContent('On')
    fireEvent.click(screen.getByRole('switch', { name: 'Agent Quota' }))
    expect(onEnabledChange).toHaveBeenCalledWith(false)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('shows Off for a draft that is off', () => {
    render(<QuotaSummaryForm draft={{ ...DEFAULT_QUOTA_CONFIG, enabled: false }} onChange={vi.fn()} onEnabledChange={vi.fn()} />)
    expect(screen.getByRole('switch', { name: 'Agent Quota' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('aq-master-state')).toHaveTextContent('Off')
  })
})

describe('Agent Quota switch: nothing is drawn while off', () => {
  it('hides the pane quota row, the footer chips and the footer meters, and brings them back on', () => {
    seed({ config: footerOn })
    const view = render(
      <>
        <QuotaPaneLines sessionId="s1" />
        <QuotaFooterChips />
        <FooterMeters sessionId="s1" contextPct={30} fallback={<span data-testid="fallback" />} />
      </>,
    )
    expect(screen.getByTestId('aq-strip')).toBeInTheDocument()
    expect(screen.getByTestId('aq-footer-chips')).toBeInTheDocument()
    expect(screen.getByTestId('agent-footer-meters')).toBeInTheDocument()

    turn(false)
    expect(screen.queryByTestId('aq-strip')).toBeNull()
    expect(screen.queryByTestId('aq-monitor-off')).toBeNull()
    expect(screen.queryByTestId('aq-footer-chips')).toBeNull()
    expect(screen.queryByTestId('agent-footer-meters')).toBeNull()
    // Context included: it is drawn by the quota feature too. Only the caller's fallback remains.
    expect(screen.getByTestId('fallback')).toBeInTheDocument()
    expect(view.container.querySelector('[class^="aq-"]')).toBeNull()

    turn(true)
    expect(screen.getByTestId('aq-strip')).toBeInTheDocument()
    expect(screen.getByTestId('aq-footer-chips')).toBeInTheDocument()
    expect(screen.getByTestId('agent-footer-meters')).toBeInTheDocument()
    expect(getQuotaState().config.enabled).toBe(true)
  })
})
