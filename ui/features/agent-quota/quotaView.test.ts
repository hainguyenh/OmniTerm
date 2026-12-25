import { describe, expect, it } from 'vitest'

import { lineTooltip, trackLabels } from './quotaPolicy'
import { mutedTone, shownPct, shownWhole, toneClass, toneColor, usageText } from './quotaView'

describe('quota view', () => {
  it('shows a reading as used or as what is left, always adding up to 100', () => {
    expect(usageText(62, 'used')).toBe('62% used')
    expect(usageText(62, 'remaining')).toBe('38% left')
    for (const used of [0, 0.5, 33.5, 99.5, 100]) {
      expect(shownWhole(used, 'used') + shownWhole(used, 'remaining')).toBe(100)
    }
    expect(shownPct(130, 'used')).toBe(100)
    expect(shownWhole(130, 'remaining')).toBe(0)
  })

  it('steps the muted colours at 80% and 90% used, by the number shown', () => {
    expect([0, 79.4, 79.5, 89.4, 89.5, 100].map(mutedTone)).toEqual(['low', 'low', 'high', 'high', 'max', 'max'])
  })

  it('colours by the limit zone, or by plain usage in the muted palette', () => {
    expect(toneClass('hot', 40, 'colorful')).toBe('aq-zone-hot')
    expect(toneClass('hot', 40, 'muted')).toBe('aq-tone-low')
    expect(toneColor('over', 95, 'colorful')).toBe('var(--aq-over)')
    expect(toneColor('over', 95, 'muted')).toBe('var(--aq-muted-max)')
  })

  it('fills a track with what is left and drops the danger-zone size there', () => {
    expect(trackLabels(40, 90, 'remaining')).toEqual({ used: { text: '60%', at: 30, fill: 60, inside: true }, danger: null })
  })

  it('keeps the remaining number clear of the limit marker', () => {
    // The centre of a 24% fill is next to the marker at 10%: the number goes after the fill.
    expect(trackLabels(76, 90, 'remaining').used).toMatchObject({ text: '24%', at: 24, inside: false })
    // Just after a 5% fill it would run into the marker, so it goes past that.
    expect(trackLabels(95, 90, 'remaining').used).toMatchObject({ text: '5%', at: 10, inside: false })
    expect(trackLabels(95, 50, 'remaining').used).toMatchObject({ text: '5%', at: 5, inside: false })
  })

  it('words the tooltip the same way, and says the limit counts used %', () => {
    const window = { kind: 'session' as const, label: 'Session', usedPct: 72, breakdown: [{ label: 'Opus', usedPct: 70 }] }
    expect(lineTooltip(window, 80, 0, 'remaining')).toBe('Session: 28% left · limit 80% used\nOpus: 30%')
  })
})
