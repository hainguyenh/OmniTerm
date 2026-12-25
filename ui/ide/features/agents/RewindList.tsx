/** Picks the message to rewind to: a search box over the messages, driven by keys, taps or clicks. */
import { useId, useState, type KeyboardEvent, type RefObject } from "react";
import { useTx, tx } from "@/platform/i18n";
import { isImeKey } from "@/platform/ime";
import { Popup, SearchField } from "@/ui";
import { formatSentAt } from "./conversation";
import type { RewindPoint, UserEntry } from "./rewindPoints";
import styles from "./RewindList.module.css";

/** Enough of a long prompt to recognise it; the search reads all of it. */
const PREVIEW_LENGTH = 200;

function preview(entry: UserEntry): string {
  const line = entry.text.replace(/\s+/g, " ").trim() || entry.attachments.join(", ") || tx("Empty message");
  return line.length > PREVIEW_LENGTH ? `${line.slice(0, PREVIEW_LENGTH)}…` : line;
}

/** Every typed word, somewhere in the message or its attachments' names. */
function matches(entry: UserEntry, words: string[]): boolean {
  const text = `${entry.text} ${entry.attachments.join(" ")}`.toLowerCase();
  return words.every((word) => text.includes(word));
}

export function RewindList({
  anchor,
  points,
  onPick,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>;
  points: RewindPoint[];
  onPick: (point: RewindPoint) => void;
  onClose: () => void;
}) {
  const tx = useTx();
  const id = useId();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = points.filter((point) => matches(point.entry, words));
  // The conversation can grow or shrink under an open list.
  const active = Math.min(at, shown.length - 1);
  const optionId = (turn: number) => `${id}-${turn}`;
  const move = (to: number) => {
    // Past an end, on to the other one, as in a menu.
    const next = (to + shown.length) % Math.max(1, shown.length);
    setAt(next);
    const point = shown[next];
    if (point) document.getElementById(optionId(point.turn))?.scrollIntoView?.({ block: "nearest" });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(e.nativeEvent)) return;
    if (e.key === "ArrowDown") move(active + 1);
    else if (e.key === "ArrowUp") move(active - 1);
    else if (e.key === "Enter") {
      const point = shown[active];
      if (point) onPick(point);
    } else return;
    e.preventDefault();
  };
  return (
    <Popup open anchor={anchor} placement="bottom-end" onClose={onClose} className={styles.popup} aria-label={tx("Rewind")} trapFocus>
      <SearchField
        data-autofocus
        role="combobox"
        aria-expanded
        aria-controls={id}
        aria-activedescendant={shown[active] ? optionId(shown[active].turn) : undefined}
        aria-label={tx("Search messages")}
        placeholder={tx("Search messages")}
        value={query}
        onChange={(value) => {
          setQuery(value);
          setAt(0);
        }}
        onKeyDown={onKeyDown}
      />
      <div id={id} role="listbox" aria-label={tx("Rewind")} className={styles.list}>
        {shown.map((point, index) => (
          <div
            key={point.turn}
            id={optionId(point.turn)}
            role="option"
            aria-label={preview(point.entry)}
            aria-selected={index === active}
            className={styles.option}
            onPointerMove={() => setAt(index)}
            onClick={() => onPick(point)}
          >
            {(point.entry.sentMs != null || point.lines) && (
              <span className={styles.meta}>
                {point.entry.sentMs != null && <span>{formatSentAt(point.entry.sentMs)}</span>}
                {point.lines && (
                  <span className={styles.lines}>
                    <span className={styles.added}>+{point.lines.added}</span>{" "}
                    <span className={styles.removed}>−{point.lines.removed}</span>
                  </span>
                )}
              </span>
            )}
            <span className={styles.text} data-message-text="">
              {preview(point.entry)}
            </span>
          </div>
        ))}
      </div>
      {!shown.length && (
        <p role="status" className={styles.empty}>
          {tx("No matching messages")}
        </p>
      )}
    </Popup>
  );
}
