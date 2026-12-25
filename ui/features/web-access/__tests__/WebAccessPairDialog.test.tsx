/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { WebAccessPairDialog } from '../WebAccessPairDialog'

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }))

const URL = 'https://192.0.2.10:7681'
const QR = ['101', '010', '101']
const connected = (attemptsLeft = 5) => ({
  state: 'connected', expiresIn: 90, address: '192.0.2.44', browser: 'Chrome', system: 'Android', attemptsLeft,
})

let status: unknown
let afterConfirm: unknown
let nextId: number

function backend(command: string): Promise<unknown> {
  if (command === 'web_access_pair_start') return Promise.resolve({ id: ++nextId, expiresIn: 120, qr: QR })
  if (command === 'web_access_pair_status') return Promise.resolve(status)
  if (command === 'web_access_pair_confirm') {
    status = afterConfirm
    return Promise.resolve(status)
  }
  if (command === 'web_access_pair_cancel') return Promise.resolve(null)
  return Promise.reject(new Error(`unexpected command ${command}`))
}

const calls = (command: string) => tauri.invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args)
const tick = (ms = 1000) => act(() => vi.advanceTimersByTimeAsync(ms))
const code = () => screen.getByLabelText('Code shown on the other device') as HTMLInputElement
const confirm = () => screen.getByRole('button', { name: 'Confirm' })
const announced = () => screen.getByRole('status').textContent

async function open(onClose = vi.fn()) {
  const view = render(<WebAccessPairDialog url={URL} onClose={onClose} />)
  await tick(0)
  return { ...view, onClose }
}

beforeEach(() => {
  vi.useFakeTimers()
  nextId = 0
  status = { state: 'waiting', expiresIn: 120 }
  afterConfirm = { state: 'approved', expiresIn: 80 }
  tauri.invoke.mockReset().mockImplementation(backend)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('WebAccessPairDialog', () => {
  it('shows the QR code, dark on white with a quiet zone, and no link text', async () => {
    await open()
    expect(screen.getByRole('dialog', { name: 'Sign in by QR code' })).toBeInTheDocument()
    expect(calls('web_access_pair_start')).toEqual([{ url: URL }])
    const image = screen.getByRole('img', { name: 'QR code to sign in on another device' })
    // Three modules and four light ones on every side.
    expect(image).toHaveAttribute('viewBox', '0 0 11 11')
    expect(image.querySelector('rect')).toHaveAttribute('fill', 'white')
    expect(image.querySelector('path')).toHaveAttribute('fill', 'black')
    expect(image.querySelector('path')?.getAttribute('d')).toContain('M4 4h1v1h-1z')
    expect(document.body.textContent).not.toContain('pair#')
    expect(announced()).toContain('Scan this code')
    expect(screen.queryByLabelText('Code shown on the other device')).toBeNull()
  })

  it('asks for the code once a device connected, and says which device', async () => {
    await open()
    status = connected()
    await tick()
    expect(screen.queryByRole('img', { name: /QR code/ })).toBeNull()
    expect(announced()).toContain('Chrome on Android at 192.0.2.44')
    expect(code()).toHaveFocus()
    expect(code()).toHaveAttribute('inputmode', 'numeric')
    expect(confirm()).toBeDisabled()
    fireEvent.change(code(), { target: { value: '12 34a5' } })
    expect(code().value).toBe('12345')
    expect(confirm()).toBeDisabled()
    fireEvent.change(code(), { target: { value: '123456' } })
    fireEvent.click(confirm())
    await tick(0)
    expect(calls('web_access_pair_confirm')).toEqual([{ id: 1, code: '123456' }])
    expect(announced()).toContain('Signing the device in')
    status = { state: 'signedIn' }
    await tick()
    expect(announced()).toContain('The device is signed in.')
    expect(screen.queryByRole('button', { name: 'New code' })).toBeNull()
  })

  it('reports a wrong code and the attempts left', async () => {
    await open()
    status = connected()
    await tick()
    afterConfirm = connected(4)
    fireEvent.change(code(), { target: { value: '000000' } })
    fireEvent.submit(code().closest('form')!)
    await tick(0)
    expect(screen.getByRole('alert')).toHaveTextContent('Wrong code. Attempts left: 4')
    expect(code().value).toBe('')
  })

  it.each([
    ['expired', 'This code has expired.'],
    ['cancelled', 'This sign-in was cancelled.'],
    ['tooManyAttempts', 'Cancelled after too many wrong codes.'],
  ])('offers a new code when the pairing is %s', async (state, message) => {
    await open()
    status = { state }
    await tick()
    expect(announced()).toContain(message)
    expect(screen.queryByRole('img', { name: /QR code/ })).toBeNull()
    status = { state: 'waiting', expiresIn: 120 }
    // No more questions about a pairing that is over.
    const asked = calls('web_access_pair_status').length
    await tick(3000)
    expect(calls('web_access_pair_status')).toHaveLength(asked)
    fireEvent.click(screen.getByRole('button', { name: 'New code' }))
    await tick(0)
    expect(calls('web_access_pair_start')).toHaveLength(2)
    expect(screen.getByRole('img', { name: /QR code/ })).toBeInTheDocument()
  })

  it('cancels its pairing when it closes', async () => {
    const view = await open()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(view.onClose).toHaveBeenCalled()
    view.unmount()
    expect(calls('web_access_pair_cancel')).toEqual([{ id: 1 }])
  })

  it('leaves no pairing behind when it closes before the code arrived', async () => {
    const view = render(<WebAccessPairDialog url={URL} onClose={vi.fn()} />)
    view.unmount()
    await tick(0)
    expect(calls('web_access_pair_cancel')).toEqual([{ id: 1 }])
  })

  it('keeps one live pairing under StrictMode', async () => {
    render(<StrictMode><WebAccessPairDialog url={URL} onClose={vi.fn()} /></StrictMode>)
    await tick(0)
    await tick()
    const cancelled = calls('web_access_pair_cancel').map((args) => (args as { id: number }).id)
    const asked = (calls('web_access_pair_status').at(-1) as { id: number }).id
    expect(cancelled).not.toContain(asked)
    expect(asked).toBe(nextId)
  })

  it('shows why no code could be made, and can try again', async () => {
    tauri.invoke.mockImplementationOnce(() => Promise.reject('Web Access is not running.'))
    await open()
    expect(screen.getByRole('alert')).toHaveTextContent('Web Access is not running.')
    fireEvent.click(screen.getByRole('button', { name: 'New code' }))
    await tick(0)
    expect(screen.getByRole('img', { name: /QR code/ })).toBeInTheDocument()
  })

  it('refuses an answer in another shape', async () => {
    tauri.invoke.mockImplementation(() => Promise.resolve({ id: 'one' }))
    await open()
    expect(screen.getByRole('alert')).toHaveTextContent('does not understand')
  })
})
