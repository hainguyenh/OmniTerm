import type { AgentKind } from './usage/types'
import type { QuotaConfig } from './quotaConfig'

import { Row, Section, Select } from '../../ide/features/settings/components/Form'
import styles from '../../ide/features/settings/pages/OmniTerm.module.css'
import { Checkbox } from '../../ide/ui'
import { confirmDisableSuspend } from './dangerConfirm'
import { AGENT_KINDS, AGENT_LABELS } from './quotaConfig'
import { QuotaMasterSwitch } from './QuotaMasterSwitch'
import { placementOf, withPlacement, type QuotaPlacement } from './quotaPlacement'

const PLACEMENTS: ReadonlyArray<{ value: QuotaPlacement; label: string }> = [
  { value: 'activity', label: 'Activity bar icon (quick settings)' },
  { value: 'footer', label: 'Footer status line (one chip per agent profile)' },
  { value: 'both', label: 'Activity bar icon + footer' },
  { value: 'hidden', label: 'Hidden' },
]

interface QuotaSummaryFormProps {
  draft: QuotaConfig
  onChange: (next: QuotaConfig) => void
  /** The master switch takes effect at once, not with Apply: a switch that waits would read as broken. */
  onEnabledChange: (enabled: boolean) => void
}

/**
 * The top of the Agent quota page (UI prototype, Settings › Plugins › Agent quota):
 * the master switch, placement, animations, monitored providers and the at-limit guard, as one form.
 * The per-agent cards below still edit each agent's limits and wake-up in detail.
 */
export function QuotaSummaryForm({ draft, onChange, onEnabledChange }: QuotaSummaryFormProps) {
  const monitored = AGENT_KINDS.filter((agent) => draft.agents[agent].enabled)
  const guarded = monitored.filter((agent) => draft.agents[agent].suspendAtLimit)
  const allGuarded = monitored.length > 0 && guarded.length === monitored.length
  const setAgent = (agent: AgentKind, fields: Partial<QuotaConfig['agents'][AgentKind]>, base = draft) =>
    ({ ...base, agents: { ...base.agents, [agent]: { ...base.agents[agent], ...fields } } })
  const setSuspend = (on: boolean) => {
    const next = monitored.reduce((config, agent) => setAgent(agent, { suspendAtLimit: on }, config), draft)
    if (on) onChange(next)
    else confirmDisableSuspend('Every monitored agent', () => onChange(next))
  }

  return (
    <Section title="Monitoring">
      <Row label="Agent quota" hint="Quota lines for AI agents in each terminal, and limit guards">
        <QuotaMasterSwitch enabled={draft.enabled} onChange={onEnabledChange} />
      </Row>
      <Row label="Display">
        <Select
          aria-label="Agent quota display"
          value={placementOf(draft)}
          options={PLACEMENTS}
          onChange={(placement) => onChange(withPlacement(draft, placement))}
        />
      </Row>
      <Row label="Animations">
        <Checkbox
          checked={draft.display.animations}
          onChange={(animations) => onChange({ ...draft, display: { ...draft.display, animations } })}
          label="Show animations (bar shimmer, pulse near the limit)"
        />
      </Row>
      <Row label="Providers">
        {AGENT_KINDS.map((agent) => (
          <Checkbox
            key={agent}
            checked={draft.agents[agent].enabled}
            onChange={(enabled) => onChange(setAgent(agent, { enabled }))}
            label={AGENT_LABELS[agent]}
          />
        ))}
      </Row>
      <Row label="At the limit">
        <Checkbox
          disabled={monitored.length === 0}
          checked={allGuarded}
          indeterminate={guarded.length > 0 && !allGuarded}
          onChange={() => setSuspend(!allGuarded)}
          label="Suspend the agent at its limit (wake-up per agent below)"
        />
      </Row>
      <Row label="Status">
        <span className={draft.enabled ? styles.pillOk : styles.pill}>{draft.enabled ? 'Running' : 'Off'}</span>
      </Row>
    </Section>
  )
}
