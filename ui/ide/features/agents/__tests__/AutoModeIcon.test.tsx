// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { Icon } from "@/ui/icons";
import { modeIcon } from "../composerModel";

it("shows an unfilled, theme-colored Auto outline without recoloring Run or other modes", () => {
  const { container } = render(<Icon name={modeIcon("auto")} size={14} />);
  expect(container.querySelector("svg")).toHaveAttribute("fill", "none");
  expect(container.querySelector("path")).toHaveAttribute("stroke", "currentColor");
  expect(container.querySelector('[fill]:not([fill="none"])')).toBeNull();
  expect(modeIcon("provider/Auto")).toBe(modeIcon("auto"));
  expect(modeIcon("agent")).toBe("run");
  expect(modeIcon("default")).toBe("lock");
  expect(modeIcon("plan")).toBe("todo");
  expect(modeIcon("bypassPermissions")).toBe("unlock");
});
