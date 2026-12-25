// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { AgentTask, ExternalSession } from "@/bindings";
import { SessionHistory } from "../SessionHistory";

const { list, importProfile, openTask, executeAction, confirm, deleteSession, deleteTask, state, importTask, renameTask, promptInput } = vi.hoisted(() => ({
  importTask: vi.fn(),
  renameTask: vi.fn(),
  promptInput: vi.fn(),
  executeAction: vi.fn(),
  confirm: vi.fn(),
  deleteSession: vi.fn(),
  deleteTask: vi.fn(),
  list: vi.fn(),
  importProfile: vi.fn(),
  openTask: vi.fn(),
  state: {
    tasks: new Map<string, AgentTask>(),
    lastOpened: new Map<string, number>(),
    providers: [{ id: "claude", name: "Claude Code" }],
    loaded: true,
    error: null as string | null,
    draft: { provider: "claude", profileId: "claude-hai" as string | null },
  },
}));
vi.mock("@/platform/ipc", async (original) => {
  const actual = await original<typeof import("@/platform/ipc")>();
  return { ...actual, call: (result: unknown) => result, commands: { ...actual.commands, agentProfileSessions: list } };
});
vi.mock("@/platform/actions", async (original) => ({
  ...(await original<typeof import("@/platform/actions")>()),
  executeAction,
}));
vi.mock("@/workbench/messages", () => ({ confirm, showError: vi.fn() }));
vi.mock("@/workbench/inputDialogs", () => ({ promptInput }));
vi.mock("../store", () => ({
  deleteProfileSession: deleteSession,
  deleteTask,
  useAgents: (select: (s: typeof state) => unknown) => select(state),
  openTask,
  importProfileSession: importProfile,
  importProfileSessionTask: importTask,
  renameTask,
}));

const ROOT = "D:\\work\\app";
const session = (title: string, cwd: string | null, updatedMs = 1): ExternalSession =>
  ({ provider: "claude", source: "cli", sessionId: `${title}-id`, title, cwd, updatedMs, configDir: null });

beforeEach(() => {
  vi.resetAllMocks();
  state.tasks = new Map();
  state.loaded = true;
  state.draft = { provider: "claude", profileId: "claude-hai" };
});

it("lists the profile's terminal sessions in its folder and opens one as a task of the profile", async () => {
  list.mockResolvedValue([session("Fix login", "d:/work/app/"), session("Elsewhere", "D:\\other"), session("No folder", null)]);
  importProfile.mockResolvedValue(undefined);
  render(<SessionHistory root={ROOT} members={[ROOT]} profileBindingKey="proof" />);
  const row = await screen.findByRole("button", { name: /^Fix login/ });
  expect(list).toHaveBeenCalledWith("claude", "claude-hai", "proof", null);
  expect(row).toHaveTextContent("Terminal");
  // Current folder hides sessions that ran elsewhere; a session that names no folder never shows.
  expect(screen.queryByText("Elsewhere")).toBeNull();
  expect(screen.queryByText("No folder")).toBeNull();
  fireEvent.click(row);
  await waitFor(() => expect(importProfile).toHaveBeenCalledWith("claude", "Fix login-id", "claude-hai", "proof"));
  await waitFor(() => expect(screen.queryByText("Fix login")).toBeNull());
});

it("shows a spinner until the profile's sessions arrive, then the empty state", async () => {
  let resolve: (rows: ExternalSession[]) => void = () => {};
  list.mockReturnValue(new Promise((done) => { resolve = done; }));
  render(<SessionHistory root={ROOT} members={[ROOT]} profileBindingKey="proof" />);
  expect(screen.getByText("Loading sessions…")).toBeVisible();
  resolve([]);
  expect(await screen.findByText("No sessions for this profile.")).toBeVisible();
});

it("asks the default configuration for its sessions and passes no binding", async () => {
  state.draft = { provider: "claude", profileId: null };
  list.mockResolvedValue([session("Default chat", ROOT)]);
  importProfile.mockResolvedValue(undefined);
  render(<SessionHistory root={ROOT} members={[ROOT]} profileBindingKey={null} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Default chat/ }));
  expect(list).toHaveBeenCalledWith("claude", null, null, null);
  await waitFor(() => expect(importProfile).toHaveBeenCalledWith("claude", "Default chat-id", null, null));
});

