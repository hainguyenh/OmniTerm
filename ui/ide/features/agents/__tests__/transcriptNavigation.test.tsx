// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useProjectViewRoots } from "@/workbench/contributions";
import { Markdown } from "../Markdown";
import { TranscriptNavigation } from "../TranscriptNavigation";

const { resolve, probe, notify, openFile, reveal, external } = vi.hoisted(() => ({
  resolve: vi.fn(), probe: vi.fn(), notify: vi.fn(), openFile: vi.fn(), reveal: vi.fn(), external: vi.fn(),
}));
vi.mock("@/platform/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/ipc")>();
  return {
    ...actual,
    isTauri: () => false,
    call: async (result: unknown) => result,
    commands: { ...actual.commands, fsResolveAgentPath: resolve, fsProbe: probe },
  };
});
vi.mock("@/platform/openUrl", () => ({ openExternalUrl: external }));
vi.mock("@/platform/actions", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/platform/actions")>(),
  executeActionOrThrow: reveal,
}));
vi.mock("@/workbench/contributions", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/workbench/contributions")>(),
  editorService: () => ({ openFile }),
  notifications: () => ({ notify }),
}));

function chat(text: string, cwd = "/repo", isolation: "local" | "worktree" = "local") {
  return (
    <TranscriptNavigation task={{ id: "t1", cwd, isolation }}>
      <Markdown cwd={cwd} text={text} />
    </TranscriptNavigation>
  );
}

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
  vi.resetAllMocks();
});

it("renders folder and file paths without reading them, then routes each deliberate activation", async () => {
  const view = render(chat("See `channels/short/health-checks/out/`, `video.mp4` and `en/video.mp4`."));
  const folder = screen.getByRole("link", { name: "Open /repo/channels/short/health-checks/out/" });
  expect(folder).toHaveAttribute("tabindex", "0");
  expect(folder).not.toHaveAttribute("title");
  fireEvent.mouseOver(folder);
  expect(resolve).not.toHaveBeenCalled();
  expect(probe).not.toHaveBeenCalled();
  resolve.mockResolvedValueOnce(["/repo/channels/short/health-checks/out", "dir"]);
  fireEvent.click(folder);
  await waitFor(() => expect(reveal).toHaveBeenCalledWith("navigate.selectInProjectView", "/repo/channels/short/health-checks/out"));
  expect(openFile).not.toHaveBeenCalled();
  expect(resolve).toHaveBeenCalledWith("t1", "/repo", "/repo/channels/short/health-checks/out/");
  resolve.mockResolvedValueOnce(["/repo/video.mp4", "file"]);
  fireEvent.keyDown(screen.getByText("video.mp4"), { key: "Enter" });
  await waitFor(() => expect(openFile).toHaveBeenCalledWith("/repo/video.mp4", { focus: true, preview: false }));
  expect(resolve).toHaveBeenLastCalledWith("t1", "/repo", "/repo/video.mp4");
  view.rerender(chat("See `channels/short/health-checks/out/`, `video.mp4` and `en/video.mp4`.\n\nMore."));
  resolve.mockResolvedValueOnce(["/repo/en/video.mp4", "file"]);
  fireEvent.click(screen.getByText("en/video.mp4"));
  await waitFor(() => expect(resolve).toHaveBeenLastCalledWith("t1", "/repo", "/repo/en/video.mp4"));
  expect(external).not.toHaveBeenCalled();
});

it("makes only a template’s concrete parent actionable and names it explicitly", async () => {
  render(chat("`channels/short/<slug>/out/`"));
  const parent = screen.getByRole("link", { name: "Reveal parent folder: /repo/channels/short/" });
  expect(parent).toHaveTextContent("channels/short/");
  expect(parent).toHaveAttribute("data-tooltip", "Reveal parent folder: /repo/channels/short/");
  fireEvent.click(parent.parentElement!);
  expect(resolve).not.toHaveBeenCalled();
  resolve.mockResolvedValueOnce(["/repo/channels/short", "dir"]);
  fireEvent.click(parent);
  await waitFor(() => expect(reveal).toHaveBeenCalledWith("navigate.selectInProjectView", "/repo/channels/short"));
});

it("handles Windows paths with spaces, explicit links and source positions without webview navigation", async () => {
  render(chat("`D:\\repo\\new dir\\lib.rs:4:3` and [source](D:/repo/new%20dir/lib.rs#L2)", "D:/repo"));
  const [code, anchor] = screen.getAllByRole("link", { name: "Open D:/repo/new dir/lib.rs" });
  expect(anchor).not.toHaveAttribute("href");
  resolve.mockResolvedValue(["D:/repo/new dir/lib.rs", "file"]);
  fireEvent.click(code!);
  await waitFor(() => expect(openFile).toHaveBeenCalledWith("D:/repo/new dir/lib.rs", {
    focus: true, preview: false, selection: { line: 3, col: 2 },
  }));
  fireEvent.click(anchor!);
  await waitFor(() => expect(openFile).toHaveBeenLastCalledWith("D:/repo/new dir/lib.rs", {
    focus: true, preview: false, selection: { line: 1, col: 0 },
  }));
});

