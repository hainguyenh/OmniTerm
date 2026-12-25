/** @vitest-environment jsdom */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { WebAccessModal } from '../WebAccessModal'
import { closeWebAccess, openWebAccess } from '../webAccessModalStore'

import { webStatus } from './webAccessFake'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve(webStatus())) }))
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }))

beforeEach(() => {
  ;(window as unknown as { omnitermAPI: unknown }).omnitermAPI = {
    settings: { get: async () => ({}), save: async () => {}, onChanged: () => () => {} },
  }
})
afterEach(() => {
  act(closeWebAccess)
  cleanup()
})

it('opens with the focus on its content, so no button tooltip covers the form', async () => {
  render(<WebAccessModal />)
  act(() => openWebAccess())
  const power = await screen.findByRole('switch', { name: 'Web Access' })
  await waitFor(() => expect(document.activeElement).not.toBe(document.body))
  expect(document.activeElement).toContainElement(power)
  expect(document.activeElement).toHaveAttribute('data-autofocus')
})
