// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { AgentCredits, AgentLimit } from "@/bindings";
import { QuotaMeter } from "../QuotaMeter";

afterEach(cleanup);

const now = Date.now();
const window = (name: string, usedPercent: number | null, resetsMs: number | null = null): AgentLimit =>
  ({ window: name, usedPercent, resetsMs });
const meter = () => screen.getByRole("button", { name: /usage limits/i });
const arc = (name: string) => meter().querySelector(`path[data-window="${name}"]`);

it("draws one donut with the 5-hour arc above the 7-day arc, then both percentages", () => {
  render(<QuotaMeter limits={[window("five_hour", 85), window("seven_day", 96)]} now={now} />);
  expect(meter()).toHaveTextContent("85%/96%");
  expect(meter().querySelectorAll("svg")).toHaveLength(1);
  expect(arc("five_hour")).toHaveAttribute("stroke-dasharray", "85 100");
  expect(arc("five_hour")).toHaveAttribute("data-tone", "orange");
  expect(arc("seven_day")).toHaveAttribute("stroke-dasharray", "96 100");
  expect(arc("seven_day")).toHaveAttribute("data-tone", "red");
  // The upper half bulges up (clockwise from the left), the lower one down.
  expect(arc("five_hour")?.getAttribute("d")).toMatch(/ 0 0 1 /);
  expect(arc("seven_day")?.getAttribute("d")).toMatch(/ 0 0 0 /);
});

it("says a missing reading is unavailable, never 0", () => {
  render(<QuotaMeter limits={[window("five_hour", null), window("seven_day", 0)]} now={now} />);
  expect(meter()).toHaveTextContent("—/0%");
  expect(arc("five_hour")).toBeNull();
  expect(meter()).toHaveAccessibleName(/5-hour limit: unavailable.*Weekly limit: 0% used/);
  expect(meter()).not.toHaveAttribute("data-unread");
  cleanup();
  render(<QuotaMeter limits={[window("five_hour", null), window("seven_day", null)]} now={now} />);
  expect(meter()).toHaveAttribute("data-unread");
});

it("opens every reported window with its use and reset time, by click from either part", () => {
  render(<QuotaMeter now={now} limits={[
    window("five_hour", 12, now + 90 * 60_000),
    window("seven_day", null),
    window("seven_day_opus", 40),
  ]} />);
  expect(meter()).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(meter().querySelector("svg")!);
  const dialog = screen.getByRole("dialog", { name: "Usage limits" });
  expect(meter()).toHaveAttribute("aria-expanded", "true");
  expect(dialog).toHaveTextContent(/5-hour limit.*12% used.*Resets .*in 1h 30m/);
  expect(dialog).toHaveTextContent(/Weekly limit.*Unavailable/);
  expect(dialog).toHaveTextContent(/Weekly Opus limit.*40% used.*Reset time not reported/);
  // No agent reports credits or reset credits here: nothing is made up.
  expect(dialog).not.toHaveTextContent(/credit/i);
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByText("12%/—"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

it.each<[AgentCredits | null, RegExp | null]>([
  [{ hasCredits: true, unlimited: false, balance: "12.50" }, /Credits left.*12\.50/],
  [{ hasCredits: true, unlimited: false, balance: null }, /Credits left.*Unavailable/],
  [{ hasCredits: false, unlimited: true, balance: null }, /Credits left.*Unlimited/],
  [{ hasCredits: false, unlimited: false, balance: "0" }, null],
  [null, null],
])("shows credits only as reported: %o", (credits, shown) => {
  render(<QuotaMeter limits={[window("five_hour", 1)]} credits={credits} now={now} />);
  fireEvent.click(meter());
  const dialog = screen.getByRole("dialog");
  if (shown) expect(dialog).toHaveTextContent(shown);
  else expect(dialog).not.toHaveTextContent(/credit/i);
});

it.each([[2, /Usage resets left.*2/], [0, /Usage resets left.*0/], [null, null]])(
  "shows the reset credits left only when reported: %o", (resets, shown) => {
    render(<QuotaMeter limits={[window("five_hour", 1)]} resets={resets} now={now} />);
    fireEvent.click(meter());
    const dialog = screen.getByRole("dialog");
    if (shown) expect(dialog).toHaveTextContent(shown);
    else expect(dialog).not.toHaveTextContent(/resets left/i);
  });

it("never renames other periods as 5h or 7d, and draws nothing without windows", () => {
  const { container, rerender } = render(<QuotaMeter limits={[window("primary (60 min)", 46)]} now={now} />);
  expect(meter()).toHaveTextContent("primary (60 min) 46%");
  expect(meter()).not.toHaveTextContent("—/—");
  expect(meter().querySelector("path[data-window]")).toBeNull();
  rerender(<QuotaMeter limits={[]} now={now} />);
  expect(container).toBeEmptyDOMElement();
});
