import styles from '../../ide/features/settings/pages/OmniTerm.module.css'
import { Button, Checkbox, Toggle } from '../../ide/ui'

/** Building blocks of the Agent Quota settings pages, drawn with the IDE's controls. */

/** The bare on/off switch of a feature, for rows that lay out their own label. */
export function Switch({ checked, onChange, ariaLabel }: { checked: boolean; onChange: () => void; ariaLabel: string }) {
  return <Toggle aria-label={ariaLabel} checked={checked} onChange={() => onChange()} />
}

/** One on/off option as on the IDE pages: checkbox and label, with what it does written below. */
export function CheckOption({ label, note, hint, checked, onChange, context }: {
  label: string
  /** A few words on the current effect. */
  note?: string
  /** The longer explanation. */
  hint?: string
  checked: boolean
  onChange: () => void
  /** Tells apart options with the same label (the agent); added to the name after the label. */
  context?: string
}) {
  return (
    <div>
      <Checkbox checked={checked} onChange={() => onChange()} label={label} aria-label={context && `${label}, ${context}`} />
      {note && <p className={`${styles.note} ${styles.optionNote}`}>{note}</p>}
      {hint && <p className={`${styles.note} ${styles.optionNote}`}>{hint}</p>}
    </div>
  )
}

/** A row of mutually exclusive buttons; the chosen one is `aria-pressed`. */
export function Segmented<T extends string>({ label, options, value, onChange }: {
  /** The group's accessible name; the visible caption is the row's. */
  label: string
  options: ReadonlyArray<{ value: T; text: string }>
  value: T
  onChange: (value: T) => void
}) {
  return (
    <span className={styles.inline} role="group" aria-label={label}>
      {options.map((option) => (
        <Button
          key={option.value}
          size="small"
          variant={value === option.value ? 'primary' : 'secondary'}
          aria-pressed={value === option.value}
          className={styles.capitalize}
          onClick={() => onChange(option.value)}
        >
          {option.text}
        </Button>
      ))}
    </span>
  )
}
