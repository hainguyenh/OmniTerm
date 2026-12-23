// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentRewindFiles, AgentTask } from "@/bindings";
import { MessagesHost } from "@/workbench/messages";
import { askRewind, type RewindChoice } from "../rewindDialog";
import { composerDraft, retractFrom, useAgents } from "../store";

const ipc = vi.hoisted(() => ({
  agentRewindFiles: vi.fn(),
  agentRollback: vi.fn(),
  agentChanges: vi.fn(async () => []),
}));
vi.mock("@/platform/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/platform/ipc")>()),
  call: async (result: unknown) => result,
}));
vi.mock("@/bindings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/bindings")>();
  return { ...actual, commands: { ...actual.commands, ...ipc } };
});

const task = { id: "task-a", cwd: "/repo", status: "ready" } as unknown as AgentTask;
const file = (relPath: string, kind: string, committed = false) => ({ path: `/repo/${relPath}`, relPath, kind, committed });
const kept = (files: object[], skipped = 0) => ({ files, skipped }) as unknown as AgentRewindFiles;
const three = kept([file("src/a.ts", "modified"), file("new.ts", "added"), file("pulled.ts", "deleted", true)]);

/** Opens the dialog; `choice()` resolves once a button was used. */
async function open(files: AgentRewindFiles | null | Error, turn = 1, overrides: Partial<AgentTask> = {}) {
  if (files instanceof Error) ipc.agentRewindFiles.mockRejectedValue(files);
  else ipc.agentRewindFiles.mockResolvedValue(files);
  render(<MessagesHost />);
  const choice: Promise<RewindChoice | null> = askRewind({ ...task, ...overrides }, turn);
  const dialog = await screen.findByRole("dialog", { name: "Rewind Conversation" });
  return { choice, dialog };
}
const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => fireEvent.click(button(name));

const initialAgents = useAgents.getState();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  useAgents.setState(initialAgents, true);
  vi.unstubAllGlobals();
});

it("offers Cancel, Conversation & Files and Conversation Only in that order", async () => {
  const { choice, dialog } = await open(three);
  const names = within(dialog).getAllByRole("button").map((b) => b.textContent).filter(Boolean);
  expect(names.slice(-3)).toEqual(["Cancel", "Conversation & Files", "Conversation Only"]);
  await waitFor(() => expect(button("Conversation Only")).toHaveFocus());
  expect(ipc.agentRewindFiles).toHaveBeenCalledExactlyOnceWith("task-a", 1);
  press("Cancel");
  expect(await choice).toBeNull();
});

it("says what happens to each file and leaves committed ones unticked", async () => {
  const { choice } = await open(three);
  expect(screen.getByRole("checkbox", { name: /a\.ts.*Changes will be undone/ })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: /new\.ts.*Will be deleted/ })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: /pulled\.ts.*Will be brought back · committed since/ })).not.toBeChecked();
  press("Conversation & Files");
  expect(await choice).toEqual({ files: ["src/a.ts", "new.ts"] });
});

it("puts back only the files left ticked", async () => {
  const { choice } = await open(three);
  fireEvent.click(screen.getByRole("checkbox", { name: /new\.ts/ }));
  press("Conversation & Files");
  expect(await choice).toEqual({ files: ["src/a.ts"] });
});

it("ticks and clears every file at once", async () => {
  const { choice } = await open(three);
  const all = screen.getByRole("checkbox", { name: "All files" });
  fireEvent.click(all);
  expect(screen.getAllByRole("checkbox").every((c) => (c as HTMLInputElement).checked)).toBe(true);
  fireEvent.click(all);
  press("Conversation & Files");
  expect(await choice).toEqual({ files: null });
});

it("changes no file for the conversation alone", async () => {
  const { choice } = await open(three);
  press("Conversation Only");
  expect(await choice).toEqual({ files: null });
});

it.each([
  [null, /weren't kept when this message was sent/],
  [kept([]), /No files that can be put back changed/],
  [new Error("no such commit"), /can't be put back: .*no such commit/],
] as const)("explains why the files can't go back and still rewinds the conversation (%#)", async (files, reason) => {
  const { choice } = await open(files);
  expect(screen.getByText(reason)).toBeInTheDocument();
  expect(button("Conversation & Files")).toBeDisabled();
  press("Conversation Only");
  expect(await choice).toEqual({ files: null });
});

it("mentions a fresh session, files too large and an agent still working", async () => {
  const { choice } = await open(kept([file("a.ts", "modified")], 2), 0, { status: "running" });
  expect(screen.getByText(/clears the entire conversation/)).toBeInTheDocument();
  expect(screen.getByText("Changed files too large to put back: 2")).toBeInTheDocument();
  expect(screen.getByText(/still working/)).toBeInTheDocument();
  press("Cancel");
  await choice;
});

it("sends the chosen files and puts the message back with its attachments", async () => {
  useAgents.setState({ tasks: new Map([[task.id, task]]) });
  ipc.agentRollback.mockResolvedValue({ text: "see @src/a.ts", files: ["/repo/src/a.ts"], images: [] });
  await retractFrom(task.id, 1, "see @src/a.ts", [], ["src/a.ts"]);
  expect(ipc.agentRollback).toHaveBeenCalledExactlyOnceWith("task-a", 1, ["src/a.ts"]);
  expect(composerDraft(task.id)).toMatchObject({
    text: "see @src/a.ts",
    files: [{ path: "/repo/src/a.ts", rel: "src/a.ts" }],
  });
  expect(ipc.agentChanges).toHaveBeenCalled();
});
