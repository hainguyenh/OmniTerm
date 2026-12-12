import { clearAllManualPauses, getQuotaState, quotaCommands, updateQuota } from './quotaStore'

/**
 * The master switch: persists `enabled`, and applies it to the store at once so work already in
 * flight sees it (the saved settings only reach the store a render later). Turning it on lifts the
 * manual pauses and asks every profile for a fresh reading; turning it off leaves the engine to
 * thaw what it froze (quotaEngine.ts).
 */
export function setQuotaEnabled(enabled: boolean): void {
  const { config } = getQuotaState()
  if (config.enabled === enabled) return
  const next = { ...config, enabled }
  if (enabled) clearAllManualPauses()
  updateQuota((state) => ({ ...state, config: next }))
  quotaCommands().saveConfig(next)
  if (enabled) quotaCommands().refresh()
}

export function toggleQuotaEnabled(): void {
  setQuotaEnabled(!getQuotaState().config.enabled)
}
