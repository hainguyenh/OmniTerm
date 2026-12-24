import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const css = (file: string) => fs.readFileSync(path.join(APP, file), 'utf8')
/** The declarations of the first rule for `selector` (no nested braces in these files' rules). */
const rule = (source: string, selector: string): string => {
  const start = source.indexOf(`${selector} {`)
  expect(start, `${selector} rule`).toBeGreaterThanOrEqual(0)
  return source.slice(start, source.indexOf('}', start))
}

describe('agent quota styles', () => {
  it('draws the unused track from the theme, not a fixed near-black (light-mode regression)', () => {
    const lines = css('agentQuota.css')
    expect(lines).toMatch(/--aq-track-bg:\s*color-mix\(in srgb, var\(--theme-bg\)/)
    expect(rule(lines, '.aq-track')).toContain('background: var(--aq-track-bg)')
    expect(rule(css('profilesDashboard.css'), '.aq-pd-bar')).toContain('background: var(--aq-track-bg)')
    expect(lines + css('profilesDashboard.css')).not.toContain('#15161e')
  })

  it('gives every quota line of a strip the same columns', () => {
    const lines = css('agentQuota.css')
    expect(rule(lines, '.aq-lines')).toContain('display: grid')
    expect(rule(lines, '.aq-line')).toContain('grid-template-columns: subgrid')
    expect(rule(lines, '.aq-line')).toContain('grid-column: 1 / -1')
  })

  // Regression: once the danger-zone number moved after the track, the weekly reset countdown was
  // squeezed to an ellipsis of nothing. The tracks shorten instead, and medium panes keep it.
  it('never clips or hides the reset countdown before the narrowest panes; the tracks shrink instead', () => {
    const lines = css('agentQuota.css')
    const reset = rule(lines, '.aq-reset')
    expect(reset).toContain('min-width: max-content')
    expect(reset).not.toContain('overflow: hidden')
    expect(rule(lines, '.aq-lines')).toMatch(/minmax\(40px, 1fr\) auto auto/)
    const medium = lines.slice(lines.indexOf('@container (max-width: 440px)'), lines.indexOf('@container (max-width: 240px)'))
    expect(medium).not.toContain('.aq-reset')
    expect(lines.slice(lines.indexOf('@container (max-width: 240px)'))).toContain('.aq-reset')
  })

  // Regression: a pane split two or more ways kept the full-height strip, since only panes under
  // 440px shrank anything, and then only the columns.
  it('scales the strip down in split panes, whatever the size setting', () => {
    const lines = css('agentQuota.css')
    const split = lines.slice(lines.indexOf('@container (max-width: 760px)'), lines.indexOf('@container (max-width: 440px)'))
    expect(lines.indexOf('@container (max-width: 760px)')).toBeGreaterThan(lines.indexOf('.aq-size-thick .aq-track {'))
    expect(rule(split, '.aq-strip .aq-track')).toContain('height: 10px')
    expect(rule(split, '.aq-strip .aq-track-value')).toContain('font-size: 8.5px')
    const medium = lines.slice(lines.indexOf('@container (max-width: 440px)'))
    expect(rule(medium, '.aq-strip .aq-track')).toContain('height: 9px')
  })

  // Feedback: the strip above each terminal was too tall, even on the thin setting.
  it('keeps the strip slim at every size setting', () => {
    const lines = css('agentQuota.css')
    const px = (selector: string) => Number(rule(lines, selector).match(/height:\s*(\d+)px/)?.[1])
    expect(px('.aq-size-thin .aq-track')).toBeLessThanOrEqual(9)
    expect(px('.aq-track')).toBeLessThanOrEqual(12)
    expect(px('.aq-size-thick .aq-track')).toBeLessThanOrEqual(15)
    expect(rule(lines, '.aq-strip')).toContain('padding: 1px 8px')
  })

  // The sweeps ran on `background-position` and `left`, which redraw or lay out the page each frame.
  it('moves the sweeps and the busy art with transforms only, and stops them on request', () => {
    const zones = css('zoneAnimations.css')
    const lines = css('agentQuota.css')
    const frames = (source: string, name: string) => source.slice(source.indexOf(`@keyframes ${name} {`)).split('\n}')[0]
    expect(lines).toContain("@import './zoneAnimations.css'")
    for (const name of ['aq-lightning', 'aq-flame-slide']) {
      expect(frames(zones, name)).toContain('transform: translateX(')
      expect(frames(zones, name)).not.toContain('background-position')
    }
    const travel = frames(css('headerBusyArt.css'), 'aq-busy-art-travel')
    expect(travel).toContain('100cqw')
    expect(travel).not.toMatch(/\bleft:/)
    expect(lines.slice(lines.indexOf('prefers-reduced-motion'))).toContain('.aq-fill::after')
  })

  it('paints the profiles dialog with a theme colour that exists', () => {
    expect(rule(css('profilesDashboard.css'), '.aq-pd-dialog')).toContain('background: var(--theme-popup-bg')
  })

  it('draws the horse and the airplane twice as large and every tier at half its former speed', () => {
    const art = css('headerBusyArt.css')
    for (const tier of ['onTrack', 'fast']) expect(rule(art, `.aq-busy-art-${tier}`)).toContain('--aq-art-tier-scale: 2')
    const travel = (tier: string) => rule(art, `.aq-busy-art-${tier}`).match(/--aq-art-travel:\s*([\d.]+)s/)?.[1]
    expect([travel('slow'), travel('onTrack'), travel('fast'), travel('overshooting')]).toEqual(['28', '18', '12', '7.6'])
    expect(rule(art, '.aq-busy-art > img')).toContain('pointer-events: none')
  })
})
