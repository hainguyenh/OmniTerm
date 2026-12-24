/** Operating-system notifications (Settings › Notifications), sent by the desktop app. */
import { call, commands, isTauri } from "@/platform/ipc";
import { tx, txTemplate } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import type { IdeNotification } from "./notificationStore";

type Sent = Pick<IdeNotification, "key" | "group" | "level" | "title" | "body" | "verbatim">;

/** Whether notifications go to the system instead of balloons; never outside the desktop app. */
export function systemNotificationsEnabled(): boolean {
  return isTauri() && useProject.getState().settings?.notifications?.os === true;
}

/**
 * The plain text the system shows. It outlives the window and is readable on a
 * locked screen, so an agent's error never carries its task title or message.
 */
export function osNotificationText(n: Sent): { title: string; body: string | null } {
  const agent = n.key?.startsWith("agent:") || n.group.startsWith("agent-");
  // `notifyAgent`'s own notices are `info` and name only the agent, profile and folder.
  // Anything else about a session names its task.
  if (agent && n.level !== "info") return { title: tx("AI agent stopped with an error"), body: tx("Chat wrapper") };
  const body = typeof n.body === "string" ? n.body : null;
  if (n.verbatim) return { title: n.title, body };
  return { title: txTemplate(n.title), body: body === null ? null : tx(body) };
}

/** Whether the system took the notification; on `false` the caller shows its balloon. */
export async function sendOsNotification(n: Sent): Promise<boolean> {
  const { title, body } = osNotificationText(n);
  try {
    await call(commands.windowNotifyOs(title, body));
    return true;
  } catch {
    return false;
  }
}
