import { executeAction, useActions } from "@/platform/actions";
import { shortcutLabel } from "@/platform/keymap";
import { useProject } from "@/platform/project";
import { T } from "@/ui";
import { IdleCat } from "@/ui/IdleCat";
import { isWeb } from "../../web/webMode";
import { useWorkbenchSlots } from "./contributions";
import { ErrorBoundary, Slot } from "./ErrorBoundary";
import styles from "./EditorArea.module.css";

type Hint = { label: string; action?: string; fallback?: string };

const HINTS: Hint[] = [
  { label: "Search Everywhere", action: "navigate.searchEverywhere", fallback: "Double ⇧" },
  { label: "Go to File", action: "navigate.gotoFile" },
  { label: "Recent Files", action: "navigate.recentFiles" },
  { label: "Navigation Bar", action: "navigate.navigationBar", fallback: "⌥Home" },
  { label: "Drop files here to open them" },
];

/** LightEdit has no project to navigate: only opening files works there. */
const LIGHT_EDIT_HINTS: Hint[] = [
  { label: "Open File", action: "file.openFile" },
  { label: "Drop files here to open them" },
];

/** IDEA's empty editor: a few navigation hints with their shortcuts. */
export function EmptyEditor() {
  const actions = useActions((s) => s.actions);
  const lightEdit = useProject((s) => s.lightEdit);
  const all = lightEdit ? LIGHT_EDIT_HINTS : HINTS;
  // A browser mounts only some features and cannot take dropped files: name only what works there.
  const hints = isWeb() ? all.filter((h) => h.action && actions.has(h.action)) : all;
  return (
    <div className={styles.empty}>
      <IdleCat />
      <dl className={styles.hints}>
        {hints.map((h) => {
          const keys = h.action ? (shortcutLabel(h.action) ?? h.fallback) : undefined;
          const runnable = !!h.action && actions.has(h.action);
          return (
            <div key={h.label} className={styles.hint}>
              <dt>
                {runnable ? (
                  <button type="button" className={styles.hintButton} onClick={() => void executeAction(h.action!)}>
                    <T>{h.label}</T>
                  </button>
                ) : (
                  <T>{h.label}</T>
                )}
              </dt>
              {/* Rendered even when unbound: the grid auto-places cells, so a missing one shifts every later row. */}
              {h.action && <dd className={styles.keys}>{keys}</dd>}
            </div>
          );
        })}
      </dl>
    </div>
  );
}

export function EditorArea() {
  const Provided = useWorkbenchSlots((s) => s.editorArea);
  return (
    <div className={styles.area} data-editor-area="" tabIndex={-1}>
      {Provided ? (
        <ErrorBoundary name="editor area" fallback={<EmptyEditor />}>
          <Slot component={Provided} />
        </ErrorBoundary>
      ) : (
        <EmptyEditor />
      )}
    </div>
  );
}