it("keeps the row and reports the error when opening fails", async () => {
  list.mockResolvedValue([session("Fix login", ROOT)]);
  importProfile.mockRejectedValue(new Error("That chat profile is no longer available."));
  render(<SessionHistory root={ROOT} members={[ROOT]} profileBindingKey="proof" />);
  fireEvent.click(await screen.findByRole("button", { name: /^Fix login/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent("no longer available");
  expect(screen.getByRole("button", { name: /^Fix login/ })).toBeEnabled();
});

it("shows terminal sessions from any folder in All and searches older ones on the backend", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    list.mockImplementation((_p: string, _id: string, _key: string, query: string | null) =>
      Promise.resolve(query ? [session("Old video script", "D:\\videos", 1)] : [session("Elsewhere", "D:\\other", 2)]));
    render(<SessionHistory root={ROOT} members={[ROOT]} profileBindingKey="proof" />);
    expect(await screen.findByText("No sessions for this profile.")).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "All" }));
    expect(await screen.findByRole("button", { name: /^Elsewhere/ })).toBeVisible();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "video" } });
    expect(screen.getByText("Searching older sessions…")).toBeVisible();
    await vi.advanceTimersByTimeAsync(300);
    expect(await screen.findByRole("button", { name: /^Old video script/ })).toBeVisible();
    expect(list).toHaveBeenLastCalledWith("claude", "claude-hai", "proof", "video");
  } finally {
    vi.useRealTimers();
  }
});

it("explains why an unverified profile shows no terminal sessions", async () => {
  state.draft = { provider: "claude", profileId: null };
  list.mockRejectedValue(new Error("start OmniTerm without CLAUDE_CONFIG_DIR"));
  render(<SessionHistory root={ROOT} members={[ROOT]} profileBindingKey={null} />);
  expect(await screen.findByText(/without CLAUDE_CONFIG_DIR/)).toBeVisible();
  expect(screen.getByText("No sessions for this profile.")).toBeVisible();
});

it("opens only the first folder group, toggles each one, and opens every group while searching", async () => {
  list.mockResolvedValue([session("Newest", "D:\\videos", 3), session("Older", "D:\\other", 2)]);
  render(<SessionHistory root={ROOT} members={[ROOT]} profileBindingKey="proof" />);
  fireEvent.click(screen.getByRole("tab", { name: "All" }));
  expect(await screen.findByRole("button", { name: /^Newest/ })).toBeVisible();
  const first = screen.getByRole("button", { name: /^videos/ });
  const second = screen.getByRole("button", { name: /^other/ });
  // A Windows path shows its last folder name, with the full path beside it.
  expect(second).toHaveTextContent("D:\\other");
  expect(first).toHaveAttribute("aria-expanded", "true");
  expect(second).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("button", { name: /^Older/ })).toBeNull();
  fireEvent.click(second);
  expect(second).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: /^Older/ })).toBeVisible();
  fireEvent.click(first);
  expect(screen.queryByRole("button", { name: /^Newest/ })).toBeNull();
  fireEvent.click(second);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "o" } });
  // A search opens folders the user left alone, never one the user closed.
  expect(first).toHaveAttribute("aria-expanded", "false");
  expect(second).toHaveAttribute("aria-expanded", "false");
});

const ownTask = (id: string, title: string, cwd = ROOT) =>
  ({ id, title, provider: "claude", cwd, projectRoot: cwd, profileId: "claude-hai",
     profileBindingKey: "proof", updatedMs: 5, createdMs: 1 }) as unknown as AgentTask;

it("deletes one OmniTerm session, or a folder of them, through the task delete dialog", async () => {
  state.tasks = new Map([["a", ownTask("a", "First")], ["b", ownTask("b", "Second")]]);
  list.mockResolvedValue([]);
  render(<SessionHistory root={ROOT} members={[ROOT]} profileBindingKey="proof" />);
  fireEvent.click(await screen.findByRole("button", { name: "Delete “First”…" }));
  expect(executeAction).toHaveBeenLastCalledWith("agents.deleteTasks", ["a"]);
  fireEvent.click(screen.getByRole("button", { name: /^Delete 2 sessions in app/ }));
  expect(executeAction).toHaveBeenLastCalledWith("agents.deleteTasks", ["a", "b"]);
});

