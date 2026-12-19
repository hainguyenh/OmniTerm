// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ChatProfilePicker } from "../ChatProfilePicker";

const profiles = [{ agent: "claude", profileId: "claude-work", profileBindingKey: "verified-binding", displayName: "Work" }];

// The virtualized list measures labels in hidden spans in jsdom. Drive the real keyboard handler.
function choose(picker: HTMLElement, key: "Home" | "End") {
  fireEvent.click(picker);
  const list = document.querySelector<HTMLElement>("[data-autofocus]");
  if (!list) throw new Error("Expected an open profile list");
  fireEvent.keyDown(list, { key });
  fireEvent.keyDown(list, { key: "Enter" });
}

it("shows the selected display name, switches to the default, and hides profiles of other providers", () => {
  const onChange = vi.fn();
  const view = render(<ChatProfilePicker provider="claude" profiles={profiles} profileId="claude-work" profileBindingKey="verified-binding" disabled={false} onChange={onChange} />);
  const picker = screen.getByRole("button", { name: "Chat profile" });
  expect(picker).toHaveTextContent("Work");
  choose(picker, "Home");
  expect(onChange).toHaveBeenCalledExactlyOnceWith(null);
  view.rerender(<ChatProfilePicker provider="codex" profiles={profiles} disabled={false} onChange={onChange} />);
  expect(screen.queryByRole("button", { name: "Chat profile" })).toBeNull();
});

it("shows unavailable instead of silently selecting the default or rendering a stale stored id", () => {
  const onChange = vi.fn();
  render(<ChatProfilePicker provider="claude" profiles={profiles} profileId="/old/private/path" disabled={false} onChange={onChange} />);
  const picker = screen.getByRole("button", { name: "Chat profile" });
  expect(picker).toHaveTextContent("Unavailable profile");
  expect(picker).not.toHaveTextContent("private");
  expect(onChange).not.toHaveBeenCalled();
  choose(picker, "End");
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ profileId: "claude-work", profileBindingKey: "verified-binding" });
});

it("shows launcher names as disabled and skips them when choosing with the keyboard", () => {
  // Give the virtual list a measured viewport; jsdom has no layout.
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(144);
  try {
    const onChange = vi.fn();
    render(<ChatProfilePicker
      provider="claude"
      profiles={profiles}
      terminals={[
        { label: "Unrelated local name", command: "claude-extra" },
        { label: "Same name as a config", command: "claude-work" },
      ]}
      disabled={false}
      onChange={onChange}
    />);
    const picker = screen.getByRole("button", { name: "Chat profile" });
    fireEvent.click(picker);
    const marker = screen.getByRole("option", { name: "claude-extra · Terminal only" });
    expect(marker).toHaveAttribute("aria-disabled", "true");
    // Every row carries an icon: the provider for the default, plus for create, a person or a terminal.
    for (const option of screen.getAllByRole("option")) expect(option.querySelector("svg")).not.toBeNull();
    expect(screen.getByRole("option", { name: "claude-work · Terminal only" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(marker);
    expect(onChange).not.toHaveBeenCalled();
    const list = document.querySelector<HTMLElement>("[data-autofocus]");
    if (!list) throw new Error("Expected the profile list to remain open");
    fireEvent.keyDown(list, { key: "End" });
    fireEvent.keyDown(list, { key: "Enter" });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ profileId: "claude-work", profileBindingKey: "verified-binding" });
  } finally {
    height.mockRestore();
  }
});

it("also makes the profile picker available for informational launcher-only results", () => {
  const terminals = [{ label: "Local shortcut", command: "claude-extra" }];
  const view = render(<ChatProfilePicker provider="claude" profiles={[]} terminals={terminals} disabled={false} onChange={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Chat profile" })).toHaveTextContent("Default profile");
  view.rerender(<ChatProfilePicker provider="codex" profiles={[]} terminals={terminals} disabled={false} onChange={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "Chat profile" })).toBeNull();
});

it("shows a usable Default profile before a fresh Claude registry has loaded any names", () => {
  const onChange = vi.fn();
  render(<ChatProfilePicker provider="claude" profiles={[]} disabled={false} onChange={onChange} />);
  const picker = screen.getByRole("button", { name: "Chat profile" });
  expect(picker).toHaveTextContent("Default profile");
  expect(onChange).not.toHaveBeenCalled();
  choose(picker, "Home");
  expect(onChange).toHaveBeenCalledExactlyOnceWith(null);
});
