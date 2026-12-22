// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentCommand, AgentConfigOption, AgentEvent, AgentTask } from "@/bindings";
import { useProject } from "@/platform/project";
import { Composer } from "../Composer";
import { SessionEditor } from "../SessionEditor";
import { composerDraft, connect, disconnect, updateComposer, useAgents } from "../store";

const { prompt, send, subscribe } = vi.hoisted(() => ({ prompt: vi.fn(), send: vi.fn(), subscribe: vi.fn() }));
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
    commands: {
      ...actual.commands,
      agentPrompt: prompt,
      agentSubscribe: subscribe,
      agentProviders: () => [],
      agentChanges: () => [],
      agentGlobalMcp: async () => [],
      agentLiveMcp: async () => null,
    },
  };
});

const initial = useAgents.getState();
const initialProject = useProject.getState();
const ghost = "run the tests";
const review = { name: "review", description: "Review", hint: null } as unknown as AgentCommand;
const mode = {
  id: "mode", name: "Mode", category: "mode", current: "ask",
  values: [{ value: "ask", name: "Ask" }, { value: "plan", name: "Plan" }],
} as unknown as AgentConfigOption;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  useProject.setState({ settings: { agents: { promptSuggestions: true } } });
});
afterEach(() => {
  cleanup();
  useAgents.setState(initial, true);
  useProject.setState(initialProject, true);
  vi.unstubAllGlobals();
});

const onConfig = vi.fn();
function composer(suggestion?: string) {
  return (
    <Composer id="task-a" root="/repo" projectRoot="/repo" placeholder="Reply to the agent" commands={[review]}
      history={[]} config={[mode]} onConfig={onConfig} onSubmit={send} suggestion={suggestion} />
  );
}
const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
const type = (value: string) => fireEvent.change(box(), { target: { value, selectionStart: value.length } });
const press = (key: string, init: object = {}) => fireEvent.keyDown(box(), { key, ...init });

it("shows the suggestion as ghost text in an empty box, in place of the placeholder", () => {
  render(composer(ghost));
  expect(screen.getByText(ghost)).toBeTruthy();
  expect(box().value).toBe("");
  expect(box().placeholder).toBe("");
  expect(box()).toHaveAccessibleDescription(/run the tests.*Tab.*Escape/);
});

it("takes plain Tab to insert the suggestion without sending it", () => {
  render(composer(ghost));
  expect(press("Tab")).toBe(false);
  expect(box().value).toBe(ghost);
  expect(composerDraft("task-a").text).toBe(ghost);
  expect(send).not.toHaveBeenCalled();
  // Inserted, it is ordinary text: the next Tab moves focus.
  expect(press("Tab")).toBe(true);
});

it("leaves Tab alone without a suggestion, and Enter never sends one", () => {
  const view = render(composer());
  expect(press("Tab")).toBe(true);
  view.rerender(composer(ghost));
  press("Enter", { metaKey: true });
  expect(box().value).toBe("");
});

it("keeps Shift+Tab, modified Tab and Tab with typed text as they were", () => {
  render(composer(ghost));
  press("Tab", { shiftKey: true });
  expect(onConfig).toHaveBeenCalledWith("mode", "plan");
  expect(box().value).toBe("");
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
    expect(press("Tab", modifier)).toBe(true);
  }
  expect(box().value).toBe("");
  type("my own text");
  expect(screen.queryByText(ghost)).toBeNull();
  expect(press("Tab")).toBe(true);
  expect(box().value).toBe("my own text");
});

it("leaves Tab to the completion popup", () => {
  render(composer(ghost));
  type("/rev");
  expect(screen.queryByText(ghost)).toBeNull();
  press("Tab");
  expect(box().value).toBe("/review ");
});

it("never overwrites what the user typed before the suggestion arrived", () => {
  const view = render(composer());
  type("already writing");
  view.rerender(composer(ghost));
  expect(screen.queryByText(ghost)).toBeNull();
  expect(box().value).toBe("already writing");
  expect(press("Tab")).toBe(true);
  expect(box().value).toBe("already writing");
});

it("dismisses the suggestion with Escape, so that Tab leaves the box", () => {
  const view = render(composer(ghost));
  expect(press("Escape")).toBe(false);
  expect(screen.queryByText(ghost)).toBeNull();
  expect(box().placeholder).toBe("Reply to the agent");
  expect(press("Tab")).toBe(true);
  expect(press("Escape")).toBe(true);
  // It stays dismissed when the session is opened again.
  view.unmount();
  render(composer(ghost));
  expect(screen.queryByText(ghost)).toBeNull();
});

