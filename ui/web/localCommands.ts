/**
 * The plugin and window commands a browser answers itself. A window here is the tab, so most window
 * commands have nothing to do; what needs the desktop's files or dialogs says so.
 */
import { tx } from '../ide/platform/i18n'

import { copyText, pasteText } from './clipboard'
import type { EventTargetSpec, createEventHub } from './events'
import { createPaths } from './paths'
import { WebUnsupportedError } from './webMode'

export type LocalCommand = (args: Record<string, unknown>) => unknown

export interface LocalContext {
  events: ReturnType<typeof createEventHub>
  label: () => string
  version: () => string
  separator: () => '/' | '\\'
  /** The browser's own `window.open`, taken before the app's link guard replaces it. */
  open: typeof window.open
}

export const unavailable = (): never => {
  throw new WebUnsupportedError(tx('This is not available in the browser.'))
}

const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:'])

export function createLocalCommands(context: LocalContext): (command: string) => LocalCommand | undefined {
  const { events, label } = context
  const paths = createPaths(context.separator)
  const nothing = () => null
  const no = () => false
  const origin = () => ({ x: 0, y: 0 })
  const viewport = () => ({
    width: Math.round(window.innerWidth * window.devicePixelRatio),
    height: Math.round(window.innerHeight * window.devicePixelRatio),
  })
  const text = (value: unknown) => String(value ?? '')
  const list = (value: unknown) => (Array.isArray(value) ? value.map(text) : [])
  const target = (value: unknown) => value as EventTargetSpec | undefined

  const openUrl: LocalCommand = ({ url }) => {
    const link = new URL(text(url), window.location.href)
    // Never `javascript:` or `file:`: links reach here from terminal output and documents.
    if (!LINK_PROTOCOLS.has(link.protocol)) return unavailable()
    context.open(link.href, '_blank', 'noopener,noreferrer')
    return null
  }

  const commands: Record<string, LocalCommand> = {
    'plugin:event|listen': (args) => events.listen(text(args.event), Number(args.handler), target(args.target)),
    'plugin:event|unlisten': (args) => events.unlisten(text(args.event), Number(args.eventId)),
    'plugin:event|emit': (args) => events.emit(text(args.event), args.payload),
    'plugin:event|emit_to': (args) => events.emitTo(target(args.target), text(args.event), args.payload),

    'plugin:os|locale': () => navigator.language,
    'plugin:os|hostname': nothing,
    'plugin:app|name': () => 'OmniTerm',
    'plugin:app|version': () => context.version(),
    'plugin:resources|close': nothing,

    'plugin:clipboard-manager|write_text': (args) => copyText(text(args.text)),
    'plugin:clipboard-manager|write_secret': (args) => copyText(text(args.text)),
    'plugin:clipboard-manager|write_html': (args) => copyText(text(args.altText ?? args.html)),
    'plugin:clipboard-manager|clear': () => copyText(''),
    'plugin:clipboard-manager|read_text': () => pasteText(),
    'plugin:clipboard-manager|read_image': unavailable,
    'plugin:clipboard-manager|write_image': unavailable,

    'plugin:opener|open_url': openUrl,
    'plugin:opener|open_path': unavailable,
    'plugin:opener|reveal_item_in_dir': unavailable,

    'plugin:dialog|message': async (args) => (await import('./dialogs')).showMessageDialog(args),
    // These return paths on the computer running OmniTerm, which a browser's file input cannot give.
    'plugin:dialog|open': unavailable,
    'plugin:dialog|save': unavailable,

    'plugin:path|join': (args) => paths.join(list(args.paths)),
    'plugin:path|resolve': (args) => paths.resolve(list(args.paths)),
    'plugin:path|normalize': (args) => paths.normalize(text(args.path)),
    'plugin:path|dirname': (args) => paths.dirname(text(args.path)),
    'plugin:path|extname': (args) => paths.extname(text(args.path)),
    'plugin:path|basename': (args) => paths.basename(text(args.path), args.ext ? text(args.ext) : undefined),
    'plugin:path|is_absolute': (args) => paths.isAbsolute(text(args.path)),
    'plugin:path|resolve_directory': unavailable,

    'plugin:window|get_all_windows': () => [label()],
    'plugin:window|title': () => document.title,
    'plugin:window|set_title': (args) => {
      document.title = text(args.value)
      return null
    },
    'plugin:window|is_focused': () => document.hasFocus(),
    'plugin:window|is_fullscreen': () => !!document.fullscreenElement,
    'plugin:window|is_visible': () => true,
    'plugin:window|is_enabled': () => true,
    'plugin:window|is_maximized': no,
    'plugin:window|is_minimized': no,
    'plugin:window|is_decorated': no,
    'plugin:window|is_resizable': no,
    'plugin:window|is_maximizable': no,
    'plugin:window|is_minimizable': no,
    'plugin:window|is_closable': no,
    'plugin:window|is_always_on_top': no,
    'plugin:window|scale_factor': () => window.devicePixelRatio,
    'plugin:window|inner_size': viewport,
    'plugin:window|outer_size': viewport,
    'plugin:window|inner_position': origin,
    'plugin:window|outer_position': origin,
    'plugin:window|cursor_position': origin,
    'plugin:window|available_monitors': () => [],
    'plugin:window|theme': () => (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
    'plugin:webview|get_all_webviews': () => [{ label: label(), windowLabel: label() }],
    'plugin:webview|webview_size': viewport,
    'plugin:webview|webview_position': origin,

    // The app's own window commands, which the server refuses like any other desktop-only command.
    minimize_window: nothing,
    toggle_maximize: nothing,
    close_window: nothing,
    set_fullscreen: nothing,
    is_maximized: no,
    set_webview_zoom: (args) => {
      document.body.style.zoom = String(Number(args.factor) || 1)
      return null
    },
  }

  return (command) => {
    if (Object.hasOwn(commands, command)) return commands[command]
    return /^plugin:(window|webview)\|/.test(command) ? nothing : undefined
  }
}
