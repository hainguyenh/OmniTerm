import type { Terminal } from '@xterm/xterm'
import type { SessionChannel } from './sessionChannel'
import { chunkForWrite } from './writeChunks'
import { OutputHighlighter, type HighlightScope } from '../highlighter'
import { MAX_SCROLLBACK_BYTES, loadScrollback, saveScrollback } from './scrollbackStore'
import { OutputRate, ScrollbackBuffer } from './scrollbackBuffer'
import type { SessionStatus } from '../components/MainLayout'
import { createAgentAlerts } from '../terminal/agentAlerts'
import { OutputGate } from '../ide/features/terminal/outputGate'
import { workflowSettings } from '../ide/platform/workflowSettings'

/**
 * Everything that flows between a running session and one xterm instance: status, output, exit, and
 * the two one-sided side channels (SSH metrics, local busy/idle).
 *
 * Split out of TerminalView so the byte path is readable on its own — it is where the app's rendering
 * bugs concentrate (a single oversized `write()` blocks a frame; colouring output the wrong way
 * corrupts a TUI's own frames), and none of it depends on React.
 */

export interface TerminalStreamOptions {
  term: Terminal
  api: SessionChannel
  /** This pane's session key. Also identifies it to the metrics/activity subscriptions. */
  id: string
  isLocal: boolean
  /** Shown in the SSH connect banner. */
  host?: string
  /** 'attach' binds to an already-running session and replays its buffer; 'connect' starts one. */
  mode: 'connect' | 'attach'
  onStatus: (status: SessionStatus) => void
  onUnavailable: () => void
  onExit: (code: number) => void
  onMetrics: (m: SessionMetrics) => void
  onActivity: (busy: boolean) => void
  /** Whether client-side smart colouring is on, read at write time so the toggle affects live panes. */
  smartColors: () => boolean
  /** Whether URLs and file paths are colored while smart colouring is off; read at write time. */
  linkColors?: () => boolean
  /** Whether programs' 24-bit and 256-color foregrounds take the scheme's ANSI colors; read at write time. */
  themeColors?: () => boolean
  /**
   * Whether the pane is the one shown. Output of a hidden pane (another tab, a background window) is
   * painted at most every 250 ms instead of on every chunk; read at write time.
   */
  visible?: () => boolean
  /** Re-fit after output that can change the pane's state (the connect banner, an attach replay). */
  refit: () => void
  /** True while this stream's terminal is still the mounted one — guards the async attach result. */
  isCurrent: () => boolean
  /**
   * IndexedDB key preserving this pane's output across app restarts. Local sessions only —
   * remote sessions are never restored, so there is no load-back path. Maps 1:1 to the
   * persisted tab's `scrollbackKey` in the session snapshot.
   */
  scrollbackKey?: string
}

const UNAVAILABLE_SESSION_MESSAGE = 'session is no longer available'

/**
 * How often a pane with new output saves its scrollback. An agent's spinner keeps a pane dirty for
 * hours, and every save rewrites up to 512 KB in IndexedDB: at 3 s, a few agent panes kept the disk
 * and the webview busy for nothing. Unmount still saves at once.
 */
export const SCROLLBACK_SAVE_MS = 15_000

export const isUnavailableSessionError = (error: string) =>
  error.trim().toLowerCase().includes(UNAVAILABLE_SESSION_MESSAGE)

/** Feed `text` to xterm in pieces it can parse without blocking a frame; `parsed` runs after the last. */
const writeChunked = (term: Terminal, text: string, parsed: () => void) => {
  const chunks = chunkForWrite(text)
  if (chunks.length === 0) {
    parsed()
    return
  }
  chunks.forEach((chunk, i) => term.write(chunk, i === chunks.length - 1 ? parsed : undefined))
}

export interface TerminalStream {
  /** Drop every subscription made by this stream. */
  dispose: () => void
  /**
   * The app just sent the session something it will echo back (a paste). Suspends smart colouring
   * over the echo — see `OutputHighlighter.noteLocalEcho`.
   */
  noteLocalEcho: () => void
  /** The pane was shown or hidden: output held while it was hidden is painted at once. */
  visibilityChanged: () => void
  /** Write to the pane in order with the session's output (which may be held while hidden). */
  write: (text: string) => void
}

