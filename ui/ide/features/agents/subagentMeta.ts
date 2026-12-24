import type { tx as translate } from "@/platform/i18n";
import { formatDuration } from "./conversation";
import type { SubagentEntry } from "./model";

/** "3 tool calls · 1m 05s": how much a sub-agent did, and for how long. */
export function subagentMeta(entry: SubagentEntry, now: number, tx: typeof translate): string {
  const time = entry.startedMs == null ? null : (entry.endedMs ?? now) - entry.startedMs;
  return [
    entry.tools > 0 && `${entry.tools} ${tx(entry.tools === 1 ? "tool call" : "tool calls")}`,
    time != null && formatDuration(Math.max(0, time)),
  ]
    .filter(Boolean)
    .join(" · ");
}
