import { AlarmClock, Check, Globe, Play, RotateCcw, SlidersHorizontal, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import type { WindowKind } from './usage/types'
import type { ProfileOverride } from './profileGuardrails'
import type { AgentOverride, WakeMode } from './quotaConfig'
import type { InstanceOverride, TerminalAgent } from './quotaStore'

import ToggleRow from '../../components/ToggleRow'
import { confirmDisableSuspend, confirmResumeNow } from './dangerConfirm'
import { isSafePrompt } from './usage/prompt'
import { profileOverrideOf } from './profileGuardrails'
import { AGENT_LABELS, clampLimit, effectiveConfig, pruneOverride, wakeConfigWithEnabled, WINDOW_LABELS } from './quotaConfig'
import { isHeld } from './quotaGuard'
import { isWeeklyVisible } from './quotaPolicy'
import { clearManualPause, quotaCommands, setEditing, setOverride, setProfileOverride, useQuota } from './quotaStore'
import { Tooltip } from '../../components/Tooltip'

const WAKE_MODES: Array<{ id: WakeMode; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'afterReset', label: 'After each session reset' },
  { id: 'timeOfDay', label: 'Every day at a time' },
]

/** Why the weekly line is shown or hidden in this terminal: its own choice, or the global rules. */
function weeklyToggleNote(choice: boolean | undefined, shown: boolean, threshold: number): string {
  if (choice === true) return 'Always shown for this profile.'
  if (choice === false) return 'Always hidden for this profile.'
  return shown
    ? 'Shown by the global rules; switch off to hide it here.'
    : `Hidden while weekly usage is below ${threshold}% (global rules).`
}

const FIELD = 'bg-theme-bg border border-theme-border rounded-lg text-xs text-theme-fg px-2 py-1 focus:outline-none focus:border-theme-accent'

/** The profile's shared guardrails with this process's monitoring pause on top. */
function combine(shared: ProfileOverride | undefined, pause: InstanceOverride | undefined): AgentOverride | undefined {
  return shared || pause ? { ...shared, ...pause } : undefined
}

/**
 * The guardrails of this terminal's agent profile. They are shared by every pane running the same
 * profile and persisted in settings (profileGuardrails.ts); only "Monitor this terminal" pauses
 * this one agent process, in memory.
 */