/** Subscribe to a session and start (or attach to) it. */
export const attachTerminalStream = ({
  term, api, id, isLocal, host, mode,
  onStatus, onUnavailable, onExit, onMetrics, onActivity, smartColors, linkColors, themeColors, visible, refit, isCurrent, scrollbackKey,
}: TerminalStreamOptions): TerminalStream => {
  // LOCAL only: ConPTY spawns the child (e.g. wsl.exe) almost instantly, but the shell behind it can
  // take much longer to actually produce a prompt — a cold WSL VM boot in particular can take several
  // seconds of total silence. Keep the 'connecting' status (and its loading overlay) up until the
  // first real output arrives, instead of flipping to 'connected' on the handshake and leaving the
  // pane looking blank the whole time. SSH's shell channel reliably sends a prompt/MOTD immediately,
  // so it keeps the old ready-is-connected behavior.
  let sawFirstData = !isLocal
  let historyState: 'pending' | 'indexeddb' | 'daemon' | 'none' = scrollbackKey && mode === 'connect' ? 'pending' : 'none'
  let gated: string[] | null = historyState === 'pending' ? [] : null
  let gatedReplay: boolean[] = []
  let historyDecisionKnown = historyState !== 'pending'
  let historyLoaded = historyState !== 'pending'
  let savedHistory = ''

  // Stream pipeline: bytes → UTF-8 text (a streaming decoder handles chunk-split multibyte chars) →
  // optional smart colouring → terminal. The highlighter always sees the text so its
  // escape-sequence state stays in sync even while the toggle is off.
  const decoder = new TextDecoder('utf-8')
  const highlighter = new OutputHighlighter()
  const outputRate = new OutputRate()
  // Flow control: the backend stops reading the session while 8 MiB it sent is unacknowledged
  // (src-tauri/src/pty_flow.rs). Bytes are acknowledged once xterm has parsed the paint that carried
  // them, so a pane that cannot keep up slows the stream instead of queueing it in memory.
  let receivedBytes = 0 // arrived since the last paint
  let inFlightBytes = 0 // painted, not parsed yet
  const alerts = isLocal ? createAgentAlerts(id, term, visible) : null
  let liveOutput = false
  let replayBytes = 0
  let disposed = false
  const paint = (data: string) => {
    const live = liveOutput
    liveOutput = false
    const bytes = receivedBytes
    receivedBytes = 0
    inFlightBytes += bytes
    writeChunked(term, data, () => {
      inFlightBytes -= bytes
      if (!disposed && bytes > 0) api.ack?.(bytes)
      if (live && !disposed) alerts?.live()
    })
  }
  // Paints at the configured rate (Settings › Tools › Terminal › Maximum refresh rate), and at most
  // every 250 ms while the pane or the window is hidden: an agent's spinner in a background tab kept
  // xterm repainting for nothing. The shown pane with the default "Unlimited" writes every chunk at
  // once, so typing and clicking an agent's options are never delayed.
  const gate = new OutputGate({
    maxFps: () => workflowSettings().terminal.maxFps,
    hidden: () => (typeof document !== 'undefined' && document.hidden) || visible?.() === false,
    write: paint,
  })
  const emit = (text: string) => gate.push(text)

  /**
   * True from just before `resume()` until it settles. The backend pushes a session's whole buffered
   * scrollback — up to 256 KiB — down this same data channel inside `attach_session`, before the call
   * returns (see tauriSessions.ts), so the message that arrives in that window is the replay rather
   * than live output. Cleared unconditionally when resume settles, so a session with an empty buffer
   * (no replay message at all) cannot leave the flag set for live data.
   */
  let expectingReplay = false
  let streamBusy = false

  const setStreamActive = (busy: boolean) => {
    if (streamBusy !== busy) {
      streamBusy = busy
      onActivity(busy)
    }
  }

  // ── Cross-restart scrollback ────────────────────────────────────────────────
  // Raw output (pre-colouring) is accumulated under `scrollbackKey` and flushed to IndexedDB on
  // a debounce, so a restart can repaint what this pane had on screen. On a fresh connect the
  // saved text is loaded FIRST: until that read settles, incoming text is parked in `gated` so
  // restored history always lands above live output.
  const scrollBuffer = new ScrollbackBuffer(MAX_SCROLLBACK_BYTES)
  let scrollDirty = false
  let scrollTimer: ReturnType<typeof setTimeout> | null = null

  const appendScrollback = (text: string) => {
    if (!scrollbackKey) return
    scrollBuffer.append(text)
    scrollDirty = true
  }

  const scheduleScrollbackSave = () => {
    if (!scrollbackKey || scrollTimer) return
    scrollTimer = setTimeout(() => {
      scrollTimer = null
      if (scrollDirty) {
        scrollDirty = false
        void saveScrollback(scrollbackKey, scrollBuffer.text())
      }
    }, SCROLLBACK_SAVE_MS)
  }

  /** Write one decoded message. `replay` text is already-rendered history — written verbatim. */
  const handleText = (text: string, replay: boolean) => {
    appendScrollback(text)
    scheduleScrollbackSave()
    highlighter.setPaletteColors(themeColors?.() ?? false)
    if (replay) {
      // Scrollback that was already rendered once (an attach replay, or restored history). It is
      // fed to the highlighter with colouring OFF so its escape-sequence state still matches the
      // screen, and the ORIGINAL text is written: running an 8-alternation regex with a lookbehind
      // over a quarter of a megabyte, synchronously, was most of the freeze on attach/detach.
      // Its colors are mapped like live output (a cheap pass over escape sequences only).
      emit(highlighter.transform(text, false))
      return
    }
    // Chunked as well: one huge message (a `cat` of a big file, a build log dumping at once) blocks a
    // frame no matter where it came from. Text at or below the chunk size passes through as-is. A
    // flood skips smart colouring (its escape state still advances) so the regex never falls behind.
    const wanted: HighlightScope = smartColors() ? 'all' : linkColors?.() ? 'links' : 'none'
    const scope = wanted !== 'none' && outputRate.flooding(text.length, Date.now()) ? 'none' : wanted
    liveOutput = true
    emit(highlighter.transform(text, scope))
  }

  const releaseHistory = () => {
    if (gated === null || !historyDecisionKnown) return
    if (historyState === 'indexeddb' && !historyLoaded) return
    if (historyState === 'indexeddb' && savedHistory) {
      scrollBuffer.replace(savedHistory)
      highlighter.setPaletteColors(themeColors?.() ?? false)
      emit(highlighter.transform(savedHistory, false))
    }
    const queued = gated
    const queuedReplay = gatedReplay
    gated = null
    gatedReplay = []
    queued.forEach((text, i) => handleText(text, queuedReplay[i] ?? true))
    refit()
  }

  const cleanupReady = api.onReady((_, replay) => {
    if (mode === 'connect' && replay?.available !== false) replayBytes = replay?.bytes ?? 0
    if (historyState === 'pending') {
      historyDecisionKnown = true
      const daemonHasHistory = replay?.available === true
        || (replay?.available === undefined && (replay?.bytes ?? 0) > 0)
      historyState = daemonHasHistory ? 'daemon' : 'indexeddb'
      releaseHistory()
    }
    if (!isLocal) {
      onStatus('connected')
      emit('\r\n\x1b[32mConnected to ' + host + '\x1b[0m\r\n')
    }
    refit()
  })

  const cleanupData = api.onData((data: Uint8Array) => {
    receivedBytes += data.byteLength
    if (!sawFirstData) {
      sawFirstData = true
      onStatus('connected')
    }
    const text = decoder.decode(data, { stream: true })
    const replay = expectingReplay || replayBytes > 0
    replayBytes = Math.max(0, replayBytes - data.byteLength)
    expectingReplay = false
    if (gated !== null) {
      gated.push(text)
      gatedReplay.push(replay)
    } else {
      handleText(text, replay)
    }
    // Acknowledged by `paint` once parsed, or by `dispose` if the pane goes first.
    return api.ack ? 'ack-later' : undefined
  })

  const cleanupError = api.onError((err: string) => {
    alerts?.dispose()
    setStreamActive(false)
    onStatus('error')
    if (isUnavailableSessionError(err)) onUnavailable()
    emit('\r\n\x1b[31mError: ' + err + '\x1b[0m\r\n')
  })

  // The session is over: the shell is gone, so keystrokes have nowhere to go. Retire the pane's input
  // instead of leaving a blinking cursor that reads as a live prompt — a pane sitting on a finished
  // script's `pause` looked identical to one that had frozen, and every key typed into it was
  // silently dropped by the backend ("Session not found").
  const markExited = (code?: number) => {
    alerts?.dispose()
    setStreamActive(false)
    term.options.cursorBlink = false
    term.options.disableStdin = true
    emit(code === undefined
      ? '\r\n\x1b[33mConnection closed\x1b[0m\r\n'
      : `\r\n\x1b[33mConnection closed (exit code ${code})\x1b[0m\r\n`)
  }

  const cleanupClosed = api.onClosed((code?: number) => {
    onStatus('closed')
    markExited(code)
    onExit(code ?? 0)
  })

  // Metrics (latency + remote CPU/RAM/disk) are SSH-only; local shells have no remote host.
  const cleanupMetrics = isLocal
    ? () => {}
    : window.omnitermAPI.connect.onSessionMetrics(id, onMetrics)

  // Busy/idle is the inverse: local-only, since it is the host's process tree being watched.
  // Output bytes no longer drive the dot — only the backend's process-tree probe does, so the dot
  // reflects a real running child (vim, ssh, a build tool, an agent CLI) and not the shell's own
  // echo of the user's typing.
  const cleanupActivity = isLocal
    ? window.omnitermAPI.connect.onLocalActivity(id, setStreamActive)
    : () => {}

  // A restored pane repaints its saved history before anything the new PTY emits. `gated` is
  // non-null only for this case; once the read settles the saved text is written and everything
  // parked while waiting is released through the normal path, in arrival order.
  if (gated !== null && scrollbackKey) {
    const key = scrollbackKey
    void loadScrollback(key).then(saved => {
      if (!isCurrent()) return
      savedHistory = saved ?? ''
      historyLoaded = true
      releaseHistory?.()
    }).catch(() => {
      if (!isCurrent()) return
      historyLoaded = true
      releaseHistory?.()
    })
  }

  // Start (or attach to) the session. Every output listener above is registered FIRST, so attach's
  // replay and its live subscription cannot miss bytes emitted between the two.
  if (mode === 'attach') {    // Bind to the existing backend session: replay its buffer and restore its status, never
    // reconnect. The backend only resumes live delivery once resume() is called, so nothing streams
    // before this subscription exists.
    onStatus('connecting')
    refit()
    expectingReplay = true
    void window.omnitermAPI.terminalWindow.resume(id)
      .finally(() => { expectingReplay = false })
      .then((snapshot) => {
        if (!isCurrent()) return // torn down while awaiting
        if (!snapshot) {
          onStatus('error')
          onUnavailable()
          emit('\r\n\x1b[31mError: session is no longer available\x1b[0m\r\n')
          return
        }
        // Normally empty: the replay rides the data channel above, not this result (see
        // omnitermAPI.ts). Handled the same way regardless, so a backend that ever does inline it
        // cannot reintroduce the single-huge-write freeze.
        if (snapshot.data && snapshot.data.length > 0) {
          sawFirstData = true
          handleText(decoder.decode(snapshot.data, { stream: true }), true)
        }
        if (snapshot.status === 'ready') onStatus('connected')
        else if (snapshot.status === 'error') {
          onStatus('error')
          if (snapshot.error) emit('\r\n\x1b[31mError: ' + snapshot.error + '\x1b[0m\r\n')
        } else if (snapshot.status === 'closed') {
          onStatus('closed')
          markExited()
        }
        refit()
      })
  } else {
    onStatus('connecting')
    api.connect()
  }

  return {
    dispose: () => {
      alerts?.dispose()
      cleanupReady()
      cleanupData()
      cleanupError()
      cleanupClosed()
      cleanupMetrics()
      cleanupActivity()
      api.dispose?.()
      gate.dispose()
      // Whatever this pane still holds is released, so a pane remounted on the same stream does not
      // start out owing the backend for output it will never paint.
      disposed = true
      const held = receivedBytes + inFlightBytes
      if (held > 0) api.ack?.(held)
      receivedBytes = 0
      // Final scrollback flush — unmount is the last moment the full buffer is owned here.
      if (scrollTimer) clearTimeout(scrollTimer)
      scrollTimer = null
      if (scrollbackKey && scrollDirty) {
        scrollDirty = false
        void saveScrollback(scrollbackKey, scrollBuffer.text())
      }
    },
    noteLocalEcho: () => highlighter.noteLocalEcho(),
    visibilityChanged: () => gate.onVisibilityChange(),
    write: emit,
  }
}
