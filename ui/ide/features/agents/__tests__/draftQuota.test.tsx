// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AgentLimit, AgentTask } from "@/bindings";
import { useProject } from "@/platform/project";
import { DraftQuota } from "../DraftQuota";
import { useAgents } from "../store";

const initialProject = useProject.getState();
const initialAgents = useAgents.getState();
afterEach(() => {
  cleanup();
  useAgents.setState(initialAgents, true);
  useProject.setState(initialProject, true);
  vi.useRealTimers();
});

function reading(id: string, provider: string, profileId: string | null | undefined, values: AgentLimit[], profileBindingKey: string | null | undefined = profileId === null ? null : undefined) {
  const task = { id, provider, ...(profileId === undefined ? {} : { profileId }), ...(profileBindingKey === undefined ? {} : { profileBindingKey }) } as AgentTask;
  act(() => useAgents.setState((state) => ({
    tasks: new Map(state.tasks).set(id, task),
    limits: new Map(state.limits).set(id, values),
    limitReported: new Map(state.limitReported).set(id, Date.now()),
  })));
}

const five = (usedPercent: number) => ({ window: "five_hour", usedPercent, resetsMs: null });
const week = (usedPercent: number) => ({ window: "seven_day", usedPercent, resetsMs: null });
const donut = () => screen.getByRole("button", { name: /usage limits/i });
const noDonut = () => expect(screen.queryByRole("button", { name: /usage limits/i })).toBeNull();

it("shows the latest exact profile only; a missing ID is not a default login", () => {
  reading("work", "claude", "claude-work", [five(24), week(93)], "binding-1");
  reading("legacy", "claude", undefined, [five(73)]);
  reading("codex", "codex", null, [five(88)]);
  const { rerender } = render(<DraftQuota provider="claude" />);
  expect(donut()).toHaveTextContent("—/—");
  reading("default", "claude", null, [five(0)]);
  expect(donut()).toHaveTextContent("0%/—");
  rerender(<DraftQuota provider="claude" profileId="claude-work" profileBindingKey="binding-1" />);
  expect(donut()).toHaveTextContent("24%/93%");
  expect(donut()).toHaveAttribute("data-tooltip", expect.stringMatching(/5-hour limit: 24% used.*Weekly limit: 93% used/));
  reading("new-work", "claude", "claude-work", [week(94)], "binding-1");
  expect(donut()).toHaveTextContent("—/94%");
  reading("alias-only", "claude", "claude-work", [week(99)]);
  reading("same-alias-other-agent", "codex", "claude-work", [five(96)], "binding-1");
  expect(donut()).toHaveTextContent("—/94%");
  rerender(<DraftQuota provider="claude" profileId="claude-work" profileBindingKey="binding-2" />);
  expect(donut()).toHaveTextContent("—/—");
  reading("rebound", "claude", "claude-work", [five(43)], "binding-2");
  expect(donut()).toHaveTextContent("43%/—");
  rerender(<DraftQuota provider="codex" profileId={null} />);
  expect(donut()).toHaveTextContent("88%/—");
  rerender(<DraftQuota provider="agy" />);
  noDonut();
});

it("honors usage settings, hides expired values, and never renames custom periods", () => {
  vi.useFakeTimers();
  reading("a", "claude", null, [{ ...five(82), resetsMs: Date.now() + 3_000 }, week(Number.NaN)]);
  render(<DraftQuota provider="claude" />);
  expect(donut()).toHaveTextContent("82%/—");
  expect(donut()).toHaveAttribute("data-tooltip", expect.stringContaining("resets in"));
  act(() => vi.advanceTimersByTime(3_001));
  expect(donut()).toHaveTextContent("—/—");
  reading("b", "claude", null, [{ ...five(5), window: "custom" }]);
  expect(donut()).toHaveTextContent("custom 5%");
  reading("c", "claude", null, [five(12)]);
  expect(donut()).toHaveTextContent("12%/—");
  act(() => useProject.setState({ settings: { agents: { showUsageLimits: false } } as typeof initialProject.settings }));
  noDonut();
});

it("shows the credits its account last reported, and none for another account", () => {
  reading("default", "codex", null, [five(1)]);
  act(() => useAgents.setState({
    credits: new Map([["default", { hasCredits: true, unlimited: false, balance: "9" }]]),
    resetCredits: new Map([["default", 4]]),
  }));
  const { rerender } = render(<DraftQuota provider="codex" />);
  fireEvent.click(donut());
  expect(screen.getByRole("dialog")).toHaveTextContent(/Credits left.*9.*Usage resets left.*4/);
  rerender(<DraftQuota provider="codex" allowDefault={false} />);
  expect(screen.getByRole("dialog")).not.toHaveTextContent(/credit|resets left/i);
});

it("expires unreadable default-route quota and leaves an honest state before a new report", () => {
  vi.useFakeTimers();
  reading("default", "claude", null, [five(31), week(40)]);
  const { rerender } = render(<DraftQuota provider="claude" />);
  expect(donut()).toHaveTextContent("31%/40%");
  rerender(<DraftQuota provider="claude" allowDefault={false} />);
  expect(donut()).toHaveTextContent("—/—");
  rerender(<DraftQuota provider="claude" profileId="work" profileBindingKey="binding" />);
  expect(donut()).toHaveTextContent("—/—");
  rerender(<DraftQuota provider="claude" />);
  act(() => vi.advanceTimersByTime(10 * 60_000));
  expect(donut()).toHaveTextContent("—/—");
  reading("new", "claude", null, [five(22)]);
  expect(donut()).toHaveTextContent("22%/—");
});
