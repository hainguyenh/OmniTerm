/**
 * The hand-over between a pane's Claude Code CLI and the chat view of the same session. Only one
 * side ever drives the session: the CLI is stopped (and its exit confirmed by a process scan)
 * before the chat task takes the session, and the chat's process is stopped before the CLI
 * resumes it. A side mid-turn is never stopped silently: the caller gets `busy` and asks the user.
 */
import { isWorking } from '../../ide/features/agents/model'
import { archiveTask, closeTaskTab, importSessionTask, openTaskTab, unarchiveTask, useAgents } from '../../ide/features/agents/store'
import { getPanePresence } from '../../utils/agentPresenceStore'
import { formatAgentResumeCommand } from '../../utils/agentRegistry'
import { detectPaneAgents, resolveClaudeSessionId, type DetectedPaneAgent } from '../../utils/agentSessionDetector'
import { findSessionByTabId } from '../../utils/agentSessionStorage'

import { chatViewLink, setChatViewLink, type ChatViewLink } from './chatViewLinks'
import { sessionById } from './sessionBridge'

export type HandoverResult =
  | { ok: true; taskId: string }
  | { ok: false; reason: 'busy' | 'no-session' | 'unsupported' | 'error'; message?: string }

/** Claude Code names its sessions by bare UUID; anything else must not reach a command line. */
const CLAUDE_SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Escape interrupts Claude Code's turn (Ctrl+C at an idle prompt would start quitting instead). */
const ESCAPE = '\x1b'
/** Chat task statuses in which its agent is working or waiting on the user. */
const CHAT_BUSY = new Set(['starting', 'running', 'needsInput'])

const DEFAULT_TIMING = {
  pollMs: 150,
  /** How long an interrupted turn is given to end. */
  interruptWaitMs: 5_000,
  /** How long the CLI is given to exit after `/exit`. */
  exitWaitMs: 10_000,
  /** Gap between typing a command and submitting it, so an agent TUI doesn't read one paste. */
  submitDelayMs: 60,
}
let timing = { ...DEFAULT_TIMING }

export function setHandoverTimingForTests(next: Partial<typeof DEFAULT_TIMING> | null): void {
  timing = { ...DEFAULT_TIMING, ...next }
}

/**
 * Whether Claude Code is mid-turn, from the title it gives its terminal: `✳ <task>` when idle, a
 * braille or star spinner (`⠐`, `✶`, `✻` …) while it works.
 */
