// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentLimit, AgentTask } from "@/bindings";
import { useProject } from "@/platform/project";
import { TOOLTIP_DELAY, TooltipHost } from "@/ui";
import { SessionEditor } from "../SessionEditor";
import { useAgents } from "../store";

const { confirmStop, setPaused, sendNow } = vi.hoisted(() => ({ confirmStop: vi.fn(), setPaused: vi.fn(), sendNow: vi.fn() }));
vi.mock("@/platform/confirmProcessStop", () => ({ confirmProcessStop: confirmStop }));
vi.mock("@/platform/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/ipc")>();
  return {
    ...actual,
    isTauri: () => false,
    call: async (result: unknown) => result,
    commands: { ...actual.commands, agentSetPaused: setPaused, agentSendQueuedNow: sendNow },
  };
});

const input = { kind: "agent", key: "task-a", data: { task: "task-a" } };
const task = {
  id: "task-a", title: "Review", provider: "claude", status: "ready", cwd: "/repo",
  isolation: "worktree", branch: "topic", config: [], commands: [], queue: [],
} as unknown as AgentTask;

function setTask(overrides: Partial<AgentTask>, limits: AgentLimit[] = []) {
  const next = { ...task, ...overrides };
  act(() => useAgents.setState({
    tasks: new Map([[task.id, next]]),
    entries: new Map([[task.id, []]]),
    limits: new Map([[next.id, limits]]),
    loaded: false,
  }));
}

const initialProject = useProject.getState();
const initialAgents = useAgents.getState();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  useAgents.setState(initialAgents, true);
  useProject.setState(initialProject, true);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("routes the header SVG through the session confirmation and blocks duplicate clicks", async () => {
  setTask({ status: "running" });
  render(<SessionEditor input={input} />);
  const header = screen.getByRole("group", { name: "Session controls" });
  const pause = within(header).getByRole("button", { name: "Suspend" });
  expect(pause.querySelector("svg")).not.toBeNull();
  expect(pause.textContent).toBe("");
  expect(pause).toHaveAttribute("data-tooltip", expect.stringContaining("Suspend"));
  expect(screen.getAllByRole("button", { name: "Suspend" })).toHaveLength(1);
  confirmStop.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  fireEvent.click(pause);
  expect(pause).toBeDisabled();
  fireEvent.click(pause);
  await waitFor(() => expect(pause).toBeEnabled());
  expect(confirmStop).toHaveBeenCalledTimes(1);
  expect(confirmStop).toHaveBeenCalledWith("agent", "Review", "suspend");
  expect(setPaused).not.toHaveBeenCalled();
  fireEvent.click(pause);
  await waitFor(() => expect(setPaused).toHaveBeenCalledWith(task.id, true));
});

it("keeps Resume and Retry task-scoped, respecting active holds and archived tasks in a dock", async () => {
  setTask({ paused: true, pauseReason: "quota", quotaBlocked: true });
  render(<SessionEditor input={input} docked />);
  const get = (name: string) => screen.getByRole("button", { name });
  expect(get("Resume")).toBeDisabled();
  setTask({ paused: true, pauseReason: "quota", resetsMs: Date.now() + 60_000 });
  expect(get("Resume")).toBeDisabled();
  setTask({ paused: true, pauseReason: "quota" });
  expect(get("Retry").querySelector("svg")).not.toBeNull();
  fireEvent.click(get("Retry"));
  await waitFor(() => expect(get("Retry")).toBeEnabled());
  expect(setPaused).toHaveBeenCalledWith(task.id, false);
  setTask({ paused: true, status: "running", pauseReason: "quota", quotaBlocked: true });
  expect(get("Resume")).toBeDisabled();
  setTask({ paused: true, status: "running" });
  expect(get("Resume")).toBeEnabled();
  expect(get("Resume")).toHaveAttribute("data-tooltip", expect.stringContaining("processes"));
  setTask({ paused: true });
  expect(get("Resume")).toBeEnabled();
  setTask({ status: "archived" });
  expect(screen.queryByRole("button", { name: /^(Suspend|Resume|Retry)$/ })).toBeNull();
});

it("shows actual 5h and 7d reports, distinguishes missing data from 0%, and respects Usage limits", () => {
  setTask({});
  render(<SessionEditor input={input} />);
  expect(screen.getByText("5h —")).toHaveAttribute("data-tooltip", expect.stringMatching(/unavailable/i));
  expect(screen.getByText("7d —")).toBeVisible();
  setTask({ provider: "codex" }, [
    { window: "five_hour", usedPercent: 0, resetsMs: null },
    { window: "seven_day", usedPercent: 94, resetsMs: Date.now() + 120_000 },
  ]);
  expect(screen.getByText("5h 0%")).toBeVisible();
  expect(screen.getByText("7d 94%")).toHaveAttribute("data-tooltip", expect.stringContaining("resets in"));
  setTask({}, [
    { window: "five_hour", usedPercent: Number.NaN, resetsMs: null },
    { window: "seven_day", usedPercent: 19, resetsMs: null },
  ]);
  expect(screen.getByText("5h —")).toBeVisible();
  expect(screen.getByText("7d 19%")).toBeVisible();
  act(() => useProject.setState({ settings: { agents: { showUsageLimits: false } } as typeof initialProject.settings }));
  expect(screen.queryByText(/^(5h|7d) /)).toBeNull();
});

