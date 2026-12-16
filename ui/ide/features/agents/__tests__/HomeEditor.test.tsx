// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { AgentTask, ProjectInfo } from "@/bindings";
import { useProject } from "@/platform/project";
import { HomeEditor } from "../HomeEditor";
import { HOME, savedDraft, useAgents } from "../store";

const { openInput, confirm, create, profiles } = vi.hoisted(() => ({
  openInput: vi.fn(), confirm: vi.fn(), create: vi.fn(), profiles: vi.fn(),
}));
vi.mock("../chatProfiles", () => ({ useChatProfiles: profiles }));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  editorService: () => ({ openInput }),
}));
vi.mock("@/workbench/messages", async (original) => ({
  ...(await original<typeof import("@/workbench/messages")>()), confirm,
}));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  call: async (result: unknown) => result,
  commands: {
    agentProviders: () => ["claude", "codex"].map((id) => ({
      id, name: id === "claude" ? "Claude" : "Codex", installed: true, config: [], commands: [], source: { kind: "builtin" },
    })),
    agentProbe: () => null,
    listAgentChatProfiles: () => [],
    vcsBranchInfo: (root: string) => ({ head: root === "/a/app" ? "main" : "dev" }),
    vcsBranches: () => ["main", "feature", "dev"].map((name) => ({ name, remote: false })),
    agentCreate: create,
  },
}));

function task(id: string, title: string, root: string, updatedMs: number | null, extra: Partial<AgentTask> = {}): AgentTask {
  return {
    id, title, provider: "claude", projectRoot: root, profileId: null, profileBindingKey: null, cwd: root, status: "ready", updatedMs,
    createdMs: 10, isolation: "local", config: [], commands: [], model: null, branch: null, base: null,
    baseCommit: null, error: null, usage: null, queue: [], ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  profiles.mockReturnValue([{ agent: "claude", profileId: "work", profileBindingKey: "work-1", displayName: "Work" }]);
  useProject.setState({ project: {
    name: "Demo", root: "/workspace", trusted: true, isGit: true,
    workspace: { version: 1, name: "Demo", projects: ["/a/app", "/b/app"] },
  } as ProjectInfo });
  const tasks = [
    task("new", "Zebra", "/a/app", 200, { isolation: "worktree", cwd: "/worktrees/feature" }),
    task("tied", "Alpha", "/a/app", 200), task("old", "Beta", "/a/app", null),
    task("other", "Zebra", "/b/app", 300), task("orphan", "Outside", "/c/app", 400),
    task("private", "Other profile", "/a/app", 500, { profileId: "work", profileBindingKey: "work-1" }),
    task("alternate", "Other agent", "/b/app", 100, { provider: "codex" }),
    task("alias-only", "Alias without proof", "/a/app", 705, { profileId: "work", profileBindingKey: undefined }),
    task("unknown", "Unverified", "/a/app", 700, { profileId: undefined }),
  ];
  useAgents.setState({
    lastOpened: new Map(), tasks: new Map(tasks.map((t) => [t.id, t])), loaded: true, error: null, sessionLocation: "editor",
    draft: savedDraft({ projectRoot: "/a/app", provider: "claude" }),
    composers: new Map([[HOME, { text: "Draft", files: [], images: [] }]]),
  });
});

