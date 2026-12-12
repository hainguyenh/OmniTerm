/**
 * Types and boundary validation for the Claude session details the backend derives from a session's
 * transcript files (`claude_session_stats`, `claude_subagent_transcript`). The renderer never trusts
 * the shape of an IPC answer: anything off is dropped to `null` rather than rendered.
 */

export interface ContextUsage {
  tokens: number
  window: number
  autoCompactThreshold: number
}

export interface CacheHitRates {
  /** `0..1`, or `null` before the first request. */
  lastTurn: number | null
  session: number | null
}

export type SubAgentState = 'running' | 'finished'

export interface SubAgentSummary {
  agentId: string
  description: string | null
  agentType: string | null
  state: SubAgentState
  modelLabel: string | null
  effort: string | null
  context: ContextUsage
}

export interface ClaudeSessionStats {
  sessionId: string
  modelId: string | null
  modelLabel: string | null
  effort: string | null
  display: string | null
  context: ContextUsage
  cache: CacheHitRates
  subAgents: SubAgentSummary[]
}

export interface SubAgentTranscriptChunk {
  text: string
  nextOffset: number
  speaker: string | null
  more: boolean
  reset: boolean
}

/** The read-only calls `window.omnitermAPI.agentSessions` offers for a Claude session's transcripts. */
export interface ClaudeSessionReaders {
  claudeSessionStats?: (profileDir: string, sessionId: string) => Promise<ClaudeSessionStats | null>
  claudeSubAgentTranscript?: (
    profileDir: string,
    sessionId: string,
    agentId: string,
    offset: number,
    speaker: string | null,
  ) => Promise<SubAgentTranscriptChunk | null>
}

const MAX_SUB_AGENTS = 200
const MAX_TEXT = 8 * 1024 * 1024

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function rate(value: unknown): number | null {
  const parsed = count(value)
  return parsed !== null && parsed <= 1 ? parsed : null
}

function text(value: unknown, max = 200): string | null {
  return typeof value === 'string' && value.length > 0 ? value.slice(0, max) : null
}

function parseContext(raw: unknown): ContextUsage | null {
  if (!isRecord(raw)) return null
  const tokens = count(raw.tokens)
  const window = count(raw.window)
  const autoCompactThreshold = count(raw.autoCompactThreshold)
  if (tokens === null || window === null || autoCompactThreshold === null) return null
  return { tokens, window, autoCompactThreshold }
}

function parseSubAgent(raw: unknown): SubAgentSummary | null {
  if (!isRecord(raw)) return null
  const agentId = text(raw.agentId, 64)
  const context = parseContext(raw.context)
  if (!agentId || !context || (raw.state !== 'running' && raw.state !== 'finished')) return null
  return {
    agentId,
    description: text(raw.description, 500),
    agentType: text(raw.agentType, 80),
    state: raw.state,
    modelLabel: text(raw.modelLabel, 80),
    effort: text(raw.effort, 40),
    context,
  }
}

export function parseClaudeSessionStats(raw: unknown): ClaudeSessionStats | null {
  if (!isRecord(raw) || !isRecord(raw.cache) || !Array.isArray(raw.subAgents)) return null
  const sessionId = text(raw.sessionId, 64)
  const context = parseContext(raw.context)
  if (!sessionId || !context) return null
  const subAgents = raw.subAgents
    .slice(0, MAX_SUB_AGENTS)
    .map(parseSubAgent)
    .filter((agent): agent is SubAgentSummary => agent !== null)
  return {
    sessionId,
    modelId: text(raw.modelId, 120),
    modelLabel: text(raw.modelLabel, 80),
    effort: text(raw.effort, 40),
    display: text(raw.display, 160),
    context,
    cache: { lastTurn: rate(raw.cache.lastTurn), session: rate(raw.cache.session) },
    subAgents,
  }
}

export function parseSubAgentChunk(raw: unknown): SubAgentTranscriptChunk | null {
  if (!isRecord(raw) || typeof raw.text !== 'string' || raw.text.length > MAX_TEXT) return null
  const nextOffset = count(raw.nextOffset)
  if (nextOffset === null || typeof raw.more !== 'boolean' || typeof raw.reset !== 'boolean') return null
  return { text: raw.text, nextOffset, speaker: text(raw.speaker, 16), more: raw.more, reset: raw.reset }
}
