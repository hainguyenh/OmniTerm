import { Switch } from './settingsControls'

/** The Agent Quota on/off switch with its state spelled out, so it reads without the knob. */
export function QuotaMasterSwitch({ enabled, onChange }: { enabled: boolean; onChange: (enabled: boolean) => void }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`text-[11px] font-semibold tabular-nums ${enabled ? 'text-theme-accent' : 'text-theme-dim'}`} data-testid="aq-master-state">
        {enabled ? 'On' : 'Off'}
      </span>
      <Switch checked={enabled} onChange={() => onChange(!enabled)} ariaLabel="Agent Quota" />
    </span>
  )
}
