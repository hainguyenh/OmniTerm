/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Branch, Worktree } from "@/bindings";
import { executeAction } from "@/platform/actions";
import { commands } from "@/platform/ipc";
import { buildBranchRows, partitionLocalWorktrees } from "../branches";
import { BranchesPopupHost, useBranchesPopup } from "../BranchWidget";
import { ProjectRadioList } from "../ProjectRadioList";
import { useVcs } from "../store";

vi.mock("@/platform/actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/actions")>();
  return { ...actual, executeAction: vi.fn(async () => {}) };
});
vi.mock("@/platform/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/ipc")>();
  return {
    ...actual,
    commands: {
      ...actual.commands,
      vcsBranches: vi.fn(async () => ({
        status: "ok" as const,
        data: [branch("feat/x", true), branch("local-only"), branch("worktree-agent-1")],
      })),
      vcsTags: vi.fn(async () => ({ status: "ok" as const, data: [] })),
      vcsWorktrees: vi.fn(async () => ({ status: "ok" as const, data: [] as Worktree[] })),
    },
  };
});

// jsdom has no layout: give elements a size so the virtualized list renders its rows.
for (const [prop, size] of [
  ["clientHeight", 600],
  ["clientWidth", 400],
  ["offsetHeight", 600],
  ["offsetWidth", 400],
] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => size });
}

const A = "D:/ws/OmniTerm";
const B = "D:/ws/BizReq";

const branch = (name: string, current = false): Branch => ({
  name,
  remote: false,
  current,
  upstream: null,
  ahead: 0,
  behind: 0,
  lastCommitMs: 0,
  commit: "abc",
});

const mainWt: Worktree = {
  path: A,
  head: "abc",
  branch: "feat/x",
  main: true,
  locked: false,
  prunable: false,
};

const agent: Worktree = {
  path: "D:/ws/OmniTerm/.claude/worktrees/agent-1",
  head: "def",
  branch: "worktree-agent-1",
  main: false,
  locked: false,
  prunable: false,
};

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  useBranchesPopup.setState({ open: false, fromStatus: false });
  useVcs.setState({
    available: true,
    root: "D:/ws",
    roots: [A],
    repo: A,
    branch: { head: "feat/x", headCommit: "1", upstream: null, ahead: 0, behind: 0, operation: null, linkedWorktree: false },
    branches: [branch("feat/x", true), branch("fix/local"), branch("worktree-agent-1")],
    branchesLoaded: true,
    heads: { [A]: { head: "feat/x", headCommit: "1" }, [B]: { head: "main", headCommit: "2" } },
  });
});

afterEach(cleanup);

describe("partitionLocalWorktrees", () => {
  it("separates linked-worktree branches from local repository branches", () => {
    const local = [branch("feat/x", true), branch("fix/local"), branch("worktree-agent-1")];
    const { localBranches, worktreeEntries } = partitionLocalWorktrees(local, [mainWt, agent], A);
    expect(localBranches.map((b) => b.name)).toEqual(["feat/x", "fix/local"]);
    expect(worktreeEntries).toHaveLength(1);
    expect(worktreeEntries[0]).toMatchObject({ name: "agent-1", worktree: agent });
    expect(worktreeEntries[0]!.branch?.name).toBe("worktree-agent-1");
  });

  it("keeps the open linked worktree's own checked-out branch in Local", () => {
    const local = [branch("feat/x"), branch("worktree-agent-1", true)];
    const { localBranches, worktreeEntries } = partitionLocalWorktrees(local, [mainWt, agent], agent.path);
    expect(localBranches.map((b) => b.name)).toEqual(["feat/x", "worktree-agent-1"]);
    expect(worktreeEntries).toHaveLength(0);
  });
});

describe("buildBranchRows with worktrees in Local", () => {
  it("groups local branches under Branches and worktrees under Worktrees inside Local Branches/Worktrees", () => {
    const all = [branch("feat/x", true), branch("local-only"), branch("worktree-agent-1")];
    const collapsed = buildBranchRows(all, [], "", [], null, [], { worktrees: [mainWt, agent], repoRoot: A });
    expect(collapsed.find((r) => r.key === "group:local")).toMatchObject({
      type: "group",
      label: "Local Branches/Worktrees",
      expanded: true,
      depth: 0,
    });
    expect(collapsed.find((r) => r.key === "group:local:branches")).toMatchObject({
      type: "group",
      label: "Branches",
      expanded: true,
      depth: 1,
      count: 2,
    });
    expect(collapsed.some((r) => r.type === "branch" && r.branch.name === "worktree-agent-1")).toBe(false);
    expect(collapsed.find((r) => r.type === "branch" && r.branch.name === "local-only")).toMatchObject({
      depth: 2,
    });
    expect(collapsed.find((r) => r.key === "group:local:worktrees")).toMatchObject({
      type: "group",
      label: "Worktrees",
      expanded: false,
      depth: 1,
      count: 1,
    });
    expect(collapsed.some((r) => r.type === "worktree")).toBe(false);

    const expanded = buildBranchRows(all, [], "", [], null, [], {
      expanded: new Map([["group:local:worktrees", true]]),
      worktrees: [mainWt, agent],
      repoRoot: A,
    });
    expect(expanded.find((r) => r.type === "worktree")).toMatchObject({
      type: "worktree",
      name: "agent-1",
      depth: 2,
    });

    const searched = buildBranchRows(all, [], "worktree-agent-1", [], null, [], {
      worktrees: [mainWt, agent],
      repoRoot: A,
    });
    expect(searched.find((r) => r.type === "worktree")).toMatchObject({
      type: "worktree",
      name: "agent-1",
    });
  });
});

describe("Branches popup worktrees inside Local", () => {
  it("keeps ProjectRadioList free of worktrees", () => {
    render(
      <ProjectRadioList
        repos={[A, B]}
        target={A}
        onChoose={() => undefined}
        collapsed={false}
        onCollapsedChange={() => undefined}
        name="test"
        label="Projects"
      />,
    );
    expect(screen.queryByTestId("project-worktrees-toggle")).toBeNull();
    expect(screen.queryByTestId("project-worktree")).toBeNull();
  });

  it("shows Branches and Worktrees inside Local Branches/Worktrees, collapses Worktrees by default, and opens a worktree in a new window", async () => {
    vi.mocked(commands.vcsWorktrees).mockResolvedValue({ status: "ok", data: [mainWt, agent] });
    useBranchesPopup.setState({ open: true });
    render(<BranchesPopupHost />);

    const branchesGroup = await screen.findByTestId("branch-local-group");
    expect(branchesGroup.getAttribute("aria-expanded")).toBe("true");
    expect(branchesGroup.textContent).toContain("Branches");
    expect(branchesGroup.textContent).toContain("2");

    const toggle = await screen.findByTestId("branch-worktrees-group");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("Worktrees");
    expect(toggle.textContent).toContain("1");
    expect(screen.queryByTestId("branch-worktree")).toBeNull();
    // The worktree's branch is not mixed in as a plain local branch row.
    expect(screen.queryByText("worktree-agent-1")).toBeNull();

    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getAllByTestId("branch-worktree")).toHaveLength(1));
    const row = screen.getByTestId("branch-worktree");
    expect(row.textContent).toContain("agent-1");
    expect(row.textContent).toContain("worktree-agent-1");

    fireEvent.click(row);
    const openItem = await screen.findByText("Open in New Window");
    fireEvent.click(openItem);
    expect(executeAction).toHaveBeenCalledWith("file.openProjectPath", agent.path);
  });
});
