/** Agents running in terminals OmniTerm did not start: finding them and mirroring their terminals. */
import { Channel, invoke } from '@tauri-apps/api/core'

import type { SubAgentTranscriptChunk } from '../../utils/claudeSessionStats'

export type OutsideAgentKind = 'claude' | 'codex' | 'agy'

export interface OutsideAgent {
  pid: number
  /** Seconds since 1970; with the pid it names one process. */
  startedAt: number
  agent: OutsideAgentKind
  folder: string | null
  profileName: string
}

export type MirrorEnd = 'exited' | 'elevated' | 'noConsole' | 'unsupported' | 'closed'

export type MirrorFrame =
  | { kind: 'size'; cols: number; rows: number }
  | { kind: 'data'; data: string }
  | { kind: 'end'; reason: MirrorEnd }

export interface OutsideTranscript {
  sessionId: string
  chunk: SubAgentTranscriptChunk
}

const KINDS: readonly string[] = ['claude', 'codex', 'agy']
const ENDS: readonly string[] = ['exited', 'elevated', 'noConsole', 'unsupported', 'closed']

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

export function isOutsideAgent(value: unknown): value is OutsideAgent {
  return isRecord(value)
    && typeof value.pid === 'number' && typeof value.startedAt === 'number'
    && typeof value.agent === 'string' && KINDS.includes(value.agent)
    && (value.folder === null || typeof value.folder === 'string')
    && typeof value.profileName === 'string'
}

function isFrame(value: unknown): value is MirrorFrame {
  if (!isRecord(value)) return false
  if (value.kind === 'size') return typeof value.cols === 'number' && typeof value.rows === 'number'
  if (value.kind === 'data') return typeof value.data === 'string'
  return value.kind === 'end' && typeof value.reason === 'string' && ENDS.includes(value.reason)
}

function parseTranscript(value: unknown): OutsideTranscript | null {
  if (value === null) return null
  if (
    isRecord(value) && typeof value.sessionId === 'string' && isRecord(value.chunk)
    && typeof value.chunk.text === 'string' && typeof value.chunk.nextOffset === 'number'
  ) {
    return value as unknown as OutsideTranscript
  }
  throw new Error('OmniTerm returned a conversation this version does not understand.')
}

const target = ({ pid, startedAt }: OutsideAgent) => ({ pid, startedAt })

export const outsideAgentsAPI = {
  list: async (): Promise<OutsideAgent[]> => {
    const agents = await invoke<unknown>('outside_agents_list')
    return Array.isArray(agents) ? agents.filter(isOutsideAgent) : []
  },
  /** Joins the agent's terminal. The number it answers with is what the other calls take. */
  attach: (agent: OutsideAgent, onFrame: (frame: MirrorFrame) => void): Promise<number> => {
    const channel = new Channel<unknown>()
    channel.onmessage = (frame) => {
      if (isFrame(frame)) onFrame(frame)
    }
    return invoke<number>('outside_agent_attach', { ...target(agent), onFrame: channel })
  },
  input: (id: number, data: string) => invoke<unknown>('outside_agent_input', { id, data }),
  detach: (id: number) => invoke<unknown>('outside_agent_detach', { id }),
  transcript: (agent: OutsideAgent, sessionId: string | null, offset: number, speaker: string | null) =>
    invoke<unknown>('outside_agent_transcript', { ...target(agent), sessionId, offset, speaker }).then(parseTranscript),
}
