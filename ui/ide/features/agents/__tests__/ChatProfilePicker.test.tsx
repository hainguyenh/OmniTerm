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
