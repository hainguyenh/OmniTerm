import { expect, it, vi } from "vitest";
import { commands } from "@/platform/ipc";
import { HOME, openHome, startTask, updateComposer, updateDraft, useAgents, type Draft } from "../store";

const { openInput } = vi.hoisted(() => ({ openInput: vi.fn() }));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  editorService: () => ({ openInput }),
}));

it("keeps pending worktree options only for the same launch target", () => {
  const target = { provider: "codex", projectRoot: "D:/My Project" };
  const draft: Draft = {
    ...target, isolation: "worktree", isolationChosen: true, config: { model: "custom" }, base: "feature",
  };
  useAgents.setState({ draft, sessionLocation: "editor" });
  openHome(undefined, { ...target, preserveDraft: true });
  expect(openInput).toHaveBeenCalledOnce();
  expect(useAgents.getState().draft).toEqual(draft);

  openHome(undefined, { ...target, projectRoot: "D:/other", preserveDraft: true });
  expect(useAgents.getState().draft).toMatchObject({
    projectRoot: "D:/other", config: {}, base: null, isolation: "local",
  });
});

it("clears profile identity on provider change and explicit default launches", () => {
  const target = { provider: "claude", projectRoot: "D:/My Project" };
  openHome(undefined, { ...target, profileId: "claude-work", profileBindingKey: "binding-v1" });
  expect(useAgents.getState().draft.profileId).toBe("claude-work");
  openHome(undefined, { ...target, preserveDraft: true });
  expect(useAgents.getState().draft).toMatchObject({ profileId: null, profileBindingKey: null });
  openHome(undefined, { ...target, profileId: "claude-work", profileBindingKey: "binding-v1" });
  updateDraft({ provider: "codex" });
  expect(useAgents.getState().draft).toMatchObject({ profileId: null, profileBindingKey: null });
});

it("passes the selected id separately to creation and never falls back when the profile disappeared", async () => {
  const create = vi.spyOn(commands, "agentCreate").mockRejectedValue(new Error("Profile no longer available"));
  try {
    openHome(undefined, { provider: "claude", projectRoot: "D:/app", profileId: "claude-work", profileBindingKey: "binding-v1" });
    updateComposer(HOME, { text: "Keep this draft" });
    await expect(startTask("local", "D:/app")).rejects.toThrow("Profile no longer available");
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ provider: "claude", projectRoot: "D:/app" }), "claude-work", "binding-v1");
    expect(useAgents.getState().composers.get(HOME)?.text).toBe("Keep this draft");
    expect(useAgents.getState().draft).toMatchObject({ profileId: "claude-work", profileBindingKey: "binding-v1" });
  } finally {
    create.mockRestore();
  }
});

it("never sends a legacy named draft without proof to native", async () => {
  const create = vi.spyOn(commands, "agentCreate");
  try {
    openHome(undefined, { provider: "claude", projectRoot: "D:/app", profileId: "claude-work" });
    updateComposer(HOME, { text: "Draft from older version" });
    await expect(startTask("local", "D:/app")).rejects.toThrow("no longer available");
    expect(create).not.toHaveBeenCalled();
    expect(useAgents.getState().composers.get(HOME)?.text).toBe("Draft from older version");
  } finally {
    create.mockRestore();
  }
});
