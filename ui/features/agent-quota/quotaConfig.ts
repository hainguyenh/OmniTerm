import { isSafePrompt } from './usage/prompt'
import type { AgentKind, WindowKind } from './usage/types'
import type { ProfileGuardrails } from './profileGuardrails'
import { bool, MAX_LIMIT, MIN_LIMIT, num, oneOf, record, TIME } from './configParse'
import { parseProfileGuardrails } from './profileGuardrails'
import { parseQuotaDock, type QuotaDock } from './quotaDock'
import { DEFAULT_QUOTA_VIEW, QUOTA_PALETTES, QUOTA_SHOWS, type QuotaView } from './quotaView'

/**
 * Agent Quota settings: one object under `settings.agentQuota`, validated here because the
 * settings file is user-editable and outlives versions. Guardrails changed from a pane are shared
 * by every pane running the same agent profile and persisted under `profiles` (profileGuardrails.ts).
 * Only the per-process monitoring pause stays out of it — in memory, keyed to one agent process.
 */

export const AGENT_KINDS: readonly AgentKind[] = ['claude', 'codex', 'agy']
export const WINDOW_KINDS: readonly WindowKind[] = ['session', 'weekly', 'monthly']

export type WakeMode = 'off' | 'timeOfDay' | 'afterReset'
export type LineSize = 'thin' | 'normal' | 'thick'
export type ArtSpeed = 'slow' | 'normal' | 'fast'
export type ArtSize = 'compact' | 'normal' | 'large'

export interface WakeConfig {
  mode: WakeMode
  /** Local `HH:MM` for `timeOfDay`. */
  time: string
  /** Minutes after the session reset for `afterReset`. */
  delayMinutes: number
  prompt: string
}

export interface ResumeRecoveryConfig {
  enabled: boolean
  delaySeconds: number
  prompt: string
}

export interface AgentConfig {
  enabled: boolean
  /** Used-percent at which the window counts as exhausted, per window. */
  limits: Record<WindowKind, number>
  suspendAtLimit: boolean
  autoResume: boolean
  /** Minutes after a reset before an automatic resume, so the provider has really rolled over. */
  resumeDelayMinutes: number
  /** How long the post-suspend watchdog keeps polling fast. */
  guardMinutes: number
  /** Stop (not just freeze) the agent if usage still climbs past this while suspended. */
  hardStopAtPct: number | null
  wake: WakeConfig
  resumeRecovery: ResumeRecoveryConfig
  agyModelFamily?: 'auto' | 'gemini' | 'claude'
}

export interface IconConfig {
  agent: boolean
  overrideBadge: boolean
  resetCountdown: boolean
  wakeButton: boolean
  suspendState: boolean
}

/** How fast the 5h window is being burned through, projected to the reset. */
export type PaceTier = 'slow' | 'onTrack' | 'fast' | 'overshooting'
export const PACE_TIERS: readonly PaceTier[] = ['slow', 'onTrack', 'fast', 'overshooting']

export interface PaceGlyph {
  kind: 'emoji'
  value: string
}

export interface PaceConfig {
  enabled: boolean
  glyphs: Record<PaceTier, PaceGlyph>
}

export interface DisplayConfig extends QuotaView {
  size: LineSize
  lines: Record<WindowKind, boolean>
  icons: IconConfig
  animations: boolean
  /** Use the optional user-provided light/dark art for a busy terminal header session. */
  customArtSession: boolean
  /** Hide the weekly line while it is barely used and its reset is still a long way off. */
  weeklyAutoHide: boolean
  weeklyThresholdPct?: number
  /** Show the quota strip above each terminal; off leaves only the compact footer line. */
  paneStrip: boolean
  pace: PaceConfig
  artSpeed?: ArtSpeed
  artSize?: ArtSize
  /** Which defaults the stored display settings were written under; see `DISPLAY_REVISION`. */
  revision?: number
}

/**
 * Revision 2 made thin quota lines and the loading artwork the defaults. Display settings stored
 * under an older revision that still hold the old defaults (`normal` lines, artwork off) move to the
 * new ones once; a size or artwork choice that differs from the old default is kept.
 */
export const DISPLAY_REVISION = 2

