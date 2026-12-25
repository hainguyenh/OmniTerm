// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Composer } from "../Composer";
import { updateComposer, useAgents } from "../store";

vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: () => false,
}));

// jsdom has no layout: the box's width, the height of its text and where it is painted
// are all given here.
const layout = { width: 400, stats: rect(300, 10, 90, 20), text: [] as DOMRect[], chips: [] as DOMRect[] };
const observers = new Set<() => void>();

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) };
}
/** The box was resized (a split, a drag, a tab shown again). */
const resize = () => act(() => observers.forEach((notify) => notify()));

const initial = useAgents.getState();
beforeEach(() => {
  layout.width = 400;
  layout.stats = rect(300, 10, 90, 20);
  layout.text = [];
  layout.chips = [];
  vi.stubGlobal("ResizeObserver", class {
    private notify: () => void;
    constructor(callback: () => void) {
      this.notify = callback;
    }
    observe() {
      observers.add(this.notify);
    }
    unobserve() {}
    disconnect() {
      observers.delete(this.notify);
    }
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => layout.width);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => layout.width);
  // Narrow, the placeholder wraps into many lines.
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(() => (layout.width < 100 ? 600 : 44));
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.hasAttribute("data-stats")) return this.childNodes.length ? layout.stats : rect(0, 0, 0, 0);
    if (this.hasAttribute("data-chip")) return layout.chips[0] ?? rect(0, 0, 0, 0);
    return rect(0, 0, layout.width, 80);
  });
  Range.prototype.getClientRects = () => layout.text as unknown as DOMRectList;
});
afterEach(() => {
  cleanup();
  observers.clear();
  useAgents.setState(initial, true);
  delete (Range.prototype as Partial<Range>).getClientRects;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function composer(stats: string | null = "$1.58 2m 14s") {
  return (
    <Composer id="task-a" root="/repo" projectRoot="/repo" placeholder="Queue a message for when the agent is done"
      commands={[]} history={[]} config={[]} onSubmit={() => {}} stats={stats ? <span>{stats}</span> : null} />
  );
}
const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
const underlay = () => box().previousElementSibling as HTMLElement;
const stats = () => document.querySelector<HTMLElement>("[data-stats]")!;
const write = (text: string) => act(() => updateComposer("task-a", { text }));

it("measures the box again when its width changes: a split must not leave it far too tall", async () => {
  layout.width = 40;
  render(composer(null));
  expect(box().style.height).toBe("280px");
  layout.width = 600;
  resize();
  await waitFor(() => expect(box().style.height).toBe("44px"));
});

it("does not take a height from a box that is not laid out, and measures once it is shown", async () => {
  layout.width = 0;
  render(composer(null));
  expect(box().style.height).toBe("");
  layout.width = 600;
  resize();
  await waitFor(() => expect(box().style.height).toBe("44px"));
  // Hidden again while the draft changes: the last good height stays until it is shown.
  layout.width = 0;
  write("queued");
  expect(box().style.height).toBe("44px");
});

it("hides the cost and time while the text reaches them, wrapped or scrolled, and brings them back", () => {
  render(composer());
  write("short");
  layout.text = [rect(12, 12, 60, 16)];
  write("short text");
  expect(stats().style.visibility).toBe("");
  layout.text = [rect(12, 12, 340, 16)];
  write("a line long enough to reach the corner");
  expect(stats().style.visibility).toBe("hidden");
  // Only a later, wrapped line is that wide: it passes under them.
  layout.text = [rect(12, 12, 60, 16), rect(12, 36, 340, 16)];
  write("short\nand a long second line");
  expect(stats().style.visibility).toBe("");
  // Scrolled out of the box above, a long line is not painted at all.
  layout.text = [rect(12, -40, 340, 16)];
  fireEvent.scroll(box());
  expect(stats().style.visibility).toBe("");
  layout.text = [rect(12, 12, 340, 16)];
  fireEvent.scroll(box());
  expect(stats().style.visibility).toBe("hidden");
});

it("looks again after a resize", async () => {
  render(composer());
  layout.text = [rect(12, 12, 200, 16)];
  write("fits when the box is wide");
  expect(stats().style.visibility).toBe("");
  layout.stats = rect(150, 10, 90, 20);
  resize();
  await waitFor(() => expect(stats().style.visibility).toBe("hidden"));
});

it("keeps the placeholder clear of the cost and time, and gives typed text the whole width", () => {
  render(composer());
  expect(box().style.paddingRight).toBe("106px");
  expect(underlay().style.paddingRight).toBe("106px");
  write("typed");
  expect(box().style.paddingRight).toBe("");
  expect(underlay().style.paddingRight).toBe("");
});

it("hides the cost and time instead of squeezing the placeholder in a very narrow box", () => {
  layout.width = 160;
  layout.stats = rect(60, 10, 90, 20);
  render(composer());
  expect(box().style.paddingRight).toBe("");
  expect(stats().style.visibility).toBe("hidden");
});

it("reserves nothing when neither cost nor time is shown", () => {
  render(composer(null));
  expect(box().style.paddingRight).toBe("");
});

it("hides the cost and time under an attached image's chip", () => {
  layout.chips = [rect(320, 8, 44, 44)];
  render(composer());
  act(() => updateComposer("task-a", { images: [{ mimeType: "image/png", data: "AA==", name: "a.png" }] }));
  expect(stats().style.visibility).toBe("hidden");
  act(() => updateComposer("task-a", { images: [] }));
  expect(stats().style.visibility).toBe("");
});
