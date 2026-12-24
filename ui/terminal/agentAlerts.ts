import { isBlockingScreen, isShellScreen } from '../features/agent-quota/usageProbeCore'
import { expireAgentInput, notifyAgent, terminalAlertsEnabled, type AgentSubject } from '../ide/workbench/agentNotifications'
import { agentLabel } from '../utils/agentIdentity'
import { recentlyInterrupted } from './ctrlCGuard'
import { getPanePresence } from '../utils/agentPresenceStore'
import { sessionById } from '../workbench/sessions/sessionBridge'

interface Screen {
  rows: number
  buffer: { active: {
    baseY: number
    getLine(row: number): { translateToString(trim: boolean, start: number, end: number): string } | undefined
  } }
}

// Rendered bottom page only. No scrollback, raw bytes, title, transcript or prompt is retained.
function footer(term: Screen): string[] {
  const buffer = term.buffer.active
  const rows: string[] = []
  for (let i = Math.max(0, term.rows - 16); i < term.rows; i++) {
    const line = buffer.getLine(buffer.baseY + i)?.translateToString(true, 0, 240).trim()
    if (line) rows.push(line)
  }
  return rows
}

type Phase = 'working' | 'input' | 'ready' | 'reset' | 'unknown'

// A PTY has no standard turn protocol. Accept only interactive UI markers, not a quiet
// process, shell activity, an isolated prompt or prose like "I need your input".
export function agentPhase(lines: string[]): Phase {
  if (isShellScreen(lines)) return 'reset'
  const bottom = lines.slice(-6)
  const selected = lines.some(line => /^[│┃|]?\s*[❯›]\s*(?:\d+[.)]\s+\S|(?:yes|no)\b)/i.test(line))
  const confirm = bottom.some(line => /^(?:press )?enter to (?:confirm|select|submit)\b/i.test(line))
  const alternatives = lines.some(line => /^[│┃|]?\s*\d+[.)]\s+\S/.test(line))
  if (selected && (confirm || (alternatives && isBlockingScreen(lines)))) return 'input'
  if (bottom.some(line => /^(?:[✢-❋⠁-⣿·*•●⏺]\s+.*[·•(]\s*|\(?)esc to (?:interrupt|stop)\b/i.test(line))) return 'working'
  if (lines.some(line => /^(?:[⎿•⏺⚠]\s*)?(?:conversation interrupted|interrupted\b|cancelled\b|canceled\b|api error:|error:|you.ve hit your limit)/i.test(line))) return 'reset'
  if (bottom.some(line => /^(?:[✢-❋⠁-⣿·*•●⏺]\s+)?waiting for background work to finish\b/i.test(line))) return 'working'
  const prompt = bottom.findLastIndex(line => /^[│┃|]?\s*[❯›>](?!\s*\d+[.)])/.test(line))
  if (prompt < 0) return 'unknown'
  const status = bottom.slice(prompt + 1)
  // A status line that counts background shells or agents: the turn ended, the work has not.
  if (status.some(line => /(?:^|·)\s*\d+ (?:shells?|monitors?|(?:local|background) agents?|background tasks?)\s*(?:·|$)/i.test(line))) return 'working'
  if (status.some(line => /(?:\? for (?:help|shortcuts)|\d+% context left)\b/i.test(line))) return 'ready'
  return 'unknown'
}

function identity(id: string): string | null {
  const p = getPanePresence(id)
  if (!p || !(p.pid > 0)) return null
  const s = sessionById(id)
  if (s?.connType !== 'LOCAL' || s.status !== 'connected') return null
  return [p.agent, p.pid, p.startTime, s.reconnectKey].join(':')
}

// The default Claude profile is named after the agent and goes without saying.
function noticeSubject(id: string): AgentSubject {
  const p = getPanePresence(id)
  return {
    agent: p && agentLabel(p.agent),
    profile: p?.agent === 'claude' && p.profileName.toLowerCase() !== 'claude' ? p.profileName : null,
    folder: p?.launchCwd ?? sessionById(id)?.cwd,
  }
}

/** Called after xterm parses live local output. No timer runs during silence or when opted out. */
export function createAgentAlerts(id: string, term: Screen, visible?: () => boolean) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  let owner: string | null = null
  let state: Phase = 'reset'
  let workingSince = 0
  const key = 'terminal-agent:' + id

  function reset(next: string | null) {
    if (state === 'input') expireAgentInput(key)
    owner = next
    state = 'reset'
  }

  function sample() {
    timer = undefined
    const token = terminalAlertsEnabled() ? identity(id) : null
    if (token !== owner) reset(token)
    if (!token) return
    const next = agentPhase(footer(term))
    if (next === 'unknown' || next === state) return
    const previous = state
    if (previous === 'input') expireAgentInput(key)
    state = next
    if (next === 'working') workingSince = Date.now()
    const now = Date.now()
    if (next === 'ready' && recentlyInterrupted(id, now, now - workingSince)) return
    if (next !== 'input' && !(next === 'ready' && previous === 'working')) return
    if (visible?.() && document.visibilityState !== 'hidden' && document.hasFocus()) return
    notifyAgent('terminal', next === 'input' ? 'input' : 'finished', key, () => {
      void import('../workbench/sessions/sessionTabActions').then(({ showSessionTab }) => {
        if (!disposed && identity(id) === token) showSessionTab(id)
      })
    }, noticeSubject(id))
  }

  return {
    live() {
      if (disposed || timer !== undefined) return
      if (!terminalAlertsEnabled() || !getPanePresence(id)) {
        if (owner) reset(null)
        return
      }
      // Coalesce spinner redraws and let multi-write prompts settle.
      timer = setTimeout(sample, 160)
    },
    dispose() {
      disposed = true
      clearTimeout(timer)
      reset(null)
    },
  }
}
