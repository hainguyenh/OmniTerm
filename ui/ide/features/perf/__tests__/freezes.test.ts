// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freezeReport } from "../freezeReport";
import {
  clearFreezes,
  MAX_FREEZES,
  readFreezes,
  SAVE_DELAY_MS,
  startFreezeRecorder,
  STORAGE_KEY,
} from "../freezes";

class FakeObserver {
  static supportedEntryTypes: string[] = [];
  static instances: FakeObserver[] = [];
  observe = vi.fn();
  disconnect = vi.fn(() => {
    this.connected = false;
  });
  connected = true;
  constructor(private callback: (list: { getEntries(): unknown[] }) => void) {
    FakeObserver.instances.push(this);
  }
  emit(...entries: unknown[]) {
    if (this.connected) this.callback({ getEntries: () => entries });
  }
}

let visibility: DocumentVisibilityState = "visible";
let dispose: (() => void) | undefined;

function start(types = ["long-animation-frame", "longtask"]): FakeObserver {
  FakeObserver.supportedEntryTypes = types;
  dispose = startFreezeRecorder();
  return FakeObserver.instances.at(-1)!;
}

function setVisibility(state: DocumentVisibilityState) {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
}

const frame = (duration: number, extra: Record<string, unknown> = {}) => ({
  startTime: performance.now(),
  duration,
  ...extra,
});

const script = (fn: string, duration: number, sourceCharPosition?: number) => ({
  sourceURL: `${location.origin}/assets/index-a1.js`,
  sourceFunctionName: fn,
  sourceCharPosition,
  invokerType: "event-listener",
  duration,
});

