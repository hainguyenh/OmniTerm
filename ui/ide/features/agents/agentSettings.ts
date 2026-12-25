/** Settings › Agents, with the defaults filled in. */
import { useMemo } from "react";
import type { AgentSettings } from "@/bindings";
import { useProject } from "@/platform/project";

export type ResolvedAgentSettings = Required<AgentSettings>;

export const AGENT_SETTINGS_DEFAULTS: ResolvedAgentSettings = {
  transcriptView: "normal",
  fullWidth: false,
  showContextUsage: true,
  showWorkTime: true,
  showUsageLimits: true,
  showCost: false,
  foldTurns: true,
  smoothText: true,
  thinking: "auto",
  toolCalls: "grouped",
  expandToolOutput: false,
  sendWith: "enter",
  whileRunning: "queue",
  promptSuggestions: false,
  stopIdle: true,
  stopIdleMinutes: 5,
  defaults: {},
  mcpServers: {},
  sessionFolders: [],
};

export function resolveAgentSettings(s: AgentSettings | null | undefined): ResolvedAgentSettings {
  const set = Object.fromEntries(Object.entries(s ?? {}).filter(([, v]) => v !== undefined && v !== null));
  const settings = { ...AGENT_SETTINGS_DEFAULTS, ...set };
  switch (settings.transcriptView) {
    case "focus":
      return { ...settings, foldTurns: true, toolCalls: "grouped", thinking: "collapsed", expandToolOutput: false };
    case "thinking":
      return { ...settings, foldTurns: false, thinking: "expanded" };
    case "verbose":
      return { ...settings, foldTurns: false, thinking: "expanded", toolCalls: "each", expandToolOutput: true };
    default:
      return settings;
  }
}

export function useAgentSettings(): ResolvedAgentSettings {
  const s = useProject((p) => p.settings?.agents);
  return useMemo(() => resolveAgentSettings(s), [s]);
}
