// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentQueued, AgentTask } from "@/bindings";
import { ContextMenuHost, hideContextMenu } from "@/ui";
import { QueuedMessages } from "../QueuedMessages";

const { move, merge, sendNow, unqueue } = vi.hoisted(() => ({
  move: vi.fn(), merge: vi.fn(), sendNow: vi.fn(), unqueue: vi.fn(),
}));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: () => false,
  call: async (result: unknown) => result,
  commands: { agentMoveQueued: move, agentMergeQueued: merge, agentSendQueuedNow: sendNow, agentUnqueue: unqueue },
}));

const message = (id: string, extra: Partial<AgentQueued> = {}): AgentQueued => ({
  id, prompt: { text: `message ${id}`, files: [], images: [] }, ...extra,
});
const task = (...queue: AgentQueued[]) =>
  ({ id: "task-a", status: "ready", queue, capabilities: null }) as unknown as AgentTask;
const [a, b, c] = [message("a"), message("b"), message("c")];

/** Rows are 30px high, in the order they are painted. */
const ROW = 30;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const rows = [...document.querySelectorAll("[data-queued]")];
    const top = Math.max(0, rows.indexOf(this)) * ROW;
    return { top, bottom: top + ROW, height: ROW, left: 0, right: 300, width: 300, x: 0, y: top } as DOMRect;
  });
});
afterEach(() => {
  act(() => hideContextMenu());
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const handles = () => screen.queryAllByRole("button", { name: /^Reorder/ });
const merges = () => screen.queryAllByRole("button", { name: "Merge into previous" });
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-queued]")];
const pointer = (el: Element, type: string, clientY: number) =>
  fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientY }));
const settle = () => act(async () => {});

it("offers no reordering or merging for a single message", () => {
  render(<QueuedMessages task={task(a)} />);
  expect(screen.getByText("message a")).toBeTruthy();
  expect(handles()).toHaveLength(0);
  expect(merges()).toHaveLength(0);
});

it("moves a message one place with the arrow keys of its handle", async () => {
  render(<QueuedMessages task={task(a, b, c)} />);
  fireEvent.keyDown(handles()[0]!, { key: "ArrowUp" });
  fireEvent.keyDown(handles()[2]!, { key: "ArrowDown" });
  expect(move).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(handles()[0]!, { key: "ArrowDown" })).toBe(false);
  expect(move).toHaveBeenLastCalledWith("task-a", "a", "c");
  await settle();
  fireEvent.keyDown(handles()[1]!, { key: "ArrowDown" });
  expect(move).toHaveBeenLastCalledWith("task-a", "b", null);
  await settle();
  fireEvent.keyDown(handles()[2]!, { key: "ArrowUp" });
  expect(move).toHaveBeenLastCalledWith("task-a", "c", "b");
});

it("keeps the focus on the handle of the message it moved", async () => {
  const view = render(<QueuedMessages task={task(a, b, c)} />);
  handles()[1]!.focus();
  fireEvent.keyDown(handles()[1]!, { key: "ArrowUp" });
  await settle();
  handles()[1]!.blur();
  view.rerender(<QueuedMessages task={task(b, a, c)} />);
  expect(document.activeElement).toBe(handles()[0]);
});

it("leaves the focus where the user took it meanwhile", async () => {
  const list = (queue: AgentQueued[]) => <><textarea aria-label="Message" /><QueuedMessages task={task(...queue)} /></>;
  const view = render(list([a, b, c]));
  fireEvent.keyDown(handles()[1]!, { key: "ArrowUp" });
  await settle();
  screen.getByRole("textbox").focus();
  view.rerender(list([b, a, c]));
  expect(document.activeElement).toBe(screen.getByRole("textbox"));
});

it("moves a message dragged by its handle, with a pointer or a finger", () => {
  render(<QueuedMessages task={task(a, b, c)} />);
  const handle = handles()[2]!;
  pointer(handle, "pointerdown", 75);
  pointer(handle, "pointermove", 5);
  expect(rows()[0]!.dataset.drop).toBe("before");
  pointer(handle, "pointerup", 5);
  expect(move).toHaveBeenCalledExactlyOnceWith("task-a", "c", "a");
  expect(rows()[0]!.dataset.drop).toBeUndefined();
  // The click that ends a drag opens no menu.
  fireEvent.click(handle, { detail: 1 });
  expect(screen.queryByRole("menu")).toBeNull();
});

it("moves a message dragged by its text or its row", async () => {
  render(<QueuedMessages task={task(a, b, c)} />);
  const text = screen.getByText("message c");
  pointer(text, "pointerdown", 75);
  pointer(text, "pointermove", 5);
  expect(rows()[0]!.dataset.drop).toBe("before");
  pointer(text, "pointerup", 5);
  expect(move).toHaveBeenLastCalledWith("task-a", "c", "a");
  await settle();
  pointer(rows()[0]!, "pointerdown", 15);
  pointer(rows()[0]!, "pointermove", 89);
  pointer(rows()[0]!, "pointerup", 89);
  expect(move).toHaveBeenLastCalledWith("task-a", "a", null);
});

