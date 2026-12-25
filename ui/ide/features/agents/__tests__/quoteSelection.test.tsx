// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEntry, AgentTask } from "@/bindings";
import { EDITOR_WHEN } from "@/editor/lsp/actions";
import { getAction, isActionEnabled, registerActions } from "@/platform/actions";
import { setContext } from "@/platform/context";
import { PRESETS, installKeyboardDispatcher, normalizeBinding, useKeymap } from "@/platform/keymap";
import { usePlatform } from "@/platform/platformInfo";
import { ContextMenuHost } from "@/ui";
import { replyActions } from "../replyActions";
import { SessionEditor } from "../SessionEditor";
import { composerDraft, updateComposer, useAgents } from "../store";

vi.mock("@/platform/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/ipc")>();
  return { ...actual, isTauri: () => false, call: async (result: unknown) => result };
});

const input = { kind: "agent", key: "task-a", data: { task: "task-a" } };
const task = {
  id: "task-a", title: "Review", provider: "claude", status: "ready", cwd: "/repo",
  isolation: "worktree", branch: "topic", config: [], commands: [], queue: [],
} as unknown as AgentTask;
const entries: AgentEntry[] = [{ type: "user", text: "first line\nsecond line", attachments: [] }];
const presets = ["intellij-windows", "intellij-macos", "vscode-windows", "vscode-macos"];

const quickDoc = vi.fn();
const dbQuickDoc = vi.fn();
const initialAgents = useAgents.getState();
const initialKeymap = useKeymap.getState();
let dispose: (() => void)[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  dispose = [
    registerActions([
      ...replyActions,
      { id: "code.quickDocumentation", title: "Quick Documentation", when: EDITOR_WHEN, run: quickDoc },
    ]),
    installKeyboardDispatcher(),
  ];
  // A code editor beside the chat: active, so Quick Documentation stays enabled without its focus.
  setContext("textEditorActive", true);
  setContext("editorFocus", false);
  setContext("toolWindowFocus", false);
});

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
  dispose.forEach((d) => d());
  useAgents.setState(initialAgents, true);
  useKeymap.setState(initialKeymap, true);
  setContext("textEditorActive", false);
  vi.unstubAllGlobals();
});

function renderSession(overrides: Partial<AgentTask> = {}) {
  act(() => useAgents.setState({
    tasks: new Map([[task.id, { ...task, ...overrides }]]),
    entries: new Map([[task.id, entries]]),
    loaded: false,
  }));
  render(<SessionEditor input={input} />);
  const message = screen.getByText(/first line/);
  const stream = message.closest<HTMLElement>('[tabindex="-1"]')!;
  return { message, stream };
}

/**
 * A drag across `node`: the press is not cancelled, so the browser focuses the conversation
 * (the nearest focusable ancestor; jsdom needs telling) and leaves the text selected.
 */
function selectByMouse(node: Node, stream: HTMLElement) {
  const target = node instanceof Element ? node : node.parentElement!;
  expect(fireEvent.pointerDown(target)).toBe(true);
  expect(fireEvent.mouseDown(target)).toBe(true);
  act(() => stream.focus());
  window.getSelection()!.selectAllChildren(node);
  fireEvent.mouseUp(target);
}

const quoteEnabled = () => isActionEnabled(getAction("agents.quoteSelection")!);

function press(init: { ctrlKey?: boolean; metaKey?: boolean }) {
  let notPrevented = true;
  act(() => {
    notPrevented = fireEvent.keyDown(document.activeElement ?? document.body, { key: "q", code: "KeyQ", ...init });
  });
  return !notPrevented;
}

it.each(presets)("Ctrl+Q quotes text selected by mouse in the transcript (%s)", (preset) => {
  useKeymap.setState({ preset, overrides: {} });
  dispose.push(registerActions([{ id: "db.quickDoc", title: "Quick Documentation", run: dbQuickDoc }]));
  const { message, stream } = renderSession();
  act(() => updateComposer(task.id, { text: "typed before" }));
  act(() => screen.getByRole("textbox", { name: "Message" }).focus());
  selectByMouse(message, stream);
  expect(quoteEnabled()).toBe(true);
  expect(press({ ctrlKey: true })).toBe(true);
  expect(composerDraft(task.id).text).toMatch(/^typed before\n\n> first line\n> second line(\n|$)/);
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Message" }));
  expect(quickDoc).not.toHaveBeenCalled();
  expect(dbQuickDoc).not.toHaveBeenCalled();
});

it("leaves Ctrl+Q to Quick Documentation when nothing is selected", () => {
  useKeymap.setState({ preset: "intellij-windows", overrides: {} });
  const { stream } = renderSession();
  act(() => stream.focus());
  expect(quoteEnabled()).toBe(false);
  expect(press({ ctrlKey: true })).toBe(true);
  expect(quickDoc).toHaveBeenCalledOnce();
  expect(composerDraft(task.id).text).toBe("");
});

it("is disabled for a selection that is blank or outside the focused transcript", () => {
  const { message, stream } = renderSession();
  selectByMouse(screen.getByRole("group", { name: "Session controls" }), stream);
  expect(quoteEnabled()).toBe(false);
  const blank = document.createTextNode("   ");
  message.append(blank);
  window.getSelection()!.selectAllChildren(message);
  const range = document.createRange();
  range.selectNodeContents(blank);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  expect(quoteEnabled()).toBe(false);
  window.getSelection()!.selectAllChildren(message);
  expect(quoteEnabled()).toBe(true);
  act(() => stream.blur());
  expect(quoteEnabled()).toBe(false);
});

it.each([
  ["windows", "intellij-windows", {}, "Ctrl+C", "Ctrl+Q"],
  ["linux", "intellij-windows", { "agents.quoteSelection": ["Alt+Q"] }, "Ctrl+C", "Alt+Q"],
  ["macos", "intellij-macos", {}, "⌘C", "⌃Q"],
])("shows this system's Copy and Quote shortcuts in the menu (%s)", (os, preset, overrides, copy, quote) => {
  const platform = usePlatform.getState();
  usePlatform.setState({ os });
  dispose.push(() => usePlatform.setState(platform, true));
  useKeymap.setState({ preset, overrides });
  const { message, stream } = renderSession();
  render(<ContextMenuHost />);
  selectByMouse(message, stream);
  fireEvent.contextMenu(message);
  expect(screen.getByRole("menuitem", { name: /Copy/ })).toHaveTextContent(copy);
  expect(screen.getByRole("menuitem", { name: /Quote/ })).toHaveTextContent(quote);
});

it("does not quote into an archived task", () => {
  const { message, stream } = renderSession({ status: "archived" });
  selectByMouse(message, stream);
  expect(quoteEnabled()).toBe(false);
});

it("keeps Cmd+Q for the native Quit item", () => {
  for (const preset of presets) {
    const bound = Object.values(PRESETS[preset]!).flat().map(normalizeBinding);
    expect(bound).not.toContain("Meta+Q");
  }
  useKeymap.setState({ preset: "intellij-macos", overrides: {} });
  const { message, stream } = renderSession();
  selectByMouse(message, stream);
  expect(press({ metaKey: true })).toBe(false);
  expect(composerDraft(task.id).text).toBe("");
});
