// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEntry, AgentTask } from "@/bindings";
import { appendEntry, replyTimes, replyTurns } from "../model";
import { SessionEditor } from "../SessionEditor";
import { useAgents } from "../store";

/** The text of every message that rendered: each agent reply asks for its revealed text then. */
const rendered = vi.hoisted(() => [] as string[]);

vi.mock("../reveal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../reveal")>();
  return {
    ...actual,
    useRevealedText: (text: string, live: boolean) => {
      rendered.push(text);
      return actual.useRevealedText(text, live);
    },
  };
});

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
  id: "task-a", title: "Review", provider: "claude", status: "running", cwd: "/repo",
  isolation: "worktree", branch: "topic", config: [], commands: [], queue: [], capabilities: {},
} as unknown as AgentTask;
const input = { kind: "agent", key: "task-a", data: { task: "task-a" } };
const user = (text: string, extra: object = {}) =>
  ({ type: "user", text, attachments: [], images: [], sentMs: 1000, ...extra }) as unknown as AgentEntry;
const agent = (text: string) => ({ type: "agent", text }) as unknown as AgentEntry;
const conversation = () => [
  user("first", { doneMs: 2000 }),
  agent("first reply"),
  user("second", { doneMs: 3000 }),
  agent("second reply"),
  user("third"),
  agent("streaming"),
];
const streamed = (entries: AgentEntry[], text: string) => {
  const index = entries.length - 1;
  const last = entries[index] as Extract<AgentEntry, { type: "agent" }>;
  return appendEntry(entries, index, last.text.length, text)!;
};

const initialAgents = useAgents.getState();
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  useAgents.setState(initialAgents, true);
  vi.unstubAllGlobals();
});

it("renders only the streaming reply again when a chunk arrives", async () => {
  const entries = conversation();
  useAgents.setState({ tasks: new Map([[task.id, task]]), entries: new Map([[task.id, entries]]), loaded: false, scrollPositions: new Map() });
  render(<SessionEditor input={input} />);
  await screen.findByText("first reply");
  rendered.length = 0;

  act(() => useAgents.setState({ entries: new Map([[task.id, streamed(entries, " on")]]) }));

  expect(rendered).toContain("streaming on");
  expect(rendered.filter((text) => !text.startsWith("streaming"))).toEqual([]);
});

it("keeps the times and actions of earlier replies the same objects across a chunk", () => {
  const before = conversation();
  const after = streamed(before, " on");
  for (const index of [1, 3, 5]) {
    expect(replyTimes(after).get(index)).toBe(replyTimes(before).get(index));
    expect(replyTurns(after).get(index)).toBe(replyTurns(before).get(index));
  }
});

it("gives a turn that finished its new time, and leaves the others alone", () => {
  const before = conversation();
  const times = replyTimes(before);
  const turns = replyTurns(before);
  const after = before.map((entry, i) => (i === 4 ? { ...entry, doneMs: 9000 } : entry));

  expect(replyTimes(after).get(5)).toEqual({ sentMs: 1000, doneMs: 9000 });
  expect(replyTurns(after).get(5)).not.toBe(turns.get(5));
  expect(replyTurns(after).get(5)?.prompt).toBe(after[4]);
  expect(replyTimes(after).get(3)).toBe(times.get(3));
  expect(replyTurns(after).get(3)).toBe(turns.get(3));
});

it("marks a turn a message was steered into, and leaves the others alone", () => {
  const before = conversation();
  const turns = replyTurns(before);
  const after = [...before, user("also this", { steered: true }), agent("noted")];

  expect(replyTurns(after).get(7)).toMatchObject({ turn: 2, steered: true });
  expect(replyTurns(after).get(7)).not.toBe(turns.get(5));
  expect(replyTurns(after).get(3)).toBe(turns.get(3));
  // The same conversation again without it, as after the steered message is dropped.
  expect(replyTurns(before).get(5)).toMatchObject({ steered: false });
});
