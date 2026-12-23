// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSettingsPages, type SettingsPageContribution } from "@/workbench/contributions";
import { useSettingsDialog } from "../../model/staging";
import { SettingsDialog } from "../SettingsDialog";

const page = (id: string, title: string): SettingsPageContribution => ({ id, title, component: () => <p>{`${title} body`}</p> });

beforeEach(() => {
  // The split between the list and the page measures itself.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  useSettingsPages.setState({ pages: new Map([page("one", "First Page"), page("two", "Second Page")].map((p) => [p.id, p])) });
  useSettingsDialog.setState({ open: true, pagesLoading: false, query: "", pageId: "one" });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  act(() => useSettingsDialog.setState({ open: false, query: "" }));
});

it("keeps the search and the list buttons in the footer, where they still drive the page list", () => {
  render(<SettingsDialog />);
  const footer = document.querySelector("[data-dialog-footer]")!;
  const search = screen.getByRole("textbox", { name: "Search settings" });
  expect(footer.contains(search)).toBe(true);
  expect(footer.contains(screen.getByRole("button", { name: "Expand All" }))).toBe(true);
  expect(footer.contains(screen.getByRole("button", { name: "Collapse All" }))).toBe(true);
  expect(document.activeElement).toBe(search);

  fireEvent.change(search, { target: { value: "Second" } });
  expect(useSettingsDialog.getState().pageId).toBe("two");
  expect(screen.getByText("Second Page body")).toBeTruthy();
  // Escape clears the search first and leaves the dialog open.
  fireEvent.keyDown(search, { key: "Escape" });
  expect(useSettingsDialog.getState()).toMatchObject({ open: true, query: "" });
  fireEvent.keyDown(search, { key: "ArrowUp" });
  expect(useSettingsDialog.getState().pageId).toBe("one");
});
