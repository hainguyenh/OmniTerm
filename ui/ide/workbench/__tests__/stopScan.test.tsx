/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { commands, emitLocalIdeEvent, type IdeEvent } from "@/platform/ipc";
import { registerStatusItem, useStatusInfo } from "../contributions";
import { BackgroundTasksHost, showBackgroundTasks, StatusBar, TaskStatus } from "../StatusBar";
import { installTaskEvents, upsertTask, useTasks } from "../tasks";

type Task = Extract<IdeEvent, { type: "task" }>;
function progress(id: number, update: Partial<Task> = {}) {
  emitLocalIdeEvent({
    type: "task",
    id,
    title: "Indexing",
    message: "Scanning files…",
    fraction: null,
    done: false,
    cancellable: true,
    ...update,
  });
}

function startScan(id: number) {
  emitLocalIdeEvent({ type: "indexState", indexing: true, task: id, files: 17, symbols: 4 });
  progress(id);
}

function endScan(id: number) {
  progress(id, { done: true, cancellable: false, message: null });
  emitLocalIdeEvent({ type: "indexState", indexing: false, task: null, files: 30, symbols: 10 });
}

const stopButton = () => screen.getByRole("button", { name: "Stop Scan" });

describe("Stop Scan", () => {
  const disposers: Array<() => void> = [];
  beforeEach(() => {
    disposers.push(
      installTaskEvents(),
      registerStatusItem({ id: "workbench.tasks", align: "right", priority: 0, component: TaskStatus }),
    );
  });
  afterEach(() => {
    cleanup();
    disposers.splice(0).forEach((dispose) => dispose());
    useTasks.setState({ tasks: [], indexing: null });
    useStatusInfo.setState({ text: null });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("stops only the worker's numeric task, immediately, even with other tasks running", () => {
    const cancel = vi.spyOn(commands, "cancelTask").mockResolvedValue(true);
    const unrelated = vi.fn();
    render(<StatusBar />);
    act(() => startScan(31));
    expect(stopButton()).toBeEnabled();
    act(() => {
      upsertTask({ id: "build", title: "Build", message: null, fraction: null, done: false, cancel: unrelated });
    });
    expect(useTasks.getState().tasks.map((t) => t.id)).toEqual([31, "build"]);
    expect(screen.getByRole("button", { name: "Background tasks: Indexing" }).dataset.tooltip).toContain("17 files");
    fireEvent.click(stopButton());
    act(() => progress(31, { message: "20 / 100 files", fraction: 0.2 }));
    const stopping = screen.getByRole("button", { name: "Stopping…" });
    expect(stopping).toBeDisabled();
    fireEvent.click(stopping);
    expect(cancel.mock.calls).toEqual([[31]]);
    expect(unrelated).not.toHaveBeenCalled();
    act(() => endScan(31));
    expect(screen.queryByText("Stopping…")).toBeNull();
    expect(useTasks.getState().tasks.map((t) => t.id)).toEqual(["build"]);
  });

  it("keeps a single Stop Scan in the popup during parsing, even with the status bar hidden", async () => {
    const cancel = vi.spyOn(commands, "cancelTask").mockResolvedValue(true);
    startScan(32);
    progress(32, { message: "20 / 100 files", fraction: 0.2 });
    render(<BackgroundTasksHost />);
    act(() => showBackgroundTasks());
    const popup = await screen.findByRole("dialog", { name: "Background tasks" });
    fireEvent.click(within(popup).getByRole("button", { name: "Stop Scan" }));
    expect(cancel.mock.calls).toEqual([[32]]);
    fireEvent.keyDown(document, { key: "Escape" });
  });

  it("does not offer Stop Scan for an unrelated task with the same title and message", () => {
    vi.useFakeTimers();
    const cancel = vi.spyOn(commands, "cancelTask").mockResolvedValue(true);
    render(<StatusBar />);
    act(() => {
      startScan(30);
      progress(33);
      vi.advanceTimersByTime(501);
    });
    fireEvent.click(stopButton());
    expect(cancel.mock.calls).toEqual([[30]]);
    act(() => endScan(30));
    expect(screen.getByText("Indexing")).toBeTruthy();
    expect(screen.queryByText("Stop Scan")).toBeNull();
  });

  it("an old completion timeout does not remove a new scan", () => {
    vi.useFakeTimers();
    startScan(34);
    endScan(34);
    render(<StatusBar />);
    expect(screen.queryByText("Stop Scan")).toBeNull();
    act(() => {
      startScan(35);
      vi.advanceTimersByTime(1000);
    });
    expect(stopButton()).toBeEnabled();
    expect(useTasks.getState().tasks.map((t) => t.id)).toEqual([35]);
  });

  it("a closing project cannot hide or redirect the new project's Stop Scan", () => {
    const cancel = vi.spyOn(commands, "cancelTask").mockResolvedValue(true);
    startScan(38);
    startScan(39);
    endScan(38);
    render(<StatusBar />);
    fireEvent.click(stopButton());
    expect(cancel.mock.calls).toEqual([[39]]);
  });

  it("a late stop failure cannot change a different scan", async () => {
    vi.spyOn(commands, "cancelTask").mockResolvedValueOnce(false);
    startScan(40);
    render(<StatusBar />);
    await act(async () => {
      fireEvent.click(stopButton());
      endScan(40);
      startScan(41);
    });
    expect(stopButton()).toBeEnabled();
    expect(useStatusInfo.getState().text).toBeNull();
    expect(useTasks.getState().tasks.map((t) => t.id)).toEqual([41]);
  });

  it("recovers from a false response or a transport failure and lets the user retry", async () => {
    const cancel = vi.spyOn(commands, "cancelTask")
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce(true);
    startScan(36);
    render(<StatusBar />);
    for (let i = 0; i < 2; i++) {
      await act(async () => { fireEvent.click(stopButton()); });
      expect(stopButton()).toBeEnabled();
      expect(useStatusInfo.getState().text).toContain("Could not stop");
    }
    fireEvent.click(stopButton());
    expect(cancel.mock.calls).toEqual([[36], [36], [36]]);
    expect(screen.getByRole("button", { name: "Stopping…" })).toBeDisabled();
  });
});
