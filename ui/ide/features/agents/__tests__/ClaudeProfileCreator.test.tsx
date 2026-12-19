// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ChatProfilePicker } from "../ChatProfilePicker";
import { useChatProfiles } from "../chatProfiles";

const actions = vi.hoisted(() => ({ create: vi.fn(), list: vi.fn(), copy: vi.fn(), select: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: () => true,
  call: async (result: unknown) => result,
  commands: { createClaudeProfile: actions.create, listAgentChatProfiles: actions.list },
}));
vi.mock("@/platform/clipboard", () => ({ writeClipboardText: actions.copy }));

const old = { agent: "claude", profileId: "claude-work", displayName: "Work", profileBindingKey: "existing" };
const fresh = { agent: "claude", profileId: "claude-dev", displayName: "Dev", profileBindingKey: "fresh" };

function Picker() {
  return <ChatProfilePicker provider="claude" profiles={useChatProfiles()} canCreate disabled={false} onChange={actions.select} />;
}

function button(name: string) {
  return screen.getByRole("button", { name });
}

async function open() {
  render(<Picker />);
  fireEvent.click(button("Chat profile"));
  fireEvent.click(await screen.findByRole("option", { name: "Create Claude profile…" }));
  return screen.findByRole("textbox", { name: "Profile name" });
}

beforeEach(() => {
  vi.resetAllMocks();
  actions.list.mockResolvedValue([old]);
  actions.copy.mockResolvedValue(undefined);
  actions.create.mockResolvedValue(fresh);
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
  return () => height.mockRestore();
});

it("starts empty and requires a valid, unique name before submission; cancel is harmless", async () => {
  const input = await open();
  expect(button("Settings source")).toHaveTextContent("Start empty");
  // The chosen settings source, and each field label, shows its icon.
  expect(button("Settings source").querySelector("svg")).not.toBeNull();
  expect(screen.getByText("Profile name").querySelector("svg")).not.toBeNull();
  expect(screen.getByText("Settings").querySelector("svg")).not.toBeNull();
  for (const value of ["", "../x", "x&y", "x".repeat(41), "WORK"]) {
    fireEvent.change(input, { target: { value } });
    expect(button("Create profile")).toBeDisabled();
  }
  expect(screen.getByRole("alert")).toHaveTextContent("already exists");
  fireEvent.click(button("Cancel"));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(actions.create).not.toHaveBeenCalled();
  expect(actions.select).not.toHaveBeenCalled();
});

it("passes only the source binding, refreshes the registry and waits for explicit use", async () => {
  const input = await open();
  fireEvent.change(input, { target: { value: " dev " } });
  fireEvent.click(button("Settings source"));
  fireEvent.click(await screen.findByRole("option", { name: "Copy preferences from Work" }));
  actions.list.mockResolvedValue([old, fresh]);
  fireEvent.click(button("Create profile"));
  const use = await screen.findByRole("button", { name: "Use profile" });
  expect(actions.create).toHaveBeenCalledExactlyOnceWith("dev", "claude-work", "existing");
  expect(actions.list).toHaveBeenCalledTimes(2);
  expect(actions.select).not.toHaveBeenCalled();
  expect(actions.copy).not.toHaveBeenCalled();
  fireEvent.click(button("Copy sign-in command"));
  await screen.findByText("Copied");
  expect(actions.copy).toHaveBeenCalledWith(expect.stringMatching(/CLAUDE_CONFIG_DIR.*\.claude-dev.*claude auth login/));
  fireEvent.click(use);
  expect(actions.select).toHaveBeenCalledExactlyOnceWith({ profileId: "claude-dev", profileBindingKey: "fresh" });
});

it("never adopts a rebound alias after creation", async () => {
  const input = await open();
  fireEvent.change(input, { target: { value: "dev" } });
  actions.list.mockResolvedValue([{ ...fresh, profileBindingKey: "mismatch" }]);
  fireEvent.click(button("Create profile"));
  expect(await screen.findByRole("button", { name: "Use profile" })).toBeDisabled();
  fireEvent.click(screen.getByText("Close"));
  expect(actions.select).not.toHaveBeenCalled();
});

it("does not show raw unexpected errors or change the selection after failure", async () => {
  const input = await open();
  actions.create.mockRejectedValueOnce(new Error("private data"));
  fireEvent.change(input, { target: { value: "dev" } });
  fireEvent.click(button("Create profile"));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Could not create"));
  expect(screen.queryByText(/private data/)).toBeNull();
  expect(button("Create profile")).toBeEnabled();
  expect(actions.select).not.toHaveBeenCalled();
});
