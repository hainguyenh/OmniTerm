// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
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

it("shows rings from the latest exact profile only; a missing ID is not a default login", () => {
  reading("work", "claude", "claude-work", [five(24), week(93)], "binding-1");
  reading("legacy", "claude", undefined, [five(73)]);
  reading("codex", "codex", null, [five(88)]);
  const { rerender } = render(<DraftQuota provider="claude" />);
  expect(screen.queryAllByRole("meter")).toHaveLength(0);
  expect(screen.getAllByText("—")).toHaveLength(2);
  expect(screen.getByText("5H")).toBeVisible();
  expect(screen.getByText("7D")).toBeVisible();
  reading("default", "claude", null, [five(0)]);
  expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "0");
  expect(screen.getByText("0%")).toBeVisible();
  rerender(<DraftQuota provider="claude" profileId="claude-work" profileBindingKey="binding-1" />);
  expect(screen.getByRole("meter", { name: /5-hour limit/ })).toHaveAttribute("aria-valuenow", "24");
  const weekly = screen.getByRole("meter", { name: /Weekly limit/ });
  expect(weekly).toHaveAttribute("data-tooltip", expect.stringContaining("93% used"));
  expect(weekly.querySelector("circle[pathLength]")).not.toBeNull();
  reading("new-work", "claude", "claude-work", [week(94)], "binding-1");
  expect(screen.getByText("94%")).toBeVisible();
  expect(screen.queryByText("24%")).toBeNull();
  reading("alias-only", "claude", "claude-work", [week(99)]);
  reading("same-alias-other-agent", "codex", "claude-work", [five(96)], "binding-1");
  expect(screen.getByText("94%")).toBeVisible();
  expect(screen.queryByText("99%")).toBeNull();
  rerender(<DraftQuota provider="claude" profileId="claude-work" profileBindingKey="binding-2" />);
  expect(screen.getAllByText("—")).toHaveLength(2);
  reading("rebound", "claude", "claude-work", [five(43)], "binding-2");
  expect(screen.getByText("43%")).toBeVisible();
  expect(screen.queryByText("94%")).toBeNull();
  rerender(<DraftQuota provider="codex" profileId={null} />);
  expect(screen.getByText("88%")).toBeVisible();
  rerender(<DraftQuota provider="agy" />);
  expect(screen.queryByText("5H")).toBeNull();
});

it("honors usage settings, hides expired values, and never renames custom periods", () => {
  vi.useFakeTimers();
  reading("a", "claude", null, [{ ...five(82), resetsMs: Date.now() + 3_000 }, week(Number.NaN)]);
  render(<DraftQuota provider="claude" />);
  expect(screen.getByRole("meter")).toHaveAttribute("data-tooltip", expect.stringContaining("resets in"));
  act(() => vi.advanceTimersByTime(3_001));
  expect(screen.getAllByText("—")).toHaveLength(2);
  reading("b", "claude", null, [{ ...five(5), window: "custom" }]);
  expect(screen.queryByText("5H")).toBeNull();
  reading("c", "claude", null, [five(12)]);
  expect(screen.getByText("12%")).toBeVisible();
  act(() => useProject.setState({ settings: { agents: { showUsageLimits: false } } as typeof initialProject.settings }));
  expect(screen.queryByText("5H")).toBeNull();
});

it("renders compact, text-free SVG rings with each label beside its reading", () => {
  reading("default", "claude", null, [five(89)]);
  render(<DraftQuota provider="claude" />);
  const known = screen.getByRole("meter", { name: /5-hour limit/ });
  const missing = screen.getByRole("img", { name: /7D limit unavailable/ });
  for (const [reading, period, value] of [[known, "5H", "89%"], [missing, "7D", "—"]] as const) {
    const svg = reading.querySelector("svg");
    expect(svg).toHaveAttribute("width", "16");
    expect(svg).toHaveAttribute("height", "16");
    expect(svg).toHaveTextContent(/^$/);
    expect(reading.querySelector("svg + span")).toHaveTextContent(period);
    expect(reading.querySelector("strong")).toHaveTextContent(value);
  }
  expect(known).toHaveAttribute("data-tone", "orange");
  expect(missing.querySelectorAll("circle")).toHaveLength(1);
});

it("expires unreadable default-route quota and leaves an honest state before a new report", () => {
  vi.useFakeTimers();
  reading("default", "claude", null, [five(31), week(40)]);
  const { rerender } = render(<DraftQuota provider="claude" />);
  expect(screen.getByText("31%")).toBeVisible();
  expect(screen.getByText("40%")).toBeVisible();
  rerender(<DraftQuota provider="claude" allowDefault={false} />);
  expect(screen.queryByRole("meter")).toBeNull();
  rerender(<DraftQuota provider="claude" profileId="work" profileBindingKey="binding" />);
  expect(screen.queryByRole("meter")).toBeNull();
  rerender(<DraftQuota provider="claude" />);
  act(() => vi.advanceTimersByTime(10 * 60_000));
  expect(screen.queryByRole("meter")).toBeNull();
  expect(screen.getAllByText("—")).toHaveLength(2);
  reading("new", "claude", null, [five(22)]);
  expect(screen.getByText("22%")).toBeVisible();
  expect(screen.queryByText("40%")).toBeNull();
});
