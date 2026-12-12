import type { ContextUsage, SubAgentSummary } from '../utils/claudeSessionStats'

/** `123456` -> `123k`, `1000000` -> `1M`, `1500000` -> `1.5M`; small counts stay exact. */
export function formatTokens(tokens: number): string {
  // 999,500 already rounds to `1000k`, which reads better as `1M`.
  if (tokens >= 999_500) return `${Number((tokens / 1_000_000).toFixed(1))}M`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`
  return String(Math.round(tokens))
}

/** `0.9876` -> `99%`; no data is an em dash rather than a misleading 0%. */
export function formatRate(rate: number | null): string {
  return rate === null ? '—' : `${Math.round(rate * 100)}%`
}

/** `123k / 167k (auto-compact)`: how much context is used against where Claude Code compacts it. */
export function contextSummary(context: ContextUsage): string {
  return `${formatTokens(context.tokens)} / ${formatTokens(context.autoCompactThreshold)} (auto-compact)`
}

/** How full the bar is, `0..1`, measured against the auto-compact point. */
export function contextFill(context: ContextUsage): number {
  if (context.autoCompactThreshold <= 0) return 0
  return Math.min(1, context.tokens / context.autoCompactThreshold)
}

export function runningCount(agents: readonly SubAgentSummary[]): number {
  return agents.filter((agent) => agent.state === 'running').length
}

/** `3 agents`, `1 agent`. */
export function agentsBadge(running: number): string {
  return `${running} ${running === 1 ? 'agent' : 'agents'}`
}

/** What names a sub-agent in a list: what it was asked to do, else its kind, else its id. */
export function subAgentName(agent: SubAgentSummary): string {
  return agent.description ?? agent.agentType ?? agent.agentId
}

/** `Sonnet 5.5 - High`, whichever of the two is known. */
export function modelWithEffort(modelLabel: string | null, effort: string | null): string | null {
  if (!modelLabel) return null
  return effort ? `${modelLabel} - ${effort}` : modelLabel
}
