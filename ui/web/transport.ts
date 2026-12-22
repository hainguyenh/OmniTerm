/**
 * The one WebSocket to the Web Access server: it sends calls, hands channel data and events to the
 * stand-in, and reconnects. A browser cannot tell why an upgrade failed, or that a socket died while
 * a phone slept, so both are checked here.
 */
import { diag } from '../diag'
import { tx } from '../ide/platform/i18n'

import {
  CLOSE_SIGNED_OUT,
  CLOSE_SWITCHED_OFF,
  exceedsMessageLimit,
  parseBinaryFrame,
  parseServerMessage,
  serializeInvoke,
  type Hello,
} from './protocol'
import { holdsUnsavedEdits, runReconnected, WebDisconnectedError, webConnection } from './webMode'

const FIRST_RETRY_MS = 500
const LAST_RETRY_MS = 15_000
const HELD_CALL_MS = 15_000
const PONG_MS = 5000

export interface TransportEnvironment {
  createSocket: (url: string) => WebSocket
  navigate: (url: string) => void
  request: typeof fetch
}

export interface TransportHooks {
  channel: (id: number, data: unknown) => void
  event: (name: string, payload: unknown) => void
  hello: (hello: Hello) => void
}

interface Call {
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
}

interface HeldCall extends Call {
  id: number
  text: string
  timer?: ReturnType<typeof setTimeout>
}

const lost = () => new WebDisconnectedError(tx('The connection to OmniTerm was lost.'))

export class Transport {
  private socket: WebSocket | null = null
  private ready = false
  private openedBefore = false
  private ended: 'signedOut' | 'off' | null = null
  private attempts = 0
  private nextId = 1
  private startedAt = 0
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private pongTimer: ReturnType<typeof setTimeout> | undefined
  private held: HeldCall[] = []
  private readonly pending = new Map<number, Call>()

  constructor(
    private readonly url: string,
    private readonly hooks: TransportHooks,
    private readonly environment: TransportEnvironment,
  ) {}

  start(): void {
    document.addEventListener('visibilitychange', this.onVisible)
    window.addEventListener('online', this.wake)
    this.connect()
  }

  dispose(): void {
    this.end('off')
    document.removeEventListener('visibilitychange', this.onVisible)
    window.removeEventListener('online', this.wake)
  }

