// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { addWebMeta, FakeSocket } from './fakeServer'

afterEach(() => {
  document.head.innerHTML = ''
  document.documentElement.className = ''
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__')
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('boot', () => {
  it('leaves the desktop app as it is without the meta tag', async () => {
    FakeSocket.instances = []
    vi.stubGlobal('WebSocket', FakeSocket)
    const tauri = { invoke: vi.fn() }
    Object.assign(window, { __TAURI_INTERNALS__: tauri })
    document.documentElement.classList.add('win-window')
    await import('../boot')
    const { isWeb, webSupports } = await import('../webMode')
    expect((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__).toBe(tauri)
    expect(Object.keys(tauri)).toEqual(['invoke'])
    expect('__TAURI_OS_PLUGIN_INTERNALS__' in window).toBe(false)
    expect(document.documentElement.className).toBe('win-window')
    expect(FakeSocket.instances).toEqual([])
    expect(isWeb()).toBe(false)
    expect(webSupports('anything')).toBe(true)
  })

  it('installs the stand-in and connects when the page carries the meta tag', async () => {
    FakeSocket.instances = []
    vi.stubGlobal('WebSocket', FakeSocket)
    addWebMeta()
    document.documentElement.classList.add('win-window')
    await import('../boot')
    expect('__TAURI_INTERNALS__' in window).toBe(true)
    expect(document.documentElement.className).toBe('')
    expect(FakeSocket.instances.map((socket) => socket.url)).toEqual([`ws://${window.location.host}/ws`])
  })
})
