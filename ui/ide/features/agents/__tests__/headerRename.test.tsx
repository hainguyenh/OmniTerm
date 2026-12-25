// @vitest-environment jsdom
/** The chat header: the Claude profile, a dot instead of status words, and renaming. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentTask } from "@/bindings";
import { SessionEditor } from "../SessionEditor";
import { useAgents } from "../store";

const { rename, promptInput } = vi.hoisted(() => ({ rename: vi.fn(async () => null), promptInput: vi.fn() }));
vi.mock("@/workbench/inputDialogs", async (original) => ({
  ...(await original<typeof import("@/workbench/inputDialogs")>()),
  promptInput,
}));
vi.mock("@/platform/ipc", async (original) => {
  const actual = await original<typeof import("@/platform/ipc")>();
  return { ...actual, isTauri: () => false, call: async (result: unknown) => result, commands: { ...actual.commands, agentRename: rename } };
});

const input = { kind: "agent", key: "task-a", data: { task: "task-a" } };
const task = {
  id: "task-a", title: "Fix the lexer", provider: "claude", status: "ready", cwd: "/repo",
  isolation: "worktree", branch: "topic", config: [], commands: [], queue: [],
} as unknown as AgentTask;

const setTask = (patch: Partial<AgentTask> = {}) =>
  act(() => useAgents.setState({
    tasks: new Map([[task.id, { ...task, ...patch }]]),
    entries: new Map([[task.id, []]]),
    providers: [{ id: "claude", name: "Claude Code" }, { id: "codex", name: "Codex" }] as never,
    loaded: false,
  }));
const header = () => screen.getByRole("group", { name: "Session controls" });
const show = (patch: Partial<AgentTask> = {}) => {
  setTask(patch);
  return render(<SessionEditor input={input} />);
};

const initial = useAgents.getState();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  useAgents.setState(initial, true);
  vi.unstubAllGlobals();
});

describe("the Claude profile", () => {
  it("is named when it isn't the default one; the logo alone names the agent", () => {
    show({ profileId: "claude-work", profileBindingKey: "k" });
    expect(header()).toHaveTextContent("claude-work · ");
    expect(header()).not.toHaveTextContent("Claude Code");
    expect(within(header()).getByRole("img", { name: "Claude Code" }).parentElement).toHaveAttribute("data-tooltip", "Claude Code");
  });

  it.each([
    ["the default profile", { profileId: null }],
    ["an unknown profile", {}],
    ["another agent", { provider: "codex", profileId: "work" }],
  ])("is not named for %s", (_, patch) => {
    show(patch);
    expect(header().textContent).not.toMatch(/work|null|undefined/);
  });
});

describe("where the chat works", () => {
  it.each([
    ["a local checkout", { isolation: "local", branch: null }, "Local checkout"],
    ["a worktree", {}, "Worktree"],
  ])("is an icon right after the name for %s, not words", (_, patch, label) => {
    show({ title: "Lexer work", originalTitle: "Fix the lexer", ...patch } as Partial<AgentTask>);
    const mark = within(header()).getByRole("img", { name: label }).parentElement!;
    expect(mark).toHaveAttribute("data-tooltip", label);
    expect(mark.previousElementSibling).toHaveTextContent(/^Lexer work$/);
    expect(header()).not.toHaveTextContent(label);
  });
});

describe("the activity dot", () => {
  it.each([
    ["running", {}, "Running"],
    ["ready", { working: true }, "Running"],
    ["starting", {}, "Starting"],
    ["ready", {}, "Ready"],
    ["needsInput", {}, "Needs input"],
  ] as const)("says %s (%o) alone, with a name and a tooltip", (status, patch, label) => {
    show({ status, ...patch });
    const dot = within(header()).getByRole("img", { name: label });
    expect(dot).toHaveAttribute("data-tooltip", label);
    expect(dot).toHaveAttribute("tabindex", "0");
    expect(header().textContent).not.toMatch(/Running|Ready|Starting|Needs input/);
  });

  it.each([
    [{ paused: true }, "Suspended"],
    [{ paused: true, pauseReason: "resumeNeeded" }, "Resume needed"],
    [{ status: "failed" }, "Failed"],
    [{ status: "archived" }, "Archived"],
  ] as const)("keeps the words that say more than the dot (%o)", (patch, words) => {
    show(patch as Partial<AgentTask>);
    expect(header()).toHaveTextContent(words);
    expect(within(header()).getByRole("img", { name: words })).toBeInTheDocument();
  });

  it("keeps a usage limit with its reset time", () => {
    show({ status: "limited", resetsMs: Date.now() + 60_000 });
    expect(header()).toHaveTextContent(/Usage limit · resets /);
  });
});

describe("renaming", () => {
  const button = () => within(header()).getByRole("button", { name: "Rename" });
  const press = async () => {
    await act(async () => {
      fireEvent.click(button());
    });
  };

  it("is offered right after Suspend, without hover, and as a keyboard stop", () => {
    show();
    expect(within(header()).getByRole("button", { name: "Suspend" }).nextElementSibling).toBe(button());
    expect(button().tagName).toBe("BUTTON");
    expect(button().tabIndex).toBe(0);
    expect(button().querySelector("svg")).not.toBeNull();
  });

  it("stays on an archived chat", () => {
    show({ status: "archived" });
    expect(button()).toBeEnabled();
  });

  it("asks for a name and saves it, also while the chat runs", async () => {
    promptInput.mockResolvedValue("Lexer work");
    show({ status: "running" });
    await press();
    expect(promptInput).toHaveBeenCalledWith(expect.objectContaining({ initial: "Fix the lexer" }));
    await waitFor(() => expect(rename).toHaveBeenCalledWith(task.id, "Lexer work"));
  });

  it("sends an empty name, which restores the original", async () => {
    promptInput.mockResolvedValue("");
    show({ originalTitle: "Fix the lexer", title: "Mine" });
    await press();
    expect(promptInput.mock.calls[0]![0].validate("")).toBeNull();
    await waitFor(() => expect(rename).toHaveBeenCalledWith(task.id, ""));
  });

  it.each([null, "Fix the lexer"])("changes nothing when the answer is %o", async (answer) => {
    promptInput.mockResolvedValue(answer);
    show();
    await press();
    expect(rename).not.toHaveBeenCalled();
  });

  it("shows the user's name in the header as soon as the task reports it", () => {
    show();
    expect(header()).not.toHaveTextContent("Fix the lexer");
    setTask({ title: "Lexer work", originalTitle: "Fix the lexer" });
    expect(header()).toHaveTextContent("Lexer work");
    setTask();
    expect(header()).not.toHaveTextContent("Lexer work");
  });
});