export function claudeIsWorking(title: string | null | undefined): boolean {
  const glyph = title?.trimStart().codePointAt(0)
  if (glyph === undefined || glyph === 0x2733) return false
  return (glyph >= 0x2800 && glyph <= 0x28ff) || (glyph >= 0x2722 && glyph <= 0x274b) || glyph === 0x00b7 || glyph === 0x2a
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

/** Polls `done` until it holds or `ms` passed; whether it held. */
async function waitUntil(done: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms
  for (;;) {
    if (await done()) return true
    if (Date.now() >= deadline) return false
    await sleep(timing.pollMs)
  }
}

const paneWorking = (tabId: string) => claudeIsWorking(sessionById(tabId)?.name)

async function typeCommand(tabId: string, command: string): Promise<void> {
  const input = window.omnitermAPI?.connect?.localInput
  if (!input) throw new Error('the terminal does not take input')
  await input(tabId, command)
  if (timing.submitDelayMs > 0) await sleep(timing.submitDelayMs)
  await input(tabId, '\r')
}

async function claudeRow(tabId: string): Promise<DetectedPaneAgent | undefined> {
  return (await detectPaneAgents()).find((row) => row.sessionId === tabId && row.agent === 'claude')
}

/** The Claude session the pane runs: what pane tracking already knows, else its file on disk. */
async function paneSessionId(tabId: string, row: DetectedPaneAgent): Promise<string | null> {
  const presence = getPanePresence(tabId)
  const known = [presence?.claudeSessionId, presence?.agentSessionId].find((id) => typeof id === 'string' && CLAUDE_SESSION_ID.test(id))
  if (known) {
    // Presence is polled; a reconnected pane may already run another process or configuration.
    if (presence?.agent !== 'claude' || presence.pid !== row.pid || presence.startTime !== row.startTime
      || presence.profileDir !== row.profileDir) return null
    return known
  }
  const resolved = await resolveClaudeSessionId(row, findSessionByTabId(tabId)?.cwd ?? sessionById(tabId)?.cwd ?? undefined)
  return resolved && CLAUDE_SESSION_ID.test(resolved) ? resolved : null
}

/** Types the command that resumes the linked session into the pane's shell, with the pane's own launcher. */
async function resumeInTerminal(tabId: string, link: Pick<ChatViewLink, 'sessionId' | 'launcher' | 'profileName'>): Promise<void> {
  // The pane's shell keeps the account it ran with: a profile launcher (`claude-th`) sets its
  // CLAUDE_CONFIG_DIR itself, and a variable exported in the shell is still set there.
  const command = formatAgentResumeCommand('Claude Code', link.sessionId, link.launcher, link.profileName)
  if (!command) throw new Error('no command resumes this Claude session')
  await typeCommand(tabId, command)
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function runSwitchToChat(tabId: string, interrupt: boolean): Promise<HandoverResult> {
  const session = sessionById(tabId)
  if (!session || session.connType !== 'LOCAL') return { ok: false, reason: 'unsupported' }
  const row = await claudeRow(tabId)
  if (!row) return { ok: false, reason: 'unsupported' }
  if (!row.profileDir) return { ok: false, reason: 'error', message: "The pane's Claude account could not be determined." }
  const sessionId = await paneSessionId(tabId, row)
  if (!sessionId) return { ok: false, reason: 'no-session' }

  if (paneWorking(tabId)) {
    if (!interrupt) return { ok: false, reason: 'busy' }
    await window.omnitermAPI?.connect?.localInput?.(tabId, ESCAPE)
    if (!(await waitUntil(() => !paneWorking(tabId), timing.interruptWaitMs))) {
      return { ok: false, reason: 'busy', message: 'Claude is still working.' }
    }
  }

  const link: ChatViewLink = {
    taskId: '',
    sessionId,
    profileDir: row.profileDir,
    ...(row.launcher ? { launcher: row.launcher } : {}),
    profileName: row.profileName,
    showing: 'chat',
  }
  try {
    await typeCommand(tabId, '/exit')
  } catch (error) {
    return { ok: false, reason: 'error', message: message(error) }
  }
  const exited = await waitUntil(async () => (await claudeRow(tabId))?.pid !== row.pid, timing.exitWaitMs)
  if (!exited) return { ok: false, reason: 'error', message: 'Claude Code did not exit, so the chat was not started.' }

  try {
    // Always through the import, also when an earlier hand-over's task holds the session: the
    // native side hands that task back and reloads its history, which the CLI has continued since.
    const task = await importSessionTask('claude', sessionId, row.profileDir)
    if (task.status === 'archived') await unarchiveTask(task.id)
    link.taskId = task.id
  } catch (error) {
    // The CLI is gone and the chat did not start: give the session back to the terminal.
    await resumeInTerminal(tabId, link).catch(() => undefined)
    return { ok: false, reason: 'error', message: message(error) }
  }
  setChatViewLink(tabId, link)
  openTaskTab(link.taskId)
  return { ok: true, taskId: link.taskId }
}

async function runSwitchToTerminal(tabId: string): Promise<HandoverResult> {
  const link = chatViewLink(tabId)
  if (!link) return { ok: false, reason: 'no-session' }
  const task = useAgents.getState().tasks.get(link.taskId)
  // Archiving would also stop the subagents and commands the chat still waits for.
  if (task && (CHAT_BUSY.has(task.status) || isWorking(task))) return { ok: false, reason: 'busy' }
  try {
    // Archiving stops the chat's process; the task stays, to be reused by the next hand-over.
    if (task && task.status !== 'archived') await archiveTask(link.taskId)
    await closeTaskTab(link.taskId)
    await resumeInTerminal(tabId, link)
  } catch (error) {
    return { ok: false, reason: 'error', message: message(error) }
  }
  setChatViewLink(tabId, { ...link, showing: 'terminal' })
  return { ok: true, taskId: link.taskId }
}

const inFlight = new Map<string, Promise<HandoverResult>>()

/** One hand-over per pane at a time: a second request while one runs gets the first one's result. */
function once(tabId: string, run: () => Promise<HandoverResult>): Promise<HandoverResult> {
  const running = inFlight.get(tabId)
  if (running) return running
  // Deferred a microtask so the hand-over is tracked before it runs: closing the chat tab can ask
  // for the same hand-over synchronously (the closed-tab watcher), which must join this one.
  const started = Promise.resolve().then(run).finally(() => inFlight.delete(tabId))
  inFlight.set(tabId, started)
  return started
}

/** Opens the chat tab of task `taskId` (a pane restored as its chat whose tab did not come back). */
export function showTaskTab(taskId: string): void {
  openTaskTab(taskId)
}

/** Shows pane `tabId`'s Claude session as a chat, under the pane's account. */
export function switchToChat(tabId: string, opts: { interrupt?: boolean } = {}): Promise<HandoverResult> {
  return once(tabId, () => runSwitchToChat(tabId, opts.interrupt === true))
}

/** Returns pane `tabId` from its chat to the Claude CLI, resuming the same session. */
export function switchToTerminal(tabId: string): Promise<HandoverResult> {
  return once(tabId, () => runSwitchToTerminal(tabId))
}
