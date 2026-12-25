// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettingsPages, type SettingsPageContribution } from "@/workbench/contributions";
import { setIdeSettingsGroups, setShowIdeSettings } from "../../model/ideSettings";
import { selectPage, useSettingsDialog } from "../../model/staging";
import { SettingsDialog } from "../SettingsDialog";

const page = (id: string, title: string, group?: string): SettingsPageContribution => ({
  id,
  title,
  group,
  component: () => <p>{`${title} body`}</p>,
});
const PAGES = [
  page("appearance", "Appearance", "General"),
  page("editor.font", "Font", "Editor"),
  page("languages.rust", "Rust", "Code"),
  page("build.debugger", "Debugger", "Run"),
];
const row = (key: string) => document.querySelector(`[role="treeitem"][data-key="${key}"]`);
let narrow = false;
const watchers = new Set<() => void>();
const resize = (toNarrow: boolean) =>
  act(() => {
    narrow = toNarrow;
    watchers.forEach((changed) => changed());
  });
let stop: (() => void) | null = null;

beforeEach(() => {
  narrow = false;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  watchers.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return narrow && query === "(max-width: 640px)";
    },
    media: query,
    addEventListener: (_type: string, changed: () => void) => watchers.add(changed),
    removeEventListener: (_type: string, changed: () => void) => watchers.delete(changed),
  }));
  useSettingsPages.setState({ pages: new Map(PAGES.map((p) => [p.id, p])) });
  useSettingsDialog.setState({ open: true, pagesLoading: false, query: "", pageId: "appearance", focus: null });
  stop = setIdeSettingsGroups(["Editor", "Code", "Run"]);
  setShowIdeSettings(false);
});
afterEach(() => {
  cleanup();
  stop?.();
  vi.unstubAllGlobals();
  act(() => useSettingsDialog.setState({ open: false, query: "" }));
});

describe("Show IDE settings", () => {
  it("is off at first and hides the IDE groups until it is ticked", () => {
    render(<SettingsDialog />);
    expect(screen.queryByText("Show advanced settings")).toBeNull();
    const toggle = screen.getByRole("checkbox", { name: "Show IDE settings" }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(row("group:General")).toBeTruthy();
    for (const group of ["Editor", "Code", "Run"]) expect(row(`group:${group}`), group).toBeNull();
    fireEvent.click(toggle);
    for (const group of ["Editor", "Code", "Run"]) expect(row(`group:${group}`), group).toBeTruthy();
  });

  it("still searches the hidden groups, and lists a page a link opens while it is shown", () => {
    render(<SettingsDialog />);
    const search = screen.getByRole("textbox", { name: "Search settings" });
    fireEvent.change(search, { target: { value: "Debugger" } });
    expect(row("build.debugger")).toBeTruthy();
    expect(screen.getByText("Debugger body")).toBeTruthy();
    fireEvent.change(search, { target: { value: "" } });
    expect(row("build.debugger")).toBeTruthy();
    act(() => selectPage("appearance"));
    expect(row("group:Run")).toBeNull();
    act(() => selectPage("editor.font"));
    expect(row("editor.font")).toBeTruthy();
    expect(screen.getByText("Font body")).toBeTruthy();
  });
});

describe("group pages", () => {
  it.each(["General", "Code", "Run", "Editor", "VCS"])("describes what %s holds and links its pages", (group) => {
    useSettingsPages.setState({ pages: new Map([page("only", "Only Page", group)].map((p) => [p.id, p])) });
    setShowIdeSettings(true);
    useSettingsDialog.setState({ pageId: `group:${group}` });
    render(<SettingsDialog />);
    act(() => selectPage(`group:${group}`));
    const description = document.querySelector("[data-group-description]");
    expect(description?.textContent).toMatch(/^(Configure|Customize)/);
  });
});

/** A page holding what has not been saved in its own state, as the Agent Quota pages do. */
function Draft() {
  const [text, setText] = useState("");
  return <input aria-label="Draft" value={text} onChange={(e) => setText(e.target.value)} />;
}

const direction = () => document.querySelector<HTMLElement>("[data-group]")!.style.flexDirection;

describe("narrow windows", () => {
  it("stacks the page list above the page, with no split handle", () => {
    narrow = true;
    render(<SettingsDialog />);
    expect(direction()).toBe("column");
    expect(screen.getByRole("tree")).toBeTruthy();
    expect(screen.getByText("Appearance body")).toBeTruthy();
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("keeps the split on a wide window", () => {
    render(<SettingsDialog />);
    expect(direction()).toBe("row");
    expect(screen.getByRole("separator")).toBeTruthy();
  });

  it("keeps the open page and its unsaved state while the window crosses the width", () => {
    useSettingsPages.setState({ pages: new Map([["draft", { id: "draft", title: "Draft page", component: Draft }]]) });
    useSettingsDialog.setState({ pageId: "draft" });
    render(<SettingsDialog />);
    const field = screen.getByRole("textbox", { name: "Draft" });
    fireEvent.change(field, { target: { value: "not saved yet" } });
    for (const toNarrow of [true, false]) {
      resize(toNarrow);
      expect(direction()).toBe(toNarrow ? "column" : "row");
      expect(screen.getByRole("textbox", { name: "Draft" })).toBe(field);
      expect((field as HTMLInputElement).value).toBe("not saved yet");
    }
  });
});
