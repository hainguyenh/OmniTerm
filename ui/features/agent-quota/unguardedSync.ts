import type { AgentQuotaAPI, UnguardedProcess } from './agentQuotaAPI'
import type { QuotaState } from './quotaStore'

/**
 * Tells each Claude profile which of its agents paused quota monitoring in their pane ("Monitoring
 * paused for this terminal"), so the profile's sub-agent guard lets those agents start sub-agents
 * (crates/app-core/src/agent_quota/claude_unguarded.rs). The pause belongs to one process, so it
 * is not in the settings the guard reads. A profile is written to only when its list changes, and
 * once more with an empty list after its last paused agent is gone.
 */
export class UnguardedSync {
  /** What each profile was last told, by profile folder ('' for the default profile). */
  private readonly sent = new Map<string, string>()

  sync(api: AgentQuotaAPI, state: QuotaState, track: (work: Promise<void>) => void): void {
    const write = api.setUnguarded
    if (!write) return
    const lists = pausedClaudeAgents(state)
    for (const dir of this.sent.keys()) {
      if (!lists.has(dir)) lists.set(dir, [])
    }
    for (const [dir, processes] of lists) {
      const text = JSON.stringify(processes)
      if (this.sent.get(dir) === text) continue
      if (processes.length === 0 && !this.sent.has(dir)) continue
      this.sent.set(dir, text)
      track(write(dir || null, processes).then(
        () => {
          if (processes.length === 0 && this.sent.get(dir) === text) this.sent.delete(dir)
        },
        // Not saved: asked again on the next tick.
        () => {
          if (this.sent.get(dir) === text) this.sent.delete(dir)
        },
      ))
    }
  }
}

/** Every Claude profile with an agent open here, and the agents in it whose pane paused monitoring. */
export function pausedClaudeAgents(state: QuotaState): Map<string, UnguardedProcess[]> {
  const lists = new Map<string, UnguardedProcess[]>()
  const terminals = Object.values(state.terminals).sort((a, b) => a.pid - b.pid)
  for (const terminal of terminals) {
    // A launcher profile's folder is not known here, so it has no guard file to write.
    if (terminal.agent !== 'claude' || (!terminal.profileDir && terminal.launcher)) continue
    const dir = terminal.profileDir ?? ''
    const list = lists.get(dir) ?? []
    if (state.overrides[terminal.instanceKey]?.enabled === false) list.push({ pid: terminal.pid, startTime: terminal.startTime })
    lists.set(dir, list)
  }
  return lists
}
