// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ExternalSession } from "@/bindings";
import { useProject } from "@/platform/project";
import { groupByFolder } from "../externalGroups";
import { ExternalSessionHistory } from "../ExternalSessionHistory";

const { list, importSession, copyText, folders, settingsSet, pick, importTask, renameTask, promptInput } = vi.hoisted(() => ({
  importTask: vi.fn(),
  renameTask: vi.fn(),
  promptInput: vi.fn(),
  list: vi.fn(),
  importSession: vi.fn(),
  copyText: vi.fn(),
  folders: vi.fn(),
  settingsSet: vi.fn(),
  pick: vi.fn(),
}));
vi.mock("@/platform/ipc", async (original) => {
  const actual = await original<typeof import("@/platform/ipc")>();
  return {
    ...actual,
    call: (result: unknown) => result,
    commands: { ...actual.commands, agentExternalSessions: list, agentSessionFolders: folders, settingsSet },
  };
});
vi.mock("@/platform/dialog", () => ({ open: pick }));
vi.mock("../store", () => ({ importExternalSession: importSession, importSessionTask: importTask, renameTask }));
vi.mock("@/workbench/inputDialogs", () => ({ promptInput }));
vi.mock("@/ui", async (original) => ({
  ...(await original<typeof import("@/ui")>()),
  copyText,
}));

const id = "3c587aa5-f234-4b1e-9d04-3a1f8c2b9e41";
const session = (provider: string, source: ExternalSession["source"], title: string, sessionId = id): ExternalSession =>
  ({ provider, source, title, sessionId, cwd: null, updatedMs: 0, configDir: null });
const inFolder = (cwd: string | null, updatedMs: number, title: string, extra: Partial<ExternalSession> = {}) =>
  ({ ...session("claude", "cli", title, `${title}-id`), cwd, updatedMs, ...extra });

beforeEach(() => {
  vi.resetAllMocks();
  useProject.setState({ project: null });
  folders.mockResolvedValue([]);
});