export interface QuotaConfig {
  enabled: boolean
  /** Show the quick-settings icon in the activity bar. */
  pinned: boolean
  /** Show one status chip per agent profile on the footer line, next to the session footer. */
  footer: boolean
  /** Where the workbench shows quota (tab strip line, tool window, footer…); see quotaDock.ts. */
  dock: QuotaDock
  display: DisplayConfig
  agents: Record<AgentKind, AgentConfig>
  /** Guardrails one agent profile shares across panes, keyed by `profileKeyOf` (profileKey.ts). */
  profiles: Record<string, ProfileGuardrails>
}

/**
 * Fields layered over the global agent settings. `enabled` is the per-process monitoring pause;
 * every other field is a per-profile guardrail (see `ProfileOverride`).
 */
export interface AgentOverride {
  /** Pause quota reads and guard actions for this exact agent process. */
  enabled?: boolean
  limits?: Partial<Record<WindowKind, number>>
  suspendAtLimit?: boolean
  autoResume?: boolean
  /** Optional per-terminal wake profile; absent means the global profile applies. */
  wake?: WakeConfig
  /** Show (`true`) or hide (`false`) the weekly line in this terminal; absent follows the global rules. */
  showWeekly?: boolean
  /** Optional per-terminal resume recovery settings. */
  resumeRecovery?: Partial<ResumeRecoveryConfig>
  agyModelFamily?: 'auto' | 'gemini' | 'claude'
}

const defaultAgent = (enabled: boolean, defaultRecovery = false): AgentConfig => ({
  enabled,
  limits: { session: 90, weekly: 95, monthly: 95 },
  suspendAtLimit: true,
  autoResume: true,
  resumeDelayMinutes: 2,
  guardMinutes: 10,
  hardStopAtPct: null,
  wake: { mode: 'off', time: '06:00', delayMinutes: 2, prompt: 'hi' },
  resumeRecovery: { enabled: defaultRecovery, delaySeconds: 3, prompt: 'continue' },
  agyModelFamily: 'auto',
})

/** Turtle → rabbit → plane → superman, from calm to way over pace. Text glyphs: no bundled assets,
 *  themeable by the user later without a binary asset pipeline. */
export const DEFAULT_PACE_GLYPHS: Record<PaceTier, PaceGlyph> = {
  slow: { kind: 'emoji', value: '🐢' },
  onTrack: { kind: 'emoji', value: '🐇' },
  fast: { kind: 'emoji', value: '✈️' },
  overshooting: { kind: 'emoji', value: '🦸' },
}

export const DEFAULT_QUOTA_CONFIG: QuotaConfig = {
  enabled: true,
  pinned: true,
  footer: false,
  dock: 'right',
  display: {
    ...DEFAULT_QUOTA_VIEW,
    size: 'thin',
    lines: { session: true, weekly: true, monthly: true },
    icons: { agent: true, overrideBadge: true, resetCountdown: true, wakeButton: true, suspendState: true },
    animations: true,
    customArtSession: true,
    weeklyAutoHide: true,
    weeklyThresholdPct: 60,
    paneStrip: true,
    pace: { enabled: true, glyphs: DEFAULT_PACE_GLYPHS },
    artSpeed: 'normal',
    artSize: 'normal',
    revision: DISPLAY_REVISION,
  },
  agents: { claude: defaultAgent(true, true), codex: defaultAgent(true, false), agy: defaultAgent(true, false) },
  profiles: {},
}

export { clampLimit, MAX_LIMIT, MIN_LIMIT } from './configParse'

