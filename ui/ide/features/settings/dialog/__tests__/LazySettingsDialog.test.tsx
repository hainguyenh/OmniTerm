// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useSettingsDialog } from "../../model/staging";
import { LazySettingsDialog, unloadBuiltinPages } from "../LazySettingsDialog";

const register = vi.hoisted(() => vi.fn(() => () => {}));
vi.mock("../../pages/registry", () => ({ registerBuiltinPages: register }));
vi.mock("../SettingsDialog", () => ({ SettingsDialog: () => null }));

afterEach(() => {
  act(() => useSettingsDialog.setState({ open: false }));
  unloadBuiltinPages();
});

it("loads the built-in pages again when the workbench is mounted again under an open dialog", async () => {
  useSettingsDialog.setState({ open: true });
  const first = render(<LazySettingsDialog />);
  await vi.waitFor(() => expect(register).toHaveBeenCalledTimes(1));
  first.unmount();
  unloadBuiltinPages();
  render(<LazySettingsDialog />);
  await vi.waitFor(() => expect(register).toHaveBeenCalledTimes(2));
});