const task = {
  id: "task-a", title: "Review", provider: "claude", status: "ready", cwd: "/repo",
  isolation: "local", config: [], commands: [], queue: [],
} as unknown as AgentTask;

/** The task as the backend reports it, through the store's event channel. */
async function backend() {
  let emit!: (e: AgentEvent) => void;
  subscribe.mockImplementation((channel: { onmessage: typeof emit }) => {
    emit = channel.onmessage;
    return [task];
  });
  const ipc = await import("@/platform/ipc");
  const tauri = vi.spyOn(ipc, "isTauri").mockReturnValue(true);
  await connect();
  tauri.mockRestore();
  return (patch: Partial<AgentTask>) => act(() => emit({ type: "task", task: { ...task, ...patch } }));
}

it("shows the task's suggestion only while it is idle, and a later turn's one again after a dismissal", async () => {
  const report = await backend();
  act(() => useAgents.setState({ entries: new Map([[task.id, []]]), loaded: true }));
  render(<SessionEditor input={{ kind: "agent", key: "task-a", data: { task: "task-a" } }} />);
  expect(screen.queryByText(ghost)).toBeNull();
  report({ suggestion: ghost });
  expect(screen.getByText(ghost)).toBeTruthy();
  report({ status: "running", suggestion: ghost });
  expect(screen.queryByText(ghost)).toBeNull();
  report({ suggestion: ghost });
  press("Escape");
  // Other news about the task keeps it dismissed.
  report({ suggestion: ghost, title: "Renamed" });
  expect(screen.queryByText(ghost)).toBeNull();
  // The next turn clears it, then suggests the same words: shown again.
  report({ status: "running" });
  report({ suggestion: ghost });
  expect(screen.getByText(ghost)).toBeTruthy();
  disconnect();
});

it("shows no suggestion unless the user turned them on", async () => {
  useProject.setState({ settings: {} });
  const report = await backend();
  act(() => useAgents.setState({ entries: new Map([[task.id, []]]), loaded: true }));
  render(<SessionEditor input={{ kind: "agent", key: "task-a", data: { task: "task-a" } }} />);
  report({ suggestion: ghost });
  expect(screen.queryByText(ghost)).toBeNull();
  act(() => useProject.setState({ settings: { agents: { promptSuggestions: true } } }));
  expect(screen.getByText(ghost)).toBeTruthy();
  disconnect();
});

it("hides the suggestion while the message just typed is on its way", async () => {
  const report = await backend();
  act(() => useAgents.setState({ entries: new Map([[task.id, []]]), loaded: true }));
  report({ suggestion: ghost });
  prompt.mockReturnValue(new Promise(() => {}));
  act(() => updateComposer(task.id, { text: "do something else" }));
  render(<SessionEditor input={{ kind: "agent", key: "task-a", data: { task: "task-a" } }} />);
  press("Enter", { metaKey: true });
  press("Enter", { ctrlKey: true });
  expect(prompt).toHaveBeenCalled();
  act(() => updateComposer(task.id, { text: "" }));
  expect(screen.queryByText(ghost)).toBeNull();
  disconnect();
});

it("keeps the painted text as wide as the box after inserted text or a suggestion makes it grow", () => {
  const isBox = (el: HTMLElement) => el instanceof HTMLTextAreaElement;
  const lines = (el: HTMLElement) => (el as HTMLTextAreaElement).value.split("\n").length;
  // A box lower than its text scrolls, and its scrollbar takes 15px of the text's width.
  const scrolls = (el: HTMLElement) => lines(el) * 20 > (Number.parseFloat(el.style.height) || 40);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return isBox(this) && scrolls(this) ? 285 : 300;
  });
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
    return isBox(this as HTMLElement) ? Math.max(40, lines(this as HTMLElement) * 20) : 0;
  });
  try {
    const view = render(composer());
    const underlay = box().previousElementSibling as HTMLElement;
    act(() => updateComposer("task-a", { text: "1\n2\n3\n4\n5" }));
    expect(box().style.height).toBe("100px");
    expect(underlay.style.right).toBe("0px");
    // Past the limit it does scroll. Emptied, the suggestion gets the full width again.
    act(() => updateComposer("task-a", { text: "line\n".repeat(20) }));
    expect(underlay.style.right).toBe("15px");
    act(() => updateComposer("task-a", { text: "" }));
    view.rerender(composer(ghost));
    expect(underlay.style.right).toBe("0px");
  } finally {
    vi.restoreAllMocks();
  }
});
