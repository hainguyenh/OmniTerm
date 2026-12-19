// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SidebarSplit } from "../SidebarSplit";

beforeEach(() => {
  // jsdom has no layout: give the group a height so pixel sizes resolve.
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    { x: 0, y: 0, top: 0, left: 0, width: 280, height: 400, right: 280, bottom: 400, toJSON: () => ({}) },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(280);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const pane = (id: string, label: string) => ({
  id,
  label,
  render: (toggle: React.ReactNode) => <div>{toggle}<strong>{label}</strong></div>,
});

it("collapses each pane to its header, expands it again, and always keeps one pane open", async () => {
  render(<SidebarSplit storageKey="test.sidebarSplit" top={pane("changes", "Changes")} bottom={pane("mcp", "MCP")} />);
  expect(screen.getByRole("separator")).toBeInTheDocument();
  const mcp = screen.getByRole("button", { name: "Collapse MCP" });
  expect(mcp).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(mcp);
  await waitFor(() => expect(screen.getByRole("button", { name: "Expand MCP" })).toHaveAttribute("aria-expanded", "false"));
  // Collapsing the only open pane reopens the other one instead of leaving no pane open.
  fireEvent.click(screen.getByRole("button", { name: "Collapse Changes" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Expand Changes" })).toBeInTheDocument());
  expect(screen.getByRole("button", { name: "Collapse MCP" })).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(screen.getByRole("button", { name: "Expand Changes" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Collapse Changes" })).toBeInTheDocument());
});
