// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { validateSettings } from "../../model/schema";
import { useSettingsDialog } from "../../model/staging";
import { SystemNotificationsRow } from "../SystemNotificationsRow";

const { can, tauri } = vi.hoisted(() => ({ can: vi.fn(), tauri: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: tauri,
  commands: { windowCanNotifyOs: can },
}));

const open = async (os: boolean) => {
  useSettingsDialog.setState({ globalBase: validateSettings({ notifications: { os } }) });
  render(<SystemNotificationsRow />);
  await act(async () => {});
};
const box = () => screen.getByRole("checkbox");
const staged = () => useSettingsDialog.getState().staged["global|notifications.os"]?.value;

beforeEach(() => tauri.mockReturnValue(true));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useSettingsDialog.setState(useSettingsDialog.getInitialState(), true);
});

it("offers the choice where the system shows the app's notifications", async () => {
  can.mockResolvedValue(true);
  await open(false);
  expect(screen.queryByText(/portable/)).toBeNull();
  fireEvent.click(box());
  expect(staged()).toBe(true);
});

it("is off, locked and explained in a portable copy, leaving the saved choice alone", async () => {
  can.mockResolvedValue(false);
  await open(true);
  expect(box()).toBeDisabled();
  expect(box()).not.toBeChecked();
  expect(screen.getByText(/portable version.*Install OmniTerm/)).toBeTruthy();
  expect(staged()).toBeUndefined();
});

it("stays usable when the system can't be asked", async () => {
  can.mockRejectedValue(new Error("no"));
  await open(true);
  expect(box()).toBeEnabled();
  expect(box()).toBeChecked();
});
