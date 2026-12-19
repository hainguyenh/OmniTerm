import type { NotificationGroupSettings } from "@/bindings";
import { call, commands, isTauri } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { notifications } from "./contributions";

export type AgentSurface = "chat" | "terminal";
export type AgentNotice = "finished" | "input";

export const agentGroup = (surface: AgentSurface, event: AgentNotice) => `agent-${surface}-${event}`;

type Groups = Record<string, NotificationGroupSettings>;

// Existing chat users keep External Tools preferences until they make a choice.
// Terminal monitoring is new and opt-in, even if tools are already enabled.
export function agentGroupPrefs(groups: Groups | undefined, surface: AgentSurface, event: AgentNotice) {
  const own = groups?.[agentGroup(surface, event)];
  // Unset means on for both surfaces, unless the user turned the older External Tools group off.
  return own ?? groups?.tools ?? { display: "balloon", log: true };
}

export function terminalAlertsEnabled(): boolean {
  const groups = useProject.getState().settings?.notifications?.groups;
  return (["input", "finished"] as const).some((event) => {
    const prefs = agentGroupPrefs(groups, "terminal", event);
    return prefs.display !== "none" || prefs.log !== false;
  });
}

export function expireAgentInput(key: string) {
  notifications().expire?.(key);
}

let flashing = false;

function stopFlash() {
  window.removeEventListener("focus", stopFlash);
  flashing = false;
  void call(commands.windowFlashTaskbar(false)).catch(() => undefined);
}

// The same native attention request as debugger stops; never request browser permissions.
function flashBackgroundWindow() {
  if (!isTauri() || flashing || document.hasFocus()) return;
  flashing = true;
  window.addEventListener("focus", stopFlash);
  void call(commands.windowFlashTaskbar(true)).catch(() => {
    window.removeEventListener("focus", stopFlash);
    flashing = false;
  });
}

/** Only fixed labels leave the session. Neither task titles nor terminal output are toast text. */
export function notifyAgent(surface: AgentSurface, event: AgentNotice, key: string, open: () => void) {
  const prefs = useProject.getState().settings?.notifications;
  const own = agentGroup(surface, event);
  const hasOverride = !!prefs?.groups?.[own];
  const group = hasOverride ? own : "tools";
  const effective = agentGroupPrefs(prefs?.groups, surface, event);
  if (effective.display === "none" && effective.log === false) return;
  notifications().notify({
    level: "info",
    group,
    key,
    title: event === "input" ? "AI agent needs your input" : "AI agent finished",
    body: surface === "chat" ? "Chat wrapper" : "AI agent terminal",
    sticky: event === "input",
    actions: [{ label: event === "input" ? "Open" : "Review", run: open }],
  });
  if (hasOverride && effective.display !== "none" && prefs?.balloons !== false) flashBackgroundWindow();
}
