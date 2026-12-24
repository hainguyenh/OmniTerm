/** @vitest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { CheckOption, Segmented, Switch } from '../settingsControls'

describe('Agent Quota settings controls', () => {
  it('writes an option’s note and longer hint below it, not only on hover', () => {
    const onChange = vi.fn()
    render(
      <CheckOption
        label="Suspend at limit"
        note="freeze the agent"
        hint="Scripts keep running."
        checked
        onChange={onChange}
        context="Codex"
      />,
    )
    expect(screen.getByText('freeze the agent')).toBeInTheDocument()
    expect(screen.getByText('Scripts keep running.')).toBeInTheDocument()
    // The name starts with the words on screen, so that saying them selects the box.
    const box = screen.getByRole('checkbox', { name: 'Suspend at limit, Codex' })
    expect(box).toBeChecked()
    fireEvent.click(box)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('is named by its visible label alone when there is nothing to tell apart', () => {
    render(<CheckOption label="Pace glyph" checked={false} onChange={() => {}} />)
    expect(screen.getByRole('checkbox', { name: 'Pace glyph' })).not.toHaveAttribute('aria-label')
  })

  it('names a segmented group and marks the chosen button', () => {
    const onChange = vi.fn()
    render(
      <Segmented label="Size" options={[{ value: 'thin', text: 'thin' }, { value: 'thick', text: 'thick' }]} value="thin" onChange={onChange} />,
    )
    const group = within(screen.getByRole('group', { name: 'Size' }))
    expect(group.getByRole('button', { name: 'thin' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(group.getByRole('button', { name: 'thick' }))
    expect(onChange).toHaveBeenCalledWith('thick')
  })

  it('draws a feature switch as a named switch', () => {
    const onChange = vi.fn()
    render(<Switch checked={false} onChange={onChange} ariaLabel="Agent Quota" />)
    const toggle = screen.getByRole('switch', { name: 'Agent Quota' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(toggle)
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
