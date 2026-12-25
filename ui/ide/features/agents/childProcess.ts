import type { AgentEntry, AgentTask } from "@/bindings";
import { subagentWorking, type SubagentEntry } from "./model";

export function canStopChild(task: Pick<AgentTask, "provider" | "status">, entry: SubagentEntry) {
  return (task.provider === "codex" || task.provider === "claude") &&
    task.status !== "archived" && !!entry.id && entry.cancellable && subagentWorking(entry.status);
}

/** Ignore a stale running card if the provider replaced it with a later terminal snapshot. */
export function activeChildren(entries: AgentEntry[] | null) {
  const children = new Map<string, SubagentEntry>();
  for (const entry of entries ?? []) {
    if (entry.type === "subagent" && entry.id) children.set(entry.id, entry);
  }
  return [...children.values()].filter((entry) => subagentWorking(entry.status));
}

/**
 * Background subagents that none of the running `children` stands for: one that a subagent
 * started (its card is in that conversation), or one whose card the agent never reported.
 */
export function unlistedAgents(background: AgentTask["background"], children: SubagentEntry[]) {
  const shown = new Set(children.map((child) => child.id));
  return (background ?? []).filter((b) => b.kind === "local_agent" && !(b.toolUseId && shown.has(b.toolUseId)));
}
