// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ContextMenuHost, hideContextMenu } from "@/ui/Menu";
import { useProject } from "@/platform/project";
import { notificationsStripeMenu } from "../Notifications";
import { notify, useNotifications } from "../notificationStore";
import { ToolWindowStripe } from "../toolwindows/ToolWindows";
import { unreadCount } from "../unreadBadge";

const tool = {
  id: "notifications",
  title: "Notifications",
  icon: "bell",
  anchor: "right" as const,
  component: () => null,
  stripe: "shown" as const,
  stripeMenu: notificationsStripeMenu,
};
const hidden = { left: null, "left-split": null, bottom: null, "bottom-split": null, right: null, "right-split": null };

beforeEach(() => {
  useProject.setState({ settings: {} });
  useNotifications.setState({ items: [] });
  vi.stubGlobal("AudioContext", undefined);
});

afterEach(() => {
  cleanup();
  hideContextMenu();
  vi.unstubAllGlobals();
});

function openMenu() {
  render(
    <>
      <ToolWindowStripe side="right" windows={[tool]} visible={hidden} />
      <ContextMenuHost />
    </>,
  );
  fireEvent.contextMenu(screen.getByRole("button", { name: "Notifications" }));
  return screen.getByRole("menuitem", { name: "Clear All Notifications" });
}

it("clears the list and the unread badge from the stripe button's menu, above its usual entries", () => {
  notify({ level: "info", title: "One" });
  notify({ level: "error", title: "Two" });
  expect(unreadCount(useNotifications.getState().items)).toBe(2);
  const item = openMenu();
  expect(screen.getByRole("menuitem", { name: "Hide" })).toBeTruthy();
  fireEvent.click(item);
  expect(useNotifications.getState().items).toEqual([]);
  expect(unreadCount(useNotifications.getState().items)).toBe(0);
});

it("offers the entry disabled when there is nothing to clear", () => {
  expect(openMenu().getAttribute("aria-disabled")).toBe("true");
});
