/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { OutsideAgentsSwitch } from '../OutsideAgentsSwitch'

const settings = { get: vi.fn(), save: vi.fn(), onChanged: vi.fn(() => () => {}) }

beforeEach(() => {
  vi.clearAllMocks()
  settings.get.mockResolvedValue({})
  settings.save.mockResolvedValue(undefined)
  vi.stubGlobal('omnitermAPI', { settings })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const box = () => screen.getByRole<HTMLInputElement>('checkbox')

it('is off until switched on, and saves only its own setting', async () => {
  render(<OutsideAgentsSwitch />)
  await waitFor(() => expect(settings.get).toHaveBeenCalled())
  expect(box().checked).toBe(false)
  fireEvent.click(box())
  await waitFor(() => expect(box().checked).toBe(true))
  expect(settings.save).toHaveBeenCalledWith({ outsideAgentsInBrowser: true })
})

it('stays as it was when saving fails', async () => {
  settings.save.mockRejectedValue(new Error('disk full'))
  render(<OutsideAgentsSwitch />)
  fireEvent.click(box())
  expect((await screen.findByRole('alert')).textContent).toContain('disk full')
  expect(box().checked).toBe(false)
})
