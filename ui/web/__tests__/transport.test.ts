// @vitest-environment jsdom
import { Channel, invoke } from '@tauri-apps/api/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { onReconnected, setUnsavedCheck, signOut, WebDisconnectedError, webConnection, webSupports } from '../webMode'

import { FakeSocket } from './fakeServer'
import { setVisibility, startWeb } from './harness'

let web: ReturnType<typeof startWeb>

beforeEach(() => {
  vi.useFakeTimers()
  web = startWeb()
})

afterEach(() => {
  web.stop()
  vi.useRealTimers()
})

describe('invoke', () => {
  it('waits for hello, then sends the wire message and resolves with ok', async () => {
    const result = invoke('echo', { text: 'hi' })
    expect(web.socket().url).toBe(`ws://${window.location.host}/ws`)
    expect(web.socket().sent).toEqual([])
    web.socket().hello()
    const [sent] = web.socket().invokes()
    expect(sent).toEqual({ t: 'invoke', id: expect.any(Number), cmd: 'echo', args: { text: 'hi' } })
    web.socket().receive({ t: 'result', id: sent.id, ok: 'hi' })
    await expect(result).resolves.toBe('hi')
  })

  it('rejects with the server error value as sent', async () => {
    web.socket().hello()
    const result = invoke('nope')
    const [sent] = web.socket().invokes()
    web.socket().receive({ t: 'result', id: sent.id, err: { kind: 'forbidden', message: 'no' } })
    await expect(result).rejects.toEqual({ kind: 'forbidden', message: 'no' })
  })

  it('turns Channel arguments into $channel and bytes into arrays, leaving look-alike text alone', () => {
    web.socket().hello()
    const channel = new Channel<string>()
    void invoke('echo', { channel, nested: [channel], data: new Uint8Array([1, 2]), text: '__CHANNEL__:7' }).catch(() => {})
    expect(web.socket().invokes()[0].args).toEqual({
      channel: { $channel: channel.id },
      nested: [{ $channel: channel.id }],
      data: [1, 2],
      text: '__CHANNEL__:7',
    })
  })

  it('refuses a raw-body call, which the protocol cannot carry', async () => {
    web.socket().hello()
    await expect(invoke('save_attachment', new Uint8Array([1]))).rejects.toThrow('browser')
    expect(web.socket().invokes()).toEqual([])
  })
})

describe('channels', () => {
  it('delivers JSON and binary frames to Channel.onmessage in arrival order', () => {
    web.socket().hello()
    const seen: unknown[] = []
    const channel = new Channel<unknown>((message) => seen.push(message))
    web.socket().receive({ t: 'channel', id: channel.id, data: 'first' })
    web.socket().frame(channel.id, [104, 105])
    web.socket().receive({ t: 'channel', id: channel.id, data: { n: 3 } })
    expect(web.socket().binaryType).toBe('arraybuffer')
    expect(seen).toHaveLength(3)
    expect(seen[0]).toBe('first')
    expect(Array.from(new Uint8Array(seen[1] as ArrayBuffer))).toEqual([104, 105])
    expect(seen[2]).toEqual({ n: 3 })
  })

  it('keeps a reused channel counting across a reconnect', () => {
    web.socket().hello()
    const seen: unknown[] = []
    const channel = new Channel<string>((message) => seen.push(message))
    web.socket().receive({ t: 'channel', id: channel.id, data: 'a' })
    web.socket().drop()
    vi.advanceTimersByTime(500)
    web.socket().hello('web-main-2')
    web.socket().receive({ t: 'channel', id: channel.id, data: 'b' })
    expect(seen).toEqual(['a', 'b'])
  })

  it('ignores frames from a replaced socket', () => {
    web.socket().hello()
    const seen: unknown[] = []
    const channel = new Channel<string>((message) => seen.push(message))
    const old = web.socket()
    old.drop()
    vi.advanceTimersByTime(500)
    old.receive({ t: 'channel', id: channel.id, data: 'late' })
    expect(seen).toEqual([])
  })
})

