/** @vitest-environment jsdom */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FloatingZoomControls } from "../EditorZoom";

/** A pane's content, filled and changed by hand, with the controls watching it. */
function watched(html = "") {
  const pane = document.createElement("div");
  pane.innerHTML = html;
  document.body.append(pane);
  const ref = { current: pane };
  const view = render(<FloatingZoomControls contentRef={ref} tabId="a" />);
  return { pane, ref, view };
}

/** Changes the pane and lets its observer run. */
const change = (edit: () => void) => act(async () => edit());
const element = (html: string) => {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  return holder.firstElementChild!;
};
const controls = () => screen.queryByRole("toolbar", { name: "Font size" });

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe("watching a pane for something zoomable", () => {
  it.each([
    ["an editor", `<div class="cm-editor"></div>`],
    ["a terminal", `<div data-session-tab="s1"></div>`],
    ["a marked view", `<div data-font-zoom></div>`],
  ])("shows the controls when %s mounts later", async (_, html) => {
    const { pane } = watched("<p>chat</p>");
    expect(controls()).toBeNull();
    await change(() => pane.append(element(html)));
    expect(controls()).not.toBeNull();
  });

  it("finds content that arrives inside an added node", async () => {
    const { pane } = watched("<div></div>");
    await change(() => pane.firstElementChild!.append(element(`<section><div><div class="cm-editor"></div></div></section>`)));
    expect(controls()).not.toBeNull();
  });

  it("notices a terminal that gets its session after it mounted", async () => {
    const { pane } = watched("<div></div>");
    // The session's mark is set on an element already there, and output follows.
    await change(() => pane.firstElementChild!.setAttribute("data-session-tab", "s1"));
    await change(() => pane.firstElementChild!.append(element("<span>output</span>")));
    expect(controls()).not.toBeNull();
  });

  it("ignores a node that left the pane again before it was looked at", async () => {
    const { pane } = watched();
    await change(() => {
      const gone = element(`<div class="cm-editor"></div>`);
      pane.append(gone);
      gone.remove();
    });
    expect(controls()).toBeNull();
  });

  it("does not search the whole pane again for each change of a streaming chat", async () => {
    const { pane } = watched("<div><p>earlier</p></div>");
    const searches = vi.spyOn(pane, "querySelector");
    for (let chunk = 0; chunk < 5; chunk++) {
      await change(() => pane.firstElementChild!.append(element(`<p>chunk ${chunk}</p>`), document.createTextNode("more")));
    }
    expect(searches).not.toHaveBeenCalled();
    expect(controls()).toBeNull();
  });

  it("stops watching once it found something", async () => {
    const { pane } = watched();
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    await change(() => pane.append(element(`<div class="cm-editor"></div>`)));
    expect(disconnect).toHaveBeenCalled();
    disconnect.mockRestore();
  });

  it("looks again when the pane shows another tab", async () => {
    const { pane, ref, view } = watched(`<div class="cm-editor"></div>`);
    expect(controls()).not.toBeNull();
    pane.innerHTML = "<p>chat</p>";
    view.rerender(<FloatingZoomControls contentRef={ref} tabId="b" />);
    expect(controls()).toBeNull();
    await change(() => pane.append(element(`<div data-font-zoom></div>`)));
    expect(controls()).not.toBeNull();
  });
});
