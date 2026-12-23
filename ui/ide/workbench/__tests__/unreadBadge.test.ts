// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { useProject } from "@/platform/project";
import { clearNotifications, markAllNotificationsRead, notify, useNotifications } from "../notificationStore";
import { installUnreadBadge } from "../unreadBadge";

const { badge, tauri } = vi.hoisted(() => ({ badge: vi.fn(), tauri: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: tauri,
  commands: { windowSetUnreadBadge: badge },
}));

const settled = () => new Promise((resolve) => setTimeout(resolve));
const note = { level: "info", title: "Build finished" } as const;

beforeEach(() => {
  vi.clearAllMocks();
  tauri.mockReturnValue(true);
  badge.mockResolvedValue({ status: "ok", data: null });
  useNotifications.setState({ items: [] });
  useProject.setState({ settings: { notifications: { sound: false } } });
});

it("follows the unread listed notifications and clears at zero", () => {
  const dispose = installUnreadBadge();
  notify(note);
  notify(note);
  markAllNotificationsRead();
  notify(note);
  clearNotifications();
  expect(badge.mock.calls).toEqual([[0], [1], [2], [0], [1], [0]]);
  dispose();
});

it("ignores unlisted notifications and unchanged counts", () => {
  useProject.setState({ settings: { notifications: { sound: false, groups: { system: { log: false } } } } });
  const dispose = installUnreadBadge();
  notify(note);
  expect(badge.mock.calls).toEqual([[0]]);
  dispose();
});

it("clears the badge when disposed and stops following", () => {
  const dispose = installUnreadBadge();
  notify(note);
  dispose();
  notify(note);
  expect(badge.mock.calls).toEqual([[0], [1], [0]]);
});

it("sends the count again after a failed update", async () => {
  badge.mockRejectedValueOnce(new Error("no taskbar"));
  const dispose = installUnreadBadge();
  await settled();
  useNotifications.setState({ items: [] });
  expect(badge.mock.calls).toEqual([[0], [0]]);
  dispose();
});

it("does nothing outside the desktop app", () => {
  tauri.mockReturnValue(false);
  const dispose = installUnreadBadge();
  notify(note);
  dispose();
  expect(badge).not.toHaveBeenCalled();
});