it("does not drag from a row's buttons, nor a single or an unconfirmed message", () => {
  const drag = (el: Element) => {
    pointer(el, "pointerdown", 75);
    pointer(el, "pointermove", 5);
    expect(rows().some((row) => row.dataset.drop)).toBe(false);
    pointer(el, "pointerup", 5);
  };
  const view = render(<QueuedMessages task={task(a, b, c)} />);
  for (const name of ["Send now", "Merge into previous", "Edit", "Remove"]) {
    const button = screen.getAllByRole("button", { name }).at(-1)!;
    drag(button);
    drag(button.firstElementChild!);
  }
  view.rerender(<QueuedMessages task={task(a, b, message("c", { deliveryUncertain: true }))} />);
  drag(screen.getByText("message c"));
  view.rerender(<QueuedMessages task={task(a)} />);
  drag(screen.getByText("message a"));
  expect(move).not.toHaveBeenCalled();
});

it("drags a message to the end", () => {
  render(<QueuedMessages task={task(a, b, c)} />);
  const handle = handles()[0]!;
  pointer(handle, "pointerdown", 15);
  pointer(handle, "pointermove", 89);
  expect(rows()[2]!.dataset.drop).toBe("after");
  pointer(handle, "pointerup", 89);
  expect(move).toHaveBeenCalledExactlyOnceWith("task-a", "a", null);
});

it("changes nothing when a message is dropped where it was, or the drag is called off", () => {
  render(<QueuedMessages task={task(a, b, c)} />);
  const handle = handles()[1]!;
  pointer(handle, "pointerdown", 45);
  pointer(handle, "pointermove", 55);
  pointer(handle, "pointerup", 55);
  pointer(handle, "pointerdown", 45);
  pointer(handle, "pointermove", 5);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(rows()[0]!.dataset.drop).toBeUndefined();
  pointer(handle, "pointerup", 5);
  pointer(handle, "pointerdown", 45);
  pointer(handle, "pointermove", 5);
  pointer(handle, "pointercancel", 5);
  pointer(handle, "pointerup", 5);
  expect(move).not.toHaveBeenCalled();
});

it("moves nothing when the dragged message is sent before it is dropped", () => {
  const view = render(<QueuedMessages task={task(a, b, c)} />);
  const handle = handles()[1]!;
  pointer(handle, "pointerdown", 45);
  pointer(handle, "pointermove", 85);
  view.rerender(<QueuedMessages task={task(a, c)} />);
  pointer(handle, "pointerup", 85);
  expect(move).not.toHaveBeenCalled();
  expect(rows().some((row) => row.dataset.drop)).toBe(false);
});

it("drops among the messages still waiting when the one under the pointer is sent mid-drag", () => {
  const view = render(<QueuedMessages task={task(a, b, c)} />);
  const handle = handles()[2]!;
  pointer(handle, "pointerdown", 75);
  pointer(handle, "pointermove", 5);
  view.rerender(<QueuedMessages task={task(b, c)} />);
  pointer(handle, "pointerup", 5);
  expect(move).toHaveBeenCalledExactlyOnceWith("task-a", "c", "b");
});

it("offers Move up and Move down on a tap of the handle, without dragging", async () => {
  render(<><QueuedMessages task={task(a, b, c)} /><ContextMenuHost /></>);
  fireEvent.click(handles()[0]!);
  expect(screen.getByRole("menuitem", { name: "Move up" })).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(screen.getByRole("menuitem", { name: "Move down" }));
  expect(move).toHaveBeenCalledExactlyOnceWith("task-a", "a", "c");
});

it("merges a message into the one before it, once", async () => {
  merge.mockReturnValue(new Promise(() => {}));
  render(<QueuedMessages task={task(a, b, c)} />);
  expect(merges()).toHaveLength(2);
  fireEvent.click(merges()[0]!);
  fireEvent.click(merges()[0]!);
  fireEvent.click(merges()[1]!);
  expect(merge).toHaveBeenCalledExactlyOnceWith("task-a", "b", "a");
});

it("neither moves nor merges a message whose delivery is unconfirmed", () => {
  render(<QueuedMessages task={task(message("a", { deliveryUncertain: true }), b, c)} />);
  expect(handles()[0]).toBeDisabled();
  expect(handles()[1]).toBeEnabled();
  // Only c can join the one before it: b would join the unconfirmed one.
  expect(merges()).toHaveLength(1);
  fireEvent.click(merges()[0]!);
  expect(merge).toHaveBeenCalledWith("task-a", "c", "b");
});

it("neither moves nor merges while a message is being sent", () => {
  sendNow.mockReturnValue(new Promise(() => {}));
  render(<QueuedMessages task={task(a, b, c)} />);
  fireEvent.click(screen.getAllByRole("button", { name: "Send now" })[0]!);
  fireEvent.keyDown(handles()[1]!, { key: "ArrowUp" });
  const handle = handles()[2]!;
  pointer(handle, "pointerdown", 75);
  pointer(handle, "pointermove", 5);
  pointer(handle, "pointerup", 5);
  expect(move).not.toHaveBeenCalled();
  for (const button of merges()) expect(button).toBeDisabled();
});
