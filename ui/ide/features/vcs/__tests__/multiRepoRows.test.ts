import { describe, expect, it } from "vitest";
import type { Branch, Worktree } from "@/bindings";
import { buildMultiRepoRows, type RepoEntry } from "../repoBranches";

const A: RepoEntry = { root: "D:/ws/alpha", name: "alpha", head: "main", headCommit: "1" };
const B: RepoEntry = { root: "D:/ws/beta", name: "beta", head: "feature/x", headCommit: "2" };

const local = (name: string, current = false) => ({ name, current, remote: null }) as unknown as Branch;
const worktree = (path: string, branch: string): Worktree => ({
  path,
  head: "abc",
  branch,
  main: false,
  locked: false,
  prunable: false,
});

const rows = (
  query: string,
  expanded = new Map<string, boolean>(),
  worktrees: Record<string, Worktree[]> = {},
) =>
  buildMultiRepoRows({
    repos: [A, B],
    branches: {
      [A.root]: [local("main", true), local("worktree-agent-1")],
      [B.root]: [local("feature/x", true), local("beta-fix")],
    },
    worktrees,
    query,
    actions: [{ id: "vcs.newBranch", label: "New Branch…", group: "branch" }],
    expanded,
    current: A.root,
    sync: false,
  });

describe("buildMultiRepoRows", () => {
  // Regression: the popup listed every repository as a row (with its HEAD and a branches submenu)
  // under the actions, repeating the project list that already chooses the repository shown.
  it("lists no repository rows, only actions and the current repository's branches", () => {
    const shown = rows("");
    expect(shown.map((r) => r.type as string)).not.toContain("repo");
    expect(shown[0]).toMatchObject({ type: "action" });
    expect(shown.some((r) => r.type === "group" && r.label === "Local Branches in alpha")).toBe(true);
  });

  it("finds other repositories' branches but not the repositories by name", () => {
    const found = rows("beta");
    expect(found.map((r) => r.type as string)).not.toContain("repo");
    expect(found.some((r) => r.type === "branch" && r.repo === B && r.branch.name === "beta-fix")).toBe(true);
  });

  it("groups local branches under Branches and linked worktrees under Worktrees inside Local Branches/Worktrees", () => {
    const wts = { [A.root]: [worktree("D:/ws/alpha/.claude/worktrees/agent-1", "worktree-agent-1")] };
    const collapsed = rows("", new Map(), wts);
    expect(collapsed.find((r) => r.key === "repo:local")).toMatchObject({
      type: "group",
      label: "Local Branches/Worktrees in alpha",
      expanded: true,
    });
    expect(collapsed.find((r) => r.key === "repo:local:branches")).toMatchObject({
      type: "group",
      label: "Branches",
      expanded: true,
      depth: 1,
      count: 1,
    });
    expect(collapsed.find((r) => r.type === "branch" && r.branch.name === "main")).toMatchObject({ depth: 2 });
    expect(collapsed.some((r) => r.type === "branch" && r.branch.name === "worktree-agent-1")).toBe(false);
    expect(collapsed.find((r) => r.key === "repo:local:worktrees")).toMatchObject({
      type: "group",
      label: "Worktrees",
      expanded: false,
      depth: 1,
      count: 1,
    });
    expect(collapsed.some((r) => r.type === "worktree")).toBe(false);

    const expanded = rows("", new Map([["repo:local:worktrees", true]]), wts);
    expect(expanded.find((r) => r.type === "worktree")).toMatchObject({
      type: "worktree",
      name: "agent-1",
      depth: 2,
      repo: A,
    });
  });
});