function parseAgent(value: unknown, fallback: AgentConfig): AgentConfig {
  const source = record(value)
  const limits = record(source.limits)
  const wake = record(source.wake)
  const hardStop = source.hardStopAtPct
  const recovery = record(source.resumeRecovery)
  // A stored `icon` (the retired header-icon setting) is dropped here and on the next save.
  return {
    enabled: bool(source.enabled, fallback.enabled),
    limits: {
      session: num(limits.session, fallback.limits.session, MIN_LIMIT, MAX_LIMIT),
      weekly: num(limits.weekly, fallback.limits.weekly, MIN_LIMIT, MAX_LIMIT),
      monthly: num(limits.monthly, fallback.limits.monthly, MIN_LIMIT, MAX_LIMIT),
    },
    suspendAtLimit: bool(source.suspendAtLimit, fallback.suspendAtLimit),
    autoResume: bool(source.autoResume, fallback.autoResume),
    resumeDelayMinutes: num(source.resumeDelayMinutes, fallback.resumeDelayMinutes, 0, 120),
    guardMinutes: num(source.guardMinutes, fallback.guardMinutes, 1, 60),
    hardStopAtPct: typeof hardStop === 'number' && Number.isFinite(hardStop) ? num(hardStop, 100, MIN_LIMIT, MAX_LIMIT) : null,
    wake: {
      mode: oneOf(wake.mode, ['off', 'timeOfDay', 'afterReset'] as const, fallback.wake.mode),
      time: typeof wake.time === 'string' && TIME.test(wake.time) ? wake.time : fallback.wake.time,
      delayMinutes: num(wake.delayMinutes, fallback.wake.delayMinutes, 0, 120),
      prompt: typeof wake.prompt === 'string' && isSafePrompt(wake.prompt.trim()) ? wake.prompt.trim().slice(0, 120) : fallback.wake.prompt,
    },
    resumeRecovery: {
      enabled: bool(recovery.enabled, fallback.resumeRecovery.enabled),
      delaySeconds: num(recovery.delaySeconds, fallback.resumeRecovery.delaySeconds, 1, 30),
      prompt: typeof recovery.prompt === 'string' && isSafePrompt(recovery.prompt.trim()) ? recovery.prompt.trim().slice(0, 120) : fallback.resumeRecovery.prompt,
    },
    agyModelFamily: oneOf(source.agyModelFamily, ['auto', 'gemini', 'claude'] as const, fallback.agyModelFamily ?? 'auto'),
  }
}

function parsePaceGlyph(value: unknown, fallback: PaceGlyph): PaceGlyph {
  const source = record(value)
  if (source.kind !== 'emoji') return fallback
  const glyphValue = source.value
  return typeof glyphValue === 'string' && glyphValue.length > 0 && glyphValue.length <= 8
    ? { kind: 'emoji', value: glyphValue }
    : fallback
}

function parsePace(value: unknown, fallback: PaceConfig): PaceConfig {
  const source = record(value)
  const glyphs = record(source.glyphs)
  return {
    enabled: bool(source.enabled, fallback.enabled),
    glyphs: Object.fromEntries(
      PACE_TIERS.map((tier) => [tier, parsePaceGlyph(glyphs[tier], fallback.glyphs[tier])]),
    ) as Record<PaceTier, PaceGlyph>,
  }
}

/** Read persisted settings, keeping every valid field and defaulting the rest. */
export function parseQuotaConfig(value: unknown): QuotaConfig {
  const source = record(value)
  const display = record(source.display)
  const lines = record(display.lines)
  const icons = record(display.icons)
  const agents = record(source.agents)
  const base = DEFAULT_QUOTA_CONFIG
  const outdated = Object.keys(display).length > 0 && num(display.revision, 1, 1, DISPLAY_REVISION) < DISPLAY_REVISION
  const size = oneOf(display.size, ['thin', 'normal', 'thick'] as const, base.display.size)
  const customArtSession = bool(display.customArtSession, base.display.customArtSession)
  return {
    enabled: bool(source.enabled, base.enabled),
    pinned: bool(source.pinned, base.pinned),
    footer: bool(source.footer, base.footer),
    dock: parseQuotaDock(source.dock, source.footer),
    display: {
      show: oneOf(display.show, QUOTA_SHOWS, base.display.show),
      palette: oneOf(display.palette, QUOTA_PALETTES, base.display.palette),
      size: outdated && size === 'normal' ? base.display.size : size,
      lines: {
        session: bool(lines.session, base.display.lines.session),
        weekly: bool(lines.weekly, base.display.lines.weekly),
        monthly: bool(lines.monthly, base.display.lines.monthly),
      },
      icons: {
        agent: bool(icons.agent, base.display.icons.agent),
        overrideBadge: bool(icons.overrideBadge, base.display.icons.overrideBadge),
        resetCountdown: bool(icons.resetCountdown, base.display.icons.resetCountdown),
        wakeButton: bool(icons.wakeButton, base.display.icons.wakeButton),
        suspendState: bool(icons.suspendState, base.display.icons.suspendState),
      },
      animations: bool(display.animations, base.display.animations),
      customArtSession: outdated || customArtSession,
      weeklyAutoHide: bool(display.weeklyAutoHide, base.display.weeklyAutoHide),
      paneStrip: bool(display.paneStrip, base.display.paneStrip),
      weeklyThresholdPct: num(display.weeklyThresholdPct, base.display.weeklyThresholdPct ?? 60, 0, 100),
      pace: parsePace(display.pace, base.display.pace),
      artSpeed: oneOf(display.artSpeed, ['slow', 'normal', 'fast'] as const, base.display.artSpeed ?? 'normal'),
      artSize: oneOf(display.artSize, ['compact', 'normal', 'large'] as const, base.display.artSize ?? 'normal'),
      revision: DISPLAY_REVISION,
    },
    agents: {
      claude: parseAgent(agents.claude, base.agents.claude),
      codex: parseAgent(agents.codex, base.agents.codex),
      agy: parseAgent(agents.agy, base.agents.agy),
    },
    profiles: parseProfileGuardrails(source.profiles),
  }
}

