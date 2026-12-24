// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { registerSettingsSection, sectionMatching, sectionTexts, sectionsOf, useSettingsSections } from "../sections";
import { openSettings, selectPage, useSettingsDialog } from "../staging";

const disposers: Array<() => void> = [];
const section = (id: string, page: string, order: number) => {
  disposers.push(
    registerSettingsSection({ id, page, title: id.toUpperCase(), order, labels: [`${id} option`], component: () => null }),
  );
};
afterEach(() => {
  disposers.splice(0).forEach((dispose) => dispose());
  useSettingsDialog.setState({ open: false, pageId: "appearance", focus: null });
});

it("lists a page's sections in order and drops them when disposed", () => {
  section("host.b", "host", 2);
  section("host.a", "host", 1);
  section("other.a", "other", 1);
  expect(sectionsOf("host").map((s) => s.id)).toEqual(["host.a", "host.b"]);
  expect(sectionTexts("host")).toEqual(expect.arrayContaining(["HOST.A", "host.b option"]));
  disposers.splice(0).forEach((dispose) => dispose());
  expect(useSettingsSections.getState().sections.size).toBe(0);
});

it("sends a link to a section's id to its page, at that section", () => {
  section("vcs.shelf", "vcs.git", 4);
  selectPage("vcs.shelf");
  expect(useSettingsDialog.getState()).toMatchObject({ pageId: "vcs.git", focus: "vcs.shelf" });
  selectPage("appearance");
  openSettings("vcs.shelf");
  expect(useSettingsDialog.getState()).toMatchObject({ pageId: "vcs.git", focus: "vcs.shelf" });
});

it("leaves the page's own id and unknown ids alone", () => {
  section("vcs.git", "vcs.git", 1);
  selectPage("vcs.git");
  expect(useSettingsDialog.getState()).toMatchObject({ pageId: "vcs.git", focus: null });
  selectPage("editor.inspections#dead-code");
  expect(useSettingsDialog.getState()).toMatchObject({ pageId: "editor.inspections", focus: "dead-code" });
});

it("points a search at the section holding all of it in one text, before scattered words", () => {
  const add = (id: string, order: number, labels: string[], keywords: string[] = []) =>
    disposers.push(
      registerSettingsSection({ id, page: "host", title: id, order, labels, keywords, component: () => null }),
    );
  add("git", 1, ["Enable staging area", "Warn about file names"]);
  add("log", 2, ["Show tag names"], ["columns"]);
  expect(sectionMatching("host", "tag names")).toBe("log");
  expect(sectionMatching("host", "columns")).toBe("log");
  expect(sectionMatching("host", "staging names")).toBe("git");
  expect(sectionMatching("host", "nothing here")).toBeNull();
  expect(sectionMatching("host", "  ")).toBeNull();
});
