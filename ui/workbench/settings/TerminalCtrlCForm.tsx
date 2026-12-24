import { NumberInput, Row, Section, Select } from '../../ide/features/settings/components/Form'
import styles from '../../ide/features/settings/pages/OmniTerm.module.css'
import { Checkbox } from '../../ide/ui'
import { CTRL_C_LIMITS, parseCtrlCSettings, type CtrlCSettings } from '../../terminal/ctrlCSettings'

const WITH_SELECTION = [
  { value: 'copy', label: 'Copy (recommended)' },
  { value: 'interrupt', label: 'Always send interrupt' },
] as const

const DOUBLE_PRESS = [
  { value: 'none', label: 'Interrupt again (keep pane)' },
  { value: 'close', label: 'Close session' },
] as const

/**
 * Settings › Tools › Terminal, top: the Ctrl+C rules. They
 * save at once, like the rest of the page, and open terminals follow them on the settings broadcast.
 */
export function TerminalCtrlCForm({ value, onChange }: { value: unknown; onChange: (next: CtrlCSettings) => void }) {
  const rules = parseCtrlCSettings(value)
  const set = (fields: Partial<CtrlCSettings>) => onChange({ ...rules, ...fields })
  return (
    <div className={styles.page}>
      <Section title="Ctrl+C">
        <Row label="Ctrl+C with selection">
          <Select
            aria-label="Ctrl+C with selection"
            value={rules.withSelection}
            options={WITH_SELECTION}
            onChange={(withSelection) => set({ withSelection })}
          />
        </Row>
        <Row label="Double Ctrl+C">
          <Select
            aria-label="Double Ctrl+C"
            value={rules.doublePress}
            options={DOUBLE_PRESS}
            onChange={(doublePress) => set({ doublePress })}
          />
        </Row>
        <Row label="Double-press window">
          <NumberInput
            aria-label="Double-press window"
            value={rules.windowMs}
            min={CTRL_C_LIMITS.windowMs.min}
            max={CTRL_C_LIMITS.windowMs.max}
            step={50}
            integer
            unit="ms"
            onChange={(windowMs) => set({ windowMs })}
          />
        </Row>
        <Row label="Keep tab after exit">
          <NumberInput
            aria-label="Keep tab after exit"
            value={rules.keepTabSeconds}
            min={CTRL_C_LIMITS.keepTabSeconds.min}
            max={CTRL_C_LIMITS.keepTabSeconds.max}
            integer
            unit="s after a single Ctrl+C (shows restart line)"
            onChange={(keepTabSeconds) => set({ keepTabSeconds })}
          />
        </Row>
        <Row label="Show hint">
          <Checkbox
            checked={rules.showHint}
            onChange={(showHint) => set({ showHint })}
            label={'"Press Ctrl+C again to confirm closing" toast'}
          />
        </Row>
      </Section>
    </div>
  )
}