it("scopes history to the current folder and profile, groups All by full path and reopens the exact session", async () => {
  render(<HomeEditor />);
  const current = await screen.findByRole("tab", { name: "Current folder", selected: true });
  const titles = () => within(screen.getByRole("tabpanel")).getAllByRole("button")
    .map((button) => button.getAttribute("title"));
  expect(titles()).toEqual(["Alpha", "Zebra", "Beta"]);
  fireEvent.click(screen.getByRole("button", { name: "Name" }));
  expect(titles()).toEqual(["Alpha", "Beta", "Zebra"]);
  fireEvent.keyDown(current, { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "All" })).toHaveAttribute("aria-selected", "true");
  expect(titles()).toEqual(["Alpha", "Beta", "Zebra", "Other agent", "Zebra"]);
  const search = screen.getByRole("searchbox", { name: "Search sessions" });
  fireEvent.change(search, { target: { value: "ZEBRA /b/" } });
  expect(titles()).toEqual(["Zebra"]);
  fireEvent.click(screen.getByTitle("Zebra"));
  expect(openInput).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ task: "other" }),
  }), { focus: true });
  expect(useAgents.getState().composers.get(HOME)?.text).toBe("Draft");
  expect(create).not.toHaveBeenCalled();
  expect(useAgents.getState().lastOpened.get("other")).toBeGreaterThan(300);
});

it("does not reveal sessions from another account or an unverified import", async () => {
  render(<HomeEditor docked />);
  await screen.findByRole("tab", { name: "Current folder" });
  act(() => useAgents.setState((s) => ({ draft: { ...s.draft, profileId: "work", profileBindingKey: "work-1" } })));
  expect(screen.getByTitle("Other profile")).toBeVisible();
  expect(screen.queryByTitle("Alias without proof")).not.toBeInTheDocument();
  expect(screen.queryByTitle("Alpha")).not.toBeInTheDocument();
  expect(screen.queryByTitle("Unverified")).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "no match" } });
  expect(screen.getByRole("status")).toHaveTextContent("No matching sessions");
});

it("sorts recently reopened sessions before more recently edited ones without persisting titles or prompts", async () => {
  render(<HomeEditor />);
  const panel = await screen.findByRole("tabpanel");
  fireEvent.click(screen.getByTitle("Beta"));
  expect(within(panel).getAllByRole("button")[0]).toHaveAttribute("title", "Beta");
  const visits = JSON.parse(localStorage.getItem("omniterm.agents.lastOpened.v1") ?? "[]");
  expect(visits).toEqual([["old", expect.any(Number)]]);
});

it("offers older workspace sessions only by explicit opt-in and forgets the opt-in on profile change", async () => {
  render(<HomeEditor />);
  const optIn = await screen.findByRole("switch", { name: "Include unverified sessions" });
  expect(optIn).toHaveAttribute("aria-checked", "false");
  expect(screen.queryByTitle("Unverified")).toBeNull();
  fireEvent.click(optIn);
  expect(screen.getByTitle("Unverified")).toHaveTextContent("Unknown profile");
  expect(screen.getByTitle("Alias without proof")).toHaveTextContent("Unknown profile");
  expect(screen.queryByTitle("Other profile")).toBeNull();
  fireEvent.click(screen.getByTitle("Unverified"));
  expect(openInput).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ task: "unknown" }),
  }), { focus: true });
  expect(create).not.toHaveBeenCalled();
  act(() => useAgents.setState((s) => ({ draft: { ...s.draft, profileId: "work", profileBindingKey: "work-1" } })));
  expect(screen.queryByRole("switch", { name: "Include unverified sessions" })).toBeNull();
  expect(screen.queryByTitle("Unverified")).toBeNull();
  act(() => useAgents.setState((s) => ({ draft: { ...s.draft, profileId: null, profileBindingKey: null } })));
  expect(screen.queryByTitle("Unverified")).toBeNull();
});

async function chooseBranch(name: string) {
  const branch = await screen.findByRole("button", { name: "Branch" });
  fireEvent.keyDown(branch, { key: "ArrowDown" });
  const query = await screen.findByPlaceholderText("Search…");
  fireEvent.change(query, { target: { value: name } });
  fireEvent.keyDown(query, { key: "Enter" });
}

