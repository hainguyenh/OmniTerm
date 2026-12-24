/** The messages a conversation can go back to, and what is known about each one's turn. */
import type { AgentEntry } from "@/bindings";
import { turnNumbers } from "./model";

export type UserEntry = Extract<AgentEntry, { type: "user" }>;

export interface RewindPoint {
  turn: number;
  entry: UserEntry;
  /** Lines the turn's finished edits added and removed; `null` when the total isn't known. */
  lines: { added: number; removed: number } | null;
}

/** Only what the agent reported: a sub-agent's edits are elsewhere, so such a turn has no total. */
function linesOf(turn: readonly AgentEntry[]): RewindPoint["lines"] {
  let added = 0;
  let removed = 0;
  for (const entry of turn) {
    if (entry.type === "subagent") return null;
    if (entry.type !== "tool" || entry.status !== "completed") continue;
    for (const diff of entry.diffs) {
      added += diff.added;
      removed += diff.removed;
    }
  }
  return added || removed ? { added, removed } : null;
}

/** Newest first. */
export function rewindPoints(entries: AgentEntry[]): RewindPoint[] {
  const starts = [...turnNumbers(entries)];
  return starts
    .map(([index, turn], i) => ({
      turn,
      entry: entries[index] as UserEntry,
      lines: linesOf(entries.slice(index + 1, starts[i + 1]?.[0])),
    }))
    .reverse();
}
