// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectInfo } from "@/bindings";
import { ChangesDivider, taskFolderName } from "../SessionInspection";

vi.mock("@/platform/i18n", () => ({ useTx: () => (text: string) => text }));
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
});
