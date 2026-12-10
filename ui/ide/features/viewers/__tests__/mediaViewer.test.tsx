/**
 * @vitest-environment jsdom
 */
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { isImagePath, isMediaPath, mediaInput, mediaOf } from "../fileKinds";
import { MAX_MEDIA_BYTES, MediaViewer } from "../MediaViewer";

const MiB = 1024 * 1024;
const base64 = (length: number) => btoa("x".repeat(length));

/** A file of `size` bytes: the probe reports it, and range reads return its bytes in pieces. */
function file(size: number) {
  invoke.mockImplementation(async (command: string, args: { offset?: number; len?: number }) => {
    if (command === "fs_probe") return { size, binary: true, tooLarge: false };
    if (command === "fs_read_range") {
      const len = Math.max(0, Math.min(args.len ?? 0, size - (args.offset ?? 0)));
      return { offset: args.offset, data: base64(len), total: size };
    }
    return null;
  });
}

const created: Blob[] = [];
beforeEach(() => {
  invoke.mockReset();
  created.length = 0;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    created.push(blob);
    return `blob:media-${created.length}`;
  });
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

async function show(path: string) {
  let view: ReturnType<typeof render> | undefined;
  await act(async () => {
    view = render(<MediaViewer input={mediaInput(path)} />);
  });
  return view!;
}

describe("media file kinds", () => {
  it("plays video and audio files, and leaves images (GIF included) to the image viewer", () => {
    expect(mediaOf("D:/p/out.mp4")).toEqual({ type: "video", mime: "video/mp4" });
    expect(mediaOf("/p/clip.WEBM")).toEqual({ type: "video", mime: "video/webm" });
    expect(mediaOf("/p/song.mp3")).toEqual({ type: "audio", mime: "audio/mpeg" });
    expect(mediaOf("/p/voice.wav")?.type).toBe("audio");
    expect(isMediaPath("/p/anim.gif")).toBe(false);
    expect(isImagePath("/p/anim.gif")).toBe(true);
    expect(isMediaPath("/p/notes.txt")).toBe(false);
  });
});

describe("MediaViewer", () => {
  it("reads a video in ranges into a blob of its type and plays it", async () => {
    file(2 * MiB + 10);
    await show("D:/p/out.mp4");
    const video = document.querySelector("video");
    expect(video?.getAttribute("src")).toBe("blob:media-1");
    expect(video?.hasAttribute("controls")).toBe(true);
    expect(created[0]?.type).toBe("video/mp4");
    expect(created[0]?.size).toBe(2 * MiB + 10);
    expect(invoke.mock.calls.filter(([command]) => command === "fs_read_range")).toHaveLength(3);
  });

  it("plays audio with an audio player", async () => {
    file(1000);
    await show("D:/p/song.mp3");
    expect(document.querySelector("audio")?.getAttribute("src")).toBe("blob:media-1");
    expect(document.querySelector("video")).toBeNull();
  });

  it("does not load a file above the size cap", async () => {
    file(MAX_MEDIA_BYTES + 1);
    await show("D:/p/huge.mp4");
    expect(screen.getByText(/too large to play here/)).toBeTruthy();
    expect(invoke.mock.calls.some(([command]) => command === "fs_read_range")).toBe(false);
  });

  it("says why when the file cannot be read", async () => {
    invoke.mockRejectedValue(new Error("access denied"));
    await show("D:/p/out.mp4");
    expect(screen.getByText(/Cannot play the file: access denied/)).toBeTruthy();
  });

  it("frees the blob when the tab closes", async () => {
    file(1000);
    const view = await show("D:/p/out.mp4");
    view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:media-1");
  });
});
