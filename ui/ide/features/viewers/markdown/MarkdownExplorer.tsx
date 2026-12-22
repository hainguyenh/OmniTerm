import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { isLive, usePlugins } from "@/features/plugins/store";
import { useTx } from "@/platform/i18n";
import { isTauri } from "@/platform/ipc";
import { markdownExplorerPreview } from "@/platform/languageSettings";
import { useProject } from "@/platform/project";
import { tooltipAttrs } from "@/ui";
import styles from "./MarkdownExplorer.module.css";

const ID = "omniterm.markdown-explorer";

export function useMarkdownExplorer(): boolean {
  const preferred = useProject((s) => s.settings == null ? null : markdownExplorerPreview(s.settings));
  const bundled = usePlugins((s) => s.plugins.find((p) => p.id === ID));
  const pluginsReady = usePlugins((s) => s.loaded && s.error === null);
  // Restored tabs must not briefly enable a reader the user switched off.
  // An initialized list without the package is normal on a first launch.
  if (isTauri() && (preferred === null || !pluginsReady)) return false;
  return preferred !== false && (!bundled || isLive(bundled.status));
}

interface Heading {
  node: HTMLElement;
  label: string;
  level: number;
}

/** The outline reads the *rendered, sanitized* preview, never a new parser or
 * the whole IDE DOM. Using element references also handles repeated titles. */
export function MarkdownExplorerOutline({
  preview, revision,
}: {
  preview: RefObject<HTMLDivElement | null>;
  revision: string;
}) {
  const tx = useTx();
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [active, setActive] = useState<HTMLElement | null>(null);
  const [closed, setClosed] = useState(false);
  const jumpTop = useRef<number | null>(null);
  useLayoutEffect(() => {
    const root = preview.current;
    if (!root) return;
    const entries = Array.from(root.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"))
      .map((node) => ({ node, label: node.textContent?.trim() ?? "", level: Number(node.tagName[1]) }))
      .filter((h) => h.label.length > 0);
    setHeadings(entries);
    jumpTop.current = null;
    let frame = 0;
    const update = () => {
      frame = 0;
      // The last short section may not reach the top of the scrollport.
      // Keep the selected heading until the reader actually scrolls again.
      if (jumpTop.current !== null && Math.abs(root.scrollTop - jumpTop.current) < 1) return;
      jumpTop.current = null;
      const threshold = root.getBoundingClientRect().top + 28;
      let current = entries[0]?.node ?? null;
      for (const { node } of entries) {
        if (!node.getClientRects().length) continue;
        if (node.getBoundingClientRect().top > threshold) break;
        current = node;
      }
      setActive(current);
    };
    const scrolled = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    root.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      root.removeEventListener("scroll", scrolled);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [preview, revision]);

  const reveal = ({ node }: Heading) => {
    const root = preview.current;
    if (!root?.contains(node)) return;
    for (let p = node.parentElement; p && p !== root; p = p.parentElement) {
      if (p instanceof HTMLDetailsElement) p.open = true;
    }
    root.scrollTop += node.getBoundingClientRect().top - root.getBoundingClientRect().top - 12;
    if (!node.hasAttribute("tabindex")) {
      node.tabIndex = -1;
      node.addEventListener("blur", () => node.removeAttribute("tabindex"), { once: true });
    }
    node.focus({ preventScroll: true });
    jumpTop.current = root.scrollTop;
    setActive(node);
  };
  if (!headings.length) return null;
  const firstLevel = headings.reduce((level, h) => Math.min(level, h.level), 6);
  return (
    <nav className={styles.outline} aria-label={tx("On this page")} data-collapsed={closed}>
      <button
        type="button"
        className={styles.outlineHeading}
        aria-expanded={!closed}
        onClick={() => setClosed((value) => !value)}
      >
        {tx("On this page")}
      </button>
      {!closed && (
        <ol className={styles.outlineList}>
          {headings.map((entry, index) => (
            <li key={index}>
              <button
                type="button"
                className={styles.outlineLink}
                style={{ paddingInlineStart: `${8 + 7 * (entry.level - firstLevel)}px` }}
                onClick={() => reveal(entry)}
                aria-current={entry.node === active ? "location" : undefined}
                {...tooltipAttrs(entry.label, undefined, true)}
              >{entry.label}</button>
            </li>
          ))}
        </ol>
      )}
    </nav>
  );
}