it("deletes a terminal session in another folder only after confirming", async () => {
  list.mockResolvedValue([session("Elsewhere", "D:\\other")]);
  confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  deleteSession.mockResolvedValue(null);
  render(<SessionHistory root={ROOT} members={[ROOT]} profileBindingKey="proof" />);
  fireEvent.click(screen.getByRole("tab", { name: "All" }));
  const remove = await screen.findByRole("button", { name: "Delete “Elsewhere”…" });
  fireEvent.click(remove);
  await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(confirm.mock.calls[0]![0].message).toMatch(/can't be resumed/);
  expect(deleteSession).not.toHaveBeenCalled();
  fireEvent.click(remove);
  await waitFor(() => expect(deleteSession).toHaveBeenCalledWith("claude", "Elsewhere-id", "claude-hai", "proof"));
  await waitFor(() => expect(screen.queryByText("Elsewhere")).toBeNull());
});

it("deletes a folder's tasks and terminal transcripts after one confirmation", async () => {
  state.tasks = new Map([["a", ownTask("a", "First")]]);
  list.mockResolvedValue([session("Terminal run", ROOT)]);
  confirm.mockResolvedValue(true);
  deleteSession.mockResolvedValue(null);
  deleteTask.mockResolvedValue(null);
  render(<SessionHistory root={ROOT} members={[ROOT]} profileBindingKey="proof" />);
  expect(await screen.findByRole("button", { name: /^Terminal run/ })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /^Delete 2 sessions in app/ }));
  await waitFor(() => expect(deleteSession).toHaveBeenCalledWith("claude", "Terminal run-id", "claude-hai", "proof"));
  expect(confirm).toHaveBeenCalledOnce();
  expect(deleteTask).toHaveBeenCalledWith("a", false);
  expect(executeAction).not.toHaveBeenCalled();
});

it("renames a previous chat from its row, without opening it", async () => {
  list.mockResolvedValue([]);
  state.tasks = new Map([["t1", {
    id: "t1", title: "Old chat", provider: "claude", cwd: ROOT, projectRoot: ROOT,
    profileId: "claude-hai", profileBindingKey: "proof", updatedMs: 1, createdMs: 1,
  } as unknown as AgentTask]]);
  render(<SessionHistory root={ROOT} members={[ROOT]} profileBindingKey="proof" />);
  fireEvent.click(await screen.findByRole("button", { name: "Rename “Old chat”…" }));
  expect(executeAction).toHaveBeenCalledWith("agents.renameTask", "t1");
  expect(openTask).not.toHaveBeenCalled();
});

it("keeps a terminal session under the name given to it", async () => {
  list.mockResolvedValue([session("Fix login", ROOT)]);
  promptInput.mockResolvedValue("Login work");
  importTask.mockResolvedValue({ id: "t9" });
  renameTask.mockResolvedValue(null);
  render(<SessionHistory root={ROOT} members={[ROOT]} profileBindingKey="proof" />);
  fireEvent.click(await screen.findByRole("button", { name: "Rename “Fix login”…" }));
  await waitFor(() => expect(renameTask).toHaveBeenCalledWith("t9", "Login work"));
  expect(importTask).toHaveBeenCalledWith("claude", "Fix login-id", "claude-hai", "proof");
  expect(importProfile).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByText("Fix login")).toBeNull());
});

it.each([null, "", "Fix login"])("leaves a terminal session alone when the answer is %o", async (answer) => {
  list.mockResolvedValue([session("Fix login", ROOT)]);
  promptInput.mockResolvedValue(answer);
  render(<SessionHistory root={ROOT} members={[ROOT]} profileBindingKey="proof" />);
  const rename = await screen.findByRole("button", { name: "Rename “Fix login”…" });
  await act(async () => {
    fireEvent.click(rename);
  });
  expect(importTask).not.toHaveBeenCalled();
  expect(screen.getByText("Fix login")).toBeInTheDocument();
});