it("defaults to a switch, keeps the checkout on cancel and uses the chosen base only after confirmation", async () => {
  render(<HomeEditor />);
  const toggle = await screen.findByRole("switch", { name: "Use worktree" });
  expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(screen.queryByRole("checkbox")).toBeNull();
  confirm.mockResolvedValueOnce(false);
  await chooseBranch("feature");
  await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(screen.getByRole("button", { name: "Branch" })).toHaveTextContent("main");
  expect(useAgents.getState().draft).toMatchObject({ isolation: "local", base: null });
  confirm.mockResolvedValueOnce(true);
  await chooseBranch("feature");
  await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
  expect(useAgents.getState().draft).toMatchObject({ isolation: "worktree", base: "feature" });
  fireEvent.click(toggle);
  expect(screen.getByRole("button", { name: "Branch" })).toHaveTextContent("main");
  expect(useAgents.getState().draft).toMatchObject({ isolation: "local", base: null });
  expect(create).not.toHaveBeenCalled();
});

it("launches from the chosen branch in a worktree only on Start and resets the next task", async () => {
  render(<HomeEditor />);
  fireEvent.click(await screen.findByRole("switch", { name: "Use worktree" }));
  await chooseBranch("feature");
  expect(confirm).not.toHaveBeenCalled();
  create.mockReturnValueOnce(task("fresh", "Draft", "/a/app", 800));
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(openInput).toHaveBeenCalledOnce());
  expect(create.mock.calls[0]?.slice(1)).toEqual([null, null]);
  expect(create.mock.calls[0]?.[0]).toMatchObject({ projectRoot: "/a/app", isolation: "worktree", base: "feature" });
  expect(useAgents.getState().draft).toMatchObject({ isolation: "local", base: null });
});

it("restores the selected worktree base per folder without carrying it into a different project", async () => {
  render(<HomeEditor />);
  fireEvent.click(await screen.findByRole("switch", { name: "Use worktree" }));
  await chooseBranch("feature");
  async function moveTo(key: string) {
    fireEvent.click(screen.getByRole("button", { name: "Project" }));
    const list = await screen.findByRole("listbox", { name: "Project" });
    fireEvent.keyDown(list, { key });
    fireEvent.keyDown(list, { key: "Enter" });
    return await screen.findByRole("button", { name: "Branch" });
  }
  expect(await moveTo("End")).toHaveTextContent("dev");
  expect(useAgents.getState().draft).toMatchObject({ projectRoot: "/b/app", isolation: "local", base: null });
  expect(await moveTo("Home")).toHaveTextContent("feature");
  expect(useAgents.getState().draft).toMatchObject({ projectRoot: "/a/app", isolation: "worktree", base: "feature" });
});

it("wires the draft's account to the two Home quota rings without using other profiles", async () => {
  useAgents.setState({ limits: new Map([
    ["new", [{ window: "five_hour", usedPercent: 23, resetsMs: null }]],
    ["private", [{ window: "seven_day", usedPercent: 77, resetsMs: null }]],
  ]) });
  render(<HomeEditor />);
  await screen.findByText("5H");
  expect(screen.getByText("7D")).toBeVisible();
  expect(screen.getByText("23%")).toBeVisible();
  expect(screen.queryByText("77%")).toBeNull();
  act(() => useAgents.setState((s) => ({ draft: { ...s.draft, profileId: "work", profileBindingKey: "work-1" } })));
  expect(screen.getByText("77%")).toBeVisible();
  expect(screen.queryByText("23%")).toBeNull();
});

