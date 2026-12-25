/**
 * Chats are agent sessions too. Agent Quota lists them beside the terminals it detects, under the
 * session id `agent:<task>`, and holds one back with the chat's own suspend: there is no process of
 * its own to freeze, and a chat that is already suspended is left as it is.
 */
import type { AgentTask } from '../../ide/bindings'
import type { AgentQuotaAPI, FrozenProcess, SessionAgent } from './agentQuotaAPI'
import type { DiscoveredProfile } from './usage/types'

import { isBusy, isWorking, sessionKey } from '../../ide/features/agents/model'
import { isBoundProfile, verifiedDefaultProfile } from '../../ide/features/agents/profileIdentity'
import { agentBrandFor } from '../../utils/agentIdentity'

/** What Agent Quota needs from the chats; see chatHost.ts. */
export interface ChatHost {
  /** Every chat of the open projects. */
  tasks(): readonly AgentTask[]
  /** The chats with a tab, a pane or the docked view. */
  shown(): ReadonlySet<string>
  setPaused(task: string, paused: boolean): Promise<void>
  cancel(task: string): Promise<void>
}

/** How long one scan of the profiles a chat may run under is used. */
const PROFILES_TTL_MS = 60_000

export function chatTaskId(sessionId: string): string | null {
  const prefix = sessionKey('')
  return sessionId.startsWith(prefix) ? sessionId.slice(prefix.length) : null
}

/** The chats that can spend quota now: the open ones, and those still at work or suspended. */
export function quotaChats(tasks: Iterable<AgentTask>, shown: ReadonlySet<string>): AgentTask[] {
  return [...tasks].filter((task) => task.status !== 'archived' && (
    shown.has(task.id) || isBusy(task.status) || isWorking(task) || !!task.background?.length || !!task.paused
  ))
}

/**
 * The chat as an agent session, or null when its provider has no quota or the account it runs
 * under can't be told: reading another account's quota would be worse than reading none.
 * A named profile is followed to the terminal, or the launcher, of the same name.
 */
export function chatSessionAgent(
  task: AgentTask,
  terminals: readonly SessionAgent[],
  profiles: readonly DiscoveredProfile[],
): SessionAgent | null {
  const agent = agentBrandFor(task.provider)
  if (agent !== 'claude' && agent !== 'codex' && agent !== 'agy') return null
  const base = { sessionId: sessionKey(task.id), agent, pid: 0, startTime: Math.floor(task.createdMs ?? 0), subAgentCount: 0 }
  // Antigravity has one account and reports none.
  if (agent === 'agy' || verifiedDefaultProfile(task)) {
    const found = profiles.find((profile) => profile.agent === agent && profile.launcher === null)
    return { ...base, profileDir: found?.profileDir ?? null, profileName: found?.profileName ?? agent, launcher: null }
  }
  if (!isBoundProfile(task)) return null
  const named = (row: { agent: string; launcher: string | null }) => row.agent === agent && row.launcher === task.profileId
  const source = terminals.find(named) ?? profiles.find(named)
  if (!source) return null
  return { ...base, profileDir: source.profileDir, profileName: source.profileName, launcher: source.launcher }
}

const report = (frozen: FrozenProcess[], newlyFrozen: number, errors: string[] = []) => ({ frozen, newlyFrozen, errors })

/** `api`, with the chats of `host` among its sessions. */
export function withChatSessions(api: AgentQuotaAPI, host: ChatHost): AgentQuotaAPI {
  /** The chats suspended here, and by nobody else: only these are resumed here. */
  const held = new Map<string, FrozenProcess>()
  /** Those whose resume was refused. The guard asks once, so the next detection asks again. */
  const releasing = new Set<string>()
  let profiles: DiscoveredProfile[] = []
  let profilesAt = Number.NEGATIVE_INFINITY
  const find = (id: string) => host.tasks().find((task) => task.id === id)

  const resumeChat = async (id: string): Promise<number> => {
    if (!held.has(id)) return 0
    const task = find(id)
    // One that was archived, or that the user resumed, needs nothing from here.
    const paused = !!task?.paused && task.status !== 'archived'
    if (paused) {
      try {
        await host.setPaused(id, false)
      } catch (error) {
        releasing.add(id)
        throw error
      }
    }
    releasing.delete(id)
    held.delete(id)
    return paused ? 1 : 0
  }

  return {
    ...api,
    async detect(fresh) {
      await Promise.all([...releasing].map((id) => resumeChat(id).catch(() => 0)))
      const terminals = await api.detect(fresh)
      const chats = quotaChats(host.tasks(), host.shown())
      if (chats.length && api.listProfiles && Date.now() - profilesAt >= PROFILES_TTL_MS) {
        profiles = await api.listProfiles().catch(() => profiles)
        profilesAt = Date.now()
      }
      return [...terminals, ...chats.flatMap((task) => chatSessionAgent(task, terminals, profiles) ?? [])]
    },
    async suspend(sessionId, pid, startTime) {
      const id = chatTaskId(sessionId)
      if (id === null) return api.suspend(sessionId, pid, startTime)
      const task = find(id)
      if (!task) return report([], 0, ['the chat is gone'])
      releasing.delete(id)
      const entry = held.get(id) ?? { pid: 0, startTime, image: 'agent chat' }
      // Held already, by us or by the user: never suspended twice. One the user resumed stays
      // resumed until the guard lets go of it.
      if (held.has(id) || task.paused) return report([entry], 0)
      await host.setPaused(id, true)
      held.set(id, entry)
      return report([entry], 1)
    },
    async resume(sessionId) {
      const id = chatTaskId(sessionId)
      return id === null ? api.resume(sessionId) : resumeChat(id)
    },
    async resumeAll() {
      const terminals = await api.resumeAll()
      const chats = await Promise.all([...held.keys()].map((id) => resumeChat(id).catch(() => 0)))
      return chats.reduce((total, count) => total + count, terminals)
    },
    async terminate(sessionId, pid, startTime) {
      const id = chatTaskId(sessionId)
      if (id === null) return api.terminate(sessionId, pid, startTime)
      await resumeChat(id).catch(() => 0)
      await host.cancel(id)
      return 1
    },
    ...(api.getHeld && {
      async getHeld(sessionId?: string) {
        const id = sessionId === undefined ? null : chatTaskId(sessionId)
        const chats = [...held].filter(([task]) => (id === null || task === id) && !!find(task)?.paused)
          .map(([, entry]) => entry)
        if (id !== null) return chats
        return [...await api.getHeld!(sessionId), ...(sessionId === undefined ? chats : [])]
      },
    }),
    ...(api.setUnguarded && {
      // A chat has no process for the sub-agent guard to know.
      setUnguarded: (dir: string | null, processes: Parameters<NonNullable<AgentQuotaAPI['setUnguarded']>>[1]) =>
        api.setUnguarded!(dir, processes.filter((process) => process.pid > 0)),
    }),
  }
}
