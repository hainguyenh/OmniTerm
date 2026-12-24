// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEntry, AgentEvent, AgentTask, AgentUsage } from "@/bindings";
import { useProject } from "@/platform/project";
import { Meters, SessionStats } from "../SessionMeters";
import { connect, disconnect, useAgents } from "../store";

const { subscribe } = vi.hoisted(() => ({ subscribe: vi.fn() }));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  Channel: class {},
}));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  editorService: () => ({}),
}));
vi.mock("@/platform/ipc", async (original) => {
  const actual = await original<typeof import("@/platform/ipc")>();
  return {
    ...actual,
    isTauri: () => false,
    call: async (result: unknown) => result,
    commands: { ...actual.commands, agentSubscribe: subscribe, agentProviders: () => [] },
  };
});

const usage = { used: 40, size: 100, cost: { amount: 2.94, currency: "USD" } } as AgentUsage;
const task = { id: "task-a", provider: "codex", status: "ready", usage } as AgentTask;
const entries = [{ type: "user", text: "go", sentMs: 1_000, doneMs: 135_000, attachments: [] }] as unknown as AgentEntry[];

const initialProject = useProject.getState();
const initialAgents = useAgents.getState();
beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  useAgents.setState(initialAgents, true);
  useProject.setState(initialProject, true);
});

const settings = (agents: Record<string, boolean>) =>
  act(() => useProject.setState({ settings: { agents } as typeof initialProject.settings }));

it("keeps cost and work time out of the meter row, each shown as its setting says", () => {
  settings({ showCost: true });
  const meters = render(<Meters task={task} entries={entries} />);
  expect(meters.container).not.toHaveTextContent("$2.94");
  expect(meters.container).not.toHaveTextContent("2m 14s");
  meters.unmount();
  const stats = render(<SessionStats task={task} entries={entries} />);
  expect(stats.container).toHaveTextContent("$2.94");
  expect(stats.container).toHaveTextContent("2m 14s");
  settings({ showCost: false });
  expect(stats.container).not.toHaveTextContent("$2.94");
  expect(stats.container).toHaveTextContent("2m 14s");
  settings({ showCost: false, showWorkTime: false });
  expect(stats.container).toBeEmptyDOMElement();
});

it("puts the cost and this session's quota in the context popup whatever the prompt shows", () => {
  settings({ showCost: false, showUsageLimits: false });
  act(() => useAgents.setState({
    limits: new Map([["task-a", [
      { window: "five_hour", usedPercent: 12, resetsMs: Date.now() + 60_000 },
      { window: "seven_day", usedPercent: 60, resetsMs: null },
    ]]]),
  }));
  render(<Meters task={task} entries={entries} />);
  expect(screen.queryByRole("button", { name: /usage limits/i })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /context window/i }));
  const dialog = screen.getByRole("dialog", { name: "Context window" });
  expect(dialog).toHaveTextContent(/Estimated cost.*\$2\.94/);
  expect(dialog).toHaveTextContent(/5-hour limit.*12% used.*Resets/);
  expect(dialog).toHaveTextContent(/Weekly limit.*60% used/);
});

it("keeps the reported credits through a later reading that leaves them out", async () => {
  let emit!: (e: AgentEvent) => void;
  subscribe.mockImplementation((channel: { onmessage: typeof emit }) => {
    emit = channel.onmessage;
    return [task];
  });
  const ipc = await import("@/platform/ipc");
  const tauri = vi.spyOn(ipc, "isTauri").mockReturnValue(true);
  await connect();
  tauri.mockRestore();
  const limits = [{ window: "five_hour", usedPercent: 10, resetsMs: null }];
  const reading = (credits: { hasCredits: boolean; unlimited: boolean; balance: string | null } | null) =>
    act(() => emit({ type: "limits", task: "task-a", provider: "codex", limits, credits, reportedMs: Date.now() }));
  reading({ hasCredits: true, unlimited: false, balance: "7" });
  reading(null);
  expect(useAgents.getState().credits.get("task-a")?.balance).toBe("7");
  reading({ hasCredits: true, unlimited: false, balance: "3" });
  expect(useAgents.getState().credits.get("task-a")?.balance).toBe("3");
  // Read apart from the windows: it leaves them as they are, and a later limit update keeps it.
  const before = useAgents.getState().limits.get("task-a");
  act(() => emit({ type: "account", task: "task-a", credits: null, resetCredits: 2 }));
  expect(useAgents.getState().limits.get("task-a")).toBe(before);
  expect(useAgents.getState().credits.get("task-a")?.balance).toBe("3");
  reading(null);
  expect(useAgents.getState().resetCredits.get("task-a")).toBe(2);
  act(() => emit({ type: "account", task: "task-a", credits: { hasCredits: true, unlimited: false, balance: "1" }, resetCredits: null }));
  expect(useAgents.getState().credits.get("task-a")?.balance).toBe("1");
  expect(useAgents.getState().resetCredits.get("task-a")).toBe(2);
  // The reading a new connection repeats is older than the one that came meanwhile.
  act(() => emit({ type: "limits", task: "task-a", provider: "codex", limits: [], credits: null, reportedMs: 1 }));
  expect(useAgents.getState().limits.get("task-a")).toEqual(limits);
  const view = render(<Meters task={task} entries={entries} />);
  fireEvent.click(screen.getByRole("button", { name: /usage limits/i }));
  expect(screen.getByRole("dialog")).toHaveTextContent(/Usage resets left.*2/);
  view.unmount();
  act(() => emit({ type: "removed", id: "task-a" }));
  expect(useAgents.getState().credits.has("task-a")).toBe(false);
  expect(useAgents.getState().resetCredits.has("task-a")).toBe(false);
  disconnect();
});
