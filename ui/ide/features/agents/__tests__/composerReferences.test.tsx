// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Composer } from "../Composer";
import { completionAt, messageTokens, toPrompt } from "../composerModel";
import { HOME, composerDraft, updateComposer, useAgents } from "../store";
import { useProject } from "@/platform/project";

const { files, dirs, browse, cancel, send, native, pick, readImage } = vi.hoisted(() => ({
  native: vi.fn(() => false), pick: vi.fn(), readImage: vi.fn(),
  files: vi.fn(), dirs: vi.fn(), browse: vi.fn(), cancel: vi.fn(), send: vi.fn(),
}));

vi.mock("@/platform/ipc", async (original) => {
  const actual = await original<typeof import("@/platform/ipc")>();
  return {
    ...actual, isTauri: native, call: async (result: unknown) => result,
    commands: { ...actual.commands, findFiles: files, findDirs: dirs, findFileReferences: browse, cancelRequest: cancel },
  };
});
vi.mock("@/platform/dialog", () => ({ open: pick }));
vi.mock("@/platform/tauriCore", async (original) => ({
  ...(await original<typeof import("@/platform/tauriCore")>()), invokeLocal: readImage,
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));

const initial = useAgents.getState();
const initialProject = useProject.getState();
const root = "D:/selected";
const hit = (rel: string, dir = false) =>
  ({ path: root + "/" + rel, relPath: rel + (dir ? "/" : ""), score: 1, indices: [] });

function renderComposer(id = HOME) {
  render(<Composer id={id} root={root} projectRoot={root} placeholder="Write" commands={[]} history={[]}
    config={[]} onSubmit={send} />);
  return screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
}
function type(input: HTMLTextAreaElement, value: string) {
  fireEvent.change(input, { target: { value, selectionStart: value.length } });
}
beforeEach(() => {
  vi.clearAllMocks();
  native.mockReturnValue(false);
  files.mockReset().mockResolvedValue([]);
  dirs.mockReset().mockResolvedValue([]);
  browse.mockReset().mockResolvedValue([[], false]);
  cancel.mockResolvedValue(undefined);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(240);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
  useProject.setState({ project: { trusted: true, root } as never });
});
afterEach(() => {
  cleanup();
  useAgents.setState(initial, true);
  useProject.setState(initialProject, true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("finds unindexed nested files from a partial @ after text and sends the chosen absolute path once", async () => {
  browse.mockResolvedValue([[hit("src/test.ts"), hit("src/test case.ts")], false]);
  const input = renderComposer();
  type(input, "about @t");
  expect(input.closest("div")!.textContent).toContain("about @t");
  expect(fireEvent.keyDown(input, { key: "Backspace" })).toBe(true);
  expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
  expect(send).not.toHaveBeenCalled();
  expect(await screen.findByRole("option", { name: /test case/ })).toBeTruthy();
  expect(browse).toHaveBeenCalledWith(root, null, "t", expect.any(Number));
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(input.value).toBe('about @"src/test case.ts" ');
  expect(toPrompt(composerDraft(HOME)).files).toEqual([root + "/src/test case.ts"]);
  expect(send).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(send).toHaveBeenCalledTimes(1);
});

it("uses only scoped live results, never a stale index or a remapped sibling", async () => {
  files.mockResolvedValue([hit("stale/foo.ts")]);
  browse.mockResolvedValue([[{ ...hit("foo.ts"), path: "D:/sibling/foo.ts" }, hit("source/foo.ts")], false]);
  const input = renderComposer();
  type(input, "@foo");
  fireEvent.click(await screen.findByRole("option", { name: /source\/foo/ }));
  expect(input.value).toBe("@source/foo.ts ");
  expect(toPrompt(composerDraft(HOME)).files).toEqual([root + "/source/foo.ts"]);
  expect(files).not.toHaveBeenCalled();
  expect(dirs).not.toHaveBeenCalled();
});

it("Tab traverses folders in the task checkout without attaching the directory", async () => {
  browse.mockResolvedValueOnce([[hit("new folder", true)], false]).mockResolvedValueOnce([[hit("new folder/main.ts")], false]);
  const input = renderComposer("task7");
  type(input, "@");
  await screen.findByRole("option", { name: /new folder/ });
  fireEvent.keyDown(input, { key: "Tab" });
  await screen.findByRole("option", { name: /main.ts/ });
  expect(browse).toHaveBeenLastCalledWith(root, "task7", "new folder/", expect.any(Number));
  expect(toPrompt(composerDraft("task7")).files).toEqual([]);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(toPrompt(composerDraft("task7")).files).toEqual([root + "/new folder/main.ts"]);
});

it("prevents stale clicks or Enter while a more specific query is loading; cancellation and retry are local", async () => {
  let release!: (value: unknown) => void;
  browse.mockResolvedValueOnce([[hit("abc.ts")], false])
    .mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }))
    .mockResolvedValueOnce([[], false]).mockRejectedValueOnce(new Error("private backend detail"));
  const input = renderComposer();
  type(input, "@a");
  await screen.findByRole("option", { name: /abc.ts/ });
  type(input, "@ab");
  expect(screen.queryByRole("option")).toBeNull();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(send).not.toHaveBeenCalled();
  await waitFor(() => expect(browse).toHaveBeenCalledTimes(2));
  type(input, "@abd");
  await screen.findByText(/no matching files/i);
  expect(cancel).toHaveBeenCalledWith(browse.mock.calls[1]![3]);
  await act(async () => release([[hit("abc.ts")], false]));
  expect(screen.queryByRole("option")).toBeNull();
  type(input, "@abde");
  await screen.findByText(/file search unavailable/i);
  expect(document.body.textContent).not.toContain("private backend detail");
  fireEvent.keyDown(input, { key: "Escape" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(send).toHaveBeenCalledOnce();
});

it("preserves focus traversal with no matches and explicit send shortcuts while loading", async () => {
  const input = renderComposer();
  type(input, "@none");
  await screen.findByText(/no matching files/i);
  expect(fireEvent.keyDown(input, { key: "Tab" })).toBe(true);
  type(input, "@next");
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  expect(send).toHaveBeenCalledTimes(1);
});

it("normalizes selected Windows paths but never probes a different drive, share or parent", async () => {
  const input = renderComposer();
  for (const outside of ["../a", "..\\a", "\\\\host\\share", "C:\\other", "/outside", "D:/selected/../other"]) {
    type(input, "@" + outside);
    await screen.findByText(/search inside this project/i);
  }
  expect(files).not.toHaveBeenCalled();
  expect(browse).not.toHaveBeenCalled();
  browse.mockResolvedValue([[hit("src/example.ts")], false]);
  type(input, "@d:\\selected\\src\\ex");
  fireEvent.click(await screen.findByRole("option", { name: /example.ts/ }));
  expect(files).not.toHaveBeenCalled();
  expect(browse).toHaveBeenCalledWith(root, null, "src/ex", expect.any(Number));
  expect(toPrompt(composerDraft(HOME)).files).toEqual([root + "/src/example.ts"]);
});

it("leaves email and slash commands alone, and handles quoted paths", () => {
  expect(completionAt("name@host", 9)).toBeNull();
  expect(completionAt("/comp", 5)).toMatchObject({ kind: "command", query: "comp" });
  expect(completionAt('@"my dir/f', 10)).toMatchObject({ kind: "file", query: "my dir/f" });
  expect(messageTokens('@"x y.ts" ')).toEqual([{ kind: "file", value: '@"x y.ts"' }, { kind: "text", value: " " }]);
  const draft = { text: "mail@src/a.ts", images: [], files: [{ rel: "src/a.ts", path: "/p/src/a.ts" }] };
  expect(toPrompt(draft).files).toEqual([]);
  expect(toPrompt({ ...draft, text: "@src/a.ts:2-4" }).files).toEqual(["/p/src/a.ts"]);
});

it("attaches any file from this computer: images as images, the rest by path", async () => {
  native.mockReturnValue(true);
  pick.mockResolvedValue(["C:\\Docs\\my report.pdf", "D:\\selected\\src\\a.ts", "C:\\shot.png", "C:\\broken.png", "\\\\nas\\team\\b.csv"]);
  readImage.mockImplementation(async (_command: string, { path }: { path: string }) => {
    if (path.includes("broken")) throw new Error("not an image");
    return "data:image/png;base64,AAAA";
  });
  const input = renderComposer();
  fireEvent.click(screen.getByRole("button", { name: "Attach Files" }));
  await waitFor(() => expect(composerDraft(HOME).files).toHaveLength(4));
  expect(pick).toHaveBeenCalledWith(expect.not.objectContaining({ filters: expect.anything() }));
  expect(input.value).toBe('@"C:/Docs/my report.pdf" @src/a.ts @C:/broken.png @//nas/team/b.csv ');
  expect(toPrompt(composerDraft(HOME))).toMatchObject({
    files: ["C:/Docs/my report.pdf", root + "/src/a.ts", "C:/broken.png", "//nas/team/b.csv"],
    images: [{ name: "shot.png", mimeType: "image/png", data: "AAAA" }],
  });
});

it("changes nothing when the file picker is cancelled", async () => {
  native.mockReturnValue(true);
  pick.mockResolvedValue(null);
  const input = renderComposer();
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Attach Files" })));
  await waitFor(() => expect(pick).toHaveBeenCalledOnce());
  expect(input.value).toBe("");
});

it("offers only images without access to this computer's files, and opens the picker without editing the draft", () => {
  const input = renderComposer();
  const button = screen.getByRole("button", { name: "Attach Images" });
  expect(button.getAttribute("data-tooltip")).toBe("Attach Images");
  expect(button.hasAttribute("title")).toBe(false);
  const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const open = vi.spyOn(picker, "click").mockImplementation(() => {});
  fireEvent.click(button);
  expect(open).toHaveBeenCalledOnce();
  expect(input.value).toBe("");
  expect(send).not.toHaveBeenCalled();
});

it.each([
  ["Backspace at the end", "Backspace", 7],
  ["Backspace mid-word", "Backspace", 4],
  ["Delete at the start", "Delete", 0],
  ["Delete mid-word", "Delete", 4],
  ["Left at the end", "ArrowLeft", 7],
  ["Left mid-word", "ArrowLeft", 4],
  ["Right at the start", "ArrowRight", 0],
  ["Right mid-word", "ArrowRight", 4],
])("edits a /skill as plain text: %s", (_name, key, caret) => {
  const input = renderComposer();
  type(input, "/review");
  input.setSelectionRange(caret, caret);
  expect(fireEvent.keyDown(input, { key })).toBe(true);
  expect(input.value).toBe("/review");
  expect([input.selectionStart, input.selectionEnd]).toEqual([caret, caret]);
});

it("still removes an accepted @file reference whole, leaving the /skill before it", () => {
  const input = renderComposer();
  act(() => updateComposer(HOME, { files: [{ rel: "src/a.ts", path: root + "/src/a.ts" }] }));
  type(input, "/review @src/a.ts");
  input.setSelectionRange(input.value.length, input.value.length);
  expect(fireEvent.keyDown(input, { key: "Backspace" })).toBe(false);
  expect(input.value).toBe("/review ");
});
