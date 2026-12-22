import { vi } from 'vitest'

import { installWebMode } from '../internals'
import { webConnection } from '../webMode'

import { addWebMeta, FakeSocket } from './fakeServer'

export function startWeb() {
  FakeSocket.instances = []
  addWebMeta()
  webConnection.setState({ state: 'connecting', label: 'web-main', commands: [] })
  const navigate = vi.fn()
  const request = vi.fn(async (_url: string, _init?: RequestInit) => ({ status: 200, ok: true, type: 'basic' }) as Response)
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const dispose = installWebMode({
    createSocket: (url) => new FakeSocket(url) as unknown as WebSocket,
    navigate,
    request: request as unknown as typeof fetch,
  })
  const stop = () => {
    dispose()
    open.mockRestore()
    document.head.innerHTML = ''
  }
  return { navigate, request, open, stop, socket: () => FakeSocket.latest() }
}

export const setVisibility = (value: 'visible' | 'hidden'): void => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value })
  document.dispatchEvent(new Event('visibilitychange'))
}
