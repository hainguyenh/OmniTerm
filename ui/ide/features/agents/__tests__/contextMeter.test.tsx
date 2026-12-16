// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { ContextMeter } from "../ContextMeter";

vi.mock("@/ui", () => ({
  tooltipAttrs: (text: string) => ({ "data-tooltip": text }),
  T: ({ children }: { children: ReactNode }) => children,
  Popup: ({ open, children }: { open: boolean; children: ReactNode }) => open ? <div role="dialog">{children}</div> : null,
}));

it("opens a context breakdown without inventing categories and colors strictly above 75%", () => {
  const { rerender } = render(<ContextMeter usage={{ used: 75, size: 100 }} />);
  const button = screen.getByRole("button", { name: /context window/i });
  expect(button.querySelector("circle:last-child")).toHaveAttribute("stroke", "currentColor");
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(button);
  expect(screen.getByRole("dialog")).toHaveTextContent("75 / 100 tokens");
  expect(screen.getByRole("dialog")).not.toHaveTextContent("Input:");
  rerender(<ContextMeter usage={{ used: 76, size: 100, breakdown: { Input: 42 } }} />);
  expect(screen.getByRole("dialog")).toHaveTextContent("Input: 42");
  expect(button.querySelector("circle:last-child")).toHaveAttribute("stroke", "#ef8c28");
});

it("uses the configured budget consistently, including an overfull 400K session", () => {
  const { rerender } = render(<ContextMeter usage={{
    used: 405177, size: 1000000,
    context: { model: "claude-opus-5-5", autoCompactWindow: 400000, autoCompactThreshold: 367000 },
    breakdown: { "System prompt": 5000, Messages: 400177 },
  }} />);
  const button = screen.getByRole("button", { name: /100% used.*400k/i });
  expect(button.querySelector("circle:last-child")).toHaveAttribute("stroke-dasharray", "100 100");
  fireEvent.click(button);
  const panel = screen.getByRole("dialog");
  expect(panel).toHaveTextContent("405,177 / 400,000 tokens");
  expect(panel).toHaveTextContent("Model capacity: 1,000,000");
  expect(panel).toHaveTextContent("Auto-compact threshold: 367,000");
  expect(panel).toHaveTextContent("5,177 tokens over");
  expect(panel).toHaveTextContent("Free space: 0");
  expect(panel).toHaveTextContent("System prompt: 5,000");
  expect(panel).toHaveTextContent("Messages: 400,177");
  expect(panel).toHaveTextContent("claude-opus-5-5");
  expect(panel.querySelectorAll("[data-segment]")).toHaveLength(2);
  rerender(<ContextMeter usage={{ used: 1, size: 0 }} />);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("does not sum overlapping categories or manufacture a breakdown without details", () => {
  const { rerender } = render(<ContextMeter usage={{ used: 30, size: 100, breakdown: { A: 30, B: 20 } }} />);
  fireEvent.click(screen.getByRole("button", { name: /context window/i }));
  const panel = screen.getByRole("dialog");
  expect(panel).toHaveTextContent("30 / 100 tokens");
  expect(panel).toHaveTextContent("Free space: 70");
  expect(panel).toHaveTextContent("A: 30");
  expect(panel.querySelectorAll("[data-segment]")).toHaveLength(1);
  rerender(<ContextMeter usage={{ used: 12, size: 100, context: { isAutoCompactEnabled: false } }} />);
  expect(panel).toHaveTextContent("Auto-compact is off");
  expect(panel).toHaveTextContent("No category breakdown");
  expect(panel).not.toHaveTextContent("A: 30");
});

it("keeps deferred schemas out of the bar and subtracts only reported reserves", () => {
  render(<ContextMeter usage={{
    used: 188400, size: 1000000, breakdown: { Messages: 180000, "MCP tools": 8400 },
    context: {
      autoCompactWindow: 400000, buffer: 33000, deferred: { "MCP tools": 223600 },
      details: { "MCP tools": { search: 8400 } },
    },
  }} />);
  fireEvent.click(screen.getByRole("button", { name: /context window/i }));
  const panel = screen.getByRole("dialog");
  expect(panel).toHaveTextContent("Free space: 178,600");
  expect(panel).toHaveTextContent("MCP tools (deferred): 223,600");
  expect(panel.querySelectorAll("[data-segment]")).toHaveLength(3);
  fireEvent.click(screen.getByText("MCP tools (1)"));
  expect(panel.querySelector("details")).toHaveAttribute("open");
  expect(panel).toHaveTextContent("search");
});

it("explains the effective window, reuse, and transcript counts without exposing messages or file names", () => {
  render(<ContextMeter usage={{
    used: 227373, size: 1000000, context: { autoCompactWindow: 400000 },
    breakdown: { "Cache read": 226201, "Cache creation": 696, Output: 474, Input: 2 },
  }} model="Example model" entries={[
    { type: "user", text: "private prompt", attachments: ["private.png"] },
    { type: "agent", text: "private reply" },
  ]} />);
  fireEvent.click(screen.getByRole("button", { name: /context window/i }));
  const panel = screen.getByRole("dialog");
  expect(panel).toHaveTextContent("Example model");
  expect(panel).toHaveTextContent("227,373 / 400,000 tokens");
  expect(panel).toHaveTextContent("40.0% of model capacity");
  expect(panel).toHaveTextContent("Free space: 172,627");
  expect(panel).toHaveTextContent("Total input: 226,899");
  expect(panel).toHaveTextContent("New input: 698");
  expect(panel).toHaveTextContent("Input reused: 99.7%");
  expect(panel).toHaveTextContent("<0.1%");
  expect(panel).not.toHaveTextContent("Until auto-compact");
  expect(panel).toHaveTextContent("User messages: 1");
  expect(panel).toHaveTextContent("Attachments: 1");
  expect(panel).not.toHaveTextContent("private");
});

it("recognizes included counts even when totals are incomplete, and reports real headroom", () => {
  const { rerender } = render(<ContextMeter usage={{
    used: 300, size: 1000, context: { autoCompactWindow: 500, autoCompactThreshold: 430, buffer: 70 },
    breakdown: { Input: 120, "Cached (included in input)": 90, Output: 60, "Reasoning (included in output)": 25 },
  }} />);
  fireEvent.click(screen.getByRole("button", { name: /context window/i }));
  const panel = screen.getByRole("dialog");
  expect(panel).toHaveTextContent("Total input: 120");
  expect(panel).toHaveTextContent("New input: 30");
  expect(panel).toHaveTextContent("Input reused: 75.0%");
  expect(panel).toHaveTextContent("Until auto-compact: 130");
  expect(panel).toHaveTextContent("Free space: 130");
  expect(panel).toHaveTextContent("Uncategorized: 120");
  expect(panel.querySelectorAll("[data-segment]")).toHaveLength(4);
  rerender(<ContextMeter usage={{
    used: 0, size: 100, context: { isAutoCompactEnabled: false, autoCompactThreshold: 75, buffer: 25 },
    breakdown: { Input: 0, Output: 0, "Cache read": 0 },
  }} />);
  expect(panel).toHaveTextContent("Free space: 100");
  expect(panel).not.toHaveTextContent(/Input reused|Until auto-compact|NaN|Infinity/);
});
