import { useState } from 'react'
import { MoonStar, X } from 'lucide-react'
import { useEscToClose } from '../../hooks/useEscToClose'
import { DURATIONS, expiryFor, formatDeadline, fromLocalInput, MAX_HOURS, scheduleFromStatus, toLocalInput, type Schedule } from './awakeSchedule'

export default function AlwaysAwakeModal({
  status,
  onClose,
  onSaved,
}: {
  status: AlwaysAwakeStatus
  onClose: () => void
  onSaved: (next: AlwaysAwakeStatus) => void
}) {
  const [mode, setMode] = useState<AlwaysAwakeMode>(status.mode)
  const [schedule, setSchedule] = useState<Schedule>(() => scheduleFromStatus(status))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const expiresAtMs = expiryFor(schedule)

  useEscToClose(false, onClose, onClose)

  const save = async () => {
    if (expiresAtMs === null) return
    setBusy(true)
    setError(null)
    try {
      const next = await window.omnitermAPI.alwaysAwake.setState({
        enabled: true,
        mode,
        expiresAtMs,
      })
      onSaved(next)
      onClose()
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const disable = async () => {
    setBusy(true)
    setError(null)
    try {
      onSaved(await window.omnitermAPI.alwaysAwake.disable())
      onClose()
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center backdrop-blur-sm p-4"
      style={{ backgroundColor: 'var(--theme-overlay)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      {/* The width is an inline style, not a `w-[…]` utility: this component ships from plugins/, and a
          build whose Tailwind content globs miss that directory emits no rule for the class, leaving the
          panel to stretch the full viewport. A style attribute cannot be purged. */}
      <div
        className="bg-theme-popup rounded-2xl border border-theme-border shadow-2xl overflow-hidden"
        style={{ width: '28.8rem', maxWidth: '100%' }}
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-theme-border">
          <div className="flex items-start gap-3 min-w-0">
            <span
              className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
              style={{ backgroundColor: 'var(--theme-hover-bg)', color: 'var(--theme-accent)' }}
            >
              <MoonStar className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-theme-fg">Always Awake</h2>
              <p className="text-[11px] leading-snug text-theme-dim">Prevent Windows sleep while OmniTerm is working.</p>
            </div>
          </div>
          <button type="button" onClick={onClose} title="Close" className="shrink-0 rounded-lg p-1 text-theme-dim hover:bg-theme-hover hover:text-theme-fg">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-5 py-4 space-y-4">
          {!status.supported && <p className="text-xs text-theme-error">Always Awake is currently supported on Windows only.</p>}
          {status.error && <p className="text-xs text-theme-error">{status.error}</p>}
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold text-theme-fg">Mode</legend>
            <label className={`flex items-start gap-2 rounded-lg border px-3 py-2 cursor-pointer transition-colors ${mode === 'activeOnly' ? 'border-theme-accent bg-theme-hover' : 'border-theme-border'}`}>
              <input
                type="radio"
                name="always-awake-mode"
                value="activeOnly"
                checked={mode === 'activeOnly'}
                onChange={() => setMode('activeOnly')}
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                style={{ accentColor: 'var(--theme-accent)' }}
              />
              <span>
                <span className="block text-xs font-medium text-theme-fg">While terminal work is active</span>
                <span className="block text-[10px] text-theme-dim">Prevent sleep only while a terminal has active work.</span>
              </span>
            </label>
            <label className={`flex items-start gap-2 rounded-lg border px-3 py-2 cursor-pointer transition-colors ${mode === 'always' ? 'border-theme-accent bg-theme-hover' : 'border-theme-border'}`}>
              <input
                type="radio"
                name="always-awake-mode"
                value="always"
                checked={mode === 'always'}
                onChange={() => setMode('always')}
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                style={{ accentColor: 'var(--theme-accent)' }}
              />
              <span>
                <span className="block text-xs font-medium text-theme-fg">Always during schedule</span>
                <span className="block text-[10px] text-theme-dim">Prevent sleep for the entire selected schedule.</span>
              </span>
            </label>
          </fieldset>
          <div>
            <p className="text-xs font-semibold text-theme-fg mb-2">Keep awake for</p>
            <div className="grid grid-cols-3 gap-2">
              {DURATIONS.map(([value, label]) => {
                const selected = schedule.duration === value
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSchedule((current) => ({ ...current, duration: value }))}
                    className="rounded-lg border px-2 py-2 text-[11px] font-semibold transition-colors"
                    // Inline, for the same purge reason as the panel width, and because the selected
                    // state used to be a bare accent-coloured border and label — invisible against a
                    // light theme, so the group read as stuck on its default no matter what was picked.
                    style={{
                      borderColor: selected ? 'var(--theme-accent)' : 'var(--theme-border)',
                      backgroundColor: selected ? 'var(--theme-accent)' : 'transparent',
                      color: selected ? 'var(--theme-accent-fg, #1a1b26)' : 'var(--theme-dim)',
                    }}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
            {/* The buttons alone never showed which instant was chosen, so a changed schedule looked
                identical to the default. */}
            {schedule.duration === 'hours' && (
              <label className="mt-2 flex items-center gap-2 text-xs text-theme-dim">
                <input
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
                  className="w-20 rounded-lg border border-theme-border bg-theme-bg px-2 py-1.5 text-xs text-theme-fg focus:border-theme-accent focus:outline-none"
                />
                hours from now
              </label>
            )}
            {schedule.duration === 'custom' && (
              <input
                type="datetime-local"
                aria-label="Keep awake until"
                value={Number.isFinite(schedule.customAt) ? toLocalInput(schedule.customAt) : ''}
                min={toLocalInput(Date.now())}
                onChange={(event) => {
                  const customAt = fromLocalInput(event.target.value)
                  setSchedule((current) => ({ ...current, customAt }))
                }}
                className="mt-2 w-full rounded-lg border border-theme-border bg-theme-bg px-2 py-1.5 text-xs text-theme-fg focus:border-theme-accent focus:outline-none"
              />
            )}
            {expiresAtMs === null
              ? (
                <p className="mt-2 text-[11px] text-theme-error">
                  {schedule.duration === 'hours' ? `Enter more than 0 and at most ${MAX_HOURS} hours.` : 'Pick a time in the future.'}
                </p>
              )
              : <p className="mt-2 text-[11px] text-theme-dim">Until {formatDeadline(expiresAtMs)}</p>}
          </div>
          <div
            role="status"
            className="flex items-center gap-3 rounded-xl border px-4 py-3"
            style={{
              backgroundColor: 'var(--theme-hover-bg)',
              borderColor: status.enabled ? 'var(--theme-accent)' : 'var(--theme-border)',
            }}
          >
            {/* A real switch, not just an ON/OFF readout: flipping it acts immediately — ON applies the
                selected mode/schedule (same as Save), OFF disables (same as the footer Off button).
                Inline styles for the same Tailwind-purge reason as the panel width above. */}
            <button
              type="button"
              role="switch"
              aria-checked={status.enabled}
              aria-label="Always Awake"
              disabled={busy || !status.supported || (!status.enabled && expiresAtMs === null)}
              onClick={() => (status.enabled ? void disable() : void save())}
              className="relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50"
              style={{ backgroundColor: status.enabled ? 'var(--theme-accent)' : 'var(--theme-border)' }}
            >
              <span
                className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${status.enabled ? 'left-[18px]' : 'left-0.5'}`}
              />
            </button>
            <div className="min-w-0">
              {/* The ON/OFF word stays in text so the state never reads through colour alone. */}
              <p
                className="text-xs font-bold tracking-wide"
                style={{ color: status.enabled ? 'var(--theme-accent)' : 'var(--theme-dim)' }}
              >
                {status.enabled ? 'Always Awake is ON' : 'Always Awake is OFF'}
              </p>
              <p className="mt-1 text-[11px] text-theme-dim">
                <span>{status.enabled ? (status.keepingAwake ? 'Active' : 'Enabled, waiting') : 'Off'}</span>
                {status.enabled && status.activeSessionCount > 0 && (
                  <span> · {status.activeSessionCount} active session{status.activeSessionCount === 1 ? '' : 's'}</span>
                )}
              </p>
            </div>
          </div>
          {error && <p className="text-xs text-theme-error">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-theme-border px-5 py-3">
          <button type="button" disabled={busy} onClick={() => void disable()} className="px-3 py-1.5 rounded-lg border border-theme-border text-xs text-theme-error hover:bg-theme-hover disabled:opacity-50">Off</button>
          <button type="button" disabled={busy || !status.supported || expiresAtMs === null} onClick={() => void save()} className="px-4 py-1.5 rounded-lg bg-[var(--theme-accent)] text-theme-accent-fg text-xs font-semibold disabled:opacity-50">Save</button>
        </div>
      </div>
    </div>
  )
}
