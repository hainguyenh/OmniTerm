/** @vitest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { ShortcutRow } from '../ShortcutRow'

describe('ShortcutRow', () => {
  it('shows the keys as the IDE key labels and records on request', () => {
    const onRecord = vi.fn()
    const { container } = render(
      <ShortcutRow label="New session" binding="Ctrl+Shift+N" recording={false} recordLabel="Edit" onRecord={onRecord} />,
    )
    expect([...container.querySelectorAll('kbd')].map((key) => key.textContent)).toEqual(['Ctrl', '+ Shift', '+ N'])
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(onRecord).toHaveBeenCalledTimes(1)
  })

  it('shows no keys while recording or unbound', () => {
    const { container, rerender } = render(
      <ShortcutRow label="Zoom" binding="Ctrl+1" recording recordLabel="Edit" onRecord={vi.fn()} />,
    )
    expect(screen.getByRole('button', { name: 'Recording…' })).toBeInTheDocument()
    expect(container.querySelector('kbd')).toBeNull()
    rerender(<ShortcutRow label="Zoom" binding="None" recording={false} recordLabel="Edit" onRecord={vi.fn()} />)
    expect(container.querySelector('kbd')).toBeNull()
  })
})
