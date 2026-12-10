import type { ReactNode } from 'react'

import { Popup, type PopupAnchor } from '../ide/ui'
import type { ClaudeSessionStats, SubAgentSummary } from '../utils/claudeSessionStats'

import {
  contextFill,
  contextSummary,
  formatRate,
  formatTokens,
  modelWithEffort,
  runningCount,
  subAgentName,
} from './claudeSessionFormat'

/** The bar turns to a warning colour once the context is this close to the auto-compact point. */
const NEAR_COMPACT = 0.9

interface ClaudeSessionPopoverProps {
  anchor: PopupAnchor
  stats: ClaudeSessionStats | null
  onClose: () => void
  onOpenSubAgent: (agent: SubAgentSummary) => void
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="opacity-70">{label}</span>
      <span className="font-mono">{children}</span>
    </div>
  )
}

function ContextBar({ stats }: { stats: ClaudeSessionStats }) {
  const fill = contextFill(stats.context)
  const color = fill >= NEAR_COMPACT ? 'var(--theme-warning, #d29922)' : 'var(--theme-accent, #3794ff)'
  return (
    <div
      role="progressbar"
      aria-label="Context used until auto-compact"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(fill * 100)}
      className="h-1.5 w-full overflow-hidden rounded bg-[var(--theme-hover-bg)]"
    >
      <div className="h-full" style={{ width: `${fill * 100}%`, background: color }} data-testid="context-bar-fill" />
    </div>
  )
}

function SubAgentRow({ agent, onOpen }: { agent: SubAgentSummary; onOpen: (agent: SubAgentSummary) => void }) {
  const running = agent.state === 'running'
  const detail = [
    agent.agentType,
    modelWithEffort(agent.modelLabel, agent.effort),
    agent.context.tokens > 0 ? `ctx ${formatTokens(agent.context.tokens)}` : null,
  ].filter(Boolean).join(' · ')
  return (
    <button
      type="button"
      onClick={() => onOpen(agent)}
      className="flex w-full flex-col items-start gap-0.5 rounded px-1.5 py-1 text-left hover:bg-[var(--theme-hover-bg)]"
      data-testid="subagent-row"
      data-agent={agent.agentId}
      data-state={agent.state}
    >
      <span className="flex w-full items-center gap-1.5">
        <span
          aria-hidden="true"
          className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${running ? 'bg-[var(--theme-accent,#3794ff)]' : 'bg-[var(--theme-muted,#8b949e)]'}`}
        />
        <span className="min-w-0 flex-1 truncate">{subAgentName(agent)}</span>
        <span className="shrink-0 text-[10px] uppercase opacity-70">{running ? 'running' : 'finished'}</span>
      </span>
      {detail && <span className="pl-3 text-[11px] opacity-70">{detail}</span>}
    </button>
  )
}

/**
 * Details of the focused Claude session, opened from the status bar: the model it really runs,
 * context against the auto-compact point, prompt-cache hit rate and its sub-agents. Clicking a
 * sub-agent opens its read-only transcript.
 */
export function ClaudeSessionPopover({ anchor, stats, onClose, onOpenSubAgent }: ClaudeSessionPopoverProps) {
  const running = stats ? runningCount(stats.subAgents) : 0
  return (
    <Popup open anchor={anchor} placement="top-end" onClose={onClose} aria-label="Claude session details" className="w-[340px]">
      <div className="flex flex-col gap-2 p-3 text-[12px]" data-testid="claude-session-popover">
        {!stats ? (
          <p className="opacity-70">Waiting for the session&apos;s first reply…</p>
        ) : (
          <>
            <div className="font-semibold">{stats.display ?? 'Model not known yet'}</div>
            <section className="flex flex-col gap-1" aria-label="Context">
              <Row label="Context">
                <span data-testid="context-summary">{contextSummary(stats.context)}</span>
              </Row>
              <ContextBar stats={stats} />
              <div className="text-[11px] opacity-60">Window {formatTokens(stats.context.window)}</div>
            </section>
            <section className="flex flex-col gap-1" aria-label="Cache">
              <Row label="Cache hit, last turn">
                <span data-testid="cache-last">{formatRate(stats.cache.lastTurn)}</span>
              </Row>
              <Row label="Cache hit, session">
                <span data-testid="cache-session">{formatRate(stats.cache.session)}</span>
              </Row>
            </section>
            <section className="flex flex-col gap-1" aria-label="Sub-agents">
              <Row label="Sub-agents">
                <span data-testid="subagent-count">
                  {stats.subAgents.length === 0
                    ? 'none'
                    : `${stats.subAgents.length} (${running} running, ${stats.subAgents.length - running} finished)`}
                </span>
              </Row>
              <div className="flex max-h-[220px] flex-col overflow-auto">
                {stats.subAgents.map((agent) => (
                  <SubAgentRow key={agent.agentId} agent={agent} onOpen={onOpenSubAgent} />
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </Popup>
  )
}
