import { describe, expect, it } from "vitest";
import { fileHref, pathLink } from "../conversation";

describe("chat transcript path candidates", () => {
  it.each([
    ["channels/dev-nowaday/videos/short/health-checks/out/", "/repo/channels/dev-nowaday/videos/short/health-checks/out/"],
    ["video.mp4", "/repo/video.mp4"],
    ["en/video.mp4", "/repo/en/video.mp4"],
    ["./.local/", "/repo/.local/"],
    ["./assets/Việt Nam/clip 1.mp4", "/repo/assets/Việt Nam/clip 1.mp4"],
    ["docs/superpowers", "/repo/docs/superpowers"],
    ["/repo/README", "/repo/README"],
    ["Dockerfile", "/repo/Dockerfile"],
    ["a/b/../src/index.ts", "/repo/a/b/../src/index.ts"],
  ])("resolves %s against the actual task cwd", (input, path) => {
    expect(pathLink(input, "/repo")).toEqual({ path });
  });

  it("keeps drive letters distinct from zero-based line / column navigation", () => {
    expect(pathLink("D:\\repo\\src\\x.ts:12:4", "D:/repo")).toEqual({ path: "D:/repo/src/x.ts", line: 11, col: 3 });
    expect(pathLink("docs\\a file.md#L2", "D:\\repo")).toEqual({ path: "D:/repo/docs/a file.md", line: 1 });
    expect(fileHref("D%3A/repo/vid%20one.mp4", "D:/repo")).toEqual({ path: "D:/repo/vid one.mp4" });
    expect(fileHref("a.ts:12:4", "/repo")).toEqual({ path: "/repo/a.ts", line: 11, col: 3 });
    expect(fileHref("folder%20one/", "/repo")).toEqual({ path: "/repo/folder one/" });
  });

  it.each(["foo()", "git status", "git add ./src", "1.5", "https://example.com", "file:///etc/hosts",
    "javascript:alert(1)", "//outside/share", "\\\\host\\share\\a.ts", "invalid\0name.ts", "lib.ts:ads",
    "D:relative.ts", "../escape.ts", "/repo-other/out/", "channels/<slug>/out/", "script.sh && ./file.txt",
  ])("ignores unsafe, non-path or out-of-scope text: %s", (input) => {
    expect(pathLink(input, "/repo")).toBeNull();
  });

  it.each(["%2F%2Fother%2Fshare", "javascript%3Aalert", "javascript%3A123", "data%3Atext/plain", "%2E%2E/out", "%", "#anchor", "%23anchor", "%00"])(
    "declines invalid or nonlocal link %s after decoding", (href) => {
      expect(fileHref(href, "/repo")).toBeNull();
    },
  );
});
