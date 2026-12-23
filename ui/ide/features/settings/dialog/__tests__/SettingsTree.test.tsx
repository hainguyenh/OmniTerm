// @vitest-environment jsdom
import { createRef } from "react";
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Icon } from "@/ui";
import { buildPageTree, type PageNode } from "../../model/pages";
import { GROUP_ICONS, SettingsTree, type SettingsTreeHandle } from "../SettingsTree";

describe("Settings navigation icons", () => {
  it("inherits the theme color for the Run group without recoloring the Run action", () => {
    const roots = buildPageTree([{ id: "build.run", title: "Run/Debug", group: "Run" }]);
    render(
      <>
        <SettingsTree
          roots={roots}
          counts={roots}
          selected={undefined}
          ancestors={[]}
          searching={false}
          dirty={new Set()}
          onSelect={vi.fn()}
        />
        <Icon name="run" label="Run action" />
      </>,
    );
    const group = screen.getByText("Run", { exact: true }).closest('[role="treeitem"]');
    // The chevron also inherits currentColor; select just the group's 16px glyph.
    const glyph = group?.querySelector('svg[width="16"]');
    expect(glyph?.getAttribute("aria-hidden")).toBe("true");
    expect(glyph?.querySelector("path")?.getAttribute("stroke")).toBe("currentColor");
    const actionStrokes = [...screen.getByRole("img", { name: "Run action" }).querySelectorAll("path")].map((p) =>
      p.getAttribute("stroke"),
    );
    expect(actionStrokes).toEqual(["#208A3C", "#57965C"]);
  });
});

describe("Top-level icons", () => {
  it("tell the pages apart that can stand at the top level together", () => {
    const together = [
      "General", "Log", "Git Utilities", "GitHub", "Backup & Restore", "OmniTerm Shortcuts", "Web Access",
      "Terminal", "Artwork", "Editor Shortcuts", "Editor", "Agents", "Code", "Plugins", "Updates",
    ];
    const icons = together.map((title) => GROUP_ICONS[title]);
    expect(icons.every(Boolean)).toBe(true);
    expect(new Set(icons).size).toBe(together.length);
  });
});

describe("Expand All and Collapse All", () => {
  it("open and close every level, also the folder of the selected page", () => {
    const page = (key: string, children: PageNode[] = []): PageNode => ({ key, title: key, children }) as PageNode;
    const roots = [page("Editor", [page("Look", [page("Fonts")])]), page("Keymap", [page("Shortcuts")])];
    const handle = createRef<SettingsTreeHandle>();
    render(
      <SettingsTree
        handleRef={handle}
        roots={roots}
        counts={roots}
        selected="Fonts"
        ancestors={["Editor", "Look"]}
        searching={false}
        dirty={new Set()}
        onSelect={vi.fn()}
      />,
    );
    const shown = () => screen.getAllByRole("treeitem").map((row) => row.dataset.key);
    act(() => handle.current!.setAllOpen(false));
    expect(shown()).toEqual(["Editor", "Keymap"]);
    act(() => handle.current!.setAllOpen(true));
    expect(shown()).toEqual(["Editor", "Look", "Fonts", "Keymap", "Shortcuts"]);
  });
});
