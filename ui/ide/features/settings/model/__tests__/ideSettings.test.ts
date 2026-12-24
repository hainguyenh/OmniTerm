// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SettingsPageContribution } from "@/workbench/contributions";
import { hasIdeSettings, setIdeSettingsGroups, setShowIdeSettings, useIdeSettings, withoutIdeGroups } from "../ideSettings";
import { buildPageTree, flatten } from "../pages";

const KEY = "omniterm.settings.showIdeSettings";
const page = (id: string, title: string, group?: string): SettingsPageContribution => ({ id, title, group });
const PAGES = [
  page("appearance", "Appearance", "General"),
  page("agents.mcpServers", "MCP", "Agents"),
  page("editor.font", "Font", "Editor"),
  page("editor.general", "General", "Editor"),
  page("languages.python", "Python", "Code"),
  page("build.debugger", "Debugger", "Run"),
  // A page that only shares a group's name is not the group.
  page("plugin.run", "Run"),
];
const keys = (keep?: string) => flatten(withoutIdeGroups(buildPageTree(PAGES), keep)).map((n) => n.key);

let stop: (() => void) | null = null;
beforeEach(() => localStorage.clear());
afterEach(() => {
  stop?.();
  stop = null;
});

describe("Show IDE settings", () => {
  it("is off until chosen, whatever the old advanced choice was", async () => {
    localStorage.setItem("omniterm.settings.simpleView", "0");
    vi.resetModules();
    expect((await import("../ideSettings")).useIdeSettings.getState().shown).toBe(false);
  });

  it("is remembered under its own key", async () => {
    setShowIdeSettings(true);
    expect(useIdeSettings.getState().shown).toBe(true);
    expect(localStorage.getItem(KEY)).toBe("1");
    vi.resetModules();
    expect((await import("../ideSettings")).useIdeSettings.getState().shown).toBe(true);
    setShowIdeSettings(false);
    expect(localStorage.getItem(KEY)).toBe("0");
  });

  it("hides the whole IDE groups and nothing else", () => {
    stop = setIdeSettingsGroups(["Editor", "Code", "Run"]);
    expect(hasIdeSettings()).toBe(true);
    expect(keys()).toEqual(["group:Agents", "agents.mcpServers", "group:General", "appearance", "plugin.run"]);
  });

  it("keeps the page being shown, and only the way to it", () => {
    stop = setIdeSettingsGroups(["Editor", "Code", "Run"]);
    expect(keys("editor.font")).toEqual(expect.arrayContaining(["group:Editor", "editor.font"]));
    expect(keys("editor.font")).not.toContain("editor.general");
    expect(keys("editor.font")).not.toContain("group:Run");
  });

  it("shows the whole tree while no groups are defined", () => {
    expect(hasIdeSettings()).toBe(false);
    expect(keys()).toHaveLength(flatten(buildPageTree(PAGES)).length);
  });
});
