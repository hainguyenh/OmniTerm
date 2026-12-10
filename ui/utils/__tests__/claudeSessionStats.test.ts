import { describe, expect, it } from 'vitest'

import { parseClaudeSessionStats, parseSubAgentChunk } from '../claudeSessionStats'

const context = { tokens: 123_000, window: 200_000, autoCompactThreshold: 167_000 }

const valid = () => ({
  sessionId: 's',
  modelId: 'claude-opus-5-5',
  modelLabel: 'Opus 5.5',
  effort: 'Medium',
  display: 'Opus 5.5 - Medium',
  context,
  cache: { lastTurn: 0.5, session: null },
  subAgents: [
    { agentId: 'a1', description: 'Do it', agentType: 'Explore', state: 'running', modelLabel: 'Haiku 5.5', effort: null, context },
  ],
})

describe('parseClaudeSessionStats', () => {
  it('accepts the backend shape', () => {
    expect(parseClaudeSessionStats(valid())).toEqual(valid())
  })

  it('turns missing optional text into null', () => {
    const raw = { ...valid(), modelId: undefined, display: '', effort: 3 }

    expect(parseClaudeSessionStats(raw)).toMatchObject({ modelId: null, display: null, effort: null })
  })

  it.each([
    ['not an object', 'nope'],
    ['null', null],
    ['no session id', { ...valid(), sessionId: '' }],
    ['negative tokens', { ...valid(), context: { ...context, tokens: -1 } }],
    ['non-numeric window', { ...valid(), context: { ...context, window: '200000' } }],
    ['sub-agents not a list', { ...valid(), subAgents: {} }],
    ['cache missing', { ...valid(), cache: undefined }],
  ])('rejects %s', (_name, raw) => {
    expect(parseClaudeSessionStats(raw)).toBeNull()
  })

  it('drops malformed sub-agents and out-of-range rates but keeps the rest', () => {
    const raw = {
      ...valid(),
      cache: { lastTurn: 1.5, session: 0.25 },
      subAgents: [valid().subAgents[0], { agentId: 'bad', state: 'sleeping', context }, 'junk', { state: 'running', context }],
    }

    const parsed = parseClaudeSessionStats(raw)

    expect(parsed?.cache).toEqual({ lastTurn: null, session: 0.25 })
    expect(parsed?.subAgents.map((agent) => agent.agentId)).toEqual(['a1'])
  })

  it('caps the number of sub-agents and the length of their text', () => {
    const many = Array.from({ length: 500 }, (_, i) => ({ ...valid().subAgents[0], agentId: `a${i}`, description: 'x'.repeat(2_000) }))

    const parsed = parseClaudeSessionStats({ ...valid(), subAgents: many })

    expect(parsed?.subAgents).toHaveLength(200)
    expect(parsed?.subAgents[0].description).toHaveLength(500)
  })
})

describe('parseSubAgentChunk', () => {
  const chunk = { text: 'hi', nextOffset: 10, speaker: 'claude', more: false, reset: false }

  it('accepts the backend shape', () => {
    expect(parseSubAgentChunk(chunk)).toEqual(chunk)
    expect(parseSubAgentChunk({ ...chunk, speaker: null })).toMatchObject({ speaker: null })
  })

  it.each([
    ['not an object', 5],
    ['text missing', { ...chunk, text: undefined }],
    ['offset negative', { ...chunk, nextOffset: -1 }],
    ['flags missing', { ...chunk, more: undefined }],
    ['oversized text', { ...chunk, text: 'x'.repeat(8 * 1024 * 1024 + 1) }],
  ])('rejects %s', (_name, raw) => {
    expect(parseSubAgentChunk(raw)).toBeNull()
  })
})
