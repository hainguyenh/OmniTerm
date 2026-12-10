import type { AgentKind, WindowKind } from './usage/types'
import type { AgentOverride, ResumeRecoveryConfig, WakeConfig } from './quotaConfig'

import { isSafePrompt } from './usage/prompt'
import { clampLimit, isRecord, num, record, TIME } from './configParse'

/**
 * Guardrails shared by every pane running the same agent profile, persisted in
 * `settings.agentQuota.profiles`. Keys are `profileKeyOf` (profileKey.ts); `agent` and the raw
 * `profileDir` travel with each entry so the native PreToolUse guard (claude_bridge.rs), which only
 * knows the profile directory, can find its entry without re-deriving the key. Entries stay sparse:
 * a field exists only while it differs from the agent's global setting.
 */

/** What a pane may change for its agent profile: everything but the per-process monitoring pause. */
export type ProfileOverride = Omit<AgentOverride, 'enabled'>

export interface ProfileGuardrails extends ProfileOverride {
  agent: AgentKind
  profileDir: string | null
  /** When the entry was last written (ms since epoch). */
  updatedAt: number
}

/** A hand-edited file must not grow without bound. */
const MAX_PROFILES = 200
const AGENTS: readonly AgentKind[] = ['claude', 'codex', 'agy']
const WINDOWS: readonly WindowKind[] = ['session', 'weekly', 'monthly']
const WAKE_MODES = ['off', 'timeOfDay', 'afterReset'] as const
const MODEL_FAMILIES = ['auto', 'gemini', 'claude'] as const

const isAgent = (value: unknown): value is AgentKind => typeof value === 'string' && (AGENTS as readonly string[]).includes(value)
const safePrompt = (value: unknown): string | undefined =>
  typeof value === 'string' && isSafePrompt(value.trim()) ? value.trim().slice(0, 120) : undefined

function parseLimits(value: unknown): Partial<Record<WindowKind, number>> | undefined {
  const source = record(value)
  const limits: Partial<Record<WindowKind, number>> = {}
  for (const kind of WINDOWS) {
    const limit = source[kind]
    if (typeof limit === 'number' && Number.isFinite(limit)) limits[kind] = clampLimit(limit)
  }
  return Object.keys(limits).length > 0 ? limits : undefined
}

/** A stored wake profile is a whole one; anything partial or unsafe is dropped. */
function parseWake(value: unknown): WakeConfig | undefined {
  if (!isRecord(value)) return undefined
  const mode = WAKE_MODES.find((candidate) => candidate === value.mode)
  const prompt = safePrompt(value.prompt)
  const delay = value.delayMinutes
  if (!mode || typeof value.time !== 'string' || !TIME.test(value.time) || prompt === undefined) return undefined
  if (typeof delay !== 'number' || !Number.isFinite(delay)) return undefined
  return { mode, time: value.time, delayMinutes: num(delay, 0, 0, 120), prompt }
}

function parseRecovery(value: unknown): Partial<ResumeRecoveryConfig> | undefined {
  if (!isRecord(value)) return undefined
  const prompt = safePrompt(value.prompt)
  const recovery: Partial<ResumeRecoveryConfig> = {
    ...(typeof value.enabled === 'boolean' ? { enabled: value.enabled } : {}),
    ...(typeof value.delaySeconds === 'number' && Number.isFinite(value.delaySeconds) ? { delaySeconds: num(value.delaySeconds, 3, 1, 30) } : {}),
    ...(prompt !== undefined ? { prompt } : {}),
  }
  return Object.keys(recovery).length > 0 ? recovery : undefined
}

/** The guardrail fields of a stored entry (or any override), without its bookkeeping. */
export function profileOverrideOf(value: ProfileOverride | undefined): ProfileOverride | undefined {
  if (!value) return undefined
  const override: ProfileOverride = {
    ...(value.limits ? { limits: value.limits } : {}),
    ...(value.suspendAtLimit !== undefined ? { suspendAtLimit: value.suspendAtLimit } : {}),
    ...(value.autoResume !== undefined ? { autoResume: value.autoResume } : {}),
    ...(value.wake ? { wake: value.wake } : {}),
    ...(value.showWeekly !== undefined ? { showWeekly: value.showWeekly } : {}),
    ...(value.resumeRecovery ? { resumeRecovery: value.resumeRecovery } : {}),
    ...(value.agyModelFamily ? { agyModelFamily: value.agyModelFamily } : {}),
  }
  return Object.keys(override).length > 0 ? override : undefined
}

function parseEntry(key: string, value: unknown): ProfileGuardrails | null {
  if (!isRecord(value) || !isAgent(value.agent) || !key.startsWith(`${value.agent}:`)) return null
  const override = profileOverrideOf({
    limits: parseLimits(value.limits),
    suspendAtLimit: typeof value.suspendAtLimit === 'boolean' ? value.suspendAtLimit : undefined,
    autoResume: typeof value.autoResume === 'boolean' ? value.autoResume : undefined,
    wake: parseWake(value.wake),
    showWeekly: typeof value.showWeekly === 'boolean' ? value.showWeekly : undefined,
    resumeRecovery: parseRecovery(value.resumeRecovery),
    agyModelFamily: MODEL_FAMILIES.find((family) => family === value.agyModelFamily),
  })
  if (!override) return null
  const profileDir = typeof value.profileDir === 'string' && value.profileDir.trim() ? value.profileDir : null
  return { ...override, agent: value.agent, profileDir, updatedAt: num(value.updatedAt, 0, 0, Number.MAX_SAFE_INTEGER) }
}

/** Read `agentQuota.profiles`, keeping each valid entry and dropping empty or malformed ones. */
export function parseProfileGuardrails(value: unknown): Record<string, ProfileGuardrails> {
  const profiles: Record<string, ProfileGuardrails> = {}
  for (const [key, entry] of Object.entries(record(value))) {
    if (Object.keys(profiles).length >= MAX_PROFILES) break
    const parsed = parseEntry(key, entry)
    if (parsed) profiles[key] = parsed
  }
  return profiles
}
