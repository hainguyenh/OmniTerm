import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { useTx } from "@/platform/i18n";
import { Popup } from "@/ui";
import styles from "./Form.module.css";

type ShowMode = "hover" | "focus" | "pinned" | null;

/** A settings hint that never changes its sibling control. */
export function SettingHelp({ label, description }: { label: string; description: string }) {
  const translate = useTx();
  const text = translate(description);
  const descriptionId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [mode, setMode] = useState<ShowMode>(null);
  const open = mode !== null;

  useEffect(() => () => clearTimeout(leaveTimer.current), []);

  const close = () => {
    clearTimeout(leaveTimer.current);
    setMode(null);
  };
  const enter = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    clearTimeout(leaveTimer.current);
    setMode((current) => current ?? "hover");
  };
  const leave = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    clearTimeout(leaveTimer.current);
    // Leave enough time to move from the trigger onto the tooltip itself to read it.
    leaveTimer.current = setTimeout(() => setMode((current) => current === "hover" ? null : current), 160);
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={styles.settingHelpTrigger}
        aria-label={translate`About ${translate(label)}`}
        aria-describedby={descriptionId}
        aria-expanded={open}
        onPointerEnter={enter}
        onPointerLeave={leave}
        onFocus={() => setMode((current) => current === "pinned" ? current : "focus")}
        onBlur={close}
        onClick={() => {
          clearTimeout(leaveTimer.current);
          setMode((current) => current === "pinned" ? null : "pinned");
        }}
      >
        <svg aria-hidden="true" focusable="false" width="14" height="14" viewBox="0 0 16 16" fill="none">
          <circle cx="8" cy="8" r="6" stroke="currentColor" />
          <path d="M8 7.5V11" stroke="currentColor" strokeLinecap="round" />
          <circle cx="8" cy="5.25" r=".65" fill="currentColor" />
        </svg>
      </button>
      {!open && <span id={descriptionId} hidden>{text}</span>}
      <Popup
        open={open}
        onClose={close}
        anchor={button}
        role="tooltip"
        autoFocus={false}
        restoreFocus={false}
        offset={2}
        unstyled
        className={styles.settingHelpPopup}
      >
        <div id={descriptionId} className={styles.settingHelpText} onPointerEnter={enter} onPointerLeave={leave}>
          {text}
        </div>
      </Popup>
    </>
  );
}
