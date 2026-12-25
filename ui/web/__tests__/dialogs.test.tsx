// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { ask, confirm, message } from '@tauri-apps/plugin-dialog'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { startWeb } from './harness'

let web: ReturnType<typeof startWeb>

// The stand-in loads the dialog on first use; that first load is slower than a query waits.
beforeAll(() => import('../dialogs'), 30_000)

beforeEach(() => {
  web = startWeb()
})

afterEach(() => {
  web.stop()
})

const dialog = () => screen.findByRole('dialog')
const press = async (name: string) => {
  const button = await screen.findByRole('button', { name })
  await act(async () => {
    fireEvent.click(button)
  })
}

describe('dialogs', () => {
  it('shows a modal dialog with the text and resolves ask with the choice', async () => {
    const answer = ask('Delete the file?', { title: 'Delete', kind: 'warning' })
    const shown = await dialog()
    expect(shown).toHaveAttribute('aria-modal', 'true')
    expect(shown).toHaveAccessibleName('Delete')
    expect(shown).toHaveAccessibleDescription('Delete the file?')
    await press('Yes')
    await expect(answer).resolves.toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('takes Escape as cancel and gives the focus back', async () => {
    const button = document.body.appendChild(document.createElement('button'))
    button.focus()
    const answer = confirm('Continue?')
    const shown = await dialog()
    // The dialog takes focus in an effect, which can run after it is already in the DOM.
    await waitFor(() => expect(shown.contains(document.activeElement)).toBe(true))
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })
    await expect(answer).resolves.toBe(false)
    expect(document.activeElement).toBe(button)
    button.remove()
  })

  it('returns the pressed custom label', async () => {
    const answer = confirm('Stop it?', { okLabel: 'Stop', cancelLabel: 'Keep' })
    await press('Stop')
    await expect(answer).resolves.toBe(true)
  })

  it('has one button for a message', async () => {
    const done = message('Saved')
    await dialog()
    expect(screen.getAllByRole('button', { name: 'OK' })).toHaveLength(1)
    await press('OK')
    await expect(done).resolves.toBe('Ok')
  })
})