it("does not reuse old history or quota after an alias rebind, even before the user switches", async () => {
  useAgents.setState((s) => ({
    draft: { ...s.draft, profileId: "work", profileBindingKey: "work-1" },
    limits: new Map([["private", [{ window: "five_hour", usedPercent: 33, resetsMs: null }]]]),
  }));
  const { rerender } = render(<HomeEditor />);
  expect(await screen.findByTitle("Other profile")).toBeVisible();
  expect(screen.getByText("33%")).toBeVisible();
  expect(screen.getByRole("button", { name: "Chat profile" })).toHaveTextContent("Work");

  profiles.mockReturnValue([{ agent: "claude", profileId: "work", profileBindingKey: "work-2", displayName: "Work" }]);
  rerender(<HomeEditor />);
  expect(screen.getByRole("button", { name: "Chat profile" })).toHaveTextContent("Unavailable profile");
  expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
  expect(screen.queryByText("33%")).toBeNull();
  expect(screen.queryByTitle("Other profile")).toBeNull();
  expect(create).not.toHaveBeenCalled();
  expect(useAgents.getState().composers.get(HOME)?.text).toBe("Draft");

  confirm.mockResolvedValueOnce(true);
  fireEvent.click(screen.getByRole("button", { name: "Chat profile" }));
  const profileList = await screen.findByRole("listbox", { name: "Chat profile" });
  fireEvent.keyDown(profileList, { key: "End" });
  fireEvent.keyDown(profileList, { key: "Enter" });
  await waitFor(() => expect(screen.getByRole("button", { name: "Chat profile" })).toHaveTextContent("Work"));
  expect(useAgents.getState().draft.profileBindingKey).toBe("work-2");
  expect(screen.queryByText("33%")).toBeNull();
  expect(screen.queryByTitle("Other profile")).toBeNull();
  create.mockReturnValueOnce(task("fresh", "Draft", "/a/app", 800, { profileId: "work", profileBindingKey: "work-2" }));
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(openInput).toHaveBeenCalledOnce());
  expect(create.mock.calls[0]?.slice(1)).toEqual(["work", "work-2"]);
});

it("confirms before moving a named file-only draft to another agent's default", async () => {
  const files = [{ path: "/a/app/private.txt", rel: "private.txt" }];
  useAgents.setState((s) => ({
    draft: { ...s.draft, profileId: "work", profileBindingKey: "work-1" },
    composers: new Map([[HOME, { text: "", images: [], files }]]),
  }));
  render(<HomeEditor />);
  const picker = screen.getByRole("button", { name: "Agent" });
  await waitFor(() => expect(picker).toHaveTextContent("Claude"));
  async function chooseCodex() {
    fireEvent.click(picker);
    const options = await screen.findByRole("listbox", { name: "Agent" });
    fireEvent.keyDown(options, { key: "ArrowDown" });
    fireEvent.keyDown(options, { key: "Enter" });
  }
  confirm.mockResolvedValueOnce(false);
  await chooseCodex();
  await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(picker).toHaveTextContent("Claude");
  expect(useAgents.getState().draft.profileBindingKey).toBe("work-1");
  confirm.mockResolvedValueOnce(true);
  await chooseCodex();
  await waitFor(() => expect(picker).toHaveTextContent("Codex"));
  expect(useAgents.getState().draft).toMatchObject({ profileId: null, profileBindingKey: null });
  expect(useAgents.getState().composers.get(HOME)?.files).toEqual(files);
  expect(create).not.toHaveBeenCalled();
});

it("sorts previous sessions with icon-only buttons that keep names and tooltips", async () => {
  render(<HomeEditor />);
  const group = await screen.findByRole("group", { name: "Sort sessions" });
  const recent = within(group).getByRole("button", { name: "Recent", pressed: true });
  const name = within(group).getByRole("button", { name: "Name", pressed: false });
  for (const button of [recent, name]) {
    expect(button).toHaveTextContent(/^$/);
    expect(button).toHaveAttribute("data-tooltip", button.getAttribute("aria-label"));
    expect(button.querySelector('svg[aria-hidden="true"] path')).not.toBeNull();
  }
  fireEvent.click(name);
  expect(name).toHaveAttribute("aria-pressed", "true");
  expect(recent).toHaveAttribute("aria-pressed", "false");
  expect(within(screen.getByRole("tabpanel")).getAllByRole("button")
    .map((button) => button.getAttribute("title"))).toEqual(["Alpha", "Beta", "Zebra"]);
});
