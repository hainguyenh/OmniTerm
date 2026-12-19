// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentTask, GlobalMcpServer, LiveMcpServer } from "@/bindings";
import { SessionMcp } from "../SessionMcp";

const { listGlobal, listLive, setLive } = vi.hoisted(() => ({
  listGlobal: vi.fn<(task: string) => Promise<GlobalMcpServer[] | null>>(async () => []),
  listLive: vi.fn<(task: string) => Promise<LiveMcpServer[] | null>>(async () => null),
  setLive: vi.fn<(task: string, name: string, enabled: boolean) => Promise<LiveMcpServer[]>>(),
}));
vi.mock("@/platform/ipc", () => ({
  call: async (payload: unknown) => payload,
  commands: { agentGlobalMcp: listGlobal, agentLiveMcp: listLive, agentSetLiveMcp: setLive },
}));

const { setTaskConfig } = vi.hoisted(() => ({ setTaskConfig: vi.fn() }));
vi.mock("../store", () => ({ setTaskConfig }));
vi.mock("@/ui", () => ({
  T: ({ children }: { children: string }) => children,
  selectableText: "selectable",
  IconButton: ({ title, ...rest }: { title: string } & Record<string, unknown>) => (
    <button type="button" aria-label={title} {...rest} />
  ),
  Popup: ({ open, children, "aria-label": label }: { open: boolean; children: React.ReactNode; "aria-label": string }) =>
    open ? <div role="dialog" aria-label={label}>{children}</div> : null,
  Toggle: ({ checked, onChange, disabled, ...aria }: {
    checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; "aria-label": string;
  }) => (
    <button type="button" role="switch" aria-checked={checked} aria-label={aria["aria-label"]} disabled={disabled}
      onClick={() => onChange(!checked)} />
  ),
}));

const task = (overrides: Partial<AgentTask> = {}): AgentTask =>
  ({ id: "session-1", config: [], ...overrides }) as AgentTask;

beforeEach(() => {
  listGlobal.mockReset().mockResolvedValue([]);
  listLive.mockReset().mockResolvedValue(null);
  setLive.mockReset();
});

