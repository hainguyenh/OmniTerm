// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEvent, AgentTask } from "@/bindings";
import { useProject } from "@/platform/project";
import { notifyAgent } from "@/workbench/agentNotifications";
import { connect, disconnect, markVisible } from "../store";

const { notify, expire, flash, subscribe } = vi.hoisted(() => ({
  notify: vi.fn(), expire: vi.fn(), flash: vi.fn(), subscribe: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  Channel: class {},
}));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  notifications: () => ({ notify, expire }),
  editorService: () => ({}),
}));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: () => true,
  call: async (value: unknown) => value,
  commands: {
    agentSubscribe: subscribe, agentChanges: () => [], agentProviders: () => [], windowFlashTaskbar: flash,
  },
}));

const task: AgentTask = {
  id: "a", title: "private title", provider: "claude", projectRoot: "/project", profileId: null, profileBindingKey: null,
  cwd: "/project", status: "running", updatedMs: null, createdMs: 10, isolation: "local",
  config: [], commands: [], model: null, branch: null, base: null, baseCommit: null, error: null, usage: null, queue: [],
};
let emit: (e: AgentEvent) => void;
const send = (status: AgentTask["status"]) => emit({ type: "task", task: { ...task, status } });

beforeEach(async () => {
  vi.clearAllMocks();
  useProject.setState({ settings: {} });
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  subscribe.mockImplementation((channel: { onmessage: typeof emit }) => {
    emit = channel.onmessage;
    return [task];
  });
  await connect();
});

afterEach(() => {
  window.dispatchEvent(new Event("focus"));
  disconnect();
  vi.restoreAllMocks();
});

it("does not report startup, duplicate waits or a cancelled return to Ready as a finished turn", () => {
  send("needsInput");
  send("needsInput");
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ group: "tools", title: "AI agent needs your input" }));
  send("ready");
  expect(expire).toHaveBeenCalledWith("agent:a");
  expect(notify).toHaveBeenCalledTimes(1);
  send("running");
  send("ready");
  emit({ type: "turnCompleted", task: task.id });
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ title: "AI agent finished", sticky: false }));
  expect(JSON.stringify(notify.mock.calls)).not.toContain("private title");
  expect(flash).not.toHaveBeenCalled();
});

it("suppresses viewed tasks and stale events after disconnect", () => {
  vi.mocked(document.hasFocus).mockReturnValue(true);
  const release = markVisible(task.id);
  send("needsInput");
  send("ready");
  emit({ type: "turnCompleted", task: task.id });
  release();
  disconnect();
  send("needsInput");
  expect(notify).not.toHaveBeenCalled();
});

it("routes only enabled events and never requests system attention with global balloons off", () => {
  useProject.setState({ settings: { notifications: { balloons: false, groups: {
    "agent-chat-input": { display: "none", log: false }, "agent-terminal-input": { display: "none", log: false },
    "agent-terminal-finished": { display: "balloon", log: true },
  } } } });
  send("needsInput");
  notifyAgent("terminal", "input", "pane", vi.fn());
  notifyAgent("terminal", "finished", "pane", vi.fn());
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ group: "agent-terminal-finished" }));
  expect(flash).not.toHaveBeenCalled();
});

it("coalesces attention until focus and handles a denied taskbar request without throwing", async () => {
  useProject.setState({ settings: { notifications: { groups: { "agent-chat-input": { display: "balloon" } } } } });
  send("needsInput");
  send("running");
  send("needsInput");
  expect(flash.mock.calls).toEqual([[true]]);
  window.dispatchEvent(new Event("focus"));
  expect(flash.mock.calls).toEqual([[true], [false]]);
  flash.mockRejectedValueOnce(new Error("denied"));
  send("running");
  send("needsInput");
  await Promise.resolve();
  expect(notify).toHaveBeenCalledTimes(3);
});
