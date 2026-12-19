import { useState, type ReactNode } from "react";
import { usePanelRef } from "react-resizable-panels";
import { useTx } from "@/platform/i18n";
import { IconButton, SplitGroup, SplitHandle, SplitPanel } from "@/ui";
import styles from "./SidebarSplit.module.css";

/** A collapsed pane keeps only its header, which is this tall. */
export const PANE_HEADER_PX = 32;
const MIN_PANE_PX = 80;

export type SidebarPane = {
  id: string;
  /** Names the pane in its collapse button. */
  label: string;
  /** The pane, given the button that collapses or expands it, for its header. */
  render: (toggle: ReactNode) => ReactNode;
};

/**
 * Two stacked panes with a draggable divider. Each pane collapses to its header and expands
 * again; a collapsed bottom pane rests at the bottom. One pane always stays open, so the
 * other's header never floats in empty space.
 */
export function SidebarSplit({ storageKey, top, bottom }: { storageKey: string; top: SidebarPane; bottom: SidebarPane }) {
  const tx = useTx();
  const topRef = usePanelRef();
  const bottomRef = usePanelRef();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const panes = [
    { pane: top, ref: topRef, other: { pane: bottom, ref: bottomRef } },
    { pane: bottom, ref: bottomRef, other: { pane: top, ref: topRef } },
  ];
  const mark = (id: string, now: boolean) => setCollapsed((map) => (!!map[id] === now ? map : { ...map, [id]: now }));
  return (
    <SplitGroup orientation="vertical" storageKey={storageKey} className={styles.split}>
      {panes.flatMap(({ pane, ref, other }, index) => {
        const shut = !!collapsed[pane.id];
        const toggle = (
          <IconButton
            icon={shut ? "chevron-right" : "chevron-down"}
            title={shut ? tx`Expand ${pane.label}` : tx`Collapse ${pane.label}`}
            size="small"
            aria-expanded={!shut}
            onClick={() => {
              if (shut) {
                ref.current?.expand();
                mark(pane.id, false);
                return;
              }
              if (collapsed[other.pane.id]) {
                other.ref.current?.expand();
                mark(other.pane.id, false);
              }
              ref.current?.collapse();
              mark(pane.id, true);
            }}
          />
        );
        return [
          index > 0 && <SplitHandle key="handle" />,
          <SplitPanel
            key={pane.id}
            id={pane.id}
            panelRef={ref}
            collapsible
            collapsedSize={PANE_HEADER_PX}
            minSize={MIN_PANE_PX}
            defaultSize="50"
            className={styles.pane}
            // Dragging a pane down to its header collapses it too; follow what the group did.
            onResize={() => mark(pane.id, ref.current?.isCollapsed() ?? false)}
          >
            {pane.render(toggle)}
          </SplitPanel>,
        ];
      })}
    </SplitGroup>
  );
}
