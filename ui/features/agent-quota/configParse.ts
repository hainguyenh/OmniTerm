/**
 * Small validators for the user-editable `settings.agentQuota` object, shared by the global
 * settings parser (quotaConfig.ts) and the per-profile guardrails parser (profileGuardrails.ts).
 */

export const MIN_LIMIT = 5
export const MAX_LIMIT = 100

export function clampLimit(value: number): number {
  return Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, Math.round(value)))
}

export const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export const bool = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback)

export const num = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

/** Local `HH:MM`. */
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
