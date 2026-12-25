import { useEffect, useRef, useState } from 'react'

import type { AgentKind } from './usage/types'
import type { AgentConfig, DisplayConfig, QuotaConfig } from './quotaConfig'

import styles from '../../ide/features/settings/pages/OmniTerm.module.css'
import { Button, Checkbox, Tabs } from '../../ide/ui'
import './agentQuota.css'
import { isSafePrompt } from './usage/prompt'
import { AgentSettingsCard } from './AgentSettingsCard'
import { ClaudeBridgeSettings } from './ClaudeBridgeSettings'
import { LoadingArtSettings } from './LoadingArtSettings'
import { QuotaLinesSettings } from './QuotaLinesSettings'
import { AGENT_KINDS } from './quotaConfig'
import { clearAllManualPauses, clearOverrides, getQuotaState, quotaCommands, useCoarseNow, useQuota } from './quotaStore'
import { setQuotaEnabled } from './quotaToggle'
import { QuotaSummaryForm } from './QuotaSummaryForm'
import { Tooltip } from '../../components/Tooltip'

type SettingsGroup = 'agents' | 'lines' | 'artwork'

const GROUPS: ReadonlyArray<{ id: SettingsGroup; label: string }> = [
  { id: 'agents', label: 'Agents' },
  { id: 'lines', label: 'Quota lines' },
  { id: 'artwork', label: 'Loading artwork' },
]

/** What a page shows: everything, only what the agents share, or one agent's own settings. */
export type QuotaSettingsScope = 'all' | 'shared' | AgentKind

interface AgentQuotaSettingsProps {
  refreshCustomArt?: () => void
  scope?: QuotaSettingsScope
}

function promptsValid(config: QuotaConfig): boolean {
  return AGENT_KINDS.every((agent) => {
    const wake = config.agents[agent].wake
    return wake.mode === 'off' || isSafePrompt(wake.prompt)
  })
}

/**
 * The Settings → Agents quota pages. With `scope` "shared" it leaves out the per-agent cards (each
 * agent has its own page, `scope` being that agent, which shows only its card). In full: a summary form (master switch, placement, animations, providers,
 * at-limit guard), then three groups — Agents (limits,
 * protection and wake-up per agent), Quota lines (how the pane strips look) and Loading artwork (the
 * busy-header art) — one at a time, each with a live preview of what it controls.
 *
 * Every field edits a local draft. Nothing reaches the engine, the pane bars, or disk until Apply —
 * so switching agents on/off, dragging a limit slider, or typing a wake prompt can't fire a save on
 * every keystroke, and a half-typed prompt can never be persisted.
 */