export function QuotaOverridePopover({
  terminal,
  anchorRef,
}: {
  terminal: TerminalAgent
  anchorRef?: React.RefObject<HTMLElement | null>
}) {
  const global = useQuota((state) => state.config.agents[terminal.agent])
  const sharedEntry = useQuota((state) => state.config.profiles[terminal.profileKey])
  const pause = useQuota((state) => state.overrides[terminal.instanceKey])
  const committed = useMemo(() => combine(profileOverrideOf(sharedEntry), pause), [sharedEntry, pause])
  const guard = useQuota((state) => state.guards[terminal.instanceKey])
  const windows = useQuota((state) => state.profiles[terminal.profileKey]?.lastGood?.windows)
  const display = useQuota((state) => state.config.display)
  // Edits land in a local draft first — nothing here reaches the running engine until Apply, so
  // dragging a slider can't misfire a suspend/resume decision on a half-typed prompt.
  const [draft, setDraft] = useState<AgentOverride | undefined>(committed)
  // Another pane of this profile (or window) changed the shared value: follow it unless this
  // popover holds edits of its own.
  const [baseline, setBaseline] = useState(committed)
  if (baseline !== committed) {
    setBaseline(committed)
    if (JSON.stringify(draft ?? null) === JSON.stringify(baseline ?? null)) setDraft(committed)
  }
  const [applied, setApplied] = useState(false)
  const [position, setPosition] = useState<{ top?: number; bottom?: number; right: number; maxHeight?: string } | null>(null)
  const appliedTimerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => () => {
    mountedRef.current = false
    if (appliedTimerRef.current !== null) {
      window.clearTimeout(appliedTimerRef.current)
      appliedTimerRef.current = null
    }
  }, [])
  useEffect(() => {
    const updatePosition = () => {
      if (!anchorRef?.current) return
      const rect = anchorRef.current.getBoundingClientRect()
      const popoverWidth = 288
      const right = Math.max(8, Math.min(window.innerWidth - rect.right, window.innerWidth - popoverWidth - 8))
      const spaceBelow = window.innerHeight - rect.bottom
      const spaceAbove = rect.top
      if (spaceBelow < 280 && spaceAbove > spaceBelow) {
        setPosition({
          bottom: Math.max(8, window.innerHeight - rect.top + 4),
          right,
          maxHeight: `${Math.max(160, spaceAbove - 16)}px`,
        })
      } else {
        setPosition({
          top: Math.max(8, rect.bottom + 4),
          right,
          maxHeight: `${Math.max(160, spaceBelow - 16)}px`,
        })
      }
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [anchorRef])
  useEffect(() => {
    const closeOnOutside = (event: MouseEvent) => {
      const target = event.target as Node
      if (anchorRef?.current?.contains(target)) return
      if (!rootRef.current?.contains(target)) setEditing(null)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setEditing(null)
    }
    document.addEventListener('mousedown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [anchorRef])

  const config = effectiveConfig(global, draft)
  const committedConfig = effectiveConfig(global, committed)
  const kinds: WindowKind[] = windows && windows.length > 0 ? windows.map((window) => window.kind) : ['session', 'weekly']
  const weeklyWindow = windows?.find((window) => window.kind === 'weekly')
  // The toggle mirrors what the strip shows, so a line the rules show can be switched off too.
  const weeklyShown = isWeeklyVisible(weeklyWindow, display, draft?.showWeekly)
  const wakeEnabled = config.wake.mode !== 'off'
  const hasWakeOverride = draft?.wake !== undefined
  const promptValid = !wakeEnabled || isSafePrompt(config.wake.prompt)
  const pruned = pruneOverride(global, draft ?? {})
  const dirty = JSON.stringify(pruned) !== JSON.stringify(committed ?? null)

  const apply = (patch: AgentOverride) => {
    setDraft((prev) => ({ ...prev, ...patch, limits: { ...prev?.limits, ...patch.limits } }))
  }

  const toggleSuspend = () => {
    if (config.suspendAtLimit) confirmDisableSuspend(`${AGENT_LABELS[terminal.agent]} on profile ${terminal.profileName}, in every terminal running it,`, () => apply({ suspendAtLimit: false }))
    else apply({ suspendAtLimit: true })
  }

  const handleApply = () => {
    if (!promptValid) return
    const { enabled, ...shared } = pruned ?? {}
    setProfileOverride(terminal, shared)
    setOverride(terminal.instanceKey, enabled === undefined ? null : { enabled })
    if (!committedConfig.enabled && config.enabled) {
      clearManualPause(terminal.instanceKey)
      quotaCommands().refresh(terminal.profileKey)
    }
    setApplied(true)
    if (appliedTimerRef.current !== null) {
      window.clearTimeout(appliedTimerRef.current)
    }
    appliedTimerRef.current = window.setTimeout(() => {
      appliedTimerRef.current = null
      if (mountedRef.current) {
        setApplied(false)
      }
    }, 2000)
  }

  const handleReset = () => setDraft(committed)
  const handleCancel = () => { setDraft(committed); setEditing(null) }

  const content = (
    <div
      ref={rootRef}
      role="dialog"
      aria-label="Quota limits for this profile"
      className="fixed z-50 w-72 p-3 rounded-xl border border-theme-border bg-theme-popup shadow-2xl text-xs text-theme-fg flex flex-col gap-2.5 overflow-y-auto custom-scrollbar"
      style={position ?? { top: 40, right: 8 }}
    >
      <div className="flex items-center gap-2">
        {pruned ? <SlidersHorizontal className="w-3.5 h-3.5 aq-override" /> : <Globe className="w-3.5 h-3.5 text-theme-dim" />}
        <div className="flex-1 min-w-0">
          <div className="font-semibold truncate">{AGENT_LABELS[terminal.agent]} · {terminal.profileName}</div>
          <div className="text-[10px] text-theme-dim">{pruned ? 'Custom settings, shared by every terminal on this profile' : 'Using global settings'}</div>
        </div>
        <button type="button" aria-label="Close" className="aq-icon-button" onClick={handleCancel}>
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {kinds.map((kind) => (
        <label key={kind} className="flex items-center gap-2">
          <span className="w-20 text-theme-dim">{WINDOW_LABELS[kind].long}</span>
          <input
            type="range"
            min={5}
            max={100}
            value={config.limits[kind]}
            aria-label={`${WINDOW_LABELS[kind].long} limit for this profile`}
            onChange={(event) => apply({ limits: { [kind]: clampLimit(Number(event.target.value)) } })}
            className="flex-1 accent-[var(--theme-accent)]"
          />
          <span className="w-9 text-right tabular-nums">{config.limits[kind]}%</span>
        </label>
      ))}

      {kinds.includes('weekly') && (
        <ToggleRow
          label="Show weekly quota"
          description={weeklyToggleNote(draft?.showWeekly, weeklyShown, display.weeklyThresholdPct ?? 60)}
          checked={weeklyShown}
          onChange={() => apply({ showWeekly: !weeklyShown })}
          ariaLabel="Show the weekly quota line for this profile"
        />
      )}

      {terminal.agent === 'agy' && (
        <label className="flex items-center gap-2 text-theme-fg">
          <span className="w-20 text-theme-dim">Model pool</span>
          <select
            value={draft?.agyModelFamily ?? global.agyModelFamily ?? 'auto'}
            aria-label="Antigravity model quota pool"
            className={`${FIELD} flex-1 min-w-0`}
            onChange={(event) => apply({ agyModelFamily: event.target.value as 'auto' | 'gemini' | 'claude' })}
          >
            <option value="auto">Auto (from agy settings)</option>
            <option value="gemini">Google (Gemini Models)</option>
            <option value="claude">Claude & GPT models</option>
          </select>
        </label>
      )}

      <ToggleRow
        label="Monitor this terminal"
        description={config.enabled ? 'Quota reads and guard actions are active for this agent process.' : 'Paused for this agent process until you enable it again.'}
        checked={config.enabled}
        onChange={() => {
          const next = !config.enabled
          if (next) {
            clearManualPause(terminal.instanceKey)
            apply({ enabled: true })
          } else {
            apply({ enabled: false })
          }
        }}
        ariaLabel="Monitor this terminal's agent"
      />

      <ToggleRow
        label="Suspend at limit"
        description="Freeze this agent and its sub-agents when a limit is reached."
        checked={config.suspendAtLimit}
        onChange={toggleSuspend}
        ariaLabel="Suspend this profile's agents at the limit"
      />
      <ToggleRow
        label="Resume after reset"
        description="Thaw automatically once the window resets."
        checked={config.autoResume}
        onChange={() => apply({ autoResume: !config.autoResume })}
        ariaLabel="Resume this profile's agents after the reset"
      />

      <section className="flex flex-col gap-2 border-t border-theme-border pt-2" aria-label="Wake-up settings for this profile">
        <ToggleRow
          icon={<AlarmClock className="w-3.5 h-3.5" />}
          label="Scheduled wake-up"
          description={hasWakeOverride ? 'Custom schedule for this profile.' : wakeEnabled ? 'Inherited from global settings.' : 'Off globally; enable it for this profile.'}
          checked={wakeEnabled}
          onChange={() => apply({ wake: wakeConfigWithEnabled(global, config, !wakeEnabled) })}
          ariaLabel="Enable scheduled wake-up for this profile"
        />
        <div className="flex flex-col gap-1.5 text-[11px] text-theme-dim">
          <label className="flex items-center gap-2">
            <span className="w-16">Schedule</span>
            <select
              value={config.wake.mode}
              aria-label="Terminal wake-up schedule"
              className={`${FIELD} flex-1 min-w-0`}
              onChange={(event) => apply({ wake: { ...config.wake, mode: event.target.value as WakeMode } })}
            >
              {WAKE_MODES.map((mode) => <option key={mode.id} value={mode.id}>{mode.label}</option>)}
            </select>
          </label>
          {config.wake.mode === 'timeOfDay' && (
            <label className="flex items-center gap-2">
              <span className="w-16">Wake time</span>
              <input
                type="time"
                value={config.wake.time}
                aria-label="Terminal wake time"
                className={FIELD}
                onChange={(event) => event.target.value && apply({ wake: { ...config.wake, time: event.target.value } })}
              />
            </label>
          )}
          {config.wake.mode === 'afterReset' && (
            <label className="flex items-center gap-2">
              <span className="w-16">Delay</span>
              <input
                type="number"
                min={0}
                max={120}
                value={config.wake.delayMinutes}
                aria-label="Terminal minutes after the reset"
                className={`${FIELD} w-16`}
                onChange={(event) => apply({ wake: { ...config.wake, delayMinutes: Math.min(120, Math.max(0, Math.round(Number(event.target.value) || 0))) } })}
              />
              <span>min after reset</span>
            </label>
          )}
          {wakeEnabled && (
            <label className="flex items-center gap-2">
              <span className="w-16">Prompt</span>
              <input
                type="text"
                maxLength={120}
                value={config.wake.prompt}
                aria-label="Terminal wake prompt"
                className={`${FIELD} flex-1 min-w-0 ${isSafePrompt(config.wake.prompt) ? '' : 'border-theme-error'}`}
                onChange={(event) => apply({ wake: { ...config.wake, prompt: event.target.value } })}
              />
            </label>
          )}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={!pruned}
          onClick={() => setDraft(undefined)}
          className="flex items-center gap-1 px-2 py-1 rounded-lg border border-theme-border hover:border-theme-accent disabled:opacity-40"
        >
          <RotateCcw className="w-3 h-3" /> Reset to global
        </button>
        {isHeld(guard) && (
          <button
            type="button"
            onClick={() => confirmResumeNow(terminal)}
            className="flex items-center gap-1 px-2 py-1 rounded-lg border border-theme-warning text-theme-warning"
          >
            <Play className="w-3 h-3" /> Resume now
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5 border-t border-theme-border pt-2">
        {applied && (
          <span role="status" className="flex items-center gap-1 text-[11px] text-theme-accent">
            <Check className="w-3 h-3" /> Applied
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCancel}
            className="px-2.5 py-1 rounded-lg border border-theme-border hover:border-theme-accent"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!dirty}
            onClick={handleReset}
            className="px-2.5 py-1 rounded-lg border border-theme-border hover:border-theme-accent disabled:opacity-40"
          >
            Reset
          </button>
          <Tooltip content={!promptValid ? 'Fix the wake prompt before applying' : undefined} placement="top">
            {/* A disabled button gets no mouse events, so the tooltip belongs to a wrapper. */}
            <span className="inline-flex">
              <button
                type="button"
                disabled={!dirty || !promptValid}
                onClick={handleApply}
                className="px-2.5 py-1 rounded-lg bg-theme-accent text-theme-accent-fg font-semibold disabled:opacity-40"
              >
                Apply
              </button>
            </span>
          </Tooltip>
        </div>
      </div>
    </div>
  )

  if (typeof document !== 'undefined') {
    return createPortal(content, document.body)
  }
  return content
}