it("opens themed quota details on hover and keyboard focus without a native title", async () => {
  vi.useFakeTimers();
  setTask({}, [{ window: "five_hour", usedPercent: 42, resetsMs: Date.now() + 120_000 }]);
  render(<><SessionEditor input={input} /><TooltipHost /></>);
  const five = screen.getByRole("img", { name: /42% used/ });
  const week = screen.getByRole("img", { name: /7d limit unavailable/ });
  const away = screen.getByRole("group", { name: "Session controls" });
  for (const limit of [five, week]) {
    expect(limit).not.toHaveAttribute("title");
    expect(limit.tabIndex).toBe(0);
  }
  fireEvent.pointerOver(five);
  await act(async () => vi.advanceTimersByTime(TOOLTIP_DELAY));
  expect(screen.getByRole("tooltip")).toHaveTextContent(/42% used.*resets in/);
  fireEvent.pointerOut(five, { relatedTarget: away });
  expect(screen.queryByRole("tooltip")).toBeNull();
  await act(async () => week.focus());
  expect(screen.getByRole("tooltip")).toHaveTextContent(/7d limit unavailable/);
  fireEvent.keyDown(week, { key: "Escape" });
  expect(week).toHaveFocus();
  expect(screen.queryByRole("tooltip")).toBeNull();
  await act(async () => five.focus());
  expect(screen.getByRole("tooltip")).toHaveTextContent(/42% used/);
  await act(async () => five.blur());
  expect(screen.queryByRole("tooltip")).toBeNull();
});

it("never renames unrelated quota windows or invents unsupported ones", () => {
  setTask({ provider: "codex" }, [{ window: "primary (60 min)", usedPercent: 46, resetsMs: null }]);
  render(<SessionEditor input={input} />);
  expect(screen.getByText("primary (60 min) 46%")).toBeVisible();
  expect(screen.queryByText(/^(5h|7d) /)).toBeNull();
  setTask({ provider: "agy" });
  expect(screen.queryByText(/^(5h|7d) /)).toBeNull();
});

it("keeps another Claude task's limits out of this conversation and drops expired readings", () => {
  setTask({}, [{ window: "five_hour", usedPercent: 95, resetsMs: 1000 }]);
  const other = { ...task, id: "another-session" };
  act(() => useAgents.setState((state) => ({
    tasks: new Map(state.tasks).set(other.id, other),
    limits: new Map(state.limits).set(other.id, [{ window: "five_hour", usedPercent: 61, resetsMs: null }]),
  })));
  const { rerender } = render(<SessionEditor input={input} />);
  expect(screen.getByText("5h —")).toBeVisible();
  expect(screen.queryByText("5h 61%")).toBeNull();
  rerender(<SessionEditor input={{ ...input, key: other.id, data: { task: other.id } }} />);
  expect(screen.getByText("5h 61%")).toBeVisible();
});

it("only offers active-turn steering for providers that support the queued content", async () => {
  const queued = { id: "pending", prompt: { text: "next", files: [], images: [] } };
  setTask({ status: "running", queue: [queued] });
  render(<SessionEditor input={input} />);
  const send = () => screen.getByRole("button", { name: "Send now" });
  expect(send()).toBeDisabled();
  expect(send()).toHaveAttribute("data-tooltip", expect.stringContaining("queued"));
  const capabilities = { steer: true, images: false } as AgentTask["capabilities"];
  setTask({ status: "running", queue: [queued], capabilities });
  expect(send()).toBeEnabled();
  expect(send()).toHaveAttribute("data-tooltip", expect.stringContaining("Steer"));
  fireEvent.click(send());
  await waitFor(() => expect(send()).toBeEnabled());
  expect(sendNow).toHaveBeenCalledWith(task.id, queued.id);
  expect(confirmStop).not.toHaveBeenCalled();
  setTask({ status: "ready", queue: [{ ...queued, deliveryUncertain: true }] });
  expect(screen.getByText(/Delivery unconfirmed/)).toBeVisible();
  expect(send()).toHaveAttribute("data-tooltip", expect.stringContaining("automatically"));
  setTask({ status: "running", queue: [queued], capabilities, paused: true });
  expect(send()).toBeDisabled();
  setTask({ status: "ready", queue: [queued] });
  expect(send()).toBeEnabled();
});
