// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PageContext } from "../../components/context";
import { validateSettings } from "../../model/schema";
import { useSettingsDialog } from "../../model/staging";
import { INDEXING_PAGE, INDEXING_PAGE_ID } from "../indexing";
import { OptionsPage } from "../OptionsPage";

afterEach(() => {
  cleanup();
  useSettingsDialog.setState(useSettingsDialog.getInitialState(), true);
});

function openPage() {
  useSettingsDialog.setState({
    base: validateSettings({ index: { exclude: ["**/local-build"] } }),
  });
  return render(
    <PageContext.Provider value={{ pageId: INDEXING_PAGE_ID, scope: "project" }}>
      <OptionsPage spec={INDEXING_PAGE} />
    </PageContext.Provider>,
  );
}

const DETAILS = [
  ["Index exclusions", "Adds to File Types and Project Structure exclusions"],
  ["Extract symbols for", "Language ids, comma-separated"],
  ["Start the first scan after", "Lets the window finish starting"],
  ["Stop an idle language server after", "Counted from when its last file closes"],
] as const;

describe("Indexing settings help", () => {
  it("keeps descriptions out of the form, with a named help button for each setting", () => {
    openPage();
    for (const [label, text] of DETAILS) {
      const help = screen.getByRole("button", { name: "About " + label });
      expect(help).toHaveAccessibleDescription(new RegExp(text));
      expect(screen.getByText(new RegExp(text))).not.toBeVisible();
    }
    expect(screen.getByRole("checkbox", { name: "Index projects" })).toBeInTheDocument();
    expect(screen.getByRole("listbox", { name: "Index exclusions" })).toBeInTheDocument();
    for (const label of ["Extract symbols for", "Start the first scan after", "Stop an idle language server after"]) {
      expect(screen.getByRole("textbox", { name: label })).toBeInTheDocument();
    }
  });

  it("opens the full description by keyboard focus and dismisses Escape without moving focus", async () => {
    openPage();
    const help = screen.getByRole("button", { name: "About Index exclusions" });
    act(() => help.focus());
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent(/Enter one glob per row without commas or leading !.*The template keeps your patterns/);
    expect(help).toHaveAccessibleDescription(tip.textContent ?? "");
    // Floating UI positions after render, so let the positioning work finish before Escape.
    await waitFor(() => expect(tip).toHaveAttribute("data-positioned"));
    fireEvent.keyDown(help, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(help).toHaveFocus();
    expect(useSettingsDialog.getState().staged).toEqual({});
  });

  it("opens on hover or tap and leaves the project-scoped template operation unchanged", async () => {
    openPage();
    const help = screen.getByRole("button", { name: "About Extract symbols for" });
    fireEvent.pointerOver(help, { pointerType: "mouse" });
    expect(screen.getByRole("tooltip")).toHaveTextContent(/Other files are still found by name/);
    fireEvent.pointerOut(help, { pointerType: "mouse" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());

    fireEvent.click(help);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/Language ids, comma-separated/);
    const template = screen.getByRole("button", { name: "Add build template" });
    fireEvent.pointerDown(template);
    fireEvent.click(template);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(useSettingsDialog.getState().staged["project|index.exclude"]).toMatchObject({
      value: expect.arrayContaining(["**/local-build", "**/node_modules"]),
    });
  });
});
