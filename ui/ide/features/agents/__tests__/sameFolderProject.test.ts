import { expect, it } from "vitest";
import type { ProjectInfo } from "@/bindings";
import { sameFolderProject } from "../project";

const workspace = (...projects: string[]) => ({ root: "D:/state", workspace: { projects } }) as unknown as ProjectInfo;

it("uses the project an imported chat works in, not the window's folder it was saved with", () => {
  const project = workspace("D:/app", "D:/api", "D:/api/tools");
  expect(sameFolderProject(project, { cwd: "D:/api", projectRoot: "D:/state" })).toBe("D:/api");
  expect(sameFolderProject(project, { cwd: "D:/api/src", projectRoot: "D:/app" })).toBe("D:/api");
  expect(sameFolderProject(project, { cwd: "D:/api/tools/x", projectRoot: "D:/app" })).toBe("D:/api/tools");
  expect(sameFolderProject(project, { cwd: "d:\\api", projectRoot: "D:/app" })).toBe("D:/api");
});

it("uses the project a worktree was made from", () => {
  const project = workspace("D:/app", "D:/api");
  expect(sameFolderProject(project, { cwd: "C:/worktrees/topic", projectRoot: "D:/api" })).toBe("D:/api");
});

it("keeps the recorded folder in a single-folder window", () => {
  const project = { root: "/repo" } as unknown as ProjectInfo;
  expect(sameFolderProject(project, { cwd: "/repo", projectRoot: null })).toBe("/repo");
  expect(sameFolderProject(null, { cwd: "/worktrees/topic", projectRoot: "/repo" })).toBe("/repo");
});
