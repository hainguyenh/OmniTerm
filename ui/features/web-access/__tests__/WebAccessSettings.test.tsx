/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { WebAccessStatus } from '../webAccessAPI'
import { WebAccessSettings } from '../WebAccessSettings'

import { testPassword, webStatus } from './webAccessFake'

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, () => void>(),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }))
vi.mock('@tauri-apps/api/event', () => ({
  listen: (name: string, callback: () => void) => {
    tauri.listeners.set(name, callback)
    return Promise.resolve(() => tauri.listeners.delete(name))
  },
}))

const writeText = vi.fn(() => Promise.resolve())
let current: WebAccessStatus
let failures: Record<string, string>

function backend(command: string, args?: Record<string, unknown>): Promise<unknown> {
  if (failures[command]) return Promise.reject(failures[command])
  if (command === 'web_access_status') return Promise.resolve(current)
  if (command === 'web_access_save') {
    const { username, port, network } = args as { username: string; port: number; network: boolean }
    current = { ...current, configured: true, username, port, network }
    return Promise.resolve(current)
  }
  if (command === 'omni_plugin_set_enabled') {
    const enabled = args?.enabled === true
    current = { ...current, enabled, running: enabled, urls: enabled ? ['http://127.0.0.1:7681'] : [] }
    return Promise.resolve(null)
  }
  if (command === 'web_access_sign_out_all') {
    current = { ...current, clients: [] }
    return Promise.resolve(null)
  }
  return Promise.reject(new Error(`unexpected command ${command}`))
}

const calls = (command: string) => tauri.invoke.mock.calls.filter(([name]) => name === command)
const field = (name: string) => screen.getByLabelText(name, { selector: 'input' }) as HTMLInputElement
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }))
const powerSwitch = () => screen.getByRole('switch', { name: 'Web Access' })

async function open(patch: Partial<WebAccessStatus> = {}) {
  current = webStatus(patch)
  const view = render(<WebAccessSettings />)
  await screen.findByRole('switch', { name: 'Web Access' })
  return view
}

beforeEach(() => {
  failures = {}
  tauri.invoke.mockReset().mockImplementation(backend)
  tauri.listeners.clear()
  writeText.mockClear()
  ;(window as unknown as { omnitermAPI: unknown }).omnitermAPI = {
    clipboard: { writeText },
    settings: { get: async () => ({}), save: async () => {}, onChanged: () => () => {} },
  }
})
afterEach(cleanup)