const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  FakeObserver.instances = [];
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  vi.stubGlobal("PerformanceObserver", FakeObserver);
  localStorage.clear();
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  clearFreezes();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("freeze recorder", () => {
  it("records only what blocks for more than 200 ms", () => {
    const po = start();
    po.emit(frame(60), frame(200), frame(201));
    expect(readFreezes().map((f) => f.ms)).toEqual([201]);
  });

  it("keeps time, durations, visibility and the three longest scripts", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000_000_000_000);
    vi.spyOn(performance, "now").mockReturnValue(5000);
    start().emit({
      startTime: 4000,
      duration: 512.4,
      blockingDuration: 460.6,
      scripts: [script("a", 10), script("b", 300, 12345), script("c", 40, 0), script("d", 100)],
    });
    expect(readFreezes()).toEqual([
      {
        at: 999_999_999_000,
        ms: 512,
        blockingMs: 461,
        visible: true,
        scripts: [
          { file: "index-a1.js", pos: 12345, fn: "b", type: "event-listener", ms: 300 },
          { file: "index-a1.js", pos: null, fn: "d", type: "event-listener", ms: 100 },
          { file: "index-a1.js", pos: 0, fn: "c", type: "event-listener", ms: 40 },
        ],
      },
    ]);
  });

  it.each([-1, 1.5, 2 ** 53, Number.NaN, "12", undefined])("drops the character position %s", (position) => {
    start().emit(frame(300, { scripts: [{ ...script("a", 290), sourceCharPosition: position }] }));
    expect(readFreezes()[0]!.scripts[0]!.pos).toBeNull();
  });

  it("keeps no character position for a script whose file is unknown", () => {
    const foreign = { ...script("a", 290, 77), sourceURL: "https://other.example/x.js" };
    start().emit(frame(300, { scripts: [foreign] }));
    expect(readFreezes()[0]!.scripts[0]).toMatchObject({ file: "", pos: null });
  });

  it("leaves URLs, element ids, invoker text and other text out of storage and the report", () => {
    const po = start();
    po.emit(
      frame(900, {
        name: "secret-name",
        attribution: [{ containerId: "secret-container", containerSrc: "https://secret.example/x" }],
        scripts: [
          {
            sourceURL: `${location.origin}/home/SecretProject/assets/index-a1.js?token=s3cr3t#secretHash`,
            sourceFunctionName: "my secret chat text",
            invoker: "BUTTON#secret-element-id.onclick",
            invokerType: "secret invoker type",
            windowAttribution: "secret-window",
            duration: 800,
          },
          {
            sourceURL: "https://secret.example/private/secretNotes.js?x=1",
            sourceCharPosition: 4242,
            sourceFunctionName: "C:\\Users\\secret\\notes.txt",
            invokerType: "user-callback",
            duration: 50,
          },
          { sourceURL: "data:text/javascript,secretPayload.js", duration: 20, invokerType: "classic-script" },
        ],
      }),
      frame(400, { scripts: [{ sourceURL: `blob:${location.origin}/secret-uuid.js`, duration: 390 }] }),
    );
    dispose!();
    const everything = `${localStorage.getItem(STORAGE_KEY)}\n${freezeReport()}`;
    expect(everything).not.toMatch(/secret|s3cr3t|private|notes|http|onclick|token|\?|Users/i);
    expect(readFreezes()[0]!.scripts[0]).toEqual({ file: "index-a1.js", pos: null, fn: "", type: "other", ms: 800 });
  });

  it("cleans and bounds what it reads back from storage", () => {
    const good = { file: "a.js", pos: 9, fn: "run", type: "user-callback", ms: 5 };
    const bad = { file: "C:/secret/a.js", pos: 3, fn: "x".repeat(500), type: "nope", ms: -1, invoker: "secret" };
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([{ at: 1000, ms: 300, visible: "yes", title: "secret", scripts: [good, bad, good, good, good] }]),
    );
    const [freeze] = readFreezes();
    expect(freeze).toEqual({
      at: 1000,
      ms: 300,
      blockingMs: null,
      visible: false,
      scripts: [good, good, good],
    });
    expect(freezeReport()).not.toContain("secret");
  });

  it("validates a stored character position and loads records without one", () => {
    const base = { file: "a.js", fn: "run", type: "user-callback", ms: 5 };
    const scripts = [base, { ...base, pos: -1 }, { ...base, pos: "secret" }];
    const unknownFile = { ...base, file: "", pos: 7 };
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        { at: 1, ms: 300, visible: true, scripts },
        { at: 2, ms: 300, visible: true, scripts: [unknownFile] },
      ]),
    );
    const read = readFreezes().flatMap((f) => f.scripts.map((s) => s.pos));
    expect(read).toEqual([null, null, null, null]);
  });

  it("keeps the last 200", () => {
    const po = start();
    for (let i = 1; i <= MAX_FREEZES + 5; i++) po.emit(frame(200 + i));
    vi.advanceTimersByTime(SAVE_DELAY_MS);
    expect(MAX_FREEZES).toBe(200);
    expect(stored()).toHaveLength(200);
    expect(readFreezes()[0]!.ms).toBe(206);
    expect(readFreezes().at(-1)!.ms).toBe(405);
  });

  it.each(["not json", '{"a":1}', '[null,1,"x",{"at":"now"},{"at":1,"ms":-5}]', "1".repeat(600_000)])(
    "starts over from corrupt storage (%#)",
    (raw) => {
      localStorage.setItem(STORAGE_KEY, raw);
      expect(readFreezes()).toEqual([]);
      start().emit(frame(300));
      vi.advanceTimersByTime(SAVE_DELAY_MS);
      expect(stored()).toHaveLength(1);
    },
  );

  it("keeps working when storage refuses, and writes once it accepts", () => {
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    const po = start();
    po.emit(frame(300));
    vi.advanceTimersByTime(SAVE_DELAY_MS);
    expect(readFreezes()).toHaveLength(1);
    set.mockRestore();
    po.emit(frame(301));
    vi.advanceTimersByTime(SAVE_DELAY_MS);
    expect(stored()).toHaveLength(2);
  });

  it("survives storage that cannot be read or removed", () => {
    const refuse = () => {
      throw new Error("denied");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);
    start().emit(frame(300));
    expect(() => vi.advanceTimersByTime(SAVE_DELAY_MS)).not.toThrow();
    expect(() => readFreezes()).not.toThrow();
    expect(() => clearFreezes()).not.toThrow();
  });

  it("writes a burst once, and adds to what another window stored", () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    const po = start();
    po.emit(frame(300));
    po.emit(frame(301));
    expect(set).not.toHaveBeenCalled();
    localStorage.setItem(STORAGE_KEY, JSON.stringify([{ at: 1, ms: 999, visible: true, scripts: [] }]));
    set.mockClear();
    vi.advanceTimersByTime(SAVE_DELAY_MS);
    expect(set).toHaveBeenCalledTimes(1);
    expect(readFreezes().map((f) => f.ms)).toEqual([999, 300, 301]);
  });

  it("writes at once when the page is hidden or closed", () => {
    const po = start();
    po.emit(frame(300));
    window.dispatchEvent(new Event("pagehide"));
    expect(stored()).toHaveLength(1);
    po.emit(frame(301));
    setVisibility("hidden");
    expect(stored()).toHaveLength(2);
  });

  it("ignores freezes while hidden and marks one that began before the window was shown", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const po = start();
    setVisibility("hidden");
    po.emit({ startTime: 500, duration: 300 });
    now.mockReturnValue(2000);
    setVisibility("visible");
    po.emit({ startTime: 1000, duration: 300 }, { startTime: 1900, duration: 500 }, { startTime: 2500, duration: 400 });
    expect(readFreezes().map((f) => [f.ms, f.visible])).toEqual([
      [500, false],
      [400, true],
    ]);
  });

  it("observes long animation frames, including those from before it started", () => {
    const po = start();
    expect(po.observe).toHaveBeenCalledWith({ type: "long-animation-frame", buffered: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("falls back to long tasks", () => {
    const po = start(["longtask"]);
    expect(po.observe).toHaveBeenCalledWith({ type: "longtask", buffered: true });
    po.emit(frame(350, { name: "self", attribution: [] }));
    expect(readFreezes()).toEqual([expect.objectContaining({ ms: 350, blockingMs: null, scripts: [] })]);
  });

  it("does nothing where neither is reported", () => {
    FakeObserver.supportedEntryTypes = ["event"];
    startFreezeRecorder()();
    vi.stubGlobal("PerformanceObserver", undefined);
    startFreezeRecorder()();
    expect(FakeObserver.instances).toHaveLength(0);
  });

  it("releases everything on dispose and keeps what was not yet written", () => {
    const remove = vi.spyOn(document, "removeEventListener");
    const po = start();
    po.emit(frame(300));
    dispose!();
    expect(po.disconnect).toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    expect(stored()).toHaveLength(1);
    const set = vi.spyOn(Storage.prototype, "setItem");
    po.emit(frame(300));
    window.dispatchEvent(new Event("pagehide"));
    setVisibility("hidden");
    vi.advanceTimersByTime(SAVE_DELAY_MS);
    expect(set).not.toHaveBeenCalled();
  });

  it("clears stored and pending freezes", () => {
    const po = start();
    po.emit(frame(300));
    vi.advanceTimersByTime(SAVE_DELAY_MS);
    po.emit(frame(400));
    expect(readFreezes().map((f) => f.ms)).toEqual([300, 400]);
    clearFreezes();
    vi.advanceTimersByTime(SAVE_DELAY_MS);
    expect(readFreezes()).toEqual([]);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});

describe("freeze report", () => {
  it("lists freezes newest first with totals by script and function", () => {
    const run = (ms: number) => ({ file: "index-a1.js", pos: null, fn: "refresh", type: "resolve-promise" as const, ms });
    const report = freezeReport([
      { at: Date.UTC(2026, 0, 1, 8), ms: 250, blockingMs: 200, visible: true, scripts: [run(190)] },
      { at: Date.UTC(2026, 0, 1, 9), ms: 640, blockingMs: null, visible: false, scripts: [run(420)] },
      { at: Date.UTC(2026, 0, 1, 7), ms: 300, blockingMs: 250, visible: true, scripts: [] },
    ]);
    expect(report).toContain("index-a1.js refresh: 2 times, total 610 ms, longest 420 ms");
    expect(report).toContain("(no script detail): 1 time, total 300 ms, longest 300 ms");
    expect(report).toContain("2026-01-01T09:00:00.000Z  640 ms  window not visible throughout");
    expect(report).toContain("2026-01-01T08:00:00.000Z  250 ms  blocking 200 ms  window visible");
    expect(report.indexOf("T09:")).toBeLessThan(report.indexOf("T08:"));
    expect(report.indexOf("T08:")).toBeLessThan(report.indexOf("T07:"));
  });

  it("shows character positions and keeps anonymous functions apart by them", () => {
    const anonymous = (pos: number, ms: number) => ({
      file: "index-a1.js",
      pos,
      fn: "",
      type: "user-callback" as const,
      ms,
    });
    const report = freezeReport([
      { at: 0, ms: 700, blockingMs: null, visible: true, scripts: [anonymous(12345, 400), anonymous(99, 250)] },
    ]);
    expect(report).toContain("- index-a1.js:12345 (anonymous): 1 time, total 400 ms, longest 400 ms");
    expect(report).toContain("- index-a1.js:99 (anonymous): 1 time, total 250 ms, longest 250 ms");
    expect(report).toContain("    index-a1.js:12345 (anonymous) (user-callback) 400 ms");
  });

  it("says when nothing was recorded", () => {
    expect(freezeReport([])).toContain("No freezes recorded.");
  });
});
