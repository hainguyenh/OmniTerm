// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChildConversation } from "../ChildConversation";

afterEach(cleanup);

describe("subagent chat is opt-in per child", () => {
  it("targets the selected child only, resetting input on navigation", async () => {
    const props = { taskId: "task", childId: "child1", unavailable: null, send: vi.fn().mockResolvedValue(null) };
    const { rerender } = render(<ChildConversation {...props} />);
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Only for child one" } });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", shiftKey: true });
    expect(props.send).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue(""));
    expect(props.send).toHaveBeenCalledWith("task", "child1", "Only for child one");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Private draft" } });
    rerender(<ChildConversation {...props} childId="child2" />);
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("switch"));
    expect(screen.getByRole("textbox")).toHaveValue("");
    rerender(<ChildConversation {...props} childId="child2" unavailable="Inactive" />);
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(props.send).toHaveBeenCalledTimes(1);
  });

  it("preserves unsent messages and never falls back to the parent", async () => {
    const send = vi.fn().mockRejectedValue(new Error("Thread stopped"));
    render(<ChildConversation taskId="task" childId="child" unavailable={null} send={send} />);
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Review" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Thread stopped");
    expect(screen.getByRole("textbox")).toHaveValue("Review");
    expect(send).toHaveBeenCalledTimes(1);
  });
});