describe('WebAccessSettings', () => {
  it('is off, cannot be switched on without credentials, and says who is responsible', async () => {
    await open()
    expect(powerSwitch()).toHaveAttribute('aria-checked', 'false')
    expect(powerSwitch()).toBeDisabled()
    expect(screen.getByText(/Set a username and password below before/)).toBeInTheDocument()
    expect(screen.getByText(/Anyone who signs in can use the terminals, chats and files/)).toHaveTextContent(
      /personal or company data.*responsible for who gets the password/,
    )
    expect(field('Port')).toHaveValue('7681')
    expect(field('Password')).toHaveValue('')
    expect(field('Password')).toHaveAttribute('type', 'password')
    expect(field('Password')).toHaveAccessibleDescription('12 to 256 characters.')
  })

  it('sends a new password once, clears it and stores it nowhere in the page', async () => {
    const password = testPassword()
    await open()
    type('Username', 'demo-user')
    type('Password', password)
    save()
    await screen.findByText('Saved.')
    expect(calls('web_access_save')).toEqual([
      ['web_access_save', { username: 'demo-user', password, port: 7681, network: false }],
    ])
    expect(field('Password')).toHaveValue('')
    expect(powerSwitch()).toBeEnabled()
    expect(JSON.stringify({ ...localStorage })).not.toContain(password)
    expect(document.body.innerHTML).not.toContain(password)
  })

  it('keeps the current password when the field is left blank', async () => {
    await open({ configured: true, username: 'demo-user' })
    expect(field('Username')).toHaveValue('demo-user')
    expect(field('Password')).toHaveAccessibleDescription(/Leave blank to keep the current password/)
    type('Port', '8100')
    save()
    await waitFor(() => expect(calls('web_access_save')).toHaveLength(1))
    expect(calls('web_access_save')[0][1]).toEqual({ username: 'demo-user', password: null, port: 8100, network: false })
  })

  it('uses the default port when the field is left blank', async () => {
    await open({ configured: true, username: 'demo-user', port: 8100 })
    expect(field('Port')).toHaveValue('8100')
    expect(field('Port')).toHaveAccessibleDescription('Leave blank to use the default port, 7681.')
    type('Port', '')
    save()
    await screen.findByText('Saved.')
    expect(calls('web_access_save')[0][1]).toMatchObject({ port: 7681 })
    expect(field('Port')).toHaveValue('7681')
  })

  it('starts hosting on the port typed, even when it was not saved first', async () => {
    await open({ configured: true, username: 'demo-user' })
    type('Port', '8100')
    fireEvent.click(powerSwitch())
    await waitFor(() => expect(powerSwitch()).toHaveAttribute('aria-checked', 'true'))
    const commands = tauri.invoke.mock.calls.map(([name]) => name)
    expect(calls('web_access_save')[0][1]).toMatchObject({ password: null, port: 8100 })
    expect(commands.indexOf('web_access_save')).toBeLessThan(commands.indexOf('omni_plugin_set_enabled'))
  })

  it('does not start hosting while the port typed is wrong', async () => {
    await open({ configured: true, username: 'demo-user' })
    type('Port', '70000')
    fireEvent.click(powerSwitch())
    await screen.findByText('Enter a port number from 1 to 65535.')
    await waitFor(() => expect(powerSwitch()).toBeEnabled())
    expect(powerSwitch()).toHaveAttribute('aria-checked', 'false')
    expect(calls('omni_plugin_set_enabled')).toHaveLength(0)
  })

  it('keeps what was typed and explains a failed save', async () => {
    failures.web_access_save = 'port 7681 is already in use'
    const password = testPassword()
    await open()
    type('Username', 'demo-user')
    type('Password', password)
    save()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('port 7681 is already in use')
    expect(alert).toHaveTextContent(/Choose a different port/)
    expect(field('Password')).toHaveValue(password)
    expect(screen.queryByText('Saved.')).not.toBeInTheDocument()
  })

  it.each([
    ['Username', ' ', 'Enter a username of 1 to 64 characters.'],
    ['Username', 'u'.repeat(65), 'Enter a username of 1 to 64 characters.'],
    ['Password', 'p'.repeat(11), 'Enter a password of 12 to 256 characters.'],
    ['Password', 'p'.repeat(257), 'Enter a password of 12 to 256 characters.'],
    ['Password', '', 'Enter a password of 12 to 256 characters.'],
    ['Port', '0', 'Enter a port number from 1 to 65535.'],
    ['Port', '65536', 'Enter a port number from 1 to 65535.'],
    ['Port', '80a', 'Enter a port number from 1 to 65535.'],
  ])('rejects %s %j and moves focus to it', async (name, value, message) => {
    await open()
    type('Username', 'demo-user')
    type('Password', testPassword())
    type(name, value)
    save()
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(field(name)).toHaveAttribute('aria-invalid', 'true')
    expect(field(name).getAttribute('aria-describedby')).toContain(screen.getByText(message).id)
    expect(field(name)).toHaveFocus()
    expect(calls('web_access_save')).toHaveLength(0)
  })

  it('explains both network choices', async () => {
    await open()
    const network = screen.getByRole('checkbox', { name: 'Allow other devices on this network' })
    expect(screen.getByText(/Only this computer can connect/)).toHaveTextContent(/private tunnel such as Tailscale/)
    fireEvent.click(network)
    expect(screen.getByText(/HTTPS only/)).toHaveTextContent(/self-signed certificate.*fingerprint/)
    expect(screen.queryByText(/Only this computer can connect/)).not.toBeInTheDocument()
  })

  it('switches on through the plugin command and shows addresses to copy', async () => {
    await open({ configured: true, username: 'demo-user' })
    fireEvent.click(powerSwitch())
    await screen.findByText('http://127.0.0.1:7681')
    expect(calls('omni_plugin_set_enabled')).toEqual([
      ['omni_plugin_set_enabled', { id: 'omniterm.web-access', enabled: true }],
    ])
    expect(powerSwitch()).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Copy address http://127.0.0.1:7681' }))
    await screen.findByText('Copied')
    expect(writeText).toHaveBeenCalledWith('http://127.0.0.1:7681')
  })

  it('says so when an address cannot be copied', async () => {
    writeText.mockImplementationOnce(() => Promise.reject(new Error('denied')))
    await open({ enabled: true, running: true, configured: true, urls: ['http://127.0.0.1:7681'] })
    fireEvent.click(screen.getByRole('button', { name: 'Copy address http://127.0.0.1:7681' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not copy the address.')
  })

  it('shows the certificate fingerprint of a network server', async () => {
    await open({ enabled: true, running: true, configured: true, network: true, fingerprint: 'AB:CD:EF' })
    expect(screen.getByText('AB:CD:EF')).toBeInTheDocument()
  })

  it('shows a busy port reported by the server with what to do', async () => {
    await open({ enabled: true, configured: true, error: 'port 7681 is already in use' })
    expect(screen.getByRole('alert')).toHaveTextContent(/Choose a different port/)
    expect(screen.getByText('On, but not running')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign Out All Devices' })).not.toBeInTheDocument()
  })

  it('reports a switch that failed', async () => {
    failures.omni_plugin_set_enabled = 'settings are read only'
    await open({ configured: true, username: 'demo-user' })
    fireEvent.click(powerSwitch())
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('settings are read only')
    expect(alert).toHaveTextContent(/save again/)
  })

  it('lists connected devices and signs them all out', async () => {
    await open({
      enabled: true,
      running: true,
      configured: true,
      clients: [{ label: 'web-main-1', address: '192.0.2.10', since: 1_700_000_000_000 }],
    })
    expect(screen.getByRole('listitem')).toHaveTextContent('192.0.2.10')
    expect(screen.getByRole('listitem')).toHaveTextContent(/Connected since .*2023/)
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out All Devices' }))
    await screen.findByText('No devices are connected.')
    expect(calls('web_access_sign_out_all')).toHaveLength(1)
  })

  it('follows changes from the server without replacing what is being typed', async () => {
    await open({ configured: true, username: 'demo-user' })
    type('Port', '9000')
    current = { ...current, enabled: true, running: true, urls: ['http://127.0.0.1:7681'] }
    await act(async () => tauri.listeners.get('omniterm://web-access-changed')?.())
    await screen.findByText('http://127.0.0.1:7681')
    expect(field('Port')).toHaveValue('9000')
  })

  it('offers to try again when the status cannot be read', async () => {
    failures.web_access_status = 'backend is starting'
    render(<WebAccessSettings />)
    expect(await screen.findByRole('alert')).toHaveTextContent('backend is starting')
    failures = {}
    current = webStatus()
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }))
    expect(await screen.findByRole('switch', { name: 'Web Access' })).toBeInTheDocument()
  })

  it('refuses a status in another shape', async () => {
    tauri.invoke.mockImplementation(() => Promise.resolve({ running: 'yes' }))
    render(<WebAccessSettings />)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
  })

  it('uses no native title attributes', async () => {
    const view = await open({ enabled: true, running: true, configured: true, urls: ['http://127.0.0.1:7681'] })
    expect(view.container.querySelector('[title]')).toBeNull()
  })
})
