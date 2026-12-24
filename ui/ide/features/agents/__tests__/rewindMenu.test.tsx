// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEntry, AgentTask } from "@/bindings";
import { SessionEditor } from "../SessionEditor";
import { useAgents } from "../store";

const retractFrom = vi.hoisted(() => vi.fn(async () => undefined));
const askRewind = vi.hoisted(() => vi.fn(async (): Promise<{ files: string[] | null } | null> => ({ files: null })));
const notify = vi.hoisted(() => vi.fn());
vi.mock("../store", async (importOriginal) => ({ ...(await importOriginal<typeof import("../store")>()), retractFrom }));
vi.mock("../rewindDialog", () => ({ askRewind }));
vi.mock("@/workbench/contributions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/workbench/contributions")>()),
  notifications: () => ({ notify }),
}));
vi.mock("@/platform/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/ipc")>();
  return {
    ...actual,
    isTauri: () => false,
    call: async (result: unknown) => result,
    commands: { ...actual.commands, agentGlobalMcp: vi.fn(async () => []), agentLiveMcp: vi.fn(async () => null) },
  };
});

const input = { kind: "agent", key: "task-a", data: { task: "task-a" } };
const task = {
  id: "task-a", title: "Review", provider: "claude", status: "ready", cwd: "/repo",
  isolation: "worktree", branch: "topic", config: [], commands: [], queue: [],
  capabilities: { rollback: true },
} as unknown as AgentTask;
const image = { mimeType: "image/png", data: "AAAA" };
const user = (text: string, extra: object = {}) =>
  ({ type: "user", text, attachments: [], images: [], ...extra }) as unknown as AgentEntry;
const reply = { type: "agent", text: "Done." } as unknown as AgentEntry;
const conversation = [
  user("first request"),
  reply,
  user("second request\n\n  with more lines", { images: [image], attachments: ["shot.png"] }),
  reply,
  user("steered aside", { steered: true }),
  user("third request"),
  reply,
];

function setTask(overrides: Partial<AgentTask> = {}, entries: AgentEntry[] = conversation) {
  act(() =>
    useAgents.setState({
      tasks: new Map([[task.id, { ...task, ...overrides }]]),
      entries: new Map([[task.id, entries]]),
      loaded: false,
    }),
  );
}

const rewindButton = () => screen.queryByRole("button", { name: "Rewind" });
const open = () => fireEvent.click(rewindButton()!);
const items = () => within(screen.getByRole("listbox", { name: "Rewind" })).getAllByRole("option");
const search = () => screen.getByRole("combobox", { name: "Search messages" });
/** A row's message, without its time and line counts. */
const texts = () => items().map((item) => item.querySelector("[data-message-text]")!.textContent);
const pick = async (name: string) => {
  open();
  await act(async () => {
    fireEvent.click(screen.getByRole("option", { name }));
  });
};

const initialAgents = useAgents.getState();
beforeEach(() => {
  vi.clearAllMocks();
  askRewind.mockImplementation(async () => ({ files: null }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  useAgents.setState(initialAgents, true);
  localStorage.removeItem("omniterm.agents.changesOpen.v1");
  vi.unstubAllGlobals();
});

it("lists the user's turn messages newest first, beside New Session", () => {
  setTask();
  render(<SessionEditor input={input} />);
  const header = screen.getByRole("group", { name: "Session controls" });
  const newSession = within(header).getByRole("button", { name: "New Session" });
  expect(newSession.nextElementSibling).toBe(rewindButton());
  expect(screen.queryByRole("listbox")).toBeNull();
  open();
  expect(texts()).toEqual([
    "third request",
    "second request with more lines",
    "first request",
  ]);
});

it("names a message without text by its attachments", () => {
  setTask({}, [user("", { images: [image], attachments: ["shot.png"] })]);
  render(<SessionEditor input={input} />);
  open();
  expect(texts()).toEqual(["shot.png"]);
});

it("shortens the preview of a long message", () => {
  setTask({}, [user("x".repeat(500))]);
  render(<SessionEditor input={input} />);
  open();
  expect(texts()).toEqual([`${"x".repeat(200)}…`]);
});

it("confirms, then retracts from the picked message's turn with its text and images", async () => {
  setTask();
  render(<SessionEditor input={input} />);
  await pick("second request with more lines");
  expect(askRewind).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: task.id }), 1);
  expect(retractFrom).toHaveBeenCalledExactlyOnceWith(task.id, 1, "second request\n\n  with more lines", [image], null);
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("passes on the files chosen in the dialog", async () => {
  askRewind.mockImplementation(async () => ({ files: ["src/a.ts"] }));
  setTask();
  render(<SessionEditor input={input} />);
  await pick("first request");
  expect(retractFrom).toHaveBeenCalledExactlyOnceWith(task.id, 0, "first request", [], ["src/a.ts"]);
});

it("does nothing when the confirmation is cancelled", async () => {
  askRewind.mockImplementation(async () => null);
  setTask();
  render(<SessionEditor input={input} />);
  await pick("third request");
  expect(askRewind).toHaveBeenCalledOnce();
  expect(retractFrom).not.toHaveBeenCalled();
});

it("is hidden without rollback support and on an archived task", () => {
  setTask({ capabilities: { rollback: false } as AgentTask["capabilities"] });
  render(<SessionEditor input={input} />);
  expect(rewindButton()).toBeNull();
  setTask({ capabilities: undefined });
  expect(rewindButton()).toBeNull();
  setTask({ status: "archived" });
  expect(rewindButton()).toBeNull();
});

it("is disabled while paused or without messages, not while the agent works", () => {
  setTask({ paused: true });
  render(<SessionEditor input={input} />);
  expect(rewindButton()).toBeDisabled();
  setTask({}, []);
  expect(rewindButton()).toBeDisabled();
  setTask({ status: "running" });
  expect(rewindButton()).toBeEnabled();
});

it("closes the list when the task is paused, and keeps it closed afterwards", () => {
  setTask();
  render(<SessionEditor input={input} />);
  open();
  setTask({ paused: true });
  expect(screen.queryByRole("listbox")).toBeNull();
  setTask();
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("does not retract when the task is paused while the confirmation is open", async () => {
  askRewind.mockImplementation(async () => {
    setTask({ paused: true });
    return { files: null };
  });
  setTask();
  render(<SessionEditor input={input} />);
  await pick("third request");
  expect(retractFrom).not.toHaveBeenCalled();
});

it("works from the keyboard and gives focus back on Escape", async () => {
  setTask();
  render(<SessionEditor input={input} />);
  const button = rewindButton()!;
  expect(button).toHaveAttribute("aria-haspopup", "dialog");
  expect(button).toHaveAttribute("aria-expanded", "false");
  button.focus();
  open();
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(search()).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(button).toHaveFocus();
  open();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(items()[1]).toHaveAttribute("aria-selected", "true");
  await act(async () => {
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
  });
  expect(retractFrom).toHaveBeenCalledExactlyOnceWith(task.id, 1, "second request\n\n  with more lines", [image], null);
});

it("reports a rewind the agent refused", async () => {
  retractFrom.mockRejectedValueOnce(new Error("this agent can't undo turns"));
  setTask();
  render(<SessionEditor input={input} />);
  await pick("third request");
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ level: "error", title: "Couldn't rewind the conversation" }),
    ),
  );
});
