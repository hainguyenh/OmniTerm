// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentConfigOption, AgentEntry, AgentLimit, AgentTask, ProjectInfo } from "@/bindings";
import { useRemote } from "@/platform/remote";
import { useProject } from "@/platform/project";
import { TOOLTIP_DELAY, TooltipHost } from "@/ui";
import { EditorHeaderSlotProvider } from "@/workbench/contributions";
import { SessionEditor } from "../SessionEditor";
import { useAgents } from "../store";

const { confirmStop, setPaused, sendNow, resolveFolder } = vi.hoisted(() => ({ confirmStop: vi.fn(), setPaused: vi.fn(), sendNow: vi.fn(), resolveFolder: vi.fn() }));
const setConfig = vi.hoisted(() => vi.fn());
const openHome = vi.hoisted(() => vi.fn());
const listGlobalMcp = vi.hoisted(() => vi.fn(async () => []));
// The agent can't list its servers here, so the sidebar falls back to the configured names.
const listLiveMcp = vi.hoisted(() => vi.fn(async () => null));
vi.mock("../store", async (importOriginal) => ({ ...(await importOriginal<typeof import("../store")>()), openHome }));
vi.mock("@/platform/confirmProcessStop", () => ({ confirmProcessStop: confirmStop }));
vi.mock("@/platform/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/ipc")>();
  return {
    ...actual,
    isTauri: () => false,
    call: async (result: unknown) => result,
    commands: { ...actual.commands, agentSetPaused: setPaused, agentSendQueuedNow: sendNow, agentSetConfig: setConfig, fsResolveAgentPath: resolveFolder, agentGlobalMcp: listGlobalMcp, agentLiveMcp: listLiveMcp },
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
  useRemote.setState({ session: null });
  localStorage.removeItem("omniterm.agents.changesOpen.v1");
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

it("toggles file changes and MCP together without dispatching the Sessions sidebar action", async () => {
  setTask({ sessionMcpServers: ["workspace-mcp"] });
  act(() => useAgents.setState({
    changes: new Map([[task.id, [{ path: "/repo/README.md", relPath: "README.md", kind: "modified", added: 1, removed: 0 }]]]),
  }));
  const globalToggle = vi.fn();
  window.addEventListener("omniterm:toggle-sidebar", globalToggle);
  try {
    render(<SessionEditor input={input} docked />);
    const toggle = screen.getByRole("button", { name: "Toggle Chat Sidebar" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(listGlobalMcp).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    const sidebar = screen.getByRole("complementary", { name: "Chat sidebar" });
    expect(toggle).toHaveAttribute("aria-controls", sidebar.id);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    // A docked chat hides its conversation behind the sidebar; the header with the toggle stays.
    expect(toggle).toBeVisible();
    expect(within(sidebar).getByRole("tree", { name: "Changed files" })).toBeVisible();
    expect(within(sidebar).getByText("1 file")).toBeVisible();
    expect(await within(sidebar).findByText("workspace-mcp")).toBeVisible();
    // A Claude chat is asked for its loaded servers first; it connects without a prompt to answer.
    expect(listLiveMcp).toHaveBeenCalledWith(task.id);
    await waitFor(() => expect(within(sidebar).getByText("None configured.")).toBeVisible());
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("complementary", { name: "Chat sidebar" })).not.toBeInTheDocument();
    expect(globalToggle).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("omniterm:toggle-sidebar", globalToggle);
  }
});

it("opens a terminal in the chat's own working folder", async () => {
  act(() => useProject.setState({ project: { root: "/repo", trusted: true } as ProjectInfo }));
  setTask({ cwd: "/worktrees/topic" });
  resolveFolder.mockResolvedValueOnce(["/worktrees/topic", "dir"]);
  const start = vi.fn();
  window.addEventListener("omniterm:new-session", start);
  try {
    render(<SessionEditor input={input} />);
    const terminal = screen.getByRole("button", { name: "Open Terminal Here" });
    // It sits in the chat's header row, just before the sidebar toggle.
    expect(screen.getByRole("group", { name: "Session controls" })).toContainElement(terminal);
    expect(terminal.nextElementSibling).toBe(screen.getByRole("button", { name: "Toggle Chat Sidebar" }));
    expect(terminal.querySelector("svg")).not.toBeNull();
    expect(terminal).toHaveAttribute("data-tooltip", expect.stringContaining("/worktrees/topic"));
    expect(resolveFolder).not.toHaveBeenCalled();
    act(() => useRemote.setState({ session: { os: "linux" } as never }));
    expect(terminal).toBeDisabled();
    fireEvent.click(terminal);
    expect(resolveFolder).not.toHaveBeenCalled();
    act(() => useRemote.setState({ session: null }));
    fireEvent.click(terminal);
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(resolveFolder).toHaveBeenCalledExactlyOnceWith(task.id, "/worktrees/topic", "/worktrees/topic");
    expect(start.mock.calls[0]![0].detail).toEqual({ cwd: "/worktrees/topic" });
    setTask({ cwd: "ssh://host/repo" });
    expect(terminal).toBeDisabled();
    fireEvent.click(terminal);
    expect(start).toHaveBeenCalledOnce();
  } finally {
    window.removeEventListener("omniterm:new-session", start);
  }
});

it("does not resolve imported external or untrusted chat folders", () => {
  act(() => useProject.setState({ project: { root: "/repo", trusted: true } as ProjectInfo }));
  setTask({ isolation: "local", cwd: "/outside/project", projectRoot: "/repo" });
  render(<SessionEditor input={input} />);
  const terminal = screen.getByRole("button", { name: "Open Terminal Here" });
  expect(terminal).toBeDisabled();
  fireEvent.click(terminal);
  setTask({ isolation: "local", cwd: "/repo" });
  expect(terminal).toBeEnabled();
  act(() => useProject.setState({ project: { root: "/repo", trusted: false } as ProjectInfo }));
  expect(terminal).toBeDisabled();
  fireEvent.click(terminal);
  expect(resolveFolder).not.toHaveBeenCalled();
});

it("ignores a native reply when the chat closes and deduplicates pending clicks", async () => {
  act(() => useProject.setState({ project: { root: "/repo", trusted: true } as ProjectInfo }));
  setTask({ cwd: "/worktrees/topic" });
  let complete: (result: [string, "dir"]) => void = () => {};
  resolveFolder.mockReturnValueOnce(new Promise((resolve) => { complete = resolve; }));
  const start = vi.fn();
  window.addEventListener("omniterm:new-session", start);
  try {
    const view = render(<SessionEditor input={input} />);
    const terminal = screen.getByRole("button", { name: "Open Terminal Here" });
    fireEvent.click(terminal);
    fireEvent.click(terminal);
    expect(resolveFolder).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => complete(["/worktrees/topic", "dir"]));
    expect(start).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("omniterm:new-session", start);
  }
});

it("cancels an effort drag when a docked editor changes tasks with the same options", async () => {
  const config: AgentConfigOption[] = [
    { id: "model", name: "Model", category: "model", current: "one", via: "model", description: null,
      values: [{ value: "one", name: "One", description: null }] },
    { id: "effort", name: "Effort", category: "thought_level", current: "low", via: "option", description: null,
      values: ["low", "high"].map((value) => ({ value, name: value, description: null })) },
  ];
  const other = { ...task, id: "task-b", config };
  act(() => useAgents.setState({
    tasks: new Map([[task.id, { ...task, config }], [other.id, other]]),
    entries: new Map([[task.id, []], [other.id, []]]),
    loaded: false,
  }));
  const { rerender } = render(<SessionEditor input={input} docked />);
  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  const slider = await screen.findByRole<HTMLInputElement>("slider", { name: "Effort" });
  slider.getBoundingClientRect = () => new DOMRect(0, 0, 150, 24);
  slider.setPointerCapture = vi.fn();
  const gesture = (target: HTMLElement, type: string) => {
    const event = new MouseEvent(type, { clientX: 145, button: 0, bubbles: true, cancelable: true });
    Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
    fireEvent(target, event);
  };
  gesture(slider, "pointerdown");
  expect(slider).toHaveAttribute("aria-valuetext", "high");
  rerender(<SessionEditor input={{ ...input, key: other.id, data: { task: other.id } }} docked />);
  expect(screen.queryByRole("slider", { name: "Effort" })).toBeNull();
  gesture(slider, "pointerup");
  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  const next = await screen.findByRole<HTMLInputElement>("slider", { name: "Effort" });
  expect(next).toHaveAttribute("aria-valuetext", "low");
  gesture(next, "pointerup");
  expect(setConfig).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "high" }));
  expect(setConfig.mock.calls).toEqual([[other.id, "effort", "high"]]);
});

