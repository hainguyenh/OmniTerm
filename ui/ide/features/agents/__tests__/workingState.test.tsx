// @vitest-environment jsdom
/** One rule says whether a chat is working: a turn, or work it still waits for. */
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEntry, AgentTask } from "@/bindings";
import { AgentsStatus } from "../AgentsStatus";
import { AgentsView } from "../AgentsView";
import { activeChildren, unlistedAgents } from "../childProcess";
import { groupTasks, isWorking, taskActivity } from "../model";
import { SessionEditor } from "../SessionEditor";
import { useAgents } from "../store";
import { TaskStatusMark } from "../TaskStatusMark";

vi.mock("@/platform/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/ipc")>();
  return { ...actual, isTauri: () => false, call: async (result: unknown) => result };
});

const task = {
  id: "task-a", title: "Review", provider: "claude", status: "ready", cwd: "/repo",
  isolation: "local", branch: null, config: [], commands: [], queue: [],
  capabilities: { backgroundTasks: true },
} as unknown as AgentTask;

const agent = { id: "a1", kind: "local_agent", description: "Fix the review findings", toolUseId: "ag", startedMs: 1 };

const initial = useAgents.getState();
beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => {
  cleanup();
  useAgents.setState(initial, true);
  vi.unstubAllGlobals();
});

describe("isWorking", () => {
  const state = (patch: Partial<AgentTask>) => ({ ...task, ...patch });

  it("covers a turn and the work that outlives one", () => {
    expect(isWorking(state({ status: "running" }))).toBe(true);
    expect(isWorking(state({ status: "starting" }))).toBe(true);
    expect(isWorking(state({ status: "ready", working: true }))).toBe(true);
    expect(isWorking(state({ status: "ready" }))).toBe(false);
  });

  it("is not working while it waits for the user, is suspended or is archived", () => {
    expect(isWorking(state({ status: "needsInput", working: true }))).toBe(false);
    expect(isWorking(state({ status: "running", paused: true }))).toBe(false);
    expect(isWorking(state({ status: "archived", working: true }))).toBe(false);
    // A quota hold only blocks the next prompt.
    expect(isWorking(state({ status: "running", paused: true, pauseReason: "quota" }))).toBe(true);
  });

  it("is what the chat's header shows", () => {
    expect(taskActivity(state({ working: true }))).toBe("working");
    expect(taskActivity(state({ status: "needsInput" }))).toBe("waiting");
    expect(taskActivity(state({ paused: true, working: true }))).toBe("suspended");
  });

  it("keeps the tab's spinner while a finished turn's work still runs", () => {
    act(() => useAgents.setState({ tasks: new Map([[task.id, state({ working: true })]]) }));
    render(<TaskStatusMark task={task.id} />);
    expect(screen.getByRole("status", { name: "Running" })).toBeVisible();
  });
});

describe("subagents without a running card", () => {
  const card = { type: "subagent", id: "ag", status: "running" } as unknown as AgentEntry;

  it("are the background subagents no row stands for", () => {
    const nested = { ...agent, id: "a2", toolUseId: "inner" };
    const shell = { ...agent, id: "s1", kind: "local_bash", toolUseId: "sh" };
    const background = [agent, nested, shell];
    expect(unlistedAgents(background, activeChildren([card]))).toEqual([nested]);
    expect(unlistedAgents(background, [])).toEqual([agent, nested]);
    expect(unlistedAgents(undefined, [])).toEqual([]);
  });

  it("are shown in the chat, with a stop button", () => {
    act(() => useAgents.setState({
      tasks: new Map([[task.id, { ...task, working: true, background: [agent] }]]),
      entries: new Map([[task.id, []]]),
    }));
    render(<SessionEditor input={{ kind: "agent", key: task.id, data: { task: task.id } }} />);
    const strip = screen.getByLabelText("Subagents at work");
    expect(within(strip).getByText("Fix the review findings")).toBeVisible();
    expect(within(strip).getByRole("button", { name: "Stop Subagent" })).toBeVisible();
  });
});

describe("a subagent at work", () => {
  const row = (patch: object) => {
    const child = { type: "subagent", id: "ag", title: "general-purpose", status: "running", ...patch };
    act(() => useAgents.setState({
      tasks: new Map([[task.id, { ...task, working: true }]]),
      entries: new Map([[task.id, [child as unknown as AgentEntry]]]),
      providers: [{ id: "claude", name: "Claude" }] as never,
    }));
    render(<SessionEditor input={{ kind: "agent", key: task.id, data: { task: task.id } }} />);
    return within(screen.getByLabelText("Subagents at work")).getByRole("button", { name: /general-purpose/ });
  };

  it("says which agent it is, its model and effort, and its step without the chat's folder", () => {
    expect(row({ model: "Opus 5.6", effort: "High", activity: "cd /repo && ls" }))
      .toHaveTextContent(/^Claude · general-purpose · Opus 5\.6 · High · ls$/);
  });

  it("leaves out what isn't known", () => {
    expect(row({ model: null, activity: "cd /repo" })).toHaveTextContent(/^Claude · general-purpose$/);
  });
});

describe("the lists and counts of chats", () => {
  const delegating = { ...task, id: "task-b", title: "Delegating", working: true, updatedMs: 1 };

  it("count a chat waiting for its subagents or commands as running", () => {
    act(() => useAgents.setState({ tasks: new Map([[delegating.id, delegating]]) }));
    render(<AgentsStatus />);
    expect(screen.getByRole("button")).toHaveTextContent("1 running");
  });

  it("list it under Running, not under Ready to Review", () => {
    const done = { ...task, updatedMs: 1 };
    expect(groupTasks([delegating, done]).map((group) => [group.label, group.tasks.map((t) => t.id)])).toEqual([
      ["Running", ["task-b"]],
      ["Ready to Review", ["task-a"]],
    ]);
  });

  it("show its spinner in the agents list", () => {
    act(() => useAgents.setState({ tasks: new Map([[delegating.id, delegating]]), loaded: true, error: null }));
    // Give the virtual tree a measured viewport; jsdom has no layout.
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(240);
    render(<AgentsView />);
    const row = screen.getByRole("treeitem", { name: /Delegating/ });
    expect(within(row).getByRole("status")).toBeVisible();
    height.mockRestore();
  });
});
