/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { attachBrowserFiles, MAX_UPLOAD_BYTES, uploadFile } from '../../ide/features/agents/browserFiles'
import { providerOptions } from '../../ide/features/agents/providerOptions'
import { refactorBackend, tauriRefactorBackend } from '../../ide/features/project-tree/fileRefactor'
import { canRevealInFileManager } from '../../ide/platform/fileManager'
import { installLongPress, LONG_PRESS_MS } from '../longPress'
import { installViewportHeight, VIEWPORT_HEIGHT } from '../viewport'
import { confirmingWebAccess } from '../webPluginSource'
import { parseWebSettings } from '../webSettings'
import { asBrowser } from './asBrowser'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), confirm: vi.fn() }))

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: mocks.invoke,
  isTauri: () => true,
}))
vi.mock('../../ide/platform/ipc', async (original) => ({
  ...(await original<typeof import('../../ide/platform/ipc')>()),
  isTauri: () => true,
}))
vi.mock('../../ide/workbench/messages', () => ({ confirm: mocks.confirm }))

let leave = () => {}

beforeEach(() => {
  mocks.invoke.mockReset().mockResolvedValue('/attachments/notes.txt')
  mocks.confirm.mockReset()
})

afterEach(() => {
  leave()
  leave = () => {}
  vi.useRealTimers()
})

const sized = (name: string, size: number, type = 'text/plain') => {
  const file = new File(['hi'], name, { type })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

describe('upload', () => {
  it('sends a file as base64 under its name', async () => {
    expect(await uploadFile(new File(['hi'], 'notes.txt'))).toBe('/attachments/notes.txt')
    expect(mocks.invoke).toHaveBeenCalledWith('web_upload', { name: 'notes.txt', data: 'aGk=' })
  })

  it('refuses a file over 20 MiB without sending it', async () => {
    await expect(uploadFile(sized('big.bin', MAX_UPLOAD_BYTES + 1))).rejects.toThrow('over 20 MiB')
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('keeps small images as images, uploads the rest and names what failed', async () => {
    const to = { image: vi.fn(), paths: vi.fn(), failed: vi.fn() }
    const picture = sized('a.png', 10, 'image/png')
    const files = [picture, new File(['hi'], 'notes.txt'), sized('big.bin', MAX_UPLOAD_BYTES + 1)]
    await attachBrowserFiles(files, 1024, to)
    expect(to.image).toHaveBeenCalledWith(picture)
    expect(to.paths).toHaveBeenCalledWith(['/attachments/notes.txt'])
    expect(to.failed).toHaveBeenCalledWith('big.bin', expect.stringContaining('20 MiB'))
  })
})

describe('switching plugins', () => {
  const api = () => ({
    list: vi.fn(async () => []),
    setEnabled: vi.fn(async () => {}),
    builtinIds: vi.fn(async () => []),
    onChanged: () => () => {},
  })

  it('asks before Web Access is switched off, and keeps it on when refused', async () => {
    const backend = api()
    mocks.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const asking = confirmingWebAccess(backend)
    await asking.setEnabled('omniterm.web-access', false)
    expect(backend.setEnabled).not.toHaveBeenCalled()
    expect(mocks.confirm.mock.calls[0][0].message).toContain('disconnects this browser')
    await asking.setEnabled('omniterm.web-access', false)
    expect(backend.setEnabled).toHaveBeenCalledWith('omniterm.web-access', false)
  })

  it('switches everything else without a question', async () => {
    const backend = api()
    const asking = confirmingWebAccess(backend)
    await asking.setEnabled('omniterm.other', false)
    await asking.setEnabled('omniterm.web-access', true)
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(backend.setEnabled).toHaveBeenCalledTimes(2)
  })
})

describe('what a browser may not do is not offered', () => {
  const tx = ((text: string) => text) as never

  it('hides installing agents, revealing files and refactoring', () => {
    expect(providerOptions([], tx, () => '').map((o) => o.value)).toContain('__addAgent__')
    expect(canRevealInFileManager(null)).toBe(true)
    expect(refactorBackend()).toBe(tauriRefactorBackend)
    leave = asBrowser([])
    expect(providerOptions([], tx, () => '').map((o) => o.value)).not.toContain('__addAgent__')
    expect(canRevealInFileManager(null)).toBe(false)
    expect(refactorBackend()).not.toBe(tauriRefactorBackend)
  })
})

describe('a finger', () => {
  const touch = (type: string, target: Element, x = 5, y = 5) => {
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] })
    target.dispatchEvent(event)
    return event
  }

  it('opens the context menu by holding still, not by scrolling', () => {
    vi.useFakeTimers()
    const row = document.body.appendChild(document.createElement('div'))
    const menu = vi.fn()
    row.addEventListener('contextmenu', menu)
    const stop = installLongPress()
    touch('touchstart', row)
    touch('touchmove', row, 5, 60)
    vi.advanceTimersByTime(LONG_PRESS_MS)
    expect(menu).not.toHaveBeenCalled()
    touch('touchstart', row)
    vi.advanceTimersByTime(LONG_PRESS_MS)
    expect(menu).toHaveBeenCalledTimes(1)
    expect(touch('touchend', row).defaultPrevented).toBe(true)
    stop()
    row.remove()
  })

  it('keeps the page above the on-screen keyboard', () => {
    const view = Object.assign(new EventTarget(), { height: 800, scale: 1 })
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const stop = installViewportHeight(view as unknown as VisualViewport)
    const height = () => document.documentElement.style.getPropertyValue(VIEWPORT_HEIGHT)
    expect(height()).toBe('800px')
    view.height = 460.4
    view.dispatchEvent(new Event('resize'))
    expect(height()).toBe('460px')
    Object.assign(view, { height: 200, scale: 2 })
    view.dispatchEvent(new Event('resize'))
    expect(height()).toBe('460px')
    stop()
    expect(height()).toBe('')
  })
})

it('takes only well-formed settings', () => {
  expect(parseWebSettings({ fontSize: 15, themeId: 'x', darkMode: true, secret: 'no' })).toEqual(
    { fontSize: 15, themeId: 'x', darkMode: true, terminalLook: undefined },
  )
  expect(parseWebSettings({ fontSize: 900, themeId: 3 })).toEqual(
    { fontSize: undefined, themeId: undefined, darkMode: undefined, terminalLook: undefined },
  )
  expect(parseWebSettings(null)).toEqual({})
})
