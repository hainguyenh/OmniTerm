/** Text an agent or a command produced: scrolls, wraps, takes the keyboard and copies. */
import { useEffect, useState } from "react";
import clsx from "clsx";
import { useTx } from "@/platform/i18n";
import { IconButton, copyText, selectableText } from "@/ui";
import { notifications } from "@/workbench/contributions";
import styles from "./OutputBlock.module.css";

/** How long the button says it copied. */
const COPIED_MS = 1500;

export function OutputBlock({
  text,
  label,
  copyTitle,
  prose = false,
}: {
  text: string;
  /** Names the block for screen readers. */
  label: string;
  copyTitle: string;
  /** Written text (a task, say) rather than a program's: not monospace. */
  prose?: boolean;
}) {
  const tx = useTx();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () =>
    void copyText(text).then(
      () => setCopied(true),
      (e: unknown) =>
        notifications().notify({ level: "error", title: "Could not copy to the clipboard.", body: String(e) }),
    );
  return (
    <div className={styles.block}>
      <pre className={clsx(styles.text, selectableText, prose && styles.prose)} tabIndex={0} aria-label={label}>
        {text}
      </pre>
      <IconButton
        className={styles.copy}
        size="small"
        icon={copied ? "check" : "copy"}
        title={copied ? tx("Copied") : copyTitle}
        onClick={copy}
      />
    </div>
  );
}