export default function AgentQuotaSettings({ refreshCustomArt = () => {}, scope = 'all' }: AgentQuotaSettingsProps) {
  const committed = useQuota((state) => state.config)
  const overrideCount = useQuota((state) => Object.keys(state.config.profiles).length + Object.keys(state.overrides).length)
  const now = useCoarseNow()
  const [draft, setDraft] = useState<QuotaConfig>(committed)
  const groups = scope === 'shared' ? GROUPS.filter(({ id }) => id !== 'agents') : GROUPS
  const [group, setGroup] = useState<SettingsGroup>(scope === 'shared' ? 'lines' : 'agents')
  const oneAgent = scope === 'all' || scope === 'shared' ? null : scope
  const [resetOverridesToo, setResetOverridesToo] = useState(false)
  const [applied, setApplied] = useState(false)
  const appliedTimerRef = useRef<number | null>(null)
  useEffect(() => () => { if (appliedTimerRef.current !== null) window.clearTimeout(appliedTimerRef.current) }, [])

  // Per-profile guardrails are edited from the panes, live: this form never owns them, so a pane
  // change while it is open neither marks it dirty nor is overwritten by its Apply.
  const dirty = JSON.stringify({ ...draft, profiles: committed.profiles }) !== JSON.stringify(committed)
  const canApply = dirty && promptsValid(draft)
  const saveAgent = (agent: AgentKind, next: AgentConfig) =>
    setDraft((prev) => ({ ...prev, agents: { ...prev.agents, [agent]: next } }))
  const saveDisplay = (display: DisplayConfig) => setDraft((prev) => ({ ...prev, display }))

  const handleApply = () => {
    if (!canApply) return
    for (const agent of AGENT_KINDS) {
      if (draft.agents[agent].enabled && !committed.agents[agent].enabled) clearAllManualPauses(agent)
      if (draft.agents[agent].suspendAtLimit && !committed.agents[agent].suspendAtLimit) clearAllManualPauses(agent)
    }
    quotaCommands().saveConfig({ ...draft, profiles: resetOverridesToo ? {} : getQuotaState().config.profiles })
    if (resetOverridesToo) clearOverrides()
    setResetOverridesToo(false)
    setApplied(true)
    appliedTimerRef.current = window.setTimeout(() => setApplied(false), 2000)
    quotaCommands().refresh()
  }
  const setEnabled = (enabled: boolean) => {
    setDraft((prev) => ({ ...prev, enabled }))
    setQuotaEnabled(enabled)
  }
  const handleReset = () => { setDraft(committed); setResetOverridesToo(false) }

  return (
    <div className={styles.page}>
      {!oneAgent && <QuotaSummaryForm draft={draft} onChange={setDraft} onEnabledChange={setEnabled} />}

      <div className={`${styles.inline} ${styles.applyBar}`}>
        {applied
          ? <span role="status" className={`${styles.grow} ${styles.ok}`}>Applied</span>
          : <span className={`${styles.grow} ${styles.note}`}>{dirty ? 'Unsaved changes' : 'No unsaved changes'}</span>}
        {overrideCount > 0 && (
          <Checkbox
            checked={resetOverridesToo}
            onChange={setResetOverridesToo}
            label={`Also reset ${overrideCount} profile${overrideCount === 1 ? '' : 's'} or terminal${overrideCount === 1 ? '' : 's'} with custom settings`}
          />
        )}
        <Button size="small" disabled={!dirty} onClick={handleReset}>Reset</Button>
        <Tooltip content={dirty && !promptsValid(draft) ? 'Fix a wake prompt before applying' : undefined} placement="top">
          {/* A disabled button gets no mouse events, so the tooltip belongs to a wrapper. */}
          <span className={styles.inline}>
            <Button size="small" variant="primary" disabled={!canApply} onClick={handleApply}>Apply</Button>
          </span>
        </Tooltip>
      </div>

      {oneAgent && (draft.enabled
        ? (
          <>
            <AgentSettingsCard agent={oneAgent} config={draft.agents[oneAgent]} view={draft.display} defaultExpanded onChange={(next) => saveAgent(oneAgent, next)} />
            {oneAgent === 'claude' && <ClaudeBridgeSettings />}
          </>
        )
        : <p className={styles.note}>Agent quota is off. Turn it on under Agents › Quota to monitor this agent.</p>)}

      {!oneAgent && draft.enabled && (
        <>
          <Tabs
            variant="compact"
            aria-label="Agent Quota settings groups"
            panelIdPrefix="aq-settings"
            items={groups.map(({ id, label }) => ({ id, label }))}
            activeId={group}
            onSelect={(id) => setGroup(id as SettingsGroup)}
          />

          <div role="tabpanel" id={`aq-settings-panel-${group}`} aria-labelledby={`aq-settings-tab-${group}`} className={styles.page}>
            {group === 'agents' && AGENT_KINDS.map((agent) => (
              <AgentSettingsCard
                key={agent}
                agent={agent}
                config={draft.agents[agent]}
                view={draft.display}
                defaultExpanded={agent === 'claude'}
                onChange={(next) => saveAgent(agent, next)}
              />
            ))}
            {group === 'agents' && <ClaudeBridgeSettings />}
            {group === 'lines' && <QuotaLinesSettings display={draft.display} onChange={saveDisplay} now={now} />}
            {group === 'artwork' && <LoadingArtSettings display={draft.display} onChange={saveDisplay} refreshCustomArt={refreshCustomArt} />}
          </div>
        </>
      )}
    </div>
  )
}
