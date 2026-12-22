import { useState } from 'react'

import { Button, Dialog, Input, Radio, Toggle } from '../../ide/ui'

import { DURATIONS, expiryFor, formatDeadline, fromLocalInput, MAX_HOURS, scheduleFromStatus, toLocalInput, type Schedule } from './awakeSchedule'

const HINT = 'text-[length:var(--fs-small)] text-[var(--fg-subtle)]'
const FAILURE = 'text-[length:var(--fs-small)] text-[var(--danger)]'
const HEADING = 'mb-2 font-semibold text-[var(--fg-strong)]'

const MODES: ReadonlyArray<readonly [AlwaysAwakeMode, string, string]> = [
  ['activeOnly', 'While terminal or chat work is active', 'Prevent sleep only while a terminal or a chat has active work.'],
  ['always', 'Always during schedule', 'Prevent sleep for the entire selected schedule.'],
]

/** A labelled switch. It only changes the draft; Save applies it. */
function SwitchRow({ label, checked, disabled, onChange }: {
  label: string
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className={disabled ? 'text-[var(--fg-faint)]' : ''}>{label}</span>
      <Toggle aria-label={label} checked={checked} disabled={disabled} onChange={onChange} />
    </div>
  )
}

/** The overall switch in words: what runs now, or that a flipped switch still has to be saved. */
function stateText(enabled: boolean, status: AlwaysAwakeStatus): string {
  if (enabled !== status.enabled) return enabled ? 'On after you save' : 'Off after you save'
  if (!enabled) return 'Off'
  if (!status.keepingAwake) return 'On, waiting'
  const count = status.activeSessionCount
  return count > 0 ? `On, active · ${count} active session${count === 1 ? '' : 's'}` : 'On, active'
}

/** The Always Awake dialog, in the same window style as Settings. */
export default function AlwaysAwakeModal({
  status,
  onClose,
  onSaved,
}: {
  status: AlwaysAwakeStatus
  onClose: () => void
  onSaved: (next: AlwaysAwakeStatus) => void
}) {
  const [enabled, setEnabled] = useState(status.enabled)
  const [alwaysAwake, setAlwaysAwake] = useState(status.alwaysAwake)
  const [allowScreenSleep, setAllowScreenSleep] = useState(status.allowScreenSleep)
  const [mode, setMode] = useState<AlwaysAwakeMode>(status.mode)
  const [schedule, setSchedule] = useState<Schedule>(() => scheduleFromStatus(status))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const expiresAtMs = expiryFor(schedule)
  // The mode only matters while the plugin is on and not simply always awake, the schedule only in
  // its own mode.
  const conditional = enabled && !alwaysAwake
  const scheduled = conditional && mode === 'always'
  const canSave = !busy && (!enabled || status.supported) && (!scheduled || expiresAtMs !== null)

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const next = await window.omnitermAPI.alwaysAwake.setState({
        enabled,
        alwaysAwake,
        allowScreenSleep,
        mode,
        expiresAtMs: expiresAtMs ?? 0,
      })
      onSaved(next)
      onClose()
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Always Awake"
      width={460}
      keepInside
      footerStart={(
        <div role="status" className={`flex min-w-0 items-center gap-2 ${HINT}`}>
          <Toggle
            aria-label="Always Awake plugin"
            checked={enabled}
            disabled={!enabled && !status.supported}
            onChange={setEnabled}
          />
          <span>{stateText(enabled, status)}</span>
        </div>
      )}
      buttons={[{ label: 'Save', role: 'default', disabled: !canSave, onClick: () => void save() }]}
    >
      <div className="flex flex-col gap-5 p-4">
        <p className={HINT}>Prevent Windows sleep while OmniTerm is working.</p>
        {!status.supported && <p className={FAILURE}>Always Awake is currently supported on Windows only.</p>}
        {status.error && <p className={FAILURE}>{status.error}</p>}
        <div className="flex flex-col gap-3">
          <SwitchRow label="Always awake" checked={alwaysAwake} disabled={!enabled} onChange={setAlwaysAwake} />
          <SwitchRow
            label="Allow screen sleep (but not the device)"
            checked={allowScreenSleep}
            disabled={!enabled}
            onChange={setAllowScreenSleep}
          />
        </div>
        <fieldset disabled={!conditional} className="flex flex-col gap-2">
          <legend className={HEADING}>Mode</legend>
          {MODES.map(([value, label, hint]) => (
            <div key={value}>
              <Radio
                name="always-awake-mode"
                label={label}
                checked={mode === value}
                disabled={!conditional}
                onChange={() => setMode(value)}
              />
              <p className={`pl-6 ${HINT}`}>{hint}</p>
            </div>
          ))}
        </fieldset>
        <fieldset disabled={!scheduled} className={scheduled ? '' : 'opacity-60'}>
          <legend className={HEADING}>Keep awake for</legend>
          <div className="grid grid-cols-3 gap-2">
            {DURATIONS.map(([value, label]) => (
              <Button
                key={value}
                variant={schedule.duration === value ? 'primary' : 'secondary'}
                aria-pressed={schedule.duration === value}
                onClick={() => setSchedule((current) => ({ ...current, duration: value }))}
              >
                {label}
              </Button>
            ))}
          </div>
          {schedule.duration === 'hours' && (
            <label className="mt-2 flex items-center gap-2">
              <Input
                type="number"
                aria-label="Keep awake for hours"
                min={0.5}
                max={MAX_HOURS}
                step={0.5}
                value={Number.isFinite(schedule.hours) ? schedule.hours : ''}
                onChange={(event) => {
                  const hours = event.target.value === '' ? Number.NaN : Number(event.target.value)
                  setSchedule((current) => ({ ...current, hours }))
                }}
                className="w-20"
              />
              hours from now
            </label>
          )}
          {schedule.duration === 'custom' && (
            <Input
              type="datetime-local"
              aria-label="Keep awake until"
              value={Number.isFinite(schedule.customAt) ? toLocalInput(schedule.customAt) : ''}
              min={toLocalInput(Date.now())}
              onChange={(event) => {
                const customAt = fromLocalInput(event.target.value)
                setSchedule((current) => ({ ...current, customAt }))
              }}
              className="mt-2 w-full"
            />
          )}
          {/* The buttons alone never showed which instant was chosen. */}
          {expiresAtMs === null
            ? (
              <p className={`mt-2 ${FAILURE}`}>
                {schedule.duration === 'hours' ? `Enter more than 0 and at most ${MAX_HOURS} hours.` : 'Pick a time in the future.'}
              </p>
            )
            : <p className={`mt-2 ${HINT}`}>Until {formatDeadline(expiresAtMs)}</p>}
        </fieldset>
        {error && <p className={FAILURE}>{error}</p>}
      </div>
    </Dialog>
  )
}
