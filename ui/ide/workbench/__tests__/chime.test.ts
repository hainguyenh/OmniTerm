// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const start = vi.fn();
let state: AudioContextState;
let resume: () => Promise<void>;

class FakeAudio {
  currentTime = 0;
  destination = {};
  get state() {
    return state;
  }
  resume = () => resume();
  createOscillator = () => ({ frequency: { value: 0 }, connect: (node: unknown) => node, start, stop: vi.fn() });
  createGain = () => ({
    gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
    connect: vi.fn(),
  });
}

const load = () => import("../chime");

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  start.mockClear();
  state = "running";
  resume = async () => void (state = "running");
  vi.stubGlobal("AudioContext", FakeAudio);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("plays, waking audio that the browser holds back", async () => {
  const { playChime } = await load();
  await playChime();
  state = "suspended";
  await playChime();
  expect(start).toHaveBeenCalledTimes(2);
});

it("drops a chime that could only sound long after the event", async () => {
  state = "suspended";
  let allow = () => {};
  resume = () => new Promise<void>((resolve) => (allow = resolve));
  const { playChime } = await load();
  const played = playChime();
  vi.advanceTimersByTime(60_000);
  allow();
  await played;
  expect(start).not.toHaveBeenCalled();
});

it("stays quiet without audio output", async () => {
  vi.stubGlobal("AudioContext", undefined);
  const { playChime } = await load();
  await expect(playChime()).resolves.toBeUndefined();
});
