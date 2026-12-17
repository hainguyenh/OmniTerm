// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { AgentBackgroundTask, AgentEntry, ProjectInfo } from "@/bindings";
import { ChangesDivider, RunDetails, taskFolderName } from "../SessionInspection";

vi.mock("@/platform/i18n", () => ({ useTx: () => (text: string) => text }));
vi.mock("@/ui", () => ({ Dialog: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
afterEach(cleanup);

describe("wrapper session inspection", () => {
  it("prefers the task's own project, never the workspace state folder", () => {
    const project = { root: "/state/ws_675", workspace: { projects: ["D:/A", "D:/B"] } } as ProjectInfo;
    const task = { projectRoot: project.root, cwd: "D:/B/src" };
    expect(taskFolderName(task, project)).toBe("B");
    expect(taskFolderName({ ...task, projectRoot: "D:/A" }, project)).toBe("A");
    expect(taskFolderName({ ...task, cwd: project.root }, project)).toBeNull();
    project.workspace!.projects = ["D:/B"];
    expect(taskFolderName({ ...task, cwd: project.root }, project)).toBe("B");
  });
  it("resizes from the left edge and preserves conversation space", () => {
    render(<div><aside><ChangesDivider /></aside></div>);
    const handle = screen.getByRole("separator");
    const pane = handle.parentElement!;
    Object.defineProperty(pane.parentElement, "clientWidth", { value: 700 });
    Object.defineProperty(pane, "clientWidth", { value: 280 });
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(pane.style.getPropertyValue("--changes-width")).toBe("296px");
    Object.defineProperty(handle, "setPointerCapture", { value: vi.fn() });
    Object.defineProperty(handle, "hasPointerCapture", { value: () => true });
    vi.spyOn(pane, "getBoundingClientRect").mockReturnValue({ width: 280 } as DOMRect);
    const fire = (name: string, x: number) => {
      const event = new MouseEvent(name, { bubbles: true, clientX: x });
      Object.defineProperty(event, "isPrimary", { value: true });
      fireEvent(handle, event);
    };
    fire("pointerdown", 400);
    fire("pointermove", 340);
    expect(pane.style.getPropertyValue("--changes-width")).toBe("340px");
    fire("pointermove", 0);
    expect(pane.style.getPropertyValue("--changes-width")).toBe("440px");
  });
  it("shows only the selected run's command and output and tracks when it disappears", () => {
    const selected: AgentBackgroundTask = { id: "run", kind: "local_bash", toolUseId: "a",
      command: "pnpm test", description: "Run all tests", startedMs: null };
    const entries = ["a", "b"].map((id) => ({ type: "tool", id, kind: "execute",
      output: "result " + id, title: "test", status: "completed", diffs: [], locations: [] } as AgentEntry));
    const props = { selected, entries, close: vi.fn() };
    const { rerender } = render(<RunDetails {...props} running={[selected]} />);
    expect(screen.getByRole("status").textContent).toBe("Running");
    expect(screen.getByText("pnpm test")).toBeTruthy();
    expect(screen.getByText("result a")).toBeTruthy();
    expect(screen.queryByText("result b")).toBeNull();
    rerender(<RunDetails {...props} running={[]} />);
    expect(screen.getByRole("status").textContent).toBe("No longer running");
    expect(props.close).not.toHaveBeenCalled();
  });
});
