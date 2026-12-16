// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentConfigOption } from "@/bindings";
import { ConfigPickers } from "../ConfigPickers";

const model: AgentConfigOption = {
  id: "provider-model", name: "Model", category: "model", current: "a", via: "model", description: null,
  values: [{ value: "a", name: "Example", description: null }],
};
const effort: AgentConfigOption = {
  id: "thinking", name: "Effort", category: "thought_level", current: "quick", via: "option", description: null,
  values: [
    { value: "auto", name: "Default", description: null },
    { value: "quick", name: "Low", description: null },
    { value: "deep", name: "High", description: null },
    { value: "xhigh", name: "Extra high", description: "Think longer" },
  ],
};

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openPicker(option = effort) {
  const change = vi.fn();
  const { rerender } = render(<ConfigPickers config={[model, option]} onChange={change} />);
  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  const slider = await screen.findByRole<HTMLInputElement>("slider", { name: "Effort" });
  slider.getBoundingClientRect = () => new DOMRect(40, 0, 314, 24);
  slider.setPointerCapture = vi.fn();
  const point = (type: string, clientX: number, pointerId = 1, button = 0) => {
    const event = new MouseEvent(type, { clientX, button, bubbles: true, cancelable: true });
    Object.defineProperties(event, { pointerId: { value: pointerId }, isPrimary: { value: true } });
    fireEvent(slider, event);
  };
  return { change, slider, point, rerender };
}

it("previews dragging, only sending the released provider step once, even outside the track", async () => {
  const { change, slider, point } = await openPicker();
  point("pointerdown", 147);
  expect(slider.setPointerCapture).toHaveBeenCalledWith(1);
  point("pointermove", 251);
  expect(slider.getAttribute("aria-valuetext")).toBe("High");
  point("pointerup", 42, 2);
  expect(change).not.toHaveBeenCalled();
  point("pointerup", 400);
  expect(change.mock.calls).toEqual([["thinking", "xhigh"]]);
});

it("clicks the nearest track stop or a named level, without changing the model", async () => {
  const { change, point } = await openPicker();
  point("pointerdown", 232);
  point("pointerup", 232);
  fireEvent.click(screen.getByRole("button", { name: "Default" }));
  const last = screen.getByRole("button", { name: "Extra high" });
  expect(last.getAttribute("data-tooltip")).toContain("Think longer");
  fireEvent.click(last);
  fireEvent.click(screen.getByRole("button", { name: "Low" }));
  expect(change.mock.calls).toEqual([["thinking", "deep"], ["thinking", "auto"], ["thinking", "xhigh"]]);
});

it("discards cancelled, lost and non-primary-button drags", async () => {
  const { change, slider, point } = await openPicker();
  for (const type of ["pointercancel", "lostpointercapture"]) {
    point("pointerdown", 342);
    expect(slider.value).toBe("3");
    point(type, 342);
    point("pointerup", 342);
    expect(slider.value).toBe("1");
  }
  point("pointerdown", 342, 1, 2);
  point("pointerup", 342, 1, 2);
  expect(change).not.toHaveBeenCalled();
});

it("supports arrows, Home/End, and native changes from assistive technology", async () => {
  const { change, slider } = await openPicker();
  for (const key of ["ArrowRight", "ArrowDown", "Home", "End"]) fireEvent.keyDown(slider, { key });
  fireEvent.change(slider, { target: { value: "2" } });
  expect(change.mock.calls).toEqual(["deep", "auto", "auto", "xhigh", "deep"].map((v) => ["thinking", v]));
});

it("drops stale gestures when the provider changes to a fixed effort", async () => {
  const { change, point, rerender } = await openPicker();
  point("pointerdown", 347);
  const fixed = { ...effort, values: [effort.values[1]!] };
  rerender(<ConfigPickers config={[model, fixed]} onChange={change} />);
  point("pointerup", 347);
  expect(screen.getByRole<HTMLInputElement>("slider").disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Low" }).disabled).toBe(true);
  expect(change).not.toHaveBeenCalled();
});