it("shows both Antigravity stores and uses the provider-supported handoffs", async () => {
  list.mockResolvedValue([session("agy", "desktop", "Desktop example"), session("agy", "cli", "CLI example")]);
  copyText.mockResolvedValue(undefined);
  render(<ExternalSessionHistory />);
  expect(await screen.findByText("Desktop example")).toBeVisible();
  expect(screen.getByText("CLI example")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Copy session ID" }));
  expect(copyText).toHaveBeenCalledWith(id);
  fireEvent.click(screen.getByRole("button", { name: "Copy resume command" }));
  expect(copyText).toHaveBeenCalledWith(`agy --conversation ${id}`);
  expect(await screen.findAllByRole("button", { name: "Copied" })).toHaveLength(1);
  expect(importSession).not.toHaveBeenCalled();
});

it("searches before the server limit and imports a Codex Desktop session", async () => {
  list.mockResolvedValueOnce([]).mockResolvedValueOnce([session("codex", "desktop", "An old session")]);
  importSession.mockResolvedValue(undefined);
  render(<ExternalSessionHistory />);
  expect(await screen.findByText("No sessions found.")).toBeVisible();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search external sessions" }), { target: { value: "old" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  expect(await screen.findByText("An old session")).toBeVisible();
  expect(list).toHaveBeenLastCalledWith("old");
  fireEvent.click(screen.getByRole("button", { name: "Import into OmniTerm" }));
  await waitFor(() => expect(screen.queryByText("An old session")).not.toBeInTheDocument());
  expect(importSession).toHaveBeenCalledWith("codex", id, null);
});

it("groups by folder: the open project first, then the newest, and no folder last", () => {
  const groups = groupByFolder([
    inFolder("/work/old", 10, "a"),
    inFolder(null, 500, "none"),
    inFolder("/work/new", 300, "b"),
    inFolder("/work/app/", 100, "c1"),
    inFolder("/work/app", 150, "c2"),
    inFolder("D:\\Repos\\x", 50, "win"),
  ], "/work/app");
  expect(groups.map((group) => group.path)).toEqual(["/work/app/", "/work/new", "D:\\Repos\\x", "/work/old", null]);
  expect(groups[0]?.sessions.map((row) => row.title)).toEqual(["c2", "c1"]);
  expect(groupByFolder([], null)).toEqual([]);
});

it("shows folder headers with the full path as title, client labels and age", async () => {
  const now = Date.now();
  useProject.setState({ project: { root: "/work/app" } as never });
  list.mockResolvedValue([
    inFolder("/work/other", now - 1000, "Other row", { provider: "codex", source: "desktop" }),
    inFolder("/work/app", now - 3_600_000, "Project row", { configDir: "/home/me/.claude" }),
    inFolder(null, now, "Loose row", { provider: "codex", source: "cli" }),
  ]);
  render(<ExternalSessionHistory />);
  expect(await screen.findByText("Project row")).toBeVisible();
  const headers = screen.getAllByRole("heading", { level: 4 });
  expect(headers.map((header) => header.textContent)).toEqual(["app", "other", "Other"]);
  expect(headers[0]).toHaveAttribute("data-tooltip", "/work/app");
  expect(screen.getByText("Claude Code · CLI · 1h")).toBeVisible();
  expect(screen.getByText("Codex · Desktop · now")).toBeVisible();
  expect(screen.getByText("Codex · CLI · now")).toBeVisible();
});

it("imports a Claude session with the directory that owns it", async () => {
  list.mockResolvedValue([inFolder("/work/app", 1, "Mine", { configDir: "/home/me/.claude" })]);
  importSession.mockResolvedValue(undefined);
  render(<ExternalSessionHistory />);
  fireEvent.click(await screen.findByRole("button", { name: "Import into OmniTerm" }));
  await waitFor(() => expect(importSession).toHaveBeenCalledWith("claude", "Mine-id", "/home/me/.claude"));
});

it("adds a folder as Claude Code or Codex, refreshes the list, and removes it again", async () => {
  list.mockResolvedValue([]);
  pick.mockResolvedValue("/home/me/claude-work");
  settingsSet.mockResolvedValue({ agents: {} });
  folders.mockResolvedValueOnce([]).mockResolvedValue([{ kind: "codex", path: "/home/me/claude-work", error: null }]);
  render(<ExternalSessionHistory />);
  fireEvent.click(await screen.findByRole("button", { name: "Add a Claude Code or Codex profile folder to read sessions from" }));
  fireEvent.click(await screen.findByRole("button", { name: "Add as Codex" }));
  const added = [{ kind: "codex", path: "/home/me/claude-work" }];
  await waitFor(() => expect(settingsSet).toHaveBeenCalledWith("global", "agents.sessionFolders", JSON.stringify(added)));
  // Saving reloads the session list; the saved folder is listed with its kind.
  await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  expect(await screen.findByText("claude-work")).toBeVisible();
  expect(screen.getByText("Codex")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(settingsSet).toHaveBeenLastCalledWith("global", "agents.sessionFolders", "[]"));
});

it("shows the backend's reason inline when the folder is not a valid store", async () => {
  list.mockResolvedValue([]);
  pick.mockResolvedValue("/tmp/not-a-store");
  settingsSet.mockRejectedValue(new Error('This is not a Claude Code folder: it has no "projects" folder.'));
  render(<ExternalSessionHistory />);
  fireEvent.click(await screen.findByRole("button", { name: "Add a Claude Code or Codex profile folder to read sessions from" }));
  fireEvent.click(await screen.findByRole("button", { name: "Add as Claude Code" }));
  expect(await screen.findByRole("alert")).toHaveTextContent('This is not a Claude Code folder: it has no "projects" folder.');
  expect(list).toHaveBeenCalledTimes(1);
  // The choice stays open so the user can pick the other kind or cancel.
  expect(screen.getByRole("button", { name: "Add as Codex" })).toBeVisible();
});

it("flags a saved folder that no longer qualifies", async () => {
  list.mockResolvedValue([]);
  folders.mockResolvedValue([{ kind: "claude", path: "/gone/work", error: "That folder does not exist." }]);
  render(<ExternalSessionHistory />);
  expect(await screen.findByText(/That folder does not exist\./)).toBeVisible();
  expect(screen.getByRole("button", { name: "Remove" })).toBeEnabled();
});

it("renames a session of another app by keeping it in OmniTerm; Antigravity can't be", async () => {
  list.mockResolvedValue([session("codex", "cli", "Parser bug"), session("agy", "cli", "Gravity")]);
  promptInput.mockResolvedValue("Parser work");
  importTask.mockResolvedValue({ id: "t3" });
  renameTask.mockResolvedValue(null);
  render(<ExternalSessionHistory />);
  expect(await screen.findByText("Gravity")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Rename “Gravity”…" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Rename “Parser bug”…" }));
  await waitFor(() => expect(renameTask).toHaveBeenCalledWith("t3", "Parser work"));
  expect(importTask).toHaveBeenCalledWith("codex", id, null);
  expect(importSession).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByText("Parser bug")).toBeNull());
});
