// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { validateSettings } from "../../model/schema";
import { useSettingsDialog } from "../../model/staging";
import { AgentNotificationSettings } from "../AgentNotificationSettings";

afterEach(() => {
  cleanup();
  useSettingsDialog.setState(useSettingsDialog.getInitialState(), true);
});

const box = (name: string) => screen.getByRole("checkbox", { name });

it("stages four independent preferences and preserves unrelated notification groups through reload", () => {
  const tools = { display: "sticky", log: false };
  useSettingsDialog.setState({ globalBase: validateSettings({ notifications: { groups: { tools } } }) });
  const page = render(<AgentNotificationSettings />);
  expect(screen.getAllByRole("checkbox")).toHaveLength(4);
  expect(box("Chat wrapper: Agent finished")).toBeChecked();
  expect(box("Chat wrapper: Needs your input")).toBeChecked();
  expect(box("AI terminal: Agent finished")).toBeChecked();
  expect(box("AI terminal: Needs your input")).toBeChecked();
  fireEvent.click(box("Chat wrapper: Agent finished"));
  fireEvent.click(box("AI terminal: Agent finished"));
  fireEvent.click(box("AI terminal: Needs your input"));
  const groups = useSettingsDialog.getState().staged["global|notifications.groups"]?.value;
  expect(groups).toEqual({
    tools, "agent-chat-finished": { display: "none", log: false }, "agent-terminal-finished": { display: "none", log: false },
    "agent-terminal-input": { display: "none", log: false },
  });
  page.unmount();
  useSettingsDialog.setState({ globalBase: validateSettings({ notifications: { groups } }), staged: {} });
  render(<AgentNotificationSettings />);
  expect(box("Chat wrapper: Agent finished")).not.toBeChecked();
  expect(box("Chat wrapper: Needs your input")).toBeChecked();
  expect(box("AI terminal: Agent finished")).not.toBeChecked();
  expect(box("AI terminal: Needs your input")).not.toBeChecked();
});

it("does not opt legacy users back into disabled External Tools balloons", () => {
  useSettingsDialog.setState({
    globalBase: validateSettings({ notifications: { groups: { tools: { display: "none" } } } }),
  });
  render(<AgentNotificationSettings />);
  for (const checkbox of screen.getAllByRole("checkbox")) expect(checkbox).not.toBeChecked();
});
