import { useRef, useState, type ReactNode } from "react";
import clsx from "clsx";
import { useTx } from "@/platform/i18n";
import { IconButton, Popup, selectableText } from "@/ui";
import styles from "./InfoNotes.module.css";

/** An info button that shows a section's explanatory notes on click, out of the way of its content. */
export function InfoNotes({ label, children }: { label: string; children: ReactNode }) {
  const tx = useTx();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        ref={button}
        icon="info-outline"
        title={tx`About ${label}`}
        size="small"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      <Popup
        open={open}
        onClose={() => setOpen(false)}
        anchor={button}
        placement="bottom-end"
        role="dialog"
        aria-label={tx`About ${label}`}
        autoFocus={false}
        className={clsx(styles.notes, selectableText)}
      >
        {children}
      </Popup>
    </>
  );
}
