/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileStatus } from "@/bindings";
import { COMMIT_SPLIT_KEY, CommitToolWindow } from "../CommitView";
import { PROJECTS_SPLIT_KEY } from "../CommitProjectPicker";
import { useCommit } from "../commitStore";
import { useVcs } from "../store";

const file = (path: string): FileStatus =>
  ({ path, relPath: path.split("/").slice(3).join("/"), staged: null, unstaged: "modified", renamedFrom: null }) as FileStatus;

const A = "/ws/app";
const B = "/ws/app-wt";

// jsdom has no layout, and react-resizable-panels measures the DOM. This models the tool window as
// a column of `rootHeight` px: a group fills the root (or the panel it is nested in), a panel takes
// its flex-grow share of its group, a separator is 1px, and siblings stack top to bottom.
let rootHeight = 600;
const ROOT_WIDTH = 400;

const isGroup = (el: Element) => el.hasAttribute("data-group");
const isPanel = (el: Element) => el.hasAttribute("data-panel");
const isSeparator = (el: Element) => el.hasAttribute("data-separator");
const isLayoutElement = (el: Element) => isGroup(el) || isPanel(el) || isSeparator(el);
const panelAround = (group: Element) => group.parentElement?.closest("[data-panel]") ?? null;

function heightOf(el: Element): number {
  if (isSeparator(el)) return 1;
  if (isGroup(el)) {
    const panel = panelAround(el);
    return panel ? heightOf(panel) : rootHeight;
  }
  if (isPanel(el)) {
    const grow = Number.parseFloat((el as HTMLElement).style.flexGrow);
    return Number.isFinite(grow) && el.parentElement ? (grow / 100) * heightOf(el.parentElement) : 0;
  }
  return 0;
}

function topOf(el: Element): number {
  if (isGroup(el)) {
    const panel = panelAround(el);
    return panel ? topOf(panel) : 0;
  }
  let top = el.parentElement ? topOf(el.parentElement) : 0;
  for (let sib = el.previousElementSibling; sib; sib = sib.previousElementSibling) top += heightOf(sib);
  return top;
}

const observers = new Set<FakeResizeObserver>();

class FakeResizeObserver {
  private readonly targets = new Set<Element>();
  constructor(private readonly callback: ResizeObserverCallback) {
    observers.add(this);
  }
  observe(target: Element) {
    this.targets.add(target);
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.targets.clear();
    observers.delete(this);
  }
  fire() {
    const entries = [...this.targets].map((target) => {
      const size = { blockSize: heightOf(target), inlineSize: ROOT_WIDTH };
      return { target, borderBoxSize: [size], contentBoxSize: [size] } as unknown as ResizeObserverEntry;
    });
    this.callback(entries, this as unknown as ResizeObserver);
  }
}

/** Delivers the container sizes the way a browser does after layout. */
function layoutPass() {
  act(() => {
    for (const o of observers) o.fire();
  });
}

function mountWindow() {
  const view = render(<CommitToolWindow />);
  // The first measurement differs from the settled size, as a real window's does.
  rootHeight -= 1;
  layoutPass();
  rootHeight += 1;
  layoutPass();
  return view;
}

const panelHeight = (id: string) => heightOf(document.getElementById(id) as HTMLElement);
const separators = () => screen.getAllByRole("separator");
const projectsSeparator = () => screen.getByRole("separator", { name: "Resize projects list" });
const commitSeparator = () => screen.getByRole("separator", { name: "Resize commit message" });

/** Drags a separator by `dy` px with pointer events, as the mouse does. */
function drag(separator: HTMLElement, dy: number) {
  const y = topOf(separator);
  const pointer = { pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, clientX: 100 };
  act(() => {
    fireEvent.pointerDown(separator, { ...pointer, clientY: y });
  });
  act(() => {
    fireEvent.pointerMove(document, { ...pointer, clientY: y + dy / 2 });
    fireEvent.pointerMove(document, { ...pointer, clientY: y + dy });
  });
  act(() => {
    fireEvent.pointerUp(document, { ...pointer, clientY: y + dy });
  });
  layoutPass();
}

