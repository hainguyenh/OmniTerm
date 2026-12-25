/**
 * The messages waiting for the turn to end: reorder, merge into the one before, send now, edit or
 * drop. A message is moved by dragging its row anywhere but on a button (mouse, pen or finger),
 * with ↑ / ↓ on its focused handle, or from the menu a tap on the handle opens. Everything names messages by id:
 * the queue drains meanwhile, and the backend refuses what is no longer as it was shown.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import type { AgentQueued, AgentTask } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { notifications } from "@/workbench/contributions";
import { Icon, IconButton, T, showContextMenu, tooltipAttrs } from "@/ui";
import { isBusy } from "./model";
import { editQueued, mergeQueued, moveQueued, removeQueued, sendQueuedNow } from "./store";
import styles from "./QueuedMessages.module.css";

/** A press that moves less than this is a tap, not a drag. */
const DRAG_THRESHOLD = 4;

/** `before`: the message the dragged one would land in front of; `null`: the end. */
interface Drag {
  id: string;
  before: string | null;
}

const fail = (e: unknown) =>
  notifications().notify({ level: "error", title: "Couldn't update the queue", body: String(e) });

export function QueuedMessages({ task }: { task: AgentTask }) {
  const tx = useTx();
  const queue = task.queue;
  const [working, setWorking] = useState(false);
  // Read by handlers that run later (a menu entry, a second click before the next paint).
  const inFlight = useRef(false);
  const latest = useRef(queue);
  latest.current = queue;
  const rows = useRef(new Map<string, HTMLDivElement>());
  const press = useRef<{ id: string; y: number; dragged: boolean } | null>(null);
  const dragEnded = useRef(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const refocus = useRef<string | null>(null);
  const busy = isBusy(task.status);
  const canSteer = (images: number) =>
    task.status === "running" && !!task.capabilities?.steer && (!images || !!task.capabilities.images);

  /** One change at a time: a message on its way is neither moved, merged nor sent again. */
  const run = (action: () => Promise<unknown>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setWorking(true);
    void action()
      .catch(fail)
      .finally(() => {
        inFlight.current = false;
        setWorking(false);
      });
  };

  const move = (id: string, before: string | null) => {
    const now = latest.current;
    const from = now.findIndex((q) => q.id === id);
    // Gone, or already there.
    if (from < 0 || before === id || before === (now[from + 1]?.id ?? null)) return;
    run(() => moveQueued(task.id, id, before));
  };

  const step = (id: string, by: -1 | 1) => {
    const now = latest.current;
    const from = now.findIndex((q) => q.id === id);
    if (from < 0 || from + by < 0 || from + by >= now.length) return;
    refocus.current = id;
    move(id, (by < 0 ? now[from - 1] : now[from + 2])?.id ?? null);
  };

  // A moved row may lose the focus as the list is repainted; its handle takes it back, unless
  // the user has gone elsewhere meanwhile.
  const order = queue.map((q) => q.id).join(" ");
  useLayoutEffect(() => {
    const id = refocus.current;
    if (!id) return;
    refocus.current = null;
    const focused = document.activeElement;
    if (focused !== document.body && ![...rows.current.values()].some((row) => row.contains(focused))) return;
    rows.current.get(id)?.querySelector<HTMLButtonElement>("[data-handle]")?.focus();
  }, [order]);

  const dropBefore = (y: number, dragged: string) =>
    latest.current.find((q) => {
      const rect = q.id === dragged ? undefined : rows.current.get(q.id)?.getBoundingClientRect();
      return !!rect && y < rect.top + rect.height / 2;
    })?.id ?? null;

  const endDrag = () => {
    press.current = null;
    setDrag(null);
  };

  const dragging = drag && queue.some((q) => q.id === drag.id) ? drag : null;
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      endDrag();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dragging]);

  const dragProps = (id: string) => ({
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const button = (e.target as Element).closest("button");
      if (button && !button.matches("[data-handle]:enabled")) return;
      // Moves keep coming once the pointer has left the row. The handle captures its own press:
      // the click that follows goes to whoever holds the pointer, and a tap opens its menu.
      (button ?? e.currentTarget).setPointerCapture?.(e.pointerId);
      dragEnded.current = false;
      press.current = { id, y: e.clientY, dragged: false };
    },
    onPointerMove: (e: PointerEvent) => {
      const current = press.current;
      if (!current || (!current.dragged && Math.abs(e.clientY - current.y) < DRAG_THRESHOLD)) return;
      current.dragged = true;
      setDrag({ id: current.id, before: dropBefore(e.clientY, current.id) });
    },
    onPointerUp: (e: PointerEvent) => {
      const current = press.current;
      endDrag();
      if (!current?.dragged) return;
      dragEnded.current = true;
      move(current.id, dropBefore(e.clientY, current.id));
    },
    onPointerCancel: endDrag,
    // Also when the list repaints under the pointer (reordered from another window).
    onLostPointerCapture: endDrag,
  });

  const handleProps = (id: string) => ({
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      step(id, e.key === "ArrowUp" ? -1 : 1);
    },
    onClick: (e: MouseEvent<HTMLButtonElement>) => {
      // The click that ends a drag is not a tap; a key's click (detail 0) always is.
      if (dragEnded.current && e.detail) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const index = latest.current.findIndex((q) => q.id === id);
      showContextMenu({ x: rect.left, y: rect.bottom }, [
        { label: "Move up", icon: "arrow-up", disabled: index <= 0, run: () => step(id, -1) },
        { label: "Move down", icon: "arrow-down", disabled: index >= latest.current.length - 1, run: () => step(id, 1) },
      ]);
    },
  });

  /** Where the drop line goes: above the row it lands before, or below the last other one. */
  const dropMark = (q: AgentQueued) => {
    if (!dragging || q.id === dragging.id) return undefined;
    if (dragging.before !== null) return q.id === dragging.before ? "before" : undefined;
    return q.id === queue.findLast((other) => other.id !== dragging.id)?.id ? "after" : undefined;
  };

  return (
    <div className={styles.queue} aria-label={tx("Queued messages")}>
      {queue.map((q, index) => {
        const previous = queue[index - 1];
        const movable = queue.length > 1 && !q.deliveryUncertain;
        return (
          <div
            key={q.id}
            ref={(el) => {
              if (el) rows.current.set(q.id, el);
              else rows.current.delete(q.id);
            }}
            className={styles.queued}
            data-queued=""
            data-movable={movable ? "" : undefined}
            data-dragged={dragging?.id === q.id ? "" : undefined}
            data-drop={dropMark(q)}
            {...(movable && dragProps(q.id))}
          >
            {queue.length > 1 ? (
              <button
                type="button"
                data-handle=""
                className={styles.handle}
                disabled={q.deliveryUncertain}
                aria-label={tx`Reorder message ${index + 1} of ${queue.length}`}
                {...tooltipAttrs(tx("Drag to reorder, or use ↑ and ↓"), undefined, true)}
                {...handleProps(q.id)}
              >
                <Icon name="more" size={12} />
              </button>
            ) : (
              <Icon name="pause" size={12} className={styles.muted} />
            )}
            <span className={styles.queuedText} {...tooltipAttrs(q.prompt.text, undefined, true)}>
              {q.deliveryUncertain && <strong><T>Delivery unconfirmed. Check before resending.</T>{" "}</strong>}
              {q.prompt.text || <T>Image</T>}
            </span>
            <IconButton
              disabled={working || !!task.paused || task.status === "archived" || (busy && !canSteer(q.prompt.images.length))}
              icon="arrow-up"
              aria-label="Send now"
              title={
                task.paused ? "Resume the session to send"
                  : q.deliveryUncertain ? "Check the conversation before resending. This message won’t send automatically."
                  : !busy ? "Send now"
                  : canSteer(q.prompt.images.length) ? "Steer the current turn without stopping subagents"
                  : "This turn can’t accept a steer. The message stays queued."
              }
              onClick={() => run(() => sendQueuedNow(task.id, q.id))}
            />
            {previous && !previous.deliveryUncertain && !q.deliveryUncertain && (
              <IconButton
                disabled={working}
                icon="collapse-all"
                title="Merge into previous"
                onClick={() => run(() => mergeQueued(task.id, q.id, previous.id))}
              />
            )}
            <IconButton disabled={working} icon="edit" title="Edit" onClick={() => run(() => editQueued(task.id, q.id))} />
            <IconButton disabled={working} icon="close" title="Remove" onClick={() => run(() => removeQueued(task.id, q.id))} />
          </div>
        );
      })}
    </div>
  );
}
