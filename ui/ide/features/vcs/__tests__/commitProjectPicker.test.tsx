/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileStatus } from "@/bindings";
import { CommitProjectPicker } from "../CommitProjectPicker";
import { ChangesTree } from "../CommitView";
import { currentPlan, currentTarget } from "../commitSelection";
import { useCommit } from "../commitStore";
import { useVcs } from "../store";

const file = (path: string): FileStatus =>
  ({ path, relPath: path.split("/").slice(3).join("/"), staged: null, unstaged: "modified", renamedFrom: null }) as FileStatus;

const A = "/ws/app";
const B = "/ws/app-wt";

// The Changes tree sits in a resizable panel group, which observes its size (jsdom has no observer).
class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  window.ResizeObserver = NoopResizeObserver as unknown as typeof ResizeObserver;
  localStorage.clear();
  useCommit.setState({ projectsCollapsed: false, commitRepo: null });
  useVcs.setState({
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
  vi.unstubAllGlobals();
});

const choice = (name: string) => screen.getByText(name).closest("label") as HTMLElement;

describe("Commit tab project choice", () => {
  it("lists clean projects with their branches and keeps only changed projects selectable", () => {
    const path = `${B}/b.ts`;
    useVcs.setState({ status: [file(path), file("/other/repo/x.ts")] });
    render(<ChangesTree mode="commit" />);

    expect(screen.getAllByRole("radio")).toHaveLength(2);
    const clean = within(choice("app"));
    expect(clean.getByText("main")).toBeTruthy();
    expect(clean.getByText("0")).toBeTruthy();
    expect(clean.getByRole("radio").hasAttribute("disabled")).toBe(true);
    expect(within(choice("app-wt")).getByRole("radio", { checked: true })).toBeTruthy();
    expect(currentPlan().included.map((f) => f.path)).toEqual([path]);

    act(() => useVcs.setState({ status: [file(`${A}/a.ts`), file(path)] }));
    expect(clean.getByRole("radio").hasAttribute("disabled")).toBe(false);
    fireEvent.click(within(choice("app-wt")).getByRole("radio"));
    expect(currentTarget()).toBe(B);
    act(() => useCommit.setState({ selection: [path], selectionKeys: ["file:b.ts"], selectedList: "default" }));
    act(() => useVcs.setState({ status: [file(`${A}/a.ts`)] }));
    expect(currentTarget()).toBe(A);
    expect(within(choice("app-wt")).getByText("0")).toBeTruthy();
    expect(useCommit.getState()).toMatchObject({ selection: [], selectionKeys: [], selectedList: null });
  });

  it("keeps all-clean projects visible with no target and replaces them on workspace switch", () => {
    render(<ChangesTree mode="commit" />);
    act(() => useVcs.setState({ status: [] }));
    expect(screen.getAllByRole("radio", { checked: false })).toHaveLength(2);
    expect(screen.getAllByRole("radio").every((row) => row.hasAttribute("disabled"))).toBe(true);
    expect(screen.getByText("No local changes")).toBeTruthy();
    expect(currentTarget()).toBeNull();

    const header = screen.getByRole("button", { name: /Projects/ });
    fireEvent.click(header);
    expect(header.textContent).not.toContain("app");
    fireEvent.click(header);
    act(() => useVcs.setState({ root: "/other", roots: ["/other/web", "/other/api"] }));
    expect(screen.queryByText("app-wt")).toBeNull();
    expect(within(choice("web")).getByText("0")).toBeTruthy();
    expect(within(choice("api")).getByText("0")).toBeTruthy();
  });

  it("shows each project's branch on its own line below the name", () => {
    render(<CommitProjectPicker />);
    const branch = within(choice("app")).getByTestId("commit-project-branch");
    expect(branch.textContent).toBe("main");
    // The branch is not inside the name's line (the name and its change count).
    expect(screen.getByText("app").parentElement?.contains(branch)).toBe(false);
  });

  it("marks a linked worktree, and only that one", () => {
    render(<CommitProjectPicker />);
    expect(within(choice("app-wt")).getByRole("img", { name: "Linked worktree" })).toBeTruthy();
    expect(within(choice("app-wt")).getByText("feature/x")).toBeTruthy();
    expect(within(choice("app")).queryByRole("img", { name: "Linked worktree" })).toBeNull();
  });

  it("collapses to its header, naming the chosen project, and remembers it", () => {
    render(<CommitProjectPicker />);
    const header = screen.getByRole("button", { name: /Projects/ });
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("radiogroup")).toBeTruthy();

    act(() => fireEvent.click(header));
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(header.textContent).toContain("app");
    expect(localStorage.getItem("omniterm.vcs.commitProjectsCollapsed")).toBe("true");

    act(() => fireEvent.click(header));
    expect(screen.getByRole("radiogroup")).toBeTruthy();
    expect(localStorage.getItem("omniterm.vcs.commitProjectsCollapsed")).toBe("false");
  });
});

describe("Commit tab toolbar", () => {
  it("has no Preview Diff in Editor button", () => {
    render(<ChangesTree mode="commit" />);
    const toolbar = screen.getByRole("toolbar", { name: "Changes" });
    // The toolbar's other buttons are found by the same query.
    expect(within(toolbar).getByRole("button", { name: /Show as Tree/ })).toBeTruthy();
    expect(screen.queryByTitle(/Preview Diff in Editor/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Preview Diff in Editor/ })).toBeNull();
  });
});
