// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentCommand, AgentConfigOption } from "@/bindings";
import { Composer } from "../Composer";
import { toPrompt } from "../composerModel";
import { composerDraft, useAgents } from "../store";

const initial = useAgents.getState();
const command = (name: string, hint: string | null) =>
  ({ name, description: `Describes ${name}`, hint }) as AgentCommand;
const commands = [command("review", "[pr]"), command("plugin:deploy", "<env>"), command("init", null)];
const mode = {
  id: "mode", name: "Mode", category: "mode", current: "ask",
  values: [{ value: "ask", name: "Ask" }, { value: "plan", name: "Plan" }],
} as unknown as AgentConfigOption;
const send = vi.fn();
const onConfig = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  useAgents.setState(initial, true);
  document.querySelector('meta[name="omniterm-web"]')?.remove();
  vi.unstubAllGlobals();
});

const composer = () => (
  <Composer id="task-a" root="/repo" projectRoot="/repo" placeholder="Reply to the agent" commands={commands}
    history={[]} config={[mode]} onConfig={onConfig} onSubmit={send} />
);
const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
const type = (value: string) => fireEvent.change(box(), { target: { value, selectionStart: value.length } });
const press = (key: string, init: object = {}) => fireEvent.keyDown(box(), { key, ...init });
const fillButton = () => screen.queryByRole("button", { name: "Fill hint" });

it("shows a typed command's argument hint as ghost text, never its description", () => {
  render(composer());
  type("/review ");
  expect(screen.getByText("[pr]")).toBeTruthy();
  expect(screen.queryByText("Describes review")).toBeNull();
  expect(box().value).toBe("/review ");
  expect(box()).toHaveAccessibleDescription(/\[pr\].*Tab.*Escape/);
  type("first do this, then /plugin:deploy ");
  expect(screen.getByText("<env>")).toBeTruthy();
});

it("sends the message without the ghost text", () => {
  render(composer());
  type("/review ");
  press("Enter", { metaKey: true });
  press("Enter", { ctrlKey: true });
  expect(send).toHaveBeenCalled();
  expect(toPrompt(composerDraft("task-a")).text).toBe("/review");
});

it("inserts the hint with Tab, selected so that typing replaces it", async () => {
  render(composer());
  type("/review ");
  expect(press("Tab")).toBe(false);
  expect(box().value).toBe("/review [pr]");
  expect(send).not.toHaveBeenCalled();
  await waitFor(() => expect([box().selectionStart, box().selectionEnd]).toEqual([8, 12]));
  // Inserted, it is ordinary text: the next Tab moves focus.
  expect(press("Tab")).toBe(true);
});

it("shows no hint for part of a name, an unknown command, one without a hint, or after an argument", () => {
  render(composer());
  for (const text of ["/rev ", "/reviews ", "/init ", "/review 12", "/review\n", "see /tmp/review ", "review "]) {
    type(text);
    expect(screen.queryByText("[pr]"), JSON.stringify(text)).toBeNull();
    expect(press("Tab"), JSON.stringify(text)).toBe(true);
    expect(box().value).toBe(text);
  }
});

it("leaves Tab to the completion popup, and shows the hint once the name is complete", () => {
  render(composer());
  type("/rev");
  press("Tab");
  expect(box().value).toBe("/review ");
  expect(screen.getByText("[pr]")).toBeTruthy();
});

it("adds the space before the hint when the name ends the message", () => {
  render(composer());
  type("/review");
  press("Escape");
  press("Tab");
  expect(box().value).toBe("/review [pr]");
});

it("keeps Shift+Tab and modified Tab, and Escape dismisses the hint so that Tab leaves the box", () => {
  render(composer());
  type("/review ");
  press("Tab", { shiftKey: true });
  expect(onConfig).toHaveBeenCalledWith("mode", "plan");
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
    expect(press("Tab", modifier)).toBe(true);
  }
  expect(box().value).toBe("/review ");
  expect(press("Escape")).toBe(false);
  expect(screen.queryByText("[pr]")).toBeNull();
  expect(press("Tab")).toBe(true);
  expect(box().value).toBe("/review ");
  // Dismissed for that text only.
  type("/review x");
  type("/review ");
  expect(screen.getByText("[pr]")).toBeTruthy();
});

function browser(coarse: boolean) {
  const meta = document.createElement("meta");
  meta.name = "omniterm-web";
  document.head.append(meta);
  vi.stubGlobal("matchMedia", () => ({ matches: coarse, addEventListener() {}, removeEventListener() {} }));
}

it("has a button that fills in the hint in a touch browser", () => {
  browser(true);
  render(composer());
  expect(fillButton()).toBeNull();
  type("/review ");
  fireEvent.click(fillButton()!);
  expect(box().value).toBe("/review [pr]");
  expect(send).not.toHaveBeenCalled();
  expect(fillButton()).toBeNull();
});

it("has no such button in the desktop app, which has Tab", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  render(composer());
  type("/review ");
  expect(fillButton()).toBeNull();
});
