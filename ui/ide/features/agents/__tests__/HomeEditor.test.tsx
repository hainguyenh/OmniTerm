// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { AgentTask, ProjectInfo } from "@/bindings";
import { useProject } from "@/platform/project";
import { tx } from "@/platform/i18n";
import { HomeEditor } from "../HomeEditor";
import { HOME, savedDraft, useAgents } from "../store";
import { ADD_AGENT, providerOptions } from "../providerOptions";

const { openInput, confirm, create, profiles, agentProbe, agentProviders } = vi.hoisted(() => ({
  openInput: vi.fn(), confirm: vi.fn(), create: vi.fn(), profiles: vi.fn(), agentProbe: vi.fn(), agentProviders: vi.fn(),
}));
const creator = vi.hoisted(() => ({ desktop: false, make: vi.fn(), refresh: vi.fn() }));
const listMcp = vi.hoisted(() => vi.fn());
vi.mock("../chatProfiles", () => ({ useChatProfiles: profiles, refreshChatProfiles: creator.refresh }));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  editorService: () => ({ openInput }),
}));
vi.mock("@/workbench/messages", async (original) => ({
  ...(await original<typeof import("@/workbench/messages")>()), confirm,
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: () => creator.desktop,
  call: async (result: unknown) => result,
  commands: {
    agentProviders,
    agentProbe,
    agentMcpList: listMcp,
    listAgentChatProfiles: () => [],
    vcsBranchInfo: (root: string) => ({ head: root === "/a/app" ? "main" : "dev" }),
    vcsBranches: () => ["main", "feature", "dev"].map((name) => ({ name, remote: false })),
    agentCreate: create,
    agentCommands: async () => [],
    agentProfileSessions: () => [],
    createClaudeProfile: creator.make,
    fsResolveAgentPath: (_id: string, cwd: string) => [cwd, "dir"],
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
  creator.desktop = false;
  agentProbe.mockReset().mockImplementation((provider: string) => ({ provider, defaultProfileVerified: true }));
  agentProviders.mockReset().mockReturnValue(["claude", "codex", "copilot"].map((id) => ({
    id, name: id === "claude" ? "Claude" : id === "codex" ? "Codex" : "GitHub Copilot",
    command: id, installed: id !== "copilot", config: [], commands: [], source: { kind: "builtin" },
  })));
  profiles.mockReturnValue([{ agent: "claude", profileId: "work", profileBindingKey: "work-1", displayName: "Work" }]);
  useProject.setState({ project: {
    name: "Demo", root: "/a/app", trusted: true, isGit: true,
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

/** Session buttons, without folder headers or delete buttons. */
const sessionRows = () => within(screen.getByRole("tabpanel")).getAllByRole("button")
  .filter((button) => !button.hasAttribute("aria-expanded") && !/^Delete /.test(button.getAttribute("aria-label") ?? ""));

it("scopes history to the current folder and profile, groups All by full path and reopens the exact session", async () => {
  render(<HomeEditor />);
  const current = await screen.findByRole("tab", { name: "Current folder", selected: true });
  const titles = () => sessionRows().map((button) => button.getAttribute("title"));
  expect(titles()).toEqual(["Alpha", "Zebra", "Beta"]);
  fireEvent.click(screen.getByRole("button", { name: "Name" }));
  expect(titles()).toEqual(["Alpha", "Beta", "Zebra"]);
  fireEvent.keyDown(current, { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "All" })).toHaveAttribute("aria-selected", "true");
  // Only the first folder starts open.
  expect(titles()).toEqual(["Alpha", "Beta", "Zebra"]);
  fireEvent.click(screen.getByRole("button", { name: /^app\/b\/app/, expanded: false }));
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

it("opens the draft sidebar with the selected agent's configured MCP servers", async () => {
  listMcp.mockResolvedValueOnce([
    { id: "one", name: "Shared MCP", enabled: true },
    { id: "two", name: "Claude MCP", enabled: false, agents: ["claude"] },
    { id: "three", name: "Codex MCP", enabled: true, agents: ["codex"] },
  ]);
  render(<HomeEditor />);
  const toggle = screen.getByRole("button", { name: "Toggle Chat Sidebar" });
  expect(screen.queryByRole("button", { name: "Toggle Sessions Sidebar" })).not.toBeInTheDocument();
  expect(listMcp).not.toHaveBeenCalled();
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(toggle);
  const sidebar = within(screen.getByRole("complementary", { name: "Chat sidebar" }));
  expect(sidebar.getByText("Start a task to see its changed files.")).toBeVisible();
  expect(await sidebar.findByText("Shared MCP")).toBeVisible();
  expect(sidebar.getByText("Claude MCP").closest("li")).toHaveTextContent("Disabled");
  expect(sidebar.queryByText("Codex MCP")).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("complementary", { name: "Chat sidebar" })).not.toBeInTheDocument();
  expect(useAgents.getState().composers.get(HOME)?.text).toBe("Draft");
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
  await screen.findByRole("tabpanel");
  fireEvent.click(screen.getByTitle("Beta"));
  expect(sessionRows()[0]).toHaveAttribute("title", "Beta");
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
  useAgents.setState({ limitReported: new Map([["new", Date.now()], ["private", Date.now()]]), limits: new Map([
    ["new", [{ window: "five_hour", usedPercent: 23, resetsMs: null }]],
    ["private", [{ window: "seven_day", usedPercent: 77, resetsMs: null }]],
  ]) });
  render(<HomeEditor />);
  await screen.findByText("5H");
  expect(screen.getByText("7D")).toBeVisible();
  expect(await screen.findByText("23%")).toBeVisible();
  expect(screen.queryByText("77%")).toBeNull();
  act(() => useAgents.setState((s) => ({ draft: { ...s.draft, profileId: "work", profileBindingKey: "work-1" } })));
  expect(screen.getByText("77%")).toBeVisible();
  expect(screen.queryByText("23%")).toBeNull();
});

it("does not reuse old history or quota after an alias rebind, even before the user switches", async () => {
  useAgents.setState((s) => ({
    draft: { ...s.draft, profileId: "work", profileBindingKey: "work-1" },
    limits: new Map([["private", [{ window: "five_hour", usedPercent: 33, resetsMs: null }]]]),
    limitReported: new Map([["private", Date.now()]]),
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
  expect(sessionRows().map((button) => button.getAttribute("title"))).toEqual(["Alpha", "Beta", "Zebra"]);
});

it("lists confirmed missing agents separately without disabling More agents", () => {
  const providers = agentProviders();
  const rows = providerOptions(providers, tx, (id) => id);
  expect(rows.find((option) => option.value === "copilot")?.disabled).toBe(true);
  expect(rows.find((option) => option.value === "claude")?.disabled).toBeUndefined();
  expect(rows.find((option) => option.value === ADD_AGENT)?.disabled).toBeUndefined();
});

it("keeps a missing restored provider parked and skips its disabled option", async () => {
  useAgents.setState((s) => ({ draft: { ...s.draft, provider: "copilot" } }));
  render(<HomeEditor />);
  const picker = await screen.findByRole("button", { name: "Agent" });
  await waitFor(() => expect(picker).toHaveTextContent("GitHub Copilot"));
  expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
  fireEvent.click(picker);
  const list = await screen.findByRole("listbox", { name: "Agent" });
  // The restored missing item must not be the active keyboard choice.
  fireEvent.keyDown(list, { key: "Enter" });
  await waitFor(() => expect(useAgents.getState().draft.provider).toBe("claude"));
  expect(useAgents.getState().composers.get(HOME)?.text).toBe("Draft");
  expect(create).not.toHaveBeenCalled();
});

const codexDraftOption = (id: string, name: string, value: string, label: string) => ({
  id, name, category: id, current: null, via: "option",
  values: [{ value, name: label, description: null }],
});

it("selects Claude's own Auto mode for a new wrapper chat, and names the unset row after the agent", async () => {
  const mode = codexDraftOption("mode", "Mode", "plan", "Plan");
  agentProbe.mockImplementation((provider: string) => provider === "claude" ? {
    provider, name: "Claude Code", version: "fixture", protocol: "native", error: null,
    draftConfig: [{ ...mode, values: [...mode.values, { value: "auto", name: "Auto", description: null }] }],
  } : null);
  useAgents.setState((s) => ({
    draft: { ...s.draft, provider: "claude" },
    composers: new Map([[HOME, { text: "", files: [], images: [] }]]),
  }));
  render(<HomeEditor />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Mode" })).toHaveTextContent(/^Auto$/));
  // Give the virtual list a measured viewport; jsdom has no layout.
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(144);
  try {
    fireEvent.click(screen.getByRole("button", { name: "Mode" }));
    const list = await screen.findByRole("listbox", { name: "Mode" });
    // One Auto: the agent's own choice, with no separate unset row beside it.
    expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual(["Plan", "Auto"]);
  } finally {
    height.mockRestore();
  }
});

it("names the unset row after the agent when Auto isn't offered", async () => {
  agentProbe.mockImplementation((provider: string) => provider === "claude" ? {
    provider, name: "Claude Code", version: "fixture", protocol: "native", error: null,
    draftConfig: [codexDraftOption("mode", "Mode", "plan", "Plan")],
  } : null);
  useAgents.setState((s) => ({
    draft: { ...s.draft, provider: "claude" },
    composers: new Map([[HOME, { text: "", files: [], images: [] }]]),
  }));
  render(<HomeEditor />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Mode" })).toHaveTextContent(/default$/));
  expect(screen.getByRole("button", { name: "Mode" })).not.toHaveTextContent("Provider Default");
});

it("shows model and mode from a no-session probe and submits only explicitly opted-in settings", async () => {
  agentProbe.mockImplementation((provider: string) => provider === "codex" ? {
    provider, name: "Codex", version: "fixture", protocol: "native", error: null,
    draftConfig: [codexDraftOption("model", "Model", "fixture-model", "Fixture model"),
      codexDraftOption("mode", "Mode", "read-only", "Read Only")],
  } : null);
  useAgents.setState((s) => ({
    draft: { ...s.draft, provider: "codex" },
    composers: new Map([[HOME, { text: "", files: [], images: [] }]]),
  }));
  render(<HomeEditor />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Model" })).toBeEnabled());
  const model = screen.getByRole("button", { name: "Model" });
  expect(model).toHaveTextContent("Codex default");
  expect(screen.getByRole("button", { name: "Mode" })).toHaveTextContent("Codex default");
  expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
  expect(agentProbe).toHaveBeenCalledWith("codex", false);
  expect(create).not.toHaveBeenCalled();

  fireEvent.click(model);
  const search = await screen.findByPlaceholderText("Search…");
  fireEvent.change(search, { target: { value: "Fixture model" } });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(useAgents.getState().draft.config.model).toBe("fixture-model");
  act(() => useAgents.setState({ composers: new Map([[HOME, { text: "Continue", files: [], images: [] }]]) }));
  create.mockReturnValueOnce(task("fresh", "Continue", "/a/app", 800, { provider: "codex" }));
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(create.mock.calls[0]?.[0].config).toEqual([{ id: "model", value: "fixture-model" }]);
});

it("never shows a late default-probe model for a replacement profile", async () => {
  let settle: (metadata: unknown) => void = () => {};
  agentProbe.mockReturnValue(new Promise((resolve) => { settle = resolve; }));
  render(<HomeEditor />);
  await waitFor(() => expect(agentProbe).toHaveBeenCalledWith("claude", false));
  act(() => useAgents.setState((s) => ({ draft: { ...s.draft, profileId: "work", profileBindingKey: "work-1" } })));
  await act(async () => settle({ provider: "claude", draftConfig: [codexDraftOption("model", "Model", "old-default", "Default model")] }));
  const model = screen.getByRole("button", { name: "Model" });
  expect(model).toHaveTextContent(/^Claude.* default$/);
  expect(model).toBeDisabled();
  expect(create).not.toHaveBeenCalled();
});

it("shows verified default history when Windows saved the same folder with different separators and case", async () => {
  const root = "D:/Example/Project";
  useProject.setState({ project: { name: "Scoped", root, trusted: true, isGit: false } as ProjectInfo });
  useAgents.setState({
    draft: savedDraft({ projectRoot: root, provider: "claude" }),
    composers: new Map([[HOME, { text: "", files: [], images: [] }]]),
    tasks: new Map([
      ["older", task("older", "Older saved session", "d:\\Example\\Project\\", 100)],
      ["private", task("private", "Private route", root, 200, { profileId: "work", profileBindingKey: "work-1" })],
      ["foreign", task("foreign", "Outside workspace", "D:/Example/Project-extra", 300)],
      ["lower-case", task("lower-case", "Different case-sensitive folder", "D:/Example/project", 300)],
    ]),
  });
  render(<HomeEditor />);
  const row = await screen.findByTitle("Older saved session");
  expect(screen.queryByTitle("Private route")).toBeNull();
  expect(screen.queryByTitle("Outside workspace")).toBeNull();
  expect(screen.queryByTitle("Different case-sensitive folder")).toBeNull();
  fireEvent.click(row);
  expect(openInput).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ task: "older" }) }), { focus: true });
  expect(create).not.toHaveBeenCalled();
});

it("lets an empty draft select its verified profile before starting", async () => {
  useAgents.setState({ composers: new Map([[HOME, { text: "", files: [], images: [] }]]) });
  render(<HomeEditor />);
  fireEvent.click(await screen.findByRole("button", { name: "Chat profile" }));
  const list = await screen.findByRole("listbox", { name: "Chat profile" });
  fireEvent.keyDown(list, { key: "End" });
  fireEvent.keyDown(list, { key: "Enter" });
  await waitFor(() => expect(useAgents.getState().draft.profileBindingKey).toBe("work-1"));
  expect(confirm).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
  create.mockReturnValueOnce(task("fresh", "Continue", "/a/app", 800, { profileId: "work", profileBindingKey: "work-1" }));
  act(() => useAgents.setState({ composers: new Map([[HOME, { text: "Continue", files: [], images: [] }]]) }));
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(create.mock.calls[0]?.slice(1)).toEqual(["work", "work-1"]);
});

it("does not borrow the window root's model catalog for a different workspace member", async () => {
  useAgents.setState((s) => ({ draft: { ...s.draft, provider: "codex", projectRoot: "/b/app" } }));
  agentProbe.mockReturnValue({
    provider: "codex", defaultProfileVerified: true,
    draftConfig: [codexDraftOption("model", "Model", "window-root", "Window root model")],
  });
  render(<HomeEditor />);
  await screen.findByRole("tab", { name: "Current folder" });
  const model = screen.getByRole("button", { name: "Model" });
  expect(model).toBeDisabled();
  expect(model).toHaveTextContent("Codex default");
  expect(agentProbe).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

it("hides default quota during a same-command provider account refresh", async () => {
  const previous = agentProviders();
  useAgents.setState({
    providers: previous,
    limits: new Map([["new", [{ window: "five_hour", usedPercent: 31, resetsMs: null }]]]),
    limitReported: new Map([["new", Date.now()]]),
  });
  render(<HomeEditor />);
  expect(await screen.findByText("31%")).toBeVisible();

  let finishRefresh: (result: typeof previous) => void = () => {};
  agentProviders.mockReturnValueOnce(new Promise((resolve) => { finishRefresh = resolve; }));
  agentProbe.mockImplementation((provider: string) => ({ provider, defaultProfileVerified: false }));
  fireEvent(window, new Event("focus"));
  expect(screen.queryByText("31%")).toBeNull();
  const replacement = previous.map((profile: { id: string }) =>
    profile.id === "claude" ? { ...profile, env: { CLAUDE_CONFIG_DIR: "/fixture/other" } } : profile);
  await act(async () => finishRefresh(replacement));
  await waitFor(() => expect(useAgents.getState().providers).toBe(replacement));
  await waitFor(() => expect(agentProbe.mock.calls.length).toBeGreaterThan(1));
  expect(screen.queryByText("31%")).toBeNull();
  expect(create).not.toHaveBeenCalled();
});

it("opens a terminal at the selected draft project without starting a conversation", async () => {
  const start = vi.fn();
  window.addEventListener("omniterm:new-session", start);
  try {
    render(<HomeEditor />);
    await screen.findByRole("tabpanel");
    act(() => useAgents.setState((s) => ({ draft: { ...s.draft, projectRoot: "/b/app" } })));
    fireEvent.click(screen.getByRole("button", { name: "Open Terminal Here" }));
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(start.mock.calls[0]![0].detail).toEqual({ cwd: "/b/app" });
    act(() => useProject.setState((s) => ({ project: { ...s.project!, trusted: false } })));
    expect(screen.getByRole("button", { name: "Open Terminal Here" })).toBeDisabled();
    expect(create).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("omniterm:new-session", start);
  }
});

it.each(["provider", "profile binding", "folder"] as const)("cancels an effort drag when the draft changes %s without changing the supported levels", async (context) => {
  const model = { ...codexDraftOption("model", "Model", "same-model", "Shared model"), current: "same-model" };
  const thought = {
    id: "effort", name: "Effort", category: "thought_level", current: "low", via: "option",
    values: ["low", "high"].map((value) => ({ value, name: value, description: null })),
  };
  const catalog = ["fixture-a", "fixture-b"].map((id) => ({
    id, name: id, command: id, installed: true, config: [model], commands: [],
    thoughtLevels: { "same-model": [thought] }, source: { kind: "builtin" },
  }));
  agentProviders.mockReturnValue(catalog);
  profiles.mockReturnValue(["binding-1", "binding-2"].map((profileBindingKey) => ({
    agent: "fixture-a", profileId: "work", displayName: "Work", profileBindingKey,
  })));
  useAgents.setState((s) => ({
    draft: { ...s.draft, provider: "fixture-a", profileId: "work", profileBindingKey: "binding-1" },
  }));
  render(<HomeEditor docked />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Model" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  const slider = await screen.findByRole<HTMLInputElement>("slider", { name: "Effort" });
  slider.getBoundingClientRect = () => new DOMRect(0, 0, 150, 24);
  slider.setPointerCapture = vi.fn();
  const gesture = (element: HTMLElement, type: string) => {
    const event = new MouseEvent(type, { clientX: 145, button: 0, bubbles: true, cancelable: true });
    Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
    fireEvent(element, event);
  };
  gesture(slider, "pointerdown");
  expect(slider).toHaveAttribute("aria-valuetext", "high");
  const changes = context === "provider" ? { provider: "fixture-b", profileId: null, profileBindingKey: null }
    : context === "profile binding" ? { profileBindingKey: "binding-2" }
    : { projectRoot: "/b/app" };
  act(() => useAgents.setState((s) => ({ draft: { ...s.draft, ...changes } })));
  expect(screen.queryByRole("slider", { name: "Effort" })).toBeNull();
  gesture(slider, "pointerup");
  fireEvent.click(screen.getByRole("button", { name: "Model" }));
  const next = await screen.findByRole<HTMLInputElement>("slider", { name: "Effort" });
  expect(next).toHaveAttribute("aria-valuetext", "low");
  gesture(next, "pointerup");
  expect(useAgents.getState().draft.thoughtLevels ?? {}).toEqual({});
  fireEvent.click(screen.getByRole("button", { name: "high" }));
  expect(useAgents.getState().draft.thoughtLevels).toEqual({ "same-model": { effort: "high" } });
});

it("creates a local Claude profile from Home without starting a task or bypassing draft confirmation", async () => {
  creator.desktop = true;
  const fresh = { agent: "claude", profileId: "claude-local", profileBindingKey: "binding", displayName: "claude-local" };
  creator.make.mockResolvedValueOnce(fresh);
  creator.refresh.mockImplementationOnce(() => profiles.mockReturnValue([fresh]));
  confirm.mockResolvedValueOnce(true);
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
  try {
    const { rerender } = render(<HomeEditor />);
    fireEvent.click(await screen.findByRole("button", { name: "Chat profile" }));
    fireEvent.click(await screen.findByRole("option", { name: "Create Claude profile…" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Profile name" }), { target: { value: "local" } });
    fireEvent.click(screen.getByRole("button", { name: "Create profile" }));
    expect(creator.make).toHaveBeenCalledExactlyOnceWith("local", null, null);
    const use = await screen.findByRole("button", { name: "Use profile" });
    expect(useAgents.getState().draft.profileId ?? null).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
    rerender(<HomeEditor />);
    await waitFor(() => expect(use).toBeEnabled());
    fireEvent.click(use);
    await waitFor(() => expect(useAgents.getState().draft).toMatchObject({ profileId: "claude-local", profileBindingKey: "binding" }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(useAgents.getState().composers.get(HOME)?.text).toBe("Draft");
    expect(create).not.toHaveBeenCalled();
  } finally {
    height.mockRestore();
    creator.desktop = false;
  }
});
