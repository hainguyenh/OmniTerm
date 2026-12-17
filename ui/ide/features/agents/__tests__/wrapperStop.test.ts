import { beforeEach, expect, it, vi } from "vitest";
import type { AgentTask } from "@/bindings";
import { cancelTask, changeSuspension, sendQueuedNow, stopBackgroundTask, useAgents } from "../store";

const { confirmStop, invoke } = vi.hoisted(() => ({ confirmStop: vi.fn(), invoke: vi.fn() }));
vi.mock("@/platform/confirmProcessStop", () => ({ confirmProcessStop: confirmStop }));
vi.mock("@/platform/ipc", () => ({
  call: async (result: unknown) => result,
  commands: {
    agentCancel: (...args: unknown[]) => invoke("stop", ...args),
    agentStopSubagent: (...args: unknown[]) => invoke("child", ...args),
    agentSetPaused: (...args: unknown[]) => invoke("pause", ...args),
    agentStopBackground: (...args: unknown[]) => invoke("background", ...args),
    agentSendQueuedNow: (...args: unknown[]) => invoke("now", ...args),
  },
  isTauri: () => false,
}));

const task = { id: "root", title: "Review", status: "running" } as AgentTask;
beforeEach(() => {
  vi.clearAllMocks();
  useAgents.setState({ tasks: new Map([[task.id, task]]) });
});

it("leaves turns and child processes alone on No or Escape", async () => {
  confirmStop.mockResolvedValue(false);
  await cancelTask(task.id);
  await cancelTask(task.id, "child");
  await stopBackgroundTask(task.id, "job");
  await changeSuspension(task);
  expect(confirmStop).toHaveBeenCalledTimes(4);
  expect(invoke).not.toHaveBeenCalled();
});

it("routes confirmed child stops and suspension only to their intended targets", async () => {
  confirmStop.mockResolvedValue(true);
  await cancelTask(task.id, "child");
  await changeSuspension(task);
  expect(confirmStop).toHaveBeenCalledWith("agent", task.title, "suspend");
  expect(invoke.mock.calls).toEqual([["child", "root", "child"], ["pause", "root", true]]);
});

it("steers a queued prompt directly without asking to stop the root or any child", async () => {
  await sendQueuedNow(task.id, "next");
  expect(confirmStop).not.toHaveBeenCalled();
  expect(invoke.mock.calls).toEqual([["now", "root", "next"]]);
});