/** Global settings with a terminal's override on top. An empty override changes nothing. */
export function effectiveConfig(global: AgentConfig, override: AgentOverride | undefined): AgentConfig {
  if (!override) return global
  return {
    ...global,
    enabled: override.enabled ?? global.enabled,
    limits: { ...global.limits, ...override.limits },
    suspendAtLimit: override.suspendAtLimit ?? global.suspendAtLimit,
    autoResume: override.autoResume ?? global.autoResume,
    wake: override.wake ? { ...global.wake, ...override.wake } : global.wake,
    resumeRecovery: override.resumeRecovery ? { ...global.resumeRecovery, ...override.resumeRecovery } : global.resumeRecovery,
    agyModelFamily: override.agyModelFamily ?? global.agyModelFamily,
  }
}

function sameWakeConfig(left: WakeConfig, right: WakeConfig): boolean {
  return left.mode === right.mode && left.time === right.time && left.delayMinutes === right.delayMinutes && left.prompt === right.prompt
}

function sameRecoveryConfig(left: ResumeRecoveryConfig, right: ResumeRecoveryConfig): boolean {
  return left.enabled === right.enabled && left.delaySeconds === right.delaySeconds && left.prompt === right.prompt
}

/** Apply the per-terminal wake switch without losing the rest of its effective profile. */
export function wakeConfigWithEnabled(global: AgentConfig, current: AgentConfig, enabled: boolean): WakeConfig {
  if (!enabled) return { ...current.wake, mode: 'off' }
  return {
    ...current.wake,
    mode: current.wake.mode === 'off' ? (global.wake.mode === 'off' ? 'afterReset' : global.wake.mode) : current.wake.mode,
  }
}

/** Drop override fields equal to the global value, so an override only exists while it differs. */
export function pruneOverride(global: AgentConfig, override: AgentOverride): AgentOverride | null {
  const limits = Object.fromEntries(
    Object.entries(override.limits ?? {}).filter(([kind, value]) => value !== global.limits[kind as WindowKind]),
  ) as Partial<Record<WindowKind, number>>
  const effectiveRecovery = override.resumeRecovery ? { ...global.resumeRecovery, ...override.resumeRecovery } : global.resumeRecovery
  const pruned: AgentOverride = {
    ...(override.enabled !== undefined && override.enabled !== global.enabled ? { enabled: override.enabled } : {}),
    ...(Object.keys(limits).length > 0 ? { limits } : {}),
    ...(override.suspendAtLimit !== undefined && override.suspendAtLimit !== global.suspendAtLimit ? { suspendAtLimit: override.suspendAtLimit } : {}),
    ...(override.autoResume !== undefined && override.autoResume !== global.autoResume ? { autoResume: override.autoResume } : {}),
    ...(override.wake && !sameWakeConfig(override.wake, global.wake) ? { wake: override.wake } : {}),
    ...(override.resumeRecovery && !sameRecoveryConfig(effectiveRecovery, global.resumeRecovery) ? { resumeRecovery: override.resumeRecovery } : {}),
    ...(override.agyModelFamily && override.agyModelFamily !== global.agyModelFamily ? { agyModelFamily: override.agyModelFamily } : {}),
    // Display-only: either choice overrides the weekly rules, so both `true` and `false` are kept.
    ...(typeof override.showWeekly === 'boolean' ? { showWeekly: override.showWeekly } : {}),
  }
  return Object.keys(pruned).length > 0 ? pruned : null
}

export const AGENT_LABELS: Record<AgentKind, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  agy: 'Antigravity CLI',
}

export const WINDOW_LABELS: Record<WindowKind, { long: string; short: string }> = {
  session: { long: 'Session (5h)', short: '5H' },
  weekly: { long: 'Weekly', short: '7D' },
  monthly: { long: 'Monthly', short: 'Mo' },
}
