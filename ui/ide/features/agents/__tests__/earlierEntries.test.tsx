// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEntry, AgentTask } from "@/bindings";
import { SessionEditor } from "../SessionEditor";
import { useAgents } from "../store";

vi.mock("@/platform/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/ipc")>();
  return {
    ...actual,
    isTauri: () => false,
    call: async (result: unknown) => result,
    commands: { ...actual.commands, agentGlobalMcp: vi.fn(async () => []), agentLiveMcp: vi.fn(async () => null) },
  };
});

const task = {
  id: "task-a", title: "Review", provider: "claude", status: "ready", cwd: "/repo",
  isolation: "worktree", branch: "topic", config: [], commands: [], queue: [], capabilities: {},
} as unknown as AgentTask;
const input = { kind: "agent", key: "task-a", data: { task: "task-a" } };
const user = (text: string) => ({ type: "user", text, attachments: [], images: [] }) as unknown as AgentEntry;
const agent = (text: string) => ({ type: "agent", text }) as unknown as AgentEntry;
const tool = (n: number) =>
  ({ type: "tool", id: `t${n}`, title: `Read ${n}`, kind: "read", status: "completed", output: null, diffs: [], locations: [] }) as unknown as AgentEntry;
const tools = (count: number) => Array.from({ length: count }, (_, i) => tool(i));
const chatter = (count: number) => Array.from({ length: count }, (_, i) => agent(`note ${i}`));

function open(entries: AgentEntry[]) {
  useAgents.setState({ tasks: new Map([[task.id, task]]), entries: new Map([[task.id, entries]]), loaded: false, scrollPositions: new Map() });
  render(<SessionEditor input={input} />);
}
/** Opens it with the pointer down on the conversation, which holds the background painting. */
function openHeld(entries: AgentEntry[]) {
  useAgents.setState({ tasks: new Map([[task.id, task]]), entries: new Map([[task.id, []]]), loaded: false, scrollPositions: new Map() });
  render(<SessionEditor input={input} />);
  const el = screen.getByText("No conversation history").closest<HTMLElement>("[tabindex='-1']")!;
  fireEvent.pointerDown(el, { buttons: 1 });
  act(() => useAgents.setState({ entries: new Map([[task.id, entries]]) }));
  expect(screen.queryByText("the oldest message")).toBeNull();
}
const stream = () => document.querySelector<HTMLElement>("[data-message]")!.parentElement!;
/** Gives the conversation a size: jsdom lays nothing out. */
function layOut(el: HTMLElement) {
  Object.defineProperty(el, "clientHeight", { configurable: true, value: 500 });
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 2000 });
}
/** Scrolls to the top of what is painted, as one gesture. No scroll event follows at the top. */
function scrollToTop() {
  const el = stream();
  layOut(el);
  fireEvent.wheel(el, { deltaY: -500 });
  el.scrollTop = 0;
  fireEvent.scroll(el);
}
/** In steps, so what React renders between two timers takes effect. */
const wait = async (ms: number) => {
  for (let passed = 0; passed < ms; passed += 100) await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
};

const initialAgents = useAgents.getState();
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  useAgents.setState(initialAgents, true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("paints a reopened conversation to its first message past a long run of tool calls", async () => {
  open([user("the oldest message"), agent("ok"), ...tools(150), agent("done"), ...chatter(20)]);
  await wait(1000);
  expect(screen.getByText("the oldest message")).toBeInTheDocument();
});

it("keeps loading at the top until older messages show, without another scroll event", async () => {
  openHeld([user("the oldest message"), agent("ok"), ...tools(150), agent("done"), ...chatter(200)]);
  scrollToTop();
  fireEvent.pointerUp(window);
  await wait(3000);
  expect(screen.getByText("the oldest message")).toBeInTheDocument();
});

it("loads older messages after a scrollbar drag whose release was never reported", async () => {
  openHeld([user("the oldest message"), ...chatter(200)]);
  scrollToTop();
  await wait(1000);
  expect(screen.queryByText("the oldest message")).toBeNull();
  fireEvent.pointerMove(window, { buttons: 0 });
  await wait(3000);
  expect(screen.getByText("the oldest message")).toBeInTheDocument();
});
