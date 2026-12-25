// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { registerMessages, useI18n } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { notify, useNotifications } from "../notificationStore";
import { osNotificationText } from "../osNotifications";

const { send, tauri, chime } = vi.hoisted(() => ({ send: vi.fn(), tauri: vi.fn(), chime: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: tauri,
  commands: { windowNotifyOs: send },
}));

const ok = { status: "ok", data: null };
const settings = (notifications: object) => useProject.setState({ settings: { notifications } });
const items = () => useNotifications.getState().items;
const settled = () => new Promise((resolve) => setTimeout(resolve));
const plain = { level: "info", title: "Build finished", body: "All good" } as const;

vi.stubGlobal(
  "AudioContext",
  class {
    state = "running";
    currentTime = 0;
    destination = {};
    createOscillator() {
      return { frequency: {}, connect: (next: unknown) => next, start: chime, stop: () => undefined };
    }
    createGain() {
      return { gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: () => {} };
    }
  },
);

beforeEach(() => {
  vi.clearAllMocks();
  tauri.mockReturnValue(true);
  send.mockResolvedValue(ok);
  useNotifications.setState({ items: [] });
  settings({ os: true });
});

it("sends what would be a balloon to the system and only logs it, with one chime", async () => {
  notify(plain);
  await settled();
  expect(send.mock.calls).toEqual([["Build finished", "All good"]]);
  expect(items()).toEqual([expect.objectContaining({ title: "Build finished", balloon: false, logged: true })]);
  expect(chime).toHaveBeenCalledTimes(1);
});

it("shows a silent notice without the chime", async () => {
  settings({});
  notify({ ...plain, silent: true });
  await settled();
  expect(items()[0]).toMatchObject({ balloon: true });
  expect(chime).not.toHaveBeenCalled();
});

it("keeps balloons and sends nothing while the setting is off", async () => {
  settings({});
  notify(plain);
  await settled();
  expect(send).not.toHaveBeenCalled();
  expect(items()[0]).toMatchObject({ balloon: true });
});

it("keeps the answer to a command the user ran in the app", async () => {
  notify({ ...plain, userInitiated: true });
  await settled();
  expect(send).not.toHaveBeenCalled();
  expect(items()[0]).toMatchObject({ balloon: true });
});

it.each([
  ["the group is set to No popup", { os: true, groups: { system: { display: "none", log: true } } }],
  ["balloons are turned off", { os: true, balloons: false }],
])("sends nothing when %s", async (_, notifications) => {
  settings(notifications);
  notify(plain);
  await settled();
  expect(send).not.toHaveBeenCalled();
  expect(items()[0]).toMatchObject({ balloon: false, logged: true });
  expect(chime).not.toHaveBeenCalled();
});

it.each([
  ["the command reports an error", () => send.mockResolvedValue({ status: "error", error: { kind: "internal" } })],
  ["the command cannot be invoked", () => send.mockRejectedValue(new Error("no such command"))],
])("shows the balloon when %s", async (_, fail) => {
  fail();
  notify(plain);
  await settled();
  expect(items()[0]).toMatchObject({ balloon: true });
  expect(chime).toHaveBeenCalledTimes(1);
});

it("shows the balloon outside the desktop app", () => {
  tauri.mockReturnValue(false);
  notify(plain);
  expect(send).not.toHaveBeenCalled();
  expect(items()[0]).toMatchObject({ balloon: true });
});

it("leaves no entry for a delivered notification of an unlisted group, but shows it when delivery fails", async () => {
  settings({ os: true, groups: { system: { display: "balloon", log: false } } });
  notify(plain);
  await settled();
  expect(send).toHaveBeenCalledTimes(1);
  expect(items()).toEqual([]);
  send.mockRejectedValue(new Error("denied"));
  notify(plain);
  await settled();
  expect(items()).toEqual([expect.objectContaining({ balloon: true, logged: false })]);
});

it("never puts an agent's task title or error in a system notification", async () => {
  notify({ level: "error", title: "private task title", body: "private error", key: "agent:a", group: "tools" });
  await settled();
  expect(send.mock.calls).toEqual([["AI agent stopped with an error", "Chat wrapper"]]);
  expect(items()[0]).toMatchObject({ title: "private task title" });
});

it("sends a finished agent's notice as written: agent, profile and folder name", async () => {
  notify({
    level: "info", title: "Claude Code claude-work - web-app", body: "Your agent is ready.",
    key: "agent:a", group: "tools", verbatim: true,
  });
  await settled();
  expect(send.mock.calls).toEqual([["Claude Code claude-work - web-app", "Your agent is ready."]]);
});

it("sends translated plain text, the given text of a plugin as written, and no element bodies", () => {
  const release = registerMessages("en", {});
  useI18n.setState({ texts: { "Build finished": "Bygget", "All good": "Alt bra" } });
  const base = { level: "info", group: "system" } as const;
  expect(osNotificationText({ ...base, title: "Build finished", body: "All good" })).toEqual({
    title: "Bygget",
    body: "Alt bra",
  });
  expect(osNotificationText({ ...base, title: "Build finished", body: "All good", verbatim: true })).toEqual({
    title: "Build finished",
    body: "All good",
  });
  expect(osNotificationText({ ...base, title: "Build finished", body: { type: "p" } as never })).toEqual({
    title: "Bygget",
    body: null,
  });
  useI18n.setState({ texts: {} });
  release();
});
