// @vitest-environment jsdom
/** The list of messages to rewind to: search, full wrapped text, send time and line counts. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEntry, AgentTask } from "@/bindings";
import { formatSentAt } from "../conversation";
import { RewindMenu } from "../RewindMenu";
import { rewindPoints } from "../rewindPoints";
import { useAgents } from "../store";

const askRewind = vi.hoisted(() => vi.fn(async () => null));
vi.mock("../rewindDialog", () => ({ askRewind }));

const task = { id: "a", status: "ready", capabilities: { rollback: true } } as unknown as AgentTask;
const user = (text: string, sentMs: number | null = null, extra: object = {}) =>
  ({ type: "user", text, attachments: [], images: [], sentMs, ...extra }) as unknown as AgentEntry;
const edit = (added: number, removed: number, status = "completed") =>
  ({ type: "tool", kind: "edit", status, diffs: [{ path: "/a", added, removed }] }) as unknown as AgentEntry;
const reply = { type: "agent", text: "Done." } as unknown as AgentEntry;

const sent = new Date(2026, 0, 5, 14, 3).getTime();
const conversation = [
  user("add the lexer", sent), edit(10, 2), edit(5, 0), edit(99, 99, "failed"), reply,
  user("explain the parser"), reply,
  user("delegate the review", sent), { type: "subagent", id: "s" } as unknown as AgentEntry, edit(1, 1), reply,
];

const initial = useAgents.getState();
beforeEach(() => {
  vi.clearAllMocks();
  act(() => useAgents.setState({ tasks: new Map([[task.id, task]]), entries: new Map([[task.id, conversation]]) }));
});
afterEach(() => {
  cleanup();
  useAgents.setState(initial, true);
});

const button = () => screen.getByRole("button", { name: "Rewind" });
const open = () => {
  render(<RewindMenu task={task} />);
  button().focus();
  fireEvent.click(button());
};
const search = () => screen.getByRole("combobox", { name: "Search messages" });
const options = () => screen.queryAllByRole("option");
const active = () => options().find((option) => option.getAttribute("aria-selected") === "true");
const key = async (name: string) => {
  await act(async () => {
    fireEvent.keyDown(search(), { key: name });
  });
};

describe("rewindPoints", () => {
  it("counts the lines of each turn's finished edits, newest turn first", () => {
    expect(rewindPoints(conversation).map((p) => [p.turn, p.lines])).toEqual([
      // A sub-agent's edits are in its own conversation: the turn's total is unknown.
      [2, null],
      [1, null],
      [0, { added: 15, removed: 2 }],
    ]);
  });
});

it("is a search box over a list of the messages, newest first", () => {
  open();
  expect(button()).toHaveAttribute("aria-haspopup", "dialog");
  expect(screen.getByRole("dialog", { name: "Rewind" })).toBeInTheDocument();
  expect(search()).toHaveFocus();
  expect(search()).toHaveAttribute("aria-controls", screen.getByRole("listbox").id);
  expect(options()).toHaveLength(3);
  expect(options()[0]).toHaveTextContent("delegate the review");
});

it("shows when each message was sent and the turn's lines, leaving out what it doesn't know", () => {
  open();
  const [delegated, explain, lexer] = options();
  expect(lexer).toHaveTextContent(formatSentAt(sent));
  expect(lexer).toHaveTextContent("+15");
  expect(lexer).toHaveTextContent("−2");
  expect(delegated!.textContent).not.toMatch(/[+−]\d/);
  expect(explain!.textContent).toBe("explain the parser");
});

it("filters by any of the words, however far into the message", async () => {
  act(() => useAgents.setState({ entries: new Map([[task.id, [user(`${"x ".repeat(200)}needle`), user("other")]]]) }));
  open();
  fireEvent.change(search(), { target: { value: "NEEDLE x" } });
  expect(options()).toHaveLength(1);
  expect(options()[0]!.textContent).toContain("x x");
  fireEvent.change(search(), { target: { value: "absent" } });
  expect(options()).toHaveLength(0);
  expect(screen.getByRole("status")).toHaveTextContent("No matching messages");
  await key("Enter");
  expect(askRewind).not.toHaveBeenCalled();
});

it("is driven from the search box with the arrows and Enter", async () => {
  open();
  expect(active()).toBe(options()[0]);
  expect(search()).toHaveAttribute("aria-activedescendant", options()[0]!.id);
  await key("ArrowDown");
  expect(active()).toBe(options()[1]);
  await key("ArrowUp");
  await key("ArrowUp");
  expect(active()).toBe(options()[2]);
  await key("Enter");
  expect(askRewind).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "a" }), 0);
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("picks with a tap or click, and Escape gives focus back to the button", async () => {
  open();
  await act(async () => {
    fireEvent.click(options()[1]!);
  });
  expect(askRewind).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "a" }), 1);
  fireEvent.click(button());
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(button()).toHaveFocus();
  expect(within(document.body).queryByRole("dialog")).toBeNull();
});
