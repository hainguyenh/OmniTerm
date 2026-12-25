/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { WebAccessAddresses } from '../WebAccessConnections'

vi.mock('../WebAccessPairDialog', () => ({
  WebAccessPairDialog: ({ url, onClose }: { url: string; onClose: () => void }) => (
    <button type="button" onClick={onClose}>popup for {url}</button>
  ),
}))

afterEach(cleanup)

const qr = (url: string) => screen.getByRole('button', { name: `Show QR code for ${url}` })

describe('WebAccessAddresses QR buttons', () => {
  it('shows icons only, named for screen readers and tooltips', () => {
    const url = 'https://192.0.2.10:7681'
    render(<WebAccessAddresses urls={[url]} fingerprint={null} />)
    for (const button of [qr(url), screen.getByRole('button', { name: `Copy address ${url}` })]) {
      expect(button.textContent).toBe('')
      expect(button.querySelector('svg')).not.toBeNull()
      expect(button).toHaveAttribute('data-tooltip')
    }
  })

  it('opens the sign-in popup for that address, and closes it', () => {
    const urls = ['https://192.0.2.10:7681', 'https://198.51.100.7:7681']
    render(<WebAccessAddresses urls={urls} fingerprint={null} />)
    expect(screen.queryByText(/popup for/)).toBeNull()
    fireEvent.click(qr(urls[1]!))
    fireEvent.click(screen.getByRole('button', { name: `popup for ${urls[1]}` }))
    expect(screen.queryByText(/popup for/)).toBeNull()
  })

  it.each(['http://127.0.0.1:7681', 'http://localhost:7681'])('is disabled for %s, with the way out', (url) => {
    render(<WebAccessAddresses urls={[url]} fingerprint={null} />)
    expect(qr(url)).toBeDisabled()
    const hint = screen.getByText(/allow other devices on this network/i)
    expect(qr(url)).toHaveAttribute('aria-describedby', hint.id)
  })

  it('leaves the button and the way out off a loopback address beside a network one', () => {
    render(<WebAccessAddresses urls={['https://localhost:7681', 'https://192.0.2.10:7681']} fingerprint={null} />)
    expect(screen.queryByRole('button', { name: /QR code for https:\/\/localhost/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Copy address https://localhost:7681' })).toBeEnabled()
    expect(qr('https://192.0.2.10:7681')).toBeEnabled()
    expect(screen.queryByText(/allow other devices on this network/i)).toBeNull()
  })
})
