// @vitest-environment jsdom
import { expect, it } from "vitest";
import { BEHAVIOR_PAGES } from "../../pages/behavior";
import { SystemNotificationsRow } from "../../pages/SystemNotificationsRow";
import { validateNotifications } from "../behaviorSchema";
import { validateSettings } from "../schema";

it("keeps the system notification choice, off unless it was made", () => {
  expect(validateNotifications({}).os).toBe(false);
  expect(validateNotifications({ os: "yes" }).os).toBe(false);
  expect(validateNotifications({ os: true }).os).toBe(true);
});

it("keeps the suggested message choice, off unless it was made", () => {
  expect(validateSettings({}).agents.promptSuggestions).toBe(false);
  expect(validateSettings({ agents: { promptSuggestions: true } }).agents.promptSuggestions).toBe(true);
});

it("offers the choice on the Notifications page", () => {
  const page = BEHAVIOR_PAGES.find((p) => p.id === "notifications");
  expect(page?.sections?.flatMap((s) => s.options)).toContainEqual({
    kind: "custom",
    label: "Use system notifications instead of in-app balloons",
    component: SystemNotificationsRow,
  });
});
