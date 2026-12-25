/**
 * The composer's layout, measured from what is painted: the box's height, the painted text's
 * width and offset, and whether the text reaches the figures in the box's top right corner.
 * It is measured again on every change of the draft and whenever the box is resized (a split,
 * a drag, a tab shown again); text wraps differently at every width.
 */
import { useCallback, useEffect, useLayoutEffect, type RefObject } from "react";

/** Room left between the figures and what is painted beside them. */
const GAP = 6;

interface Parts {
  box: RefObject<HTMLDivElement | null>;
  textarea: RefObject<HTMLTextAreaElement | null>;
  underlay: RefObject<HTMLDivElement | null>;
  /** The figures, absolutely positioned in the box. */
  stats: RefObject<HTMLDivElement | null>;
}

const overlaps = (a: DOMRect, b: DOMRect) =>
  a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0 &&
  a.left < b.right + GAP && a.right > b.left - GAP && a.top < b.bottom && a.bottom > b.top;

/** The part of `rect` that `frame` shows: text scrolled out of the box covers nothing. */
function clip(rect: DOMRect, frame: DOMRect): DOMRect {
  const left = Math.max(rect.left, frame.left);
  const top = Math.max(rect.top, frame.top);
  return {
    left, top,
    right: Math.min(rect.right, frame.right),
    bottom: Math.min(rect.bottom, frame.bottom),
    width: Math.min(rect.right, frame.right) - left,
    height: Math.min(rect.bottom, frame.bottom) - top,
  } as DOMRect;
}

/** Whether painted text or an attachment's chip lies under the figures. */
function covered(box: HTMLElement, underlay: HTMLElement, stats: DOMRect, empty: boolean, reserved: boolean): boolean {
  for (const chip of box.querySelectorAll("[data-chip]")) {
    if (overlaps(chip.getBoundingClientRect(), stats)) return true;
  }
  const frame = underlay.getBoundingClientRect();
  // Empty, the box paints a placeholder or a suggestion: it wraps before them where room was
  // reserved, and otherwise fills the field.
  if (empty) return !reserved && overlaps(frame, stats);
  const range = document.createRange();
  range.selectNodeContents(underlay);
  return Array.from(range.getClientRects?.() ?? []).some((rect) => overlaps(clip(rect, frame), stats));
}

export function useComposerGeometry(
  { box, textarea, underlay, stats }: Parts,
  maxHeight: number,
  { text, ghost, placeholder, images }: { text: string; ghost?: string; placeholder: string; images: number },
) {
  /** Cheap enough for every scroll. */
  const sync = useCallback(() => {
    const el = textarea.current;
    const painted = underlay.current;
    const corner = stats.current;
    if (!el || !painted) return;
    // A textarea that scrolls loses content width to its scrollbar: give the underlay the
    // same width and offset, or a long prompt wraps a line earlier and the text drifts.
    const scrollbar = el.offsetWidth - el.clientWidth;
    painted.style.right = `${scrollbar}px`;
    painted.scrollTop = el.scrollTop;
    if (!corner || !box.current) return;
    corner.style.marginRight = scrollbar > 0 ? `${scrollbar}px` : "";
    const rect = corner.getBoundingClientRect();
    corner.style.visibility = rect.width > 0 && covered(box.current, painted, rect, !el.value, !!el.style.paddingRight) ? "hidden" : "";
  }, [box, textarea, underlay, stats]);

  const measure = useCallback(() => {
    const el = textarea.current;
    const painted = underlay.current;
    // Not laid out (a hidden tab, a collapsed pane): every line would measure as one letter
    // wide. The resize observer calls again once it is shown.
    if (!el || !painted || !el.clientWidth) return;
    // An empty box wraps its placeholder or suggestion before the figures, unless that would
    // leave it less than half its width: then the figures step aside instead.
    const corner = stats.current?.getBoundingClientRect();
    const field = el.getBoundingClientRect();
    const wanted = !el.value && corner && corner.width > 0 && corner.bottom > field.top
      ? Math.max(0, Math.round(field.right - corner.left + GAP))
      : 0;
    const reserve = wanted <= el.clientWidth / 2 ? wanted : 0;
    el.style.paddingRight = painted.style.paddingRight = reserve ? `${reserve}px` : "";
    el.style.height = "auto";
    // Grow with the text, up to a limit. A suggestion is painted by the underlay only.
    const suggested = painted.dataset.ghost === undefined ? 0 : painted.scrollHeight;
    el.style.height = `${Math.min(Math.max(el.scrollHeight, suggested), maxHeight)}px`;
    // After the height: the scrollbar depends on it.
    sync();
  }, [textarea, underlay, stats, maxHeight, sync]);

  useLayoutEffect(measure, [measure, text, ghost, placeholder, images]);

  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    let frame = 0;
    // In the next frame: measuring resizes the observed box itself.
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    for (const el of [textarea.current, stats.current]) if (el) observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [textarea, stats, measure]);

  return sync;
}
