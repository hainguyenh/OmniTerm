import { describe, expect, it } from 'vitest'

import type { SubAgentSummary } from '../../utils/claudeSessionStats'
import {
  agentsBadge,
  contextFill,
  contextSummary,
  formatRate,
  formatTokens,
  modelWithEffort,
  runningCount,
  subAgentName,
} from '../claudeSessionFormat'

const sub = (overrides: Partial<SubAgentSummary>): SubAgentSummary => ({
  agentId: 'abc',
  description: null,
  agentType: null,
  state: 'running',
  modelLabel: null,
  effort: null,
  context: { tokens: 0, window: 200_000, autoCompactThreshold: 167_000 },
  ...overrides,
})

describe('claudeSessionFormat', () => {
  it('abbreviates token counts', () => {
    expect([0, 999, 1_000, 123_456, 167_000, 999_999, 1_000_000, 1_250_000].map(formatTokens)).toEqual([
      '0', '999', '1k', '123k', '167k', '1M', '1M', '1.3M',
    ])
  })

  it('formats cache hit rates and the absence of data', () => {
    expect(formatRate(0.9876)).toBe('99%')
    expect(formatRate(0)).toBe('0%')
    expect(formatRate(null)).toBe('—')
  })

  it('summarises context against the auto-compact point', () => {
    const context = { tokens: 123_000, window: 200_000, autoCompactThreshold: 167_000 }

    expect(contextSummary(context)).toBe('123k / 167k (auto-compact)')
    expect(contextFill(context)).toBeCloseTo(0.7365, 3)
    expect(contextFill({ ...context, tokens: 400_000 })).toBe(1)
    expect(contextFill({ ...context, autoCompactThreshold: 0 })).toBe(0)
  })

  it('counts running sub-agents and words the badge', () => {
    const agents = [sub({}), sub({ state: 'finished' }), sub({})]

    expect(runningCount(agents)).toBe(2)
    expect(agentsBadge(1)).toBe('1 agent')
    expect(agentsBadge(3)).toBe('3 agents')
  })

  it('names a sub-agent by description, then type, then id', () => {
    expect(subAgentName(sub({ description: 'Fix it', agentType: 'x' }))).toBe('Fix it')
    expect(subAgentName(sub({ agentType: 'Explore' }))).toBe('Explore')
    expect(subAgentName(sub({}))).toBe('abc')
  })

  it('joins the model with its effort when both are known', () => {
    expect(modelWithEffort('Opus 5.5', 'Medium')).toBe('Opus 5.5 - Medium')
    expect(modelWithEffort('Opus 5.5', null)).toBe('Opus 5.5')
    expect(modelWithEffort(null, 'Medium')).toBeNull()
  })
})
