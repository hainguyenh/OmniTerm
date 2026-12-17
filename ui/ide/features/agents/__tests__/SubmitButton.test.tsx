// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SubmitButton } from "../SubmitButton";

it("uses the Claude return glyph on both launch and send without changing the action", () => {
  const onClick = vi.fn();
  const { rerender } = render(<SubmitButton label="Start" provider="claude" onClick={onClick} />);
  const start = screen.getByRole("button", { name: "Start" });
  expect(start).toHaveAttribute("data-agent", "claude");
  expect(start).toHaveAttribute("data-tooltip", "Start");
  expect(start.querySelector("path")).toHaveAttribute("stroke", "currentColor");
  fireEvent.click(start);
  expect(onClick).toHaveBeenCalledOnce();
  rerender(<SubmitButton label="Send" provider="claude-acp" disabled onClick={onClick} />);
  const send = screen.getByRole("button", { name: "Send" });
  expect(send).toHaveAttribute("data-agent", "claude");
  expect(send).toBeDisabled();
  fireEvent.click(send);
  expect(onClick).toHaveBeenCalledOnce();
});

it("distinguishes built-ins, preserves pending queue state, and falls back for custom agents", () => {
  const { rerender } = render(<SubmitButton label="Send" provider="codex-acp" />);
  const button = screen.getByRole("button", { name: "Send" });
  expect(button).toHaveAttribute("data-agent", "codex");
  rerender(<SubmitButton label="Queue" provider="agy" pending disabled variant="secondary" />);
  expect(button).toHaveAttribute("data-agent", "agy");
  expect(button).toHaveAttribute("aria-busy", "true");
  expect(button).toHaveAttribute("data-tooltip", "Queue");
  expect(button).toBeDisabled();
  rerender(<SubmitButton label="Send" provider="my-custom-agent" />);
  expect(button).not.toHaveAttribute("aria-busy");
  expect(button).not.toHaveAttribute("data-agent");
  expect(button.querySelector("svg")).toBeInTheDocument();
});