  invoke(command: string, args: unknown): Promise<unknown> {
    if (this.ended) return Promise.reject(lost())
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      // Serialized now: the caller may change `args` while the call waits.
      const text = serializeInvoke(id, command, args)
      if (exceedsMessageLimit(text)) {
        reject(new Error(tx('This is too large to send to OmniTerm.')))
      } else if (this.ready) {
        this.send(id, text, { resolve, reject })
      } else {
        const call: HeldCall = { id, text, resolve, reject }
        // Only a reconnect has a deadline: the first connection is waited for as long as it takes.
        if (this.openedBefore) call.timer = setTimeout(() => this.expire(call), HELD_CALL_MS)
        this.held.push(call)
      }
    })
  }

  async signOut(): Promise<void> {
    const response = await this.environment.request('/logout', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'manual',
    })
    const done = response.ok || response.type === 'opaqueredirect' || response.status === 401
    if (!done) throw new Error(tx('Signing out did not work. Try again.'))
    this.leave()
  }

  private send(id: number, text: string, call: Call): void {
    this.pending.set(id, call)
    this.socket?.send(text)
  }

  private expire(call: HeldCall): void {
    this.held = this.held.filter((other) => other !== call)
    call.reject(lost())
  }

  private readonly connect = (): void => {
    clearTimeout(this.retryTimer)
    if (this.ended) return
    webConnection.setState({ state: 'connecting' })
    this.startedAt = Date.now()
    try {
      const socket = this.environment.createSocket(this.url)
      socket.binaryType = 'arraybuffer'
      socket.onmessage = (event) => {
        if (socket === this.socket) this.receive(event.data)
      }
      socket.onclose = (event) => {
        if (socket === this.socket) this.closed(event.code)
      }
      this.socket = socket
    } catch (error) {
      diag.warn('[web] could not open the socket', error)
      this.closed(1006)
    }
  }

  private closed(code: number): void {
    const wasReady = this.ready
    this.drop()
    if (code === CLOSE_SIGNED_OUT) return this.leave()
    if (code === CLOSE_SWITCHED_OFF) return this.end('off')
    webConnection.setState({ state: 'closed' })
    const delay = Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** this.attempts)
    this.attempts += 1
    this.retryTimer = setTimeout(this.connect, delay)
    if (!wasReady) void this.checkSession()
  }

  /** Forgets the socket and fails what was sent on it. */
  private drop(): void {
    this.socket = null
    this.ready = false
    clearTimeout(this.pongTimer)
    this.pongTimer = undefined
    const calls = [...this.pending.values()]
    this.pending.clear()
    for (const call of calls) call.reject(lost())
  }

  private end(state: 'signedOut' | 'off'): void {
    if (this.ended) return
    this.ended = state
    clearTimeout(this.retryTimer)
    const socket = this.socket
    this.drop()
    socket?.close()
    const held = this.held
    this.held = []
    for (const call of held) {
      clearTimeout(call.timer)
      call.reject(lost())
    }
    webConnection.setState({ state })
  }

  private leave(): void {
    if (this.ended) return
    this.end('signedOut')
    // The page is the only place these edits are left: the user copies them, then signs in again.
    if (holdsUnsavedEdits()) return
    this.environment.navigate('/login')
  }

  /** A refused upgrade looks like a network error, so ask over HTTP whether the session still holds. */
  private async checkSession(): Promise<void> {
    try {
      const response = await this.environment.request('/', {
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'manual',
      })
      if (!this.ready && (response.type === 'opaqueredirect' || response.status === 401)) this.leave()
    } catch {
      // The server cannot be reached; the retry timer is already running.
    }
  }

  private readonly onVisible = (): void => {
    if (document.visibilityState === 'visible') this.wake()
  }

  private readonly wake = (): void => {
    if (this.ended) return
    if (!this.socket) {
      this.attempts = 0
      this.connect()
    } else if (this.ready) {
      if (this.pongTimer !== undefined) return
      this.socket.send(JSON.stringify({ t: 'ping' }))
      this.pongTimer = setTimeout(this.replace, PONG_MS)
    } else if (Date.now() - this.startedAt >= PONG_MS) {
      this.replace()
    }
  }

  /** A dead socket may not report its close for minutes, so it is abandoned, not waited for. */
  private readonly replace = (): void => {
    const socket = this.socket
    this.drop()
    socket?.close()
    this.attempts = 0
    webConnection.setState({ state: 'closed' })
    this.connect()
  }

  private receive(data: unknown): void {
    if (data instanceof ArrayBuffer) {
      const frame = parseBinaryFrame(data)
      if (frame) this.hooks.channel(frame.id, frame.data)
      return
    }
    const message = typeof data === 'string' ? parseServerMessage(data) : null
    if (!message) {
      diag.warn('[web] ignored a message that is not part of the protocol')
    } else if (message.t === 'hello') {
      this.opened(message)
    } else if (message.t === 'channel') {
      this.hooks.channel(message.id, message.data)
    } else if (message.t === 'event') {
      this.hooks.event(message.name, message.payload)
    } else if (message.t === 'pong') {
      clearTimeout(this.pongTimer)
      this.pongTimer = undefined
    } else {
      const call = this.pending.get(message.id)
      this.pending.delete(message.id)
      if ('err' in message) call?.reject(message.err)
      else call?.resolve(message.ok)
    }
  }

  private opened(hello: Hello): void {
    if (this.ready) return
    const again = this.openedBefore
    this.ready = true
    this.openedBefore = true
    this.attempts = 0
    this.hooks.hello(hello)
    webConnection.setState({ state: 'open', label: hello.label, commands: hello.commands })
    // Subscriptions first, so that held calls find what they act on.
    if (again) runReconnected()
    const held = this.held
    this.held = []
    for (const call of held) {
      clearTimeout(call.timer)
      this.send(call.id, call.text, call)
    }
  }
}