describe('reconnect', () => {
  it('rejects pending calls with a recognisable error', async () => {
    web.socket().hello()
    const result = invoke('echo')
    web.socket().drop()
    await expect(result).rejects.toBeInstanceOf(WebDisconnectedError)
    await expect(result).rejects.toMatchObject({ kind: 'disconnected' })
    expect(webConnection.getState().state).toBe('closed')
  })

  it('holds calls made while reconnecting and sends them on the new socket', async () => {
    web.socket().hello()
    web.socket().drop()
    const result = invoke('echo', { text: 'later' })
    vi.advanceTimersByTime(500)
    web.socket().hello('web-main-2')
    const [sent] = web.socket().invokes()
    web.socket().receive({ t: 'result', id: sent.id, ok: 1 })
    await expect(result).resolves.toBe(1)
  })

  it('gives up on a held call after 15 s', async () => {
    web.socket().hello()
    web.socket().drop()
    const result = invoke('echo')
    const rejected = expect(result).rejects.toBeInstanceOf(WebDisconnectedError)
    await vi.advanceTimersByTimeAsync(15_000)
    await rejected
    web.socket().hello()
    expect(web.socket().invokes()).toEqual([])
  })

  it('keeps calls made before the first hello waiting past 15 s', async () => {
    const result = invoke('echo')
    await vi.advanceTimersByTimeAsync(60_000)
    web.socket().hello()
    const [sent] = web.socket().invokes()
    web.socket().receive({ t: 'result', id: sent.id, ok: true })
    await expect(result).resolves.toBe(true)
  })

  it('backs off from 0.5 s to at most 15 s', () => {
    web.socket().hello()
    for (const delay of [500, 1000, 2000, 4000, 8000, 15_000, 15_000]) {
      const count = FakeSocket.instances.length
      web.socket().drop()
      vi.advanceTimersByTime(delay - 1)
      expect(FakeSocket.instances).toHaveLength(count)
      vi.advanceTimersByTime(1)
      expect(FakeSocket.instances).toHaveLength(count + 1)
    }
  })

  it('runs onReconnected after the new hello only, until removed', () => {
    const calls: string[] = []
    const off = onReconnected(() => calls.push(webConnection.getState().label))
    web.socket().hello('web-main-1')
    expect(calls).toEqual([])
    web.socket().drop()
    vi.advanceTimersByTime(500)
    expect(calls).toEqual([])
    web.socket().hello('web-main-2')
    expect(calls).toEqual(['web-main-2'])
    off()
    web.socket().drop()
    vi.advanceTimersByTime(500)
    web.socket().hello('web-main-3')
    expect(calls).toEqual(['web-main-2'])
  })

  it('reconnects at once when the page becomes visible or the network returns', () => {
    web.socket().hello()
    web.socket().drop()
    setVisibility('visible')
    expect(FakeSocket.instances).toHaveLength(2)
    web.socket().drop()
    window.dispatchEvent(new Event('online'))
    expect(FakeSocket.instances).toHaveLength(3)
  })

  it('pings on wake and replaces a socket that does not answer within 5 s', async () => {
    web.socket().hello()
    const first = web.socket()
    const pending = invoke('echo')
    const rejected = expect(pending).rejects.toBeInstanceOf(WebDisconnectedError)
    setVisibility('visible')
    expect(first.sent.at(-1)).toEqual({ t: 'ping' })
    await vi.advanceTimersByTimeAsync(5000)
    await rejected
    expect(first.closed).toBe(true)
    expect(FakeSocket.instances).toHaveLength(2)
  })

  it('keeps the socket when the pong arrives, and does not ping a hidden page', () => {
    web.socket().hello()
    setVisibility('hidden')
    expect(web.socket().sent).toEqual([])
    setVisibility('visible')
    web.socket().receive({ t: 'pong' })
    vi.advanceTimersByTime(10_000)
    expect(FakeSocket.instances).toHaveLength(1)
  })
})

