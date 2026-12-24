/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerEditorKind } from "../../../../../ide/workbench/contributions";
import { useDistractionFree } from "../../../../../ide/workbench/distractionFree";
import { asBrowser } from "../../../../../web/__tests__/asBrowser";
import { createMemoryBackend } from "../../backend";
import { EditorController, useTabs } from "../../controller";
import { initialTabsState, paneIds } from "../../model/tabs";
import { EditorAreaView } from "../EditorArea";

const holder = vi.hoisted(() => ({ controller: null as unknown }));
vi.mock("../../controller", async (original) => ({
  ...(await original<object>()),
  editorController: () => holder.controller,
}));

let controller: EditorController;
let dispose: () => void;
let leave = () => {};
const width = window.innerWidth;

const setWidth = (value: number) => {
  Object.defineProperty(window, "innerWidth", { value, configurable: true });
};

beforeEach(async () => {
  // jsdom has no ResizeObserver; a split layout measures itself with one.
  globalThis.ResizeObserver ??= class {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  };
  controller = new EditorController(createMemoryBackend({}));
  holder.controller = controller;
  controller.start();
  dispose = registerEditorKind({ kind: "test-doc", title: () => "Doc", component: () => <div data-testid="doc" /> });
  await act(() => controller.openInput({ kind: "test-doc", key: "test-doc:1" }));
});

afterEach(() => {
  cleanup();
  leave();
  leave = () => {};
  dispose();
  controller.stop();
  useTabs.setState(initialTabsState(), true);
  useDistractionFree.setState({ active: false });
  setWidth(width);
});

const inBrowser = (value: number) => {
  leave = asBrowser();
  setWidth(value);
  render(<EditorAreaView />);
};

const panes = () => [...document.querySelectorAll<HTMLElement>("[data-pane-id]")];
const stripOf = (pane: HTMLElement) => within(pane).getByRole("tablist").parentElement!;

describe("Split Right in the browser", () => {
  it.each([820, 1440])("ends the tab strip of its pane at %ipx, after Tab Actions", (value) => {
    inBrowser(value);
    const split = screen.getByRole("button", { name: "Split Right" });
    const more = screen.getByRole("button", { name: "Tab Actions" });
    const strip = stripOf(panes()[0]!);
    expect(strip.contains(split)).toBe(true);
    expect(split.closest('[role="tablist"]')).toBeNull();
    expect(split.closest('[role="tabpanel"]')).toBeNull();
    expect(more.compareDocumentPosition(split) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(strip.querySelectorAll("button")[strip.querySelectorAll("button").length - 1]).toBe(split);
  });

  it("splits the pane whose strip holds it", () => {
    inBrowser(1440);
    fireEvent.click(screen.getByRole("button", { name: "Split Right" }));
    const [first, second] = panes();
    expect(panes()).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Split Right" })).toHaveLength(2);
    // The second pane is now the active one; the first pane's button still splits the first.
    const button = within(stripOf(first!)).getByRole("button", { name: "Split Right" });
    fireEvent.pointerDown(button);
    fireEvent.click(button);
    const order = paneIds(useTabs.getState());
    expect(order).toHaveLength(3);
    expect(order[0]).toBe(first!.dataset.paneId);
    expect(order[2]).toBe(second!.dataset.paneId);
  });

  it("is not offered on a phone", () => {
    inBrowser(390);
    expect(screen.queryByRole("button", { name: "Split Right" })).toBeNull();
  });

  it("stays over the editor while the tabs are hidden, so it can still be reached", () => {
    useDistractionFree.setState({ active: true });
    inBrowser(1440);
    const split = screen.getByRole("button", { name: "Split Right" });
    expect(split.closest('[role="tabpanel"]')).not.toBeNull();
  });

  it("stays over the editor in the desktop app", () => {
    setWidth(1440);
    render(<EditorAreaView />);
    const split = screen.getByRole("button", { name: "Split Right" });
    expect(split.closest('[role="tabpanel"]')).not.toBeNull();
  });
});
