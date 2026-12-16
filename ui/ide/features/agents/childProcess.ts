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
