import clsx from "clsx";

import { tooltipAttrs } from "@/ui/Tooltip";
import checkbox from "@/ui/Checkbox.module.css";
import styles from "./ProjectView.module.css";
import { useRootChecked } from "./rootToggle";

/**
 * The active toggle at the start of a project root's row: a rounded box with an accent dot while
 * the project is on, an empty box while it is switched off. Nothing for a root the shell does not
 * manage.
 */
export function RootCheckbox({ path, name }: { path: string; name: string }) {
  const state = useRootChecked(path);
  if (!state) return null;
  return (
    // No right margin: the row gap alone separates it from the chevron. The root's children move
    // in by the same width (`ROOT_CHECKBOX_INDENT`), so they stay one level inside the chevron.
    <span className={clsx(checkbox.boxWrap, "ml-0.5")} style={{ width: 14, height: 14 }}>
      <input
        type="checkbox"
        className={checkbox.native}
        style={{ cursor: "pointer" }}
        checked={state.checked}
        aria-label={`${name} is active`}
        {...tooltipAttrs(state.checked ? "Active project: click to switch it off" : "Switched off: click to activate")}
        data-testid="project-root-checkbox"
        data-look="dot"
        onChange={state.toggle}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      />
      <span className={clsx(styles.rootToggle, state.checked && styles.rootToggleOn)} aria-hidden>
        {state.checked && <span className={styles.rootToggleDot} />}
      </span>
    </span>
  );
}
