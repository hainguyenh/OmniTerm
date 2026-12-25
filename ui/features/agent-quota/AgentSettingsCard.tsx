import { ChevronDown, ChevronRight } from 'lucide-react'
import { useId, useState } from 'react'

import type { AgentKind, QuotaWindow, WindowKind } from './usage/types'
import type { AgentConfig, WakeMode } from './quotaConfig'
import type { QuotaView } from './quotaView'

import { Row, Section, Select } from '../../ide/features/settings/components/Form'
import styles from '../../ide/features/settings/pages/OmniTerm.module.css'
import { Checkbox, Input } from '../../ide/ui'
import { isSafePrompt } from './usage/prompt'
import { confirmDisableSuspend } from './dangerConfirm'
import { AgentIcon, QuotaLine } from './QuotaLine'
import { AGENT_LABELS, clampLimit, WINDOW_KINDS, WINDOW_LABELS } from './quotaConfig'
import { useCoarseNow } from './quotaStore'
import { CheckOption, Switch } from './settingsControls'

const WAKE_MODES: Array<{ value: WakeMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'afterReset', label: 'After each session reset' },
  { value: 'timeOfDay', label: 'Every day at a time' },
]

const MODEL_POOLS = [
  { value: 'auto', label: 'Auto (from agy settings)' },
  { value: 'gemini', label: 'Google (Gemini Models)' },
  { value: 'claude', label: 'Claude & GPT models' },
] as const

/** Sample usage for the limits preview, so each line shows how its limit colours a typical reading. */
const PREVIEW_USED: Record<WindowKind, number> = { session: 62, weekly: 48, monthly: 30 }

interface AgentSettingsCardProps {
  agent: AgentKind
  config: AgentConfig
  /** How the limits preview draws quota. */
  view: QuotaView
  onChange: (next: AgentConfig) => void
  defaultExpanded?: boolean
}

const minutes = (value: string, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(value) || 0)))

/** `5h 90% · Weekly 95% · Monthly 95% · Suspend on · Wake off` — the collapsed card's one line. */
function agentSummary(config: AgentConfig): string {
  if (!config.enabled) return 'Not monitored'
  const limits = WINDOW_KINDS.map((kind) => `${kind === 'session' ? '5h' : WINDOW_LABELS[kind].long} ${config.limits[kind]}%`)
  const wake = config.wake.mode === 'off' ? 'Wake off' : config.wake.mode === 'timeOfDay' ? `Wake ${config.wake.time}` : 'Wake after reset'
  return [...limits, `Suspend ${config.suspendAtLimit ? 'on' : 'off'}`, wake].join(' · ')
}

/**
 * One agent's global quota settings: a one-line summary row with the monitor switch, expanding to
 * Limits (with a live preview), Protection and Wake-up. A busy pane's header shows the loading
 * artwork (Loading artwork group), so there is no separate header icon to pick here. Edits go to the
 * parent's draft.
 */
