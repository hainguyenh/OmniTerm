/** The unread badge on the app's taskbar (Windows) or dock/launcher icon. */
import { call, commands, isTauri } from "@/platform/ipc";
import { useNotifications, type IdeNotification } from "./notificationStore";

export function unreadCount(items: readonly IdeNotification[]): number {
  return items.filter((n) => !n.read && n.logged).length;
}

/** Keeps this window's badge in step with its unread notifications. */
export function installUnreadBadge(): () => void {
  if (!isTauri()) return () => {};
  let sent: number | null = null;
  const show = (count: number) => {
    if (count === sent) return;
    sent = count;
    void call(commands.windowSetUnreadBadge(count)).catch(() => {
      sent = null;
    });
  };
  // Also at zero: a reloaded window may still wear the badge of its previous page.
  show(unreadCount(useNotifications.getState().items));
  const unsubscribe = useNotifications.subscribe((s) => show(unreadCount(s.items)));
  return () => {
    unsubscribe();
    show(0);
  };
}
