/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { testPassword, webStatus } from '../../../features/web-access/__tests__/webAccessFake'
import { StripeItems } from '../../../ide/workbench/toolwindows/stripeItems'
import { useContributions, useSettingsPages } from '../../../ide/workbench/contributions'
import { OmniTermPluginDetails } from '../../plugins/OmniTermPluginDetails'
import { registerOmniTermSettingsPages } from '../../settings/registerOmniTermSettingsPages'
import { DEFERRED_WORKBENCH_STEPS } from '../../activateWorkbenchFeatures'
import { registerWebAccess } from '../registerWebAccess'
import { WebAccessStatusItem } from '../WebAccessStatusItem'
import { WebAccessStripeButton } from '../WebAccessStripeButton'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  openSettingsWindow: vi.fn(),
  executeAction: vi.fn(),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'main' }) }))
vi.mock('../../settings/openSettingsWindow', () => ({ openSettingsWindow: mocks.openSettingsWindow }))
vi.mock('../../../ide/platform/actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../ide/platform/actions')>()),
  executeAction: mocks.executeAction,
}))
vi.mock('../../settings/OmniTermPages', () => ({
  BuiltinPluginsPage: ({ openPage }: { openPage: (page: string) => void }) => (
    <button type="button" onClick={() => openPage(PAGE)}>open page</button>
  ),
}))

const PAGE = 'general.webAccess'
const serveToBrowser = () => {
  const meta = document.createElement('meta')
  meta.name = 'omniterm-web'
  document.head.append(meta)
}

beforeEach(() => {
  mocks.invoke.mockReset().mockResolvedValue(webStatus())
  mocks.listen.mockReset().mockResolvedValue(() => {})
  mocks.openSettingsWindow.mockClear()
  useSettingsPages.setState({ pages: new Map() })
  useContributions.setState({ statusItems: new Map() })
  ;(window as unknown as { omnitermAPI: unknown }).omnitermAPI = {
    agentQuota: { info: () => Promise.resolve(false) },
    alwaysAwake: { info: () => Promise.resolve(false) },
    plugin: { onChanged: () => () => {} },
  }
})
afterEach(() => {
  cleanup()
  document.head.querySelector('meta[name="omniterm-web"]')?.remove()
})

describe('Web Access registration', () => {
  it('loads once the workbench is idle', () => {
    expect(DEFERRED_WORKBENCH_STEPS.map(([name]) => name)).toContain('web-access')
  })

  it('adds the status bar item and the launch hook, and removes both', () => {
    const stop = registerWebAccess()
    expect([...useContributions.getState().statusItems.keys()]).toContain('omniterm.webAccess')
    expect(mocks.listen).toHaveBeenCalledWith('omniterm://web-launch-terminal', expect.any(Function))
    stop()
    expect([...useContributions.getState().statusItems.keys()]).not.toContain('omniterm.webAccess')
  })

  it('has its settings page while the feature is off', () => {
    const stop = registerOmniTermSettingsPages()
    expect(useSettingsPages.getState().pages.get(PAGE)).toMatchObject({ title: 'Web Access' })
    stop()
    expect(useSettingsPages.getState().pages.has(PAGE)).toBe(false)
  })

  it('neither appears nor listens in the browser', () => {
    serveToBrowser()
    registerWebAccess()()
    const stop = registerOmniTermSettingsPages()
    expect(useContributions.getState().statusItems.size).toBe(0)
    expect(useSettingsPages.getState().pages.has(PAGE)).toBe(false)
    expect(mocks.listen).not.toHaveBeenCalled()
    stop()
  })
})

describe('WebAccessStripeButton', () => {
  it('is on the right stripe only, while the feature is on', async () => {
    const stop = registerWebAccess()
    mocks.invoke.mockResolvedValue(webStatus({ enabled: true, running: true }))
    const { rerender } = render(<StripeItems side="right" />)
    const button = await screen.findByRole('button', { name: 'Web Access' })
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(button).not.toHaveAttribute('title')
    expect(button.querySelector('.omt-stripe-button-dot')).toBeNull()
    fireEvent.click(button)
    expect(mocks.openSettingsWindow).toHaveBeenCalledWith(PAGE)
    rerender(<StripeItems side="left" />)
    expect(screen.queryByRole('button', { name: 'Web Access' })).toBeNull()
    act(stop)
    rerender(<StripeItems side="right" />)
    expect(screen.queryByRole('button', { name: 'Web Access' })).toBeNull()
  })

  it('marks a connected device, and hides while the feature is off', async () => {
    const client = { label: 'web-main-1', address: '192.0.2.10', since: 1 }
    mocks.invoke.mockResolvedValue(webStatus({ enabled: true, running: true, clients: [client] }))
    const on = render(<WebAccessStripeButton side="right" />)
    expect((await screen.findByRole('button', { name: 'Web Access' })).querySelector('.omt-stripe-button-dot')).not.toBeNull()
    on.unmount()
    mocks.invoke.mockClear().mockResolvedValue(webStatus())
    const off = render(<WebAccessStripeButton side="right" />)
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalled())
    expect(off.container).toBeEmptyDOMElement()
  })
})

describe('WebAccessStatusItem', () => {
  it('is absent while the server does not run', async () => {
    const view = render(<WebAccessStatusItem />)
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalled())
    expect(view.container).toBeEmptyDOMElement()
  })

  it('shows the number of connected devices and opens the settings page', async () => {
    const client = { label: 'web-main-1', address: '192.0.2.10', since: 1 }
    mocks.invoke.mockResolvedValue(webStatus({ enabled: true, running: true, clients: [client, client] }))
    render(<WebAccessStatusItem />)
    const item = await screen.findByRole('button', { name: /Connected devices: 2/ })
    expect(item).toHaveTextContent('2')
    expect(item).not.toHaveAttribute('title')
    fireEvent.click(item)
    expect(mocks.openSettingsWindow).toHaveBeenCalledWith(PAGE)
  })

  it('stays hidden when the status cannot be read', async () => {
    mocks.invoke.mockRejectedValue(testPassword())
    const view = render(<WebAccessStatusItem />)
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalled())
    expect(view.container).toBeEmptyDOMElement()
  })
})

describe('Web Access in the Plugins dialog', () => {
  it('leaves the dialog for the settings page', async () => {
    render(<OmniTermPluginDetails id="omniterm.web-access" />)
    fireEvent.click(await screen.findByRole('button', { name: 'open page' }))
    expect(mocks.executeAction).toHaveBeenCalledWith('file.settings', PAGE)
  })
})