describe("Session MCP", () => {
  it("requests global names only for the open task and distinguishes duplicates and disabled entries", async () => {
    listGlobal.mockResolvedValueOnce([
      { name: "shared", disabled: false },
      { name: "offline", disabled: true },
      { name: "personal", disabled: false },
    ]);
    render(<SessionMcp task={task({ id: "work", sessionMcpServers: ["shared"] })} />);
    expect(await screen.findByText("personal")).toBeVisible();
    expect(listGlobal).toHaveBeenCalledWith("work");
    expect(screen.getByText("offline").closest("li")).toHaveTextContent("Disabled");
    expect(screen.getByText("shared").closest("li")).toHaveTextContent("Also in global config");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("discards an older session's response and reloads when the sidebar remounts", async () => {
    let finish!: (rows: GlobalMcpServer[]) => void;
    listGlobal.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce([{ name: "current", disabled: false }])
      .mockResolvedValueOnce([]);
    const { rerender, unmount } = render(<SessionMcp task={task({ id: "old" })} />);
    await waitFor(() => expect(listGlobal).toHaveBeenCalledWith("old"));
    rerender(<SessionMcp task={task({ id: "next" })} />);
    expect(await screen.findByText("current")).toBeVisible();
    await act(async () => finish([{ name: "stale", disabled: false }]));
    expect(screen.queryByText("stale")).not.toBeInTheDocument();
    unmount();
    render(<SessionMcp task={task({ id: "next" })} />);
    expect(await screen.findByText(/None configured/)).toBeVisible();
  });

  it("does not reveal private errors or hide existing server names on a failed read", async () => {
    listGlobal.mockRejectedValueOnce(new Error("private path and secret"));
    render(<SessionMcp task={task({ sessionMcpServers: ["live"] })} />);
    expect(await screen.findByText(/Couldn’t read/)).toBeVisible();
    expect(screen.getByText("live")).toBeVisible();
    expect(screen.queryByText(/private path/)).not.toBeInTheDocument();
  });

  it("does not present an unknown provider as an empty config", async () => {
    listGlobal.mockResolvedValueOnce(null);
    render(<SessionMcp task={task({})} />);
    expect(await screen.findByText(/Unavailable for this profile/)).toBeVisible();
    expect(screen.queryByText(/None configured/)).not.toBeInTheDocument();
  });

  it("labels supplied servers without claiming they are connected", async () => {
    render(<SessionMcp task={task({ sessionMcpServers: ["One MCP server"] })} />);
    expect(await screen.findByText("One MCP server")).toBeVisible();
    // Explanations stay behind the info button so the list itself stays short.
    expect(screen.queryByText(/does not report connection health/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "About Session MCP servers" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(/does not report connection health/);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("keeps an option change pending across a close and surfaces a rejection", async () => {
    let reject!: (error: Error) => void;
    setTaskConfig.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    const session = task({ config: [{
      id: "mcp-toggle", name: "Server", description: null, current: "off", category: "mcp", via: "option",
      values: [{ value: "off", name: "Off", description: null }, { value: "on", name: "On", description: null }],
    }] });
    const { rerender } = render(<SessionMcp task={session} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Server" }), { target: { value: "on" } });
    expect(setTaskConfig).toHaveBeenCalledWith("session-1", "mcp-toggle", "on");
    rerender(<SessionMcp task={session} open={false} />);
    rerender(<SessionMcp task={session} />);
    expect(screen.getByRole("combobox", { name: "Server" })).toBeDisabled();
    await act(async () => reject(new Error("private error")));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t change/i));
    expect(screen.queryByText("private error")).not.toBeInTheDocument();
  });

  it("lists the servers the running agent loaded and turns one off and on", async () => {
    listLive.mockResolvedValueOnce([
      { name: "github", status: "connected", scope: "user" },
      { name: "omniterm-db", status: "disabled", scope: "dynamic" },
    ]);
    setLive.mockResolvedValueOnce([
      { name: "github", status: "disabled", scope: "user" },
      { name: "omniterm-db", status: "disabled", scope: "dynamic" },
    ]);
    render(<SessionMcp task={task({ id: "live", status: "ready", capabilities: { liveMcp: true } })} />);
    const github = await screen.findByRole("switch", { name: "github" });
    expect(listLive).toHaveBeenCalledWith("live");
    expect(github).toHaveAttribute("aria-checked", "true");
    expect(github.closest("li")).toHaveTextContent("Connected");
    expect(screen.getByRole("switch", { name: "omniterm-db" })).toHaveAttribute("aria-checked", "false");
    // The live list replaces the read-only global inventory.
    expect(listGlobal).not.toHaveBeenCalled();
    fireEvent.click(github);
    expect(setLive).toHaveBeenCalledWith("live", "github", false);
    await waitFor(() => expect(screen.getByRole("switch", { name: "github" })).toHaveAttribute("aria-checked", "false"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reports a server that failed to turn on and shows what the agent recorded", async () => {
    listLive.mockResolvedValueOnce([{ name: "flaky", status: "disabled" }])
      .mockResolvedValueOnce([{ name: "flaky", status: "failed" }]);
    setLive.mockRejectedValueOnce(new Error("private connection detail"));
    render(<SessionMcp task={task({ status: "ready", capabilities: { liveMcp: true } })} />);
    fireEvent.click(await screen.findByRole("switch", { name: "flaky" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("flaky");
    await waitFor(() => expect(screen.getByText("flaky").closest("li")).toHaveTextContent("Failed"));
    expect(screen.queryByText(/private connection/)).not.toBeInTheDocument();
  });

  it("asks a Claude chat that isn't connected yet, so a reopened chat still gets switches", async () => {
    listLive.mockResolvedValueOnce([{ name: "github", status: "connected" }]);
    render(<SessionMcp task={task({ id: "reopened", provider: "claude", status: "ready" })} />);
    expect(await screen.findByRole("switch", { name: "github" })).toBeVisible();
    expect(listLive).toHaveBeenCalledWith("reopened");
  });

  it("never connects an archived Claude chat", async () => {
    render(<SessionMcp task={task({ provider: "claude", status: "archived" })} />);
    expect(await screen.findByText(/None configured/)).toBeVisible();
    expect(listLive).not.toHaveBeenCalled();
  });

  it("falls back to the configured names when the agent isn't running", async () => {
    listLive.mockResolvedValueOnce(null);
    render(<SessionMcp task={task({ status: "ready", capabilities: { liveMcp: true }, sessionMcpServers: ["shared"] })} />);
    expect(await screen.findByText("shared")).toBeVisible();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("renders the pane's collapse control in its header and lets the user select the list", () => {
    render(<SessionMcp task={task({})} toggle={<button type="button">Collapse</button>} />);
    expect(screen.getByRole("button", { name: "Collapse" }).nextElementSibling).toHaveTextContent("Session MCP servers");
    expect(screen.getByText(/Agent global config/).closest(".selectable")).not.toBeNull();
  });
});
