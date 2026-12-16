import type { AgentLimit } from "@/bindings";

/** Never relabel another plan's periods, or turn missing readings into zero percent. */
export function quotaWindows(provider: string, reported: AgentLimit[], now: number): AgentLimit[] {
  const live = reported.filter((l) => l.usedPercent != null && Number.isFinite(l.usedPercent)
    && l.usedPercent >= 0 && l.usedPercent <= 100 && (l.resetsMs == null || l.resetsMs > now));
  const expected = ["five_hour", "seven_day"];
  if ((provider !== "claude" && provider !== "codex")
    || (reported.length && !reported.some((l) => expected.includes(l.window)))) return live;
  return [
    ...expected.map((window) => live.find((l) => l.window === window) ?? { window, usedPercent: null, resetsMs: null }),
    ...live.filter((l) => !expected.includes(l.window)),
  ];
}