export function AgentSettingsCard({ agent, config, view, onChange, defaultExpanded = false }: AgentSettingsCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const id = useId()
  const now = useCoarseNow()
  const patch = (fields: Partial<AgentConfig>) => onChange({ ...config, ...fields })
  const toggleSuspend = () => {
    if (config.suspendAtLimit) confirmDisableSuspend(AGENT_LABELS[agent], () => patch({ suspendAtLimit: false }))
    else patch({ suspendAtLimit: true })
  }
  const name = AGENT_LABELS[agent]
  const promptValid = isSafePrompt(config.wake.prompt)
  const open = expanded && config.enabled
  const Chevron = open ? ChevronDown : ChevronRight

  return (
    <section className={styles.card} aria-label={`${name} quota settings`}>
      <div className={styles.cardHead}>
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} ${name} settings`}
          disabled={!config.enabled}
          onClick={() => setExpanded((value) => !value)}
          className={styles.cardToggle}
        >
          {config.enabled && <Chevron className={styles.icon} />}
          <AgentIcon agent={agent} className={styles.icon} />
          <span className={styles.title}>{name}</span>
          <span className={`${styles.note} ${styles.ellipsis}`} data-testid={`${agent}-summary`}>{agentSummary(config)}</span>
        </button>
        <Switch checked={config.enabled} onChange={() => patch({ enabled: !config.enabled })} ariaLabel={`Monitor ${name}`} />
      </div>

      {open && (
        <div className={`${styles.cardBody} ${styles.page}`}>
          <Section title="Limits">
            <p className={styles.note}>The used % at which a window counts as exhausted: past it the line turns red and the agent can be suspended.</p>
            {WINDOW_KINDS.map((kind) => (
              <Row key={kind} label={WINDOW_LABELS[kind].long} htmlFor={`${id}-${kind}`}>
                <input
                  id={`${id}-${kind}`}
                  type="range" min={5} max={100} value={config.limits[kind]}
                  aria-label={`${name} ${WINDOW_LABELS[kind].long} limit`}
                  onChange={(event) => patch({ limits: { ...config.limits, [kind]: clampLimit(Number(event.target.value)) } })}
                  className={styles.range}
                />
                <span className={styles.value}>{config.limits[kind]}%</span>
              </Row>
            ))}
            {agent === 'agy' && (
              <Row label="Model pool">
                <Select
                  aria-label={`${name} model quota pool`}
                  value={config.agyModelFamily ?? 'auto'}
                  options={MODEL_POOLS}
                  onChange={(agyModelFamily) => patch({ agyModelFamily })}
                />
              </Row>
            )}
            <div className={`aq-strip aq-size-normal ${styles.preview}`} aria-label={`${name} limits preview`}>
              <div className="aq-lines">
                {WINDOW_KINDS.map((kind) => {
                  const window: QuotaWindow = { kind, label: 'Preview', usedPct: PREVIEW_USED[kind] }
                  return <QuotaLine key={kind} window={window} limit={config.limits[kind]} animations={false} showReset={false} now={now} view={view} />
                })}
              </div>
            </div>
          </Section>

          <Section title="Protection">
            <CheckOption
              label="Suspend at limit"
              note="freeze the agent and its sub-agents"
              hint="Freeze the agent and its AI sub-agents when a limit is reached. Scripts keep running."
              checked={config.suspendAtLimit}
              onChange={toggleSuspend}
              context={name}
            />
            <CheckOption
              label="Resume after reset"
              note="thaw once usage is under every limit"
              checked={config.autoResume}
              onChange={() => patch({ autoResume: !config.autoResume })}
              context={name}
            />
            <Row label="Resume delay (min)" htmlFor={`${id}-delay`} hint="Minutes after a reset before resuming, so the provider has really rolled over.">
              <Input id={`${id}-delay`} type="number" min={0} max={120} value={config.resumeDelayMinutes} className={styles.number}
                onChange={(event) => patch({ resumeDelayMinutes: minutes(event.target.value, 0, 120) })} />
            </Row>
            <Row label="Watch after suspend (min)" htmlFor={`${id}-guard`} hint="How long usage keeps being checked often after a suspend.">
              <Input id={`${id}-guard`} type="number" min={1} max={60} value={config.guardMinutes} className={styles.number}
                onChange={(event) => patch({ guardMinutes: minutes(event.target.value, 1, 60) })} />
            </Row>
            <div className={styles.inline}>
              <Checkbox
                checked={config.hardStopAtPct !== null}
                onChange={(on) => patch({ hardStopAtPct: on ? 99 : null })}
                label="Stop if usage still rises past"
              />
              <Input type="number" min={5} max={100} disabled={config.hardStopAtPct === null} value={config.hardStopAtPct ?? 99}
                aria-label="Hard stop percentage" className={styles.number}
                onChange={(event) => patch({ hardStopAtPct: clampLimit(Number(event.target.value)) })} />
              <span className={styles.note}>%</span>
            </div>
            <CheckOption
              label="Auto-continue on interrupted response"
              note="send prompt if response stopped arriving after resume"
              checked={config.resumeRecovery.enabled}
              onChange={() => patch({ resumeRecovery: { ...config.resumeRecovery, enabled: !config.resumeRecovery.enabled } })}
              context={name}
            />
            {config.resumeRecovery.enabled && (
              <>
                <Row label="Check delay (s)" htmlFor={`${id}-check`} hint="Seconds to wait after resume before checking for interrupted response error.">
                  <Input id={`${id}-check`} type="number" min={1} max={30} value={config.resumeRecovery.delaySeconds} className={styles.number}
                    onChange={(event) => patch({ resumeRecovery: { ...config.resumeRecovery, delaySeconds: minutes(event.target.value, 1, 30) } })} />
                </Row>
                <Row label="Continue command" htmlFor={`${id}-continue`} hint="Command to send into the terminal when the interrupted error is detected (e.g. continue or tiếp tục).">
                  <Input id={`${id}-continue`} maxLength={120} value={config.resumeRecovery.prompt} className={styles.fill}
                    aria-label={`${name} continue command`}
                    onChange={(event) => patch({ resumeRecovery: { ...config.resumeRecovery, prompt: event.target.value } })} />
                </Row>
              </>
            )}
          </Section>

          <Section title="Wake-up">
            <p className={styles.note}>Sends one tiny prompt so a new session window starts on time. Only profiles open in a terminal are woken.</p>
            <Row label="Schedule">
              <Select
                aria-label={`${name} wake-up schedule`}
                value={config.wake.mode}
                options={WAKE_MODES}
                onChange={(mode) => patch({ wake: { ...config.wake, mode } })}
              />
            </Row>
            {config.wake.mode === 'timeOfDay' && (
              <Row label="Time">
                <Input type="time" value={config.wake.time} aria-label="Wake time"
                  onChange={(event) => event.target.value && patch({ wake: { ...config.wake, time: event.target.value } })} />
              </Row>
            )}
            {config.wake.mode === 'afterReset' && (
              <Row label="After the reset">
                <Input type="number" min={0} max={120} value={config.wake.delayMinutes} aria-label="Minutes after the reset" className={styles.number}
                  onChange={(event) => patch({ wake: { ...config.wake, delayMinutes: minutes(event.target.value, 0, 120) } })} />
                <span className={styles.note}>min</span>
              </Row>
            )}
            {config.wake.mode !== 'off' && (
              <Row label="Prompt" htmlFor={`${id}-prompt`}>
                <Input id={`${id}-prompt`} maxLength={120} value={config.wake.prompt} className={styles.fill} invalid={!promptValid}
                  onChange={(event) => patch({ wake: { ...config.wake, prompt: event.target.value } })} />
              </Row>
            )}
            {config.wake.mode !== 'off' && !promptValid && <p className={styles.error}>Use letters, digits and simple punctuation only.</p>}
          </Section>
        </div>
      )}
    </section>
  )
}
