import { describe, expect, it } from "vitest";
import { activeChildren, canStopChild } from "../childProcess";
import type { SubagentEntry } from "../model";

const child = { type: "subagent", id: "worker", status: "running", cancellable: true } as SubagentEntry;

describe("child process rows", () => {
  it("retains distinct live children but not duplicates or stale running snapshots", () => {
    const sibling = { ...child, id: "sibling" };
    expect(activeChildren([child, sibling, child])).toEqual([child, sibling]);
    expect(activeChildren([child, sibling, { ...child, status: "done" }])).toEqual([sibling]);
  });
  it("only offers Stop for a live, cancellable, identified child on a supported provider", () => {
    const task = { provider: "claude", status: "running" } as const;
    expect(canStopChild(task, child)).toBe(true);
    expect(canStopChild({ ...task, provider: "codex" }, child)).toBe(true);
    expect(canStopChild({ ...task, provider: "generic" }, child)).toBe(false);
    expect(canStopChild(task, { ...child, cancellable: false })).toBe(false);
    expect(canStopChild(task, { ...child, status: "done" })).toBe(false);
    expect(canStopChild(task, { ...child, id: "" })).toBe(false);
    expect(canStopChild({ ...task, status: "archived" }, child)).toBe(false);
  });
});