it.each([
  ["starting", {}, "working"],
  ["running", {}, "working"],
  ["needsInput", {}, "waiting"],
  ["ready", {}, "idle"],
  ["failed", {}, "idle"],
  ["limited", {}, "idle"],
  ["archived", {}, "idle"],
  ["ready", { paused: true }, "suspended"],
  ["running", { paused: true }, "suspended"],
  ["ready", { paused: true, pauseReason: "quota" }, "idle"],
  ["running", { paused: true, pauseReason: "quota" }, "working"],
  ["ready", { paused: true, pauseReason: "quotaWhileSuspended" }, "suspended"],
] as const)("marks the header of a %s task (%o) as %s", (status, overrides, activity) => {
  setTask({ status, ...overrides });
  render(<SessionEditor input={input} />);
  const header = screen.getByRole("group", { name: "Session controls" });
  expect(header).toHaveAttribute("data-activity", activity);
  expect(header.querySelector("[data-activity-mark]")).not.toBeNull();
});

it("starts a new session with this chat's agent, project and profile, right beside suspend", () => {
  setTask({ cwd: "/worktrees/topic", projectRoot: "/repo", profileId: "work", profileBindingKey: "proof" });
  render(<SessionEditor input={input} />);
  const header = screen.getByRole("group", { name: "Session controls" });
  const create = within(header).getByRole("button", { name: "New Session" });
  expect(within(header).getByRole("button", { name: "Suspend" }).nextElementSibling).toBe(create);
  fireEvent.click(create);
  expect(openHome).toHaveBeenCalledExactlyOnceWith(undefined, {
    provider: "claude",
    projectRoot: "/repo",
    profileId: "work",
    profileBindingKey: "proof",
  });
  // An archived chat has nothing to suspend but can still be followed up; older tasks lack a root.
  setTask({ status: "archived", provider: "codex", profileId: null, profileBindingKey: null });
  openHome.mockClear();
  fireEvent.click(within(header).getByRole("button", { name: "New Session" }));
  expect(openHome).toHaveBeenCalledExactlyOnceWith(undefined, {
    provider: "codex",
    projectRoot: "/repo",
    profileId: undefined,
    profileBindingKey: undefined,
  });
});

