import type { QuotaWindow } from './usage/types'
import type { DisplayConfig, IconConfig, LineSize } from './quotaConfig'

import { Row, Section } from '../../ide/features/settings/components/Form'
import styles from '../../ide/features/settings/pages/OmniTerm.module.css'
import { Checkbox, Input } from '../../ide/ui'
import { QuotaLine } from './QuotaLine'
import { WINDOW_KINDS, WINDOW_LABELS } from './quotaConfig'
import type { QuotaPalette, QuotaShow } from './quotaView'
import { CheckOption, Segmented } from './settingsControls'

const SIZES: ReadonlyArray<{ value: LineSize; text: string }> = [
  { value: 'thin', text: 'thin' },
  { value: 'normal', text: 'normal' },
  { value: 'thick', text: 'thick' },
]
const SHOWS: ReadonlyArray<{ value: QuotaShow; text: string }> = [
  { value: 'used', text: 'used' },
  { value: 'remaining', text: 'remaining' },
]
const PALETTES: ReadonlyArray<{ value: QuotaPalette; text: string }> = [
  { value: 'colorful', text: 'colorful' },
  { value: 'muted', text: 'muted' },
]
const PALETTE_NOTES: Record<QuotaPalette, string> = {
  colorful: 'green to red, by how close usage is to your limit',
  muted: 'grey, dark orange from 80% used, dark red from 90%',
}
const ICONS: Array<{ key: keyof IconConfig; label: string }> = [
  { key: 'agent', label: 'Agent icon' },
  { key: 'overrideBadge', label: 'Custom / global badge' },
  { key: 'resetCountdown', label: 'Reset countdown' },
  { key: 'wakeButton', label: 'Scheduled wake button' },
  { key: 'suspendState', label: 'Suspended indicator' },
]
/** A preview line per zone at the default 90% limit, so the colours and animations are visible. */
const PREVIEW = [30, 55, 68, 76, 85, 95].map((usedPct): QuotaWindow => ({ kind: 'session', label: 'Preview', usedPct }))

/**
 * The "Quota lines" group: how quota looks — used or remaining, colours, size, which windows, which
 * icons, the warning animations, weekly auto-hide and the pace glyph — above a live preview of the
 * draft.
 */
export function QuotaLinesSettings({ display, onChange, now }: {
  display: DisplayConfig
  onChange: (display: DisplayConfig) => void
  now: number
}) {
  const threshold = display.weeklyThresholdPct ?? 60
  return (
    <section className={styles.page} aria-label="Quota line display">
      <Section title="Look">
        <Row label="Show quota as">
          <Segmented label="Show quota as" options={SHOWS} value={display.show} onChange={(show) => onChange({ ...display, show })} />
        </Row>
        <Row label="Colors">
          <Segmented label="Colors" options={PALETTES} value={display.palette} onChange={(palette) => onChange({ ...display, palette })} />
          <span className={styles.note}>{PALETTE_NOTES[display.palette]}</span>
        </Row>
        <Row label="Size">
          <Segmented label="Size" options={SIZES} value={display.size} onChange={(size) => onChange({ ...display, size })} />
        </Row>
        <Row label="Lines">
          {WINDOW_KINDS.map((kind) => (
            <Checkbox
              key={kind}
              checked={display.lines[kind]}
              onChange={(on) => onChange({ ...display, lines: { ...display.lines, [kind]: on } })}
              label={WINDOW_LABELS[kind].long}
            />
          ))}
        </Row>
        <Row label="Icons">
          {ICONS.map(({ key, label }) => (
            <Checkbox
              key={key}
              checked={display.icons[key]}
              onChange={(on) => onChange({ ...display, icons: { ...display.icons, [key]: on } })}
              label={label}
            />
          ))}
        </Row>
      </Section>

      <Section title="Behaviour">
        <CheckOption
          label="Warning animations"
          note="lightning, fire and danger near the limit"
          hint="Off when the system asks for reduced motion."
          checked={display.animations}
          onChange={() => onChange({ ...display, animations: !display.animations })}
        />
        <CheckOption
          label="Pace glyph"
          note="turtle → superman beside the 5h line"
          hint="How fast usage is on track to land by the reset."
          checked={display.pace.enabled}
          onChange={() => onChange({ ...display, pace: { ...display.pace, enabled: !display.pace.enabled } })}
        />
        <CheckOption
          label="Quota strip above terminals"
          note="off: only the footer line"
          hint="Hide the strip over each terminal and keep the small quota line in the app footer."
          checked={display.paneStrip}
          onChange={() => onChange({ ...display, paneStrip: !display.paneStrip })}
        />
        <CheckOption
          label="Auto-hide weekly quota"
          note={`while under ${threshold}%`}
          hint={'Each terminal can still show or hide it with "Show weekly quota" in its quota settings.'}
          checked={display.weeklyAutoHide}
          onChange={() => onChange({ ...display, weeklyAutoHide: !display.weeklyAutoHide })}
        />
        {display.weeklyAutoHide && (
          <Row label="Hide while weekly usage is under">
            <Input
              type="number"
              min={0}
              max={100}
              value={threshold}
              onChange={(event) => onChange({ ...display, weeklyThresholdPct: Math.max(0, Math.min(100, Number(event.target.value) || 0)) })}
              className={styles.number}
              aria-label="Auto-hide weekly while usage is below this percentage"
            />
            <span className={styles.note}>%</span>
          </Row>
        )}
      </Section>

      <div className={`aq-strip aq-size-${display.size} ${styles.preview}`} aria-label="Preview">
        <div className="aq-lines">
          {PREVIEW.map((window) => (
            <QuotaLine key={window.usedPct} window={window} limit={90} animations={display.animations} showReset={false} now={now} view={display} />
          ))}
        </div>
      </div>
    </section>
  )
}
