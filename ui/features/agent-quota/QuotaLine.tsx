import type React from 'react'
import { useRef } from 'react'

import { Icon } from '../../ide/ui/icons'
import { tooltipAttrs } from '../../ide/ui/Tooltip'

import type { QuotaWindow } from './usage/types'
import type { LineSize } from './quotaConfig'
import { agentIconName, glyphForAgent, type AgentBrand } from './agentBrand'

import { clampLimit, WINDOW_LABELS } from './quotaConfig'
import { animationFor, formatReset, lineTooltip, trackLabels, zoneFor } from './quotaPolicy'
import { DEFAULT_QUOTA_VIEW, shownPct, toneClass, type QuotaView } from './quotaView'

export type { AgentBrand } from './agentBrand'

/** An agent's mark: the same logo its tabs and the session picker show. */
export function AgentIcon({ agent, className = 'w-3 h-3' }: { agent: AgentBrand; className?: string }) {
  const Glyph = glyphForAgent(agent)
  return Glyph ? <Glyph className={className} /> : <Icon name={agentIconName(agent)} className={className} />
}

interface QuotaLineProps {
  window: QuotaWindow
  limit: number
  animations: boolean
  showReset: boolean
  now: number
  /** Called with a new limit when the marker is dragged or nudged; omitted makes it read-only. */
  onLimitChange?: (limit: number) => void
  /** Track height; the numbers inside scale with it. */
  size?: LineSize
  /** Appended to the computed tooltip — e.g. noting a sibling window that's hidden right now. */
  tooltipSuffix?: string
  /** Used or remaining, and in which colours. */
  view?: QuotaView
}

/**
 * One quota window, as `[ used | remaining safe | danger zone ]`: the safe range runs up to the
 * limit marker, the danger zone from the limit to 100%. Both unused ranges share the track's own
 * background — the marker is the boundary. The fill's colour is the zone of used ÷ limit, so moving
 * the limit re-colours it immediately. The used % is centred in the fill and the danger zone's size
 * centred in the danger zone — or, when the zone is too narrow for it, just after the track. The limit marker is a slider: drag it, or focus it and use the arrow
 * keys (Shift for steps of 5). Showing what remains, the fill and the marker are mirrored: the fill
 * drains left towards the marker.
 */
export function QuotaLine({ window, limit, animations, showReset, now, onLimitChange, size = 'normal', tooltipSuffix, view = DEFAULT_QUOTA_VIEW }: QuotaLineProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const zone = zoneFor(window.usedPct, limit)
  const animation = animationFor(zone, animations)
  const label = WINDOW_LABELS[window.kind]
  const labels = trackLabels(window.usedPct, limit, view.show)
  const mirrored = view.show === 'remaining'
  const marker = shownPct(limit, view.show)
  const tooltip = lineTooltip(window, limit, now, view.show)

  const limitAt = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return limit
    const at = ((clientX - rect.left) / rect.width) * 100
    return clampLimit(mirrored ? 100 - at : at)
  }

  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!onLimitChange) return
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const onPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!onLimitChange || !event.currentTarget.hasPointerCapture?.(event.pointerId)) return
    onLimitChange(limitAt(event.clientX))
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!onLimitChange) return
    const step = (event.shiftKey ? 5 : 1) * (mirrored ? -1 : 1)
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') onLimitChange(clampLimit(limit - step))
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') onLimitChange(clampLimit(limit + step))
    else return
    event.preventDefault()
  }

  return (
    <div
      className={`aq-line ${toneClass(zone, window.usedPct, view.palette)} aq-anim-${animation}`}
      {...tooltipAttrs(tooltipSuffix ? `${tooltip}\n${tooltipSuffix}` : tooltip, undefined, true)}
      data-testid={`aq-line-${window.kind}`}
      data-zone={zone}
      data-animation={animation}
      data-size={size}
    >
      <span className="aq-label">{label.short}</span>
      <div className="aq-track" ref={trackRef}>
        <span className="aq-used-container">
          <span className="aq-fill" style={{ width: `${labels.used.fill}%` }} />
        </span>
        <span
          className={`aq-track-value aq-used-value${labels.used.inside ? '' : ' aq-used-value-outside'}`}
          style={{ left: `${labels.used.at}%` }}
          aria-label={`${label.long} current usage`}
        >
          {labels.used.text}
        </span>
        {labels.danger?.inside && (
          <span className="aq-track-value aq-danger-value" style={{ left: `${labels.danger.at}%` }} aria-label={`${label.long} danger zone above the limit`}>
            {labels.danger.text}
          </span>
        )}
        <span className="aq-marker" style={{ left: `${marker}%` }} />
        {onLimitChange && (
          <button
            type="button"
            role="slider"
            aria-label={`${label.long} limit`}
            aria-valuemin={mirrored ? 0 : 5}
            aria-valuemax={mirrored ? 95 : 100}
            aria-valuenow={marker}
            aria-valuetext={mirrored ? `${limit}% used` : undefined}
            className="aq-marker-handle"
            style={{ left: `${marker}%` }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onKeyDown={onKeyDown}
          />
        )}
      </div>
      {labels.danger && !labels.danger.inside && (
        <span className="aq-track-value aq-danger-value aq-danger-value-outside" aria-label={`${label.long} danger zone above the limit`}>
          {labels.danger.text}
        </span>
      )}
      {showReset && <span className="aq-reset">{formatReset(window.resetsAt, now)}</span>}
    </div>
  )
}
