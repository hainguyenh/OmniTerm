// @vitest-environment jsdom
/** Run details, tool output and the sub-agent view: sections, states and copying. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentBackgroundTask, AgentEntry, AgentTask } from "@/bindings";
import { RunDetails } from "../RunDetails";
import { SessionEditor } from "../SessionEditor";
import { useAgents } from "../store";

const { copyText, notify } = vi.hoisted(() => ({ copyText: vi.fn(), notify: vi.fn() }));
vi.mock("@/ui", async (original) => ({ ...(await original<typeof import("@/ui")>()), copyText }));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  notifications: () => ({ notify }),
}));
vi.mock("@/platform/ipc", async (original) => {
  const actual = await original<typeof import("@/platform/ipc")>();
  return { ...actual, isTauri: () => false, call: async (result: unknown) => result };
});

const task = {
  id: "task-a", title: "Review", provider: "claude", status: "ready", cwd: "/repo",
  isolation: "local", config: [], commands: [], queue: [],
} as unknown as AgentTask;
const card = (patch: object = {}) => ({
  type: "subagent", id: "s1", title: "Explore", description: "Look through the parser", status: "done",
  tools: 3, startedMs: 0, endedMs: 65_000, activity: null, error: null, prompt: "Find the bug", reply: null,
  cancellable: false, ...patch,
}) as unknown as AgentEntry;
const tool = { type: "tool", id: "t", title: "cargo test", kind: "execute", status: "completed",
  output: "41 passed", diffs: [], locations: [] } as unknown as AgentEntry;
const run: AgentBackgroundTask = { id: "r", kind: "local_bash", description: "Build the game", command: "pnpm build",
  output: "built", startedMs: null, toolUseId: null };

const initial = useAgents.getState();
beforeEach(() => {
  vi.clearAllMocks();
  copyText.mockResolvedValue(undefined);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  useAgents.setState(initial, true);
  vi.unstubAllGlobals();
});

const press = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element);
  });
};
const conversation = (...entries: AgentEntry[]) => {
  act(() => useAgents.setState({ tasks: new Map([[task.id, task]]), entries: new Map([[task.id, entries]]), loaded: false }));
  render(<SessionEditor input={{ kind: "agent", key: task.id, data: { task: task.id } }} />);
};

it("lays a run out in headed sections with output that scrolls and copies", async () => {
  render(<RunDetails selected={run} running={[run]} close={() => {}} />);
  const dialog = screen.getByRole("dialog", { name: "Run details" });
  expect(within(dialog).getByRole("heading", { name: "Build the game" })).toBeVisible();
  expect(within(dialog).getByRole("status")).toHaveTextContent("Running");
  const output = within(within(dialog).getByRole("region", { name: "Output" })).getByText("built");
  expect(output.tagName).toBe("PRE");
  expect(output).toHaveAttribute("tabindex", "0");
  await press(within(dialog).getByRole("button", { name: "Copy output" }));
  expect(copyText).toHaveBeenCalledWith("built");
  expect(within(dialog).getByRole("button", { name: "Copied" })).toBeVisible();
  await press(within(dialog).getByRole("button", { name: "Copy command" }));
  expect(copyText).toHaveBeenLastCalledWith("pnpm build");
});

it("says what a run doesn't report, with nothing to copy", () => {
  const silent = { ...run, command: null, output: null };
  const { rerender } = render(<RunDetails selected={silent} running={[silent]} close={() => {}} />);
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("Command not reported");
  expect(dialog).toHaveTextContent("No output reported yet");
  expect(dialog.querySelector("pre")).toBeNull();
  expect(within(dialog).queryByRole("button", { name: /^Copy/ })).toBeNull();
  rerender(<RunDetails selected={silent} running={[]} close={() => {}} />);
  expect(within(screen.getByRole("dialog")).getByRole("status")).toHaveTextContent("No longer running");
  expect(screen.getByRole("dialog")).toHaveTextContent("No output reported");
  expect(screen.getByRole("dialog")).not.toHaveTextContent("yet");
});

it("reports a copy the clipboard refused", async () => {
  copyText.mockRejectedValue(new Error("denied"));
  render(<RunDetails selected={run} running={[run]} close={() => {}} />);
  await press(screen.getByRole("button", { name: "Copy output" }));
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ level: "error", title: "Could not copy to the clipboard." }));
});

it("copies a tool's output from the conversation", async () => {
  conversation(tool);
  const details = screen.getByText("cargo test").closest("details")!;
  await act(async () => {
    details.open = true;
    fireEvent(details, new Event("toggle"));
  });
  expect(within(details).getByText("41 passed")).toHaveAttribute("tabindex", "0");
  await press(within(details).getByRole("button", { name: "Copy output" }));
  expect(copyText).toHaveBeenCalledWith("41 passed");
});

it("shows a sub-agent's state in words, its work and an empty result", () => {
  conversation(card());
  const group = screen.getByRole("group", { name: "Explore" });
  expect(group).toHaveTextContent("Done");
  expect(group).toHaveTextContent("3 tool calls · 1m 05s");
  expect(group).toHaveTextContent("Look through the parser");
  expect(group).toHaveTextContent("No result reported");
});

it("doesn't call a working sub-agent's result missing", () => {
  conversation(card({ status: "running", endedMs: null }));
  const group = screen.getByRole("group", { name: "Explore" });
  expect(group).toHaveTextContent("Running");
  expect(group).not.toHaveTextContent("No result reported");
});

it("copies what a sub-agent was asked", async () => {
  conversation(card());
  const details = screen.getByText("Task").closest("details")!;
  await act(async () => {
    details.open = true;
    fireEvent(details, new Event("toggle"));
  });
  await press(within(details).getByRole("button", { name: "Copy task" }));
  expect(copyText).toHaveBeenCalledWith("Find the bug");
});

it("heads a sub-agent's conversation with its state and work", async () => {
  conversation(card());
  await press(screen.getByRole("button", { name: /Explore/ }));
  const bar = screen.getByRole("group", { name: "Session controls" });
  expect(bar).toHaveTextContent("Done");
  expect(bar).toHaveTextContent("3 tool calls · 1m 05s");
});

it("shows only the selected run's command and output and tracks when it disappears", () => {
  const selected: AgentBackgroundTask = { id: "run", kind: "local_bash", toolUseId: "a",
    command: "pnpm test", description: "Run all tests", startedMs: null };
  const entries = ["a", "b"].map((id) => ({ type: "tool", id, kind: "execute",
    output: "result " + id, title: "test", status: "completed", diffs: [], locations: [] } as AgentEntry));
  const props = { selected, entries, close: vi.fn() };
  const { rerender } = render(<RunDetails {...props} running={[selected]} />);
  expect(screen.getByRole("status").textContent).toBe("Running");
  expect(screen.getByText("pnpm test")).toBeTruthy();
  expect(screen.getByText("result a")).toBeTruthy();
  expect(screen.queryByText("result b")).toBeNull();
  rerender(<RunDetails {...props} running={[]} />);
  expect(screen.getByRole("status").textContent).toBe("No longer running");
  expect(props.close).not.toHaveBeenCalled();
});