describe('signed out and switched off', () => {
  it('goes to /login on close 4401 and does not reconnect', async () => {
    web.socket().hello()
    const result = invoke('echo')
    web.socket().drop(4401)
    await expect(result).rejects.toBeInstanceOf(WebDisconnectedError)
    expect(web.navigate).toHaveBeenCalledWith('/login')
    expect(webConnection.getState().state).toBe('signedOut')
    vi.advanceTimersByTime(60_000)
    setVisibility('visible')
    expect(FakeSocket.instances).toHaveLength(1)
    await expect(invoke('echo')).rejects.toBeInstanceOf(WebDisconnectedError)
  })

  it('stays on the page while it holds edits the desktop may not have', () => {
    const remove = setUnsavedCheck(() => true)
    web.socket().hello()
    web.socket().drop(4401)
    expect(webConnection.getState().state).toBe('signedOut')
    expect(web.navigate).not.toHaveBeenCalled()
    remove()
  })

  it('stays off after close 4403', () => {
    web.socket().hello()
    web.socket().drop(4403)
    vi.advanceTimersByTime(60_000)
    window.dispatchEvent(new Event('online'))
    expect(webConnection.getState().state).toBe('off')
    expect(FakeSocket.instances).toHaveLength(1)
    expect(web.navigate).not.toHaveBeenCalled()
  })

  it('finds an ended session when a new socket is refused', async () => {
    web.socket().hello()
    web.request.mockResolvedValue({ status: 0, ok: false, type: 'opaqueredirect' } as Response)
    web.socket().drop()
    vi.advanceTimersByTime(500)
    expect(web.request).not.toHaveBeenCalled()
    web.socket().drop()
    await vi.advanceTimersByTimeAsync(0)
    expect(web.request).toHaveBeenCalledWith('/', expect.objectContaining({ redirect: 'manual' }))
    expect(web.navigate).toHaveBeenCalledWith('/login')
    expect(webConnection.getState().state).toBe('signedOut')
  })

  it('keeps retrying while the server cannot be reached', async () => {
    web.request.mockRejectedValue(new TypeError('offline'))
    web.socket().drop()
    await vi.advanceTimersByTimeAsync(500)
    expect(FakeSocket.instances).toHaveLength(2)
    expect(web.navigate).not.toHaveBeenCalled()
  })

  it('signOut posts /logout, closes the socket and goes to /login', async () => {
    web.socket().hello()
    await signOut()
    expect(web.request).toHaveBeenCalledWith('/logout', expect.objectContaining({ method: 'POST' }))
    expect(web.socket().closed).toBe(true)
    expect(web.navigate).toHaveBeenCalledWith('/login')
    expect(webConnection.getState().state).toBe('signedOut')
  })

  it('signOut reports a refused logout and stays signed in', async () => {
    web.socket().hello()
    web.request.mockResolvedValue({ status: 403, ok: false, type: 'basic' } as Response)
    await expect(signOut()).rejects.toThrow()
    expect(webConnection.getState().state).toBe('open')
    expect(web.navigate).not.toHaveBeenCalled()
  })
})

describe('hello', () => {
  it('publishes label and commands', () => {
    expect(webSupports('echo')).toBe(false)
    web.socket().hello('web-main-4', ['echo'])
    expect(webConnection.getState()).toMatchObject({ state: 'open', label: 'web-main-4', commands: ['echo'] })
    expect(webSupports('echo')).toBe(true)
    expect(webSupports('open_terminal')).toBe(false)
  })

  it('ignores messages that are not the protocol', () => {
    web.socket().onmessage?.({ data: 'not json' })
    web.socket().onmessage?.({ data: new ArrayBuffer(2) })
    web.socket().receive({ t: 'hello', label: 5 })
    web.socket().receive(null)
    expect(webConnection.getState().state).toBe('connecting')
  })
})
