/** A WebSocket stand-in the tests drive as the Web Access server would. */
export class FakeSocket {
  static instances: FakeSocket[] = []
  static latest(): FakeSocket {
    const socket = FakeSocket.instances.at(-1)
    if (!socket) throw new Error('no socket was opened')
    return socket
  }

  readonly url: string
  binaryType = 'blob'
  closed = false
  sent: Array<Record<string, unknown>> = []
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null

  constructor(url: string) {
    this.url = url
    FakeSocket.instances.push(this)
  }

  send(text: string): void {
    this.sent.push(JSON.parse(text) as Record<string, unknown>)
  }

  close(): void {
    this.closed = true
  }

  receive(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) })
  }

  hello(label = 'web-main-1', commands: string[] = ['echo'], os = 'linux'): void {
    this.receive({ t: 'hello', label, version: '9.9.9', os, commands })
  }

  frame(channel: number, bytes: number[]): void {
    const buffer = new ArrayBuffer(4 + bytes.length)
    new DataView(buffer).setUint32(0, channel, true)
    new Uint8Array(buffer, 4).set(bytes)
    this.onmessage?.({ data: buffer })
  }

  drop(code = 1006): void {
    this.closed = true
    this.onclose?.({ code })
  }

  invokes(): Array<Record<string, unknown>> {
    return this.sent.filter((message) => message.t === 'invoke')
  }
}

export const addWebMeta = (): void => {
  const meta = document.createElement('meta')
  meta.name = 'omniterm-web'
  meta.content = '1'
  document.head.appendChild(meta)
}
