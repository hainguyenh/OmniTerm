// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AgentTask, GlobalMcpServer } from "@/bindings";
import { SessionMcp } from "../SessionMcp";

const listGlobal = vi.hoisted(() => vi.fn<(task: string) => Promise<GlobalMcpServer[] | null>>(async () => []));
vi.mock("@/platform/ipc", () => ({
  call: async (payload: unknown) => payload,
  commands: { agentGlobalMcp: listGlobal },
}));

const { setTaskConfig } = vi.hoisted(() => ({ setTaskConfig: vi.fn() }));
vi.mock("../store", () => ({ setTaskConfig }));
vi.mock("@/ui", () => ({ T: ({ children }: { children: string }) => children }));

const task = (overrides: Partial<AgentTask> = {}): AgentTask =>
  ({ id: "session-1", config: [], ...overrides }) as AgentTask;

describe("Session MCP", () => {
  it("requests global names only for the open task and distinguishes duplicates and disabled entries", async () => {
    listGlobal.mockResolvedValueOnce([
      { name: "shared", disabled: false },
      { name: "offline", disabled: true },
      { name: "personal", disabled: false },
    ]);
    render(<SessionMcp task={task({ id: "work", sessionMcpServers: ["shared"] })} />);
    expect(listGlobal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("MCP"));
    expect(await screen.findByText("personal")).toBeVisible();
    expect(listGlobal).toHaveBeenCalledWith("work");
    expect(screen.getByText("offline").closest("li")).toHaveTextContent("Disabled");
    expect(screen.getByText("shared").closest("li")).toHaveTextContent("Also in global config");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("discards an older session's response and reloads after closing", async () => {
    let finish!: (rows: GlobalMcpServer[]) => void;
    listGlobal.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce([{ name: "current", disabled: false }])
      .mockResolvedValueOnce([]);
    const { rerender } = render(<SessionMcp task={task({ id: "old" })} />);
    fireEvent.click(screen.getByText("MCP"));
    await waitFor(() => expect(listGlobal).toHaveBeenCalledWith("old"));
    rerender(<SessionMcp task={task({ id: "next" })} />);
    fireEvent.click(screen.getByText("MCP"));
    expect(await screen.findByText("current")).toBeVisible();
    await act(async () => finish([{ name: "stale", disabled: false }]));
    expect(screen.queryByText("stale")).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByText("MCP"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByText("current")).not.toBeInTheDocument());
    fireEvent.click(screen.getByText("MCP"));
    expect(await screen.findByText(/No global MCP servers/)).toBeVisible();
  });

  it("does not reveal private errors or hide existing server names on a failed read", async () => {
    listGlobal.mockRejectedValueOnce(new Error("private path and secret"));
    render(<SessionMcp task={task({ sessionMcpServers: ["live"] })} />);
    fireEvent.click(screen.getByText("MCP"));
    expect(await screen.findByText(/Couldn’t read/)).toBeVisible();
    expect(screen.getByText("live")).toBeVisible();
    expect(screen.queryByText(/private path/)).not.toBeInTheDocument();
  });

  it("does not present an unknown provider as an empty config", async () => {
    listGlobal.mockResolvedValueOnce(null);
    render(<SessionMcp task={task({})} />);
    fireEvent.click(screen.getByText("MCP"));
    expect(await screen.findByText(/unavailable for this profile/)).toBeVisible();
    expect(screen.queryByText(/No global MCP servers/)).not.toBeInTheDocument();
  });

  it("labels supplied servers without claiming they are connected", async () => {
    render(<SessionMcp task={task({ sessionMcpServers: ["One MCP server"] })} />);
    fireEvent.click(screen.getByText("MCP"));
    expect(await screen.findByText("One MCP server")).toBeVisible();
    expect(screen.getByText(/does not report connection health/)).toBeVisible();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("uses the selected session and surfaces a rejected option change", async () => {
    setTaskConfig.mockRejectedValueOnce(new Error("private error"));
    render(<SessionMcp task={task({ config: [{
      id: "mcp-toggle", name: "Server", description: null, current: "off", category: "mcp", via: "option",
      values: [{ value: "off", name: "Off", description: null }, { value: "on", name: "On", description: null }],
    }] })} />);
    fireEvent.click(screen.getByText("MCP"));
    fireEvent.change(screen.getByRole("combobox", { name: "Server" }), { target: { value: "on" } });
    expect(setTaskConfig).toHaveBeenCalledWith("session-1", "mcp-toggle", "on");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t change/i));
    expect(screen.queryByText("private error")).not.toBeInTheDocument();
  });
});
