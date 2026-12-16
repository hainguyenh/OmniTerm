import type { AgentCommand, AgentUsage } from "@/bindings";

/** A configured window is not the raw model capacity, nor the earlier compaction trigger. */
export function contextWindow(usage: AgentUsage): number {
  const cap = usage.context?.autoCompactWindow;
  return usage.context?.isAutoCompactEnabled !== false && cap != null && Number.isSafeInteger(cap) && cap > 0
    ? Math.min(cap, usage.size)
    : usage.size;
}

export function contextPercent(usage: AgentUsage | null): number | null {
  if (!usage || usage.size <= 0 || usage.used < 0 || !Number.isFinite(usage.size + usage.used)) return null;
  return Math.min(100, (usage.used * 100) / contextWindow(usage));
}

export function quotaColor(used: number): "normal" | "orange" | "red" {
  return used > 90 ? "red" : used > 80 ? "orange" : "normal";
}

export function compactCommand(usage: AgentUsage | null, commands: readonly AgentCommand[]): string | null {
  if ((contextPercent(usage) ?? 0) <= 80) return null;
  const command = commands.find((c) => c.source !== "skill" && (c.name === "compact" || c.name === "compress"));
  return command ? `/${command.name}` : null;
}
/** A confirmed exhausted window needs a fresh reading; a rejected request with no
 * telemetry can only be retried by explicit choice. Neither one replays a failed prompt. */
export function pauseAction(
  session: { paused?: boolean; pauseReason?: string | null; quotaBlocked?: boolean; resetsMs?: number | null },
  pendingReset: boolean,
): "suspend" | "wait" | "retry" | "resume" {
  if (!session.paused) return "suspend";
  if (session.pauseReason !== "quota") return "resume";
  if (pendingReset || session.quotaBlocked) return "wait";
  return session.resetsMs == null ? "retry" : "resume";
}
