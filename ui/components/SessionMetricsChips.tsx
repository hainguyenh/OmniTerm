import React, { useEffect, useState } from 'react'
import { Cpu, MemoryStick, HardDrive, Clock, Signal, SignalHigh, SignalLow, SignalMedium } from 'lucide-react'
import { SessionStatus } from './MainLayout'
import { Tooltip } from './Tooltip'

// ── Session metrics footer chips ────────────────────────────────────────────────
// Small pills shown in the footer for the focused session: latency (SSH + RDP),
// remote CPU / RAM / disk (SSH only, hidden while null), and uptime. A `compact`
// variant (used in split view) trims padding and units so the row fits a narrow
// footer that follows the focused pane.

interface MetricChipProps {
  icon: React.ReactNode
  value: string
  colorClass: string
  title: string
  compact?: boolean
}

const MetricChip: React.FC<MetricChipProps> = ({ icon, value, colorClass, title, compact }) => (
  <Tooltip content={title} placement="top">
    <span
      className={`inline-flex items-center rounded-full flex-shrink-0 bg-theme-bg font-medium ${
        compact ? 'gap-0.5 px-1.5 py-0.5 text-[11px]' : 'gap-1 px-2 py-0.5 text-xs'
      } ${colorClass}`}
    >
      {icon}
      {value}
    </span>
  </Tooltip>
)

/** Uptime pill with its own 1s ticker so the parent doesn't re-render every second. */
const UptimeChip: React.FC<{ since: number; compact?: boolean }> = ({ since, compact }) => {
  // State holds the FORMATTED label, not a tick counter: React bails out when
  // the string is unchanged, so idle sessions cost zero renders per second.
  const compute = () => formatUptime(Math.max(0, Math.floor((Date.now() - since) / 1000)))
  const [label, setLabel] = useState(compute)
  useEffect(() => {
    const t = setInterval(() => {
      const next = compute()
      setLabel(prev => (prev === next ? prev : next))
    }, 1000)
    return () => clearInterval(t)
  }, [since])
  return (
    <MetricChip
      icon={<Clock className="w-3 h-3" />}
      value={label}
      colorClass="text-theme-fg"
      title="Session uptime"
      compact={compact}
    />
  )
}

function formatUptime(secs: number): string {
  if (secs < 60) return `${secs}s`
  const m = Math.floor(secs / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ${m % 60}m`
  const d = Math.floor(h / 24)
  return `${d}d ${h % 24}h`
}

function formatGiB(bytes: number): string {
  return (bytes / 1024 ** 3).toFixed(1)
}

// Threshold → Tokyo Night color. good < warn ≤ amber < bad.
function thresholdColor(pct: number, warn: number, bad: number): string {
  return pct < warn ? 'text-theme-success' : pct < bad ? 'text-theme-warning' : 'text-theme-error'
}

interface MetricsChipsProps {
  status: SessionStatus
  latency: number | null       // resolved: RDP uses its own probe, SSH uses metrics.latency
  metrics?: SessionMetrics      // SSH remote stats (undefined until first tick / RDP)
  connectedAt?: number
  compact?: boolean
}

/**
 * Latency as signal bars, so a healthy link reads as healthy at a glance (a lightning bolt read as
 * a warning). Same thresholds as the colour: < 60 ms good, < 150 ms fair, < 300 ms slow.
 */
const LATENCY_LEVELS = [
  { below: 60, Icon: Signal, word: 'good' },
  { below: 150, Icon: SignalHigh, word: 'fair' },
  { below: 300, Icon: SignalMedium, word: 'slow' },
  { below: Infinity, Icon: SignalLow, word: 'poor' },
] as const

const MetricsChips: React.FC<MetricsChipsProps> = ({ status, latency, metrics, connectedAt, compact }) => {
  if (status !== 'connected') return null

  const latColor = latency == null ? 'text-theme-dim'
    : latency < 60 ? 'text-theme-success'
    : latency < 150 ? 'text-theme-warning'
    : 'text-theme-error'

  const level = latency == null ? null : LATENCY_LEVELS.find(entry => latency < entry.below) ?? LATENCY_LEVELS[3]
  const LatencyIcon = level?.Icon ?? Signal

  const cpu = metrics?.cpu ?? null
  const memUsed = metrics?.memUsed ?? null
  const memTotal = metrics?.memTotal ?? null
  const disk = metrics?.diskUsedPct ?? null
  const memPct = memUsed != null && memTotal ? (100 * memUsed) / memTotal : null

  return (
    <div className={`flex items-center flex-shrink-0 ${compact ? 'gap-1' : 'gap-2'}`}>
      {/* A live probe pulses its signal bars; with no measurement there is nothing to show but "-". */}
      <MetricChip
        icon={level ? <LatencyIcon className="w-3 h-3 motion-safe:animate-pulse" data-latency-level={level.word} /> : null}
        value={latency == null ? '-' : `${latency}${compact ? '' : ' ms'}`}
        colorClass={latColor}
        title={level ? `TCP latency to host · ${level.word}` : 'TCP latency to host · not measured'}
        compact={compact}
      />
      {cpu != null && (
        <MetricChip
          icon={<Cpu className="w-3 h-3" />}
          value={`${cpu}%`}
          colorClass={thresholdColor(cpu, 60, 85)}
          title="Remote CPU usage"
          compact={compact}
        />
      )}
      {memUsed != null && memTotal != null && (
        <MetricChip
          icon={<MemoryStick className="w-3 h-3" />}
          value={compact ? `${formatGiB(memUsed)}/${formatGiB(memTotal)}` : `${formatGiB(memUsed)}/${formatGiB(memTotal)} GB`}
          colorClass={memPct == null ? 'text-theme-fg' : thresholdColor(memPct, 60, 85)}
          title="Remote memory used / total"
          compact={compact}
        />
      )}
      {disk != null && (
        <MetricChip
          icon={<HardDrive className="w-3 h-3" />}
          value={`${disk}%`}
          colorClass={thresholdColor(disk, 80, 90)}
          title="Remote root filesystem usage"
          compact={compact}
        />
      )}
      {connectedAt != null && <UptimeChip since={connectedAt} compact={compact} />}
    </div>
  )
}

export default MetricsChips
