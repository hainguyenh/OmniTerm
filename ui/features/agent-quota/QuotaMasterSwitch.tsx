import styles from '../../ide/features/settings/pages/OmniTerm.module.css'
import { Switch } from './settingsControls'

/** The Agent Quota on/off switch with its state spelled out, so it reads without the knob. */
export function QuotaMasterSwitch({ enabled, onChange }: { enabled: boolean; onChange: (enabled: boolean) => void }) {
  return (
    <span className={styles.inline}>
      <span className={enabled ? styles.title : styles.note} data-testid="aq-master-state">
        {enabled ? 'On' : 'Off'}
      </span>
      <Switch checked={enabled} onChange={() => onChange(!enabled)} ariaLabel="Agent Quota" />
    </span>
  )
}
