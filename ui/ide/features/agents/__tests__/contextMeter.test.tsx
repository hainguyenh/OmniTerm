// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { ContextMeter } from "../ContextMeter";

vi.mock("@/ui", () => ({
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
