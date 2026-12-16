// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PluginInfo } from "@/bindings";
import { usePlugins } from "@/features/plugins/store";
import { useProject } from "@/platform/project";
import { MarkdownEditor } from "../MarkdownEditor";
import { useLiveMarkdown } from "../live";
import { setMarkdownMode } from "../modes";

vi.mock("@/editor/lsp/markdown", () => ({ highlightInto: vi.fn() }));
vi.mock("../mermaid", () => ({ hasMermaid: () => false, MERMAID_SELECTOR: "x", renderMermaidIn: vi.fn() }));

const path = "/w/notes.md";
const initialProject = useProject.getState();
const initialPlugins = usePlugins.getState();
const initialLive = useLiveMarkdown.getState();
const example = "# Notes\n\n## Repeat\n\nText\n\n## Repeat\n\n" +
  "<script>ignored!</script>\n\n![External](https://example.com/image.png)\n";

function start(text = example) {
  act(() => {
    setMarkdownMode(path, "preview");
    useLiveMarkdown.setState({ [path]: { text, topLine: 0, scrollSeq: 0, fontZoom: 0, previewTop: 0, caretLine: 0, caretSeq: 0 } });
  });
  return render(<MarkdownEditor path={path} tabId="notes" actionsInTabs><div>editor</div></MarkdownEditor>);
}

function setting(enabled: boolean) {
  act(() => useProject.setState({ settings: {
    ...initialProject.settings,
    languages: { markdown: { explorerPreview: enabled } },
  } as typeof initialProject.settings }));
}

afterEach(() => {
  cleanup();
  useProject.setState(initialProject, true);
  usePlugins.setState(initialPlugins, true);
  useLiveMarkdown.setState(initialLive, true);
  vi.unstubAllGlobals();
});

it("defaults on for saved settings without a preference and lists rendered headings in order", () => {
  act(() => useProject.setState({ settings: { languages: { markdown: {} } } as typeof initialProject.settings }));
  const { container } = start();
  const doc = screen.getByRole("document", { name: "Markdown preview" });
  const outline = screen.getByRole("navigation", { name: "On this page" });
  expect(within(within(outline).getByRole("list")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Notes", "Repeat", "Repeat"]);
  const headings = within(doc).getAllByRole("heading", { name: "Repeat" });
  vi.spyOn(headings[1]!, "getBoundingClientRect").mockReturnValue({ top: 180 } as DOMRect);
  fireEvent.click(within(outline).getAllByRole("button", { name: "Repeat" })[1]!);
  expect(doc.scrollTop).toBeGreaterThan(100);
  expect(headings[1]).toHaveFocus();
  expect(container.querySelector("script")).toBeNull();
  expect(within(doc).getByRole("img", { name: "External" })).not.toHaveAttribute("src");
});

it("switches back to the current viewer without replacing its document or rendered content", () => {
  setting(true);
  start();
  const doc = screen.getByRole("document", { name: "Markdown preview" });
  const content = doc.innerHTML;
  expect(screen.getByRole("navigation", { name: "On this page" })).toBeVisible();
  setting(false);
  expect(screen.queryByRole("navigation", { name: "On this page" })).toBeNull();
  expect(screen.getByRole("document", { name: "Markdown preview" })).toBe(doc);
  expect(doc.innerHTML).toBe(content);
  setting(true);
  expect(screen.getByRole("navigation", { name: "On this page" })).toBeVisible();
  act(() => usePlugins.setState({
    plugins: [{ id: "omniterm.markdown-explorer", status: "disabled" } as PluginInfo],
  }));
  expect(screen.queryByRole("navigation", { name: "On this page" })).toBeNull();
});

it("holds the classic reader until restored native settings and plugins are known", () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  start();
  expect(screen.queryByRole("navigation", { name: "On this page" })).toBeNull();
  setting(true);
  expect(screen.queryByRole("navigation", { name: "On this page" })).toBeNull();
  act(() => usePlugins.setState({ loaded: true, plugins: [] }));
  expect(screen.getByRole("navigation", { name: "On this page" })).toBeVisible();
});

it("does not reserve an empty outline or alter editor-only mode", () => {
  start("A note without headings.");
  expect(screen.queryByRole("navigation", { name: "On this page" })).toBeNull();
  act(() => setMarkdownMode(path, "editor"));
  expect(screen.queryByRole("document", { name: "Markdown preview" })).toBeNull();
});
