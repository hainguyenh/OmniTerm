import { describe, expect, it } from "vitest";
import { compactCommand, contextPercent, pauseAction, quotaColor } from "../wrapperUsage";
import { resolveAgentSettings } from "../agentSettings";

describe("wrapper controls", () => {
  it("holds confirmed exhaustion and distinguishes explicit retry from manual resume", () => {
    const quota = { paused: true, pauseReason: "quota" };
    expect(pauseAction({ paused: false }, false)).toBe("suspend");
    expect(pauseAction({ paused: true }, false)).toBe("resume");
    expect(pauseAction(quota, true)).toBe("wait");
    expect(pauseAction({ ...quota, quotaBlocked: true }, false)).toBe("wait");
    expect(pauseAction(quota, false)).toBe("retry");
    expect(pauseAction({ ...quota, resetsMs: 100 }, false)).toBe("resume");
  });

  it("uses strict remaining-quota boundaries", () => {
    expect([80, 80.1, 90, 90.1].map(quotaColor)).toEqual(["normal", "orange", "orange", "red"]);
  });

  it("does not infer a context percentage without a valid window", () => {
    expect(contextPercent(null)).toBeNull();
    expect(contextPercent({ used: 100, size: 0 })).toBeNull();
    expect(contextPercent({ used: 751, size: 1000 })).toBe(75.1);
  });

  it("offers only a supported agent command, strictly above 80%", () => {
    const cmd = { name: "compact", description: "", hint: null };
    const usage = { used: 801, size: 1000 };
    expect(compactCommand({ ...usage, used: 800 }, [cmd])).toBeNull();
    expect(compactCommand(usage, [])).toBeNull();
    expect(compactCommand(usage, [{ ...cmd, source: "skill" }])).toBeNull();
    expect(compactCommand(usage, [cmd])).toBe("/compact");
    expect(compactCommand(usage, [{ ...cmd, name: "compress" }])).toBe("/compress");
  });

  it("keeps defaults and detailed choices unless a preset overrides them", () => {
    expect(resolveAgentSettings(null)).toMatchObject({ fullWidth: false, transcriptView: "normal" });
    expect(resolveAgentSettings({ thinking: "collapsed" }).thinking).toBe("collapsed");
    expect(resolveAgentSettings({ transcriptView: "thinking" })).toMatchObject({ thinking: "expanded", foldTurns: false });
    expect(resolveAgentSettings({ transcriptView: "focus", expandToolOutput: true }).expandToolOutput).toBe(false);
    expect(resolveAgentSettings({ transcriptView: "verbose", fullWidth: true })).toMatchObject({
      thinking: "expanded", toolCalls: "each", expandToolOutput: true, fullWidth: true,
    });
  });
});

it("measures Compact against the effective window, not the hardware ceiling or trigger", () => {
  const cmd = [{ name: "compact", description: "", hint: null }];
  const usage = { size: 1000000, used: 320000, context: { autoCompactWindow: 400000, autoCompactThreshold: 367000 } };
  expect(contextPercent(usage)).toBe(80);
  expect(compactCommand(usage, cmd)).toBeNull();
  expect(compactCommand({ ...usage, used: 320001 }, cmd)).toBe("/compact");
  expect(contextPercent({ ...usage, used: 405177 })).toBe(100);
  expect(contextPercent({ ...usage, context: { isAutoCompactEnabled: false, autoCompactWindow: 400000 } })).toBe(32);
  for (const autoCompactWindow of [0, -1, Infinity, NaN, 750.8, 1200000]) {
    expect(contextPercent({ ...usage, context: { autoCompactWindow } })).toBe(32);
  }
});
