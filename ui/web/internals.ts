/**
 * The stand-in for what Tauri injects into its webview, so `@tauri-apps/api` and everything built on
 * it run in a browser: callbacks and channels live here, calls go to the transport or are answered
 * by the page.
 */
import { diag } from '../diag'

import { createEventHub } from './events'
import { inputChunks } from './inputChunks'
import { createLocalCommands, unavailable } from './localCommands'
import type { Hello } from './protocol'
import { Transport, type TransportEnvironment } from './transport'
import { setSignOutHandler, WEB_DEFAULT_LABEL, webConnection } from './webMode'

const GLOBALS = ['__TAURI_INTERNALS__', '__TAURI_EVENT_PLUGIN_INTERNALS__', '__TAURI_OS_PLUGIN_INTERNALS__'] as const

/** Before `hello` only the browser's own system is known; keyboard handling starts from it. */
function browserOs(): string {
  const agent = navigator.userAgent
  if (/Android/i.test(agent)) return 'linux'
  if (/iPhone|iPad|Mac/i.test(agent)) return 'macos'
  return /Windows/i.test(agent) ? 'windows' : 'linux'
}

const osInternals = (os: string) => ({
  platform: os,
  os_type: os,
  family: os === 'windows' ? 'windows' : 'unix',
  arch: '',
  version: '',
  eol: os === 'windows' ? '\r\n' : '\n',
  exe_extension: os === 'windows' ? 'exe' : '',
})

const socketUrl = (): string =>
  `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`

/** Installs the stand-in and connects. Returns the uninstaller (for tests). */
export function installWebMode(environment: Partial<TransportEnvironment> = {}): () => void {
  const callbacks = new Map<number, (data: unknown) => unknown>()
  // Tauri's Channel orders its messages by index; one socket keeps them in order, so count here.
  const channelIndexes = new Map<number, number>()
  let nextCallback = 1

  const unregisterCallback = (id: number) => {
    callbacks.delete(id)
    channelIndexes.delete(id)
  }
  const transformCallback = (callback?: (data: unknown) => unknown, once = false) => {
    const id = nextCallback++
    callbacks.set(id, (data) => {
      if (once) unregisterCallback(id)
      return callback?.(data)
    })
    return id
  }
  const runCallback = (id: number, data: unknown) => {
    callbacks.get(id)?.(data)
  }

  const labels = new Set([WEB_DEFAULT_LABEL])
  const events = createEventHub({
    run: runCallback,
    release: unregisterCallback,
    isOwnLabel: (label) => labels.has(label),
  })
  const metadata = {
    currentWindow: { label: WEB_DEFAULT_LABEL },
    currentWebview: { label: WEB_DEFAULT_LABEL, windowLabel: WEB_DEFAULT_LABEL },
  }
  let version = ''
  const target = window as unknown as Record<string, unknown>
  const os = osInternals(browserOs())
  const separator = () => (os.platform === 'windows' ? '\\' : '/')

  const onHello = (hello: Hello) => {
    version = hello.version
    labels.add(hello.label)
    metadata.currentWindow.label = hello.label
    metadata.currentWebview.label = hello.label
    metadata.currentWebview.windowLabel = hello.label
    Object.assign(os, osInternals(hello.os))
  }

  const transport = new Transport(
    socketUrl(),
    {
      hello: onHello,
      event: events.emit,
      channel: (id, data) => {
        if (!callbacks.has(id)) return
        const index = channelIndexes.get(id) ?? 0
        channelIndexes.set(id, index + 1)
        try {
          runCallback(id, { index, message: data })
        } catch (error) {
          diag.error('[web] a channel handler failed', error)
        }
      },
    },
    {
      createSocket: (url) => new WebSocket(url),
      navigate: (url) => window.location.assign(url),
      request: (input, init) => window.fetch(input, init),
      ...environment,
    },
  )

  const local = createLocalCommands({
    events,
    label: () => metadata.currentWindow.label,
    version: () => version,
    separator,
    open: window.open.bind(window),
  })

  const invoke = (command: string, args: unknown = {}): Promise<unknown> => {
    const handler = local(command)
    // The executor runs now, so a link opens while the click that asked for it still counts.
    if (handler) return new Promise((resolve) => resolve(handler(args as Record<string, unknown>)))
    const isRawBody = ArrayBuffer.isView(args) || args instanceof ArrayBuffer || Array.isArray(args)
    const isDesktopPlugin = command.startsWith('plugin:') && !webConnection.getState().commands.includes(command)
    if (isRawBody || isDesktopPlugin) return new Promise(unavailable)
    if (command === 'send_session_input') return sendInput(args as { id: string; data: string })
    return transport.invoke(command, args)
  }

  // All pieces are queued before the next keystroke can be, so they arrive in order and together.
  const sendInput = ({ id, data }: { id: string; data: string }): Promise<unknown> => {
    const sent = inputChunks(data).map((chunk) => transport.invoke('send_session_input', { id, data: chunk }))
    return sent.length === 1 ? sent[0] : Promise.all(sent).then(() => null)
  }

  target.__TAURI_INTERNALS__ = {
    invoke,
    transformCallback,
    unregisterCallback,
    runCallback,
    callbacks,
    metadata,
    // There is no asset protocol: files on the computer running OmniTerm have no URL here.
    convertFileSrc: () => 'about:blank',
    plugins: {
      path: {
        get sep() {
          return separator()
        },
        get delimiter() {
          return os.platform === 'windows' ? ';' : ':'
        },
      },
    },
  }
  target.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: events.unlisten }
  target.__TAURI_OS_PLUGIN_INTERNALS__ = os
  // index.html makes the page transparent for Windows' rounded desktop windows; a tab is not one.
  document.documentElement.classList.remove('win-window')

  setSignOutHandler(() => transport.signOut())
  transport.start()

  return () => {
    transport.dispose()
    setSignOutHandler(null)
    for (const name of GLOBALS) delete target[name]
  }
}
