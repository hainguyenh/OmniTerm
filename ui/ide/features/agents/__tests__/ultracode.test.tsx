// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentConfigOption } from "@/bindings";
import { ConfigPickers } from "../ConfigPickers";

function option(id: string, name: string, category: string, values: string[]): AgentConfigOption {
  return {
    id, name, category, current: values[0] ?? null, via: "option", description: null,
    values: values.map((value) => ({ value, name: value, description: null })),
  };
}
const model = option("model", "Model", "model", ["Example"]);
const effort = option("effort", "Effort", "thought_level", ["low", "xhigh"]);
const ultra = option("claude_ultracode", "Ultracode", "claude_ultracode", ["off", "on"]);

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("requests only the independent flag and waits for Claude before reflecting the result", async () => {
  const change = vi.fn();
  const menu = (control: AgentConfigOption) =>
    <ConfigPickers provider="claude" config={[model, effort, control]} onChange={change} />;
  const { rerender } = render(menu(ultra));
  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  const toggle = await screen.findByRole("switch", { name: "Request Ultracode" });
  expect(toggle).toHaveAttribute("aria-checked", "false");
  fireEvent.click(toggle);
  expect(change).toHaveBeenCalledExactlyOnceWith("claude_ultracode", "on");
  expect(toggle).toHaveAttribute("aria-checked", "false");
  rerender(menu({ ...ultra, current: "on", description: "Requested but not applied" }));
  expect(toggle).toHaveAttribute("aria-checked", "true");
  expect(toggle.closest("[data-tooltip]")).toHaveAttribute("data-tooltip", "Requested but not applied");
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "low");
  fireEvent.click(toggle);
  expect(change).toHaveBeenLastCalledWith("claude_ultracode", "off");
});

it("never infers Ultracode from effort or exposes a stale, foreign or incomplete control", async () => {
  const change = vi.fn();
  const menu = (provider: string | undefined, config: AgentConfigOption[]) =>
    <ConfigPickers provider={provider} config={config} onChange={change} />;
  const { rerender } = render(menu("claude", [model, effort]));
  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  await screen.findByRole("slider");
  expect(screen.queryByRole("switch")).toBeNull();
  for (const invalid of [
    menu("codex", [model, effort, ultra]),
    menu(undefined, [model, effort, ultra]),
    menu("claude", [model, effort, { ...ultra, current: null }]),
    menu("claude", [model, effort, { ...ultra, values: ultra.values.slice(0, 1) }]),
    menu("claude", [model, { ...effort, values: effort.values.slice(0, 1) }, ultra]),
  ]) {
    rerender(invalid);
    expect(screen.queryByRole("switch")).toBeNull();
  }
  expect(change).not.toHaveBeenCalled();
});
