// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Icon } from "@/ui";
import { buildPageTree } from "../../model/pages";
import { SettingsTree } from "../SettingsTree";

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
