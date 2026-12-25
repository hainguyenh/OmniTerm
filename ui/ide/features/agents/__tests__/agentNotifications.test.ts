// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEvent, AgentTask } from "@/bindings";
import { useHomeDir } from "@/features/project-tree/home";
import { useProject } from "@/platform/project";
import { agentNoticeTitle, notifyAgent } from "@/workbench/agentNotifications";
import { connect, disconnect, markVisible, onAgentFinished, useAgents } from "../store";

const { notify, expire, flash, subscribe, providers } = vi.hoisted(() => ({
  notify: vi.fn(), expire: vi.fn(), flash: vi.fn(), subscribe: vi.fn(),
  providers: [{ id: "claude", name: "Claude Code" }, { id: "codex", name: "Codex" }],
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
    agentSubscribe: subscribe, agentChanges: () => [], agentProviders: () => providers, windowFlashTaskbar: flash,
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
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({
    group: "tools", title: "Claude Code - project", body: "Your agent needs your input.", verbatim: true,
  }));
  send("ready");
  expect(expire).toHaveBeenCalledWith("agent:a");
  expect(notify).toHaveBeenCalledTimes(1);
  send("running");
  send("ready");
  emit({ type: "turnCompleted", task: task.id });
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({
    title: "Claude Code - project", body: "Your agent is ready.", sticky: false,
  }));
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

const finish = (patch: Partial<AgentTask>) => {
  emit({ type: "task", task: { ...task, ...patch, status: "running" } });
  emit({ type: "task", task: { ...task, ...patch, status: "ready" } });
  emit({ type: "turnCompleted", task: task.id });
};

it.each<[string, Partial<AgentTask>, string]>([
  ["a named Claude profile", { profileId: "claude-work", profileBindingKey: "key", cwd: "/home/x/web-app" },
    "Claude Code claude-work - web-app"],
  ["the default Claude profile", { profileId: null, cwd: "C:\\Users\\x\\web-app\\" }, "Claude Code - web-app"],
  ["an unknown profile", { profileId: undefined }, "Claude Code - project"],
  ["another agent", { provider: "codex", profileId: "claude-work" }, "Codex - project"],
  ["a worktree, named by its project", { isolation: "worktree", projectRoot: "/x/web-app", cwd: "/x/trees/a1b2" },
    "Claude Code - web-app"],
  ["a drive root, which has no folder name", { cwd: "C:\\" }, "Claude Code"],
  ["an agent that is no longer configured", { provider: "gone", cwd: "" }, "gone"],
])("titles the notice of %s with agent, profile and folder name", (_, patch, title) => {
  expect(useAgents.getState().providers).toHaveLength(2);
  finish(patch);
  expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ title, body: "Your agent is ready." }));
});

it("leaves no stray separators when parts are unknown", () => {
  expect(agentNoticeTitle({})).toBe("AI agent");
  expect(agentNoticeTitle({ folder: "/a/b/repo" })).toBe("AI agent - repo");
  expect(agentNoticeTitle({ agent: "Codex", profile: null, folder: null })).toBe("Codex");
  expect(agentNoticeTitle({ agent: "Codex", folder: "/" })).toBe("Codex");
});

it.each([
  ["Windows", "C:\\Users\\dummy", "C:\\Users\\dummy\\"],
  ["Windows, spelled otherwise", "C:\\Users\\dummy", "c:/users/DUMMY"],
  ["macOS", "/Users/dummy", "/Users/dummy/"],
  ["Linux", "/home/dummy", "/home/dummy"],
  ["root", "/root", "/root"],
  ["a home outside the usual place", "D:\\Profiles\\dummy", "D:\\Profiles\\dummy"],
])("says Home for the home folder on %s, never the account name", (_, home, folder) => {
  useHomeDir.setState({ home });
  expect(agentNoticeTitle({ agent: "Codex", folder })).toBe("Codex - Home");
  finish({ cwd: folder });
  expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Claude Code - Home" }));
  useHomeDir.setState({ home: null });
});

// The web view cannot ask for the home folder, and the desktop's answer may not have arrived yet.
it.each([
  "C:\\Users\\dummy", "/Users/dummy", "/home/dummy", "/root",
  "/mnt/c/Users/dummy", "/c/Users/dummy", "\\\\wsl.localhost\\Distro\\home\\dummy",
])("says Home for %s while the home folder is unknown", (folder) => {
  useHomeDir.setState({ home: null });
  expect(agentNoticeTitle({ agent: "Codex", folder })).toBe("Codex - Home");
});

it.each([
  ["C:\\Users\\dummy\\web-app", "web-app"],
  ["/Users/dummy/web-app", "web-app"],
  ["/home/dummy/web-app", "web-app"],
  ["/srv/app/src/users/detail", "detail"],
])("keeps the name of another folder: %s", (folder, name) => {
  useHomeDir.setState({ home: "/home/dummy" });
  expect(agentNoticeTitle({ agent: "Codex", folder })).toBe(`Codex - ${name}`);
  useHomeDir.setState({ home: null });
});

it("tells listeners of a finished turn even in view, but not of a cancelled one", () => {
  vi.mocked(document.hasFocus).mockReturnValue(true);
  const release = markVisible(task.id);
  const listener = vi.fn();
  const off = onAgentFinished(listener);
  send("ready");
  expect(listener).not.toHaveBeenCalled();
  emit({ type: "turnCompleted", task: task.id });
  expect(listener).toHaveBeenCalledTimes(1);
  expect(notify).not.toHaveBeenCalled();
  off();
  emit({ type: "turnCompleted", task: task.id });
  expect(listener).toHaveBeenCalledTimes(1);
  release();
});

it("leaves the finished sound to the browser's own switch in Web Access", () => {
  notifyAgent("chat", "finished", "agent:a", () => {});
  expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ silent: false }));
  const meta = document.createElement("meta");
  meta.name = "omniterm-web";
  document.head.append(meta);
  notifyAgent("chat", "finished", "agent:a", () => {});
  expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ silent: true }));
  notifyAgent("chat", "input", "agent:a", () => {});
  expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ silent: false }));
  meta.remove();
});
