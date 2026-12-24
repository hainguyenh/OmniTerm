// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clipboard = vi.hoisted(() => ({ writeClipboardText: vi.fn(async (_text: string) => {}) }));
vi.mock("@/platform/clipboard", () => clipboard);
const notify = vi.hoisted(() => vi.fn());
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  notifications: () => ({ notify }),
}));

import { executeAction, getAction } from "@/platform/actions";

import { activateFreezeRecorder } from "../freezeFeature";
import { STORAGE_KEY } from "../freezes";

const catalogs = import.meta.glob<Record<string, string>>("../../../platform/locales/text/*.json", {
  eager: true,
  import: "default",
});

const save = (...ms: number[]) =>
  localStorage.setItem(STORAGE_KEY, JSON.stringify(ms.map((m, at) => ({ at, ms: m, visible: true, scripts: [] }))));

let dispose: (() => void) | undefined;

beforeEach(() => localStorage.clear());
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.clearAllMocks();
});

describe("freeze actions", () => {
  it("copies the report, clears it, and unregisters on dispose", async () => {
    dispose = activateFreezeRecorder();
    save(250, 900);
    await executeAction("perf.copyFreezeReport");
    expect(clipboard.writeClipboardText.mock.calls[0]![0]).toContain("900 ms");
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Freeze report copied" }));
    await executeAction("perf.clearFreezeReport");
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    dispose();
    expect(getAction("perf.copyFreezeReport")).toBeUndefined();
    expect(getAction("perf.clearFreezeReport")).toBeUndefined();
  });

  it("reports a refused clipboard", async () => {
    dispose = activateFreezeRecorder();
    clipboard.writeClipboardText.mockRejectedValueOnce(new Error("denied"));
    await executeAction("perf.copyFreezeReport");
    expect(notify).toHaveBeenLastCalledWith(
      expect.objectContaining({ level: "error", title: "Could not copy the freeze report" }),
    );
  });
});

it("has the freeze strings in every language", () => {
  const keys = [
    "Copy Freeze Report",
    "Copy when this window stopped responding and which code was busy",
    "Clear Freeze Report",
    "Forget the recorded freezes",
    "Freeze report copied",
    "Freezes in the report: {count}.",
    "Could not copy the freeze report",
    "Freeze report cleared",
  ];
  expect(Object.keys(catalogs)).toHaveLength(8);
  for (const [path, texts] of Object.entries(catalogs)) {
    expect(
      keys.filter((key) => !texts[key]?.trim()),
      path,
    ).toEqual([]);
  }
});
