/**
 * OmniTerm: font size controls floating at the bottom-right of a pane (− / reset / +), for the
 * editor or the terminal shown in it, like the inspection widget floats at the top-right. A text
 * editor zooms only the one in its own pane, so split windows keep separate sizes; a terminal session or web view zooms itself.
 */
import { useEffect, useState, type RefObject } from "react";
import { EditorView } from "@codemirror/view";
import { IconButton } from "@/ui";
import { stepSurfaceFontZoomAt, stepSurfaceFontZoomWithin } from "@/workbench/contributions";
import { resetFontZoom, stepFontZoom } from "../cm/prefs";
import styles from "./EditorArea.module.css";

/** The text editor shown in `root`, not one of a hidden kept-alive tab. */
function shownEditor(root: Element): EditorView | null {
  for (const el of root.querySelectorAll<HTMLElement>(".cm-editor")) {
    if (!el.closest('[aria-hidden="true"]')) return EditorView.findFromDOM(el);
  }
  return null;
}

/** Steps (or, with 0, resets) the font size of what `root` shows; false when nothing there zooms. */
export function stepPaneFontSize(root: Element, delta: number): boolean {
  if (stepSurfaceFontZoomWithin(root, delta)) return true;
  const view = shownEditor(root);
  if (!view) return false;
  if (delta === 0) resetFontZoom(view);
  else stepFontZoom(view, delta);
  return true;
}

/** An editor pane or a region marked zoomable on its own, such as the terminal tool window. */
const FONT_ZOOM_REGION = "[data-pane-id], [data-font-zoom-region]";

/**
 * Ctrl/⌘+wheel at `target`: steps the font of the terminal under the pointer, else of what the
 * editor pane or terminal dock around it shows, so the wheel never zooms the whole app from inside
 * one of them. False outside those regions, where the app zoom still applies.
 */
export function stepFontZoomAt(target: Element, delta: number): boolean {
  if (stepSurfaceFontZoomAt(target, delta)) return true;
  const region = target.closest(FONT_ZOOM_REGION);
  if (!region) return false;
  stepPaneFontSize(region, delta);
  return true;
}

/** What a pane shows that has a font size of its own: an editor, a terminal or a web view. */
const ZOOMABLE = ".cm-editor, [data-session-tab], [data-font-zoom]";

/** Whether `change` brought something zoomable into `root`, looking only at what changed. */
function bringsZoomable(root: Element, change: MutationRecord): boolean {
  const changed = change.type === "attributes" ? [change.target] : [...change.addedNodes];
  return changed.some(
    (node) =>
      node instanceof Element && root.contains(node) && (node.matches(ZOOMABLE) || !!node.querySelector(ZOOMABLE)),
  );
}

/** Whether `root` shows something zoomable; follows the DOM, since editors mount after the pane. */
function useZoomable(contentRef: RefObject<HTMLElement | null>, key: string): boolean {
  const [zoomable, setZoomable] = useState(false);
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const found = !!root.querySelector(ZOOMABLE);
    setZoomable(found);
    if (found || typeof MutationObserver === "undefined") return;
    // A streaming chat changes its DOM all the time: searching the whole pane for each change
    // costs more the longer the conversation is. Stops watching once found.
    const observer = new MutationObserver((changes) => {
      if (!changes.some((change) => bringsZoomable(root, change))) return;
      setZoomable(true);
      observer.disconnect();
    });
    // The attributes: a mounted terminal is marked once its session is known.
    observer.observe(root, { childList: true, subtree: true, attributeFilter: ["data-session-tab", "data-font-zoom"] });
    return () => observer.disconnect();
  }, [contentRef, key]);
  return zoomable;
}

export function FloatingZoomControls({ contentRef, tabId }: { contentRef: RefObject<HTMLElement | null>; tabId: string }) {
  const zoomable = useZoomable(contentRef, tabId);
  if (!zoomable) return null;
  const step = (delta: number) => {
    const root = contentRef.current;
    if (root) stepPaneFontSize(root, delta);
  };
  return (
    <div className={styles.zoomControls} role="toolbar" aria-label="Font size">
      <IconButton icon="zoom-out" title="Decrease Font Size" size="small" onClick={() => step(-1)} />
      <IconButton icon="actual-size" title="Reset Font Size" size="small" onClick={() => step(0)} />
      <IconButton icon="zoom-in" title="Increase Font Size" size="small" onClick={() => step(1)} />
    </div>
  );
}
