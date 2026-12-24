import type { NotificationGroupSettings } from "@/bindings";
import { loadHomeDir, useHomeDir } from "@/features/project-tree/home";
import { t, tx } from "@/platform/i18n";
import { call, commands, isTauri } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { isWeb } from "../../web/webMode";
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

/** What a session notice is about. A part that is unknown is left out. */
export interface AgentSubject {
  agent?: string | null;
  /** Only a Claude profile other than the default one. */
  profile?: string | null;
  /** The working folder. Only its name is shown, never the path; the home folder reads "Home". */
  folder?: string | null;
}

// A home folder's name is the account name. The web view cannot ask for the home folder, and the
// desktop's answer may still be on its way, so the usual places count as one too.
const USUAL_HOME = /^(?:(?:[a-z]:|\/mnt\/[a-z]|\/[a-z]|\/\/wsl[^/]*\/[^/]+)?\/(?:users|home)\/[^/]+|\/root)$/i;

const slashed = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "");

function folderName(path: string): string {
  const folder = slashed(path);
  const home = useHomeDir.getState().home;
  if (USUAL_HOME.test(folder) || (home && folder.toLowerCase() === slashed(home).toLowerCase()))
    return t("notifications.agentHome");
  const name = folder.split("/").pop() ?? "";
  return /^[a-z]:$/i.test(name) ? "" : name; // A drive root is not a folder name.
}

/** `{agent} {profile} - {folder}`. */
export function agentNoticeTitle({ agent, profile, folder }: AgentSubject): string {
  const who = [agent, profile].filter(Boolean).join(" ") || tx("AI agent");
  return [who, folder && folderName(folder)].filter(Boolean).join(" - ");
}

/**
 * Only the agent, Claude profile and folder name, then a fixed sentence, leave the session: these
 * also reach system notifications. Task titles and terminal output are never toast text.
 */
export function notifyAgent(
  surface: AgentSurface,
  event: AgentNotice,
  key: string,
  open: () => void,
  subject: AgentSubject = {},
) {
  const prefs = useProject.getState().settings?.notifications;
  const own = agentGroup(surface, event);
  const hasOverride = !!prefs?.groups?.[own];
  const group = hasOverride ? own : "tools";
  const effective = agentGroupPrefs(prefs?.groups, surface, event);
  if (effective.display === "none" && effective.log === false) return;
  loadHomeDir();
  notifications().notify({
    level: "info",
    group,
    key,
    title: agentNoticeTitle(subject),
    body: event === "input" ? tx("Your agent needs your input.") : tx("Your agent is ready."),
    // Names are shown as written, so the sentence and the button are translated here.
    verbatim: true,
    sticky: event === "input",
    // A browser has its own switch for this sound (ui/web/agentSound.ts).
    silent: event === "finished" && isWeb(),
    actions: [{ label: event === "input" ? tx("Open") : tx("Review"), run: open }],
  });
  if (hasOverride && effective.display !== "none" && prefs?.balloons !== false) flashBackgroundWindow();
}