/** Clicks the Projects header after the splitter's own post-drag click guard (a 0ms timer) has lapsed. */
async function toggleProjects() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  act(() => {
    fireEvent.click(screen.getByRole("button", { name: /Projects/ }));
  });
}

beforeEach(() => {
  localStorage.clear();
  rootHeight = 600;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  window.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return isLayoutElement(this) ? heightOf(this) : 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    return isLayoutElement(this) ? ROOT_WIDTH : 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
    return isLayoutElement(this) ? topOf(this) : 0;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (!isLayoutElement(this)) return new DOMRect(0, 0, 0, 0);
    return new DOMRect(0, topOf(this), ROOT_WIDTH, heightOf(this));
  });
  useCommit.setState({ projectsCollapsed: false, commitRepo: null, tab: "changes" });
  useVcs.setState({
    available: true,
    root: "/ws",
    roots: [A, B],
    status: [file(`${A}/a.ts`), file(`${B}/b.ts`)],
    heads: {
      [A]: { head: "main", headCommit: "1" },
      [B]: { head: "feature/x", headCommit: "2", linkedWorktree: true },
    },
  });
});

afterEach(() => {
  cleanup();
  observers.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Commit tool window splitters", () => {
  it("renders one horizontal separator between the projects and the tree, and one above the commit area", () => {
    mountWindow();
    expect(separators()).toHaveLength(2);
    for (const separator of separators()) {
      expect(separator.getAttribute("aria-orientation")).toBe("horizontal");
      expect(separator.getAttribute("tabindex")).toBe("0");
    }
    expect(panelHeight("projects")).toBeGreaterThan(0);
    expect(panelHeight("content")).toBeGreaterThan(0);
    expect(panelHeight("changes")).toBeGreaterThan(0);
    expect(panelHeight("commit")).toBeGreaterThan(0);
  });

  it("has no projects splitter with a single repository", () => {
    useVcs.setState({ roots: [A], status: [file(`${A}/a.ts`)] });
    mountWindow();
    expect(separators()).toHaveLength(1);
    expect(screen.queryByRole("separator", { name: "Resize projects list" })).toBeNull();
    expect(commitSeparator()).toBeTruthy();
  });

  it("dragging the commit splitter resizes the changes and the commit area, clamped to their minimums", () => {
    mountWindow();
    const changes = panelHeight("changes");
    const commit = panelHeight("commit");

    drag(commitSeparator(), -60);
    expect(panelHeight("commit")).toBeCloseTo(commit + 60, 0);
    expect(panelHeight("changes")).toBeCloseTo(changes - 60, 0);

    drag(commitSeparator(), 5000);
    expect(panelHeight("commit")).toBeCloseTo(120, 0);
    expect(panelHeight("changes")).toBeCloseTo(600 - 120, 0);

    drag(commitSeparator(), -5000);
    expect(panelHeight("changes")).toBeCloseTo(140, 0);
    expect(panelHeight("commit")).toBeCloseTo(600 - 140, 0);
  });

  it("dragging the projects splitter resizes the list and the tree, clamped to their minimums", () => {
    mountWindow();
    const projects = panelHeight("projects");
    const content = panelHeight("content");

    drag(projectsSeparator(), 40);
    expect(panelHeight("projects")).toBeCloseTo(projects + 40, 0);
    expect(panelHeight("content")).toBeCloseTo(content - 40, 0);

    drag(projectsSeparator(), -5000);
    expect(panelHeight("projects")).toBeCloseTo(80, 0);

    drag(projectsSeparator(), 5000);
    expect(panelHeight("content")).toBeCloseTo(80, 0);
  });

  it("moves with the keyboard", () => {
    mountWindow();
    const projects = panelHeight("projects");
    act(() => {
      projectsSeparator().focus();
      fireEvent.keyDown(projectsSeparator(), { key: "ArrowDown" });
    });
    expect(panelHeight("projects")).toBeGreaterThan(projects);
    const grown = panelHeight("projects");
    act(() => {
      fireEvent.keyDown(projectsSeparator(), { key: "ArrowUp" });
    });
    expect(panelHeight("projects")).toBeLessThan(grown);
  });

  it("persists the sizes and restores them when the window reopens", () => {
    const first = mountWindow();
    drag(commitSeparator(), -80);
    drag(projectsSeparator(), 30);
    const sizes = ["changes", "commit", "projects", "content"].map(panelHeight);
    expect(JSON.parse(localStorage.getItem(COMMIT_SPLIT_KEY) ?? "null")).toMatchObject({
      changes: expect.any(Number),
      commit: expect.any(Number),
    });
    expect(JSON.parse(localStorage.getItem(PROJECTS_SPLIT_KEY) ?? "null")).toMatchObject({
      projects: expect.any(Number),
      content: expect.any(Number),
    });
    first.unmount();

    mountWindow();
    const restored = ["changes", "commit", "projects", "content"].map(panelHeight);
    restored.forEach((h, i) => expect(h).toBeCloseTo(sizes[i]!, 0));
  });

  it("keeps the sizes per tool window, not per project", () => {
    mountWindow();
    drag(projectsSeparator(), 30);
    const projects = panelHeight("projects");
    act(() => {
      useCommit.setState({ commitRepo: B });
    });
    expect(panelHeight("projects")).toBeCloseTo(projects, 0);
    expect(Object.keys(localStorage).filter((k) => k.includes("projectsSplit"))).toEqual([PROJECTS_SPLIT_KEY]);
  });

  it("resets a splitter to its default size and forgets the stored one on double-click", () => {
    mountWindow();
    const commit = panelHeight("commit");
    drag(projectsSeparator(), 50);
    drag(commitSeparator(), -50);
    expect(localStorage.getItem(PROJECTS_SPLIT_KEY)).not.toBeNull();
    expect(localStorage.getItem(COMMIT_SPLIT_KEY)).not.toBeNull();

    act(() => {
      fireEvent.doubleClick(projectsSeparator());
    });
    // 35% of the changes panel, which is still shrunk by the earlier commit-area drag.
    expect(panelHeight("projects")).toBeCloseTo(panelHeight("changes") * 0.35, 0);
    expect(localStorage.getItem(PROJECTS_SPLIT_KEY)).toBeNull();

    act(() => {
      fireEvent.doubleClick(commitSeparator());
    });
    expect(panelHeight("commit")).toBeCloseTo(commit, 0);
    expect(localStorage.getItem(COMMIT_SPLIT_KEY)).toBeNull();
  });

  it("clamps the sections to their minimums when the tool window shrinks", () => {
    mountWindow();
    rootHeight = 380;
    layoutPass();
    expect(panelHeight("commit")).toBeGreaterThanOrEqual(120 - 0.5);
    expect(panelHeight("changes")).toBeGreaterThanOrEqual(140 - 0.5);
    expect(panelHeight("changes") + panelHeight("commit")).toBeCloseTo(380, 0);
  });

  it("drops the projects splitter while Projects is collapsed and brings it back with its size", async () => {
    mountWindow();
    drag(projectsSeparator(), 40);
    const projects = panelHeight("projects");

    await toggleProjects();

    expect(screen.queryByRole("separator", { name: "Resize projects list" })).toBeNull();
    expect(separators()).toHaveLength(1);
    expect(screen.queryByRole("radiogroup")).toBeNull();

    await toggleProjects();
    layoutPass();
    expect(projectsSeparator()).toBeTruthy();
    expect(panelHeight("projects")).toBeCloseTo(projects, 0);
  });
});
