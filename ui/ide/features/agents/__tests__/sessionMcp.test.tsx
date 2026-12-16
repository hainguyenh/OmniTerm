// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AgentTask } from "@/bindings";
import { SessionMcp } from "../SessionMcp";

const { setTaskConfig } = vi.hoisted(() => ({ setTaskConfig: vi.fn() }));
vi.mock("../store", () => ({ setTaskConfig }));
vi.mock("@/ui", () => ({ T: ({ children }: { children: string }) => children }));

const task = (overrides: Partial<AgentTask> = {}): AgentTask =>
  ({ id: "session-1", config: [], ...overrides }) as AgentTask;

describe("Session MCP", () => {
  it("labels supplied servers without claiming they are connected", () => {
    render(<SessionMcp task={task({ sessionMcpServers: ["One MCP server"] })} />);
    fireEvent.click(screen.getByText("MCP"));
    expect(screen.getByText("One MCP server")).toBeVisible();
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
