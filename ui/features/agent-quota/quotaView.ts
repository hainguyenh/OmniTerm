import type { Zone } from './quotaPolicy'

/** Which side of a quota the numbers and bars show. Limits, zones and guards always count used %. */
export const QUOTA_SHOWS = ['used', 'remaining'] as const
export type QuotaShow = (typeof QUOTA_SHOWS)[number]

/** `colorful` follows the zones of the user's limit; `muted` is grey, dark orange, then dark red. */
export const QUOTA_PALETTES = ['colorful', 'muted'] as const
export type QuotaPalette = (typeof QUOTA_PALETTES)[number]

/** How the user wants quota drawn (part of the display settings). */
export interface QuotaView {
  show: QuotaShow
  palette: QuotaPalette
}

export const DEFAULT_QUOTA_VIEW: QuotaView = { show: 'used', palette: 'colorful' }

export type MutedTone = 'low' | 'high' | 'max'

/** The muted palette's steps are plain used %, whatever the limit. Rounded, to match the number shown. */
export function mutedTone(usedPct: number): MutedTone {
  const pct = Math.round(usedPct)
  if (pct >= 90) return 'max'
  return pct >= 80 ? 'high' : 'low'
}

/** 0–100, as a used or a remaining share. */
export function shownPct(usedPct: number, show: QuotaShow): number {
  const used = Math.min(100, Math.max(0, usedPct))
  return show === 'remaining' ? 100 - used : used
}

/** The whole percent to print. Used is rounded first, so the two sides always add up to 100. */
export function shownWhole(usedPct: number, show: QuotaShow): number {
  return shownPct(Math.round(usedPct), show)
}

export const showWord = (show: QuotaShow): string => (show === 'remaining' ? 'left' : 'used')

/** "62% used" or "38% left". */
export const usageText = (usedPct: number, show: QuotaShow): string => `${shownWhole(usedPct, show)}% ${showWord(show)}`

/** The limit is always a used %, so next to a remaining number it says so. */
export const limitText = (limit: number, show: QuotaShow): string => `limit ${limit}%${show === 'remaining' ? ' used' : ''}`

/** The muted palette's colour as a value. */
export const mutedColor = (usedPct: number): string => `var(--aq-muted-${mutedTone(usedPct)})`

/** The class that sets `--aq-zone`, the colour of a bar and its number. */
export function toneClass(zone: Zone, usedPct: number, palette: QuotaPalette): string {
  return palette === 'muted' ? `aq-tone-${mutedTone(usedPct)}` : `aq-zone-${zone}`
}

/** The same colour as a value, for a bar that has no class of its own. */
export function toneColor(zone: Zone, usedPct: number, palette: QuotaPalette): string {
  return palette === 'muted' ? mutedColor(usedPct) : `var(--aq-${zone})`
}