it("keeps prose punctuation and text selection intact, and uses the host’s canonical target", async () => {
  const text = 'Updated src/a.ts, /repo/docs and "dir one/test file.ts".';
  const { container } = render(chat(text));
  expect(container.textContent?.trim()).toBe(text);
  expect(screen.getAllByRole("link")).toHaveLength(3);
  const file = screen.getByText("src/a.ts");
  window.getSelection()?.selectAllChildren(file);
  fireEvent.click(file);
  expect(resolve).not.toHaveBeenCalled();
  window.getSelection()?.removeAllRanges();
  resolve.mockResolvedValueOnce(["/repo/real/a.ts", "file"]);
  fireEvent.click(file);
  await waitFor(() => expect(openFile).toHaveBeenCalledWith("/repo/real/a.ts", { focus: true, preview: false }));
});

it("preserves ordinary web links and never treats forged targets, fences or network paths as commands", () => {
  render(chat([
    '[web](https://example.com/docs/a.ts) [share](//host/share) [escape](../../outside.ts)',
    '<span data-chat-path="/etc/passwd">fake</span>',
    "```text\nsrc/file.ts\n```",
  ].join("\n\n")));
  expect(screen.getAllByRole("link")).toHaveLength(1);
  for (const text of ["share", "escape", "fake", "src/file.ts", "web"]) fireEvent.click(screen.getByText(text));
  expect(external).toHaveBeenCalledExactlyOnceWith("https://example.com/docs/a.ts");
  expect(resolve).not.toHaveBeenCalled();
});

it("does not reveal a worktree before validation and removes the temporary root on unmount", async () => {
  const view = render(chat("`docs/folder`", "/wt", "worktree"));
  expect(useProjectViewRoots.getState().roots.has("agentWorktree:t1")).toBe(false);
  resolve.mockResolvedValueOnce(["/wt/docs/folder", "dir"]);
  fireEvent.click(screen.getByText("docs/folder"));
  await waitFor(() => expect(useProjectViewRoots.getState().roots.get("agentWorktree:t1")?.path).toBe("/wt"));
  view.unmount();
  expect(useProjectViewRoots.getState().roots.has("agentWorktree:t1")).toBe(false);
});

it("ignores stale completions, including unmount, and reports unresolved paths without leaking details", async () => {
  const view = render(chat("`file.md`"));
  let finish!: (value: unknown) => void;
  const pending = new Promise((done) => { finish = done; });
  resolve.mockReturnValueOnce(pending).mockRejectedValueOnce(new Error("sensitive")).mockReturnValueOnce(pending);
  const file = screen.getByText("file.md");
  fireEvent.click(file);
  fireEvent.click(file);
  await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
  expect(JSON.stringify(notify.mock.calls)).not.toContain("sensitive");
  fireEvent.click(file);
  view.unmount();
  await act(async () => { finish(["/repo/file.md", "file"]); });
  expect(openFile).not.toHaveBeenCalled();
  expect(reveal).not.toHaveBeenCalled();
});

it("keeps filenames with explicit line links and rejects a file substituted for a folder", async () => {
  render(chat("[source](lib.ts:24:7) and `docs/folder/`"));
  resolve.mockResolvedValueOnce(["/repo/lib.ts", "file"]).mockResolvedValueOnce(["/repo/docs/folder", "file"]);
  fireEvent.click(screen.getByText("source"));
  await waitFor(() => expect(openFile).toHaveBeenCalledWith("/repo/lib.ts", {
    focus: true, preview: false, selection: { line: 23, col: 6 },
  }));
  fireEvent.click(screen.getByText("docs/folder/"));
  await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
  expect(openFile).toHaveBeenCalledTimes(1);
});

it("opens files outside the chat's folder through the host", async () => {
  render(chat("`/etc/hosts` and [notes](../other/notes.md:3)"));
  resolve.mockResolvedValueOnce(["/etc/hosts", "file"]).mockResolvedValueOnce(["/other/notes.md", "file"]);
  fireEvent.click(screen.getByText("/etc/hosts"));
  await waitFor(() => expect(openFile).toHaveBeenCalledWith("/etc/hosts", { focus: true, preview: false }));
  fireEvent.click(screen.getByText("notes"));
  await waitFor(() => expect(openFile).toHaveBeenCalledTimes(2));
  expect(resolve).toHaveBeenLastCalledWith("t1", "/repo", "/repo/../other/notes.md");
});