it.each([false, true])("keeps the chat actions in the header row, not the editor slot (docked: %s)", (docked) => {
  setTask({});
  const slot = document.body.appendChild(document.createElement("span"));
  try {
    render(
      <EditorHeaderSlotProvider value={slot}>
        <SessionEditor input={input} docked={docked} />
      </EditorHeaderSlotProvider>,
    );
    const header = screen.getByRole("group", { name: "Session controls" });
    for (const name of ["Suspend", "New Session", "Open Terminal Here", "Toggle Chat Sidebar"]) {
      expect(within(header).getByRole("button", { name })).toBeVisible();
    }
    expect(slot).toBeEmptyDOMElement();
  } finally {
    slot.remove();
  }
});

it("keeps the folder actions and sidebar toggle in the header row of a subagent's conversation", () => {
  setTask({});
  const child = { type: "subagent", id: "child-1", title: "Explore", description: null, status: "completed",
    tools: 0, startedMs: null, endedMs: null, activity: null, error: null, prompt: null, reply: null };
  act(() => useAgents.setState({ entries: new Map([[task.id, [child as unknown as AgentEntry]]]) }));
  render(<SessionEditor input={input} />);
  fireEvent.click(screen.getByRole("button", { name: /Explore/ }));
  const header = screen.getByRole("group", { name: "Session controls" });
  expect(within(header).getByRole("navigation", { name: "Subagent" })).toBeVisible();
  const toggle = within(header).getByRole("button", { name: "Toggle Chat Sidebar" });
  expect(within(header).getByRole("button", { name: "Open Terminal Here" }).nextElementSibling).toBe(toggle);
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
});
