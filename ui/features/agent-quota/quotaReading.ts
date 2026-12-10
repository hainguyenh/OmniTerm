import type { QuotaSnapshot } from './usage/types'
import type { AgentQuotaAPI } from './agentQuotaAPI'
import type { AgentConfig } from './quotaConfig'
import type { ProfileQuota, TerminalAgent } from './quotaStore'

import { runGuards } from './guardRunner'
import { DANGER_POLL_MS, DANGER_RECORD_MS } from './profileCensus'
import { intervalForProfile } from './profileInterval'
import { FRESH_MS, isOlderReading, windowOf } from './quotaPolicy'
import { getQuotaState, patchProfile } from './quotaStore'
import { pushSample } from './smartInterval'
import { rememberReset } from './wakePolicy'

/** What applying a reading needs from the quota engine (quotaEngine.ts). */
export interface ReadingContext {
  api: AgentQuotaAPI
  now(): number
  random(): number
  busy(): Readonly<Record<string, boolean>>
  /** Each open terminal's config for the profile: a shared profile may carry several overrides. */
  configsForProfile(profileKey: string): AgentConfig[]
}

function sameWindows(a: QuotaSnapshot, b: QuotaSnapshot): boolean {
  return a.windows.length === b.windows.length && a.windows.every((window, index) => {
    const other = b.windows[index]
    return window.kind === other.kind && window.usedPct === other.usedPct && window.resetsAt === other.resetsAt
  })
}

/**
 * Whether a status line bridge record is news for the profile: written after the last one applied,
 * or that same record read again after one of its windows rolled over (Rust then reports the window
 * as a new, unused one). The bridge record of any age is what a background read hands back too, so
 * without this every read would apply the same record again.
 */
export function isNewBridgeRecord(snapshot: QuotaSnapshot, profile: ProfileQuota): boolean {
  const at = profile.bridgeAt
  if (at === undefined || snapshot.fetchedAt > at) return true
  if (snapshot.fetchedAt < at) return false
  const held = profile.lastGood
  return held?.fetchedAt === at && !sameWindows(held, snapshot)
}

export interface ApplyReadingOptions {
  /** True for a live statusline bridge update pushed by BridgeFollower. */
  live?: boolean
  /** True for a direct user/inline screen read that must not be suppressed by a quiet bridge. */
  force?: boolean
  /** Timestamp when a background CLI fetch started, to ignore fetches older than a newer bridge write. */
  fetchStartedAt?: number
}

/**
 * Whether a reading replaces the one held. A live one — the agent just handed its status line
 * bridge a new record — always does. A forced (manual/inline) read replaces unless the bridge
 * reported a newer record. A background CLI read replaces once the bridge has been silent past the
 * profile's freshness window (`DANGER_RECORD_MS` under danger/sub-agents, else `FRESH_MS`), provided
 * no bridge write arrived while the CLI fetch was in flight.
 */
function replacesHeld(snapshot: QuotaSnapshot, profile: ProfileQuota, options: ApplyReadingOptions, now: number): boolean {
  const { live = false, force = false, fetchStartedAt } = options
  if (live) return true
  if (isOlderReading(snapshot, profile.lastGood)) return false
  if (snapshot.source === 'statusline' && !snapshot.error) return isNewBridgeRecord(snapshot, profile)
  if (force) return profile.bridgeAt === undefined || snapshot.fetchedAt >= profile.bridgeAt
  if (fetchStartedAt !== undefined && profile.bridgeAt !== undefined && fetchStartedAt < profile.bridgeAt) return false
  const bridgeWindow = profile.risk === 'danger' ? DANGER_RECORD_MS : FRESH_MS
  return profile.bridgeAt === undefined || now - profile.bridgeAt > bridgeWindow
}

/**
 * Apply one reading — from the `-p` read, the inline probe or the status line bridge — then
 * schedule the next background read. A live bridge reading leaves a background read in flight
 * alone (`fetching`); it only pushes the next one back.
 */
export async function applyReading(
  context: ReadingContext,
  key: string,
  snapshot: QuotaSnapshot,
  options: ApplyReadingOptions | boolean = {},
): Promise<void> {
  const resolved: ApplyReadingOptions = typeof options === 'boolean' ? { live: options } : options
  const live = !!resolved.live
  const profile = getQuotaState().profiles[key]
  if (!profile) return
  // A read that finished after Agent Quota was switched off is dropped; only its in-flight mark is cleared.
  if (!getQuotaState().config.enabled) return patchProfile(key, () => (live ? {} : { fetching: false }))
  const now = context.now()
  const session = windowOf(snapshot, 'session')
  const global = getQuotaState().config.agents[profile.agent]
  const wakeDelays = context.configsForProfile(key).map((config) => config.wake.delayMinutes)
  const wakeDelay = wakeDelays.length > 0 ? Math.max(...wakeDelays) : global.wake.delayMinutes
  if (replacesHeld(snapshot, profile, resolved, now)) {
    patchProfile(key, (current) => ({
      snapshot,
      lastGood: snapshot.error ? current.lastGood : snapshot,
      history: !snapshot.error && session ? pushSample(current.history, { at: now, usedPct: session.usedPct }) : current.history,
      errorStreak: snapshot.error ? current.errorStreak + 1 : 0,
      wake: snapshot.error ? current.wake : rememberReset(current.wake, snapshot, wakeDelay, now),
      ...(live || (snapshot.source === 'statusline' && !snapshot.error) ? { bridgeAt: snapshot.fetchedAt } : {}),
    }))
    await runGuards(context.api, key, snapshot, now)
  }
  patchProfile(key, (current) => ({
    ...(live ? {} : { fetching: false }),
    nextFetchAt: now + intervalForProfile(current, context.busy(), context.random, now),
  }))
}

/** Merge a detected terminal into its profile row, escalating schedule immediately while sub-agents run. */
export function mergeDetectedProfile(
  existing: ProfileQuota | undefined,
  terminal: TerminalAgent,
  now: number,
): ProfileQuota {
  const profile: ProfileQuota = existing ?? {
    key: terminal.profileKey,
    agent: terminal.agent,
    profileName: terminal.profileName,
    profileDir: terminal.profileDir,
    launcher: terminal.launcher,
    history: [],
    errorStreak: 0,
    nextFetchAt: now,
    fetching: false,
    wake: {},
    waking: false,
  }
  const merged = profile.launcher || !terminal.launcher
    ? profile
    : { ...profile, launcher: terminal.launcher, profileName: terminal.launcher }
  if (terminal.subAgentCount > 0 && !merged.fetching) {
    const staleBridge = merged.bridgeAt !== undefined && now - merged.bridgeAt > DANGER_RECORD_MS
    const targetAt = staleBridge ? now : Math.min(merged.nextFetchAt, now + DANGER_POLL_MS)
    return { ...merged, risk: 'danger', nextFetchAt: targetAt }
  }
  return merged
}

/** Read one profile (or, without a key, every profile) at the next tick instead of on its schedule. */
export function readProfilesNow(profileKey?: string): void {
  for (const profile of Object.values(getQuotaState().profiles)) {
    if (!profileKey || profile.key === profileKey) patchProfile(profile.key, () => ({ nextFetchAt: 0 }))
  }
}
